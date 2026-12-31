import { afterEach, beforeEach, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));
import { threads } from "./sessions";
import { draftPersistence, draftQueues } from "./drafts";
import { showUnknownOutcome, threadNeedsAttention } from "./thread_attention";
import { configChangeBusyReason } from "./protected_config";
import { archiveBlockReason, observedArchiveEnding } from "./archive_admission";
import { conversationKey } from "./conversation_key";
import {
  emitOpeningHeader,
  emitPromptOffer,
  promptOfferEvent,
} from "./session_open_test_fixture";
import { restoreQueue } from "./session_recovery";
import { inheritOpeningWork } from "./session_open_state";
import { freshThreadState } from "./session_projection";
import { STRINGS } from "./strings";
import { promptProgress } from "../components/useThreadServiceLabel";
import { archiveActivity } from "./archive_activity";

type PromptArgs = {
  sessionId: string;
  connectionId: string;
  promptToken: string;
  admissionChannel: { onmessage(value: unknown): void };
};
function receipt(args: PromptArgs) {
  return (
    invoke.mock.calls.findIndex(
      ([command, value]) => command === "session_prompt" && value === args,
    ) + 1
  );
}
function progress(args: PromptArgs, phase = "offered") {
  args.admissionChannel.onmessage({ receiptId: receipt(args), phase });
}
function offer(args: PromptArgs, phase = "offered") {
  progress(args, phase);
  if (phase === "offered") emitPromptOffer(threads, args, receipt(args));
}
function ending(sessionId: string, value: unknown) {
  if (!value || typeof value !== "object") return value;
  const e = value as Record<string, unknown>;
  if (
    e.kind !== "turnEnd" ||
    Object.hasOwn(e, "update") ||
    Object.hasOwn(e, "sessionId")
  )
    return value;
  const args = [...invoke.mock.calls]
    .reverse()
    .find(
      ([command, args]) =>
        command === "session_prompt" && args.sessionId === sessionId,
    )?.[1] as PromptArgs | undefined;
  return args ? { ...e, promptReceiptId: receipt(args) } : value;
}

let serial = 0;
const channel = threads as unknown as {
  applyChannelEvent(key: string, event: unknown, live?: boolean): void;
};
const tick = async () => {
  for (let i = 0; i < 16; i++) await Promise.resolve();
};
beforeEach(() => {
  vi.stubGlobal("document", { hidden: true, hasFocus: () => false });
  vi.spyOn(draftPersistence, "flush").mockResolvedValue();
  vi.spyOn(archiveActivity, "begin").mockResolvedValue();
  vi.spyOn(archiveActivity, "finish").mockResolvedValue();
  invoke.mockImplementation(async (command: string, args) => {
    if (command === "session_prompt") {
      offer(args);
      return { status: "accepted" };
    }
    if (command === "desktop_notifications_get")
      return {
        enabled: false,
        successEnabled: true,
        sound: false,
        permission: "authorized",
        systemAlert: true,
        systemSound: true,
        clickRequiresRunning: false,
      };
    if (command === "desktop_notification_submit") return "submitted";
    return command === "settings_get" ? null : [];
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  invoke.mockReset();
});
function setup(canonicalKey = false) {
  const id = `success-${++serial}`;
  const s = threads.markOpenFailed(
    canonicalKey ? conversationKey("fixture", "/controlled", id) : id,
    "fixture",
    "/controlled",
    id,
    "Private title",
  );
  s.openError = null;
  s.connectionId = `connection-${serial}`;
  s.configCheck = { status: "ready", issues: [], current: { choices: [] } };
  const event = (e: unknown, live = true) =>
    channel.applyChannelEvent(
      s.key,
      live ? ending(s.nativeSessionId, e) : e,
      live,
    );
  const reply = () =>
    event({
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Private result" },
      },
    });
  const submissions = () =>
    invoke.mock.calls.filter(
      ([command]) => command === "desktop_notification_submit",
    );
  return { s, event, reply, submissions };
}

function commandResult(f: ReturnType<typeof setup>, exit: number | null) {
  f.event({
    update: {
      sessionUpdate: "tool_call_update",
      toolCallId: "command",
      status: "completed",
      rawOutput: { metadata: { exit } },
    },
  });
}

function completeCommand(f: ReturnType<typeof setup>) {
  f.event({
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "command",
      kind: "execute",
      status: "in_progress",
    },
  });
  commandResult(f, null);
  return {
    kind: "toolResultUnconfirmed",
    connectionId: f.s.connectionId,
    sessionId: f.s.nativeSessionId,
    toolCallId: "command",
  };
}

it.each(["tool-only", "with-reply", "other-connection"])(
  "checks the reported command outcome before announcing success (%s)",
  async (mode) => {
    const f = setup();
    await threads.send(f.s.key, [{ type: "text", text: "Request" }]);
    const hint = completeCommand(f);
    const unrelated = mode === "other-connection";
    f.event(unrelated ? { ...hint, connectionId: "old" } : hint);
    if (mode !== "tool-only") f.reply();
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    const tool = f.s.items.find((item) => item.kind === "tool");
    expect(tool?.call.status).toBe("completed");
    expect(tool?.call.resultUnconfirmed).toBe(unrelated ? undefined : true);
    expect(f.submissions()).toHaveLength(unrelated ? 1 : 0);
  },
);

