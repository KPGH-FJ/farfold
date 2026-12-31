import { STRINGS } from "./strings";
import { ERROR_STRINGS } from "./error_strings";
import { WORKSPACE_STRINGS } from "./workspace_strings";

export function isLocalProgramChanged(reason: unknown): boolean {
  return (
    reason === "AGENT_LOCAL_PROGRAM_CHANGED" ||
    (reason instanceof Error &&
      reason.name === "Error" &&
      reason.message === "AGENT_LOCAL_PROGRAM_CHANGED")
  );
}

export function isSessionToolChangePending(reason: unknown): boolean {
  return (
    reason === "SESSION_TOOL_CHANGE_PENDING" ||
    (reason instanceof Error &&
      reason.name === "Error" &&
      reason.message === "SESSION_TOOL_CHANGE_PENDING")
  );
}

/** Exact app-owned directory error only, never an arbitrary diagnostic or path. */
export function workDirectoryError(reason: unknown): string | undefined {
  return String(reason).replace(/^Error: /, "") ===
    "AGENT_WORK_DIRECTORY_UNAVAILABLE"
    ? ERROR_STRINGS.workDirectoryUnavailable
    : undefined;
}

/** Exact app-owned opening codes only; unknown objects and diagnostics stay private. */
export function agentOpenError(reason: unknown): string | undefined {
  if (isLocalProgramChanged(reason))
    return STRINGS.agents.errors.reviewLocalProgram;
  if (isSessionToolChangePending(reason))
    return ERROR_STRINGS.sessionToolChangePending;
  const code =
    typeof reason === "string"
      ? reason.replace(/^Error: /, "")
      : reason instanceof Error &&
          reason.name === "Error" &&
          typeof reason.message === "string"
        ? reason.message
        : undefined;
  switch (code) {
    case "AGENT_INITIALIZE_FAILED":
      return ERROR_STRINGS.agentInitializeFailed;
    case "AGENT_INITIALIZE_TIMEOUT":
      return ERROR_STRINGS.agentInitializeTimeout;
    case "AGENT_CONNECTION_ENDED":
      return ERROR_STRINGS.agentConnectionEnded;
    case "AGENT_START_FAILED":
      return ERROR_STRINGS.agentStartFailed;
    case "AGENT_OPEN_TIMEOUT":
      return ERROR_STRINGS.agentOpenTimeout;
    case "AGENT_OPEN_CLOSED":
      return ERROR_STRINGS.agentOpenClosed;
    case "AGENT_OPEN_SEND_OUTCOME_UNKNOWN":
      return ERROR_STRINGS.agentOpenSendOutcomeUnknown;
    case "AGENT_OPEN_SAVED_WORK_LOCATION_CHANGED":
      return ERROR_STRINGS.savedWorkLocationChanged;
    case "AGENT_OPEN_WORKTREE_LIST_UNAVAILABLE":
      return ERROR_STRINGS.worktreeListUnavailable;
    case "AGENT_OPEN_HISTORY_CONTINUATION_UNSAFE":
      return ERROR_STRINGS.historyContinuationUnsafe;
    case "AGENT_OPEN_PROGRAM_PREPARATION_FAILED":
      return ERROR_STRINGS.agentOpenProgramPreparationFailed;
    case "AGENT_OPEN_SERVICE_RUNTIME_UNVERIFIED":
      return ERROR_STRINGS.agentOpenServiceRuntimeUnverified;
    case "AGENT_OPEN_SERVICE_CONNECTION_BUSY":
      return ERROR_STRINGS.agentOpenServiceConnectionBusy;
    case "AGENT_OPEN_ACCOUNT_ISOLATION_UNAVAILABLE":
      return ERROR_STRINGS.accountIsolationUnavailable;
    case "AGENT_OPEN_ACCOUNT_ORIGINAL_UNAVAILABLE":
      return ERROR_STRINGS.accountOriginalUnavailable;
    case "AGENT_OPEN_ACCOUNT_PROGRAM_REQUIRED":
      return ERROR_STRINGS.accountProgramRequired;
    case "AGENT_OPEN_ACCOUNT_PROFILE_REQUIRED":
      return ERROR_STRINGS.accountProfileRequired;
    case "AGENT_OPEN_ACCOUNT_PROFILE_CHANGED":
      return ERROR_STRINGS.accountProfileChanged;
    case "AGENT_OPEN_ACCOUNT_UNCONFIRMED":
      return ERROR_STRINGS.accountUnconfirmed;
    case "AGENT_OPEN_WAIT_CANCELLED":
      return ERROR_STRINGS.agentOpenWaitCancelled;
  }
}

