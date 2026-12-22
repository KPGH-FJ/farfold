import { beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";

const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as { value?: unknown }[],
  logout: vi.fn(),
  list: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const slot = (h.slots[h.cursor++] ??= { value: initial });
    return [
      slot.value,
      (next: unknown) => {
        slot.value =
          typeof next === "function"
            ? (next as (v: unknown) => unknown)(slot.value)
            : next;
      },
    ];
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.list,
  Channel: class {
    onmessage?: (chunk: unknown) => void;
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../runtime/agents", () => ({
  agentLogout: h.logout,
}));
import { AgentRemoveDialog } from "./AgentRemoveDialog";
import type { Installation } from "./ProgramManager";
import type { AgentCardModel, AgentsState } from "../runtime/agents";
import { STRINGS } from "../runtime/strings";
import { AUTH_ACTIVITY_STRINGS } from "../runtime/auth_strings";

type Element = ReactElement<Record<string, unknown>>;
const card: AgentCardModel = {
  id: "a",
  name: "Agent A",
  description: "",
  status: "connected",
  version: "1.0.0",
  authMethods: [],
  discoveredPath: null,
  registryVersion: null,
  source: "registry",
  installable: true,
  registerable: false,
  custom: false,
  handshake: null,
};
const managedInstall: Installation = {
  id: "m1",
  source: "registry",
  path: "/farfold/programs/one",
  version: "1.0.0",
  managedRoot: "/farfold/programs/one",
  programOnly: true,
  selected: false,
  inUse: false,
  canUninstall: true,
};
const externalInstall: Installation = {
  id: "x1",
  source: "external",
  path: "/opt/agent",
  version: "2.0.0",
  managedRoot: null,
  programOnly: true,
  selected: true,
  inUse: false,
  canUninstall: false,
};
const busyInstall: Installation = {
  id: "m2",
  source: "registry",
  path: "/farfold/programs/in-use",
  version: "0.9.0",
  managedRoot: "/farfold/programs/in-use",
  programOnly: true,
  selected: false,
  inUse: true,
  canUninstall: false,
};
let agents: AgentsState;
let props: ComponentProps<typeof AgentRemoveDialog>;
function render() {
  h.cursor = 0;
  const tree = AgentRemoveDialog(props);
  const elements: Element[] = [];
  const visit = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return;
      elements.push(child);
      visit(child.props.children as ReactNode);
    });
  visit(tree);
  return elements;
}
function text(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) =>
      typeof child === "string"
        ? child
        : isValidElement<{ children: ReactNode }>(child)
          ? text(child.props.children)
          : "",
    )
    .join("");
}
function checkboxes() {
  return render().filter(
    (node) => node.type === "input" && node.props.type === "checkbox",
  );
}
beforeEach(() => {
  h.slots = [];
  h.logout.mockReset();
  h.list.mockReset();
  agents = {
    busy: {},
    errors: {},
    remove: vi.fn(async () => ({ removed: true, keptInstallations: [] })),
  } as unknown as AgentsState;
  props = {
    card,
    agents,
    inventory: {
      items: [managedInstall, externalInstall, busyInstall],
    } as never,
    cwd: "/work",
    canLogout: true,
    logoutConnectionId: "original",
    blocked: false,
    onClose: vi.fn(),
    onRemoved: vi.fn(),
  };
});

it("shows the exact paths of removable and retained programs without listing external ones", () => {
  const removable = "/Team  A/programs/one";
  const retained = "/Team  A/programs/in-use";
  props.inventory.items = [
    { ...managedInstall, path: removable },
    externalInstall,
    { ...busyInstall, path: retained },
  ];
  const paths = render()
    .filter((node) =>
      String(node.props.className).split(" ").includes("program-removal-path"),
    )
    .map((node) => text(node.props.children as ReactNode));
  expect(paths).toHaveLength(2);
  expect(paths[0]).toContain(removable);
  expect(paths[1]).toContain(retained);
  expect(agents.remove).not.toHaveBeenCalled();
});

