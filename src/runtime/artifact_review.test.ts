import { Children, isValidElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ArtifactReviewNavigation } from "../components/ArtifactReviewNavigation";
import { artifactFileChoices, artifactPaneCards } from "./artifact_view";
import { compareLines, comparisonFor } from "./line_diff";
import {
  focusedComparison,
  prepareReportReview,
  reviewHunks,
} from "./artifact_review";
import { applyUpdate, freshThreadState } from "./session_projection";

const original = Array.from({ length: 18 }, (_, index) => "row " + index).join(
  "\n",
);
const revised = original
  .replace("row 1\n", "new one\n")
  .replace("row 8\n", "new eight\n")
  .replace("row 16\n", "new sixteen\n");
function change(
  thread: ReturnType<typeof freshThreadState>,
  id: string,
  path: string,
  oldText: string | null,
  newText: string,
) {
  applyUpdate(thread, {
    sessionUpdate: "tool_call",
    toolCallId: id,
    title: path,
    kind: "edit",
    status: "completed",
    content: [{ type: "diff", path, oldText, newText }],
  });
}
function create() {
  const thread = freshThreadState("t", "agent", "/workspace", "native");
  for (const [number, path] of ["a.ts", "b.md", "c.css"].entries())
    change(thread, String(number), path, original, revised);
  const choices = () => artifactFileChoices(artifactPaneCards(thread, null)!);
  let selected = choices()[0].key,
    owner = {},
    active = true;
  const choose = (key: string) => {
    selected = key;
    owner = {};
  };
  const read = () => {
    const from = owner,
      files = choices(),
      file = files.find((x) => x.key === selected)!;
    const comparison = comparisonFor(file.card);
    const review = prepareReportReview(
      {
        thread,
        choices: files,
        selected,
        owner,
        scopeId: null,
        current: () => active && from === owner,
        select: choose,
      },
      comparison,
      owner,
      vi.fn(),
    );
    return { review: review!, comparison };
  };
  return {
    thread,
    choose,
    read,
    choices,
    open: () => selected,
    leave: () => {
      active = false;
    },
  };
}
describe("逐处审阅", () => {
  it("uses aligned report rows, including line-ending-only and deleted-line changes", () => {
    expect(reviewHunks(compareLines(null, "created"))).toEqual([]);
    expect(reviewHunks(compareLines("x".repeat(2200000), "x"))).toEqual([]);
    const large = Array.from({ length: 1300 }, (_, i) => i.toString());
    expect(
      reviewHunks(
        compareLines(large.join("\n"), large.map((x) => "z" + x).join("\n")),
      ),
    ).toEqual([]);
    expect(reviewHunks(compareLines("a\r\nb", "a\nb"))[0]).toMatchObject({
      line: 1,
      side: "after",
    });
    expect(reviewHunks(compareLines("a\nb", "a"))[0]).toBeDefined();
    expect(reviewHunks(compareLines("only", ""))[0]).toMatchObject({
      line: 1,
      side: "before",
    });
  });
  it("navigates nine exact groups, keeps per-report progress and labels the original coordinates", async () => {
    const x = create(),
      keys = x.choices().map((c) => c.key);
    let sequence: string[] = [];
    for (let i = 0; i < 9; i++) {
      const { review, comparison } = x.read();
      expect(review.at).toBe(i % 3);
      expect(review.slot.hunks).toHaveLength(3);
      const shown = focusedComparison(
        comparison,
        review.slot.whole ? null : review.hunk,
      );
      expect(shown.rows.find((row) => row.kind === "add")?.newLine).toBe(
        [2, 9, 17][i % 3],
      );
      sequence.push(x.open());
      review.mark();
      if (i < 8) await review.step(1);
      else expect(review.canNext).toBe(false);
    }
    expect(sequence).toEqual(keys.flatMap((key) => [key, key, key]));
    x.choose(keys[1]);
    expect(x.read().review.at).toBe(2);
    expect(x.read().review.slot.seen.size).toBe(3);
    x.read().review.toggleWhole();
    {
      const { comparison, review } = x.read();
      expect(
        focusedComparison(comparison, review.slot.whole ? null : review.hunk),
      ).toBe(comparison);
    }
    x.read().review.go(0);
    await x.read().review.step(-1);
    expect(x.open()).toBe(keys[0]);
    expect(x.read().review.at).toBe(2);
    const retired = x.read().review;
    x.choose(keys[1]);
    await retired.step(1);
    expect(x.open()).toBe(keys[1]);
    const before = x.read().review;
    change(x.thread, "replacement", "b.md", original, original + " changed");
    before.mark();
    expect(x.read().review.slot.seen.size).toBe(0);
  });
  it("skips unlocatable neighbors without guessing a line and abandons a delayed lookup after leaving", async () => {
    const x = create(),
      first = x.choices()[0].key;
    const long = Array.from({ length: 1150 }, (_, i) => String(i)).join("\n");
    for (const [i, path] of ["b.md", "c.css"].entries())
      change(x.thread, "replace-" + i, path, long, long.replace(/\d+/g, "x"));
    x.read().review.go(2);
    let review = x.read().review;
    const work = review.step(1);
    expect(review.visit.finding).toBe(true);
    x.leave();
    await work;
    expect(x.open()).toBe(first);
  });
});

