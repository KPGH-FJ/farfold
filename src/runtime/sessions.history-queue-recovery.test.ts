import { beforeEach, expect, it, vi } from "vitest";
import { conversationKey } from "./conversation_key";
import { emitOpeningHeader } from "./session_open_test_fixture";
import type { PromptBlock } from "./session_types";

const nativeSessionId = "recover-original";
const input = {
  agentId: "registry:dirac",
  cwd: "/owned-history",
  nativeSessionId,
};
const key = `${input.agentId}:${input.cwd}:${nativeSessionId}`;
const draftKey = `session:${key}`;
const blocks = (text: string): PromptBlock[] => [{ type: "text", text }];
const h = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {
    onmessage = (_event: unknown) => {};
  },
}));

beforeEach(() => {
  vi.resetModules();
  h.invoke.mockReset();
});

function chatFixture(history: ("partial" | "complete")[]) {
  const settings = new Map<string, unknown>();
  const prompts: unknown[] = [];
  const loads: string[] = [];
  let receive: (event: unknown) => void = () => {};
  h.invoke.mockImplementation(async (command, args) => {
    switch (command) {
      case "settings_get":
        return structuredClone(settings.get(args.key) ?? null);
      case "settings_set":
        settings.set(args.key, structuredClone(args.value));
        return;
      case "agent_work_get":
        return { cwd: args.cwd };
      case "session_open": {
        const mode = history[loads.length];
        const result = {
          cwd: args.cwd,
          nativeSessionId: args.nativeSessionId,
          connectionId: `fixture-${loads.length}`,
          resumed: true,
          configOptions: [],
          service: null,
        };
        loads.push(args.nativeSessionId);
        receive = args.channel.onmessage;
        emitOpeningHeader(args, result);
        if (mode === "complete")
          receive({
            update: {
              sessionUpdate: "user_message_chunk",
              content: { type: "text", text: "Original question" },
            },
          });
        receive({
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Original answer" },
          },
        });
        receive({
          kind: "session_history_complete",
          openToken: args.openToken,
        });
        return result;
      }
      case "session_prompt":
        prompts.push(args.content);
        return { status: "accepted" };
      default:
        return null;
    }
  });
  return { loads, prompts, receive: (event: unknown) => receive(event) };
}

it("keeps the Dirac reply, draft attachment and ordered queue across partial reopen and completed retry", async () => {
  const fixture = chatFixture(["partial", "complete"]);
  const { threads } = await import("./sessions");
  const { composerDrafts, draftPersistence, draftQueues } =
    await import("./drafts");
  await draftPersistence.load();
  const queue = [blocks("Unknown A"), blocks("Pending B"), blocks("Pending C")];
  draftQueues.write(key, queue, 0, true);
  composerDrafts.update(draftKey, (draft) => ({
    ...draft,
    text: "Unsent original",
    attachments: [
      {
        id: "notes",
        kind: "file",
        name: "notes.txt",
        uri: "file:///owned-history/notes.txt",
      },
    ],
  }));
  const draft = composerDrafts.read(draftKey);
  await draftPersistence.flush();

  const partial = await threads.open(input);
  expect(partial.historyReplyOnly).toBe(true);
  expect(partial.items).toContainEqual(
    expect.objectContaining({ text: "Original answer" }),
  );
  fixture.receive({ kind: "turnEnd", stopReason: "cancelled" });
  expect(partial.uncertainPrompt).toBe(partial.queued[0]);
  expect(partial.queued).toEqual(queue);
  expect(threads.canContinueQueue(partial)).toBe(false);
  expect(
    await threads.send(key, blocks("Do not queue this"), {
      key: draftKey,
      value: draft,
    }),
  ).toMatchObject({ status: "rejected" });
  await threads.continueQueue(key);
  expect(composerDrafts.read(draftKey)).toEqual(draft);
  await draftPersistence.flush();
  expect(draftQueues.read(key)).toEqual({
    blocks: queue,
    uncertainIndex: 0,
    outcomeUnknown: true,
  });

  const complete = (await threads.reconnect(key))!;
  expect(complete).not.toBe(partial);
  expect(complete.historyReplyOnly).toBeFalsy();
  expect(complete.items).toContainEqual(
    expect.objectContaining({ text: "Original question" }),
  );
  expect(complete.queued).toEqual(queue);

  await expect(threads.open({ ...input, retryHistory: true })).resolves.toBe(
    complete,
  );
  expect(fixture.loads).toEqual([nativeSessionId, nativeSessionId]);
  expect(fixture.prompts).toEqual([]);
});

