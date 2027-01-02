export const INSTALLATION_INPUT_STRINGS = {
  title: "安装时的启动模型",
  hint: "请核对本次启动参数。点击安装后将检查并选用新程序。",
  modelHint: "填写模型名称或已配置的模型代号，不要填写 API 密钥。",
  inherited: "留空将沿用目录与已有程序的启动设置。",
  useExisting: "沿用目录与已有启动设置",
  inheritedPreview: "此次不追加模型参数，沿用目录与已有程序的启动设置。",
  catalogDefault: (value: string) =>
    `目录提供的默认模型：${value}。实际使用由 Agent 的已有设置和启动参数决定。`,
  source: "查看官方参数说明",
  preview: "本次安装的启动参数",
  noValue: "尚未填写",
  invalid:
    "此输入未保存。请填写公开模型名称，不要包含密钥、网址、空格或额外参数。",
  savedInvalid: "之前保存的启动模型无法使用，请重新填写或明确沿用启动设置。",
  changed: "安装声明已变化，请按当前说明重新填写。原输入已保留。",
  previous: "之前填写的模型",
  unconfirmed: "尚无法确认本次安装参数，原输入已保留。",
  unchanged: "失败或取消会保留原程序选择，不改变已有对话的模型。",
  linkFailed: "无法打开官方说明，请稍后重试。",
} as const;

export const INSTALLATION_SPACE = {
  prepare: "准备此程序以便连接，完成检查后选用。",
  component: "安装接入组件，保留本机已有程序。",
  separate:
    "另装一份由 Farfold 管理的程序，检查通过后改用新程序，原安装会保留。",
  update: "在独立目录安装新版本，检查通过后改用新版本。",
  dependency: "需要补充此程序才能继续。优先使用已找到的可用版本。",
  alternate: "在独立目录准备另一份程序。稍后可选择是否使用。",
  shared: "此工具供多份安装共用，单独卸载程序时会保留。",
  reserve: (amount: number) =>
    `预计需预留约 ${amount} MiB。实际大小随版本和所需文件变化。`,
  manage: "Farfold 管理的位置",
  clean: "这份安装不再使用时，可在程序管理中卸载。外部程序、配置和对话会保留。",
  node: (amount: number) =>
    `优先使用已有的 Node.js。缺少可用版本时，共用的 Node.js 另需预留约 ${amount} MiB，卸载此程序时会保留。`,
  inspect: "核对磁盘空间",
  inspecting: "正在核对磁盘空间…",
  nodeInspect: "核对共用 Node.js 的磁盘空间",
  unavailable: "无法核对磁盘空间，请刷新安装详情后重试。",
  actual: (disk: string, files: string) =>
    `磁盘已用 ${disk}，文件大小 ${files}。`,
  scope:
    "仅统计这份安装中的普通文件，跳过链接，硬链接只计一次。卸载时可释放的空间可能不同。",
} as const;
