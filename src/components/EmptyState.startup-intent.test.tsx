import { NewConversationLocationBar } from "./NewConversationLocationBar";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import type { ThreadState } from "../runtime/session_types";

// Use the existing archived-draft hook harness. Only the external bridge is
// controlled; EmptyState, first-send admission and draft persistence are real.
const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as { value?: unknown; deps?: unknown[]; cleanup?: () => void }[],
  effects: [] as (() => void)[],
  open: vi.fn(),
  send: vi.fn(),
  setConfig: vi.fn(),
  discard: vi.fn(),
  threads: new Map<string, ThreadState>(),
  workReady: true,
  canonical: null as string | null,
  workPaused: false,
  workError: null as string | null,
  workRetry: vi.fn(),
  renderingComposer: false,
  composerWorkReady: false,
  catalogue: {
    ready: true,
    loading: false,
    error: null as string | null,
    archives: [] as unknown[],
    recoveries: [] as unknown[],
  },
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const slot = (h.slots[h.cursor++] ??= {
      value: typeof initial === "function" ? initial() : initial,
    });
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
    if (
      !slot.deps ||
      deps.some((value, index) => !Object.is(value, slot.deps?.[index]))
    ) {
      h.effects.push(() => {
        slot.cleanup?.();
        slot.cleanup = effect() || undefined;
      });
      slot.deps = deps;
    }
  },
  useLayoutEffect: () => {},
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class {},
}));
vi.mock("../runtime/worktrees", () => ({
  worktrees: {
    snapshot: () => h.catalogue,
    subscribe: () => () => {},
    load: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock("../runtime/dialogs", () => ({ chooseDirectory: vi.fn() }));
vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: (cwd: string | null) => {
    const child = h.renderingComposer;
    const ready = cwd !== null && (child ? h.composerWorkReady : h.workReady);
    return {
      cwd: ready ? (h.canonical ?? cwd) : undefined,
      ready,
      error: cwd && !ready ? h.workError : null,
      enabled: () => cwd === null || (ready && !h.workPaused),
      retry: () => {
        if (!cwd) return;
        if (child) h.composerWorkReady = true;
        else h.workRetry(cwd);
      },
    };
  },
}));
vi.mock("../runtime/connection_hold", () => ({ useConnectionHold: () => {} }));
vi.mock("../runtime/credentials", async (original) => ({
  ...(await original<typeof import("../runtime/credentials")>()),
  listCredentials: vi.fn().mockResolvedValue([]),
  subscribeCredentialChanges: () => () => {},
}));
vi.mock("../runtime/setup_storage", () => ({
  useSetupStorage: () => ({}),
  setupStorage: {
    completed: () => true,
    confirmedSelection: () => ({
      service: null,
      config: { model: "saved-model", reasoning: "high" },
    }),
  },
}));
vi.mock("../runtime/sessions", async (original) => ({
  ...(await original<typeof import("../runtime/sessions")>()),
  useThread: (key: string | null) =>
    key ? (h.threads.get(key) ?? null) : null,
  threads: {
    open: h.open,
    thread: (key: string) => h.threads.get(key),
    discardDraft: h.discard,
    setConfig: h.setConfig,
    confirmRestoredConfig: vi.fn().mockResolvedValue(undefined),
    send: h.send,
    dequeue: vi.fn(),
  },
}));
import { EmptyState } from "./EmptyState";
import { invoke } from "@tauri-apps/api/core";
import { ZERO_SEND_STRINGS } from "../runtime/conversation_access";
import { Composer } from "./Composer";
import { ComposerWorkNotice } from "./ComposerWorkNotice";
import { PreservedDrafts } from "./PreservedDrafts";
import { NewConversationAgentDialog } from "./NewConversationPickers";
import { chooseDirectory } from "../runtime/dialogs";
import { ERROR_STRINGS } from "../runtime/error_strings";
import { STRINGS } from "../runtime/strings";
import { WORKSPACE_STRINGS } from "../runtime/workspace_strings";
import {
  composerDrafts,
  draftPersistence,
  newConversationChoice,
} from "../runtime/drafts";
import { allowAutomaticConnection } from "../runtime/connection_intent";
import { freshThreadState } from "../runtime/session_projection";
import { pauseQueueForExit } from "../runtime/prompt_admission";
import { browserSurfaceGuard } from "../runtime/browser_surface";
import type { AgentCardModel } from "../runtime/agents";
import { removalArchive } from "../runtime/worktree_remove.test-fixtures";

type Element = ReactElement<Record<string, unknown>>;
const props: ComponentProps<typeof EmptyState> = {
  active: true,
  agents: [
    { id: "ready-agent", name: "Agent", status: "installed" } as AgentCardModel,
  ],
  onGoSettings: vi.fn(),
  onStarted: vi.fn(),
  onPreparedKey: vi.fn(),
  onProjectChange: vi.fn(),
};
function nodes(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Record<string, unknown>>(child)
      ? [
          child,
          ...nodes(
            child.type === NewConversationLocationBar
              ? NewConversationLocationBar(
                  child.props as ComponentProps<
                    typeof NewConversationLocationBar
                  >,
                )
              : (child.props.children as ReactNode),
          ),
        ]
      : [],
  );
}
function render(): Element[] {
  for (let pass = 0; pass < 10; pass++) {
    h.cursor = 0;
    const view = nodes(EmptyState(props));
    if (!h.effects.length) return view;
    h.effects.splice(0).forEach((effect) => effect());
  }
  throw new Error("render loop");
}
function composer(): Element {
  return render().find((node) => node.type === Composer)!;
}
function control(label: string): Element {
  return nodes(composer().props.controls as ReactNode).find(
    (node) => node.props["aria-label"] === label,
  )!;
}
function composerControls(): Element[] {
  const view = composer();
  const { slots, cursor, effects } = h;
  h.slots = [];
  h.cursor = 0;
  h.effects = [];
  h.renderingComposer = true;
  try {
    return nodes(Composer(view.props as ComponentProps<typeof Composer>));
  } finally {
    Object.assign(h, { slots, cursor, effects, renderingComposer: false });
  }
}
function beginModelCheck() {
  const check = composerControls().find(
    (node) => node.type === "button" && node.props.children === "检查模型设置",
  )!;
  (check.props.onClick as () => void)();
}
function chooseSameAgent() {
  (control("选择 Agent").props.onClick as () => void)();
  const picker = render().find(
    (node) => node.type === NewConversationAgentDialog,
  )!;
  (picker.props.onPick as (id: string) => void)("ready-agent");
  render();
}
function prepared(key = "prepared") {
  const state = freshThreadState(
    key,
    "ready-agent",
    h.canonical ?? "/project",
    "native",
  );
  state.configOptions = [
    {
      id: "model",
      category: "model",
      name: "Model",
      type: "select",
      currentValue: "saved-model",
      options: [
        { value: "saved-model", name: "Saved" },
        { value: "other-model", name: "Other" },
      ],
    },
    {
      id: "reasoning",
      name: "Reasoning",
      type: "select",
      currentValue: "high",
      options: [
        { value: "high", name: "High" },
        { value: "low", name: "Low" },
      ],
    },
  ];
  return state;
}
async function settle() {
  for (let step = 0; step < 20; step++) await Promise.resolve();
}
function unmount() {
  h.slots.forEach((slot) => slot.cleanup?.());
  h.slots = [];
  h.effects = [];
}
async function beginSend() {
  // Composer marks its actual submitted snapshot before invoking onSend.
  const view = composer();
  composerDrafts.update("new", (draft) => ({ ...draft, sendPending: true }));
  const result = await (
    view.props.onSend as (
      blocks: unknown[],
      draft: unknown,
    ) => Promise<void | false>
  )([{ type: "text", text: "Explicit request" }], composerDrafts.read("new"));
  // Honor Composer.tsx's false acknowledgment: preparation did not send, so
  // release its submit marker without clearing the retained input.
  if (
    result === false &&
    composerDrafts.read("new").sendPending &&
    !composerDrafts.read("new").pendingConversation
  )
    composerDrafts.update("new", (draft) => ({ ...draft, sendPending: false }));
  return result;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(invoke).mockImplementation(async (name) =>
    name === "agent_preparation" ? { dependencies: [], links: [] } : null,
  );
  h.slots = [];
  h.effects = [];
  h.workReady = true;
  h.canonical = null;
  h.workPaused = false;
  h.workError = null;
  h.composerWorkReady = false;
  h.workRetry.mockReset();
  vi.mocked(chooseDirectory).mockReset();
  h.catalogue = {
    ready: true,
    loading: false,
    error: null,
    archives: [],
    recoveries: [],
  };
  h.threads.clear();
  h.open.mockReset().mockImplementation(async () => {
    const state = prepared();
    h.threads.set(state.key, state);
    return state;
  });
  h.send.mockReset().mockImplementation(async (key: string) => {
    h.threads.get(key)!.identity = "established";
  });
  h.setConfig.mockReset().mockImplementation(async (key, id, value) => {
    h.threads
      .get(key)!
      .configOptions.find((option) => option.id === id)!.currentValue = value;
  });
  h.discard.mockReset().mockImplementation(async (key: string) => {
    h.threads.delete(key);
  });
  props.active = true;
  vi.mocked(props.onStarted)
    .mockReset()
    .mockImplementation((_key, _focus, prepare) => {
      prepare?.();
    });
  vi.mocked(props.onPreparedKey!).mockClear();
  allowAutomaticConnection("ready-agent");
  Object.assign(newConversationChoice, {
    agentId: "ready-agent",
    cwd: "/project",
    reviewRequired: false,
    service: null,
    config: { model: "saved-model", reasoning: "high" },
  });
  composerDrafts.update("new", () => ({
    text: "Keep this draft",
    attachments: [
      {
        id: "kept",
        kind: "file",
        name: "keep.txt",
        content: "Keep this attachment",
      },
    ],
  }));
  vi.spyOn(draftPersistence, "flush").mockResolvedValue();
});
afterEach(() => {
  unmount();
  vi.useRealTimers();
  vi.restoreAllMocks();
  composerDrafts.clear("new");
  composerDrafts.clear("session:official-checked");
});

