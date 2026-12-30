import { conversationKey } from "./conversation_key";
import { applyConfigCheck } from "./config_check";
import { replacePermissionEffect } from "./permission_effect";
import {
  readConversationAccess,
  ZERO_SEND_STRINGS,
} from "./conversation_access";
import { pauseQueue } from "./queue";
import { sessionOperations } from "./session_fork_types";
import { workspaceAccessCapability } from "./workspace_access_types";
import { sessionToolInventoryCapability } from "./session_tools_types";
import {
  forgetSessionIdentity,
  identityReadSupport,
} from "./session_identity_types";
import type { OpenInput } from "./session_open_input";
import { draftGroup } from "./session_open_input";
import type { OpenResult } from "./session_open_types";
import {
  freshThreadState,
  normalizeConfigOptions,
  synthesizeModeOption,
} from "./session_projection";
import type { ThreadState } from "./session_types";
import { STRINGS } from "./strings";

function officialWork(result: OpenResult) {
  const read = result.readOnlyWorkVerified;
  const write = result.workspaceWriteVerified;
  if (read === undefined && write === undefined) return;
  if (result.service == null && result.conversationAccess == null) {
    if (read === true && write === undefined) return "read";
    if (write === true && read === undefined) return "write";
  }
  return "invalid";
}

/** A failed or ambiguous receipt must not become an ordinary conversation. */
export function verifyOpenedAccess(
  input: OpenInput,
  result: OpenResult,
  previous?: ThreadState,
) {
  const access = readConversationAccess(result.conversationAccess);
  const work = officialWork(result);
  const read =
    input.openPurpose === "codex-official-readonly-work" ||
    previous?.readOnlyWorkVerified;
  const write =
    input.openPurpose === "codex-official-work" ||
    previous?.workspaceWriteVerified;
  if (
    (input.openPurpose === "codex-official-check" && !access?.receipt) ||
    (previous?.conversationAccess && !access)
  )
    throw new Error(ZERO_SEND_STRINGS.openFailed);
  if (
    work === "invalid" ||
    (read && work !== "read") ||
    (write && work !== "write") ||
    (work && !input.nativeSessionId && !read && !write)
  )
    throw new Error(
      read
        ? ZERO_SEND_STRINGS.openReadOnlyWorkFailed
        : ZERO_SEND_STRINGS.openWorkFailed,
    );
  return access;
}

/** Shared projection for an acknowledged open or official copied-session load.
 * History is still delivered through its own checked channel, never cloned. */
export function openedThreadState(
  input: OpenInput,
  result: OpenResult,
  savedTitle: string | null | undefined,
  existing?: ThreadState,
  restoreQueue?: (state: ThreadState) => void,
): ThreadState {
  const key = conversationKey(
    input.agentId,
    result.cwd,
    result.nativeSessionId,
  );
  const state = freshThreadState(
    key,
    input.agentId,
    result.cwd,
    result.nativeSessionId,
  );
  inheritOpeningWork(state, existing, restoreQueue);
  applyOpeningResult(state, input, result, savedTitle, existing?.title);
  return state;
}

/** Existing work ownership is separate from the returned configuration. A
 * private opener copies its queue container before any historical reducer. */
export function inheritOpeningWork(
  state: ThreadState,
  existing?: ThreadState,
  restoreQueue?: (state: ThreadState) => void,
): void {
  if (existing) {
    state.queued = existing.queued;
    state.queuePaused = existing.queuePaused ?? "unavailable";
    state.uncertainPrompt = existing.uncertainPrompt;
    state.stopUnconfirmed = existing.stopUnconfirmed;
    state.connectionOutcomeUnknown = existing.connectionOutcomeUnknown;
    state.historicalOutcomeUnknown = existing.historicalOutcomeUnknown;
    state.workEnabled = existing.workEnabled;
    state.forkOperation = existing.forkOperation;
  } else restoreQueue?.(state);
  if (state.historicalOutcomeUnknown) {
    state.historicalOutcomeRestored =
      existing?.historicalOutcomeRestored ??
      (state.queued.length ? "parked" : "idle");
  }
}

