import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  cursor: 0,
  slots: [] as { value: unknown }[],
  held: false,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("../runtime/sessions", () => ({
  threads: { pauseQueuesForExit: vi.fn() },
}));
vi.mock("../runtime/setup_storage", () => ({
  setupStorage: { flush: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("../runtime/draft_storage", () => ({
  useDraftSaveStatus: () => ({ interactionLocked: h.held }),
  draftPersistence: {
    snapshot: () => ({ interactionLocked: h.held }),
    acquireInteractionLock: () => {
      h.held = true;
      return () => {
        h.held = false;
      };
    },
    flush: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useId: () => "worktree-repository-description",
  useRef: (current: unknown) =>
    (h.slots[h.cursor++] ??= { value: { current } }).value,
  useState: (initial: unknown) => {
    const slot = (h.slots[h.cursor++] ??= { value: initial });
    return [
      slot.value,
      (next: unknown) => {
        slot.value = typeof next === "function" ? next(slot.value) : next;
      },
    ];
  },
  useEffect: () => {},
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
const { WORKTREE_STRINGS: S } = await import("../runtime/worktree_strings");
const id = "original-operation";
function operation(settled = false) {
  return {
    kind: "operation",
    operationId: id,
    action: "archive",
    state: "unknown",
    settled,
    cancelRequested: false,
    maintenanceActive: !settled,
    originalPath: "/owned/tree",
    retainedPath: "/owned/retained/tree",
  };
}
const catalogue = (value: unknown) => ({
  locations: [],
  materials: [],
  archives: [],
  recoveries: [],
  operation: value,
});
type Element = ReactElement<Record<string, unknown>>;
function nodes(value: ReactNode): Element[] {
  const out: Element[] = [];
  Children.forEach(value, (child) => {
    if (isValidElement<Record<string, unknown>>(child))
      out.push(child, ...nodes(child.props.children as ReactNode));
  });
  return out;
}
async function setup(value: unknown, locations: unknown[] = []) {
  h.invoke.mockImplementation(async (command) => {
    if (command === "worktree_list") return { ...catalogue(value), locations };
    // Model the real IPC admission reply when both ORIGINAL Work closures
    // still own their slots. This is not a native-thread execution test.
    if (command === "worktree_recheck") throw { code: "busy" };
    if (command === "worktree_status") return value;
    if (command === "worktree_cancel") throw { code: "unknown" };
    throw Error(command);
  });
  const { worktrees } = await import("../runtime/worktrees");
  const { WorktreeDialog } = await import("./WorktreeDialog");
  await worktrees.load();
  const button = (label: string) => {
    h.cursor = 0;
    const view = WorktreeDialog({ cwd: null, target: null, onClose: vi.fn() });
    const result = nodes(view).find(
      (item) => item.type === "button" && item.props.children === label,
    );
    expect(result).toBeDefined();
    return result!;
  };
  const click = async (label: string) => {
    const found = button(label);
    expect(found.props.disabled).toBe(false);
    (found.props.onClick as () => void)();
    for (let n = 0; n < 24; n++) await Promise.resolve();
  };
  return { worktrees, button, click };
}
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  h.cursor = 0;
  h.slots = [];
  h.held = false;
  h.invoke.mockReset();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});
it("uses the reserved status route for the original unsettled owner while Work is saturated", async () => {
  const { worktrees: w, click } = await setup(operation());
  await click(S.check);
  expect(h.invoke.mock.calls).toContainEqual([
    "worktree_status",
    { operationId: id },
  ]);
  expect(h.invoke.mock.calls.some(([c]) => c === "worktree_recheck")).toBe(
    false,
  );
  expect(w.snapshot()).toMatchObject({
    operationId: id,
    operation: { state: "unknown", settled: false },
    uncertain: true,
    maintenanceLocked: true,
    working: false,
  });
  await expect(w.create(input, () => true)).rejects.toThrow();
});
it("keeps manual observation reachable after an unknown cancellation without replaying it", async () => {
  const { worktrees: w, click, button } = await setup(operation());
  await click(S.recycleCancelRequest);
  expect(w.snapshot().uncertain).toBe(true);
  await click(S.check);
  expect(h.invoke.mock.calls.filter(([c]) => c === "worktree_cancel")).toEqual([
    ["worktree_cancel", { operationId: id }],
  ]);
  expect(h.invoke.mock.calls.filter(([c]) => c === "worktree_status")).toEqual([
    ["worktree_status", { operationId: id }],
  ]);
  expect(button(S.recycleCancelRequest).props.disabled).toBe(false);
  expect(w.snapshot().maintenanceLocked).toBe(true);
});
it("observes an unknown operation ID through status without treating it as no work", async () => {
  const { worktrees: w, click } = await setup(operation());
  const unknown = { kind: "unknownOperation", operationId: id };
  h.invoke.mockImplementation(async (command) => {
    if (command === "worktree_status") return unknown;
    throw { code: "busy" };
  });
  await w.status();
  h.invoke.mockClear();
  await click(S.check);
  expect(h.invoke.mock.calls).toEqual([
    ["worktree_status", { operationId: id }],
  ]);
  expect(w.snapshot()).toMatchObject({
    operation: unknown,
    uncertain: true,
    maintenanceLocked: true,
  });
});
it("keeps a settled unknown on the actual recheck route and never promotes a status receipt", async () => {
  const { worktrees: w, click } = await setup(operation(true));
  h.invoke.mockImplementation(async (command) => {
    if (command === "worktree_recheck") return operation(true);
    throw Error(command);
  });
  await click(S.check);
  expect(h.invoke.mock.calls.filter(([c]) => c === "worktree_recheck")).toEqual(
    [["worktree_recheck", { operationId: id }]],
  );
  expect(h.invoke.mock.calls.some(([c]) => c === "worktree_status")).toBe(
    false,
  );
  expect(w.snapshot()).toMatchObject({
    uncertain: true,
    operation: { state: "unknown", settled: true },
    locations: [],
    archives: [],
  });
});
it("only observes a cold prepared owner and never starts it or releases maintenance", async () => {
  const prepared = { ...operation(), state: "prepared" };
  const { worktrees: w, click } = await setup(prepared);
  await click(S.check);
  expect(h.invoke.mock.calls).toEqual([
    ["worktree_list"],
    ["worktree_status", { operationId: id }],
  ]);
  expect(w.snapshot().operation).toEqual(prepared);
  expect(w.snapshot().maintenanceLocked).toBe(true);
  await expect(w.create(input, () => true)).rejects.toThrow();
});
it("uses the latest same-ID settled receipt to choose a real recheck", async () => {
  const { worktrees: w, button } = await setup(operation());
  const oldCheck = button(S.check).props.onClick as () => void;
  h.invoke.mockImplementation(async (command) => {
    if (command === "worktree_status" || command === "worktree_recheck")
      return operation(true);
    throw Error(command);
  });
  await w.status();
  h.invoke.mockClear();
  oldCheck();
  for (let n = 0; n < 24; n++) await Promise.resolve();
  expect(h.invoke.mock.calls).toEqual([
    ["worktree_recheck", { operationId: id }],
  ]);
});
it("a retained check handler cannot query a replacement operation", async () => {
  const { worktrees: w, button } = await setup(operation());
  const oldCheck = button(S.check).props.onClick as () => void;
  h.invoke.mockImplementation(async (command, args) => {
    if (command === "worktree_cancel")
      return {
        ...operation(true),
        state: "cancelled",
        cancelRequested: true,
      };
    if (command === "worktree_prepare_create")
      return {
        ...operation(true),
        operationId: args.operationId,
        action: "create",
        state: "failed",
      };
    throw Error(command);
  });
  await w.cancel();
  await w.create(input, () => true);
  expect(w.snapshot().operationId).not.toBe(id);
  h.invoke.mockClear();
  oldCheck();
  for (let n = 0; n < 24; n++) await Promise.resolve();
  expect(h.invoke).not.toHaveBeenCalled();
});
const input = {
  inspectionId: "owned-inspection",
  parentPath: "/owned",
  directoryName: "new",
  branch: { kind: "new", name: "new", startOid: "a".repeat(40) },
} as const;
it("after the 15 second prepare rejection observes its late prepared owner and only explicitly cancels", async () => {
  const { worktrees: w, click } = await setup(null);
  let originalId = "";
  let backend: unknown;
  h.invoke.mockImplementation(async (command, args) => {
    if (command === "worktree_prepare_create") {
      originalId = args.operationId;
      return new Promise((_resolve, reject) => {
        setTimeout(() => reject({ code: "unknown" }), 15_000);
      });
    }
    if (command === "worktree_status") return backend;
    if (command === "worktree_cancel")
      return {
        ...(backend as object),
        state: "cancelled",
        settled: true,
        cancelRequested: true,
      };
    throw { code: "busy" };
  });
  const pending = w.create(input, () => true);
  await vi.advanceTimersByTimeAsync(15_000);
  await pending;
  expect(w.snapshot()).toMatchObject({
    operationId: originalId,
    operation: null,
    uncertain: true,
    working: false,
  });
  backend = {
    kind: "operation",
    operationId: originalId,
    action: "create",
    state: "prepared",
    settled: false,
    maintenanceActive: false,
    cancelRequested: false,
  };
  await click(S.check);
  expect(w.snapshot().operation).toEqual(backend);
  expect(h.invoke.mock.calls.filter(([c]) => c === "worktree_status")).toEqual([
    ["worktree_status", { operationId: originalId }],
  ]);
  expect(h.invoke.mock.calls.some(([c]) => c === "worktree_cancel")).toBe(
    false,
  );
  expect(h.invoke.mock.calls.some(([c]) => c === "worktree_start")).toBe(false);
  await expect(w.create(input, () => true)).rejects.toThrow();
  await click(S.cancel);
  expect(w.snapshot().operation).toMatchObject({
    operationId: originalId,
    state: "cancelled",
    settled: true,
  });
  expect(
    h.invoke.mock.calls.filter(([c]) => c === "worktree_prepare_create"),
  ).toHaveLength(1);
});

vi.mock("../runtime/dialogs", () => ({
  chooseDirectory: async () => "C:\\src",
}));
const confirm = "确认继续创建";
const targetPath = "\\\\?\\C:\\trees\\测试 1215";
const winCreate = {
  ...input,
  parentPath: "C:\\trees",
  directoryName: "测试 1215",
  branch: { ...input.branch, name: "win1215" },
};
async function createFromDialog(
  wait = 15_000,
  lateReply?: object,
  replyDelay = 15_000,
) {
  const { worktrees: w } = await setup(null);
  const { WorktreeDialog } = await import("./WorktreeDialog");
  let current = true;
  const target = { isCurrent: () => current, apply: vi.fn() };
  const render = () => {
    h.cursor = 0;
    return nodes(WorktreeDialog({ cwd: null, target, onClose: vi.fn() }));
  };
  const button = (label: string) =>
    render().find((n) => n.type === "button" && n.props.children === label);
  const click = async (label: string) => {
    const found = button(label);
    expect(found).toBeDefined();
    expect(found!.props.disabled).not.toBe(true);
    (found!.props.onClick as (event: object) => void)({ currentTarget: null });
    await vi.advanceTimersByTimeAsync(0);
  };
  const prepared = () => ({
    kind: "operation",
    operationId: w.snapshot().operationId,
    action: "create",
    targetPath,
    state: "prepared",
    settled: false,
    maintenanceActive: false,
    cancelRequested: false,
  });
  h.invoke.mockImplementation(async (command) => {
    if (command === "worktree_inspect")
      return {
        inspectionId: input.inspectionId,
        root: "C:\\src",
        repositoryRoot: "C:\\src",
        kind: "main",
        head: { oid: input.branch.startOid, branch: "refs/heads/main" },
        trees: [{ path: "C:\\src", branch: "refs/heads/main", locked: false }],
        blockers: [],
      };
    if (command === "worktree_prepare_create")
      return new Promise((resolve, reject) => {
        setTimeout(
          () =>
            lateReply
              ? resolve({ ...prepared(), ...lateReply })
              : reject({ code: "unknown" }),
          replyDelay,
        );
      });
    if (command === "worktree_status") return prepared();
    if (command === "worktree_cancel")
      return {
        ...prepared(),
        state: "cancelled",
        settled: true,
        cancelRequested: true,
      };
    if (command === "worktree_start") throw { code: "unknown" };
    throw Error(command);
  });
  await click(S.inspect);
  const form = () => render().find((n) => n.props.onCreate);
  const create = vi.spyOn(w, "create");
  (form()!.props.onCreate as (value: typeof winCreate) => void)(
    structuredClone(winCreate),
  );
  const owner = create.mock.calls[0][2]!;
  create.mockRestore();
  await vi.advanceTimersByTimeAsync(wait);
  const starts = () =>
    h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_start");
  return {
    w,
    button,
    click,
    prepared,
    form,
    render,
    owner,
    starts,
    retire: () => {
      current = false;
    },
  };
}
const latePreparation = (wait = 12_000) =>
  createFromDialog(wait, { state: "prepared" }, 12_000);
it.each(["cancelled", "unknown"])(
  "checks the same cancellation through %s without dispatching it again",
  async (terminal) => {
    const { w, click, button, render, prepared, starts } =
      await latePreparation(10_000);
    const receipt = {
      ...prepared(),
      targetPath: undefined,
      state: "cancelling",
      cancelRequested: true,
    };
    const stale = button(S.cancel)!.props.onClick as () => void;
    h.invoke.mockResolvedValueOnce(receipt);
    await click(S.cancel);
    expect(w.snapshot().operation).toMatchObject({
      state: "cancelling",
      settled: false,
    });
    expect(render().map((n) => n.props.children)).toContain(
      S.states.cancelling,
    );
    expect(button(S.inspect)?.props.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(w.snapshot().operation).toMatchObject({
      state: "cancelling",
      settled: false,
    });
    stale();
    await vi.advanceTimersByTimeAsync(0);
    expect(
      h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_cancel"),
    ).toHaveLength(1);
    expect(button(S.cancel)?.props.disabled ?? true).toBe(true);
    expect(button(S.inspect)?.props.disabled).toBe(true);
    expect(button(confirm)).toBeUndefined();
    h.invoke.mockResolvedValueOnce({
      ...receipt,
      state: terminal,
      settled: true,
    });
    await click(S.check);
    expect(w.snapshot().operation).toMatchObject({
      state: terminal,
      settled: true,
      cancelRequested: true,
    });
    stale();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.snapshot().operation).toMatchObject({
      state: terminal,
      settled: true,
    });
    expect(
      h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_cancel"),
    ).toHaveLength(1);
    expect(button(confirm)).toBeUndefined();
    expect(starts()).toEqual([]);
  },
);
it("keeps the same live create for explicit review when prepare succeeds between the two deadlines", async () => {
  const { w, button, click, prepared, form, render, starts } =
    await latePreparation(10_000);
  const operationId = w.snapshot().operationId!;
  expect(w.snapshot()).toMatchObject({ working: false, uncertain: true });
  const warnings = () => render().filter((n) => n.props.children === S.unknown);
  expect(warnings().map((n) => n.props.role)).toEqual(["alert"]);
  expect(w.snapshot().operation).toBeNull();
  expect(render().some((n) => n.props.children === S.keepLocation)).toBe(true);
  expect(render().some((n) => n.props.children === S.unknownId)).toBe(false);
  expect(button(S.check)?.props.disabled).toBe(false);
  expect(button(S.cancel)?.props.disabled).toBe(false);
  await vi.advanceTimersByTimeAsync(2000);
  expect(warnings()).toHaveLength(0);
  expect(render().some((n) => n.props.children === S.checkPrepared)).toBe(true);
  expect(w.snapshot()).toMatchObject({
    operationId,
    operation: prepared(),
    uncertain: false,
    working: false,
  });
  expect(form()).toBeDefined();
  expect(button(confirm)).toBeUndefined();
  await w.status();
  await w.checkCreation(operationId, {});
  expect(button(confirm)).toBeUndefined();
  await click(S.check);
  expect(starts()).toEqual([]);
  const labels = render().map((n) => n.props.children);
  expect(labels).toContain(targetPath);
  expect(labels).toContain(winCreate.branch.name);
  expect(labels).toContain(winCreate.branch.startOid);
  const stale = button(confirm)!.props.onClick as () => void;
  await click(confirm);
  stale();
  await vi.advanceTimersByTimeAsync(0);
  await click(S.check);
  expect(button(confirm)).toBeUndefined();
  expect(starts()).toEqual([["worktree_start", { operationId }]]);
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_prepare_create"),
  ).toHaveLength(1);
  expect(h.invoke.mock.calls.some(([cmd]) => cmd === "worktree_cancel")).toBe(
    false,
  );
});
it("requires another manual check if its request predates the late preparation", async () => {
  const { click, button, prepared, starts } = await latePreparation(10_000);
  let finish!: (value: unknown) => void;
  h.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await click(S.check);
  await vi.advanceTimersByTimeAsync(2000);
  finish(prepared());
  await vi.advanceTimersByTimeAsync(0);
  expect(button(confirm)).toBeUndefined();
  await click(S.check);
  expect(button(confirm)?.props.disabled).toBe(false);
  await click(S.cancel);
  expect(button(confirm)).toBeUndefined();
  expect(starts()).toEqual([]);
});
it.each(["cancel", "withdraw", "change"])(
  "keeps the late preparation withdrawn after %s during the wait",
  async (action) => {
    const { w, click, button, owner, retire, starts } =
      await latePreparation(10_000);
    if (action === "cancel") await click(S.cancel);
    else if (action === "withdraw") w.withdrawCreation(owner);
    else retire();
    await vi.advanceTimersByTimeAsync(2000);
    expect(w.snapshot().operation).toMatchObject({
      state: "cancelled",
      settled: true,
    });
    expect(
      h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_cancel"),
    ).toEqual([["worktree_cancel", { operationId: w.snapshot().operationId }]]);
    expect(button(confirm)).toBeUndefined();
    expect(starts()).toEqual([]);
  },
);
it.each(["prepared", "IPC timeout"])(
  "keeps the first cancellation pending through a late prepare result (%s)",
  async (result) => {
    const { w, click, button, prepared, starts } =
      result === "prepared"
        ? await latePreparation(10_000)
        : await createFromDialog(10_000);
    const operationId = w.snapshot().operationId;
    let finish!: (value: unknown) => void;
    h.invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await click(S.cancel);
    await click(S.cancel);
    expect(
      h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_cancel"),
    ).toHaveLength(1);
    expect(w.snapshot()).toMatchObject({ working: true, error: null });
    await vi.advanceTimersByTimeAsync(5000);
    expect(w.snapshot()).toMatchObject({
      operationId,
      working: true,
      operation: null,
      error: null,
    });
    finish({
      ...prepared(),
      state: "cancelled",
      settled: true,
      cancelRequested: true,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.snapshot()).toMatchObject({
      operation: { operationId, state: "cancelled", settled: true },
      working: false,
      uncertain: false,
      error: null,
    });
    expect(
      h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_cancel"),
    ).toEqual([["worktree_cancel", { operationId }]]);
    expect(button(confirm)).toBeUndefined();
    expect(starts()).toEqual([]);
  },
);
it("accepts a deliberate cancellation after the first wait failed", async () => {
  const { w, click, starts } = await latePreparation(10_000);
  h.invoke.mockRejectedValueOnce({ code: "unknown" });
  await click(S.cancel);
  expect(w.snapshot().uncertain).toBe(true);
  await click(S.check);
  await click(S.cancel);
  expect(w.snapshot().operation).toMatchObject({
    state: "cancelled",
    settled: true,
  });
  await vi.advanceTimersByTimeAsync(2000);
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_cancel"),
  ).toHaveLength(2);
  expect(starts()).toEqual([]);
});
it.each(["lost reply", "unknown status"])(
  "leaves an uncertain cancellation intact when prepare succeeds late (%s)",
  async (result) => {
    const { w, click, button, prepared, starts } =
      await latePreparation(10_000);
    if (result === "lost reply")
      h.invoke.mockRejectedValueOnce({ code: "unknown" });
    else
      h.invoke.mockResolvedValueOnce({
        ...prepared(),
        state: "unknown",
        cancelRequested: true,
      });
    await click(S.cancel);
    const cancelled = w.snapshot();
    expect(cancelled).toMatchObject({ working: false, uncertain: true });
    await vi.advanceTimersByTimeAsync(2000);
    expect(w.snapshot()).toBe(cancelled);
    await click(S.check);
    expect(
      h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_cancel"),
    ).toEqual([["worktree_cancel", { operationId: cancelled.operationId }]]);
    expect(button(confirm)).toBeUndefined();
    expect(starts()).toEqual([]);
  },
);
it("does not transfer a reviewed late preparation to another window", async () => {
  const { w, click, button, owner, starts } = await latePreparation();
  await click(S.check);
  const stale = button(confirm)!.props.onClick as () => void;
  w.withdrawCreation(owner);
  stale();
  await w.checkCreation(w.snapshot().operationId!, {});
  expect(button(confirm)).toBeUndefined();
  expect(starts()).toEqual([]);
});
it.each([
  { targetPath: "/other" },
  { code: "unknown" },
  { cancelRequested: true },
])(
  "does not grant a fresh review after a conflicting late prepare %o",
  async (conflict) => {
    const { click, button, starts } = await createFromDialog(
      12_000,
      conflict,
      12_000,
    );
    await click(S.check);
    expect(button(confirm)).toBeUndefined();
    expect(starts()).toEqual([]);
  },
);
it("requires a fresh explicit check and a separate click for the same timed out create", async () => {
  const { w, button, click, render, starts } = await createFromDialog();
  expect(button(confirm)).toBeUndefined();
  await w.status();
  expect(button(confirm)).toBeUndefined();
  await click(S.check);
  expect(starts()).toEqual([]);
  expect(button(confirm)?.props.disabled).toBe(false);
  const labels = render().map((n) => n.props.children);
  expect(labels).toContain(targetPath);
  expect(labels).toContain("win1215");
  const stale = button(confirm)!.props.onClick as () => void;
  await w.status();
  stale();
  await vi.advanceTimersByTimeAsync(0);
  expect(starts()).toEqual([]);
  await click(S.check);
  const again = button(confirm)!.props.onClick as () => void;
  await click(confirm);
  again();
  await vi.advanceTimersByTimeAsync(0);
  await click(S.check);
  expect(button(confirm)).toBeUndefined();
  expect(starts()).toEqual([
    ["worktree_start", { operationId: w.snapshot().operationId }],
  ]);
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_prepare_create"),
  ).toHaveLength(1);
});
it("keeps a settled timeout with a possible target open for review", async () => {
  const { button, click, prepared, render, starts } = await createFromDialog();
  h.invoke.mockResolvedValueOnce({
    ...prepared(),
    state: "unknown",
    settled: true,
    code: "waitExpired",
  });
  await click(S.check);
  const labels = render().map((n) => n.props.children);
  expect(labels).toContain(targetPath);
  expect(labels).toContain(S.errors.waitExpired);
  expect(labels).not.toContain(S.reselectRepository);
  expect(button(confirm)).toBeUndefined();
  expect(starts()).toEqual([]);
});
it("distinguishes a failed create check from a timeout with an unknown outcome", async () => {
  const { button, click, prepared, form, render, starts } =
    await createFromDialog();
  const receipt = { ...prepared(), code: "waitExpired", targetPath: undefined };
  const labels = () => render().map((n) => n.props.children);
  h.invoke.mockResolvedValueOnce({ ...receipt, state: "unknown" });
  await click(S.check);
  expect(labels()).toContain(S.errors.waitExpired);
  for (let check = 0; check < 2; check++) {
    h.invoke.mockResolvedValueOnce({
      ...receipt,
      state: "failed",
      settled: true,
    });
    await click(S.check);
    expect(labels()).toContain(S.states.failed);
    expect(labels()).toContain(S.reselectRepository);
    expect(labels()).not.toContain(S.errors.waitExpired);
    expect(labels()).toContain("创建前的检查超时。");
    expect(form()).toBeUndefined();
    expect(button(confirm)).toBeUndefined();
  }
  expect(starts()).toEqual([]);
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_prepare_create"),
  ).toHaveLength(1);
});
it("retires the consumed inspection on cancellation and rejects the previous confirmation", async () => {
  const { button, click, form, render, starts } = await createFromDialog();
  const original = form()!.props.inspection as object;
  await click(S.check);
  const stale = button(confirm)?.props.onClick as () => void;
  await click(S.cancel);
  expect(form()).toBeUndefined();
  stale();
  await vi.advanceTimersByTimeAsync(0);
  expect(
    render().some((n) =>
      String(n.props.children).includes("重新选择仓库文件夹"),
    ),
  ).toBe(true);
  expect(starts()).toEqual([]);
  expect(button(S.inspect)?.props.disabled).toBe(false);
  h.invoke.mockResolvedValueOnce({
    ...original,
    inspectionId: "same-repo-new-check",
  });
  await click(S.inspect);
  expect(form()?.props.disabled).toBe(false);
  const labels = render().map((n) => n.props.children);
  expect(labels).not.toContain(S.reselectRepository);
  expect(labels).toContain("上次创建 · 已取消，未开始创建");
  expect(labels).toContain(targetPath);
  stale();
  await vi.advanceTimersByTimeAsync(0);
  expect(starts()).toEqual([]);
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "worktree_prepare_create"),
  ).toHaveLength(1);
});
it.each([S.check, S.refresh])(
  "keeps the new inspection and locks actions during %s of the earlier cancellation",
  async (action) => {
    const { w, click, form, render, button, starts } = await createFromDialog();
    const original = form()!.props.inspection as object;
    await click(S.cancel);
    const receipt = w.snapshot().operation;
    h.invoke.mockResolvedValueOnce({ ...original, inspectionId: "fresh" });
    await click(S.inspect);
    h.invoke.mockImplementationOnce(async () => {
      await new Promise((done) => setTimeout(done, 9_000));
      return action === S.check ? receipt : catalogue(receipt);
    });
    await click(action);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(w.snapshot()[action === S.check ? "working" : "loading"]).toBe(true);
    expect(form()?.props.disabled).toBe(true);
    expect(button(S.inspect)?.props.disabled).toBe(true);
    const labels = render().map((n) => n.props.children);
    expect(labels).not.toContain(S.reselectRepository);
    expect(labels).toContain(S.previousCreate(S.states.cancelled));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(form()?.props.disabled).toBe(false);
    expect(starts()).toEqual([]);
  },
);
it("will not use a status requested before prepare rejected, or after the draft changes", async () => {
  const { button, click, retire, starts } = await createFromDialog(10_000);
  await click(S.check);
  await vi.advanceTimersByTimeAsync(5000);
  expect(button(confirm)).toBeUndefined();
  await click(S.check);
  const stale = button(confirm)!.props.onClick as () => void;
  retire();
  stale();
  await vi.advanceTimersByTimeAsync(0);
  await click(S.check);
  expect(button(confirm)).toBeUndefined();
  expect(starts()).toEqual([]);
});
it.each([
  { operationId: "wrong" },
  { action: "adopt" },
  { targetPath: "/wrong" },
  { targetPath: undefined },
  { cancelRequested: true },
  { state: "running" },
  { state: "unknown" },
  { code: "unknown" },
])(
  "does not authorize from another or uncertain receipt %o",
  async (change) => {
    const { button, click, prepared, starts } = await createFromDialog();
    h.invoke.mockResolvedValueOnce({ ...prepared(), ...change });
    await click(S.check);
    expect(button(confirm)).toBeUndefined();
    expect(starts()).toEqual([]);
  },
);
it("does not authorize a late check or revive a cancelled request with unknown outcome", async () => {
  const { button, click, prepared, starts } = await createFromDialog();
  h.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        setTimeout(() => resolve(prepared()), 11_000);
      }),
  );
  await click(S.check);
  await vi.advanceTimersByTimeAsync(11_000);
  expect(button(confirm)).toBeUndefined();
  h.invoke.mockRejectedValueOnce({ code: "unknown" });
  await click(S.cancel);
  await click(S.check);
  expect(button(confirm)).toBeUndefined();
  expect(starts()).toEqual([]);
});

