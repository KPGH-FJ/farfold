import { beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";

const h = vi.hoisted(() => ({
  slots: [] as { value?: unknown; deps?: unknown[] }[],
  cursor: 0,
  effects: [] as (() => void)[],
  index: [] as import("../runtime/sessions").IndexRow[],
  choose: vi.fn(),
  discover: vi.fn(),
  preview: vi.fn(),
  closePreview: vi.fn(),
  commit: vi.fn(),
  refresh: vi.fn(),
  prompt: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = h.cursor++;
    const slot = (h.slots[i] ??= {
      value:
        typeof initial === "function" ? (initial as () => unknown)() : initial,
    });
    return [
      slot.value,
      (next: unknown) => {
        slot.value =
          typeof next === "function"
            ? (next as (value: unknown) => unknown)(slot.value)
            : next;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const i = h.cursor++;
    return (h.slots[i] ??= { value: { current: initial } }).value;
  },
  useEffect: (effect: () => void, deps: unknown[]) => {
    const i = h.cursor++;
    const slot = h.slots[i];
    if (
      !slot ||
      deps.some((value, index) => !Object.is(value, slot.deps?.[index]))
    )
      h.effects.push(effect);
    h.slots[i] = { deps };
  },
}));
vi.mock("../runtime/dialogs", () => ({ chooseDirectory: h.choose }));
vi.mock("../runtime/credentials", async (original) => ({
  ...(await original<typeof import("../runtime/credentials")>()),
  subscribeCredentialChanges: () => () => {},
}));
vi.mock("../runtime/authentication", async (original) => ({
  ...(await original<typeof import("../runtime/authentication")>()),
  subscribeAuthenticationChanges: () => () => {},
}));
vi.mock("../runtime/history_import", () => ({
  discoverHistory: h.discover,
  previewHistory: (agentId: string, row: unknown) => h.preview(agentId, row),
  readHistoryPreview: async (agentId: string, row: unknown) => ({
    ...(await h.preview(agentId, row)),
    purpose: "searchReadOnly",
  }),
  closeHistoryPreview: h.closePreview,
  commitHistoryPreview: h.commit,
  hasPreviewContent: () => true,
  historyContinuation: () => ({
    title: "Read only",
    detail: "Verify before sending",
  }),
}));
vi.mock("../runtime/sessions", () => ({
  threads: {
    getSnapshot: () => ({ index: h.index }),
    refreshIndex: h.refresh,
    prompt: h.prompt,
  },
}));

import { ToolStep } from "./thread-items";
import { freshThreadState } from "../runtime/session_projection";
import { PNG_IMAGE_TEST_DATA } from "../runtime/image_fixtures.test-support";
import { ImportConversations } from "./ImportConversations";
import { KnownHistoryImport } from "./KnownHistoryImport";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { IMPORT_STRINGS as S } from "../runtime/import_strings";
import type { AgentCardModel } from "../runtime/agents";
import type { DiscoveredConversation } from "../runtime/history_import";
import type { IndexRow } from "../runtime/sessions";

const agent: AgentCardModel = {
  id: "a",
  name: "Agent A",
  description: "",
  status: "connected",
  version: null,
  authMethods: [],
  discoveredPath: null,
  registryVersion: null,
  source: null,
  installable: false,
  registerable: false,
  custom: false,
  handshake: null,
};
type Element = ReactElement<Record<string, unknown>>;
let props: ComponentProps<typeof ImportConversations>;

function saved(id: string, title: string, cwd: string): IndexRow {
  return {
    id,
    agentId: agent.id,
    cwd,
    nativeSessionId: `native-${id}`,
    title,
    archived: false,
    pinned: false,
    createdAt: 1,
    updatedAt: 1,
    configOptions: null,
  };
}
function official(
  nativeSessionId: string,
  title: string,
  cwd: string,
  alreadyAddedId: string | null = null,
): DiscoveredConversation {
  return {
    nativeSessionId,
    cwd,
    title,
    updatedAt: null,
    canLoad: true,
    locationAvailable: true,
    alreadyAddedId,
    isOpen: false,
  };
}
function text(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  let result = "";
  Children.forEach(node, (child) => {
    if (isValidElement<{ children?: ReactNode }>(child))
      result += text(child.props.children);
    else if (typeof child === "string" || typeof child === "number")
      result += String(child);
  });
  return result;
}
function render() {
  h.cursor = 0;
  ImportConversations(props);
  for (const effect of h.effects.splice(0)) effect();
  h.cursor = 0;
  const tree = ImportConversations(props);
  const elements: Element[] = [];
  const visit = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return;
      elements.push(child);
      visit(child.props.children as ReactNode);
    });
  visit(tree);
  return elements;
}
function button(label: string) {
  return render().find(
    (node) =>
      node.type === "button" &&
      text(node.props.children as ReactNode) === label,
  );
}
function click(node: Element | undefined) {
  expect(node).toBeDefined();
  expect(node!.props.disabled).not.toBe(true);
  (node!.props.onClick as () => void)();
}
async function idle() {
  await vi.waitFor(() =>
    expect(button(S.chooseLocation)?.props.disabled).toBe(false),
  );
}
async function lookup(rows: DiscoveredConversation[]) {
  h.discover.mockResolvedValueOnce({
    status: "supported",
    sessions: rows,
    nextCursor: null,
  });
  click(button(S.search));
  await idle();
  expect(h.discover).toHaveBeenCalledExactlyOnceWith("a", undefined, null);
}
beforeEach(() => {
  h.slots.length = 0;
  h.effects.length = 0;
  h.index.length = 0;
  for (const mock of [
    h.choose,
    h.discover,
    h.preview,
    h.closePreview,
    h.commit,
    h.refresh,
    h.prompt,
  ])
    mock.mockReset();
  h.closePreview.mockResolvedValue(undefined);
  props = {
    agents: [agent],
    open: true,
    initialAgentId: "a",
    requestRevision: 1,
    onClose: vi.fn(),
    onOpen: vi.fn(),
    onPrepare: vi.fn(),
  };
});
async function show(status = "completed", complete = true) {
  const row = official("owned", "Owned history", "/owned");
  const state = freshThreadState("preview", "a", row.cwd, row.nativeSessionId);
  state.items = [
    {
      kind: "agent",
      id: "answer",
      text: "Retained answer",
      attachments: [],
      streaming: false,
      time: 0,
    },
    {
      kind: "tool",
      id: "tool-row",
      call: {
        toolCallId: "page",
        title: "Read page",
        kind: "fetch",
        status,
        locations: [{ path: "/owned/result.txt" }],
        startedAt: 0,
        content: [
          {
            type: "attachment",
            attachment: {
              name: "Page image",
              kind: "image",
              mimeType: "image/png",
              data: PNG_IMAGE_TEST_DATA,
            },
          },
        ],
        rawOutput: { original: "unchanged" },
      },
    },
  ];
  h.preview.mockResolvedValue({
    agentId: "a",
    cwd: row.cwd,
    requestedCwd: row.cwd,
    nativeSessionId: row.nativeSessionId,
    purpose: "searchReadOnly",
    previewToken: "owned-token",
    replayComplete: complete,
    state,
  });
  await lookup([row]);
  click(
    render().find(
      (node) =>
        node.type === "button" &&
        text(node.props.children as ReactNode).startsWith(row.title!),
    ),
  );
  await idle();
  return state;
}
it.each(["completed", "failed", "pending", "in_progress", "unrecognized"])(
  "shows a read-only %s tool without implying live work or granting actions",
  async (status) => {
    const state = await show(status);
    const tool = render().find((node) => node.type === ToolStep);
    expect(tool).toBeDefined();
    expect(tool!.props.call).toBe(
      state.items[1].kind === "tool" ? state.items[1].call : null,
    );
    expect(tool!.props.activity).toBe(
      ["completed", "failed"].includes(status) ? "finished" : "unknown",
    );
    expect(tool!.props.onOpenFile).toBeUndefined();
    expect(tool!.props.onOpenArtifacts).toBeUndefined();
    expect(h.commit).not.toHaveBeenCalled();
    expect(h.prompt).not.toHaveBeenCalled();
    expect(props.onOpen).not.toHaveBeenCalled();
  },
);
it("does not expose incomplete preview tools", async () => {
  await show("completed", false);
  expect(render().some((node) => node.type === ToolStep)).toBe(false);
});
it("keeps the standard close controls available during a read-only lookup", async () => {
  let finish!: (page: unknown) => void;
  h.discover.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  click(button(S.search));
  await vi.waitFor(() => expect(h.discover).toHaveBeenCalledOnce());
  const dialog = render().find((node) => node.type === WorkspaceDialog)!;
  expect(dialog.props.busy).not.toBe(true);
  expect(
    render().find((node) => node.props.className === "history-import")?.props[
      "aria-busy"
    ],
  ).toBe(true);
  (dialog.props.onClose as () => void)();
  expect(props.onClose).toHaveBeenCalledOnce();
  props = { ...props, open: false };
  render();
  finish({ status: "supported", sessions: [], nextCursor: null });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(h.discover).toHaveBeenCalledTimes(1);
  expect(h.preview).not.toHaveBeenCalled();
  expect(h.commit).not.toHaveBeenCalled();
  expect(h.prompt).not.toHaveBeenCalled();
});

