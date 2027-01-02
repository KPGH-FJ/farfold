import { hasOwnedAsyncTasks } from "./async_tasks";
import { unfinishedStoppedToolCallIds } from "./stopped_tool_results";
import { hasActiveCompaction } from "./compaction_activity";
import { canReceiveConnectionTail } from "./connection_close";
import { Channel, invoke } from "@tauri-apps/api/core";
import type { ThreadState } from "./session_types";
import { composerDrafts, type ComposerDraft } from "./drafts";
import type { PendingAttempt } from "./pending_conversation";
import { pauseQueue, removeQueued } from "./queue";
import { STOP_CONFIRMATION_TIMEOUT_MS } from "./stop_confirmation";
import { PROMPT_ADMISSION as S } from "./prompt_admission_strings";

export interface PromptAdmissionView {
  phase: "waiting" | "preparing" | "offered";
  cancelling: boolean;
  offeredOn?: string;
  processing?: true;
  notice?: string;
}
type CancelReply = { receiptId: number; outcome: string };
type CancelDispatch =
  "pendingReceipt" | "acknowledged" | "unconfirmed" | "inactive";

function currentSubmission(thread: ThreadState) {
  const submission = thread.promptSubmission;
  return submission && submission.connectionId === thread.connectionId
    ? submission
    : undefined;
}

type FirstPromptDraft = {
  blocks: NonNullable<ThreadState["promptSubmission"]>["blocks"];
  attempt: PendingAttempt;
  settle: (outcome: "accepted" | "rejected") => void;
};
const firstPromptDrafts = new WeakMap<ThreadState, FirstPromptDraft>();

export function holdFirstPromptDraft(owner: FirstPromptDraft): () => void {
  const state = owner.attempt.state;
  firstPromptDrafts.set(state, owner);
  return () => {
    if (firstPromptDrafts.get(state) === owner) firstPromptDrafts.delete(state);
  };
}

/** A movable first input has already reached the queue and has not been
 * edited. The next independent draft must not acquire its receipts. */
export function firstPromptOwner(thread: ThreadState, draft: ComposerDraft) {
  const owner = firstPromptDrafts.get(thread);
  const submitted = currentSubmission(thread);
  if (
    !owner ||
    !thread.submitting ||
    !submitted?.dispatched ||
    owner.blocks !== submitted.blocks ||
    thread.queued[0] !== owner.blocks ||
    !owner.attempt.unchangedAtTarget ||
    owner.attempt.connectionId !== thread.connectionId ||
    owner.attempt.snapshot !== draft ||
    owner.attempt.target !== draft.pendingConversation ||
    composerDrafts.read(owner.attempt.draftKey) !== draft
  )
    return;
  return owner.attempt;
}
function firstEditor(key: string) {
  return key === "new" || key.startsWith("saved-new:");
}

/** Capture only the original offer. The editor can outlive the IPC reply,
 * and a later send must never inherit this request's confirmation. */
export function captureFirstPromptDelivery(
  thread: ThreadState,
  submission: NonNullable<ThreadState["promptSubmission"]>,
) {
  const owner = firstPromptDrafts.get(thread);
  if (
    !owner ||
    owner.blocks !== submission.blocks ||
    owner.attempt.connectionId !== submission.connectionId
  )
    return;
  return () => {
    if (thread.connectionId === submission.connectionId)
      owner.settle("accepted");
  };
}

export function firstPromptConfigurationCurrent(
  thread: ThreadState,
  blocks: FirstPromptDraft["blocks"],
): boolean {
  const owner = firstPromptDrafts.get(thread);
  return (
    owner?.blocks !== blocks || owner.attempt.configurationCurrent?.() !== false
  );
}

/** The first-send editor, queue head and optimistic row can all represent
 * one waiting input. Keep all three intact for delivery and recovery. */
