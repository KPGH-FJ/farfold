import { beforeEach, expect, it, vi } from "vitest";
import type { ThreadState, IndexRow } from "./session_types";

type ListedRow = Partial<IndexRow> & { configurationUnavailable?: true };

const ipc = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: ipc.invoke,
}));

async function openDraft(
  existingTitle = false,
  admission: "accepted" | "unknown" | "lost" = "accepted",
) {
  const { emitOpeningHeader } = await import("./session_open_test_fixture");
  const { threads } = await import("./sessions");
  const { draftPersistence } = await import("./drafts");
  const { acceptedSessionIndex } = await import("./accepted_session_index");
  const agentId = "first-index-save",
    cwd = "/index-fixture",
    nativeSessionId = "original";
  const data = new Map<string, unknown>();
  let writeFails = true;
  let suppliedReceipt: ListedRow | null = null;
  let row: ListedRow | null = null;
  let wire: { channel: { onmessage: (message: unknown) => void } };
  ipc.invoke.mockImplementation(async (command, args) => {
    if (command === "settings_get") return data.get(args.key) ?? null;
    if (command === "settings_set") {
      data.set(args.key, args.value);
      return;
    }
    if (command === "session_index_list") return row ? [row] : [];
    if (command === "session_open") {
      wire = args;
      const result = {
        cwd,
        nativeSessionId,
        connectionId: "original-connection",
        resumed: false,
        service: null,
        configOptions: [],
        configCheck: { status: "ready", issues: [], current: { choices: [] } },
      };
      emitOpeningHeader(args, result);
      return result;
    }
    if (command === "session_prompt") {
      args.admissionChannel.onmessage({ receiptId: 71, phase: "offered" });
      if (admission === "lost")
        throw new Error("controlled admission reply lost");
      return { status: admission };
    }
    if (command === "session_touch") {
      if (suppliedReceipt) return suppliedReceipt;
      if (writeFails) throw new Error("controlled index write failure");
      row = {
        id: thread.key,
        agentId,
        cwd,
        nativeSessionId,
        title: args.title,
      };
      return row;
    }
    return null;
  });
  await draftPersistence.load();
  const thread: ThreadState = await threads.open({ agentId, cwd });
  if (existingTitle) thread.title = "Existing title";
  return {
    threads,
    thread,
    acceptedSessionIndex,
    fromWrite: (value: ListedRow | null) => {
      suppliedReceipt = value;
    },
    restoreWrites: () => {
      writeFails = false;
    },
    list: (value: ListedRow) => {
      row = value;
    },
    finish: (receiptId = 71) => {
      wire.channel.onmessage({
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Original reply" },
        },
      });
      wire.channel.onmessage({
        kind: "turnEnd",
        promptReceiptId: receiptId,
        stopReason: "end_turn",
      });
    },
  };
}

beforeEach(() => {
  vi.resetModules();
  ipc.invoke.mockReset();
});

it.each([false, true])(
  "keeps an accepted first send out of the queue while its original index write can be retried, existing title %s",
  async (existingTitle) => {
    const h = await openDraft(existingTitle);
    const { thread, threads, acceptedSessionIndex: saved } = h;
    expect(
      await threads.send(thread.key, [{ type: "text", text: "First message" }]),
    ).toEqual({ status: "accepted" });
    h.finish();
    await vi.waitFor(() => expect(saved.failed(thread.key)).toBe(true));
    expect(thread.identity).toBe("established");
    expect(thread.queued).toEqual([]);
    expect(thread.items).toContainEqual(
      expect.objectContaining({ kind: "settled", status: "done" }),
    );
    await expect(saved.flush()).rejects.toThrow("重试保存");
    h.restoreWrites();
    await Promise.all([saved.retry(thread.key), saved.flush()]);
    expect(saved.hasPending()).toBe(false);
    await vi.waitFor(() =>
      expect(threads.getSnapshot().index[0]).toMatchObject({
        id: thread.key,
        nativeSessionId: thread.nativeSessionId,
        title: existingTitle ? "Existing title" : "First message",
      }),
    );
    expect(
      ipc.invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
    ).toHaveLength(1);
  },
);

it("confirms only the same saved identity after a failed automatic title write", async () => {
  const h = await openDraft();
  const { thread, threads, acceptedSessionIndex: saved } = h;
  h.list({
    id: thread.key,
    agentId: thread.agentId,
    cwd: "/different",
    nativeSessionId: thread.nativeSessionId,
  });
  await threads.send(thread.key, [{ type: "text", text: "First message" }]);
  await vi.waitFor(() => expect(saved.failed(thread.key)).toBe(true));
  h.list({
    id: thread.key,
    agentId: thread.agentId,
    cwd: thread.cwd,
    nativeSessionId: thread.nativeSessionId,
    title: "User title",
  });
  await saved.retry(thread.key);
  expect(saved.hasPending()).toBe(false);
  expect(
    ipc.invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
  ).toHaveLength(1);
});