it("restores a complete ready choice and draft without opening a new conversation on mount", async () => {
  const original = composerDrafts.read("new");
  const choice = structuredClone({ ...newConversationChoice });
  composer();
  await vi.advanceTimersByTimeAsync(300);
  render();
  expect(h.open).not.toHaveBeenCalled();
  expect(h.setConfig).not.toHaveBeenCalled();
  expect(h.send).not.toHaveBeenCalled();
  expect(composerDrafts.read("new")).toBe(original);
  expect({ ...newConversationChoice }).toEqual(choice);
});

it.each(["loading", "paused", "failed"])(
  "checks the picked folder before continuing a first send (%s)",
  async (status) => {
    newConversationChoice.cwd = null;
    vi.mocked(chooseDirectory).mockResolvedValue("/project");
    const original = composerDrafts.read("new");
    expect(await beginSend()).toBe(false);
    h.workReady = status === "paused";
    h.workPaused = status === "paused";
    h.workError = status === "failed" ? STRINGS.repair.workLoadFailed : null;
    expect(composer().props.sendRequest).toBe(0);
    expect(newConversationChoice.cwd).toBe("/project");
    await vi.advanceTimersByTimeAsync(300);
    expect(h.open).not.toHaveBeenCalled();

    h.workReady = true;
    h.workPaused = false;
    h.workError = null;
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(composer().props.disabled).toBe(false);
    expect(h.open).toHaveBeenCalledOnce();
    expect(composer().props.sendRequest).toBe(status === "loading" ? 1 : 0);
    expect(composerDrafts.read("new")).toMatchObject(original);
    expect(h.send).not.toHaveBeenCalled();
    if (status !== "loading") {
      await beginSend();
      expect(h.send).toHaveBeenCalledOnce();
    }
  },
);

