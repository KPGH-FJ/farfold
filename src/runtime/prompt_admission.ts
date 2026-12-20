import { canReceiveConnectionTail } from "./connection_close";
import { Channel, invoke } from "@tauri-apps/api/core";
import type { ThreadState } from "./session_types";
import { composerDrafts } from "./drafts";
import type { PendingAttempt } from "./pending_conversation";
import { pauseQueue, removeQueued } from "./queue";
import { STOP_CONFIRMATION_TIMEOUT_MS } from "./stop_confirmation";
import { PROMPT_ADMISSION as S } from "./prompt_admission_strings";

export interface PromptAdmissionView {
  phase: "waiting" | "preparing" | "offered";
  cancelling: boolean;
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
  returnDraft: () => void;
};
const firstPromptDrafts = new WeakMap<ThreadState, FirstPromptDraft>();

export function holdFirstPromptDraft(owner: FirstPromptDraft): () => void {
  const state = owner.attempt.state;
  firstPromptDrafts.set(state, owner);
  return () => {
    if (firstPromptDrafts.get(state) === owner) firstPromptDrafts.delete(state);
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
    input: owner.attempt.clearOnAccepted ? owner.attempt.snapshot : undefined,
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
    attempt.draftKey !== "new" ||
    attempt.connectionId !== submission.connectionId ||
    editor.pendingConversation !== attempt.target
  )
    return;
  if (reason === "exit") {
    // Quitting cannot turn an edited, in-flight input into a known rejection.
    if (!attempt.clearOnAccepted || editor !== attempt.snapshot) return;
    attempt.returnedToEditor = true;
    thread.promptSubmission = undefined;
  }
  // Retire only the exact queue occurrence before publishing an editable queue.
  removeQueued(thread, owner.blocks);
  // A background draft may keep the same connection after a definite
  // rejection. Only an explicit new send may release this empty pause.
  if (reason === "retryable" && !thread.queued.length)
    pauseQueue(thread, "failed");
  owner.returnDraft();
}

export function pauseQueueForExit(
  thread: ThreadState,
  confirmed: boolean,
): void {
  if (thread.queued.length)
    pauseQueue(thread, thread.uncertainPrompt ? "uncertain" : "stopped");
  const submission = currentSubmission(thread);
  if (!confirmed || !submission || submission.dispatched) return;
  // A confirmed quit can revoke local preparation before it reaches IPC.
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

/** Keep the live queue intact until IPC settles, while excluding a confirmed
 * delivery from recovery. An unknown outcome still quarantines its exact input. */
export function persistedQueue(thread: ThreadState) {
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
  const uncertain =
    thread.uncertainPrompt ??
    (canReceiveConnectionTail(thread) && !submission?.deliveryConfirmed
      ? submission?.blocks
      : undefined);
  const index = uncertain ? blocks.indexOf(uncertain) : -1;
  return { blocks, uncertainIndex: index < 0 ? null : index };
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
  ) {
    this.connectionId = thread.connectionId;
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
    if (p.phase === "offered" && this.cancelledBeforeOffer) {
      if (this.thread.promptAdmission)
        this.thread.promptAdmission.notice = S.unconfirmed;
      this.emit();
      return;
    }
    if (p.phase === "offered") this.accepted();
    else if (!this.offered && this.thread.promptAdmission) {
      this.thread.promptAdmission.phase = p.phase as "waiting" | "preparing";
      this.emit();
    }
    if (this.cancelRequested && !this.cancelling) void this.cancel(false);
  }
  hasCurrentWaitingCancellation(): boolean {
    // Only a matching receipt can set cancelledBeforeOffer. Retiring or
    // replacing its connection also retires this proof for the pending send.
    return (
      this.cancelledBeforeOffer &&
      !this.ended &&
      this.current() &&
      this.connectionId === this.thread.connectionId
    );
  }
  accepted(): void {
    if (this.ended || this.endingObserved || !this.current()) return;
    this.offered = true;
    this.thread.promptAdmission = { phase: "offered", cancelling: false };
    this.thread.running = true;
    if (this.unconfirmedWaitingStop) this.preserveUnconfirmedWaitingStop();
    this.onOffer();
    this.emit();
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
      this.cancelledBeforeOffer ||
      !Number.isSafeInteger(receipt) ||
      Number(receipt) <= 0 ||
      (this.receipt !== null && this.receipt !== receipt)
    )
      return false;
    this.receipt = Number(receipt);
    this.accepted();
    this.endingObserved = true;
    this.clearEarlyStopTimer();
    // An ending can be the first receipt, before any progress message.
    if (this.cancelRequested && !this.cancelling) void this.cancel(false);
    return true;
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
            // Keep queued blocks and attachments. drainPrompt removes only its
            // tentative display after the matching rejected admission returns.
            if (this.offered) throw new Error("late cancellation");
            this.clearEarlyStopTimer();
            this.cancelledBeforeOffer = true;
            this.unconfirmedWaitingStop = false;
            this.cancelling = null;
            if (this.thread.promptAdmission) {
              this.thread.promptAdmission.notice = S.cancelled;
              this.thread.promptAdmission.cancelling = false;
            }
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