it("hides preview media and closes its exact readonly owner without committing", async () => {
  await show();
  click(button(S.cancel));
  await vi.waitFor(() => expect(props.onClose).toHaveBeenCalledOnce());
  props = { ...props, open: false };
  expect(render().some((node) => node.type === ToolStep)).toBe(false);
  await vi.waitFor(() =>
    expect(h.closePreview).toHaveBeenCalledWith(
      expect.objectContaining({
        previewToken: "owned-token",
        nativeSessionId: "owned",
        purpose: "searchReadOnly",
      }),
    ),
  );
  expect(h.commit).not.toHaveBeenCalled();
  expect(h.prompt).not.toHaveBeenCalled();
});
it("keeps already-added rows on their existing open path without a new preview", async () => {
  const local = saved("joined", "Owned history", "/owned");
  h.index.push(local);
  const row = official(
    local.nativeSessionId!,
    "Official title",
    local.cwd,
    local.id,
  );
  await lookup([row]);
  click(
    render().find(
      (node) =>
        node.type === "button" &&
        text(node.props.children as ReactNode).startsWith(row.title!),
    ),
  );
  await idle();
  expect(h.preview).not.toHaveBeenCalled();
  expect(render().some((node) => node.type === ToolStep)).toBe(false);
  click(button(S.open));
  await vi.waitFor(() => expect(props.onOpen).toHaveBeenCalledWith(local));
});

