/** App-owned close reasons, never inferred from Agent error text. */
export type ConnectionCloseReason =
  | "idle"
  | "user"
  | "shutdown"
  | "configuration"
  | "startup_failed"
  | "unexpected";

/** Only receive and preserve facts from the original channel while a typed
 * process exit drains its tail. Outbound actions still see connectionLost. */
export function canReceiveConnectionTail(thread: {
  connectionLost: boolean;
  connectionId?: string;
  drainingProcessExitConnectionId?: string;
}): boolean {
  return (
    !thread.connectionLost ||
    Boolean(
      thread.connectionId &&
      thread.drainingProcessExitConnectionId === thread.connectionId,
    )
  );
}

export function connectionCloseReason(value: unknown): ConnectionCloseReason {
  switch (value) {
    case "idle":
    case "user":
    case "shutdown":
    case "configuration":
    case "startup_failed":
      return value;
    default:
      return "unexpected";
  }
}
