import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  preparedRemoval,
  removalArchive,
  removalRecovery,
} from "./worktree_remove.test-fixtures";
const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  cursor: 0,
  slots: [] as { deps?: unknown[]; cleanup?: () => void }[],
  effects: [] as (() => void)[],
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("./sessions", () => ({ threads: { pauseQueuesForExit: vi.fn() } }));
vi.mock("./setup_storage", () => ({
  setupStorage: { flush: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const slot = (h.slots[h.cursor++] ??= {});
    if (!slot.deps || deps.some((v, i) => !Object.is(v, slot.deps?.[i]))) {
      slot.deps = deps;
      h.effects.push(() => {
        slot.cleanup?.();
        slot.cleanup = effect() || undefined;
      });
    }
  },
}));
const running = {
  ...preparedRemoval,
  state: "running",
  removalPhase: "verifyingRecovery",
};
const list = {
  locations: [],
  materials: [],
  archives: [removalArchive],
  recoveries: [removalRecovery],
  operation: running,
};
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  h.slots = [];
  h.effects = [];
  h.invoke.mockReset().mockImplementation(async (command) => {
    if (command === "worktree_list") return list;
    if (command === "settings_get") return null;
    if (command === "worktree_status") return running;
    throw Error(command);
  });
});
afterEach(() => {
  h.slots.forEach((slot) => slot.cleanup?.());
  vi.useRealTimers();
});
async function mount() {
  const { worktrees, useWorktrees } = await import("./worktrees");
  await worktrees.load();
  const render = () => {
    h.cursor = 0;
    useWorktrees();
    h.effects.splice(0).forEach((effect) => effect());
  };
  render();
  for (let i = 0; i < 12; i++) await Promise.resolve();
  render();
  return { worktrees, render };
}
it.each([true, false])(
  "does not retire a held canonical list through an automatic status poll (React render=%s), then resumes after receipt",
  async (rerender) => {
    const { worktrees: w, render } = await mount();
    let finish!: (v: unknown) => void;
    let holding = true;
    h.invoke.mockImplementation(async (command) => {
      if (command === "worktree_list")
        return holding
          ? new Promise((resolve) => {
              finish = resolve;
            })
          : list;
      if (command === "worktree_status") return running;
      throw Error(command);
    });
    const read = w.load();
    for (let i = 0; i < 8; i++) await Promise.resolve();
    const joined = w.load();
    if (rerender) render();
    const reads = h.invoke.mock.calls.filter(
      ([c]) => c === "worktree_list",
    ).length;
    await vi.advanceTimersByTimeAsync(1650);
    expect(
      h.invoke.mock.calls.filter(([c]) => c === "worktree_status"),
    ).toHaveLength(0);
    expect(
      h.invoke.mock.calls.filter(([c]) => c === "worktree_list"),
    ).toHaveLength(reads);
    expect(w.snapshot().maintenanceLocked).toBe(true);
    holding = false;
    finish(list);
    await Promise.all([read, joined]);
    expect(w.snapshot().error).toBeNull();
    expect(w.snapshot().recoveries[0].availability).toBe("verified");
    render();
    await vi.advanceTimersByTimeAsync(1050);
    expect(
      h.invoke.mock.calls.filter(([c]) => c === "worktree_status"),
    ).toHaveLength(1);
    expect(
      h.invoke.mock.calls.some(([c]) =>
        ["worktree_start", "worktree_remove_confirm"].includes(c),
      ),
    ).toBe(false);
  },
);

it("keeps explicit create confirmation available without automatic status replacing the receipt", async () => {
  h.invoke.mockImplementation(async (command) => {
    if (command === "worktree_list") return { ...list, operation: null };
    if (command === "settings_get") return null;
    throw Error(command);
  });
  const { worktrees: w, render } = await mount();
  const owner = {};
  const branch = {
    kind: "existing" as const,
    ref: "refs/heads/example",
    expectedOid: "a".repeat(40),
  };
  h.invoke.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        setTimeout(() => reject({ code: "unknown" }), 15_000);
      }),
  );
  const submitted = w.create(
    {
      inspectionId: "inspection",
      parentPath: "/repo",
      directoryName: "new",
      branch,
    },
    () => true,
    owner,
  );
  branch.ref = "refs/heads/switched";
  await vi.advanceTimersByTimeAsync(15_000);
  await submitted;
  const operationId = w.snapshot().operationId!;
  h.invoke.mockResolvedValueOnce({
    kind: "operation",
    action: "create",
    state: "prepared",
    operationId,
    settled: false,
    maintenanceActive: false,
    cancelRequested: false,
    targetPath: "/repo/new",
  });
  await w.checkCreation(operationId, owner);
  const review = w.snapshot().createReview;
  expect(review?.branch).toMatchObject({ ref: "refs/heads/example" });
  render();
  h.invoke.mockClear();
  await vi.advanceTimersByTimeAsync(2100);
  expect(h.invoke).not.toHaveBeenCalled();
  expect(w.snapshot().createReview).toBe(review);

  // A lost start is different. Once a manual read returns prepared, observe
  // the same operation without offering a second start or dispatching one.
  h.invoke.mockRejectedValueOnce({ code: "unknown" });
  await w.continueCreation(owner, review!);
  expect(w.snapshot().uncertain).toBe(true);
  h.invoke.mockResolvedValueOnce(review!.receipt);
  await w.checkCreation(operationId, owner);
  expect(w.snapshot().createReview).toBeUndefined();
  render();
  h.invoke.mockResolvedValueOnce(review!.receipt);
  await vi.advanceTimersByTimeAsync(1050);
  expect(h.invoke.mock.calls).toEqual([
    ["worktree_start", { operationId }],
    ["worktree_status", { operationId }],
    ["worktree_status", { operationId }],
  ]);
});

