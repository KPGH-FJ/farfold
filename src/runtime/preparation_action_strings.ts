export const PREPARATION_ACTION_STRINGS = {
  draftChanged: "草稿或原设置已改变，请返回草稿重新检查。",
  title: "设置账号与服务",
  separateProfileLogin: {
    title: "为新对话单独登录",
    hint: "请使用与原登录相同的账号和工作区。登录信息和新对话会保存在独立目录中。",
    effects:
      "请在官方页面使用同一账号和工作区。启动后，新对话会使用独立目录，原登录和历史保留。中途取消可回到这里继续准备。",
    environment:
      "官方程序会在应用的独立目录中启动。登录后，打开对话时会再次核实账号、模型和权限。费用需另行确认。",
    run: "启动登录终端",
  },
  separateProfileLogout: {
    title: "退出新对话的独立登录",
    hint: "登录的账号或工作区不对时，先退出，再由你重新登录。",
    effects:
      "官方程序将退出独立目录中的全部账号，并可能撤销共享的远端或组织授权，其他会话可能需要重新登录。原目录的登录文件和对话历史保留。操作开始后，取消也可能已经生效。",
    environment:
      "官方程序在独立目录中执行退出。完成后会核对本机登录状态，不会自动登录。",
    run: "确认退出独立登录",
  },
  profileLoginChecked: "独立登录已保存。请在新对话中确认账号、工作区和权限。",
  profileLogoutChecked:
    "独立目录中已没有本机登录记录。请返回账号与服务，选择单独登录。",
  profileUnchecked: "独立登录的结果尚未确认，请返回账号与服务重新检查。",
  accountLogin: {
    title: "使用官方程序登录账号",
    hint: "按所选程序的官方流程登录，使用它保存的账号。",
    effects:
      "请按终端提示登录。已有 API 密钥可能仍用于对话，登录后请检查对话的账号来源。",
    run: "启动登录终端",
  },
  details: "查看详情",
  inProgress: "配置尚未结束",
  resume: "查看配置进度",
  busy: "正在等待配置操作结束",
  readPending: "需要重新读取模型选项",
  review: "查看设置操作",
  run: "启动设置终端",
  cancelReview: "返回",
  hint: "在内嵌终端中完成 Agent 的官方账号或服务设置。",
  effects:
    "请在终端内完成并保存设置。该程序可能使用账号进行测试，取消不会撤销已保存的设置。",
  environment:
    "沿用你的电脑环境和该 Agent 的已有设置；此次操作不会读取或交付 Farfold 保存的 API 密钥。",
  command: "即将运行",
  location: "资料文件夹",
  locationPending: "正在确认资料文件夹位置，确认后可查看并运行配置操作。",
  retryLocation: "重新检查位置",
  source: "查看官方说明",
  failed: "配置操作未完成，请查看终端或重试。",
  loadFailed: "暂时无法读取可用的配置操作。",
  retry: "重新读取配置操作",
  waiting: "请按终端提示完成设置，可暂时离开此页面",
  show: "查看配置终端",
  ended: "配置程序已结束；账号、模型和实际回复仍需分别检查。",
  checked: "已重新检查原位置的连接，请明确读取模型选项后继续。",
  cancelled: "此次配置操作已取消，已保存的设置或密钥可能保留。",
  exitFailed: (code: number) => `配置程序未正常结束（退出码 ${code}）`,
  readRequired: "请到模型选择重新读取；读取成功后可继续。",
  recheckSettings: "检查已有设置",
  recheckingSettings: "正在检查已有设置…",
  recheckNeedsReview: "原设置尚未确认，请到模型选择核对原来的选择。",
  models: "前往模型选择",
} as const;

export function preparationCopy(
  purpose?: import("./preparation").PreparationAction["purpose"],
) {
  if (purpose === "separate_profile_logout")
    return PREPARATION_ACTION_STRINGS.separateProfileLogout;
  if (purpose === "separate_profile_login")
    return PREPARATION_ACTION_STRINGS.separateProfileLogin;
  if (purpose === "account_login")
    return PREPARATION_ACTION_STRINGS.accountLogin;
  return PREPARATION_ACTION_STRINGS;
}

export function profilePurpose(
  operation?: import("./auth_activity").AuthOperation,
) {
  const kind =
    operation?.kind === "preparation" ? operation.purpose : undefined;
  return kind === "separate_profile_login" || kind === "separate_profile_logout"
    ? kind
    : undefined;
}

export function profileEnvironment(
  purpose?: import("./preparation").PreparationAction["purpose"],
) {
  if (purpose === "separate_profile_login")
    return PREPARATION_ACTION_STRINGS.separateProfileLogin.environment;
  if (purpose === "separate_profile_logout")
    return PREPARATION_ACTION_STRINGS.separateProfileLogout.environment;
}
