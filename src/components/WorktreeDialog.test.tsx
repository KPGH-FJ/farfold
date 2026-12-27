import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as { value?: unknown; cleanup?: () => void }[],
  check: vi.fn(),
  checkArchive: vi.fn(),
  forget: vi.fn(),
  acknowledge: vi.fn(),
  pick: vi.fn(),
  inspect: vi.fn(),
  create: vi.fn(),
  interactionLocked: false,
  state: {} as Record<string, unknown>,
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
      (value: unknown) => {
        slot.value = typeof value === "function" ? value(slot.value) : value;
      },
    ];
  },
  useEffect: (fn: () => void | (() => void)) => {
    const i = h.cursor++;
    if (!h.slots[i]) h.slots[i] = { cleanup: fn() || undefined };
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: h.pick }));
vi.mock("../runtime/worktrees", () => ({
  useWorktrees: () => h.state,
  worktrees: {
    check: h.check,
    checkArchive: h.checkArchive,
    forget: h.forget,
    acknowledge: h.acknowledge,
    inspect: h.inspect,
    create: h.create,
    withdrawCreation: vi.fn(),
    snapshot: () => h.state,
  },
}));
vi.mock("./WorkspaceDialog", () => ({
  WorkspaceDialog: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../runtime/draft_storage", () => ({
  useDraftSaveStatus: () => ({ interactionLocked: h.interactionLocked }),
  draftPersistence: {
    snapshot: () => ({ interactionLocked: h.interactionLocked }),
  },
}));
import { WorktreeDialog } from "./WorktreeDialog";
import { WORKTREE_STRINGS as S } from "../runtime/worktree_strings";
import {
  parseWorktreeReply,
  type WorktreeCreate,
} from "../runtime/worktree_types";
import { WorktreeRecycleReview } from "./WorktreeRecycleReview";
import { WorktreeRemovalReview } from "./WorktreeRemovalReview";
import { WorktreeRecoveries } from "./WorktreeRecoveries";
import { WorktreeRecoveryForm } from "./WorktreeRecoveryForm";
import {
  removalRecovery,
  preparedRemoval,
} from "../runtime/worktree_remove.test-fixtures";
const location = {
  id: "one",
  revision: 1,
  path: "/repo/linked",
  repositoryRoot: "/repo",
  branch: "feature",
  headOid: "a".repeat(40),
  ownership: "created",
  availability: "verified",
} as const;
let props: ComponentProps<typeof WorktreeDialog>;
type Element = ReactElement<Record<string, unknown>>;
function nodes(value: ReactNode): Element[] {
  const out: Element[] = [];
  Children.forEach(value, (child) => {
    if (isValidElement<Record<string, unknown>>(child))
      out.push(child, ...nodes(child.props.children as ReactNode));
  });
  return out;
}
function render() {
  h.cursor = 0;
  return WorktreeDialog(props);
}
function button(label: string, index = 0) {
  return nodes(render()).filter(
    (n) => n.type === "button" && n.props.children === label,
  )[index]!;
}
const click = (label: string, index = 0) =>
  (button(label, index).props.onClick as (event: unknown) => void)({
    currentTarget: {},
  });
async function settle() {
  for (let n = 0; n < 8; n++) await Promise.resolve();
}
beforeEach(() => {
  h.cursor = 0;
  h.slots = [];
  h.check.mockReset().mockResolvedValue(location);
  h.checkArchive.mockReset().mockResolvedValue(undefined);
  h.forget.mockReset().mockResolvedValue(undefined);
  h.acknowledge.mockReset().mockResolvedValue(undefined);
  h.pick.mockReset();
  h.inspect.mockReset();
  h.create.mockReset();
  h.interactionLocked = false;
  h.state = {
    locations: [location],
    materials: [],
    recoveries: [],
    archives: [],
    ready: true,
    loading: false,
    working: false,
    uncertain: false,
    error: null,
    operationId: null,
    operation: null,
  };
  props = {
    cwd: "/repo",
    target: { isCurrent: () => true, apply: vi.fn().mockResolvedValue(true) },
    onClose: vi.fn(),
  };
});
afterEach(() => h.slots.forEach((s) => s.cleanup?.()));
it("never applies a listed result until an explicit use passes fresh verification", async () => {
  render();
  expect(h.check).not.toHaveBeenCalled();
  expect(props.target!.apply).not.toHaveBeenCalled();
  click(S.use);
  await settle();
  expect(h.check).toHaveBeenCalledExactlyOnceWith(location);
  expect(props.target!.apply).toHaveBeenCalledExactlyOnceWith(location.path);
  expect(props.onClose).toHaveBeenCalledOnce();
});