it.each(["duplicate", "confirmed before end", "confirmed after end"])(
  "does not revive a notice for a round that ended with an unresolved command (%s)",
  async (mode) => {
    const f = setup();
    await threads.send(f.s.key, [{ type: "text", text: "First" }]);
    const hint = completeCommand(f);
    f.event(hint);
    f.reply();
    const before = mode === "confirmed before end";
    if (before) commandResult(f, 0);
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    expect(f.submissions()).toHaveLength(Number(before));
    if (!before) {
      commandResult(f, mode === "duplicate" ? null : 0);
      // The raw result and its local outcome can cross separate channel acknowledgements.
      await tick();
      expect(f.submissions()).toHaveLength(0);
      if (mode === "duplicate") f.event(hint);
      await tick();
    }
    const tool = f.s.items.find((item) => item.kind === "tool");
    expect(tool?.call.resultUnconfirmed).toBe(
      mode === "duplicate" ? true : undefined,
    );
    await threads.send(f.s.key, [{ type: "text", text: "Next" }]);
    f.reply();
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    expect(f.submissions()).toHaveLength(Number(before) + 1);
  },
);

it("real send admission and projected successful ending submit once with only the existing target", async () => {
  const f = setup();
  expect(
    await threads.send(f.s.key, [{ type: "text", text: "Request" }]),
  ).toEqual({ status: "accepted" });
  f.reply();
  f.event({ kind: "turnEnd", stopReason: "end_turn" });
  await tick();
  expect(f.submissions()).toHaveLength(1);
  expect(f.submissions()[0][1]).toMatchObject({
    kind: "success",
    targetKey: f.s.key,
  });
  expect(JSON.stringify(f.submissions())).not.toMatch(
    /Private|controlled|Request/,
  );
  f.event({ kind: "turnEnd", stopReason: "end_turn" });
  await tick();
  expect(f.submissions()).toHaveLength(1);
});
it("real tool tail holds success until both completion and the actual live activity update", async () => {
  const f = setup();
  await threads.send(f.s.key, [{ type: "text", text: "Request" }]);
  f.reply();
  f.event({
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "t",
      kind: "execute",
      status: "in_progress",
    },
  });
  f.event({ kind: "toolActivity", toolCallIds: ["t"] });
  f.event({ kind: "turnEnd", stopReason: "end_turn" });
  await tick();
  expect(f.submissions()).toHaveLength(0);
  f.event({
    update: {
      sessionUpdate: "tool_call_update",
      toolCallId: "t",
      status: "completed",
    },
  });
  await tick();
  expect(f.submissions()).toHaveLength(0);
  f.event({ kind: "toolActivity", toolCallIds: [] });
  await tick();
  expect(f.submissions()).toHaveLength(1);
});
it.each(["cancelled", "history", "failed-tool"])(
  "production %s cannot produce a success",
  async (mode) => {
    const f = setup();
    await threads.send(f.s.key, [{ type: "text", text: "Request" }]);
    f.reply();
    if (mode === "failed-tool")
      f.event({
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t",
          kind: "execute",
          status: "failed",
        },
      });
    f.event(
      {
        kind: "turnEnd",
        stopReason: mode === "cancelled" ? "cancelled" : "end_turn",
      },
      mode !== "history",
    );
    await tick();
    expect(f.submissions()).toHaveLength(0);
  },
);
function deferAcceptance() {
  const f = setup();
  let resolve!: (v: unknown) => void;
  const normal = invoke.getMockImplementation()!;
  invoke.mockImplementation((command: string, ...args: unknown[]) =>
    command === "session_prompt"
      ? new Promise((r) => {
          offer(args[0] as PromptArgs);
          resolve = r;
        })
      : normal(command, ...args),
  );
  const sending = threads.send(f.s.key, [{ type: "text", text: "Request" }]);
  const accept = async () => {
    resolve({ status: "accepted" });
    await sending;
    await tick();
  };
  return { f, accept };
}

it("a valid ending that arrives before admission acknowledgement waits for the send path to settle", async () => {
  const { f, accept } = deferAcceptance();
  await tick();
  f.reply();
  f.event({ kind: "turnEnd", stopReason: "end_turn" });
  await tick();
  expect(f.submissions()).toHaveLength(0);
  await accept();
  expect(f.submissions()).toHaveLength(1);
});

it.each([
  "duplicate",
  "duplicate before microtask",
  "confirmed after end",
  "confirmed before end",
])("decides the command outcome before late acceptance (%s)", async (mode) => {
  const { f, accept } = deferAcceptance();
  await tick();
  const hint = completeCommand(f);
  f.event(hint);
  f.reply();
  const before = mode === "confirmed before end";
  const duplicate = mode.startsWith("duplicate");
  if (before) commandResult(f, 0);
  f.event({ kind: "turnEnd", stopReason: "end_turn" });
  if (mode !== "duplicate before microtask") await tick();
  if (!before) commandResult(f, duplicate ? null : 0);
  expect(f.submissions()).toHaveLength(0);
  await accept();
  const submittedAtAcceptance = f.submissions().length;
  if (duplicate) f.event(hint);
  await tick();
  const tool = f.s.items.find((item) => item.kind === "tool");
  expect(tool?.call.resultUnconfirmed).toBe(duplicate ? true : undefined);
  expect(submittedAtAcceptance).toBe(Number(before));
  expect(f.submissions()).toHaveLength(Number(before));
});

