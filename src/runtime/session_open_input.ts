export interface OpenInput {
  inquirySignal?: AbortSignal;
  inquiryCurrent?: () => boolean;
  /** Read-only preparation cannot authorize an Agent operation. */
  inquiryPermissions?: "ask" | "cancel";
  agentId: string;
  cwd: string;
  nativeSessionId?: string;
  /** Explicit reread of an existing incomplete conversation. Frontend only. */
  retryHistory?: true;
  openPurpose?: "conversation" | "preparation" | "codex-official-check";
  configOptions?: Record<string, unknown> | null;
  fresh?: boolean;
  /** Allow an abandoned ordinary draft to withdraw only its waiting open. */
  cancelWaitingDraft?: true;
  /** Separate preparation drafts from the ordinary unsent conversation. Memory only. */
  draftScope?: string;
  service?: import("./credentials").ServiceSelection | null;
  serviceRevision?: string;
}

export function draftGroup(input: OpenInput): string {
  return JSON.stringify([
    input.agentId,
    input.cwd,
    input.service ?? null,
    input.serviceRevision ?? "",
    input.draftScope ?? "",
    input.openPurpose === "codex-official-check",
  ]);
}

export function sessionOpeningKey(input: OpenInput): string {
  return JSON.stringify([
    draftGroup(input),
    input.nativeSessionId ?? null,
    input.nativeSessionId ? null : Boolean(input.fresh),
  ]);
}
