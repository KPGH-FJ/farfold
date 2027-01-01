export const IMPORT_STRINGS = {
  title: "带入已有对话",
  savedLookupTitle: "按标识查找已加入的对话",
  savedLookup: "查找已加入的对话",
  savedLookupHint:
    "输入原对话标识，可在这台电脑上查找这个 Agent 已加入的对话。",
  savedLookupMiss:
    "未找到已加入的对话。可在「查找位置」选择原文件夹，再查找这个 Agent 的对话。",
  savedLookupNeedsFolder:
    "未找到已加入的对话。请选择原文件夹，再读取这条对话。",
  knownTitle: "按对话标识读取",
  directoryMode: "按目录查找",
  knownHint:
    "输入 Agent 提供的对话标识。读取尚未加入的对话需要选择原文件夹，核对内容后可决定是否加入。",
  knownId: "对话标识",
  knownFolder: "原文件夹",
  knownFolderMissing: "尚未选择",
  knownRead: "读取这条对话",
  knownAdd: "加入这条对话",
  knownAdded: "这条对话已加入，可以从对话列表打开。",
  knownAlreadyAdded: "这条对话已加入。",
  knownInvalid: "请填写对话标识并选择原文件夹。",

  stepsLabel: "带入步骤",
  steps: ["选择 Agent", "查找对话", "选择并加入"],
  chooseHeading: "从哪个 Agent 带入？",
  existingConversations: "已有对话",
  searching: "正在查找对话",
  searchingHint: "正在向所选 Agent 读取已有对话列表，不会发送消息。",
  noAgentsTitle: "还没有已添加的 Agent",
  addAgent: "去添加 Agent",
  operationIncomplete: "本次操作尚未完成",
  outcomeDetails: "失败详情",
  unsupportedTitle: "Agent 不提供已有对话列表",
  emptyHint: "可以选择原文件夹重新查找，或更换 Agent。",
  missingLocations: (count: number) =>
    `Agent 返回的 ${count} 条记录缺少有效的原文件夹。请选择原文件夹重新查找。`,
  repeatedCursor: "Agent 返回了重复的分页位置，已停止继续查找。",
  queryHint: "试试其他关键词，或清除搜索查看全部结果。",
  partialHint: "成功项不会重复加入。失败项保留选择，可单独重试。",
  joinedHint: "已加入的对话保留原 Agent 和位置，没有自动发送消息。",
  preserveHint: "已有对话继续使用原来的 Agent 和模型，加入时不会重新发送消息。",
  keepHint: "关闭会保留本次选择，可稍后回来。",
  changeAgent: "更换 Agent",
  connected: "已连接",
  installed: "已添加",
  agent: "选择 Agent",
  search: "查找对话",
  again: "重新查找",
  more: "加载更多",
  query: "搜索已查到的标题或位置",
  location: "查找位置（可选）",
  chooseLocation: "选择原文件夹",
  defaultScope: "Agent 默认范围",
  resetScope: "使用默认范围",
  defaultScopeHint:
    "未指定查找位置，范围由 Agent 决定，可能不包含其他文件夹。没有找到时，可选择原文件夹重新查找。",
  selectedScopeHint: "使用这个文件夹查询；实际结果范围由 Agent 决定。",
  all: "全选当前结果",
  clearSelection: "清空选择",
  add: "加入所选",
  retryRow: "重试此条",
  retrySelected: "重试失败项",
  rowFailed: "这条对话尚未加入，请重试。",
  newChat: "新开对话",
  preview: "正文预览",
  empty: "没有找到对话",
  emptyPages: "已加载的页面中没有对话",
  noMatchesInPages: "已加载的对话中没有匹配项",
  moreHistoryHint: "还有后续页面，可以点「加载更多」继续查找。",
  noMatches: "当前搜索没有匹配的对话。",
  clearQuery: "清除搜索",
  unsupported: "这个 Agent 没有提供对话列表。已加入的对话仍可从列表打开。",
  hint: "从 Agent 查找已有对话，先查看正文，再加入你的对话列表。",
  added: "已加入",
  returnedLocation: "Agent 返回的位置",
  savedTitle: "对话列表中的标题",
  savedLocation: "对话列表中的位置",
  savedUnavailable: "已有对话信息暂不可用，请返回对话列表查看。",
  open: "打开已有对话",
  locationMissing: "原资料位置不可用",
  locationConflict: "同一对话返回了不同文件夹，请按原位置重新查找。",
  noLoad: "不支持读取正文",
  locationHint: "原资料位置不可用，无法读取正文；请恢复原位置后重试。",
  previewHint: "选择一段对话查看正文。列表存在不代表能够继续发送。",
  sourceChanged: "账号、服务凭据或程序已变化，请重新查找对话。",
  textOnlyHistory:
    "无法确认旧对话中的后台工作已结束。记录已保留，当前只能新建文字对话。",
  loadFailed: "正文未能读取，请重试。",
  noContent: "Agent 没有返回可展示的正文，本次未加入。",
  listFailed: "查找未完成，请检查 Agent 的准备状态后重试。",
  addFailed: "部分对话未加入，保留失败项供重试。",
  refreshFailed: "对话列表暂未更新，已加入的结果与失败项会保留。请重试。",
  working: "正在处理…",
  addedCount: (n: number) => `已加入 ${n} 段对话`,
  selected: (n: number) => `已选 ${n} 条`,
  selectedHidden: (n: number) => `（其中 ${n} 条不在当前搜索结果中）`,
  readOnly: "正文已读取；能否继续将按原模型与服务信息检查。",
  bodyUnavailable: "正文尚不可读",
  continuationUnknown: "正文已读取，继续条件尚未确认",
  originalUnknown:
    "没有取得足够的原选择信息。加入后可先阅读，打开时会继续检查，不会自动发送。",
  confirmOriginal: "正文已读取，原选择需要确认",
  readOnlyTitle: "正文已读取，当前只能阅读",
  permissionRequired: "原选择已核对，发送前需重新确认权限",
  permissionHint:
    "加入不会发送消息。打开后请重新确认权限；待发内容仍需另外继续。",
  originalVerified: "原选择已核对",
  recheckOnOpen: "加入不会发送消息。再次打开时仍会检查当前连接与发送条件。",
  currentModel: "当前返回的模型",
  conversationLocation: "这条对话的位置",
  notProvided: "没有提供",
  source: "使用来源",
  savedService: "沿用这条对话保存的服务",
  agentSettings: "本次连接使用 Agent 的已有设置",
  busy: "对话正在使用，请从现有对话中打开。",
  cancel: "关闭",
  retry: "重试",
  you: "你",
  agentRole: "Agent",
  unknownTitle: "未命名对话",
  noAgents: "先添加一个 Agent，再带入已有对话。",
  prepareAgent: "准备 Agent",
  returnToHistory: "返回查找对话",
  authRequired: "Agent 要求登录。请完成准备后返回，再主动查找或读取对话。",
  closeHint:
    "处理期间可以关闭窗口；再次打开会继续显示同一次操作，不会重复加入。",
  cleanupFailed: "预览尚未关闭，请重试关闭后再进行下一步。",
} as const;

export function historyEmptyMessage(
  unsupported: boolean,
  filtered: boolean,
  hasMore: boolean,
) {
  const s = IMPORT_STRINGS;
  if (unsupported) return { title: s.unsupportedTitle, hint: s.unsupported };
  if (hasMore)
    return {
      title: filtered ? s.noMatchesInPages : s.emptyPages,
      hint: s.moreHistoryHint,
    };
  return filtered
    ? { title: s.noMatches, hint: s.queryHint }
    : { title: s.empty, hint: s.emptyHint };
}

/** Match only the exact local safety refusal. Never echo other backend errors. */
export function isTextOnlyHistoryError(reason: unknown): boolean {
  return (
    (reason instanceof Error ? reason.message : reason) ===
    "无法确认旧对话中的后台工作已结束。记录已保留，请新建文字对话。"
  );
}