it("offers explicit known-ID reading after an unsupported list with a current load declaration", async () => {
  h.discover.mockResolvedValueOnce({
    status: "unsupported",
    canLoad: true,
    sessions: [],
    nextCursor: null,
  });
  click(button(S.search));
  await idle();
  expect(
    render().some(
      (node) =>
        node.type === "button" &&
        text(node.props.children as ReactNode) === S.knownTitle,
    ),
  ).toBe(true);
  expect(h.preview).not.toHaveBeenCalled();
  expect(h.commit).not.toHaveBeenCalled();
});

it("returns a known-ID duplicate for explicit opening without previewing or adding it", async () => {
  const local = saved("joined", "Owned history", "/owned");
  const otherAgent = { ...local, id: "other-agent-row", agentId: "b" };
  h.index.push(otherAgent, local);
  h.discover.mockResolvedValueOnce({
    status: "unsupported",
    canLoad: true,
    sessions: [],
    nextCursor: null,
  });
  click(button(S.search));
  await idle();
  const entry = render().find((node) => node.type === KnownHistoryImport)!;
  const controls = entry.props as ComponentProps<typeof KnownHistoryImport>;
  let alreadyAdded: IndexRow | void;
  await controls.run(async () => {
    await controls.release();
    alreadyAdded = await controls.read(
      local.nativeSessionId!,
      "/other-folder",
      () => true,
    );
  });
  expect(alreadyAdded!).toBe(local);
  expect(render().some((node) => node.props.role === "alert")).toBe(false);
  expect(props.onOpen).not.toHaveBeenCalled();
  expect(h.preview).not.toHaveBeenCalled();
  expect(h.commit).not.toHaveBeenCalled();
  expect(h.prompt).not.toHaveBeenCalled();
  const staleRow = { ...local, cwd: "/changed-folder" };
  h.index = [otherAgent, staleRow];
  await controls.openExisting(local, () => true);
  expect(props.onOpen).not.toHaveBeenCalled();
  h.index = [otherAgent, local];
  await controls.openExisting(local, () => true);
  expect(props.onOpen).toHaveBeenCalledExactlyOnceWith(local);
});

