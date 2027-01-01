import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type ComponentProps,
} from "react";

const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as unknown[],
  invoke: vi.fn(),
  open: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (initial: unknown) => {
    const index = h.cursor++;
    if (!(index in h.slots)) h.slots[index] = { current: initial };
    return h.slots[index];
  },
  useState: (initial: unknown) => {
    const index = h.cursor++;
    if (!(index in h.slots)) h.slots[index] = initial;
    return [
      h.slots[index],
      (value: unknown) => {
        h.slots[index] =
          typeof value === "function" ? value(h.slots[index]) : value;
      },
    ];
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: h.open }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
import {
  ProgramManager,
  type Installation,
  type ProgramInventory,
} from "./ProgramManager";
import { agentSetupProgram } from "./AgentSetupProgram";
import type { AgentCardModel, AgentsState } from "../runtime/agents";
import { ProgramChangeReview } from "./ProgramChangeReview";
import { AGENT_REDESIGN as U } from "../runtime/agent_redesign_strings";
import { STRINGS } from "../runtime/strings";
import { ACCESS_STRINGS } from "../runtime/access_strings";
import { R5_PROGRAM_STRINGS as R } from "../runtime/r5_program_strings";

type Element = ReactElement<Record<string, unknown>>;
function elements(tree: ReactNode): Element[] {
  const nodes: Element[] = [];
  Children.forEach(tree, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return;
    if (
      typeof child.type === "function" &&
      child.type.name === "DangerConfirm"
    ) {
      nodes.push(
        child,
        ...elements(
          (child.type as (p: Record<string, unknown>) => ReactNode)(
            child.props,
          ) as ReactNode,
        ),
      );
      return;
    }
    nodes.push(child, ...elements(child.props.children as ReactNode));
  });
  return nodes;
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
let card: AgentCardModel;
let agents: AgentsState;
let inventory: ProgramInventory;
let selectedId: string;
const select = vi.fn();
const S = STRINGS.access;
function record(id: string, version: string, managed: boolean): Installation {
  return {
    id,
    source: managed ? "registry" : "external",
    path: `/programs/${id}`,
    version,
    managedRoot: managed ? `/programs/${id}` : null,
    programOnly: true,
    selected: id === selectedId,
    inUse: false,
    canUninstall: managed && id !== selectedId,
  };
}
function refreshItems() {
  inventory.items = [
    {
      ...record("component", "0.0.34", true),
      programOnly: false,
      selected: true,
    },
    record("external", "0.80.5", false),
    record("candidate", "0.81.0", true),
  ];
}
function render(extra: Partial<ComponentProps<typeof ProgramManager>> = {}) {
  h.cursor = 0;
  return elements(ProgramManager({ card, agents, inventory, ...extra }));
}
function row(id: string) {
  return render().find(
    (node) => node.props.className === "program-row" && node.key === id,
  )!;
}
function choose(id: string) {
  return elements(row(id).props.children as ReactNode).find(
    (node) => node.type === "button" && node.props.children === S.select,
  );
}
function button(
  label: string,
  extra: Partial<ComponentProps<typeof ProgramManager>> = {},
) {
  return render(extra).find(
    (node) => node.type === "button" && node.props.children === label,
  )!;
}
function review(extra: Partial<ComponentProps<typeof ProgramManager>> = {}) {
  return render(extra).find((node) => node.type === ProgramChangeReview)!;
}
function confirmChange(
  extra: Partial<ComponentProps<typeof ProgramManager>> = {},
) {
  const confirm = review(extra);
  expect(confirm).toBeDefined();
  (confirm.props.onConfirm as () => void)();
}
async function settled() {
  for (let i = 0; i < 8; i++) {
    render();
    await Promise.resolve();
  }
}
beforeEach(() => {
  h.slots = [];
  vi.clearAllMocks();
  selectedId = "external";
  card = {
    id: "versioned-program",
    name: "Example",
    description: "",
    status: "connected",
    version: "0.0.34",
    authMethods: [],
    discoveredPath: "/programs/external",
    registryVersion: null,
    source: "registry",
    installable: true,
    registerable: false,
    custom: false,
    handshake: null,
    programEnv: "PROGRAM_PATH",
    programPath: "/programs/external",
  };
  inventory = {
    items: [],
    loading: false,
    error: null,
    refresh: vi.fn(async () => refreshItems()),
  };
  refreshItems();
  select.mockImplementation(
    async (_agentId: string, installationId: string) => {
      selectedId = installationId;
      return true;
    },
  );
  agents = {
    busy: {},
    errors: {},
    installProgress: {},
    selectInstallation: select,
    refresh: vi.fn(async () => {}),
  } as unknown as AgentsState;
});

it("shows the current program first and puts other installations behind one management disclosure", () => {
  const nodes = render();
  const header = nodes.find(
    (node) => node.props.className === "program-manager-heading s-head-row",
  )!;
  expect(
    elements(header.props.children as ReactNode).some(
      (node) => node.type === "h3" && node.props.children === R.currentProgram,
    ),
  ).toBe(true);
  expect(
    elements(header.props.children as ReactNode).some(
      (node) => node.type === "button" && node.props.children === S.retry,
    ),
  ).toBe(true);
  const current = nodes.find(
    (node) => node.props.className === "program-current",
  )!;
  expect(
    elements(current.props.children as ReactNode)
      .filter((node) => node.props.className === "program-row")
      .map((node) => node.key),
  ).toEqual(["external"]);
  const management = nodes.find(
    (node) => node.props.className === "program-installation-management",
  )!;
  expect(management.type).toBe("details");
  expect(management.props.open).not.toBe(true);
  const rows = elements(management.props.children as ReactNode).filter(
    (node) => node.props.className === "program-row",
  );
  expect(rows.map((node) => node.key)).toEqual(["component", "candidate"]);
  expect(rows.map((node) => node.props["data-selected"])).toEqual([
    true,
    false,
  ]);
  expect(nodes.some((node) => node.props.children === S.programReady)).toBe(
    false,
  );
  // Connections are transparent: no explicit disconnect affordance exists.
  expect(
    nodes.some(
      (node) =>
        typeof node.props.children === "string" &&
        node.props.children.includes("断开"),
    ),
  ).toBe(false);
  // Unused managed programs stay uninstallable while connected; the
  // backend releases safe idle connections itself.
  expect(
    nodes.some(
      (node) => node.type === "button" && node.props.children === S.uninstall,
    ),
  ).toBe(true);
  expect(choose("candidate")?.props.className).toBe("btn btn-primary");
  expect(choose("external")).toBeUndefined();
  expect(choose("component")).toBeUndefined();
  expect(select).not.toHaveBeenCalled();
});