it("keeps the original save pending when a successful write receipt names the relocated directory", async () => {
  const h = await openDraft();
  const { thread, threads, acceptedSessionIndex: saved } = h;
  const moved = {
    id: "first-index-save:/relocated:one",
    agentId: thread.agentId,
    cwd: "/relocated",
    nativeSessionId: thread.nativeSessionId,
  };
  h.fromWrite(moved);
  h.list(moved);
  await threads.send(thread.key, [{ type: "text", text: "First message" }]);
  await vi.waitFor(() => expect(saved.failed(thread.key)).toBe(true));
  expect(ipc.invoke).toHaveBeenCalledWith(
    "session_touch",
    expect.objectContaining({
      cwd: thread.cwd,
      expectedSessionKey: thread.key,
    }),
  );
  await expect(saved.retry(thread.key)).rejects.toThrow("重试保存");
  expect(thread.queued).toEqual([]);
  h.fromWrite(null);
  h.restoreWrites();
  await saved.retry(thread.key);
  expect(saved.hasPending()).toBe(false);
  expect(
    ipc.invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
  ).toHaveLength(1);
});

it("keeps an accepted conversation protected when its own listed configuration cannot be read", async () => {
  const h = await openDraft();
  const { thread, threads, acceptedSessionIndex: saved } = h;
  const row = {
    id: thread.key,
    agentId: thread.agentId,
    cwd: thread.cwd,
    nativeSessionId: thread.nativeSessionId,
    title: "Original title",
  };
  h.list({ ...row, configurationUnavailable: true });
  await threads.send(thread.key, [{ type: "text", text: "First message" }]);
  await vi.waitFor(() => expect(saved.failed(thread.key)).toBe(true));
  await expect(saved.flush()).rejects.toThrow("重试保存");
  expect(thread.queued).toEqual([]);
  h.list(row);
  await saved.retry(thread.key);
  expect(saved.hasPending()).toBe(false);
  expect(
    ipc.invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
  ).toHaveLength(1);
});

it.each(["unknown", "lost"] as const)(
  "indexes a first message only after its own ending arrives following a %s admission reply",
  async (outcome) => {
    const h = await openDraft(false, outcome);
    const { thread, threads, acceptedSessionIndex: saved } = h;
    const first = [
      { type: "text" as const, text: "An independently ended first message" },
    ];
    expect(await threads.send(thread.key, first)).toEqual({
      status: "unknown",
    });
    expect(thread.uncertainPrompt).toBe(first);
    h.finish(72);
    expect(saved.hasPending()).toBe(false);
    expect(thread.uncertainPrompt).toBe(first);
    expect(
      ipc.invoke.mock.calls.filter(([cmd]) => cmd === "session_touch"),
    ).toHaveLength(0);
    h.finish();
    expect(thread.uncertainPrompt).toBeNull();
    expect(thread.queued).toEqual([]);
    await vi.waitFor(() => expect(saved.failed(thread.key)).toBe(true));
    h.restoreWrites();
    await saved.retry(thread.key);
    await vi.waitFor(() =>
      expect(threads.getSnapshot().index[0]).toMatchObject({
        id: thread.key,
        nativeSessionId: thread.nativeSessionId,
        title: first[0].text,
      }),
    );
    expect(
      ipc.invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
    ).toHaveLength(1);
  },
);

it("offers the original loaded conversation and retries only the selected unsaved index entry", async () => {
  const h = await openDraft();
  const { thread, threads, acceptedSessionIndex: saved } = h;
  await threads.send(thread.key, [{ type: "text", text: "First message" }]);
  h.finish();
  const other = {
    ...thread,
    key: "another-conversation",
    nativeSessionId: "other",
  };
  saved.save(other, async () => {});
  await vi.waitFor(() => expect(saved.failures()).toHaveLength(2));
  const original = saved
    .failures()
    .find((target) => target.key === thread.key)!;
  expect(saved.ownsView(original, thread)).toBe(true);
  expect(saved.ownsView(original, { ...thread })).toBe(false);
  expect(saved.ownsView(original, undefined)).toBe(false);
  thread.connectionLost = true;
  expect(saved.ownsView(original, thread)).toBe(false);
  thread.connectionLost = false;
  const previous = thread.connectionId;
  thread.connectionId = "replacement";
  expect(saved.ownsView(original, thread)).toBe(false);
  thread.connectionId = previous;
  h.restoreWrites();
  const offset = ipc.invoke.mock.calls.length;
  await Promise.all([saved.retry(thread.key), saved.retry(thread.key)]);
  expect(
    ipc.invoke.mock.calls
      .slice(offset)
      .filter(([cmd]) => cmd === "session_touch"),
  ).toEqual([
    [
      "session_touch",
      expect.objectContaining({ sessionId: thread.nativeSessionId }),
    ],
  ]);
  expect(saved.failures().map((target) => target.key)).toEqual([other.key]);
  expect(saved.ownsView(original, thread)).toBe(false);
  expect(
    ipc.invoke.mock.calls.filter(([cmd]) => cmd === "session_open"),
  ).toHaveLength(1);
  expect(
    ipc.invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
  ).toHaveLength(1);
});
