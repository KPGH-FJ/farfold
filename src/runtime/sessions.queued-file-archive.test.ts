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
  "unconfirmed",
  "superseded",
  "active tool",
  "tasks during save",
  "tasks and edit during save",
  "failure during save",
  "compaction during save",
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
    if (route !== "unconfirmed") await archiveActivity.finish(row.id);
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
    h.invoke.mockImplementation(async (name, args) => {
      if (
        name === "settings_set" &&
        checks === 2 &&
        !changedDuringSave &&
        args.value.activity[row.id]?.ended &&
        route.endsWith("during save")
      ) {
        if (route === "failure during save") {
          changedDuringSave = true;
          throw new Error("fixture write failed");
        }
        if (route === "tasks during save")
          interrupted = structuredClone(args.value);
        const target = {
          connectionId: s.connectionId,
          sessionId: s.nativeSessionId,
        };
        changedDuringSave = route.startsWith("tasks")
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
        if (checks === 2 && route !== "unknown") {
          if (route === "active tool") s.activeToolCallIds = ["active"];
          if (route === "unknown history") s.historicalOutcomeUnknown = true;
          if (route === "superseded") await archiveActivity.begin(row.id);
          throw { code: "unreadable" };
        }
      }
      if (name === "session_prompt") throw new Error("unconfirmed");
      return persist(name, args);
    });
    await threads.continueQueue(s.key);
    await archiveActivity.flush();
    expect(changedDuringSave).toBe(route.endsWith("during save"));
    expect(checks).toBe(route === "before" ? 1 : 2);
    expect(
      h.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(route === "unknown" ? 1 : 0);
    expect(s.queued).toEqual([head]);
    expect(archiveEligible(row, undefined, 7, now + 8 * day)).toBe(false);
    if (route === "unknown") {
      expect(s.uncertainPrompt).toBe(head);
      threads.abandonUncertainPrompt(row.id, head, false);
    } else {
      expect(s.uncertainPrompt).toBeNull();
      threads.dequeue(row.id, 0, head);
    }
    await archiveActivity.flush();
    expect(s.queued).toEqual([]);
    const eligible = route === "before" || route === "during";
    expect(archiveEligible(row, undefined, 7, now + 6 * day)).toBe(false);
    vi.resetModules();
    const cold = await load();
    expect(cold.drafts.draftQueues.read(row.id)?.blocks ?? []).toEqual([]);
    expect(cold.archiveActivity.get(row.id)?.ended).toBe(eligible);
    expect(cold.archiveEligible(row, undefined, 7, now + 8 * day)).toBe(
      eligible,
    );
    if (route === "tasks during save") {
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
