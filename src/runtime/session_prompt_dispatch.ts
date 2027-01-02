import { automaticFirstSend, dispatchInput } from "./intent_input";
import { invoke } from "@tauri-apps/api/core";
import { beginSuccessDesktopNotification } from "./desktop_notifications";
import { acceptedSessionIndex } from "./accepted_session_index";
import { archiveActivity } from "./archive_activity";
import { unconfirmedCompactionOutcome } from "./compaction_activity";
import { composerDrafts, draftPersistence } from "./drafts";
import { validateQueuedAttachments } from "./draft_attachments";
import {
  localMessageAttachments,
  wirePromptBlocks,
  titleFromBlocks,
  promptText,
  promptRejectionItem,
  attachmentRejectionNotice,
} from "./prompt_blocks";
import {
  canContinueQueue,
  canDrain,
  limitBlockedInputs,
  parkBackgroundWork,
  pauseQueue,
  removeQueued,
  type PromptAdmission,
} from "./queue";
import { nextItemId, sealStreams } from "./session_projection";
import { forgetSessionIdentity } from "./session_identity_types";
import { STRINGS } from "./strings";
import { PROMPT_ADMISSION } from "./prompt_admission_strings";
import { uiError } from "./ui_error";
import {
  hasActiveWork,
  type ThreadState,
  type ThreadItem,
} from "./session_types";
import {
  captureSubmissionStop,
  type StopConfirmation,
} from "./stop_confirmation";
import {
  PromptRequestOwner,
  captureWaitingEditor,
  returnFirstPromptDraft,
  firstPromptConfigurationCurrent,
  captureFirstPromptDelivery,
} from "./prompt_admission";
type SendAdmission = PromptAdmission | { status: "queued" };
export interface PromptHooks {
  thread(key: string): ThreadState | undefined;
  emit(key?: string): void;
  stop: StopConfirmation;
  owners: WeakMap<ThreadState, PromptRequestOwner>;
  routeCurrent(s: ThreadState): boolean;
  pendingRouteChange(s: ThreadState): Promise<void> | undefined;
  retireDraft(s: ThreadState): void;
  discardDraft(s: ThreadState, connectionId: string): void;
  refreshIndex(): Promise<unknown>;
  finishArchive(s: ThreadState): void;
  drain(key: string): Promise<SendAdmission>;
  ownsContinuation?(): boolean;
}

// A retained editor owns the cancelled input. Wait for its save and the
// queue update before retiring only the empty draft for the same connection.
async function discardWithdrawnDraft(
  s: ThreadState,
  connectionId: string,
  hooks: PromptHooks,
) {
  await draftPersistence.flush();
  if (
    hooks.thread(s.key) === s &&
    s.connectionId === connectionId &&
    s.queuePaused === "stopped"
  )
    hooks.discardDraft(s, connectionId);
}