it("shows the completed location in the receipt and applies it only through a current catalogue record", async () => {
  const result = {
    kind: "operation",
    action: "create",
    operationId: "created",
    settled: true,
    state: "ready",
    location,
  };
  h.state.operationId = result.operationId;
  h.state.operation = result;
  h.state.locations = [location];
  expect(renderToStaticMarkup(render())).toContain(S.states.ready);
  expect(props.target!.apply).not.toHaveBeenCalled();
  const receipt = nodes(render()).find((n) => n.type === "section")!;
  const useResult = nodes(receipt).find(
    (n) => n.type === "button" && n.props.children === S.use,
  )!;
  const invoke = useResult.props.onClick as () => void;
  h.state.locations = [];
  invoke();
  await settle();
  expect(h.check).not.toHaveBeenCalled();
  h.state.locations = [location];
  invoke();
  await settle();
  expect(h.check).toHaveBeenCalledExactlyOnceWith(location);
  expect(props.target!.apply).toHaveBeenCalledExactlyOnceWith(location.path);
});

it("management without a draft can archive owned locations but cannot apply a folder", () => {
  props.target = null;
  expect(button(S.use)).toBeUndefined();
  expect(button(S.inspect)).toBeUndefined();
  expect(button(S.archive).props.disabled).toBe(false);
  click(S.archive);
  const review = nodes(render()).find((n) => n.type === WorktreeRecycleReview)!;
  expect(review.props.selection).toEqual({
    action: "archive",
    record: location,
  });
  expect(h.check).not.toHaveBeenCalled();
  expect(props.onClose).not.toHaveBeenCalled();
});
it("never offers archive to adopted or uncertain material, nor use/forget to archived records", () => {
  click(S.manageView);
  h.state.locations = [{ ...location, ownership: "existing" }];
  expect(
    nodes(render()).some(
      (n) => n.type === "button" && n.props.children === S.archive,
    ),
  ).toBe(false);
  h.state.locations = [];
  h.state.archives = [
    {
      id: location.id,
      revision: 2,
      originalPath: location.path,
      retainedPath: "/kept/one",
      repositoryRoot: "/repo",
      branch: "feature",
      headOid: location.headOid,
      ownership: "created",
      availability: "verified",
    },
  ];
  const labels = nodes(render())
    .filter((n) => n.type === "button")
    .map((n) => n.props.children);
  expect(labels).toContain(S.restore);
  expect(labels).not.toContain(S.use);
  expect(labels).not.toContain(S.forget);
});
it("a stale archive click cannot select a newer record with the same ID", () => {
  click(S.manageView);
  const old = button(S.archive).props.onClick as () => void;
  h.state.locations = [{ ...location, revision: 2 }];
  old();
  expect(nodes(render()).some((n) => n.type === WorktreeRecycleReview)).toBe(
    false,
  );
});
it("unknown maintenance retains cancel and query while its real gate is active", () => {
  h.state.operationId = "moving";
  h.state.operation = {
    kind: "operation",
    operationId: "moving",
    action: "archive",
    maintenanceActive: true,
    state: "unknown",
    settled: true,
    cancelRequested: true,
    code: "cancelled",
    originalPath: "/tree",
    retainedPath: "/keep/tree",
  };
  h.state.uncertain = true;
  h.state.maintenanceLocked = true;
  const html = renderToStaticMarkup(render());
  expect(html).toContain(S.recycleUnknown);
  expect(html).not.toContain(S.errors.cancelled);
  expect(button(S.recycleCancelRequest)).toBeDefined();
  expect(
    nodes(render()).some(
      (n) => n.type === "summary" && n.props.children === S.review,
    ),
  ).toBe(false);
});
it("does not claim a draft changed solely because maintenance temporarily blocks its use", async () => {
  h.state.operationId = "moving";
  h.state.operation = {
    kind: "operation",
    operationId: "moving",
    action: "archive",
    state: "running",
    maintenanceActive: true,
    settled: false,
    cancelRequested: false,
  };
  h.state.maintenanceLocked = true;
  h.interactionLocked = true;
  props.target = {
    isCurrent: () => !h.interactionLocked,
    apply: vi.fn(),
  };
  const html = renderToStaticMarkup(render());
  expect(html).toContain(S.maintenanceHeld);
  expect(html).not.toContain(S.changed);
  expect(button(S.use).props.disabled).toBe(true);
  click(S.use); // Even a retained handler must not bypass the existing gate.
  await settle();
  expect(h.check).not.toHaveBeenCalled();
  expect(props.target.apply).not.toHaveBeenCalled();
});
it("reveals a genuinely retired draft after maintenance, while legacy locking is not mistaken for maintenance", () => {
  let owned = true;
  props.target = {
    isCurrent: () => owned && !h.interactionLocked,
    apply: vi.fn(),
  };
  h.state.maintenanceLocked = true;
  h.interactionLocked = true;
  expect(renderToStaticMarkup(render())).not.toContain(S.changed);
  owned = false;
  h.state.maintenanceLocked = false;
  h.interactionLocked = false;
  expect(renderToStaticMarkup(render())).toContain(S.changed);
  expect(button(S.use).props.disabled).toBe(true);
  h.interactionLocked = true;
  expect(renderToStaticMarkup(render())).toContain(S.changed);
  expect(button(S.use).props.disabled).toBe(true);
});
it("a late location check cannot apply after its original draft departs", async () => {
  let done!: (v: typeof location) => void;
  let current = true;
  props.target = { isCurrent: () => current, apply: vi.fn() };
  h.check.mockReturnValueOnce(
    new Promise((r) => {
      done = r;
    }),
  );
  click(S.use);
  current = false;
  done(location);
  await settle();
  expect(props.target!.apply).not.toHaveBeenCalled();
  expect(props.onClose).not.toHaveBeenCalled();
  expect(renderToStaticMarkup(render())).toContain(S.changed);
});
it("a departed dialog does not close a replacement dialog after applying", async () => {
  let done!: (v: boolean) => void;
  props.target = {
    isCurrent: () => true,
    apply: vi.fn(
      () =>
        new Promise<boolean>((r) => {
          done = r;
        }),
    ),
  };
  click(S.use);
  await settle();
  props.target = { isCurrent: () => true, apply: vi.fn() };
  render();
  done(true);
  await settle();
  expect(props.onClose).not.toHaveBeenCalled();
});
it("forgets only after a second explicit choice and never restores it from the old operation", async () => {
  h.state.operationId = "operation";
  h.state.operation = {
    kind: "operation",
    action: "create",
    maintenanceActive: false,
    state: "ready",
    settled: true,
    location,
  };
  click(S.manageView);
  click(S.forget);
  expect(h.forget).not.toHaveBeenCalled();
  click(S.forget, 1);
  await settle();
  expect(h.forget).toHaveBeenCalledExactlyOnceWith(location);
  h.state.locations = [];
  click(S.backToLocation);
  expect(
    nodes(render()).filter(
      (n) => n.type === "button" && n.props.children === S.use,
    ),
  ).toHaveLength(0);
});
it("shows unknown operation recovery and keeps the ordinary-folder fallback", () => {
  h.state.operationId = "lost";
  h.state.operation = { kind: "unknownOperation", operationId: "lost" };
  h.state.uncertain = true;
  const html = renderToStaticMarkup(render());
  expect(html).toContain(S.unknownId);
  expect(html).toContain(S.unknown);
  expect(html).toContain("同一文件夹里的对话共享文件");
  expect(button(S.ordinary).props.disabled).toBe(false);
  expect(button(S.inspect).props.disabled).toBe(true);
  expect(button(S.check).props.disabled).toBe(false);
});
it("shows one warning for a stored unknown result and preserves distinct errors", () => {
  h.state.operationId = "lost";
  h.state.operation = { kind: "unknownOperation", operationId: "lost" };
  h.state.uncertain = true;
  h.state.error = S.unknown;
  const warnings = () =>
    nodes(render()).filter((node) => node.props.children === S.unknown);
  expect(warnings()).toHaveLength(1);
  expect(warnings()[0].props.role).toBe("alert");
  const heading = () =>
    nodes(render()).find((node) => node.type === "strong")?.props.children;
  expect(heading()).toBe(S.keepLocation);
  expect(renderToStaticMarkup(render())).not.toContain(S.unknownId);
  expect(button(S.check).props.disabled).toBe(false);
  expect(button(S.inspect).props.disabled).toBe(true);
  h.state.error = S.checkFailed;
  expect(heading()).toBe(S.unknownId);
  expect(warnings()).toHaveLength(1);
  const summary = nodes(render()).find(
    (node) => node.props.className === "worktree-operation-summary",
  );
  expect(nodes(summary).some((n) => n.props.children === S.unknown)).toBe(true);
  expect(
    nodes(render()).find((n) => n.props.role === "alert")?.props.children,
  ).toBe(S.checkFailed);
});
it("explains the repository gate and folds preserved paths for a settled unknown operation", () => {
  h.state.operationId = "unknown-archive";
  h.state.operation = {
    kind: "operation",
    operationId: "unknown-archive",
    action: "archive",
    state: "unknown",
    settled: true,
    maintenanceActive: false,
    originalPath: "/project/previous-location",
    retainedPath: "/project/retained-location",
  };
  h.state.uncertain = true;
  const descriptionId = button(S.inspect).props["aria-describedby"];
  expect(typeof descriptionId).toBe("string");
  expect(button(S.inspect).props.disabled).toBe(true);
  expect(button(S.ordinary).props.disabled).toBe(false);
  expect(button(S.check).props.disabled).toBe(false);
  const elements = nodes(render());
  expect(
    elements.find((item) => item.props.id === descriptionId),
  ).toBeDefined();
  const disclosure = elements.find(
    (item) =>
      item.type === "details" &&
      nodes(item.props.children as ReactNode).some(
        (child) =>
          child.type === "summary" && child.props.children === S.review,
      ),
  );
  expect(disclosure).toBeDefined();
  expect(disclosure?.props.open).toBeFalsy();
  expect(renderToStaticMarkup(disclosure)).toContain(
    "/project/previous-location",
  );
  expect(renderToStaticMarkup(disclosure)).toContain(
    "/project/retained-location",
  );
  expect(h.acknowledge).not.toHaveBeenCalled();
  expect(props.target!.apply).not.toHaveBeenCalled();
});

