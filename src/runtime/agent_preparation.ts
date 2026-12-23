import { connectionWorkEnded } from "./session_process_ended";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  threads,
  hasPendingRequests,
  type SendAdmission,
  type ThreadState,
} from "./sessions";
import type { ServiceSelection } from "./credentials";
import type { AgentCardModel } from "./agents";
import { ACCESS_STRINGS as S } from "./access_strings";
import { uiError } from "./ui_error";
import { subscribeAuthenticationChanges } from "./authentication";
import type { AuthTarget } from "./auth_activity";
import { AUTH_ACTIVITY_STRINGS as A } from "./auth_strings";
import { modelConfigOption } from "./session_projection";
import { sameConfigurationSnapshot } from "./config_check";

export interface PreparationInput {
  agentId: string;
  agentName: string;
  cwd: string;
  program: string;
  service: (ServiceSelection & { revision: string }) | null;
  config?: Record<string, unknown>;
  /** Retain expected choices without applying them while reading options. */
  readOptionsOnly?: boolean;
}
export type PreparationPhase =
  | "untested"
  | "opening"
  | "submitting"
  | "running"
  | "needs_action"
  | "stopping"
  | "passed"
  | "failed"
  | "cancelled"
  | "unknown"
  | "stale";
export function preparationPhaseLabel(phase: PreparationPhase): string {
  return {
    untested: S.testNotRun,
    opening: S.testPreparing,
    submitting: S.testSending,
    running: S.testRunning,
    needs_action: S.testNeedsAction,
    stopping: S.testStopping,
    passed: S.testPassed,
    failed: S.testFailed,
    cancelled: S.testCancelled,
    unknown: S.testUnknown,
    stale: S.testStale,
  }[phase];
}
export interface PreparationSnapshot {
  phase: PreparationPhase;
  input: PreparationInput | null;
  threadKey: string | null;
  config: Record<string, unknown>;
  prompt: string;
  reply: string;
  error: string | null;
  /** Failure of the model-options read, separate from a later test request. */
  readError?: string | null;
  explicitReadTargets?: readonly string[];
}
type Port = Pick<
  typeof threads,
  | "open"
  | "thread"
  | "subscribeThread"
  | "send"
  | "cancel"
  | "discardDraft"
  | "retirePreparationDraft"
  | "dequeue"
  | "rename"
  | "setConfig"
>;
type Attempt = {
  thread: ThreadState;
  connectionId: ThreadState["connectionId"];
  base: number;
  marker: string;
  config: string;
  admission: SendAdmission | null;
  sending: boolean;
  cancelled: boolean;
  applyingModel: boolean;
};

export function preparationProgram(card: AgentCardModel): string {
  return JSON.stringify([
    card.id,
    card.programPath,
    card.discoveredPath,
    card.version,
    card.localVersion,
  ]);
}
function context(input: PreparationInput): string {
  return JSON.stringify([
    input.agentId,
    input.cwd,
    input.program,
    input.service,
  ]);
}
const readTarget = (target: AuthTarget) =>
  JSON.stringify([target.agentId, target.cwd, target.source ?? null]);
