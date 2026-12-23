import { beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  invoke: vi.fn().mockResolvedValue(null),
  opens: [] as any[],
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ThreadView } from "../components/ThreadView";
import { STRINGS } from "./strings";
import { threads } from "./sessions";
import { draftPersistence } from "./drafts";
import { emitOpeningHeader } from "./session_open_test_fixture";

const queueId = "ab".repeat(16);
beforeEach(() => {
  h.invoke.mockReset();
  h.opens.length = 0;
  h.invoke.mockImplementation(async (command, args) => {
    if (command === "session_open") {
      h.opens.push(args);
      const result = {
        cwd: args.cwd,
        nativeSessionId: args.nativeSessionId ?? "preparation-draft",
        connectionId: `connection-${h.opens.length}`,
        resumed: Boolean(args.nativeSessionId),
        service: null,
        configOptions: [],
        configCheck: {
          status: "ready",
          issues: [],
          protectedIds: [],
          current: { choices: [] },
        },
        permissionState: "ready",
      };
      emitOpeningHeader(args, result);
      if (result.resumed) {
        args.channel.onmessage({
          update: {
            sessionUpdate: "user_message_chunk",
            content: { type: "text", text: "Original user input" },
          },
        });
      }
      args.channel.onmessage({
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Owned history" },
        },
      });
      args.channel.onmessage({
        kind: "session_history_complete",
        openToken: args.openToken,
      });
      args.channel.onmessage({
        farfoldDeliveryWake: { openToken: args.openToken, queueId },
      });
      return result;
    }
    if (command === "session_delivery_pull") return null;
    if (command === "agent_work_get") return { cwd: args.cwd };
    return command === "settings_get" ? 0 : [];
  });
});
async function open(id: string) {
  return threads.open({
    agentId: "retirement",
    cwd: "/project",
    nativeSessionId: id,
  });
}
function retired(open: any) {
  return h.invoke.mock.calls.filter(
    ([command, args]) =>
      command === "session_delivery_retire" &&
      args.openToken === open.openToken,
  );
}
it.each([
  "admitted",
  "awaiting admission",
  "cancelled while draining",
] as const)(
  "preserves the original %s request across saves while the exit tail is pending",
  async (phase) => {
    const state = await open(`saved-tail-${phase}`);
    const wire = h.opens[0];
    const fallback = h.invoke.getMockImplementation()!;
    let release!: () => void;
    const pendingPull = new Promise<null>((resolve) => {
      release = () => resolve(null);
    });
    let finish!: () => void;
    const pendingAdmission = new Promise<{ status: "unknown" }>((resolve) => {
      finish = () => resolve({ status: "unknown" });
    });
    const settings = new Map<string, any>();
    h.invoke.mockImplementation(async (command, args) => {
      if (command === "settings_get") return settings.get(args.key) ?? null;
      if (command === "settings_set")
        settings.set(args.key, structuredClone(args.value));
      if (command === "session_prompt_cancel")
        return { receiptId: 41, outcome: "cancelledBeforeOffer" };
      if (command === "session_delivery_pull") return pendingPull;
      if (command === "session_prompt") {
        if (phase === "cancelled while draining") {
          args.admissionChannel.onmessage({
            phase: "preparing",
            receiptId: 41,
          });
          return pendingAdmission;
        }
        if (phase === "awaiting admission") return pendingAdmission;
        args.admissionChannel.onmessage({ phase: "offered", receiptId: 41 });
        return { status: "accepted" };
      }
      return fallback(command, args);
    });
    await draftPersistence.load();
    const blocks = (text: string) => [{ type: "text" as const, text }];
    const [a, b, c] = ["original A", "waiting B", "waiting C"].map(blocks);
    const sending = threads.send(state.key, a);
    try {
      await vi.waitFor(() =>
        expect(h.invoke).toHaveBeenCalledWith(
          "session_prompt",
          expect.anything(),
        ),
      );
      if (phase === "admitted") await sending;
      await threads.send(state.key, b);
      await threads.send(state.key, c);
      if (phase === "cancelled while draining") {
        await threads.cancel(state.key);
        expect(state.promptAdmission?.notice).toBe(
          "已取消等待，原内容已保留。",
        );
      }
      wire.channel.onmessage({
        farfoldDeliveryWake: { openToken: wire.openToken, queueId },
      });
      wire.processEndedChannel.onmessage({
        connectionId: state.connectionId,
        closeReason: "unexpected",
      });
      if (phase === "cancelled while draining") {
        expect(state.connectionLost).toBe(true);
        expect(state.drainingProcessExitConnectionId).toBe(state.connectionId);
        finish();
        await sending;
        expect(state.uncertainPrompt).toBe(a);
      }
      const saved =
        phase === "admitted"
          ? { blocks: [b, c], uncertainIndex: null, outcomeUnknown: true }
          : { blocks: [a, b, c], uncertainIndex: 0 };
      for (const appendTail of [false, true]) {
        if (appendTail)
          wire.channel.onmessage({
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "Last output" },
            },
          });
        await draftPersistence.flush();
        expect(settings.get("unsentWork.v1")?.queues[state.key]).toMatchObject(
          saved,
        );
        expect(threads.canContinueQueue(state)).toBe(false);
      }
      expect(
        h.invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
      ).toHaveLength(1);
    } finally {
      release();
      finish();
      await sending;
      await vi.waitFor(() =>
        expect(state.processEndedConnectionId).toBe(state.connectionId),
      );
    }
  },
);
it.each(["pull", "ack"] as const)(
  "retires the original queue once when its last %s rejects",
  async (failed) => {
    const state = await open(`rejected-tail-${failed}`);
    const wire = h.opens[0];
    const fallback = h.invoke.getMockImplementation()!;
    h.invoke.mockImplementation(async (command, args) => {
      if (command === "session_delivery_" + failed)
        throw new Error("delivery unavailable");
      if (command === "session_delivery_pull")
        return { sequence: "1", event: { kind: "notification" } };
      return fallback(command, args);
    });
    wire.channel.onmessage({
      farfoldDeliveryWake: { openToken: wire.openToken, queueId },
    });
    wire.processEndedChannel.onmessage({
      connectionId: state.connectionId,
      closeReason: "unexpected",
    });
    await vi.waitFor(() =>
      expect(state.processEndedConnectionId).toBe(state.connectionId),
    );
    expect(state.incompleteOutputConnectionId).toBe(state.connectionId);
    expect(retired(wire)).toHaveLength(1);
  },
);
it("withdraws expired decisions immediately and cannot republish them while the original output drains", async () => {
  const state = await open("expired-decisions");
  const wire = h.opens[0];
  const waiting = [[{ type: "text" as const, text: "Keep this queued" }]];
  state.queued = waiting;
  const permission = (id: string) => ({
    kind: "permissionRequest",
    requestId: id,
    toolCall: { toolCallId: "fixture", title: "Old permission" },
    options: [{ optionId: "once", name: "Allow once", kind: "allow_once" }],
  });
  const question = (id: string) => ({
    kind: "elicitation",
    requestId: id,
    message: "Old question",
  });
  wire.channel.onmessage(permission("before-permission"));
  wire.channel.onmessage(question("before-question"));
  const view = () =>
    renderToStaticMarkup(
      createElement(ThreadView, {
        thread: state,
        active: true,
        agents: [],
        onOpened: () => {},
        onGoSettings: () => {},
      }),
    );
  const beforeExit = view();
  expect(beforeExit).toContain("Old permission");
  expect(beforeExit).toContain("Old question");
  threads.decidePermission(
    state.key,
    "before-permission",
    "once",
    "Allow once",
    true,
  );
  expect(state.pendingPermissions[0].decision?.optionId).toBe("once");

  let finish!: () => void;
  const release = new Promise<void>((done) => {
    finish = done;
  });
  const fallback = h.invoke.getMockImplementation()!;
  h.invoke.mockImplementation(async (command, args) => {
    if (command !== "session_delivery_pull") return fallback(command, args);
    await release;
    return null;
  });
  wire.channel.onmessage({
    farfoldDeliveryWake: { openToken: wire.openToken, queueId },
  });
  try {
    wire.processEndedChannel.onmessage({
      connectionId: state.connectionId,
      closeReason: "unexpected",
    });
    expect(state.connectionLost).toBe(true);
    expect(state.processEndedConnectionId).toBeUndefined();
    expect(state.pendingPermissions).toEqual([]);
    expect(state.pendingElicitations).toEqual([]);
    wire.channel.onmessage(permission("tail-permission"));
    wire.channel.onmessage(question("tail-question"));
    expect(state.pendingPermissions).toEqual([]);
    expect(state.pendingElicitations).toEqual([]);
    expect(state.queued).toEqual(waiting);
    expect(state.queuePaused).toBe("unavailable");
    const duringExit = view();
    expect(duringExit).not.toContain("Old permission");
    expect(duringExit).not.toContain("Old question");
    expect(duringExit).toContain(STRINGS.thread.connectionLost);
    expect(duringExit).toContain("Keep this queued");
    await threads.respondElicitation(
      state.key,
      "before-question",
      "accept",
      {},
    );
    // Let the previous selection's scheduled submit run while the tail is still held.
    await new Promise<void>((done) => setTimeout(done, 0));
  } finally {
    finish();
    await vi.waitFor(() =>
      expect(state.processEndedConnectionId).toBe(state.connectionId),
    );
  }
  expect(state.connectionOutcomeUnknown).toBe(true);
  expect(
    h.invoke.mock.calls.some(([command]) =>
      [
        "session_prompt",
        "session_permission_respond",
        "session_elicitation_respond",
      ].includes(command),
    ),
  ).toBe(false);
});

