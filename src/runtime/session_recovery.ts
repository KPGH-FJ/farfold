import { isAbsoluteFilePath } from "./file_paths";
import { conversationKey } from "./conversation_key";
import { invoke } from "@tauri-apps/api/core";
import type { OpenInput, OpenResult } from "./sessions";
import type { ServiceIdentity } from "./credentials";
import type { ThreadState } from "./session_types";
import { freshThreadState } from "./session_projection";
import { STRINGS } from "./strings";
import { composerDrafts, draftQueues, hasUnsentWork } from "./drafts";
import { ERROR_STRINGS } from "./error_strings";
import { markRestoredQueueAttachments } from "./recovered_attachments";
import {
  agentOpenError,
  isSessionToolChangePending,
  workDirectoryError,
} from "./ui_error";

export function showHistoricalOutcomeNotice(state: ThreadState): boolean {
  return (
    state.historicalOutcomeUnknown === true &&
    !state.historicalOutcomeNoticeAcknowledged
  );
}

export function canAcknowledgeHistoricalOutcome(state: ThreadState): boolean {
  return (
    showHistoricalOutcomeNotice(state) &&
    !state.reconnecting &&
    state.openError !== ERROR_STRINGS.historyContinuationUnsafe
  );
}

export function acknowledgeHistoricalOutcomeNotice(state: ThreadState): void {
  // A safe open can dismiss an idle historical notice. Parked work still
  // belongs to the unresolved request until its own outcome is known.
  if (
    state.historicalOutcomeRestored === "idle" &&
    state.resumed &&
    state.connectionId &&
    !state.connectionLost &&
    !state.openError &&
    !state.historyUnavailable &&
    !state.historyReplyOnly
  ) {
    state.historicalOutcomeUnknown = false;
  } else state.historicalOutcomeNoticeAcknowledged = true;
}

export function restoreQueue(
  state: ThreadState,
  saved: ReturnType<typeof draftQueues.read>,
): void {
  if (!saved) return;
  state.historicalOutcomeUnknown = saved.outcomeUnknown === true;
  state.queued = saved.blocks;
  markRestoredQueueAttachments(state.queued);
  state.uncertainPrompt =
    saved.uncertainIndex === null
      ? null
      : (saved.blocks[saved.uncertainIndex] ?? null);
  if (saved.blocks.length)
    state.queuePaused = state.uncertainPrompt ? "uncertain" : "stopped";
}

/** Generated only after this app's successful resumed session_open reply. */
export class HistoryReadFailure extends Error {
  constructor(
    readonly reason: "empty" | "incomplete",
    readonly failedKey: string,
  ) {
    super(
      reason === "empty"
        ? STRINGS.repair.historyEmpty
        : STRINGS.repair.historyUnavailable,
    );
  }
}

/** Only this renderer's successful load precheck creates this failure.
 * Keep TypeError identity for the unchanged JSON-conversion boundary. */
class HistoryProjectionFailure extends TypeError {
  readonly reason = "unreadable" as const;
  constructor(
    readonly failedKey: string,
    original: TypeError,
  ) {
    super(STRINGS.repair.historyUnavailable, { cause: original });
  }
}

export function historyProjectionFailure(
  agentId: string,
  result: OpenResult,
  original: TypeError,
): TypeError {
  return new HistoryProjectionFailure(
    conversationKey(agentId, result.cwd, result.nativeSessionId),
    original,
  );
}

export function isHistoryReadFailure(
  error: unknown,
): error is HistoryReadFailure | HistoryProjectionFailure {
  return (
    error instanceof HistoryReadFailure ||
    error instanceof HistoryProjectionFailure
  );
}

export function historyFailureKey(error: unknown): string | undefined {
  return isHistoryReadFailure(error) ? error.failedKey : undefined;
}

/** Validate facts from the actual, privately owned projection. The marker
 * captures readability before following live updates; validation never builds
 * another body or replays an event. */
export function requireReadableProjectedHistory(
  agentId: string,
  result: OpenResult,
  complete: boolean,
  readablePrefix: boolean,
  lost: boolean,
): void {
  if (lost) throw new Error(STRINGS.thread.connectionLost);
  const key = conversationKey(agentId, result.cwd, result.nativeSessionId);
  if (!complete) throw new HistoryReadFailure("incomplete", key);
  if (!readablePrefix) throw new HistoryReadFailure("empty", key);
}

