import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { PendingElicitation } from "../runtime/session_types";
import { ElicitationCard } from "./ElicitationCard";
import { UrlElicitationCard } from "./UrlElicitationCard";
import { permissionShortcut } from "../runtime/permission_shortcuts";

type Key = {
  key: string;
  repeat?: boolean;
  currentTarget: object;
  target?: object;
  preventDefault: () => void;
};
type Props = {
  children?: ReactNode;
  className?: string;
  tabIndex?: number;
  disabled?: boolean;
  onKeyDown?: (event: Key) => void;
  onKeyUp?: (event: Key) => void;
  onClick?: () => void;
  onInput?: (event: {
    currentTarget: { value: string; validity: { badInput: boolean } };
  }) => void;
  onChange?: (event: { target: { value: string } }) => void;
};

function card(
  mode: "form" | "url",
  overrides: Partial<PendingElicitation> = {},
) {
  const request: PendingElicitation = {
    mode,
    requestId: "question",
    message: "Review",
    status: "pending",
    error: null,
    toolCallId: null,
    url: mode === "url" ? "https://example.test/review" : undefined,
    schema:
      mode === "form" ? { properties: { note: { type: "string" } } } : null,
    values: { note: "answer" },
    ...overrides,
  };
  const onRespond = vi.fn();
  const onChange = vi.fn();
  const buttons: Props[] = [];
  const groups: Props[] = [];
  const fieldButtons: Props[] = [];
  const fields: Props[] = [];
  function visit(node: ReactNode, inField = false) {
    Children.forEach(node, (child) => {
      if (!isValidElement<Props>(child)) return;
      if (child.props.className === "ap-actions") groups.push(child.props);
      if (child.type === "button")
        (inField ? fieldButtons : buttons).push(child.props);
      if (child.type === "input" || child.type === "select")
        fields.push(child.props);
      if (typeof child.type === "function") {
        // The form renders its text input through the private Field component.
        const render = child.type as (props: Props) => ReactNode;
        visit(render(child.props), true);
      } else visit(child.props.children, inField);
    });
  }
  function Capture() {
    const props = { request, onRespond, onChange };
    visit(mode === "url" ? UrlElicitationCard(props) : ElicitationCard(props));
    return null;
  }
  renderToStaticMarkup(<Capture />);
  expect(buttons).toHaveLength(3);
  return {
    buttons,
    clear: fieldButtons[0],
    actions: groups[0],
    fields,
    onChange,
    onRespond,
  };
}

for (const mode of ["form", "url"] as const) {
  it.each(["accept", "decline", "cancel"])(
    `checks the visible ${mode} %s label at both keydown and keyup`,
    (action) => {
      const { buttons, onRespond } = card(mode);
      const button = buttons[["accept", "decline", "cancel"].indexOf(action)];
      expect(button.disabled).toBeFalsy();
      const first = Children.toArray(button.children)[0];
      let clip = 24;
      const face = {};
      const label = {
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: 80,
          height: 20,
        }),
        contains: (node: unknown) => node === face,
        ownerDocument: {
          elementFromPoint: (_: number, y: number) => (y < clip ? face : null),
        },
      };
      const currentTarget = {
        querySelector: (selector: string) =>
          selector === "span:first-child" &&
          isValidElement(first) &&
          first.type === "span"
            ? label
            : null,
      };
      for (const key of ["Enter", " "]) {
        const e = { key, currentTarget, preventDefault: vi.fn() };
        clip = 24;
        button.onKeyDown?.(e);
        button.onKeyUp?.(e);
        button.onKeyDown?.(e);
        expect(e.preventDefault).not.toHaveBeenCalled();
        // Validation can transfer focus to this button while a key is held.
        const held = { ...e, repeat: true, preventDefault: vi.fn() };
        button.onKeyDown?.(held);
        expect(held.preventDefault).toHaveBeenCalledOnce();
        button.onKeyDown?.({ ...held, key: "Tab" });
        expect(held.preventDefault).toHaveBeenCalledOnce();
        button.onKeyDown?.({ ...e, repeat: false });
        expect(e.preventDefault).not.toHaveBeenCalled();
        // Scrolling between press and release leaves only the top of the label.
        clip = 12;
        button.onKeyUp?.(e);
        expect(e.preventDefault).toHaveBeenCalledTimes(1);
        clip = 0;
        button.onKeyDown?.(e);
        button.onKeyUp?.(e);
        button.onKeyDown?.({ ...e, key: "Tab" });
        button.onKeyUp?.({ ...e, key: "Tab" });
        expect(e.preventDefault).toHaveBeenCalledTimes(3);
      }
      expect(onRespond).not.toHaveBeenCalled();
      clip = 24;
      button.onClick?.();
      expect(onRespond).toHaveBeenCalledOnce();
      expect(onRespond.mock.calls[0][0]).toBe(action);
    },
  );
}

