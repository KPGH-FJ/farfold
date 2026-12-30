import { canReceiveConnectionTail } from "./connection_close";
import {
  receiveToolMedia,
  rememberToolMediaSource,
} from "./session_tool_media";
import { invoke } from "@tauri-apps/api/core";
import { threadProgramAuthentication } from "./authentication";
import { observeDesktopNotification } from "./desktop_notifications";
import { appendToolOutput } from "./artifacts";
import { receiveFileInput } from "./tool_file_input";
import { applyConfigCheck, type ConfigCheck } from "./config_check";
import { receiveAsyncTasks } from "./async_tasks";
import { receiveWorkActivity } from "./session_work_activity";
import { receiveProgramStatus } from "./program_status";
import { receiveMessageUsage } from "./message_usage";
import { hasActiveFork, receiveForkActivity } from "./session_fork_activity";
import { replacePermissionEffect } from "./permission_effect";
import { retainReportedDetails } from "./reported_details";
import { hasOwnUpdate, isHistoryMarkerShape } from "./session_open_replay";
import { conversationReadState } from "./conversation_read_state";
import {
  historyBlocksContinuation,
  parkBackgroundWork,
  pauseQueue,
  removeQueued,
} from "./queue";
import { STRINGS } from "./strings";
import { forgetSessionIdentity } from "./session_identity_types";
import { receiveSessionUsage } from "./session_usage_notification";
import { type ThreadState, type ToolContent } from "./session_types";
import type { PromptRequestOwner } from "./prompt_admission";
import {
  applyUpdate,
  nextItemId,
  applyTurnEnd,
  applyConnectionLost,
  applyPermissionRequest,
  withdrawReportedPermissionInput,
  normalizeConfigOptions,
  replaceConfigOptions,
  clearPendingRequests,
  expirePendingRequest,
  completeElicitation,
  applyElicitation,
  pushRaw,
  pushRawSessionEvent,
  pushNotification,
  isKnownConfigUpdate,
} from "./session_projection";

export interface SessionEventEffects {
  owns(): boolean;
  promptOwner(): PromptRequestOwner | undefined;
  configurationChanging(): boolean;
  configurationOptionsReceived?(): void;
  receiveConfigCheck(check: ConfigCheck): boolean;
  finishActivity(): void;
  permissionChanged(): void;
  clearStop(): void;
  closeChannel(): void;
  emit(): void;
  drain(): void;
  refresh(): void;
  schedule(): void;
}

/** One event reducer for private historical projection and the published view.
 * Only an installed view receives effects; hidden work never emits, writes
 * metadata, sends queued input or creates external execution authority. */