it("shows the direct launch in the update confirmation instead of a retained companion", () => {
  card = { ...card, programEnv: null, programPath: "/programs/direct" };
  inventory.items = [
    { ...record("external", "0.9.8", true), selected: true },
    {
      ...record("direct", "0.9.13", true),
      selected: true,
      programOnly: false,
    },
  ];
  const props = { onInstall: vi.fn().mockResolvedValue(true) };

  const current = render(props).find(
    (node) => node.props.className === "program-current",
  )!;
  expect(
    elements(current.props.children as ReactNode)
      .filter((node) => node.props.className === "program-row")
      .map((node) => node.key),
  ).toEqual(["direct"]);
  expect(row("external").props["data-selected"]).toBe(false);
  expect(
    elements(row("external").props.children as ReactNode).some(
      (node) => node.props.className === "program-selected",
    ),
  ).toBe(false);
  (button(STRINGS.install.update, props).props.onClick as () => void)();
  expect(review(props).props.change).toMatchObject({
    current: "0.9.13 · /programs/direct",
  });
});

it("keeps version, external ownership, and location together in closed installation details", () => {
  const nodes = elements(row("external").props.children as ReactNode);
  const details = nodes.find(
    (node) =>
      node.type === "details" && node.props.className === "program-path",
  )!;
  expect(details.props.open).not.toBe(true);
  const detailNodes = elements(details.props.children as ReactNode);
  expect(
    detailNodes.some((node) => node.props.children === R.installationDetails),
  ).toBe(true);
  expect(detailNodes.some((node) => node.props.children === S.external)).toBe(
    true,
  );
  expect(
    detailNodes.some((node) =>
      Children.toArray(node.props.children as ReactNode).includes("0.80.5"),
    ),
  ).toBe(true);
  expect(
    detailNodes.some((node) => node.props.children === "/programs/external"),
  ).toBe(true);
  expect(choose("external")).toBeUndefined();
  expect(h.invoke).not.toHaveBeenCalled();
});

it("uses the shared reviewed installation action and respects its missing-input gate", async () => {
  card.status = "installed";
  const onInstall = vi.fn(async () => {});
  agents.install = vi.fn(async () => true);
  const update = (disabled: boolean) =>
    render({ onInstall, installDisabled: disabled }).find(
      (node) =>
        node.type === "button" && node.props.children === S.componentUpdate,
    )!;
  expect(update(true).props.disabled).toBe(true);
  (update(true).props.onClick as () => void)();
  expect(onInstall).not.toHaveBeenCalled();
  expect(agents.install).not.toHaveBeenCalled();
  expect(update(false).props.disabled).toBe(false);
  (update(false).props.onClick as () => void)();
  expect(onInstall).not.toHaveBeenCalled();
  confirmChange({ onInstall });
  expect(onInstall).toHaveBeenCalledTimes(1);
  expect(agents.install).not.toHaveBeenCalled();
});

it.each([
  ["version", { registryVersion: "0.0.36" }],
  ["entry", { registryId: "replacement" }],
  ["availability", { installable: false }],
  ["platform", { platformAvailable: false }],
] as const)("invalidates an update when the catalog %s changes", (_, next) => {
  card.registryId = "original";
  card.registryVersion = "0.0.35";
  card.platformAvailable = true;
  const onInstall = vi.fn(async () => true);
  (button(S.componentUpdate, { onInstall }).props.onClick as () => void)();
  const prior = review({ onInstall });
  expect(prior.props.valid).toBe(true);
  card = { ...card, ...next };
  const refreshed = review({ onInstall });
  expect(refreshed.props.valid).toBe(false);
  (prior.props.onConfirm as () => void)();
  (refreshed.props.onConfirm as () => void)();
  expect(onInstall).not.toHaveBeenCalled();
});

it("keeps local selection valid when only the catalog changes", async () => {
  card.registryVersion = "0.0.35";
  (choose("candidate")!.props.onClick as () => void)();
  card = { ...card, registryVersion: null, installable: false };
  expect(review().props.valid).toBe(true);
  confirmChange();
  expect(select).toHaveBeenCalledExactlyOnceWith(card.id, "candidate");
  await settled();
});

it("shows downloaded bytes for this installation and retains its original cancellation target", () => {
  card.status = "installed";
  agents.busy[card.id] = "install";
  agents.cancelInstall = vi.fn();
  agents.installProgress = {
    [card.id]: { stage: "download", bytes: 3145728, total: null },
    unrelated: { stage: "download", bytes: 1024, total: 4096 },
  };
  const progress = () => render().find((node) => node.props.role === "status")!;
  expect(Children.toArray(progress().props.children as ReactNode)).toContain(
    "下载中… 已下载 3 MiB",
  );
  agents.installProgress[card.id] = {
    stage: "download",
    bytes: 4194304,
    total: 8388608,
  };
  expect(Children.toArray(progress().props.children as ReactNode)).toContain(
    "下载中… 4 MiB / 8 MiB",
  );
  const cancel = elements(progress().props.children as ReactNode).find(
    (node) => node.type === "button",
  )!;
  (cancel.props.onClick as () => void)();
  expect(agents.cancelInstall).toHaveBeenCalledExactlyOnceWith(card.id);
  agents.installProgress[card.id].stage = "extract";
  expect(Children.toArray(progress().props.children as ReactNode)).toContain(
    STRINGS.install.stages.extract,
  );
  expect(
    Children.toArray(progress().props.children as ReactNode),
  ).not.toContain("下载中… 4 MiB / 8 MiB");
  expect(select).not.toHaveBeenCalled();
});

