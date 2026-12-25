import { Children, isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BrowserShareControls } from "./BrowserShareControls";
import type {
  BrowserShareInfo,
  BrowserSharingModel,
} from "../runtime/browser_sharing";
import type { BrowserWorkspaceState } from "../runtime/browser_workspace";

const page: BrowserWorkspaceState = {
  taskKey: "task-a",
  label: "page-a",
  revision: 2,
  phase: "ready",
  url: "https://example.org/",
};
function model(
  phase: BrowserShareInfo["phase"],
  patch: Partial<BrowserSharingModel> = {},
): BrowserSharingModel {
  return {
    queryState: "ready",
    info: {
      taskKey: page.taskKey,
      label: page.label,
      agentId: "a",
      revision: 1,
      phase,
      reason: null,
      pendingRequest: null,
    },
    pendingRequest: null,
    operation: null,
    error: "",
    notice: "",
    ready: true,
    refresh: vi.fn(async () => {}),
    connect: vi.fn(async () => {}),
    allow: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    respond: vi.fn(async () => {}),
    ...patch,
  };
}

it("does not expose a scope confirmation or grant while merely showing the toolbar", () => {
  const sharing = model("unshared");
  const html = renderToStaticMarkup(
    <BrowserShareControls page={page} sharing={sharing} />,
  );
  expect(html).toContain("读取权限");
  expect(html).toContain('aria-expanded="false"');
  expect(html).not.toContain("标题、地址和文字");
  expect(sharing.allow).not.toHaveBeenCalled();
});

it("explains the standing permission before a page is shared manually", () => {
  const sharing = model("unshared");
  let confirm: (() => void) | undefined;
  function openDetails(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (
        !isValidElement<{
          children?: ReactNode;
          "aria-expanded"?: boolean;
          disabled?: boolean;
          onClick?: () => void;
        }>(child)
      )
        return;
      if (child.type === "button" && child.props["aria-expanded"] === false) {
        expect(child.props.disabled).toBe(false);
        child.props.onClick!();
      }
      if (child.type === "button" && child.props.children === "允许读取")
        confirm = child.props.onClick;
      openDetails(child.props.children);
    });
  }
  function OpenScope() {
    const view = BrowserShareControls({ sharing, page });
    openDetails(view);
    return view;
  }
  const html = renderToStaticMarkup(<OpenScope />);
  expect(html).toContain('aria-expanded="true"');
  expect(html).toContain(page.url);
  expect(html).toContain("多次读取本页");
  expect(html).toContain("文字可能包括屏幕外或被网页隐藏的内容");
  expect(html).toContain("按钮、链接和输入框");
  expect(html).toContain("辅助功能名称");
  expect(html).toContain("位置和可用操作");
  expect(html).toContain("不会点击或填写");
  expect(html).toContain("截图和操作需逐次确认");
  expect(html).toContain("换页后失效");
  expect(html).not.toContain("继续刚才的请求");
  expect(sharing.allow).not.toHaveBeenCalled();
  expect(sharing.respond).not.toHaveBeenCalled();
  confirm?.();
  expect(sharing.allow).toHaveBeenCalledExactlyOnceWith(page);
});

it("leaves the generic recovery action in the conversation when the toolbar cannot host it", () => {
  const error = "未能确认本次操作，请重新检查读取请求。";
  const sharing = model("unshared", { error });
  expect(
    renderToStaticMarkup(
      <BrowserShareControls page={page} sharing={sharing} />,
    ),
  ).toContain(error);
  expect(
    renderToStaticMarkup(
      <BrowserShareControls
        page={page}
        sharing={sharing}
        showGenericError={false}
      />,
    ),
  ).not.toContain(error);
});

it("keeps stop available for one approved observation without claiming a lasting page grant", () => {
  const sharing = model("reading");
  const html = renderToStaticMarkup(
    <BrowserShareControls page={page} sharing={sharing} />,
  );
  expect(html).toContain("正在完成本次网页观察");
  expect(html).toContain("停止共享");
  expect(html).not.toContain("已允许读取本页");
  expect(html).not.toContain("disabled");
  expect(sharing.allow).not.toHaveBeenCalled();
});

it("explains unavailable tooling without claiming every Agent lacks support", () => {
  const html = renderToStaticMarkup(
    <BrowserShareControls page={page} sharing={model("unavailable")} />,
  );
  expect(html).toContain("此对话尚未接通网页工具");
  expect(html).toContain("仍可手动浏览网页");
  expect(html).toContain("disabled");
});

it("offers connection separately from page permission only when backend capability is present", () => {
  const sharing = model("unavailable");
  sharing.info = {
    ...sharing.info!,
    connectionAvailable: true,
    connectionId: "owned",
  };
  const html = renderToStaticMarkup(
    <BrowserShareControls page={page} sharing={sharing} />,
  );
  expect(html).toContain("连接网页工具");
  expect(html).toContain("连接工具后，再决定是否允许读取");
  expect(html).not.toContain("disabled");
  expect(html).not.toContain("aria-expanded");
  expect(html).not.toContain("已允许");
  expect(sharing.connect).not.toHaveBeenCalled();
  expect(sharing.allow).not.toHaveBeenCalled();
});

it("shows an in-flight connection without claiming permission or permitting another action", () => {
  const sharing = model("unavailable", { operation: "connect" });
  sharing.info = {
    ...sharing.info!,
    connectionAvailable: true,
    connectionId: "owned",
  };
  const html = renderToStaticMarkup(
    <BrowserShareControls page={page} sharing={sharing} />,
  );
  expect(html).toContain("正在连接网页工具");
  expect(html).toContain("disabled");
  expect(html).not.toContain("已允许");
});

