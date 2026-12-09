import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentCardModel } from "../runtime/agents";
import { invalidateAuthentication } from "../runtime/authentication";

const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as { value?: unknown; deps?: unknown[]; cleanup?: () => void }[],
  effects: [] as (() => void)[],
  invoke: vi.fn(),
  open: vi.fn(),
  discard: vi.fn(),
}));

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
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
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const slot = (h.slots[h.cursor++] ??= {});
    if (slot.deps && deps.every((value, i) => Object.is(value, slot.deps?.[i])))
      return;
    h.effects.push(() => {
      slot.cleanup?.();
      slot.cleanup = effect() || undefined;
    });
    slot.deps = deps;
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("../runtime/sessions", () => ({
  threads: { open: h.open, discardDraft: h.discard },
}));
vi.mock("../runtime/setup_storage", () => ({
  setupStorage: {
    confirmedSelection: () => ({
      service: null,
      config: { model: "saved-model", reasoning: "high" },
    }),
  },
}));
vi.mock("../runtime/agent_preparation", () => ({
  preparationProgram: (agent: AgentCardModel) => agent.programPath,
}));

import { useNewConversationCheck } from "./useNewConversationCheck";
import { ZERO_SEND_STRINGS as S } from "../runtime/conversation_access";
import { ERROR_STRINGS } from "../runtime/error_strings";

type Props = Parameters<typeof useNewConversationCheck>[0];
const agent = {
  id: "codex-acp",
  programPath: "/installed/codex",
} as AgentCardModel;
const otherAgent = {
  id: "another-agent",
  programPath: "/installed/another-agent",
} as AgentCardModel;
const noCheck = { dependencies: [], links: [] };
const checked = {
  ...noCheck,
  officialConversationCheck: {
    id: "official-check",
    modelOptionId: "model",
    reasoningOptionId: "reasoning",
  },
};
const opened = {
  key: "owned-thread",
  conversationAccess: {
    receipt: { accountVerified: true, model: "saved-model", effort: "high" },
  },
};

function render(overrides: Partial<Props> = {}) {
  h.cursor = 0;
  const view = useNewConversationCheck({
    agent,
    cwd: "/project",
    eligible: true,
    allowed: true,
    onOpenIntent: () => () => true,
    ...overrides,
  });
  for (const effect of h.effects.splice(0)) effect();
  return view;
}

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const value = new Promise<T>((complete) => (resolve = complete));
  return { value, resolve };
}

function action(view: ReturnType<typeof render>) {
  expect(view.action).not.toBeNull();
  return view.action!.props as { children: string; onClick: () => void };
}

beforeEach(() => {
  h.slots = [];
  h.invoke.mockReset();
  h.open.mockReset();
  h.discard.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  for (const slot of h.slots) slot.cleanup?.();
});

it("keeps ordinary opening blocked when the official route query fails", async () => {
  h.invoke
    .mockRejectedValueOnce(new Error("preparation command failed"))
    .mockResolvedValueOnce(noCheck);
  const view = render();
  expect(h.invoke).toHaveBeenCalledExactlyOnceWith("agent_preparation", {
    agentId: agent.id,
    refresh: false,
  });
  expect(await view.allowsOrdinary()).toBe(false);
  const failed = render();
  expect(failed.blocksOrdinary).toBe(true);
  expect(failed.notice).toBe(S.routeCheckFailed);
  const retry = action(failed);
  expect(retry.children).toBe(S.retryRouteCheck);
  retry.onClick();
  retry.onClick();
  const retrying = render();
  expect(retrying.blocksOrdinary).toBe(true);
  expect(retrying.action).toBeNull();
  expect(h.invoke).toHaveBeenCalledTimes(2);
  expect(h.invoke).toHaveBeenLastCalledWith("agent_preparation", {
    agentId: agent.id,
    refresh: true,
  });
  expect(await retrying.allowsOrdinary()).toBe(true);
  expect(render().blocksOrdinary).toBe(false);
  expect(h.open).not.toHaveBeenCalled();
});

it.each([null, undefined, {}, { ...noCheck, officialConversationCheck: null }])(
  "blocks an incomplete declaration response (%j)",
  async (response) => {
    h.invoke.mockResolvedValue(response);
    expect(await render().allowsOrdinary()).toBe(false);
    const failed = render();
    expect(failed.blocksOrdinary).toBe(true);
    expect(failed.notice).toBe(S.routeCheckFailed);
    expect(action(failed).children).toBe(S.retryRouteCheck);
  },
);

