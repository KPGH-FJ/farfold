import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useClipboardFeedback } from "./useClipboardFeedback";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";

const h = vi.hoisted(() => ({
  cursor: 0,
  browserPending: false,
  slots: [] as { value?: unknown; deps?: unknown[]; cleanup?: () => void }[],
  layoutEffects: [] as (() => void)[],
  effects: [] as (() => void)[],
}));
function scheduleEffect(
  effect: () => void | (() => void),
  deps: unknown[],
  queue: (() => void)[],
) {
  const slot = (h.slots[h.cursor++] ??= {});
  if (
    !slot.deps ||
    deps.some((value, i) => !Object.is(value, slot.deps?.[i]))
  ) {
    queue.push(() => {
      slot.cleanup?.();
      slot.cleanup = effect() || undefined;
    });
    slot.deps = deps;
  }
}
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const slot = (h.slots[h.cursor++] ??= { value: initial });
    return [slot.value, (next: unknown) => (slot.value = next)];
  },
  useRef: (initial: unknown) =>
    (h.slots[h.cursor++] ??= { value: { current: initial } }).value,
  // Direct-call reading tests run outside the search provider.
  useContext: () => false,
  useMemo: (read: () => unknown) => read(),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useLayoutEffect: (effect: () => void | (() => void), deps: unknown[]) =>
    scheduleEffect(effect, deps, h.layoutEffects),
  useEffect: (effect: () => void | (() => void), deps: unknown[]) =>
    scheduleEffect(effect, deps, h.effects),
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
  return {
    ...actual,
    useBrowserSharing: () => ({
      ...empty,
      pendingRequest: h.browserPending
        ? {
            requestId: "read:synthetic",
            taskKey: "reading",
            label: "page",
            url: "https://example.org/",
            pageRevision: 1,
            phase: "awaiting_permission" as const,
          }
        : null,
    }),
  };
});
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class {},
}));

import { ThreadView } from "./ThreadView";
import { MessageContent } from "./MessageContent";
import { ArtifactPane } from "./ArtifactPane";
import { threads } from "../runtime/sessions";
import { MessageCopyButton, RawBlock, ToolStep } from "./thread-items";
import { applyUpdate, freshThreadState } from "../runtime/session_projection";
import { THREAD_VIEW_STRINGS as T } from "../runtime/thread_view_strings";