it.each([true, false])(
  "only a correction before tool activity ends can clear an unknown (early=%s)",
  async (early) => {
    const { f, accept } = deferAcceptance();
    await tick();
    const hint = completeCommand(f);
    f.event({ kind: "toolActivity", toolCallIds: ["command"] });
    f.event(hint);
    f.reply();
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    expect(f.s.activeToolCallIds).toContain("command");
    if (early) commandResult(f, 0);
    f.event({ kind: "toolActivity", toolCallIds: [] });
    if (!early) commandResult(f, 0);
    expect(f.submissions()).toHaveLength(0);
    await accept();
    expect(f.submissions()).toHaveLength(Number(early));
  },
);

it.each(["next-send", "connection-lost", "close", "tool-unconfirmed"])(
  "withdraws the exact in-flight success on %s without claiming an already dispatched notice was unseen",
  async (change) => {
    const f = setup();
    let release!: (value: unknown) => void;
    const normal = invoke.getMockImplementation()!;
    invoke.mockImplementation((command: string, ...args: unknown[]) => {
      if (command === "desktop_notification_submit")
        return new Promise((resolve) => {
          release = resolve;
        });
      if (command === "desktop_notification_withdraw")
        return Promise.resolve({ state: "alreadySubmitted" });
      return normal(command, ...args);
    });
    await threads.send(f.s.key, [{ type: "text", text: "First" }]);
    const hint = change === "tool-unconfirmed" ? completeCommand(f) : null;
    f.reply();
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    expect(f.submissions()).toHaveLength(1);
    const attempt = f.submissions()[0][1] as {
      rendererNonce: string;
      sequence: number;
    };
    if (change === "next-send")
      await threads.send(f.s.key, [{ type: "text", text: "Second" }]);
    else if (change === "connection-lost")
      f.event({ kind: "connectionLost", closeReason: "unexpected" });
    else if (hint) f.event(hint);
    else await threads.close(f.s.key);
    await tick();
    expect(
      invoke.mock.calls.filter(
        ([command]) => command === "desktop_notification_withdraw",
      ),
    ).toEqual([
      [
        "desktop_notification_withdraw",
        { rendererNonce: attempt.rendererNonce, sequence: attempt.sequence },
      ],
    ]);
    release("submitted");
    await tick();
    expect(f.submissions()).toHaveLength(1);
  },
);

function startCommand(f: ReturnType<typeof setup>) {
  f.event({
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "command",
      kind: "execute",
      status: "in_progress",
    },
  });
}
function reportBackground(f: ReturnType<typeof setup>) {
  f.event({
    update: {
      sessionUpdate: "tool_call_update",
      toolCallId: "command",
      status: "completed",
      rawOutput: { metadata: { status: "running", shellID: "example" } },
    },
  });
  f.event({
    kind: "toolResultUnconfirmed",
    toolCallId: "command",
    sessionId: f.s.nativeSessionId,
    connectionId: f.s.connectionId,
    background: true,
  });
}
function backgroundLaunch(f: ReturnType<typeof setup>) {
  startCommand(f);
  reportBackground(f);
}
it("does not notify success or advance pending work after a background launch receipt", async () => {
  const f = setup();
  await threads.send(f.s.key, [{ type: "text", text: "Request" }]);
  const pending = [{ type: "text" as const, text: "Keep queued" }];
  f.s.queued.push(pending);
  backgroundLaunch(f);
  f.reply();
  f.event({ kind: "turnEnd", stopReason: "end_turn" });
  await tick();
  expect(f.s.queuePaused).toBe("stopped");
  expect(f.s.queued).toEqual([pending]);
  expect.soft(threads.canContinueQueue(f.s)).toBe(false);
  threads.acknowledgeHistoricalOutcome(f.s);
  await threads.continueQueue(f.s.key);
  expect.soft(f.s.queued).toEqual([pending]);
  expect(
    invoke.mock.calls.filter(([name]) => name === "session_prompt"),
  ).toHaveLength(1);
  expect(f.submissions()).toHaveLength(0);
});

it.each([
  ["end_turn", "complete"],
  ["cancelled", "complete"],
  ["end_turn", "sparse"],
  ["cancelled", "sparse"],
])(
  "keeps an unconfirmed background launch through an empty queue and a new view (%s, %s)",
  async (stopReason, shape) => {
    const f = setup();
    const { key, agentId, cwd, nativeSessionId } = f.s;
    await threads.send(key, [{ type: "text", text: "Background" }]);
    if (shape === "sparse") reportBackground(f);
    else backgroundLaunch(f);
    f.reply();
    f.event({ kind: "turnEnd", stopReason });
    await tick();
    expect(f.s.queued).toEqual([]);
    expect(f.s.activeToolCallIds).toEqual([]);
    expect(f.s.running).toBe(false);
    expect.soft(showUnknownOutcome(f.s)).toBe(true);
    expect.soft(configChangeBusyReason(f.s)).toBe("uncertainPrompt");
    expect
      .soft(archiveBlockReason(key, f.s, threadNeedsAttention))
      .toBe("unconfirmed");
    const saved = draftQueues.read(key);
    expect
      .soft(saved)
      .toEqual({ blocks: [], uncertainIndex: null, outcomeUnknown: true });
    const reopened = freshThreadState(key, agentId, cwd, nativeSessionId);
    inheritOpeningWork(reopened, undefined, (state) =>
      restoreQueue(state, saved),
    );
    expect.soft(showUnknownOutcome(reopened)).toBe(true);
    expect.soft(reopened.historicalOutcomeRestored).toBe("idle");
    expect(reopened.queued).toEqual([]);
    expect(f.submissions()).toHaveLength(0);
    expect(
      invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(1);
  },
);

it.each(["foreign", "stale", "replayed", "edit", "other", "no-hint"])(
  "does not infer background work from raw metadata or a %s hint",
  async (mode) => {
    const f = setup();
    const { key, nativeSessionId: sessionId, connectionId } = f.s;
    await threads.send(key, [{ type: "text", text: "Observe" }]);
    f.event({
      sessionId,
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "command",
        status: "completed",
        ...(mode === "edit" || mode === "other" ? { kind: mode } : {}),
        rawOutput: { metadata: { status: "running", shellID: "example" } },
      },
    });
    if (mode !== "no-hint")
      f.event(
        {
          kind: "toolResultUnconfirmed",
          toolCallId: "command",
          background: true,
          sessionId: mode === "foreign" ? "another" : sessionId,
          connectionId: mode === "stale" ? "another" : connectionId,
        },
        mode !== "replayed",
      );
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    expect(
      f.s.items.find((i) => i.kind === "tool")?.call.resultUnconfirmed,
    ).toBeUndefined();
    expect(draftQueues.read(key)).toBeNull();
    expect(f.s.queuePaused).toBeNull();
    expect(f.submissions()).toHaveLength(1);
  },
);