/** Install only the opening baseline on the supplied view. Callers preparing
 * history preserve and merge the finite later metadata effects themselves. */
export function applyOpeningResult(
  state: ThreadState,
  input: OpenInput,
  result: OpenResult,
  savedTitle: string | null | undefined,
  previousTitle?: string | null,
): void {
  forgetSessionIdentity(state);
  state.key = conversationKey(
    input.agentId,
    result.cwd,
    result.nativeSessionId,
  );
  state.agentId = input.agentId;
  state.cwd = result.cwd;
  state.nativeSessionId = result.nativeSessionId;
  state.service = result.service ?? undefined;
  state.serviceContext = result.serviceContext ?? undefined;
  state.serviceBinding = result.serviceBinding;
  state.serviceModelValue = result.serviceModelValue;
  state.connectionId = result.connectionId;
  state.sessionOperations = sessionOperations(result.sessionOperations);
  state.workspaceAccess = workspaceAccessCapability(result.workspaceAccess);
  state.identityRead = identityReadSupport(result.identityRead);
  state.sessionToolInventory = sessionToolInventoryCapability(
    result.sessionToolInventory,
  );
  state.draftGroup = draftGroup(input);
  state.resumed = result.resumed;
  state.conversationAccess = readConversationAccess(result.conversationAccess);
  const work = officialWork(result);
  state.workspaceWriteVerified = work === "write" ? true : undefined;
  state.readOnlyWorkVerified = work === "read" ? true : undefined;
  state.identity =
    result.resumed ||
    state.conversationAccess ||
    state.workspaceWriteVerified ||
    state.readOnlyWorkVerified
      ? "established"
      : "draft";
  state.title = savedTitle?.trim() ? savedTitle : (previousTitle ?? null);
  state.configOptions = normalizeConfigOptions(result.configOptions);
  state.currentModeId = null;
  state.modesSeparate = false;
  const freshOptionsOwned =
    !result.resumed &&
    result.configOptionsModern === true &&
    typeof result.connectionId === "string" &&
    result.connectionId.length > 0;
  state.legacyThoughtModeMirror =
    freshOptionsOwned &&
    typeof result.legacyThoughtModeMirror === "string" &&
    /^[a-z]{1,32}$/.test(result.legacyThoughtModeMirror)
      ? result.legacyThoughtModeMirror
      : undefined;
  state.legacyReasoningEffortNoopModel =
    freshOptionsOwned &&
    state.identity === "draft" &&
    !input.nativeSessionId &&
    !input.service &&
    !state.service &&
    typeof result.legacyReasoningEffortNoopModel === "string" &&
    /^[A-Za-z0-9._/-]{1,128}$/.test(result.legacyReasoningEffortNoopModel)
      ? result.legacyReasoningEffortNoopModel
      : undefined;
  state.configCheck = null;
  state.modelDrift = false;
  state.configError = null;
  state.permissionConfigId = result.permissionConfigId;
  replacePermissionEffect(state, result.permissionEffect);
  state.permissionState = result.permissionConfigId
    ? result.resumed
      ? "required"
      : (result.permissionState ?? "unknown")
    : "ready";
  if (state.permissionConfigId && state.permissionState !== "ready")
    pauseQueue(state, state.uncertainPrompt ? "uncertain" : "stopped");
  const modeOption = synthesizeModeOption(
    result.modes,
    result.configOptionsModern ?? Array.isArray(result.configOptions),
  );
  if (
    modeOption &&
    !state.configOptions.some((o) => o.id === "mode" || o.category === "mode")
  ) {
    state.modesSeparate = true;
    state.configOptions = [...state.configOptions, modeOption];
    if (typeof modeOption.currentValue === "string")
      state.currentModeId = modeOption.currentValue;
  }
  if (result.configCheck) applyConfigCheck(state, result.configCheck);
  if (result.warnings?.length && result.configCheck?.status !== "ready")
    state.configError = STRINGS.repair.recheckConfigFailed;
}