export function preparationNeedsExplicitRead(
  snapshot: PreparationSnapshot,
  input: { agentId: string; cwd: string; service?: unknown },
): boolean {
  // Configuration actions use existing settings only. A different API source
  // may be prepared, but must not consume the original target's read gate.
  return (
    !input.service &&
    !!snapshot.explicitReadTargets?.includes(readTarget(input))
  );
}
/** New-draft entries share the preparation owner's original read gate. */
export function pendingPreparationRead(input: {
  agentId: string;
  cwd?: string | null;
  service?: unknown;
}): boolean {
  if (input.service) return false;
  const snapshot = preparationFor(input.agentId).getSnapshot();
  // A directory card without a location routes to preparation, where the
  // actual location is checked before admitting a new draft.
  return input.cwd == null
    ? !!snapshot.explicitReadTargets?.length
    : preparationNeedsExplicitRead(snapshot, { ...input, cwd: input.cwd });
}
export function preparationMatches(
  snapshot: PreparationSnapshot,
  input: PreparationInput,
): boolean {
  if (!preparationContextMatches(snapshot, input)) return false;
  // An explicit choice belongs to the caller. A previous preparation may fill
  // in omitted defaults, but must never replace a newly selected model/value.
  return Object.entries(input.config ?? {}).every(
    ([id, value]) =>
      JSON.stringify(snapshot.config[id]) === JSON.stringify(value),
  );
}
export function preparationContextMatches(
  snapshot: PreparationSnapshot,
  input: PreparationInput,
): boolean {
  return !!snapshot.input && context(snapshot.input) === context(input);
}
/** Failed reads belong to the requested choices, even when the Agent returned different values. */
export function preparationRequestMatches(
  snapshot: PreparationSnapshot,
  input: PreparationInput,
): boolean {
  return (
    preparationContextMatches(snapshot, input) &&
    configKey(snapshot.input?.config ?? {}) === configKey(input.config ?? {})
  );
}
/** A successful options read can expose a mismatch for explicit reselection. */
export function preparationReadMatches(
  snapshot: PreparationSnapshot,
  input: PreparationInput,
): boolean {
  return (
    !!input.readOptionsOnly &&
    !!snapshot.input?.readOptionsOnly &&
    preparationRequestMatches(snapshot, input)
  );
}
function selectedConfig(thread: ThreadState): Record<string, unknown> {
  return Object.fromEntries(
    thread.configOptions.map((option) => [option.id, option.currentValue]),
  );
}
function configKey(config: Record<string, unknown>): string {
  return JSON.stringify(
    Object.entries(config).sort(([a], [b]) => a.localeCompare(b)),
  );
}
function testEnding(attempt: Attempt) {
  return attempt.thread.items.find(
    (item, index) => index >= attempt.base && item.kind === "settled",
  );
}

function unconfirmedTestEnd(
  attempt: Attempt,
  end: ReturnType<typeof testEnding>,
) {
  const { thread } = attempt;
  return (
    (end?.kind === "settled" && end.status === "unknown") ||
    (thread.connectionOutcomeUnknown &&
      (!end || thread.items.indexOf(end, attempt.base) >= thread.roundItemBase))
  );
}

function outstanding(thread: ThreadState | undefined): boolean {
  return (
    !!thread &&
    (thread.submitting ||
      (!connectionWorkEnded(thread) &&
        (thread.running ||
          thread.stopping ||
          thread.stopUnconfirmed ||
          thread.connectionOutcomeUnknown ||
          !!thread.uncertainPrompt ||
          hasPendingRequests(thread))))
  );
}
export const testInProgress = (phase: PreparationPhase) =>
  ["opening", "submitting", "running", "needs_action", "stopping"].includes(
    phase,
  );

/** Presentation owner only. Execution, events, approvals and cancellation stay in threads. */
export class AgentPreparation {
  private snapshot: PreparationSnapshot = {
    phase: "untested",
    input: null,
    threadKey: null,
    config: {},
    prompt: "",
    reply: "",
    error: null,
  };
  private listeners = new Set<() => void>();
  private revision = 0;
  private attempt: Attempt | null = null;
  private unsubscribe: (() => void) | undefined;
  private inquiryAbort: AbortController | null = null;
  private opening: Promise<void> | null = null;
  private marker = "";
  constructor(
    private readonly port: Port = threads,
    private readonly id: () => string = () => crypto.randomUUID(),
  ) {}
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(change: Partial<PreparationSnapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
    notifyPreparations();
  }
  private currentThread() {
    return this.snapshot.threadKey
      ? this.port.thread(this.snapshot.threadKey)
      : undefined;
  }
  private ownsConnection(attempt: Attempt) {
    return (
      this.attempt === attempt &&
      this.currentThread() === attempt.thread &&
      attempt.thread.connectionId === attempt.connectionId
    );
  }

  // This ordinary conversation can outlive the test. Its key alone cannot
  // authorize cancellation, including when admission settles after the test.
  private cancelTest(attempt: Attempt) {
    if (
      this.ownsConnection(attempt) &&
      attempt.admission?.status === "accepted" &&
      attempt.thread.running &&
      !attempt.thread.stopping &&
      !attempt.thread.stopUnconfirmed &&
      !testEnding(attempt)
    )
      return this.port.cancel(attempt.thread.key);
  }

