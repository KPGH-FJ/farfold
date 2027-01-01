import {
  hasActiveTools,
  hasPendingRequests,
  recordUnconfirmedHistoricalOutcome,
  type PromptBlock,
  type ThreadState,
} from "./session_types";
import {
  copyReviewedQueueUpdate,
  queuedAttachmentsNeedReview,
  type ReviewedQueueUpdate,
} from "./recovered_attachments";
import { ERROR_STRINGS } from "./error_strings";
import {
  configurationPauseRevision,
  forgetConfigurationPause,
} from "./configuration_pause";
import { hasUnresolvedAsyncTaskStop } from "./async_tasks";
import { hasActiveCompaction } from "./compaction_activity";
import { hasActiveFork } from "./session_fork_activity";
import {
  composerDrafts,
  hasUnconfirmedLegacyWork,
  type ComposerDraft,
} from "./drafts";
import { STRINGS } from "./strings";
export type QueuePause =
  | "work_disabled"
  | "unavailable"
  | "failed"
  | "uncertain"
  | "stopped"
  | "no_result"
  | null;
export interface PromptAdmission {
  status: "accepted" | "rejected" | "unknown";
  reason?:
    | "send_wait_limit"
    | "send_wait_payload"
    | "send_wait_cancelled"
    | "send_wait_timeout"
    | "background_unconfirmed"
    | "attachment_unavailable"
    | "work_disabled"
    | "unavailable"
    | "uncertain"
    | "failed"
    | "config_blocked"
    | "config_confirmation_required"
    | "config_record_failed"
    | "service_unavailable"
    | "compute_review"
    | "compute_limits"
    | "image_transport_unsupported"
    | "image_model_unsupported"
    | "image_disabled_by_settings"
    | "audio_unknown"
    | "audio_unsupported"
    | "audio_limit"
    | "audio_invalid"
    | "audio_format_unsupported"
    | "audio_duration_limit"
    | "embedded_context_unsupported"
    | "embedded_context_unknown"
    | "permission_scope_unverified";
}
// A limit refusal describes this queued input, not the conversation.
export const limitBlockedInputs = new WeakSet<PromptBlock[]>();

export function pauseQueue(s: ThreadState, reason: QueuePause): void {
  forgetConfigurationPause(s);
  s.queuePaused = reason;
}
export function editableQueuedBlocks(
  state: ThreadState,
  index: number,
  handoffs: WeakSet<PromptBlock[]>,
  shown?: PromptBlock[],
): PromptBlock[] | undefined {
  const blocks = state.queued[index];
  if (
    !blocks ||
    (shown &&
      (shown !== blocks ||
        composerDrafts.read(`queue-edit:${state.key}`).queueEdit)) ||
    handoffs.has(blocks) ||
    (state.submitting && index === 0) ||
    blocks === state.uncertainPrompt
  )
    return;
  return blocks;
}

/** Replace only reviewed attachments on the original entries, as one update. */
export function updateReviewedQueueAttachments(
  state: ThreadState,
  updates: ReviewedQueueUpdate[],
  handoffs: WeakSet<PromptBlock[]>,
): void {
  if (
    composerDrafts.read(`queue-edit:${state.key}`).queueEdit ||
    updates.some(
      ({ index, original, replacement }) =>
        !replacement.length ||
        editableQueuedBlocks(state, index, handoffs) !== original,
    )
  )
    throw new Error(STRINGS.repair.queuedEditBlocked);
  const copies = updates.map(copyReviewedQueueUpdate);
  if (!state.queuePaused)
    pauseQueue(state, state.uncertainPrompt ? "uncertain" : "stopped");
  updates.forEach(({ index }, i) => {
    state.queued[index] = copies[i];
  });
}

/** A late launch is still part of the same conversation. Keep any following
 * input parked, including an item already in local preparation, without
 * cancelling an independent prompt that has actually been handed off. */
export function parkBackgroundWork(thread: ThreadState) {
  recordUnconfirmedHistoricalOutcome(thread);
  thread.historicalOutcomeRestored = "parked";
  if (!thread.queuePaused) pauseQueue(thread, "stopped");
}

