import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const effects = vi.hoisted(() => [] as (() => void | (() => void))[]);
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useLayoutEffect: (setup: () => void | (() => void)) => effects.push(setup),
}));
vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: () => ({ ready: true, enabled: () => true }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class {},
}));

import { Composer } from "./Composer";
import { invoke } from "@tauri-apps/api/core";
import { composerDrafts, draftPersistence } from "../runtime/drafts";

const a = "session:selection-a";
const b = "session:selection-b";
const text = "一段🦉\n文字";
function write(key: string, value = text) {
  composerDrafts.update(key, () => ({ text: value, attachments: [] }));
}
afterEach(() => {
  vi.unstubAllGlobals();
  effects.length = 0;
  composerDrafts.clear(a);
  composerDrafts.clear(b);
});

function mount(
  key: string,
  scrollHeight = 160,
  clientWidth = 720,
  lineTop: (width: string) => number = () => 750,
  initialHeight = 160,
  lineHeight: (width: string) => number = () => 20,
) {
  const probe = {
    value: "",
    style: { width: "" },
    textContent: "",
    firstChild: {},
    scrollHeight: 780,
    getBoundingClientRect: () => ({ top: 0 }),
    remove: vi.fn(),
  };
  const line = {
    setStart: vi.fn(),
    setEnd: vi.fn(),
    getBoundingClientRect: () => {
      const top = lineTop(probe.style.width);
      const height = lineHeight(probe.style.width);
      return { top, bottom: top + height, height };
    },
  };
  const area = {
    after: vi.fn(),
    ownerDocument: {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      createElement: vi.fn(() => probe),
      createRange: () => line,
      defaultView: {
        getComputedStyle: () => ({
          lineHeight: "24.75px",
          fontSize: "15px",
          paddingBottom: "10px",
        }),
      },
      activeElement: null as object | null,
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    get textLength() {
      return this.value.length;
    },
    value: "",
    clientWidth,
    scrollHeight,
    clientHeight: initialHeight,
    scrollTop: 0,
    selectionStart: 0,
    selectionEnd: 0,
    selectionDirection: "none",
    setSelectionRange: vi.fn(),
    focus: vi.fn(),
  };
  area.setSelectionRange.mockImplementation(
    (start, end, direction = "none") => {
      area.selectionStart = start;
      area.selectionEnd = end;
      area.selectionDirection = direction;
    },
  );
  function find(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return;
      if (child.type === "textarea") {
        area.value = String(child.props.value);
        (child.props.ref as { current: typeof area }).current = area;
      } else find(child.props.children as ReactNode);
    });
  }
  function Capture() {
    find(
      Composer({
        thread: null,
        draftKey: key,
        imageEnabled: false,
        onGoSettings() {},
      }),
    );
    return null;
  }
  renderToStaticMarkup(<Capture />);
  expect(area.value).toBe(composerDrafts.read(key).text);
  const cleanup = effects.splice(0).map((setup) => setup());
  return { area, probe, line, leave: () => cleanup.forEach((fn) => fn?.()) };
}

function observeSizes() {
  let resize = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(change: () => void) {
        resize = change;
      }
      observe() {}
      disconnect() {}
    },
  );
  return () => resize();
}

const hidden = {
  clientWidth: 0,
  clientHeight: 0,
  scrollHeight: 0,
  scrollTop: 0,
};

it.each(["visible", "hidden"])(
  "keeps a manually scrolled draft through the library hiding it before unmount (%s remount)",
  (mode) => {
    const resize = observeSizes();
    const body = "Long draft ".repeat(500);
    write(a, body);
    const first = mount(a, 1840);
    first.area.setSelectionRange(body.length, body.length);
    resize();
    first.area.scrollTop = 720;
    first.area.addEventListener.mock.calls.find(
      ([type]) => type === "scroll",
    )?.[1]();
    Object.assign(first.area, hidden);
    resize();
    first.leave();
    const returned =
      mode === "hidden" ? mount(a, 0, 0, undefined, 0) : mount(a, 1840);
    if (mode === "hidden") {
      resize();
      Object.assign(returned.area, {
        clientWidth: 720,
        clientHeight: 160,
        scrollHeight: 1840,
      });
      resize();
    }
    expect(returned.area.scrollTop).toBe(720);
    expect(returned.area.focus).not.toHaveBeenCalled();
    returned.leave();
  },
);