  canPrepare() {
    return !this.attempt?.sending && !outstanding(this.currentThread());
  }
  requireExplicitRead(target: AuthTarget, invalidate = true) {
    if (invalidate) this.invalidate(false);
    this.publish({
      explicitReadTargets: [
        ...new Set([
          ...(this.snapshot.explicitReadTargets ?? []),
          readTarget(target),
        ]),
      ],
    });
  }
  /** Account ownership is already acquired by AuthActivity. Retire only its
   * own never-prompted read, keeping failed closes attached for a retry. */
  prepareForAccount(target: AuthTarget): Promise<void> | undefined {
    const own =
      this.snapshot.input?.agentId === target.agentId &&
      this.snapshot.input.cwd === target.cwd &&
      !this.snapshot.input.service &&
      !target.source;
    if (own && this.opening) {
      const opening = this.opening;
      return opening.then(() => {
        if (this.opening === opening) this.opening = null;
        return this.prepareForAccount(target);
      });
    }
    const thread = this.currentThread();
    if (
      this.attempt?.sending ||
      outstanding(thread) ||
      (own &&
        thread?.identity === "draft" &&
        this.attempt &&
        !connectionWorkEnded(thread))
    )
      return Promise.reject(new Error(A.workHint));
    this.invalidate(false);
    if (!own || thread?.identity !== "draft") return;
    const input = this.snapshot.input;
    return this.port
      .retirePreparationDraft(
        thread.key,
        () =>
          this.snapshot.input === input &&
          this.snapshot.threadKey === thread.key &&
          this.currentThread() === thread &&
          thread.agentId === target.agentId &&
          thread.cwd === target.cwd &&
          !this.attempt,
      )
      .then(() => {
        if (this.snapshot.threadKey === thread.key)
          this.publish({ threadKey: null });
      });
  }
  verified(program: string): boolean {
    const thread = this.currentThread();
    return (
      this.snapshot.phase === "passed" &&
      this.snapshot.input?.program === program &&
      !!thread &&
      !thread.connectionLost &&
      !thread.sourceError &&
      !thread.modelDrift &&
      !thread.configuring &&
      !!this.attempt &&
      this.ownsConnection(this.attempt) &&
      configKey(selectedConfig(thread)) === this.attempt.config
    );
  }

  async recheckExistingDraft(
    input: PreparationInput,
    ownsDraft: () => boolean,
  ) {
    if (
      input.service ||
      !Object.keys(input.config ?? {}).length ||
      !ownsDraft() ||
      !this.canPrepare() ||
      !preparationNeedsExplicitRead(this.snapshot, input)
    )
      return false;
    const read = this.prepare(
      { ...input, readOptionsOnly: true },
      true,
      ownsDraft,
    );
    const ticket = this.revision;
    await read;
    return (
      ticket === this.revision &&
      ownsDraft() &&
      !preparationNeedsExplicitRead(this.snapshot, input)
    );
  }

