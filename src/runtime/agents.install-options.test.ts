import { beforeEach, expect, it, vi } from "vitest";
import type { AgentCardModel, AgentRow, CatalogEntry } from "./agents";
import {
  captureProgramAuthentication,
  currentAuthenticationRequired,
  subscribeAuthenticationChanges,
  pendingProgramAuthenticationChange,
} from "./authentication";

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  effects: [] as (() => (() => void) | void)[],
  states: [] as unknown[],
  cursor: 0,
  refs: [] as { current: unknown }[],
  refCursor: 0,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: h.listen }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = h.cursor++;
    if (!(index in h.states)) h.states[index] = initial;
    return [
      h.states[index],
      (value: unknown) => {
        h.states[index] =
          typeof value === "function"
            ? (value as (previous: unknown) => unknown)(h.states[index])
            : value;
      },
    ];
  },
  useCallback: (callback: unknown) => callback,
  useMemo: (read: () => unknown) => read(),
  useEffect: (effect: () => (() => void) | void) => h.effects.push(effect),
  useRef: (current: unknown) => (h.refs[h.refCursor++] ??= { current }),
}));
vi.mock("./sessions", () => ({ threads: {} }));
import { preparationProgram } from "./agent_preparation";
import { preparationConnection, toAgentCard, useAgents } from "./agents";

const input = {
  declarationId: "fixture-model-v1",
  registryVersion: "1.0.0",
  launch: { kind: "uvx" as const, package: "fixture==1.0.0", args: ["-x"] },
  values: { model: "$system.chosen" },
};
const card = {
  id: "registry:fixture",
  name: "Fixture",
  status: "none",
  registerable: false,
  custom: false,
} as AgentCardModel;
const render = () => {
  h.effects = [];
  h.cursor = 0;
  h.refCursor = 0;
  return useAgents();
};
beforeEach(() => {
  h.listen.mockReset().mockResolvedValue(() => {});
  h.states = [];
  h.refs = [];
  h.invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "app_initial_snapshot") return { agents: [] };
    if (command === "catalog_list") return [];
    return null;
  });
});

it("passes the same reviewed input to first install and explicit update", async () => {
  await render().connect(card, "/draft", input);
  expect(h.invoke).toHaveBeenCalledWith(
    "agent_install",
    expect.objectContaining({
      agentId: card.id,
      installationInput: input,
    }),
  );
  expect(
    h.invoke.mock.calls.findIndex(([name]) => name === "agent_install"),
  ).toBeLessThan(
    h.invoke.mock.calls.findIndex(([name]) => name === "agent_connect"),
  );
  h.invoke.mockClear();
  expect(await render().install({ ...card, status: "installed" }, input)).toBe(
    true,
  );
  expect(h.invoke).toHaveBeenCalledWith(
    "agent_install",
    expect.objectContaining({
      agentId: card.id,
      installationInput: input,
    }),
  );
});

it("rechecks the exact retained receipt only when explicitly reattaching, without installing", async () => {
  const agents = render();
  expect(await agents.selectInstallation(card.id, "keep", true)).toBe(true);
  expect(await agents.selectInstallation(card.id, "other")).toBe(true);
  const choices = h.invoke.mock.calls.filter(
    ([name]) => name === "agent_installation_select",
  );
  expect(choices).toHaveLength(2);
  expect(choices[0][1]).toMatchObject({
    agentId: card.id,
    installationId: "keep",
    reattach: true,
  });
  expect(choices[1][1]).not.toHaveProperty("reattach");
  expect(
    h.invoke.mock.calls.some(([name]) =>
      ["agent_install", "agent_connect"].includes(name),
    ),
  ).toBe(false);
});

it("confirms the reviewed distribution version for a managed update, without first-use claims", async () => {
  expect(
    await render().install({
      ...card,
      status: "installed",
      source: "discovered",
      registryVersion: "2.0",
    }),
  ).toBe(true);
  const call = h.invoke.mock.calls.find(
    ([name]) => name === "agent_install",
  )![1];
  expect(call.reviewedVersion).toBe("2.0");
  expect(call).not.toHaveProperty("firstInstall");
});

it("keeps installation input across failure and retry without connecting a failed candidate", async () => {
  h.invoke.mockImplementationOnce(async () => {
    throw new Error("check failed");
  });
  await render().connect(card, "/draft", input);
  expect(h.invoke.mock.calls.some(([name]) => name === "agent_connect")).toBe(
    false,
  );
  expect(input.values.model).toBe("$system.chosen");
  await render().connect(card, "/draft", input);
  const attempts = h.invoke.mock.calls.filter(
    ([name]) => name === "agent_install",
  );
  expect(attempts).toHaveLength(2);
  expect(
    attempts.every(
      ([, args]) => args.installationInput?.values.model === "$system.chosen",
    ),
  ).toBe(true);
});

