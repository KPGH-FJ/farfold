export const R5_PROGRAM_STRINGS = {
  preparationRequired: "待准备",
  prepareDependencies: "先安装下方所需程序。",
  officialGuide: "查看官方说明",
  currentProgram: "当前程序",
  manageInstallations: "管理程序与版本",
  installationDetails: "安装详情",
  inventoryVersion: (version: string) => `本机清单中的版本 ${version}`,
  external: "外部安装",
  sdkForNew: "新对话使用 SDK",
  sdkSelected: "新对话使用此 SDK · 沿用已有设置",
  sdkSavedApiForNew: "新对话使用 SDK 接入已保存的 API",
  sdkSavedApiSelected: "已启用新对话的 SDK 接法",
  sdkSavedApiScope:
    "仅用于新对话中明确选择的已保存 Chat Completions 或 Responses API，只支持文字。程序会单独保存这些对话的历史，默认命令行里可能看不到。已有对话、其他 API 和沿用已有设置时仍按原接法打开。",
  sdkSelectionNeedsCheck: "已保存此接法，请检查当前程序。",
  sdkDisable: "新对话恢复原接法",
  sdkProgramCheck: "检查官方 SDK 程序",
  sdkProgramReady: (version: string) =>
    `官方 SDK 程序 ${version} 已通过连接检查。`,
  sdkProgramUnsupported: (version: string) =>
    `官方 SDK 程序 ${version} 的连接暂不兼容。`,
} as const;
