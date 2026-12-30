import { afterEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (initial: unknown) => ({ current: initial }),
  useState: (initial: unknown) => [initial, () => {}],
  useMemo: (read: () => unknown) => read(),
  useEffect: () => {},
  useLayoutEffect: () => {},
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
const h = vi.hoisted(() => ({ invoke: vi.fn().mockResolvedValue(null) }));
// These tests invoke ThreadView with a minimal hook harness; browser permissions
// have their own controller/component tests and are absent from these scenarios.
vi.mock("../runtime/browser_sharing", async (original) => {
  const actual = await original<typeof import("../runtime/browser_sharing")>();
  const noop = async () => {};
  const empty: import("../runtime/browser_sharing").BrowserSharingModel = {
    info: null,
    pendingRequest: null,
    operation: null,
    error: "",
    notice: "",
    ready: false,
    queryState: "no_session",
    refresh: noop,
    connect: noop,
    allow: noop,
    stop: noop,
    respond: noop,
  };
  return { ...actual, useBrowserSharing: () => empty };
});
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
import { ThreadView } from "./ThreadView";
import { ZERO_SEND_STRINGS as S } from "../runtime/conversation_access";
import { Composer } from "./Composer";
import { WorkspacePopover } from "./WorkspacePopover";
import { ModelPicker } from "./ModelPicker";
import { SessionOptionsList } from "./SessionOptionsMenu";
import { ConfigurationOptionEditor } from "./ConfigurationChangeReview";
import { REDESIGN } from "../runtime/redesign_strings";
import { ReasoningControl } from "./ReasoningControl";
import {
  threads,
  freshThreadState,
  type ThreadState,
} from "../runtime/sessions";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { STRINGS } from "../runtime/strings";
import type { ConfigCheck } from "../runtime/config_check";

type Element = ReactElement<Record<string, unknown>>;
function nodes(tree: ReactNode): Element[] {
  const result: Element[] = [];
  Children.forEach(tree, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return;
    result.push(child);
    if (child.type === ConfigurationOptionEditor) {
      const editor = ConfigurationOptionEditor(
        child.props as Parameters<typeof ConfigurationOptionEditor>[0],
      );
      result.push(...nodes(editor));
    } else {
      result.push(...nodes(child.props.children as ReactNode));
    }
  });
  return result;
}
function text(tree: ReactNode): string {
  let result = "";
  Children.forEach(tree, (child) => {
    if (typeof child === "string" || typeof child === "number") result += child;
    else if (isValidElement<Record<string, unknown>>(child))
      result += text(child.props.children as ReactNode);
  });
  return result;
}
function noActionRequests() {
  expect(
    h.invoke.mock.calls.some(([command]) =>
      [
        "session_set_config",
        "session_set_mode",
        "session_confirm_config",
        "session_prompt",
        "auth_run",
        "auth_manual_run",
        "settings_set",
      ].includes(String(command)),
    ),
  ).toBe(false);
}
function openPanel(control: Element | null | undefined): ReactNode {
  if (control?.type !== WorkspacePopover) throw new Error("Missing popover");
  const children = control.props.children;
  return typeof children === "function"
    ? children(vi.fn())
    : (children as ReactNode);
}
function control(thread: ThreadState, title: string = W.modelChoice) {
  const rendered = nodes(
    ThreadView({
      thread,
      active: true,
      agents: [],
      onGoSettings: vi.fn(),
      onOpened: vi.fn(),
      onNew: vi.fn(),
    }),
  );
  const composer = rendered.find((node) => node.type === Composer)!;
  return nodes(composer.props.controls as ReactNode).find(
    (node) => node.type === WorkspacePopover && node.props.title === title,
  );
}
function seed(status: ConfigCheck["status"] | null = "blocked") {
  const thread = freshThreadState(
    "label-history",
    "example",
    "/original",
    "old",
  );
  thread.identity = "established";
  thread.resumed = true;
  thread.service = {
    id: "original-service",
    model: "original-service-model",
    fingerprint: "keep-origin",
  };
  thread.configOptions = [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: "current-model",
      options: [{ value: "current-model", name: "Current Model" }],
    },
  ];
  if (status)
    thread.configCheck = {
      status,
      protectedIds: ["model", "old-effort"],
      issues:
        status === "ready"
          ? []
          : [
              {
                id: "model",
                category: "model",
                reason: "changed",
                expected: "original-model",
                current: "current-model",
              },
              {
                id: "old-effort",
                category: "thought_level",
                reason: "missing",
                expected: "ultra",
                current: null,
              },
            ],
      current: {
        choices: [
          {
            id: "model",
            category: "model",
            type: "select",
            value: "current-model",
          },
        ],
      },
    };
  if (status === "confirmation_required")
    thread.configCheck!.issues = [
      {
        id: "old-effort",
        category: "thought_level",
        reason: "unrecorded",
        expected: null,
        current: "medium",
      },
    ];
  if (status === "record_failed") thread.configCheck!.issues = [];
  thread.modelDrift = status !== "ready";
  return thread;
}
afterEach(() => {
  vi.restoreAllMocks();
  h.invoke.mockClear();
});

