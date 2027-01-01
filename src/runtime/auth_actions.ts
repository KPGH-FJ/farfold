import { Channel, invoke } from "@tauri-apps/api/core";
import type { AuthActivitySnapshot, AuthTarget } from "./auth_activity";
import {
  authenticationActivity,
  invalidateAuthentication,
} from "./authentication";
import {
  authRun,
  agentLogout,
  ptyAwait,
  ptyClose,
  type AuthMethodInfo,
  type PtyChunk,
} from "./agents";
import { getAgentPreparation, type PreparationAction } from "./preparation";
import { preparationFor } from "./agent_preparation";
import {
  preparationCopy,
  profilePurpose,
  PREPARATION_ACTION_STRINGS as P,
} from "./preparation_action_strings";
import { STRINGS } from "./strings";
import { AUTH_ACTIVITY_STRINGS as A } from "./auth_strings";
import { authMethodUnavailable } from "./auth_method";
import { METHOD_API_KEY_STRINGS } from "./method_api_key_strings";

export async function recheckAuthentication(
  target: AuthTarget,
  onChanged: () => Promise<void>,
) {
  await preparationFor(target.agentId).prepareForAccount(target);
  await invoke("auth_recheck", { ...target });
  await onChanged();
}

export async function refreshAuthentication(
  target: AuthTarget,
  onChanged: () => Promise<void>,
) {
  await invoke("auth_refresh", { ...target });
  await onChanged();
}

export function beginAuthentication(input: {
  target: AuthTarget;
  method: Pick<AuthMethodInfo, "id" | "kind"> &
    Partial<
      Pick<
        AuthMethodInfo,
        "name" | "completion" | "unavailableReason" | "apiKeyProvider"
      >
    >;
  manual?: boolean;
  logout?: boolean;
  switchAccount?: boolean;
  expectedConnectionId?: string;
  credentialId?: string;
  credentialRevision?: string;
  onChanged: () => Promise<void>;
}) {
  const target = { ...input.target },
    method = { ...input.method },
    credentialId = input.credentialId,
    credentialRevision = input.credentialRevision,
    expectedConnectionId = input.expectedConnectionId;
  if (input.logout && !expectedConnectionId) throw new Error(A.reviewAccount);
  const unavailable = authMethodUnavailable(method);
  if (unavailable && !input.manual && !input.logout)
    throw new Error(unavailable);
  if (
    method.kind === "api-key" &&
    !input.manual &&
    !input.logout &&
    (!method.apiKeyProvider || !credentialId || !credentialRevision)
  )
    throw new Error(METHOD_API_KEY_STRINGS.required);
  const activity = authenticationActivity(target.agentId);
  const attemptId = crypto.randomUUID();
  const intent = input.logout
    ? input.switchAccount
      ? "switch_account"
      : "logout"
    : "login";
  activity.begin(
    target,
    {
      kind: "authentication",
      methodId: method.id,
      title: input.logout
        ? input.switchAccount
          ? A.switchAccount
          : STRINGS.agents.auth.logout
        : (method.name ?? STRINGS.agents.auth.heading),
      completion: method.completion ?? "exit_code",
      intent,
    },
    attemptId,
  );
  const cleanup = preparationFor(target.agentId).prepareForAccount(target);
  const beforeRun = async () => {
    if (cleanup) await cleanup;
    if (!activity.canStart(attemptId)) throw new Error("AUTH_CANCELLED");
    // The account can change before the login or logout result arrives.
    invalidateAuthentication(target.agentId);
  };
  // Always return to the initiating directory without replacing other sources.
  const reconnect = () => recheckAuthentication(target, input.onChanged);
  if (method.kind === "terminal" || input.manual) {
    activity.terminal({
      start: async (output) => {
        await beforeRun();
        const channel = new Channel<PtyChunk>();
        channel.onmessage = (chunk) => {
          if (typeof chunk.data === "string") output(chunk.data);
        };
        return input.manual
          ? invoke<string>("auth_manual_run", {
              ...target,
              methodId: method.id,
              attemptId,
              onOutput: channel,
            })
          : authRun(target.agentId, method.id, {
              ...target,
              attemptId,
              viaTerminal: true,
              onOutput: channel,
            }).then((result) => {
              if (result?.kind !== "terminal" || !result.ptyId)
                throw new Error(A.methodChanged);
              return result.ptyId;
            });
      },
      wait: ptyAwait,
      close: ptyClose,
      cancel: () =>
        invoke("auth_cancel", { agentId: target.agentId, attemptId }),
      reconnect,
    });
  } else {
    void activity.protocol({
      run: async (unknown) => {
        await beforeRun();
        const channel = new Channel<PtyChunk>();
        channel.onmessage = (chunk) => {
          if (chunk.authStatus === "unknown") unknown();
          if (chunk.authStage === "external-browser")
            activity.browserReady(attemptId);
          activity.inquiryEvent(attemptId, chunk);
        };
        const options = {
          ...target,
          attemptId,
          onOutput: channel,
          ...(method.kind === "api-key" && !input.logout
            ? {
                credentialId,
                credentialRevision,
              }
            : {}),
        };
        if (input.logout)
          return agentLogout(target.agentId, {
            ...options,
            expectedConnectionId,
          });
        const result = await authRun(target.agentId, method.id, options);
        // A terminal startup is not an authenticate success response. The
        // backend rejects route drift before launch; retain this reply check
        // so an unexpected result cannot be presented as confirmed login.
        if (result?.kind !== "agent" || result.ptyId != null)
          throw new Error(A.methodChanged);
        return result;
      },
      cancel: () =>
        invoke("auth_cancel", { agentId: target.agentId, attemptId }),
      confirmBrowser:
        !input.logout && method.kind === "agent"
          ? () =>
              invoke("auth_confirm_browser", {
                agentId: target.agentId,
                attemptId,
              })
          : undefined,
      end: () => invoke("auth_end", { agentId: target.agentId, attemptId }),
      reconnect: async () => {
        if (input.logout) return reconnect();
        // Preserve the connection that accepted authentication. Terminal
        // configuration and logout still use their explicit replacement check.
        return refreshAuthentication(target, input.onChanged);
      },
    });
  }
  return activity;
}