it("shows the new program separately and offers explicit selection while connected", () => {
  const candidate = row("candidate");
  expect(
    elements(candidate.props.children as ReactNode).some(
      (node) => node.props.children === "0.81.0",
    ),
  ).toBe(true);
  expect(
    elements(candidate.props.children as ReactNode).some(
      (node) => node.props.children === S.notSelected,
    ),
  ).toBe(true);
  // Selecting releases safe idle connections itself; no disconnect step.
  expect(choose("candidate")?.props.disabled).toBe(false);
  expect(choose("external")).toBeUndefined();
  expect(select).not.toHaveBeenCalled();
});

it("keeps the original selected until checking completes and supports explicit selection back", async () => {
  card.status = "installed";
  const check = deferred();
  select.mockImplementationOnce(
    async (_agentId: string, installationId: string) => {
      await check.promise;
      selectedId = installationId;
      return true;
    },
  );
  (choose("candidate")!.props.onClick as () => void)();
  confirmChange();
  expect(select).toHaveBeenCalledExactlyOnceWith(card.id, "candidate");
  expect(choose("external")).toBeUndefined();
  expect(choose("candidate")?.props.disabled).toBe(true);
  check.resolve();
  await settled();
  expect(choose("candidate")).toBeUndefined();
  expect(choose("external")?.props.disabled).toBe(false);
  (choose("external")!.props.onClick as () => void)();
  confirmChange();
  await settled();
  expect(select).toHaveBeenLastCalledWith(card.id, "external");
  expect(choose("external")).toBeUndefined();
  expect(choose("candidate")?.props.disabled).toBe(false);
});

it("keeps an applied program selection when reading the Agent list fails and retries only the lists", async () => {
  card.status = "installed";
  const refresh = vi.mocked(agents.refresh);
  refresh.mockRejectedValueOnce(new Error("catalog read fixture"));
  (choose("candidate")!.props.onClick as () => void)();
  confirmChange();
  await settled();
  expect(review()).toBeUndefined();
  expect(selectedId).toBe("candidate");
  expect(
    render().some(
      (node) =>
        node.props.role === "alert" &&
        node.props.children === STRINGS.agents.errors.refreshFailed,
    ),
  ).toBe(true);
  (button(S.retry).props.onClick as () => void)();
  await settled();
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(select).toHaveBeenCalledTimes(1);
  expect(render().some((node) => node.props.role === "alert")).toBe(false);
});

it("shows the connection owner's list error in program settings and reloads it without reconnecting", async () => {
  card.status = "installed";
  const onConnect = vi.fn(async () => {
    agents.loadError = STRINGS.agents.errors.refreshFailed;
  });
  const extra = { onConnect };
  vi.mocked(agents.refresh).mockImplementation(async () => {
    agents.loadError = null;
  });
  (button(U.programCheck, extra).props.onClick as () => void)();
  await settled();
  expect(agents.refresh).not.toHaveBeenCalled();
  expect(
    render(extra).some(
      (node) =>
        node.props.role === "alert" &&
        node.props.children === STRINGS.agents.errors.refreshFailed,
    ),
  ).toBe(true);
  (button(S.retry, extra).props.onClick as () => void)();
  await settled();
  expect(agents.refresh).toHaveBeenCalledOnce();
  expect(onConnect).toHaveBeenCalledOnce();
  expect(render(extra).some((node) => node.props.role === "alert")).toBe(false);
});

it("keeps both programs and the old selection when checking a candidate fails", async () => {
  card.status = "installed";
  select.mockRejectedValueOnce(new Error("候选程序检查未完成，原选择已保留"));
  (choose("candidate")!.props.onClick as () => void)();
  confirmChange();
  await settled();
  expect(
    render().some(
      (node) =>
        node.props.role === "alert" &&
        node.props.children === "候选程序检查未完成，原选择已保留",
    ),
  ).toBe(true);
  expect(choose("external")).toBeUndefined();
  expect(choose("candidate")?.props.disabled).toBe(false);
  expect(inventory.items).toHaveLength(3);
});

it.each([
  { state: "being refreshed", loading: true, error: null },
  {
    state: "unconfirmed after a failed refresh",
    loading: false,
    error: "清单读取失败",
  },
])(
  "retains old records but blocks changes while the list is $state",
  async ({ loading, error }) => {
    card.status = "installed";
    const uninstall = elements(
      row("candidate").props.children as ReactNode,
    ).find(
      (node) => node.type === "button" && node.props.children === S.uninstall,
    )!;
    (uninstall.props.onClick as () => void)();
    inventory.loading = loading;
    inventory.error = error;
    const onInstall = vi.fn(async () => true);
    const controls = [
      choose("candidate")!,
      button(S.uninstallConfirm),
      button(S.componentUpdate, { onInstall }),
      button(STRINGS.install.chooseProgram),
    ];
    for (const control of controls) {
      expect(control.props.disabled).toBe(true);
      (control.props.onClick as () => void)();
    }
    await settled();
    expect(inventory.items).toHaveLength(3);
    expect(choose("external")).toBeUndefined();
    expect(select).not.toHaveBeenCalled();
    expect(h.invoke).not.toHaveBeenCalled();
    expect(h.open).not.toHaveBeenCalled();
    expect(onInstall).not.toHaveBeenCalled();

    inventory.loading = false;
    inventory.error = null;
    expect(choose("candidate")!.props.disabled).toBe(false);
    expect(button(S.componentUpdate, { onInstall }).props.disabled).toBe(false);
  },
);

it("preserves the selected program and the explicit confirmation when selection returns false", async () => {
  card.status = "installed";
  const uninstall = elements(row("candidate").props.children as ReactNode).find(
    (node) => node.type === "button" && node.props.children === S.uninstall,
  )!;
  (uninstall.props.onClick as () => void)();
  expect(button(S.uninstallConfirm)).toBeDefined();
  select.mockImplementationOnce(async () => {
    agents.errors[card.id] = "候选程序检查未完成，原选择已保留";
    return false;
  });
  (choose("candidate")!.props.onClick as () => void)();
  confirmChange();
  await settled();
  expect(choose("external")).toBeUndefined();
  expect(choose("candidate")!.props.disabled).toBe(false);
  expect(button(S.uninstallConfirm)).toBeDefined();
  expect(agents.refresh).not.toHaveBeenCalled();
  expect(
    render().some((node) => node.props.children === agents.errors[card.id]),
  ).toBe(true);
});