it("labels restored values as current returns and shows original differences without claiming the original choice was restored", () => {
  const thread = seed();
  const before = structuredClone(thread);
  const update = vi.spyOn(threads, "setConfig");
  const confirm = vi.spyOn(threads, "confirmConfig");
  const send = vi.spyOn(threads, "send");
  const content = openPanel(control(thread));
  expect(text(content)).toContain("Agent 当前返回的模型");
  expect(text(content)).toContain("Current Model");
  expect(text(content)).toContain("original-model");
  expect(text(content)).toContain("current-model");
  expect(text(content)).toContain("ultra");
  expect(text(content)).toContain(STRINGS.repair.unknownModel);
  expect(text(content)).not.toContain(W.settingsFixed);
  expect(nodes(content).some((node) => node.type === ModelPicker)).toBe(false);
  expect(thread).toEqual(before);
  expect(update).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  noActionRequests();
});

it.each([false, true])(
  "does not invent a default model or reuse an unverified record when the current model is missing (option present: %s)",
  (optionPresent) => {
    const thread = seed();
    if (optionPresent) thread.configOptions[0].currentValue = null;
    else thread.configOptions = [];
    thread.recordedModel = "unverified-original-canary";
    thread.configCheck!.issues = [
      {
        id: "model",
        category: "model",
        reason: "missing",
        expected: null,
        current: null,
      },
    ];
    const content = openPanel(control(thread));
    expect(text(content)).toContain("Agent 当前返回的模型");
    expect(text(content)).toContain(STRINGS.repair.unknownModel);
    expect(text(content)).not.toContain(STRINGS.switcher.defaultModel);
    const returnedModel = nodes(content).find(
      (node) =>
        node.type === "dl" &&
        nodes(node.props.children as ReactNode).some(
          (field) =>
            field.type === "dt" && field.props.children === W.returnedModel,
        ),
    );
    expect(
      nodes(returnedModel?.props.children as ReactNode).find(
        (field) => field.type === "dd",
      )?.props.children,
    ).toBe(STRINGS.repair.unknownModel);
    expect(text(content)).not.toContain("unverified-original-canary");
    expect(text(content)).not.toContain(W.settingsFixed);
  },
);

it.each(["confirmation_required", "record_failed"] as const)(
  "uses the actual %s outcome rather than a restored-choice claim",
  (status) => {
    const thread = seed(status);
    const content = openPanel(control(thread));
    expect(text(content)).toContain("Agent 当前返回的模型");
    expect(text(content)).not.toContain(W.settingsFixed);
    expect(text(content)).toContain(
      status === "record_failed"
        ? STRINGS.repair.configRecordFailed
        : STRINGS.repair.confirmConfigHint,
    );
    noActionRequests();
  },
);

it("keeps unknown-check history read-only without guessing what was originally selected", () => {
  const thread = seed(null);
  const content = openPanel(control(thread));
  expect(text(content)).toContain("Agent 当前返回的模型");
  expect(text(content)).not.toContain(W.settingsFixed);
  expect(text(content)).not.toContain("original-model");
  expect(nodes(content).some((node) => node.type === ModelPicker)).toBe(false);
});

it("keeps same-named changed choices distinguishable by their public IDs", () => {
  const thread = seed();
  thread.configOptions.push({
    ...thread.configOptions[0],
    id: "speed",
    name: "Model",
  });
  thread.configOptions[0].currentValue = "current-main";
  thread.configOptions[1].currentValue = "current-speed";
  thread.configCheck!.issues = [
    {
      id: "model",
      category: "model",
      reason: "changed",
      expected: "original-main",
      current: "current-main",
    },
    {
      id: "speed",
      category: "model",
      reason: "changed",
      expected: "original-speed",
      current: "current-speed",
    },
  ];
  const content = openPanel(control(thread));
  expect(text(content)).toContain(
    "Model（model）：original-main → current-main",
  );
  expect(text(content)).toContain(
    "Model（speed）：original-speed → current-speed",
  );
  expect(thread.configOptions.map((o) => o.id)).toEqual(["model", "speed"]);
});