it("will not resume from a cold prepared create or the previous window's review", async () => {
  const { w, click, button, starts, owner } = await createFromDialog();
  await click(S.check);
  const review = w.snapshot().createReview!;
  await w.continueCreation({}, review);
  await w.continueCreation(owner, { ...review });
  expect(starts()).toEqual([]);
  w.withdrawCreation(owner);
  await w.continueCreation(owner, review);
  await click(S.check);
  expect(button(confirm)).toBeUndefined();
  expect(starts()).toEqual([]);
  const receipt = w.snapshot().operation;
  vi.resetModules();
  h.slots = [];
  const cold = await setup(receipt);
  await cold.click(S.check);
  expect(cold.worktrees.snapshot().createReview).toBeUndefined();
  await cold.worktrees.continueCreation(owner, review);
  expect(starts()).toEqual([]);
});
it("cannot confirm from a hidden location view or under a draft lock", async () => {
  const { button, click, starts } = await createFromDialog();
  await click(S.check);
  const stale = button(confirm)!.props.onClick as () => void;
  await click(S.manageView);
  expect(button(confirm)).toBeUndefined();
  stale();
  await click(S.backToLocation);
  h.held = true;
  stale();
  expect(button(confirm)).toBeUndefined();
  expect(starts()).toEqual([]);
});
it("withdraws before dispatch when cancellation races the start publication", async () => {
  const { w, click, starts } = await createFromDialog();
  await click(S.check);
  const unsubscribe = w.subscribe(() => {
    if (w.snapshot().working) {
      unsubscribe();
      void w.cancel();
    }
  });
  await click(confirm);
  expect(starts()).toEqual([]);
  expect(w.snapshot().operation).toMatchObject({ state: "cancelled" });
});
it("keeps cancellation accessible while the one confirmed start is pending", async () => {
  const { w, click, button, prepared, starts } = await createFromDialog();
  await click(S.check);
  let resolve!: (value: unknown) => void;
  h.invoke.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await click(confirm);
  expect(button(S.cancel)?.props.disabled).toBe(false);
  await click(S.cancel);
  resolve(prepared());
  await vi.advanceTimersByTimeAsync(0);
  expect(starts()).toHaveLength(1);
  expect(w.snapshot().operation).toMatchObject({ state: "cancelled" });
  expect(button(confirm)).toBeUndefined();
});

