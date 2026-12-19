import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";

const hooks = vi.hoisted(() => ({
  values: [] as { value?: unknown; deps?: unknown[]; cleanup?: () => void }[],
  effects: [] as (() => void)[],
  cursor: 0,
  invoke: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const slot = (hooks.values[hooks.cursor++] ??= {
      value:
        typeof initial === "function" ? (initial as () => unknown)() : initial,
    });
    return [
      slot.value,
      (next: unknown) => {
        slot.value =
          typeof next === "function"
            ? (next as (previous: unknown) => unknown)(slot.value)
            : next;
      },
    ];
  },
  useRef: (initial: unknown) =>
    (hooks.values[hooks.cursor++] ??= { value: { current: initial } }).value,
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const slot = (hooks.values[hooks.cursor++] ??= {});
    if (
      !slot.deps ||
      deps.some((value, i) => !Object.is(value, slot.deps?.[i]))
    ) {
      hooks.effects.push(() => {
        slot.cleanup?.();
        slot.cleanup = effect() || undefined;
      });
      slot.deps = deps;
    }
  },
  useCallback: (callback: unknown) => callback,
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: hooks.invoke,
  Channel: class {},
}));
import { AgentHub, type AgentHubProps } from "./AgentHub";
import { AgentSetup } from "./AgentSetup";
import { AgentDetails } from "./AgentDetails";
import type { AgentCardModel, AgentsState } from "../runtime/agents";
import { AGENT_REDESIGN as U } from "../runtime/agent_redesign_strings";
import { ACCESS_STRINGS as S } from "../runtime/access_strings";
import { STRINGS } from "../runtime/strings";
import { setupStorage } from "../runtime/setup_storage";

type Element = ReactElement<Record<string, unknown>>;
const card: AgentCardModel = {
  id: "fixture-installing",
  name: "Installing Agent",
  description: "Fixture",
  status: "discovered",
  version: null,
  authMethods: [],
  discoveredPath: "/fixture/program",
  registryVersion: null,
  source: null,
  installable: true,
  registerable: false,
  custom: false,
  handshake: null,
};
let agents: AgentsState;
let props: AgentHubProps;
function nodes(tree: ReactNode): Element[] {
  const result: Element[] = [];
  Children.forEach(tree, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return;
    result.push(child, ...nodes(child.props.children as ReactNode));
  });
  return result;
}
function text(tree: ReactNode): string {
  return Children.toArray(tree)
    .map((child) =>
      isValidElement<{ children?: ReactNode }>(child)
        ? text(child.props.children)
        : String(child),
    )
    .join("");
}
function render() {
  for (let pass = 0; pass < 8; pass++) {
    hooks.cursor = 0;
    const result = nodes(AgentHub(props));
    if (!hooks.effects.length) return result;
    for (const effect of hooks.effects.splice(0)) effect();
  }
  throw new Error("Unexpected render loop");
}
function article(id = card.id) {
  return render().find((node) => node.type === "li" && node.key === id)!;
}
function primary(id = card.id) {
  return nodes(article(id)).find(
    (node) =>
      node.type === "button" &&
      String(node.props.className).includes("agent-hub-start"),
  )!;
}
function clickCard(button: Element) {
  (
    button.props.onClick as (event: {
      currentTarget: HTMLButtonElement;
    }) => void
  )({
    currentTarget: { focus: vi.fn() } as unknown as HTMLButtonElement,
  });
}
function status(id = card.id) {
  return text(
    nodes(article(id)).find((node) =>
      String(node.props.className).includes("agent-hub-state tone-"),
    )?.props.children as ReactNode,
  );
}
beforeEach(async () => {
  hooks.values.length = 0;
  hooks.effects.length = 0;
  hooks.cursor = 0;
  vi.stubGlobal("window", new EventTarget());
  hooks.invoke.mockReset().mockResolvedValue(null);
  await setupStorage.load();
  await setupStorage.forget(card.id);
  hooks.invoke.mockClear();
  agents = {
    cards: [{ ...card }, { ...card, id: "other-agent", name: "Other Agent" }],
    connectedCards: [],
    loading: false,
    loadError: null,
    busy: { [card.id]: "install" },
    scanning: false,
    directoryRefresh: null,
    installProgress: {
      [card.id]: { stage: "install", bytes: null, total: null },
    },
    errors: {},
    install: vi.fn(),
    cancelInstall: vi.fn(),
    selectProgram: vi.fn(),
    selectInstallation: vi.fn(),
    refresh: vi.fn(),
    rescan: vi.fn(),
    connect: vi.fn(),
    reconnect: vi.fn(),
    remove: vi.fn(),
    addCustom: vi.fn(),
  };
  props = { agents, onReturn: vi.fn(), onStart: vi.fn(), onOpenApi: vi.fn() };
});
afterEach(async () => {
  await setupStorage.flush();
  for (const slot of hooks.values) slot.cleanup?.();
  hooks.effects.length = 0;
  vi.unstubAllGlobals();
});

