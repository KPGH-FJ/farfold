import type { ThreadsSnapshot } from "./sessions";
import type { ThreadState } from "./session_types";

/** Only original, still-live approval work can be reached before an index row exists. */
export function liveDraftApprovals(snapshot: ThreadsSnapshot): ThreadState[] {
  if (!snapshot.indexReady) return [];
  const pending = [...snapshot.threads.values()].filter(
    (state) =>
      state.identity === "draft" &&
      state.connectionId &&
      state.nativeSessionId &&
      !state.connectionLost &&
      !state.connectionOutcomeUnknown &&
      !state.reconnecting &&
      !state.unrecoverable &&
      !state.sourceError &&
      state.pendingPermissions.length > 0,
  );
  if (!pending.length) return [];
  const indexed = new Set(snapshot.index.map((row) => row.id));
  return pending.filter((state) => !indexed.has(state.key));
}
