import { beforeEach, expect, it, vi } from "vitest";
const work = vi.hoisted(() => ({ ready: true, enabled: true }));
vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: () => ({
    ready: work.ready,
    enabled: () => work.enabled,
    saving: false,
  }),
}));
import { renderToStaticMarkup } from "react-dom/server";
import {
  freshThreadState,
  applyUpdate,
  applyTurnEnd,
  applyConnectionLost,
} from "../runtime/sessions";
import { libraryLoadedResult } from "./library_loaded_result";
import { observedArchiveEnding } from "../runtime/archive_admission";
import { ThreadView } from "./ThreadView";
import { composerDrafts } from "../runtime/drafts";
import { applySessionEvent } from "../runtime/session_event_projection";

beforeEach(() => {
  work.ready = true;
  work.enabled = true;
  composerDrafts.update("session:a:/p:tools", () => ({
    text: "",
    attachments: [],
  }));
  composerDrafts.update("queue-edit:a:/p:tools", () => ({
    text: "",
    attachments: [],
  }));
});

function state() {
  const thread = freshThreadState("a:/p:tools", "a", "/p", "tools");
  applyUpdate(thread, {
    sessionUpdate: "tool_call",
    toolCallId: "t",
    title: "Sleep",
    kind: "execute",
    status: "in_progress",
  });
  Object.assign(thread, { activeToolCallIds: ["t"] });
  applyTurnEnd(thread, { stopReason: "cancelled" });
  return thread;
}
const render = (thread: ReturnType<typeof state>) =>
  renderToStaticMarkup(
    <ThreadView
      thread={thread}
      active
      agents={[]}
      onGoSettings={() => {}}
      onOpened={() => {}}
    />,
  );

it("labels exact historical rejections and interruptions in steps and collapsed groups", () => {
  const thread = freshThreadState("a:/p:tools", "a", "/p", "tools");
  for (const [id, status] of [
    ["rejected", "failed"],
    ["interrupted", "cancelled"],
    ["completed", "completed"],
  ]) {
    applyUpdate(thread, {
      sessionUpdate: "tool_call",
      toolCallId: id,
      title: id,
      kind: "execute",
      status,
    });
  }
  for (const item of thread.items) {
    if (item.kind !== "tool") continue;
    if (item.call.toolCallId === "rejected")
      item.call.historyOutcome = "user-rejected";
    if (item.call.toolCallId === "interrupted")
      item.call.historyOutcome = "interrupted";
  }
  const html = render(thread);
  expect(html).toContain("有步骤已拒绝");
  expect(html).toContain("有步骤已中止");
  expect(html).toContain("执行 · 已拒绝");
  expect(html).toContain("执行 · 已中止");
  expect(html).toContain("执行 · 步骤已结束");
  expect(html).not.toContain("有步骤未成功");
  expect(html).not.toContain("步骤结果未知");
});
it("distinguishes a stopped reply from still active official steps and clears the note only on terminal activity", () => {
  const thread = state();
  const html = render(thread);
  expect(html).toContain('class="no">■ 回复已停止</span>');
  expect(html).not.toContain('class="no">■ 已停止</span>');
  expect(html).toContain("回复已停止，仍有步骤未确认结束");
  expect(html).toContain("正在处理");
  expect(html).toContain('class="g run"');
  applyUpdate(thread, {
    sessionUpdate: "tool_call_update",
    toolCallId: "t",
    status: "completed",
  });
  Object.assign(thread, { activeToolCallIds: [] });
  const done = render(thread);
  expect(done).toContain('class="no">■ 回复已停止</span>');
  expect(done).not.toContain("回复已停止，仍有步骤未确认结束");
  expect(done).toContain('class="g ok"');
});
it("does not animate historical or disconnected unfinished steps as currently executing", () => {
  const thread = state();
  applyConnectionLost(thread);
  const lost = render(thread);
  expect(lost).not.toContain('class="g run"');
  expect(lost).toContain("步骤结果未知");
  const replay = state();
  Object.assign(replay, { activeToolCallIds: [] });
  const history = render(replay);
  expect(history).not.toContain("正在处理");
  expect(history).not.toContain('class="g run"');
  expect(history).toContain("步骤结果未知");
});