it.each(["cancelled", "unknown"])(
  "observes an acknowledged creation stop until %s, even if the prepare wait expires",
  async (terminal) => {
    h.invoke.mockImplementation(async (command) => {
      if (command === "worktree_list") return { ...list, operation: null };
      if (command === "settings_get") return null;
      throw Error(command);
    });
    const { worktrees: w, render } = await mount();
    h.invoke.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          setTimeout(() => reject({ code: "unknown" }), 11_500);
        }),
    );
    const pending = w.create(
      {
        inspectionId: "inspection",
        parentPath: "/repo",
        directoryName: "new",
        branch: {
          kind: "existing",
          ref: "refs/heads/stage",
          expectedOid: "b".repeat(40),
        },
      },
      () => true,
      {},
    );
    await vi.advanceTimersByTimeAsync(10_000);
    const operationId = w.snapshot().operationId!;
    const stopping = {
      kind: "operation",
      action: "create",
      operationId,
      state: "cancelling",
      settled: false,
      maintenanceActive: false,
      cancelRequested: true,
    };
    expect(w.snapshot().uncertain).toBe(true);
    h.invoke
      .mockClear()
      .mockResolvedValueOnce(stopping)
      .mockResolvedValueOnce(stopping)
      .mockResolvedValueOnce({ ...stopping, state: terminal, settled: true });
    await w.cancel(operationId);
    render();
    await vi.advanceTimersByTimeAsync(1000);
    render();
    expect(w.snapshot().operation).toMatchObject(stopping);
    await vi.advanceTimersByTimeAsync(1000);
    await pending;
    render();
    expect(w.snapshot().operation).toMatchObject({
      operationId,
      state: terminal,
      settled: true,
      cancelRequested: true,
    });
    await w.cancel(operationId);
    await vi.advanceTimersByTimeAsync(3100);
    expect(w.snapshot().createReview).toBeUndefined();
    expect(h.invoke.mock.calls).toEqual([
      ["worktree_cancel", { operationId }],
      ["worktree_status", { operationId }],
      ["worktree_status", { operationId }],
    ]);
  },
);

it.each(["no check", "early check", "lost cancellation"])(
  "does not poll a prepared creation past the automatic start deadline (%s)",
  async (mode) => {
    h.invoke.mockImplementation(async (command) => {
      if (command === "worktree_list") return { ...list, operation: null };
      if (command === "settings_get") return null;
      throw Error(command);
    });
    const { worktrees: w, render } = await mount();
    const owner = {};
    const prepared = (operationId: string) => ({
      kind: "operation",
      action: "create",
      state: "prepared",
      operationId,
      settled: false,
      maintenanceActive: false,
      cancelRequested: false,
      targetPath: "/repo/new",
    });
    h.invoke.mockImplementationOnce(
      (_command, { operationId }) =>
        new Promise((resolve) => {
          setTimeout(() => resolve(prepared(operationId)), 12_000);
        }),
    );
    const submit = w.create(
      {
        inspectionId: "inspection",
        parentPath: "/repo",
        directoryName: "new",
        branch: {
          kind: "existing",
          ref: "refs/heads/stage",
          expectedOid: "b".repeat(40),
        },
      },
      () => true,
      owner,
    );
    await vi.advanceTimersByTimeAsync(10_000);
    render();
    expect(w.snapshot().uncertain).toBe(true);
    const id = w.snapshot().operationId!;
    if (mode === "lost cancellation") {
      h.invoke.mockRejectedValueOnce({ code: "unknown" });
      await w.cancel(id);
      expect(w.snapshot().uncertain).toBe(true);
    }
    if (mode !== "no check") {
      await vi.advanceTimersByTimeAsync(1500);
      h.invoke.mockResolvedValueOnce(prepared(id));
      await w.checkCreation(id, owner);
      render();
    }
    await vi.advanceTimersByTimeAsync(mode === "no check" ? 2000 : 500);
    await submit;
    render();
    expect(w.snapshot().operation).toMatchObject(prepared(id));
    expect(w.snapshot().createReview).toBeUndefined();
    expect(
      h.invoke.mock.calls.filter(([c]) => c === "worktree_cancel"),
    ).toHaveLength(mode === "lost cancellation" ? 1 : 0);
    expect(h.invoke.mock.calls.some(([c]) => c === "worktree_start")).toBe(
      false,
    );
    h.invoke.mockClear();
    await vi.advanceTimersByTimeAsync(3100);
    expect(h.invoke).not.toHaveBeenCalled();
    h.invoke.mockResolvedValueOnce(prepared(id));
    await w.checkCreation(id, owner);
    expect(h.invoke.mock.calls).toEqual([
      ["worktree_status", { operationId: id }],
    ]);
    if (mode === "lost cancellation")
      expect(w.snapshot().createReview).toBeUndefined();
    else expect(w.snapshot().createReview?.receipt).toMatchObject(prepared(id));
  },
);