it.each([
  undefined,
  { state: "prepared" },
  { state: "failed", settled: true, code: "targetExists" },
  { kind: "invalid" },
  { state: "unknown" },
])(
  "keeps cancellation confirmed before the old prepare completes with %o",
  async (lateReply) => {
    const { w, click, button, form, starts } = await createFromDialog(
      10_000,
      lateReply,
    );
    await click(S.cancel);
    const cancelled = w.snapshot().operation;
    expect(cancelled).toMatchObject({ state: "cancelled", settled: true });
    await vi.advanceTimersByTimeAsync(5000);
    expect(w.snapshot().operation).toBe(cancelled);
    expect(w.snapshot()).toMatchObject({
      uncertain: false,
      error: null,
      working: false,
    });
    expect(button(S.inspect)?.props.disabled).toBe(false);
    expect(button(confirm)).toBeUndefined();
    expect(form()).toBeUndefined();
    expect(starts()).toEqual([]);
  },
);
it("retires an inspection after confirmed native failure and keeps that newer status through prepare rejection", async () => {
  const { w, click, button, form, prepared, starts } =
    await createFromDialog(10_000);
  h.invoke.mockResolvedValueOnce({
    ...prepared(),
    state: "failed",
    settled: true,
    code: "targetExists",
  });
  await click(S.check);
  expect(form()).toBeUndefined();
  await vi.advanceTimersByTimeAsync(5000);
  expect(w.snapshot()).toMatchObject({
    operation: { state: "failed", code: "targetExists" },
    uncertain: false,
    error: null,
  });
  expect(button(S.inspect)?.props.disabled).toBe(false);
  expect(starts()).toEqual([]);
});