it("keeps repository choice available when there is no unresolved operation", () => {
  expect(button(S.inspect).props.disabled).toBe(false);
  expect(button(S.inspect).props["aria-describedby"]).toBeUndefined();
});

it("shows the confirmed reason for a rejected creation without presenting success", () => {
  h.state.operationId = "rejected";
  h.state.operation = {
    kind: "operation",
    action: "create",
    maintenanceActive: false,
    state: "failed",
    settled: true,
    code: "targetExists",
  };
  const html = renderToStaticMarkup(render());
  expect(html).toContain(S.errors.targetExists);
  expect(html).toContain(S.states.failed);
  expect(html).not.toContain(S.states.ready);
});
it("preserves unknown after a cancellation left material instead of claiming no creation began", () => {
  h.state.operationId = "cancelled-after-mkdir";
  h.state.operation = parseWorktreeReply({
    kind: "operation",
    action: "create",
    maintenanceActive: false,
    operationId: "cancelled-after-mkdir",
    state: "unknown",
    settled: true,
    cancelRequested: true,
    code: "cancelled",
    targetPath: "/repo/possibly-created",
  });
  h.state.uncertain = true;
  const html = renderToStaticMarkup(render());
  expect(html).toContain(S.states.unknown);
  expect(html).toContain(S.unknownRetained);
  expect(html).toContain("/repo/possibly-created");
  expect(html).not.toContain("未开始创建");
  expect(html).not.toContain(S.errors.cancelled);
  expect(button(S.inspect).props.disabled).toBe(true);
});
it("only a confirmed pre-creation cancellation describes creation as not started", () => {
  h.state.operationId = "cancel-before-start";
  h.state.operation = parseWorktreeReply({
    kind: "operation",
    action: "create",
    maintenanceActive: false,
    operationId: "cancel-before-start",
    state: "cancelled",
    settled: true,
    cancelRequested: true,
    code: "cancelled",
  });
  const html = renderToStaticMarkup(render());
  expect(html).toContain(S.states.cancelled);
  expect(html).toContain(S.errors.cancelled);
  expect(html).not.toContain(S.states.unknown);
});
const nextRepository = {
  inspectionId: "fresh",
  root: "/other",
  repositoryRoot: "/other",
  kind: "main",
  head: { oid: location.headOid, branch: "refs/heads/main" },
  trees: [],
  blockers: [],
};
function previousCreate(
  state: "cancelled" | "failed",
  code?: string,
  operationId = "previous",
) {
  h.state.operationId = operationId;
  h.state.operation = parseWorktreeReply({
    kind: "operation",
    action: "create",
    operationId,
    state,
    settled: true,
    maintenanceActive: false,
    cancelRequested: state === "cancelled",
    code,
    targetPath: "/repo/target",
  });
  h.pick.mockResolvedValue(nextRepository.root);
}
it.each([
  ["cancelled", undefined],
  ["failed", "targetExists"],
  ["failed", "invalidRef"],
  ["failed", "changed"],
  ["failed", "waitExpired"],
] as const)(
  "marks only the prior %s creation after another repository passes inspection (%s)",
  async (state, code) => {
    previousCreate(state, code);
    const labels = () => nodes(render()).map((n) => n.props.children);
    let finish!: (result: typeof nextRepository) => void;
    h.inspect.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    click(S.inspect);
    await settle();
    expect(h.inspect).toHaveBeenCalledExactlyOnceWith(nextRepository.root);
    expect(labels()).toContain(S.reselectRepository);
    finish(nextRepository);
    await settle();
    const form = nodes(render()).find((n) => n.props.inspection);
    expect(form?.props.inspection).toBe(nextRepository);
    expect(form?.props.disabled).toBe(false);
    expect(labels()).not.toContain(S.reselectRepository);
    expect(labels()).toContain(`上次创建 · ${S.states[state]}`);
    expect(labels()).toContain("/repo/target");
    if (code)
      expect(labels()).toContain(
        code === "waitExpired" ? S.createCheckTimedOut : S.errors[code],
      );
    expect(button(S.check).props.disabled).toBe(false);
    expect(h.create).not.toHaveBeenCalled();
    expect(props.target!.apply).not.toHaveBeenCalled();
    h.state.uncertain = true;
    expect(labels()).toContain(S.unknown);
    h.state.uncertain = false;
    h.interactionLocked = true;
    expect(labels()).toContain(S.reselectRepository);
    h.interactionLocked = false;
    h.state.maintenanceLocked = true;
    expect(labels()).toContain(S.maintenanceHeld);
    expect(labels()).toContain(S.reselectRepository);
    h.state.maintenanceLocked = false;
    previousCreate(state, code, "newer");
    expect(labels()).toContain(S.reselectRepository);
  },
);
it("keeps an old expiry as history and gives guidance for a new expiry", async () => {
  previousCreate("failed", "inspectionExpired");
  const labels = () => nodes(render()).map((n) => n.props.children);
  expect(labels()).toContain(S.errors.inspectionExpired);
  h.inspect.mockResolvedValueOnce(nextRepository);
  click(S.inspect);
  await settle();
  expect(labels()).not.toContain(S.errors.inspectionExpired);
  expect(labels()).toContain("上次仓库检查已过期。");
  previousCreate("failed", "inspectionExpired", "new-expiry");
  expect(labels()).toContain(S.errors.inspectionExpired);
  expect(labels()).toContain(S.reselectRepository);
});
it("keeps the initial guidance when picking is cancelled or inspection fails or is blocked", async () => {
  previousCreate("cancelled");
  h.pick.mockResolvedValueOnce(null);
  h.inspect
    .mockRejectedValueOnce(new Error(S.unavailable))
    .mockResolvedValueOnce({
      ...nextRepository,
      blockers: ["bare"],
    });
  const labels = () => nodes(render()).map((n) => n.props.children);
  for (let attempt = 0; attempt < 3; attempt++) {
    click(S.inspect);
    await settle();
    expect(h.inspect).toHaveBeenCalledTimes(attempt);
    expect(labels()).toContain(S.states.cancelled);
    expect(labels()).toContain(S.reselectRepository);
    if (attempt === 1) expect(labels()).toContain(S.unavailable);
  }
  expect(h.create).not.toHaveBeenCalled();
});
it("requires explicit review of unknown materials and never presents them as usable", async () => {
  h.state.operationId = "unknown";
  h.state.operation = {
    kind: "operation",
    action: "create",
    maintenanceActive: false,
    operationId: "unknown",
    state: "unknown",
    settled: true,
    targetPath: "/possible",
  };
  h.state.uncertain = true;
  const disclosure = nodes(render()).find(
    (item) => item.props.className === "worktree-operation-details",
  )!;
  expect(disclosure.type).toBe("details");
  expect(disclosure.props.open).toBeFalsy();
  expect(
    nodes(disclosure.props.children as ReactNode).find(
      (item) =>
        item.type === "button" && item.props.children === S.confirmReview,
    ),
  ).toBeDefined();
  expect(h.acknowledge).not.toHaveBeenCalled();
  expect(renderToStaticMarkup(render())).toContain(S.reviewNote);
  click(S.confirmReview);
  await settle();
  expect(h.acknowledge).toHaveBeenCalledExactlyOnceWith("unknown");
  h.state.locations = [];
  h.state.materials = [
    { operationId: "unknown", path: "/possible", repositoryRoot: "/repo" },
  ];
  expect(
    nodes(render()).some(
      (n) => n.type === "button" && n.props.children === S.use,
    ),
  ).toBe(false);
});
it("displays a fixed mapped failure from a fresh location check", async () => {
  h.check.mockRejectedValueOnce(new Error(S.errors.inspectionExpired));
  click(S.use);
  await settle();
  expect(renderToStaticMarkup(render())).toContain(S.errors.inspectionExpired);
  expect(props.target!.apply).not.toHaveBeenCalled();
});
it("lets an unknown target be inspected through its canonical repository, without applying it", async () => {
  h.state.locations = [];
  h.state.materials = [
    { operationId: "lost", path: "/trees/target", repositoryRoot: "/repo" },
  ];
  const result = {
    inspectionId: "new-check",
    root: "/trees/target",
    repositoryRoot: "/repo",
    kind: "linked",
    head: { oid: "a".repeat(40), branch: "refs/heads/x" },
    trees: [{ path: "/trees/target", branch: "refs/heads/x", locked: false }],
    blockers: [],
  };
  h.inspect.mockResolvedValue(result);
  click(S.check);
  await settle();
  expect(h.inspect).toHaveBeenCalledExactlyOnceWith("/trees/target");
  expect(
    nodes(render()).find((n) => n.props.inspection)?.props.inspection,
  ).toEqual(result);
  expect(props.target!.apply).not.toHaveBeenCalled();
});

