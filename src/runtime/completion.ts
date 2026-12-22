import { STRINGS } from "./strings";
import type { RoundResult } from "./round_result";
import { confirmedPromptError } from "./ui_error";

export interface CompletionEvent {
  stopReason?: string;
  error?: string;
  failure?: unknown;
  usage?: unknown;
  resultUnconfirmed?: boolean;
  /** Derived from the current prompt owner, not a field from the Agent. */
  requestOutcomeUnknown?: boolean;
  failedWorkCloseAvailable?: true;
}

/** A normal end receipt alone does not prove an answer or tool result arrived. */
export function canContinueAfterCompletion(
  status: ReturnType<typeof completion>["status"],
  result: RoundResult,
): boolean {
  return status === "done" && (result === "reply" || result === "tool");
}

export function completion(event: CompletionEvent): {
  status: "failed" | "stopped" | "done" | "unknown";
  error?: string;
} {
  const category = (event.failure as { category?: unknown } | undefined)
    ?.category;
  const messages = event.requestOutcomeUnknown
    ? STRINGS.repair.unconfirmedRequest
    : STRINGS.repair;
  const failureText: Record<string, string> = {
    access: messages.authRequired,
    limit: messages.requestLimit,
    service: messages.serviceFailed,
    connection: STRINGS.thread.connectionLost,
    request: STRINGS.repair.rejected,
  };
  const error = event.failure
    ? (typeof category === "string" && failureText[category]) ||
      messages.requestFailed
    : event.error
      ? event.requestOutcomeUnknown && event.error === "AUTH_REQUIRED"
        ? messages.authRequired
        : (confirmedPromptError(event.error) ?? messages.requestFailed)
      : event.stopReason === "refusal"
        ? STRINGS.repair.rejected
        : event.stopReason === "max_tokens" ||
            event.stopReason === "max_turn_requests"
          ? STRINGS.repair.limitReached
          : undefined;
  return {
    error,
    status: error
      ? "failed"
      : event.stopReason === "cancelled"
        ? "stopped"
        : event.stopReason === "end_turn" && !event.resultUnconfirmed
          ? "done"
          : "unknown",
  };
}