it.each([undefined, false, 1])(
  "does not infer manual-load authority from a missing or non-true declaration: %s",
  async (canLoad) => {
    h.discover.mockResolvedValueOnce({
      status: "unsupported",
      canLoad,
      sessions: [],
      nextCursor: null,
    });
    click(button(S.search));
    await idle();
    expect(
      render().some(
        (node) =>
          node.type === "button" &&
          text(node.props.children as ReactNode) === S.knownTitle,
      ),
    ).toBe(false);
    expect(h.preview).not.toHaveBeenCalled();
  },
);

it("finds only a unique complete saved identity before any Agent lookup or folder selection", async () => {
  const local = saved("joined", "Owned", "/original");
  const foreign = { ...local, agentId: "b", id: "foreign" };
  h.index.push(foreign, local);
  const entry = render().find((node) => node.type === KnownHistoryImport);
  expect(entry).toBeDefined();
  const controls = entry!.props as ComponentProps<typeof KnownHistoryImport>;
  expect(controls.initialCwd).toBeNull();
  expect(controls.canReadOfficial).toBe(false);
  expect(controls.findSaved(local.nativeSessionId!)).toBe(local);
  expect(controls.findSaved("absent")).toBeUndefined();
  h.index.push({ ...local, id: "collision", cwd: "/other" });
  expect(() => controls.findSaved(local.nativeSessionId!)).toThrow(
    S.savedUnavailable,
  );
  await controls.openExisting(local, () => true);
  expect(props.onOpen).not.toHaveBeenCalled();
  for (const broken of [
    { ...local, id: "" },
    { ...local, cwd: "relative" },
    { ...local, cwd: "" },
  ]) {
    h.index = [foreign, broken];
    expect(() => controls.findSaved(local.nativeSessionId!)).toThrow(
      S.savedUnavailable,
    );
  }
  h.index = [foreign, local];
  await controls.openExisting(local, () => true);
  expect(props.onOpen).toHaveBeenCalledExactlyOnceWith(local);
  for (const effect of [h.choose, h.discover, h.preview, h.commit, h.prompt]) {
    expect(effect).not.toHaveBeenCalled();
  }
});

it("retains the entered identifier through folder selection and requires the actual folder for an unindexed Agent read", async () => {
  const controls = () =>
    render().find((node) => node.type === KnownHistoryImport)!
      .props as ComponentProps<typeof KnownHistoryImport>;
  const draft = controls().idDraft;
  draft.value = "missing-id";
  h.choose.mockResolvedValueOnce("/owned");
  click(button(S.chooseLocation));
  await idle();
  expect(controls().idDraft).toBe(draft);
  expect(controls().initialCwd).toBe("/owned");
  expect(h.discover).not.toHaveBeenCalled();
  h.discover.mockResolvedValueOnce({
    status: "supported",
    sessions: [],
    canLoad: true,
    nextCursor: null,
  });
  click(button(S.search));
  await idle();
  expect(controls().canReadOfficial).toBe(true);
  expect(controls().idDraft.value).toBe("missing-id");
  await expect(controls().read("missing-id", "", () => true)).rejects.toThrow(
    S.knownInvalid,
  );
  expect(h.preview).not.toHaveBeenCalled();
  expect(h.commit).not.toHaveBeenCalled();
  expect(h.prompt).not.toHaveBeenCalled();
});