export function firstPromptDisplay(thread?: ThreadState | null) {
  if (
    !thread?.submitting ||
    thread.identity !== "draft" ||
    thread.connectionLost ||
    thread.connectionOutcomeUnknown ||
    thread.uncertainPrompt
  )
    return;
  const owner = firstPromptDrafts.get(thread);
  const submission = currentSubmission(thread);
  if (
    !owner ||
    !submission?.item ||
    !submission.connectionId ||
    owner.attempt.connectionId !== submission.connectionId ||
    owner.attempt.draftKey !== "new" ||
    owner.blocks !== submission.blocks ||
    thread.queued[0] !== owner.blocks
  )
    return;
  // A live offer can precede the admission reply. Show the normal message
  // immediately, but its protected queue head still isn't another send.
  const offered =
    thread.running ||
    thread.promptAdmission?.phase === "offered" ||
    submission.deliveryConfirmed;
  return {
    item: offered ? undefined : submission.item,
    blocks: owner.blocks,
    input: owner.attempt.unchangedAtTarget ? owner.attempt.snapshot : undefined,
  };
}

/** The current message remains at the head until admission settles.
 * Hide that row only while the same submission is present in the transcript.
 * Keep queue indices and every recovery action tied to their original blocks. */
export function firstVisibleQueueIndex(
  thread: ThreadState | null | undefined,
  draftKey: string,
) {
  if (draftKey === "new") return firstPromptDisplay(thread) ? 1 : 0;
  if (
    !thread?.submitting ||
    thread.identity !== "established" ||
    draftKey !== `session:${thread.key}` ||
    thread.connectionLost ||
    thread.connectionOutcomeUnknown ||
    thread.queuePaused ||
    thread.uncertainPrompt
  )
    return 0;
  const submission = currentSubmission(thread);
  return submission?.connectionId &&
    submission.item &&
    thread.queued[0] === submission.blocks &&
    thread.items[thread.roundItemBase - 1] === submission.item
    ? 1
    : 0;
}

export function returnFirstPromptDraft(
  thread: ThreadState,
  submission: NonNullable<ThreadState["promptSubmission"]>,
  reason: "exit" | "rejected" | "retryable",
): void {
  const owner = firstPromptDrafts.get(thread);
  if (
    !owner ||
    currentSubmission(thread) !== submission ||
    owner.blocks !== submission.blocks ||
    thread.queued[0] !== owner.blocks ||
    // A dropped connection cannot have received an input still in local preparation.
    (thread.connectionLost && (reason === "exit" || submission.dispatched)) ||
    thread.connectionOutcomeUnknown ||
    thread.uncertainPrompt
  )
    return;
  const { attempt } = owner;
  const editor = composerDrafts.read(attempt.draftKey);
  if (
    !firstEditor(attempt.draftKey) ||
    attempt.connectionId !== submission.connectionId ||
    editor.pendingConversation !== attempt.target
  )
    return;
  if (reason === "exit") {
    // Quitting cannot turn an edited, in-flight input into a known rejection.
    if (!attempt.unchangedAtTarget || editor !== attempt.snapshot) return;
    attempt.returnedToEditor = true;
    thread.promptSubmission = undefined;
  }
  restoreFirstInput(thread, owner, reason);
}

function restoreFirstInput(
  thread: ThreadState,
  owner: FirstPromptDraft,
  reason: "exit" | "rejected" | "retryable",
) {
  // Retire only the exact queue occurrence before publishing an editable queue.
  removeQueued(thread, owner.blocks);
  // A background draft may keep the same connection after a definite
  // rejection. Only an explicit new send may release this empty pause.
  if (reason === "retryable" && !thread.queued.length)
    pauseQueue(thread, "failed");
  owner.settle("rejected");
}

// An unknown reply releases the temporary first-send registration. Retain
// only its original editor target while processing that request's own stop.
export function captureWaitingEditor(
  thread: ThreadState,
  blocks: FirstPromptDraft["blocks"],
) {
  const owner = firstPromptDrafts.get(thread);
  if (!owner || owner.blocks !== blocks) return;
  const { attempt } = owner;
  return {
    retained: () => attempt.draftKey.startsWith("saved-new:"),
    current: () =>
      firstEditor(attempt.draftKey) &&
      attempt.connectionId === thread.connectionId &&
      composerDrafts.read(attempt.draftKey).pendingConversation ===
        attempt.target &&
      thread.queued.length === 1,
    restore: () => {
      thread.identity = "draft";
      attempt.waitingCancelled = true;
      restoreFirstInput(thread, owner, "rejected");
    },
  };
}

/** The exit save can outlast a cancellation. Recheck only the original
 * first sends in this confirmed exit, without pausing unrelated work again. */