  prepare(
    input: PreparationInput,
    fresh = false,
    ownsDraft?: () => boolean,
  ): Promise<void> {
    if (!fresh && preparationNeedsExplicitRead(this.snapshot, input))
      return Promise.resolve();
    const same =
      (preparationMatches(this.snapshot, input) ||
        preparationReadMatches(this.snapshot, input)) &&
      !!this.snapshot.input?.readOptionsOnly === !!input.readOptionsOnly;
    if (!fresh && same && this.snapshot.phase === "opening")
      return this.opening ?? Promise.resolve();
    // Automatic reads and navigation retain this input's failure. Only the
    // explicit retry action (fresh) or a changed input starts another read.
    if (
      !fresh &&
      this.snapshot.phase === "failed" &&
      (same || preparationRequestMatches(this.snapshot, input))
    )
      return Promise.resolve();
    const existing = this.currentThread();
    // Process completion permits only a new explicit read, never an automatic retry.
    if (!fresh && existing && connectionWorkEnded(existing))
      return Promise.resolve();
    if (
      !fresh &&
      same &&
      existing &&
      !existing.connectionLost &&
      !existing.openError &&
      (existing.identity === "draft" || this.snapshot.phase === "passed")
    ) {
      if (
        input.readOptionsOnly &&
        !preparationRequestMatches(this.snapshot, input)
      )
        this.publish({ input });
      return Promise.resolve();
    }
    if (this.attempt?.sending || outstanding(existing))
      return Promise.resolve();
    this.inquiryAbort?.abort();
    const inquiryAbort = new AbortController();
    this.inquiryAbort = inquiryAbort;
    const ticket = ++this.revision;
    const readTargets = this.snapshot.explicitReadTargets;
    if (this.attempt) this.attempt.cancelled = true;
    this.attempt = null;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (existing?.identity === "draft")
      void this.port.discardDraft(existing.key);
    this.marker = `FARFOLD-${this.id()}`;
    this.publish({
      phase: "opening",
      readError: null,
      input,
      threadKey: null,
      config: input.config ?? {},
      prompt: S.testPrompt(this.marker),
      reply: "",
      error: null,
    });
    const request = (async () => {
      try {
        const thread = await this.port.open({
          inquirySignal: inquiryAbort.signal,
          inquiryCurrent: () =>
            ticket === this.revision &&
            this.snapshot.phase === "opening" &&
            (!ownsDraft || ownsDraft()),
          agentId: input.agentId,
          cwd: input.cwd,
          service: input.service,
          serviceRevision: input.service?.revision,
          configOptions: input.readOptionsOnly ? null : (input.config ?? null),
          fresh: true,
          draftScope: `preparation:${input.agentId}:${ticket}:${this.id()}`,
        });
        if (
          ticket !== this.revision ||
          (ownsDraft && (!ownsDraft() || this.snapshot.phase !== "opening"))
        ) {
          await this.port.discardDraft(thread.key);
          if (ticket === this.revision) this.publish({ phase: "stale" });
          return;
        }
        const config = selectedConfig(thread);
        const applied = Object.entries(input.config ?? {}).every(
          ([id, value]) => JSON.stringify(config[id]) === JSON.stringify(value),
        );
        const compatible = ownsDraft
          ? thread.identity === "draft" &&
            thread.agentId === input.agentId &&
            thread.cwd === input.cwd &&
            !thread.service &&
            sameConfigurationSnapshot(input.config, config)
          : input.readOptionsOnly || applied;
        // An open can resolve after buffered failure events were applied.
        // Empty requested choices must not make that failed read successful.
        const confirmed =
          compatible &&
          !thread.openError &&
          !thread.modelDrift &&
          !thread.configError &&
          !thread.connectionLost &&
          !thread.sourceError &&
          !thread.configuring;
        const readError = confirmed
          ? null
          : compatible
            ? S.testPrepareFailed
            : S.testSelectionNotApplied;
        this.publish({
          phase: confirmed ? "untested" : "failed",
          readError,
          // Only this still-current, explicit read may release its target.
          // Other entrances stay blocked while it opens or fails to restore
          // the choices, and a late result cannot release a newer read gate.
          explicitReadTargets:
            fresh &&
            !input.service &&
            confirmed &&
            this.snapshot.explicitReadTargets === readTargets
              ? this.snapshot.explicitReadTargets?.filter(
                  (target) => target !== readTarget(input),
                )
              : this.snapshot.explicitReadTargets,
          threadKey: thread.key,
          config,
          error: readError,
        });
        // A failed read belongs to this request until an explicit retry.
        // Do not let a following connection observation turn it into ready.
        if (!confirmed) return;
        this.unsubscribe = this.port.subscribeThread(thread.key, () =>
          this.observe(),
        );
        this.observe();
      } catch (error) {
        if (ticket === this.revision)
          this.publish({
            phase: "failed",
            readError: uiError(error, S.testPrepareFailed),
            error: uiError(error, S.testPrepareFailed),
          });
      } finally {
        if (ticket === this.revision) this.opening = null;
      }
    })();
    this.opening = request;
    return request;
  }

  confirmRead(input: PreparationInput): Record<string, unknown> | null {
    const thread = this.currentThread();
    if (
      !input.readOptionsOnly ||
      !this.snapshot.input?.readOptionsOnly ||
      !preparationContextMatches(this.snapshot, input) ||
      (!preparationReadMatches(this.snapshot, input) &&
        !preparationMatches(this.snapshot, input)) ||
      this.snapshot.phase !== "untested" ||
      !thread ||
      thread.identity !== "draft" ||
      outstanding(thread) ||
      thread.configuring ||
      thread.configError ||
      thread.modelDrift ||
      thread.connectionLost ||
      thread.openError ||
      thread.sourceError ||
      !thread.workEnabled
    )
      return null;
    const config = selectedConfig(thread);
    if (configKey(config) !== configKey(this.snapshot.config)) return null;
    this.publish({ input: { ...input, config } });
    return config;
  }

