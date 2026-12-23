import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: () => ({ ready: true, enabled: () => true }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class {},
}));

import { DRAFT_STRINGS } from "../runtime/draft_storage";
import { Composer } from "./Composer";
import { composerDrafts, draftPersistence } from "../runtime/drafts";
import { freshThreadState } from "../runtime/session_projection";

const draftKey = "ime-regression";
const defaults: ComponentProps<typeof Composer> = {
  thread: null,
  draftKey,
  imageEnabled: false,
  onGoSettings: () => {},
};

// Exercise the real textarea handler and draft/send caller, without replacing
// production hooks or sending any request to an Agent.
function controls(extra: Partial<ComponentProps<typeof Composer>> = {}) {
  let tree: ReactNode;
  function Capture() {
    tree = Composer({ ...defaults, ...extra });
    return tree;
  }
  renderToStaticMarkup(<Capture />);
  let root: ComponentProps<"div"> | undefined;
  const buttons = new Map<string, ComponentProps<"button">>();
  let area: ReactElement<ComponentProps<"textarea">> | undefined;
  const visit = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return;
      if (
        child.type === "div" &&
        String(child.props.className).split(" ")[0] === "composer"
      )
        root = child.props as ComponentProps<"div">;
      if (
        child.type === "button" &&
        child.props.children === DRAFT_STRINGS.reviewed
      )
        buttons.set("reviewed", child.props as ComponentProps<"button">);
      if (child.type === "button" && typeof child.props.className === "string")
        buttons.set(
          child.props.className.split(" ")[0],
          child.props as ComponentProps<"button">,
        );
      if (child.type === "textarea")
        area = child as ReactElement<ComponentProps<"textarea">>;
      visit(child.props.children as ReactNode);
    });
  visit(tree);
  return { buttons, root: root!, area: area!.props };
}

function textarea(extra: Partial<ComponentProps<typeof Composer>> = {}) {
  return controls(extra).area;
}

function key(
  native: { isComposing: boolean; keyCode: number },
  modifiers: Partial<KeyboardEvent<HTMLTextAreaElement>> = {},
) {
  return {
    key: "Enter",
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    nativeEvent: native,
    preventDefault: vi.fn(),
    ...modifiers,
  } as unknown as KeyboardEvent<HTMLTextAreaElement>;
}

beforeEach(() => {
  vi.spyOn(draftPersistence, "flush").mockResolvedValue();
  vi.stubGlobal("requestAnimationFrame", vi.fn());
  composerDrafts.update(draftKey, () => ({ text: "ceshi", attachments: [] }));
});
afterEach(() => {
  composerDrafts.clear(draftKey);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  { isComposing: true, keyCode: 13 },
  // Legacy WebKit can end composition before dispatching this confirming key.
  { isComposing: false, keyCode: 229 },
])("leaves IME confirmation %j to the input method", (native) => {
  const onSend = vi.fn();
  const event = key(native);
  textarea({ onSend }).onKeyDown!(event);
  expect(draftPersistence.flush).not.toHaveBeenCalled();
  expect(onSend).not.toHaveBeenCalled();
  expect(composerDrafts.read(draftKey).text).toBe("ceshi");
  expect(event.preventDefault).not.toHaveBeenCalled();
});

it.each([{ metaKey: true }, { ctrlKey: true }, { altKey: true }])(
  "does not submit a modified IME Enter %j",
  (modifiers) => {
    const onSend = vi.fn();
    const event = key({ isComposing: false, keyCode: 229 }, modifiers);
    textarea({ onSend }).onKeyDown!(event);
    expect(draftPersistence.flush).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  },
);