type Element = ReactElement<Record<string, unknown>>;
function nodes(tree: ReactNode): Element[] {
  const result: Element[] = [];
  Children.forEach(tree, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return;
    result.push(child, ...nodes(child.props.children as ReactNode));
  });
  return result;
}
let thread: ReturnType<typeof freshThreadState>;
let scroll: { scrollTop: number; scrollHeight: number; clientHeight: number };
function unmount() {
  for (const slot of h.slots) slot.cleanup?.();
  h.slots = [];
}
function render(active = true) {
  h.cursor = 0;
  const tree = nodes(
    ThreadView({
      thread,
      active,
      agents: [],
      onGoSettings: () => {},
      onOpened: () => {},
    }),
  );
  const transcript = tree.find(
    (node) => node.props.className === "transcript",
  )!;
  (transcript.props.ref as { current: unknown }).current = scroll;
  for (const effect of h.layoutEffects.splice(0)) effect();
  for (const effect of h.effects.splice(0)) effect();
  return {
    tree,
    onScroll: transcript.props.onScroll as () => void,
    latest: tree.find((node) => node.props.className === "workspace-latest"),
  };
}
function renderCopy(text: string) {
  h.cursor = 0;
  const tree = nodes(MessageCopyButton({ text }));
  for (const effect of h.effects.splice(0)) effect();
  return {
    click: tree.find((node) => node.type === "button")!.props
      .onClick as () => void,
    status: tree.find((node) => node.props.role === "status")?.props.children,
  };
}
beforeEach(() => {
  h.slots = [];
  h.browserPending = false;
  h.layoutEffects = [];
  h.effects = [];
  thread = freshThreadState("reading", "a", "/p", "history");
  scroll = { scrollTop: 0, scrollHeight: 1000, clientHeight: 400 };
});
afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const textContent = (tree: ReactNode): string => {
  let out = "";
  const visit = (node: ReactNode) => {
    if (node == null || typeof node === "boolean") return;
    if (typeof node === "string" || typeof node === "number") {
      out += node;
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (isValidElement<Record<string, unknown>>(node))
      visit(node.props.children as ReactNode);
  };
  visit(tree);
  return out;
};

it.each([
  ["read", "读取 · 步骤已结束", "读取"],
  ["edit", "修改 · 步骤已结束", "修改"],
  ["delete", "删除 · 步骤已结束", "删除"],
  ["move", "移动 · 步骤已结束", "移动"],
  ["search", "搜索 · 步骤已结束", "搜索"],
  ["execute", "执行 · 步骤已结束", "执行"],
  ["think", "思考 · 步骤已结束", "思考"],
  ["fetch", "获取 · 步骤已结束", "获取"],
  ["switch_mode", "切换模式 · 步骤已结束", "切换模式"],
  ["other", "其他操作 · 步骤已结束", "其他操作"],
  ["custom_check", "其他操作 · 步骤已结束", "其他操作（custom_check）"],
])(
  "summarizes %s in user language while the raw kind and title stay in technical details",
  (kind, summary, detailKind) => {
    const call = {
      toolCallId: "step",
      title: "Actual Agent title",
      kind,
      status: "completed",
      locations: [],
      content: [{ type: "text" as const, text: "output text" }],
      startedAt: 0,
    };
    h.cursor = 0;
    let tree = nodes(ToolStep({ call }));
    const label = tree.find((node) => node.props.className === "cmd")!;
    expect((label.props.children as ReactNode[])[0]).toBe(summary);
    // The collapsed primary row never shows the raw kind or Agent title.
    expect(textContent(label.props.children as ReactNode)).not.toContain(
      "Actual Agent title",
    );
    const toggle = tree.find((node) => node.props.className === "step-toggle")!;
    (toggle.props.onClick as () => void)();
    h.cursor = 0;
    tree = nodes(ToolStep({ call }));
    // ToolDetail is a component element in the unexpanded tree; render it.
    const detailHost = tree.find((node) => node.props.call === call)!;
    const detail = (
      detailHost.type as (p: unknown) => ReactElement<Record<string, unknown>>
    )(detailHost.props);
    expect(detail.props.className).toBe("step-detail");
    const detailText = textContent(detail);
    expect(detailText).toContain(detailKind);
    expect(detailText).toContain("Actual Agent title");
    expect(detailText).toContain("output text");
  },
);

it("preserves a reader's position during new replies and resumes following only after returning to latest", () => {
  expect(render().latest).toBeUndefined();
  expect(scroll.scrollTop).toBe(1000);
  scroll.scrollTop = 100;
  render().onScroll();
  expect(render().latest).toBeDefined();
  thread.items.push({
    kind: "agent",
    id: "reply",
    text: "New text",
    streaming: true,
    time: 1,
  });
  scroll.scrollHeight = 1200;
  const view = render();
  expect(scroll.scrollTop).toBe(100);
  (view.latest!.props.onClick as () => void)();
  expect(scroll.scrollTop).toBe(1200);
  expect(render().latest).toBeUndefined();
  thread.items[0] = {
    kind: "agent",
    id: "reply",
    text: "New text continues",
    streaming: true,
    time: 1,
  };
  scroll.scrollHeight = 1400;
  render();
  expect(scroll.scrollTop).toBe(1400);
});

it("restores the reader's position when a sidebar switch remounts the same conversation", () => {
  const original = thread;
  render();
  scroll.scrollTop = 100;
  render().onScroll();
  unmount();

  thread = freshThreadState("another", "a", "/p", "another");
  scroll = { scrollTop: 0, scrollHeight: 500, clientHeight: 400 };
  render();
  expect(scroll.scrollTop).toBe(500);
  unmount();

  original.items.push({
    kind: "agent",
    id: "background-reply",
    text: "New reply while the other conversation is open",
    streaming: true,
    time: 1,
  });
  thread = original;
  scroll = { scrollTop: 0, scrollHeight: 1200, clientHeight: 400 };
  const reopened = render();
  expect(scroll.scrollTop).toBe(100);
  expect(reopened.latest).toBeDefined();
  (reopened.latest!.props.onClick as () => void)();
  unmount();

  scroll = { scrollTop: 0, scrollHeight: 1400, clientHeight: 400 };
  expect(render().latest).toBeUndefined();
  expect(scroll.scrollTop).toBe(1400);
});

it.each([
  ["sidebar switch", "tool"],
  ["library switch", "tool"],
  ["sidebar switch", "thought"],
  ["library switch", "thought"],
])(
  "keeps the visible reply anchored after a %s when the preceding %s loses height",
  (navigation, preceding) => {
    const id = "visible-reply";
    const text = "A reply with a readable line";
    if (preceding === "thought") {
      thread.items.push({
        kind: "thought",
        id: "thought",
        text: "Private reasoning",
        streaming: false,
        time: 0,
      });
    }
    thread.items.push({ kind: "agent", id, text, streaming: false, time: 1 });
    // Only the visible reply participates in the mock viewport. Actual
    // thought visibility is tested by check-alpha-presentation.mjs.
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    function viewport(messageTop: number) {
      const transcript = {
        scrollTop: 0,
        scrollHeight: 3000,
        clientHeight: 400,
        clientWidth: 600,
        clientTop: 0,
        clientLeft: 0,
        getBoundingClientRect: () => ({ top: 80, left: 0 }),
        contains: (node: unknown) => node === message,
        querySelector: (selector: string) =>
          selector === `[data-loaded-message="${id}"]` ? message : null,
        ownerDocument: {
          elementFromPoint: (_x: number, y: number) => {
            const { top, bottom } = message.getBoundingClientRect();
            return y >= top && y < bottom ? message : null;
          },
        },
      };
      const message = {
        closest: (selector: string) =>
          selector.includes("data-loaded-message") ? message : null,
        getAttribute: (attribute: string) =>
          attribute === "data-loaded-message" ? id : null,
        getBoundingClientRect: () => {
          const top = 80 + messageTop - transcript.scrollTop;
          return { top, bottom: top + 100, width: 600, height: 100 };
        },
      };
      return { transcript, message };
    }
    const expanded = viewport(1050);
    scroll = expanded.transcript;
    render();
    scroll.scrollTop = 900;
    render().onScroll();
    const originalTop = expanded.message.getBoundingClientRect().top;
    if (navigation === "library switch") {
      // The child loses active before the route's host applies its hidden style.
      render(false);
      expanded.transcript.clientWidth = 0;
      expanded.transcript.clientHeight = 0;
    }
    unmount();

    const folded = viewport(550);
    scroll = folded.transcript;
    const reopened = render();
    const reply = reopened.tree.find(
      (node) => node.props["data-loaded-message"] === id,
    );
    expect(reply).toBeDefined();
    const content = nodes(reply!.props.children as ReactNode);
    expect(
      content.find((node) => node.type === MessageContent)?.props.text,
    ).toBe(text);
    expect(
      content.find((node) => node.type === MessageCopyButton)?.props.text,
    ).toBe(text);
    expect(reopened.latest).toBeDefined();
    expect(folded.message.getBoundingClientRect().top).toBe(originalTop);
    expect(scroll.scrollTop).toBe(400);
  },
);

it.each([
  ["sidebar", 1000, 1400],
  ["library", 1000, 1400],
  ["sidebar", 100, 1400],
  ["library", 0, 1400],
  ["sidebar", 1000, 34],
] as const)(
  "restores a legacy folded anchor without losing the reply after a %s switch with %i px below it and %i px scrolled into it",
  (route, remaining, depth) => {
    // The mock viewport retains a legacy anchor. The user-facing check is
    // the reply and scroll position, independent of thought rendering.
    const id = "thought-1";
    thread.items.push({
      kind: "thought",
      id,
      text: "A long thought",
      streaming: false,
      time: 0,
    });
    thread.items.push({
      kind: "agent",
      id: "reply-1",
      text: "Visible reply",
      streaming: false,
      time: 0,
    });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    let attribute = "data-thought-item";
    function viewport(height: number) {
      let top = 0;
      const transcript = {
        get scrollTop() {
          return top;
        },
        set scrollTop(value: number) {
          top = Math.min(value, this.scrollHeight - this.clientHeight);
        },
        scrollHeight: 1000 + height + remaining,
        clientHeight: 400,
        clientWidth: 600,
        clientTop: 0,
        clientLeft: 0,
        getBoundingClientRect: () => ({ top: 80, left: 0 }),
        contains: (node: unknown) => node === thought,
        querySelector: (selector: string) =>
          selector === `[${attribute}="${id}"]` ? thought : null,
        ownerDocument: { elementFromPoint: () => thought },
      };
      const thought = {
        hasAttribute: (name: string) => name === "open" && height > 35,
        closest: (selector: string) =>
          selector.includes(attribute) ? thought : null,
        getAttribute: (name: string) => (name === attribute ? id : null),
        getBoundingClientRect: () => ({
          top:
            80 +
            (attribute === "data-thought-item" ? 1000 : 830) -
            transcript.scrollTop,
          width: 600,
          height,
        }),
      };
      return transcript;
    }
    const expanded = viewport(3600);
    scroll = expanded;
    const view = render();
    scroll.scrollTop = 1000 + depth;
    view.onScroll();
    if (route === "library") {
      render(false);
      expanded.clientHeight = 0;
    }
    unmount();

    scroll = viewport(35);
    const bottom = scroll.scrollHeight - scroll.clientHeight;
    const reopened = render();
    expect(scroll.scrollTop).toBe(Math.min(1000, bottom));
    expect(
      reopened.tree.some(
        (row) => row.props["data-loaded-message"] === "reply-1",
      ),
    ).toBe(true);
    reopened.onScroll();
    if (remaining === 0) {
      // The folded summary is at the bottom. A second switch now captures
      // an ordinary message in the middle of the same paused viewport.
      attribute = "data-loaded-message";
      unmount();
      scroll = viewport(35);
      render().onScroll();
      expect(render().latest).toBeDefined();
    }
    thread.items.push({
      kind: "agent",
      id: "after",
      text: "new reply",
      streaming: true,
      time: 1,
    });
    scroll.scrollHeight += 100;
    const paused = render();
    expect(scroll.scrollTop).toBe(Math.min(1000, bottom));
    expect(paused.latest).toBeDefined();
    (paused.latest!.props.onClick as () => void)();
    thread.items[2] = {
      kind: "agent",
      id: "after",
      text: "new reply continues",
      streaming: true,
      time: 1,
    };
    scroll.scrollHeight += 100;
    expect(render().latest).toBeUndefined();
    expect(scroll.scrollTop).toBe(scroll.scrollHeight - scroll.clientHeight);
  },
);

it("does not reuse a reading position when fresh history replaces the same conversation key", () => {
  render();
  scroll.scrollTop = 100;
  render().onScroll();
  unmount();

  thread = freshThreadState(thread.key, thread.agentId, thread.cwd, "history");
  scroll = { scrollTop: 0, scrollHeight: 1200, clientHeight: 400 };
  expect(render().latest).toBeUndefined();
  expect(scroll.scrollTop).toBe(1200);
});

it("hides the return action after manual scrolling to the bottom", () => {
  render();
  scroll.scrollTop = 100;
  render().onScroll();
  expect(render().latest).toBeDefined();
  scroll.scrollTop = scroll.scrollHeight - scroll.clientHeight;
  render().onScroll();
  expect(render().latest).toBeUndefined();
});

it.each(
  (["text", "attachment"] as const).flatMap((growth) =>
    (["following", "scrolled up", "hidden"] as const).map(
      (mode) => [growth, mode] as const,
    ),
  ),
)(
  "handles %s growth before transparent notifications while %s",
  (growth, mode) => {
    const reply: Extract<(typeof thread.items)[number], { kind: "agent" }> = {
      kind: "agent",
      id: "reply",
      text: "MARK",
      attachments: [],
      streaming: true,
      time: 1,
    };
    thread.items = [
      reply,
      {
        kind: "raw",
        id: "notification",
        update: { method: "_future/status" },
        label: "notification",
        streamNeutral: true,
        time: 2,
      },
    ];
    render();
    if (mode !== "following") {
      scroll.scrollTop = 100;
      render().onScroll();
    }
    render(mode !== "hidden");
    if (growth === "text") reply.text += "ER";
    else
      reply.attachments!.push({
        name: "notes",
        kind: "resource_link",
        uri: "file:///p/notes.md",
      });
    scroll.scrollHeight = 1400;
    render(mode !== "hidden");
    expect(scroll.scrollTop).toBe(mode === "following" ? 1400 : 100);
  },
);

it("provides one complete copy action when an ordinary notification interrupts a word", () => {
  thread = threads.markOpenFailed(
    "reading-notification",
    "a",
    "/p",
    "history",
    "fixture",
  );
  thread.openError = null;
  const event = (value: unknown) =>
    (
      threads as unknown as {
        applyChannelEvent: (key: string, value: unknown) => void;
      }
    ).applyChannelEvent(thread.key, value);
  for (const value of [
    {
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "MARK" },
      },
    },
    {
      kind: "notification",
      method: "_future/status",
      params: { complete: true },
    },
    {
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "ER\n**whole answer**" },
      },
    },
  ])
    event(value);
  const tree = render().tree;
  expect(tree.filter((node) => node.type === RawBlock)).toHaveLength(1);
  const copy = tree.filter((node) => node.type === MessageCopyButton);
  expect(copy.map((node) => node.props.text)).toEqual([
    "MARKER\n**whole answer**",
  ]);
});

