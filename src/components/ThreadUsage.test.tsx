import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { freshThreadState } from "../runtime/session_projection";
import { ThreadUsage, ThreadUsageDetails } from "./ThreadUsage";

it("renders unavailable values distinctly from reported zero and small exact cost", () => {
  const thread = freshThreadState("one", "fixture", "/fixture", "one");
  const empty = renderToStaticMarkup(<ThreadUsageDetails thread={thread} />);
  expect(empty).toContain("尚未提供");
  expect(empty).not.toContain("0 tokens");
  thread.usage = {
    used: 0,
    size: 1000,
    cost: { amount: 0.000001, currency: "USD" },
  };
  const known = renderToStaticMarkup(<ThreadUsageDetails thread={thread} />);
  expect(known).toContain("0 tokens");
  expect(known).toContain("1,000 tokens");
  expect(known).toContain("0.000001 USD");
  expect(known).toContain("<dt>费用</dt>");
  expect(known).toContain("实际计费以服务方账单为准");
});

it("shows reported cumulative fields and labels disconnected data", () => {
  const thread = freshThreadState("one", "fixture", "/fixture", "one");
  thread.usage = { used: 50, size: 100 };
  thread.sessionTokens = {
    totalTokens: 300,
    inputTokens: 180,
    outputTokens: 120,
    thoughtTokens: 20,
  };
  thread.connectionLost = true;
  const html = renderToStaticMarkup(<ThreadUsageDetails thread={thread} />);
  expect(html).toContain("连接已断开");
  expect(html).toContain("<dt>总量</dt><dd>300</dd>");
  expect(html).not.toContain("本轮用量");
  const control = renderToStaticMarkup(<ThreadUsage thread={thread} />);
  expect(control).toContain('aria-haspopup="dialog"');
  expect(control).not.toContain("50%");
});

it("does not present prior values as current while reconnecting or after a failed history read", () => {
  const thread = freshThreadState("one", "fixture", "/fixture", "one");
  thread.usage = { used: 50, size: 100 };
  thread.reconnecting = true;
  expect(renderToStaticMarkup(<ThreadUsage thread={thread} />)).not.toContain(
    "50%",
  );
  thread.reconnecting = false;
  thread.historyUnavailable = { reason: "empty", sourceKnown: true };
  expect(renderToStaticMarkup(<ThreadUsage thread={thread} />)).not.toContain(
    "50%",
  );
  expect(
    renderToStaticMarkup(<ThreadUsageDetails thread={thread} />),
  ).toContain("此前收到的数据");
});

it("separates a nullable single-message report from context and totals without inventing currency or completion", async () => {
  const { receiveMessageUsage } = await import("../runtime/message_usage");
  const thread = freshThreadState("one", "fixture", "/fixture", "one");
  thread.connectionId = "connection";
  const usage = {
    messageId: "opaque-id",
    inputTokens: 12,
    outputTokens: null,
    totalTokens: 999,
    cacheReadTokens: null,
    cacheWriteTokens: 0,
    cost: 0.00001,
    costSource: "estimated",
    elapsedMs: 0,
    timeToFirstTokenMs: null,
    isCompaction: true,
  };
  receiveMessageUsage(thread, {
    kind: "notification",
    method: "official",
    params: { sessionId: "one" },
    presentation: {
      kind: "messageUsage",
      connectionId: thread.connectionId,
      usage,
    },
  });
  const html = renderToStaticMarkup(<ThreadUsageDetails thread={thread} />);
  expect(html).toContain('<section class="thread-message-usage">');
  expect(html).toContain("最近一条消息报告");
  expect(html).toContain("上下文与对话累计尚未提供");
  expect(html).toContain("<dt>报告总量</dt><dd>999<small> tokens</small></dd>");
  expect(html).toContain("<dt>缓存写入</dt><dd>0</dd>");
  expect(html).toContain("0 ms");
  expect(html).toContain("尚未提供");
  expect(html).toContain("0.00001（币种未提供）");
  expect(html).toContain("估算");
  expect(html).toContain("未与对话中的具体消息关联");
  expect(html).toContain("整理标记表示调用类型");
  expect(html).not.toContain("USD");
  expect(html).not.toContain("opaque-id");
  expect(html).not.toContain("<dt>输出</dt>");
  expect(html).toMatch(/未提供：[^<]*输出/);
  expect(thread.usage).toBeNull();
  expect(thread.sessionTokens).toBeNull();
  thread.usage = { used: 3, size: 16 };
  const combined = renderToStaticMarkup(<ThreadUsageDetails thread={thread} />);
  expect(combined).toContain('<details class="thread-message-usage"><summary>');
  expect(combined.indexOf("当前上下文")).toBeLessThan(
    combined.indexOf("最近一条消息报告"),
  );
  thread.connectionLost = true;
  expect(
    renderToStaticMarkup(<ThreadUsageDetails thread={thread} />),
  ).not.toContain("最近一条消息报告");
});

it("shows a meter only with a usable capacity and limits its width without rounding the reported value", () => {
  const thread = freshThreadState("one", "fixture", "/fixture", "one");
  const view = () =>
    renderToStaticMarkup(<ThreadUsageDetails thread={thread} />);
  thread.usage = { used: 0, size: null };
  expect(view()).toContain("已用 0 tokens");
  expect(view()).toContain("容量未提供");
  expect(view()).not.toContain("usage-meter");
  thread.usage = { used: 10, size: 0 };
  expect(view()).not.toContain("usage-meter");
  thread.usage = { used: 150, size: 100 };
  expect(view()).toContain("150%");
  expect(view()).toContain('style="width:100%"');
  thread.usage = { used: 0, size: 100 };
  expect(view()).toContain('style="width:0%"');
  thread.connectionId = "ended";
  thread.processEndedConnectionId = "ended";
  expect(view()).toContain("上次记录的上下文");
  expect(renderToStaticMarkup(<ThreadUsage thread={thread} />)).not.toContain(
    "0%",
  );
});