  async start(): Promise<void> {
    const thread = this.currentThread();
    if (
      !thread ||
      thread.identity !== "draft" ||
      outstanding(thread) ||
      thread.configuring ||
      thread.configError ||
      thread.modelDrift ||
      thread.connectionLost ||
      thread.openError ||
      !thread.workEnabled ||
      (this.snapshot.input?.readOptionsOnly &&
        !preparationMatches(this.snapshot, this.snapshot.input)) ||
      this.snapshot.phase !== "untested"
    )
      return;
    // Synchronous ownership prevents two clicks in the same React event batch.
    const attempt: Attempt = {
      thread,
      connectionId: thread.connectionId,
      base: thread.items.length,
      marker: this.marker,
      config: configKey(selectedConfig(thread)),
      admission: null,
      sending: true,
      cancelled: false,
      applyingModel: false,
    };
    this.attempt = attempt;
    const blocks = [{ type: "text" as const, text: this.snapshot.prompt }];
    this.publish({ phase: "submitting", reply: "", error: null });
    try {
      if (!this.ownsConnection(attempt) || attempt.cancelled) return;
      if (thread.configCheck?.explicitModelApply) {
        const model = modelConfigOption(thread.configOptions);
        if (!model || typeof model.currentValue !== "string")
          throw new Error(S.testSelectionNotApplied);
        attempt.applyingModel = true;
        try {
          await this.port.setConfig(thread.key, model.id, model.currentValue);
        } finally {
          attempt.applyingModel = false;
        }
        if (this.attempt !== attempt || attempt.cancelled) return;
        if (
          !this.ownsConnection(attempt) ||
          thread.configError ||
          thread.modelDrift ||
          thread.connectionLost ||
          configKey(selectedConfig(thread)) !== attempt.config
        )
          throw new Error(S.testSelectionNotApplied);
      }
      attempt.admission = await this.port.send(thread.key, blocks);
      if (!this.ownsConnection(attempt)) return;
      if (attempt.admission.status === "accepted") {
        // This is a normal, visible conversation; only its metadata is named here.
        void this.port
          .rename(
            thread.key,
            S.testTitle(this.snapshot.input?.agentName ?? thread.agentId),
          )
          .catch(() => undefined);
      } else if (
        attempt.admission.status === "rejected" ||
        attempt.admission.status === "queued"
      ) {
        const position = thread.queued.indexOf(blocks);
        if (position >= 0) this.port.dequeue(thread.key, position);
      }
    } catch (error) {
      attempt.admission = { status: "rejected", reason: "failed" };
      if (this.attempt === attempt)
        this.publish({ error: uiError(error, S.testFailed) });
    } finally {
      attempt.sending = false;
      // Never send cancel before a still-pending prompt admission can dispatch.
      if (attempt.cancelled) await this.cancelTest(attempt);
      if (this.attempt === attempt) this.observe();
    }
  }

  private observe() {
    const thread = this.currentThread();
    if (!thread) return;
    const config = selectedConfig(thread);
    const attempt = this.attempt;
    if (!attempt) {
      this.publish({
        config,
        ...(thread.connectionLost || thread.openError
          ? { phase: "stale" as const, error: S.testConnectionChanged }
          : {}),
      });
      return;
    }
    if (
      !this.ownsConnection(attempt) ||
      configKey(config) !== attempt.config ||
      thread.modelDrift ||
      (thread.configuring && !attempt.applyingModel)
    ) {
      attempt.cancelled = true;
      this.publish({ phase: "stale", config, error: S.testSelectionChanged });
      return;
    }
    const end = testEnding(attempt);
    // applyTurnEnd clears stopUnconfirmed. A later timeout belongs to the
    // next prompt, even though it still prevents preparing another test.
    const stopUnconfirmed = !end && thread.stopUnconfirmed;
    const reply = thread.items
      .slice(
        attempt.base,
        end ? thread.items.indexOf(end, attempt.base) : undefined,
      )
      .filter((item) => item.kind === "agent")
      .map((item) => (item.kind === "agent" ? item.text : ""))
      .join("");
    const common = { config, reply };
    if (attempt.cancelled) {
      this.publish({
        ...common,
        phase:
          stopUnconfirmed ||
          unconfirmedTestEnd(attempt, end) ||
          (!end && thread.uncertainPrompt) ||
          thread.connectionLost
            ? "unknown"
            : (!end && outstanding(thread)) || attempt.sending
              ? "stopping"
              : "cancelled",
        error: null,
      });
    } else if (
      thread.connectionLost ||
      thread.sourceError ||
      attempt.admission?.status === "unknown" ||
      stopUnconfirmed
    ) {
      this.publish({ ...common, phase: "unknown", error: S.testUnknown });
    } else if (
      attempt.admission?.status === "rejected" ||
      attempt.admission?.status === "queued"
    ) {
      this.publish({
        ...common,
        phase: "failed",
        error: this.snapshot.error ?? S.testNotAdmitted,
      });
    } else if (!end && hasPendingRequests(thread)) {
      this.publish({ ...common, phase: "needs_action", error: null });
    } else if (
      attempt.admission?.status === "accepted" &&
      end?.kind === "settled"
    ) {
      const phase =
        end.status === "done" && reply.trim() === attempt.marker
          ? "passed"
          : end.status === "stopped"
            ? "cancelled"
            : end.status === "unknown"
              ? "unknown"
              : "failed";
      this.publish({
        ...common,
        phase,
        error:
          phase === "passed" || phase === "cancelled"
            ? null
            : (end.error ??
              (reply.trim() ? S.testUnexpectedReply : S.testNoReply)),
      });
    } else {
      this.publish({
        ...common,
        phase: attempt.sending ? "submitting" : "running",
      });
    }
  }