it.each([
  ["caret", 640, 670],
  ["tail", 1527, 1587],
  ["scrolled up", 1524, 1524],
  ["reading", 500, 500],
  ["blurred", 640, 640],
  ["selected", 640, 640],
  ["remounted", 640, 670],
  ["replaced", 640, 0],
] as const)(
  "restores a hidden draft in a shorter viewport without interrupting reading (%s)",
  (mode, top, expected) => {
    const resize = observeSizes();
    const body = "Long draft ".repeat(500);
    write(a, body);
    const first = mount(a, 1700);
    const caret =
      mode === "tail" || mode === "scrolled up" ? body.length : 2400;
    first.area.setSelectionRange(caret, mode === "selected" ? 2410 : caret);
    first.area.scrollTop = top;
    resize();
    Object.assign(first.area, hidden);
    resize();
    if (mode === "replaced") {
      composerDrafts.clear(a);
      write(a, body);
    }
    if (mode === "remounted") first.leave();
    const { area, leave } =
      mode === "remounted" ? mount(a, 0, 0, undefined, 0) : first;
    area.ownerDocument.activeElement = mode === "blurred" ? null : area;
    Object.assign(area, {
      clientWidth: 720,
      clientHeight: 100,
      scrollHeight: 1700,
    });
    resize();
    expect(area.scrollTop).toBe(expected);
    if (caret === body.length) expect(area.after).not.toHaveBeenCalled();
    expect(area.focus).not.toHaveBeenCalled();
    leave();
  },
);

it.each(["retained", "edited", "replaced"])(
  "remeasures only the same draft when a hidden editor reappears narrower (%s)",
  (mode) => {
    const resize = observeSizes();
    const body = "Long draft ".repeat(500);
    write(a, body);
    const { area, leave } = mount(a, 1471, 708, (width) =>
      width === "708px" ? 920 : 994,
    );
    area.setSelectionRange(1444, 1444);
    area.scrollTop = 787;
    resize();
    if (mode === "edited") {
      area.value += "x";
      write(a, area.value);
      area.addEventListener.mock.calls.find(([type]) => type === "blur")?.[1]();
    }
    Object.assign(area, hidden);
    resize();
    if (mode === "replaced") {
      composerDrafts.clear(a);
      write(a, body);
    }
    Object.assign(area, {
      clientWidth: 598,
      clientHeight: 160,
      scrollHeight: 1570,
    });
    resize();
    expect(area.scrollTop).toBe(mode === "replaced" ? 0 : 861);
    expect(area.focus).not.toHaveBeenCalled();
    leave();
  },
);

it.each(["forward", "backward"])(
  "restores the %s selection and a separate caret without taking focus",
  (direction) => {
    write(a);
    write(b);
    const first = mount(a);
    Object.assign(first.area, {
      selectionStart: 2,
      selectionEnd: 6,
      selectionDirection: direction,
    });
    first.leave();
    const second = mount(b);
    expect(second.area.setSelectionRange).not.toHaveBeenCalled();
    Object.assign(second.area, { selectionStart: 4, selectionEnd: 4 });
    second.leave();
    const returned = mount(a);
    expect(returned.area.setSelectionRange).toHaveBeenCalledWith(
      2,
      6,
      direction,
    );
    expect(returned.area.focus).not.toHaveBeenCalled();
    expect(mount(b).area.setSelectionRange).toHaveBeenCalledWith(4, 4, "none");
  },
);

it("restores each long draft's scroll offset independently of its unchanged caret", () => {
  const body = "An unfinished line\n".repeat(80);
  write(a, body);
  write(b, body);
  const first = mount(a, 1840);
  Object.assign(first.area, {
    selectionStart: 630,
    selectionEnd: 630,
    scrollTop: 720,
  });
  first.leave();
  const second = mount(b, 1840);
  expect(second.area.scrollTop).toBe(0);
  Object.assign(second.area, {
    selectionStart: 630,
    selectionEnd: 630,
    scrollTop: 212,
  });
  second.leave();
  const back = mount(a, 1840);
  expect(back.area.scrollTop).toBe(720);
  expect(back.area.after).not.toHaveBeenCalled();
  expect(back.area.focus).not.toHaveBeenCalled();
  expect(mount(b, 1840).area.scrollTop).toBe(212);
  back.area.scrollTop = 0;
  back.leave();
  expect(mount(a, 1840).area.scrollTop).toBe(0);
  composerDrafts.clear(b);
  write(b, body);
  expect(mount(b, 1840).area.scrollTop).toBe(0);
});