it.each([false, true])(
  "keeps the command result unknown when only its exit is unconfirmed (live: %s)",
  (live) => {
    const thread = freshThreadState("a:/p:tools", "a", "/p", "tools");
    const owner = { connectionId: "owner", sessionId: "tools" };
    thread.connectionId = owner.connectionId;
    const toolCallId = "command";
    applySessionEvent(
      thread,
      {
        sessionId: owner.sessionId,
        update: { sessionUpdate: "tool_call", toolCallId, kind: "execute" },
      },
      live,
    );
    const result = (exit: number | null) => ({
      sessionId: owner.sessionId,
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId,
        status: "completed",
        rawOutput: { output: "command output", metadata: { exit } },
      },
    });
    applySessionEvent(thread, result(null), live);
    const hint = { kind: "toolResultUnconfirmed", ...owner, toolCallId };
    applySessionEvent(thread, { ...hint, connectionId: "other" }, live);
    expect(render(thread)).toContain("执行 · 步骤已结束");

    applySessionEvent(thread, hint, live);
    expect(render(thread)).toContain("步骤结果未知");
    expect(render(thread)).not.toContain("执行 · 步骤已结束");
    expect(thread.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "tool",
          call: expect.objectContaining({
            status: "completed",
            rawOutput: result(null).update.rawOutput,
          }),
        }),
      ]),
    );

    applySessionEvent(thread, result(0), live);
    expect(render(thread)).toContain("执行 · 步骤已结束");
    expect(render(thread)).not.toContain("步骤结果未知");
  },
);

it.each([false, true])(
  "labels the same command interruption without changing its raw failure (live: %s)",
  (live) => {
    const thread = freshThreadState("a:/p:tools", "a", "/p", "tools");
    const owner = { connectionId: "owner", sessionId: "tools" };
    thread.connectionId = owner.connectionId;
    const toolCallId = "command";
    const rawOutput = {
      error: "Command stopped by the user.",
      metadata: { interrupted: true, shellID: "original-shell" },
    };
    for (const [id, kind, status, output] of [
      [toolCallId, "execute", "failed", rawOutput],
      ["other-failure", "execute", "failed", { error: "command failure" }],
      ["not-execution", "edit", "failed", rawOutput],
      ["successful", "execute", "completed", { metadata: { exit: 0 } }],
    ]) {
      applySessionEvent(
        thread,
        {
          sessionId: owner.sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: id,
            kind,
            status,
            rawOutput: output,
          },
        },
        live,
      );
    }
    const hint = { kind: "toolResultInterrupted", ...owner, toolCallId };
    for (const unowned of [
      { ...hint, connectionId: "previous-connection" },
      { ...hint, sessionId: "other" },
      { ...hint, toolCallId: "not-execution" },
      { ...hint, toolCallId: "successful" },
      { ...hint, update: {} },
    ])
      applySessionEvent(thread, unowned, live);
    expect(render(thread)).not.toContain("有步骤已中止");
    applySessionEvent(thread, hint, live);
    const html = render(thread);
    expect(html).toContain("有步骤已中止");
    expect(html).toContain("执行 · 已中止");
    expect(html).toContain("有步骤未成功");
    expect(html).toContain("执行 · 步骤已结束");
    expect(thread.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "tool",
          call: expect.objectContaining({
            toolCallId,
            status: "failed",
            rawOutput,
          }),
        }),
      ]),
    );
  },
);

it("describes an officially pending step as waiting without changing its status", () => {
  const thread = state();
  applyUpdate(thread, {
    sessionUpdate: "tool_call_update",
    toolCallId: "t",
    status: "pending",
  });
  const html = render(thread);
  expect(html).toContain("等待处理");
  expect(html).not.toContain("正在处理");
  expect(html).not.toContain('class="g run"');
  expect(html).toContain("回复已停止，仍有步骤未确认结束");
});

it("offers a check on the stopped live owner without offering an immediate close", () => {
  const thread = state();
  thread.connectionId = "owner";
  thread.identity = "established";
  const html = render(thread);
  expect(html).toContain("检查能否关闭此对话的连接");
  expect(html).not.toContain(">关闭此对话的连接</button>");
  thread.stopUnconfirmed = true;
  expect(render(thread)).not.toContain("检查能否关闭此对话的连接");
});

it("explains the explicit queue path only for a failed reply whose new input can be staged", () => {
  const failed = () => {
    const thread = state();
    thread.identity = "established";
    applyTurnEnd(thread, { failure: { category: "service" } });
    return thread;
  };
  const hint = "新消息会先加入待发；检查后点“继续发送”。";
  const thread = failed();
  const before = structuredClone(thread);
  expect(render(thread)).toContain(hint);
  expect(thread).toEqual(before);

  const blocked: Partial<ReturnType<typeof state>>[] = [
    { running: true },
    { submitting: true },
    { reconnecting: true },
    { configuring: true },
    { configError: "check failed" },
    { stopping: true },
    { stopUnconfirmed: true },
    { connectionOutcomeUnknown: true },
    { connectionLost: true },
    { browserReadRequestId: "browser-approval" },
    { uncertainPrompt: [{ type: "text", text: "unknown input" }] },
    { permissionConfigId: "permission", permissionState: "required" },
    { modelDrift: true },
    { openError: "read failed" },
    { workEnabled: false },
    { queued: [[{ type: "text", text: "already queued" }]] },
    { activeToolCallIds: [] },
  ];
  for (const changes of blocked)
    expect(render(Object.assign(failed(), changes))).not.toContain(hint);
  expect(render(state())).not.toContain(hint);
  const done = failed();
  applyTurnEnd(done, { stopReason: "end_turn" });
  expect(render(done)).not.toContain(hint);

  work.ready = false;
  expect(render(failed())).not.toContain(hint);
  work.ready = true;
  work.enabled = false;
  expect(render(failed())).not.toContain(hint);
  work.enabled = true;
  composerDrafts.update("session:a:/p:tools", (draft) => ({
    ...draft,
    text: "input awaiting confirmation",
    sendPending: true,
  }));
  expect(render(failed())).not.toContain(hint);
});

