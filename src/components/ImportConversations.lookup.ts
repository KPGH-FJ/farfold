import { useRef, useState } from "react";
import type { AgentCardModel } from "../runtime/agents";
import type {
  DiscoveredConversation,
  DiscoveryPage,
  HistoryPreview,
} from "../runtime/history_import";
import {
  historyPreviewAgentKey,
  historyPreviewRowKey,
} from "../runtime/history_preview_scope";
import type { AddedConversation } from "../runtime/history_saved_rows";

interface LookupDraft {
  rows: DiscoveredConversation[];
  pagination: {
    cursor: string | null;
    requested: ReadonlySet<string>;
    repeated: boolean;
  };
  missingLocationCount: number;
  searched: boolean;
  unsupported: boolean;
  knownReadSupport: boolean;
  query: string;
  selected: Set<string>;
  previewId: string | null;
  added: Record<string, AddedConversation>;
  failed: Set<string>;
  textOnly: Set<string>;
  stale: boolean;
}

function emptyLookup(stale = false): LookupDraft {
  return {
    rows: [],
    pagination: { cursor: null, requested: new Set(), repeated: false },
    missingLocationCount: 0,
    searched: stale,
    unsupported: false,
    knownReadSupport: false,
    query: "",
    selected: new Set(),
    previewId: null,
    added: {},
    failed: new Set(),
    textOnly: new Set(),
    stale,
  };
}

interface Source {
  program: string;
  folders: Map<string | null, LookupDraft>;
}

/** Keep a folder choice, never its old account's results. Replacing the
 * source object also invalidates handlers captured before a switch back. */
function replaceSource(source: Source, program = source.program): Source {
  const folders = new Map<string | null, LookupDraft>();
  for (const [cwd, draft] of source.folders)
    if (draft.searched) folders.set(cwd, emptyLookup(true));
  source.folders.clear();
  return { program, folders };
}

export function useHistoryLookups(
  agents: readonly AgentCardModel[],
  agentId: string,
  cwd: string | null,
) {
  const sources = useRef(new Map<string, Source>()).current;
  const [, refresh] = useState(0);
  const program = (id: string) =>
    historyPreviewAgentKey(agents.find((agent) => agent.id === id));
  // Check dormant Agent/folder choices too, including switches while closed.
  for (const [id, previous] of sources) {
    const key = program(id);
    if (previous.program !== key) sources.set(id, replaceSource(previous, key));
  }
  const source = sources.get(agentId) ?? {
    program: program(agentId),
    folders: new Map<string | null, LookupDraft>(),
  };
  sources.set(agentId, source);
  const current = () => sources.get(agentId) === source;
  const draft = source.folders.get(cwd) ?? emptyLookup();
  const update = (
    change:
      Partial<LookupDraft> | ((previous: LookupDraft) => Partial<LookupDraft>),
  ) => {
    if (!current()) return;
    const previous = source.folders.get(cwd) ?? draft;
    const patch = typeof change === "function" ? change(previous) : change;
    source.folders.set(cwd, { ...previous, ...patch });
    refresh((n) => n + 1);
  };
  const invalidate = (affected?: string) => {
    for (const [id, previous] of sources)
      if (!affected || affected === id)
        sources.set(id, replaceSource(previous));
    refresh((n) => n + 1);
  };
  return {
    source,
    current,
    draft,
    update,
    invalidate,
    searched: (id: string, folder: string | null) =>
      sources.get(id)?.folders.get(folder)?.searched === true,
  };
}

export function mergeLookupPage(
  previous: LookupDraft,
  page: DiscoveryPage,
  requestedCursor: string | null,
  canAdd: (row: DiscoveredConversation) => boolean,
): Partial<LookupDraft> {
  const previousRows = new Map(
    previous.rows.map((row) => [row.nativeSessionId, row]),
  );
  const merged = requestedCursor
    ? new Map(previousRows)
    : new Map<string, DiscoveredConversation>();
  for (const row of page.sessions) {
    const existing = merged.get(row.nativeSessionId);
    if (existing?.locationConflict) continue;
    merged.set(
      row.nativeSessionId,
      existing && existing.cwd !== row.cwd
        ? { ...existing, locationConflict: true }
        : row,
    );
  }
  const rows = [...merged.values()];
  const retain = (ids: Set<string>, eligible = canAdd) =>
    new Set(
      rows
        .filter((row) => {
          const original = previousRows.get(row.nativeSessionId);
          return (
            ids.has(row.nativeSessionId) &&
            !!original &&
            !original.locationConflict &&
            historyPreviewRowKey(original) === historyPreviewRowKey(row) &&
            eligible(row)
          );
        })
        .map((row) => row.nativeSessionId),
    );
  const requested = new Set(
    requestedCursor ? previous.pagination.requested : [],
  );
  if (requestedCursor) requested.add(requestedCursor);
  const cursor = page.nextCursor || null;
  const repeated = !!cursor && requested.has(cursor);
  return {
    rows,
    selected: retain(previous.selected),
    failed: retain(previous.failed),
    textOnly: retain(previous.textOnly, () => true),
    pagination: { cursor: repeated ? null : cursor, requested, repeated },
    missingLocationCount:
      (requestedCursor ? previous.missingLocationCount : 0) +
      (page.missingLocationCount ?? 0),
    searched: true,
    unsupported: page.status === "unsupported",
    knownReadSupport: page.canLoad === true,
    stale: false,
  };
}

/** Discovery already returns canonical folders. A typed path may be an alias. */
export function matchesListedPreview(
  preview: HistoryPreview,
  agentId: string,
  row: DiscoveredConversation,
  purpose: NonNullable<HistoryPreview["purpose"]>,
) {
  return (
    preview.agentId === agentId &&
    preview.purpose === purpose &&
    preview.nativeSessionId === row.nativeSessionId &&
    preview.requestedCwd === row.cwd &&
    preview.cwd === row.cwd &&
    !!preview.previewToken
  );
}
