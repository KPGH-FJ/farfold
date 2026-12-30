type DraftConfigurationOptions = Partial<
  Record<"model" | "thought_level", string>
>;

export interface OpenInput {
  inquirySignal?: AbortSignal;
  inquiryCurrent?: () => boolean;
  /** Read-only preparation cannot authorize an Agent operation. */
  inquiryPermissions?: "ask" | "cancel";
  /** Off-screen model discovery cannot answer setup or account questions. */
  inquiryElicitation?: "cancel";
  agentId: string;
  cwd: string;
  nativeSessionId?: string;
  /** Explicit reread of an existing incomplete conversation. Frontend only. */
  retryHistory?: true;
  /** A visible reconnect keeps the editor on its existing work location. */
  preserveWorkLocation?: true;
  openPurpose?:
    | "conversation"
    | "preparation"
    | "codex-official-check"
    | "service-reconnect"
    | "codex-official-work"
    | "codex-official-readonly-work";
  configOptions?: Record<string, unknown> | null;
  draftConfigOptions?: DraftConfigurationOptions;
  fresh?: boolean;
  /** An ordinary, unbound first send. Never change it into a preparation open. */
  draftIntent?: { readonly id: string; readonly attempt: number };
  /** Opaque one-opening reference returned by the native selector. */
  preparedIntent?: string;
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
  return JSON.stringify([
    input.agentId,
    input.cwd,
    input.service ?? null,
    input.serviceRevision ?? "",
    input.draftScope ?? "",
    ...(input.preparedIntent ? [input.preparedIntent] : []),
    ...(!input.nativeSessionId && input.draftIntent
      ? [input.draftIntent.id, input.draftIntent.attempt]
      : []),
    input.openPurpose === "codex-official-check" ||
    input.openPurpose === "codex-official-work" ||
    input.openPurpose === "codex-official-readonly-work"
      ? input.openPurpose
      : null,
  ]);
}

export function sessionOpeningKey(input: OpenInput): string {
  return JSON.stringify([
    draftGroup(input),
    input.nativeSessionId ?? null,
    input.nativeSessionId ? null : Boolean(input.fresh),
  ]);
}
