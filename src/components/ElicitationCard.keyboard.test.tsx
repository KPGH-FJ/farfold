import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { PendingElicitation } from "../runtime/session_types";
import { ElicitationCard } from "./ElicitationCard";
import { UrlElicitationCard } from "./UrlElicitationCard";

type Key = {
  key: string;
  currentTarget: object;
  preventDefault: () => void;
};
type Props = {
  children?: ReactNode;
  disabled?: boolean;
  onKeyDown?: (event: Key) => void;
  onKeyUp?: (event: Key) => void;
  onClick?: () => void;
  onChange?: (event: { target: { value: string } }) => void;
};

function card(mode: "form" | "url") {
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
  };
  const onRespond = vi.fn();
  const onChange = vi.fn();
  const buttons: Props[] = [];
  const fields: Props[] = [];
  function visit(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (!isValidElement<Props>(child)) return;
      if (child.type === "button") buttons.push(child.props);
      if (child.type === "input") fields.push(child.props);
      if (typeof child.type === "function") {
        // The form renders its text input through the private Field component.
        const render = child.type as (props: Props) => ReactNode;
        visit(render(child.props));
      } else visit(child.props.children);
    });
  }
  function Capture() {
    const props = { request, onRespond, onChange };
    visit(mode === "url" ? UrlElicitationCard(props) : ElicitationCard(props));
    return null;
  }
  renderToStaticMarkup(<Capture />);
  expect(buttons).toHaveLength(3);
  return { buttons, fields, onChange, onRespond };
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