it("opens the requested directory view once and restores a prior directory before its default", () => {
  agents.busy = {};
  agents.cards[0].status = "installed";
  props.initialView = "added";
  const heading = () =>
    text(
      render().find((node) => node.type === "h1")?.props.children as ReactNode,
    );
  expect(heading()).toBe("我的 Agent");
  expect(render().filter((node) => node.type === "li")).toHaveLength(1);
  const discover = render().find(
    (node) => node.type === "button" && node.key === "discover",
  )!;
  (discover.props.onClick as () => void)();
  expect(heading()).toBe("探索 Agent");
  expect(render().filter((node) => node.type === "li")).toHaveLength(2);

  props.requestRevision = 1;
  expect(heading()).toBe("我的 Agent");
  props.restoredState = {
    selected: null,
    detail: null,
    intent: "use",
    view: "discover",
    query: "Other Agent",
    source: "stale source filter",
    availability: "unavailable",
  };
  props.requestRevision = 2;
  expect(heading()).toBe("探索 Agent");
  expect(
    render()
      .filter((node) => node.type === "li")
      .map((node) => node.key),
  ).toEqual(["other-agent"]);
  expect(agents.connect).not.toHaveBeenCalled();
  expect(props.onStart).not.toHaveBeenCalled();
});

it("retains the search and category of each directory scope and clears a miss where it happened", () => {
  agents.cards[0].status = "installed";
  agents.cards[0].presentation = {
    publisher: "Example",
    description: "",
    categories: ["编程"],
    sourceUrl: "https://example.test",
  };
  const scope = (key: string) =>
    (
      render().find((node) => node.key === key && node.type === "button")!.props
        .onClick as () => void
    )();
  const search = () =>
    render().find(
      (node) => node.type === "input" && node.props["aria-label"] === S.search,
    )!;
  const enter = (value: string) =>
    (search().props.onChange as (event: unknown) => void)({
      target: { value },
    });
  enter("Other");
  scope("研究");
  scope("added");
  expect(search().props.value).toBe("");
  enter("no such Agent");
  const reset = render().find(
    (node) => node.type === "button" && node.props.children === S.resetSearch,
  )!;
  (reset.props.onClick as () => void)();
  expect(
    render().find((node) => node.key === "added")?.props["aria-pressed"],
  ).toBe(true);
  expect(search().props.value).toBe("");
  scope("编程");
  scope("discover");
  expect(search().props.value).toBe("Other");
  expect(
    render().find((node) => node.key === "研究")?.props["aria-pressed"],
  ).toBe(true);
  scope("added");
  expect(
    render().find((node) => node.key === "编程")?.props["aria-pressed"],
  ).toBe(true);
  expect(agents.connect).not.toHaveBeenCalled();
});
it("opens the named Agent detail row and rescans from directory actions", () => {
  const description = nodes(article()).find((node) =>
    String(node.props.className).includes("agent-directory-open"),
  )!;
  const opener = { focus: vi.fn() } as unknown as HTMLButtonElement;
  (description.props.onClick as (event: unknown) => void)({
    currentTarget: opener,
  });
  expect(
    render().find((node) => node.type === AgentDetails)!.props.returnFocusRef,
  ).toMatchObject({ current: opener });
  expect(
    (
      render().find((node) => node.type === AgentDetails)!.props
        .card as AgentCardModel
    ).id,
  ).toBe(card.id);
  expect(render().some((node) => node.type === AgentSetup)).toBe(false);
  const toolbar = render().find(
    (node) => node.props.className === "agent-directory-tools",
  )!;
  const scan = nodes(toolbar).find((node) =>
    String(node.props.className).includes("agent-hub-rescan"),
  )!;
  (scan.props.onClick as () => void)();
  expect(agents.rescan).toHaveBeenCalledTimes(1);
  expect(agents.connect).not.toHaveBeenCalled();
  expect(props.onStart).not.toHaveBeenCalled();
});