it("shows a rejected destination instead of claiming another creation is pending", async () => {
  h.state.materials = [
    { operationId: "earlier", path: location.path, repositoryRoot: "/repo" },
  ];
  h.inspect.mockResolvedValue({
    inspectionId: "repo",
    root: location.path,
    repositoryRoot: "/repo",
    kind: "main",
    head: { oid: location.headOid, branch: "refs/heads/main" },
    trees: [{ path: location.path, branch: location.branch, locked: false }],
    blockers: [],
  });
  click(S.check);
  await settle();
  const form = () => nodes(render()).find((n) => n.props.inspection);
  const input = {
    inspectionId: "repo",
    parentPath: "C:\\工作",
    directoryName: "NUL.txt",
    branch: { kind: "new", name: "feature", startOid: location.headOid },
  } as const;
  h.create.mockRejectedValueOnce(new Error(S.blockers.unsafePath));
  (form()!.props.onCreate as (input: WorktreeCreate) => void)(input);
  await settle();
  const alert = () => nodes(render()).find((n) => n.props.role === "alert");
  expect(alert()?.props.children).toBe(S.blockers.unsafePath);
  expect(form()?.props.disabled).toBe(false);
  h.create.mockResolvedValueOnce(undefined);
  (form()!.props.onCreate as (input: WorktreeCreate) => void)({
    ...input,
    directoryName: "新 位置",
  });
  await settle();
  expect(alert()).toBeUndefined();
});
it("dispatches a prepared form once and retires it after the exact success", async () => {
  h.state.materials = [
    { operationId: "earlier", path: location.path, repositoryRoot: "/repo" },
  ];
  h.inspect.mockResolvedValue({
    inspectionId: "repo",
    root: location.path,
    repositoryRoot: "/repo",
    kind: "main",
    head: { oid: location.headOid, branch: "refs/heads/main" },
    trees: [{ path: location.path, branch: location.branch, locked: false }],
    blockers: [],
  });
  click(S.check);
  await settle();
  const form = () => nodes(render()).find((n) => n.props.inspection);
  const submit = form()!.props.onCreate as (input: WorktreeCreate) => void;
  const input = {
    inspectionId: "repo",
    parentPath: "/repo",
    directoryName: "linked",
    branch: { kind: "new", name: "feature", startOid: location.headOid },
  } as const;
  h.create.mockImplementation(async () => {
    h.state = {
      ...h.state,
      operationId: "creation",
      operation: null,
      working: true,
    };
  });
  submit(input);
  submit(input);
  expect(h.create).toHaveBeenCalledOnce();
  expect(form()?.props.disabled).toBe(true);
  h.state.working = false;
  h.state.operation = {
    kind: "operation",
    action: "create",
    operationId: "creation",
    state: "ready",
    settled: true,
    location,
  };
  expect(form()).toBeUndefined();
  expect(props.target!.apply).not.toHaveBeenCalled();
});