it("lists only Farfold-managed installs individually and forwards the chosen ones", async () => {
  const nodes = render();
  const all = text(nodes.map((node) => node.props.children as ReactNode));
  expect(all).toContain("/farfold/programs/one");
  expect(all).not.toContain("/opt/agent");
  // An in-use managed install is listed as kept, never with a checkbox.
  expect(all).toContain("/farfold/programs/in-use");
  expect(all).toContain(STRINGS.access.inUse);
  expect(all).toContain(STRINGS.access.removeHistoryNote);
  expect(
    nodes.some(
      (node) =>
        node.type === "legend" &&
        node.props.children === STRINGS.access.removeUninstall,
    ),
  ).toBe(true);
  // Sign-out is offered because the live declaration supports it.
  expect(checkboxes()).toHaveLength(2);

  // Choose the managed install; leave sign-out unchecked.
  (checkboxes()[0].props.onChange as () => void)();
  const confirm = render().find(
    (node) =>
      node.type === "button" &&
      node.props.children === STRINGS.access.confirmRemove,
  )!;
  (confirm.props.onClick as () => void)();
  await Promise.resolve();
  expect(agents.remove).toHaveBeenCalledExactlyOnceWith("a", {
    uninstall: ["m1"],
  });
  expect(h.logout).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(props.onRemoved).toHaveBeenCalledOnce());
});

it("hides sign-out without a supported declaration or live directory", () => {
  props.canLogout = false;
  expect(checkboxes()).toHaveLength(1);
  props.canLogout = true;
  props.cwd = null;
  expect(checkboxes()).toHaveLength(1);
});

function selectSignOut() {
  (checkboxes()[1].props.onChange as (e: unknown) => void)({
    target: { checked: true },
  });
}

function confirmRemoval() {
  const button = render().find(
    (node) =>
      node.type === "button" && node.props.className === "btn btn-danger",
  )!;
  (button.props.onClick as () => void)();
}

function visibleMessage(role: string, value: string) {
  return render().some(
    (node) => node.props.role === role && node.props.children === value,
  );
}

it("keeps access while exit is unresolved and continues the original removal exactly once after confirmed late success", async () => {
  let resolve!: () => void;
  const original = new Promise<void>((yes) => {
    resolve = yes;
  });
  h.logout.mockImplementation((_id, { onOutput }) => {
    onOutput.onmessage({ authStatus: "unknown" });
    return original;
  });
  selectSignOut();
  confirmRemoval();
  expect(visibleMessage("status", AUTH_ACTIVITY_STRINGS.logoutWaiting)).toBe(
    true,
  );
  expect(agents.remove).not.toHaveBeenCalled();
  confirmRemoval();
  expect(h.logout).toHaveBeenCalledOnce();
  resolve();
  await vi.waitFor(() => expect(props.onRemoved).toHaveBeenCalledOnce());
  expect(agents.remove).toHaveBeenCalledExactlyOnceWith("a", { uninstall: [] });
  expect(h.logout).toHaveBeenCalledOnce();
});

it("keeps access when the final exit result after a wait is unconfirmed", async () => {
  let reject!: (reason: unknown) => void;
  const original = new Promise<void>((_, no) => {
    reject = no;
  });
  h.logout.mockImplementation((_id, { onOutput }) => {
    onOutput.onmessage({ authStatus: "unknown" });
    return original;
  });
  selectSignOut();
  confirmRemoval();
  expect(agents.remove).not.toHaveBeenCalled();
  reject(new Error("unconfirmed fixture"));
  await vi.waitFor(() =>
    expect(visibleMessage("alert", STRINGS.access.removeSignOutUnknown)).toBe(
      true,
    ),
  );
  expect(visibleMessage("status", AUTH_ACTIVITY_STRINGS.logoutWaiting)).toBe(
    false,
  );
  expect(agents.remove).not.toHaveBeenCalled();
  expect(props.onRemoved).not.toHaveBeenCalled();
});