export function applySessionEvent(
  s: ThreadState,
  event: unknown,
  live: boolean,
  effects?: SessionEventEffects,
  activityConnectionId?: string,
): void {
  const media = receiveToolMedia(s, event, effects?.owns, activityConnectionId);
  if (media) {
    if (live && effects?.owns()) {
      conversationReadState.receiveToolMedia(
        s.key,
        media.priorReadableContent,
        media.call.content,
      );
      effects.emit();
    }
    return;
  }
  if (!event || typeof event !== "object") return;
  const e = event as Record<string, unknown>;
  if (
    [
      "toolMedia",
      "historyToolSupplement",
      "historyToolSupplementStatus",
    ].includes(String(e.kind)) &&
    !hasOwnUpdate(e)
  ) {
    pushRaw(s, e);
    effects?.emit();
    return;
  }
  if (receiveSessionUsage(s, e, effects?.owns, activityConnectionId)) {
    if (live && effects?.owns()) effects.emit();
    return;
  }
  // Recognized live-only hints cannot be smuggled into history by an own
  // `update` field. The original envelope has already traversed the event bus.
  if (receiveProgramStatus(s, e, live, effects?.owns, activityConnectionId)) {
    if (live && effects?.owns()) effects.emit();
    return;
  }
  if (receiveMessageUsage(s, e, effects?.owns, activityConnectionId)) {
    if (live && effects?.owns()) effects.emit();
    return;
  }
  const updateEnvelope = hasOwnUpdate(e);
  const kind = updateEnvelope ? undefined : e.kind;
  // The ended process can still deliver its final output but cannot receive a decision.
  if (
    live &&
    s.connectionLost &&
    (kind === "permissionRequest" || kind === "elicitation")
  ) {
    s.connectionOutcomeUnknown = true;
    effects?.emit();
    return;
  }
  if (kind === "toolResultUnconfirmed" || kind === "toolResultInterrupted") {
    if (
      (!live || !effects || effects.owns()) &&
      (activityConnectionId === undefined ||
        activityConnectionId === s.connectionId) &&
      receiveReportedToolOutcome(s, e, kind, live && !!effects)
    )
      effects?.emit();
    return;
  }
  // The source event already traversed the session event channel. Its
  // separate display update owns rendering and interaction state.
  if (kind === "notification" && e.method === "_farfold/session/native_event")
    return;
  if (kind === "ownedToolStop") {
    if (
      live &&
      effects?.owns() &&
      (activityConnectionId === undefined ||
        activityConnectionId === s.connectionId) &&
      receiveOwnedToolStop(s, e)
    ) {
      effects.finishActivity();
      effects.emit();
    }
    return;
  }
  if (kind === "ownedTerminalExit") {
    if (Object.hasOwn(e, "sessionId")) {
      pushRaw(s, e);
      effects?.emit();
    } else if (
      live &&
      effects?.owns() &&
      (activityConnectionId === undefined ||
        activityConnectionId === s.connectionId) &&
      receiveOwnedTerminalExit(s, e)
    )
      effects.emit();
    return;
  }
  if (kind === "promptOffered") {
    if (
      live &&
      effects?.owns() &&
      !s.connectionLost &&
      (activityConnectionId === undefined ||
        activityConnectionId === s.connectionId) &&
      Object.keys(e).length === 4 &&
      e.sessionId === s.nativeSessionId &&
      e.connectionId === s.connectionId &&
      effects.promptOwner()?.observeStreamOffer(e.promptReceiptId)
    )
      return;
    pushRaw(s, e);
    effects?.emit();
    return;
  }
  const endingOwner = kind === "turnEnd" ? effects?.promptOwner() : undefined;
  // Validate before projection can treat work evidence as ours.
  // Unknown Agent envelopes and foreign receipts remain raw observations.
  if (
    ((kind === "turnEnd" || kind === "toolActivity") &&
      Object.hasOwn(e, "sessionId")) ||
    (kind === "turnEnd" &&
      (endingOwner
        ? !endingOwner.ending(e.promptReceiptId)
        : historyBlocksContinuation(s) ||
          s.uncertainPrompt ||
          s.connectionOutcomeUnknown ||
          s.stopUnconfirmed))
  ) {
    pushRaw(s, e);
    effects?.emit();
    return;
  }
  if (effects)
    observeDesktopNotification(s, updateEnvelope ? {} : e, live, effects.owns);
  if (kind === "configOptions") {
    effects?.configurationOptionsReceived?.();
    if (!effects?.configurationChanging())
      replaceConfigOptions(
        s,
        normalizeConfigOptions(e.options),
        e.modern !== false,
      );
  } else if (kind === "configCheck") {
    if ((e.check as ConfigCheck | undefined)?.status !== "ready")
      forgetSessionIdentity(s);
    if (!effects?.receiveConfigCheck(e.check as ConfigCheck))
      applyConfigCheck(s, e.check as ConfigCheck);
  } else if (kind === "asyncTasks") {
    if (!receiveAsyncTasks(s, e)) return;
    effects?.finishActivity();
  } else if (kind === "forkActivity") {
    if (!receiveForkActivity(s, e)) return;
  } else if (
    !updateEnvelope &&
    receiveWorkActivity(s, e, activityConnectionId, effects?.promptOwner)
  ) {
    effects?.finishActivity();
  } else if (kind === "permissionState") {
    // Only the explicit setter's matching reply may enable sending. A late
    // event can report state, but never undo an unknown result locally.
    if (typeof e.permissionConfigId === "string")
      s.permissionConfigId = e.permissionConfigId;
    replacePermissionEffect(s, e.permissionEffect);
    if (e.permissionState === "unknown" || e.permissionState === "required") {
      effects?.permissionChanged();
      s.permissionState = e.permissionState;
      pauseQueue(s, s.uncertainPrompt ? "uncertain" : "stopped");
    }
  } else if (kind === "permissionRequest") {
    applyPermissionRequest(s, {
      requestId: String(e.requestId ?? ""),
      toolCall: e.toolCall,
      options: e.options,
      request: e.request,
      reportedToolInput: e.reportedToolInput,
      terminalCommand: e.terminalCommand,
    });
  } else if (kind === "turnEnd") {
    const owner = endingOwner;
    if (!s.running && !s.uncertainPrompt && !s.connectionOutcomeUnknown) return;
    effects?.clearStop();
    if (
      live &&
      effects?.owns() &&
      owner &&
      (activityConnectionId === undefined ||
        activityConnectionId === s.connectionId) &&
      e.rejectedBeforeStart === true &&
      e.error === "SERVICE_UNAVAILABLE" &&
      !e.stopReason &&
      !e.failure &&
      !e.resultUnconfirmed &&
      owner.restoreUnsubmitted()
    ) {
      owner.end();
      forgetSessionIdentity(s);
      s.sourceError = true;
      s.openError = STRINGS.service.unsubmitted;
      pauseQueue(s, s.connectionOutcomeUnknown ? "uncertain" : "unavailable");
      effects.emit();
      effects.finishActivity();
      effects.refresh();
      return;
    }
    const delivered =
      owner &&
      typeof e.stopReason === "string" &&
      [
        "end_turn",
        "max_tokens",
        "max_turn_requests",
        "refusal",
        "cancelled",
      ].includes(e.stopReason);
    if (delivered && s.uncertainPrompt) {
      removeQueued(s, s.uncertainPrompt);
      s.uncertainPrompt = null;
    }
    const result = applyTurnEnd(s, {
      stopReason: typeof e.stopReason === "string" ? e.stopReason : undefined,
      error: typeof e.error === "string" ? e.error : undefined,
      failure: e.failure,
      usage: e.usage,
      resultUnconfirmed: e.resultUnconfirmed === true,
      requestOutcomeUnknown: !!owner && !delivered,
      failedWorkCloseAvailable:
        live && owner && e.failedWorkCloseAvailable === true ? true : undefined,
    });
    if (live && effects?.owns() && owner && result === "background_unknown")
      parkBackgroundWork(s);
    if (owner) {
      if (delivered) {
        // A known terminal reason confirms delivery before IPC settles.
        owner.confirmDelivery();
        owner.end();
      } else {
        s.connectionOutcomeUnknown = true;
        pauseQueue(s, "uncertain");
      }
    }
    if (effects && e.error === "AUTH_REQUIRED")
      threadProgramAuthentication(s)?.observe(
        s.cwd,
        e.error,
        s.serviceContext,
        "request",
      );
    else if (
      effects &&
      !e.error &&
      !e.failure &&
      e.resultUnconfirmed !== true &&
      e.stopReason === "end_turn" &&
      (result === "reply" || result === "tool")
    )
      threadProgramAuthentication(s)?.observe(
        s.cwd,
        undefined,
        s.serviceContext,
        "request",
      );
    effects?.emit();
    effects?.finishActivity();
    effects?.drain();
    effects?.refresh();
    return;
  } else if (kind === "serviceUnavailable" || kind === "deliveryUnavailable") {
    forgetSessionIdentity(s);
    s.sourceError = true;
    s.openError =
      typeof e.message === "string"
        ? e.message
        : kind === "deliveryUnavailable"
          ? STRINGS.repair.deliveryInterrupted
          : STRINGS.repair.requestFailed;
    pauseQueue(s, "unavailable");
  } else if (kind === "connectionLost") {
    if (hasActiveFork(s) && s.forkOperation) s.forkOperation.status = "unknown";
    replacePermissionEffect(s, undefined);
    effects?.clearStop();
    effects?.promptOwner()?.end();
    if (
      live &&
      e.stdoutIncomplete === true &&
      s.connectionId &&
      s.incompleteOutputConnectionId !== s.connectionId
    ) {
      s.incompleteOutputConnectionId = s.connectionId;
      s.items.push({
        kind: "notice",
        id: nextItemId(),
        message: STRINGS.thread.incompleteOutput,
        time: Date.now(),
      });
    }
    applyConnectionLost(s, e.closeReason);
    effects?.closeChannel();
    pauseQueue(s, s.uncertainPrompt ? "uncertain" : "unavailable");
  } else if (kind === "interactionsCancelled") {
    clearPendingRequests(s);
  } else if (kind === "interactionExpired") {
    expirePendingRequest(s, String(e.requestId ?? ""));
  } else if (kind === "elicitationUnavailable") {
    pushRaw(s, e.params, STRINGS.repair.unsupportedInquiry);
    pauseQueue(s, "unavailable");
  } else if (kind === "elicitationComplete") {
    completeElicitation(s, e);
  } else if (kind === "elicitation") {
    applyElicitation(s, e);
  } else if (kind === "toolOutput") {
    if (appendToolOutput(s, e))
      withdrawReportedPermissionInput(s, e.toolCallId);
  } else if (kind === "toolFileInput") {
    receiveFileInput(s, e);
  } else if (kind === "notification") {
    pushNotification(s, { method: e.method, params: e.params });
  } else if (kind === "session_history_complete") {
    if (!isHistoryMarkerShape(e)) pushRaw(s, e);
  } else if (updateEnvelope || e.update !== undefined) {
    const update = e.update as DisplayUpdate | null;
    const foreign =
      (e.sessionId !== undefined && e.sessionId !== s.nativeSessionId) ||
      (activityConnectionId !== undefined &&
        activityConnectionId !== s.connectionId);
    const promptEffects =
      live &&
      effects?.owns() &&
      (s.running || s.submitting || s.uncertainPrompt)
        ? effects
        : undefined;
    // While saving or waiting, this connection can still deliver work
    // from a previous request. Progress alone is not an ordered handoff.
    const beforePrompt =
      promptEffects &&
      (s.promptSubmission?.dispatched === false ||
        promptEffects.promptOwner()?.hasPendingPreparation());
    if (promptEffects && (foreign || earlierReply(s, update, beforePrompt))) {
      // A foreign update or a repeated earlier ID cannot produce a result,
      // release queued input or complete the current notification.
      pushRawSessionEvent(s, e);
      const retained = s.items.at(-1);
      if (
        !foreign &&
        retained?.kind === "raw" &&
        typeof update?.messageId === "string"
      )
        retained.earlierReplyId = update.messageId;
      promptEffects.emit();
      return;
    }
    if (
      [
        "config_option_update",
        "current_model_update",
        "current_mode_update",
      ].includes(String(update?.sessionUpdate))
    )
      effects?.configurationOptionsReceived?.();
    if (update?.sessionUpdate === "config_option_update") {
      if (!isKnownConfigUpdate(e.update))
        pushRaw(s, e.update, "config_option_update");
      retainReportedDetails(s, e.update, e);
      effects?.emit();
      return;
    }
    const updateCallId = update?.toolCallId;
    const previousTool =
      typeof updateCallId === "string"
        ? s.items.find(
            (item) =>
              item.kind === "tool" && item.call.toolCallId === updateCallId,
          )
        : undefined;
    const previousContent: readonly ToolContent[] =
      previousTool?.kind === "tool" ? previousTool.call.content : [];
    try {
      const call = applyUpdate(s, e.update, e);
      // Keep the original card, including later output and safety hints.
      // A completion after the offer still belongs to this same tool.
      if (call && !previousTool && beforePrompt) call.beforePrompt = true;
      rememberToolMediaSource(
        s,
        e,
        call,
        effects?.owns,
        activityConnectionId,
        previousContent,
      );
      if (
        live &&
        effects?.owns() &&
        e.sessionId === s.nativeSessionId &&
        canReceiveConnectionTail(s) &&
        (activityConnectionId === undefined ||
          activityConnectionId === s.connectionId)
      ) {
        if (call)
          conversationReadState.receiveToolMedia(
            s.key,
            previousContent,
            call.content,
          );
        if (
          s.promptAdmission?.phase === "offered" &&
          !beforePrompt &&
          !s.promptAdmission.processing &&
          ((update?.sessionUpdate === "agent_message_chunk" &&
            update.content?.type === "text" &&
            typeof update.content.text === "string" &&
            update.content.text.trim()) ||
            (call &&
              !previousTool &&
              update?.sessionUpdate === "tool_call" &&
              call.toolCallId.trim()))
        )
          effects.promptOwner()?.observeProcessing();
      }
    } catch (error) {
      // A local conversion of ordinary Agent JSON must not strand Tauri's
      // ordered Channel index. Keep the entire envelope as opaque data.
      // History preparation still fails at its original transaction boundary;
      // no working/unknown/receipt/permission owner is retired by this fallback.
      if (!live || !(error instanceof TypeError)) throw error;
      pushRawSessionEvent(s, e);
      effects?.emit();
      return;
    }
    if (effects && live) conversationReadState.receiveUpdate(s.key, e.update);
    if (update?.sessionUpdate === "tool_call_update") effects?.finishActivity();
    if (
      [
        "user_message_chunk",
        "agent_message_chunk",
        "agent_thought_chunk",
      ].includes(String(update?.sessionUpdate)) &&
      update?.content?.type === "text" &&
      typeof update.content.text === "string"
    ) {
      effects?.schedule();
      return;
    }
    if (effects) flushSessionMetadata(s, effects.refresh);
  }
  effects?.emit();
}

