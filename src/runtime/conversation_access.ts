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
  open: "打开核对对话",
  opening: "正在打开核对对话…",
  openFailed: "未能确认新对话，可以重试。",
  writableScope: "可写工作对话可以修改工作文件夹中的文件。",
  checkScope: "打开核对对话时不发送消息。",
  openReadOnlyWork: "打开只读工作对话",
  openingReadOnlyWork: "正在核对只读工作对话…",
  openReadOnlyWorkFailed: "未能确认官方账号、所选模型或只读权限，草稿已保留。",
  readOnlyWorkLimits:
    "只读工作对话中，文件只读，工具网络关闭。超出你批准范围的请求会自动拒绝。费用请另行确认。",
  readOnlyWorkConfirmed:
    "已核对官方账号和当前模型。文件只读，工具网络关闭。超出你批准范围的请求会自动拒绝。费用请另行确认。",
  workAccessConflict: "这条对话的权限信息不一致，请重新连接并核对。",
  openWork: "打开可写工作对话",
  openingWork: "正在核对可写工作对话…",
  openWorkFailed: "未能确认账号、所选模型和文件夹写入权限，草稿已保留。",
  workConfirmed: "已核对官方账号和当前模型。可修改此工作文件夹中的文件。",
  modelReadFailed: "未能读取 Agent 已有设置的模型，请重试。",
  modelOptionsNotReported:
    "Agent 未提供可选模型。可进入「准备与连接」检查设置。",
  modelCandidateHint:
    "下方是 Agent 提供的模型选项。打开对话时会核对官方账号、模型和思考强度。",
  modelSelectionPending: "打开时将核对所选模型和思考强度。",
  checkingRoute: "正在核对对话的接入方式…",
  routeCheckFailed: "未能核对对话的接入方式。草稿已保留，请重新核对。",
  retryRouteCheck: "重新核对接入方式",
  notReady: "请先选择模型，或在「准备与连接」中确认思考强度。",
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
