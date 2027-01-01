import { beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from "react";
import { InstallationNotice, MeasureInstallation } from "./InstallationNotice";
import { INSTALLATION_SPACE as S } from "../runtime/installation_strings";

const h = vi.hoisted(() => ({ value: null as unknown, invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: () => [
    h.value,
    (v: unknown) => {
      h.value = v;
    },
  ],
}));
function contents(node: ReactNode): ReactNode[] {
  return Children.toArray(node).flatMap((item) =>
    isValidElement<{ children?: ReactNode }>(item)
      ? [item, ...contents(item.props.children)]
      : [item],
  );
}
beforeEach(() => {
  h.value = null;
  h.invoke.mockReset();
});

it("identifies a separate install, ownership, location, cleanup and shared reserve before downloading", () => {
  const plan = {
    location: "/managed/program",
    reserveMiB: 1024,
    node: { location: "/managed/node", reserveMiB: 256, present: false },
  };
  const render = (data: typeof plan) =>
    contents(InstallationNotice({ reason: "separate", plan: data }));
  const view = render(plan);
  for (const text of [
    S.separate,
    S.manage,
    plan.location,
    S.reserve(1024),
    S.clean,
    plan.node.location,
    S.node(256),
  ])
    expect(view).toContain(text);
  const hasMeasure = (list: ReactNode[]) =>
    list.some((n) => isValidElement(n) && n.type === MeasureInstallation);
  expect(hasMeasure(view)).toBe(false);
  expect(
    hasMeasure(render({ ...plan, node: { ...plan.node, present: true } })),
  ).toBe(true);
  expect(h.invoke).not.toHaveBeenCalled();
  const blocked = contents(
    InstallationNotice({
      reason: "component",
      plan: { ...plan, blocked: "unsupported" },
    }),
  );
  expect(blocked).toContain("unsupported");
  expect(blocked).not.toContain(S.reserve(1024));
});

it("requests only the registered ID on demand and separates actual disk and file lengths", async () => {
  const target = {
    kind: "managed" as const,
    agentId: "sample",
    installationId: "kept",
  };
  const render = () => contents(MeasureInstallation({ target }));
  const button = () =>
    render().find(
      (n) => isValidElement(n) && n.type === "button",
    ) as ReactElement<{ onClick: () => void; disabled: boolean }>;
  h.invoke
    .mockResolvedValueOnce({ fileBytes: 120, diskBytes: 4096 })
    .mockRejectedValueOnce(new Error("private"));
  expect(render()).toContain(S.inspect);
  expect(h.invoke).not.toHaveBeenCalled();
  button().props.onClick();
  expect(button().props.disabled).toBe(true);
  await vi.waitFor(() =>
    expect(render()).toContain(S.actual("4 KiB", "120 B")),
  );
  expect(h.invoke).toHaveBeenCalledExactlyOnceWith("agent_installation_space", {
    target,
  });
  button().props.onClick();
  await vi.waitFor(() => expect(render()).toContain(S.unavailable));
  expect(render()).not.toContain("private");
  expect(render()).not.toContain(S.actual("4 KiB", "120 B"));
});
