import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as unknown[],
  effects: [] as { deps?: unknown[]; cleanup?: () => void }[],
  pending: [] as (() => void)[],
  invoke: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = h.cursor++;
    if (!(index in h.slots))
      h.slots[index] = typeof initial === "function" ? initial() : initial;
    return [
      h.slots[index],
      (value: unknown) => {
        h.slots[index] =
          typeof value === "function" ? value(h.slots[index]) : value;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const index = h.cursor++;
    if (!(index in h.slots)) h.slots[index] = { current: initial };
    return h.slots[index];
  },
  useEffect: (effect: () => (() => void) | void, deps?: unknown[]) => {
    const index = h.cursor++;
    const previous = h.effects[index];
    if (
      !previous ||
      !deps ||
      deps.some((value, i) => !Object.is(value, previous.deps?.[i]))
    ) {
      const next = { deps } as typeof previous;
      h.effects[index] = next;
      h.pending.push(() => {
        previous?.cleanup?.();
        next.cleanup = effect() || undefined;
      });
    }
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import {
  ProgramManager,
  type Installation,
  type ProgramInventory,
} from "./ProgramManager";
import type { AgentCardModel, AgentsState } from "../runtime/agents";
import { DangerConfirm } from "./DangerConfirm";
import { AgentPrerequisites } from "./AgentPrerequisites";
import type { PreparationInfo } from "../runtime/preparation";
import { PREPARATION_STRINGS as S } from "../runtime/preparation_strings";
import { STRINGS } from "../runtime/strings";

type Element = ReactElement<Record<string, unknown>>;
function elements(tree: ReactNode) {
  const result: Element[] = [];
  const visit = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return;
      result.push(child);
      visit(child.props.children as ReactNode);
    });
  visit(tree);
  return result;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function preparation(uvReady = false, pythonReady = false): PreparationInfo {
  return {
    dependencies: [
      {
        id: "uv",
        name: "uv",
        status: uvReady ? "ready" : "missing",
        sourceUrl: "https://docs.astral.sh/uv/",
        installable: true,
        managedLocation: "/owned/tools/uv",
        checkCommand: "uv --version",
        requiredForInstall: true,
        requiredForUse: false,
      },
      {
        id: "python",
        name: "Python",
        status: pythonReady ? "ready" : "missing",
        sourceUrl: "https://docs.astral.sh/uv/guides/install-python/",
        installable: uvReady,
        managedLocation: "/owned/python",
        checkCommand: "python --version",
        requiredForInstall: true,
        requiredForUse: false,
      },
    ],
    links: [],
  };
}
let props: Parameters<typeof AgentPrerequisites>[0];
let current: PreparationInfo;
let fixtureSequence = 0;
const ready = vi.fn();
const installReady = vi.fn();
const busy = vi.fn();
const before = vi.fn(async () => {});
const installed = vi.fn(async () => {});
function render() {
  h.cursor = 0;
  const nodes = elements(AgentPrerequisites(props));
  for (const effect of h.pending.splice(0)) effect();
  return nodes;
}
async function settled() {
  let nodes: Element[] = [];
  for (let round = 0; round < 8; round++) {
    nodes = render();
    await Promise.resolve();
  }
  return nodes;
}
function button(nodes: Element[], label: string) {
  return nodes.find(
    (node) => node.type === "button" && node.props.children === label,
  )!;
}
function installer(nodes: Element[], name: string) {
  const row = nodes.find(
    (node) =>
      node.props.className === "agent-setup-program" &&
      elements(node.props.children as ReactNode).some(
        (child) => child.type === "strong" && child.props.children === name,
      ),
  )!;
  return elements(row.props.children as ReactNode).find(
    (node) =>
      node.type === "button" && node.props.className === "btn btn-primary",
  );
}
function click(node: Element) {
  (node.props.onClick as () => void)();
}
function alerts(nodes: Element[]) {
  return nodes
    .filter((node) => node.props.role === "alert")
    .map((node) => node.props.children);
}
beforeEach(() => {
  h.slots = [];
  h.effects = [];
  h.pending = [];
  vi.clearAllMocks();
  current = preparation();
  h.invoke.mockImplementation(async (command: string) =>
    command === "agent_preparation" ? current : undefined,
  );
  props = {
    agentId: `registry:distribution-sample-${++fixtureSequence}`,
    refreshKey: "unregistered",
    onChange: ready,
    onBusyChange: busy,
    onBeforeInstall: before,
    onInstalled: installed,
    onInstallReadyChange: installReady,
  };
});
afterEach(() => {
  for (const effect of h.effects) effect?.cleanup?.();
});

it("shares the same preparation response with installation review even when no tool is required", async () => {
  const options = {
    declarationId: "fixture-model-v1",
    registryVersion: "1.0.0",
    launch: { kind: "uvx" as const, package: "fixture==1.0.0", args: ["-x"] },
    fields: [
      {
        id: "model",
        label: "模型",
        argument: "--model",
        valueKind: "model" as const,
        required: false,
        sourceUrl: "https://example.com/model",
      },
    ],
  };
  current = { dependencies: [], links: [], installationOptions: options };
  const info = vi.fn();
  props.onInfoChange = info;
  expect(render()).toEqual(expect.any(Array));
  expect(info).toHaveBeenCalledWith(null);
  await settled();
  expect(info).toHaveBeenLastCalledWith(current);
  expect(installReady).toHaveBeenLastCalledWith(true);
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "agent_preparation"),
  ).toHaveLength(1);
});

