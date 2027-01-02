import { emitPromptOffer } from "./session_open_test_fixture";
import { ERROR_STRINGS } from "./error_strings";
import { STRINGS } from "./strings";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
import { threads, type PromptBlock } from "./sessions";
import { composerDrafts, draftPersistence, draftQueues } from "./drafts";
import { archiveActivity } from "./archive_activity";
import {
  canReleaseEmptyQueuePause,
  captureQueueContinuation,
  pauseQueue,
} from "./queue";
import type { ThreadState } from "./session_types";
import { markRestoredQueueAttachments } from "./recovered_attachments";

const channel = threads as unknown as {
  applyChannelEvent(key: string, event: unknown): void;
};
const text = (value: string): PromptBlock[] => [{ type: "text", text: value }];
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
function offer(args: PromptArgs, phase = "offered") {
  args.admissionChannel.onmessage({ receiptId: receipt(args), phase });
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
function state() {
  const id = `outcome-${++serial}`;
  const s = threads.markOpenFailed(`a:/p:${id}`, "a", "/p", id, "fixture");
  s.openError = null;
  s.connectionId = `connection-${s.key}`;
  s.configCheck = { status: "ready", issues: [], current: { choices: [] } };
  return s;
}
function event(key: string, value: unknown) {
  channel.applyChannelEvent(
    key,
    ending(threads.thread(key)!.nativeSessionId, value),
  );
}
function reply(key: string) {
  event(key, {
    update: {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Reply" },
    },
  });
  event(key, { kind: "turnEnd", stopReason: "end_turn" });
}
beforeEach(() => {
  vi.spyOn(draftPersistence, "flush").mockResolvedValue();
  vi.spyOn(archiveActivity, "begin").mockResolvedValue();
  vi.spyOn(archiveActivity, "finish").mockResolvedValue();
  vi.spyOn(archiveActivity, "touch").mockResolvedValue();
  invoke.mockImplementation(async (command: string, args) => {
    if (command === "session_prompt") {
      offer(args);
      return { status: "accepted" };
    }
    return command === "settings_get" ? null : [];
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  invoke.mockReset();
});

it("pauses queued input after an empty ending and never records it as completed activity", async () => {
  const s = state();
  await threads.send(s.key, text("First"));
  await threads.send(s.key, text("Second"));
  event(s.key, { kind: "turnEnd", stopReason: "end_turn" });
  expect(s.queuePaused).toBe("no_result");
  expect(s.queued).toEqual([text("Second")]);
  expect(
    invoke.mock.calls.filter(([command]) => command === "session_prompt"),
  ).toHaveLength(1);
  expect(archiveActivity.finish).not.toHaveBeenCalled();
});

it("keeps an edited queue paused when Continue arrives during the previous reply", async () => {
  const s = state();
  await threads.send(s.key, text("Running request"));
  await threads.send(s.key, text("Queued input"));
  const edited = text("Explicitly edited queued input");
  threads.replaceQueued(s.key, threads.beginQueueEdit(s.key, 0), edited);
  expect(s.running).toBe(true);
  expect(s.queuePaused).toBe("stopped");

  await threads.continueQueue(s.key);
  const pauseWhileRunning = s.queuePaused;
  reply(s.key);
  await new Promise<void>((resolve) => setImmediate(resolve));

  const sent = () =>
    invoke.mock.calls
      .filter(([command]) => command === "session_prompt")
      .map(([, args]) => args.content);
  expect.soft(pauseWhileRunning).toBe("stopped");
  expect.soft(s.queuePaused).toBe("stopped");
  expect.soft(s.queued).toEqual([edited]);
  expect.soft(sent()).toEqual([text("Running request")]);

  await threads.continueQueue(s.key);
  expect(sent()).toEqual([text("Running request"), edited]);
  expect(s.queued).toEqual([]);
});

it.each<[string, Partial<ThreadState>]>([
  ["stopping", { stopping: true }],
  ["reconnecting", { reconnecting: true }],
  ["configuration error", { configError: "Configuration needs a check" }],
  ["pending approval", { browserReadRequestId: "approval" }],
])("does not clear the original pause during %s", async (_label, blocked) => {
  const s = state();
  const next = text("Queued before explicit continuation");
  Object.assign(s, { queuePaused: "failed", queued: [next] }, blocked);

  await threads.continueQueue(s.key);

  expect(s.queuePaused).toBe("failed");
  expect(s.queued).toEqual([next]);
  expect(
    invoke.mock.calls.some(([command]) => command === "session_prompt"),
  ).toBe(false);
});

it("keeps the queue paused while draft storage owns the input", async () => {
  const s = state();
  const next = text("Keep through the storage lock");
  s.queuePaused = "stopped";
  s.queued = [next];
  const unlock = draftPersistence.acquireInteractionLock();
  try {
    await threads.continueQueue(s.key);
    expect(s.queuePaused).toBe("stopped");
    expect(s.queued).toEqual([next]);
    expect(
      invoke.mock.calls.some(([command]) => command === "session_prompt"),
    ).toBe(false);
  } finally {
    unlock();
  }

  await threads.continueQueue(s.key);
  expect(
    invoke.mock.calls.filter(([command]) => command === "session_prompt"),
  ).toHaveLength(1);
  expect(s.queued).toEqual([]);
});

it.each(["replacement thread", "replacement queue head"])(
  "ignores a Continue rendered for a different %s",
  async (replacement) => {
    const old = state();
    const head = text("Previously rendered input");
    old.queuePaused = "stopped";
    old.queued = [head];
    const expected = captureQueueContinuation(old);
    const next = text("Replacement input");
    let current = old;
    if (replacement === "replacement thread") {
      current = { ...old, queued: [next] };
      const store = threads as unknown as { threads: Map<string, ThreadState> };
      store.threads.set(old.key, current);
    } else {
      old.queued = [next];
    }

    await threads.continueQueue(old.key, expected);

    expect(current.queuePaused).toBe("stopped");
    expect(current.queued).toEqual([next]);
    expect(
      invoke.mock.calls.some(([command]) => command === "session_prompt"),
    ).toBe(false);
  },
);

it("rejects a rendered Continue after a new writer pauses the same input for the same reason", async () => {
  const s = state();
  const head = text("Same paused input");
  s.queuePaused = "stopped";
  s.queued = [head];
  const expected = captureQueueContinuation(s);
  pauseQueue(s, "stopped");

  await threads.continueQueue(s.key, expected);

  expect(s.queuePaused).toBe("stopped");
  expect(s.queued).toEqual([head]);
  expect(
    invoke.mock.calls.some(([command]) => command === "session_prompt"),
  ).toBe(false);
});

it.each(["draft lock", "new pause with the same reason"])(
  "revokes Continue when preparation is interrupted by %s",
  async (interruption) => {
    const s = state();
    const head = text("Paused input under attachment preparation");
    s.queuePaused = "stopped";
    s.queued = [head];
    let finishSaving!: () => void;
    vi.mocked(draftPersistence.flush).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSaving = resolve;
        }),
    );

    const resume = threads.continueQueue(s.key, captureQueueContinuation(s));
    await vi.waitFor(() => expect(finishSaving).toBeDefined());
    expect.soft(s.queuePaused).toBe("stopped");
    if (interruption === "draft lock") {
      const unlock = draftPersistence.acquireInteractionLock();
      unlock();
    } else {
      await threads.cancel(s.key);
    }
    finishSaving();
    await resume;

    expect.soft(s.queuePaused).toBe("stopped");
    expect.soft(s.queued).toEqual([head]);
    const prompts = () =>
      invoke.mock.calls.filter(([command]) => command === "session_prompt");
    expect.soft(prompts()).toHaveLength(0);

    await threads.continueQueue(s.key, captureQueueContinuation(s));
    expect(prompts()).toHaveLength(1);
    expect(s.queued).toEqual([]);
  },
);