it.each(
  [
    { platform: "Win32", ctrlKey: true, metaKey: false },
    { platform: "MacIntel", ctrlKey: false, metaKey: true },
  ].flatMap((keys) =>
    [true, false].flatMap((altKey) =>
      ["send", "queue edit", "prepare", "command"].map((action) => ({
        ...keys,
        altKey,
        action,
      })),
    ),
  ),
)(
  "keeps approval Enter in the editor from triggering $action on $platform (Alt=$altKey)",
  async ({ platform, ctrlKey, metaKey, altKey, action }) => {
    vi.stubGlobal("navigator", { platform });
    const onSend = vi.fn().mockResolvedValue(undefined);
    const prepareAction = vi.fn();
    const thread = freshThreadState("own-shortcut", "a", "/fixture", "own");
    if (action === "command") {
      thread.availableCommands = [{ name: "help", description: "Help" }];
      composerDrafts.update(draftKey, () => ({ text: "/he", attachments: [] }));
    }
    const before = composerDrafts.read(draftKey);
    const event = key(
      { isComposing: false, keyCode: 13 },
      { ctrlKey, metaKey, altKey },
    );
    textarea({
      onSend,
      prepareAction,
      thread: action === "command" ? thread : null,
      queueEditing: action === "queue edit",
      editableWhenDisabled: true,
      disabled: action === "prepare",
    }).onKeyDown!(event);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect.soft(onSend).not.toHaveBeenCalled();
    expect.soft(prepareAction).not.toHaveBeenCalled();
    expect.soft(draftPersistence.flush).not.toHaveBeenCalled();
    expect(composerDrafts.read(draftKey)).toBe(before);
    expect(event.preventDefault).toHaveBeenCalledOnce();
  },
);

it.each([
  { platform: "Win32", ctrlKey: true, metaKey: false },
  { platform: "MacIntel", ctrlKey: false, metaKey: true },
])(
  "queues a running conversation's draft only on a fresh ordinary Enter on $platform",
  async ({ platform, ctrlKey, metaKey }) => {
    vi.stubGlobal("navigator", { platform });
    const { threads } = await import("../runtime/sessions");
    const id = "a:/fixture:second-" + platform;
    const thread = threads.markOpenFailed(
      id,
      "a",
      "/fixture",
      "second-" + platform,
      "fixture",
    );
    thread.openError = null;
    thread.running = true;
    thread.connectionId = "own";
    const storage = "session:" + id;
    const draft = { text: "private draft", attachments: [] };
    composerDrafts.update(storage, () => draft);
    const send = vi.spyOn(threads, "send");
    const area = textarea({ thread, draftKey: storage });
    try {
      area.onKeyDown!(
        key({ isComposing: false, keyCode: 13 }, { ctrlKey, metaKey }),
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(send).not.toHaveBeenCalled();
      expect(thread.queued).toEqual([]);
      expect(composerDrafts.read(storage)).toBe(draft);
      area.onKeyDown!(key({ isComposing: false, keyCode: 13 }));
      await vi.waitFor(() =>
        expect(thread.queued).toEqual([[{ type: "text", text: draft.text }]]),
      );
      expect(send).toHaveBeenCalledOnce();
    } finally {
      composerDrafts.clear(storage);
      await threads.close(id);
    }
  },
);

it("sends committed text on the next ordinary Enter without a timing gate", async () => {
  const onSend = vi.fn().mockResolvedValue(undefined);
  textarea({ onSend }).onKeyDown!(key({ isComposing: false, keyCode: 229 }));
  expect(draftPersistence.flush).not.toHaveBeenCalled();
  composerDrafts.update(draftKey, (draft) => ({ ...draft, text: "测试" }));
  const event = key({ isComposing: false, keyCode: 13 });
  textarea({ onSend }).onKeyDown!(event);
  await vi.waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
  expect(onSend.mock.calls[0][0]).toEqual([{ type: "text", text: "测试" }]);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(composerDrafts.read(draftKey).text).toBe(""));
});

it("keeps Shift Enter as a newline without preparing or sending", () => {
  const onSend = vi.fn();
  const prepareAction = vi.fn();
  const event = key({ isComposing: false, keyCode: 13 }, { shiftKey: true });
  textarea({ onSend, prepareAction }).onKeyDown!(event);
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(draftPersistence.flush).not.toHaveBeenCalled();
  expect(onSend).not.toHaveBeenCalled();
  expect(prepareAction).not.toHaveBeenCalled();
});

it("does not route an IME confirmation to Agent preparation", () => {
  const prepareAction = vi.fn();
  const event = key({ isComposing: false, keyCode: 229 });
  textarea({ disabled: true, editableWhenDisabled: true, prepareAction })
    .onKeyDown!(event);
  expect(prepareAction).not.toHaveBeenCalled();
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(composerDrafts.read(draftKey).text).toBe("ceshi");
});

it("does not save a queue edit on IME confirmation", () => {
  const saveEdit = vi.fn();
  textarea({ onSend: saveEdit, queueEditing: true }).onKeyDown!(
    key({ isComposing: false, keyCode: 229 }),
  );
  expect(draftPersistence.flush).not.toHaveBeenCalled();
  expect(saveEdit).not.toHaveBeenCalled();
  expect(composerDrafts.read(draftKey).text).toBe("ceshi");
});