it("prepares declared tools sequentially before an Agent is registered", async () => {
  const uv = deferred<PreparationInfo>();
  const python = deferred<PreparationInfo>();
  let channel!: { onmessage: (progress: unknown) => void };
  h.invoke.mockImplementation((command: string, args) => {
    if (command !== "agent_dependency_install") return Promise.resolve(current);
    channel = args.onProgress;
    return args.dependencyId === "uv" ? uv.promise : python.promise;
  });
  const initial = await settled();
  expect(ready).toHaveBeenLastCalledWith(true);
  expect(installReady).toHaveBeenLastCalledWith(false);
  expect(installer(initial, "Python")).toBeUndefined();
  const start = installer(initial, "uv")!;
  click(start);
  click(start);
  let nodes = await settled();
  expect(before).not.toHaveBeenCalled();
  expect(installer(nodes, "uv")?.props.disabled).toBe(true);
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "agent_dependency_install"),
  ).toHaveLength(1);
  channel.onmessage({ stage: "download" });
  nodes = await settled();
  expect(
    nodes.some(
      (node) => node.props.children === STRINGS.install.stages.download,
    ),
  ).toBe(true);
  channel.onmessage({ stage: "download", bytes: 1572864, total: null });
  nodes = await settled();
  expect(
    nodes.some((node) => node.props.children === "下载中… 已下载 1.5 MiB"),
  ).toBe(true);
  channel.onmessage({ stage: "download", bytes: 2097152, total: 4194304 });
  nodes = await settled();
  expect(
    nodes.some((node) => node.props.children === "下载中… 2 MiB / 4 MiB"),
  ).toBe(true);
  expect(button(nodes, S.cancel)).toBeDefined();
  channel.onmessage({ stage: "check" });
  nodes = await settled();
  expect(
    nodes.some((node) => node.props.children === S.installStages.check),
  ).toBe(true);
  expect(
    nodes.some((node) => node.props.children === STRINGS.install.stages.check),
  ).toBe(false);
  expect(
    nodes.some((node) => String(node.props.children).includes("MiB")),
  ).toBe(false);
  uv.resolve(preparation(true));
  nodes = await settled();
  expect(installed).toHaveBeenCalledOnce();
  expect(installReady).toHaveBeenLastCalledWith(false);
  expect(installer(nodes, "uv")).toBeUndefined();
  click(installer(nodes, "Python")!);
  await settled();
  python.resolve(preparation(true, true));
  nodes = await settled();
  expect(ready).toHaveBeenLastCalledWith(true);
  expect(installReady).toHaveBeenLastCalledWith(true);
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(installed).toHaveBeenCalledTimes(2);
  expect(installer(nodes, "Python")).toBeUndefined();
  expect(
    h.invoke.mock.calls.some(
      ([cmd]) =>
        cmd === "agent_install" ||
        cmd === "agent_connect" ||
        cmd === "session_prompt",
    ),
  ).toBe(false);
});

it("keeps cancellation pending until the owned install settles, then allows retry", async () => {
  current = preparation(true);
  const request = deferred<PreparationInfo>();
  h.invoke.mockImplementation((command: string) =>
    command === "agent_dependency_install"
      ? request.promise
      : Promise.resolve(command === "agent_preparation" ? current : undefined),
  );
  click(installer(await settled(), "Python")!);
  let nodes = await settled();
  click(button(nodes, S.cancel));
  nodes = await settled();
  expect(button(nodes, S.cancelling).props.disabled).toBe(true);
  expect(installer(nodes, "Python")?.props.disabled).toBe(true);
  expect(busy).toHaveBeenLastCalledWith(true);
  request.reject(new Error("安装已取消，原设置保持不变"));
  nodes = await settled();
  expect(alerts(nodes)).toContain("安装已取消，原设置保持不变");
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(installer(nodes, "Python")?.props.disabled).toBe(false);
  expect(ready).toHaveBeenLastCalledWith(true);
  expect(installReady).toHaveBeenLastCalledWith(false);

  h.invoke.mockImplementation(async (command: string) =>
    command === "agent_dependency_install" ? preparation(true, true) : current,
  );
  click(installer(nodes, "Python")!);
  expect(alerts(await settled())).toEqual([]);
  expect(ready).toHaveBeenLastCalledWith(true);
  expect(installReady).toHaveBeenLastCalledWith(true);
});