interface RecoveryInput {
  agentId: string;
  cwd: string;
  nativeSessionId?: string;
}

export function recoveryTarget(input: RecoveryInput, result?: OpenResult) {
  const cwd = result?.resumed ? result.cwd : input.cwd;
  const native = input.nativeSessionId ?? "";
  return {
    cwd,
    key: conversationKey(input.agentId, cwd, native),
    originalKey: conversationKey(input.agentId, input.cwd, native),
  };
}

function knownService(value: ServiceIdentity | undefined): boolean {
  return Boolean(
    value &&
    typeof value.id === "string" &&
    value.id &&
    typeof value.model === "string" &&
    value.model &&
    typeof value.fingerprint === "string" &&
    value.fingerprint,
  );
}

/** Preserve body, queues and existing guards; only publish the failed-open facts. */
export function retainRecoveryFailure(
  state: ThreadState,
  error: unknown,
  result?: OpenResult,
): void {
  if (isSessionToolChangePending(error))
    state.sessionToolRecoveryRequired = true;
  let sourceKnown = knownService(state.service);
  if (result?.resumed && result.service !== undefined) {
    state.service = result.service ?? undefined;
    state.serviceContext = result.serviceContext ?? undefined;
    state.serviceBinding = result.serviceBinding;
    // Explicit null is the backend's confirmed existing-settings source.
    // A missing wire slot cannot authorize silently choosing that source.
    sourceKnown = result.service === null || knownService(state.service);
  }
  state.identity = "established";
  state.reconnecting = false;
  state.historyUnavailable = isHistoryReadFailure(error)
    ? { reason: error.reason, sourceKnown }
    : null;
  state.unrecoverable =
    String(error).replace(/^Error:\s*/, "") === STRINGS.thread.notResumable;
  state.openError = isHistoryReadFailure(error)
    ? error.message
    : state.unrecoverable
      ? STRINGS.thread.notResumable
      : (workDirectoryError(error) ??
        agentOpenError(error) ??
        STRINGS.repair.reconnectFailed);
  // A successful load with no observed loss supersedes the old connection flag.
  // Execution uncertainty and all history/config admission guards remain separate.
  if (state.historyUnavailable) {
    state.connectionLost = false;
    // A local failed read cannot declare the old tool identities finished.
    // Only actual subsequent activity/end receipts may update that evidence.
  } else if (!state.unrecoverable) state.connectionLost = true;
}

export function recoveryDraftInput(state: ThreadState | undefined): OpenInput {
  if (
    !state ||
    (!state.modelDrift && !state.unrecoverable && !state.historyUnavailable)
  )
    throw new Error(STRINGS.repair.newDraftFailed);
  if (state.historyUnavailable && !state.historyUnavailable.sourceKnown)
    throw new Error(STRINGS.repair.newDraftFailed);
  return {
    agentId: state.agentId,
    cwd: state.cwd,
    service: state.service,
    fresh: true,
  };
}

/** A failed frontend admission still leaves its acknowledged backend route open. */
export async function closeRecoveryRoute(
  state: ThreadState,
): Promise<"service-reconnect" | undefined> {
  const reread = state.historyUnavailable || state.historyReplyOnly;
  if (!reread && !state.sourceError) return;
  const reconnectConnectionId =
    state.sourceError && !reread ? state.connectionId : undefined;
  try {
    await invoke("session_close", {
      agentId: state.agentId,
      cwd: state.cwd,
      sessionId: state.nativeSessionId,
      ...(reread ? { allowAlreadyClosed: true } : {}),
      ...(reconnectConnectionId && { reconnectConnectionId }),
    });
    if (reconnectConnectionId && knownService(state.service))
      return "service-reconnect";
  } catch (error) {
    if (reconnectConnectionId && state.connectionId === reconnectConnectionId)
      state.openError = agentOpenError(error) ?? state.openError;
    throw error;
  }
}

/** This only decides whether to validate cwd; it never selects a state by native id. */
const cwdValidationFailed = Symbol("cwdValidationFailed");
type ValidationPlaceholder = ThreadState & { [cwdValidationFailed]?: true };