interface DisplayUpdate {
  sessionUpdate?: unknown;
  messageId?: unknown;
  toolCallId?: unknown;
  content?: { type?: unknown; text?: unknown };
}
function earlierReply(
  s: ThreadState,
  update: DisplayUpdate | null,
  beforePrompt?: boolean,
): boolean {
  if (update?.sessionUpdate !== "agent_message_chunk") return false;
  if (beforePrompt) return true;
  // ACP v1 permits an absent or null ID on a live reply.
  if (update.messageId == null) return false;
  const id = update.messageId;
  if (typeof id !== "string" || !id.trim()) return true;
  const tail = s.items.at(-1);
  if (
    s.items.length > s.roundItemBase &&
    tail?.kind === "agent" &&
    tail.messageId === id
  )
    return false;
  return s.items.some(
    (entry, i) =>
      (entry.kind === "raw" && entry.earlierReplyId === id) ||
      (i < s.roundItemBase && entry.kind === "agent" && entry.messageId === id),
  );
}

function receiveReportedToolOutcome(
  thread: ThreadState,
  event: Record<string, unknown>,
  kind: "toolResultUnconfirmed" | "toolResultInterrupted",
  live: boolean,
): boolean {
  const { connectionId, sessionId, toolCallId } = event;
  const background =
    kind === "toolResultUnconfirmed" && event.background === true;
  if (
    Object.keys(event).length !== (background ? 5 : 4) ||
    !thread.connectionId ||
    connectionId !== thread.connectionId ||
    sessionId !== thread.nativeSessionId ||
    thread.connectionLost ||
    thread.historyUnavailable ||
    typeof toolCallId !== "string" ||
    !toolCallId
  )
    return false;
  const items = thread.items.filter(
    (item) => item.kind === "tool" && item.call.toolCallId === toolCallId,
  );
  const item = items[0];
  if (
    items.length !== 1 ||
    item?.kind !== "tool" ||
    (item.call.kind !== "execute" &&
      !(live && background && item.call.kindOmitted))
  )
    return false;
  if (kind === "toolResultUnconfirmed" && item.call.status === "completed") {
    item.call.resultUnconfirmed = background
      ? "background"
      : (item.call.resultUnconfirmed ?? true);
    // A confirmed launch can first appear before, during or after a
    // response. The live connection owns the safety hold in every case.
    // Only an actual round result can attribute the tool to that input.
    if (live && background) parkBackgroundWork(thread);
    return true;
  }
  if (
    kind === "toolResultInterrupted" &&
    item.call.status === "failed" &&
    !item.call.historyOutcome
  ) {
    item.call.historyOutcome = "interrupted";
    return true;
  }
  return false;
}

