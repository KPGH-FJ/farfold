import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { expect, it, vi } from "vitest";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { NewConversationLocationBar } from "./NewConversationLocationBar";
import { WorkLocationPicker } from "./WorkLocationPicker";
import { WorktreePreparationControl } from "./WorktreePreparationControl";

type BarProps = ComponentProps<typeof NewConversationLocationBar>;
type Element = ReactElement<Record<string, unknown>>;
const path = "/projects/未完成方案";
function setup(overrides: Partial<BarProps> = {}) {
  const props = {
    folder: path,
    active: true,
    disabled: false,
    preparationDisabled: false,
    onPick: vi.fn(),
    onClear: vi.fn(),
    beginWorkLocation: vi.fn(),
    beginPreparation: vi.fn(),
    folderRecovery: {
      folder: path,
      message: "请恢复文件夹或更换位置。",
      onRecheck: vi.fn(),
    },
    ...overrides,
  };
  function walk(value: ReactNode): Element[] {
    return Children.toArray(value).flatMap((child) =>
      isValidElement<Record<string, unknown>>(child)
        ? [child, ...walk(child.props.children as ReactNode)]
        : [],
    );
  }
  const elements = walk(NewConversationLocationBar(props));
  const button = (label: string) =>
    elements.find(
      (node) =>
        node.type === "button" &&
        (node.props.children === label || node.props["aria-label"] === label),
    );
  return { props, elements, button };
}

it("keeps the unavailable folder identifiable and routes each explicit recovery action to its own owner", () => {
  const { props, elements, button } = setup();
  expect(elements.some((node) => node.props.title === path)).toBe(true);
  expect(elements.some((node) => node.props.children === "未完成方案")).toBe(
    true,
  );
  expect(
    elements.some(
      (node) => node.props.children === props.folderRecovery!.message,
    ),
  ).toBe(true);
  expect(
    elements.some((node) => node.type === WorktreePreparationControl),
  ).toBe(false);
  const worktrees = elements.find((node) => node.type === WorkLocationPicker)!;
  expect(worktrees.props).toMatchObject({
    cwd: path,
    disabled: false,
    begin: props.beginWorkLocation,
  });
  (button(W.changeFolder)!.props.onClick as () => void)();
  expect(props.onPick).toHaveBeenCalledOnce();
  expect(props.onClear).not.toHaveBeenCalled();
  expect(props.folderRecovery!.onRecheck).not.toHaveBeenCalled();
  (button("重新检查")!.props.onClick as () => void)();
  expect(props.folderRecovery!.onRecheck).toHaveBeenCalledOnce();
  (button(W.clearFolder)!.props.onClick as () => void)();
  expect(props.onClear).toHaveBeenCalledOnce();
  expect(props.beginPreparation).not.toHaveBeenCalled();
  expect(props.beginWorkLocation).not.toHaveBeenCalled();
});
it("ignores a late error from another folder, including after clearing the selection", () => {
  for (const folder of ["/other/new", null]) {
    const { elements, button } = setup({ folder });
    expect(button("重新检查")).toBeUndefined();
    expect(elements.some((node) => node.props.role === "status")).toBe(false);
    expect(
      elements.some((node) => node.type === WorktreePreparationControl),
    ).toBe(!!folder);
    expect(
      elements.some((node) => node.props["aria-label"] === W.locationOptions),
    ).toBe(true);
    expect(button(folder ? W.changeFolder : W.folder)).toBeDefined();
  }
});
it("retains the activity, draft and duplicate-check guards while recovering", () => {
  for (const override of [{ active: false }, { disabled: true }]) {
    const { elements, button } = setup(override);
    expect(button(W.changeFolder)?.props.disabled).toBe(true);
    expect(button(W.clearFolder)?.props.disabled).toBe(true);
    expect(button("重新检查")?.props.disabled).toBe(true);
    expect(
      elements.find((node) => node.type === WorkLocationPicker)?.props.disabled,
    ).toBe(true);
  }
  const { button } = setup({
    folderRecovery: {
      folder: path,
      message: "已不可用",
      rechecking: true,
      onRecheck: vi.fn(),
    },
  });
  expect(button("正在检查…")?.props.disabled).toBe(true);
  expect(button(W.changeFolder)?.props.disabled).toBe(false);
});