it("checks the current program once and keeps a failed connection factual", async () => {
  card.status = "installed";
  const onConnect = vi.fn(async () => {
    throw new Error("连接检查未完成");
  });
  const connect = (disabled = false) =>
    button(U.programCheck, {
      onConnect,
      connectDisabled: disabled,
      showHeading: false,
    });
  expect(
    render({ onConnect }).filter(
      (node) => node.props.children === U.programCheck,
    ),
  ).toHaveLength(1);
  (connect(true).props.onClick as () => void)();
  expect(onConnect).not.toHaveBeenCalled();
  (connect().props.onClick as () => void)();
  await settled();
  expect(onConnect).toHaveBeenCalledOnce();
  expect(card.status).toBe("installed");
  expect(
    render({ onConnect }).some(
      (node) => node.props.children === "连接检查未完成",
    ),
  ).toBe(true);
  expect(connect().props.disabled).toBe(false);
  expect(select).not.toHaveBeenCalled();
});

it("selects another installation while connected; safe idle connections end on the backend", async () => {
  (choose("candidate")!.props.onClick as () => void)();
  confirmChange();
  await settled();
  expect(select).toHaveBeenCalledExactlyOnceWith(card.id, "candidate");
  expect(choose("candidate")).toBeUndefined();
  expect(choose("external")?.props.disabled).toBe(false);
  card.status = "installed";
  inventory.loading = true;
  expect(choose("external")!.props.disabled).toBe(true);
  inventory.loading = false;
  expect(choose("external")!.props.disabled).toBe(false);
});

it("keeps a pending uninstall confirmation from deleting a newly selected installation", () => {
  card.status = "installed";
  const uninstall = elements(row("candidate").props.children as ReactNode).find(
    (node) => node.type === "button" && node.props.children === S.uninstall,
  )!;
  (uninstall.props.onClick as () => void)();
  expect(button(S.uninstallConfirm).props.disabled).toBe(false);
  selectedId = "candidate";
  refreshItems();
  const confirm = button(S.uninstallConfirm);
  expect(confirm.props.disabled).toBe(true);
  (confirm.props.onClick as () => void)();
  expect(h.invoke).not.toHaveBeenCalled();
  expect(choose("candidate")).toBeUndefined();
});

it("offers no disconnect affordance even when the installation inventory cannot be read", () => {
  inventory.error = "清单读取失败";
  const nodes = render();
  expect(
    nodes.some(
      (node) =>
        typeof node.props.children === "string" &&
        node.props.children.includes("断开"),
    ),
  ).toBe(false);
  // The unreadable inventory still locks destructive changes.
  expect(choose("candidate")!.props.disabled).toBe(true);
  inventory.error = null;
  expect(choose("candidate")!.props.disabled).toBe(false);
  expect(select).not.toHaveBeenCalled();
});

it.each([true, false])(
  "blocks an installed Agent with missing required programs even when the inventory has a current record (%s)",
  async (hasCurrent) => {
    card.status = "installed";
    if (!hasCurrent) inventory.items = [];
    const onConnect = vi.fn(async () => {});
    const onInstall = vi.fn(async () => true);
    const extra = { prerequisitesReady: false, onConnect, onInstall };
    const nodes = render(extra);
    const pending = nodes.find(
      (node) => node.props.children === R.preparationRequired,
    )!;
    expect(pending.props.className).toBe("program-not-selected");
    expect(nodes.some((node) => node.props.children === S.prepared)).toBe(
      false,
    );
    const connect = button(U.programCheck, extra);
    expect(connect.props.disabled).toBe(true);
    expect(connect.props.className).toBe("btn btn-ghost");
    (connect.props.onClick as () => void)();
    expect(onConnect).not.toHaveBeenCalled();
    expect(button(S.retry, extra).props.disabled).toBe(false);
    (button(S.retry, extra).props.onClick as () => void)();
    expect(inventory.refresh).toHaveBeenCalledOnce();
    expect(button(S.componentUpdate, extra).props.disabled).toBe(false);
    (button(S.componentUpdate, extra).props.onClick as () => void)();
    confirmChange(extra);
    expect(onInstall).toHaveBeenCalledOnce();
    await settled();
    const prepared = { ...extra, prerequisitesReady: true };
    expect(button(U.programCheck, prepared).props.disabled).toBe(false);
    (button(U.programCheck, prepared).props.onClick as () => void)();
    await settled();
    expect(onConnect).toHaveBeenCalledOnce();
  },
);

it("does not mislabel a confirmed connection when a prerequisite needs preparation", () => {
  const extra = { prerequisitesReady: false };
  const nodes = render(extra);
  expect(nodes.some((node) => node.props.children === U.programReady)).toBe(
    true,
  );
  expect(
    nodes.some((node) => node.props.children === R.preparationRequired),
  ).toBe(false);
  expect(
    nodes.some(
      (node) =>
        typeof node.props.children === "string" &&
        node.props.children.includes("断开"),
    ),
  ).toBe(false);
});

it.each([
  [R.sdkProgramCheck, "agent_sdk_program_check"],
  [R.sdkSavedApiForNew, "agent_sdk_conversation_select"],
])(
  "keeps %s independent of an install cancellation",
  async (label, command) => {
    const selected = {
      ...record("managed-sdk", "1.0.112", true),
      selected: true,
      sdkProgramCheck: true,
      sdkConversationScope: "savedApi" as const,
    };
    inventory.items = [selected];
    const completion = deferred();
    h.invoke.mockImplementation(() =>
      completion.promise.then(() =>
        command === "agent_sdk_program_check"
          ? { version: "1.0.112", protocolSupported: true }
          : true,
      ),
    );
    (button(label).props.onClick as () => void)();
    await settled();
    expect(h.invoke).toHaveBeenCalledWith(command, {
      agentId: card.id,
      installationId: selected.id,
    });
    expect(render().some((node) => node.props.role === "status")).toBe(true);
    expect(button(S.cancelOperation)).toBeUndefined();
    agents.busy[card.id] = "install";
    expect(button(S.cancelOperation)).toBeUndefined();
    completion.resolve();
    await settled();
    const cancel = vi.fn();
    agents.cancelInstall = cancel;
    (button(S.cancelOperation).props.onClick as () => void)();
    expect(cancel).toHaveBeenCalledExactlyOnceWith(card.id);
  },
);