it.each([
  ["a held draft lock during preparation", true, true],
  ["a brief draft lock during preparation", true, false],
  ["a brief draft lock during the composer handoff", false, false],
] as const)(
  "keeps an established conversation's input paused after %s",
  async (_label, preparing, held) => {
    const s = state();
    const next = text("New input for the established conversation");
    const draftKey = `session:${s.key}`;
    s.identity = "established";
    composerDrafts.update(draftKey, () => ({
      text: "New input for the established conversation",
      attachments: [],
      sendPending: true,
    }));

    const save = vi.mocked(draftPersistence.flush);
    if (preparing) save.mockResolvedValueOnce();
    let finishSaving!: () => void;
    save.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSaving = resolve;
        }),
    );
    const send = threads.send(s.key, next, {
      key: draftKey,
      value: composerDrafts.read(draftKey),
    });
    await vi.waitFor(() => expect(finishSaving).toBeDefined());

    const unlock = draftPersistence.acquireInteractionLock();
    try {
      if (!held) unlock();
      finishSaving();
      await send;
    } finally {
      unlock();
    }

    const prompts = () =>
      invoke.mock.calls.filter(([command]) => command === "session_prompt");
    expect(prompts()).toHaveLength(0);
    expect(s.items).toEqual([]);
    expect(s.queuePaused).toBe("stopped");
    expect(s.queued).toEqual([next]);

    await threads.continueQueue(s.key, captureQueueContinuation(s));
    expect(prompts().map(([, args]) => args.content)).toEqual([next]);
    expect(s.queued).toEqual([]);
  },
);

