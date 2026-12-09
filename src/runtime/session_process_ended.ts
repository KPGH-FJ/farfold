import { Channel } from "@tauri-apps/api/core";
import { hasPendingRequests, type ThreadState } from "./session_types";
import { clearPendingRequests } from "./session_projection";
import type { ConnectionCloseReason } from "./connection_close";
import { pauseQueue } from "./queue";
import type { OpenInput } from "./session_open_input";
import { STRINGS } from "./strings";

export interface ProcessEndedReceipt {
  connectionId: string;
  closeReason: ConnectionCloseReason;
  stdoutIncomplete?: true;
}
// Validate only the independent typed IPC channel, never a raw Agent event.
export function processEndedReceipt(
  value: unknown,
): ProcessEndedReceipt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).length !== (Object.hasOwn(v, "stdoutIncomplete") ? 3 : 2) ||
    (Object.hasOwn(v, "stdoutIncomplete") && v.stdoutIncomplete !== true) ||
    !Object.hasOwn(v, "connectionId") ||
    !Object.hasOwn(v, "closeReason") ||
    typeof v.connectionId !== "string" ||
    !v.connectionId ||
    v.connectionId.length > 4096 ||
    v.connectionId.includes("\0") ||
    typeof v.closeReason !== "string" ||
    ![
      "idle",
      "user",
      "shutdown",
      "configuration",
      "startup_failed",
      "unexpected",
    ].includes(v.closeReason)
  )
    return null;
  return v as unknown as ProcessEndedReceipt;
}
/** Actual external work ended; the old request result may still be unknown. */
export function connectionWorkEnded(thread: ThreadState): boolean {
  return Boolean(
    thread.connectionLost &&
    thread.connectionId &&
    thread.processEndedConnectionId === thread.connectionId,
  );
}

/** A process receipt outlives raw delivery retirement. It applies only to
 * its captured state and connection, including a receipt received before bind. */
export class ProcessEndedChannel extends Channel<unknown> {
  private static readonly completing = new WeakMap<
    ThreadState,
    Promise<void>
  >();

  static deferOpen(
    state: ThreadState | undefined,
    input: Pick<OpenInput, "inquiryCurrent" | "inquirySignal">,
    current: () => ThreadState | undefined,
    open: () => Promise<ThreadState>,
  ): Promise<ThreadState> | undefined {
    const pending = state && this.completing.get(state);
    if (!pending) return;
    return pending.then(() => {
      if (
        current() !== state ||
        input.inquirySignal?.aborted ||
        input.inquiryCurrent?.() === false
      )
        throw new Error(STRINGS.repair.reconnectFailed);
      return open();
    });
  }

  private ended: ProcessEndedReceipt | null = null;
  private state?: ThreadState;
  constructor(
    private current: (key: string) => ThreadState | undefined,
    private apply: (key: string, event: unknown) => void,
    private delivery?: {
      settle(): Promise<void> | undefined;
      owns(key: string): boolean;
      changed(key: string): void;
    },
  ) {
    super();
    this.onmessage = (value) => {
      const receipt = processEndedReceipt(value);
      if (
        !receipt ||
        (this.state && receipt.connectionId !== this.state.connectionId)
      )
        return;
      this.ended ??= receipt;
      this.applyEnded();
    };
  }
  bind(state: ThreadState): void {
    this.state = state;
    this.applyEnded();
  }
  private applyEnded(): void {
    const state = this.state;
    const ended = this.ended;
    if (!state || !ended) return;
    if (ended.connectionId !== state.connectionId) {
      this.ended = null;
      return;
    }
    if (this.current(state.key) !== state) return;
    this.ended = null;
    this.onmessage = () => {};
    const delivery = this.delivery;
    const pending =
      !state.connectionLost && delivery?.owns(state.key)
        ? delivery.settle()
        : undefined;
    if (pending && delivery) {
      // Both IPC channels belong to this connection. Prevent more work now,
      // but let the ordered event queue deliver its final reply and terminal
      // reason before connectionLost retires it.
      state.drainingProcessExitConnectionId = ended.connectionId;
      state.connectionLost = true;
      if (hasPendingRequests(state)) {
        state.connectionOutcomeUnknown = true;
        clearPendingRequests(state);
        state.browserReadRequestId = null;
      }
      pauseQueue(state, "unavailable");
      const finished = pending
        .then(
          () => this.finish(state, ended),
          () => this.finish(state, ended, delivery.owns(state.key)),
        )
        .finally(() => ProcessEndedChannel.completing.delete(state));
      ProcessEndedChannel.completing.set(state, finished);
      delivery.changed(state.key);
    } else {
      this.finish(state, ended);
    }
  }
  private finish(
    state: ThreadState,
    ended: ProcessEndedReceipt,
    incomplete = false,
  ): void {
    if (
      this.current(state.key) !== state ||
      state.connectionId !== ended.connectionId
    )
      return;
    // An explicit close can already have applied the same reaping receipt.
    if (
      state.connectionLost &&
      state.processEndedConnectionId === ended.connectionId &&
      (!(ended.stdoutIncomplete || incomplete) ||
        state.incompleteOutputConnectionId === ended.connectionId)
    )
      return;
    state.processEndedConnectionId = ended.connectionId;
    this.apply(state.key, {
      kind: "connectionLost",
      closeReason: ended.closeReason,
      stdoutIncomplete: incomplete || ended.stdoutIncomplete,
    });
  }
}