it("does not apply an installation draft to a registered connection or historical selection", async () => {
  await render().connect({ ...card, status: "installed" }, "/draft", input);
  expect(h.invoke).toHaveBeenCalledWith("agent_connect", {
    agentId: card.id,
    cwd: "/draft",
  });
  expect(h.invoke.mock.calls.some(([name]) => name === "agent_install")).toBe(
    false,
  );
  await render().selectInstallation(card.id, "older-program");
  expect(h.invoke).toHaveBeenCalledWith("agent_installation_select", {
    agentId: card.id,
    installationId: "older-program",
    progress: expect.objectContaining({ onmessage: expect.any(Function) }),
  });
});

it("checks existing settings again after selecting a different program and preserves them on a check or failure", async () => {
  const id = "registry:program-auth-fixture";
  let selected: AgentRow = {
    id,
    name: "Fixture",
    source: "registry",
    command: "/program-first",
    args: ["--acp"],
    env: [],
    version: "1.0",
    handshake: null,
    createdAt: 1,
    updatedAt: 1,
  };
  let fail = true;
  h.invoke.mockImplementation(async (command: string) => {
    if (command === "app_initial_snapshot") return { agents: [selected] };
    if (command === "catalog_list") return [];
    if (command === "agent_status") return [];
    if (command === "agent_installation_select") {
      if (fail) throw new Error("check failed");
      selected = { ...selected, command: "/program-second", version: "2.0" };
    }
    return null;
  });
  const agents = render();
  await agents.refresh();
  const before = captureProgramAuthentication(id);
  before.observe("/project", "AUTH_REQUIRED");
  selected = {
    ...selected,
    handshake: { agentInfo: { version: "1.0" } },
    updatedAt: 2,
  };
  await agents.refresh();
  expect(currentAuthenticationRequired(id, "/project")).toBe(true);
  expect(await agents.selectInstallation(id, "second")).toBe(false);
  expect(currentAuthenticationRequired(id, "/project")).toBe(true);
  fail = false;
  expect(await agents.selectInstallation(id, "second")).toBe(true);
  expect(currentAuthenticationRequired(id, "/project")).toBe(false);
  before.observe("/project", "AUTH_REQUIRED");
  expect(currentAuthenticationRequired(id, "/project")).toBe(false);
});

it("invalidates previous history on a real account change, never a fresh connection or late snapshot", async () => {
  const id = "local-status";
  const status = (connectionId: string, displayName: string) => ({
    connectionId,
    agentId: id,
    purpose: "preparation",
    cwd: "/fixture",
    state: "ready",
    account: { kind: "account", displayName },
    authMethods: [],
  });
  const row = {
    id,
    command: "/fixture/app",
    args: [],
    env: [],
    source: "custom",
    name: "Fixture",
    version: "1",
    handshake: null,
  };
  let snapshot:
    ReturnType<typeof status>[] | Promise<ReturnType<typeof status>[]> = [
    status("one", "A"),
  ];
  h.invoke.mockImplementation(async (command: string) => {
    if (command === "app_initial_snapshot") return { agents: [row] };
    if (command === "agent_status") return snapshot;
    if (command === "catalog_list") return [];
  });
  const changed = vi.fn();
  const off = subscribeAuthenticationChanges(changed);
  const agents = render();
  const cleanup = h.effects[0]();
  try {
    await vi.waitFor(() =>
      expect(render().statuses?.[id]?.[0]?.account?.displayName).toBe("A"),
    );
    const notify = h.listen.mock.calls.find(
      ([name]) => name === "agent:status",
    )![1];
    const send = (value: unknown) => notify({ payload: value });
    send(status("one", "A"));
    send(status("parallel", "C"));
    expect(changed).not.toHaveBeenCalled();
    let release!: (value: ReturnType<typeof status>[]) => void;
    snapshot = new Promise((resolve) => {
      release = resolve;
    });
    const pending = agents.refresh();
    await vi.waitFor(() =>
      expect(
        h.invoke.mock.calls.filter(([action]) => action === "agent_status")
          .length,
      ).toBe(2),
    );
    send(status("one", "B"));
    expect(changed).toHaveBeenCalledExactlyOnceWith(id);
    release([status("one", "A")]);
    await pending;
    expect(changed).toHaveBeenCalledTimes(1);
    snapshot = [status("one", "D")];
    await agents.refresh();
    expect(changed).toHaveBeenCalledTimes(2);
    await agents.refresh();
    send({ ...status("one", "D"), state: "closed" });
    send(status("new", "E"));
    expect(changed).toHaveBeenCalledTimes(2);
    send({ ...status("new", "E"), account: { kind: "none" } });
    expect(changed).toHaveBeenCalledTimes(3);
  } finally {
    off();
    cleanup?.();
  }
});

