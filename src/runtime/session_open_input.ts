type DraftConfigurationOptions = Partial<
  Record<"model" | "thought_level", string>
>;

export interface OpenInput {
  inquirySignal?: AbortSignal;
  inquiryCurrent?: () => boolean;
  /** Read-only preparation cannot authorize an Agent operation. */
  inquiryPermissions?: "ask" | "cancel";
  agentId: string;
  cwd: string;
  nativeSessionId?: string;
  openPurpose?:
    | "conversation"
    | "preparation"
    | "codex-official-check"
    | "service-reconnect";
  configOptions?: Record<string, unknown> | null;
  draftConfigOptions?: DraftConfigurationOptions;
  fresh?: boolean;
  /** Allow an abandoned ordinary draft to withdraw only its waiting open. */
  cancelWaitingDraft?: true;
  /** Separate preparation drafts from the ordinary unsent conversation. Memory only. */
  draftScope?: string;
  service?: import("./credentials").ServiceSelection | null;
  serviceRevision?: string;
}

export function selectedDraftConfiguration(
  config: Record<string, unknown>,
): DraftConfigurationOptions | undefined {
  const options: DraftConfigurationOptions = {};
  for (const id of ["model", "thought_level"] as const) {
    const value = config[id];
    if (typeof value === "string") options[id] = value;
  }
  return Object.keys(options).length ? options : undefined;
}

export function draftGroup(input: OpenInput): string {
  return `${input.agentId}|${input.cwd}|${JSON.stringify(input.service ?? null)}|${input.serviceRevision ?? ""}|${input.draftScope ?? ""}${input.openPurpose === "codex-official-check" ? "|official-check" : ""}`;
}