function receiveOwnedToolStop(
  thread: ThreadState,
  event: Record<string, unknown>,
): boolean {
  const stop = thread.ownedTerminalStop;
  const { connectionId, sessionId, receiptId, toolCallId } = event;
  if (
    Object.keys(event).length !== 5 ||
    thread.connectionLost ||
    thread.historyUnavailable ||
    !stop?.settledId ||
    thread.connectionId !== stop.connectionId ||
    connectionId !== stop.connectionId ||
    sessionId !== thread.nativeSessionId ||
    receiptId !== stop.promptReceiptId ||
    typeof toolCallId !== "string" ||
    !toolCallId
  )
    return false;

  const settled = thread.items.find(({ id }) => id === stop.settledId);
  if (
    settled?.kind !== "settled" ||
    settled.status !== "stopped" ||
    settled.stopReason !== "cancelled" ||
    settled.replyReceived === undefined
  )
    return false;

  const [item, duplicate] = thread.items.filter(
    (item) => item.kind === "tool" && item.call.toolCallId === toolCallId,
  );
  if (
    item?.kind !== "tool" ||
    duplicate ||
    !settled.artifactToolItemIds?.includes(item.id) ||
    item.call.historyOutcome ||
    (item.call.status !== "pending" && item.call.status !== "in_progress")
  )
    return false;

  // Confirm only this tool's display and activity. Its protocol update, the
  // reply, and the paused queue retain their independent evidence.
  item.call.historyOutcome = "interrupted";
  thread.activeToolCallIds = thread.activeToolCallIds.filter(
    (id) => id !== toolCallId,
  );
  return true;
}

