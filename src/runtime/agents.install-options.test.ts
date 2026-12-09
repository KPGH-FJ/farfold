import { beforeEach, expect, it, vi } from "vitest";
import type { AgentCardModel, AgentRow } from "./agents";
import {
  captureProgramAuthentication,
  currentAuthenticationRequired,
  pendingProgramAuthenticationChange,
} from "./authentication";

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  states: [] as unknown[],
  cursor: 0,
  refs: [] as { current: unknown }[],
  refCursor: 0,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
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
  useEffect: () => {},
  useRef: (current: unknown) => (h.refs[h.refCursor++] ??= { current }),
}));
vi.mock("./sessions", () => ({ threads: {} }));
import { preparationConnection, useAgents } from "./agents";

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
  h.cursor = 0;
  h.refCursor = 0;
  return useAgents();
};
beforeEach(() => {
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
