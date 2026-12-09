import {
  canAcknowledgeHistoricalOutcome,
  showHistoricalOutcomeNotice,
} from "../runtime/session_recovery";
import { threads, type ThreadState } from "../runtime/sessions";
import { useSyncExternalStore } from "react";
import { composerDrafts, hasUnconfirmedLegacyWork } from "../runtime/drafts";
import { REDESIGN } from "../runtime/redesign_strings";
import { STRINGS } from "../runtime/strings";

export function ThreadHistoryNotice({
  thread,
  reading,
  onRetry,
}: {
  thread: ThreadState;
  reading: boolean;
  onRetry: () => void;
}) {
  const blockedByLegacyWork = useSyncExternalStore(
    composerDrafts.subscribe,
    () => hasUnconfirmedLegacyWork(thread.key),
    () => hasUnconfirmedLegacyWork(thread.key),
  );
  return (
    <>
      {blockedByLegacyWork && (
        <div className="banner" role="status">
          {REDESIGN.legacyUnsentBlocked}
        </div>
      )}
      {showHistoricalOutcomeNotice(thread) && (
        <div className="banner" role="status">
          <span>{STRINGS.thread.historicalOutcomeUnknown}</span>
          {canAcknowledgeHistoricalOutcome(thread) && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => threads.acknowledgeHistoricalOutcome(thread)}
            >
              {STRINGS.thread.acknowledgeHistoricalOutcome}
            </button>
          )}
        </div>
      )}
      {thread.historyReplyOnly && !thread.openError && (
        <div className="auth-note" role="status">
          <span>{STRINGS.repair.historyReplyOnly}</span>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={reading}
            onClick={onRetry}
          >
            {reading
              ? STRINGS.repair.readingHistory
              : STRINGS.repair.retryHistory}
          </button>
        </div>
      )}
    </>
  );
}
