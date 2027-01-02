import { useEffect, useRef, useState, type RefObject } from "react";
import {
  captureDraftConfiguration,
  SendConfigurationChanged,
} from "../runtime/config_check";
import {
  beginComposerPendingSend,
  beginSendConfigCheck,
  useSendConfigNotice,
} from "./composer_pending_send";
import {
  attachmentPromptBlocks,
  prepareDraftAttachments,
} from "../runtime/draft_attachments";
import {
  composerDrafts,
  draftPersistence,
  type ComposerDraft,
} from "../runtime/drafts";
import { beginFileChecks } from "../runtime/draft_file_checks";
import { DraftSaveError } from "../runtime/draft_storage";
import { SENDING_STRINGS } from "../runtime/sending_strings";
import {
  threads,
  type PromptBlock,
  type ThreadState,
} from "../runtime/sessions";
import { captureSubmissionStop } from "../runtime/stop_confirmation";
import { uiError, type UiNotice } from "../runtime/ui_error";
import { STRINGS } from "../runtime/strings";

import {
  limitBlockedInputs,
  ownsQueueContinuation,
  type QueueContinuation,
} from "../runtime/queue";
import {
  ComputeHold,
  confirmManualTask,
  reviewQueuedTask,
} from "../runtime/task_intent";
import { useComputeConsent } from "./useComputeConsent";

export type ComposerSend = (
  blocks: PromptBlock[],
  submitted: ComposerDraft,
  resumePause?: QueueContinuation,
) => void | boolean | Promise<void | boolean>;