it.each([{ path: "/programs/other-sdk" }, { version: "1.0.120" }])(
  "keeps SDK reports separate from the inventory and expires them on %o",
  async (updated) => {
    expect(button(R.sdkProgramCheck)).toBeUndefined();
    const selected = {
      ...record("managed-sdk", "1.0.112", true),
      selected: true,
      sdkProgramCheck: true,
    };
    inventory.items = [selected];
    (inventory.refresh as ReturnType<typeof vi.fn>).mockResolvedValue(
      undefined,
    );
    h.invoke.mockResolvedValue({ version: "1.0.116", protocolSupported: true });
    (button(R.sdkProgramCheck).props.onClick as () => void)();
    await settled();
    expect(h.invoke).toHaveBeenCalledExactlyOnceWith(
      "agent_sdk_program_check",
      {
        agentId: card.id,
        installationId: selected.id,
      },
    );
    expect(button(R.sdkForNew)).toBeUndefined();
    expect(button(R.sdkSavedApiForNew)).toBeUndefined();
    const report = R.sdkProgramReady("1.0.116");
    const showsInventoryVersion = (version: string) =>
      render().some(
        (node) =>
          Array.isArray(node.props.children) &&
          node.props.children.includes("本机清单中的版本 " + version),
      );
    expect(showsInventoryVersion("1.0.112")).toBe(true);
    expect(
      render().some(
        (node) =>
          node.props.role === "status" && node.props.children === report,
      ),
    ).toBe(true);
    inventory.items = [{ ...selected, ...updated }];
    expect(showsInventoryVersion(updated.version ?? "1.0.112")).toBe(true);
    expect(render().some((node) => node.props.children === report)).toBe(false);
  },
);

it.each(["completed", "pending"])(
  "does not revive a %s check after switching programs and back",
  async (phase) => {
    const selected = {
      ...record("managed-sdk", "1.0.112", true),
      selected: true,
      sdkProgramCheck: true,
    };
    inventory.items = [selected];
    vi.mocked(inventory.refresh).mockResolvedValue(undefined);
    const wait = deferred();
    const result = { version: "1.0.116", protocolSupported: true };
    const shown = () =>
      render().some(
        (node) => node.props.children === R.sdkProgramReady(result.version),
      );
    h.invoke.mockImplementationOnce(() => wait.promise.then(() => result));
    (button(R.sdkProgramCheck).props.onClick as () => void)();
    if (phase === "completed") {
      wait.resolve();
      await settled();
      expect(shown()).toBe(true);
    }
    inventory.items = [{ ...selected, id: "different" }];
    expect(shown()).toBe(false);
    inventory.items = [selected];
    render();
    if (phase === "pending") wait.resolve();
    await settled();
    expect(shown()).toBe(false);
    expect(h.invoke).toHaveBeenCalledTimes(1);
    h.invoke.mockResolvedValueOnce(result);
    (button(R.sdkProgramCheck).props.onClick as () => void)();
    await settled();
    expect(shown()).toBe(true);
    expect(h.invoke).toHaveBeenCalledTimes(2);
  },
);

it("keeps a failed SDK check with its program, including a late rejection", async () => {
  const selected = {
    ...record("managed-sdk", "1.0.112", true),
    selected: true,
    sdkProgramCheck: true,
  };
  const other = { ...selected, id: "different" };
  inventory.items = [selected];
  vi.mocked(inventory.refresh).mockResolvedValue(undefined);
  const error = new Error("程序检查未完成");
  const failed = () => render().some((node) => node.props.role === "alert");
  h.invoke.mockRejectedValueOnce(error);
  (button(R.sdkProgramCheck).props.onClick as () => void)();
  await settled();
  expect(failed()).toBe(true);
  inventory.items = [other];
  expect(failed()).toBe(false);
  const wait = deferred();
  h.invoke.mockImplementationOnce(async () => {
    await wait.promise;
    throw error;
  });
  (button(R.sdkProgramCheck).props.onClick as () => void)();
  inventory.items = [selected];
  render();
  wait.resolve();
  await settled();
  expect(failed()).toBe(false);
  expect(h.invoke).toHaveBeenCalledTimes(2);
});

it("keeps a current program check error outside a new replacement review", async () => {
  const selected = inventory.items.find((item) => item.id === "external")!;
  selected.sdkProgramCheck = true;
  vi.mocked(inventory.refresh).mockResolvedValue(undefined);
  h.invoke.mockRejectedValueOnce("无法准备临时程序检查目录");
  (button(R.sdkProgramCheck).props.onClick as () => void)();
  await settled();
  const failed = () => render().some((node) => node.props.role === "alert");
  expect(failed()).toBe(true);
  (choose("candidate")!.props.onClick as () => void)();
  expect(review().props.valid).toBe(true);
  expect(review().props.error).toBeFalsy();
  (review().props.onClose as () => void)();
  expect(failed()).toBe(true);
  expect(select).not.toHaveBeenCalled();
});

it("shows a rejected change only in its own review, not after reopening", async () => {
  select.mockImplementationOnce(async () => {
    agents.errors[card.id] = "候选程序检查未完成，原选择已保留";
    return false;
  });
  const open = () => (choose("candidate")!.props.onClick as () => void)();
  open();
  confirmChange();
  await settled();
  expect(review().props.error).toBe(agents.errors[card.id]);
  (review().props.onClose as () => void)();
  open();
  expect(review().props.error).toBeFalsy();
  expect(select).toHaveBeenCalledTimes(1);
});