it("keeps a cold unknown request with parked work when an older readable exchange exists", async () => {
  const fixture = chatFixture(["complete"]);
  const { threads } = await import("./sessions");
  const { composerDrafts, draftPersistence, draftQueues } =
    await import("./drafts");
  await draftPersistence.load();
  const queue = [blocks("Pending B"), blocks("Pending C")];
  draftQueues.write(key, queue, null, true);
  composerDrafts.update(draftKey, (draft) => ({
    ...draft,
    text: "Unsent draft",
  }));
  const originalDraft = composerDrafts.read(draftKey);
  await draftPersistence.flush();

  const original = await threads.open(input);
  expect(original.historyReplyOnly).toBeFalsy();
  expect(original.uncertainPrompt).toBeNull();
  expect(original.items).toContainEqual(
    expect.objectContaining({
      text: "Original question",
    }),
  );
  expect(threads.canContinueQueue(original)).toBe(false);
  threads.acknowledgeHistoricalOutcome(original);
  expect(original.historicalOutcomeNoticeAcknowledged).toBe(true);
  expect(original.historicalOutcomeUnknown).toBe(true);
  expect(await threads.send(key, blocks("Do not add or send this"))).toEqual({
    status: "rejected",
    reason: "unavailable",
  });
  await threads.continueQueue(key);
  await draftPersistence.flush();

  expect(fixture.prompts).toEqual([]);
  expect(composerDrafts.read(draftKey)).toEqual(originalDraft);
  expect(draftQueues.read(key)).toEqual({
    blocks: queue,
    uncertainIndex: null,
    outcomeUnknown: true,
  });
});

it("continues the saved queue only while the confirmed pause and first item still belong to the current view", async () => {
  const fixture = chatFixture(["complete"]);
  const { threads } = await import("./sessions");
  const { draftPersistence, draftQueues } = await import("./drafts");
  const { archiveActivity } = await import("./archive_activity");
  const { captureQueueContinuation, pauseQueue } = await import("./queue");
  await draftPersistence.load();
  const queue = [blocks("First in order"), blocks("Second in order")];
  draftQueues.write(key, queue, null);
  const state = await threads.open(input);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const begin = vi.spyOn(archiveActivity, "begin").mockReturnValueOnce(held);

  const staleContinue = threads.continueQueue(
    key,
    captureQueueContinuation(state),
  );
  await vi.waitFor(() => expect(begin).toHaveBeenCalledOnce());
  pauseQueue(state, "work_disabled");
  release();
  await staleContinue;
  expect(fixture.prompts).toEqual([]);
  expect(state.queued).toEqual(queue);
  expect(state.queuePaused).toBe("work_disabled");

  pauseQueue(state, "stopped");
  await threads.continueQueue(key, captureQueueContinuation(state));
  expect(fixture.prompts).toEqual([blocks("First in order")]);
  expect(state.queued).toEqual([blocks("Second in order")]);
  await draftPersistence.flush();
});

it("leaves a draft in the composer when the same view loses trusted history during a save", async () => {
  const fixture = chatFixture(["complete"]);
  const { threads } = await import("./sessions");
  const { composerDrafts, draftPersistence, draftQueues } =
    await import("./drafts");
  const { HistoryReadFailure, retainRecoveryFailure } =
    await import("./session_recovery");
  await draftPersistence.load();
  const state = await threads.open(input);
  composerDrafts.update(draftKey, (previous) => ({
    ...previous,
    text: "Keep the original draft",
  }));
  const draft = composerDrafts.read(draftKey);
  await draftPersistence.flush();

  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(draftPersistence, "flush").mockReturnValueOnce(held);
  const send = threads.send(key, blocks(draft.text), {
    key: draftKey,
    value: draft,
  });
  const rejected = expect(send).rejects.toThrow();
  retainRecoveryFailure(state, new HistoryReadFailure("incomplete", key));
  release();
  await rejected;

  await draftPersistence.flush();
  expect(composerDrafts.read(draftKey)).toEqual(draft);
  expect(state.queued).toEqual([]);
  expect(draftQueues.read(key)).toBeNull();
  expect(fixture.prompts).toEqual([]);
});

it("keeps separate views and drafts when two original conversations used to share a joined key", async () => {
  const fixture = chatFixture(["complete", "complete"]);
  const { threads } = await import("./sessions");
  const { composerDrafts, draftPersistence, draftQueues } =
    await import("./drafts");
  await draftPersistence.load();
  const leftKey = conversationKey(input.agentId, "/work:a", "b");
  draftQueues.write(leftKey, [blocks("Left queue")], null);
  composerDrafts.update(`session:${leftKey}`, (draft) => ({
    ...draft,
    text: "Left draft",
  }));
  const left = await threads.open({
    ...input,
    cwd: "/work:a",
    nativeSessionId: "b",
  });
  expect(left.key).toBe(leftKey);

  const right = await threads.open({
    ...input,
    cwd: "/work",
    nativeSessionId: "a:b",
  });
  expect(right).not.toBe(left);
  expect(right.key).not.toBe(left.key);
  expect(composerDrafts.hasContent(`session:${right.key}`)).toBe(false);
  expect(draftQueues.read(right.key)).toBeNull();
  expect(composerDrafts.read(`session:${left.key}`).text).toBe("Left draft");
  expect(draftQueues.read(left.key)?.blocks).toEqual([blocks("Left queue")]);
  expect(fixture.loads).toEqual(["b", "a:b"]);
  expect(fixture.prompts).toEqual([]);
});
