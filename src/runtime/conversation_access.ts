export interface ZeroSendReceipt {
  accountVerified: true;
  provider: string;
  fileAccess: "read-only";
  toolNetwork: false;
  approval: "on-request";
  model: string;
  effort: string;
}

export interface ZeroSendAccess {
  kind: "zero-send";
  receipt?: ZeroSendReceipt;
  /** Held for this opening only. The server owns the single-use decision. */
  shortText?: { permit: string };
}

export const ZERO_SEND_STRINGS = {
  open: "打开对话",
  opening: "正在打开对话…",
  openFailed: "未能确认新对话，可以重试。",
  checkingRoute: "正在核对对话的接入方式…",
  routeCheckFailed: "未能核对对话的接入方式。草稿已保留，请重新核对。",
  retryRouteCheck: "重新核对接入方式",
  notReady: "请先确认已保存的模型与思考强度。",
  sendingUnavailable: "这条对话目前无法发送消息，草稿会保留。",
  shortTextReady:
    "本次可发一条短文本。请写在一行，约 170 个汉字以内，不带附件或命令。",
  shortTextSending: "正在等待回复…",
  shortTextRejected: "这条消息尚未发送，草稿已保留。",
  shortTextRecheck:
    "这条消息尚未发送。请重新连接以核对账号和权限，草稿已保留。",
  shortTextUnknown: "发送结果尚未确认，草稿已保留。",
  receiptPending: "这条对话的权限尚未确认。",
  receipt: "已核对本机账号。文件只读，工具网络关闭，操作需经你批准。",
  selection: (provider: string, model: string, effort: string) =>
    `${provider} · ${model} · ${effort}`,
};

/** Commands, embedded context and attachments are outside this bounded action. */
export function validConversationText(text: string): boolean {
  return (
    text.length > 0 &&
    text.trim() === text &&
    !text.startsWith("/") &&
    !/[\u0000-\u001f\u007f-\u009f]/.test(text) &&
    new TextEncoder().encode(text).length <= 512
  );
}

const publicValue = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,126}$/.test(value);

export function readConversationAccess(
  value: unknown,
): ZeroSendAccess | undefined {
  if (!value || typeof value !== "object" || !("kind" in value)) return;
  if (value.kind !== "zero-send") return;
  const access: ZeroSendAccess = { kind: "zero-send" };
  const receipt = (value as { receipt?: Partial<ZeroSendReceipt> }).receipt;
  if (
    receipt?.accountVerified === true &&
    receipt.fileAccess === "read-only" &&
    receipt.toolNetwork === false &&
    receipt.approval === "on-request" &&
    publicValue(receipt.provider) &&
    publicValue(receipt.model) &&
    publicValue(receipt.effort)
  ) {
    access.receipt = {
      accountVerified: true,
      provider: receipt.provider,
      fileAccess: "read-only",
      toolNetwork: false,
      approval: "on-request",
      model: receipt.model,
      effort: receipt.effort,
    };
    const shortText = (value as { shortText?: { permit?: unknown } }).shortText;
    if (
      typeof shortText?.permit === "string" &&
      /^[a-f0-9]{32}$/.test(shortText.permit)
    )
      access.shortText = { permit: shortText.permit };
  }
  return access;
}