  /** Invalidate success synchronously, but retain execution ownership until it settles. */
  invalidate = (discardDraft = true): void => {
    this.inquiryAbort?.abort();
    // Account changes retain an in-flight preview so their owner can await
    // its actual close acknowledgment instead of losing it to best-effort cleanup.
    if (discardDraft || !this.opening) ++this.revision;
    const attempt = this.attempt;
    const end = attempt && testEnding(attempt);
    // applyTurnEnd always records replyReceived, even for AUTH_REQUIRED with
    // no reply; a synthetic connection-loss ending has no such receipt field.
    if (
      attempt &&
      !attempt.sending &&
      (attempt.admission?.status === "rejected" ||
        attempt.admission?.status === "queued" ||
        (end?.kind === "settled" &&
          !unconfirmedTestEnd(attempt, end) &&
          end.replyReceived !== undefined))
    ) {
      // A completed test keeps its conversation, but no longer owns an active
      // attempt. Rechecking the account may now close this idle connection;
      // that later disconnect cannot make the old request's outcome unknown.
      this.attempt = null;
      this.unsubscribe?.();
      this.unsubscribe = undefined;
      this.publish({ phase: "stale", error: null });
      return;
    }
    if (attempt) {
      attempt.cancelled = true;
      // An unconfirmed stop or admission can stay outstanding without
      // another cancel or thread event to correct the displayed phase.
      if (
        this.ownsConnection(attempt) &&
        (attempt.sending || outstanding(attempt.thread))
      )
        this.observe();
      else this.publish({ phase: "stale", error: null });
      if (!attempt.sending)
        void this.cancelTest(attempt)?.then(() => {
          if (this.attempt === attempt) this.observe();
        });
    } else {
      const thread = this.currentThread();
      if (discardDraft && thread?.identity === "draft")
        void this.port.discardDraft(thread.key);
      this.unsubscribe?.();
      this.unsubscribe = undefined;
      this.publish({
        phase: "stale",
        ...(discardDraft ? { threadKey: null } : {}),
        error: null,
      });
    }
  };
  stop = (): void => this.invalidate();
}

const preparations = new Map<string, AgentPreparation>();
// All authentication entry points revoke existing results, including advanced settings.
// Ordinary connection/event observations never emit this user-action notification.
subscribeAuthenticationChanges((agentId) => {
  preparations.get(agentId)?.invalidate(false);
});
const listeners = new Set<() => void>();
let version = 0;
function notifyPreparations() {
  version++;
  for (const listener of listeners) listener();
}
export function preparationFor(agentId: string): AgentPreparation {
  let preparation = preparations.get(agentId);
  if (!preparation) {
    preparation = new AgentPreparation();
    preparations.set(agentId, preparation);
  }
  return preparation;
}
export function usePreparation(
  agentId: string,
  draftReview = false,
  active = true,
) {
  const [draftController] = useState(() =>
    draftReview ? new AgentPreparation() : null,
  );
  const controller = draftController ?? preparationFor(agentId);
  useEffect(() => {
    if (draftController && active) return () => draftController.invalidate();
  }, [draftController, active]);
  return {
    controller,
    state: useSyncExternalStore(
      controller.subscribe,
      controller.getSnapshot,
      controller.getSnapshot,
    ),
  };
}
export function usePreparationChanges() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => version,
    () => version,
  );
}