export async function drainPrompt(
  key: string,
  hooks: PromptHooks,
): Promise<SendAdmission> {
  const s = hooks.thread(key);
  const { ownsContinuation } = hooks;
  const canDispatch = ownsContinuation ? canContinueQueue : canDrain;
  if (
    !s ||
    !hooks.routeCurrent(s) ||
    !s.queued.length ||
    ownsContinuation?.() === false ||
    !canDispatch(s) ||
    composerDrafts.read(`queue-edit:${key}`).queueEdit
  )
    return { status: "queued" };
  const interactionInterrupted =
    draftPersistence.captureInteractionInterruption();
  if (interactionInterrupted()) {
    if (!s.queuePaused) {
      pauseQueue(s, "stopped");
      hooks.emit(key);
    }
    return { status: "queued" };
  }
  const blocks = s.queued[0];
  limitBlockedInputs.delete(blocks);
  const stopped = captureSubmissionStop(s);
  const finishPreparation = hooks.stop.prepare(s);
  const submission = {
    blocks,
    connectionId: s.connectionId,
    dispatched: false,
    deliveryConfirmed: false,
  };
  s.promptSubmission = submission;
  s.submitting = true;
  s.running = false;
  const firstPrompt = s.identity === "draft";
  // The one-use preparation expires before an unknown result's late stop.
  const automatic = firstPrompt && automaticFirstSend(blocks);
  const needsTitle =
    !s.title &&
    (firstPrompt ||
      ((s.workspaceWriteVerified === true || s.readOnlyWorkVerified === true) &&
        !s.items.some((entry) => entry.kind === "user")));
  sealStreams(s);
  const text = promptText(blocks);
  const item: ThreadItem = {
    kind: "user",
    deliveryPending: true,
    id: nextItemId(),
    text,
    attachments: [],
    streaming: false,
    time: Date.now(),
  };
  s.promptSubmission.item = item;
  s.items.push(item);
  s.roundItemBase = s.items.length;
  delete s.ownedTerminalStop;
  beginSuccessDesktopNotification(s, () => hooks.thread(key) === s);
  hooks.emit();
  const receivedEnding = () =>
    s.items
      .slice(s.roundItemBase)
      .some(
        (entry) =>
          entry.kind === "settled" && entry.replyReceived !== undefined,
      );
  const preparationRevoked = () =>
    !submission.dispatched &&
    (s.promptSubmission !== submission || ownsContinuation?.() === false);
  const canPrepare = () =>
    hooks.thread(key) === s &&
    s.queued[0] === blocks &&
    !preparationRevoked() &&
    !stopped() &&
    !interactionInterrupted();
  const reject = (
    reason: PromptAdmission["reason"],
    retryable = false,
  ): PromptAdmission => {
    if (firstPrompt && hooks.thread(key) === s && s.identity === "draft")
      returnFirstPromptDraft(
        s,
        submission,
        retryable ? "retryable" : "rejected",
      );
    return { status: "rejected", reason };
  };
  const rejectPreparation = (): SendAdmission => {
    s.running = false;
    s.items = s.items.filter((entry) => entry !== item);
    if (s.uncertainPrompt === blocks) s.uncertainPrompt = null;
    if (firstPrompt) s.identity = "draft";
    if (interactionInterrupted() && !s.queuePaused) pauseQueue(s, "stopped");
    return reject("unavailable");
  };
  const withdrawPendingDisplay = (
    result: PromptAdmission,
    returnedToEditor = false,
  ) => {
    hooks.owners.get(s)?.end();
    hooks.stop.clear(key);
    s.stopping = false;
    s.stopUnconfirmed = false;
    s.items = s.items.filter((entry) => entry !== item);
    if (!automatic && result.reason === "compute_limits") {
      limitBlockedInputs.add(blocks);
      return;
    }
    const notice = promptRejectionItem(result, nextItemId);
    // The unbound editor already reports a definite rejection. Do not
    // make an otherwise empty temporary conversation non-discardable.
    if (notice && (returnedToEditor || !automatic)) {
      if (returnedToEditor) notice.message = PROMPT_ADMISSION.cancelledToEditor;
      s.items.push(notice);
    }
  };
  let admitted = false;
  let restored = false;
  const admit = () => {
    if (admitted) return;
    admitted = true;
    if (s.promptSubmission === submission) removeQueued(s, blocks);
    if (s.uncertainPrompt === blocks) s.uncertainPrompt = null;
    s.identity = "established";
    hooks.retireDraft(s);
    if (needsTitle && !s.title && !item.deliveryPending)
      s.title = titleFromBlocks(blocks);
    if (firstPrompt || needsTitle)
      acceptedSessionIndex.save(s, hooks.refreshIndex);
  };
  try {
    await validateQueuedAttachments(blocks, {
      canApplyUpdates: canPrepare,
    });
    if (!canPrepare()) return rejectPreparation();
    // Project checked dispatch content, not the earlier queue snapshot.
    item.attachments = localMessageAttachments(blocks);
    // Persist the in-flight input before it can reach an Agent. A crash in
    // this window restores an explicitly quarantined request, never a retry.
    hooks.emit(key);
    await draftPersistence.flush();
    if (!canPrepare()) return rejectPreparation();
    const canRetainEnding = () =>
      !firstPrompt &&
      !s.running &&
      !s.historicalOutcomeUnknown &&
      !hasActiveWork(s);
    const previouslyIdle = canRetainEnding();
    const retainPriorEnding = await archiveActivity.begin(key);
    const localLinks = blocks.filter(
      (block) =>
        block.type === "resource_link" && block.uri.startsWith("file:"),
    );
    const sameDestination = () =>
      canPrepare() &&
      hooks.routeCurrent(s) &&
      s.connectionId === submission.connectionId &&
      (!firstPrompt || firstPromptConfigurationCurrent(s, blocks)) &&
      !composerDrafts.read(`queue-edit:${key}`).queueEdit;
    const canOffer = () =>
      sameDestination() &&
      canDispatch({ ...s, running: false, submitting: false });
    for (;;) {
      const changing = hooks.pendingRouteChange(s);
      if (changing) {
        await changing;
        continue;
      }
      if (!canOffer()) return rejectPreparation();
      if (!localLinks.length) break;
      // Saving or choosing a program can outlive the selected file. Check
      // locations after those waits, without fetching or embedding contents.
      try {
        await validateQueuedAttachments(localLinks, {
          canApplyUpdates: canOffer,
        });
      } catch (error) {
        if (!canOffer()) return rejectPreparation();
        // This local check failed before a request was offered. Do not infer
        // an ending from a failed or unconfirmed delivery after dispatch.
        if (previouslyIdle && retainPriorEnding)
          await retainPriorEnding(() => canOffer() && canRetainEnding());
        throw error;
      }
      if (!canOffer()) return rejectPreparation();
      if (!hooks.pendingRouteChange(s)) break;
    }
    const content = wirePromptBlocks(blocks);
    const input = dispatchInput(blocks);
    const settleEditor = firstPrompt
      ? captureFirstPromptDelivery(s, submission)
      : undefined;
    let owner!: PromptRequestOwner;
    owner = new PromptRequestOwner(
      s,
      () => hooks.thread(key) === s && hooks.owners.get(s) === owner,
      () => hooks.emit(),
      finishPreparation,
      () => {
        if (hooks.owners.get(s) === owner) hooks.owners.delete(s);
      },
      () => {
        submission.deliveryConfirmed = true;
        delete item.deliveryPending;
        // A matching ending can follow an already-returned, unknown admission.
        if (s.promptSubmission !== submission) {
          admit();
          settleEditor?.();
        }
      },
      () => {
        if (
          restored ||
          submission.deliveryConfirmed ||
          !submission.connectionId ||
          submission.connectionId !== s.connectionId ||
          s.connectionLost ||
          hooks.thread(key) !== s ||
          hooks.owners.get(s) !== owner ||
          (s.promptSubmission && s.promptSubmission !== submission) ||
          (s.uncertainPrompt && s.uncertainPrompt !== blocks)
        )
          return false;
        // The local handoff succeeded, but the source refused this input
        // before starting. Keep it once at the head, even when the final
        // admission reply comes later or was lost. Never replace the editor.
        restored = true;
        const awaiting = s.promptSubmission === submission;
        s.items = s.items.filter((entry) => entry !== item);
        s.roundItemBase = s.items.length;
        admit();
        if (awaiting) s.promptSubmission = undefined;
        if (!s.queued.includes(blocks)) s.queued.unshift(blocks);
        s.running = false;
        s.stopping = false;
        s.stopUnconfirmed = false;
        s.connectionOutcomeUnknown =
          owner.unconfirmedToolExit || unconfirmedCompactionOutcome(s);
        if (!awaiting) settleEditor?.();
        return true;
      },
    );
    hooks.owners.set(s, owner);
    submission.dispatched = true;
    // Keep the existing pause until this explicit continuation can be offered.
    if (ownsContinuation) pauseQueue(s, null);
    const reported = await invoke<PromptAdmission>("session_prompt", {
      agentId: s.agentId,
      cwd: s.cwd,
      sessionId: s.nativeSessionId,
      content,
      ...input,
      connectionId: s.connectionId ?? null,
      expectedCurrent: s.configCheck?.current ?? null,
      promptToken: owner.token,
      admissionChannel: owner.channel,
    }).catch((): PromptAdmission => ({ status: "unknown" }));
    const result: PromptAdmission =
      reported.status === "unknown" && owner.hasCurrentWaitingCancellation()
        ? { status: "rejected", reason: "send_wait_cancelled" }
        : reported;
    if (restored) return { status: "accepted" };
    if (hooks.thread(key) !== s) return result;
    if (result.status === "accepted") delete item.deliveryPending;
    if (
      result.status === "accepted" ||
      (result.status === "unknown" && submission.deliveryConfirmed)
    ) {
      // A settled item alone can also represent an unconfirmed failure.
      // Only an owned terminal reason can replace a lost admission reply.
      // An owned error ending can beat this admission reply. Delivery is
      // confirmed, but its settled round must not become running again.
      if (!receivedEnding()) owner.accepted();
      admit();
      return { status: "accepted" };
    } else {
      s.running = false;
      if (result.status === "unknown") {
        s.identity = "established";
        s.uncertainPrompt = blocks;
        s.connectionOutcomeUnknown = true;
        pauseQueue(s, "uncertain");
        const editor = firstPrompt
          ? captureWaitingEditor(s, blocks)
          : undefined;
        owner.onLateWaitingCancellation = () => {
          if (
            !submission.connectionId ||
            !owner.hasCurrentWaitingCancellation() ||
            s.uncertainPrompt !== blocks ||
            s.queued[0] !== blocks ||
            s.running ||
            s.promptSubmission ||
            submission.deliveryConfirmed ||
            (editor && !editor.current())
          )
            return;
          const otherWorkUnknown =
            owner.unconfirmedToolExit || unconfirmedCompactionOutcome(s);
          if (editor && otherWorkUnknown) return;
          const detached = automatic && editor?.retained();
          withdrawPendingDisplay(
            {
              status: "rejected",
              reason: "send_wait_cancelled",
            },
            !!editor && !detached,
          );
          s.uncertainPrompt = null;
          s.connectionOutcomeUnknown = otherWorkUnknown;
          if (s.queuePaused === "uncertain" && !otherWorkUnknown)
            pauseQueue(s, "stopped");
          editor?.restore();
          if (detached)
            void discardWithdrawnDraft(s, submission.connectionId, hooks).catch(
              () => undefined,
            );
        };
      } else {
        // Rejected admission proves this prompt never began; no completion
        // can arrive to settle a stop requested while its reply was pending.
        withdrawPendingDisplay(result);
        if (result.reason === "background_unconfirmed") {
          // The admission reply can arrive before (or without) the older
          // launch hint. This request is still queued and was never offered.
          if (s.connectionId === submission.connectionId) parkBackgroundWork(s);
          else if (!s.queuePaused) pauseQueue(s, "unavailable");
          return reject(result.reason);
        }
        if (
          result.reason === "service_unavailable" &&
          s.connectionId === submission.connectionId &&
          !s.sourceError
        ) {
          forgetSessionIdentity(s);
          s.sourceError = true;
          s.openError = STRINGS.service.reconnect;
        }
        // An intervening inquiry or configuration change owns its own pause.
        // Returning a rejected draft must not replace or release that pause.
        if (firstPrompt && s.queuePaused) return reject(result.reason);
        pauseQueue(
          s,
          result.reason === "send_wait_cancelled"
            ? "stopped"
            : result.reason === "work_disabled"
              ? "work_disabled"
              : result.reason === "failed"
                ? "failed"
                : "unavailable",
        );
        // This exact native reply also proves the local link failed before
        // offer. A save failure must not turn that refusal into an unknown send.
        if (
          result.reason === "attachment_unavailable" &&
          localLinks.length &&
          previouslyIdle &&
          retainPriorEnding &&
          !owner.isOffered() &&
          s.promptSubmission === submission
        ) {
          // A disconnect during the save must not quarantine a known refusal.
          // Leave submitting set and let the final emit update the saved queue.
          s.promptSubmission = undefined;
          await retainPriorEnding(
            () =>
              !s.promptSubmission &&
              !receivedEnding() &&
              sameDestination() &&
              canRetainEnding() &&
              canContinueQueue({ ...s, submitting: false }),
          ).catch(() => undefined);
        }
        return reject(
          result.reason,
          result.reason === "attachment_unavailable" ||
            result.reason === "send_wait_limit" ||
            result.reason === "send_wait_payload" ||
            result.reason === "send_wait_timeout" ||
            result.reason === "compute_review" ||
            result.reason === "compute_limits" ||
            result.reason === "unavailable" ||
            attachmentRejectionNotice(result.reason) !== null,
        );
      }
    }
    return result;
  } catch (error) {
    if (hooks.thread(key) !== s) return { status: "unknown" };
    if (!submission.dispatched && !canPrepare()) return rejectPreparation();
    if (restored) return { status: "accepted" };
    if (submission.dispatched && submission.deliveryConfirmed) {
      admit();
      return { status: "accepted" };
    }
    if (!submission.dispatched) {
      s.running = false;
      s.items = s.items.filter((i) => i !== item);
      if (s.uncertainPrompt === blocks) s.uncertainPrompt = null;
      if (firstPrompt) s.identity = "draft";
      if (!ownsContinuation && !(firstPrompt && s.queuePaused))
        pauseQueue(s, "failed");
      if (!firstPrompt)
        s.items.push({
          kind: "notice",
          id: nextItemId(),
          message: uiError(error, STRINGS.repair.sendFailed),
          time: Date.now(),
        });
      return reject("failed");
    }
    // IPC failure may happen after dispatch: never automatically repeat it.
    s.running = false;
    s.identity = "established";
    s.uncertainPrompt = blocks;
    s.connectionOutcomeUnknown = true;
    pauseQueue(s, "uncertain");
    return { status: "unknown" };
  } finally {
    const revoked = preparationRevoked();
    finishPreparation();
    if (s.promptSubmission === submission) s.promptSubmission = undefined;
    s.submitting = false;
    hooks.emit();
    if (!revoked) {
      hooks.finishArchive(s);
      // A failed post-admission save must not turn a dispatched message into
      // "unsent". The global save state retains the error for explicit retry.
      await draftPersistence.flush().catch(() => undefined);
      if (canDrain(s)) void hooks.drain(key);
    }
  }
}