export function needsCanonicalRecovery(
  input: OpenInput,
  states: ReadonlyMap<string, ThreadState>,
): boolean {
  if (!input.nativeSessionId) return false;
  const exact = states.get(
    conversationKey(input.agentId, input.cwd, input.nativeSessionId),
  );
  return Boolean(
    (exact?.openError &&
      !exact.historyUnavailable &&
      (exact as ValidationPlaceholder)[cwdValidationFailed]) ||
    (!exact &&
      [...states.values()].some(
        (state) =>
          state.agentId === input.agentId &&
          (state.resumed || state.historyUnavailable),
      )),
  );
}

function hasSavedRecoveryWork(key: string): boolean {
  return (
    hasUnsentWork(key) ||
    draftQueues.hasUnconfirmedOutcome(key) ||
    [`session:${key}`, `queue-edit:${key}`, `resend:${key}`].some(
      (draftKey) => {
        const draft = composerDrafts.read(draftKey);
        return draft.sendPending || draft.pendingConversation;
      },
    )
  );
}

/** A local saved payload stays with its exact original conversation. */
export function recoveryOpenOwnership(
  input: OpenInput,
  previous?: ThreadState,
) {
  if (!input.nativeSessionId) return {};
  const key = conversationKey(input.agentId, input.cwd, input.nativeSessionId);
  return {
    ...((input.preserveWorkLocation ||
      previous?.connectionId ||
      previous?.resumed ||
      previous?.historyUnavailable ||
      hasSavedRecoveryWork(key)) && { expectedSessionKey: key }),
    ...(draftQueues.hasUnconfirmedOutcome(key) && { outcomeUnconfirmed: true }),
  };
}

/** Only a default failed placeholder is disposable; input lives in separate stores too. */
function emptyFailedPlaceholder(state: ThreadState): boolean {
  const baseline = freshThreadState(
    state.key,
    state.agentId,
    state.cwd,
    state.nativeSessionId,
  );
  baseline.identity = "established";
  baseline.openError = state.openError;
  const unchanged = Object.entries(state).every(([key, value]) => {
    const initial = baseline[key as keyof ThreadState];
    return (
      value === initial ||
      (Array.isArray(value) &&
        Array.isArray(initial) &&
        !value.length &&
        !initial.length)
    );
  });
  return unchanged && !hasSavedRecoveryWork(state.key);
}

/** Read only the existing command's validated cwd, without applying its work policy. */
export async function canonicalRecoveryOpen(
  input: OpenInput,
  states: Map<string, ThreadState>,
  open: (input: OpenInput) => Promise<ThreadState>,
  failed: (
    key: string,
    agent: string,
    cwd: string,
    native: string,
    error: string,
    unrecoverable?: boolean,
    preserveQueues?: boolean,
  ) => ThreadState,
): Promise<ThreadState> {
  const native = input.nativeSessionId;
  if (!native) throw new Error(STRINGS.repair.reconnectFailed);
  const key = conversationKey(input.agentId, input.cwd, native);
  const original = states.get(key);
  let cwd: string;
  try {
    const value = await invoke<{ cwd?: unknown } | null>("agent_work_get", {
      cwd: input.cwd,
      forHistory: true,
    });
    if (
      typeof value?.cwd !== "string" ||
      !isAbsoluteFilePath(value.cwd) ||
      value.cwd.includes("\0")
    )
      throw new Error(STRINGS.repair.reconnectFailed);
    cwd = value.cwd;
  } catch (error) {
    if (original && states.get(key) !== original) throw error;
    const placeholder = failed(
      key,
      input.agentId,
      input.cwd,
      native,
      workDirectoryError(error) ??
        agentOpenError(error) ??
        STRINGS.repair.reconnectFailed,
      false,
      true,
    );
    (placeholder as ValidationPlaceholder)[cwdValidationFailed] = true;
    throw error;
  }
  if (original && states.get(key) !== original)
    throw new Error(STRINGS.repair.reconnectFailed);
  const placeholder = states.get(key);
  if (cwd !== input.cwd) {
    const message =
      input.preserveWorkLocation || hasSavedRecoveryWork(key)
        ? ERROR_STRINGS.savedWorkLocationChanged
        : placeholder && !emptyFailedPlaceholder(placeholder)
          ? STRINGS.repair.historyTargetHasContent
          : null;
    if (message) {
      failed(key, input.agentId, input.cwd, native, message, false, true);
      throw new Error(message);
    }
    if (placeholder) states.delete(key);
  }
  return open({ ...input, cwd });
}