it("keeps a failed dependency lookup visible and rereads only after explicit retry", async () => {
  h.invoke.mockRejectedValueOnce(new Error("准备信息读取失败，请重试"));
  expect(alerts(await settled())).toContain("准备信息读取失败，请重试");
  expect(alerts(await settled())).toContain("准备信息读取失败，请重试");
  expect(h.invoke).toHaveBeenCalledOnce();
  click(button(render(), S.retry));
  expect(installer(await settled(), "uv")).toBeDefined();
  expect(installReady).toHaveBeenLastCalledWith(false);
});

it("retains an installer failure without revoking existing use readiness and permits a new attempt", async () => {
  h.invoke.mockImplementation(async (command: string) => {
    if (command === "agent_dependency_install")
      throw new Error("所需程序下载不完整，请重试");
    return current;
  });
  click(installer(await settled(), "uv")!);
  let nodes = await settled();
  expect(alerts(nodes)).toContain("所需程序下载不完整，请重试");
  expect(ready).toHaveBeenLastCalledWith(true);
  expect(installReady).toHaveBeenLastCalledWith(false);
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(installed).not.toHaveBeenCalled();
  h.invoke.mockImplementation(async () => preparation(true));
  click(installer(nodes, "uv")!);
  nodes = await settled();
  expect(alerts(nodes)).toEqual([]);
  expect(installer(nodes, "Python")?.props.disabled).toBe(false);
  expect(before).not.toHaveBeenCalled();
});

it("preserves legacy use dependencies without inventing an installation prerequisite", async () => {
  const dependency = preparation().dependencies[0];
  delete dependency.requiredForUse;
  delete dependency.requiredForInstall;
  current = { dependencies: [dependency], links: [] };
  await settled();
  expect(ready).toHaveBeenLastCalledWith(false);
  expect(installReady).toHaveBeenLastCalledWith(true);
});

it("keeps an active install owned across a program refresh and checks its final state", async () => {
  const request = deferred<PreparationInfo>();
  h.invoke.mockImplementation((command: string) =>
    command === "agent_dependency_install"
      ? request.promise
      : Promise.resolve(current),
  );
  click(installer(await settled(), "uv")!);
  await settled();
  props.refreshKey = "catalog-refreshed";
  let nodes = await settled();
  expect(installer(nodes, "uv")?.props.disabled).toBe(true);
  expect(button(nodes, S.cancel)).toBeDefined();
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "agent_preparation"),
  ).toHaveLength(1);
  current = preparation(true);
  request.resolve(current);
  nodes = await settled();
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(installer(nodes, "uv")).toBeUndefined();
  expect(installer(nodes, "Python")?.props.disabled).toBe(false);
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "agent_preparation"),
  ).toHaveLength(2);
});

it("does not dispatch an install cancelled while its current-work check is pending", async () => {
  current = {
    dependencies: [
      {
        ...preparation().dependencies[0],
        id: "companion",
        name: "Companion",
        requiredForUse: true,
        requiredForInstall: false,
      },
    ],
    links: [],
  };
  const permission = deferred<void>();
  before.mockImplementationOnce(() => permission.promise);
  click(installer(await settled(), "Companion")!);
  expect(before).toHaveBeenCalledOnce();
  click(button(await settled(), S.cancel));
  expect(button(await settled(), S.cancelling).props.disabled).toBe(true);
  permission.resolve();
  const nodes = await settled();
  expect(installer(nodes, "Companion")?.props.disabled).toBe(false);
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(
    h.invoke.mock.calls.some(([cmd]) => cmd === "agent_dependency_install"),
  ).toBe(false);
  expect(installed).not.toHaveBeenCalled();
});

it("cancels the old target and ignores its late result when another entry replaces it", async () => {
  const request = deferred<PreparationInfo>();
  let oldProgress!: { onmessage: (progress: unknown) => void };
  h.invoke.mockImplementation((command: string, args) => {
    if (command !== "agent_dependency_install") return Promise.resolve(current);
    oldProgress = args.onProgress;
    return request.promise;
  });
  click(installer(await settled(), "uv")!);
  oldProgress.onmessage({ stage: "download", bytes: 3145728, total: null });
  await settled();
  const oldAgent = props.agentId;
  current = preparation(true, true);
  props.agentId = "registry:other-distribution";
  await settled();
  oldProgress.onmessage({ stage: "download", bytes: 8388608, total: null });
  expect(
    h.invoke.mock.calls.some(
      ([cmd, args]) =>
        cmd === "agent_dependency_cancel" &&
        args.agentId === oldAgent &&
        !!args.requestId,
    ),
  ).toBe(true);
  request.resolve(preparation());
  const nodes = await settled();
  expect(installer(nodes, "uv")).toBeUndefined();
  expect(installer(nodes, "Python")).toBeUndefined();
  expect(ready).toHaveBeenLastCalledWith(true);
  expect(installReady).toHaveBeenLastCalledWith(true);
  expect(installed).not.toHaveBeenCalled();
  expect(
    nodes.some((node) => String(node.props.children).includes("MiB")),
  ).toBe(false);
});