it("keeps the existing installation visible after leaving setup and reopens it without another action", () => {
  clickCard(primary());
  let setup = render().find((node) => node.type === AgentSetup)!;
  expect(setup.props.card).toBe(agents.cards[0]);
  (setup.props.onClose as () => void)();
  expect(render().some((node) => node.type === AgentSetup)).toBe(false);
  expect(status()).toContain(STRINGS.install.stages.install);
  expect(status()).not.toContain(S.installedLocally);
  expect(text(primary().props.children as ReactNode)).toContain("查看进度");
  clickCard(primary());
  setup = render().find((node) => node.type === AgentSetup)!;
  expect(setup.props.agents).toBe(agents);
  expect(setup.props.card).toBe(agents.cards[0]);
  expect(agents.install).not.toHaveBeenCalled();
  expect(agents.connect).not.toHaveBeenCalled();
  expect(props.onStart).not.toHaveBeenCalled();
  expect(
    hooks.invoke.mock.calls.every(([name]) => name === "settings_set"),
  ).toBe(true);
});

it.each(["install", "connect"] as const)(
  "resumes the same unfinished choices from the settings entry during %s",
  (busy) => {
    agents.busy[card.id] = null;
    agents.cards[0].status = "installed";
    clickCard(primary());
    let setup = render().find((node) => node.type === AgentSetup)!;
    expect(setup.props.managementEntry).not.toBe(true);
    const useProgress = {
      step: 2,
      choice: "api",
      selection: {
        service: { id: "use-service", model: "use-model", revision: "r1" },
        config: { effort: "high" },
      },
      authMethodId: "use-login",
    };
    (setup.props.onProgress as (value: unknown) => void)(useProgress);
    (setup.props.onClose as () => void)();
    const addedScope = render().find(
      (node) => node.type === "button" && node.key === "added",
    )!;
    (addedScope.props.onClick as () => void)();
    const manage = nodes(article()).find(
      (node) => node.props["aria-label"] === `${U.manage} · ${card.name}`,
    )!;
    clickCard(manage);
    setup = render().find((node) => node.type === AgentSetup)!;
    expect(setup.props.intent).toBe("use");
    expect(setup.props.managementEntry).toBe(true);
    expect(setup.props.progress).toEqual(useProgress);
    const manageProgress = {
      ...useProgress,
      step: 0,
      authMethodId: "manage-login",
      selection: {
        service: {
          id: "manage-service",
          model: "manage-model",
          revision: "r2",
        },
        config: { effort: "ultra" },
      },
    };
    (setup.props.onProgress as (value: unknown) => void)(manageProgress);
    agents.busy[card.id] = busy;
    (setup.props.onClose as () => void)();
    clickCard(primary());
    setup = render().find((node) => node.type === AgentSetup)!;
    expect(setup.props.intent).toBe("use");
    expect(setup.props.progress).toEqual(manageProgress);
    expect(agents.install).not.toHaveBeenCalled();
    expect(agents.connect).not.toHaveBeenCalled();
    (setup.props.onClose as () => void)();
    agents.busy[card.id] = null;
    clickCard(primary());
    expect(
      render().find((node) => node.type === AgentSetup)?.props.progress,
    ).toEqual(manageProgress);
  },
);