export function useComposerSend({
  input,
  consentAgents,
  areaRef,
  active = true,
  draftKey,
  errorContext,
  thread,
  busy,
  canSend,
  resumePause,
  queueEditing,
  embedContext,
  sendRequest,
  acceptSendRequest,
  isCurrentDraft,
  isCurrentSelection,
  onBegin,
  onSend,
  onSettled,
  setSendError,
  setSendFailure,
}: {
  input: ComposerDraft;
  consentAgents?: import("../runtime/agents").AgentCardModel[];
  areaRef?: RefObject<HTMLTextAreaElement | null>;
  active?: boolean;
  draftKey: string;
  errorContext: string;
  thread: ThreadState | null;
  busy: RefObject<boolean>;
  canSend: boolean;
  resumePause?: QueueContinuation;
  queueEditing: boolean;
  embedContext: boolean;
  sendRequest?: number;
  acceptSendRequest: boolean;
  isCurrentDraft: () => boolean;
  isCurrentSelection: () => boolean;
  onBegin: () => void;
  onSend?: ComposerSend;
  onSettled: () => void;
  setSendError: (notice: UiNotice | null) => void;
  setSendFailure: (error: unknown) => void;
}) {
  // An editor can stay mounted across a new connection, including one
  // prepared independently while the first attachment check is pending.
  const checking = useRef<{
    cancelled: boolean;
    thread: ThreadState | null;
  } | null>(null);
  if (
    checking.current &&
    (!acceptSendRequest ||
      draftKey !== "new" ||
      checking.current.thread !== thread)
  ) {
    checking.current.cancelled = true;
    checking.current = null;
    busy.current = false;
  }
  const reading = useRef<{ attempt: object; input: ComposerDraft } | null>(
    null,
  );
  const consent = useComputeConsent(consentAgents ?? [], areaRef);
  const approving = useRef<AbortController | null>(null);
  useEffect(
    () => () => approving.current?.abort(),
    [active, thread, draftKey, errorContext],
  );
  // The paused head can be unrelated to the text and files in the editor.
  const [reviewFailure, setReviewFailure] = useState<{
    target: QueueContinuation;
    connection: ThreadState["connectionId"];
    message: string;
  } | null>(null);
  const queueError =
    active &&
    thread &&
    reviewFailure &&
    thread.connectionId === reviewFailure.connection &&
    ownsQueueContinuation(thread, reviewFailure.target) &&
    !thread.connectionOutcomeUnknown &&
    !thread.uncertainPrompt
      ? reviewFailure.message
      : null;
  useEffect(() => {
    if (reviewFailure && !queueError) setReviewFailure(null);
  }, [reviewFailure, queueError]);
  const continueQueue = async (target: QueueContinuation) => {
    if (
      !active ||
      target.thread !== thread ||
      !ownsQueueContinuation(thread, target) ||
      approving.current ||
      busy.current
    )
      return;
    const connection = thread.connectionId;
    const controller = new AbortController();
    approving.current = controller;
    setReviewFailure(null);
    try {
      await reviewQueuedTask(target, controller, consent.askQueued);
    } catch (error) {
      if (
        !controller.signal.aborted &&
        thread.connectionId === connection &&
        ownsQueueContinuation(thread, target)
      )
        setReviewFailure({
          target,
          connection,
          message:
            error instanceof ComputeHold && error.action === "access"
              ? SENDING_STRINGS.reviewQueue
              : uiError(error, STRINGS.repair.sendFailed),
        });
    } finally {
      if (approving.current === controller) approving.current = null;
    }
  };
  const configChanged = useSendConfigNotice(input, errorContext);
  const send = async () => {
    if (!canSend || busy.current || approving.current) return;
    const attempt =
      onSend && draftKey === "new" ? { cancelled: false, thread } : null;
    checking.current = attempt;
    busy.current = true;
    setSendError(null);
    onBegin();
    let submitted = input;
    const generation = composerDrafts.generation(draftKey);
    const submissionStopped = captureSubmissionStop(thread);
    const interactionInterrupted =
      draftPersistence.captureInteractionInterruption();
    const configurationCurrent =
      thread && !thread.conversationAccess && !queueEditing
        ? captureDraftConfiguration(
            thread,
            thread.identity === "draft" ? "all" : "modelAndEffort",
          )
        : null;
    const reportSettings =
      configurationCurrent && thread?.identity === "established"
        ? beginSendConfigCheck(input, errorContext)
        : null;
    const files =
      input.attachments.length &&
      (attempt ||
        queueEditing ||
        (configurationCurrent && thread?.identity === "established"))
        ? beginFileChecks(draftKey, errorContext, input.attachments)
        : null;
    const submissionInterrupted = () =>
      attempt?.cancelled ||
      configurationCurrent?.() === false ||
      submissionStopped() ||
      interactionInterrupted() ||
      Boolean(
        !onSend &&
        thread &&
        (thread.connectionLost || threads.thread(thread.key) !== thread),
      );
    const reportUnsent = (
      unchanged = composerDrafts.read(draftKey) === submitted,
    ) => {
      if (
        !attempt?.cancelled &&
        !submissionStopped() &&
        isCurrentDraft() &&
        isCurrentSelection() &&
        composerDrafts.generation(draftKey) === generation
      ) {
        if (reportSettings && configurationCurrent?.() === false) {
          if (unchanged) reportSettings(composerDrafts.read(draftKey));
        } else setSendError({ message: SENDING_STRINGS.inputChanged });
      }
    };
    let releasePending = () => false;
    try {
      await draftPersistence.flush();
      if (files && !files.current()) return;
      if (submissionInterrupted()) {
        reportUnsent();
        return;
      }
      if (attempt && files) reading.current = { attempt, input };
      const prepared = await prepareDraftAttachments(
        submitted.attachments,
        embedContext,
      );
      if (reading.current?.attempt === attempt) reading.current = null;
      // Returning to the same draft can start a retry before this read settles.
      if (files && !files.current()) return;
      const payload = attachmentPromptBlocks(
        input.text,
        prepared,
        embedContext,
      );
      if (
        composerDrafts.read(draftKey) !== submitted ||
        submissionInterrupted()
      ) {
        reportUnsent();
        return;
      }
      if (!queueEditing) releasePending = beginComposerPendingSend(draftKey);
      submitted = composerDrafts.read(draftKey);
      await draftPersistence.flush();
      // A reopened queue editor can retry during this shared write as well.
      if (queueEditing && files && !files.current()) return;
      if (
        (!queueEditing && composerDrafts.read(draftKey) !== submitted) ||
        submissionInterrupted()
      ) {
        const unchanged = composerDrafts.read(draftKey) === submitted;
        const released = releasePending();
        if (queueEditing || released) {
          reportUnsent(unchanged);
          await draftPersistence.flush();
        }
        return;
      }
      if (!queueEditing && thread?.serviceBinding) {
        const controller = new AbortController();
        approving.current = controller;
        const current = () =>
          active &&
          !submissionInterrupted() &&
          isCurrentSelection() &&
          isCurrentDraft() &&
          !controller.signal.aborted &&
          composerDrafts.generation(draftKey) === generation &&
          composerDrafts.read(draftKey) === submitted;
        try {
          await confirmManualTask(
            thread,
            payload,
            controller.signal,
            current,
            (request, signal) =>
              consent.ask(request, signal, submitted, current, draftKey),
          );
          if (!current()) throw new Error(SENDING_STRINGS.inputChanged);
        } finally {
          if (approving.current === controller) approving.current = null;
        }
      }
      // The owner now decides whether the target can still accept this send.
      checking.current = null;
      let sent: void | boolean = true;
      if (onSend) {
        sent = resumePause
          ? await onSend(payload, submitted, resumePause)
          : await onSend(payload, submitted);
      } else if (thread) {
        await threads.send(thread.key, payload, {
          key: draftKey,
          value: submitted,
          ...(resumePause && { resumePause }),
        });
      }
      if (sent !== false) composerDrafts.clearIfUnchanged(draftKey, submitted);
      const released = releasePending();
      if (sent !== false || released) await draftPersistence.flush();
      onSettled();
    } catch (error) {
      const unchanged = composerDrafts.read(draftKey) === submitted;
      const released = releasePending();
      if (attempt?.cancelled && !(error instanceof DraftSaveError)) return;
      if (attempt && (!isCurrentDraft() || !isCurrentSelection())) return;
      if (files && (!files.current() || files.report(error))) return;
      if (error instanceof SendConfigurationChanged && reportSettings) {
        if (released && unchanged)
          reportSettings(composerDrafts.read(draftKey));
        return;
      }
      if (isCurrentDraft() && isCurrentSelection()) setSendFailure(error);
    } finally {
      if (reading.current?.attempt === attempt) reading.current = null;
      if (checking.current === attempt) checking.current = null;
      if (!attempt?.cancelled && isCurrentDraft()) busy.current = false;
    }
  };
  // The prepared thread can receive a new configuration or connection in
  // place between render and this effect, before send() takes its snapshot.
  const requestInterrupted =
    sendRequest && draftKey === "new"
      ? draftPersistence.captureInteractionInterruption()
      : undefined;
  const requestConnection = thread?.connectionId;
  const requestConfiguration =
    sendRequest && draftKey === "new" && thread?.identity === "draft"
      ? captureDraftConfiguration(thread)
      : undefined;
  const handledRequest = useRef({ sendRequest, draftKey, errorContext });
  useEffect(() => {
    const previous = handledRequest.current;
    handledRequest.current = { sendRequest, draftKey, errorContext };
    if (
      !sendRequest ||
      sendRequest === previous.sendRequest ||
      draftKey !== previous.draftKey ||
      errorContext !== previous.errorContext ||
      !acceptSendRequest
    )
      return;
    if (
      canSend &&
      !requestInterrupted?.() &&
      requestConnection === thread?.connectionId &&
      requestConfiguration?.() !== false
    ) {
      void send();
    } else if (
      (input.text.trim() || input.attachments.length) &&
      !busy.current &&
      !input.sendPending &&
      !input.pendingConversation &&
      !thread?.submitting
    ) {
      setSendError({ message: SENDING_STRINGS.inputChanged });
    }
  }, [sendRequest, draftKey, errorContext, acceptSendRequest, canSend]);
  // Only an explicit send of a changed draft can replace an outstanding file
  // read. A prepared send request, a double click or a pending save cannot.
  const submit = () => {
    const previous = checking.current;
    if (
      canSend &&
      previous &&
      reading.current?.attempt === previous &&
      reading.current.input !== input &&
      composerDrafts.read(draftKey) === input &&
      isCurrentDraft() &&
      isCurrentSelection()
    ) {
      previous.cancelled = true;
      busy.current = false;
    }
    return send();
  };
  return {
    send: submit,
    continueQueue,
    queueError:
      queueError ??
      (active &&
      thread?.queuePaused &&
      !thread.uncertainPrompt &&
      !thread.connectionOutcomeUnknown &&
      limitBlockedInputs.has(thread.queued[0])
        ? SENDING_STRINGS.computeHold.limits
        : null),
    configChanged,
    consentDialog: consent.dialog,
  };
}