it.each(["same", "reselected", "retargeted"])(
  "binds a first send to the picked folder's first confirmed path (%s)",
  async (choice) => {
    newConversationChoice.cwd = null;
    vi.mocked(chooseDirectory).mockResolvedValueOnce("/alias");
    await beginSend();
    h.workReady = false;
    expect(composer().props.sendRequest).toBe(0);
    await settle();
    if (choice === "reselected") {
      vi.mocked(chooseDirectory).mockResolvedValueOnce("/other");
      const bar = render().find(
        (node) => node.type === NewConversationLocationBar,
      )!;
      (bar.props.onPick as () => void)();
      await settle();
      render();
    }
    h.canonical = "/real";
    h.workReady = true;
    render();
    if (choice === "retargeted") {
      h.canonical = "/another";
      render();
    }
    await vi.advanceTimersByTimeAsync(300);
    expect(h.open).toHaveBeenCalledOnce();
    expect(h.open).toHaveBeenCalledWith(
      expect.objectContaining({ cwd: h.canonical }),
    );
    expect(composer().props.disabled).toBe(false);
    expect(composer().props.sendRequest).toBe(choice === "same" ? 1 : 0);
    expect(newConversationChoice.cwd).toBe(
      choice === "reselected" ? "/other" : "/alias",
    );
  },
);

it.each(["error", "malformed"])(
  "rechecking a failed preparation route keeps the first draft unsent (%s)",
  async (failure) => {
    newConversationChoice.cwd = null;
    vi.mocked(chooseDirectory).mockResolvedValue("/project");
    vi.mocked(invoke).mockImplementation(async (name, args) => {
      if (name !== "agent_preparation") return null;
      if ((args as { refresh: boolean }).refresh)
        return { dependencies: [], links: [] };
      if (failure === "error") throw new Error("unavailable");
      return { dependencies: [] };
    });
    const original = composerDrafts.read("new");
    await beginSend();
    render();
    await settle();
    const retry = render().find(
      (node) => node.props.children === ZERO_SEND_STRINGS.retryRouteCheck,
    )!;
    expect(h.open).not.toHaveBeenCalled();
    (retry.props.onClick as () => void)();
    render();
    await settle();
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(composer().props.disabled).toBe(false);
    expect(composer().props.sendRequest).toBe(0);
    expect(composerDrafts.read("new")).toMatchObject(original);
    await beginSend();
    expect(h.send).toHaveBeenCalledOnce();
  },
);

function conflictingModel() {
  const model = "mistral-medium-3.5";
  const reportedModel = "zai-glm-5-3-flash-vibe-free";
  newConversationChoice.config = { model, reasoning: "high" };
  const state = prepared();
  const modelOption = state.configOptions[0];
  modelOption.currentValue = reportedModel;
  modelOption.options = [{ value: reportedModel, name: "Other" }];
  return state;
}

it("keeps a cold draft unsent while the Agent's saved model is being checked and after a conflict", async () => {
  const state = conflictingModel();
  const config = { ...newConversationChoice.config };
  const original = composerDrafts.read("new");
  let reportModel = () => {};
  const readback = new Promise<void>((resolve) => {
    reportModel = resolve;
  });
  h.open.mockImplementation(async () => {
    await readback;
    h.threads.set(state.key, state);
    return state;
  });
  composer();
  await settle();
  try {
    expect(composer().props.disabled).toBe(true);
    const originalSend = composer().props.onSend as NonNullable<
      ComponentProps<typeof Composer>["onSend"]
    >;
    expect(await beginSend()).toBe(false);
    expect(h.open).not.toHaveBeenCalled();
    beginModelCheck();
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(h.open).toHaveBeenCalledOnce();
    expect(h.send).not.toHaveBeenCalled();
    expect(composer().props.disabled).toBe(true);
    const editor = composerControls().find((node) => node.type === "textarea")!;
    (editor.props.onKeyDown as (event: unknown) => void)({
      key: "Enter",
      nativeEvent: {},
      preventDefault: vi.fn(),
    });
    expect(h.open).toHaveBeenCalledOnce();
    expect(h.send).not.toHaveBeenCalled();
    reportModel();
    await settle();
    render();
    expect(composer().props.disabled).toBe(true);
    expect(composer().props.sendRequest).toBe(0);
    expect(h.setConfig).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(newConversationChoice.config).toEqual(config);
    expect(
      await originalSend([{ type: "text", text: original.text }], original),
    ).toBe(false);
    const draft = composerDrafts.read("new");
    expect(draft.text).toBe(original.text);
    expect(draft.attachments).toEqual(original.attachments);
    expect(draft.sendPending).toBeFalsy();
    expect(draft.pendingConversation).toBeUndefined();
  } finally {
    reportModel();
    await settle();
  }
});

it("does not restart preparation when an earlier send callback arrives after a model conflict", async () => {
  const state = conflictingModel();
  h.open.mockImplementation(async () => {
    h.threads.set(state.key, state);
    return state;
  });
  const delayedSend = composer().props.onSend as NonNullable<
    ComponentProps<typeof Composer>["onSend"]
  >;
  (control("模型与来源").props.onClick as () => void)();
  render();
  await vi.advanceTimersByTimeAsync(300);
  expect(h.open).toHaveBeenCalledOnce();
  expect(composer().props.disabled).toBe(true);

  const current = composerDrafts.read("new");
  expect(
    await delayedSend([{ type: "text", text: current.text }], current),
  ).toBe(false);
  render();
  await vi.advanceTimersByTimeAsync(300);
  expect(h.open).toHaveBeenCalledOnce();
  expect(h.send).not.toHaveBeenCalled();
  expect(composer().props.disabled).toBe(true);
  expect(composerDrafts.read("new")).toBe(current);
});

function checkedConversation() {
  vi.mocked(invoke).mockImplementation(async (name) =>
    name === "agent_preparation"
      ? {
          dependencies: [],
          links: [],
          officialConversationCheck: {
            id: "official-check",
            modelOptionId: "model",
            reasoningOptionId: "reasoning",
            zeroSend: true,
            workspaceWrite: true,
          },
        }
      : null,
  );
  const state = prepared("official-checked");
  state.identity = "established";
  state.conversationAccess = {
    kind: "zero-send",
    receipt: {
      accountVerified: true,
      provider: "openai",
      fileAccess: "read-only",
      toolNetwork: false,
      approval: "on-request",
      model: "saved-model",
      effort: "high",
    },
  };
  return state;
}

