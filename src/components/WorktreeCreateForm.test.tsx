import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactNode,
  type ReactElement,
} from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { WorktreeCreateForm } from "./WorktreeCreateForm";
import { WORKTREE_STRINGS as S } from "../runtime/worktree_strings";
import { deferred } from "../runtime/extension_inventory.test-support";
import type { WorktreeRefs } from "../runtime/worktree_types";
const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as {
    value?: unknown;
    deps?: readonly unknown[];
    cleanup?: () => void;
  }[],
  effects: [] as (() => void)[],
  refs: vi.fn(),
  choose: vi.fn(),
}));
vi.mock("../runtime/worktrees", () => ({ worktrees: { refs: h.refs } }));
vi.mock("../runtime/dialogs", () => ({ chooseDirectory: h.choose }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useId: () => "field-" + h.cursor++,
  useState: (initial: unknown) => {
    const slot = (h.slots[h.cursor++] ??= { value: initial });
    return [
      slot.value,
      (next: unknown) => {
        slot.value = typeof next === "function" ? next(slot.value) : next;
      },
    ];
  },
  useRef: (initial: unknown) =>
    (h.slots[h.cursor++] ??= { value: { current: initial } }).value,
  useEffect: (run: () => void | (() => void), deps: readonly unknown[]) => {
    const slot = (h.slots[h.cursor++] ??= {});
    if (
      !slot.deps ||
      deps.some((dep, index) => !Object.is(dep, slot.deps?.[index]))
    ) {
      slot.deps = deps;
      h.effects.push(() => {
        slot.cleanup?.();
        slot.cleanup = run() || undefined;
      });
    }
  },
}));
type Control = ReactElement<Record<string, unknown>>;
function collect(node: ReactNode): Control[] {
  const out: Control[] = [];
  Children.forEach(node, (child) => {
    if (isValidElement<Record<string, unknown>>(child))
      out.push(child, ...collect(child.props.children as ReactNode));
  });
  return out;
}
let props: ComponentProps<typeof WorktreeCreateForm>;
const row = (name: string, oid = "b", inUse = false) => ({
  ref: "refs/heads/" + name,
  oid: oid.repeat(40),
  inUse,
});
function view() {
  h.cursor = 0;
  const nodes = collect(WorktreeCreateForm(props));
  h.effects.splice(0).forEach((run) => run());
  return nodes;
}
const control = (type: string, index = 0) =>
  view().filter((node) => node.type === type)[index];
const button = (text: string) =>
  view().find(
    (node) => node.type === "button" && node.props.children === text,
  )!;
const change = (item: Control, value: string) =>
  (item.props.onChange as (event: unknown) => void)({
    target: { value },
    currentTarget: { value },
  });
