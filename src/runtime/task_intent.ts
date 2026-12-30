import { invoke } from "@tauri-apps/api/core";
import { composerDrafts, draftPersistence, type ComposerDraft } from "./drafts";
import { validateQueuedAttachments } from "./draft_attachments";
import { bindPreparedIntent, localInput } from "./intent_input";
import { sendNewConversation } from "./new_conversation";
import {
  finishPendingConversation,
  rememberPendingConversation,
  type PendingAttempt,
} from "./pending_conversation";
import { threads, type PromptBlock, type ThreadState } from "./sessions";
import { SENDING_STRINGS } from "./sending_strings";

export function newDraftIntent() {
  return { id: crypto.randomUUID(), attempt: 1 } as const;
}

const actions = SENDING_STRINGS.computeHold;
export class ComputeHold extends Error {
  constructor(readonly action: keyof typeof actions) {
    super(actions[action]);
  }
}
interface Send {
  blocks: PromptBlock[];
  draft: ComposerDraft;
  cwd: string;
  current: () => boolean;
  signal: AbortSignal;
  onPhase?: (phase: "preparing" | "waiting" | "confirming") => void;
}
type Preparation =
  | { kind: "hold"; action: keyof typeof actions }
  | { kind: "checkOriginal" }
  | {
      kind: "prepared";
      reference: string;
      agentId: string;
      cwd: string;
      service: { id: string; model: string; revision: string };
    };

const preparing = new WeakMap<ComposerDraft, Promise<string>>();

/** A click fixes one unbound draft. The chosen path only permits a normal
 * conversation open; the original queue owns every attempted submission. */
export function sendAutomaticConversation(input: Send): Promise<string> {
  const prior = preparing.get(input.draft);
  if (prior) return prior;
  const job = submit(input).finally(() => preparing.delete(input.draft));
  preparing.set(input.draft, job);
  return job;
}

async function submit({ draft, blocks, cwd, current, signal, onPhase }: Send) {
  const interrupted = draftPersistence.captureInteractionInterruption();
  const generation = composerDrafts.generation("new");
  const intent = newDraftIntent();
  let reference: string | undefined;
  let opened: ThreadState | undefined;
  let pending: PendingAttempt | undefined;
  let stopObserving: (() => void) | undefined;
  let offered = false;
  let withdrawn = false;
  const valid = () =>
    !signal.aborted &&
    !interrupted() &&
    current() &&
    generation === composerDrafts.generation("new") &&
    composerDrafts.read("new") === (pending?.snapshot ?? draft);
  const check = () => {
    if (!valid()) throw new Error(SENDING_STRINGS.inputChanged);
  };
  const withdraw = () => {
    if (reference && !withdrawn && !offered) {
      withdrawn = true;
      // A lost cancellation is never proof that a request was not offered.
      void invoke("compute_cancel_preparation", { reference }).catch(() => {});
      if (
        opened &&
        opened.promptAdmission?.phase === "waiting" &&
        opened.promptSubmission?.blocks === blocks &&
        threads.thread(opened.key) === opened
      )
        void threads.cancel(opened.key).catch(() => {});
    }
  };
  if (
    !cwd.trim() ||
    !draft.sendPending ||
    draft.pendingConversation ||
    !blocks.length
  )
    throw new Error(SENDING_STRINGS.inputChanged);
  check();
  signal.addEventListener("abort", withdraw, { once: true });
  try {
    onPhase?.("preparing");
    await validateQueuedAttachments(blocks, { canApplyUpdates: valid, signal });
    check();
    const result = await invoke<Preparation>("compute_prepare", {
      input: { ...intent, cwd, blocks: localInput(blocks) },
    });
    if (result.kind === "hold") throw new ComputeHold(result.action);
    if (result.kind === "checkOriginal")
      throw new Error(SENDING_STRINGS.checkOriginal);
    reference = result.reference;
    check();
    if (
      !reference ||
      !result.agentId ||
      !result.service?.revision ||
      !result.cwd
    )
      throw new ComputeHold("access");

    opened = await threads.open({
      agentId: result.agentId,
      cwd: result.cwd,
      service: { id: result.service.id, model: result.service.model },
      serviceRevision: result.service.revision,
      fresh: true,
      draftIntent: intent,
      preparedIntent: reference,
      cancelWaitingDraft: true,
      inquirySignal: signal,
      inquiryCurrent: valid,
    });
    check();
    if (
      opened.identity !== "draft" ||
      opened.resumed ||
      opened.cwd !== result.cwd ||
      opened.agentId !== result.agentId ||
      opened.service?.id !== result.service.id ||
      opened.service.model !== result.service.model ||
      !opened.connectionId ||
      threads.thread(opened.key) !== opened
    )
      throw new ComputeHold("access");
    const target = opened;
    pending = await rememberPendingConversation("new", draft, target);
    check();
    const configurationCurrent = pending.configurationCurrent;
    pending.configurationCurrent = () =>
      valid() && configurationCurrent?.() !== false;
    bindPreparedIntent(blocks, reference);
    stopObserving = threads.subscribe(() => {
      if (threads.thread(target.key) !== target) return;
      switch (target.promptAdmission?.phase) {
        case "waiting":
          onPhase?.("waiting");
          break;
        case "offered":
          offered = true;
          onPhase?.("confirming");
          break;
      }
    });
    await sendNewConversation(target.key, blocks, pending);
    finishPendingConversation(
      pending,
      target.uncertainPrompt ? "unknown" : "accepted",
    );
    return target.key;
  } catch (error) {
    const unknown =
      opened && (opened.uncertainPrompt || opened.connectionOutcomeUnknown);
    if (pending)
      finishPendingConversation(pending, unknown ? "unknown" : "rejected");
    if (unknown && opened) return opened.key;
    withdraw();
    if (
      opened &&
      opened.identity === "draft" &&
      !opened.items.length &&
      !opened.queued.length &&
      !opened.submitting &&
      !opened.running &&
      threads.thread(opened.key) === opened
    )
      await threads.discardDraft(opened.key);
    throw error;
  } finally {
    stopObserving?.();
    signal.removeEventListener("abort", withdraw);
  }
}
