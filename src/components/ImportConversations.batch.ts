import type { DiscoveredConversation } from "../runtime/history_import";
import type { IndexRow } from "../runtime/sessions";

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