function versionedProgram(
  state: "satisfied" | "unsatisfied" | "unknown" = "unsatisfied",
): PreparationInfo {
  return {
    dependencies: [
      {
        ...preparation().dependencies[0],
        id: "program",
        name: "Example program",
        status: "ready",
        requiredForUse: true,
        requiredForInstall: false,
        programVersion: state === "unknown" ? null : "0.80.5",
        componentVersion: "0.0.34",
        versionRequirement: {
          componentVersion: "0.0.34",
          range: ">=0.81.0",
          sourceUrl: "https://example.test/component/release/requirements",
          state,
        },
        canInstallCandidate: true,
      },
    ],
    links: [],
  };
}
const paragraphs = (nodes: Element[]) =>
  nodes
    .filter((node) => node.type === "p")
    .flatMap((node) => Children.toArray(node.props.children as ReactNode))
    .join("");

it.each(["satisfied", "unsatisfied", "unknown"] as const)(
  "shows the declared %s version diagnostic without blocking an executable program",
  async (state) => {
    current = versionedProgram(state);
    const nodes = await settled();
    const text = paragraphs(nodes);
    expect(text).toContain(S.programVersion);
    expect(text).toContain(state === "unknown" ? S.unknownVersion : "0.80.5");
    expect(text).toContain(S.componentVersion);
    expect(text).toContain("0.0.34");
    expect(text).toContain(">=0.81.0");
    expect(text).toContain(S.versionStates[state]);
    expect(button(nodes, S.requirementSource)).toBeDefined();
    expect(ready).toHaveBeenLastCalledWith(true);
    expect(installReady).toHaveBeenLastCalledWith(true);
    expect(
      h.invoke.mock.calls.some(([cmd]) => cmd !== "agent_preparation"),
    ).toBe(false);
    click(button(nodes, S.retry));
    await settled();
    expect(h.invoke).toHaveBeenLastCalledWith("agent_preparation", {
      agentId: props.agentId,
      refresh: true,
    });
  },
);

it("prepares an unselected candidate while retaining current use and installs only once", async () => {
  current = versionedProgram();
  const request = deferred<PreparationInfo>();
  let channel!: { onmessage: (progress: unknown) => void };
  h.invoke.mockImplementation((command: string, args) => {
    if (command === "agent_dependency_install") {
      channel = args.onProgress;
      return request.promise;
    }
    return Promise.resolve(current);
  });
  const initial = await settled();
  expect(button(initial, S.install)).toBeUndefined();
  const candidate = button(initial, S.installCandidate);
  expect(candidate).toBeDefined();
  click(candidate);
  click(candidate);
  await settled();
  expect(before).not.toHaveBeenCalled();
  expect(ready).toHaveBeenLastCalledWith(true);
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "agent_dependency_install"),
  ).toHaveLength(1);
  expect(h.invoke).toHaveBeenLastCalledWith(
    "agent_dependency_install",
    expect.objectContaining({
      mode: "prepare_candidate",
      dependencyId: "program",
    }),
  );
  channel.onmessage({ stage: "ready" });
  expect(
    (await settled()).some(
      (node) => node.props.children === S.candidateInstalled,
    ),
  ).toBe(true);
  request.resolve(current);
  const nodes = await settled();
  expect(paragraphs(nodes)).toContain(S.candidateInstalled);
  expect(paragraphs(nodes)).toContain("0.80.5");
  expect(installed).toHaveBeenCalledOnce();
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(
    h.invoke.mock.calls.some(([cmd]) =>
      [
        "agent_disconnect",
        "agent_installation_select",
        "session_open",
        "session_prompt",
      ].includes(cmd),
    ),
  ).toBe(false);
});

it("keeps candidate cancellation owned through the result and allows a retry without changing the selected program", async () => {
  current = versionedProgram();
  const request = deferred<PreparationInfo>();
  h.invoke.mockImplementation((command: string) =>
    command === "agent_dependency_install"
      ? request.promise
      : Promise.resolve(current),
  );
  click(button(await settled(), S.installCandidate));
  click(button(await settled(), S.cancel));
  let nodes = await settled();
  expect(button(nodes, S.cancelling).props.disabled).toBe(true);
  expect(busy).toHaveBeenLastCalledWith(true);
  request.reject(new Error("候选安装已取消，原选择已保留"));
  nodes = await settled();
  expect(alerts(nodes)).toContain("候选安装已取消，原选择已保留");
  expect(paragraphs(nodes)).toContain("0.80.5");
  expect(paragraphs(nodes)).not.toContain(S.candidateInstalled);
  expect(installed).not.toHaveBeenCalled();
  expect(button(nodes, S.installCandidate).props.disabled).toBe(false);
  h.invoke.mockImplementation(async () => current);
  click(button(nodes, S.installCandidate));
  nodes = await settled();
  expect(alerts(nodes)).toEqual([]);
  expect(paragraphs(nodes)).toContain(S.candidateInstalled);
  expect(before).not.toHaveBeenCalled();
});

