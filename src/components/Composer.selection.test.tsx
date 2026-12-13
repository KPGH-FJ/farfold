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
  effects.length = 0;
  composerDrafts.clear(a);
  composerDrafts.clear(b);
});

function mount(key: string) {
  const area = {
    value: "",
    selectionStart: 0,
    selectionEnd: 0,
    selectionDirection: "none",
    setSelectionRange: vi.fn(),
    focus: vi.fn(),
  };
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
  return { area, leave: () => cleanup.forEach((fn) => fn?.()) };
}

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
