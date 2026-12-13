import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { STRINGS } from "../runtime/strings";

vi.mock("../runtime/browser_surface", () => ({
  useBrowserSurfaceBarrier: (open: boolean) => open,
}));
const h = vi.hoisted(() => ({
  slots: [] as { value?: unknown; deps?: unknown[]; cleanup?: () => void }[],
  cursor: 0,
  nextId: 0,
  effects: [] as (() => void)[],
  scope: null as {
    host: HTMLElement;
    register: (panel: HTMLElement) => () => void;
  } | null,
}));
vi.mock("react", async (original) => {
  const effect = (run: () => void | (() => void), deps: unknown[]) => {
    const slot = (h.slots[h.cursor++] ??= {});
    if (
      !slot.deps ||
      deps.some((value, i) => !Object.is(value, slot.deps?.[i]))
    ) {
      h.effects.push(() => {
        slot.cleanup?.();
        slot.cleanup = run() || undefined;
      });
      slot.deps = deps;
    }
  };
  return {
    ...(await original<typeof import("react")>()),
    useState: (initial: unknown) => {
      const slot = (h.slots[h.cursor++] ??= { value: initial });
      return [
        slot.value,
        (value: unknown) => {
          slot.value =
            typeof value === "function"
              ? (value as (previous: unknown) => unknown)(slot.value)
              : value;
        },
      ];
    },
    useRef: (initial: unknown) =>
      (h.slots[h.cursor++] ??= { value: { current: initial } }).value,
    useId: () =>
      (h.slots[h.cursor++] ??= { value: `picker-${++h.nextId}` }).value,
    useMemo: (read: () => unknown) => read(),
    useContext: () => h.scope,
    useEffect: effect,
    useLayoutEffect: effect,
  };
});
vi.mock("react-dom", async (original) => ({
  ...(await original<typeof import("react-dom")>()),
  createPortal: (node: ReactNode) => node,
}));

import { ModelPicker } from "./ModelPicker";

type Element = ReactElement<Record<string, unknown>>;
const elements = (node: ReactNode): Element[] => {
  const result: Element[] = [];
  Children.forEach(node, (child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return;
    result.push(child, ...elements(child.props.children as ReactNode));
  });
  return result;
};
let active: Host | null;
class Host {
  children: Host[] = [];
  scrollHeight = 240;
  focus = vi.fn(() => {
    active = this;
  });
  scrollIntoView = vi.fn();
  contains(node: unknown): boolean {
    return node === this || this.children.some((child) => child.contains(node));
  }
  getBoundingClientRect() {
    return { top: 200, bottom: 240, left: 20, width: 300, height: 240 };
  }
  querySelector = vi.fn(
    (_selector: string): Host | null => this.children[0] ?? null,
  );
}
const listeners = new Map<string, Set<(event: unknown) => void>>();
const frames = new Map<number, ReturnType<typeof setTimeout>>();
let nextFrame = 0;
function mount<P>(component: (props: P) => ReactNode, props: P) {
  const slots: typeof h.slots = [];
  const hosts = new Map<string, Host>();
  const host = (name: string) => {
    if (!hosts.has(name)) hosts.set(name, new Host());
    return hosts.get(name)!;
  };
  const render = () => {
    h.slots = slots;
    h.cursor = 0;
    const tree = elements(component(props));
    for (const node of tree) {
      if (node.props.ref)
        (node.props.ref as { current: Host }).current = host(
          String(node.props.className),
        );
    }
    host("mp").children = h.scope
      ? [host("mp-btn")]
      : [host("mp-btn"), host("mp-search"), host("mp-list")];
    const menu = tree.find((node) =>
      String(node.props.className ?? "").startsWith("mp-panel"),
    );
    if (menu)
      host(String(menu.props.className)).children = [
        host("mp-search"),
        host("mp-list"),
      ];
    host("mp-list").children = [host("option")];
    for (const run of h.effects.splice(0)) run();
    return tree;
  };
  return {
    props,
    render,
    host,
    unmount: () => {
      for (const slot of slots) slot.cleanup?.();
    },
  };
}
const call = (node: Element, name: string, event?: unknown) =>
  (node.props[name] as (event?: unknown) => void)(event);
function keyboard(key: string, composing = false, keyCode = 0) {
  return {
    key,
    isComposing: composing,
    nativeEvent: { isComposing: composing, keyCode },
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
  };
}
const button = (tree: Element[]) =>
  tree.find((node) => node.props.className === "mp-btn")!;