function checkedOpenAction() {
  return render().find(
    (node) =>
      node.type === "button" && node.props.children === ZERO_SEND_STRINGS.open,
  )!;
}

it("moves unsent text and attachments to the declared conversation without sending", async () => {
  const state = checkedConversation();
  h.open.mockImplementation(async () => {
    h.threads.set(state.key, state);
    return state;
  });
  const original = composerDrafts.read("new");
  render();
  await settle();
  chooseSameAgent();
  await vi.advanceTimersByTimeAsync(300);
  expect(h.open).not.toHaveBeenCalled();
  expect(composer().props.disabled).toBe(true);
  const action = checkedOpenAction();
  expect(action.props.disabled).toBe(false);
  (action.props.onClick as () => void)();
  (action.props.onClick as () => void)();
  await settle();
  expect(h.open).toHaveBeenCalledExactlyOnceWith({
    agentId: "ready-agent",
    cwd: "/project",
    configOptions: { model: "saved-model", reasoning: "high" },
    fresh: true,
    openPurpose: "codex-official-check",
    draftIntent: { id: expect.any(String), attempt: 1 },
    inquirySignal: expect.any(AbortSignal),
    inquiryCurrent: expect.any(Function),
  });
  expect(props.onStarted).toHaveBeenCalledExactlyOnceWith(
    state.key,
    false,
    expect.any(Function),
  );
  expect(h.send).not.toHaveBeenCalled();
  expect(composerDrafts.read(`session:${state.key}`)).toBe(original);
  expect(composerDrafts.hasContent("new")).toBe(false);
});

it.each(["acknowledged", "edited", "superseded", "failed"])(
  "keeps checked-open input visible while native browser hide is %s",
  async (outcome) => {
    const state = checkedConversation();
    h.open.mockImplementation(async () => {
      h.threads.set(state.key, state);
      return state;
    });
    let resume!: () => void;
    let fail!: (reason: unknown) => void;
    const hide = new Promise<void>((resolve, reject) => {
      resume = resolve;
      fail = reject;
    });
    const surface = browserSurfaceGuard.register(
      async () => {},
      () => hide,
    );
    const opened = vi.fn();
    vi.mocked(props.onStarted).mockImplementationOnce(
      (key, _focus?: boolean, prepare?: () => boolean) => {
        browserSurfaceGuard.runLatest(() => {
          if (prepare?.() !== false) opened(key);
        });
      },
    );

    try {
      const original = composerDrafts.read("new");
      render();
      await settle();
      (checkedOpenAction().props.onClick as () => void)();
      await settle();
      expect(browserSurfaceGuard.hasPendingNavigation).toBe(true);
      expect(opened).not.toHaveBeenCalled();
      expect(composerDrafts.read("new")).toBe(original);
      expect(composerDrafts.hasContent(`session:${state.key}`)).toBe(false);

      if (outcome === "edited")
        composerDrafts.update("new", (draft) => ({
          ...draft,
          text: "New edit while navigating",
        }));
      if (outcome === "superseded") browserSurfaceGuard.runLatest(() => {});
      const currentInput = composerDrafts.read("new");
      if (outcome === "failed") fail(new Error("native hide failed"));
      else resume();
      await settle();
      if (outcome === "acknowledged") {
        expect(opened).toHaveBeenCalledExactlyOnceWith(state.key);
        expect(composerDrafts.read(`session:${state.key}`)).toBe(original);
        expect(composerDrafts.hasContent("new")).toBe(false);
      } else {
        expect(opened).not.toHaveBeenCalled();
        expect(composerDrafts.read("new")).toBe(currentInput);
        expect(composerDrafts.hasContent(`session:${state.key}`)).toBe(false);
      }
      expect(h.send).not.toHaveBeenCalled();
    } finally {
      browserSurfaceGuard.runLatest(() => {});
      resume();
      surface.release();
      await settle();
    }
  },
);

it.each(["edited", "destination", "left and returned", "failed"] as const)(
  "retains its source draft without sending when the checked open is %s",
  async (outcome) => {
    const state = checkedConversation();
    const navigated = vi.fn();
    vi.mocked(props.onStarted).mockImplementationOnce(
      (key, _focus, prepare) => {
        if (prepare?.() !== false) navigated(key);
      },
    );
    const destinationKey = `session:${state.key}`;
    let finish!: (state: ThreadState) => void;
    h.open.mockImplementation(
      () =>
        new Promise<ThreadState>((resolve) => {
          finish = resolve;
        }),
    );
    render();
    await settle();
    (checkedOpenAction().props.onClick as () => void)();
    expect(h.open).toHaveBeenCalledOnce();
    if (outcome === "edited")
      composerDrafts.update("new", (draft) => ({
        ...draft,
        text: "An edit during the check",
      }));
    if (outcome === "destination")
      composerDrafts.update(destinationKey, () => ({
        text: "Already owned by the destination editor",
        attachments: [],
      }));
    if (outcome === "left and returned") {
      props.active = false;
      render();
      props.active = true;
      render();
    }
    const expected = composerDrafts.read("new");
    const destination = composerDrafts.read(destinationKey);
    if (outcome === "failed") state.conversationAccess = undefined;
    h.threads.set(state.key, state);
    finish(state);
    await settle();
    render();
    expect(navigated).not.toHaveBeenCalled();
    expect(h.discard).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(composerDrafts.read("new")).toBe(expected);
    expect(composerDrafts.read(destinationKey)).toBe(destination);
  },
);

it("does not replace a newer browser navigation when a checked open replies", async () => {
  const state = checkedConversation();
  let finish!: (state: ThreadState) => void;
  h.open.mockImplementation(
    () => new Promise<ThreadState>((resolve) => (finish = resolve)),
  );
  const original = composerDrafts.read("new");
  render();
  await settle();
  (checkedOpenAction().props.onClick as () => void)();
  expect(h.open).toHaveBeenCalledOnce();

  let hidden!: () => void;
  const surface = browserSurfaceGuard.register(
    () => new Promise<void>((resolve) => (hidden = resolve)),
  );
  const newerNavigation = vi.fn();
  browserSurfaceGuard.runLatest(newerNavigation);
  try {
    finish(state);
    await settle();
    expect(props.onStarted).not.toHaveBeenCalled();
    expect(composerDrafts.read("new")).toBe(original);
    expect(composerDrafts.hasContent(`session:${state.key}`)).toBe(false);
    hidden();
    await settle();
    expect(newerNavigation).toHaveBeenCalledOnce();
  } finally {
    surface.release();
    hidden?.();
    await settle();
  }
});

