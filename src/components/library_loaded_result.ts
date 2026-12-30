import { maintenanceLabel } from "../runtime/compaction_strings";
import { LIBRARY } from "../runtime/library_strings";
import { settledRoundResults } from "../runtime/round_result";
import type { ThreadState } from "../runtime/sessions";
import { STRINGS } from "../runtime/strings";

/** Derive only from loaded events; an index timestamp is never an ending. */
export function libraryLoadedResult(state: ThreadState | undefined) {
  if (
    !state ||
    state.submitting ||
    state.reconnecting ||
    state.configuring ||
    state.stopping
  )
    return null;
  for (let i = state.items.length - 1; i >= 0; i -= 1) {
    const item = state.items[i];
    // A newer message must not inherit an older round's result.
    if (item.kind === "user") return null;
    if (item.kind !== "settled") continue;
    const result = settledRoundResults(state).get(item.id);
    if (result === "background_unknown")
      return {
        label:
          item.status === "done"
            ? STRINGS.thread.backgroundPending
            : STRINGS.thread[item.status],
        title: item.error ?? STRINGS.thread.backgroundUnconfirmed,
        attention: true,
      };
    if (item.status !== "done")
      return {
        label: STRINGS.thread[item.status],
        title: item.error,
        attention: item.status !== "stopped",
      };
    return {
      label:
        maintenanceLabel(result) ??
        (result === "reply"
          ? STRINGS.thread.done
          : result === "none"
            ? LIBRARY.noResult
            : result === "pending"
              ? LIBRARY.running
              : STRINGS.thread.ended),
      title: result === "none" ? STRINGS.thread.noResult : undefined,
      attention:
        result === "none" ||
        result === "maintenance_failed" ||
        result === "maintenance_unknown",
    };
  }
  return null;
}