it("locates an in-progress operation at step zero while retaining the use entry's source and model", () => {
  agents.busy[card.id] = null;
  clickCard(primary());
  let setup = render().find((node) => node.type === AgentSetup)!;
  const progress = {
    step: 2,
    choice: "existing",
    selection: { service: null, config: { model: "chosen", effort: "ultra" } },
    authMethodId: "chosen-login",
  };
  (setup.props.onProgress as (value: unknown) => void)(progress);
  (setup.props.onClose as () => void)();
  agents.busy[card.id] = "install";
  clickCard(primary());
  setup = render().find((node) => node.type === AgentSetup)!;
  expect(setup.props.progress).toEqual({ ...progress, step: 0 });
  expect(hooks.invoke).not.toHaveBeenCalled();
});

it.each(["ready", "stopped", undefined])(
  "the program page shows an active connection rather than leftover installation stage %s or installation cancellation",
  (stage) => {
    agents.busy[card.id] = "connect";
    agents.installProgress = stage
      ? { [card.id]: { stage, bytes: null, total: null } }
      : {};
    hooks.cursor = 0;
    const tree = nodes(
      AgentSetup({
        card: agents.cards[0],
        agents,
        progress: { step: 0, choice: "existing" },
        onProgress: vi.fn(),
        onClose: vi.fn(),
        onStart: vi.fn(),
        onOpenApi: vi.fn(),
      }),
    );
    const progress = tree.find(
      (node) => node.props.className === "agent-setup-progress",
    )!;
    expect(progress).toBeDefined();
    expect(text(progress.props.children as ReactNode)).toBe(
      STRINGS.agents.connecting,
    );
    expect(nodes(progress).some((node) => node.type === "button")).toBe(false);
    expect(agents.cancelInstall).not.toHaveBeenCalled();
  },
);

it.each([undefined, "future-stage", "stopped", "ready"])(
  "shows a truthful installation fallback when stage is %s",
  (stage) => {
    agents.installProgress = stage
      ? { [card.id]: { stage, bytes: null, total: null } }
      : {};
    expect(status()).toContain(STRINGS.agents.installing);
    expect(text(primary().props.children as ReactNode)).toContain("查看进度");
  },
);

it("shows the later connecting stage without mistaking connection for completed preparation", () => {
  agents.busy[card.id] = "connect";
  expect(status()).toContain(STRINGS.agents.connecting);
  expect(status()).not.toContain(STRINGS.install.stages.install);
  agents.busy[card.id] = null;
  agents.cards[0].status = "connected";
  expect(status()).toBe("");
  expect(status()).not.toContain(STRINGS.agents.connecting);
  expect(text(primary().props.children as ReactNode)).toContain("继续接入");
});

it("keeps a failed Agent's message visible after leaving, without leaking it or progress to another Agent", () => {
  agents.busy[card.id] = null;
  agents.installProgress[card.id].stage = "stopped";
  agents.errors[card.id] = STRINGS.install.failed;
  expect(text(article().props.children as ReactNode)).toContain(
    STRINGS.install.failed,
  );
  expect(status()).toContain("还需安装接入组件");
  expect(text(primary().props.children as ReactNode)).toContain("查看安装方式");
  expect(
    text(article("other-agent").props.children as ReactNode),
  ).not.toContain(STRINGS.install.failed);
  expect(text(primary("other-agent").props.children as ReactNode)).toContain(
    "查看安装方式",
  );
  agents.busy[card.id] = "install";
  agents.installProgress[card.id].stage = "download";
  expect(status("other-agent")).not.toContain(STRINGS.install.stages.download);
});