it("does not request a checked open while its attachment is still loading", async () => {
  checkedConversation();
  composerDrafts.update("new", (draft) => ({
    ...draft,
    attachments: draft.attachments.map((item) => ({ ...item, loading: true })),
  }));
  const draft = composerDrafts.read("new");
  render();
  await settle();
  const action = checkedOpenAction();
  expect(action.props.disabled).toBe(true);
  (action.props.onClick as () => void)();
  await settle();
  expect(h.open).not.toHaveBeenCalled();
  expect(h.send).not.toHaveBeenCalled();
  expect(composerDrafts.read("new")).toBe(draft);
});

it.each(["retry", "reselect"] as const)(
  "recovers the same restored working folder through %s with the draft intact",
  async (action) => {
    const original = composerDrafts.read("new");
    const choice = structuredClone({ ...newConversationChoice });
    h.workReady = false;
    h.workError = ERROR_STRINGS.workDirectoryUnavailable;
    h.workRetry.mockImplementation(() => {
      h.workReady = true;
      h.workError = null;
    });
    const sendButton = () =>
      composerControls().find(
        (node) =>
          node.type === "button" &&
          typeof node.props.className === "string" &&
          node.props.className.split(" ").includes("c-send"),
      )!;
    const workNotice = () =>
      composerControls().find((node) => node.type === ComposerWorkNotice);
    expect(sendButton().props.disabled).toBe(true);
    expect(workNotice()?.props.message).not.toBe(
      ERROR_STRINGS.workDirectoryUnavailable,
    );
    expect(
      render().some(
        (node) => node.props.children === WORKSPACE_STRINGS.folderUnavailable,
      ),
    ).toBe(true);
    if (action === "retry") {
      folderRecovery().onRecheck();
    } else {
      vi.mocked(chooseDirectory).mockResolvedValue("/project");
      const folder = render().find(
        (node) =>
          node.type === "button" &&
          node.props.children === WORKSPACE_STRINGS.changeFolder,
      )!;
      (folder.props.onClick as () => void)();
      await settle();
    }
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(h.workRetry).toHaveBeenCalledExactlyOnceWith("/project");
    if (action === "retry") {
      expect(h.open).not.toHaveBeenCalled();
      expect(composer().props.disabled).toBe(true);
      beginModelCheck();
      render();
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(workNotice()?.props.message).not.toBe(
      ERROR_STRINGS.workDirectoryUnavailable,
    );
    expect(sendButton().props.disabled).toBe(false);
    expect(h.send).not.toHaveBeenCalled();
    expect(composerDrafts.read("new")).toBe(original);
    expect({ ...newConversationChoice }).toEqual(choice);
  },
);

function folderRecovery() {
  const bar = render().find(
    (node) => node.type === NewConversationLocationBar,
  )!;
  return bar.props.folderRecovery as NonNullable<
    ComponentProps<typeof NewConversationLocationBar>["folderRecovery"]
  >;
}

it("keeps directory actions during a recheck and passes a replacement to the original draft", async () => {
  const originalDraft = composerDrafts.read("new");
  h.workReady = false;
  h.workError = ERROR_STRINGS.workDirectoryUnavailable;
  h.workRetry.mockImplementation(() => {
    h.workError = null;
  });
  folderRecovery().onRecheck();
  expect(folderRecovery()).toMatchObject({
    folder: "/project",
    rechecking: true,
  });
  expect(composer().props.prepareAction).toBeUndefined();
  expect(h.open).not.toHaveBeenCalled();

  const replace = () =>
    render().find(
      (node) =>
        node.type === "button" &&
        node.props.children === WORKSPACE_STRINGS.changeFolder,
    )!;
  vi.mocked(chooseDirectory)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce("/replacement");
  (replace().props.onClick as () => void)();
  await settle();
  expect(folderRecovery().folder).toBe("/project");
  (replace().props.onClick as () => void)();
  await settle();
  expect(folderRecovery()).toBeUndefined();
  expect(newConversationChoice.cwd).toBe("/replacement");
  expect(composerDrafts.read("new")).toBe(originalDraft);
  expect(h.send).not.toHaveBeenCalled();
});

it("discards the folder picker result if another draft restores with the same Agent and folder", async () => {
  const saved = composerDrafts.read("new");
  const ticket = await composerDrafts.preserveNew();
  const [[savedKey]] = composerDrafts.preserved();
  composerDrafts.clearPreservedNew(ticket);
  composerDrafts.update("new", () => ({
    text: "other draft",
    attachments: [],
  }));
  props.onRestoreDraft = async (key) => {
    await composerDrafts.restorePreserved(key);
    return true;
  };
  let allowRestore!: () => void;
  const save = new Promise<void>((resolve) => {
    allowRestore = resolve;
  });
  let pick!: (folder: string) => void;
  const chooser = new Promise<string>((resolve) => {
    pick = resolve;
  });
  vi.mocked(draftPersistence.flush).mockReturnValueOnce(save);
  vi.mocked(chooseDirectory).mockReturnValueOnce(chooser);
  h.workReady = false;
  h.workError = ERROR_STRINGS.workDirectoryUnavailable;
  try {
    const retained = render().find((node) => node.type === PreservedDrafts)!;
    const restoration = (
      retained.props.onRestore as (key: string) => Promise<void>
    )(savedKey);
    const replace = render().find(
      (node) =>
        node.type === "button" &&
        node.props.children === WORKSPACE_STRINGS.changeFolder,
    )!;
    (replace.props.onClick as () => void)();
    expect(chooseDirectory).toHaveBeenCalledExactlyOnceWith("/project");
    allowRestore();
    await restoration;
    expect(composerDrafts.read("new").text).toBe(saved.text);
    pick("/stale-selection");
    await settle();
    expect(folderRecovery().folder).toBe("/project");
    expect(newConversationChoice.cwd).toBe("/project");
    expect(composerDrafts.read("new").attachments).toEqual(
      saved.attachments.map((item) => ({
        ...item,
        recovered: true,
        imageChecked: undefined,
      })),
    );
    expect(h.open).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  } finally {
    delete props.onRestoreDraft;
  }
});

it.each(["hidden-return", "remount", "ready-refresh"])(
  "%s does not turn the restored choice into a new preparation intent",
  async (change) => {
    const original = composerDrafts.read("new");
    if (change === "ready-refresh") h.workReady = false;
    composer();
    if (change === "hidden-return") {
      props.active = false;
      render();
      props.active = true;
    } else if (change === "remount") unmount();
    else h.workReady = true;
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(h.open).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
    expect(composerDrafts.read("new")).toBe(original);
  },
);

it.each(["agent", "model"])(
  "an explicit %s action may prepare once without changing the saved choice or sending",
  async (action) => {
    const original = composerDrafts.read("new");
    const choice = structuredClone({ ...newConversationChoice });
    if (action === "agent") chooseSameAgent();
    else (control("模型与来源").props.onClick as () => void)();
    render();
    await vi.advanceTimersByTimeAsync(300);
    render();
    expect(h.open).toHaveBeenCalledOnce();
    expect(h.open).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: "ready-agent", cwd: "/project" }),
    );
    expect(h.open.mock.calls[0][0].nativeSessionId).toBeUndefined();
    expect(h.send).not.toHaveBeenCalled();
    expect(composerDrafts.read("new")).toBe(original);
    expect({ ...newConversationChoice }).toEqual(choice);
    expect(props.onPreparedKey).toHaveBeenLastCalledWith("prepared");
  },
);

