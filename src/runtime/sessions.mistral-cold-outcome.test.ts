import { expect, it, vi } from "vitest";
import { ERROR_STRINGS } from "./error_strings";
import { emitOpeningHeader } from "./session_open_test_fixture";
import type { PromptBlock } from "./session_types";

const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {
    onmessage = (_event: unknown) => {};
  },
}));

it("keeps the Vibe outcome protected after acknowledgement, restart and directory recovery", async () => {
  const target = {
    agentId: "registry:mistral-vibe",
    cwd: "/owned-vibe-work",
    nativeSessionId: "vibe-unknown-history",
  };
  const key = `${target.agentId}:${target.cwd}:${target.nativeSessionId}`;
  const draftKey = `session:${key}`;
  const originalQueue: PromptBlock[][] = [
    [{ type: "text", text: "Queued B" }],
    [{ type: "text", text: "Queued C" }],
  ];
  const settings = new Map<string, unknown>();
  const loads: string[] = [];
  const prompts: string[] = [];
  const blocked = "AGENT_OPEN_HISTORY_CONTINUATION_UNSAFE";
  const missing = "AGENT_WORK_DIRECTORY_UNAVAILABLE";
  let cwdAvailable = false;
  h.invoke.mockImplementation(async (command, args) => {
    if (command === "settings_get")
      return structuredClone(settings.get(args.key) ?? null);
    if (command === "settings_set") {
      settings.set(args.key, structuredClone(args.value));
      return;
    }
    if (command === "agent_work_get") {
      if (!cwdAvailable) throw missing;
      return { cwd: args.cwd };
    }
    if (command === "session_prompt") prompts.push(args.sessionId);
    if (command !== "session_open") return null;
    if (!cwdAvailable) throw missing;

    // Model the existing Rust renderer hint and persisted original-outcome guard.
    const saved = settings.get("unsentWork.v1") as
      | {
          queues?: Record<
            string,
            { outcomeUnknown?: boolean; uncertainIndex: number | null }
          >;
        }
      | undefined;
    const pending = saved?.queues?.[key];
    if (
      args.outcomeUnconfirmed ||
      pending?.outcomeUnknown ||
      pending?.uncertainIndex != null
    )
      throw blocked;

    loads.push(args.nativeSessionId);
    const result = {
      cwd: args.cwd,
      nativeSessionId: args.nativeSessionId,
      connectionId: "owned-vibe-fixture",
      resumed: true,
      configOptions: [],
      service: null,
    };
    emitOpeningHeader(args, result);
    args.channel.onmessage({
      update: {
        sessionUpdate: "user_message_chunk",
        content: { type: "text", text: "Original saved conversation" },
      },
    });
    args.channel.onmessage({
      kind: "session_history_complete",
      openToken: args.openToken,
    });
    return result;
  });

  const firstDrafts = await import("./drafts");
  const first = (await import("./sessions")).threads;
  await firstDrafts.draftPersistence.load();
  firstDrafts.draftQueues.write(key, originalQueue, null, true);
  firstDrafts.composerDrafts.update(draftKey, (draft) => ({
    ...draft,
    text: "Unsent draft",
    attachments: [
      {
        id: "owned-note",
        kind: "file",
        name: "note.txt",
        uri: "file:///owned-vibe-work/note.txt",
      },
    ],
  }));
  const originalDraft = firstDrafts.composerDrafts.read(draftKey);
  await firstDrafts.draftPersistence.flush();

  await expect(first.open(target)).rejects.toBe(missing);
  const failed = first.thread(key)!;
  expect(failed.historicalOutcomeUnknown).toBe(true);
  const oldAcknowledge = () => first.acknowledgeHistoricalOutcome(failed);
  oldAcknowledge();
  await firstDrafts.draftPersistence.flush();
  expect.soft(failed.historicalOutcomeNoticeAcknowledged).toBe(true);
  expect.soft(failed.historicalOutcomeUnknown).toBe(true);
  expect.soft(firstDrafts.draftQueues.read(key)).toEqual({
    blocks: originalQueue,
    uncertainIndex: null,
    outcomeUnknown: true,
  });
  expect(firstDrafts.composerDrafts.read(draftKey)).toEqual(originalDraft);

  vi.resetModules();
  const nextDrafts = await import("./drafts");
  const next = (await import("./sessions")).threads;
  await nextDrafts.draftPersistence.load();
  expect(next.thread(key)).toBeUndefined();
  await expect(next.open(target)).rejects.toBe(missing);
  const afterRestart = next.thread(key)!;
  oldAcknowledge();
  expect.soft(afterRestart.historicalOutcomeUnknown).toBe(true);
  expect(afterRestart.historicalOutcomeNoticeAcknowledged).toBeFalsy();

  cwdAvailable = true;
  await next.reconnect(key);
  const afterDirectoryRecovery = next.thread(key)!;
  expect
    .soft(afterDirectoryRecovery.openError)
    .toBe(ERROR_STRINGS.historyContinuationUnsafe);
  expect.soft(afterDirectoryRecovery.historicalOutcomeUnknown).toBe(true);
  expect(afterDirectoryRecovery.queued).toEqual(originalQueue);
  expect(afterDirectoryRecovery.queuePaused).toBe("stopped");
  expect(nextDrafts.composerDrafts.read(draftKey)).toMatchObject({
    text: originalDraft.text,
    attachments: [{ ...originalDraft.attachments[0], recovered: true }],
  });
  await next.continueQueue(key);
  await nextDrafts.draftPersistence.flush();
  expect.soft(nextDrafts.draftQueues.read(key)).toEqual({
    blocks: originalQueue,
    uncertainIndex: null,
    outcomeUnknown: true,
  });
  expect.soft(loads).toEqual([]);
  expect.soft(prompts).toEqual([]);
  expect(
    h.invoke.mock.calls
      .filter(([command]) => command === "session_open")
      .map(([, args]) => args.outcomeUnconfirmed),
  ).toEqual([true, true, true]);
});
