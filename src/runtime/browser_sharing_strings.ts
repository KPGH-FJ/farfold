const controlDetails = "等控件的类型、名称（含辅助功能名称）、位置和可用操作。";
const pageReadScope =
  "文字可能包括屏幕外或被网页隐藏的内容。还可获取按钮、链接和输入框" +
  controlDetails +
  "读取不会点击或填写。截图和操作需逐次确认。换页后失效。";
const screenshotScope = (permission: string) =>
  "仅允许这一次观察。此对话的 Agent 将收到本页的标题、地址、文字和可操作位置。截图仅限当前可见区域，随附文字可能包含同一段落在屏幕外的部分。还可获取按钮、链接" +
  controlDetails +
  "不会点击或填写。" +
  permission +
  "无法安全截图时停止本次请求，不改为只返回文字。";

export const BROWSER_SHARING_STRINGS = {
  permission: "读取权限",
  connect: "连接网页工具",
  connecting: "正在连接网页工具…",
  connectScope: "连接工具后，再决定是否允许读取。",
  connectFailed: "连接结果尚未确认，请重新检查。",
  connectionBusy: "请等待当前工作结束后，再连接网页工具。",
  connectionChanged: "对话连接已变化，请恢复连接后重新检查。",
  savedConversationRequired:
    "请先打开已保存的对话，再连接网页工具。你仍可手动浏览网页。",
  toolChangePending: "工具修改结果尚未确认，请先检查工具设置，再重新打开对话。",
  awaiting: "等待你确认读取",
  requestTitle: "需要读取这张网页",
  requestScope:
    "允许此对话的 Agent 多次读取本页的标题、地址和文字，继续刚才的请求？" +
    pageReadScope,
  manualScope:
    "允许此对话的 Agent 多次读取本页的标题、地址和文字？" + pageReadScope,
  clickTitle: "需要点击网页位置",
  inputTitle: "需要填写网页内容",
  screenshotTitle: "需要截取当前网页",
  operationScope:
    "仅允许这一次操作。请检查页面和具体内容；换页或页面变化后需重新观察。取消或停止共享不能撤销已经交付的网站操作。",
  screenshotScope: screenshotScope(
    "这次确认不会允许后续读取。已有读取许可仍按原条件生效。",
  ),
  screenshotWhileShared: screenshotScope(
    "本页已允许多次读取。取消截图不会撤回，请用「停止共享」撤回。",
  ),
  operationAllow: "允许本次操作",
  operationDeny: "取消本次操作",
  retained: "停止共享不会删除已提供给 Agent 的内容。",
  allowAndContinue: "允许读取并继续",
  allow: "允许读取",
  allowing: "正在确认…",
  deny: "取消本次读取",
  denying: "正在取消…",
  cancel: "取消",
  viewRequest: "返回对话确认",
  viewPage: "查看网页",
  shared: "已允许读取本页",
  reading: "正在完成本次网页观察",
  unshared: "尚未允许读取",
  preparing: "正在接通网页工具…",
  unavailable: "此对话尚未接通网页工具。你仍可手动浏览网页。",
  disconnected: "网页工具已断开。你仍可手动浏览网页。",
  checking: "正在确认读取权限…",
  noSession: "开始对话后可检查网页工具。你仍可手动浏览网页。",
  inactive: "返回对话后可检查网页工具。",
  connectionLost: "对话已断开，恢复连接后可重新检查网页工具。",
  sourceNotReviewed: "此程序的网页工具接入尚未核实。你仍可手动浏览网页。",
  unsafeLogging: "需先调整程序日志设置，再连接网页工具。你仍可手动浏览网页。",
  launchUnconfirmed: "尚未确认此连接的网页工具启动条件。你仍可手动浏览网页。",
  preparationFailed: "网页工具准备未完成。你仍可手动浏览网页。",
  notEnabledForConversation: "此对话没有启用网页工具。你仍可手动浏览网页。",
  inlineMcpConflict:
    "当前工具设置与网页工具接入冲突。原设置已保留，你仍可手动浏览网页。",
  noPage: "打开网页后可允许 Agent 读取。",
  confirmInChat: "请在对话中确认本次读取。",
  stop: "停止共享",
  stopping: "正在停止共享…",
  stopFailed: "停止尚未确认，请重试。",
  retryStop: "重试停止",
  statusFailed: "未能确认读取权限，请重新检查。",
  allowFailed: "未能确认读取许可，请重新检查后再试。",
  responseFailed: "未能确认本次操作，请重新检查读取请求。",
  refresh: "重新检查",
  allowed: "已允许读取本页。",
  denied: "已取消本次网页读取。",
  stopped: "已停止共享。",
} as const;

/** Reasons are supplied by the backend's actual launch/session boundary. */
export function browserSharingUnavailableReason(
  reason: string | null | undefined,
): string {
  const S = BROWSER_SHARING_STRINGS;
  switch (reason) {
    case "connection_busy":
      return S.connectionBusy;
    case "connection_changed":
      return S.connectionChanged;
    case "saved_conversation_required":
      return S.savedConversationRequired;
    case "tool_change_pending":
      return S.toolChangePending;
    case "status_failed":
      return S.statusFailed;
    case "connection_pending":
      return S.connecting;
    case "connection_unknown":
      return S.connectFailed;
    case "tool_disconnected":
      return S.disconnected;
    case "source_not_reviewed":
      return S.sourceNotReviewed;
    case "unsafe_logging":
      return S.unsafeLogging;
    case "launch_unconfirmed":
      return S.launchUnconfirmed;
    case "preparation_failed":
      return S.preparationFailed;
    case "not_enabled_for_conversation":
      return S.notEnabledForConversation;
    case "inline_mcp_conflict":
      return S.inlineMcpConflict;
    default:
      return S.unavailable;
  }
}
