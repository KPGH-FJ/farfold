import { expect, it, vi } from "vitest";
import {
  agentId,
  deferred,
  login,
  render,
  settled,
} from "./AgentAuthSection.test-harness";
import { AuthBrowserConfirmation } from "./AgentAuthSection.browser";
import { authenticationActivity } from "../runtime/authentication";

it("shows browser confirmation for the initiating login and waits for its receipt", async () => {
  const activity = authenticationActivity(agentId);
  const response = deferred<void>();
  const confirm = vi.fn(async () => {});
  activity.begin({ agentId, cwd: "/original" }, login, "browser-attempt");
  const finished = activity.protocol({
    run: () => response.promise,
    cancel: async () => {},
    confirmBrowser: confirm,
    reconnect: async () => {},
  });
  let nodes = await settled();
  const browserControl = () => {
    const row = nodes.find((node) => node.type === AuthBrowserConfirmation);
    return row
      ? AuthBrowserConfirmation(
          row.props as Parameters<typeof AuthBrowserConfirmation>[0],
        )
      : null;
  };
  expect(browserControl()).toBeNull();
  activity.browserReady("browser-attempt");
  nodes = render(undefined, { cwd: "/another-location" });
  expect(browserControl()).toBeNull();
  nodes = render();
  expect(
    nodes.some(
      (node) =>
        node.props.children === "请在浏览器完成登录，然后返回这里确认。",
    ),
  ).toBe(true);
  const control = browserControl();
  expect(control?.props.children).toBe("已在浏览器完成登录");
  control?.props.onClick();
  expect(confirm).toHaveBeenCalledOnce();
  nodes = render();
  expect(browserControl()).toBeNull();
  expect(
    nodes.some((node) => node.props.children === "正在等待登录结果…"),
  ).toBe(true);
  response.reject("AUTH_COMPLETION_UNCONFIRMED");
  await finished;
  nodes = render();
  expect(
    nodes.some(
      (node) => node.props.children === "登录结果尚未确认，请重新检查连接。",
    ),
  ).toBe(true);
  expect(activity.getSnapshot()?.operationConfirmed).toBe(false);
});
