import { afterEach, expect, it, vi } from "vitest";
import { Children, isValidElement, type ReactNode } from "react";

const h = vi.hoisted(() => ({
  effects: [] as (() => unknown)[],
  states: [] as unknown[],
  cursor: 0,
  refs: [] as { current: unknown }[],
  refCursor: 0,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useRef: (initial: unknown) =>
    (h.refs[h.refCursor++] ??= { current: initial }),
  useState: (initial: unknown) => {
    const slot = h.cursor++;
    if (!(slot in h.states)) h.states[slot] = initial;
    return [h.states[slot], (value: unknown) => (h.states[slot] = value)];
  },
  useMemo: (read: () => unknown) => read(),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useLayoutEffect: () => {},
  useEffect: (effect: () => unknown) => h.effects.push(effect),
}));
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
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class {},
}));

import { ApprovalCard } from "./thread-items";
import { ThreadView } from "./ThreadView";
import { threads } from "../runtime/sessions";
import { freshThreadState } from "../runtime/session_projection";

afterEach(() => {
  h.effects.length = 0;
  h.states.length = 0;
  h.refs.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setupShortcuts() {
  const listeners: ((event: KeyboardEvent) => void)[] = [];
  const blurListeners: (() => void)[] = [];
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.stubGlobal("window", {
    addEventListener: (
      kind: string,
      listener: (event: KeyboardEvent) => void,
    ) => {
      if (kind === "keydown") listeners.push(listener);
      if (kind === "blur")
        blurListeners.push(() => listener(new Event("blur") as KeyboardEvent));
    },
    removeEventListener: () => {},
  });
  const thread = freshThreadState(
    "a:/p:covered-approval",
    "a",
    "/p",
    "covered-approval",
  );
  thread.pendingPermissions = [
    {
      requestId: "request",
      status: "pending",
      error: null,
      toolCallId: null,
      title: "Command",
      kind: "execute",
      locations: [],
      decision: null,
      options: [
        { optionId: "once", name: "Allow", kind: "allow_once" },
        { optionId: "remember", name: "Remember", kind: "allow_always" },
        { optionId: "reject", name: "Reject", kind: "reject_once" },
      ],
    },
  ];
  const cards = new Map<string, () => void>();
  const clipped = new Set<string>();
  const cardFor = (id: string) => ({
    querySelectorAll: () =>
      Array.from({ length: 3 }, (_, i) => {
        const face = {};
        const label = {
          getBoundingClientRect: () => ({
            top: i * 50,
            bottom: i * 50 + 36,
            left: 8,
            right: 120,
            width: 112,
            height: 36,
          }),
          ownerDocument: {
            elementFromPoint: () =>
              clipped.has(id) || clipped.has(id + ":" + i) ? null : face,
          },
          contains: (element: unknown) => element === face,
        };
        return {
          dataset: { shortcutIndex: String(i) },
          querySelector: (selector: string) =>
            selector === ".kbd" && clipped.has("hint:" + i) ? null : label,
        };
      }),
  });
  const transcript = {
    scrollTop: 0,
    scrollHeight: 0,
    inert: false,
    closest: (selector: string) =>
      selector === "[inert]" && transcript.inert ? {} : null,
  };
  const visit = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return;
      if (child.props.className === "transcript")
        (child.props.ref as { current: unknown }).current = transcript;
      if (
        child.props.tabIndex === 0 &&
        typeof child.props.onFocus === "function" &&
        child.key != null
      ) {
        cards.set(String(child.key), child.props.onFocus as () => void);
        if (child.props.ref)
          (child.props.ref as { current: unknown }).current = cardFor(
            String(child.key),
          );
      }
      visit(child.props.children as ReactNode);
    });
  const decide = vi
    .spyOn(threads, "decidePermission")
    .mockImplementation(() => {});
  function render() {
    h.cursor = 0;
    h.refCursor = 0;
    cards.clear();
    listeners.length = 0;
    blurListeners.length = 0;
    visit(
      ThreadView({
        thread,
        active: true,
        agents: [],
        onGoSettings: () => {},
        onOpened: () => {},
      }),
    );
    for (const effect of h.effects.splice(0)) effect();
  }
  function press(key: string, primary = "Meta") {
    const preventDefault = vi.fn();
    for (const listener of listeners)
      listener({
        key,
        ctrlKey: primary === "Control",
        metaKey: primary === "Meta",
        target: { closest: () => null },
        preventDefault,
      } as unknown as KeyboardEvent);
    return preventDefault;
  }
  return {
    decide,
    listeners,
    thread,
    transcript,
    cards,
    cardFor,
    blur: () => blurListeners.forEach((listener) => listener()),
    render,
    press,
    clipped,
  };
}