// Rechecking the original ACP connection says nothing about the
// independent directory. An exit code alone is also insufficient.
export async function reviewProfile(
  job: AuthActivitySnapshot | null,
  onChanged: () => Promise<void>,
) {
  const purpose = profilePurpose(job?.operation);
  if (
    !job ||
    !purpose ||
    !job.operationConfirmed ||
    job.terminalOutcome?.kind !== "ended" ||
    job.terminalOutcome.code !== 0 ||
    job.terminalOutcome.cancelled ||
    job.cancelRequested
  )
    throw new Error(P.profileUnchecked);
  const info = await getAgentPreparation(job.target.agentId);
  const next =
    purpose === "separate_profile_login"
      ? "separate_profile_logout"
      : "separate_profile_login";
  if (info.actions?.length !== 1 || info.actions[0].purpose !== next)
    throw new Error(P.profileUnchecked);
  await onChanged();
}

export function beginPreparationAction(input: {
  target: AuthTarget;
  action: PreparationAction;
  onChanged: () => Promise<void>;
}) {
  const target = { ...input.target };
  const action = { ...input.action, args: [...input.action.args] };
  const activity = authenticationActivity(target.agentId);
  const attemptId = crypto.randomUUID();
  activity.begin(
    target,
    {
      kind: "preparation",
      actionId: action.id,
      purpose: action.purpose,
      title: preparationCopy(action.purpose).title,
      completion: "exit_code",
    },
    attemptId,
  );
  const controller = preparationFor(target.agentId);
  const cleanup = controller.prepareForAccount(target);
  controller.requireExplicitRead(target, false);
  activity.terminal({
    start: async (output) => {
      if (cleanup) await cleanup;
      if (!activity.canStart(attemptId)) throw new Error("AUTH_CANCELLED");
      if (action.purpose !== "service_configuration")
        invalidateAuthentication(target.agentId);
      const onOutput = new Channel<PtyChunk>();
      onOutput.onmessage = (chunk) => {
        if (typeof chunk.data === "string") output(chunk.data);
      };
      return invoke<string>("agent_preparation_action_run", {
        ...target,
        actionId: action.id,
        attemptId,
        expectedCommand: action.command,
        expectedArgs: action.args,
        onOutput,
      });
    },
    wait: ptyAwait,
    close: ptyClose,
    cancel: () => invoke("auth_cancel", { agentId: target.agentId, attemptId }),
    reconnect: () =>
      profilePurpose(activity.getSnapshot()?.operation)
        ? reviewProfile(activity.getSnapshot(), input.onChanged)
        : recheckAuthentication(target, input.onChanged),
  });
  return activity;
}