export function historyBlocksContinuation(s: ThreadState): boolean {
  return Boolean(
    (s.historicalOutcomeUnknown && s.historicalOutcomeRestored === "parked") ||
    s.historyReplyOnly ||
    s.historyUnavailable ||
    hasUnconfirmedLegacyWork(s.key) ||
    s.openError === ERROR_STRINGS.historyContinuationUnsafe,
  );
}
function canAdmit(s: ThreadState, checkedText = false): boolean {
  return (
    !s.running &&
    !s.submitting &&
    !s.reconnecting &&
    !historyBlocksContinuation(s) &&
    !s.configuring &&
    !s.configError &&
    !s.stopping &&
    !s.uncertainPrompt &&
    !s.connectionOutcomeUnknown &&
    !hasActiveCompaction(s) &&
    !hasActiveFork(s) &&
    !hasUnresolvedAsyncTaskStop(s) &&
    !hasPendingRequests(s) &&
    (!s.permissionConfigId || s.permissionState === "ready") &&
    !s.stopUnconfirmed &&
    (checkedText || !s.conversationAccess) &&
    !s.modelDrift &&
    !s.connectionLost &&
    !s.openError &&
    s.workEnabled
  );
}
export function canSendConversationText(s: ThreadState): boolean {
  return (
    s.identity === "established" &&
    Boolean(
      s.connectionId &&
      s.conversationAccess?.receipt &&
      s.conversationAccess.shortText,
    ) &&
    !s.queued.length &&
    !s.items.length &&
    !s.historicalOutcomeUnknown &&
    (!s.queuePaused || s.queuePaused === "unavailable") &&
    canAdmit(s, true)
  );
}
function canAdmitQueuedInput(s: ThreadState): boolean {
  return canAdmit(s) && !s.queued.some(queuedAttachmentsNeedReview);
}
export function canDrain(s: ThreadState): boolean {
  return !s.queuePaused && s.queued.length > 0 && canAdmitQueuedInput(s);
}
export function canContinueQueue(s: ThreadState): boolean {
  return Boolean(s.queuePaused) && !s.unrecoverable && canAdmitQueuedInput(s);
}
export function captureQueueContinuation(thread: ThreadState) {
  return {
    key: thread.key,
    thread,
    head: thread.queued.at(0),
    pause: thread.queuePaused,
    revision: configurationPauseRevision(thread),
  };
}
export type QueueContinuation = ReturnType<typeof captureQueueContinuation>;
export interface QueueSourceDraft {
  key: string;
  value: ComposerDraft;
  resumePause?: QueueContinuation;
}
export function ownsQueueContinuation(
  s: ThreadState,
  target: QueueContinuation,
) {
  return (
    s.key === target.key &&
    s === target.thread &&
    s.queued[0] === target.head &&
    s.queuePaused === target.pause &&
    configurationPauseRevision(s) === target.revision
  );
}
/** An explicit new message can release an empty pause; existing input stays paused. */
export function canReleaseEmptyQueuePause(
  s: ThreadState,
  blocks?: PromptBlock[],
): boolean {
  return (
    (s.queuePaused === "stopped" ||
      s.queuePaused === "work_disabled" ||
      s.queuePaused === "no_result" ||
      (s.queuePaused === "failed" && s.activeToolCallIds.length === 0)) &&
    s.queued.length === 0 &&
    canAdmit(s) &&
    (!blocks || !queuedAttachmentsNeedReview(blocks))
  );
}

/** Display the two explicit queue actions; never relax admission or settle tools. */
export function canExplainFailedToolQueue(s: ThreadState): boolean {
  return (
    s.queuePaused === "failed" &&
    s.queued.length === 0 &&
    hasActiveTools(s) &&
    !s.sourceError &&
    !s.unrecoverable &&
    !s.historyUnavailable &&
    canAdmit(s)
  );
}
export function removeQueued(s: ThreadState, blocks: PromptBlock[]): void {
  const i = s.queued.indexOf(blocks);
  if (i >= 0) s.queued.splice(i, 1);
}