it("retains a successfully installed candidate if refreshing its program list fails", async () => {
  current = versionedProgram();
  h.invoke.mockImplementation(async () => current);
  installed.mockRejectedValueOnce(new Error("list-refresh-fixture"));
  click(button(await settled(), S.installCandidate));
  const nodes = await settled();
  expect(paragraphs(nodes)).toContain(S.candidateInstalled);
  expect(alerts(nodes)).toContain(S.refreshProgramsFailed);
  expect(ready).toHaveBeenLastCalledWith(true);
});

it("does not invent a version rule or an installation action for an undeclared program", async () => {
  current = versionedProgram("unknown");
  const dependency = current.dependencies[0];
  dependency.versionRequirement = null;
  dependency.componentVersion = null;
  dependency.canInstallCandidate = false;
  const nodes = await settled();
  expect(paragraphs(nodes)).not.toContain(S.officialRequirement);
  expect(button(nodes, S.installCandidate)).toBeUndefined();
  expect(button(nodes, S.install)).toBeUndefined();
  expect(ready).toHaveBeenLastCalledWith(true);
});

it("keeps ready diagnostics and optional installation out of the primary flow", async () => {
  current = versionedProgram();
  current.dependencies[0].detail = "Detailed official installation diagnostic";
  const nodes = await settled();
  const disclosure = nodes.find(
    (node) => node.props.className === "program-check-details",
  )!;
  expect(disclosure.type).toBe("details");
  expect(disclosure.props.open).not.toBe(true);
  const diagnostics = elements(disclosure.props.children as ReactNode);
  expect(
    diagnostics.some((node) => node.props.children === S.installCandidate),
  ).toBe(true);
  const nested = diagnostics.find(
    (node) => node.props.className === "program-dependency-details",
  )!;
  expect(nested.type).toBe("details");
  expect(nested.props.open).not.toBe(true);
  expect(
    elements(nested.props.children as ReactNode).some(
      (node) => node.props.children === current.dependencies[0].detail,
    ),
  ).toBe(true);
  expect(nodes.some((node) => node.props.children === S.versionTry)).toBe(
    false,
  );
  expect(h.invoke).toHaveBeenCalledOnce();
});

it("keeps missing program installation visible with diagnostic text collapsed", async () => {
  current = preparation();
  current.dependencies[0].detail = "Technical installation instructions";
  const nodes = await settled();
  expect(
    nodes.some((node) => node.props.className === "program-check-details"),
  ).toBe(false);
  expect(installer(nodes, "uv")?.props.disabled).toBe(false);
  const detail = nodes.find(
    (node) => node.props.className === "program-dependency-details",
  )!;
  expect(detail.type).toBe("details");
  expect(detail.props.open).not.toBe(true);
  expect(
    elements(detail.props.children as ReactNode).some(
      (node) => node.props.children === current.dependencies[0].detail,
    ),
  ).toBe(true);
  expect(before).not.toHaveBeenCalled();
});

it("separates an unconfigured launch from a missing installation after preparing a candidate", async () => {
  current = versionedProgram("unknown");
  current.dependencies[0].status = "missing";
  current.dependencies[0].installable = false;
  h.invoke.mockImplementation(async () => current);
  click(button(await settled(), S.installCandidate));
  const nodes = await settled();
  expect(
    nodes.some((node) => node.props.children === "当前未找到可用程序"),
  ).toBe(true);
  expect(paragraphs(nodes)).toContain(S.candidateInstalled);
  expect(ready).toHaveBeenLastCalledWith(false);
  expect(installed).toHaveBeenCalledOnce();
  expect(before).not.toHaveBeenCalled();
});

it("refreshes the unselected installation even if preparation changed while installing it", async () => {
  current = versionedProgram();
  const request = deferred<PreparationInfo>();
  h.invoke.mockImplementation((command: string) =>
    command === "agent_dependency_install"
      ? request.promise
      : Promise.resolve(current),
  );
  click(button(await settled(), S.installCandidate));
  await settled();
  props.refreshKey = "updated-program";
  await settled();
  request.resolve(current);
  await settled();
  expect(installed).toHaveBeenCalledOnce();
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "agent_preparation"),
  ).toHaveLength(2);
});