it("leaves text entry and navigation in the form field alone", () => {
  const { fields, onChange, onRespond } = card("form");
  expect(fields).toHaveLength(1);
  const [field] = fields;
  for (const key of ["Enter", " ", "Tab"]) {
    const e = {
      key,
      currentTarget: { querySelector: () => null },
      preventDefault: vi.fn(),
    };
    field.onKeyDown?.(e);
    field.onKeyUp?.(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
  }
  field.onChange?.({ target: { value: "a b" } });
  expect(onChange).toHaveBeenCalledWith("note", "a b");
  expect(onRespond).not.toHaveBeenCalled();
});

function answer(
  property: Record<string, unknown>,
  note: unknown,
  required = true,
) {
  return card("form", {
    schema: {
      type: "object",
      properties: { note: property },
      required: required ? ["note"] : [],
    },
    values: { note },
  });
}

const count = { type: "integer", minimum: 1, maximum: 8 };
const ratio = { type: "number", minimum: 0.25, maximum: 2.5 };
const word = { type: "string", minLength: 2, maxLength: 4 };
const regions = {
  type: "array",
  items: {
    anyOf: ["a", "b", "c"].map((value) => ({ const: value, title: value })),
  },
  minItems: 2,
  maxItems: 2,
};
const between = { type: "integer", minimum: 0.5, maximum: 2.5 };
const choice = {
  type: "string",
  oneOf: [
    { const: "", title: "Default" },
    { const: "a", title: "East" },
  ],
};

it.each([
  [count, 1.5],
  [between, 0],
  [between, 1.5],
  [between, 3],
  [{ type: "string", minLength: 0.5 }, "a"],
  [{ ...regions, maxItems: 2.5 }, ["a", "b"]],
  [count, 0],
  [count, 9],
  [{ type: "integer" }, "9007199254740993"],
  [count, "1.00000000000000001"],
  [{ type: "number" }, "9007199254740993"],
  [{ type: "number" }, "1e-999"],
  [{ type: "number" }, null],
  [ratio, 0.1],
  [ratio, 3],
  [word, "🌻"],
  [word, "hello"],
  [regions, ["a"]],
  [regions, ["a", "b", "c"]],
  [choice, "unknown"],
  [regions, ["a", "unknown"]],
  [regions, ["a", "a"]],
  [{ type: "_future" }, "guess"],
  [{ type: "array", items: { type: "_future" } }, "guess"],
  [{ type: "string", enum: [] }, "guess"],
] as const)(
  "guards submit for %j with %j even when optional",
  (schema, value) => {
    for (const required of [true, false]) {
      const {
        buttons: [accept, decline, cancel],
        onRespond,
      } = answer(schema, value, required);
      expect(accept.disabled).toBe(true);
      accept.onClick?.();
      expect(onRespond).not.toHaveBeenCalled();
      expect(decline.disabled || cancel.disabled).toBe(false);
      decline.onClick?.();
      cancel.onClick?.();
      expect(onRespond.mock.calls).toEqual([
        ["decline", undefined],
        ["cancel", undefined],
      ]);
    }
  },
);

it.each([
  [count, "8", 8],
  [count, "80e-1", 8],
  [ratio, "02.5000", 2.5],
  [{ type: "integer" }, "-0", -0],
  [between, "1", 1],
  [between, 2, 2],
  [{ type: "integer", minimum: -1.5, maximum: -0.5 }, "-1", -1],
  [{ type: "number" }, "1e-7", 1e-7],
  [ratio, "0.25", 0.25],
  [ratio, "2.5", 2.5],
  [word, "🌻🌻", "🌻🌻"],
  [word, "春夏秋冬", "春夏秋冬"],
  [regions, ["b", "a"], ["b", "a"]],
  [choice, "", ""],
  [{ type: "boolean" }, false, false],
] as const)(
  "submits typed values at the bounds of %j",
  (schema, value, expected) => {
    for (const required of [true, false]) {
      const {
        buttons: [accept],
        onRespond,
      } = answer(schema, value, required);
      expect(accept.disabled).toBe(false);
      accept.onClick?.();
      expect(onRespond.mock.calls).toEqual([["accept", { note: expected }]]);
    }
  },
);

it("distinguishes optional blanks, explicit choices and missing requirements", () => {
  for (const [schema, value] of [
    [choice, undefined],
    [count, ""],
    [word, ""],
    [regions, []],
  ] as const) {
    const {
      buttons: [accept],
      onRespond,
    } = answer(schema, value, false);
    accept.onClick?.();
    expect(onRespond.mock.calls).toEqual([["accept", {}]]);
    const blocked = answer(schema, value);
    blocked.buttons[0].onClick?.();
    expect(blocked.onRespond).not.toHaveBeenCalled();
  }
  const { buttons, onRespond } = card("form", {
    schema: { type: "object", properties: {}, required: ["missing"] },
  });
  buttons[0].onClick?.();
  expect(onRespond).not.toHaveBeenCalled();
});
it("keeps the original number while editing, and never offers a text box for an unknown field", () => {
  const { fields, onChange } = answer(count, undefined);
  fields[0].onInput?.({
    currentTarget: { value: "9007199254740993", validity: { badInput: false } },
  });
  expect(onChange).toHaveBeenCalledWith("note", "9007199254740993");
  const unknown = answer({ type: "_future" }, undefined, false);
  expect(unknown.fields).toHaveLength(0);
  expect(unknown.buttons[0].disabled).toBe(true);
});

it("keeps an incomplete optional number distinct from a deliberate clear", () => {
  const { fields, onChange } = answer(ratio, undefined, false);
  for (const badInput of [true, false]) {
    fields[0].onInput?.({
      currentTarget: { value: "", validity: { badInput } },
    });
  }
  const incomplete = answer(ratio, null, false);
  incomplete.clear?.onClick?.();
  expect(incomplete.onChange).toHaveBeenCalledWith("note", "");
  expect(incomplete.onRespond).not.toHaveBeenCalled();
  expect(onChange.mock.calls).toEqual([
    ["note", null],
    ["note", ""],
  ]);
});

it("lets users omit an optional choice again without submitting the empty choice", () => {
  const [select] = answer(choice, "a", false).fields;
  const placeholder = Children.toArray(select.children)[0];
  expect(
    isValidElement<Props>(placeholder) && !placeholder.props.disabled,
  ).toBe(true);
  const [required] = answer(choice, "a", true).fields;
  const blank = Children.toArray(required.children)[0];
  expect(isValidElement<Props>(blank) && blank.props.disabled).toBe(true);
});
it("keeps an ordinary answer whose field name is inherited from Object", () => {
  const name = "__proto__";
  const { buttons, onRespond } = card("form", {
    schema: { properties: { [name]: { type: "string" } }, required: [name] },
    values: { [name]: "My answer" },
  });
  buttons[0].onClick?.();
  const content = onRespond.mock.calls[0][1];
  expect(Object.hasOwn(content, name)).toBe(true);
  expect(content[name]).toBe("My answer");
});

it.each([
  ["date", "2025-02-29", "2024-02-29"],
  ["date-time", "2024-02-29T25:61:00Z", "2024-02-29T12:34:56.001+08:00"],
  ["email", "sample@@example.invalid", "sample+label@example.invalid"],
  ["email", "a@[192.0.2.256]", "a@[192.0.2.1]"],
  ["email", "a@[127.1]", "a@[001.002.003.004]"],
  ["email", "a@[IPv6:1::2::3]", "a@[IPv6:2001:db8::1]"],
  ["email", "a@[::1]", "a@[ipv6:::1]"],
  ["email", "a@[IPv6:::1]:80", "a@[IPv6:::ffff:192.0.2.1]"],
  ["email", "a@[IPv6:2001:db8::1/path]", '"a b"@[IPv6:::]'],
  ["uri", "relative text", "urn:example:hello"],
  ["uri", "https://example.invalid/a|b", "https://example.invalid/a%7Cb"],
  ["uri", "https://example.invalid/a{b}", "https://example.invalid/a%7Bb%7D"],
  ["uri", "https://example.invalid/a#b#c", "https://[2001:db8::1]/a#b%23c"],
  ["date-time", "20230229T123456Z", "20240229T123456Z"],
  ["date-time", "20240229T123460+0800", "20240229T123456+0800"],
])(
  "keeps %s validation scoped to the supplied string",
  (format, invalid, valid) => {
    const rule = { type: "string", format };
    for (const required of [true, false]) {
      const bad = answer(rule, invalid, required);
      bad.buttons[0].onClick?.();
      expect(bad.onRespond).not.toHaveBeenCalled();
      expect(bad.buttons[0].disabled).toBe(true);
      const ok = answer(rule, valid, required);
      ok.buttons[0].onClick?.();
      expect(ok.onRespond.mock.calls).toEqual([["accept", { note: valid }]]);
    }
    const blank = answer(rule, "", false);
    blank.buttons[0].onClick?.();
    expect(blank.onRespond.mock.calls).toEqual([["accept", {}]]);
  },
);

it("requires a completed pattern check on this answer, without blocking decline or cancel", () => {
  const rule = { type: "string", pattern: "^[0-9]{4}$" };
  for (const value of ["12x4", "0123"]) {
    const pending = answer(rule, value);
    expect(pending.buttons.map((b) => b.disabled)).toEqual([
      true,
      false,
      false,
    ]);
    for (const button of pending.buttons) button.onClick?.();
    expect(pending.onRespond.mock.calls).toEqual([
      ["decline", undefined],
      ["cancel", undefined],
    ]);
  }
  const blank = answer(rule, "", false);
  blank.buttons[0].onClick?.();
  expect(blank.onRespond.mock.calls).toEqual([["accept", {}]]);
});

it.each([
  ["date", "2024-04-31", "2024-01-01"],
  ["date-time", "2024-10-01T12:00:00+08:60", "2024-10-01T12:00:00Z"],
  ["email", "name[box]@example.invalid", "name@example.invalid"],
  ["uri", "https://example.invalid/100%", "mailto:sample@example.invalid"],
  ["uri", "urn:example:bad^value", "urn:example:valid%5Evalue"],
  ["email", "a@[IPv6:]", "a@[IPv6:2001:db8::1]"],
  ["date-time", "20240229T246000Z", "20240229T123456.123Z"],
])(
  "checks %s on titled choices without modifying the protocol value",
  (format, bad, good) => {
    const rule = {
      type: "string",
      format,
      oneOf: [
        { const: bad, title: "First" },
        { const: good, title: "Second" },
      ],
    };
    expect(answer(rule, bad).buttons[0].disabled).toBe(true);
    const valid = answer(rule, good);
    valid.buttons[0].onClick?.();
    expect(valid.onRespond.mock.calls).toEqual([["accept", { note: good }]]);
  },
);

it("checks addresses without relying on a recent URL constructor method", () => {
  const original = Object.getOwnPropertyDescriptor(URL, "canParse");
  Object.defineProperty(URL, "canParse", {
    configurable: true,
    value: undefined,
  });
  try {
    const rule = { type: "string", format: "uri" };
    expect(
      answer(rule, "https://example.invalid/<x>").buttons[0].disabled,
    ).toBe(true);
    expect(
      answer(rule, "https://example.invalid/%3Cx%3E").buttons[0].disabled,
    ).toBe(false);
    expect(answer(rule, "/relative").buttons[0].disabled).toBe(true);
  } finally {
    if (original) Object.defineProperty(URL, "canParse", original);
    else Reflect.deleteProperty(URL, "canParse");
  }
});

it("preserves a quoted email local part while rejecting an unmatched quote", () => {
  const rule = { type: "string", format: "email" };
  const text = '"a b"@example.invalid';
  const v = answer(rule, text);
  v.buttons[0].onClick?.();
  expect(v.onRespond.mock.calls).toEqual([["accept", { note: text }]]);
  expect(answer(rule, text.slice(1)).buttons[0].disabled).toBe(true);
});

it("holds the tab stop while checking the last field without enabling submission", () => {
  const rule = { type: "string", pattern: "^[0-9]{4}$" };
  const pending = answer(rule, "0123");
  expect(pending.buttons[0].disabled).toBe(true);
  expect(pending.actions.tabIndex).toBe(0);
  const currentTarget = {};
  for (const key of ["Enter", " "]) {
    const event = {
      key,
      currentTarget,
      target: currentTarget,
      preventDefault: vi.fn(),
    };
    pending.actions.onKeyDown?.(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    pending.actions.onKeyDown?.({ ...event, target: {} });
    pending.actions.onKeyDown?.({ ...event, key: "Tab" });
    expect(event.preventDefault).toHaveBeenCalledOnce();
  }
  expect(pending.onRespond).not.toHaveBeenCalled();
  expect(answer(rule, undefined).actions.tabIndex).not.toBe(0);
  expect(answer({ type: "string" }, "ok").actions.tabIndex).not.toBe(0);
});

it("keeps a predictable tab stop when an entered answer already shows an error", () => {
  const rule = { type: "string", format: "email" };
  const bad = answer(rule, "sample@@example.invalid");
  expect(bad.buttons.map((b) => b.disabled)).toEqual([true, false, false]);
  expect(bad.actions.tabIndex).toBe(0);
  for (const v of [undefined, "sample@example.invalid"]) {
    expect(answer(rule, v).actions.tabIndex).not.toBe(0);
  }
  for (const guard of [
    { status: "uncertain" as const },
    { status: "submitting" as const },
  ]) {
    const blocked = card("form", {
      ...guard,
      schema: { properties: { note: rule } },
      values: { note: "invalid" },
    });
    expect(blocked.actions.tabIndex).not.toBe(0);
    expect(blocked.buttons.map((b) => b.disabled)).toEqual([true, true, true]);
  }
});

it.each([
  {},
  { type: "object" },
  { type: "object", required: null, _meta: { optional: true } },
  { type: "object", properties: {}, additionalProperties: false },
  { type: "object", title: "Confirm", description: "Proceed?", required: [] },
  { type: "object", properties: {} },
])(
  "accepts a field-free confirmation only on explicit submission: %j",
  (schema) => {
    const { buttons, onRespond } = card("form", { schema, values: {} });
    expect(onRespond).not.toHaveBeenCalled();
    expect(buttons[0].disabled).toBe(false);
    buttons[0].onClick?.();
    expect(onRespond.mock.calls).toEqual([["accept", {}]]);
  },
);

it.each([
  null,
  { type: "array" },
  { properties: null },
  { properties: [] },
  { properties: 42 },
  { type: "object", required: ["missing"] },
  { type: "object", oneOf: [{ properties: { name: { type: "string" } } }] },
  { type: "object", properties: {}, oneOf: [{ required: ["note"] }] },
  { properties: {}, anyOf: [{ required: ["note"] }] },
  { properties: { note: { type: "string" } }, allOf: [{ required: ["id"] }] },
  { properties: {}, minProperties: 1 },
])(
  "does not treat invalid or unrepresented form fields as a confirmation: %j",
  (schema) => {
    const { buttons, onRespond } = card("form", { schema, values: {} });
    expect(buttons.map((b) => b.disabled)).toEqual([true, false, false]);
    buttons[0].onClick?.();
    expect(onRespond).not.toHaveBeenCalled();
  },
);

it("keeps titled anyOf choices constrained, including the empty choice", () => {
  const rule = { type: "string", anyOf: choice.oneOf };
  const unknown = answer(rule, "not-listed");
  unknown.buttons[0].onClick?.();
  expect(unknown.onRespond).not.toHaveBeenCalled();
  const valid = answer(rule, "a");
  valid.fields[0].onChange?.({ target: { value: "0" } });
  expect(valid.onChange).toHaveBeenCalledWith("note", "");
  const empty = answer(rule, "");
  empty.buttons[0].onClick?.();
  expect(empty.onRespond.mock.calls).toEqual([["accept", { note: "" }]]);
});

it("requires a supported choice list in multi-select items", () => {
  const invalid = answer({ type: "array", items: { oneOf: choice.oneOf } }, [
    "a",
  ]);
  invalid.buttons[0].onClick?.();
  expect(invalid.onRespond).not.toHaveBeenCalled();
  const valid = answer(
    {
      type: "array",
      items: { type: "string", enum: ["a", "b"], _meta: {} },
      uniqueItems: true,
    },
    ["a"],
  );
  valid.buttons[0].onClick?.();
  expect(valid.onRespond.mock.calls).toEqual([["accept", { note: ["a"] }]]);
});

it.each([
  { type: "string", anyOf: [{ type: "string", pattern: "^a" }] },
  { type: "string", anyOf: ["a"] },
  { type: "string", oneOf: [{ const: "a", pattern: "^b" }] },
  { type: "string", allOf: [{ minLength: 20 }] },
  { type: "string", enum: ["a"], oneOf: [{ const: "b" }] },
  { type: "integer", oneOf: [{ const: 3 }] },
  { type: "integer", minimum: "2" },
  { type: "string", maxLength: "0" },
  { type: "string", pattern: 123 },
])("does not discard unrepresented constraints on %j", (schema) => {
  const invalid = answer(schema, schema.type === "integer" ? "1" : "a");
  invalid.buttons[0].onClick?.();
  expect(invalid.onRespond).not.toHaveBeenCalled();
  expect(invalid.buttons[0].disabled).toBe(true);
});

it("accepts empty optional constraints and opaque metadata", () => {
  const rule = {
    type: "string",
    minLength: null,
    pattern: null,
    enum: null,
    oneOf: null,
    _meta: { required: ["ignored"] },
  };
  const valid = answer(rule, "answer");
  valid.buttons[0].onClick?.();
  expect(valid.onRespond.mock.calls).toEqual([["accept", { note: "answer" }]]);
});

it.each([
  [word, ""],
  [count, ""],
  [regions, []],
] as const)(
  "holds the action focus after clearing a required %j",
  (rule, cleared) => {
    const blank = answer(rule, cleared);
    expect(blank.buttons[0].disabled).toBe(true);
    expect(blank.actions.tabIndex).toBe(0);
    expect(answer(rule, undefined).actions.tabIndex).not.toBe(0);
    expect(answer(rule, cleared, false).buttons[0].disabled).toBe(false);
  },
);

it.each([
  ["MacIntel", { metaKey: true }],
  ["Win32", { ctrlKey: true }],
] as const)(
  "keeps a focused validation group from rejecting a separate approval on %s",
  (platform, modifier) => {
    const bad = answer({ type: "string", format: "email" }, "a@@b");
    const group = {};
    const event = {
      key: "Backspace",
      ...modifier,
      target: group,
      currentTarget: group,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    const shortcut = () =>
      permissionShortcut(
        event as unknown as KeyboardEvent,
        true,
        [{ optionId: "reject", kind: "reject_once", name: "Reject" }],
        platform,
      );
    expect(shortcut()?.optionId).toBe("reject");
    bad.actions.onKeyDown?.(event);
    expect(shortcut()).toBeNull();
    expect(bad.onRespond).not.toHaveBeenCalled();
  },
);

it("uses the titled options allowed by both representations", () => {
  for (const values of [
    ["a", ""],
    ["b", "a"],
  ]) {
    const rule = { ...choice, enum: values };
    const selected = answer(rule, "a");
    expect(selected.buttons[0].disabled).toBe(false);
    selected.buttons[0].onClick?.();
    expect(selected.onRespond).toHaveBeenCalledWith("accept", { note: "a" });
    expect(answer(rule, "b").buttons[0].disabled).toBe(true);
    expect(answer(rule, "").buttons[0].disabled).toBe(!values.includes(""));
  }
});

it.each([{ type: "string", allOf: [{ minLength: 2 }] }, { type: "string" }])(
  "keeps the action stop after editing a different field from invalid %j",
  (extra) => {
    const schema = {
      type: "object",
      required: ["extra"],
      properties: { extra, note: { type: "string" } },
    };
    const edited = card("form", { schema, values: { note: "ok" } });
    expect(edited.buttons[0].disabled).toBe(true);
    expect(edited.actions.tabIndex).toBe(0);
    expect(edited.onRespond).not.toHaveBeenCalled();
  },
);

it("distinguishes clearing an optional select from a fresh incomplete form", () => {
  const schema = {
    type: "object",
    required: ["extra"],
    properties: { extra: { type: "string" }, note: choice },
  };
  expect(card("form", { schema, values: {} }).actions.tabIndex).toBe(-1);
  const cleared = card("form", { schema, values: { note: undefined } });
  expect(cleared.actions.tabIndex).toBe(0);
  expect(cleared.buttons[0].disabled).toBe(true);
});