it("shows both equal user rows but excludes just the unconfirmed row from conversation copy", () => {
  const delivered = {
    kind: "user" as const,
    id: "past",
    text: "Same",
    attachments: [],
    time: 0,
    streaming: false,
  };
  const current: Extract<(typeof thread.items)[number], { kind: "user" }> = {
    ...delivered,
    id: "current",
    deliveryPending: true,
  };
  thread.items.push(delivered, current);
  const copyExclusions = () =>
    render()
      .tree.filter((node) => node.props.className === "workspace-message-user")
      .map((node) => [
        node.props["data-loaded-message"],
        node.props["data-delivery-pending"],
        node.props["data-copy-exclude"],
      ]);
  expect(copyExclusions()).toEqual([
    ["past", undefined, undefined],
    ["current", true, undefined],
  ]);
  delete current.deliveryPending;
  expect(copyExclusions()).toEqual([
    ["past", undefined, undefined],
    ["current", undefined, undefined],
  ]);
});

it("does not move a hidden conversation even through a previously captured return action", () => {
  render();
  scroll.scrollTop = 100;
  render().onScroll();
  const staleClick = render().latest!.props.onClick as () => void;
  expect(render(false).latest).toBeUndefined();
  scroll.scrollHeight = 1400;
  staleClick();
  expect(scroll.scrollTop).toBe(100);
  expect(render().latest).toBeDefined();
  expect(scroll.scrollTop).toBe(100);
});