it("isolates sparse live background outcomes on simultaneous connections with identical tool IDs", async () => {
  const a = setup(),
    b = setup();
  await Promise.all(
    [a, b].map((f) =>
      threads.send(f.s.key, [{ type: "text", text: "Parallel" }]),
    ),
  );
  const pending = [{ type: "text" as const, text: "Next" }];
  a.s.queued.push(pending);
  reportBackground(a);
  commandResult(b, 0);
  for (const f of [a, b]) f.event({ kind: "turnEnd", stopReason: "end_turn" });
  await tick();
  expect(draftQueues.read(a.s.key)?.outcomeUnknown).toBe(true);
  expect(a.s.queued).toEqual([pending]);
  expect(draftQueues.read(b.s.key)).toBeNull();
  expect(b.s.queuePaused).toBeNull();
  expect(b.submissions()).toHaveLength(1);
  expect(
    invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
  ).toHaveLength(2);
});

it.each(["text", "tool"])(
  "shows confirmation after local IPC until an owned live %s update, independent of delivery",
  async (mode) => {
    const f = setup();
    const { key, nativeSessionId: sessionId, connectionId } = f.s;
    const S = STRINGS.compute;
    await threads.send(key, [{ type: "text", text: "Observe" }]);
    expect(f.s.promptSubmission).toBeUndefined();
    expect(f.s.running).toBe(true);
    expect.soft(promptProgress(f.s)).toBe(S.confirming);
    const reply = {
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Readable" },
      },
    };
    f.event(reply, false);
    f.event({ ...reply, sessionId: "other" });
    f.event({
      sessionId,
      update: {
        sessionUpdate: "agent_thought_chunk",
        content: reply.update.content,
      },
    });
    f.event({
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: " " },
      },
    });
    f.event({
      sessionId,
      update: { sessionUpdate: "session_info_update", title: "Meta" },
    });
    expect.soft(promptProgress(f.s)).toBe(S.confirming);
    f.s.connectionId = "replacement";
    f.event(reply);
    expect(promptProgress(f.s)).toBeNull();
    f.s.connectionId = connectionId;
    expect.soft(promptProgress(f.s)).toBe(S.confirming);
    f.event(
      mode === "text"
        ? reply
        : {
            sessionId,
            update: {
              sessionUpdate: "tool_call",
              kind: "read",
              toolCallId: "read",
              status: "in_progress",
            },
          },
    );
    expect.soft(promptProgress(f.s)).toBe(S.processing);
    const args = invoke.mock.calls.find(
      ([name]) => name === "session_prompt",
    )![1] as PromptArgs;
    offer(args);
    expect.soft(promptProgress(f.s)).toBe(S.processing);
    expect(draftQueues.read(key)?.outcomeUnknown).toBe(true);
    expect(f.submissions()).toHaveLength(0);
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    expect(promptProgress(f.s)).toBeNull();
  },
);

it("keeps a background command first reported after the response ended", async () => {
  const f = setup();
  await threads.send(f.s.key, [{ type: "text", text: "Request" }]);
  f.reply();
  f.event({ kind: "turnEnd", stopReason: "end_turn" });
  reportBackground(f);
  await tick();
  expect.soft(showUnknownOutcome(f.s)).toBe(true);
  expect.soft(draftQueues.read(f.s.key)?.outcomeUnknown).toBe(true);
  expect.soft(f.s.queuePaused).toBe("stopped");
  expect(f.submissions()).toHaveLength(0);
});

it("protects a late background result for the original ended round without treating replay as live", async () => {
  const f = setup();
  await threads.send(f.s.key, [{ type: "text", text: "Request" }]);
  const hint = { ...completeCommand(f), background: true };
  f.reply();
  f.event({ kind: "turnEnd", stopReason: "end_turn" });
  expect(draftQueues.read(f.s.key)).toBeNull();
  f.event(hint, false);
  expect(draftQueues.read(f.s.key)).toBeNull();
  f.event({ ...hint, connectionId: "old" });
  expect(draftQueues.read(f.s.key)).toBeNull();
  f.event(hint);
  expect(draftQueues.read(f.s.key)?.outcomeUnknown).toBe(true);
  expect(showUnknownOutcome(f.s)).toBe(true);
  expect(f.s.queuePaused).toBe("stopped");
  expect(f.s.queued).toEqual([]);
  expect(f.s.activeToolCallIds).toEqual([]);
});

