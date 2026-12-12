export const FILE_OPEN_STRINGS = {
  feedbackVersionChanged:
    "当前文件版本与这条意见不同。原意见仍保留在对应的内容版本中。",
  title: "文件",
  readerTools: "文件工具",
  back: "返回文件与输出",
  loading: "正在打开文件…",
  failed: "未能打开文件，请检查位置后重试。",
  selectedChanged: "文件在选取后已变化。请重新选择要打开的文件。",
  actionFailed: "文件操作未完成，请重新打开后再试。",
  paused: "此次打开已暂停。",
  retry: "重新打开",
  refresh: "重新读取",
  feedback: "修改意见",
  markdownRendered: "排版",
  markdownSource: "原文",
  textTarget: (start: number, end: number) =>
    `意见针对当时选中的第 ${start === end ? start : `${start}–${end}`} 行片段`,
  textTargetRetained:
    "意见保留当时的选段和文件版本；翻片或重新选择文字不会改变目标。点击“对此选段提意见”才更换目标。",
  feedbackHint: "意见对应当前查看的内容，加入输入框后由你发送。",
  html: "可在网页中查看此 HTML。",
  openHtml: "打开网页",
  other: "暂无内置预览，可在文件夹中选择打开方式。",
  large: "文件较大，可用默认应用打开查看。",
  open: "用默认应用打开",
  opened: "已交给默认应用打开。",
  reveal: "在文件夹中显示",
  revealed: "已在文件夹中显示。",
  revealUnavailable: "系统未能显示文件位置。可以重试，或另存完整文件。",
  save: "另存为…",
  saveTitle: "另存文件",
  saved: "副本已保存。",
  pending: "正在处理…",
  location: "文件位置",
  withdrawn: {
    missing: "文件已移走或删除，预览已关闭。请重新选择文件。",
    redirected: "文件位置已指向其他目标。请重新选择文件。",
    notFile: "此位置已不是普通文件。请重新选择文件。",
    unreadable: "无法确认文件仍可读取，预览已关闭。请检查位置和访问权限。",
    changing: "文件或位置仍在变化，预览已关闭。请稍后重新读取。",
    unavailable: "无法核实文件或读取权限，预览已关闭。请重新读取。",
  },
  revisionNotices: {
    newVersion: "文件已变化。当前内容和意见保持不变，重新读取可查看新内容。",
    refreshFailed: "新内容未能读取，当前仍是之前的版本。请重新读取。",
    missing: "文件已移走或删除，当前仍是之前的版本。请重新选择文件。",
    redirected: "文件位置已指向其他目标。请重新选择文件。",
    changing: "文件正在变化，当前内容可能已过期。请稍后重新读取。",
    notFile: "此位置已不是普通文件。请重新选择文件。",
    tooLarge: "文件已超过预览大小限制，当前仍是之前的版本。",
    unreadable: "无法检查文件变化，当前内容可能已过期。请检查位置和访问权限。",
    pending: "文件检查仍在等待，已暂停自动检查。当前内容可能已过期。",
    busy: "暂时无法检查文件变化，已暂停自动检查。请稍后重新读取。",
    unavailable: "文件检查未完成，当前内容可能已过期。请重新读取。",
  },
} as const;

export function withdrawnNotice(code: unknown) {
  switch (code) {
    case "missing":
    case "redirected":
    case "notFile":
    case "unreadable":
    case "changing":
    case "unavailable":
      return FILE_OPEN_STRINGS.withdrawn[code];
  }
}