it("does not approve the covered conversation from a body-targeted shortcut while its main area is inert", () => {
  const { decide, listeners, thread, transcript, render, press } =
    setupShortcuts();
  transcript.inert = true;
  render();
  press("Meta");
  const preventDefault = vi.fn();
  for (const event of [
    { key: "Enter" },
    { key: "Enter", metaKey: true },
    { key: "Backspace" },
  ]) {
    for (const listener of listeners)
      listener({
        ...event,
        target: { closest: () => null },
        preventDefault,
      } as unknown as KeyboardEvent);
  }
  expect(decide).not.toHaveBeenCalled();
  expect(preventDefault).not.toHaveBeenCalled();
  transcript.inert = false;
  thread.stopping = true;
  press("Meta");
  for (const listener of listeners)
    listener({
      key: "Enter",
      metaKey: true,
      target: { closest: () => null },
      preventDefault,
    } as unknown as KeyboardEvent);
  expect(decide).not.toHaveBeenCalled();
  thread.stopping = false;
  thread.stopUnconfirmed = true;
  press("Meta");
  for (const listener of listeners)
    listener({
      key: "Enter",
      metaKey: true,
      target: { closest: () => null },
      preventDefault,
    } as unknown as KeyboardEvent);
  expect(decide).not.toHaveBeenCalled();
  thread.stopUnconfirmed = false;
  press("Meta");
  // A bare Enter never approves; the platform primary modifier is required.
  for (const listener of listeners)
    listener({
      key: "Enter",
      target: { closest: () => null },
      preventDefault,
    } as unknown as KeyboardEvent);
  expect(decide).not.toHaveBeenCalled();
  for (const listener of listeners)
    listener({
      key: "Enter",
      metaKey: true,
      target: { closest: () => null },
      preventDefault,
    } as unknown as KeyboardEvent);
  expect(decide).toHaveBeenCalledWith(
    thread.key,
    "request",
    "once",
    expect.any(String),
    true,
    false,
  );
});

it.each(["undo", "submitting", "uncertain"] as const)(
  "keeps shortcuts off the neighboring approval while the focused request is %s",
  (phase) => {
    const { decide, press, thread, cards, render } = setupShortcuts();
    const a = thread.pendingPermissions[0];
    const b = { ...a, requestId: "other", title: "Other command" };
    thread.pendingPermissions = [a, b];
    render();
    cards.get(a.requestId)!();
    if (phase === "undo")
      a.decision = {
        optionId: "remember",
        label: "Remember",
        allow: true,
        undoable: true,
      };
    else a.status = phase;
    thread.pendingPermissions = [a, b];
    render();
    press("Meta");
    const enter = press("Enter");
    const backspace = press("Backspace");
    expect(decide).not.toHaveBeenCalled();
    expect(enter).not.toHaveBeenCalled();
    expect(backspace).not.toHaveBeenCalled();

    cards.get(b.requestId)!();
    render();
    press("Meta");
    expect(press("Enter")).toHaveBeenCalledOnce();
    expect(decide).toHaveBeenCalledExactlyOnceWith(
      thread.key,
      b.requestId,
      "once",
      expect.any(String),
      true,
      false,
    );
  },
);

it.each([
  ["MacIntel", "Meta", "Enter", true],
  ["MacIntel", "Meta", "Backspace", false],
  ["Win32", "Control", "Enter", false],
  ["Win32", "Control", "Backspace", true],
] as const)(
  "never transfers a held %s %s + %s shortcut when an approval expires",
  (platform, primary, key, gap) => {
    const { decide, press, thread, cards, render } = setupShortcuts();
    vi.stubGlobal("navigator", { platform });
    const a = thread.pendingPermissions[0];
    const b = { ...a, requestId: "next", title: "Next command" };
    if (!gap) thread.pendingPermissions = [a, b];
    render();
    if (gap || key === "Backspace") cards.get(a.requestId)!();
    render();
    press(primary, primary);
    if (gap) {
      thread.pendingPermissions = [];
      render();
    }
    thread.pendingPermissions = [b];
    render();
    expect(press(key, primary)).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
    cards.get(b.requestId)!();
    render();
    press(primary, primary);
    expect(press(key, primary)).toHaveBeenCalledOnce();
    expect(decide).toHaveBeenCalledTimes(1);
    expect(decide.mock.calls[0].slice(0, 3)).toEqual([
      thread.key,
      b.requestId,
      key === "Enter" ? "once" : "reject",
    ]);
  },
);

it("does not complete a shortcut that started before the visible request arrived", () => {
  const { decide, press, thread, render } = setupShortcuts();
  const [a] = thread.pendingPermissions;
  thread.pendingPermissions = [];
  render();
  press("Meta");
  thread.pendingPermissions = [a];
  render();
  expect(press("Enter")).not.toHaveBeenCalled();
  expect(decide).not.toHaveBeenCalled();
  press("Meta");
  expect(press("Enter")).toHaveBeenCalledOnce();
  expect(decide).toHaveBeenCalledTimes(1);
});