it("leaves ordinary opening available after a successful no-check declaration", async () => {
  h.invoke.mockResolvedValue(noCheck);
  const pending = render({ agent: otherAgent });
  expect(pending.blocksOrdinary).toBe(true);
  expect(pending.blocksOrdinaryPreparation).toBe(false);
  expect(await pending.allowsOrdinary()).toBe(true);
  const ready = render({ agent: otherAgent });
  expect(ready.blocksOrdinary).toBe(false);
  expect(ready.notice).toBeNull();
  expect(ready.action).toBeNull();
});

it("leaves a separately selected service outside the official route query", async () => {
  const request = deferred<typeof checked>();
  h.invoke.mockReturnValueOnce(request.value);
  const pending = render().allowsOrdinary();
  const withService = render({ eligible: false });
  expect(await withService.allowsOrdinary()).toBe(true);
  expect(withService.blocksOrdinary).toBe(false);
  expect(withService.action).toBeNull();
  request.resolve(checked);
  expect(await pending).toBe(false);
  const currentService = render({ eligible: false });
  expect(currentService.action).toBeNull();
  expect(currentService.notice).toBeNull();
  expect(h.invoke).toHaveBeenCalledTimes(1);
});

it("does not refresh a replacement program or agent when the old retry becomes obsolete", async () => {
  h.invoke.mockRejectedValueOnce(new Error("program check failed"));
  h.invoke.mockResolvedValue(noCheck);
  expect(await render().allowsOrdinary()).toBe(false);
  action(render()).onClick();
  const other = render({ agent: otherAgent });
  expect(await other.allowsOrdinary()).toBe(true);
  expect(h.invoke).toHaveBeenLastCalledWith("agent_preparation", {
    agentId: otherAgent.id,
    refresh: false,
  });
  const original = render();
  expect(await original.allowsOrdinary()).toBe(true);
  expect(h.invoke).toHaveBeenLastCalledWith("agent_preparation", {
    agentId: agent.id,
    refresh: false,
  });
});

it("lets the folder picker remain available before any conversation can open", async () => {
  h.invoke.mockRejectedValueOnce(new Error("preparation command failed"));
  const folderless = render({ cwd: null });
  expect(folderless.blocksOrdinary).toBe(false);
  expect(folderless.action).toBeNull();
  expect(folderless.notice).toBeNull();
  expect(h.invoke).not.toHaveBeenCalled();

  expect(await render().allowsOrdinary()).toBe(false);
  expect(render().notice).toBe(S.routeCheckFailed);
  expect(h.open).not.toHaveBeenCalled();
});

it("cannot authorize ordinary opening from a retired result after switching away and back", async () => {
  const first = deferred<object>();
  const current = deferred<typeof checked>();
  h.invoke
    .mockReturnValueOnce(first.value)
    .mockResolvedValueOnce(noCheck)
    .mockReturnValueOnce(current.value);
  const oldGate = render().allowsOrdinary();
  render({ agent: otherAgent });
  const currentView = render();
  first.resolve(noCheck);
  expect(await oldGate).toBe(false);
  expect(render().blocksOrdinary).toBe(true);
  current.resolve(checked);
  expect(await currentView.allowsOrdinary()).toBe(false);
  expect(action(render()).children).toBe(S.open);
});

it("accepts just one explicit open, and ignores a result for a retired click owner", async () => {
  const first = deferred<typeof opened>();
  const finish = vi.fn(() => true);
  const onOpenIntent = vi.fn(() => finish);
  h.invoke.mockResolvedValue(checked);
  h.open.mockReturnValueOnce(first.value).mockResolvedValueOnce(opened);
  render({ onOpenIntent });
  await settle();
  const start = action(render({ onOpenIntent }));
  start.onClick();
  start.onClick();
  expect(onOpenIntent).toHaveBeenCalledTimes(1);
  expect(h.open).toHaveBeenCalledExactlyOnceWith({
    agentId: agent.id,
    cwd: "/project",
    configOptions: { model: "saved-model", reasoning: "high" },
    fresh: true,
    openPurpose: "codex-official-check",
  });
  render({ allowed: false, onOpenIntent });
  render({ onOpenIntent });
  first.resolve(opened);
  await settle();
  expect(finish).not.toHaveBeenCalled();

  action(render({ onOpenIntent })).onClick();
  await settle();
  expect(onOpenIntent).toHaveBeenCalledTimes(2);
  expect(finish).toHaveBeenCalledExactlyOnceWith(
    opened.key,
    expect.any(Function),
  );
});

