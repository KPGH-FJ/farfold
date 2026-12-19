import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));

const row = {
  id: "fixture:/project:previous",
  agentId: "fixture",
  cwd: "/project",
  nativeSessionId: "previous",
  title: "Previously completed",
  pinned: false,
  archived: false,
  createdAt: 1,
  updatedAt: 1,
  configOptions: null,
};
const day = 86_400_000;
const now = 20 * day;
let disk: unknown;
async function load() {
  const drafts = await import("./drafts");
  await drafts.draftPersistence.load();
  const { archiveActivity } = await import("./archive_activity");
  const { threads } = await import("./sessions");
  const { archiveEligible } = await import("./auto_archive");
  return { drafts, archiveActivity, threads, archiveEligible };
}
beforeEach(() => {
  vi.resetModules();
  vi.spyOn(Date, "now").mockReturnValue(now);
  disk = null;
  h.invoke.mockReset().mockImplementation(async (name: string, args) => {
    if (name === "settings_get") return structuredClone(disk);
    if (name === "settings_set") {
      expect(args.key).toBe("unsentWork.v1");
      disk = structuredClone(args.value);
    }
    return null;
  });
});
afterEach(() => vi.restoreAllMocks());

it.each([
  "before",
  "during",
  "after wait",
  "after wait without ending",
  "after wait with active work",
  "after wait failure during save",
  "after wait tasks during save",
  "after wait compaction during save",
  "after wait disconnect during save",
  "after wait disconnect with tasks during save",
  "after wait disconnect with compaction during save",
  "after wait late disconnect",
  "after wait on replaced connection",
  "unconfirmed",
  "superseded",
  "active tool",
  "tasks during save",
  "tasks and edit during save",
  "failure during save",
  "compaction during save",
  "tasks after save",
  "compaction after save",
  "running tasks after save",
  "running compaction after save",
  "unrelated tasks after save",
  "unrelated compaction after save",
  "foreign tasks after save",
  "foreign compaction after save",
  "finished tasks after save",
  "finished compaction after save",
  "unknown history",
  "unknown",
])(
  "retains only a confirmed prior ending after abandoning a queued link (%s)",
  async (route) => {
    const { drafts, threads, archiveActivity, archiveEligible } = await load();
    const s = threads.markOpenFailed(
      row.id,
      row.agentId,
      row.cwd,
      row.nativeSessionId,
      "fixture",
    );
    s.openError = null;
    s.connectionId = "first";
    s.configCheck = { status: "ready", issues: [], current: { choices: [] } };
    if (route !== "unconfirmed" && route !== "after wait without ending")
      await archiveActivity.finish(row.id);
    await archiveActivity.finish("other");
    const head = [
      { type: "text" as const, text: "Queued link" },
      {
        type: "resource_link" as const,
        name: "sample.txt",
        uri: "file:///project/sample.txt",
      },
    ];
    s.queued = [head];
    s.queuePaused = "stopped";
    const persist = h.invoke.getMockImplementation()!;
    let checks = 0;
    let changedDuringSave = false;
    let interrupted: unknown;
    const { receiveAsyncTasks } = await import("./async_tasks");
    const { receiveCompactionActivity } = await import("./compaction_activity");
    const waited = route.startsWith("after wait");
    const channel = threads as unknown as {
      applyChannelEvent(key: string, event: unknown): void;
    };
    const disconnect = () =>
      channel.applyChannelEvent(s.key, { kind: "connectionLost" });
    const lost = route.includes("disconnect");
    const lateDisconnect = route === "after wait late disconnect";
    h.invoke.mockImplementation(async (name, args) => {
      if (
        name === "settings_set" &&
        checks === 2 &&
        !changedDuringSave &&
        args.value.activity[row.id]?.ended &&
        route.endsWith("during save")
      ) {
        if (lost || route.endsWith("tasks during save"))
          interrupted = structuredClone(args.value);
        if (route === "after wait disconnect during save") {
          changedDuringSave = true;
          disconnect();
          return persist(name, args);
        }
        if (route.endsWith("failure during save")) {
          changedDuringSave = true;
          throw new Error("fixture write failed");
        }
        const target = {
          connectionId: s.connectionId,
          sessionId: s.nativeSessionId,
        };
        changedDuringSave = route.includes("tasks")
          ? receiveAsyncTasks(s, {
              ...target,
              kind: "asyncTasks",
              supported: true,
              overflow: true,
              tasks: [],
            })
          : receiveCompactionActivity(s, {
              ...target,
              kind: "compactionActivity",
              uncertain: true,
              compactionIds: [],
            });
        if (lost) disconnect();
        if (route === "tasks and edit during save") {
          const key = "session:" + row.id;
          drafts.composerDrafts.update(key, (d) => ({
            ...d,
            text: "Later edit",
          }));
          drafts.composerDrafts.clear(key);
        }
      }
      if (name === "draft_attachment_check") {
        checks++;
        if (route === "before") throw { code: "unreadable" };
        if (!waited && checks === 2 && route !== "unknown") {
          if (route === "active tool") s.activeToolCallIds = ["active"];
          if (route === "unknown history") s.historicalOutcomeUnknown = true;
          if (route === "superseded") await archiveActivity.begin(row.id);
          throw { code: "unreadable" };
        }
      }
      if (name === "session_prompt" && waited) {
        args.admissionChannel.onmessage({ receiptId: 5, phase: "waiting" });
        if (route === "after wait with active work")
          s.activeToolCallIds = ["active"];
        if (route === "after wait on replaced connection")
          s.connectionId = "next";
        return { status: "rejected", reason: "attachment_unavailable" };
      }
      if (name === "session_prompt") throw new Error("unconfirmed");
      return persist(name, args);
    });
    await threads.continueQueue(s.key);
    await archiveActivity.flush();
    if (lateDisconnect) {
      disconnect();
      await archiveActivity.flush();
    }
    expect(changedDuringSave).toBe(route.endsWith("during save"));
    expect(checks).toBe(route === "before" ? 1 : 2);
    expect(
      h.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(waited || route === "unknown" ? 1 : 0);
    expect(s.queued).toEqual([head]);
    expect(archiveEligible(row, undefined, 7, now + 8 * day)).toBe(false);
    const late = route.endsWith("after save");
    const unrelated = route.startsWith("unrelated");
    const foreign = route.startsWith("foreign") || unrelated;
    const finished = route.startsWith("finished");
    if (late) {
      expect(archiveActivity.get(row.id)?.ended).toBe(true);
      const target = {
        sessionId: unrelated ? "another" : s.nativeSessionId,
        connectionId: route.startsWith("foreign")
          ? "not-first"
          : s.connectionId,
      };
      const running = route.startsWith("running");
      const report = (active: boolean) =>
        channel.applyChannelEvent(
          s.key,
          route.includes("tasks")
            ? {
                ...target,
                kind: "asyncTasks",
                supported: true,
                overflow: !running && active,
                tasks:
                  running && active
                    ? [
                        {
                          asyncTaskId: "owned",
                          name: "Ongoing task",
                          taskType: "command",
                          toolCallId: null,
                          canStop: false,
                          state: "running",
                          stopRequest: "idle",
                        },
                      ]
                    : [],
              }
            : {
                ...target,
                kind: "compactionActivity",
                uncertain: !running && active,
                compactionIds: running && active ? ["active"] : [],
              },
        );
      report(true);
      expect((await import("./session_types")).hasActiveWork(s)).toBe(!foreign);
      if (finished) report(false);
      await archiveActivity.flush();
      // Until the user removes the link, keep the retry copy intact and
      // distinguish unknown background work from a possibly offered prompt.
      expect(drafts.draftQueues.read(row.id)).toMatchObject({
        blocks: [head],
        uncertainIndex: null,
      });
      expect(drafts.draftQueues.hasUnconfirmedOutcome(row.id)).toBe(
        !foreign && !finished,
      );
    }
    const beforeRemoval = disk;
    if (route === "unknown") {
      expect(s.uncertainPrompt).toBe(head);
      threads.abandonUncertainPrompt(row.id, head, false);
    } else {
      expect(s.uncertainPrompt).toBeNull();
      threads.dequeue(row.id, 0, head);
    }
    await archiveActivity.flush();
    expect(s.queued).toEqual([]);
    const eligible =
      route === "before" ||
      route === "during" ||
      route === "after wait" ||
      lateDisconnect ||
      foreign ||
      finished;
    if (late) {
      expect(archiveEligible(row, s, 7, now + 8 * day)).toBe(eligible);
      expect(archiveActivity.get("other")?.ended).toBe(true);
    }
    expect(archiveEligible(row, undefined, 7, now + 6 * day)).toBe(false);
    vi.resetModules();
    const cold = await load();
    expect(cold.drafts.draftQueues.read(row.id)?.blocks ?? []).toEqual([]);
    if (late) {
      expect(cold.drafts.draftQueues.hasUnconfirmedOutcome(row.id)).toBe(
        !eligible,
      );
      expect(cold.drafts.draftQueues.hasUnconfirmedOutcome("other")).toBe(
        false,
      );
    }
    expect(cold.archiveActivity.get(row.id)?.ended).toBe(eligible);
    expect(cold.archiveEligible(row, undefined, 7, now + 8 * day)).toBe(
      eligible,
    );
    if (lost) {
      const otherWork = route.includes("tasks") || route.includes("compaction");
      expect(s.connectionLost).toBe(true);
      expect(s.connectionOutcomeUnknown).toBe(otherWork);
      expect(s.queuePaused).toBe("unavailable");
      expect(cold.drafts.draftQueues.hasUnconfirmedOutcome(row.id)).toBe(
        otherWork,
      );
      disk = beforeRemoval;
      vi.resetModules();
      const restored = await load();
      expect(restored.drafts.draftQueues.read(row.id)).toMatchObject({
        blocks: [head],
        uncertainIndex: null,
      });
      const state = restored.threads.markOpenFailed(
        row.id,
        row.agentId,
        row.cwd,
        row.nativeSessionId,
        "fixture",
      );
      expect(state.uncertainPrompt).toBeNull();
      expect(state.historicalOutcomeUnknown).toBe(otherWork);
      expect(state.queuePaused).toBe("stopped");
      expect(restored.archiveEligible(row, undefined, 7, now + 8 * day)).toBe(
        false,
      );
    }
    if (route.endsWith("tasks during save") || (lost && !lateDisconnect)) {
      // A restart may see the saved attempt before the late activity
      // receipt has withdrawn the prior ending.
      expect(interrupted).toMatchObject({
        queues: { [row.id]: { uncertainIndex: 0 } },
      });
      disk = interrupted;
      vi.resetModules();
      const restarted = await load();
      const state = restarted.threads.markOpenFailed(
        row.id,
        row.agentId,
        row.cwd,
        row.nativeSessionId,
        "fixture",
      );
      expect(state.uncertainPrompt).toBe(state.queued[0]);
      restarted.threads.abandonUncertainPrompt(row.id, state.queued[0], false);
      await restarted.archiveActivity.flush();
      expect(state.queued).toEqual([]);
      expect(restarted.archiveActivity.get("other")?.ended).toBe(true);
      expect(restarted.archiveEligible(row, undefined, 7, now + 8 * day)).toBe(
        false,
      );
    }
  },
);