it("pauses only the async stop's conversation until its task ends and the user continues", async () => {
  const stopped = state();
  const other = state();
  stopped.identity = other.identity = "established";
  const target = {
    asyncTaskId: "target",
    name: "Controlled task",
    taskType: "shell",
    toolCallId: "target-tool",
    canStop: true,
    state: "running",
    stopRequest: "idle",
  };
  const tasks = {
    kind: "asyncTasks",
    connectionId: stopped.connectionId,
    sessionId: stopped.nativeSessionId,
    supported: true,
    overflow: false,
    tasks: [target],
  };
  event(stopped.key, tasks);
  event(other.key, {
    ...tasks,
    connectionId: other.connectionId,
    sessionId: other.nativeSessionId,
  });
  const next = text("Wait for the original task");
  const later = text("Another message for the same conversation");
  const independent = text("Other conversation can still work");
  const prompts = () =>
    invoke.mock.calls
      .filter(([command]) => command === "session_prompt")
      .map(([, args]) => ({ id: args.sessionId, content: args.content }));
  const sibling = {
    ...target,
    asyncTaskId: "sibling",
    toolCallId: "sibling-tool",
    state: "completed",
  };
  let replyToStop!: (receipt: unknown) => void;
  invoke.mockImplementation(async (command: string, args) => {
    if (command === "session_stop_task")
      return new Promise((resolve) => {
        replyToStop = resolve;
      });
    if (command === "session_prompt") {
      offer(args);
      return { status: "accepted" };
    }
    return command === "settings_get" ? null : [];
  });
  stopped.queued = [next];
  const stopping = threads.stopTask(stopped.key, stopped.asyncTasks!.tasks[0]);
  await vi.waitFor(() => expect(replyToStop).toBeDefined());

  expect.soft(stopped.queuePaused).toBe("stopped");
  event(stopped.key, { ...tasks, tasks: [target, sibling] });
  expect.soft(threads.canContinueQueue(stopped)).toBe(false);
  await threads.continueQueue(stopped.key);
  expect.soft(prompts()).toEqual([]);
  replyToStop({
    connectionId: stopped.connectionId,
    sessionId: stopped.nativeSessionId,
    asyncTaskId: target.asyncTaskId,
    status: "accepted",
  });
  await stopping;
  expect(stopped.asyncTasks!.tasks[0]).toMatchObject({
    state: "running",
    stopRequest: "accepted",
  });
  event(stopped.key, { ...tasks, tasks: [target, sibling] });
  expect(threads.canContinueQueue(stopped)).toBe(false);
  await threads.continueQueue(stopped.key);
  expect(prompts()).toEqual([]);

  await threads.send(stopped.key, later);
  await threads.send(other.key, independent);
  expect
    .soft(prompts())
    .toEqual([{ id: other.nativeSessionId, content: independent }]);
  expect.soft(stopped.queued).toEqual([next, later]);
  expect.soft(other.queuePaused).toBeNull();
  event(stopped.key, {
    ...tasks,
    connectionId: "old",
    tasks: [{ ...target, state: "stopped" }],
  });
  expect.soft(threads.canContinueQueue(stopped)).toBe(false);

  event(stopped.key, { ...tasks, tasks: [{ ...target, state: "stopped" }] });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect.soft(stopped.queuePaused).toBe("stopped");
  expect.soft(prompts()).toHaveLength(1);
  await threads.continueQueue(stopped.key);
  expect(prompts().at(-1)).toEqual({
    id: stopped.nativeSessionId,
    content: next,
  });
  expect(stopped.queued).toEqual([later]);
});

it("keeps the exact prior pause when preparation fails before making an offer", async () => {
  const s = state();
  const head = text("Do not consume on a failed save");
  s.queuePaused = "no_result";
  s.queued = [head];
  vi.mocked(draftPersistence.flush).mockRejectedValueOnce(
    new Error("Save failed"),
  );

  await threads.continueQueue(s.key, captureQueueContinuation(s));

  expect(s.queuePaused).toBe("no_result");
  expect(s.queued).toEqual([head]);
  expect(
    invoke.mock.calls.some(([command]) => command === "session_prompt"),
  ).toBe(false);
});

it("admits only an explicit new message after a confirmed failure with an empty queue", async () => {
  const s = state();
  await threads.send(s.key, text("Failed request"));
  event(s.key, {
    kind: "turnEnd",
    stopReason: "end_turn",
    failure: { category: "service" },
  });
  expect(s).toMatchObject({
    running: false,
    connectionOutcomeUnknown: false,
    queuePaused: "failed",
    queued: [],
  });
  expect(s.items.at(-1)).toMatchObject({ kind: "settled", status: "failed" });
  const failedItems = [...s.items];
  const draftKey = `session:${s.key}`;
  composerDrafts.update(draftKey, () => ({
    text: "Keep later typing",
    attachments: [
      { id: "later", kind: "file", name: "Later", uri: "file:///later.txt" },
    ],
    sendPending: true,
  }));
  const draft = composerDrafts.read(draftKey);
  const generation = composerDrafts.generation(draftKey);
  const canStart = canReleaseEmptyQueuePause(s);
  expect(await threads.send(s.key, text("New request"))).toEqual({
    status: "accepted",
  });
  expect(canStart).toBe(true);
  const calls = invoke.mock.calls.filter(
    ([command]) => command === "session_prompt",
  );
  expect(calls.map(([, args]) => args.content)).toEqual([
    text("Failed request"),
    text("New request"),
  ]);
  expect(s.queuePaused).toBeNull();
  expect(s.queued).toEqual([]);
  expect(s.items.slice(0, failedItems.length)).toEqual(failedItems);
  expect(composerDrafts.read(draftKey)).toBe(draft);
  expect(composerDrafts.generation(draftKey)).toBe(generation);
});