it.each(["check", "work"] as const)(
  "retires an old account %s opening even if the matching model receipt wins the next render",
  async (kind) => {
    h.invoke.mockResolvedValue(checked);
    const receipt =
      kind === "check"
        ? opened
        : {
            key: "work-key",
            workspaceWriteVerified: true,
            configCheck: { status: "ready" },
            configOptions: [
              { id: "model", currentValue: "saved-model" },
              { id: "reasoning", currentValue: "high" },
            ],
          };
    const first = deferred<typeof receipt>();
    h.open.mockReturnValueOnce(first.value).mockResolvedValueOnce(receipt);
    const { captureCheckedConversationOpen } =
      await import("./usePreparedComposerOwner");
    const { composerDrafts } = await import("../runtime/drafts");
    const moveDraft = vi.fn(() => true);
    const capture = vi
      .spyOn(composerDrafts, "capturePreparedMove")
      .mockReturnValue(moveDraft);
    try {
      const navigate = vi.fn((_key, _focus, ready) => ready());
      const props = {
        onOpenIntent: () =>
          captureCheckedConversationOpen({ current: 0 }, () => true, navigate),
      };
      const click = (view: ReturnType<typeof render>) => {
        if (kind === "check") action(view).onClick();
        else (view.workAction!.props as { onClick: () => void }).onClick();
      };
      render(props);
      await settle();
      click(render(props));
      expect(h.open).toHaveBeenCalledOnce();
      invalidateAuthentication(agent.id);
      first.resolve(receipt);
      await settle();
      expect(navigate).not.toHaveBeenCalled();
      expect(moveDraft).not.toHaveBeenCalled();
      // The new account may offer the identical model and effort.
      click(render(props));
      await settle();
      expect(moveDraft).toHaveBeenCalledExactlyOnceWith(receipt.key);
    } finally {
      capture.mockRestore();
    }
  },
);

it("protects a displayed open button between an account change and the next render", async () => {
  h.invoke.mockResolvedValue(checked);
  h.open.mockResolvedValue(opened);
  const finish = vi.fn(() => true);
  const props = { onOpenIntent: () => finish };
  render(props);
  await settle();
  const oldButton = action(render(props));
  invalidateAuthentication(agent.id);
  oldButton.onClick();
  expect(h.open).not.toHaveBeenCalled();
  const currentButton = action(render(props));
  invalidateAuthentication(otherAgent.id);
  currentButton.onClick();
  await settle();
  expect(h.open).toHaveBeenCalledOnce();
  expect(finish).toHaveBeenCalledOnce();
});

const catalogDraft = {
  key: "catalog",
  identity: "draft",
  agentId: agent.id,
  cwd: "/project",
  configOptions: [
    {
      id: "model",
      type: "select",
      options: [{ value: "gpt-6.1-sol", name: "6.1 Sol" }],
      currentValue: "gpt-6.1-sol",
    },
  ],
};

it("retires the old account model discovery before it can answer further requests", async () => {
  h.invoke.mockResolvedValue(checked);
  const pending = deferred<typeof catalogDraft>();
  h.open.mockReturnValueOnce(pending.value);
  render({ readModels: true });
  await settle();
  render({ readModels: true });
  const current = h.open.mock.calls[0][0].inquiryCurrent;
  expect(current()).toBe(true);
  invalidateAuthentication(otherAgent.id);
  expect(current()).toBe(true);
  invalidateAuthentication(agent.id);
  expect(current()).toBe(false);
  pending.resolve(catalogDraft);
  await settle();
  expect(h.discard).toHaveBeenCalledExactlyOnceWith(catalogDraft.key);
});

it("discards a catalog read that finishes after the source changes", async () => {
  const oldRead = deferred<typeof catalogDraft>();
  h.invoke.mockResolvedValue(checked);
  h.open.mockReturnValueOnce(oldRead.value);
  render({ readModels: true });
  await settle();
  expect(render({ readModels: true }).readingModels).toBe(true);

  render({ eligible: false, readModels: true });
  oldRead.resolve(catalogDraft);
  await settle();
  const withService = render({ eligible: false, readModels: true });
  expect(withService.modelOption).toBeNull();
  expect(withService.pickModel("gpt-6.1-sol")).toBe(false);
  expect(h.discard).toHaveBeenCalledExactlyOnceWith(catalogDraft.key);
});