it.each([
  {
    root: "/trees/target",
    repositoryRoot: "/another",
    trees: [{ path: "/trees/target", branch: null, locked: false }],
  },
  {
    root: "/another-target",
    repositoryRoot: "/repo",
    trees: [{ path: "/trees/target", branch: null, locked: false }],
  },
  { root: "/trees/target", repositoryRoot: "/repo", trees: [] },
])(
  "rejects a material inspected under another repository, target or registration: %j",
  async (mismatch) => {
    h.state.locations = [];
    h.state.materials = [
      { operationId: "lost", path: "/trees/target", repositoryRoot: "/repo" },
    ];
    h.inspect.mockResolvedValue({
      inspectionId: "other",
      ...mismatch,
      kind: "linked",
      head: { oid: "a".repeat(40), branch: null },
      blockers: [],
    });
    click(S.check);
    await settle();
    expect(nodes(render()).some((n) => n.props.inspection)).toBe(false);
    expect(props.target!.apply).not.toHaveBeenCalled();
  },
);

it("unknown archives offer a pure location check but no restore/use/forget permission", async () => {
  const archive = {
    ...location,
    originalPath: location.path,
    retainedPath: "/kept/one",
    availability: "unknown",
  };
  h.state.locations = [];
  h.state.archives = [archive];
  props.target = null;
  const oldCheck = button(S.checkArchive).props.onClick as () => void;
  expect(button(S.restore).props.disabled).toBe(true);
  click(S.restore);
  expect(nodes(render()).some((n) => n.type === WorktreeRecycleReview)).toBe(
    false,
  );
  expect(
    nodes(render()).some(
      (n) => n.props.children === S.use || n.props.children === S.forget,
    ),
  ).toBe(false);
  oldCheck();
  await settle();
  expect(h.checkArchive).toHaveBeenCalledExactlyOnceWith(archive);
  h.state.archives = [{ ...archive, availability: "verified" }];
  expect(button(S.restore).props.disabled).toBe(false);
  click(S.restore);
  expect(
    nodes(render()).find((n) => n.type === WorktreeRecycleReview)?.props
      .selection,
  ).toEqual({ action: "restore", record: (h.state.archives as object[])[0] });
});
it("offers permanent deletion only for a verified created archive, not ordinary or unknown records", () => {
  const archive = {
    id: location.id,
    revision: 2,
    originalPath: location.path,
    retainedPath: "/kept/one",
    repositoryRoot: location.repositoryRoot,
    branch: location.branch,
    headOid: location.headOid,
    ownership: "created",
    availability: "verified",
  };
  h.state.archives = [archive];
  expect(button(S.removal.open)).toBeUndefined();
  expect(button(S.use).props.disabled).toBe(false);
  click(S.manageView);
  const actions = nodes(render()).filter(
    (n) => n.type === "button" && n.props.children === S.removal.open,
  );
  expect(actions).toHaveLength(1);
  expect(actions[0].props.disabled).toBe(false);
  h.state.archives = [{ ...archive, availability: "unknown" }];
  expect(button(S.removal.open).props.disabled).toBe(true);
  expect(button(S.use)).toBeUndefined();
  click(S.backToLocation);
  expect(button(S.use).props.disabled).toBe(false);
});