it("keeps an active tool protected after failure and never automatically sends waiting new input", async () => {
  const s = state();
  await threads.send(s.key, text("Failed request"));
  event(s.key, {
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "tail",
      status: "in_progress",
    },
  });
  event(s.key, { kind: "toolActivity", toolCallIds: ["tail"] });
  event(s.key, {
    kind: "turnEnd",
    stopReason: "end_turn",
    failure: { category: "service" },
  });
  expect(s.activeToolCallIds).toEqual(["tail"]);
  expect(canReleaseEmptyQueuePause(s)).toBe(false);
  const next = text("New request");
  expect(await threads.send(s.key, next)).toEqual({ status: "queued" });
  event(s.key, { kind: "toolActivity", toolCallIds: [] });
  expect(s.queuePaused).toBe("failed");
  expect(s.queued).toEqual([next]);
  expect(
    invoke.mock.calls.filter(([command]) => command === "session_prompt"),
  ).toHaveLength(1);
});

const failureAdmissionGuards: [string, Partial<ThreadState>][] = [
  ["unknown execution", { connectionOutcomeUnknown: true }],
  ["uncertain request", { uncertainPrompt: text("Possibly dispatched") }],
  ["configuration in progress", { configuring: true }],
  ["configuration mismatch", { modelDrift: true }],
  [
    "unconfirmed permission",
    { permissionConfigId: "permission", permissionState: "unknown" },
  ],
  ["pending webpage approval", { browserReadRequestId: "approval" }],
  ["unconfirmed stop", { stopUnconfirmed: true }],
  ["connection lost", { connectionLost: true }],
  ["work disabled", { workEnabled: false }],
];
it.each(failureAdmissionGuards)(
  "keeps a failed empty queue paused with %s",
  async (_reason, guard) => {
    const s = state();
    s.queuePaused = "failed";
    Object.assign(s, guard);
    expect(canReleaseEmptyQueuePause(s)).toBe(false);
    const next = text("Keep new input");
    expect(await threads.send(s.key, next)).toEqual({ status: "queued" });
    expect(s.queuePaused).toBe("failed");
    expect(s.queued).toEqual([next]);
    expect(s).toMatchObject(guard);
    expect(invoke).not.toHaveBeenCalled();
  },
);

it("retains a failed configuration and its draft instead of admitting new input", async () => {
  const s = state();
  s.queuePaused = "failed";
  s.configError = "fixture";
  const key = `session:${s.key}`;
  composerDrafts.update(key, () => ({ text: "Keep draft", attachments: [] }));
  const draft = composerDrafts.read(key);
  expect(canReleaseEmptyQueuePause(s)).toBe(false);
  await expect(threads.send(s.key, text("New request"))).rejects.toThrow();
  expect(s.queuePaused).toBe("failed");
  expect(s.queued).toEqual([]);
  expect(s.configError).toBe("fixture");
  expect(composerDrafts.read(key)).toBe(draft);
  expect(invoke).not.toHaveBeenCalled();
});

it("retains existing failed input and appends new input without sending either", async () => {
  const s = state();
  const original = text("Never dispatched");
  s.queued = [original];
  s.queuePaused = "failed";
  const next = text("New request");
  expect(canReleaseEmptyQueuePause(s)).toBe(false);
  expect(await threads.send(s.key, next)).toEqual({ status: "queued" });
  expect(s.queuePaused).toBe("failed");
  expect(s.queued).toEqual([original, next]);
  expect(s.queued[0]).toBe(original);
  expect(invoke).not.toHaveBeenCalled();
});

it.each(["uncertain", "unavailable"] as const)(
  "does not release an empty %s pause for a new message",
  async (pause) => {
    const s = state();
    s.queuePaused = pause;
    expect(canReleaseEmptyQueuePause(s)).toBe(false);
    const next = text("New request");
    expect(await threads.send(s.key, next)).toEqual({ status: "queued" });
    expect(s.queuePaused).toBe(pause);
    expect(s.queued).toEqual([next]);
    expect(invoke).not.toHaveBeenCalled();
  },
);

it("keeps restored attachments awaiting review when new input follows a failure", async () => {
  const s = state();
  s.queuePaused = "failed";
  const next: PromptBlock[] = [
    ...text("Recovered image"),
    { type: "image", data: "aW1hZ2U=", mimeType: "image/png" },
  ];
  markRestoredQueueAttachments([next]);
  expect(canReleaseEmptyQueuePause(s, next)).toBe(false);
  expect(await threads.send(s.key, next)).toEqual({ status: "queued" });
  expect(s.queuePaused).toBe("failed");
  expect(s.queued).toEqual([next]);
  expect(invoke).not.toHaveBeenCalled();
});

it.each(["unknown", "lost-reply"])(
  "a real terminal channel receipt beats a late %s admission reply",
  async (kind) => {
    const s = state();
    invoke.mockImplementation(async (command: string, args) => {
      if (command !== "session_prompt")
        return command === "settings_get" ? null : [];
      offer(args);
      reply(s.key);
      if (kind === "lost-reply") throw new Error("IPC reply lost");
      return { status: "unknown" };
    });
    expect(await threads.send(s.key, text("First"))).toEqual({
      status: "accepted",
    });
    expect(s.queued).toEqual([]);
    expect(s.uncertainPrompt).toBeNull();
    expect(s.connectionOutcomeUnknown).toBe(false);
    expect(s.identity).toBe("established");
    expect(archiveActivity.finish).toHaveBeenCalledWith(s.key);
  },
);

