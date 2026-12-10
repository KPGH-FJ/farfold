import {
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

function chatFixture(
  history: ("partial" | "complete")[],
  resolveCwd: (cwd: string) => Promise<string> = async (cwd) => cwd,
) {
  const settings = new Map<string, unknown>();
  const prompts: unknown[] = [];
  const loads: string[] = [];
  const openingArgs: { cwd: string; expectedSessionKey?: string }[] = [];
  let receive: (event: unknown) => void = () => {};
  h.invoke.mockImplementation(async (command, args) => {
    switch (command) {
      case "settings_get":
        return structuredClone(settings.get(args.key) ?? null);
      case "settings_set":
        settings.set(args.key, structuredClone(args.value));
        return;
      case "agent_work_get":
        return { cwd: await resolveCwd(args.cwd) };
      case "session_open": {
        const resolved = await resolveCwd(args.cwd);
        openingArgs.push({
          cwd: resolved,
          expectedSessionKey: args.expectedSessionKey,
        });
        if (
          args.expectedSessionKey &&
          args.expectedSessionKey !==
            conversationKey(args.agentId, resolved, args.nativeSessionId)
        )
          throw "AGENT_OPEN_SAVED_WORK_LOCATION_CHANGED";
        const mode = history[loads.length];
        const result = {
          cwd: resolved,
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
  return {
    loads,
    openingArgs,
    prompts,
    receive: (event: unknown) => receive(event),
  };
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

it.each(["draft", "queue", "outcome", "none", "warm-queue"] as const)(
  "keeps %s at its original key when a renamed directory is reachable through the old name",
  async (savedWork) => {
    const parent = await realpath(
      await mkdtemp(join(tmpdir(), "farfold-history-location-")),
    );
    const original = join(parent, "original");
    const renamed = join(parent, "renamed");
    await mkdir(original);
    const historyInput = { ...input, cwd: original };
    const originalKey = conversationKey(
      input.agentId,
      original,
      nativeSessionId,
    );
    const alternateKey = conversationKey(
      input.agentId,
      renamed,
      nativeSessionId,
    );
    const fixture = chatFixture(["complete", "complete"], realpath);
    const { threads } = await import("./sessions");
    const { composerDrafts, draftPersistence, draftQueues } =
      await import("./drafts");
    const { ERROR_STRINGS } = await import("./error_strings");
    const queue = [blocks("Unknown old request"), blocks("Second in order")];
    try {
      await draftPersistence.load();
      if (savedWork === "draft")
        composerDrafts.update(`session:${originalKey}`, (draft) => ({
          ...draft,
          text: "Original unsent text",
          attachments: [
            {
              id: "note",
              kind: "file",
              name: "note.txt",
              uri: "file:///owned-history/note.txt",
            },
          ],
        }));
      if (savedWork === "queue" || savedWork === "warm-queue")
        draftQueues.write(originalKey, queue, 0, true);
      if (savedWork === "outcome")
        draftQueues.write(originalKey, [], null, true);
      await draftPersistence.flush();
      if (savedWork === "warm-queue")
        await threads.open({
          ...historyInput,
          nativeSessionId: "other-visible-thread",
        });
      await rename(original, renamed);
      await symlink(
        renamed,
        original,
        process.platform === "win32" ? "junction" : "dir",
      );

      if (savedWork === "none") {
        const thread = await threads.open(historyInput);
        expect(thread.key).toBe(alternateKey);
        expect(thread.items).toContainEqual(
          expect.objectContaining({ text: "Original answer" }),
        );
        expect(fixture.openingArgs).toEqual([
          { cwd: renamed, expectedSessionKey: undefined },
        ]);
      } else {
        await expect(threads.open(historyInput)).rejects.toBeTruthy();
        const held = threads.thread(originalKey);
        expect(held?.openError).toBe(ERROR_STRINGS.savedWorkLocationChanged);
        expect(threads.thread(alternateKey)).toBeUndefined();
        expect(fixture.loads).toEqual(
          savedWork === "warm-queue" ? ["other-visible-thread"] : [],
        );
        if (savedWork === "draft") {
          expect(composerDrafts.read(`session:${held?.key}`)).toMatchObject({
            text: "Original unsent text",
            attachments: [expect.objectContaining({ id: "note" })],
          });
        }
        if (savedWork === "queue" || savedWork === "warm-queue") {
          expect(held?.queued).toEqual(queue);
          expect(held?.uncertainPrompt).toBe(held?.queued[0]);
          expect(held?.queuePaused).toBe("uncertain");
        }
        if (savedWork === "outcome")
          expect(held?.historicalOutcomeUnknown).toBe(true);

        await unlink(original);
        await rename(renamed, original);
        const restored = await threads.reconnect(originalKey);
        expect(restored?.key).toBe(originalKey);
        expect(restored?.items).toContainEqual(
          expect.objectContaining({ text: "Original answer" }),
        );
        expect(fixture.openingArgs.at(-1)).toEqual({
          cwd: original,
          expectedSessionKey: originalKey,
        });
        expect(threads.thread(alternateKey)).toBeUndefined();
      }
      expect(fixture.prompts).toEqual([]);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  },
);

it.each([
  "explicit reconnect",
  "visible new conversation from the library",
] as const)(
  "preserves a draft typed after %s starts reopening",
  async (route) => {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "farfold-visible-reconnect-location-")),
    );
    const cwd = join(root, "original");
    const renamed = join(root, "renamed");
    await mkdir(cwd);
    const original = { ...input, cwd };
    const originalKey = conversationKey(input.agentId, cwd, nativeSessionId);
    const alternateKey = conversationKey(
      input.agentId,
      renamed,
      nativeSessionId,
    );
    let markDispatched!: () => void;
    let releaseOpen!: () => void;
    const dispatched = new Promise<void>((resolve) => {
      markDispatched = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseOpen = resolve;
    });
    let hold = false;
    const fixture = chatFixture(["complete", "complete"], async (requested) => {
      if (hold) {
        hold = false;
        markDispatched();
        await released;
      }
      return realpath(requested);
    });
    const { threads } = await import("./sessions");
    const { composerDrafts, draftPersistence } = await import("./drafts");
    const { ERROR_STRINGS } = await import("./error_strings");
    try {
      await draftPersistence.load();
      const visible = await threads.open(original);
      expect(visible.key).toBe(originalKey);
      expect(visible.connectionId).toBeTruthy();
      // After the first accepted request a live conversation may never have
      // been reloaded from history, while the editor and exact owner exist.
      if (route === "visible new conversation from the library")
        visible.resumed = false;
      fixture.receive({ kind: "connectionLost" });
      expect(visible.connectionLost).toBe(true);
      await rename(cwd, renamed);
      await symlink(
        renamed,
        cwd,
        process.platform === "win32" ? "junction" : "dir",
      );
      hold = true;
      const reconnect =
        route === "explicit reconnect"
          ? threads.reconnect(originalKey)
          : threads.open(original).catch(() => undefined);
      await dispatched;
      composerDrafts.update(`session:${originalKey}`, (draft) => ({
        ...draft,
        text: "Typed only after warm reconnect dispatched",
      }));
      await draftPersistence.flush();
      releaseOpen();
      await reconnect;

      expect(threads.thread(originalKey)?.openError).toBe(
        ERROR_STRINGS.savedWorkLocationChanged,
      );
      expect(threads.thread(alternateKey)).toBeUndefined();
      expect(composerDrafts.read(`session:${originalKey}`).text).toBe(
        "Typed only after warm reconnect dispatched",
      );
      expect(fixture.loads).toEqual([nativeSessionId]);
      expect(fixture.prompts).toEqual([]);
    } finally {
      releaseOpen();
      await rm(root, { recursive: true, force: true });
    }
  },
);