it("provides each user and restored Agent message's own text to its copy action", () => {
  thread.items = [
    {
      kind: "user",
      id: "user",
      text: "Current user\nmessage",
      attachments: [],
      streaming: false,
      time: 1,
    },
    {
      kind: "user",
      id: "old-user",
      text: "Earlier question",
      attachments: [],
      streaming: false,
      time: 0,
    },
    {
      kind: "agent",
      id: "old-agent",
      text: "Earlier **answer**",
      streaming: false,
      time: 0,
    },
    {
      kind: "user",
      id: "image-only",
      text: "",
      attachments: [],
      streaming: false,
      time: 1,
    },
  ];
  expect(
    render()
      .tree.filter((node) => node.type === MessageCopyButton)
      .map((node) => node.props.text),
  ).toEqual([
    "Current user\nmessage",
    "Earlier question",
    "Earlier **answer**",
  ]);
});

it("copies only the intact streamed answer after hidden thoughts without moving a paused reader", async () => {
  render();
  scroll.scrollTop = 120;
  render().onScroll();
  for (const content of [
    {
      type: "text",
      text: "private-thought",
      _meta: { explanation: "private-detail" },
    },
    {
      type: "resource_link",
      name: "private-name",
      uri: "file:///fixture/notes.md",
    },
  ]) {
    applyUpdate(thread, { sessionUpdate: "agent_thought_chunk", content });
    const { tree, latest } = render();
    expect(
      tree.some(
        (node) => node.type === MessageCopyButton || node.type === RawBlock,
      ),
    ).toBe(false);
    expect(latest).toBeDefined();
    expect(scroll.scrollTop).toBe(120);
  }
  const chunks = ["请思", "考下一步。"];
  for (const text of chunks) {
    applyUpdate(thread, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    });
    scroll.scrollHeight += 20;
    render();
    expect(scroll.scrollTop).toBe(120);
  }
  const actions = render().tree.filter(
    (node) => node.type === MessageCopyButton,
  );
  expect(actions.map((node) => node.props.text)).toEqual([chunks.join("")]);
  unmount();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  renderCopy(actions[0].props.text as string).click();
  await Promise.resolve();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(chunks.join(""));
});