const saved = {
  id,
  path: "/trees/original",
  repositoryRoot: "/source",
  ownership: "created",
  headOid: "a".repeat(40),
  branch: "refs/heads/original",
  revision: 2,
  availability: "unknown",
};
const creation = {
  kind: "operation",
  operationId: id,
  action: "create",
  state: "unknown",
  settled: true,
  maintenanceActive: false,
  cancelRequested: false,
};
const cold = { ...creation, code: "recheckRequired", location: saved };
const verified = { ...saved, revision: 3, availability: "verified" };
const ready = { ...creation, state: "ready", location: verified };
const completed = { ...catalogue(ready), locations: [verified] };

async function checkCold(read: () => unknown, lost = true) {
  const view = await setup(cold, [saved]);
  h.invoke.mockImplementation(async (command) => {
    if (command === "worktree_list") return read();
    if (command !== "worktree_recheck") throw Error(command);
    await new Promise((resolve) => setTimeout(resolve, lost ? 15_000 : 12_000));
    if (lost) throw { code: "unknown" };
    return ready;
  });
  await view.click(S.check);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(view.worktrees.snapshot()).toMatchObject({
    operation: cold,
    working: false,
    uncertain: true,
    error: S.checkFailed,
  });
  return view;
}
it.each([false, true])(
  "shows a late verified result without a second action (lost reply: %s)",
  async (lost) => {
    let done = false;
    const { worktrees: w } = await checkCold(
      () => (done ? completed : { ...catalogue(cold), locations: [saved] }),
      lost,
    );
    await vi.advanceTimersByTimeAsync(10_000);
    if (lost)
      expect(w.snapshot()).toMatchObject({
        operation: cold,
        error: S.checkFailed,
      });
    done = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.snapshot()).toMatchObject({
      operation: ready,
      locations: [verified],
      working: false,
      loading: false,
      uncertain: false,
      error: null,
    });
    const calls = h.invoke.mock.calls;
    expect(calls.filter(([c]) => c !== "worktree_list")).toEqual([
      ["worktree_recheck", { operationId: id }],
    ]);
    if (!lost) expect(calls).toHaveLength(2);
    const count = calls.length;
    await vi.runAllTimersAsync();
    expect(calls).toHaveLength(count);
    expect(h.held).toBe(false);
  },
);
it.each([
  ["old revision", { ...verified, revision: 2 }],
  ["different destination", { ...verified, path: "/trees/other" }],
  ["different repository", { ...verified, repositoryRoot: "/other" }],
  ["different owner", { ...verified, ownership: "existing" }],
])("does not promote a late catalogue with %s", async (_, location) => {
  const { worktrees: w } = await checkCold(() => ({
    ...catalogue({ ...ready, location }),
    locations: [location],
  }));
  await vi.runAllTimersAsync();
  expect(w.snapshot()).toMatchObject({
    operation: cold,
    locations: [saved],
    uncertain: true,
  });
});
it("stops reading an unchanged catalogue and leaves the manual refresh usable", async () => {
  const { worktrees: w, click } = await checkCold(() => ({
    ...catalogue(cold),
    locations: [saved],
  }));
  await vi.advanceTimersByTimeAsync(90_000);
  expect(vi.getTimerCount()).toBe(0);
  expect(h.invoke.mock.calls.length).toBeLessThanOrEqual(8);
  expect(w.snapshot()).toMatchObject({ uncertain: true, error: S.checkFailed });
  h.invoke.mockResolvedValueOnce(completed);
  await click(S.refresh);
  expect(w.snapshot().uncertain).toBe(false);
});
it("a late list cannot replace a later decision for the same operation", async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const { worktrees: w } = await checkCold(() => pending);
  await vi.advanceTimersByTimeAsync(8_000);
  expect(h.invoke.mock.calls.at(-1)).toEqual(["worktree_list"]);
  const newer = {
    ...cold,
    code: "changed",
    location: { ...saved, revision: 4, availability: "changed" },
  };
  h.invoke.mockResolvedValueOnce(newer);
  await w.recheck();
  finish(completed);
  await vi.runAllTimersAsync();
  expect(w.snapshot()).toMatchObject({
    operation: newer,
    locations: [newer.location],
    uncertain: true,
  });
});
it("does not replace an intervening manual refresh with a timeout", async () => {
  const { worktrees: w, click } = await checkCold(() => completed);
  await vi.advanceTimersByTimeAsync(5_000);
  await click(S.refresh);
  await vi.runAllTimersAsync();
  expect(h.invoke.mock.calls).toHaveLength(3);
  expect(w.snapshot()).toMatchObject({
    operation: ready,
    uncertain: false,
    error: null,
  });
});
it.each([
  [
    "different operation",
    { ...completed, operation: { ...ready, operationId: "other" } },
  ],
  [
    "cancelled",
    { ...completed, operation: { ...ready, cancelRequested: true } },
  ],
  ["missing row", { ...completed, locations: [] }],
  ["stale row", { ...completed, locations: [saved] }],
  [
    "changed head",
    { ...completed, locations: [{ ...verified, headOid: "b".repeat(40) }] },
  ],
  [
    "changed target",
    { ...completed, operation: { ...ready, targetPath: "/trees/unrelated" } },
  ],
])("rejects mismatched evidence after timeout: %s", async (_, result) => {
  const { worktrees: w } = await checkCold(() => result);
  await vi.runAllTimersAsync();
  expect(w.snapshot()).toMatchObject({
    operation: cold,
    locations: [saved],
    uncertain: true,
  });
  expect(h.invoke.mock.calls).toHaveLength(3);
});
it("keeps watching if a manual refresh still sees the same cold record", async () => {
  const { worktrees: w, click } = await checkCold(() => completed);
  await vi.advanceTimersByTimeAsync(5_000);
  h.invoke.mockResolvedValueOnce({ ...catalogue(cold), locations: [saved] });
  await click(S.refresh);
  expect(w.snapshot().uncertain).toBe(true);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(w.snapshot()).toMatchObject({
    operation: ready,
    uncertain: false,
    error: null,
  });
  expect(
    h.invoke.mock.calls.filter(([c]) => c !== "worktree_list"),
  ).toHaveLength(1);
});
it.each([false, true])(
  "reopening on the same cold record before the IPC deadline keeps the result (lost: %s)",
  async (lost) => {
    const { worktrees: w } = await checkCold(() => completed, lost);
    await vi.advanceTimersByTimeAsync(1_000);
    h.invoke.mockResolvedValueOnce({ ...catalogue(cold), locations: [saved] });
    await w.load();
    expect(w.snapshot().uncertain).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(w.snapshot()).toMatchObject({
      operation: ready,
      locations: [verified],
      uncertain: false,
      error: null,
    });
    expect(
      h.invoke.mock.calls.filter(([c]) => c !== "worktree_list"),
    ).toHaveLength(1);
  },
);
it("an older read that finishes after the recheck cannot downgrade the verified location", async () => {
  const { worktrees: w } = await checkCold(() => completed, false);
  h.invoke.mockImplementationOnce(async () => {
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    return { ...catalogue(cold), locations: [saved] };
  });
  const reading = w.load();
  await vi.advanceTimersByTimeAsync(8_000);
  await reading;
  expect(w.snapshot()).toMatchObject({
    operation: ready,
    locations: [verified],
    loading: false,
    uncertain: false,
  });
});
it("still reads the result if the first catalogue request was busy", async () => {
  const { worktrees: w } = await checkCold(() => completed);
  h.invoke.mockRejectedValueOnce({ code: "busy" });
  await vi.advanceTimersByTimeAsync(13_000);
  expect(w.snapshot()).toMatchObject({ operation: ready, uncertain: false });
  expect(h.invoke.mock.calls.map(([cmd]) => cmd)).toEqual([
    "worktree_list",
    "worktree_recheck",
    "worktree_list",
    "worktree_list",
  ]);
});