it.each([
  ["MacIntel", "Meta", "Enter", "before"],
  ["MacIntel", "Meta", "Backspace", "during"],
  ["Win32", "Control", "Enter", "during"],
  ["Win32", "Control", "Backspace", "before"],
] as const)(
  "never decides a clipped request or redirects to a visible neighbor on %s %s+%s (%s)",
  (platform, primary, key, when) => {
    const { decide, thread, render, press, clipped, cards } = setupShortcuts();
    vi.stubGlobal("navigator", { platform });
    const first = thread.pendingPermissions[0];
    thread.pendingPermissions = [first, { ...first, requestId: "visible" }];
    render();
    if (when === "before") clipped.add(first.requestId);
    press(primary, primary);
    if (when === "before") clipped.clear();
    else clipped.add(first.requestId);
    expect(press(key, primary)).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
    cards.get("visible")!();
    render();
    press(primary, primary);
    expect(press(key, primary)).toHaveBeenCalledOnce();
    expect(decide.mock.calls.map((call) => call[1])).toEqual(["visible"]);
  },
);

it("requires the matching action to be visible even on a single approval", () => {
  const { decide, render, press, clipped } = setupShortcuts();
  render();
  clipped.add("request:0");
  press("Meta");
  expect(press("Enter")).not.toHaveBeenCalled();
  expect(decide).not.toHaveBeenCalled();
  press("Meta");
  expect(press("Backspace")).toHaveBeenCalledOnce();
  expect(decide.mock.calls[0].slice(1, 3)).toEqual(["request", "reject"]);
});

it("ignores a shortcut hint clipped separately from its label", () => {
  const { render, decide, press, clipped } = setupShortcuts();
  render();
  clipped.add("hint:0");
  press("Meta");
  expect(press("Enter")).not.toHaveBeenCalled();
  expect(decide).not.toHaveBeenCalled();
});

it.each(["Enter", " "])(
  "only lets a focused approval button activate via %j while its label is visible",
  (key) => {
    const { thread, cardFor, clipped } = setupShortcuts();
    const props = ApprovalCard({
      title: "Review",
      kind: "execute",
      locations: [],
      options: thread.pendingPermissions[0].options,
      onPick: vi.fn(),
    }).props;
    const actions = Children.toArray(props.children).find(
      (child) =>
        isValidElement<{ className?: string }>(child) &&
        child.props.className === "ap-actions",
    );
    if (!isValidElement<{ children: ReactNode }>(actions))
      throw new Error("approval actions missing");
    const buttons = Children.toArray(actions.props.children);
    expect(buttons).toHaveLength(3);
    const targets = cardFor("request").querySelectorAll();
    for (const [index, button] of buttons.entries()) {
      const event = {
        key,
        currentTarget: targets[index],
        repeat: false,
        preventDefault: vi.fn(),
      };
      if (
        !isValidElement<{
          onKeyDown?: (e: typeof event) => void;
          onKeyUp?: (e: typeof event) => void;
        }>(button)
      )
        throw new Error("approval button missing");
      clipped.clear();
      button.props.onKeyDown?.(event);
      button.props.onKeyUp?.(event);
      expect(event.preventDefault).not.toHaveBeenCalled();
      const held = { ...event, repeat: true, preventDefault: vi.fn() };
      button.props.onKeyDown?.(held);
      expect(held.preventDefault).toHaveBeenCalledOnce();
      clipped.add("request");
      button.props.onKeyDown?.({ ...event, key: "Tab" });
      expect(event.preventDefault).not.toHaveBeenCalled();
      button.props.onKeyDown?.(event);
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      button.props.onKeyUp?.(event);
      expect(event.preventDefault).toHaveBeenCalledTimes(2);
    }
  },
);

it("drops a held approval shortcut when the window loses focus", () => {
  const { render, press, blur, decide } = setupShortcuts();
  render();
  press("Meta");
  blur();
  expect(press("Enter")).not.toHaveBeenCalled();
  expect(decide).not.toHaveBeenCalled();
  press("Meta");
  expect(press("Enter")).toHaveBeenCalledOnce();
  expect(decide).toHaveBeenCalledOnce();
});

it.each(["Enter", "Backspace"])(
  "does not revive a held %s after focusing another request and returning",
  (key) => {
    const { thread, cards, render, press, decide } = setupShortcuts();
    const [first] = thread.pendingPermissions;
    thread.pendingPermissions = [first, { ...first, requestId: "other" }];
    render();
    cards.get("other")!();
    render();
    press("Meta");
    cards.get(first.requestId)!();
    render();
    cards.get("other")!();
    render();
    expect(press(key)).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
    press("Meta");
    expect(press(key)).toHaveBeenCalledOnce();
    expect(decide.mock.calls.map((call) => call[1])).toEqual(["other"]);
  },
);