it("consumes a queued last reply and terminal reason when process exit reaches the UI first", async () => {
  const state = await open("last-reply");
  const wire = h.opens[0];
  state.running = true;
  const pending = [
    {
      sessionId: state.nativeSessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Owned final reply" },
      },
    },
    {
      kind: "notification",
      method: "official-usage",
      params: { sessionId: state.nativeSessionId },
      presentation: {
        kind: "sessionUsage",
        connectionId: state.connectionId,
        usage: {
          used: 47,
          contextLimit: 100,
          accumulatedInputTokens: 10,
          accumulatedOutputTokens: 37,
          accumulatedCost: null,
        },
      },
    },
    { kind: "turnEnd", stopReason: "end_turn" },
    { kind: "connectionLost", closeReason: "unexpected" },
  ];
  let ready!: () => void;
  const wait = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const fallback = h.invoke.getMockImplementation()!;
  let sequence = 0;
  h.invoke.mockImplementation(async (command, args) => {
    if (command === "session_delivery_pull") {
      await wait;
      const event = pending.shift();
      return event ? { sequence: String(++sequence), event } : null;
    }
    if (command === "session_delivery_ack") return true;
    return fallback(command, args);
  });
  wire.channel.onmessage({
    farfoldDeliveryWake: { openToken: wire.openToken, queueId },
  });
  wire.processEndedChannel.onmessage({
    connectionId: state.connectionId,
    closeReason: "unexpected",
  });
  expect(state.connectionLost).toBe(true);
  expect(state.queuePaused).toBe("unavailable");
  expect(state.processEndedConnectionId).toBeUndefined();
  expect(retired(wire)).toHaveLength(0);
  ready();
  await vi.waitFor(() => {
    expect(
      state.items.some(
        (item) =>
          item.kind === "agent" && item.text.includes("Owned final reply"),
      ),
    ).toBe(true);
    expect(state.processEndedConnectionId).toBe(state.connectionId);
    expect(retired(wire)).toHaveLength(1);
  });
  expect(state.connectionLost).toBe(true);
  expect(state.usage).toEqual({ used: 47, size: 100 });
  expect(state.drainingProcessExitConnectionId).toBeUndefined();
  expect(state.items.filter((item) => item.kind === "settled")).toMatchObject([
    { status: "done" },
  ]);
  expect(
    h.invoke.mock.calls.filter(([command]) => command === "session_prompt"),
  ).toHaveLength(0);
});
it.each(["same view", "second requester", "left view"] as const)(
  "consumes the last reply before replacing the old connection during explicit reconnect (%s)",
  async (caseName) => {
    const state = await open("reconnect-during-tail-" + caseName);
    const wire = h.opens[0];
    const oldConnection = state.connectionId;
    state.running = true;
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = [
      {
        sessionId: state.nativeSessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          messageId: "late-final-message",
          content: { type: "text", text: "Original final answer" },
        },
      },
      { kind: "turnEnd", stopReason: "end_turn" },
    ];
    const fallback = h.invoke.getMockImplementation()!;
    const oldReplyReceived = () =>
      state.items.some(
        (item) =>
          item.kind === "agent" && item.text.includes("Original final answer"),
      );
    const beforeOpening: boolean[] = [];
    let sequence = 0;
    h.invoke.mockImplementation(async (command, args) => {
      if (
        command === "session_delivery_pull" &&
        args.openToken === wire.openToken
      ) {
        await wait;
        const event = pending.shift();
        return event ? { sequence: String(++sequence), event } : null;
      }
      if (command === "session_delivery_ack") return true;
      if (command === "session_open") beforeOpening.push(oldReplyReceived());
      return fallback(command, args);
    });
    wire.channel.onmessage({
      farfoldDeliveryWake: { openToken: wire.openToken, queueId },
    });
    wire.processEndedChannel.onmessage({
      connectionId: oldConnection,
      closeReason: "unexpected",
    });
    expect(state.connectionLost).toBe(true);
    const interest = new AbortController();
    const reconnect = threads.reconnect(state.key, {
      inquirySignal: interest.signal,
    });
    const second =
      caseName === "second requester"
        ? threads.reconnect(state.key)
        : undefined;
    if (caseName === "left view") interest.abort();
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(h.opens).toHaveLength(1);
      expect(retired(wire)).toHaveLength(0);
    } finally {
      release();
      await Promise.all([reconnect, second]);
    }
    expect(
      state.items.some(
        (item) =>
          item.kind === "agent" && item.text.includes("Original final answer"),
      ),
    ).toBe(true);
    expect(beforeOpening).toEqual(caseName === "left view" ? [] : [true]);
    expect(state.processEndedConnectionId).toBe(oldConnection);
    expect(retired(wire)).toHaveLength(1);
    expect(
      h.invoke.mock.calls.some(([command]) => command === "session_prompt"),
    ).toBe(false);
  },
);

