import { isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { LIBRARY } from "../runtime/library_strings";

const h = vi.hoisted(() => ({
  pending: { current: false },
  retrying: false,
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: () => h.pending,
  useState: () => [h.retrying, (value: boolean) => (h.retrying = value)],
}));

import { AgentListStartupError } from "./AgentListStartupError";

function button(node: ReactNode): { disabled: boolean; onClick: () => void } {
  if (!isValidElement<{ children?: ReactNode }>(node))
    throw new Error("Expected the startup error view");
  if (node.type === "button")
    return node.props as { disabled: boolean; onClick: () => void };
  const children = node.props.children;
  return button(Array.isArray(children) ? children[1] : children);
}

it("keeps a failed directory refresh actionable and accepts only one retry at a time", async () => {
  let reject!: (reason: Error) => void;
  const refresh = vi
    .fn()
    .mockImplementationOnce(
      () => new Promise<void>((_, rejectRead) => (reject = rejectRead)),
    )
    .mockResolvedValue(undefined);
  const view = () =>
    AgentListStartupError({ message: "原目录读取失败", refresh });
  const first = button(view());

  first.onClick();
  first.onClick();
  expect(refresh).toHaveBeenCalledOnce();
  expect(button(view()).disabled).toBe(true);
  reject(new Error("controlled directory failure"));
  await vi.waitFor(() => expect(button(view()).disabled).toBe(false));

  expect(JSON.stringify(view())).toContain("原目录读取失败");
  expect(JSON.stringify(view())).toContain(LIBRARY.retry);
  button(view()).onClick();
  expect(refresh).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(button(view()).disabled).toBe(false));
});
