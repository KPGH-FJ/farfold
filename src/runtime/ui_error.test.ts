import { expect, it } from "vitest";
import { completion } from "./completion";
import { ERROR_STRINGS } from "./error_strings";
import { STRINGS } from "./strings";
import { uiError } from "./ui_error";
import { promptRejectionNotice } from "./prompt_blocks";
import { WORKSPACE_STRINGS as W } from "./workspace_strings";

const failures = [
  ["AGENT_INITIALIZE_FAILED", "连接检查未完成，请检查程序或启动设置后重试"],
  [
    "AGENT_INITIALIZE_TIMEOUT",
    "连接检查超时，原因尚未确定。请先查看是否有待处理的登录或文件夹访问提示，再检查程序启动设置",
  ],
  ["AGENT_CONNECTION_ENDED", "连接在检查完成前结束，请检查程序后重试"],
  ["AGENT_START_FAILED", "程序未能启动，请检查程序文件和资料文件夹后重试"],
  [
    "AGENT_OPEN_TIMEOUT",
    "打开对话尚未确认完成，等待已超时。原内容已保留，请先查看是否有待处理的提示。",
  ],
  [
    "AGENT_OPEN_CLOSED",
    "打开对话尚未确认完成，未能取得结果。原内容已保留，请检查连接后重试。",
  ],
  [
    "AGENT_OPEN_SEND_OUTCOME_UNKNOWN",
    "上条消息结果尚未确认，草稿已保留。请暂时不要重发。",
  ],
  [
    "AGENT_OPEN_HISTORY_CONTINUATION_UNSAFE",
    ERROR_STRINGS.historyContinuationUnsafe,
  ],
  [
    "AGENT_OPEN_PROGRAM_PREPARATION_FAILED",
    "无法读取工具的关联账号状态，消息尚未发送。原内容已保留。",
  ],
  [
    "AGENT_OPEN_SERVICE_RUNTIME_UNVERIFIED",
    "无法确认本次连接的 Agent 程序支持所选 API 服务。原内容已保留。请在设置中检查程序和服务后重试。",
  ],
  [
    "AGENT_OPEN_ACCOUNT_ISOLATION_UNAVAILABLE",
    "这台电脑无法隔离原账号进行离线核对。请检查系统是否支持所需的进程隔离。原内容已保留。",
  ],
  [
    "AGENT_OPEN_ACCOUNT_ORIGINAL_UNAVAILABLE",
    "无法核对原账号。请先检查原来的官方登录和目录权限。原内容已保留。",
  ],
  [
    "AGENT_OPEN_ACCOUNT_PROGRAM_REQUIRED",
    "无法确认官方程序。请在「程序管理」核对所选安装，或手动选择随附程序。原内容已保留。",
  ],
  [
    "AGENT_OPEN_ACCOUNT_PROFILE_REQUIRED",
    "请在「准备与连接」完成独立登录，使用原账号和同一工作区。原内容已保留。",
  ],
  [
    "AGENT_OPEN_ACCOUNT_PROFILE_CHANGED",
    "无法确认独立登录目录的权限或配置。请检查目录归属和额外配置。原内容已保留。",
  ],
  [
    "AGENT_OPEN_ACCOUNT_UNCONFIRMED",
    "无法确认两次登录使用同一账号和工作区。请在「准备与连接」核对原登录和独立登录。原内容已保留。",
  ],
  ["AGENT_OPEN_WAIT_CANCELLED", "已取消等待读取。原内容已保留。"],
  [
    "AGENT_OPEN_SERVICE_CONNECTION_BUSY",
    "这段对话的连接仍在使用，或尚未确认关闭。请稍后重连。待发消息已保留。",
  ],
  [
    "AGENT_WORK_DIRECTORY_UNAVAILABLE",
    "工作文件夹不存在或无法访问，请恢复后重试。原内容已保留。",
  ],
] as const;

it.each(failures)(
  "presents only the fixed explanation for %s",
  (code, text) => {
    expect(uiError(code, "连接失败")).toBe(text);
    expect(uiError(new Error(code), "安装未完成")).toBe(text);
  },
);

it.each(failures)(
  "rejects decorated or embedded %s without exposing its payload",
  (code) => {
    for (const reason of [
      `${code}: secret-canary`,
      `${code} secret-canary`,
      `${code}\nsecret-canary`,
      `${code}\0secret-canary`,
      `prefix:${code}`,
      `${code}_OTHER`,
      `检查结果：${code}: secret-canary`,
      `Error: 检查结果：${code}: secret-canary`,
      `检查结果：${code.toLowerCase()}: secret-canary`,
      ` ${code}`,
      `${code} `,
      `Error:\n${code}`,
      `Error:  ${code}`,
      new Error(`${code}: secret-canary`),
      { code, message: "secret-canary" },
    ]) {
      const text = uiError(reason, "安装未完成");
      expect(text).toBe("安装未完成");
      expect(text).not.toContain("secret-canary");
    }
  },
);