it("retries removal without repeating an already-confirmed sign-out", async () => {
  h.logout.mockResolvedValue(undefined);
  agents.remove = vi
    .fn()
    .mockResolvedValueOnce({ removed: false, keptInstallations: [] })
    .mockResolvedValueOnce({ removed: true, keptInstallations: [] });
  selectSignOut();
  confirmRemoval();
  await vi.waitFor(() => expect(agents.remove).toHaveBeenCalledOnce());
  expect.soft(checkboxes()[1].props.checked).toBe(false);
  confirmRemoval();
  await vi.waitFor(() => expect(props.onRemoved).toHaveBeenCalledOnce());
  expect(h.logout).toHaveBeenCalledOnce();
  expect(agents.remove).toHaveBeenCalledTimes(2);
});

it("locks every control while work is in flight", () => {
  props.blocked = true;
  const nodes = render();
  const confirm = nodes.find(
    (node) =>
      node.type === "button" &&
      node.props.children === STRINGS.access.confirmRemove,
  )!;
  expect(confirm.props.disabled).toBe(true);
  (confirm.props.onClick as () => void)();
  expect(agents.remove).not.toHaveBeenCalled();
  expect(
    nodes.some((node) => node.props.children === STRINGS.access.removeBusy),
  ).toBe(true);
});

it("does not close on a partial backend outcome and lets the hub surface kept installs", async () => {
  agents.remove = vi.fn(async () => ({
    removed: false,
    keptInstallations: ["/farfold/programs/one（仍在使用）"],
  }));
  const confirm = render().find(
    (node) =>
      node.type === "button" &&
      node.props.children === STRINGS.access.confirmRemove,
  )!;
  (confirm.props.onClick as () => void)();
  await vi.waitFor(() => expect(agents.remove).toHaveBeenCalledOnce());
  expect(props.onRemoved).not.toHaveBeenCalled();
});

it.each(["selected", "removed"] as const)(
  "requires another review before sign-out or removal when a checked install is %s",
  async (change) => {
    (checkboxes()[0].props.onChange as () => void)();
    (
      checkboxes()[1].props.onChange as (event: {
        target: { checked: boolean };
      }) => void
    )({ target: { checked: true } });
    props = {
      ...props,
      inventory: {
        ...props.inventory,
        items:
          change === "selected"
            ? [{ ...managedInstall, selected: true, canUninstall: false }]
            : [],
      },
    };
    const nodes = render();
    const confirm = nodes.find(
      (node) =>
        node.type === "button" &&
        node.props.children === STRINGS.access.confirmRemove,
    )!;
    (confirm.props.onClick as () => void)();
    await Promise.resolve();
    expect(h.logout).not.toHaveBeenCalled();
    expect(agents.remove).not.toHaveBeenCalled();
    expect(confirm.props.disabled).toBe(true);
    expect(
      text(nodes.map((node) => node.props.children as ReactNode)),
    ).toContain("请取消后重新核对要卸载的程序");
    const cancel = nodes.find(
      (node) =>
        node.type === "button" && node.props.children === STRINGS.access.cancel,
    )!;
    (cancel.props.onClick as () => void)();
    expect(props.onClose).toHaveBeenCalledOnce();
  },
);

it.each(["missing", "unreadable", "current"] as const)(
  "checks the chosen install again before optional account sign-out when the latest list is %s",
  async (latest) => {
    if (latest === "unreadable")
      h.list.mockRejectedValue(new Error("清单读取失败"));
    else h.list.mockResolvedValue(latest === "current" ? [managedInstall] : []);
    (checkboxes()[0].props.onChange as () => void)();
    (
      checkboxes()[1].props.onChange as (event: {
        target: { checked: boolean };
      }) => void
    )({ target: { checked: true } });
    const confirm = render().find(
      (node) =>
        node.type === "button" &&
        node.props.children === STRINGS.access.confirmRemove,
    )!;
    (confirm.props.onClick as () => void)();
    await vi.waitFor(() =>
      expect(h.list).toHaveBeenCalledWith("agent_installations", {
        agentId: card.id,
      }),
    );
    if (latest === "current") {
      await vi.waitFor(() => expect(agents.remove).toHaveBeenCalledOnce());
      expect(h.logout).toHaveBeenCalledExactlyOnceWith(
        card.id,
        expect.objectContaining({
          cwd: "/work",
          expectedConnectionId: "original",
        }),
      );
      expect(agents.remove).toHaveBeenCalledExactlyOnceWith(card.id, {
        uninstall: [managedInstall.id],
      });
      expect(h.list.mock.invocationCallOrder[0]).toBeLessThan(
        h.logout.mock.invocationCallOrder[0],
      );
    } else {
      await vi.waitFor(() =>
        expect(render().some((node) => node.props.role === "alert")).toBe(true),
      );
      expect(h.logout).not.toHaveBeenCalled();
      expect(agents.remove).not.toHaveBeenCalled();
    }
  },
);