it("uses the same SDK selection command for new chats with a saved API", async () => {
  const selected: Installation = {
    ...record("managed-sdk", "1.0.112", true),
    selected: true,
    sdkConversationScope: "savedApi",
  };
  inventory.items = [selected, record("other", "1.0.112", true)];
  (inventory.refresh as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
  h.invoke.mockResolvedValue(true);
  expect(button(R.sdkForNew)).toBeUndefined();
  expect(
    render().some((node) => node.props.children === R.sdkSavedApiScope),
  ).toBe(true);
  expect(R.sdkSavedApiScope).toContain("单独保存这些对话的历史");
  expect(R.sdkSavedApiScope).toContain("默认命令行里可能看不到");
  (button(R.sdkSavedApiForNew).props.onClick as () => void)();
  await settled();
  expect(h.invoke).toHaveBeenCalledExactlyOnceWith(
    "agent_sdk_conversation_select",
    {
      agentId: card.id,
      installationId: selected.id,
    },
  );

  const stale = {
    ...selected,
    sdkConversationScope: undefined,
    sdkConversations: true,
  };
  inventory.items = [stale];
  expect(button(R.sdkSavedApiForNew)).toBeUndefined();
  expect(
    render().some((node) => node.props.children === R.sdkSavedApiScope),
  ).toBe(false);
  expect(
    render().some((node) => node.props.children === R.sdkSelectionNeedsCheck),
  ).toBe(true);
  (button(R.sdkDisable).props.onClick as () => void)();
  await settled();
  expect(h.invoke).toHaveBeenLastCalledWith("agent_sdk_conversation_select", {
    agentId: card.id,
    installationId: null,
  });
});

it.each([true, false])(
  "keeps installation management available without use readiness and rechecks update inputs (registered=%s)",
  async (registered) => {
    card.status = registered ? "installed" : "discovered";
    card.registerable = !registered;
    const onConnect = vi.fn(async () => {});
    const read = vi.fn<() => undefined | null>(() => undefined);
    const tree = agentSetupProgram({
      card,
      agents,
      inventory,
      installation: {
        ready: true,
        plan: undefined,
        officialConversationCheck: undefined,
        read,
        onInfoChange: () => {},
        fieldProps: {
          loaded: true,
          options: undefined,
          input: undefined,
          invalidSaved: undefined,
          onChange: () => {},
          onValidityChange: () => {},
        },
      },
      registered,
      needsProgramInstall: false,
      prerequisitesReady: false,
      installPrerequisitesReady: true,
      busy: false,
      authBusy: false,
      operationPending: false,
      progress: null,
      intent: "manage",
      onRemoveAgent: () => {},
      onConnect,
      importControl: null,
    });
    const manager = elements(tree).find(
      (node) => node.type === ProgramManager,
    )!;
    expect(manager.props.prerequisitesReady).toBe(false);
    expect(manager.props.connectDisabled).toBe(true);
    expect(manager.props.installDisabled).toBe(false);
    const guard = elements(tree).find((node) => node.type === "fieldset")!;
    expect(guard.props.disabled).toBe(false);
    if (!registered) {
      const connect = elements(tree).find(
        (node) =>
          node.type === "button" &&
          node.props.children === ACCESS_STRINGS.connect,
      )!;
      expect(connect.props.disabled).toBe(true);
      expect(connect.props.className).toBe("btn btn-ghost");
      (connect.props.onClick as () => void)();
      expect(onConnect).not.toHaveBeenCalled();
    } else {
      const update = {
        onInstall: manager.props.onInstall as () => Promise<unknown>,
      };
      agents.errors[card.id] = "上次更换程序失败";
      agents.install = vi.fn();
      (button(S.componentUpdate, update).props.onClick as () => void)();
      read.mockReturnValueOnce(null);
      confirmChange(update);
      await settled();
      expect(review(update).props.error).toContain("尚无法确认本次安装参数");
      expect(agents.install).not.toHaveBeenCalled();
    }
  },
);

it("preserves consecutive spaces when comparing otherwise identical program paths", () => {
  const current = "/tools/Project A/run";
  const candidate = "/tools/Project  A/run";
  card.programPath = current;
  inventory.items = [
    { ...record("external", "1.0", false), path: current },
    { ...record("candidate", "1.0", false), path: candidate },
  ];
  expect(
    render()
      .filter((node) => node.props.className === "installation-path")
      .map((node) => node.props.children),
  ).toEqual([current, candidate]);
  (choose("candidate")!.props.onClick as () => void)();
  expect(review().props.change).toMatchObject({
    current: `1.0 · ${current}`,
    candidate: `1.0 · ${candidate}`,
  });
  expect(select).not.toHaveBeenCalled();

  // Correct text nodes alone still collapse the two paths into the same label.
  const css = readFileSync("src/r5-program-access.css", "utf8");
  for (const selector of [
    ".agent-program-path > span",
    ".installation-path",
    ".agent-program-change dd",
    ".program-removal-path",
  ]) {
    const rules = css
      .split("}")
      .filter((rule) => rule.split("{")[0].includes(selector));
    expect(
      rules.some((rule) => /white-space:\s*break-spaces/.test(rule)),
      selector,
    ).toBe(true);
  }
});

it("lets a long set of program actions wrap without squeezing the summary into a vertical strip", () => {
  const css = readFileSync("src/r5-program-access.css", "utf8");
  const rule = (selector: string) =>
    css.split(selector + " {")[1]?.split("}")[0];
  expect(rule(".program-manager .program-row-main")).toContain(
    "flex-wrap: wrap",
  );
  expect(rule(".program-row-summary")).toContain("min-width: min(100%, 18rem)");
  expect(rule(".program-manager .ac-actions")).toContain("max-width: 100%");
  expect(rule(".program-manager .ac-actions .btn")).toContain("height: auto");
});

it("requires a target comparison before selecting and cancellation leaves the program intact", () => {
  (choose("candidate")!.props.onClick as () => void)();
  expect(select).not.toHaveBeenCalled();
  const confirmation = review();
  expect(confirmation.props.change).toMatchObject({
    current: "0.80.5 · /programs/external",
    candidate: "0.81.0 · /programs/candidate",
  });
  (confirmation.props.onClose as () => void)();
  expect(review()).toBeUndefined();
  expect(selectedId).toBe("external");
  expect(select).not.toHaveBeenCalled();
});

it("rejects an old program confirmation even after the inventory changes back", () => {
  (choose("candidate")!.props.onClick as () => void)();
  const stale = review();
  const original = inventory.items;
  inventory.items = inventory.items.map((item) =>
    item.id === "candidate" ? { ...item, version: "0.82.0" } : item,
  );
  expect(review().props.valid).toBe(false);
  inventory.items = original;
  expect(review().props.valid).toBe(false);
  (stale.props.onConfirm as () => void)();
  expect(select).not.toHaveBeenCalled();
  expect(selectedId).toBe("external");
});

it("does not execute the same confirmation twice before a render", async () => {
  const check = deferred();
  select.mockReturnValue(check.promise);
  (choose("candidate")!.props.onClick as () => void)();
  const confirmed = review().props.onConfirm as () => void;
  confirmed();
  confirmed();
  expect(select).toHaveBeenCalledExactlyOnceWith(card.id, "candidate");
  check.resolve();
  await settled();
});

it("hides a program confirmation with its inactive Agent surface", () => {
  (choose("candidate")!.props.onClick as () => void)();
  expect(review()).toBeDefined();
  expect(review({ active: false })).toBeUndefined();
  expect(select).not.toHaveBeenCalled();
});

it("offers cancellation while downloading and withdraws it when the program is being saved", () => {
  card.status = "installed";
  agents.busy[card.id] = "install";
  for (const stage of [
    "download",
    "activate",
    "ready",
    "stopped",
    "cancelling",
    "prepare",
  ]) {
    agents.installProgress[card.id] = { stage, bytes: null, total: null };
    expect(render().some((node) => node.props.role === "status")).toBe(true);
    expect(Boolean(button(S.cancelOperation))).toBe(
      stage === "download" || stage === "prepare",
    );
  }
});

it("keeps managed installation behind explicit review when local programs are available", () => {
  card = {
    ...card,
    status: "discovered",
    programEnv: null,
    programPath: null,
    registerable: true,
    localScanComplete: true,
  };
  inventory.items = [
    {
      ...record("external", "2.0", false),
      programOnly: false,
      selected: false,
    },
  ];
  const onInstall = vi.fn(async () => true);
  const options = {
    onInstall,
    showHeading: false,
    installOptions: <div>Installation options</div>,
  };
  const view = render(options);
  expect(
    view.some((node) => node.props.children === S.installationsEmpty),
  ).toBe(false);
  expect(view.some((node) => node.props.children === R.currentProgram)).toBe(
    false,
  );
  const manage = view.find(
    (node) => node.props.className === "program-installation-management",
  )!;
  expect(manage.props.open).not.toBe(true);
  const content = elements(manage.props.children as ReactNode);
  expect(
    content.some((node) => node.props.children === "Installation options"),
  ).toBe(true);
  const update = content.find(
    (node) =>
      node.type === "button" && node.props.children === U.installAndSelect,
  )!;
  expect(update.props.disabled).toBe(false);
  (update.props.onClick as () => void)();
  expect(onInstall).not.toHaveBeenCalled();
  confirmChange(options);
  expect(onInstall).toHaveBeenCalledOnce();
  expect(select).not.toHaveBeenCalled();
});

it.each(["none", "discovered"] as const)(
  "keeps the guide but hides manual program selection before registration (%s)",
  (status) => {
    card = {
      ...card,
      status,
      source: null,
      programPath: null,
      installGuide: "https://example.test/guide",
    };
    inventory.items = [];
    expect(button(STRINGS.install.chooseProgram)).toBeUndefined();
    expect(button(R.officialGuide)).toBeDefined();
    card.installable = false;
    expect(button(STRINGS.install.chooseProgram)).toBeUndefined();
    expect(button(R.officialGuide)).toBeDefined();
    expect(render().some((node) => node.type === "details")).toBe(false);
  },
);

it("requires explicit review to recheck a retained managed installation after removal", async () => {
  card = {
    ...card,
    status: "none",
    source: null,
    programEnv: null,
    programPath: null,
    installable: true,
  };
  inventory.items = [
    {
      ...record("retained", "1.0", true),
      selected: false,
      programOnly: false,
      canReattach: true,
    },
  ];
  const choice = button(S.select);
  expect(choice.props.disabled).toBe(false);
  (choice.props.onClick as () => void)();
  expect(select).not.toHaveBeenCalled();
  expect(review().props.change).toMatchObject({ reattach: true });
  confirmChange();
  await settled();
  expect(select).toHaveBeenCalledExactlyOnceWith(card.id, "retained", true);
});

it("drops a retained program review after the registration or receipt changes", () => {
  card = {
    ...card,
    status: "none",
    source: null,
    programEnv: null,
    programPath: null,
    installable: true,
  };
  inventory.items = [
    { ...record("retained", "1", true), programOnly: false, canReattach: true },
  ];
  (button(S.select).props.onClick as () => void)();
  const stale = review().props.onConfirm as () => void;
  inventory.items[0] = { ...inventory.items[0], canReattach: false };
  expect(review().props.valid).toBe(false);
  stale();
  expect(select).not.toHaveBeenCalled();
  expect(button(S.select).props.disabled).toBe(true);
});

it("shows the guide beside an unregistered companion without calling its inventory empty", () => {
  card = {
    ...card,
    status: "discovered",
    source: null,
    installable: false,
    installGuide: "https://example.test/guide",
  };
  inventory.items = [{ ...record("external", "1.0", false), selected: false }];
  const view = render();
  expect(
    view.some((node) => node.props.children === S.installationsEmpty),
  ).toBe(false);
  const guide = view.findIndex(
    (node) => node.props.children === R.officialGuide,
  );
  const management = view.findIndex((node) => node.type === "details");
  expect(guide).toBeGreaterThanOrEqual(0);
  expect(guide).toBeLessThan(management);
  expect(
    view.filter((node) => node.props.children === R.officialGuide),
  ).toHaveLength(1);
});

it.each([
  ["installed", false],
  ["connected", false],
  ["installed", true],
  ["connected", true],
] as const)(
  "offers a managed program before the closed list for %s without a configured program (ready: %s)",
  (status, prerequisitesReady) => {
    selectedId = "";
    card = {
      ...card,
      status,
      programPath: null,
      discoveredPath: null,
    };
    refreshItems();
    const props = { prerequisitesReady };
    const rows = render(props);
    const guide = prerequisitesReady
      ? U.keepOrChooseInstalled
      : U.chooseInstalled;
    expect(rows.some((n) => n.props.children === guide)).toBe(true);
    expect(rows.some((n) => n.props.children === U.componentConnected)).toBe(
      status === "connected",
    );
    const other = rows.find(
      (n) =>
        n.type === "details" &&
        elements(n.props.children as ReactNode).some(
          (k) => k.props.children === U.otherActions,
        ),
    )!;
    expect(other.props.open).not.toBe(true);
    expect(
      elements(other.props.children as ReactNode).some(
        (n) => n.props.children === S.uninstall,
      ),
    ).toBe(true);
    const details = rows.find(
      (node) => node.props.className === "program-installation-management",
    )!;
    const hidden = elements(details.props.children as ReactNode);
    expect(hidden.some((node) => node.key === "candidate")).toBe(false);
    expect(rows.filter((node) => node.key === "candidate")).toHaveLength(1);
    expect(hidden.some((node) => node.key === "component")).toBe(true);
    expect(hidden.some((node) => node.key === "external")).toBe(true);
    const visible = rows.find((node) => node.key === "candidate")!;
    const action = elements(visible.props.children as ReactNode).find(
      (node) => node.type === "button" && node.props.children === S.select,
    )!;
    expect(action.props.disabled).toBe(false);
    (action.props.onClick as () => void)();
    expect(review(props).props.change).toMatchObject({
      current: "尚未指定程序",
      candidate: "0.81.0 · /programs/candidate",
    });
    expect(select).not.toHaveBeenCalled();
    card.bundledProgram = true;
    expect(review(props).props.valid).toBe(false);
    confirmChange(props);
    expect(select).not.toHaveBeenCalled();
  },
);

it.each([
  [false, "/retained/path", "/retained/path"],
  [true, null, STRINGS.install.bundledProgram],
] as const)(
  "keeps the configured or bundled launch when inventory contains only a selected component (%s)",
  (bundledProgram, programPath, expected) => {
    selectedId = "";
    card = { ...card, bundledProgram, programPath };
    refreshItems();
    (choose("candidate")!.props.onClick as () => void)();
    expect(review().props.change).toMatchObject({ current: expected });
    expect(select).not.toHaveBeenCalled();
  },
);

it("reviews the selected component for replacement and update even with a separately selected program", () => {
  inventory.items.push({
    ...record("another-component", "0.0.35", true),
    programOnly: false,
  });
  const swap = button("使用这份接入组件");
  expect(swap).toBeDefined();
  (swap.props.onClick as () => void)();
  expect(review().props.change).toMatchObject({
    component: true,
    current: "0.0.34 · /programs/component",
    candidate: "0.0.35 · /programs/another-component",
  });
  const extra = { onInstall: vi.fn() };
  (button(S.componentUpdate, extra).props.onClick as () => void)();
  expect(review(extra).props.change).toMatchObject({
    component: true,
    update: true,
    current: "0.0.34 · /programs/component",
  });
  expect(select).not.toHaveBeenCalled();
  expect(extra.onInstall).not.toHaveBeenCalled();
});

it("keeps an old update invalid after a catalog entry changes and returns", () => {
  card.registryVersion = "0.0.35";
  const onInstall = vi.fn(async () => true);
  (button(S.componentUpdate, { onInstall }).props.onClick as () => void)();
  const prior = review({ onInstall });
  card = { ...card, registryVersion: "0.0.36" };
  expect(review({ onInstall }).props.valid).toBe(false);
  card = { ...card, registryVersion: "0.0.35" };
  expect.soft(review({ onInstall }).props.valid).toBe(false);
  (prior.props.onConfirm as () => void)();
  expect(onInstall).not.toHaveBeenCalled();
});

it("does not apply an old confirmation after cancelling and opening the same choice again", async () => {
  (choose("candidate")!.props.onClick as () => void)();
  const prior = review();
  (prior.props.onClose as () => void)();
  expect(review()).toBeUndefined();
  (prior.props.onConfirm as () => void)();
  expect.soft(select).not.toHaveBeenCalled();
  expect.soft(selectedId).toBe("external");
  (choose("candidate")!.props.onClick as () => void)();
  expect(review().props.valid).toBe(true);
  (prior.props.onConfirm as () => void)();
  expect(select).not.toHaveBeenCalled();

  (prior.props.onClose as () => void)();
  expect(review().props.valid).toBe(true);
  confirmChange();
  await settled();
  expect(select).toHaveBeenCalledExactlyOnceWith(card.id, "candidate");
  expect(selectedId).toBe("candidate");
  expect(review()).toBeUndefined();
});

it("keeps an externally updated program separate from installing a managed copy", () => {
  card = {
    ...card,
    source: "discovered",
    programEnv: null,
    programPath: "/local/app",
    status: "installed",
    registryVersion: "2.0",
    installGuide: "https://example.com/guide",
  };
  inventory.items = [
    { ...record("external", "1.0", false), programOnly: false },
  ];
  const onInstall = vi.fn(async () => true);
  const options = { onInstall };
  const view = render(options);
  expect(view.some((n) => n.props.children === STRINGS.install.update)).toBe(
    false,
  );
  expect(button(U.externalUpdate, options)).toBeDefined();
  (button(U.installAndSelect, options).props.onClick as () => void)();
  const change = review(options).props.change;
  expect(change).toMatchObject({ replaceExternal: true, update: true });
  expect((change as { candidate: string }).candidate).toContain("2.0");
  expect(onInstall).not.toHaveBeenCalled();
  (review(options).props.onClose as () => void)();
  expect(onInstall).not.toHaveBeenCalled();
});
