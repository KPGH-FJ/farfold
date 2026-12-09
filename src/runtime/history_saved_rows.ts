import type { DiscoveredConversation } from "./history_import";
import { IMPORT_STRINGS as S } from "./import_strings";
import type { IndexRow } from "./sessions";
import { isAbsoluteFilePath } from "./file_paths";

export function findSavedHistory(
  index: readonly IndexRow[],
  agentId: string,
  nativeId: string,
  expected?: IndexRow,
): IndexRow | undefined {
  if (!agentId || !nativeId.trim()) return;
  const [saved, duplicate] = index.filter(
    (row) => row.agentId === agentId && row.nativeSessionId === nativeId,
  );
  if (!saved) return;
  if (duplicate || !saved.id.trim() || !isAbsoluteFilePath(saved.cwd))
    throw new Error(S.savedUnavailable);
  if (
    expected &&
    (expected.agentId !== agentId ||
      expected.nativeSessionId !== nativeId ||
      saved.id !== expected.id ||
      saved.cwd !== expected.cwd)
  )
    return;
  return saved;
}

export interface AddedConversation {
  saved: IndexRow;
  index: readonly IndexRow[];
}

export type ListedConversation = DiscoveredConversation & {
  locationConflict?: true;
};

export function resolveAddedConversation(
  row: ListedConversation,
  agentId: string,
  index: readonly IndexRow[],
  byId: ReadonlyMap<string, IndexRow>,
  added: Readonly<Record<string, AddedConversation>>,
) {
  if (row.locationConflict) return null;
  const committed = added[row.nativeSessionId];
  const id = row.alreadyAddedId ?? committed?.saved.id;
  if (!id) return null;
  // A save receipt bridges only the snapshot before its first index refresh.
  // Later snapshots must never resurrect a row removed from the current index.
  const saved =
    byId.get(id) ??
    (committed?.saved.id === id && committed.index === index
      ? committed.saved
      : null);
  return saved?.agentId === agentId &&
    saved.nativeSessionId === row.nativeSessionId
    ? saved
    : null;
}