it("switching from an unsubmitted delete review to restore retires the old review rather than leaving both active", () => {
  const { path, ...rest } = location;
  h.state.locations = [];
  h.state.archives = [
    { ...rest, revision: 2, originalPath: path, retainedPath: "/kept/one" },
  ];
  click(S.manageView);
  click(S.removal.open);
  expect(
    nodes(render()).filter((n) => n.type === WorktreeRemovalReview),
  ).toHaveLength(1);
  click(S.restore);
  expect(
    nodes(render()).filter((n) => n.type === WorktreeRemovalReview),
  ).toHaveLength(0);
  expect(
    nodes(render()).filter((n) => n.type === WorktreeRecycleReview),
  ).toHaveLength(1);
});

it("recovery management works without a draft target and rejects an old recovery row after the catalog changes", () => {
  props.target = null;
  h.state.recoveries = [removalRecovery];
  const list = nodes(render()).find((n) => n.type === WorktreeRecoveries)!;
  const open = list.props.onRecover as (r: unknown) => void;
  open(removalRecovery);
  const form = nodes(render()).find((n) => n.type === WorktreeRecoveryForm)!;
  expect(form.props.recovery).toBe(removalRecovery);
  expect((form.props.current as () => boolean)()).toBe(true);
  h.state.recoveries = [{ ...removalRecovery, revision: 2 }];
  render();
  expect((form.props.current as () => boolean)()).toBe(false);
  (form.props.onClose as () => void)();
  render();
  open(removalRecovery);
  expect(nodes(render()).some((n) => n.type === WorktreeRecoveryForm)).toBe(
    false,
  );
});
it("unverified recoveries have a check action but no usable location or enabled restore action", () => {
  const onRecover = vi.fn(),
    onCheck = vi.fn();
  const tree = WorktreeRecoveries({
    recoveries: [{ ...removalRecovery, availability: "unknown" }],
    disabled: false,
    recoveryDisabled: false,
    onRecover,
    onCheck,
  });
  const actions = nodes(tree).filter((n) => n.type === "button");
  expect(
    actions.find((n) => n.props.children === S.recovery.open)?.props.disabled,
  ).toBe(true);
  (
    actions.find((n) => n.props.children === S.recovery.open)?.props
      .onClick as () => void
  )();
  expect(onRecover).not.toHaveBeenCalled();
  expect(
    actions.some(
      (n) => n.props.children === S.use || n.props.children === S.forget,
    ),
  ).toBe(false);
  (
    actions.find((n) => n.props.children === S.removal.check)?.props
      .onClick as () => void
  )();
  expect(onCheck).toHaveBeenCalledOnce();
});