export function pausePromptQueues(
  states: Iterable<ThreadState>,
  owners: WeakMap<ThreadState, PromptRequestOwner>,
  confirmed: boolean,
  emit: () => void,
) {
  const pending = new Map<
    ThreadState,
    NonNullable<ThreadState["promptSubmission"]>
  >();
  for (const state of states) {
    pauseQueueForExit(state, confirmed, owners.get(state));
    const submission = currentSubmission(state);
    if (confirmed && state.identity === "draft" && submission?.dispatched)
      pending.set(state, submission);
  }
  emit();
  if (!pending.size) return;
  return () => {
    for (const [state, submission] of pending) {
      if (
        submission !== currentSubmission(state) ||
        state.identity !== "draft" ||
        !owners.get(state)?.cancelledSubmission(submission)
      )
        continue;
      returnFirstPromptDraft(state, submission, "exit");
      if (!state.promptSubmission) emit();
    }
  };
}

export function pauseQueueForExit(
  thread: ThreadState,
  confirmed: boolean,
  owner?: PromptRequestOwner,
): void {
  if (thread.queued.length)
    pauseQueue(thread, thread.uncertainPrompt ? "uncertain" : "stopped");
  const submission = currentSubmission(thread);
  if (!confirmed || !submission) return;
  // After IPC starts, return the exact first draft only with an independent
  // pre-offer receipt. Keep a live established submission until IPC settles.
  if (
    submission.dispatched &&
    (thread.identity !== "draft" || !owner?.cancelledSubmission(submission))
  )
    return;
  if (thread.identity === "draft")
    returnFirstPromptDraft(thread, submission, "exit");
  else thread.promptSubmission = undefined;
}

/** Settle queue ownership before replacing or losing the exact connection. */
export function retirePromptSubmission(thread: ThreadState): void {
  const submission = currentSubmission(thread);
  if (!submission) return;
  if (submission.deliveryConfirmed) {
    // A replacement inherits the live queue, not the saved projection.
    removeQueued(thread, submission.blocks);
    thread.promptSubmission = undefined;
    thread.identity = "established";
  } else if (submission.dispatched) {
    thread.connectionOutcomeUnknown = true;
    if (thread.queued.includes(submission.blocks)) {
      thread.uncertainPrompt = submission.blocks;
      thread.identity = "established";
    }
  }
}

// The running state stays live. A cold start cannot infer a result for
// owned work interrupted before its exact terminal receipt was observed.
function hasUnfinishedOwnedWork(
  state: ThreadState,
  owner?: PromptRequestOwner,
): boolean {
  if (!state.connectionId || !canReceiveConnectionTail(state)) return false;
  // Background work may start after the foreground turn has ended.
  if (hasOwnedAsyncTasks(state) || hasActiveCompaction(state)) return true;
  if (!state.historyUnavailable && state.running && owner?.isOffered())
    return true;
  return (
    state.activeToolCallIds.length > 0 &&
    (!state.historyUnavailable ||
      state.historyUnavailable.toolActivityConnectionId === state.connectionId)
  );
}

/** Keep the live queue intact until IPC settles, while excluding a confirmed
 * delivery from recovery. An unknown outcome still quarantines its exact input. */
export function persistedQueue(
  thread: ThreadState,
  owner?: PromptRequestOwner,
) {
  const submission = currentSubmission(thread);
  const deliveredIndex = submission?.deliveryConfirmed
    ? thread.queued.indexOf(submission.blocks)
    : -1;
  const blocks =
    deliveredIndex < 0
      ? thread.queued
      : [
          ...thread.queued.slice(0, deliveredIndex),
          ...thread.queued.slice(deliveredIndex + 1),
        ];
  // An established queue can recover paused as soon as cancellation is
  // proven. First sends stay paired with the editor until that handback.
  const cancelled =
    thread.identity === "established" &&
    submission &&
    owner?.cancelledSubmission(submission);
  const uncertain =
    thread.uncertainPrompt ??
    (canReceiveConnectionTail(thread) &&
    !submission?.deliveryConfirmed &&
    !cancelled
      ? submission?.blocks
      : undefined);
  const index = uncertain ? blocks.indexOf(uncertain) : -1;
  return {
    blocks,
    uncertainIndex: index < 0 ? null : index,
    outcomeUnknown: Boolean(
      thread.historicalOutcomeUnknown ||
      thread.connectionOutcomeUnknown ||
      thread.stopUnconfirmed ||
      hasUnfinishedOwnedWork(thread, owner) ||
      unfinishedStoppedToolCallIds(thread).size > 0,
    ),
  };
}

