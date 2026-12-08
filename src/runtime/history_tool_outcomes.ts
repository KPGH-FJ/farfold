import type { ThreadState, ToolCallView } from "./session_types";

const MAX_OUTCOMES = 4096;
const ownerFields = [
  "kind",
  "openToken",
  "connectionId",
  "sessionId",
  "cwd",
  "outcomes",
];

export type HistoryToolOutcome = "interrupted" | "user-rejected";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exact(value: Record<string, unknown>, fields: readonly string[]) {
  return (
    Object.keys(value).length === fields.length &&
    fields.every((key) => Object.hasOwn(value, key))
  );
}

export function isHistoryToolOutcomes(
  value: unknown,
): value is Record<string, unknown> {
  return (
    record(value) &&
    value.kind === "historyToolOutcomes" &&
    !Object.hasOwn(value, "update")
  );
}

export function prepareHistoryToolOutcomes(
  state: ThreadState,
  value: Record<string, unknown>,
  token: string,
): Map<string, HistoryToolOutcome> | undefined {
  if (
    !exact(value, ownerFields) ||
    value.openToken !== token ||
    !state.connectionId ||
    value.connectionId !== state.connectionId ||
    value.sessionId !== state.nativeSessionId ||
    value.cwd !== state.cwd ||
    state.connectionLost ||
    !Array.isArray(value.outcomes) ||
    !value.outcomes.length ||
    value.outcomes.length > MAX_OUTCOMES
  )
    return;

  const outcomes = new Map<string, HistoryToolOutcome>();
  for (const entry of value.outcomes) {
    if (!record(entry) || !exact(entry, ["toolCallId", "outcome"])) return;
    const { toolCallId, outcome } = entry;
    if (
      typeof toolCallId !== "string" ||
      !toolCallId.trim() ||
      toolCallId.length > 1024 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(toolCallId) ||
      (outcome !== "interrupted" && outcome !== "user-rejected") ||
      outcomes.has(toolCallId)
    )
      return;
    outcomes.set(toolCallId, outcome);
  }
  return outcomes;
}

/** Enrich the existing historical step's display, without changing its status. */
export function applyHistoryToolOutcomes(
  state: ThreadState,
  outcomes: ReadonlyMap<string, HistoryToolOutcome>,
): void {
  const calls = new Map<string, ToolCallView | null>();
  for (const item of state.items) {
    if (item.kind !== "tool" || !outcomes.has(item.call.toolCallId)) continue;
    const { call } = item;
    calls.set(call.toolCallId, calls.has(call.toolCallId) ? null : call);
  }
  for (const [id, outcome] of outcomes) {
    const call = calls.get(id);
    if (call?.status === "failed" || call?.status === "cancelled")
      call.historyOutcome = outcome;
  }
}