it.each(["completed", "cancelled", "list-failed"] as const)(
  "keeps progress and the %s outcome if the same Agent refreshes during candidate setup",
  async (outcome) => {
    current = versionedProgram();
    const request = deferred<PreparationInfo>();
    let channel!: { onmessage: (progress: unknown) => void };
    h.invoke.mockImplementation((command: string, args) => {
      if (command === "agent_dependency_install") {
        channel = args.onProgress;
        return request.promise;
      }
      return Promise.resolve(current);
    });
    if (outcome === "list-failed")
      installed.mockRejectedValueOnce(new Error("list-refresh-fixture"));
    click(button(await settled(), S.installCandidate));
    await settled();
    props.refreshKey = "new-inventory";
    await settled();
    channel.onmessage({ stage: "download", bytes: 1572864, total: null });
    const progress = await settled();
    expect
      .soft(progress.some((n) => n.props.children === "下载中… 已下载 1.5 MiB"))
      .toBe(true);
    if (outcome === "cancelled") {
      click(button(progress, S.cancel));
      await settled();
      request.reject(new Error("候选安装已取消，原选择已保留"));
    } else {
      request.resolve(current);
    }
    const nodes = await settled();
    if (outcome === "cancelled") {
      expect.soft(alerts(nodes)).toContain("候选安装已取消，原选择已保留");
      expect(paragraphs(nodes)).not.toContain(S.candidateInstalled);
      expect(installed).not.toHaveBeenCalled();
    } else {
      expect.soft(paragraphs(nodes)).toContain(S.candidateInstalled);
      expect(installed).toHaveBeenCalledOnce();
      if (outcome === "list-failed")
        expect.soft(alerts(nodes)).toContain(S.refreshProgramsFailed);
    }
    expect(busy).toHaveBeenLastCalledWith(false);
    expect(
      h.invoke.mock.calls.filter(([cmd]) => cmd === "agent_dependency_install"),
    ).toHaveLength(1);
    click(button(nodes, S.retry));
    const rechecked = await settled();
    expect(alerts(rechecked)).toEqual([]);
    expect(paragraphs(rechecked)).not.toContain(S.candidateInstalled);
  },
);

it("keeps the result when the final inventory render is batched with completion, until selection changes", async () => {
  current = versionedProgram();
  props.selectedProgram = "original-program";
  h.invoke.mockImplementation(async () => current);
  installed.mockImplementationOnce(async () => {
    props.refreshKey = "discovery-after-install";
  });
  const complete = deferred<void>();
  props.onBusyChange = (active) => {
    if (!active) complete.resolve();
  };
  click(button(await settled(), S.installCandidate));
  await complete.promise;
  expect(paragraphs(await settled())).toContain(S.candidateInstalled);
  props.selectedProgram = "selected-replacement";
  props.refreshKey = "different-selection";
  expect(paragraphs(await settled())).not.toContain(S.candidateInstalled);
});

it("keeps an install failure and an independent recheck failure until manual retry", async () => {
  const request = deferred<PreparationInfo>();
  h.invoke.mockImplementation((cmd: string) =>
    cmd === "agent_dependency_install"
      ? request.promise
      : Promise.resolve(current),
  );
  click(installer(await settled(), "uv")!);
  await settled();
  props.refreshKey = "updated-discovery";
  await settled();
  h.invoke.mockRejectedValueOnce(new Error("fixture-recheck"));
  request.reject(new Error("下载未完成，请重试。"));
  const failed = await settled();
  expect(alerts(failed)).toEqual([S.checkFailed, "下载未完成，请重试。"]);
  expect(installReady).toHaveBeenLastCalledWith(false);
  expect(installed).not.toHaveBeenCalled();
  click(button(failed, S.retry));
  expect(alerts(await settled())).toEqual([]);
  expect(
    h.invoke.mock.calls.filter(([cmd]) => cmd === "agent_dependency_install"),
  ).toHaveLength(1);
});

it("does not show a late cancellation error on another Agent", async () => {
  const request = deferred<PreparationInfo>();
  const cancellation = deferred<void>();
  h.invoke.mockImplementation((cmd: string) => {
    if (cmd === "agent_dependency_install") return request.promise;
    if (cmd === "agent_dependency_cancel") return cancellation.promise;
    return Promise.resolve(current);
  });
  click(installer(await settled(), "uv")!);
  click(button(await settled(), S.cancel));
  await settled();
  current = preparation(true, true);
  props.agentId = "registry:other-prepared-entry";
  await settled();
  cancellation.reject(new Error("取消失败，请重试。"));
  request.reject(new Error("安装未完成。"));
  const nodes = await settled();
  expect(alerts(nodes)).toEqual([]);
  expect(installReady).toHaveBeenLastCalledWith(true);
  expect(busy).toHaveBeenLastCalledWith(false);
  expect(installed).not.toHaveBeenCalled();
});