it("maintains the relative view when long lines rewrap", () => {
  write(a, "Long draft ".repeat(500));
  const first = mount(a, 1100);
  first.area.scrollTop = 440;
  first.leave();
  expect(mount(a, 1800).area.scrollTop).toBeCloseTo(720);
});

it("anchors the visible caret even when only later lines rewrap", () => {
  const body = "Short line\n".repeat(40) + "Long draft ".repeat(500);
  const offset = body.indexOf("Short line", 330);
  write(a, body);
  const first = mount(a, 4960);
  Object.assign(first.area, {
    selectionStart: offset,
    selectionEnd: offset,
    scrollTop: 700,
  });
  first.leave();
  const back = mount(a, 5950, 600);
  expect(back.area.scrollTop).toBe(700);
  expect(back.probe.remove).toHaveBeenCalledOnce();
  expect(back.probe.value).toBe("");
  expect(back.area.focus).not.toHaveBeenCalled();
});

it("does not pin the last line over a visible caret when the text below it wraps", () => {
  const body = "Short line\n".repeat(32) + "End ".repeat(130);
  const offset = body.indexOf("End");
  write(a, body);
  const first = mount(a, 900);
  Object.assign(first.area, {
    selectionStart: offset,
    selectionEnd: offset,
    scrollTop: 740,
  });
  first.leave();
  const back = mount(a, 1150, 600);
  expect(back.area.scrollTop).toBe(740);
  expect(back.area.focus).not.toHaveBeenCalled();
});

it.each(["live", "return", "reading", "blurred", "selected"])(
  "keeps a visible wrapped editing line when the width changes (%s)",
  (mode) => {
    let resize = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(change: () => void) {
          resize = change;
        }
        observe() {}
        disconnect() {}
      },
    );
    write(a, "长段落与 mixed text ".repeat(160));
    const lineTop = (width: string) => (width === "708px" ? 920 : 994);
    const { area, leave } = mount(a, 1471, 708, lineTop);
    area.ownerDocument.activeElement = mode === "blurred" ? null : area;
    area.selectionStart = 1444;
    area.selectionEnd = mode === "selected" ? 1450 : 1444;
    area.scrollTop = mode === "reading" ? 600 : 787;
    resize();
    if (mode === "return") {
      leave();
      const back = mount(a, 1570, 598, lineTop);
      expect(back.area.scrollTop).toBe(861);
      expect(back.area.focus).not.toHaveBeenCalled();
      expect(back.probe.textContent).toBe("");
      back.leave();
      return;
    }
    area.clientWidth = 598;
    area.scrollHeight = 1570;
    // The browser may adjust the scroll position before the observation.
    area.scrollTop = 836;
    area.addEventListener.mock.calls.find(([type]) => type === "scroll")?.[1]();
    resize();
    expect(area.scrollTop).toBe(
      mode === "live" || mode === "selected" ? 861 : 836,
    );
    expect(area.focus).not.toHaveBeenCalled();
    leave();
  },
);

it.each(["forward", "backward"])(
  "keeps both ends of a wrapped %s selection visible after the textarea grows from one row",
  (direction) => {
    write(a, "长段落与 mixed text ".repeat(160));
    const first = mount(a, 1471, 708);
    Object.assign(first.area, {
      selectionStart: 1270,
      selectionEnd: 1444,
      selectionDirection: direction,
      scrollTop: 787,
    });
    first.leave();
    const back = mount(
      a,
      1570,
      598,
      (width) => (width === "708px" ? 846 : 895),
      48,
      (width) => (width === "708px" ? 92 : 117),
    );
    expect(back.area.setSelectionRange).toHaveBeenCalledWith(
      1270,
      1444,
      direction,
    );
    expect(back.area.scrollTop).toBe(852);
    expect(back.line.setStart).toHaveBeenCalledWith(
      back.probe.firstChild,
      1270,
    );
    expect(back.line.setEnd).toHaveBeenCalledWith(back.probe.firstChild, 1444);
    expect(back.probe.textContent).toBe("");
  },
);