it.each([
  "replacement",
  "closed",
  "older status failed",
  "older catalog failed",
])(
  "retains the newer preparation account after a delayed refresh (%s)",
  async (outcome) => {
    const id = "custom-refresh-account";
    const row = {
      id,
      name: "Fixture",
      source: "custom",
      command: "/fixture",
      args: [],
      env: [],
      version: "1",
      handshake: null,
      createdAt: 1,
      updatedAt: 1,
    };
    const ready = (connectionId: string) => ({
      agentId: id,
      cwd: "/work",
      purpose: "preparation",
      state: "ready",
      connectionId,
      account: { state: "authenticated", displayName: connectionId },
      agentName: "Fixture",
      agentVersion: "1",
      authMethods: [],
    });
    let reached!: () => void;
    const started = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let finish!: (value: unknown) => void;
    let fail!: (error: Error) => void;
    const pending = new Promise<unknown>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    const delayedCommand =
      outcome === "older catalog failed" ? "catalog_list" : "agent_status";
    let useOld = true;
    h.invoke.mockImplementation(async (command: string) => {
      if (command === delayedCommand && useOld) {
        useOld = false;
        reached();
        return pending;
      }
      if (command === "app_initial_snapshot") return { agents: [row] };
      if (command === "catalog_list") return [];
      if (command === "agent_status")
        return outcome === "closed" ? [] : [ready("current")];
    });
    const action = render();
    const older = action.refresh();
    await started;
    await action.refresh();
    if (outcome.includes("failed")) fail(new Error("old read failed"));
    else finish([ready("old")]);
    await expect(older).resolves.toBeUndefined();
    const latest = render();
    const original = preparationConnection(latest.statuses?.[id], "/work");
    expect(original?.account?.displayName).toBe(
      outcome === "closed" ? undefined : "current",
    );
    expect(latest.cards[0].status).toBe(
      outcome === "closed" ? "installed" : "connected",
    );
    h.invoke.mockImplementation(async (command: string) => {
      if (command === "app_initial_snapshot") return { agents: [row] };
      if (command === "catalog_list") return [];
      throw new Error("current read failed");
    });
    await expect(action.refresh()).rejects.toThrow("current read failed");
  },
);

it("accepts a confirmed same-path selection before a delayed refresh and keeps new auth evidence if that refresh fails", async () => {
  const id = "registry:program-auth-delayed";
  const row: AgentRow = {
    id,
    name: "Fixture",
    source: "registry",
    command: "/same-path",
    args: ["--acp"],
    env: [],
    version: "1.0",
    handshake: null,
    createdAt: 1,
    updatedAt: 1,
  };
  let finishSelection!: () => void;
  let failRefresh!: (reason: Error) => void;
  const nativeResult = new Promise<void>(
    (resolve) => (finishSelection = resolve),
  );
  const snapshot = new Promise<never>((_, reject) => (failRefresh = reject));
  let delayRefresh = false;
  h.invoke.mockImplementation(async (command: string) => {
    if (command === "app_initial_snapshot")
      return delayRefresh ? snapshot : { agents: [row] };
    if (command === "catalog_list" || command === "agent_status") return [];
    if (command === "agent_select_program") return nativeResult;
  });
  const agents = render();
  await agents.refresh();
  const old = captureProgramAuthentication(id);
  old.observe("/project", "AUTH_REQUIRED");
  delayRefresh = true;
  const selecting = agents.selectProgram(id, "/same-path");
  const pending = pendingProgramAuthenticationChange(id);
  expect(pending).toBeDefined();
  expect(old.current()).toBe(true);
  finishSelection();
  await pending;
  expect(render().busy[id]).toBe("install");
  expect(old.current()).toBe(false);
  expect(currentAuthenticationRequired(id, "/project")).toBe(false);
  const fresh = captureProgramAuthentication(id);
  fresh.observe("/project", "AUTH_REQUIRED", undefined, "request");
  failRefresh(new Error("catalog unavailable"));
  expect(await selecting).toBe(true);
  expect(render().busy[id]).toBe(null);
  delayRefresh = false;
  await agents.refresh();
  expect(fresh.current()).toBe(true);
  expect(currentAuthenticationRequired(id, "/project")).toBe(true);
});