it.each(["candidate", "missing"] as const)(
  "refreshes an already saved %s program if the final check fails, without offering to install it twice",
  async (mode) => {
    current = versionedProgram("unknown");
    const program = current.dependencies[0];
    program.status = "missing";
    program.installable = mode === "missing";
    program.canInstallCandidate = mode === "candidate";
    const request = deferred<PreparationInfo>();
    let channel!: { onmessage: (progress: unknown) => void };
    h.invoke.mockImplementation((cmd: string, args) => {
      if (cmd === "agent_dependency_install") {
        channel = args.onProgress;
        return request.promise;
      }
      return Promise.resolve(current);
    });
    click(
      button(
        await settled(),
        mode === "candidate" ? S.installCandidate : S.install,
      ),
    );
    const pending = await settled();
    const cancel = button(pending, S.cancel);
    if (mode === "missing") {
      channel.onmessage({ stage: "activate" });
      expect.soft(button(await settled(), S.cancel)).toBeUndefined();
    } else {
      props.refreshKey = "after-discovery";
      await settled();
    }
    channel.onmessage({ stage: "ready" });
    expect.soft(button(await settled(), S.cancel)).toBeUndefined();
    click(cancel);
    expect
      .soft(
        h.invoke.mock.calls.some(([cmd]) => cmd === "agent_dependency_cancel"),
      )
      .toBe(false);
    if (mode === "missing") {
      current = versionedProgram("satisfied");
      installed.mockImplementationOnce(async () => {
        props.selectedProgram = "installed-program";
        props.refreshKey = "after-selection";
      });
    }
    request.reject("无法读取安装后的准备信息");
    const nodes = await settled();
    expect.soft(installed).toHaveBeenCalledOnce();
    if (mode === "candidate")
      expect.soft(paragraphs(nodes)).toContain(S.candidateInstalled);
    expect.soft(alerts(nodes)).toContain(S.installedCheckFailed);
    expect
      .soft(
        button(nodes, mode === "candidate" ? S.installCandidate : S.install)
          ?.props.disabled,
      )
      .not.toBe(false);
    expect(busy).toHaveBeenLastCalledWith(false);
    click(button(nodes, S.retry));
    expect(alerts(await settled())).toEqual([]);
    expect(
      h.invoke.mock.calls.filter(([cmd]) => cmd === "agent_dependency_install"),
    ).toHaveLength(1);
  },
);

it("retains the new selection if an older candidate finishes afterward", async () => {
  current = versionedProgram();
  props.selectedProgram = "first";
  const request = deferred<PreparationInfo>();
  h.invoke.mockImplementation((cmd: string) =>
    cmd === "agent_dependency_install"
      ? request.promise
      : Promise.resolve(current),
  );
  click(button(await settled(), S.installCandidate));
  await settled();
  props.refreshKey = "changed";
  props.selectedProgram = "replacement";
  current = versionedProgram("satisfied");
  await settled();
  request.resolve(preparation(false));
  const nodes = await settled();
  expect(paragraphs(nodes)).not.toContain(S.candidateInstalled);
  expect(installReady).toHaveBeenLastCalledWith(true);
  expect(installed).toHaveBeenCalledOnce();
});

it("stops offering cancellation after success while inventory is still refreshing", async () => {
  current = versionedProgram();
  h.invoke.mockImplementation(async () => current);
  const refresh = deferred<void>();
  installed.mockImplementationOnce(() => refresh.promise);
  click(button(await settled(), S.installCandidate));
  const nodes = await settled();
  expect.soft(button(nodes, S.cancel)).toBeUndefined();
  expect.soft(busy).toHaveBeenLastCalledWith(true);
  refresh.resolve();
  expect(paragraphs(await settled())).toContain(S.candidateInstalled);
  expect(busy).toHaveBeenLastCalledWith(false);
});

it("does not infer publication from an activation that failed", async () => {
  current = versionedProgram("unknown");
  const program = current.dependencies[0];
  program.status = "missing";
  program.installable = true;
  program.canInstallCandidate = false;
  h.invoke.mockImplementation(async (cmd: string, args) => {
    if (cmd === "agent_dependency_install") {
      args.onProgress.onmessage({ stage: "activate" });
      throw new Error("程序保存失败，请重试。");
    }
    return current;
  });
  click(button(await settled(), S.install));
  const nodes = await settled();
  expect(alerts(nodes)).toEqual(["程序保存失败，请重试。"]);
  expect(installed).not.toHaveBeenCalled();
  expect(button(nodes, S.install).props.disabled).toBe(false);
});

it("retires candidate guidance as soon as the selection changes during the final read", async () => {
  current = versionedProgram();
  const request = deferred<PreparationInfo>();
  h.invoke.mockImplementation((cmd: string, args) => {
    if (cmd !== "agent_dependency_install") return Promise.resolve(current);
    args.onProgress.onmessage({ stage: "ready" });
    return request.promise;
  });
  click(button(await settled(), S.installCandidate));
  expect(
    (await settled()).some((n) => n.props.children === S.candidateInstalled),
  ).toBe(true);
  props.selectedProgram = "new-selection";
  props.refreshKey = "new-selection";
  const switched = await settled();
  request.resolve(current);
  expect(paragraphs(await settled())).not.toContain(S.candidateInstalled);
  expect(switched.some((n) => n.props.children === S.candidateInstalled)).toBe(
    false,
  );
});

it("keeps a failed post-install check separate from a failed list refresh", async () => {
  const request = deferred<PreparationInfo>();
  h.invoke.mockImplementation((cmd: string, args) => {
    if (cmd !== "agent_dependency_install") return Promise.resolve(current);
    args.onProgress.onmessage({ stage: "ready" });
    return request.promise;
  });
  current = versionedProgram("unknown");
  current.dependencies[0].status = "missing";
  current.dependencies[0].installable = true;
  installed.mockRejectedValueOnce(new Error("fixture-list"));
  click(button(await settled(), S.install));
  await settled();
  current = versionedProgram("satisfied");
  props.selectedProgram = "installed";
  props.refreshKey = "installed";
  await settled();
  request.reject(new Error("fixture-check"));
  const nodes = await settled();
  expect
    .soft(alerts(nodes))
    .toEqual([S.installedCheckFailed, S.refreshProgramsFailed]);
  click(button(nodes, S.retry));
  expect(alerts(await settled())).toEqual([]);
  expect(installed).toHaveBeenCalledOnce();
});

