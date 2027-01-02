import { invoke } from "@tauri-apps/api/core";
import { composerDrafts, draftPersistence, type ComposerDraft } from "./drafts";
import { validateQueuedAttachments } from "./draft_attachments";
import {
  bindPreparedIntent,
  bindManualAuthority,
  clearManualAuthority,
  clearPreparedIntent,
  localInput,
} from "./intent_input";
import { sendNewConversation } from "./new_conversation";
import {
  finishPendingConversation,
  rememberPendingConversation,
  type PendingAttempt,
} from "./pending_conversation";
import { threads, type PromptBlock, type ThreadState } from "./sessions";
import { ownsQueueContinuation, type QueueContinuation } from "./queue";
import { SENDING_STRINGS } from "./sending_strings";
import { STRINGS } from "./strings";
import { PROMPT_ADMISSION } from "./prompt_admission_strings";

export function newDraftIntent() {
  return { id: crypto.randomUUID(), attempt: 1 } as const;
}

const actions = SENDING_STRINGS.computeHold;
export class ComputeHold extends Error {
  constructor(readonly action: keyof typeof actions) {
    super(actions[action]);
  }
}
interface PermissionRequest {
  manual?: true;
  permission: "payment" | "external" | "usage";
  pathId: string;
  serviceRevision: string;
  source: string;
  agentId: string;
  serviceId: string;
  model: string;
  cwd: string;
  cost?: { currency: string; minor: number };
}
interface Send {
  confirm?: (
    request: PermissionRequest,
    signal: AbortSignal,
  ) => Promise<boolean>;
  blocks: PromptBlock[];
  draft: ComposerDraft;
  cwd: string;
  current: () => boolean;
  signal: AbortSignal;
  onPhase?: (
    phase: "preparing" | "waiting" | "confirming" | "unconfirmed",
  ) => void;
}
type Preparation =
  | { kind: "hold"; action: keyof typeof actions }
  | { kind: "checkOriginal" }
  | {
      kind: "prepared";
      confirm?: PermissionRequest;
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

async function submit({
  draft,
  blocks,
  cwd,
  current,
  signal,
  onPhase,
  confirm,
}: Send) {
  const interrupted = draftPersistence.captureInteractionInterruption();
  const generation = composerDrafts.generation("new");
  const intent = newDraftIntent();
  const retain = composerDrafts.captureRejectedNew(draft);
  let capturingTarget = false;
  let reference: string | undefined;
  let opened: ThreadState | undefined;
  let originalConnection: string | undefined;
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
  const parked = () => pending?.draftKey.startsWith("saved-new:") === true;
  const withdraw = () => {
    if (parked()) return;
    if (reference && !withdrawn && !offered) {
      withdrawn = true;
      // A lost cancellation is never proof that a request was not offered.
      void invoke("compute_cancel_preparation", { reference }).catch(() => {});
      if (
        opened &&
        (opened.promptAdmission?.phase === "waiting" ||
          opened.promptAdmission?.phase === "preparing") &&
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

    if (result.confirm) {
      const ask = result.confirm;
      if (
        !confirm ||
        ask.manual !== undefined ||
        ask.cwd !== result.cwd ||
        ask.agentId !== result.agentId ||
        ask.model !== result.service.model ||
        ask.serviceId !== result.service.id ||
        ask.serviceRevision !== result.service.revision ||
        !(await confirm(ask, signal))
      )
        throw new ComputeHold("access");
      check();
      await validateQueuedAttachments(blocks, {
        canApplyUpdates: valid,
        signal,
      });
      check();
      const confirmed = await invoke<boolean>("compute_confirm_preparation", {
        reference,
        blocks: localInput(blocks),
      });
      check();
      if (confirmed !== true) throw new ComputeHold("access");
    }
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
    originalConnection = opened.connectionId;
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
    capturingTarget = true;
    pending = await rememberPendingConversation("new", draft, target);
    check();
    const configurationCurrent = pending.configurationCurrent;
    pending.configurationCurrent = () =>
      (parked() || valid()) && configurationCurrent?.() !== false;
    bindPreparedIntent(blocks, reference, true);
    stopObserving = threads.subscribe(() => {
      if (
        threads.thread(target.key) !== target ||
        target.connectionId !== pending?.connectionId ||
        target.promptSubmission?.blocks !== blocks
      )
        return;
      if (target.promptAdmission?.notice === PROMPT_ADMISSION.unconfirmed) {
        onPhase?.("unconfirmed");
        return;
      }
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
    // Prior to saving a target, its own rejection handler cannot preserve
    // the original input. A later edit stays in the editor.
    if (
      !capturingTarget &&
      !interrupted() &&
      composerDrafts.generation("new") === generation
    )
      retain();
    withdraw();
    if (
      opened &&
      originalConnection &&
      opened.connectionId === originalConnection &&
      opened.identity === "draft" &&
      !opened.items.length &&
      !opened.queued.length &&
      !opened.submitting &&
      !opened.running &&
      threads.thread(opened.key) === opened
    )
      await threads.discardDraft(opened.key, false, originalConnection);
    throw error;
  } finally {
    if (reference) clearPreparedIntent(blocks, reference);
    stopObserving?.();
    signal.removeEventListener("abort", withdraw);
  }
}

/** A fixed manual conversation never starts a new worker or selects another
 * target. The existing queue receives the one-use reference with these blocks. */
export async function confirmManualTask(
  thread: ThreadState,
  blocks: PromptBlock[],
  signal: AbortSignal,
  current: () => boolean,
  confirm: NonNullable<Send["confirm"]>,
) {
  const {
    connectionId,
    service,
    serviceBinding,
    agentId,
    cwd,
    nativeSessionId,
  } = thread;
  const config = thread.configCheck;
  const valid = () =>
    !signal.aborted &&
    current() &&
    threads.thread(thread.key) === thread &&
    thread.nativeSessionId === nativeSessionId &&
    thread.agentId === agentId &&
    thread.cwd === cwd &&
    thread.connectionId === connectionId &&
    thread.serviceBinding === serviceBinding &&
    thread.service === service &&
    !thread.connectionLost &&
    thread.configCheck === config &&
    config?.status === "ready" &&
    !thread.modelDrift &&
    !thread.configuring &&
    !thread.configError;
  if (
    !valid() ||
    !serviceBinding?.revision ||
    !connectionId ||
    !service ||
    !config
  )
    throw new ComputeHold("access");
  const launch = thread.serviceModelValue ?? service.model;
  const manual = {
    agentId,
    sessionId: thread.nativeSessionId,
    connectionId,
    current: config.current,
  };
  // A user-initiated review replaces only this entry's prior, unoffered
  // decision. A decline or interrupted review must not restore that ticket.
  const prior = clearManualAuthority(blocks);
  if (prior)
    void invoke("compute_cancel_preparation", { reference: prior }).catch(
      () => {},
    );
  const result = await invoke<
    | Preparation
    | { kind: "current"; authorization: string }
    | { kind: "hold"; action: "reconnect" }
  >("compute_prepare", {
    input: { ...newDraftIntent(), cwd, blocks: localInput(blocks), manual },
  });
  if (
    result.kind === "current" &&
    valid() &&
    typeof result.authorization === "string" &&
    result.authorization.trim()
  ) {
    bindManualAuthority(blocks, result.authorization);
    return;
  }
  if (result.kind === "hold" && result.action === "reconnect") {
    if (valid()) threads.requireServiceReconnect(thread, connectionId);
    throw new Error(STRINGS.service.reconnect);
  }
  if (result.kind === "hold" && result.action === "limits")
    throw new ComputeHold("limits");
  if (result.kind !== "prepared") throw new ComputeHold("access");
  const { reference, confirm: ask } = result;
  try {
    const stillSelected = () => {
      const snapshot = config.current as { choices?: unknown } | null;
      if (!valid() || !Array.isArray(snapshot?.choices)) return false;
      const choices = snapshot.choices.filter((c) => c?.category === "model");
      return (
        !!service.model &&
        launch.endsWith(service.model) &&
        (thread.serviceModelValue ?? service.model) === launch &&
        choices.length === 1 &&
        choices[0]?.type === "select" &&
        choices[0].value ===
          launch.slice(0, -service.model.length) + result.service.model
      );
    };
    if (
      !stillSelected() ||
      !reference ||
      !ask ||
      ask.manual !== true ||
      !serviceBinding.source ||
      result.agentId !== agentId ||
      result.cwd !== cwd ||
      result.service.id !== service.id ||
      result.service.revision !== serviceBinding.revision ||
      ask.serviceRevision !== serviceBinding.revision ||
      ask.source !== serviceBinding.source ||
      ask.agentId !== agentId ||
      ask.cwd !== cwd ||
      ask.serviceId !== service.id ||
      ask.model !== result.service.model ||
      !ask.model ||
      !(await confirm(ask, signal)) ||
      !stillSelected()
    )
      throw new ComputeHold("access");
    await validateQueuedAttachments(blocks, { canApplyUpdates: valid, signal });
    if (
      !stillSelected() ||
      (await invoke<boolean>("compute_confirm_preparation", {
        reference,
        blocks: localInput(blocks),
      })) !== true ||
      !stillSelected()
    )
      throw new ComputeHold("access");
    bindPreparedIntent(blocks, reference);
  } catch (error) {
    if (reference)
      void invoke("compute_cancel_preparation", { reference }).catch(() => {});
    throw error;
  }
}

const reviewing = new WeakSet<PromptBlock[]>();

/** Called only by the explicit continue button. Never renew an earlier
 * permission on background drain, configuration change, or restart. */
export async function reviewQueuedTask(
  target: QueueContinuation,
  controller: AbortController,
  ask: (
    request: PermissionRequest,
    signal: AbortSignal,
    blocks: readonly PromptBlock[],
    current: () => boolean,
  ) => Promise<boolean>,
) {
  const { thread, head, key } = target;
  if (!head || !thread.serviceBinding)
    return threads.continueQueue(key, target);
  const connection = thread.connectionId;
  const interrupted = draftPersistence.captureInteractionInterruption();
  const current = () =>
    !controller.signal.aborted &&
    !interrupted() &&
    threads.canContinueQueue(thread) &&
    thread.connectionId === connection &&
    ownsQueueContinuation(thread, target);
  if (reviewing.has(head) || !current()) return;
  reviewing.add(head);
  const off = threads.subscribeThread(key, () => {
    if (!current()) controller.abort();
  });
  try {
    await confirmManualTask(
      thread,
      head,
      controller.signal,
      current,
      (request, signal) => ask(request, signal, head, current),
    );
    if (!current()) return;
  } finally {
    off();
    reviewing.delete(head);
  }
  return threads.continueQueue(key, target);
}