const search = (tree: Element[]) =>
  tree.find((node) => node.props.className === "mp-search")!;
const options = (tree: Element[]) =>
  tree.filter((node) =>
    String(node.props.className ?? "")
      .split(" ")
      .includes("mp-opt"),
  );
function picker() {
  const props: ComponentProps<typeof ModelPicker> = {
    option: {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: "second",
      options: [
        { value: "first", name: "First", group: "Provider one" },
        { value: "second", name: "Second", group: "Provider two" },
        { value: "third", name: "Third", group: "Provider two" },
      ],
    },
    disabled: false,
    onPick: vi.fn(),
  };
  const view = mount(ModelPicker, props);
  call(button(view.render()), "onClick");
  view.render();
  return view;
}
beforeEach(() => {
  active = null;
  h.scope = null;
  listeners.clear();
  h.effects.length = 0;
  // Preserve asynchronous, cancellable frames in this minimal browser host.
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = ++nextFrame;
    frames.set(
      id,
      setTimeout(() => {
        frames.delete(id);
        callback(performance.now());
      }, 16),
    );
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    const timer = frames.get(id);
    if (timer !== undefined) clearTimeout(timer);
    frames.delete(id);
  });
  vi.stubGlobal("document", { body: new Host() });
  vi.stubGlobal("window", {
    innerWidth: 1000,
    innerHeight: 800,
    addEventListener: (name: string, callback: (event: unknown) => void) => {
      const all = listeners.get(name) ?? new Set();
      all.add(callback);
      listeners.set(name, all);
    },
    removeEventListener: (name: string, callback: (event: unknown) => void) =>
      listeners.get(name)?.delete(callback),
  });
});
afterEach(() => {
  for (const timer of frames.values()) clearTimeout(timer);
  frames.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([
  { currentValue: "reported-model", label: "reported-model" },
  { currentValue: null, label: STRINGS.switcher.defaultModel },
])("shows $label without offering a choice", ({ currentValue, label }) => {
  const onPick = vi.fn();
  const view = mount(ModelPicker, {
    option:
      currentValue === null
        ? null
        : {
            id: "model",
            name: "Model",
            category: "model",
            type: "select",
            currentValue,
            options: [],
          },
    onPick,
  });

  const tree = view.render();
  expect(tree.map((node) => node.type)).toEqual(["span"]);
  expect(tree[0]?.props.children).toBe(label);
  expect(onPick).not.toHaveBeenCalled();
});

it("names the searchable list, exposes the committed choice and keeps focus separate from selection", () => {
  const view = picker(),
    tree = view.render();
  const input = search(tree),
    list = tree.find((node) => node.props.role === "listbox");
  expect(input.props["aria-label"]).toBe(STRINGS.switcher.modelSearch);
  expect(input.props.role).toBe("combobox");
  expect(input.props["aria-controls"]).toBe(list?.props.id);
  expect(button(tree).props["aria-expanded"]).toBe(true);
  expect(
    options(tree).map((node) => [node.props.role, node.props["aria-selected"]]),
  ).toEqual([
    ["option", false],
    ["option", true],
    ["option", false],
  ]);
  expect(input.props["aria-activedescendant"]).toBe(options(tree)[0].props.id);
  expect(active).toBe(view.host("mp-search"));
  expect(view.props.onPick).not.toHaveBeenCalled();
  call(button(tree), "onClick");
  const closed = view.render();
  expect(button(closed).props["aria-expanded"]).toBe(false);
  expect(button(closed).props["aria-label"]).toBe("Model: Second");
  view.props.label = "Common title";
  expect(button(view.render()).props["aria-label"]).toBe(
    "Common title: Second",
  );
  call(button(view.render()), "onClick");
  expect(
    view.render().find((node) => node.props.role === "listbox")?.props[
      "aria-label"
    ],
  ).toBe("Common title");
  expect(view.props.option?.name).toBe("Model");
  const another = picker();
  expect(search(another.render()).props["aria-controls"]).not.toBe(
    input.props["aria-controls"],
  );
});

it("moves the active option with arrows and commits only the actual Enter choice", () => {
  const view = picker();
  for (const key of ["ArrowDown", "ArrowDown", "ArrowUp"]) {
    const event = keyboard(key);
    call(search(view.render()), "onKeyDown", event);
    expect(event.defaultPrevented).toBe(true);
  }
  const tree = view.render();
  expect(search(tree).props["aria-activedescendant"]).toBe(
    options(tree)[1].props.id,
  );
  expect(active).toBe(view.host("mp-search"));
  expect(view.props.onPick).not.toHaveBeenCalled();
  call(search(tree), "onKeyDown", keyboard("Enter"));
  expect(view.props.onPick).toHaveBeenCalledExactlyOnceWith("second");
  expect(view.render().some((node) => node.props.role === "listbox")).toBe(
    false,
  );
  expect(active).toBe(view.host("mp-btn"));
});

it("filters to real options and never commits an empty search result", () => {
  const view = picker();
  call(search(view.render()), "onChange", { target: { value: "third" } });
  call(options(view.render())[0], "onClick");
  expect(view.props.onPick).toHaveBeenCalledExactlyOnceWith("third");
  call(button(view.render()), "onClick");
  call(search(view.render()), "onChange", { target: { value: "missing" } });
  const tree = view.render();
  expect(options(tree)).toHaveLength(0);
  expect(search(tree).props["aria-activedescendant"]).toBeUndefined();
  call(search(tree), "onKeyDown", keyboard("ArrowDown"));
  call(search(view.render()), "onKeyDown", keyboard("Enter"));
  expect(view.props.onPick).toHaveBeenCalledTimes(1);
});

it("uses one displayed and keyboard action for repeated values while preserving source descriptions", () => {
  const view = picker();
  view.props.option = {
    ...view.props.option!,
    currentValue: "auto",
    options: [
      {
        value: "auto",
        name: "Auto",
        group: "First",
        description: "First detail",
      },
      {
        value: "auto",
        name: "Automatic",
        group: "Second",
        description: "Second detail",
      },
      { value: "auto", name: "Auto", group: "Third" },
      { value: "other", name: "Other" },
    ],
  };
  const original = JSON.stringify(view.props.option);
  let tree = view.render();
  expect(options(tree)).toHaveLength(2);
  expect(
    options(tree).filter((node) => node.props["aria-selected"]),
  ).toHaveLength(1);
  const text = (node: ReactNode): string =>
    Children.toArray(node)
      .map((child) =>
        isValidElement<{ children?: ReactNode }>(child)
          ? text(child.props.children)
          : String(child),
      )
      .join("");
  const visible = text(options(tree)[0].props.children as ReactNode);
  for (const label of [
    "Auto",
    "Automatic",
    "First",
    "Second",
    "Third",
    "First detail",
    "Second detail",
  ])
    expect(visible).toContain(label);
  call(search(tree), "onChange", { target: { value: "Second detail" } });
  tree = view.render();
  expect(options(tree)).toHaveLength(1);
  call(search(tree), "onKeyDown", keyboard("Enter"));
  expect(view.props.onPick).toHaveBeenCalledExactlyOnceWith("auto");
  expect(JSON.stringify(view.props.option)).toBe(original);
});

it("keeps same-name different model values distinguishable and never selects an unknown value", () => {
  const view = picker();
  view.props.option = {
    ...view.props.option!,
    currentValue: "unknown",
    options: [
      { value: "auto-a", name: "Auto" },
      { value: "auto-b", name: "Auto" },
    ],
  };
  const tree = view.render();
  expect(options(tree)).toHaveLength(2);
  expect(
    options(tree).every((node) => node.props["aria-selected"] === false),
  ).toBe(true);
  expect(options(tree)[0].props["aria-label"]).toContain("auto-a");
  expect(options(tree)[1].props["aria-label"]).toContain("auto-b");
  expect(view.props.onPick).not.toHaveBeenCalled();
  call(search(tree), "onKeyDown", keyboard("ArrowDown"));
  call(search(view.render()), "onKeyDown", keyboard("Enter"));
  expect(view.props.onPick).toHaveBeenCalledExactlyOnceWith("auto-b");
});

it("returns focus to the disclosure when a standalone form picker closes on Escape", () => {
  const view = picker(),
    event = keyboard("Escape");
  call(search(view.render()), "onKeyDown", event);
  expect(event.defaultPrevented).toBe(true);
  expect(event.propagationStopped).toBe(true);
  expect(view.render().some((node) => node.props.role === "listbox")).toBe(
    false,
  );
  expect(active).toBe(view.host("mp-btn"));
  expect(view.props.onPick).not.toHaveBeenCalled();
  view.unmount();
});
it("opens a compact embedded list without another trigger or popup", () => {
  const props: ComponentProps<typeof ModelPicker> = {
    inline: true,
    option: {
      name: "Model",
      id: "model",
      type: "select",
      currentValue: "a",
      options: [
        { value: "a", name: "First" },
        { value: "b", name: "Second" },
      ],
    },
    onPick: vi.fn(),
    selectedValue: "b",
  };
  const view = mount(ModelPicker, props),
    tree = view.render();
  expect(button(tree)).toBeUndefined();
  expect(search(tree)).toBeUndefined();
  expect(
    options(tree).map((n) => [
      n.props["data-current"],
      n.props["aria-selected"],
    ]),
  ).toEqual([
    [true, false],
    [false, true],
  ]);
  const composition = keyboard("ArrowDown", false, 229);
  call(options(tree)[0], "onKeyDown", composition);
  expect(composition.defaultPrevented).toBe(false);
  expect(view.host("option").focus).not.toHaveBeenCalled();
  call(options(tree)[0], "onClick");
  expect(props.onPick).toHaveBeenCalledExactlyOnceWith("a");
  view.unmount();
});
it("uses a theme focus ring when arrowing away from the checked inline option", () => {
  const onPick = vi.fn();
  const view = mount(ModelPicker, {
    inline: true,
    option: {
      name: "Reasoning",
      id: "reasoning",
      type: "select",
      currentValue: "default",
      options: [
        { value: "default", name: "Default" },
        { value: "medium", name: "Medium" },
      ],
    },
    onPick,
  });
  call(options(view.render())[0], "onKeyDown", keyboard("ArrowDown"));
  expect(
    options(view.render()).map((n) => [
      n.props.tabIndex,
      n.props["aria-selected"],
    ]),
  ).toEqual([
    [-1, true],
    [0, false],
  ]);
  expect(onPick).not.toHaveBeenCalled();
  view.unmount();

  const pickerCss = readFileSync("src/conversation-settings.css", "utf8");
  const rule = pickerCss.match(
    /\.mp-in-flow \.mp-opt:focus-visible\s*\{([^}]*)\}/,
  )?.[1];
  const color = rule?.match(/outline:\s*2px solid var\((--[\w-]+)\)/)?.[1];
  expect(color).toBeDefined();
  const css = readFileSync("src/styles.css", "utf8");
  for (const theme of [":root", ':root[data-theme="dark"]']) {
    const tokens = css.split(`${theme} {`)[1]?.split("}")[0];
    expect(tokens).toContain(`${color}:`);
  }
});
it("blocks both pointer and keyboard selection when the open picker becomes busy", () => {
  const view = picker();
  view.props.disabled = true;
  const tree = view.render();
  expect(button(tree).props.disabled).toBe(true);
  call(options(tree)[0], "onClick");
  call(search(tree), "onKeyDown", keyboard("Enter"));
  expect(view.props.onPick).not.toHaveBeenCalled();
  expect(options(tree)[0].props["aria-disabled"]).toBe(true);
});

it.each([
  { composing: true, keyCode: 13 },
  { composing: false, keyCode: 229 },
])(
  "leaves IME confirmation, dismissal and navigation to the search input (%o)",
  ({ composing, keyCode }) => {
    const view = picker();
    const first = search(view.render()).props["aria-activedescendant"];
    for (const key of ["Enter", "Escape", "ArrowDown", "ArrowUp"]) {
      const event = keyboard(key, composing, keyCode);
      call(search(view.render()), "onKeyDown", event);
      expect(event.defaultPrevented).toBe(false);
      expect(view.props.onPick).not.toHaveBeenCalled();
      expect(search(view.render()).props["aria-activedescendant"]).toBe(first);
    }
    call(search(view.render()), "onKeyDown", keyboard("Enter", false, 13));
    expect(view.props.onPick).toHaveBeenCalledExactlyOnceWith("first");
  },
);

it("keeps the open form list in the source panel and preserves selection on internal focus and scroll", () => {
  const view = picker();
  expect(view.host("mp").contains(view.host("mp-search"))).toBe(true);
  for (const name of ["focusin", "mousedown", "scroll"])
    for (const callback of listeners.get(name) ?? [])
      callback({ target: view.host("mp-search") });
  expect(search(view.render())).toBeDefined();
  expect(view.props.onPick).not.toHaveBeenCalled();
  view.unmount();
});
it("dismisses a form list on genuine outside focus without selecting", () => {
  h.scope = { host: document.body, register: () => () => {} };
  const view = picker();
  for (const listener of listeners.get("focusin") ?? [])
    listener({ target: new Host() });
  expect(options(view.render())).toHaveLength(0);
  expect(view.props.onPick).not.toHaveBeenCalled();
  view.unmount();
});
