// Reviewed with the pinned host. Private grants select a goal and exact Git
// objects. They cannot supply paths, instructions, checks or executable code.
import assert from "node:assert/strict";

const targets = new Map([
  [
    "P01",
    {
      component: "AttachmentRecovery",
      objective:
        "核对同名附件失败后，只重试其中一份，检查失败标记消失、另一份保留且没有误发。",
      required: [
        "confirm()",
        "expect(threads.send).not.toHaveBeenCalled()",
        "expect(threads.continueQueue).not.toHaveBeenCalled()",
      ],
    },
  ],
  [
    "P25",
    {
      component: "BrowserReadRequest",
      objective:
        "单独点击「取消本次读取」，只拒绝当前请求，不授予读取许可，也不停止其他共享。",
      required: [
        "findButton(",
        "props.onClick()",
        'expect(sharing.respond).toHaveBeenCalledWith("request-a", false)',
        "expect(sharing.allow).not.toHaveBeenCalled()",
        "expect(sharing.stop).not.toHaveBeenCalled()",
      ],
    },
  ],
]);

export function proposalTarget(goal) {
  const target = targets.get(goal);
  assert.ok(target);
  return target;
}
