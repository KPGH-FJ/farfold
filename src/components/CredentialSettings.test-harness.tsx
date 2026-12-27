import { vi } from "vitest";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { CredentialSettings } from "./CredentialSettings";
import { STRINGS } from "../runtime/strings";

const h = vi.hoisted(() => ({
  scope: "",
  cursor: 0,
  slots: new Map<string, unknown[]>(),
  effects: new Map<string, { deps?: unknown[]; cleanup?: () => void }[]>(),
  pending: [] as (() => void)[],
  items: [] as unknown[],
  fetchModels: vi.fn(),
  save: vi.fn(),
  test: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => true),
  Channel: class {},
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useState: (initial: unknown) => {
    const scope = h.scope,
      index = h.cursor++;
    const slots = h.slots.get(scope)!;
    if (!(index in slots))
      slots[index] = typeof initial === "function" ? initial() : initial;
    return [
      slots[index],
      (value: unknown) => {
        slots[index] =
          typeof value === "function" ? value(slots[index]) : value;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const slots = h.slots.get(h.scope)!,
      index = h.cursor++;
    if (!(index in slots)) slots[index] = { current: initial };
    return slots[index];
  },
  useId: () => `${h.scope}-${h.cursor++}`,
  useEffect: (effect: () => (() => void) | void, deps?: unknown[]) => {
    const index = h.cursor++,
      effects = h.effects.get(h.scope)!;
    const previous = effects[index];
    if (
      !previous ||
      !deps ||
      deps.some((item, i) => !Object.is(item, previous.deps?.[i]))
    ) {
      const next = { deps } as typeof previous;
      effects[index] = next;
      h.pending.push(() => {
        previous?.cleanup?.();
        next.cleanup = effect() || undefined;
      });
    }
  },
}));
vi.mock("../runtime/credentials", async (original) => ({
  ...(await original<typeof import("../runtime/credentials")>()),
  listCredentials: vi.fn(async () => h.items),
  fetchApiModels: h.fetchModels,
  saveCredential: h.save,
  testApi: h.test,
  deleteCredential: h.remove,
  getServiceCapabilities: vi.fn(async () => ({
    apiTypes: [],
    validatedApiTypes: [],
    selectionScope: "draft",
    unavailableReason: null,
  })),
}));
const S = STRINGS.credentials;
export type Element = ReactElement<Record<string, unknown>>;
export function elements(tree: ReactNode) {
  const result: Element[] = [];
  const visit = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return;
      result.push(child);
      visit(child.props.children as ReactNode);
    });
  visit(tree);
  return result;
}
export function render(scope: string, fn: () => ReactNode) {
  h.scope = scope;
  h.cursor = 0;
  if (!h.slots.has(scope)) h.slots.set(scope, []);
  if (!h.effects.has(scope)) h.effects.set(scope, []);
  return elements(fn());
}
export function child(scope: string, element: Element) {
  return render(scope, () =>
    (element.type as (props: Record<string, unknown>) => ReactNode)(
      element.props,
    ),
  );
}
export function byComponent(nodes: Element[], name: string) {
  return nodes.find(
    (node) => typeof node.type === "function" && node.type.name === name,
  )!;
}
export function button(nodes: Element[], label: string) {
  return (
    nodes.find(
      (node) =>
        node.type === "button" &&
        elements(node.props.children as ReactNode).length === 0 &&
        node.props.children === label,
    ) ??
    nodes.find(
      (node) =>
        node.type === "button" &&
        Children.toArray(node.props.children as ReactNode).includes(label),
    )!
  );
}
export const flush = () => {
  for (const effect of h.pending.splice(0)) effect();
};
export function field(nodes: Element[], name: string) {
  const label = nodes.find(
    (node) =>
      node.type === "label" &&
      elements(node.props.children as ReactNode).some(
        (item) => item.type === "span" && item.props.children === name,
      ),
  )!;
  return elements(label.props.children as ReactNode).find(
    (node) => node.type === "input" || node.type === "select",
  )!;
}
export const labelInput = (nodes: Element[]) => field(nodes, S.label);
export const click = (node: Element, currentTarget: unknown = {}) =>
  (node.props.onClick as (event: unknown) => void)({ currentTarget });
export const input = (node: Element, value: string) =>
  (node.props.onChange as (event: unknown) => void)({ target: { value } });
export const rootView = (active = true) =>
  render("root", () => CredentialSettings({ cards: [], active }));
export const editorView = () =>
  child("editor", byComponent(rootView(), "Editor"));
export const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

export { h };