it("leaves the command picker unchanged for IME confirmation, then selects on ordinary Enter without sending", () => {
  const thread = freshThreadState("ime-command", "a", "/fixture", "own");
  thread.availableCommands = [{ name: "help", description: "Help" }];
  composerDrafts.update(draftKey, () => ({ text: "/he", attachments: [] }));
  const onSend = vi.fn();
  const confirm = key({ isComposing: false, keyCode: 229 });
  textarea({ thread, onSend }).onKeyDown!(confirm);
  expect(composerDrafts.read(draftKey).text).toBe("/he");
  expect(confirm.preventDefault).not.toHaveBeenCalled();

  for (const shiftKey of [true, false]) {
    const held = key(
      { isComposing: false, keyCode: 13 },
      { repeat: true, shiftKey },
    );
    textarea({ thread, onSend }).onKeyDown!(held);
    expect(composerDrafts.read(draftKey).text).toBe("/he");
    expect(held.preventDefault).toHaveBeenCalledOnce();
  }

  const select = key({ isComposing: false, keyCode: 13 });
  textarea({ thread, onSend }).onKeyDown!(select);
  expect(composerDrafts.read(draftKey).text).toBe("/help ");
  expect(select.preventDefault).toHaveBeenCalledOnce();
  expect(draftPersistence.flush).not.toHaveBeenCalled();
  expect(onSend).not.toHaveBeenCalled();
});

it.each(["send", "edit", "prepare"])(
  "ignores a held Enter after focus returns to the %s editor",
  (action) => {
    const onSend = vi.fn();
    const prepareAction = vi.fn();
    const area = textarea({
      onSend,
      queueEditing: action === "edit",
      disabled: action === "prepare",
      editableWhenDisabled: true,
      prepareAction,
    });
    const held = key({ isComposing: false, keyCode: 13 }, { repeat: true });
    area.onKeyDown!(held);
    expect(held.preventDefault).toHaveBeenCalledOnce();
    expect(draftPersistence.flush).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(prepareAction).not.toHaveBeenCalled();
    expect(composerDrafts.read(draftKey).text).toBe("ceshi");
    const newline = key(
      { isComposing: false, keyCode: 13 },
      { repeat: true, shiftKey: true },
    );
    area.onKeyDown!(newline);
    expect(newline.preventDefault).not.toHaveBeenCalled();
  },
);

it.each(["c-stop", "c-send", "c-prepare", "q-x", "reviewed"])(
  "requires a fresh press on %s after dismissing a request",
  (action) => {
    const thread = freshThreadState("other", "a", "/fixture", "other");
    thread.identity = "established";
    thread.running = action === "c-stop";
    if (action === "q-x") thread.queued = [[{ type: "text", text: "keep" }]];
    if (action === "reviewed")
      composerDrafts.update(draftKey, (draft) => ({
        ...draft,
        sendPending: true,
      }));
    const { root, buttons } = controls({
      thread,
      disabled: action === "c-prepare",
      prepareAction: vi.fn(),
      onSend: vi.fn(),
    });
    const button = buttons.get(action);
    expect(button).toBeDefined();
    class Element {
      constructor(readonly tagName: string) {}
    }
    vi.stubGlobal("HTMLElement", Element);
    const target = new Element("BUTTON");
    const currentTarget = { contains: (node: unknown) => node === target };
    for (const name of ["Enter", " ", "Tab"]) {
      for (const repeat of [true, false]) {
        const preventDefault = vi.fn();
        const event = {
          key: name,
          repeat,
          target,
          currentTarget,
          preventDefault,
          nativeEvent: { isComposing: false },
        };
        root.onKeyDownCapture!(
          event as unknown as KeyboardEvent<HTMLDivElement>,
        );
        button!.onKeyDown?.(
          event as unknown as KeyboardEvent<HTMLButtonElement>,
        );
        expect(preventDefault).toHaveBeenCalledTimes(
          Number(name !== "Tab" && repeat),
        );
      }
    }
    for (const outside of [new Element("TEXTAREA"), new Element("BUTTON")]) {
      const preventDefault = vi.fn();
      root.onKeyDownCapture!({
        key: " ",
        repeat: true,
        target: outside,
        currentTarget,
        preventDefault,
      } as unknown as KeyboardEvent<HTMLDivElement>);
      expect(preventDefault).not.toHaveBeenCalled();
    }
  },
);