it("keeps the submitted model choice while cancellation settles and never retries automatically", async () => {
  let finish!: (reason: Error) => void;
  h.invoke.mockImplementation((command: string) => {
    if (command === "agent_install")
      return new Promise((_, reject) => {
        finish = reject;
      });
    if (command === "app_initial_snapshot")
      return Promise.resolve({ agents: [] });
    if (command === "catalog_list") return Promise.resolve([]);
    return Promise.resolve(null);
  });
  const installing = render().install(card, input);
  expect(render().busy[card.id]).toBe("install");
  await render().cancelInstall(card.id);
  expect(render().busy[card.id]).toBe("install");
  expect(input.values.model).toBe("$system.chosen");
  finish(new Error("cancelled"));
  expect(await installing).toBe(false);
  expect(render().busy[card.id]).toBeNull();
  expect(
    h.invoke.mock.calls.filter(([command]) => command === "agent_install"),
  ).toHaveLength(1);
  expect(
    h.invoke.mock.calls.some(([command]) => command === "agent_connect"),
  ).toBe(false);
  expect(input.values.model).toBe("$system.chosen");
});

it("starts the next install with its own preparation stage, after a previous result", async () => {
  let finish!: () => void;
  let progress!: {
    onmessage: (p: { stage: string; bytes: null; total: null }) => void;
  };
  h.invoke.mockImplementation(
    async (command: string, args: { progress?: typeof progress }) => {
      if (command === "agent_install") {
        progress = args.progress!;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      }
      if (command === "catalog_list") return [];
      if (command === "app_initial_snapshot") return { agents: [] };
      return null;
    },
  );
  let previous: typeof progress | undefined;
  for (const entry of ["install", "connect"] as const) {
    const agents = render();
    const operation =
      entry === "install"
        ? agents.install(card)
        : agents.connect(card, "/second-draft");
    previous?.onmessage({ stage: "ready", bytes: null, total: null });
    const before = render().installProgress[card.id]?.stage;
    previous = progress;
    progress.onmessage({ stage: "ready", bytes: null, total: null });
    finish();
    await operation;
    expect(before).toBe("prepare");
  }
});

it.each([
  ["agent_select_program", "selectProgram"],
  ["agent_installation_select", "selectInstallation"],
] as const)("reads the actual save stage of %s", async (command, method) => {
  let finish!: () => void;
  let received:
    | { onmessage: (p: { stage: string; bytes: null; total: null }) => void }
    | undefined;
  h.invoke.mockImplementation(
    async (name: string, args: { progress?: typeof received }) => {
      if (name === command) {
        received = args.progress;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      }
      if (name === "catalog_list") return [];
      if (name === "app_initial_snapshot") return { agents: [] };
      return null;
    },
  );
  const operation = render()[method](card.id, "reviewed-program");
  received?.onmessage({ stage: "activate", bytes: null, total: null });
  const phase = render().installProgress[card.id]?.stage;
  finish();
  await operation;
  expect(phase).toBe("activate");
});