it("retains an already prepared draft and its browser owner while hidden without another preparation", async () => {
  const original = composerDrafts.read("new");
  chooseSameAgent();
  await vi.advanceTimersByTimeAsync(300);
  render();
  const state = h.threads.get("prepared");
  expect(props.onPreparedKey).toHaveBeenLastCalledWith("prepared");
  props.active = false;
  render();
  await vi.advanceTimersByTimeAsync(300);
  props.active = true;
  render();
  await vi.advanceTimersByTimeAsync(300);
  expect(h.threads.get("prepared")).toBe(state);
  expect(props.onPreparedKey).toHaveBeenLastCalledWith("prepared");
  expect(h.discard).not.toHaveBeenCalled();
  expect(h.open).toHaveBeenCalledOnce();
  expect(h.send).not.toHaveBeenCalled();
  expect(composerDrafts.read("new")).toBe(original);
});

it("keeps the prepared editor if a retained draft disappears before the restore starts", async () => {
  composerDrafts.clearPreservedNew(await composerDrafts.preserveNew());
  const [[savedKey]] = composerDrafts.preserved();
  composerDrafts.update("new", () => ({
    text: "current prepared draft",
    attachments: [],
  }));
  props.onRestoreDraft = vi.fn((key) => composerDrafts.restorePreserved(key));
  try {
    chooseSameAgent();
    await vi.advanceTimersByTimeAsync(300);
    render();
    const state = h.threads.get("prepared");
    const current = composerDrafts.read("new");
    expect(props.onPreparedKey).toHaveBeenLastCalledWith("prepared");
    let finishWrite!: () => void;
    vi.mocked(draftPersistence.flush).mockReturnValueOnce(
      new Promise<void>((resolve) => (finishWrite = resolve)),
    );
    const list = render().find((node) => node.type === PreservedDrafts)!;
    const restore = list.props.onRestore as (key: string) => Promise<void>;
    const restoring = restore(savedKey);
    composerDrafts.clear(savedKey);
    finishWrite();
    await restoring;
    render();
    expect(props.onPreparedKey).toHaveBeenLastCalledWith("prepared");
    expect(h.threads.get("prepared")).toBe(state);
    expect(composerDrafts.read("new")).toBe(current);
    expect(h.open).toHaveBeenCalledOnce();
    expect(h.send).not.toHaveBeenCalled();
  } finally {
    delete props.onRestoreDraft;
    composerDrafts.clear(savedKey);
  }
});

