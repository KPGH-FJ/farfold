import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";

const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as { value: unknown }[],
  invoke: vi.fn().mockResolvedValue(null),
}));

// Keep ThreadView's real selection callback and the actual preparation store.
// Only React mounting and the unrelated browser/native boundaries are stubbed.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useLayoutEffect: () => {},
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
  useMemo: (read: () => unknown) => read(),
  useContext: () => false,
  useEffect: () => {},
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("../runtime/browser_sharing", async (original) => ({
  ...(await original<typeof import("../runtime/browser_sharing")>()),
  useBrowserSharing: () => ({
    info: null,
    pendingRequest: null,
    operation: null,
    error: "",
    notice: "",
    ready: false,
    queryState: "no_session",
    refresh: async () => {},
    allow: async () => {},
    stop: async () => {},
    respond: async () => {},
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));

import { ThreadView } from "./ThreadView";
import { Composer } from "./Composer";
import { ModelPicker } from "./ModelPicker";
import { WorkspacePopover } from "./WorkspacePopover";
import { ConfigurationOptionEditor } from "./ConfigurationChangeReview";
import {
  freshThreadState,
  threads,
  type ThreadState,
} from "../runtime/sessions";
import {
  pendingPreparationRead,
  preparationFor,
} from "../runtime/agent_preparation";
import { configOptionChangeBlocked } from "../runtime/protected_config";
import { PREPARATION_ACTION_STRINGS as C } from "../runtime/preparation_action_strings";
import { OpeningBaseline } from "../runtime/session_open_baseline";

type Element = ReactElement<Record<string, unknown>>;
function nodes(tree: ReactNode): Element[] {
  const result: Element[] = [];
  Children.forEach(tree, (child) => {
    if (isValidElement<Record<string, unknown>>(child))
      result.push(child, ...nodes(child.props.children as ReactNode));
  });
  return result;
}
function view(thread: ThreadState) {
  h.cursor = 0;
  const tree = nodes(
    ThreadView({
      thread,
      active: true,
      agents: [],
      onGoSettings: vi.fn(),
      onOpened: vi.fn(),
    }),
  );
  const composer = tree.find((node) => node.type === Composer)!;
  const controls = nodes(composer.props.controls as ReactNode);
  const model = controls.find((control) => control.type === WorkspacePopover)!;
  const body = nodes(
    (model.props.children as (close: () => void) => ReactNode)(vi.fn()),
  );
  const editor = body.find(
    (control) => control.type === ConfigurationOptionEditor,
  );
  const content = editor
    ? nodes(
        ConfigurationOptionEditor(
          editor.props as Parameters<typeof ConfigurationOptionEditor>[0],
        ),
      )
    : [];
  return { composer, controls: [...controls, ...body, ...content] };
}
function seed(name: string, identity: ThreadState["identity"] = "established") {
  const thread = freshThreadState(name, name, "/owned-fixture", "native");
  thread.identity = identity;
  thread.resumed = identity === "established";
  thread.configOptions = [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: "original",
      options: [
        { value: "original", name: "Original" },
        { value: "different", name: "Different" },
      ],
    },
  ];
  thread.configCheck = {
    status: "ready",
    protectedIds: ["model"],
    issues: [],
    current: {
      choices: [
        { id: "model", category: "model", type: "select", value: "original" },
      ],
    },
  };
  preparationFor(thread.agentId).requireExplicitRead(thread);
  expect(pendingPreparationRead(thread)).toBe(true);
  return thread;
}
function noImplicitWork(set: ReturnType<typeof vi.spyOn>) {
  expect(set).not.toHaveBeenCalled();
  expect(h.invoke).not.toHaveBeenCalled();
}

beforeEach(() => {
  h.cursor = 0;
  h.slots = [];
  h.invoke.mockClear();
});
afterEach(() => vi.restoreAllMocks());

it("keeps an idle confirmed established model change review reachable despite the new-draft preparation read marker", () => {
  const thread = seed("established-model-read-gate");
  const before = structuredClone(thread);
  const set = vi.spyOn(threads, "setConfig").mockResolvedValue(undefined);
  expect(configOptionChangeBlocked(thread, "model")).toBe(false);
  const picker = view(thread).controls.find(
    (node) => node.type === ModelPicker,
  )!;
  expect(picker).toBeDefined();
  expect(picker.props.disabled).toBe(false);
  (picker.props.onPick as (value: string) => void)("different");
  const review = view(thread).controls.find(
    (node) => node.props.className === "btn btn-primary",
  );
  expect(
    review?.props.children,
    "selected model is named before any setter",
  ).toBe("切换到 Different");
  expect(thread).toEqual(before);
  noImplicitWork(set);
});

it.each([
  { scenario: "with choices", selectable: true, matchesService: true },
  { scenario: "without choices", selectable: false, matchesService: true },
  {
    scenario: "after a different model is reported",
    selectable: false,
    matchesService: false,
  },
])(
  "shows the reported API model after reopening $scenario",
  ({ selectable, matchesService }) => {
    const model = "mimo-v2.6-flash";
    const provider = `farfold_${"a".repeat(64)}`;
    const wire = `${provider}/${model}`;
    const other = { value: `${provider}/different`, name: "Different" };
    const currentValue = matchesService ? wire : "different-reported-model";
    const modelLabel = matchesService ? model : currentValue;
    const agentId = "saved-api-model-reopen";
    const cwd = "/owned-fixture";
    const nativeSessionId = "saved-conversation";
    const connectionId = "reopened-connection";
    const opening = new OpeningBaseline({ agentId, cwd, nativeSessionId });
    opening.identify({ cwd, sessionId: nativeSessionId, connectionId });
    const thread = opening.accept(
      {
        cwd,
        nativeSessionId,
        connectionId,
        resumed: true,
        warnings: [],
        service: { id: "saved-api", model, fingerprint: "fixture" },
        serviceModelValue: wire,
        configOptions: [
          {
            id: "model",
            category: "model",
            name: "Model",
            type: "select",
            currentValue,
            options: selectable ? [{ value: wire, name: wire }, other] : [],
          },
        ],
        configCheck: {
          status: "ready",
          protectedIds: ["model"],
          issues: [],
          current: {
            choices: [
              {
                id: "model",
                category: "model",
                type: "select",
                value: currentValue,
              },
            ],
          },
        },
      },
      "Saved conversation",
    );
    expect(thread.identity).toBe("established");
    const before = structuredClone(thread);
    const controls = view(thread).controls;
    const trigger = controls.find(
      (control) => control.type === WorkspacePopover,
    )!;
    const triggerHtml = renderToStaticMarkup(trigger.props.label as ReactNode);
    expect(triggerHtml).toContain(modelLabel);
    expect(triggerHtml).not.toContain(wire);
    const editor = controls.find(
      (control) => control.type === ConfigurationOptionEditor,
    )!;
    expect(editor.props.option).toMatchObject({
      currentValue,
      options: selectable ? [{ value: wire, name: model }, other] : [],
    });
    if (selectable) {
      const picker = controls.find((control) => control.type === ModelPicker)!;
      expect(picker.props.inline).toBe(true);
      const html = renderToStaticMarkup(picker);
      expect(html).toContain(modelLabel);
      expect(html).not.toContain(wire);
    } else {
      expect(
        controls.some(
          (node) => node.type === "span" && node.props.children === modelLabel,
        ),
      ).toBe(true);
    }
    expect(thread).toEqual(before);
  },
);

it("keeps a new draft gated by that same real preparation marker without a model selection or implicit send", async () => {
  const thread = seed("draft-model-read-gate", "draft");
  const before = structuredClone(thread);
  vi.spyOn(threads, "thread").mockReturnValue(thread);
  const set = vi.spyOn(threads, "setConfig").mockResolvedValue(undefined);
  const send = vi.spyOn(threads, "send");
  const rendered = view(thread);
  expect(rendered.composer.props.disabled).toBe(true);
  expect(rendered.controls.some((node) => node.type === ModelPicker)).toBe(
    false,
  );
  expect(
    rendered.controls.some(
      (node) => node.props.className === "btn btn-primary",
    ),
  ).toBe(false);
  await expect(
    (rendered.composer.props.onSend as (blocks: unknown[]) => Promise<void>)(
      [],
    ),
  ).rejects.toThrow(C.readRequired);
  expect(thread).toEqual(before);
  expect(send).not.toHaveBeenCalled();
  noImplicitWork(set);
});

it.each(["running", "unknown"] as const)(
  "keeps %s established work blocked even if its model callback is invoked directly",
  (work) => {
    const thread = seed(`blocked-${work}-model-read-gate`);
    if (work === "running") thread.running = true;
    else thread.connectionOutcomeUnknown = true;
    const before = structuredClone(thread);
    const set = vi.spyOn(threads, "setConfig").mockResolvedValue(undefined);
    expect(configOptionChangeBlocked(thread, "model")).toBe(true);
    const picker = view(thread).controls.find(
      (node) => node.type === ModelPicker,
    )!;
    expect(picker.props.disabled).toBe(true);
    (picker.props.onPick as (value: string) => void)("different");
    expect(
      view(thread).controls.some(
        (node) => node.props.className === "btn btn-primary",
      ),
    ).toBe(false);
    expect(thread).toEqual(before);
    noImplicitWork(set);
  },
);

it.each(["confirmed", "wrong-value", "different-connection"] as const)(
  "requires explicit named confirmation and a matching %s receipt",
  async (result) => {
    const thread = seed("owned-model-review");
    const read = vi.spyOn(threads, "thread").mockReturnValue(thread);
    let finish!: () => void;
    const set = vi.spyOn(threads, "setConfig").mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const pick = (value: string) => {
      const picker = view(thread).controls.find(
        (node) => node.type === ModelPicker,
      )!;
      (picker.props.onPick as (v: string) => void)(value);
    };
    const action = (name: string) =>
      view(thread).controls.find(
        (node) => node.type === "button" && node.props.children === name,
      );
    pick("different");
    (action("取消")!.props.onClick as () => void)();
    expect(action("切换到 Different")).toBeUndefined();
    expect(set).not.toHaveBeenCalled();
    pick("different");
    const save = action("切换到 Different")!.props.onClick as () => void;
    save();
    save();
    expect(set).toHaveBeenCalledExactlyOnceWith(
      thread.key,
      "model",
      "different",
    );
    expect(thread.configOptions[0].currentValue).toBe("original");
    if (result !== "wrong-value")
      thread.configOptions[0].currentValue = "different";
    if (result === "different-connection") thread.connectionId = "replaced";
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(read).toHaveBeenCalledWith(thread.key);
    expect(
      view(thread).controls.some((node) => node.props.role === "alert"),
    ).toBe(result !== "confirmed");
    expect(h.invoke).not.toHaveBeenCalled();
  },
);