it.each(["cancelled", "end_turn"] as const)(
  "keeps a background command distinct from a finished reply (%s)",
  (stopReason) => {
    const thread = freshThreadState("a:/p:tools", "a", "/p", "tools");
    thread.connectionId = "owner";
    thread.running = true;
    const toolCallId = "command";
    const following = [{ type: "text" as const, text: "wait" }];
    thread.queued.push(following);
    const rawOutput = { metadata: { status: "running", shellID: "example" } };
    applyUpdate(thread, {
      sessionUpdate: "tool_call",
      toolCallId,
      kind: "execute",
      status: "in_progress",
    });
    applyUpdate(thread, {
      sessionUpdate: "tool_call_update",
      toolCallId,
      status: "completed",
      rawOutput,
    });
    const event = {
      kind: "toolResultUnconfirmed",
      background: true,
      sessionId: "tools",
      connectionId: "owner",
      toolCallId,
    };
    for (const change of [
      { connectionId: "other" },
      { sessionId: "other" },
      { toolCallId: "other" },
      { background: "true" },
      { extra: true },
    ]) {
      applySessionEvent(thread, { ...event, ...change }, true);
    }
    expect(render(thread)).toContain("执行 · 步骤已结束");
    applySessionEvent(thread, event, true);
    applyUpdate(thread, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Job accepted" },
    });
    expect(applyTurnEnd(thread, { stopReason })).toBe("background_unknown");
    expect(thread.queuePaused).toBe("stopped");
    expect(thread.queued).toEqual([following]);
    const displayed = render(thread);
    expect(displayed).toContain("后台命令尚未确认结束");
    expect(displayed).not.toContain("执行 · 步骤已结束");
    expect(displayed).not.toContain("停止任务");
    if (stopReason === "cancelled") expect(displayed).toContain("回复已停止");
    expect(displayed).not.toContain("✓ 已完成");
    expect(thread.items.find((i) => i.kind === "tool")?.call.rawOutput).toEqual(
      rawOutput,
    );
    expect(libraryLoadedResult(thread)?.attention).toBe(true);
    expect(observedArchiveEnding(thread, new WeakSet())).toBeUndefined();
    applyUpdate(thread, {
      sessionUpdate: "tool_call_update",
      toolCallId,
      status: "completed",
      rawOutput: { output: "done" },
    });
    expect(render(thread)).toContain("后台命令尚未确认结束");
    thread.roundItemBase = thread.items.length;
    thread.queuePaused = null;
    applyUpdate(thread, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "New reply" },
    });
    expect(applyTurnEnd(thread, { stopReason: "end_turn" })).toBe("reply");
    expect(libraryLoadedResult(thread)?.attention).toBe(false);
  },
);

it.each(["replay", "stale", "different-kind", "lost"] as const)(
  "only labels matching execution receipts in loaded steps (%s)",
  (mode) => {
    const thread = freshThreadState("a:/p:tools", "a", "/p", "tools");
    thread.connectionId = "opened";
    applyUpdate(thread, {
      sessionUpdate: "tool_call",
      kind: mode === "different-kind" ? "edit" : "execute",
      toolCallId: "tool",
      status: "in_progress",
    });
    applyUpdate(thread, {
      sessionUpdate: "tool_call_update",
      toolCallId: "tool",
      status: "completed",
      rawOutput: { metadata: { status: "running", shellID: "example" } },
    });
    if (mode === "lost") applyConnectionLost(thread);
    const event = {
      kind: "toolResultUnconfirmed",
      sessionId: "tools",
      connectionId: "opened",
      toolCallId: "tool",
      background: true,
    };
    applySessionEvent(
      thread,
      event,
      false,
      undefined,
      mode === "stale" ? "old" : "opened",
    );
    expect(render(thread).includes("后台命令尚未确认结束")).toBe(
      mode === "replay",
    );
    expect(thread.queuePaused).toBeNull();
    expect(thread.activeToolCallIds).toEqual([]);
  },
);