it.each(["before", "after", "absent"])(
  "keeps the locally refused next prompt exactly once when the earlier launch hint arrives %s the rejection",
  async (when) => {
    const f = setup();
    const { key } = f.s;
    await threads.send(key, [{ type: "text", text: "Initial" }]);
    startCommand(f);
    f.reply();
    const next = [{ type: "text" as const, text: "Second" }];
    const last = [{ type: "text" as const, text: "Third" }];
    f.s.queued.push(next, last);
    const normal = invoke.getMockImplementation()!;
    let release!: () => void;
    invoke.mockImplementation((command: string, ...args: unknown[]) => {
      if (command !== "session_prompt") return normal(command, ...args);
      offer(args[0] as PromptArgs, "waiting");
      return new Promise((resolve) => {
        release = () =>
          resolve({ status: "rejected", reason: "background_unconfirmed" });
      });
    });
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    expect(f.s.promptSubmission?.dispatched).toBe(true);
    if (when === "before") reportBackground(f);
    release();
    await tick();
    if (when === "after") reportBackground(f);
    expect.soft(f.s.queued).toEqual([next, last]);
    expect.soft(f.s.queuePaused).toBe("stopped");
    expect.soft(f.s.uncertainPrompt).toBeNull();
    expect
      .soft(
        f.s.items.some(
          (v) => v.kind === "notice" && v.message.includes("后台命令"),
        ),
      )
      .toBe(true);
    expect.soft(showUnknownOutcome(f.s)).toBe(true);
    expect.soft(threads.canContinueQueue(f.s)).toBe(false);
    expect.soft(draftQueues.read(key)?.outcomeUnknown).toBe(true);
    invoke.mockImplementation(normal);
    await threads.continueQueue(key);
    expect(
      invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
    ).toHaveLength(2);
  },
);

it.each(["preparing", "offered"])(
  "keeps an older background receipt when a new input is %s",
  async (phase) => {
    const f = setup();
    const { key } = f.s;
    await threads.send(key, [{ type: "text", text: "First" }]);
    startCommand(f);
    f.reply();
    const pending = [{ type: "text" as const, text: "Next" }];
    if (phase === "preparing") f.s.queued.push(pending);
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    if (phase === "offered") {
      await threads.send(key, pending);
      expect(f.s.running).toBe(true);
    } else {
      expect(f.s.submitting).toBe(true);
    }
    reportBackground(f);
    await tick();
    if (phase === "offered") {
      expect(f.s.running).toBe(true);
      f.reply();
      f.event({ kind: "turnEnd", stopReason: "end_turn" });
      await tick();
      expect(f.s.items.filter((i) => i.kind === "settled")).toHaveLength(2);
    }
    expect.soft(f.s.running).toBe(false);
    expect.soft(f.s.queued).toEqual(phase === "offered" ? [] : [pending]);
    expect.soft(showUnknownOutcome(f.s)).toBe(true);
    expect.soft(draftQueues.read(key)?.outcomeUnknown).toBe(true);
    expect.soft(threads.canContinueQueue(f.s)).toBe(false);
    await threads.continueQueue(key);
    expect(
      invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(phase === "offered" ? 2 : 1);
  },
);

it.each(["with-queue", "without-queue", "foreign", "fresh"])(
  "does not attribute a prior Agent message ID to a later offer (%s)",
  async (situation) => {
    const f = setup();
    const { key, nativeSessionId: sessionId } = f.s;
    const first = {
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "prior",
        content: { type: "text", text: "Previous answer" },
      },
    };
    await threads.send(key, [{ type: "text", text: "First" }]);
    f.event(first);
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    const before = f.submissions().length;
    await threads.send(key, [{ type: "text", text: "Second" }]);
    const pending = [{ type: "text" as const, text: "Later" }];
    if (situation === "with-queue") f.s.queued.push(pending);
    const stale =
      situation === "foreign"
        ? {
            ...first,
            sessionId: "foreign",
            update: { ...first.update, messageId: "new" },
          }
        : first;
    f.event(stale);
    expect(promptProgress(f.s)).toBe(STRINGS.compute.confirming);
    if (situation === "fresh") {
      for (const text of ["New ", "answer"])
        f.event({
          sessionId,
          update: {
            ...first.update,
            messageId: "current",
            content: { type: "text", text },
          },
        });
      expect(promptProgress(f.s)).toBe(STRINGS.compute.processing);
    }
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    const current = f.s.items.filter((i) => i.kind === "settled").at(-1);
    expect
      .soft(current)
      .toMatchObject({ replyReceived: situation === "fresh" });
    expect
      .soft(f.s.items.filter((i) => i.kind === "agent").map((i) => i.text))
      .toEqual(
        situation === "fresh"
          ? ["Previous answer", "New answer"]
          : ["Previous answer"],
      );
    expect
      .soft(
        f.s.items.some((item) => item.kind === "raw" && item.update === stale),
      )
      .toBe(true);
    if (situation !== "fresh") {
      expect.soft(f.s.queuePaused).toBe("no_result");
      expect.soft(f.submissions().length).toBe(before);
    }
    if (situation === "with-queue") expect.soft(f.s.queued).toEqual([pending]);
    expect(
      invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(2);
  },
);

it.each(["local", "progress-only"])(
  "does not announce or archive pre-offer tools with no waiting input (%s)",
  async (phase) => {
    const f = setup();
    const { key, nativeSessionId: sessionId } = f.s;
    const normal = invoke.getMockImplementation()!;
    let owner!: PromptArgs;
    invoke.mockImplementation((command: string, ...args: unknown[]) => {
      if (command !== "session_prompt") return normal(command, ...args);
      owner = args[0] as PromptArgs;
      if (phase === "progress-only") progress(owner);
      else offer(owner);
      return Promise.resolve({ status: "accepted" });
    });
    const sent = threads.send(key, [{ type: "text", text: "Observe" }]);
    if (phase === "progress-only") await sent;
    else expect(f.s.promptSubmission?.dispatched).toBe(false);
    f.event({
      sessionId,
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "command",
        kind: "execute",
        status: "in_progress",
      },
    });
    if (phase === "progress-only") {
      expect(promptProgress(f.s)).toBe(STRINGS.compute.confirming);
      offer(owner);
    }
    await sent;
    commandResult(f, 0);
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    expect(f.s.items.filter((i) => i.kind === "settled").at(-1)).toMatchObject({
      artifactCount: 0,
      artifactToolItemIds: [],
      replyReceived: false,
    });
    expect(observedArchiveEnding(f.s, new WeakSet())).toBeUndefined();
    expect(f.submissions()).toHaveLength(0);
  },
);