it("retains the original exit proof and discloses an unconfirmed tail after a stalled delivery", async () => {
  const state = await open("stalled-final-delivery");
  const wire = h.opens[0];
  const fallback = h.invoke.getMockImplementation()!;
  h.invoke.mockImplementation((command, args) =>
    command === "session_delivery_pull" && args.openToken === wire.openToken
      ? new Promise(() => {})
      : fallback(command, args),
  );
  vi.useFakeTimers();
  try {
    wire.channel.onmessage({
      farfoldDeliveryWake: { openToken: wire.openToken, queueId },
    });
    wire.processEndedChannel.onmessage({
      connectionId: state.connectionId,
      closeReason: "unexpected",
    });
    const reconnect = threads.reconnect(state.key);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(h.opens).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await reconnect;
    expect(h.opens).toHaveLength(2);
    expect(state.incompleteOutputConnectionId).toBe(state.connectionId);
    expect(state.processEndedConnectionId).toBe(state.connectionId);
    expect(retired(wire)).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});
it("connectionLost releases original delivery while the independent process receipt remains usable", async () => {
  const state = await open("lost-delivery");
  const wire = h.opens[0];
  wire.channel.onmessage({ kind: "connectionLost", closeReason: "unexpected" });
  expect(retired(wire)).toHaveLength(1);
  expect(state.connectionLost).toBe(true);
  expect(state.processEndedConnectionId).toBeUndefined();
  wire.channel.onmessage({ kind: "configOptions", options: [{ id: "late" }] });
  expect(state.configOptions).toEqual([]);
  wire.processEndedChannel.onmessage({
    connectionId: state.connectionId,
    closeReason: "unexpected",
  });
  expect(state.processEndedConnectionId).toBe(state.connectionId);
  expect(retired(wire)).toHaveLength(1);
  expect(
    h.invoke.mock.calls.some(([command]) => /cancel|disconnect/.test(command)),
  ).toBe(false);
});
it("normal close retires local delivery before its existing close command", async () => {
  const state = await open("normal-close");
  const wire = h.opens[0];
  await threads.close(state.key);
  expect(retired(wire)).toHaveLength(1);
  const commands = h.invoke.mock.calls.map(([command]) => command);
  expect(commands.indexOf("session_delivery_retire")).toBeLessThan(
    commands.indexOf("session_close"),
  );
  wire.channel.onmessage({ kind: "notification", message: "late" });
  expect(threads.thread(state.key)).toBeUndefined();
});
it("confirmed preparation close retires its delivery while retaining startup content", async () => {
  const state = await threads.open({
    agentId: "retirement",
    cwd: "/preparation-local",
    fresh: true,
  });
  const wire = h.opens[0];
  const content = state.items;
  expect(state.identity).toBe("draft");
  await threads.retirePreparationDraft(state.key, () => true);
  expect(retired(wire)).toHaveLength(1);
  expect(threads.thread(state.key)).toBe(state);
  expect(state.items).toBe(content);
  expect(state.items).toContainEqual(
    expect.objectContaining({ text: "Owned history" }),
  );
  expect(state.processEndedConnectionId).toBeUndefined();
});
it("configuration recheck replaces the exact channel and leaves its new owner active", async () => {
  const state = await open("recheck-channel");
  const first = h.opens[0];
  first.channel.onmessage({
    kind: "configCheck",
    check: {
      status: "blocked",
      issues: [{ id: "model", reason: "unknown" }],
      current: { choices: [] },
    },
  });
  await threads.recheckConfig(state.key);
  const second = h.opens[1];
  expect(second).toBeDefined();
  expect(retired(first)).toHaveLength(1);
  expect(retired(second)).toHaveLength(0);
  first.channel.onmessage({
    kind: "connectionLost",
    closeReason: "unexpected",
  });
  expect(threads.thread(state.key)?.connectionLost).toBe(false);
  second.channel.onmessage({
    kind: "connectionLost",
    closeReason: "unexpected",
  });
  expect(threads.thread(state.key)?.connectionLost).toBe(true);
  expect(retired(second)).toHaveLength(1);
});