it.each(["duplicate", "different source", "retry after failure"] as const)(
  "protects prepared work while restoring a retained draft (%s)",
  async (action) => {
    const ticket = await composerDrafts.preserveNew();
    const [[savedKey, saved]] = composerDrafts.preserved();
    composerDrafts.clearPreservedNew(ticket);
    const otherText = "another retained draft";
    if (action === "different source") {
      composerDrafts.update("new", () => ({
        text: otherText,
        attachments: [],
      }));
      composerDrafts.clearPreservedNew(await composerDrafts.preserveNew());
    }
    composerDrafts.update("new", () => ({
      text: "active input",
      attachments: [],
    }));
    const restore = vi.fn((key: string) =>
      composerDrafts.restorePreserved(key),
    );
    props.onRestoreDraft = restore;
    let releaseWrite!: () => void;
    let rejectWrite!: (reason: Error) => void;
    const writing = new Promise<void>((resolve, reject) => {
      releaseWrite = resolve;
      rejectWrite = reject;
    });
    vi.mocked(draftPersistence.flush)
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(writing);
    const retainedSlots: typeof h.slots = [];
    function restoreButton(text = saved.text) {
      const retained = render().find((node) => node.type === PreservedDrafts)!;
      const { slots, cursor } = h;
      h.slots = retainedSlots;
      h.cursor = 0;
      try {
        const renderHistory = () => {
          h.cursor = 0;
          return nodes(
            PreservedDrafts(
              retained.props as ComponentProps<typeof PreservedDrafts>,
            ),
          );
        };
        const closed = renderHistory();
        if (!closed.some((node) => node.type === "li")) {
          const disclosure = closed.find((node) => node.type === "details")!;
          const opened = { open: true };
          (disclosure.props.onToggle as (event: unknown) => void)({
            currentTarget: opened,
            target: opened,
          });
        }
        const row = renderHistory()
          .filter((node) => node.type === "li")
          .find((node) =>
            nodes(node.props.children as ReactNode).some(
              (child) =>
                child.type === "strong" && child.props.children === text,
            ),
          )!;
        return nodes(row.props.children as ReactNode).find(
          (node) => node.type === "button",
        )!;
      } finally {
        h.slots = slots;
        h.cursor = cursor;
      }
    }
    try {
      await (restoreButton().props.onClick as () => Promise<void>)();
      expect(restore).toHaveBeenCalledExactlyOnceWith(savedKey);
      expect(composerDrafts.preserved()).toContainEqual([savedKey, saved]);
      chooseSameAgent();
      await vi.advanceTimersByTimeAsync(300);
      render();
      const prepared = h.threads.get("prepared");
      expect(prepared).toBeDefined();
      expect(props.onPreparedKey).toHaveBeenLastCalledWith("prepared");
      const draft = composerDrafts.read("new");

      if (action === "different source") {
        const otherKey = composerDrafts
          .preserved()
          .find(([, value]) => value.text === otherText)![0];
        vi.mocked(draftPersistence.flush).mockReturnValueOnce(writing);
        const second = (
          restoreButton(otherText).props.onClick as () => Promise<void>
        )();
        expect(restore.mock.calls).toEqual([[savedKey], [otherKey]]);
        releaseWrite();
        await second;
        expect(composerDrafts.read("new").text).toBe(otherText);
        expect(h.send).not.toHaveBeenCalled();
        return;
      }

      if (action === "retry after failure") {
        rejectWrite(new Error("retained draft write failed"));
        await settle();
        expect(composerDrafts.preserved()).toContainEqual([savedKey, saved]);
        await (restoreButton().props.onClick as () => Promise<void>)();
        await settle();
        expect(restore.mock.calls).toEqual([[savedKey], [savedKey]]);
        render();
        expect(props.onPreparedKey).toHaveBeenLastCalledWith("prepared");
        expect(composerDrafts.read("new").text).toBe(saved.text);
        expect(composerDrafts.preserved()).not.toContainEqual([
          savedKey,
          saved,
        ]);
        expect(h.send).not.toHaveBeenCalled();
        return;
      }

      const duplicate = restoreButton();
      expect(duplicate.props.disabled).toBe(false);
      await (duplicate.props.onClick as () => Promise<void>)();
      render();
      expect.soft(restore).toHaveBeenCalledExactlyOnceWith(savedKey);
      expect.soft(h.discard).not.toHaveBeenCalled();
      expect.soft(h.threads.get("prepared")).toBe(prepared);
      expect.soft(props.onPreparedKey).toHaveBeenLastCalledWith("prepared");
      expect(composerDrafts.read("new")).toBe(draft);
      expect(h.send).not.toHaveBeenCalled();
    } finally {
      releaseWrite();
      await settle();
      delete props.onRestoreDraft;
      for (const [key] of composerDrafts.preserved()) composerDrafts.clear(key);
    }
  },
);

it.each(["agent", "model"])(
  "reuses the pending preparation when another explicit %s action occurs during config confirmation",
  async (action) => {
    const original = composerDrafts.read("new");
    const state = prepared("confirming");
    state.configOptions[0].currentValue = "other-model";
    // The real store deduplicates an in-flight open to this same object.
    h.open.mockImplementation(async () => {
      h.threads.set(state.key, state);
      return state;
    });
    let release = () => {};
    const confirmation = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.setConfig.mockImplementation(async (_key, id, value) => {
      if (id === "model") await confirmation;
      state.configOptions.find((option) => option.id === id)!.currentValue =
        value;
    });
    try {
      chooseSameAgent();
      await vi.advanceTimersByTimeAsync(300);
      render();
      expect(h.open).toHaveBeenCalledOnce();
      expect(h.setConfig).toHaveBeenCalledExactlyOnceWith(
        "confirming",
        "model",
        "saved-model",
      );
      expect(props.onPreparedKey).not.toHaveBeenCalledWith("confirming");
      expect(h.threads.get(state.key)).toBe(state);
      if (action === "agent") chooseSameAgent();
      else (control("模型与来源").props.onClick as () => void)();
      render();
      await vi.advanceTimersByTimeAsync(300);
      expect(h.open).toHaveBeenCalledOnce();
      expect(h.discard).not.toHaveBeenCalled();
      expect(h.threads.get(state.key)).toBe(state);
      expect(h.send).not.toHaveBeenCalled();
      release();
      await settle();
      render();
      expect(props.onPreparedKey).toHaveBeenLastCalledWith("confirming");
      expect(composer().props.disabled).toBe(false);
      expect(state.configOptions.map((option) => option.currentValue)).toEqual([
        "saved-model",
        "high",
      ]);
      expect(h.open).toHaveBeenCalledOnce();
      expect(h.setConfig).toHaveBeenCalledOnce();
      expect(h.discard).not.toHaveBeenCalled();
      expect(h.send).not.toHaveBeenCalled();
      expect(composerDrafts.read("new")).toBe(original);
    } finally {
      release();
      await settle();
    }
  },
);

it("an earlier send callback cannot submit a draft before or after its settings check", async () => {
  const oldSend = composer().props.onSend as (
    blocks: unknown[],
    draft: unknown,
  ) => Promise<boolean>;
  const original = composerDrafts.read("new");
  (control("模型与来源").props.onClick as () => void)();
  render();
  await vi.advanceTimersByTimeAsync(300);
  render();
  const state = h.threads.get("prepared");
  expect(h.open).toHaveBeenCalledOnce();
  expect(composer().props.disabled).toBe(false);
  expect(composerDrafts.read("new")).toBe(original);
  expect(await oldSend([{ type: "text", text: original.text }], original)).toBe(
    false,
  );
  expect(h.send).not.toHaveBeenCalled();
  expect(composerDrafts.read("new")).toBe(original);
  await beginSend();
  expect(h.open).toHaveBeenCalledOnce();
  expect(h.discard).not.toHaveBeenCalled();
  expect(h.threads.get("prepared")).toBe(state);
  expect(h.send).toHaveBeenCalledExactlyOnceWith("prepared", [
    { type: "text", text: "Explicit request" },
  ]);
  expect(props.onStarted).toHaveBeenCalledExactlyOnceWith("prepared");
  expect(newConversationChoice.config).toEqual({
    model: "saved-model",
    reasoning: "high",
  });
});