it("offers retry only for confirmed stop failure and never claims it has stopped", () => {
  const html = renderToStaticMarkup(
    <BrowserShareControls page={page} sharing={model("stop_failed")} />,
  );
  expect(html).toContain("重试停止");
  expect(html).toContain("停止尚未确认");
  expect(html).not.toContain("已停止");
  expect(html).not.toContain("disabled");
});

it.each([
  ["connection_busy", "请等待当前工作结束"],
  ["connection_changed", "对话连接已变化"],
  ["saved_conversation_required", "请先打开已保存的对话"],
  ["tool_change_pending", "请先检查工具设置"],
  ["status_failed", "未能确认读取权限"],
  ["connection_pending", "正在连接网页工具"],
  ["connection_unknown", "连接结果尚未确认"],
])(
  "explains authoritative connection blocker %s without offering an automatic retry",
  (reason, message) => {
    const sharing = model("unavailable");
    sharing.info = {
      ...sharing.info!,
      reason: "source_not_reviewed",
      connectionReason: reason,
      connectionAvailable: false,
    };
    const html = renderToStaticMarkup(
      <BrowserShareControls page={page} sharing={sharing} />,
    );
    expect(html).toContain(message);
    expect(html).not.toContain("尚未核实");
    expect(html).toContain("disabled");
    expect(sharing.connect).not.toHaveBeenCalled();
    expect(html).toContain("重新检查");
  },
);

it("shows an unknown connection as uncertain even if its transport still reports preparing", () => {
  const sharing = model("preparing");
  sharing.info = {
    ...sharing.info!,
    connectionReason: "connection_unknown",
    connectionAvailable: false,
  };
  const html = renderToStaticMarkup(
    <BrowserShareControls page={page} sharing={sharing} />,
  );
  expect(html).toContain("连接结果尚未确认");
  expect(html).toContain("重新检查");
  expect(html).not.toContain("正在接通");
});

it("directs a pending tool request to the conversation instead of a second grant", () => {
  const pendingRequest = {
    requestId: "r",
    taskKey: page.taskKey,
    label: page.label,
    url: page.url,
    pageRevision: 2,
    phase: "awaiting_permission" as const,
  };
  const html = renderToStaticMarkup(
    <BrowserShareControls
      page={page}
      sharing={model("unshared", { pendingRequest })}
      onViewRequest={vi.fn()}
    />,
  );
  expect(html).toContain("请在对话中确认本次读取");
  expect(html).toContain("返回对话确认");
  expect(html).toContain("disabled");
});

it("offers a recheck instead of manual permission when the pending page is stale", () => {
  const sharing = model("unshared");
  sharing.info!.pendingRequest = {
    requestId: "r",
    taskKey: page.taskKey,
    label: page.label,
    url: page.url,
    pageRevision: page.revision - 1,
    phase: "awaiting_permission",
  };
  const html = renderToStaticMarkup(
    <BrowserShareControls page={page} sharing={sharing} />,
  );
  expect(html).not.toContain("aria-expanded");
  expect(html).toContain("未能确认读取权限");
  expect(html).toContain("重新检查");
  expect(sharing.allow).not.toHaveBeenCalled();
});

it("reserves the confirmation text visually without announcing it before a request", () => {
  const html = renderToStaticMarkup(
    <BrowserShareControls
      page={page}
      sharing={model("unshared")}
      onViewRequest={vi.fn()}
    />,
  );
  expect(html).toContain(
    '<span aria-hidden="true">请在对话中确认本次读取。</span>',
  );
  expect(html).toContain('<span role="status">尚未允许读取</span>');
});

it("keeps permission status honest until the stop response arrives", () => {
  const html = renderToStaticMarkup(
    <BrowserShareControls
      page={page}
      sharing={model("shared", { operation: "stop" })}
    />,
  );
  expect(html).toContain("正在停止共享");
  expect(html).not.toContain("已停止");
  expect(html).toContain("disabled");
});

it.each([
  ["no_session", "开始对话后可检查网页工具"],
  ["disconnected", "对话已断开"],
  ["inactive", "返回对话后可检查网页工具"],
  ["failed", "未能确认读取权限"],
] as const)("does not show endless loading for %s", (queryState, message) => {
  const html = renderToStaticMarkup(
    <BrowserShareControls
      page={page}
      sharing={model("unavailable", {
        queryState,
        info: null,
        ready: false,
      })}
    />,
  );
  expect(html).toContain(message);
  expect(html).not.toContain("正在确认读取权限");
  expect(html).toContain("disabled");
});

it.each([
  ["source_not_reviewed", "尚未核实"],
  ["unsafe_logging", "日志设置"],
  ["launch_unconfirmed", "启动条件"],
  ["preparation_failed", "准备未完成"],
  ["not_enabled_for_conversation", "没有启用"],
  ["inline_mcp_conflict", "原设置已保留"],
  ["future_reason", "此对话尚未接通"],
])(
  "uses the backend reason %s without guessing from an Agent name",
  (reason, message) => {
    const sharing = model("unavailable");
    sharing.info!.reason = reason;
    const html = renderToStaticMarkup(
      <BrowserShareControls page={page} sharing={sharing} />,
    );
    expect(html).toContain(message);
    expect(html).not.toContain("正在确认读取权限");
  },
);

it("keeps an unconfirmed stop visible while a refreshed query is pending", () => {
  const html = renderToStaticMarkup(
    <BrowserShareControls
      page={null}
      sharing={model("stop_failed", {
        queryState: "checking",
        ready: false,
      })}
    />,
  );
  expect(html).toContain("停止尚未确认");
  expect(html).not.toContain("尚未允许读取");
});
