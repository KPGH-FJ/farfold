import type { DiscoveredConversation } from "../runtime/history_import";
import type { IndexRow } from "../runtime/sessions";

export type ListedConversation = DiscoveredConversation & {
  locationConflict?: true;
};
export interface AddedConversation {
  saved: IndexRow;
  index: readonly IndexRow[];
}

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
  // The save receipt bridges only the snapshot before its first refresh.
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

export async function importConversationBatch(
  rows: DiscoveredConversation[],
  actions: {
    save: (row: DiscoveredConversation) => Promise<IndexRow | null>;
    release: () => Promise<void>;
    onAdded: (nativeSessionId: string, saved: IndexRow) => void;
  },
) {
  const failures: string[] = [];
  let count = 0;
  let cleanupFailed = false;
  for (const [index, row] of rows.entries()) {
    let committed = false;
    try {
      const saved = await actions.save(row);
      if (!saved) break;
      committed = true;
      actions.onAdded(row.nativeSessionId, saved);
      count++;
      await actions.release();
    } catch {
      // Releasing a preview cannot undo a confirmed index write.
      if (!committed) failures.push(row.nativeSessionId);
      try {
        await actions.release();
      } catch {
        cleanupFailed = true;
        failures.push(
          ...rows.slice(index + 1).map((item) => item.nativeSessionId),
        );
        break;
      }
    }
  }
  return { count, failures, cleanupFailed };
}