/** Exactly one current local send. No message history or global request map. */
export class PromptRequestOwner {
  readonly token = crypto.randomUUID();
  readonly channel = new Channel<unknown>();
  private readonly connectionId: string | undefined;
  private receipt: number | null = null;
  private ended = false;
  private endingObserved = false;
  private offered = false;
  private cancelledBeforeOffer = false;
  private conflictingOffer = false;
  private readonly submission: ThreadState["promptSubmission"];
  onLateWaitingCancellation?: () => void;
  unconfirmedToolExit = false;
  private cancelRequested = false;
  private earlyCancel = false;
  private earlyStopTimer: ReturnType<typeof setTimeout> | undefined;
  private unconfirmedWaitingStop = false;
  private cancelling: Promise<CancelDispatch> | null = null;
  constructor(
    private thread: ThreadState,
    private current: () => boolean,
    private emit: () => void,
    private onOffer: () => void,
    private onEnd: () => void,
    readonly confirmDelivery: () => void,
    readonly restoreUnsubmitted: () => boolean,
  ) {
    this.connectionId = thread.connectionId;
    this.submission = currentSubmission(thread);
    thread.promptAdmission = { phase: "preparing", cancelling: false };
    this.channel.onmessage = (value) => this.receive(value);
  }
  private receive(value: unknown): void {
    if (this.ended || !this.current() || !value || typeof value !== "object")
      return;
    const p = value as Record<string, unknown>;
    if (
      Object.keys(p).length !== 2 ||
      !Number.isSafeInteger(p.receiptId) ||
      Number(p.receiptId) <= 0 ||
      !["waiting", "preparing", "offered"].includes(String(p.phase))
    )
      return;
    if (this.receipt !== null && this.receipt !== p.receiptId) return;
    this.receipt = Number(p.receiptId);
    if (p.phase === "offered" && this.cancelledBeforeOffer)
      return this.conflict();
    if (p.phase === "offered") this.accepted();
    else if (!this.offered && this.thread.promptAdmission) {
      this.thread.promptAdmission.phase = p.phase as "waiting" | "preparing";
      this.emit();
    }
    if (this.cancelRequested && !this.cancelling) void this.cancel(false);
  }
  private conflict(): void {
    this.conflictingOffer = true;
    if (this.thread.promptAdmission)
      this.thread.promptAdmission.notice = S.unconfirmed;
    this.emit();
  }
  hasCurrentWaitingCancellation(): boolean {
    if (!this.cancelledBeforeOffer || this.conflictingOffer) return false;
    // The first draft may already have been handed back at confirmed quit.
    // A later disconnect cannot quarantine an input no longer in the queue.
    const held = firstPromptDrafts.get(this.thread);
    if (
      held?.attempt.returnedToEditor &&
      held.blocks === this.submission?.blocks &&
      held.attempt.connectionId === this.connectionId
    )
      return true;
    // Any still-pending input requires the original live owner.
    return (
      !this.thread.connectionLost &&
      !this.ended &&
      this.current() &&
      this.connectionId === this.thread.connectionId
    );
  }
  cancelledSubmission(
    submission: NonNullable<ThreadState["promptSubmission"]>,
  ): boolean {
    return (
      this.submission === submission &&
      !!this.connectionId &&
      !this.thread.running &&
      !submission.deliveryConfirmed &&
      this.thread.queued[0] === submission.blocks &&
      this.hasCurrentWaitingCancellation()
    );
  }
  accepted(): void {
    if (this.ended || this.endingObserved || !this.current()) return;
    this.offered = true;
    if (this.thread.promptAdmission?.phase !== "offered")
      this.thread.promptAdmission = {
        phase: "offered",
        offeredOn: this.connectionId,
        cancelling: false,
      };
    this.thread.running = true;
    if (this.unconfirmedWaitingStop) this.preserveUnconfirmedWaitingStop();
    this.onOffer();
    this.emit();
  }
  /** Presentation only. A live update cannot retire the input or its stop owner. */
  observeProcessing(): void {
    const s = this.thread;
    const view = s.promptAdmission;
    if (
      !this.ended &&
      !this.endingObserved &&
      this.current() &&
      this.offered &&
      this.receipt !== null &&
      this.connectionId &&
      this.connectionId === s.connectionId &&
      view?.phase === "offered" &&
      view.offeredOn === this.connectionId &&
      s.running &&
      !s.connectionLost &&
      !s.historyUnavailable &&
      this.submission?.item &&
      this.submission.item === s.items[s.roundItemBase - 1]
    )
      view.processing = true;
  }
  private preserveUnconfirmedWaitingStop(): void {
    // A waiting prompt can still be definitively rejected. Only promote the
    // lost stop reply to a running prompt's unknown stop once it was offered.
    this.unconfirmedWaitingStop = !this.offered;
    if (this.offered) {
      this.thread.stopUnconfirmed = true;
      pauseQueue(this.thread, "uncertain");
    }
  }
  private observeEarlyStop(): void {
    if (this.earlyStopTimer !== undefined) return;
    this.earlyStopTimer = setTimeout(() => {
      this.earlyStopTimer = undefined;
      const admission = this.thread.promptAdmission;
      if (this.ended || this.endingObserved || !this.current() || !admission)
        return;
      if (this.thread.stopping) {
        this.thread.stopping = false;
        this.thread.stopUnconfirmed = true;
        pauseQueue(this.thread, "uncertain");
      }
      admission.notice = S.unconfirmed;
      if (this.receipt !== null) admission.cancelling = false;
      this.preserveUnconfirmedWaitingStop();
      this.emit();
    }, STOP_CONFIRMATION_TIMEOUT_MS);
  }
  private clearEarlyStopTimer(): void {
    clearTimeout(this.earlyStopTimer);
    this.earlyStopTimer = undefined;
  }
  ending(receipt: unknown): boolean {
    if (
      this.ended ||
      !Number.isSafeInteger(receipt) ||
      Number(receipt) <= 0 ||
      (this.receipt !== null && this.receipt !== receipt)
    )
      return false;
    if (this.cancelledBeforeOffer) {
      this.conflict();
      return false;
    }
    this.receipt = Number(receipt);
    this.accepted();
    this.endingObserved = true;
    this.clearEarlyStopTimer();
    // An ending can be the first receipt, before any progress message.
    if (this.cancelRequested && !this.cancelling) void this.cancel(false);
    return true;
  }
  /** The progress channel may overtake older updates, or be overtaken
   * by the first reply. Only a boundary in that same stream orders them. */
  observeStreamOffer(receipt: unknown): boolean {
    const previous = this.thread.replyStream;
    if (
      this.ended ||
      this.endingObserved ||
      !this.current() ||
      !this.connectionId ||
      this.connectionId !== this.thread.connectionId ||
      !Number.isSafeInteger(receipt) ||
      Number(receipt) <= 0 ||
      (this.receipt !== null && this.receipt !== receipt) ||
      (previous?.connectionId === this.connectionId &&
        previous.receipt >= Number(receipt))
    )
      return false;
    if (this.cancelledBeforeOffer) {
      this.conflict();
      return false;
    }
    this.receipt = Number(receipt);
    this.thread.replyStream = {
      connectionId: this.connectionId,
      receipt: this.receipt,
    };
    if (!this.offered)
      this.receive({ receiptId: this.receipt, phase: "offered" });
    return true;
  }
  hasPendingPreparation(): boolean {
    if (this.ended || !this.current()) return false;
    // Progress can overtake buffered updates even on a fresh or reopened
    // connection. Only the marker ordered with the reply starts this turn.
    const stream = this.thread.replyStream;
    return (
      !this.offered ||
      !stream ||
      stream.connectionId !== this.connectionId ||
      stream.receipt !== this.receipt
    );
  }
  isOffered(): boolean {
    return this.offered;
  }
  async cancel(
    explicit = true,
    retryUnconfirmed = false,
  ): Promise<CancelDispatch> {
    if (this.ended || this.cancelledBeforeOffer || !this.current())
      return "inactive";
    const retry =
      explicit &&
      this.receipt !== null &&
      (this.offered ? retryUnconfirmed : this.unconfirmedWaitingStop);
    if (this.cancelling && !retry) return this.cancelling;
    if (explicit && !this.offered && this.thread.stopping) return "inactive";
    // A click before the receipt arrives remains an explicit cancellation;
    // it is sent once upon receipt, not turned into a bare session cancel.
    if (!explicit && !this.cancelRequested) return "inactive";
    if (retry) {
      this.unconfirmedWaitingStop = false;
      if (this.thread.promptAdmission)
        delete this.thread.promptAdmission.notice;
    }
    if (explicit && !this.offered) {
      this.earlyCancel = true;
      if (!this.cancelRequested) this.observeEarlyStop();
    }
    this.cancelRequested = true;
    if (!this.thread.stopUnconfirmed) pauseQueue(this.thread, "stopped");
    if (this.thread.promptAdmission)
      this.thread.promptAdmission.cancelling =
        !this.unconfirmedWaitingStop || this.receipt === null;
    this.emit();
    if (this.receipt === null) return "pendingReceipt";
    const receipt = this.receipt;
    const early = this.earlyCancel;
    this.earlyCancel = false;
    this.cancelRequested = false;
    const attempt: Promise<CancelDispatch> = Promise.resolve().then(
      async (): Promise<CancelDispatch> => {
        try {
          if (this.ended || !this.current() || this.cancelling !== attempt)
            return "inactive";
          const connectionId = this.connectionId;
          if (this.thread.connectionId !== connectionId)
            throw new Error("connection");
          const ownedStop = this.thread.ownedTerminalStop;
          if (
            connectionId &&
            (ownedStop?.connectionId !== connectionId ||
              ownedStop.promptReceiptId !== receipt)
          )
            this.thread.ownedTerminalStop = {
              connectionId,
              promptReceiptId: receipt,
              terminalIds: new Set(),
            };
          const reply = await invoke<CancelReply>("session_prompt_cancel", {
            agentId: this.thread.agentId,
            cwd: this.thread.cwd,
            sessionId: this.thread.nativeSessionId,
            connectionId,
            promptToken: this.token,
            receiptId: receipt,
          });
          if (
            this.ended ||
            this.cancelledBeforeOffer ||
            !this.current() ||
            (this.cancelling !== attempt &&
              reply.outcome !== "cancelledBeforeOffer")
          )
            return "inactive";
          if (reply.receiptId !== receipt) throw new Error("receipt");
          if (reply.outcome === "cancelledBeforeOffer") {
            if (this.offered) throw new Error("late cancellation");
            if (
              this.thread.connectionLost ||
              this.thread.connectionId !== connectionId
            )
              return "inactive";
            this.clearEarlyStopTimer();
            this.cancelledBeforeOffer = true;
            this.unconfirmedWaitingStop = false;
            this.cancelling = null;
            if (this.thread.promptAdmission) {
              this.thread.promptAdmission.notice = S.cancelled;
              this.thread.promptAdmission.cancelling = false;
            }
            // The admission IPC can fail before this independent reply arrives.
            this.onLateWaitingCancellation?.();
            this.emit();
          } else if (reply.outcome !== "cancelRequested") {
            throw new Error("unconfirmed");
          } else if (early && this.earlyStopTimer !== undefined) {
            this.unconfirmedWaitingStop = false;
            this.thread.stopping = true;
            this.thread.stopUnconfirmed = false;
          }
          return "acknowledged";
        } catch {
          if (this.cancelling !== attempt) return "inactive";
          if (early) this.clearEarlyStopTimer();
          if (!this.ended && this.current() && this.thread.promptAdmission) {
            this.thread.promptAdmission.notice = S.unconfirmed;
            if (early && !this.endingObserved)
              this.preserveUnconfirmedWaitingStop();
          }
          return "unconfirmed";
        } finally {
          if (this.cancelling === attempt) {
            this.cancelling = null;
            if (!this.ended && this.current() && this.thread.promptAdmission) {
              this.thread.promptAdmission.cancelling = false;
              this.emit();
            }
          }
        }
      },
    );
    this.cancelling = attempt;
    return attempt;
  }
  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.clearEarlyStopTimer();
    this.cancelRequested = false;
    this.channel.onmessage = () => {};
    if (this.current()) this.thread.promptAdmission = null;
    this.onEnd();
  }
}