it("shows received download bytes without a total, updates the amount and keeps each Agent's progress separate", () => {
  agents.busy["other-agent"] = "install";
  agents.installProgress["other-agent"] = {
    stage: "download",
    bytes: 1024,
    total: 2048,
  };
  agents.installProgress[card.id] = {
    stage: "download",
    bytes: 1572864,
    total: null,
  };
  expect(status()).toContain("已下载 1.5 MiB");
  expect(status()).not.toMatch(/%|剩余|\/s/);
  expect(status("other-agent")).toContain("1 KiB / 2 KiB");
  expect(status("other-agent")).not.toContain("MiB");
  agents.installProgress[card.id] = {
    stage: "download",
    bytes: 2097152,
    total: 8388608,
  };
  expect(status()).toContain("2 MiB / 8 MiB");
  expect(status()).not.toContain("1.5 MiB");
  agents.installProgress[card.id].stage = "verify";
  expect(status()).toContain(STRINGS.install.stages.verify);
  expect(status()).not.toContain("MiB");
  agents.installProgress[card.id].stage = "cancelling";
  expect(status()).toContain(STRINGS.install.stages.cancelling);
  expect(status()).not.toContain("MiB");
  expect(status("other-agent")).toContain("1 KiB / 2 KiB");
  expect(agents.install).not.toHaveBeenCalled();
});

it("keeps download size and cancellation together on the program preparation page", () => {
  agents.installProgress[card.id] = {
    stage: "download",
    bytes: 2097152,
    total: null,
  };
  hooks.cursor = 0;
  const tree = nodes(
    AgentSetup({
      card: agents.cards[0],
      agents,
      progress: { step: 0, choice: "existing" },
      onProgress: vi.fn(),
      onClose: vi.fn(),
      onStart: vi.fn(),
      onOpenApi: vi.fn(),
    }),
  );
  const progress = tree.find(
    (node) => node.props.className === "agent-setup-progress",
  )!;
  expect(text(progress.props.children as ReactNode)).toContain("已下载 2 MiB");
  const cancel = nodes(progress).find((node) => node.type === "button")!;
  (cancel.props.onClick as () => void)();
  expect(agents.cancelInstall).toHaveBeenCalledExactlyOnceWith(card.id);
});

it("updates the open detail and setup for a direct discovery while the directory is still refreshing", () => {
  agents.busy = {};
  agents.scanning = true;
  agents.cards[0] = { ...card, localScanComplete: false, registerable: true };
  expect(status()).toContain(S.checkingLocal);
  expect(text(primary().props.children as ReactNode)).not.toContain(
    "接入本机程序",
  );
  clickCard(
    nodes(article()).find((node) =>
      String(node.props.className).includes("agent-directory-open"),
    )!,
  );
  const detail = () => render().find((node) => node.type === AgentDetails)!;
  expect(detail().props.status).toMatchObject({
    tone: "progress",
    label: S.checkingLocal,
  });
  agents.cards[0] = { ...agents.cards[0], localScanComplete: true };
  expect(detail().props.actionLabel).toBe("接入本机程序");
  (detail().props.onPrepare as () => void)();
  const setup = () => render().find((node) => node.type === AgentSetup)!;
  expect(setup().props.card).toBe(agents.cards[0]);
  agents.cards[0] = { ...agents.cards[0], localVersion: "2.0" };
  expect(setup().props.card).toBe(agents.cards[0]);
  expect(agents.connect).not.toHaveBeenCalled();
  expect(agents.install).not.toHaveBeenCalled();
});

it("does not offer direct local connection when a companion component cannot be installed", () => {
  agents.busy = {};
  agents.cards[0] = { ...card, registerable: false, installable: false };
  expect(text(primary().props.children as ReactNode)).toBe("查看接入方式");
  clickCard(primary());
  expect(render().some((node) => node.type === AgentSetup)).toBe(true);
  expect(agents.connect).not.toHaveBeenCalled();
  expect(agents.install).not.toHaveBeenCalled();
});