it("shows the saved preparation after losing the reply, with a fresh check still required", async () => {
  const { w, prepared, button, starts, click, form, render } =
    await createFromDialog();
  const before = w.snapshot().operationId!;
  h.invoke.mockClear();
  h.invoke
    .mockResolvedValueOnce(catalogue(null))
    .mockRejectedValueOnce({ code: "busy" })
    .mockResolvedValueOnce(catalogue(operation(true)))
    .mockResolvedValueOnce(catalogue(prepared()));
  await vi.advanceTimersByTimeAsync(29_999);
  expect(w.snapshot()).toMatchObject({ operation: null, uncertain: true });
  await vi.advanceTimersByTimeAsync(1);
  expect(w.snapshot()).toMatchObject({
    operationId: before,
    operation: prepared(),
    working: false,
    uncertain: false,
    error: null,
  });
  expect(w.snapshot().createReview).toBeUndefined();
  expect(button(confirm)).toBeUndefined();
  expect(form()).toBeDefined();
  expect(render().map((node) => node.props.children)).toContain(
    "请点“重新核查”，查看这次准备的结果。核查不会自动创建工作树。",
  );
  await vi.advanceTimersByTimeAsync(60_000);
  expect(h.invoke.mock.calls).toEqual(Array(4).fill(["worktree_list"]));
  await click(S.check);
  expect(starts()).toEqual([]);
  expect(button(confirm)?.props.disabled).toBe(false);
  await click(confirm);
  expect(starts()).toEqual([["worktree_start", { operationId: before }]]);
});
it("keeps a newer prepared status when the earlier prepare times out", async () => {
  const { w, prepared, button, starts, click } = await createFromDialog(11_000);
  await click(S.check);
  expect(w.snapshot().operation).toEqual(prepared());
  h.invoke.mockClear();
  await vi.advanceTimersByTimeAsync(75_000);
  expect(w.snapshot()).toMatchObject({
    operation: prepared(),
    uncertain: false,
    error: null,
  });
  expect(button(confirm)).toBeUndefined();
  expect(h.invoke).not.toHaveBeenCalled();
  await click(S.check);
  expect(button(confirm)?.props.disabled).toBe(false);
  expect(starts()).toEqual([]);
});
it.each(["busy", "unknownOperation"])(
  "recovers a late preparation over an inconclusive early manual check (%s)",
  async (early) => {
    const { w, prepared, button, starts, click } =
      await latePreparation(11_000);
    if (early === "busy") h.invoke.mockRejectedValueOnce({ code: "busy" });
    else
      h.invoke.mockResolvedValueOnce({
        kind: early,
        operationId: w.snapshot().operationId,
      });
    await click(S.check);
    h.invoke.mockClear();
    h.invoke.mockResolvedValueOnce(catalogue(prepared()));
    await vi.advanceTimersByTimeAsync(3000);
    expect(w.snapshot()).toMatchObject({
      operation: prepared(),
      uncertain: false,
      error: null,
    });
    expect(h.invoke.mock.calls).toEqual([["worktree_list"]]);
    expect(button(confirm)).toBeUndefined();
    expect(starts()).toEqual([]);
  },
);
it.each(["cancel", "withdraw", "change", "manual", "busy", "draft lock"])(
  "cannot promote a list outstanding at %s",
  async (action) => {
    const { w, prepared, button, click, owner, retire, starts } =
      await createFromDialog();
    let finish!: (value: unknown) => void;
    h.invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await vi.advanceTimersByTimeAsync(2_000);
    if (action === "manual") await click(S.check);
    if (action === "busy") {
      h.invoke.mockRejectedValueOnce({ code: "busy" });
      await click(S.check);
    }
    if (action === "cancel") await click(S.cancel);
    if (action === "withdraw") w.withdrawCreation(owner);
    if (action === "change") retire();
    if (action === "draft lock") h.held = true;
    const newer = w.snapshot();
    finish(catalogue(prepared()));
    await vi.advanceTimersByTimeAsync(0);
    expect(w.snapshot()).toBe(newer);
    expect(Boolean(button(confirm))).toBe(action === "manual");
    expect(starts()).toEqual([]);
  },
);
it.each([
  { targetPath: undefined },
  { targetPath: "/elsewhere" },
  { action: "adopt" },
  { cancelRequested: true },
  { state: "running" },
  { code: "unknown" },
])("does not elevate a mismatched saved preparation (%o)", async (change) => {
  const { w, prepared, button, starts, click, render } =
    await createFromDialog();
  h.invoke.mockClear();
  h.invoke
    .mockResolvedValueOnce(catalogue({ ...prepared(), ...change }))
    .mockResolvedValueOnce(catalogue(prepared()));
  await vi.advanceTimersByTimeAsync(80_000);
  expect(w.snapshot()).toMatchObject({ operation: null, uncertain: true });
  expect(h.invoke.mock.calls).toEqual([["worktree_list"]]);
  expect(button(confirm)).toBeUndefined();
  h.invoke.mockReset().mockResolvedValue(prepared());
  await click(S.check);
  expect(button(confirm)).toBeUndefined();
  expect(render().map((node) => node.props.children)).not.toContain(
    S.checkPrepared,
  );
  expect(starts()).toEqual([]);
});
it("stops after five missing observations, leaving manual check and cancel available", async () => {
  const { w, button, click, starts } = await createFromDialog();
  h.invoke.mockClear();
  for (let n = 0; n < 5; n++) h.invoke.mockResolvedValueOnce(catalogue(null));
  await vi.advanceTimersByTimeAsync(90_000);
  expect(h.invoke.mock.calls).toEqual(Array(5).fill(["worktree_list"]));
  expect(w.snapshot()).toMatchObject({ operation: null, uncertain: true });
  await click(S.check);
  expect(button(confirm)?.props.disabled).toBe(false);
  await click(S.cancel);
  expect(w.snapshot().operation).toMatchObject({ state: "cancelled" });
  expect(starts()).toEqual([]);
});
it("does not erase an explicit catalogue refresh when the initial prepare wait expires", async () => {
  const { click, w, prepared, button, starts } = await createFromDialog(11_000);
  h.invoke.mockResolvedValueOnce(catalogue(prepared()));
  await click(S.refresh);
  expect(w.snapshot().operation).toEqual(prepared());
  await vi.advanceTimersByTimeAsync(4_000);
  expect(w.snapshot()).toMatchObject({
    operation: prepared(),
    uncertain: false,
    error: null,
  });
  expect(button(confirm)).toBeUndefined();
  await click(S.check);
  expect(button(confirm)?.props.disabled).toBe(false);
  expect(starts()).toEqual([]);
});
it("offers the appropriate next step for the original owner, management and a retired owner", async () => {
  const { w, owner, render, click, button, starts } = await latePreparation();
  const texts = () => render().map((n) => n.props.children);
  expect(texts()).toContain(S.checkPrepared);
  await click(S.manageView);
  expect(texts()).toContain("请点“返回选择位置”，在原草稿中核查这次准备。");
  await click(S.backToLocation);
  await click(S.check);
  expect(texts()).toContain(S.reviewPrepared);
  w.withdrawCreation(owner);
  await click(S.check);
  expect(texts()).not.toContain(S.checkPrepared);
  expect(texts()).toContain(
    "当前无法继续创建。可请求停止操作，确认取消后再选择仓库。",
  );
  expect(button(confirm)).toBeUndefined();
  await click(S.cancel);
  expect(starts()).toEqual([]);
});
it("refuses a saved result that already lists a location for this preparation", async () => {
  const { w, click, prepared, button, starts } = await createFromDialog();
  h.invoke.mockResolvedValueOnce({
    ...catalogue(prepared()),
    locations: [
      { ...verified, id: w.snapshot().operationId, path: targetPath },
    ],
  });
  await vi.advanceTimersByTimeAsync(2_000);
  expect(w.snapshot()).toMatchObject({
    operation: null,
    locations: [],
    uncertain: true,
  });
  await click(S.check);
  expect(button(confirm)).toBeUndefined();
  expect(starts()).toEqual([]);
});
it.each(["operation", "location", "location alone"])(
  "withdraws on conflicting %s even if a manual refresh joins the read",
  async (kind) => {
    const { w, click, button, prepared, starts } = await createFromDialog();
    let finish!: (value: unknown) => void;
    h.invoke.mockClear();
    h.invoke.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await vi.advanceTimersByTimeAsync(2_000);
    await click(S.refresh);
    expect(w.snapshot().loading).toBe(true);
    expect(h.invoke.mock.calls).toEqual([["worktree_list"]]);
    const conflict =
      kind === "operation"
        ? catalogue({ ...prepared(), action: "adopt" })
        : {
            ...catalogue(kind === "location" ? prepared() : null),
            locations: [
              { ...verified, id: w.snapshot().operationId, path: targetPath },
            ],
          };
    finish(conflict);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.snapshot()).toMatchObject({
      operation: null,
      locations: [],
      loading: false,
      error: S.loadFailed,
    });
    await click(S.check);
    expect(button(confirm)).toBeUndefined();
    expect(starts()).toEqual([]);
  },
);
it("retires on a wrong action delivered through manual status before a valid one", async () => {
  const { click, prepared, button, starts } = await createFromDialog();
  h.invoke.mockResolvedValueOnce({ ...prepared(), action: "adopt" });
  await click(S.check);
  await click(S.check);
  expect(button(confirm)).toBeUndefined();
  expect(starts()).toEqual([]);
});
it("ignores a stale conflict after a newer explicit status", async () => {
  const { w, click, prepared, button, starts } = await createFromDialog();
  let finish!: (value: unknown) => void;
  h.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await vi.advanceTimersByTimeAsync(2_000);
  await click(S.check);
  const reviewed = w.snapshot();
  expect(button(confirm)).toBeDefined();
  finish(catalogue({ ...prepared(), action: "adopt" }));
  await vi.advanceTimersByTimeAsync(0);
  expect(w.snapshot()).toBe(reviewed);
  expect(button(confirm)).toBeDefined();
  expect(starts()).toEqual([]);
});
it("does not treat another operation with the same target as this preparation", async () => {
  const { w, click, prepared, button, starts } = await createFromDialog();
  h.invoke
    .mockResolvedValueOnce(catalogue({ ...prepared(), operationId: "other" }))
    .mockResolvedValueOnce(catalogue(prepared()));
  await vi.advanceTimersByTimeAsync(2_000);
  expect(w.snapshot()).toMatchObject({ operation: null, uncertain: true });
  await vi.advanceTimersByTimeAsync(4_000);
  expect(w.snapshot().operation).toEqual(prepared());
  expect(button(confirm)).toBeUndefined();
  await click(S.check);
  expect(button(confirm)).toBeDefined();
  expect(starts()).toEqual([]);
});