const tick = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
beforeEach(() => {
  h.cursor = 0;
  h.slots = [];
  h.effects = [];
  h.refs.mockReset();
  h.choose.mockResolvedValue("/elsewhere");
  props = {
    inspection: {
      inspectionId: "inspection",
      root: "/repo",
      repositoryRoot: "/repo",
      kind: "main",
      head: { oid: "a".repeat(40), branch: "main" },
      trees: [],
      blockers: [],
    },
    current: () => true,
    disabled: false,
    onCreate: vi.fn(),
    onAdopt: vi.fn(),
  };
});
it("reads the first branch page once, retries and pages on demand without choosing a branch or switching the draft", async () => {
  h.refs
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({
      refs: [row("busy", "a", true)],
      nextCursor: "next",
    })
    .mockResolvedValueOnce({
      refs: [row("busy", "a", true), row("choice")],
      nextCursor: null,
    });
  change(control("select"), "existing");
  view();
  await tick();
  expect(h.refs).toHaveBeenCalledExactlyOnceWith("inspection", undefined);
  (button("重试读取分支").props.onClick as () => void)();
  await tick();
  expect(control("option", 3).props.disabled).toBe(true);
  (button(S.more).props.onClick as () => void)();
  await tick();
  expect(h.refs).toHaveBeenLastCalledWith("inspection", "next");
  expect(
    view().filter(
      (n) =>
        n.type === "option" &&
        n.props.value === "a".repeat(40) + ":refs/heads/busy",
    ),
  ).toHaveLength(1);
  expect(control("select", 1).props.value).toBe("");
  expect(props.onCreate).not.toHaveBeenCalled();
  expect(props.onAdopt).not.toHaveBeenCalled();
});
it("keeps the chosen source pinned on refresh and prevents a moved branch from silently becoming HEAD", async () => {
  const entry = row("feature");
  h.refs
    .mockResolvedValueOnce({ refs: [entry], nextCursor: null })
    .mockResolvedValueOnce({ refs: [row("feature", "c")], nextCursor: null });
  change(control("select"), "existing");
  view();
  await tick();
  change(control("select", 1), entry.oid + ":" + entry.ref);
  props = { ...props, branchVersion: "created:ready" };
  view();
  await tick();
  expect(control("option", 3).props.disabled).toBe(true);
  change(control("select"), "new");
  view();
  change(control("input"), "new-feature");
  change(control("input", 1), "new-location");
  (button(S.selectParent).props.onClick as () => void)();
  await tick();
  expect(button(S.create).props.disabled).toBe(true);
  (control("form").props.onSubmit as (e: unknown) => void)({
    preventDefault() {},
  });
  expect(props.onCreate).not.toHaveBeenCalled();
  change(control("select", 1), "");
  expect(button(S.create).props.disabled).toBe(false);
  (control("form").props.onSubmit as (e: unknown) => void)({
    preventDefault() {},
  });
  expect(props.onCreate).toHaveBeenCalledWith(
    expect.objectContaining({
      inspectionId: "inspection",
      branch: { kind: "new", name: "new-feature", startOid: "a".repeat(40) },
    }),
  );
});
it("does not revive a previous branch page when forgetting the completed location clears the receipt", async () => {
  const first = row("feature", "b");
  const moved = row("feature", "c");
  h.refs
    .mockResolvedValueOnce({ refs: [first], nextCursor: null })
    .mockResolvedValueOnce({ refs: [moved], nextCursor: null });
  (button("读取分支").props.onClick as () => void)();
  await tick();
  change(control("select", 1), first.oid + ":" + first.ref);
  change(control("input"), "feature-copy");
  change(control("input", 1), "new-location");
  (button(S.selectParent).props.onClick as () => void)();
  await tick();
  expect(button(S.create).props.disabled).toBe(false);
  props = { ...props, branchVersion: "created:ready" };
  expect(button(S.create).props.disabled).toBe(true);
  props = { ...props, branchVersion: undefined };
  expect(button(S.create).props.disabled).toBe(true);
  (control("form").props.onSubmit as (e: unknown) => void)({
    preventDefault() {},
  });
  expect(props.onCreate).not.toHaveBeenCalled();
  (button("读取分支").props.onClick as () => void)();
  await tick();
  expect(button(S.create).props.disabled).toBe(true);
  change(control("select", 1), moved.oid + ":" + moved.ref);
  (control("form").props.onSubmit as (e: unknown) => void)({
    preventDefault() {},
  });
  expect(props.onCreate).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      branch: { kind: "new", name: "feature-copy", startOid: moved.oid },
    }),
  );
});
it("discards the first result after leaving the form and starts again on explicit return", async () => {
  const late = deferred<WorktreeRefs>();
  h.refs
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ refs: [], nextCursor: null });
  change(control("select"), "existing");
  view();
  await tick();
  const locations = view().find(
    (node) =>
      node.type === "button" &&
      node.props["aria-controls"] &&
      node.props.children !== "新建",
  )!;
  (locations.props.onClick as () => void)();
  view();
  late.resolve({ refs: [row("late")], nextCursor: null });
  await tick();
  expect(
    view().some(
      (n) => n.type === "option" && String(n.props.value).includes("late"),
    ),
  ).toBe(false);
  (button("新建").props.onClick as () => void)();
  view();
  await tick();
  expect(h.refs).toHaveBeenCalledTimes(2);
  expect(
    view().some((n) => n.props.children === "没有可选择的本地分支。"),
  ).toBe(true);
});