it("keeps unknown diagnostics behind the caller's fallback", () => {
  for (const reason of [
    "AGENT_UNKNOWN_FAILURE",
    "initialize failed: secret-canary",
    "agent process exited during initialize",
    "toString",
    "__proto__",
  ]) {
    expect(uiError(reason, "连接失败")).toBe("连接失败");
  }
});

it("retains authentication and short app-authored error explanations", () => {
  expect(uiError("AUTH_REQUIRED", "连接失败")).toBe(
    STRINGS.access.authRequired,
  );
  expect(uiError(new Error("AUTH_REQUIRED"), "连接失败")).toBe(
    STRINGS.access.authRequired,
  );
  expect(uiError("请先选择资料文件夹", "连接失败")).toBe("请先选择资料文件夹");
});

it("shows the confirmed model-provider credit failure without raw diagnostics", () => {
  const code = "PROMPT_MODEL_PROVIDER_CREDITS_EXHAUSTED";
  expect(uiError(code, "请求失败")).toBe(
    ERROR_STRINGS.modelProviderCreditsExhausted,
  );
  expect(completion({ error: code })).toEqual({
    status: "failed",
    error: ERROR_STRINGS.modelProviderCreditsExhausted,
  });
  expect(uiError(`${code} extra info`, "请求失败")).toBe("请求失败");
  expect(completion({ error: `${code} extra info` })).toEqual({
    status: "failed",
    error: STRINGS.repair.requestFailed,
  });
});

it("reports selected service rejection with both key and model access guidance", () => {
  const code = "PROMPT_SERVICE_AUTH_FAILED";
  expect(uiError(code, "请求失败")).toBe(
    ERROR_STRINGS.serviceAuthenticationFailed,
  );
  expect(uiError(code, "请求失败")).toMatch(/密钥.*模型.*访问权限/);
  expect(completion({ error: code })).toEqual({
    status: "failed",
    error: ERROR_STRINGS.serviceAuthenticationFailed,
  });
});

it("explains the exact model connection failure without exposing provider text", () => {
  const code = "PROMPT_MODEL_SERVICE_CONNECTION_FAILED";
  expect(uiError(code, "请求失败")).toBe(
    ERROR_STRINGS.modelServiceConnectionFailed,
  );
  expect(completion({ error: code })).toEqual({
    status: "failed",
    error: ERROR_STRINGS.modelServiceConnectionFailed,
  });
  expect(uiError(code + " secret-canary", "请求失败")).toBe("请求失败");
  expect(uiError("Connection error. secret-canary", "请求失败")).toBe(
    "请求失败",
  );
});

it("describes a matched program preparation failure without exposing diagnostics", () => {
  const code = "PROMPT_PROGRAM_PREPARATION_FAILED";
  expect(completion({ error: code })).toEqual({
    status: "failed",
    error: ERROR_STRINGS.programPreparationFailed,
  });
  expect(uiError(code + " private diagnostic", "请求失败")).toBe("请求失败");
});

it.each([
  [
    "image_transport_unsupported",
    "PROMPT_IMAGE_TRANSPORT_UNSUPPORTED",
    W.imageUnsupported,
  ],
  [
    "image_model_unsupported",
    "PROMPT_IMAGE_MODEL_UNSUPPORTED",
    W.imageInputBlocked.model_text_only,
  ],
  [
    "image_disabled_by_settings",
    "PROMPT_IMAGE_DISABLED_BY_SETTINGS",
    W.imageInputBlocked.settings_blocked,
  ],
] as const)("uses the fixed image notice for %s", (reason, code, notice) => {
  expect(promptRejectionNotice({ status: "rejected", reason })).toBe(notice);
  expect(uiError(new Error(code), "请求失败")).toBe(notice);
  expect(uiError(`${code} extra details`, "请求失败")).toBe("请求失败");
});

it("keeps startup explanations free of product-forbidden terminology", () => {
  const forbidden =
    /runtime|host|acp|原生|绑定|代次|投影|占用|working copy|session|turn|构建|引用|对账|沉降|上游|sidecar|adapter|json|握手|envelope/i;
  for (const [code] of failures)
    expect(uiError(code, "失败")).not.toMatch(forbidden);
});