it.each(["omitted", "null", "different", "own"])(
  "does not count a late reply during local queue preparation (%s)",
  async (shape) => {
    const f = setup();
    const { key, nativeSessionId: sessionId } = f.s;
    await threads.send(key, [{ type: "text", text: "First" }]);
    f.reply();
    const next = [{ type: "text" as const, text: "Next" }];
    const pending = [{ type: "text" as const, text: "Last" }];
    f.s.queued.push(next, pending);
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    expect(f.s.promptSubmission?.dispatched).toBe(false);
    const late = {
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        ...(shape === "different"
          ? { messageId: "late" }
          : shape === "null"
            ? { messageId: null }
            : {}),
        content: { type: "text", text: "Earlier response" },
      },
    };
    f.event(late);
    await tick();
    expect(f.s.running).toBe(true);
    expect
      .soft(
        f.s.items.some((item) => item.kind === "raw" && item.update === late),
      )
      .toBe(true);
    if (shape === "own") f.reply();
    if (shape === "different") f.event(late);
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    const current = f.s.items.filter((i) => i.kind === "settled").at(-1);
    expect.soft(current).toMatchObject({ replyReceived: shape === "own" });
    if (shape !== "own") {
      expect.soft(f.s.queuePaused).toBe("no_result");
      expect.soft(f.s.queued).toEqual([pending]);
    }
    expect(
      invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(shape === "own" ? 3 : 2);
  },
);

it.each([
  ["before-first-receipt", "text"],
  ["waiting", "text"],
  ["preparing", "text"],
  ["before-first-receipt", "tool"],
  ["waiting", "tool"],
  ["preparing", "tool"],
  ["waiting", "spanning"],
  ["preparing", "fresh"],
  ["waiting", "background"],
])(
  "attributes results at the ordered offer while %s (%s)",
  async (phase, shape) => {
    const f = setup();
    const { key } = f.s;
    await threads.send(key, [{ type: "text", text: "First" }]);
    f.reply();
    const next = [{ type: "text" as const, text: "Second" }];
    const last = [{ type: "text" as const, text: "Third" }];
    f.s.queued.push(next, last);
    const normal = invoke.getMockImplementation()!;
    let accept!: () => void;
    invoke.mockImplementation((command: string, ...args: unknown[]) => {
      if (command !== "session_prompt") return normal(command, ...args);
      const owner = args[0] as PromptArgs;
      if (phase !== "before-first-receipt") offer(owner, phase);
      return new Promise((resolve) => {
        accept = () => {
          if (phase === "before-first-receipt") offer(owner, "waiting");
          offer(owner);
          resolve({ status: "accepted" });
        };
      });
    });
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    expect(f.s.promptAdmission?.phase).toBe(
      phase === "before-first-receipt" ? "preparing" : phase,
    );
    const priorNotices = f.submissions().length;
    if (shape === "text") f.reply();
    else if (shape === "background") reportBackground(f);
    else {
      startCommand(f);
      if (shape !== "spanning") commandResult(f, 0);
    }
    invoke.mockImplementation(normal);
    accept();
    await tick();
    if (shape === "spanning")
      f.event({
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "command",
          status: "completed",
          content: [{ type: "diff", path: "earlier.txt", newText: "Earlier" }],
        },
      });
    if (shape === "fresh")
      f.event({
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "new",
          kind: "read",
          status: "completed",
        },
      });
    if (shape === "background") f.reply();
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    const ended = f.s.items.filter((i) => i.kind === "settled").at(-1);
    if (shape === "fresh") {
      const own = f.s.items.find(
        (i) => i.kind === "tool" && i.call.toolCallId === "new",
      );
      expect.soft(ended?.artifactToolItemIds).toEqual([own?.id]);
    } else {
      expect
        .soft(f.s.queuePaused)
        .toBe(shape === "background" ? "stopped" : "no_result");
      expect.soft(f.s.queued).toEqual([last]);
      expect.soft(ended).toMatchObject({
        artifactToolItemIds: [],
        artifactCount: 0,
        diffCount: 0,
      });
      expect.soft(f.submissions()).toHaveLength(priorNotices);
      if (shape === "background") {
        expect.soft(draftQueues.read(key)?.outcomeUnknown).toBe(true);
        expect.soft(threads.canContinueQueue(f.s)).toBe(false);
      } else
        expect.soft(observedArchiveEnding(f.s, new WeakSet())).toBeUndefined();
    }
    if (shape !== "text")
      expect
        .soft(
          f.s.items.filter(
            (i) => i.kind === "tool" && i.call.toolCallId === "command",
          ),
        )
        .toMatchObject([{ call: { status: "completed" } }]);
    expect(
      invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(shape === "fresh" ? 3 : 2);
  },
);