function withSkippedMiddle() {
  const scenario = create(),
    long = Array.from({ length: 1150 }, (_, i) => String(i)).join("\n");
  change(
    scenario.thread,
    "large-middle",
    "b.md",
    long,
    long.replace(/\d+/g, "x"),
  );
  scenario.read().review.go(2);
  return scenario;
}
it("restores the cursor and marks but never inherits a search in progress when the same report is reopened", async () => {
  const x = withSkippedMiddle(),
    key = x.open(),
    old = x.read().review;
  old.mark();
  const pending = old.step(1);
  expect(old.visit.finding).toBe(true);
  x.choose("file:b.md");
  x.choose(key);
  const restored = x.read().review;
  expect(restored.slot).toBe(old.slot);
  expect(restored.at).toBe(2);
  expect(restored.slot.seen.has(2)).toBe(true);
  expect(restored.visit).not.toBe(old.visit);
  expect(restored.visit.finding).toBeFalsy();
  restored.go(0);
  await pending;
  expect(x.open()).toBe(key);
  expect(x.read().review.at).toBe(0);
  expect(x.read().review.visit.finding).toBeFalsy();
});

it.each([
  "stayed",
  "composer",
  "other",
  "away-and-back",
  "after-commit",
  "later-reopen",
] as const)(
  "follows one original next-button activation across a delayed search only while focus remains there: %s",
  async (condition) => {
    const x = withSkippedMiddle(),
      listeners = new Map<string, Set<(event: Event) => void>>();
    const listen = (type: string, run: (event: Event) => void) => {
      const group = listeners.get(type) ?? new Set();
      group.add(run);
      listeners.set(type, group);
    };
    const unlisten = (type: string, run: (event: Event) => void) =>
      listeners.get(type)?.delete(run);
    const body = {},
      input = {},
      other = {};
    let frame: (() => void) | undefined;
    const doc = {
      body,
      hidden: false,
      activeElement: body as object,
      addEventListener: listen,
      removeEventListener: unlisten,
      defaultView: {
        addEventListener: listen,
        removeEventListener: unlisten,
        requestAnimationFrame: (cb: () => void) => {
          frame = cb;
        },
      },
    };
    const move = (to: object) => {
      doc.activeElement = to;
      for (const fn of listeners.get("focusin") ?? [])
        fn({ target: to, type: "focusin" } as Event);
    };
    let nav: object | null = null;
    const pane = { isConnected: true, querySelector: () => nav };
    const button = {
      ownerDocument: doc,
      closest: () => pane,
      disabled: false,
      isConnected: true,
    };
    const destination = { focus: vi.fn() };
    function mount(review: ReturnType<typeof x.read>["review"]) {
      const tree = ArtifactReviewNavigation({
        review,
        active: true,
        fragment: true,
      });
      const node = { querySelector: () => destination };
      (tree.props.ref as (el: HTMLElement) => void)(
        node as unknown as HTMLElement,
      );
      nav = node;
      const children = Children.toArray(tree.props.children as ReactNode);
      const next = children.find(
        (child) =>
          isValidElement<Record<string, unknown>>(child) &&
          child.props["data-step"] === "next",
      );
      if (
        !isValidElement<{
          onClick: (ev: { currentTarget: typeof button }) => Promise<void>;
        }>(next)
      )
        throw new Error("Missing next control");
      return next.props.onClick;
    }
    const launch = mount(x.read().review);
    move(button);
    const pending = launch({ currentTarget: button });
    expect(x.read().review.visit.finding).toBe(true);
    if (condition === "composer" || condition === "away-and-back") move(input);
    if (condition === "other") move(other);
    if (condition === "away-and-back") move(button);
    await pending;
    expect(x.open()).toBe("file:c.css");
    button.isConnected = false;
    if (doc.activeElement === button) move(body);
    if (condition !== "later-reopen") mount(x.read().review);
    if (condition === "after-commit") move(input);
    frame?.();
    if (condition === "later-reopen") mount(x.read().review);
    expect(destination.focus).toHaveBeenCalledTimes(
      condition === "stayed" ? 1 : 0,
    );
    if (condition === "composer" || condition === "after-commit")
      expect(doc.activeElement).toBe(input);
    if (condition === "other") expect(doc.activeElement).toBe(other);
    expect([...(listeners.get("focusin") ?? [])]).toHaveLength(0);
  },
);
