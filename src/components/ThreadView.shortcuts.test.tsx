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
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.stubGlobal("window", {
    addEventListener: (
      kind: string,
      listener: (event: KeyboardEvent) => void,
    ) => {
      if (kind === "keydown") listeners.push(listener);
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
      )
        cards.set(String(child.key), child.props.onFocus as () => void);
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
  return { decide, listeners, thread, transcript, cards, render, press };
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
