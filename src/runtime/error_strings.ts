/**
 * W3 对话面：错误呈现统一文案。PRODUCT.md §6 分层 —— 错误面只给
 * 「结论 + 下一步」，原始错误文本与代码收进可展开的技术详情。
 */
export const ERROR_STRINGS = {
  modelServiceConnectionFailed: "未能建立模型服务连接，请检查网络连接。",
  programPreparationFailed: "程序未能开始处理这条消息。",
  serviceAuthenticationFailed:
    "所选 API 拒绝了请求。请在 API 配置中检查服务、密钥和所选模型的访问权限。",
  /** Collapsed disclosure label for raw error text / codes. */
  technicalDetails: "技术详情",
  agentInitializeFailed: "连接检查未完成，请检查程序或启动设置后重试",
  agentInitializeTimeout:
    "连接检查超时，原因尚未确定。请先查看是否有待处理的登录或文件夹访问提示，再检查程序启动设置",
  agentConnectionEnded: "连接在检查完成前结束，请检查程序后重试",
  agentStartFailed: "程序未能启动，请检查程序文件和资料文件夹后重试",
  installStableVersionMismatch: (candidate: string, stable: string) =>
    `目录提供的版本是 ${candidate}，官方稳定版是 ${stable}。原设置已保留，请等目录同步后再更新。`,
  accountIsolationUnavailable:
    "这台电脑无法隔离原账号进行离线核对。请检查系统是否支持所需的进程隔离。原内容已保留。",
  accountOriginalUnavailable:
    "无法核对原账号。请先检查原来的官方登录和目录权限。原内容已保留。",
  accountProgramRequired:
    "无法确认官方程序。请在「程序管理」核对所选安装，或手动选择随附程序。原内容已保留。",
  accountProfileRequired:
    "请在「准备与连接」完成独立登录，使用原账号和同一工作区。原内容已保留。",
  accountProfileChanged:
    "无法确认独立登录目录的权限或配置。请检查目录归属和额外配置。原内容已保留。",
  accountUnconfirmed:
    "无法确认两次登录使用同一账号和工作区。请在「准备与连接」核对原登录和独立登录。原内容已保留。",
  agentOpenTimeout:
    "打开对话尚未确认完成，等待已超时。原内容已保留，请先查看是否有待处理的提示。",
  agentOpenClosed:
    "打开对话尚未确认完成，未能取得结果。原内容已保留，请检查连接后重试。",
  agentOpenSendOutcomeUnknown:
    "上条消息结果尚未确认，草稿已保留。请暂时不要重发。",
  savedWorkLocationChanged:
    "原工作位置已变化。草稿和待发已保留，恢复原位置后可重新读取。",
  worktreeListUnavailable:
    "无法核对工作树清单。原内容已保留，请检查工作树后重新打开对话。",
  historyContinuationUnsafe:
    "读取可能让 Agent 继续上次未确认的任务。已暂停打开，草稿和待发消息已保留。",
  agentOpenProgramPreparationFailed:
    "无法读取工具的关联账号状态，消息尚未发送。原内容已保留。",
  agentOpenServiceRuntimeUnverified:
    "无法确认本次连接的 Agent 程序支持所选 API 服务。原内容已保留。请在设置中检查程序和服务后重试。",
  agentOpenServiceConnectionBusy:
    "这段对话的连接仍在使用，或尚未确认关闭。请稍后重连。待发消息已保留。",
  agentOpenWaitCancelled: "已取消等待读取。原内容已保留。",
  modelProviderCreditsExhausted:
    "当前模型的提供方额度已用尽。请在 Agent 的设置中查看可用模型。",
  sessionToolChangePending:
    "工具修改结果尚未确认，请先核查工具设置，再重新打开这段对话。原内容已保留。",
  workDirectoryUnavailable:
    "工作文件夹不存在或无法访问，请恢复后重试。原内容已保留。",
} as const;