it("shows one exact unknown-result explanation while retaining maintenance and query controls", () => {
  h.state.operationId = preparedRemoval.operationId;
  h.state.operation = {
    ...preparedRemoval,
    state: "unknown",
    settled: true,
    maintenanceActive: false,
  };
  h.state.uncertain = true;
  const html = renderToStaticMarkup(render());
  expect(html.split(S.removal.reviewNote)).toHaveLength(2);
  expect(html).not.toContain(S.removal.unknown);
  expect(html).toContain(S.check);
});

it("an exact failed recovery receipt explains missingRecovery without exposing raw backend text", () => {
  h.state.operationId = "failed-recovery";
  h.state.operation = parseWorktreeReply({
    kind: "operation",
    action: "recover",
    operationId: "failed-recovery",
    state: "failed",
    settled: true,
    maintenanceActive: false,
    cancelRequested: false,
    code: "missingRecovery",
  });
  const html = renderToStaticMarkup(render());
  expect(html).toContain("请先重新核验恢复副本");
  expect(html).not.toContain("missingRecovery");
  expect(html).not.toContain(S.unavailable);
});
it.each(["escape", "cancel"])(
  "dismisses the exact row's removal review via %s and returns focus without forgetting",
  async (route) => {
    click(S.manageView);
    click(S.forget);
    const confirm = button(S.forget, 1).props.onClick as () => void;
    const focus = vi.fn(),
      menu = { open: true, querySelector: () => ({ focus }) };
    const row = { querySelector: () => menu };
    if (route === "escape") {
      const control = nodes(render()).find(
        (node) => node.type === "li" && node.key === location.id,
      )!;
      const stop = vi.fn(),
        prevent = vi.fn();
      (control.props.onKeyDownCapture as (event: unknown) => void)({
        key: "Escape",
        nativeEvent: { isComposing: false },
        currentTarget: row,
        stopPropagation: stop,
        preventDefault: prevent,
      });
      expect(stop).toHaveBeenCalledOnce();
      expect(prevent).toHaveBeenCalledOnce();
    } else {
      (button("取消").props.onClick as (event: unknown) => void)({
        currentTarget: { closest: () => row },
      });
    }
    confirm();
    await settle();
    expect(menu.open).toBe(false);
    expect(focus).toHaveBeenCalledOnce();
    expect(h.forget).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  },
);
it("checks a previously missing location without silently applying it to the draft", async () => {
  const absent = { ...location, availability: "missing" };
  h.state.locations = [absent];
  click(S.check);
  await settle();
  expect(h.check).toHaveBeenCalledExactlyOnceWith(absent);
  expect(props.target!.apply).not.toHaveBeenCalled();
  expect(props.onClose).not.toHaveBeenCalled();
});

it.each(["archive", "restore"] as const)(
  "gives a confirmed %s timeout its own next step",
  (action) => {
    h.state.operationId = "moving";
    h.state.operation = {
      kind: "operation",
      operationId: "moving",
      action,
      maintenanceActive: false,
      state: "cancelled",
      settled: true,
      cancelRequested: true,
      code: "cancelled",
      originalPath: "/tree",
      retainedPath: "/keep/tree",
    };
    h.state.recycleTimedOut = true;
    const html = renderToStaticMarkup(render());
    expect(html).toContain(
      action === "archive" ? "归档准备超时" : "恢复准备超时",
    );
    expect(html).toContain(
      action === "archive"
        ? "重新选择“归档并保留文件”"
        : "重新选择“恢复原位置”",
    );
    expect(html).not.toContain(S.cancelRequested);
  },
);