it("copies exact message text and acknowledges only a successful clipboard write", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const text = "  Full message\n**with formatting**\n";
  const view = renderCopy(text);
  view.click();
  expect(renderCopy(text).status).toBeUndefined();
  await Promise.resolve();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(text);
  expect(renderCopy(text).status).toBe(T.copied);
});

it("reports a clipboard failure and allows a later retry", async () => {
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error("denied"))
    .mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  renderCopy("Message").click();
  await Promise.resolve();
  expect(renderCopy("Message").status).toBe(T.copyFailed);
  renderCopy("Message").click();
  await Promise.resolve();
  expect(renderCopy("Message").status).toBe(T.copied);
});

it("ignores a late clipboard result after the displayed text has changed", async () => {
  let finish!: () => void;
  const writeText = vi.fn(
    () => new Promise<void>((resolve) => (finish = resolve)),
  );
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  renderCopy("Earlier text").click();
  renderCopy("Later text");
  finish();
  await Promise.resolve();
  expect(renderCopy("Later text").status).toBeUndefined();
  expect(writeText).toHaveBeenCalledExactlyOnceWith("Earlier text");
});

it("lets only the current clipboard attempt own the timed code-copy feedback", async () => {
  vi.useFakeTimers();
  const write = vi.fn<() => Promise<void>>();
  vi.stubGlobal("navigator", { clipboard: { writeText: write } });
  const renderFeedback = (text: string) => {
    h.cursor = 0;
    const result = useClipboardFeedback(text, 1500);
    for (const effect of h.effects.splice(0)) effect();
    return result;
  };
  try {
    let rejectOld!: (error: Error) => void;
    write.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectOld = reject;
        }),
    );
    const old = renderFeedback("original code").copy();
    write.mockResolvedValue(undefined);
    await renderFeedback("original code").copy();
    expect(renderFeedback("original code").status).toBe("copied");
    rejectOld(new Error("earlier denied write"));
    await old;
    expect(renderFeedback("original code").status).toBe("copied");
    vi.advanceTimersByTime(1000);
    await renderFeedback("original code").copy();
    vi.advanceTimersByTime(600);
    expect(renderFeedback("original code").status).toBe("copied");
    vi.advanceTimersByTime(900);
    expect(renderFeedback("original code").status).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it("follows a new webpage request only when already following the conversation", () => {
  render();
  scroll.scrollHeight = 1300;
  h.browserPending = true;
  render();
  expect(scroll.scrollTop).toBe(1300);
  scroll.scrollTop = 100;
  render().onScroll();
  h.browserPending = false;
  render();
  h.browserPending = true;
  scroll.scrollHeight = 1600;
  render();
  expect(scroll.scrollTop).toBe(100);
});

it("explicitly returning from the webpage focuses the original request, and stale hidden actions do nothing", () => {
  h.browserPending = true;
  const close = vi
    .spyOn(threads, "closeArtifactPane")
    .mockImplementation(() => {});
  const view = render();
  const requests = view.tree.find(
    (node) => node.props.className === "workspace-requests",
  )!;
  const target = { scrollIntoView: vi.fn(), focus: vi.fn() };
  (requests.props.ref as { current: unknown }).current = target;
  expect(requests.props.tabIndex).toBe(-1);
  const pane = view.tree.find((node) => node.type === ArtifactPane)!;
  const toolbar = pane.props.browserToolbar as ReactElement<{
    onViewRequest: () => void;
  }>;
  toolbar.props.onViewRequest();
  expect(close).toHaveBeenCalledWith(thread.key);
  expect((pane.props.returnFocusRef as { current: unknown }).current).toBe(
    target,
  );
  expect(target.scrollIntoView).toHaveBeenCalled();
  expect(target.focus).toHaveBeenCalledWith({ preventScroll: true });
  render(false);
  toolbar.props.onViewRequest();
  expect(close).toHaveBeenCalledTimes(1);
  expect(target.focus).toHaveBeenCalledTimes(1);
});
