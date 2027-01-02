import type { AuthMethodInfo } from "../runtime/agents";
import { CONNECTION_STRINGS as R } from "../runtime/r5_auth_strings";
import { methodTitle } from "./agent_auth_options";
import type { AuthActivitySnapshot } from "../runtime/auth_activity";
import { AUTH_ACTIVITY_STRINGS as S } from "../runtime/auth_strings";
import {
  PREPARATION_ACTION_STRINGS as C,
  profilePurpose,
} from "../runtime/preparation_action_strings";
import { STRINGS } from "../runtime/strings";
import { uiError } from "../runtime/ui_error";

const A = STRINGS.agents.auth;

export function authSectionStatus(
  job: AuthActivitySnapshot | null,
  options: {
    configuring: boolean;
    exiting: boolean;
    protocolLogin: boolean;
    loginConfirmed: boolean;
  },
) {
  const { configuring, exiting, protocolLogin, loginConfirmed } = options;
  switch (job?.phase) {
    case "unknown":
      return job.finishRequested ? S.finishUnknown : S.unknown;
    case "cancelling":
      return job.finishRequested ? S.finishClosing : S.cancelling;
    case "checking":
      if (loginConfirmed)
        return job.cancelRequested
          ? S.loginReturnedAfterCancelChecking
          : S.loginConfirmedChecking;
      if (job.finishRequested && !exiting) return S.finishChecking;
      if (exiting && job.operationConfirmed) return S.logoutChecking;
      return exiting || protocolLogin ? S.accountChecking : A.checking;
    case "completed":
      if (profilePurpose(job.operation)) {
        if (!job.checked || !job.operationConfirmed) return C.profileUnchecked;
        return profilePurpose(job.operation) === "separate_profile_logout"
          ? C.profileLogoutChecked
          : C.profileLoginChecked;
      }
      if (loginConfirmed) {
        if (job.cancelRequested)
          return job.checked
            ? S.loginReturnedAfterCancel
            : S.loginReturnedAfterCancelCheckFailed;
        return job.checked ? S.loginSucceeded : S.loginConfirmedCheckFailed;
      }
      if (!job.checked)
        return exiting && job.operationConfirmed
          ? S.logoutCheckFailed
          : A.reconnectFailed;
      if (exiting) {
        if (!job.operationConfirmed) return S.logoutNotConfirmed;
        return job.operation.kind === "authentication" &&
          job.operation.intent === "switch_account"
          ? S.switchReady
          : S.logoutChecked;
      }
      if (job.finishRequested) return S.finishChecked;
      return configuring ? C.checked : A.connectionChecked;
    case "cancelled":
      if (job.browserCancelledBeforeComplete)
        return "已取消，此次网页登录未连接账号。";
      return configuring ? C.cancelled : S.cancelled;
    case "failed":
      if (
        String(job.error).replace(/^Error:\s*/, "") ===
        "AUTH_COMPLETION_UNCONFIRMED"
      )
        return "登录结果尚未确认，请重新检查连接。";
      return uiError(
        job.error,
        exiting ? S.logoutFailed : configuring ? C.failed : A.failed,
      );
    default:
      if (job?.browserStage === "waiting")
        return "请在浏览器完成登录，然后返回这里确认。";
      if (job?.browserStage === "confirming") return "正在等待登录结果…";
      if (configuring) return C.waiting;
      if (exiting) return S.logoutWaiting;
      return protocolLogin ? S.loginWaiting : S.waiting;
  }
}

export function preparationStatus(
  job: AuthActivitySnapshot | null,
  configuring: boolean,
) {
  const terminalOutcome = job?.terminalOutcome;
  if (!configuring || !terminalOutcome || profilePurpose(job?.operation))
    return null;
  return terminalOutcome.kind === "failed"
    ? uiError(terminalOutcome.error, C.failed)
    : terminalOutcome.kind === "cancelled"
      ? C.cancelled
      : terminalOutcome.code === 0
        ? C.ended
        : job?.finishRequested
          ? S.finishEnded
          : terminalOutcome.cancelled
            ? C.cancelled
            : C.exitFailed(terminalOutcome.code);
}

export function accountSummary(
  job: AuthActivitySnapshot | null,
  completedMethod: AuthMethodInfo | undefined,
  loginConfirmed: boolean,
  status: ReturnType<typeof authSectionStatus>,
) {
  const profile = profilePurpose(job?.operation);
  const configuring = job?.operation.kind === "preparation";
  const summaryTitle = profile
    ? job?.operation.title
    : job?.terminal || configuring
      ? R.terminal
      : completedMethod
        ? methodTitle(completedMethod)
        : (job?.operation.title ?? R.existing);
  const summaryStatus = profile
    ? status
    : loginConfirmed
      ? job?.cancelRequested
        ? S.loginReturnedAfterCancel
        : completedMethod?.apiKeyProvider
          ? R.keyConfirmed
          : R.confirmed
      : job?.terminal || configuring
        ? R.terminalChecked
        : R.checked;
  return { summaryTitle, summaryStatus };
}