it.each([true, false])(
  "retires the installed notice only after removal of that candidate is visible (selected=%s)",
  async (selected) => {
    current = versionedProgram();
    if (!selected) {
      current.dependencies[0].status = "missing";
      current.dependencies[0].installable = false;
    }
    const program = (id: string, chosen = false): Installation => ({
      id,
      path: "/owned/" + id,
      managedRoot: "/owned/" + id,
      programOnly: true,
      source: "managed",
      selected: chosen,
      version: "1.2.3",
      inUse: false,
      canUninstall: !chosen,
    });
    const original = program("original", selected);
    const other = program("other");
    const candidate = program("candidate");
    let stored = [original, other];
    const inventory: ProgramInventory = {
      items: stored,
      loading: false,
      error: null,
      refresh: async () => {
        if (!inventory.error) inventory.items = [...stored];
      },
    };
    const selectInstallation = vi.fn();
    const agents = {
      busy: {},
      errors: {},
      installProgress: {},
      refresh: vi.fn(),
      selectInstallation,
    } as unknown as AgentsState;
    const card = {
      id: props.agentId,
      status: "installed",
      programEnv: "PROGRAM_PATH",
      programPath: selected ? original.path : null,
    } as AgentCardModel;
    Object.assign(props, {
      inventory,
      selectedProgram: card.programPath,
      onInstalled: inventory.refresh,
    });
    let fail = false;
    let failList = false;
    const removed: string[] = [];
    h.invoke.mockImplementation(async (command, args) => {
      if (command === "agent_dependency_install")
        stored = [...stored, candidate];
      if (command === "agent_installation_uninstall") {
        if (fail) throw new Error("still in use");
        if (failList) inventory.error = "unavailable";
        removed.push(args.installationId);
        stored = stored.filter((item) => item.id !== args.installationId);
      }
      return current;
    });
    // Render both components with the same inventory and separate hook slots.
    const manager = () => {
      render();
      return elements(ProgramManager({ card, agents, inventory }));
    };
    const remove = async (id: string, confirm = true) => {
      const entry = manager().find(
        (n) => n.key === id && n.props.className === "program-row",
      )!;
      click(
        button(
          elements(entry.props.children as ReactNode),
          STRINGS.access.uninstall,
        ),
      );
      const dialog = manager().find((n) => n.type === DangerConfirm)!;
      expect(dialog.props.confirmDisabled).toBe(false);
      (dialog.props[confirm ? "onConfirm" : "onCancel"] as () => void)();
      await settled();
    };
    const stillInstalled = async () => {
      const view = await settled();
      expect(paragraphs(view)).toContain(S.candidateInstalled);
      expect(button(view, S.installCandidate).props.disabled).toBe(true);
    };
    click(button(await settled(), S.installCandidate));
    await stillInstalled();
    await remove(candidate.id, false);
    await stillInstalled();
    fail = true;
    await remove(candidate.id);
    await stillInstalled();
    fail = false;
    await remove(other.id);
    await stillInstalled();
    expect(removed).toEqual([other.id]);
    failList = !selected;
    await remove(candidate.id);
    expect(removed).toEqual([other.id, candidate.id]);
    if (failList) {
      await stillInstalled();
      inventory.items = [];
      await stillInstalled();
      inventory.loading = true;
      inventory.error = null;
      await stillInstalled();
      await inventory.refresh();
      inventory.loading = false;
    }
    expect(inventory.items).toEqual([original]);
    const view = await settled();
    expect(paragraphs(view)).not.toContain(S.candidateInstalled);
    expect(button(view, S.installCandidate).props.disabled).toBe(false);
    expect(selectInstallation).not.toHaveBeenCalled();
    expect(before).not.toHaveBeenCalled();
  },
);

it.each(["loading", "error"])(
  "waits for a reliable starting inventory before adding a program (%s)",
  async (state) => {
    current = versionedProgram();
    const inventory: ProgramInventory = {
      items: [],
      loading: state === "loading",
      error: state === "error" ? "unavailable" : null,
      refresh: vi.fn(),
    };
    props.inventory = inventory;
    h.invoke.mockImplementation(async () => current);
    const action = button(await settled(), S.installCandidate);
    expect(action.props.disabled).toBe(true);
    click(action);
    await settled();
    expect(installed).not.toHaveBeenCalled();
    inventory.loading = false;
    inventory.error = null;
    const retry = button(await settled(), S.installCandidate);
    expect(retry.props.disabled).toBe(false);
    click(retry);
    await settled();
    expect(installed).toHaveBeenCalledOnce();
  },
);