it("checks the saved settings once and waits for a separate explicit first send", async () => {
  const state = prepared();
  state.configOptions[0].currentValue = "other-model";
  state.configOptions[1].currentValue = "low";
  h.open.mockImplementation(async () => {
    h.threads.set(state.key, state);
    return state;
  });
  let releaseModel = () => {};
  const modelConfirmation = new Promise<void>((resolve) => {
    releaseModel = resolve;
  });
  h.setConfig.mockImplementation(async (key, id, value) => {
    if (id === "model") await modelConfirmation;
    h.threads
      .get(key)!
      .configOptions.find((option) => option.id === id)!.currentValue = value;
  });
  const sentConfigurations: unknown[] = [];
  h.send.mockImplementation(async (key: string) => {
    const target = h.threads.get(key)!;
    sentConfigurations.push(
      Object.fromEntries(
        target.configOptions.map((o) => [o.id, o.currentValue]),
      ),
    );
    target.identity = "established";
  });
  try {
    composer();
    await settle();
    beginModelCheck();
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(h.open).toHaveBeenCalledOnce();
    expect(h.setConfig).toHaveBeenNthCalledWith(
      1,
      "prepared",
      "model",
      "saved-model",
    );
    expect(h.send).not.toHaveBeenCalled();
    expect(composerDrafts.read("new").text).toBe("Keep this draft");
    expect(composerDrafts.read("new").attachments[0].name).toBe("keep.txt");
    releaseModel();
    await settle();
    render();
    expect(composer().props.disabled).toBe(false);
    expect(composer().props.sendRequest).toBe(0);
    expect(h.send).not.toHaveBeenCalled();
    await beginSend();
    expect(h.setConfig).toHaveBeenNthCalledWith(
      2,
      "prepared",
      "reasoning",
      "high",
    );
    expect(h.send).toHaveBeenCalledExactlyOnceWith("prepared", [
      { type: "text", text: "Explicit request" },
    ]);
    expect(sentConfigurations).toEqual([
      { model: "saved-model", reasoning: "high" },
    ]);
    expect(props.onStarted).toHaveBeenCalledExactlyOnceWith("prepared");
    render();
    await vi.advanceTimersByTimeAsync(600);
    props.active = false;
    render();
    props.active = true;
    render();
    await vi.advanceTimersByTimeAsync(300);
    expect(h.open).toHaveBeenCalledOnce();
    expect(h.send).toHaveBeenCalledOnce();
  } finally {
    releaseModel();
    await settle();
  }
});

it.each(["hidden", "archived"])(
  "a late explicitly prepared reply after becoming %s cannot present or send the draft",
  async (change) => {
    const original = composerDrafts.read("new");
    const state = prepared("late");
    let finish!: (state: ThreadState) => void;
    h.open.mockImplementation(
      () =>
        new Promise<ThreadState>((resolve) => {
          finish = resolve;
        }),
    );
    chooseSameAgent();
    await vi.advanceTimersByTimeAsync(300);
    expect(h.open).toHaveBeenCalledOnce();
    if (change === "hidden") props.active = false;
    else
      h.catalogue.archives = [{ ...removalArchive, originalPath: "/project" }];
    render();
    h.threads.set(state.key, state);
    finish(state);
    await settle();
    render();
    expect(h.discard).toHaveBeenCalledExactlyOnceWith("late");
    expect(props.onPreparedKey).not.toHaveBeenCalledWith("late");
    expect(h.send).not.toHaveBeenCalled();
    expect(composerDrafts.read("new")).toBe(original);
  },
);

it("an unknown first-send result retains its target and never prepares or sends again on return", async () => {
  h.send.mockImplementation(async (key: string, blocks) => {
    h.threads.get(key)!.uncertainPrompt = blocks;
  });
  composer();
  await settle();
  beginModelCheck();
  render();
  await vi.advanceTimersByTimeAsync(300);
  let failure: unknown;
  try {
    await beginSend();
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(Error);
  expect(h.open).toHaveBeenCalledOnce();
  expect(h.send).toHaveBeenCalledOnce();
  const pending = composerDrafts.read("new");
  expect(pending.pendingConversation?.nativeSessionId).toBe("native");
  expect(pending.sendPending).toBe(true);
  expect(pending.text).toBe("Keep this draft");
  props.active = false;
  render();
  props.active = true;
  render();
  await vi.advanceTimersByTimeAsync(600);
  expect(h.open).toHaveBeenCalledOnce();
  expect(h.send).toHaveBeenCalledOnce();
  expect(composerDrafts.read("new")).toBe(pending);
});

it("returns an undispatched first send without closing a same-key replacement after quit", async () => {
  chooseSameAgent();
  await vi.advanceTimersByTimeAsync(300);
  render();
  const original = h.threads.get("prepared")!;
  original.connectionId = "original-prepared-connection";
  let release!: () => void;
  const check = new Promise<void>((resolve) => (release = resolve));
  h.send.mockImplementation(
    async (_key, blocks: ThreadState["queued"][number]) => {
      original.submitting = true;
      original.queued.push(blocks);
      original.promptSubmission = {
        blocks,
        connectionId: original.connectionId,
        dispatched: false,
        deliveryConfirmed: false,
      };
      await check;
      original.submitting = false;
      return { status: "rejected", reason: "unavailable" };
    },
  );
  const sending = beginSend();
  try {
    await settle();
    expect(h.send).toHaveBeenCalledOnce();
    expect(
      composerDrafts.read("new").pendingConversation?.nativeSessionId,
    ).toBe(original.nativeSessionId);
    pauseQueueForExit(original, true);
    const returned = composerDrafts.read("new");
    expect(returned.pendingConversation).toBeUndefined();
    unmount();
    h.discard.mockClear();
    const replacement = prepared();
    replacement.connectionId = "replacement-prepared-connection";
    h.threads.set(replacement.key, replacement);
    release();
    expect(await sending).toBe(false);
    expect(h.discard).not.toHaveBeenCalled();
    expect(h.threads.get(replacement.key)).toBe(replacement);
    expect(composerDrafts.read("new")).toBe(returned);
  } finally {
    release();
    await sending;
  }
});