function receiveOwnedTerminalExit(
  thread: ThreadState,
  event: Record<string, unknown>,
): boolean {
  const stop = thread.ownedTerminalStop;
  const terminalId = event.terminalId;
  if (
    !stop ||
    !canReceiveConnectionTail(thread) ||
    thread.connectionId !== stop.connectionId ||
    event.promptReceiptId !== stop.promptReceiptId ||
    typeof terminalId !== "string" ||
    !terminalId ||
    (Object.hasOwn(event, "exitCode") &&
      !Number.isSafeInteger(event.exitCode)) ||
    (Object.hasOwn(event, "signal") && !Number.isSafeInteger(event.signal)) ||
    stop.terminalIds.has(terminalId)
  )
    return false;
  if (stop.settledId) {
    const item = thread.items.find(({ id }) => id === stop.settledId);
    if (item?.kind !== "settled") return false;
    item.ownedTerminalExitCount = stop.terminalIds.size + 1;
  }
  stop.terminalIds.add(terminalId);
  return true;
}

/** One metadata write after the accepted view has an actual live owner. */
export function flushSessionMetadata(
  s: ThreadState,
  refresh: () => void,
): void {
  if (!s.metaDirty) return;
  s.metaDirty = false;
  void invoke("session_touch", {
    agentId: s.agentId,
    cwd: s.cwd,
    sessionId: s.nativeSessionId,
    expectedSessionKey: s.key,
    title: s.title,
    configOptions: null,
  })
    .then(refresh)
    .catch(() => undefined);
}