it("keeps the end in view when wrapping changes while away", () => {
  const body = "Long draft ".repeat(500);
  write(a, body);
  const first = mount(a, 1100);
  Object.assign(first.area, {
    selectionStart: body.length,
    selectionEnd: body.length,
    scrollTop: 940,
  });
  first.leave();
  const narrower = mount(a, 1800);
  // The browser clamps writes beyond the end to its actual maximum.
  expect(narrower.area.scrollTop).toBeGreaterThanOrEqual(1640);
  expect(narrower.area.focus).not.toHaveBeenCalled();
});

it("keeps a browser-revealed last caret visible even when narrowing while away", () => {
  const body = "End ".repeat(500);
  write(a, body);
  const first = mount(a, 1200, 720);
  Object.assign(first.area, {
    selectionStart: body.length,
    selectionEnd: body.length,
    scrollTop: 1027,
  });
  first.leave();
  const back = mount(a, 1500, 590);
  expect(back.area.scrollTop).toBe(1327);
  expect(back.area.after).not.toHaveBeenCalled();
});

it.each([
  "end",
  "read",
  "selected",
  "earlier",
  "blurred",
  "typed",
  "up",
  "shorter",
  "returned",
])(
  "narrows a focused draft without hiding the last caret or interrupting reading (%s)",
  (mode) => {
    const disconnect = vi.fn();
    let resize = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(change: () => void) {
          resize = change;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const text = "Long draft ".repeat(500);
    write(a, text);
    if (mode === "returned") {
      const initial = mount(a, 1200);
      Object.assign(initial.area, {
        scrollTop: 1027,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
      initial.leave();
      disconnect.mockClear();
    }
    const { area, leave } = mount(a, 1200);
    area.ownerDocument.activeElement = mode === "blurred" ? null : area;
    area.scrollTop = 1040 - (mode === "typed" ? 13 : mode === "up" ? 16 : 0);
    area.selectionEnd = text.length - (mode === "earlier" ? 50 : 0);
    area.selectionStart = area.selectionEnd - (mode === "selected" ? 3 : 0);
    if (mode !== "returned") resize();
    const scroll = area.addEventListener.mock.calls.find(
      ([type]) => type === "scroll",
    )?.[1];
    if (mode === "read") {
      area.scrollTop = 630;
      scroll?.();
    }
    // The browser can move a scroll anchor before reporting the new width.
    if (mode === "shorter" || mode === "returned") {
      area.clientHeight = 100;
      area.scrollTop = mode === "shorter" ? 1040 : 1027;
    } else {
      area.clientWidth = 590;
      area.scrollHeight = 1500;
      area.scrollTop = mode === "read" ? 780 : 1290;
    }
    const movedTo = area.scrollTop;
    scroll?.();
    resize();
    if (mode === "end") expect(area.scrollTop).toBeGreaterThanOrEqual(1340);
    else if (mode === "typed") expect(area.scrollTop).toBe(1327);
    else if (mode === "shorter") expect(area.scrollTop).toBe(1100);
    else if (mode === "returned") expect(area.scrollTop).toBe(1087);
    else expect(area.scrollTop).toBe(movedTo);
    expect(area.focus).not.toHaveBeenCalled();
    leave();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(area.removeEventListener).toHaveBeenCalledWith("scroll", scroll);
  },
);

it.each([
  "live",
  "wrapped",
  "return",
  "scrolled",
  "visible",
  "selected",
  "blurred",
])(
  "keeps a visible editing line when a request shortens a queued composer (%s)",
  (mode) => {
    let resize = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(change: () => void) {
          resize = change;
        }
        observe() {}
        disconnect() {}
      },
    );
    const body = "Long draft ".repeat(500);
    write(a, body);
    const { area, leave, probe, line } = mount(a, 1700);
    // A clipped prefix still fits the preceding line, but the whole
    // word containing the insertion point has wrapped.
    if (mode === "wrapped") probe.scrollHeight = 735;
    let measured: string | undefined;
    area.after.mockImplementation(() => {
      measured = probe.textContent;
    });
    area.ownerDocument.activeElement = mode === "blurred" ? null : area;
    const top = mode === "scrolled" ? 500 : mode === "visible" ? 720 : 640;
    Object.assign(area, {
      selectionStart: 2400,
      selectionEnd: mode === "selected" ? 2410 : 2400,
      scrollTop: top,
    });
    resize();
    if (mode === "return") {
      leave();
      const back = mount(a, 1700);
      back.area.ownerDocument.activeElement = back.area;
      back.area.clientHeight = 100;
      back.area.selectionStart = back.area.selectionEnd = 2400;
      resize();
      expect(back.area.scrollTop).toBe(670);
      back.leave();
      return;
    }
    area.clientHeight = 100;
    resize();
    const clipped = mode === "live" || mode === "wrapped";
    expect(area.scrollTop).toBe(clipped ? 670 : top);
    if (clipped) {
      expect(measured).toContain(body.slice(0, 2405));
      expect(line.setStart).toHaveBeenCalledWith(probe.firstChild, 2400);
      expect(probe.textContent).toBe("");
      expect(probe.remove).toHaveBeenCalledOnce();
      expect(probe.value).toBe("");
    }
    expect(area.focus).not.toHaveBeenCalled();
    leave();
  },
);

it("does not apply a previous selection to replacement text or a new identical draft", () => {
  write(a);
  const first = mount(a);
  first.area.selectionEnd = 6;
  first.leave();
  write(a, "changed");
  expect(mount(a).area.setSelectionRange).not.toHaveBeenCalled();
  composerDrafts.clear(a);
  write(a);
  expect(mount(a).area.setSelectionRange).not.toHaveBeenCalled();
});

describe("drafts restored before the first editor mounts", () => {
  const input = { text, attachments: [] };
  const composers = {
    new: input,
    "session:restored": input,
    "session:long": { text: text.repeat(100), attachments: [] },
    "session:portal": { text: text.repeat(100), attachments: [] },
    "session:moved": { text: text.repeat(100), attachments: [] },
    "session:scrolled": { text: text.repeat(100), attachments: [] },
    "session:replaced": input,
    "session:pending": { ...input, sendPending: true },
    "resend:original": input,
    "queue-edit:original": {
      ...input,
      queueEdit: { index: 0, original: [{ type: "text", text }] },
    },
  };
  beforeAll(async () => {
    vi.mocked(invoke).mockResolvedValueOnce({
      version: 1,
      composers,
      choice: { agentId: null, cwd: null, service: null, config: {} },
      feedback: {},
      queues: {},
    });
    await draftPersistence.load();
  });
  afterAll(async () => {
    for (const key of Object.keys(composers)) composerDrafts.clear(key);
    await draftPersistence.flush();
  });

  it.each(["new", "session:restored"])(
    "starts at the end of %s without taking focus and keeps an explicit move to the start",
    (key) => {
      const first = mount(key);
      expect(first.area.value).toBe(text);
      expect(first.area.setSelectionRange).toHaveBeenCalledWith(
        text.length,
        text.length,
      );
      expect(first.area.focus).not.toHaveBeenCalled();
      Object.assign(first.area, { selectionStart: 0, selectionEnd: 0 });
      first.leave();
      const returned = mount(key);
      expect(returned.area.setSelectionRange).toHaveBeenCalledExactlyOnceWith(
        0,
        0,
        "none",
      );
      expect(returned.area.focus).not.toHaveBeenCalled();
    },
  );

  it("shows the tail of a long restored draft only until the user scrolls away", () => {
    const key = "session:long";
    const first = mount(key, 5000);
    expect(first.area.scrollTop).toBeGreaterThanOrEqual(4840);
    expect(first.area.focus).not.toHaveBeenCalled();
    first.area.scrollTop = 115;
    first.leave();
    expect(mount(key, 5000).area.scrollTop).toBe(115);
  });

  it.each(["portal", "moved", "scrolled"])(
    "reveals a restored draft once at the first measurable layout unless the caret moved (%s)",
    (mode) => {
      const resize = observeSizes();
      const { area, leave } = mount("session:" + mode, 0, 0, undefined, 0);
      resize();
      if (mode === "moved") area.setSelectionRange(3, 3);
      Object.assign(area, {
        clientWidth: 720,
        clientHeight: 160,
        scrollHeight: 5000,
      });
      if (mode === "scrolled") area.scrollTop = 215;
      resize();
      if (mode === "moved") expect(area.scrollTop).toBe(0);
      else if (mode === "scrolled") expect(area.scrollTop).toBe(215);
      else expect(area.scrollTop).toBeGreaterThanOrEqual(4840);
      expect(area.focus).not.toHaveBeenCalled();
      area.scrollTop = 115;
      resize();
      expect(area.scrollTop).toBe(115);
      leave();
    },
  );

  it("leaves pending, queue, resend and replaced inputs untouched", () => {
    write("session:replaced");
    for (const key of [
      "session:pending",
      "queue-edit:original",
      "resend:original",
      "session:replaced",
    ]) {
      const current = mount(key);
      expect(current.area.value).toBe(text);
      expect(current.area.setSelectionRange).not.toHaveBeenCalled();
    }
  });
});
it("keeps the selection when a pending attachment loads while the editor is away", () => {
  composerDrafts.update(a, () => ({
    text,
    attachments: [
      {
        id: "note",
        kind: "file",
        name: "note.txt",
        uri: "file:///note.txt",
        loading: true,
      },
    ],
  }));
  const first = mount(a);
  Object.assign(first.area, {
    selectionStart: 2,
    selectionEnd: 6,
    selectionDirection: "backward",
  });
  first.leave();
  composerDrafts.update(a, (draft) => ({
    ...draft,
    attachments: draft.attachments.map((item) => ({
      ...item,
      loading: false,
      content: "done",
    })),
  }));
  const returned = mount(a);
  expect(returned.area.setSelectionRange).toHaveBeenCalledWith(
    2,
    6,
    "backward",
  );
  expect(returned.area.focus).not.toHaveBeenCalled();
  returned.leave();
});

describe("keyboard entry after editing a draft", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  function tab(shiftKey = false) {
    vi.useFakeTimers();
    write(a, "0123456789".repeat(80));
    const { area, leave } = mount(a, 1920);
    const doc = area.ownerDocument;
    const emit = (target: typeof doc | typeof area, name: string, event = {}) =>
      target.addEventListener.mock.calls
        .filter(([type]) => type === name)
        .forEach(([, listener]) => listener(event));
    area.setSelectionRange(
      shiftKey ? 600 : 649,
      649,
      shiftKey ? "backward" : "none",
    );
    area.scrollTop = 1464;
    const key = { key: "Tab", shiftKey, defaultPrevented: false };
    doc.activeElement = {};
    emit(doc, "keydown", key);
    doc.activeElement = area;
    emit(area, "focus");
    // Sequential focus can reset the caret after the focus event.
    area.setSelectionRange(0, 0);
    area.scrollTop = 0;
    area.setSelectionRange.mockClear();
    return { area, doc, key, leave, emit };
  }

  it.each(["Tab", "Shift+Tab", "immediate input"])(
    "keeps the previous range and viewport on %s",
    (mode) => {
      const backward = mode === "Shift+Tab";
      const { area, leave, emit } = tab(backward);
      if (mode === "immediate input") emit(area, "beforeinput");
      else vi.runOnlyPendingTimers();
      expect(area.setSelectionRange).toHaveBeenCalledExactlyOnceWith(
        backward ? 600 : 649,
        649,
        backward ? "backward" : "none",
      );
      expect(area.scrollTop).toBe(1464);
      expect(area.focus).not.toHaveBeenCalled();
      leave();
    },
  );

  it.each([
    "click",
    "moved",
    "replaced",
    "cancelled",
    "blur",
    "unmounted",
    "other control",
  ])("does not replay a keyboard selection after %s", (mode) => {
    const { area, doc, key, leave, emit } = tab();
    if (mode === "click") emit(doc, "pointerdown");
    if (mode === "moved") area.selectionStart = area.selectionEnd = 2;
    if (mode === "replaced") write(a, area.value);
    if (mode === "cancelled") key.defaultPrevented = true;
    if (mode === "blur") emit(area, "blur");
    if (mode === "unmounted") leave();
    if (mode === "other control") doc.activeElement = {};
    vi.runOnlyPendingTimers();
    expect(area.setSelectionRange).not.toHaveBeenCalled();
    expect(area.scrollTop).toBe(0);
    if (mode !== "unmounted") leave();
  });
});
