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
  current: undefined as unknown,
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
  threads: {
    open: async (input: unknown) => {
      const result = await h.open(input);
      h.current = result;
      return result;
    },
    thread: () => h.current,
    discardDraft: h.discard,
  },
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
let draftChoice: Props["draftChoice"];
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
    zeroSend: true,
    workspaceWrite: true,
  },
};
const connection = {
  identity: "established",
  agentId: agent.id,
  cwd: "/project",
  resumed: false,
  connectionId: "current",
};
const opened = {
  ...connection,
  key: "owned-thread",
  conversationAccess: {
    kind: "zero-send",
    receipt: {
      accountVerified: true,
      model: "saved-model",
      effort: "high",
      provider: "example",
      fileAccess: "read-only",
      toolNetwork: false,
      approval: "on-request",
    },
  },
};

function render(overrides: Partial<Props> = {}) {
  h.cursor = 0;
  draftChoice.agentId = (overrides.agent ?? agent).id;
  const view = useNewConversationCheck({
    draftChoice,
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
  for (let i = 0; i < 5; i++) await Promise.resolve();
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
  draftChoice = {
    agentId: agent.id,
    cwd: "/project",
    service: null,
    config: {},
  };
  h.slots = [];
  h.current = undefined;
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
    draftIntent: { id: expect.any(String), attempt: 1 },
    inquirySignal: expect.any(AbortSignal),
    inquiryCurrent: expect.any(Function),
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
            ...connection,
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
      expect(h.open.mock.calls[0][0].inquirySignal.aborted).toBe(true);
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
    ...connection,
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
    draftIntent: { id: expect.any(String), attempt: 1 },
    inquirySignal: expect.any(AbortSignal),
    inquiryCurrent: expect.any(Function),
    cancelWaitingDraft: true,
  });
});

