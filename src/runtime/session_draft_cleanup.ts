import { invoke } from "@tauri-apps/api/core";
import {
  hasActiveWork,
  hasPendingRequests,
  type ThreadState,
} from "./session_types";
import { hasUnsentWork } from "./drafts";
import { AUTH_ACTIVITY_STRINGS as S } from "./auth_strings";

function emptyDraft(s: ThreadState) {
  return (
    s.identity === "draft" &&
    !s.submitting &&
    !s.running &&
    !s.configuring &&
    !s.sessionToolRecoveryRequired &&
    !s.queued.length &&
    !s.items.length &&
    !hasPendingRequests(s) &&
    !s.uncertainPrompt
  );
}

function idlePreparationRead(s: ThreadState) {
  return (
    s.identity === "draft" &&
    !s.resumed &&
    s.roundItemBase === 0 &&
    !s.service &&
    !s.serviceContext &&
    !s.submitting &&
    !s.running &&
    !s.queued.length &&
    !s.queuePaused &&
    !s.activeToolCallIds.length &&
    !hasPendingRequests(s) &&
    !s.uncertainPrompt &&
    !s.stopping &&
    !s.stopUnconfirmed &&
    !s.connectionOutcomeUnknown &&
    !s.configuring &&
    !s.reconnecting &&
    s.permissionState !== "unknown" &&
    s.permissionState !== "changing" &&
    s.items.every((item) => ["agent", "raw", "notice"].includes(item.kind))
  );
}

/** Retire only the preparation owner's never-prompted read. Startup content
 * stays available locally and in the Agent's history; it is never dismissed. */
export async function retirePreparationRead(
  s: ThreadState | undefined,
  owns: () => boolean,
  retire: (state: ThreadState, retain: boolean) => void,
): Promise<void> {
  const permitted = () => !!s && owns() && idlePreparationRead(s);
  if (!s || !permitted()) throw new Error(S.workHint);
  try {
    await invoke("session_close", {
      agentId: s.agentId,
      cwd: s.cwd,
      sessionId: s.nativeSessionId,
      allowAlreadyClosed: true,
    });
  } catch {
    throw new Error(S.preparationCloseFailed);
  }
  // A new initializer is retained. Newly admitted work or a changed owner
  // must remain attached, even if the earlier close has been acknowledged.
  if (!permitted()) throw new Error(S.workHint);
  const retain = s.items.length > 0;
  retire(s, retain);
  if (!retain)
    await invoke("session_dismiss", {
      agentId: s.agentId,
      cwd: s.cwd,
      nativeSessionId: s.nativeSessionId,
    }).catch(() => undefined);
}

function discardableDraft(s: ThreadState) {
  return (
    emptyDraft(s) &&
    !s.activeToolCallIds.length &&
    !s.stopping &&
    !s.stopUnconfirmed &&
    !s.connectionOutcomeUnknown &&
    !s.reconnecting &&
    s.permissionState !== "unknown" &&
    s.permissionState !== "changing"
  );
}

const closingDrafts = new WeakMap<ThreadState, Promise<void>>();

/** Keep the original channel until the close is confirmed and its work is rechecked. */
export async function discardEmptyDraft(
  s: ThreadState | undefined,
  forget: (state: ThreadState) => boolean | void,
  strict = false,
  unlink?: (state: ThreadState) => void,
  submittedConnection?: string,
): Promise<void> {
  if (!s) return;
  // A rejected first send or a late withdrawal may leave an empty target.
  // It can be edited or reconnected while its original close is pending.
  const pause = s.queuePaused;
  const discardable = () =>
    discardableDraft(s) &&
    (!submittedConnection ||
      (s.connectionId === submittedConnection &&
        s.queuePaused === pause &&
        !s.connectionLost &&
        !s.historicalOutcomeUnknown &&
        !s.promptAdmission &&
        !s.promptSubmission &&
        !hasActiveWork(s) &&
        !hasUnsentWork(s.key)));
  if (!discardable()) {
    if (strict) throw new Error(S.workHint);
    return;
  }
  // Automatic retirement must not offer the closing draft to a new opener.
  if (!strict) unlink?.(s);
  let close = closingDrafts.get(s);
  if (!close) {
    close = invoke<void>("session_close", {
      agentId: s.agentId,
      cwd: s.cwd,
      sessionId: s.nativeSessionId,
      ...(strict ? { allowAlreadyClosed: true } : {}),
      ...(submittedConnection && {
        reconnectConnectionId: submittedConnection,
      }),
    });
    closingDrafts.set(s, close);
  }
  try {
    await close;
  } catch {
    if (strict) throw new Error(S.preparationCloseFailed);
    return;
  } finally {
    if (closingDrafts.get(s) === close) closingDrafts.delete(s);
  }
  if (!discardable()) {
    if (strict) throw new Error(S.workHint);
    return;
  }
  if (forget(s) === false) return;
  await invoke("session_dismiss", {
    agentId: s.agentId,
    cwd: s.cwd,
    nativeSessionId: s.nativeSessionId,
  }).catch(() => undefined);
}

/** Retire the exact idle draft process after a program preference change. */
export async function closeStaleDraft(s: ThreadState, forget: () => void) {
  const connectionId = s.connectionId;
  if (!connectionId || !discardableDraft(s)) return;
  try {
    await invoke("session_close", {
      agentId: s.agentId,
      cwd: s.cwd,
      sessionId: s.nativeSessionId,
      reconnectConnectionId: connectionId,
    });
  } catch {
    return;
  }
  if (s.connectionId === connectionId && discardableDraft(s)) forget();
}