it.each([
  { error: "internal error", failedWorkCloseAvailable: true },
  { error: "unrecognized failure", stopReason: "other" },
  { error: "unrecognized failure", stopReason: ["end_turn"] },
  { failure: { category: "unknown" } },
  { error: "AUTH_REQUIRED", reason: "认证" },
  { failure: { category: "service" }, reason: "服务" },
  { failure: { category: "limit" }, reason: "限制" },
  { failure: { category: "access" }, reason: "认证" },
])(
  "asks for verification on an unresolved owned failure %j",
  async ({ reason, ...failure }) => {
    const s = state();
    const key = "session:" + s.key;
    composerDrafts.update(key, () => ({
      text: "keep local draft",
      attachments: [],
    }));
    try {
      await threads.send(s.key, text("First"));
      await threads.send(s.key, text("Later"));
      const draft = composerDrafts.read(key);
      event(s.key, { kind: "turnEnd", ...failure });
      const end = s.items.find((item) => item.kind === "settled");
      expect(end?.status).toBe("failed");
      expect(end?.error).toMatch(/结果未知.*核对.*重复发送/);
      expect(end?.error).not.toMatch(
        /重试|internal error|unrecognized failure/,
      );
      if (reason) expect(end?.error).toContain(reason);
      expect(s.connectionOutcomeUnknown).toBe(true);
      expect(s.queued).toEqual([text("Later")]);
      expect(threads.canContinueQueue(s)).toBe(false);
      expect(composerDrafts.read(key)).toBe(draft);
      expect(
        invoke.mock.calls.filter(([command]) => command === "session_prompt"),
      ).toHaveLength(1);
    } finally {
      composerDrafts.clear(key);
    }
  },
);

it.each([
  { error: "internal error" },
  { failure: { category: "service" } },
  { error: "unknown", stopReason: ["end_turn"] },
])(
  "retains the exact unconfirmed original and later queue on a late error %j",
  async (failure) => {
    const s = state();
    invoke.mockImplementation(async (command: string, args) => {
      if (command !== "session_prompt") return null;
      offer(args);
      return { status: "unknown" };
    });
    const first: PromptBlock[] = [
      ...text("First"),
      {
        type: "resource_link",
        uri: "https://example.com/owned",
        name: "owned public link",
      },
    ];
    const later = text("Later");
    await threads.send(s.key, first);
    await threads.send(s.key, later);
    event(s.key, { kind: "turnEnd", ...failure });
    expect(s.connectionOutcomeUnknown).toBe(true);
    expect(s.uncertainPrompt).toBe(first);
    expect(s.queued).toEqual([first, later]);
    expect(threads.canContinueQueue(s)).toBe(false);
    expect(
      invoke.mock.calls.filter(([command]) => command === "session_prompt"),
    ).toHaveLength(1);
  },
);

it.each([
  [
    { stopReason: "end_turn", failure: { category: "service" } },
    STRINGS.repair.serviceFailed,
  ],
  [{ stopReason: "refusal" }, STRINGS.repair.rejected],
  [
    { error: "PROMPT_MODEL_SERVICE_CONNECTION_FAILED" },
    ERROR_STRINGS.modelServiceConnectionFailed,
  ],
])(
  "keeps the confirmed cause on the owned request %j",
  async (ending, message) => {
    const s = state();
    await threads.send(s.key, text("First"));
    event(s.key, { kind: "turnEnd", ...ending });
    expect(s.items.find((item) => item.kind === "settled")?.error).toBe(
      message,
    );
    expect(
      invoke.mock.calls.filter(([command]) => command === "session_prompt"),
    ).toHaveLength(1);
  },
);

it("discarding a hot unknown retry copy does not clear execution protection or consume another queued message", async () => {
  const s = state();
  invoke.mockImplementation(async (command: string, args) => {
    if (command === "session_prompt") {
      offer(args);
      return { status: "unknown" };
    }
    if (command === "session_prompt_cancel")
      return { receiptId: args.receiptId, outcome: "cancelRequested" };
    return null;
  });
  const first = text("Possibly dispatched");
  await threads.send(s.key, first);
  const later = text("Never dispatched");
  await threads.send(s.key, later);
  threads.abandonUncertainPrompt(s.key, first, false);
  expect(s.queued).toEqual([later]);
  expect(s.connectionOutcomeUnknown).toBe(true);
  await threads.continueQueue(s.key);
  expect(
    invoke.mock.calls.filter(([command]) => command === "session_prompt"),
  ).toHaveLength(1);
  await threads.cancel(s.key);
  const prompt = invoke.mock.calls.find(
    ([command]) => command === "session_prompt",
  )![1] as PromptArgs;
  expect(invoke).toHaveBeenCalledWith("session_prompt_cancel", {
    agentId: s.agentId,
    cwd: s.cwd,
    sessionId: s.nativeSessionId,
    connectionId: s.connectionId,
    promptToken: prompt.promptToken,
    receiptId: receipt(prompt),
  });
  expect(s.stopping).toBe(true);
  reply(s.key);
  expect(s.connectionOutcomeUnknown).toBe(false);
  expect(s.queued).toEqual([later]);
  expect(s.queuePaused).toBe("stopped");
});