it.each([
  ["AGENT_WORK_DIRECTORY_UNAVAILABLE", ERROR_STRINGS.workDirectoryUnavailable],
  [new Error("AGENT_OPEN_TIMEOUT"), ERROR_STRINGS.agentOpenTimeout],
  [
    "AGENT_OPEN_SERVICE_RUNTIME_UNVERIFIED",
    ERROR_STRINGS.agentOpenServiceRuntimeUnverified,
  ],
  [
    "AGENT_OPEN_ACCOUNT_PROFILE_REQUIRED",
    "请在「准备与连接」完成独立登录，使用原账号和同一工作区。原内容已保留。",
  ],
  ["AGENT_OPEN_ACCOUNT_PROFILE_REQUIRED: private detail", S.openWorkFailed],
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

const readOnly = {
  ...checked,
  officialConversationCheck: {
    ...checked.officialConversationCheck,
    readOnlyWork: true,
  },
};
const readOnlyReceipt = () => ({
  ...connection,
  key: "review-key",
  readOnlyWorkVerified: true,
  configCheck: { status: "ready" },
  configOptions: [
    { id: "model", currentValue: "saved-model" },
    { id: "reasoning", currentValue: "high" },
  ],
});
function readOnlyButton(view: ReturnType<typeof render>) {
  expect(view.readOnlyWorkAction).toBeTruthy();
  return view.readOnlyWorkAction!.props as {
    onClick: () => void;
    disabled: boolean;
    children: string;
  };
}
it.each([undefined, false, null, "true", 1])(
  "does not infer read-only work from %j",
  async (readOnlyWork) => {
    h.invoke.mockResolvedValue({
      ...checked,
      officialConversationCheck: {
        ...checked.officialConversationCheck,
        readOnlyWork,
      },
    });
    render();
    await settle();
    const current = render();
    expect(current.readOnlyWorkAction).toBeNull();
    expect(current.workAction).toBeTruthy();
    expect(current.action).toBeTruthy();
    expect(h.open).not.toHaveBeenCalled();
  },
);
it.each([false, undefined, null, "true", 1])(
  "offers only the read-only task when other operations are not explicitly granted (%j)",
  async (permission) => {
    h.invoke.mockResolvedValue({
      ...readOnly,
      officialConversationCheck: {
        ...readOnly.officialConversationCheck,
        workspaceWrite: permission,
        zeroSend: permission,
      },
    });
    render();
    await settle();
    const ready = render();
    expect(readOnlyButton(ready).disabled).toBe(false);
    expect(ready.workAction).toBeNull();
    expect(ready.action).toBeNull();
    expect(ready.notice).toContain("文件只读");
    expect(ready.notice).not.toContain("可写");
    expect(ready.notice).not.toContain("核对对话");
    expect(ready.blocksOrdinaryPreparation).toBe(true);
    expect(h.open).not.toHaveBeenCalled();
  },
);
it("exposes three separate choices and opens only the selected work permissions", async () => {
  h.invoke.mockResolvedValue(readOnly);
  const finish = vi.fn(() => true);
  const options = { onOpenIntent: () => finish };
  const request = deferred<ReturnType<typeof readOnlyReceipt>>();
  h.open.mockReturnValueOnce(request.value);
  render(options);
  await settle();
  const choices = render(options);
  expect(choices.notice).toContain("文件只读");
  expect(choices.notice).toContain("工具网络关闭");
  expect(choices.notice).toContain("你批准");
  expect(choices.notice).toContain("自动拒绝");
  expect(choices.notice).not.toContain("免费");
  const button = readOnlyButton(choices);
  expect(button.children).toBe(S.openReadOnlyWork);
  expect(button.disabled).toBe(false);
  expect(h.open).not.toHaveBeenCalled();
  button.onClick();
  button.onClick();
  (choices.workAction!.props.onClick as () => void)();
  action(choices).onClick();
  const waiting = render(options);
  expect(readOnlyButton(waiting)).toMatchObject({
    children: S.openingReadOnlyWork,
    disabled: true,
  });
  expect(waiting.workAction?.props.disabled).toBe(true);
  expect(waiting.action?.props.disabled).toBe(true);
  expect(h.open).toHaveBeenCalledExactlyOnceWith({
    agentId: agent.id,
    cwd: "/project",
    fresh: true,
    configOptions: { model: "saved-model", reasoning: "high" },
    openPurpose: "codex-official-readonly-work",
    draftIntent: { id: expect.any(String), attempt: 1 },
    inquirySignal: expect.any(AbortSignal),
    inquiryCurrent: expect.any(Function),
    cancelWaitingDraft: true,
  });
  request.resolve(readOnlyReceipt());
  await settle();
  expect(finish).toHaveBeenCalledExactlyOnceWith(
    "review-key",
    expect.any(Function),
  );
  expect(h.discard).not.toHaveBeenCalled();
});
it.each([
  { readOnlyWorkVerified: undefined },
  { readOnlyWorkVerified: "true" },
  { workspaceWriteVerified: true },
  { service: { id: "unexpected" } },
  { conversationAccess: opened.conversationAccess },
  { agentId: "other" },
  { cwd: "/elsewhere" },
  { resumed: true },
  { identity: "draft" },
  { connectionLost: true },
  { modelDrift: true },
  { configCheck: { status: "blocked" } },
  { configOptions: [{ id: "model", currentValue: "saved-model" }] },
  {
    configOptions: [
      ...readOnlyReceipt().configOptions,
      { id: "model", currentValue: "other" },
    ],
  },
  {
    configOptions: [
      ...readOnlyReceipt().configOptions,
      { id: "reasoning", currentValue: "low" },
    ],
  },
  {
    configOptions: [
      { id: "model", currentValue: "other" },
      { id: "reasoning", currentValue: "high" },
    ],
  },
  {
    configOptions: [
      { id: "model", currentValue: "saved-model" },
      { id: "reasoning", currentValue: "low" },
    ],
  },
])(
  "rejects a missing, mixed or stale read-only work report %j",
  async (change) => {
    h.invoke.mockResolvedValue(readOnly);
    h.open.mockResolvedValue({ ...readOnlyReceipt(), ...change });
    const finish = vi.fn(() => true);
    const options = { onOpenIntent: () => finish };
    render(options);
    await settle();
    readOnlyButton(render(options)).onClick();
    await settle();
    expect(finish).not.toHaveBeenCalled();
    expect(render(options).notice).toContain(S.openReadOnlyWorkFailed);
    expect(h.open).toHaveBeenCalledOnce();
  },
);
it.each(["work", "check"] as const)(
  "refuses a read-only receipt mixed into %s",
  async (kind) => {
    h.invoke.mockResolvedValue(readOnly);
    h.open.mockResolvedValue(
      kind === "work"
        ? { ...readOnlyReceipt(), workspaceWriteVerified: true }
        : { ...opened, readOnlyWorkVerified: true },
    );
    const finish = vi.fn(() => true);
    const options = { onOpenIntent: () => finish };
    render(options);
    await settle();
    const view = render(options);
    if (kind === "check") action(view).onClick();
    else (view.workAction!.props.onClick as () => void)();
    await settle();
    expect(finish).not.toHaveBeenCalled();
    expect(render(options).notice).toContain(
      kind === "check" ? S.openFailed : S.openWorkFailed,
    );
  },
);
it.each(["account", "folder", "program", "path"] as const)(
  "ignores a read-only reply after changing %s",
  async (cause) => {
    h.invoke.mockResolvedValue(readOnly);
    const request = deferred<ReturnType<typeof readOnlyReceipt>>();
    h.open.mockReturnValueOnce(request.value);
    const finish = vi.fn(() => true);
    const options = { onOpenIntent: () => finish };
    render(options);
    await settle();
    readOnlyButton(render(options)).onClick();
    if (cause === "account") invalidateAuthentication(agent.id);
    if (cause === "folder") render({ ...options, cwd: "/other" });
    if (cause === "program")
      render({ ...options, agent: { ...agent, programPath: "/new/agent" } });
    if (cause === "path") render({ ...options, eligible: false });
    render(options);
    request.resolve(readOnlyReceipt());
    await settle();
    expect(finish).not.toHaveBeenCalled();
    expect(h.open).toHaveBeenCalledOnce();
  },
);
it.each(["permissions", "config", "replaced", "connection"] as const)(
  "rechecks %s when navigation can finally move the draft",
  async (cause) => {
    h.invoke.mockResolvedValue(readOnly);
    const state = readOnlyReceipt();
    h.open.mockResolvedValue(state);
    let commit!: () => boolean;
    const options = {
      onOpenIntent: () => (_key: string, current: () => boolean) => {
        commit = current;
        return true;
      },
    };
    render(options);
    await settle();
    readOnlyButton(render(options)).onClick();
    await settle();
    expect(commit()).toBe(true);
    if (cause === "permissions") state.readOnlyWorkVerified = false;
    if (cause === "config") state.configOptions[1].currentValue = "low";
    if (cause === "replaced") h.current = { ...state };
    if (cause === "connection") state.connectionId = "replacement";
    expect(commit()).toBe(false);
  },
);

it("uses the declared capability and locks all buttons before capturing a draft", async () => {
  h.invoke.mockResolvedValue(readOnly);
  const reported = { ...readOnlyReceipt(), agentId: otherAgent.id };
  h.open.mockResolvedValue(reported);
  const finish = vi.fn(() => true);
  let nested!: () => void;
  const capture = vi.fn(() => {
    if (capture.mock.calls.length === 1) nested();
    return finish;
  });
  const options = { agent: otherAgent, onOpenIntent: capture };
  render(options);
  await settle();
  const view = render(options);
  nested = action(view).onClick;
  readOnlyButton(view).onClick();
  await settle();
  expect(capture).toHaveBeenCalledOnce();
  expect(h.open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      agentId: otherAgent.id,
      openPurpose: "codex-official-readonly-work",
    }),
  );
  expect(finish).toHaveBeenCalledOnce();
});
it("does not open the previous model between selection and the next render", async () => {
  h.invoke.mockResolvedValue(readOnly);
  h.open.mockResolvedValueOnce(catalogDraft);
  render({ readModels: true });
  await settle();
  render({ readModels: true });
  await settle();
  const view = render({ readModels: true });
  const old = readOnlyButton(view);
  expect(view.pickModel("gpt-6.1-sol")).toBe(true);
  old.onClick();
  await settle();
  expect(h.open).toHaveBeenCalledOnce();
  expect(render().selectedModel).toBe("gpt-6.1-sol");
});
it("invalidates an older delayed move even if a later click returns the same object", async () => {
  h.invoke.mockResolvedValue(readOnly);
  const state = readOnlyReceipt();
  h.open.mockResolvedValue(state);
  const commits: (() => boolean)[] = [];
  const options = {
    onOpenIntent: () => (_key: string, current: () => boolean) => {
      commits.push(current);
      return true;
    },
  };
  render(options);
  await settle();
  readOnlyButton(render(options)).onClick();
  await settle();
  expect(commits[0]()).toBe(true);
  readOnlyButton(render(options)).onClick();
  await settle();
  expect(commits[0]()).toBe(false);
  expect(commits[1]()).toBe(true);
});
