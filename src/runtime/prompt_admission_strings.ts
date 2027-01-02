export const PROMPT_ADMISSION = {
  waiting: "正在等待发送…",
  backgroundPending:
    "上一条后台命令尚未确认结束。这条消息未发送，已保留在待发列表中。",
  preparing: "正在准备发送…",
  cancel: "取消等待",
  cancelling: "正在取消等待…",
  unconfirmed: "尚未确认取消结果，消息不会自动重发。",
  attachmentUnavailable:
    "等待期间无法确认本地附件仍可读取，消息未发送。请检查文件位置和访问权限后再试。",
  full: "等待发送的消息已达上限，请稍后明确重试。",
  payload: "待发内容超过当前总量限制，请保留内容并稍后重试。",
  cancelled: "已取消等待，原内容已保留。",
  cancelledToEditor: "已取消等待，请到「新对话」查看保留的草稿。",
  timeout: "等待发送已结束，原内容已保留。请检查正在进行的任务，再明确重试。",
} as const;