it("cold restored unknown input can be kept with later typing and attachments, while all other messages stay paused", () => {
  const id = `cold-outcome-${++serial}`;
  const key = `a:/p:${id}`;
  const original: PromptBlock[] = [
    ...text("Original"),
    { type: "image", data: "aW1hZ2U=", mimeType: "image/png" },
    {
      type: "resource",
      resource: {
        uri: "file:///original.txt",
        mimeType: "text/plain",
        text: "File text",
      },
    },
  ];
  draftQueues.write(key, [original, text("Next")], 0);
  const s = threads.markOpenFailed(key, "a", "/p", id, "fixture");
  s.openError = null;
  composerDrafts.update(`session:${key}`, () => ({
    text: "Later typing",
    attachments: [
      { id: "later", kind: "file", name: "Later", uri: "file:///later.txt" },
    ],
  }));
  const restored = s.uncertainPrompt!;
  threads.abandonUncertainPrompt(key, restored, true);
  expect(composerDrafts.read(`session:${key}`)).toMatchObject({
    text: "Later typing\n\nOriginal",
    attachments: [
      { id: "later" },
      { kind: "image", data: "aW1hZ2U=" },
      { uri: "file:///original.txt", content: "File text" },
    ],
  });
  expect(s.queued).toEqual([text("Next")]);
  expect(s.queuePaused).toBe("stopped");
  expect(s.uncertainPrompt).toBeNull();
  expect(draftQueues.read(key)?.uncertainIndex).toBeNull();
  expect(
    invoke.mock.calls.some(([command]) => command === "session_prompt"),
  ).toBe(false);
});

it("rejects a stale or merely equal retry target and leaves the original content intact", () => {
  const s = state();
  const original = text("Same text");
  s.queued = [original, text("Same text")];
  s.uncertainPrompt = original;
  expect(() =>
    threads.abandonUncertainPrompt(s.key, structuredClone(original), true),
  ).toThrow();
  expect(s.queued).toHaveLength(2);
  s.uncertainPrompt = s.queued[1];
  expect(() =>
    threads.abandonUncertainPrompt(s.key, original, false),
  ).toThrow();
  expect(s.queued[0]).toBe(original);
  expect(composerDrafts.hasContent(`session:${s.key}`)).toBe(false);
});

it("does not dispatch if saving the beginning of activity fails", async () => {
  const s = state();
  vi.mocked(archiveActivity.begin).mockRejectedValueOnce(
    new Error("save failed"),
  );
  expect(await threads.send(s.key, text("Keep me"))).toEqual({
    status: "rejected",
    reason: "failed",
  });
  expect(
    invoke.mock.calls.some(([command]) => command === "session_prompt"),
  ).toBe(false);
  expect(s.queued).toEqual([text("Keep me")]);
});

it("waits for actual dispatch activity to be saved before sending", async () => {
  const s = state();
  const calls: string[] = [];
  vi.mocked(draftPersistence.flush).mockImplementation(async () => {
    calls.push("draft");
  });
  vi.mocked(archiveActivity.begin).mockImplementation(async () => {
    calls.push("begin");
  });
  invoke.mockImplementation(async (command: string) => {
    calls.push(command);
    return { status: "accepted" };
  });
  await threads.send(s.key, text("First"));
  expect(calls.indexOf("draft")).toBeLessThan(calls.indexOf("begin"));
  expect(calls.indexOf("begin")).toBeLessThan(calls.indexOf("session_prompt"));
});

it("records an actual stopped request only after the last live tool ends", () => {
  const s = state();
  s.running = true;
  event(s.key, {
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "tail",
      status: "in_progress",
    },
  });
  event(s.key, { kind: "toolActivity", toolCallIds: ["tail"] });
  event(s.key, { kind: "turnEnd", stopReason: "cancelled" });
  expect(archiveActivity.finish).not.toHaveBeenCalled();
  event(s.key, {
    update: {
      sessionUpdate: "tool_call_update",
      toolCallId: "tail",
      status: "completed",
    },
  });
  event(s.key, { kind: "toolActivity", toolCallIds: [] });
  expect(archiveActivity.finish).toHaveBeenCalledExactlyOnceWith(s.key);
});

it("never records historical tool replay or process disappearance as a verified ending", () => {
  const s = state();
  event(s.key, {
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "history",
      status: "completed",
    },
  });
  event(s.key, { kind: "toolActivity", toolCallIds: [] });
  expect(archiveActivity.finish).not.toHaveBeenCalled();
  s.running = true;
  event(s.key, {
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "lost",
      status: "in_progress",
    },
  });
  event(s.key, { kind: "toolActivity", toolCallIds: ["lost"] });
  event(s.key, { kind: "turnEnd", stopReason: "cancelled" });
  event(s.key, {
    kind: "toolActivity",
    toolCallIds: [],
    reason: "process_ended",
  });
  expect(s.connectionOutcomeUnknown).toBe(true);
  expect(archiveActivity.finish).not.toHaveBeenCalled();
});