it.each(["progress-only", "accepted-first", "wrong-receipt", "body-first"])(
  "counts the first reply only after this connection's stream offer (%s)",
  async (order) => {
    const f = setup();
    const normal = invoke.getMockImplementation()!;
    let accept!: () => void;
    let owner!: PromptArgs;
    invoke.mockImplementation((command: string, ...args: unknown[]) => {
      if (command !== "session_prompt") return normal(command, ...args);
      owner = args[0] as PromptArgs;
      if (order !== "body-first") progress(owner);
      return new Promise((resolve) => {
        accept = () => resolve({ status: "accepted" });
      });
    });
    const send = threads.send(f.s.key, [{ type: "text", text: "First" }]);
    await tick();
    const next = [{ type: "text" as const, text: "Next" }];
    f.s.queued.push(next);
    invoke.mockImplementation(normal);
    if (order === "accepted-first") {
      accept();
      await send;
    }
    const marker = (id: number) =>
      f.event({
        kind: "promptOffered",
        sessionId: f.s.nativeSessionId,
        connectionId: f.s.connectionId,
        promptReceiptId: id,
      });
    if (order === "wrong-receipt") marker(receipt(owner) + 1);
    if (order === "body-first") marker(receipt(owner));
    f.reply();
    if (order !== "body-first") marker(receipt(owner));
    if (order !== "accepted-first") {
      accept();
      await send;
    }
    await tick();
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    const valid = order === "body-first";
    expect
      .soft(f.s.items.filter((i) => i.kind === "settled").at(-1))
      .toMatchObject({ replyReceived: valid });
    if (!valid) {
      expect.soft(f.s.queuePaused).toBe("no_result");
      expect.soft(f.s.queued).toEqual([next]);
    }
    expect(
      invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(valid ? 2 : 1);
  },
);

it.each(["progress-first", "body-first", "foreign", "repeated"])(
  "admits replies against the ordered offer on this session (%s)",
  async (order) => {
    const f = setup();
    const marker = (id: number, connectionId = f.s.connectionId) =>
      f.event({
        kind: "promptOffered",
        connectionId,
        sessionId: f.s.nativeSessionId,
        promptReceiptId: id,
      });
    const { key } = f.s;
    await threads.send(key, [{ type: "text", text: "One" }]);
    const first = receipt(
      invoke.mock.calls.find(([name]) => name === "session_prompt")![1],
    );
    f.reply();
    const last = [{ type: "text" as const, text: "Third" }];
    f.s.queued.push([{ type: "text", text: "Second" }], last);
    const normal = invoke.getMockImplementation()!;
    let accept!: () => void;
    let owner!: PromptArgs;
    invoke.mockImplementation((command: string, ...args: unknown[]) => {
      if (command !== "session_prompt") return normal(command, ...args);
      owner = args[0] as PromptArgs;
      if (order === "progress-first") progress(owner);
      return new Promise((resolve) => {
        accept = () => {
          progress(owner);
          resolve({ status: "accepted" });
        };
      });
    });
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    const second = receipt(owner);
    expect(second).toBeGreaterThan(first);
    if (order === "foreign") marker(second, "foreign");
    if (order === "repeated") marker(first);
    if (order === "body-first") marker(second);
    f.reply();
    if (order !== "body-first") marker(second);
    invoke.mockImplementation(normal);
    accept();
    await tick();
    f.event({ kind: "turnEnd", stopReason: "end_turn" });
    await tick();
    const valid = order === "body-first";
    const lastResult = f.s.items.filter((i) => i.kind === "settled").at(-1);
    expect.soft(lastResult).toMatchObject({ replyReceived: valid });
    if (!valid) {
      expect.soft(f.s.queuePaused).toBe("no_result");
      expect.soft(f.s.queued).toEqual([last]);
    }
    expect(
      invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(valid ? 3 : 2);
  },
);

it.each([false, true])(
  "separates buffered text from the first live answer after reopening (reply %s)",
  async (answered) => {
    const normal = invoke.getMockImplementation()!;
    let channel!: { onmessage(value: unknown): void };
    const nativeSessionId = "reopened-" + ++serial;
    invoke.mockImplementation(async (name, args) => {
      if (name === "agent_work_get") return { cwd: args.cwd };
      if (name === "session_open") {
        channel = args.channel;
        const result = {
          cwd: args.cwd,
          nativeSessionId: args.nativeSessionId,
          connectionId: "cold-" + serial,
          resumed: true,
          service: null,
          configOptions: [],
          configCheck: {
            status: "ready",
            issues: [],
            current: { choices: [] },
          },
        };
        emitOpeningHeader(args, result);
        channel.onmessage({
          sessionId: args.nativeSessionId,
          update: {
            sessionUpdate: "user_message_chunk",
            content: { type: "text", text: "Previous question" },
          },
        });
        channel.onmessage({
          kind: "session_history_complete",
          openToken: args.openToken,
        });
        return result;
      }
      if (name === "session_prompt") {
        progress(args);
        return { status: "accepted" };
      }
      return normal(name, args);
    });
    const s = await threads.open({
      agentId: "fixture",
      cwd: "/controlled",
      nativeSessionId,
    });
    expect(s.nativeSessionId).toBe(nativeSessionId);
    await threads.send(s.key, [{ type: "text", text: "Continue" }]);
    const args = invoke.mock.calls.find(
      ([name]) => name === "session_prompt",
    )![1];
    const reply = (text: string) =>
      channel.onmessage({
        sessionId: args.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text },
        },
      });
    reply("Buffered");
    channel.onmessage(promptOfferEvent(args, receipt(args)));
    if (answered) reply("Live answer");
    channel.onmessage({
      kind: "turnEnd",
      promptReceiptId: receipt(args),
      stopReason: "end_turn",
    });
    await tick();
    expect(s.items.filter((i) => i.kind === "settled").at(-1)).toMatchObject({
      replyReceived: answered,
    });
    expect(
      s.items.filter((i) => i.kind === "agent").map((i) => i.text),
    ).toEqual(answered ? ["Live answer"] : []);
  },
);

