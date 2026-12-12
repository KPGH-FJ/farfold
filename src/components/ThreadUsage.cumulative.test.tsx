import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ThreadUsageDetails } from "./ThreadUsage";
import {
  applyTurnEnd,
  applyUpdate,
  freshThreadState,
} from "../runtime/session_projection";
import { receiveSessionUsage } from "../runtime/session_usage_notification";

function fixture() {
  const state = freshThreadState("owned", "fixture", "/owned", "native");
  state.connectionId = "connection";
  const report = (input: number, output: number) => ({
    kind: "notification",
    method: "official-notification",
    params: { sessionId: "native", update: { original: "retained" } },
    presentation: {
      kind: "sessionUsage",
      connectionId: "connection",
      usage: {
        used: 0,
        contextLimit: 1000000,
        accumulatedInputTokens: input,
        accumulatedOutputTokens: output,
        accumulatedCost: 0.0001,
      },
    },
  });
  const html = () =>
    renderToStaticMarkup(<ThreadUsageDetails thread={state} />);
  return { state, report, html };
}

it("shows official cumulative input and output, including zero, without inventing a total or currency", () => {
  const { state, report, html } = fixture();
  state.sessionTokens = {
    totalTokens: 999,
    inputTokens: 888,
    outputTokens: 111,
    thoughtTokens: 77,
    cachedReadTokens: 66,
  };
  expect(receiveSessionUsage(state, report(0, 1234))).toBe(true);
  const shown = html();
  expect(shown).toContain("<dt>输入</dt><dd>0</dd>");
  expect(shown).toContain("<dt>输出</dt><dd>1,234</dd>");
  expect(shown).not.toContain("<dt>总量</dt>");
  expect(shown).toMatch(/未提供：[^<]*总量/);
  expect(shown).not.toContain("<dt>费用</dt>");
  expect(shown).toMatch(/未提供：[^<]*费用/);
  for (const text of [
    "<dd>999</dd>",
    "<dd>888</dd>",
    "<dd>77</dd>",
    "<dd>66</dd>",
    "USD",
    "0.0001",
  ])
    expect(shown).not.toContain(text);
  expect(state.sessionTokens?.totalTokens).toBe(999);
  expect(state.reportedDetails).toHaveProperty("/usage_update/params");
});

it("replaces reports without adding, and keeps cumulative fields across the separate context report", () => {
  const { state, report, html } = fixture();
  receiveSessionUsage(state, report(2345, 678));
  receiveSessionUsage(state, report(2345, 678));
  applyUpdate(state, {
    sessionUpdate: "usage_update",
    used: 35,
    size: 1000000,
  });
  expect(html()).toContain("<dt>输入</dt><dd>2,345</dd>");
  expect(html()).toContain("<dt>输出</dt><dd>678</dd>");
  expect(html()).not.toContain("<dd>4,690</dd>");
  receiveSessionUsage(state, report(100, 0));
  expect(html()).toContain("<dt>输入</dt><dd>100</dd>");
  expect(html()).toContain("<dt>输出</dt><dd>0</dd>");
  expect(html()).not.toContain("<dd>2,345</dd>");
});

it("lets a later complete official report supersede the hint without mixing the two reports", () => {
  const { state, report, html } = fixture();
  receiveSessionUsage(state, report(2345, 678));
  applyTurnEnd(state, { stopReason: "end_turn" });
  expect(html()).toContain("<dt>输入</dt><dd>2,345</dd>");
  applyTurnEnd(state, {
    stopReason: "end_turn",
    usage: { totalTokens: 9000, inputTokens: 7000, outputTokens: 2000 },
  });
  expect(html()).toContain("<dt>总量</dt><dd>9,000</dd>");
  expect(html()).toContain("<dt>输入</dt><dd>7,000</dd>");
  expect(html()).toContain("<dt>输出</dt><dd>2,000</dd>");
  expect(html()).not.toContain("<dd>2,345</dd>");
  applyTurnEnd(state, { stopReason: "end_turn" });
  expect(html()).not.toContain("<dt>输入</dt>");
});

it("does not revive an older hint when two later completions arrive before the panel is read", () => {
  const { state, report, html } = fixture();
  receiveSessionUsage(state, report(2345, 678));
  applyTurnEnd(state, {
    stopReason: "end_turn",
    usage: { totalTokens: 9000, inputTokens: 7000, outputTokens: 2000 },
  });
  applyTurnEnd(state, { stopReason: "end_turn" });
  expect(html()).not.toContain("<dt>输入</dt>");
  expect(html()).not.toContain("<dd>2,345</dd>");
});

it("does not show unavailable counters as zero or accept another connection's report", () => {
  const { state, report, html } = fixture();
  expect(html()).not.toContain("<dt>输入</dt>");
  expect(html()).toContain("Agent 尚未提供有效的用量信息。");
  expect(html()).not.toContain("0 tokens");
  state.connectionId = "other";
  expect(receiveSessionUsage(state, report(5432, 100))).toBe(false);
  expect(html()).not.toContain("<dd>5,432</dd>");
});

it.each([
  "connection",
  "native",
  "directory",
  "disconnected",
  "failed history",
  "ended",
  "delivery owner",
])("does not reuse cumulative counters after %s changes", (change) => {
  const { state, report, html } = fixture();
  let current = true;
  receiveSessionUsage(state, report(5432, 100), () => current);
  if (change === "connection") state.connectionId = "other";
  if (change === "native") state.nativeSessionId = "other";
  if (change === "directory") state.cwd = "/other";
  if (change === "disconnected") state.connectionLost = true;
  if (change === "failed history")
    state.historyUnavailable = { reason: "empty", sourceKnown: true };
  if (change === "ended") state.processEndedConnectionId = state.connectionId;
  if (change === "delivery owner") current = false;
  expect(html()).not.toContain("<dd>5,432</dd>");
  expect(html()).not.toContain("<dt>输入</dt>");
});