it("keeps a manual restore unchanged when refreshing its activity cannot be saved", async () => {
  const s = state();
  vi.mocked(archiveActivity.touch).mockRejectedValueOnce(
    new Error("save failed"),
  );
  await expect(threads.setArchived(s.key, false)).rejects.toThrow();
  expect(
    invoke.mock.calls.some(([command]) => command === "session_meta_archive"),
  ).toBe(false);
});

it("pauses only the async stop's conversation until its task ends and the user continues", async () => {
  const stopped = state();
  const other = state();
  stopped.identity = other.identity = "established";
  const target = {
    asyncTaskId: "target",
    name: "Controlled task",
    taskType: "shell",
    toolCallId: "target-tool",
    canStop: true,
    state: "running",
    stopRequest: "idle",
  };
  const tasks = {
    kind: "asyncTasks",
    connectionId: stopped.connectionId,
    sessionId: stopped.nativeSessionId,
    supported: true,
    overflow: false,
    tasks: [target],
  };
  event(stopped.key, tasks);
  event(other.key, {
    ...tasks,
    connectionId: other.connectionId,
    sessionId: other.nativeSessionId,
  });
  const next = text("Wait for the original task");
  const later = text("Another message for the same conversation");
  const independent = text("Other conversation can still work");
  const prompts = () =>
    invoke.mock.calls
      .filter(([command]) => command === "session_prompt")
      .map(([, args]) => ({ id: args.sessionId, content: args.content }));
  const sibling = {
    ...target,
    asyncTaskId: "sibling",
    toolCallId: "sibling-tool",
    state: "completed",
  };
  let replyToStop!: (receipt: unknown) => void;
  invoke.mockImplementation(async (command: string, args) => {
    if (command === "session_stop_task")
      return new Promise((resolve) => {
        replyToStop = resolve;
      });
    if (command === "session_prompt") {
      offer(args);
      return { status: "accepted" };
    }
    return command === "settings_get" ? null : [];
  });
  stopped.queued = [next];
  const stopping = threads.stopTask(stopped.key, stopped.asyncTasks!.tasks[0]);
  await vi.waitFor(() => expect(replyToStop).toBeDefined());

  expect.soft(stopped.queuePaused).toBe("stopped");
  event(stopped.key, { ...tasks, tasks: [target, sibling] });
  expect.soft(threads.canContinueQueue(stopped)).toBe(false);
  await threads.continueQueue(stopped.key);
  expect.soft(prompts()).toEqual([]);
  replyToStop({
    connectionId: stopped.connectionId,
    sessionId: stopped.nativeSessionId,
    asyncTaskId: target.asyncTaskId,
    status: "accepted",
  });
  await stopping;
  expect(stopped.asyncTasks!.tasks[0]).toMatchObject({
    state: "running",
    stopRequest: "accepted",
  });
  event(stopped.key, { ...tasks, tasks: [target, sibling] });
  expect(threads.canContinueQueue(stopped)).toBe(false);
  await threads.continueQueue(stopped.key);
  expect(prompts()).toEqual([]);

  await threads.send(stopped.key, later);
  await threads.send(other.key, independent);
  expect
    .soft(prompts())
    .toEqual([{ id: other.nativeSessionId, content: independent }]);
  expect.soft(stopped.queued).toEqual([next, later]);
  expect.soft(other.queuePaused).toBeNull();
  event(stopped.key, {
    ...tasks,
    connectionId: "old",
    tasks: [{ ...target, state: "stopped" }],
  });
  expect.soft(threads.canContinueQueue(stopped)).toBe(false);

  event(stopped.key, { ...tasks, tasks: [{ ...target, state: "stopped" }] });
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect.soft(stopped.queuePaused).toBe("stopped");
  expect.soft(prompts()).toHaveLength(1);
  await threads.continueQueue(stopped.key);
  expect(prompts().at(-1)).toEqual({
    id: stopped.nativeSessionId,
    content: next,
  });
  expect(stopped.queued).toEqual([later]);
});

const localLink = {
  type: "resource_link" as const,
  name: "Selected",
  uri: "file:///selected.txt",
};

it.each(["input", "activity"])(
  "keeps both paused messages if a local link disappears saving %s before Continue",
  async (stage) => {
    const s = state();
    const head = [...text("First"), localLink];
    const tail = text("Second");
    s.queued = [head, tail];
    s.queuePaused = "stopped";
    const key = `session:${s.key}`;
    const draft = { text: "Unrelated input", attachments: [] };
    composerDrafts.update(key, () => draft);
    let readable = true;
    const save =
      stage === "input" ? draftPersistence.flush : archiveActivity.begin;
    vi.mocked(save).mockImplementationOnce(async () => {
      readable = false;
    });
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command, args) => {
      if (command === "draft_attachment_check" && !readable)
        throw { code: "unreadable" };
      return original(command, args);
    });
    const offers = () =>
      invoke.mock.calls.filter(([name]) => name === "session_prompt");
    await threads.continueQueue(s.key, captureQueueContinuation(s));
    expect(offers()).toHaveLength(0);
    expect(s).toMatchObject({
      queuePaused: "stopped",
      running: false,
      submitting: false,
      uncertainPrompt: null,
      queued: [head, tail],
    });
    expect(s.items.at(-1)).toMatchObject({ kind: "notice" });
    expect(draftQueues.read(s.key)?.uncertainIndex).toBeNull();
    expect(composerDrafts.read(key)).toEqual(draft);
    readable = true;
    await threads.continueQueue(s.key, captureQueueContinuation(s));
    expect(offers().map(([, args]) => args.content)).toEqual([head]);
    expect(s.queued).toEqual([tail]);
  },
);