it("keeps the reported choice and source for both verified history and an editable draft, and separates extra settings", () => {
  const ready = seed("ready");
  const draft = seed("ready");
  draft.identity = "draft";
  draft.resumed = false;
  draft.configOptions.push({
    id: "speed",
    name: "Speed",
    category: "custom",
    type: "select",
    currentValue: "normal",
    options: [{ value: "normal", name: "Normal" }],
  });
  for (const thread of [ready, draft]) {
    const content = openPanel(control(thread));
    const picker = nodes(content).find((node) => node.type === ModelPicker)!;
    expect(picker.props.disabled).toBe(false);
    expect(picker.props.selectedValue).toBe("current-model");
    const source = nodes(content).find((node) => node.type === "details")!;
    expect(text(source.props.children as ReactNode)).toContain("来源与账号");
    expect(text(source.props.children as ReactNode)).toContain(W.savedSource);
    expect(
      nodes(content).some((node) => node.type === SessionOptionsList),
    ).toBe(false);
  }
  expect(control(ready, REDESIGN.moreSettings)).toBeUndefined();
  const extras = nodes(openPanel(control(draft, REDESIGN.moreSettings))).find(
    (node) => node.type === SessionOptionsList,
  );
  expect(extras?.props.thread).toBe(draft);
  expect(draft.configOptions[0].currentValue).toBe("current-model");
  expect(draft.service).toEqual(ready.service);
  noActionRequests();
});

it("disables idle-looking model and reasoning controls while tools or unknown work remain", () => {
  const thread = seed("ready");
  thread.activeToolCallIds = ["unfinished-tool"];
  thread.configOptions.push({
    id: "effort",
    name: "Effort",
    category: "thought_level",
    type: "select",
    currentValue: "low",
    options: [{ value: "low", name: "Low" }],
  });
  const model = nodes(openPanel(control(thread))).find(
    (node) => node.type === ModelPicker,
  )!;
  expect(model.props.disabled).toBe(true);
  // The reasoning control uses the same picker surface as the model control.
  const reasoning = nodes(openPanel(ReasoningControl({ thread }))).find(
    (node) => node.type === ModelPicker,
  )!;
  expect(reasoning.props.disabled).toBe(true);
  const update = vi.spyOn(threads, "setConfig");
  (model.props.onPick as (value: string) => void)("current-model");
  expect(update).not.toHaveBeenCalled();
  thread.activeToolCallIds = [];
  thread.connectionOutcomeUnknown = true;
  expect(
    nodes(openPanel(ReasoningControl({ thread }))).find(
      (node) => node.type === ModelPicker,
    )!.props.disabled,
  ).toBe(true);
  noActionRequests();
});

function workComposer(thread: ThreadState) {
  const view = nodes(
    ThreadView({
      thread,
      active: true,
      agents: [],
      onGoSettings: vi.fn(),
      onOpened: vi.fn(),
    }),
  );
  return view.find((node) => node.type === Composer)!.props;
}

it.each(["read", "write", "ordinary"] as const)(
  "describes only the current work permissions on a resumed %s conversation",
  (mode) => {
    const thread = seed("ready");
    thread.service = undefined;
    thread.connectionId = "current";
    if (mode === "read") thread.readOnlyWorkVerified = true;
    if (mode === "write") thread.workspaceWriteVerified = true;
    const composer = workComposer(thread);
    expect(composer.note).toBe(
      mode === "read"
        ? S.readOnlyWorkConfirmed
        : mode === "write"
          ? S.workConfirmed
          : undefined,
    );
    expect(composer.disabled).toBe(false);
    if (mode === "read") {
      expect(composer.note).toContain("文件只读");
      expect(composer.note).toContain("工具网络关闭");
      expect(composer.note).toContain("你批准");
      expect(composer.note).toContain("自动拒绝");
      expect(composer.note).not.toContain("免费");
      expect(composer.note).not.toContain("可修改");
    }
    noActionRequests();
  },
);
it.each(["both", "service", "check", "write with service"] as const)(
  "blocks a conflicting work permission report (%s)",
  (cause) => {
    const thread = seed("ready");
    if (cause !== "service" && cause !== "write with service")
      thread.service = undefined;
    if (cause !== "write with service") thread.readOnlyWorkVerified = true;
    if (cause === "both" || cause === "write with service")
      thread.workspaceWriteVerified = true;
    if (cause === "check") thread.conversationAccess = { kind: "zero-send" };
    const composer = workComposer(thread);
    expect(composer.note).toBe(S.workAccessConflict);
    expect(composer.disabled).toBe(true);
    noActionRequests();
  },
);
it.each([
  "lost",
  "scope unverified",
  "opening",
  "changed model",
  "missing check",
  "configuring",
] as const)(
  "removes the confirmed work notice while the connection is %s",
  (cause) => {
    const thread = seed("ready");
    thread.service = undefined;
    thread.readOnlyWorkVerified = true;
    thread.connectionId = "current";
    expect(workComposer(thread).note).toBe(S.readOnlyWorkConfirmed);
    if (cause === "lost") thread.connectionLost = true;
    if (cause === "scope unverified") {
      thread.sourceError = true;
      thread.openError = STRINGS.service.unsubmitted;
    }
    if (cause === "opening") thread.reconnecting = true;
    if (cause === "changed model") thread.modelDrift = true;
    if (cause === "missing check") thread.configCheck = null;
    if (cause === "configuring") thread.configuring = true;
    expect(workComposer(thread).note).not.toBe(S.readOnlyWorkConfirmed);
    noActionRequests();
  },
);
