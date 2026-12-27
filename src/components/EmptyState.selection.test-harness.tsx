/** Import this harness before components under test so the module mocks
 *  register first. */
import { NewConversationLocationBar } from "./NewConversationLocationBar";
import { afterEach, beforeEach, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import type { AgentSetupSelection } from "./AgentSetup";
import type { ThreadState } from "../runtime/session_types";
const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as { value?: unknown; deps?: unknown[]; cleanup?: () => void }[],
  effects: [] as (() => void)[],
  selections: new Map<string, AgentSetupSelection>(),
  open: vi.fn(),
  setConfig: vi.fn(),
  discardDraft: vi.fn(),
  hold: vi.fn(),
  credentials: vi.fn(),
  credentialListeners: new Set<() => void>(),
  live: null as ThreadState | null,
  enabled: false,
  canonical: null as string | null,
  chooseDirectory: vi.fn(),
  portalTargets: [] as unknown[],
}));
export { h };
vi.mock("react-dom", () => ({
  createPortal: (children: ReactNode, target: unknown) => {
    h.portalTargets.push(target);
    return children;
  },
}));
vi.mock("../runtime/dialogs", () => ({ chooseDirectory: h.chooseDirectory }));
vi.mock("../runtime/connection_hold", () => ({ useConnectionHold: h.hold }));
function scheduleEffect(effect: () => void | (() => void), deps: unknown[]) {
  const slot = (h.slots[h.cursor++] ??= {});
  if (
    !slot.deps ||
    deps.some((value, i) => !Object.is(value, slot.deps?.[i]))
  ) {
    h.effects.push(() => {
      slot.cleanup?.();
      slot.cleanup = effect() || undefined;
    });
    slot.deps = deps;
  }
}
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const slot = (h.slots[h.cursor++] ??= {
      value: typeof initial === "function" ? initial() : initial,
    });
    return [
      slot.value,
      (next: unknown) => {
        slot.value = typeof next === "function" ? next(slot.value) : next;
      },
    ];
  },
  useRef: (initial: unknown) =>
    (h.slots[h.cursor++] ??= { value: { current: initial } }).value,
  useLayoutEffect: scheduleEffect,
  useEffect: scheduleEffect,
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: (cwd: string) => ({
    cwd: h.canonical ?? cwd,
    ready: true,
    enabled: () => h.enabled,
  }),
}));
vi.mock("../runtime/credentials", async (original) => ({
  ...(await original<typeof import("../runtime/credentials")>()),
  listCredentials: h.credentials,
  getServiceCapabilities: async () => ({ apiTypes: ["responses"] }),
  subscribeCredentialChanges: (listener: () => void) => {
    h.credentialListeners.add(listener);
    return () => h.credentialListeners.delete(listener);
  },
}));
vi.mock("../runtime/preparation", async (original) => ({
  ...(await original<typeof import("../runtime/preparation")>()),
  getAgentPreparation: async () => ({ dependencies: [], links: [] }),
}));
vi.mock("../runtime/setup_storage", () => ({
  useSetupStorage: () => ({}),
  setupStorage: {
    completed: () => true,
    confirmedSelection: (id: string) =>
      h.selections.has(id) ? structuredClone(h.selections.get(id)) : undefined,
  },
}));
vi.mock("../runtime/sessions", async (original) => ({
  ...(await original<typeof import("../runtime/sessions")>()),
  useThread: (key: string) => (key === h.live?.key ? h.live : null),
  threads: {
    open: h.open,
    setConfig: h.setConfig,
    confirmRestoredConfig: vi.fn().mockResolvedValue(undefined),
    discardDraft: h.discardDraft,
    subscribeThread: () => () => {},
    thread: (key: string) => (key === h.live?.key ? h.live : null),
  },
}));
vi.mock(
  "../runtime/worktrees",
  () => import("../runtime/worktree_catalogue.test-fixture"),
);
import { EmptyState } from "./EmptyState";
import { ExistingSettingsRecheck } from "./ExistingSettingsRecheck";
import { Composer } from "./Composer";
import {
  NewConversationAgentDialog,
  NewConversationAgentSuggestions,
  NewConversationModelDialog,
} from "./NewConversationPickers";
import { composerDrafts, newConversationChoice } from "../runtime/drafts";
import type { AgentCardModel } from "../runtime/agents";
import { allowAutomaticConnection } from "../runtime/connection_intent";
type Element = ReactElement<Record<string, unknown>>;
export let props: ComponentProps<typeof EmptyState>;
export function nodes(tree: ReactNode): Element[] {
  const result: Element[] = [];
  Children.forEach(tree, (child) => {
    if (isValidElement<Record<string, unknown>>(child)) {
      result.push(child, ...nodes(child.props.children as ReactNode));
      if (child.type === NewConversationLocationBar)
        result.push(
          ...nodes(
            NewConversationLocationBar(
              child.props as ComponentProps<typeof NewConversationLocationBar>,
            ),
          ),
        );
      if (child.type === NewConversationAgentSuggestions)
        result.push(
          ...nodes(
            NewConversationAgentSuggestions(
              child.props as ComponentProps<
                typeof NewConversationAgentSuggestions
              >,
            ),
          ),
        );
      if (child.type === ExistingSettingsRecheck)
        result.push(
          ...nodes(
            ExistingSettingsRecheck(
              child.props as ComponentProps<typeof ExistingSettingsRecheck>,
            ),
          ),
        );
    }
  });
  return result;
}
export function render() {
  for (let pass = 0; pass < 8; pass++) {
    h.cursor = 0;
    const result = nodes(EmptyState(props));
    if (h.effects.length) {
      for (const effect of h.effects.splice(0)) effect();
      continue;
    }
    return result;
  }
  throw new Error("Unexpected render loop");
}
export function composer() {
  return render().find((node) => node.type === Composer)!;
}
export function picker() {
  const current = render().find(
    (node) => node.type === NewConversationAgentDialog,
  );
  if (current) return current;
  const trigger = nodes(composer().props.controls as ReactNode).find(
    (node) => node.props["aria-label"] === "选择 Agent",
  )!;
  (trigger.props.onClick as () => void)();
  return render().find((node) => node.type === NewConversationAgentDialog)!;
}
export function modelPicker() {
  const current = render().find(
    (node) => node.type === NewConversationModelDialog,
  );
  if (current) return current;
  const trigger = nodes(composer().props.controls as ReactNode).find(
    (node) => node.props["aria-label"] === "模型与来源",
  )!;
  (trigger.props.onClick as () => void)();
  return render().find((node) => node.type === NewConversationModelDialog)!;
}
beforeEach(() => {
  allowAutomaticConnection("A");
  allowAutomaticConnection("B");
  h.slots = [];
  h.effects = [];
  h.open.mockReset();
  h.setConfig.mockReset();
  h.discardDraft.mockReset();
  h.hold.mockClear();
  h.credentials.mockReset().mockImplementation(async () =>
    newConversationChoice.service
      ? [
          {
            ...newConversationChoice.service,
            apiType: "responses",
            complete: true,
            deleting: false,
            models: [newConversationChoice.service.model],
          },
        ]
      : [],
  );
  h.credentialListeners.clear();
  h.live = null;
  h.portalTargets = [];
  h.enabled = false;
  h.canonical = null;
  h.selections.clear();
  h.selections.set("A", {
    service: null,
    config: { model: "current-A", reasoning: "ultra" },
  });
  h.chooseDirectory.mockReset().mockResolvedValue(null);
  newConversationChoice.reviewRequired = false;
  newConversationChoice.agentId = "A";
  newConversationChoice.cwd = "/work";
  newConversationChoice.service = null;
  newConversationChoice.config = { model: "current-A", reasoning: "ultra" };
  composerDrafts.update("new", () => ({
    text: "Keep my draft",
    attachments: [],
  }));
  props = {
    agents: ["A", "B"].map(
      (id) => ({ id, name: id, status: "connected" }) as AgentCardModel,
    ),
    onGoSettings: vi.fn(),
    onManageServices: vi.fn(),
    onStarted: vi.fn(),
    onProjectChange: vi.fn(),
  };
});
afterEach(() => {
  allowAutomaticConnection("A");
  allowAutomaticConnection("B");
  for (const slot of h.slots) slot.cleanup?.();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  composerDrafts.clear("new");
});