function pendingScan() {
  let resolve!: (result: unknown) => void;
  const promise = new Promise<unknown>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function localProgram() {
  const entry: CatalogEntry = {
    agentId: "opencode",
    displayName: "OpenCode",
    description: "",
    registryId: "opencode",
    installLaunch: { kind: "binary", binary: "opencode", args: ["acp"] },
    localScanComplete: true,
    discovered: null,
    registered: null,
    registryVersion: "2.0",
    installable: true,
  };
  const program = {
    agentId: entry.agentId,
    path: "/fixture/User With Spaces/.opencode/bin/opencode",
    version: null,
  };
  const original = h.invoke.getMockImplementation()!;
  h.invoke.mockImplementation(async (name: string, args: unknown) => {
    if (name === "catalog_list") return [structuredClone(entry)];
    if (name === "agent_status") return [];
    return original(name, args);
  });
  const actions = () =>
    h.invoke.mock.calls
      .map(([name]) => name)
      .filter((name) => name.startsWith("agent_") && name !== "agent_status");
  return { entry, program, actions };
}

it("blocks first install until local discovery and connects before directory or version results", async () => {
  const { entry, program, actions } = localProgram();
  entry.localScanComplete = false;
  const agents = render();
  const unmount = h.effects[0]();
  await agents.refresh();
  const pending = render().cards[0];
  expect(pending.localScanComplete).toBe(false);
  expect(await agents.connect(pending, "/work")).toBe(false);
  expect(actions()).toEqual([]);
  const scan = pendingScan();
  h.invoke.mockImplementationOnce(() => scan.promise);
  const done = agents.rescan();
  entry.localScanComplete = true;
  entry.discovered = program;
  const event = h.listen.mock.calls.find(
    ([name]) => name === "catalog:updated",
  )![1];
  event({ payload: { phase: "local", found: 1 } });
  await vi.waitFor(() =>
    expect(render().cards[0].localScanComplete).toBe(true),
  );
  const local = render().cards[0];
  expect(render().scanning).toBe(true);
  expect(local).toMatchObject({
    registerable: true,
    installable: true,
    discoveredPath: program.path,
    version: null,
  });
  expect(await agents.connect(local, "/work", input, "owner")).toBe(true);
  expect(h.invoke).toHaveBeenCalledWith("agent_register", {
    agentId: entry.agentId,
    path: program.path,
  });
  expect(h.invoke).toHaveBeenCalledWith("agent_connect", {
    agentId: entry.agentId,
    cwd: "/work",
    preparationOwner: "owner",
  });
  expect(actions()).toEqual(["agent_register", "agent_connect"]);
  entry.discovered = { ...program, version: "1.0" };
  event({ payload: { phase: "complete", found: 1 } });
  scan.resolve({ status: "unavailable" });
  await done;
  expect(render().scanning).toBe(false);
  expect(render().cards[0].localVersion).toBe("1.0");
  expect(actions()).toEqual(["agent_register", "agent_connect"]);
  unmount?.();
});

it("holds cached install actions during a rescan and refuses a stale install when a local program appears", async () => {
  const { entry, program, actions } = localProgram();
  const agents = render();
  await agents.refresh();
  const install = render().cards[0];
  const scan = pendingScan();
  h.invoke.mockImplementationOnce(() => scan.promise);
  const done = agents.rescan();
  expect(render().cards[0].localScanComplete).toBe(false);
  expect(await agents.connect(install, "/work")).toBe(false);
  expect(await agents.install(install)).toBe(false);
  expect(actions()).toEqual([]);
  scan.resolve({ status: "cached", fetchedAt: 1 });
  await done;
  entry.discovered = program;
  expect(await agents.connect(install, "/work")).toBe(false);
  expect(actions()).toEqual([]);
  const local = render().cards[0];
  entry.discovered = null;
  expect(await agents.connect(local, "/work")).toBe(false);
  expect(actions()).toEqual([]);
  expect(await agents.connect(render().cards[0], "/work")).toBe(true);
  expect(actions()).toEqual(["agent_install", "agent_connect"]);
});

it("never retries failed local registration via the registry", async () => {
  const { entry, program, actions } = localProgram();
  entry.discovered = program;
  const agents = render();
  await agents.refresh();
  const original = h.invoke.getMockImplementation()!;
  h.invoke.mockImplementation(async (name: string, args: unknown) => {
    if (name === "agent_register") throw new Error("missing");
    return original(name, args);
  });
  expect(await agents.connect(render().cards[0], "/work")).toBe(false);
  expect(actions()).toEqual(["agent_register"]);
  expect(render().errors[entry.agentId]).toBeTruthy();
});

it("preserves the chosen program during discovery and still permits an explicit update", async () => {
  const { entry, program, actions } = localProgram();
  entry.localScanComplete = false;
  entry.discovered = program;
  entry.registered = {
    id: entry.agentId,
    name: entry.displayName,
    source: "registry",
    command: "/chosen/installation",
    args: ["acp"],
    env: [],
    version: "1.0",
    handshake: null,
    createdAt: 1,
    updatedAt: 1,
  };
  const agents = render();
  await agents.refresh();
  const chosen = render().cards[0];
  expect(chosen.programPath).toBe(entry.registered.command);
  expect(await agents.connect(chosen, "/work")).toBe(true);
  expect(actions()).toEqual(["agent_connect"]);
  expect(await agents.install(chosen, input)).toBe(true);
  expect(actions()).toEqual(["agent_connect", "agent_install"]);
});

it("accepts a second detected program only when the user selects it and the latest scan still lists it", async () => {
  const { entry, program, actions } = localProgram();
  entry.discovered = program;
  const second = { ...program, path: "/second/program", version: "0.9" };
  entry.discoveredAlternatives = [second];
  const agents = render();
  await agents.refresh();
  const first = render().cards[0];
  expect(first.discoveredAlternatives).toEqual([second]);
  const chosen = { ...first, discoveredPath: second.path };
  entry.discoveredAlternatives = [];
  expect(await agents.connect(chosen, "/work")).toBe(false);
  expect(actions()).toEqual([]);
  entry.discoveredAlternatives = [second];
  expect(await agents.connect(chosen, "/work")).toBe(true);
  expect(h.invoke).toHaveBeenCalledWith("agent_register", {
    agentId: entry.agentId,
    path: second.path,
  });
  expect(actions()).toEqual(["agent_register", "agent_connect"]);
});

it("requires the chosen bundled alternative to survive the scan and sends only its path", async () => {
  const { entry, program, actions } = localProgram();
  Object.assign(entry, {
    agentId: "codex",
    registryId: "codex-acp",
    programEnv: "CODEX_PATH",
    bundledProgram: true,
    installLaunch: {
      kind: "npx",
      package: "@agentclientprotocol/codex-acp",
      args: [],
    },
  });
  entry.discovered = { ...program, agentId: "codex", path: "/first/codex" };
  const alternate = { ...entry.discovered, path: "/explicit/codex" };
  entry.discoveredAlternatives = [alternate];
  const agents = render();
  await agents.refresh();
  const chosen = { ...render().cards[0], discoveredPath: alternate.path };
  expect(chosen.registerable).toBe(false);
  entry.discoveredAlternatives = [];
  expect(await agents.connect(chosen, "/work")).toBe(false);
  expect(actions()).toEqual([]);
  entry.discoveredAlternatives = [alternate];
  expect(await agents.connect(chosen, "/work")).toBe(true);
  expect(actions()).toEqual(["agent_install", "agent_connect"]);
  expect(h.invoke).toHaveBeenCalledWith(
    "agent_install",
    expect.objectContaining({
      agentId: "codex",
      firstInstall: {
        localPath: alternate.path,
        registryVersion: entry.registryVersion,
      },
    }),
  );
});

it("waits for the catalog listener before making the startup scan eligible", async () => {
  const ready = pendingScan();
  h.listen.mockImplementationOnce(() => ready.promise);
  render();
  const unmount = h.effects[0]();
  for (let i = 0; i < 8; i++) await Promise.resolve();
  expect(h.invoke).not.toHaveBeenCalled();
  expect(render().loading).toBe(true);
  ready.resolve(() => {});
  await vi.waitFor(() => expect(render().loading).toBe(false));
  expect(h.invoke).toHaveBeenCalledWith("catalog_list");
  unmount?.();
});

it("keeps the local snapshot retryable if catalog event subscription failed", async () => {
  const { entry, program } = localProgram();
  entry.discovered = program;
  h.listen.mockRejectedValueOnce(new Error("failed"));
  render();
  const unmount = h.effects[0]();
  await vi.waitFor(() => expect(render().loading).toBe(false));
  expect(render().cards[0].discoveredPath).toBe(program.path);
  expect(render().loadError).toBeTruthy();
  unmount?.();
});

it("never lets a preflight read started before a complete rescan trigger a stale download", async () => {
  const { entry, program, actions } = localProgram();
  const agents = render();
  await agents.refresh();
  const stale = pendingScan();
  const old = structuredClone(entry);
  h.invoke.mockImplementationOnce(() => stale.promise);
  const pending = agents.connect(render().cards[0], "/work");
  entry.discovered = program;
  await agents.rescan();
  stale.resolve([old]);
  expect(await pending).toBe(false);
  expect(actions()).toEqual([]);
  expect(render().cards[0].discoveredPath).toBe(program.path);
});

it("retries a failed connection using the newly registered local program without installing or registering again", async () => {
  const { entry, program, actions } = localProgram();
  const original = h.invoke.getMockImplementation()!;
  entry.discovered = program;
  let fail = true;
  h.invoke.mockImplementation(async (name: string, args: unknown) => {
    if (name === "agent_register") {
      entry.registered = {
        id: entry.agentId,
        name: entry.displayName,
        source: "discovered",
        command: program.path,
        args: ["acp"],
        env: [],
        version: null,
        handshake: null,
        createdAt: 1,
        updatedAt: 1,
      };
      return entry.registered;
    }
    if (name === "agent_connect" && fail) throw new Error("connection failed");
    return original(name, args);
  });
  const agents = render();
  await agents.refresh();
  expect(await agents.connect(render().cards[0], "/work")).toBe(false);
  expect(render().cards[0]).toMatchObject({
    status: "installed",
    programPath: program.path,
  });
  const connectionError = render().errors[entry.agentId];
  expect(connectionError).toBeTruthy();
  await agents.rescan();
  expect(render().errors[entry.agentId]).toBe(connectionError);
  fail = false;
  expect(await agents.connect(render().cards[0], "/work")).toBe(true);
  expect(actions()).toEqual([
    "agent_register",
    "agent_connect",
    "agent_connect",
  ]);
});

it.each(["removed", "version-only"])(
  "checks a late preflight for the second local candidate after a rescan (%s)",
  async (change) => {
    const { entry, program, actions } = localProgram();
    const second = { ...program, path: "/other/local/program" };
    entry.discovered = program;
    entry.discoveredAlternatives = [second];
    const agents = render();
    await agents.refresh();
    const late = pendingScan();
    const old = structuredClone(entry);
    h.invoke.mockImplementationOnce(() => late.promise);
    const pending = agents.connect(
      { ...render().cards[0], discoveredPath: second.path },
      "/work",
    );
    entry.discoveredAlternatives =
      change === "removed" ? [] : [{ ...second, version: "2.0" }];
    await agents.rescan();
    late.resolve([old]);
    const accepted = change === "version-only";
    expect(await pending).toBe(accepted);
    expect(actions()).toEqual(
      accepted ? ["agent_register", "agent_connect"] : [],
    );
    if (accepted)
      expect(h.invoke).toHaveBeenCalledWith("agent_register", {
        agentId: entry.agentId,
        path: second.path,
      });
  },
);

it("keeps the selected binary and preparation stable when other discoveries and versions arrive", () => {
  const { entry } = localProgram();
  const row: AgentRow = {
    id: entry.agentId,
    name: entry.displayName,
    source: "discovered",
    command: "/selected",
    version: "1.2",
    args: ["acp"],
    env: [],
    handshake: null,
    createdAt: 1,
    updatedAt: 1,
  };
  entry.registered = row;
  entry.localScanComplete = false;
  const original = toAgentCard(entry, undefined);
  entry.localScanComplete = true;
  entry.discovered = { agentId: row.id, path: "/first", version: "9.9" };
  entry.discoveredAlternatives = [
    { agentId: row.id, path: row.command, version: null },
  ];
  const pending = toAgentCard(entry, undefined);
  expect(pending).toMatchObject({
    discoveredPath: row.command,
    version: row.version,
    localVersion: row.version,
  });
  expect(preparationProgram(pending)).toBe(preparationProgram(original));
  entry.discoveredAlternatives[0].version = row.version;
  expect(preparationProgram(toAgentCard(entry, undefined))).toBe(
    preparationProgram(original),
  );
  entry.discoveredAlternatives[0].version = "1.3";
  const changed = toAgentCard(entry, undefined);
  expect(changed.version).toBe("1.3");
  expect(preparationProgram(changed)).not.toBe(preparationProgram(original));
  entry.discoveredAlternatives = [];
  row.version = null;
  expect(toAgentCard(entry, undefined)).toMatchObject({
    programPath: row.command,
    version: null,
    localVersion: null,
  });
  row.source = "registry";
  expect(toAgentCard(entry, undefined)).toMatchObject({
    programPath: row.command,
    version: null,
    localVersion: null,
  });
});

const changedLocal = "程序或安装选项已变化，请重新扫描后再选择。";

function missingSecondProgram(reason: unknown = "AGENT_LOCAL_PROGRAM_CHANGED") {
  const fixture = localProgram();
  const { entry, program } = fixture;
  entry.discovered = program;
  const second = { ...program, path: "/removed/local/program" };
  entry.discoveredAlternatives = [second];
  const original = h.invoke.getMockImplementation()!;
  h.invoke.mockImplementation(async (name: string, args: unknown) => {
    if (name === "agent_register") throw reason;
    return original(name, args);
  });
  return { ...fixture, second };
}

it("clears only the earlier missing-path error when the new local scan publishes the remaining program", async () => {
  const { entry, program, second, actions } = missingSecondProgram();
  const agents = render();
  const unmount = h.effects[0]();
  await agents.refresh();
  const chosen = { ...render().cards[0], discoveredPath: second.path };
  expect(await agents.connect(chosen, "/work")).toBe(false);
  expect(render().errors[entry.agentId]).toBe(changedLocal);
  await agents.refresh();
  expect(render().errors[entry.agentId]).toBe(changedLocal);
  h.invoke.mockRejectedValueOnce(new Error("scan failed"));
  await agents.rescan();
  expect(render().errors[entry.agentId]).toBe(changedLocal);
  const scan = pendingScan();
  h.invoke.mockImplementationOnce(() => scan.promise);
  const done = agents.rescan();
  expect(render().errors[entry.agentId]).toBe(changedLocal);
  entry.discoveredAlternatives = [];
  const event = h.listen.mock.calls.find(
    ([name]) => name === "catalog:updated",
  )![1];
  event({ payload: { phase: "local", found: 1 } });
  await vi.waitFor(() =>
    expect(render().cards[0].localScanComplete).toBe(true),
  );
  expect(render().cards[0].discoveredPath).toBe(program.path);
  expect(render().errors[entry.agentId]).toBeNull();
  expect(render().scanning).toBe(true);
  expect(await agents.connect(render().cards[0], "/work")).toBe(false);
  scan.resolve({ status: "unavailable" });
  await done;
  expect(render().errors[entry.agentId]).toBe(changedLocal);
  h.invoke.mockResolvedValueOnce({ status: "unavailable" });
  await agents.rescan();
  expect(render().errors[entry.agentId]).toBeNull();
  expect(actions()).toEqual(["agent_register", "agent_register"]);
  unmount?.();
});

it("retires a stale frontend path review only after an unregistered local result is confirmed", async () => {
  const { entry, second, actions } = missingSecondProgram();
  const agents = render();
  await agents.refresh();
  const choice = { ...render().cards[0], discoveredPath: second.path };
  entry.discoveredAlternatives = [];
  expect(await agents.connect(choice, "/work")).toBe(false);
  expect(render().errors[entry.agentId]).toBe(changedLocal);
  entry.localScanComplete = false;
  await agents.rescan();
  expect(render().errors[entry.agentId]).toBe(changedLocal);
  entry.localScanComplete = true;
  await agents.rescan();
  expect(render().errors[entry.agentId]).toBeNull();
  expect(actions()).toEqual([]);
});

it.each([
  "AGENT_INITIALIZE_FAILED",
  "AGENT_LOCAL_PROGRAM_CHANGED: diagnostics",
  changedLocal,
])(
  "keeps unrelated errors after successful rediscovery (%s)",
  async (reason) => {
    const { entry, actions } = missingSecondProgram(reason);
    const agents = render();
    await agents.refresh();
    expect(await agents.connect(render().cards[0], "/work")).toBe(false);
    const error = render().errors[entry.agentId];
    expect(error).toBeTruthy();
    await agents.rescan();
    expect(render().errors[entry.agentId]).toBe(error);
    expect(actions()).toEqual(["agent_register"]);
  },
);

it("preserves a registered program and its error when the backend no longer offers the original candidate", async () => {
  const { entry, program, actions } = missingSecondProgram(
    new Error("AGENT_LOCAL_PROGRAM_CHANGED"),
  );
  const agents = render();
  await agents.refresh();
  expect(await agents.connect(render().cards[0], "/work")).toBe(false);
  expect(render().errors[entry.agentId]).toBe(changedLocal);
  entry.registered = {
    id: entry.agentId,
    name: entry.displayName,
    source: "discovered",
    command: program.path,
    args: ["acp"],
    env: [],
    version: null,
    handshake: null,
    createdAt: 1,
    updatedAt: 1,
  };
  entry.discovered = null;
  entry.discoveredAlternatives = [];
  await agents.rescan();
  expect(render().cards[0]).toMatchObject({
    status: "installed",
    programPath: program.path,
  });
  expect(render().errors[entry.agentId]).toBe(changedLocal);
  expect(actions()).toEqual(["agent_register"]);
});

it("sends the first-install choice to the locked reviewer for both entry points", async () => {
  const { entry, program } = localProgram();
  const agents = render();
  await agents.refresh();
  expect(await agents.connect(render().cards[0], "/work")).toBe(true);
  expect(h.invoke).toHaveBeenCalledWith(
    "agent_install",
    expect.objectContaining({
      firstInstall: { localPath: null, registryVersion: "2.0" },
    }),
  );
  h.invoke.mockClear();
  entry.discovered = program;
  await agents.refresh();
  expect(await agents.install(render().cards[0], input)).toBe(true);
  expect(h.invoke).toHaveBeenCalledWith(
    "agent_install",
    expect.objectContaining({
      firstInstall: { localPath: program.path, registryVersion: "2.0" },
      installationInput: input,
    }),
  );
});

it("binds a companion installation to the same scanned program and catalog release", async () => {
  const { entry, program, actions } = localProgram();
  entry.installLaunch = { kind: "npx", package: "fixture", args: [] };
  entry.programEnv = "EXAMPLE_COMMAND";
  entry.discovered = program;
  const agents = render();
  await agents.refresh();
  const snapshot = render().cards[0];
  expect(snapshot.registerable).toBe(false);
  expect(await agents.connect(snapshot, "/work")).toBe(true);
  expect(actions()).toEqual(["agent_install", "agent_connect"]);
  expect(h.invoke).toHaveBeenCalledWith(
    "agent_install",
    expect.objectContaining({
      firstInstall: { localPath: program.path, registryVersion: "2.0" },
    }),
  );
  h.invoke.mockClear();
  entry.registryVersion = "2.1";
  expect(await agents.install(snapshot)).toBe(false);
  entry.registryVersion = "2.0";
  entry.discovered = { ...program, path: "/other/cli" };
  expect(await agents.connect(snapshot, "/work")).toBe(false);
  expect(actions()).toEqual([]);
});

it.each(["install", "connect"] as const)(
  "clears the locked first download rejection only after rescan (%s)",
  async (method) => {
    const { entry, program } = localProgram();
    const original = h.invoke.getMockImplementation()!;
    h.invoke.mockImplementation(async (name: string, args: unknown) => {
      if (name === "agent_install")
        throw new Error("AGENT_LOCAL_PROGRAM_CHANGED");
      if (name === "catalog_scan") return { status: "unavailable" };
      return original(name, args);
    });
    const agents = render();
    await agents.refresh();
    const first = render().cards[0];
    expect(
      await (method === "connect"
        ? agents.connect(first, "/work")
        : agents.install(first)),
    ).toBe(false);
    expect(render().errors[first.id]).toBe(changedLocal);
    entry.discovered = program;
    await agents.rescan();
    expect(render().errors[first.id]).toBeNull();
  },
);