it.each([true, false])(
  "preserves Stop when the last local link check finishes after saving (readable %s)",
  async (readable) => {
    const s = state();
    const head = [...text("Keep this"), localLink];
    const original = invoke.getMockImplementation()!;
    let stopped = false;
    invoke.mockImplementation(async (command, args) => {
      if (
        command === "draft_attachment_check" &&
        vi.mocked(archiveActivity.begin).mock.calls.length
      ) {
        await threads.cancel(s.key);
        stopped = true;
        if (!readable) throw { code: "unreadable" };
      }
      return original(command, args);
    });
    await threads.send(s.key, head);
    expect(stopped).toBe(true);
    expect(s).toMatchObject({
      queuePaused: "stopped",
      queued: [head],
      items: [],
      submitting: false,
    });
    expect(
      invoke.mock.calls.filter(([name]) =>
        ["session_prompt", "session_cancel", "session_prompt_cancel"].includes(
          name,
        ),
      ),
    ).toEqual([]);
  },
);

it.each(["checked", "unreadable", "save failed"] as const)(
  "does not replace a stop or rewrite the mixed queue after a late result (%s)",
  async (result) => {
    const s = state();
    const head: PromptBlock[] = [
      localLink,
      {
        type: "resource",
        resource: {
          uri: "file:///note.txt",
          mimeType: "text/plain",
          text: "Saved",
        },
      },
    ];
    const before = structuredClone(head);
    const original = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command, args) => {
      if (command === "draft_attachment_check" && args.embed) {
        if (result === "save failed") return "Saved";
        await threads.cancel(s.key);
        if (result === "unreadable") throw { code: "unreadable" };
        return "Changed before the stop";
      }
      return original(command, args);
    });
    if (result === "save failed")
      vi.mocked(draftPersistence.flush).mockImplementationOnce(async () => {
        await threads.cancel(s.key);
        throw new Error("Save interrupted");
      });
    await threads.send(s.key, head);
    expect(s).toMatchObject({
      queuePaused: "stopped",
      queued: [before],
      items: [],
      submitting: false,
    });
    expect(invoke.mock.calls.some(([name]) => name === "session_prompt")).toBe(
      false,
    );
  },
);

it("rejects a missing link before marking a completed conversation active", async () => {
  const s = state();
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command, args) => {
    if (command === "draft_attachment_check") throw { code: "unreadable" };
    return original(command, args);
  });
  s.queuePaused = "stopped";
  s.queued = [[localLink]];
  await threads.continueQueue(s.key, captureQueueContinuation(s));
  expect(archiveActivity.begin).not.toHaveBeenCalled();
  expect(s).toMatchObject({ queuePaused: "stopped", queued: [[localLink]] });
});

it.each(["text", "file", "leading", "trailing", "newline", "neither"] as const)(
  "keeps distinct restored drafts and warns only about matching input (%s)",
  (match) => {
    const id = `cold-overlap-${++serial}`;
    const key = `a:/p:${id}`;
    const uri = "file:///p/note.txt";
    const original: PromptBlock[] = [
      ...text("Original"),
      { type: "resource_link", name: "note.txt", uri },
    ];
    draftQueues.write(key, [original, text("Other")], 0, true);
    const s = threads.markOpenFailed(key, "a", "/p", id, "fixture");
    const body = {
      text: "Original",
      file: "Later",
      leading: " Original",
      trailing: "Original ",
      newline: "Original\n",
      neither: "Later",
    }[match];
    const prior = match === "file" ? uri : "file:///other/note.txt";
    composerDrafts.update(`session:${key}`, () => ({
      text: body,
      attachments: [
        { id: "retained", kind: "file", uri: prior, name: "note.txt" },
      ],
    }));
    threads.abandonUncertainPrompt(key, s.uncertainPrompt!, true);
    expect(composerDrafts.read(`session:${key}`)).toMatchObject({
      text: body + "\n\nOriginal",
      attachments: [
        { id: "retained", uri: prior },
        { uri, recovered: true },
      ],
    });
    expect(s.queued).toEqual([text("Other")]);
    expect(s.queuePaused).toBe("stopped");
    expect(invoke.mock.calls.some(([name]) => name === "session_prompt")).toBe(
      false,
    );
    expect(s.items.at(-1)).toMatchObject({
      kind: "notice",
      message:
        match === "neither"
          ? STRINGS.repair.uncertainKept
          : expect.stringContaining("重复"),
    });
  },
);