it("keeps the original sign-out target when the connection changes during the install review", async () => {
  let finishList!: (items: Installation[]) => void;
  h.list.mockImplementationOnce(
    () =>
      new Promise<Installation[]>((resolve) => {
        finishList = resolve;
      }),
  );
  h.logout.mockImplementation(async (_agentId, { expectedConnectionId }) => {
    if (expectedConnectionId !== props.logoutConnectionId)
      throw new Error("fixture: the reviewed connection has been replaced");
  });
  (checkboxes()[0].props.onChange as () => void)();
  selectSignOut();
  confirmRemoval();
  expect(h.list).toHaveBeenCalledExactlyOnceWith("agent_installations", {
    agentId: card.id,
  });
  expect(h.logout).not.toHaveBeenCalled();

  props = { ...props, logoutConnectionId: "replacement" };
  finishList([managedInstall]);
  await vi.waitFor(() =>
    expect(visibleMessage("alert", STRINGS.access.removeSignOutUnknown)).toBe(
      true,
    ),
  );
  expect(h.logout).toHaveBeenCalledExactlyOnceWith(
    card.id,
    expect.objectContaining({ cwd: "/work", expectedConnectionId: "original" }),
  );
  expect(agents.remove).not.toHaveBeenCalled();
  expect(props.onRemoved).not.toHaveBeenCalled();
});

it.each(["permission", "directory", "process"] as const)(
  "keeps access when the checked sign-out target loses its %s and allows explicit removal without sign-out",
  async (change) => {
    (checkboxes()[1].props.onChange as (event: unknown) => void)({
      target: { checked: true },
    });
    props = {
      ...props,
      canLogout: change !== "permission",
      cwd: change === "directory" ? "/another-project" : props.cwd,
      logoutConnectionId:
        change === "process" ? "replacement" : props.logoutConnectionId,
    };
    const confirm = () =>
      render().find(
        (node) =>
          node.type === "button" &&
          node.props.children === STRINGS.access.confirmRemove,
      )!;
    const blocked = confirm();
    (blocked.props.onClick as () => void)();
    await Promise.resolve();
    expect(agents.remove).not.toHaveBeenCalled();
    expect(h.logout).not.toHaveBeenCalled();
    expect(blocked.props.disabled).toBe(true);
    const signOut = checkboxes().at(-1)!;
    expect(signOut.props.checked).toBe(true);
    (signOut.props.onChange as (event: unknown) => void)({
      target: { checked: false },
    });
    const cleared = confirm();
    expect(cleared.props.disabled).toBe(false);
    (cleared.props.onClick as () => void)();
    await vi.waitFor(() => expect(agents.remove).toHaveBeenCalledOnce());
    expect(h.logout).not.toHaveBeenCalled();
  },
);

it("addresses the same reviewed preparation process when signing out", async () => {
  (checkboxes()[1].props.onChange as (event: unknown) => void)({
    target: { checked: true },
  });
  const confirm = render().find(
    (node) =>
      node.type === "button" &&
      node.props.children === STRINGS.access.confirmRemove,
  )!;
  (confirm.props.onClick as () => void)();
  await vi.waitFor(() => expect(agents.remove).toHaveBeenCalledOnce());
  expect(h.logout).toHaveBeenCalledWith(
    card.id,
    expect.objectContaining({
      cwd: "/work",
      expectedConnectionId: "original",
    }),
  );
});