export function confirmedPromptError(code: string): string | undefined {
  if (code === "AUTH_REQUIRED") return STRINGS.access.authRequired;
  if (code === "PROMPT_IMAGE_TRANSPORT_UNSUPPORTED")
    return WORKSPACE_STRINGS.imageUnsupported;
  if (code === "PROMPT_IMAGE_MODEL_UNSUPPORTED")
    return WORKSPACE_STRINGS.imageInputBlocked.model_text_only;
  if (code === "PROMPT_IMAGE_DISABLED_BY_SETTINGS")
    return WORKSPACE_STRINGS.imageInputBlocked.settings_blocked;
  if (code === "PROMPT_SERVICE_AUTH_FAILED")
    return ERROR_STRINGS.serviceAuthenticationFailed;
  if (code === "PROMPT_MODEL_SERVICE_CONNECTION_FAILED")
    return ERROR_STRINGS.modelServiceConnectionFailed;
  if (code === "PROMPT_PROGRAM_PREPARATION_FAILED")
    return ERROR_STRINGS.programPreparationFailed;
  if (code === "PROMPT_MODEL_PROVIDER_CREDITS_EXHAUSTED")
    return ERROR_STRINGS.modelProviderCreditsExhausted;
}

const stableVersion = "(?:0|[1-9][0-9]{0,19})(?:\\.(?:0|[1-9][0-9]{0,19})){2}";
const stableVersionMismatch = new RegExp(
  `^AGENT_INSTALL_STABLE_VERSION_MISMATCH:(${stableVersion}):(${stableVersion})$`,
);

/** Only present short app-authored, user-language errors; never raw transport diagnostics. */
export function uiError(reason: unknown, fallback: string): string {
  const raw = String(reason);
  const directory = workDirectoryError(reason);
  if (directory) return directory;
  // Only exact app-authored codes are eligible; payloads and decorated codes
  // remain behind the caller's fallback rather than exposing transport text.
  const opening = agentOpenError(reason);
  if (opening) return opening;
  if (
    typeof reason === "string" ||
    (reason instanceof Error && reason.name === "Error")
  ) {
    const code = typeof reason === "string" ? reason : reason.message;
    const mismatch = stableVersionMismatch.exec(code);
    if (mismatch && mismatch[0] === code)
      return ERROR_STRINGS.installStableVersionMismatch(
        mismatch[1],
        mismatch[2],
      );
  }
  if (
    /AGENT_(?:LOCAL_PROGRAM_|INITIALIZE_|CONNECTION_|START_|OPEN_|WORK_DIRECTORY_|INSTALL_STABLE_VERSION_)/i.test(
      raw,
    )
  )
    return fallback;
  const text = raw.replace(/^Error:\s*/, "");
  const promptError = confirmedPromptError(text);
  if (promptError) return promptError;
  return /^[\u3400-\u9fff]/.test(text) &&
    text.length <= 180 &&
    !/[\r\n]|runtime|host|acp|原生|绑定|代次|投影|占用|session|turn|构建|引用|对账|沉降|上游|sidecar|adapter|json|握手|envelope/i.test(
      text,
    )
    ? text
    : fallback;
}

/** User-language reason plus the original text kept for collapsed details. */
export interface UiNotice {
  message: string;
  /** Raw error text/code shown only inside expandable technical details. */
  detail?: string;
}

/**
 * Normalize an unknown error for the shared error surface: the primary layer
 * gets the `uiError` conclusion, while the original text stays collapsed.
 */
export function toUiNotice(reason: unknown, fallback: string): UiNotice {
  const message = uiError(reason, fallback);
  const raw = String(reason).replace(/^Error:\s*/, "");
  return raw && raw !== message ? { message, detail: raw } : { message };
}