it("keeps the original draft in place when the official open returns a different model", async () => {
  h.invoke.mockResolvedValue(checked);
  h.open.mockResolvedValueOnce(catalogDraft).mockResolvedValueOnce(opened);
  const finish = vi.fn(() => true);
  const props = { readModels: true, onOpenIntent: () => finish };
  render(props);
  await settle();
  render(props);
  await settle();
  expect(render(props).pickModel("gpt-6.1-sol")).toBe(true);
  action(render(props)).onClick();
  await settle();
  expect(h.open).toHaveBeenLastCalledWith(
    expect.objectContaining({
      configOptions: { model: "gpt-6.1-sol", reasoning: "high" },
      openPurpose: "codex-official-check",
    }),
  );
  expect(finish).not.toHaveBeenCalled();
  expect(render(props).notice).toContain(S.openFailed);
});

it("keeps the chosen model when opening is temporarily blocked in the same folder", async () => {
  h.invoke.mockResolvedValue(checked);
  h.open.mockResolvedValueOnce(catalogDraft);
  render({ readModels: true });
  await settle();
  render({ readModels: true });
  await settle();
  expect(render({ readModels: true }).pickModel("gpt-6.1-sol")).toBe(true);

  expect(render({ allowed: false }).action?.props.disabled).toBe(true);
  expect(render().selectedModel).toBe("gpt-6.1-sol");
  expect(h.open).toHaveBeenCalledTimes(1);
});

it("reports an unavailable catalog when the Agent declares no model selector", async () => {
  h.invoke.mockResolvedValue(checked);
  h.open.mockResolvedValueOnce({ ...catalogDraft, configOptions: [] });
  render({ readModels: true });
  await settle();
  render({ readModels: true });
  await settle();
  const view = render({ readModels: true });
  expect(view.modelOption).toBeNull();
  expect(view.modelsUnavailable).toBe(S.modelOptionsNotReported);
});

it("opens a work conversation only after exact model and write verification", async () => {
  h.invoke.mockResolvedValue(checked);
  const finish = vi.fn(() => true);
  const props = { onOpenIntent: () => finish };
  const base = {
    key: "work-key",
    configCheck: { status: "ready" },
    configOptions: [
      { id: "model", currentValue: "saved-model" },
      { id: "reasoning", currentValue: "high" },
    ],
  };
  h.open.mockResolvedValueOnce(base).mockResolvedValueOnce({
    ...base,
    workspaceWriteVerified: true,
  });
  render(props);
  await settle();
  const click = () => (render(props).workAction!.props.onClick as () => void)();
  click();
  await settle();
  expect(finish).not.toHaveBeenCalled();
  expect(render(props).notice).toContain(S.openWorkFailed);
  click();
  await settle();
  expect(finish).toHaveBeenCalledExactlyOnceWith(
    base.key,
    expect.any(Function),
  );
  expect(h.open).toHaveBeenLastCalledWith({
    agentId: agent.id,
    cwd: "/project",
    fresh: true,
    configOptions: { model: "saved-model", reasoning: "high" },
    openPurpose: "codex-official-work",
  });
});

it.each([
  ["AGENT_WORK_DIRECTORY_UNAVAILABLE", ERROR_STRINGS.workDirectoryUnavailable],
  [new Error("AGENT_OPEN_TIMEOUT"), ERROR_STRINGS.agentOpenTimeout],
  [
    "AGENT_OPEN_SERVICE_RUNTIME_UNVERIFIED",
    ERROR_STRINGS.agentOpenServiceRuntimeUnverified,
  ],
  ["AGENT_OPEN_TIMEOUT: private detail", S.openWorkFailed],
] as const)(
  "explains a failed official work opening (%s)",
  async (reason, message) => {
    h.invoke.mockResolvedValue(checked);
    h.open.mockRejectedValueOnce(reason);
    const finish = vi.fn();
    const options = { onOpenIntent: () => finish };
    render(options);
    await settle();
    const ready = render(options);
    expect(ready.workAction).not.toBeNull();
    (ready.workAction!.props as { onClick: () => void }).onClick();
    await settle();
    const failed = render(options);
    expect(failed.notice).toContain(message);
    expect(failed.notice).not.toContain("private detail");
    expect(failed.workAction!.props).toMatchObject({ disabled: false });
    expect(failed.selectedModel).toBe("saved-model");
    expect(finish).not.toHaveBeenCalled();
    expect(h.open).toHaveBeenCalledOnce();
  },
);