it("keeps v1 optional message IDs usable on the live channel", async () => {
  const f = setup();
  await threads.send(f.s.key, [{ type: "text", text: "Reply" }]);
  f.event({
    sessionId: f.s.nativeSessionId,
    update: {
      sessionUpdate: "agent_message_chunk",
      messageId: null,
      content: { type: "text", text: "New content" },
    },
  });
  expect(promptProgress(f.s)).toBe(STRINGS.compute.processing);
  f.event({ kind: "turnEnd", stopReason: "end_turn" });
  expect(f.s.items.at(-1)).toMatchObject({
    kind: "settled",
    replyReceived: true,
  });
});

it("persists only uncertainty after a background launch, then opens the original ID without replaying input", async () => {
  const storage = new Map<string, unknown>();
  const normal = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (name, args) => {
    if (name === "settings_set") {
      storage.set(args.key, structuredClone(args.value));
      return;
    }
    if (name === "settings_get")
      return structuredClone(storage.get(args.key) ?? null);
    if (name === "agent_work_get") return { cwd: args.cwd };
    if (name === "session_open") {
      const result = {
        cwd: args.cwd,
        nativeSessionId: args.nativeSessionId,
        connectionId: "resumed",
        resumed: true,
        service: null,
        configOptions: [],
        configCheck: { status: "ready", issues: [], current: { choices: [] } },
      };
      emitOpeningHeader(args, result);
      args.channel.onmessage({
        sessionId: args.nativeSessionId,
        update: {
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text: "Read from history" },
        },
      });
      args.channel.onmessage({
        kind: "session_history_complete",
        openToken: args.openToken,
      });
      return result;
    }
    return normal(name, args);
  });
  vi.mocked(draftPersistence.flush).mockRestore();
  await draftPersistence.load();
  const f = setup(true);
  const { key, agentId, cwd, nativeSessionId } = f.s;
  await threads.send(key, [{ type: "text", text: "Original command request" }]);
  backgroundLaunch(f);
  f.event({ kind: "turnEnd", stopReason: "cancelled" });
  await draftPersistence.flush();
  const saved = storage.get("unsentWork.v1");
  expect(saved).toMatchObject({
    queues: {
      [key]: { blocks: [], uncertainIndex: null, outcomeUnknown: true },
    },
  });
  expect(JSON.stringify(saved)).not.toContain("Original command request");
  vi.resetModules();
  const nextDrafts = await import("./drafts");
  await nextDrafts.draftPersistence.load();
  const next = (await import("./sessions")).threads;
  expect(next.thread(key)).toBeUndefined();
  expect(next.archiveBlockReason(key)).toBe("unconfirmed");
  expect(
    next.archiveBlockReason(conversationKey(agentId, cwd, "other")),
  ).toBeNull();
  const reopened = await next.open({ agentId, cwd, nativeSessionId });
  expect(reopened).toMatchObject({
    key,
    historicalOutcomeUnknown: true,
    historicalOutcomeRestored: "idle",
    queued: [],
    running: false,
  });
  expect(reopened.items.filter((item) => item.kind === "user")).toMatchObject([
    { text: "Read from history" },
  ]);
  next.acknowledgeHistoricalOutcome(reopened);
  await nextDrafts.draftPersistence.flush();
  expect(nextDrafts.draftQueues.read(key)).toBeNull();
  expect(
    invoke.mock.calls.filter(([name]) => name === "session_prompt"),
  ).toHaveLength(1);
});

it("keeps a queued message when a visible answer lacks the selected service receipt", async () => {
  const f = setup();
  await threads.send(f.s.key, [{ type: "text", text: "First" }]);
  f.reply();
  const pending = [{ type: "text" as const, text: "Next" }];
  f.s.queued.push(pending);
  f.event({ kind: "turnEnd", stopReason: "end_turn", resultUnconfirmed: true });
  await tick();
  expect(f.s.queuePaused).toBe("uncertain");
  expect(f.s.queued).toEqual([pending]);
  expect(showUnknownOutcome(f.s)).toBe(true);
  expect(draftQueues.read(f.s.key)?.outcomeUnknown).toBe(true);
  expect(f.submissions()).toHaveLength(0);
  expect(
    invoke.mock.calls.filter(([command]) => command === "session_prompt"),
  ).toHaveLength(1);
});
