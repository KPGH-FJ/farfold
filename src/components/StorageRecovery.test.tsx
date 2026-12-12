import { beforeEach, expect, it, vi } from "vitest";
import { isValidElement, type ReactNode } from "react";
const h = vi.hoisted(() => ({
  states: [] as unknown[],
  cursor: 0,
  refCursor: 0,
  refs: [] as { current: unknown }[],
  effects: [] as (() => (() => void) | void)[],
  invoke: vi.fn(),
  open: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (initial: unknown) =>
    (h.refs[h.refCursor++] ??= { current: initial }),
  useState: (initial: unknown) => {
    const index = h.cursor++;
    if (index >= h.states.length) h.states.push(initial);
    return [
      h.states[index],
      (value: unknown) => {
        h.states[index] = value;
      },
    ];
  },
  useEffect: (effect: () => (() => void) | void) => {
    h.effects.push(effect);
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: h.open }));
import { StorageRecovery, StorageStartup } from "./StorageRecovery";
import { StorageRestore } from "./StorageRestore";
import { StorageDatabaseRestore } from "./StorageDatabaseRestore";
import { STRINGS } from "../runtime/strings";
const S = STRINGS.storageRecovery;
function renderStartup() {
  h.cursor = 0;
  h.refCursor = 0;
  return StorageStartup({ children: "editable application" });
}
function panel(onRetry = async () => {}) {
  h.cursor = 0;
  h.refCursor = 0;
  return StorageRecovery({ message: "fixture failure", onRetry });
}
function elements(
  node: ReactNode,
): { type: unknown; props: Record<string, unknown> }[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  return [
    node as { type: unknown; props: Record<string, unknown> },
    ...elements(node.props.children),
  ];
}
function text(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(text).join(" ");
  return isValidElement<{ children?: ReactNode }>(node)
    ? text(node.props.children)
    : "";
}
function click(tree: ReactNode, label: string) {
  const button = elements(tree).find(
    (node) => node.type === "button" && node.props.children === label,
  );
  expect(button).toBeDefined();
  (button!.props.onClick as () => void)();
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
beforeEach(() => {
  h.states = [];
  h.cursor = 0;
  h.effects = [];
  h.refs = [];
  h.refCursor = 0;
  h.invoke.mockReset();
  h.open.mockReset();
});

it("keeps editable children absent until the backend confirms readiness", async () => {
  h.invoke.mockResolvedValue({
    ready: false,
    issue: { kind: "corrupt" },
    dataDirectory: "/fixture",
  });
  expect(renderStartup()).not.toBe("editable application");
  h.effects[0]();
  await tick();
  const blocked = renderStartup();
  expect(isValidElement(blocked) && blocked.type).toBe(StorageRecovery);
  h.invoke.mockResolvedValue({
    ready: true,
    issue: null,
    dataDirectory: "/fixture",
  });
  if (!isValidElement<{ onRetry: () => Promise<void> }>(blocked))
    throw new Error("recovery expected");
  await blocked.props.onRetry();
  expect(renderStartup()).toBe("editable application");
  expect(h.invoke.mock.calls.map(([name]) => name)).toEqual([
    "storage_recovery_status",
    "storage_recovery_retry",
  ]);
});
it("offers recovery when startup reports an incompatible storage format", async () => {
  h.invoke.mockResolvedValue({
    ready: false,
    issue: { kind: "unsupported" },
    dataDirectory: "/fixture",
  });
  renderStartup();
  h.effects[0]();
  await tick();
  const blocked = renderStartup();
  expect(isValidElement(blocked) && blocked.type).toBe(StorageRecovery);
  expect(
    isValidElement<{ message: string }>(blocked) && blocked.props.message,
  ).toBe("这份资料与当前版本不兼容。请先保存恢复副本。");
  expect(h.invoke.mock.calls.map(([command]) => command)).toEqual([
    "storage_recovery_status",
  ]);
});
it("does not mount an editable app after a lost startup receipt", async () => {
  h.invoke.mockRejectedValue(new Error("lost receipt"));
  renderStartup();
  h.effects[0]();
  await tick();
  expect(isValidElement(renderStartup())).toBe(true);
  expect(renderStartup()).not.toBe("editable application");
});
it.each([
  null,
  {},
  { ready: "true", dataDirectory: "/fixture" },
  { ready: true },
])(
  "keeps recovery available without a valid startup status (%j)",
  async (status) => {
    h.invoke.mockResolvedValue(status);
    renderStartup();
    h.effects[0]();
    await tick();

    const view = renderStartup();
    expect(isValidElement(view) && view.type).toBe(StorageRecovery);
    expect(
      isValidElement<{ message: string }>(view) && view.props.message,
    ).toBe(S.issues.unknown);
  },
);

it("retains the known storage problem across an incomplete retry and opens only after a ready status", async () => {
  h.invoke.mockResolvedValueOnce({
    ready: false,
    issue: { kind: "corrupt" },
    dataDirectory: "/fixture",
  });
  renderStartup();
  h.effects[0]();
  await tick();
  const view = renderStartup();
  if (!isValidElement<{ onRetry: () => Promise<void>; message: string }>(view))
    throw new Error("expected the recovery page");
  expect(view.type).toBe(StorageRecovery);
  expect(view.props.message).toBe(S.issues.corrupt);
  h.invoke.mockResolvedValueOnce(null);
  await expect(view.props.onRetry()).rejects.toThrow(S.issues.unknown);
  const stillBlocked = renderStartup();
  expect(isValidElement(stillBlocked) && stillBlocked.type).toBe(
    StorageRecovery,
  );
  expect(
    isValidElement<{ message: string }>(stillBlocked) &&
      stillBlocked.props.message,
  ).toBe(S.issues.corrupt);

  h.invoke.mockResolvedValueOnce({
    ready: true,
    issue: null,
    dataDirectory: "/fixture",
  });
  await view.props.onRetry();
  expect(renderStartup()).toBe("editable application");
});

it("canceling the destination picker never exports or resets anything", async () => {
  h.open.mockResolvedValue(null);
  click(panel(), S.export);
  await tick();
  expect(h.invoke).not.toHaveBeenCalled();
  expect(text(panel())).not.toContain(S.snapshotSaved);
});
it("acknowledges an unverified file copy distinctly and never invokes a write-to-settings command", async () => {
  h.open.mockResolvedValue("/chosen");
  h.invoke.mockResolvedValue({
    kind: "unverifiedFiles",
    path: "/chosen/recovery",
  });
  click(panel(), S.export);
  await tick();
  expect(h.invoke).toHaveBeenCalledExactlyOnceWith("storage_recovery_export", {
    directory: "/chosen",
  });
  expect(text(panel())).toContain(S.filesSaved);
  expect(text(panel())).not.toContain(S.snapshotSaved);
});
it.each([
  null,
  {},
  { kind: "unverifiedFiles" },
  { kind: "snapshot", path: "relative/copy" },
  { kind: "unverifiedFiles", path: "" },
  { kind: "other", path: "/chosen/copy" },
])(
  "does not confirm a recovery copy without a valid published receipt (%j)",
  async (receipt) => {
    h.open.mockResolvedValue("/chosen");
    h.invoke.mockResolvedValue(receipt);
    click(panel(), S.export);
    await tick();
    const rendered = text(panel());
    expect(rendered).not.toContain(S.snapshotSaved);
    expect(rendered).not.toContain(S.filesSaved);
    expect(rendered).toContain(
      "尚未确认恢复副本是否保存。请检查所选位置，再决定是否重新保存。",
    );
    expect(h.invoke).toHaveBeenCalledExactlyOnceWith(
      "storage_recovery_export",
      {
        directory: "/chosen",
      },
    );
  },
);

it("shows a failed export without a success receipt and permits explicit retry", async () => {
  h.open.mockResolvedValue("/chosen");
  h.invoke.mockRejectedValue("FARFOLD_STORAGE:full:fixture");
  click(panel(), S.export);
  await tick();
  expect(text(panel())).toContain(S.issues.full);
  expect(text(panel())).not.toContain(S.snapshotSaved);
  h.invoke.mockResolvedValue({ kind: "snapshot", path: "/chosen/copy" });
  click(panel(), S.export);
  await tick();
  expect(text(panel())).toContain(S.snapshotSaved);
});
it("reports a busy recovery copy before writing any partial files", async () => {
  h.open.mockResolvedValue("/chosen");
  h.invoke.mockRejectedValue({
    issue: { kind: "busy" },
    partialPath: null,
  });
  click(panel(), S.export);
  await tick();
  const rendered = text(panel());
  expect(rendered).toContain(S.issues.busy);
  expect(rendered).not.toContain(S.partialSaved);
  expect(rendered).not.toContain(S.snapshotSaved);
});

it("blocks repeated actions while an export receipt is pending", async () => {
  h.open.mockResolvedValue("/chosen");
  let complete!: (value: unknown) => void;
  h.invoke.mockReturnValue(
    new Promise((resolve) => {
      complete = resolve;
    }),
  );
  click(panel(), S.export);
  await tick();
  expect(
    elements(panel())
      .filter((n) => n.type === "button")
      .every((n) => n.props.disabled === true),
  ).toBe(true);
  complete({ kind: "snapshot", path: "/chosen/copy" });
  await tick();
  expect(
    elements(panel())
      .filter((n) => n.type === "button")
      .every((n) => n.props.disabled === false),
  ).toBe(true);
});

it("shows the incomplete-copy location and removes the previous successful receipt", async () => {
  h.open.mockResolvedValue("/chosen");
  h.invoke.mockResolvedValueOnce({
    kind: "snapshot",
    path: "/chosen/previous",
  });
  click(panel(), S.export);
  await tick();
  expect(text(panel())).toContain(S.snapshotSaved);
  h.invoke.mockRejectedValueOnce({
    issue: { kind: "full" },
    partialPath: "/chosen/incomplete",
  });
  click(panel(), S.export);
  await tick();
  const rendered = text(panel());
  expect(rendered).toContain(S.exportFull);
  expect(rendered).toContain(S.partialSaved);
  expect(rendered).toContain("/chosen/incomplete");
  expect(rendered).not.toContain(S.snapshotSaved);
  expect(rendered).not.toContain("/chosen/previous");
});
it("does not open two pickers when the same handler is activated before React rerenders", async () => {
  h.open.mockResolvedValue(null);
  const rendered = panel();
  click(rendered, S.export);
  click(rendered, S.export);
  await tick();
  expect(h.open).toHaveBeenCalledTimes(1);
});

it("pending whole database recovery blocks retry but keeps reveal available", async () => {
  const retry = vi.fn(async () => {});
  h.cursor = 0;
  h.refCursor = 0;
  const tree = StorageRecovery({
    message: "interrupted",
    onRetry: retry,
    databaseRecovery: true,
    databaseStatus: {
      id: "a".repeat(48),
      phase: "preparing",
      protectedPath: null,
      retainedPath: "/partial",
      canContinue: false,
      canRestart: false,
    },
  });
  expect(
    elements(tree).find((n) => n.props.children === S.retry)?.props.disabled,
  ).toBe(true);
  click(tree, S.reveal);
  await tick();
  expect(h.invoke).toHaveBeenCalledExactlyOnceWith("storage_recovery_reveal");
  expect(retry).not.toHaveBeenCalled();
});

it("keeps the two recovery choices mutually exclusive until their own review closes", () => {
  function render() {
    h.cursor = 0;
    h.refCursor = 0;
    const nodes = elements(
      StorageRecovery({
        message: "fixture failure",
        onRetry: async () => {},
        restoreKeys: ["unsentWork.v1"],
        databaseRecovery: true,
      }),
    );
    const items = nodes.find((node) => node.type === StorageRestore)!.props;
    const database = nodes.find(
      (node) => node.type === StorageDatabaseRestore,
    )!.props;
    const retry = nodes.find((node) => node.props.children === S.retry)!.props;
    return { items, database, retry };
  }
  for (const [owner, other] of [
    ["items", "database"],
    ["database", "items"],
  ] as const) {
    const choices = render();
    expect(choices[owner].disabled).toBe(false);
    (choices[owner].onBlockChange as (blocked: boolean) => void)(true);
    const reviewing = render();
    expect(reviewing[owner].disabled).toBe(false);
    expect(reviewing[other].disabled).toBe(true);
    expect(reviewing.retry.disabled).toBe(true);
    (reviewing[other].onBlockChange as (blocked: boolean) => void)(false);
    expect(render().retry.disabled).toBe(true);
    (reviewing[owner].onBlockChange as (blocked: boolean) => void)(false);
    expect(render().retry.disabled).toBe(false);
  }
  expect(h.invoke).not.toHaveBeenCalled();
});
