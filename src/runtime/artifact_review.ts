import {
  artifactFileChoices,
  artifactPaneCards,
  type FileArtifact,
} from "./artifact_view";
import { comparisonFor, type LineComparison } from "./line_diff";
import type { ThreadState } from "./session_types";

type Choice = ReturnType<typeof artifactFileChoices>[number];
export interface ReportReviewSource {
  thread: ThreadState;
  scopeId: string | null;
  choices: Choice[];
  selected: string;
  owner: object;
  current: () => boolean;
  select: (key: string) => void;
}
interface Hunk {
  start: number;
  end: number;
  from: number;
  to: number;
  line: number;
  side: "before" | "after";
}
export function reviewHunks(comparison: LineComparison): Hunk[] {
  if (comparison.precision !== "aligned") return [];
  const endings = new Set(
    comparison.endingChanges.map((change) => change.oldLine),
  );
  const hunks: Hunk[] = [];
  let previous = -1;
  comparison.rows.forEach((row, index) => {
    if (
      row.kind === "same" &&
      (row.oldLine === null || !endings.has(row.oldLine))
    )
      return;
    const prior = hunks.at(-1);
    if (!prior || index - previous > 3) {
      hunks.push({
        start: index,
        end: index,
        from: 0,
        to: 0,
        side: row.newLine === null ? "before" : "after",
        line: row.newLine ?? row.oldLine!,
      });
    } else {
      prior.end = index;
      if (prior.side === "before" && row.newLine !== null) {
        prior.side = "after";
        prior.line = row.newLine;
      }
    }
    previous = index;
  });
  hunks.forEach((hunk, index) => {
    const before = hunks[index - 1],
      after = hunks[index + 1];
    hunk.from = Math.max(
      0,
      hunk.start - 2,
      before ? Math.floor((before.end + hunk.start) / 2) + 1 : 0,
    );
    hunk.to = Math.min(
      comparison.rows.length - 1,
      hunk.end + 2,
      after
        ? Math.floor((hunk.end + after.start) / 2)
        : comparison.rows.length - 1,
    );
  });
  return hunks;
}
function sameReport(a: FileArtifact, b: FileArtifact) {
  return (
    a.path === b.path &&
    a.scope === b.scope &&
    a.source === b.source &&
    a.oldText === b.oldText &&
    a.newText === b.newText &&
    a.time === b.time &&
    a.fragment?.toolCallId === b.fragment?.toolCallId &&
    a.fragment?.number === b.fragment?.number
  );
}
interface Progress {
  card: FileArtifact;
  hunks: Hunk[];
  index: number;
  seen: Set<number>;
  whole: boolean;
}
// Only one mount/active presentation owns transient search feedback. Switching
// back to the same report restores its cursor and marks, never a retired search.
export interface ReviewVisit {
  finding?: boolean;
  notice?: string;
}
// Ephemeral navigation only. The report and its original thread own the lifetime.
const progress = new WeakMap<ThreadState, Map<string, Map<string, Progress>>>();
function progressFor(source: ReportReviewSource) {
  let scopes = progress.get(source.thread);
  if (!scopes) {
    scopes = new Map();
    progress.set(source.thread, scopes);
  }
  const key = JSON.stringify([source.thread.cwd, source.scopeId]);
  let files = scopes.get(key);
  if (!files) {
    files = new Map();
    scopes.set(key, files);
  }
  return files;
}
function inspect(
  files: Map<string, Progress>,
  choice: Choice,
  comparison?: LineComparison,
) {
  const prior = files.get(choice.key);
  if (prior && sameReport(prior.card, choice.card)) return prior;
  const next: Progress = {
    card: choice.card,
    hunks: reviewHunks(comparison ?? comparisonFor(choice.card)),
    index: 0,
    seen: new Set(),
    whole: false,
  };
  files.set(choice.key, next);
  return next;
}
function currentChoices(source: ReportReviewSource) {
  const cards = artifactPaneCards(source.thread, source.scopeId);
  return (
    cards &&
    artifactFileChoices(
      cards,
      source.thread.items.find((item) => item.id === source.scopeId),
    )
  );
}
export function prepareReportReview(
  source: ReportReviewSource,
  comparison: LineComparison,
  visit: ReviewVisit,
  redraw: () => void,
) {
  const selected = source.choices.find(
    (choice) => choice.key === source.selected,
  );
  if (!selected || comparison.precision !== "aligned") return null;
  const files = progressFor(source),
    slot = inspect(files, selected, comparison);
  if (!slot.hunks.length) return null;
  const candidates = source.choices.filter(
    ({ card }) => card.oldText !== null && card.oldText !== card.newText,
  );
  const fileIndex = candidates.findIndex(
    (choice) => choice.key === source.selected,
  );
  const at = slot.index;
  function owns() {
    if (
      !source.current() ||
      slot.index !== at ||
      files.get(source.selected) !== slot
    )
      return false;
    const live = currentChoices(source)?.find(
      (choice) => choice.key === source.selected,
    );
    return !!live && sameReport(live.card, slot.card);
  }
  function neighbors(direction: number) {
    const list: Choice[] = [];
    for (
      let i = fileIndex + direction;
      i >= 0 && i < candidates.length;
      i += direction
    ) {
      const candidate = candidates[i],
        cached = files.get(candidate.key);
      if (
        !cached ||
        !sameReport(cached.card, candidate.card) ||
        cached.hunks.length
      )
        list.push(candidate);
    }
    return list;
  }
  const previous = at === 0 ? neighbors(-1) : [],
    next = at === slot.hunks.length - 1 ? neighbors(1) : [];
  if (
    slot.hunks.length === 1 &&
    !previous.length &&
    !next.length &&
    !visit.notice
  )
    return null;
  const go = (index: number) => {
    if (
      !owns() ||
      visit.finding ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index >= slot.hunks.length
    )
      return;
    slot.index = index;
    slot.whole = false;
    visit.notice = undefined;
    redraw();
  };
  const step = async (direction: -1 | 1) => {
    if (!owns() || visit.finding) return;
    if (at + direction >= 0 && at + direction < slot.hunks.length) {
      go(at + direction);
      return;
    }
    const list = direction === 1 ? next : previous;
    if (!list.length) return;
    visit.finding = true;
    visit.notice = undefined;
    redraw();
    try {
      for (const [index, candidate] of list.entries()) {
        if (index) await new Promise<void>((done) => setTimeout(done, 0));
        if (!owns()) return;
        const live = currentChoices(source)?.find(
          (choice) => choice.key === candidate.key,
        );
        if (!live || !sameReport(live.card, candidate.card)) continue;
        const target = inspect(files, candidate);
        if (!target.hunks.length) continue;
        target.index = direction === 1 ? 0 : target.hunks.length - 1;
        target.whole = false;
        source.select(candidate.key);
        return target;
      }
      visit.notice =
        direction === 1
          ? "后面没有可逐处查看的改动。"
          : "前面没有可逐处查看的改动。";
    } finally {
      visit.finding = false;
      if (owns()) redraw();
    }
  };
  return {
    slot,
    visit,
    at,
    hunk: slot.hunks[at],
    go,
    step,
    canBack: at > 0 || previous.length > 0,
    canNext: at + 1 < slot.hunks.length || next.length > 0,
    mark: () => {
      if (!owns() || visit.finding) return;
      if (!slot.seen.delete(at)) slot.seen.add(at);
      redraw();
    },
    toggleWhole: () => {
      if (owns() && !visit.finding) {
        slot.whole = !slot.whole;
        redraw();
      }
    },
  };
}
export type ReportReview = NonNullable<ReturnType<typeof prepareReportReview>>;
export function focusedComparison(
  comparison: LineComparison,
  hunk: Hunk | null,
): LineComparison {
  if (!hunk) return comparison;
  const { from, to } = hunk,
    rows = comparison.rows.slice(from, to + 1);
  const first = rows.find((row) => row.oldLine !== null)?.oldLine,
    last = rows.reduce<number | null>((line, row) => row.oldLine ?? line, null);
  return {
    ...comparison,
    rows,
    endingChanges: comparison.endingChanges.filter(
      (change) =>
        first != null &&
        last != null &&
        change.oldLine >= first &&
        change.oldLine <= last,
    ),
    stats: {
      adds: rows.filter((row) => row.kind === "add").length,
      removes: rows.filter((row) => row.kind === "remove").length,
    },
  };
}
