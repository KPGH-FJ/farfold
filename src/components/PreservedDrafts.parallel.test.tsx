import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps, ReactNode } from "react";
import {
  composer,
  h,
  nodes,
  props,
  render,
} from "./EmptyState.selection.test-harness";
import { PreservedDrafts } from "./PreservedDrafts";
import {
  composerDrafts,
  draftPersistence,
  newConversationChoice,
  type ComposerDraft,
} from "../runtime/drafts";
import { REDESIGN as R } from "../runtime/redesign_strings";
import { STRINGS } from "../runtime/strings";

type Phase = "waiting" | "withdrawing" | "confirming" | "unknown" | null;
const parallel = vi.hoisted(() => ({
  canSeparateDraft: vi.fn(),
  separateDraft: vi.fn(),
  retainedSend: vi.fn(),
  retainedWithdrawalUnconfirmed: vi.fn(() => false),
  cancelRetainedSend: vi.fn(),
}));
vi.mock("../runtime/parallel_drafts", () => parallel);

const next = vi.fn();
const restore = vi.fn();
const retained = new Map<ComposerDraft, Phase>();
const keys = ["saved-new:first", "saved-new:second"];
let options: ComponentProps<typeof PreservedDrafts>;
function history() {
  h.cursor = 0;
  const result = nodes(PreservedDrafts(options));
  for (const effect of h.effects.splice(0)) effect();
  return result;
}
type Node = ReturnType<typeof history>[number];
const click = (node: Node) => (node.props.onClick as () => Promise<void>)();
const blank = () =>
  history().find(
    (node) =>
      node.type === "button" &&
      node.props.className === "btn btn-text draft-separate",
  );
function rows() {
  const closed = history();
  if (!closed.some((node) => node.type === "li")) {
    const group = closed.find((node) => node.type === "details")!;
    const target = { open: true };
    (group.props.onToggle as Function)({ currentTarget: target, target });
  }
  return history()
    .filter((node) => node.type === "li")
    .map((node) => nodes(node.props.children as ReactNode));
}
const action = (index: number) =>
  rows()[index].find((node) => node.type === "button");
function save(index: number, phase: Phase) {
  composerDrafts.update(keys[index], () => ({
    text: "同一标题",
    attachments: [],
    savedChoice: { agentId: "A", cwd: "/work", service: null, config: {} },
    sendPending: !!phase,
  }));
  const draft = composerDrafts.read(keys[index]);
  retained.set(draft, phase);
  return draft;
}

beforeEach(() => {
  next.mockReset();
  restore.mockReset();
  retained.clear();
  parallel.canSeparateDraft.mockReset().mockReturnValue(true);
  parallel.separateDraft.mockReset();
  parallel.retainedSend
    .mockReset()
    .mockImplementation((draft) => retained.get(draft) ?? null);
  parallel.cancelRetainedSend.mockReset().mockResolvedValue(undefined);
  options = { onRestore: restore, onNewDraft: next, active: true };
});
afterEach(() => {
  for (const key of keys) composerDrafts.clear(key);
});

it("only offers a blank draft through the first editor with both handlers", () => {
  props.onNewDraft = next;
  expect(render().some((node) => node.type === PreservedDrafts)).toBe(false);
  props.onRestoreDraft = restore;
  const list = render().find((node) => node.type === PreservedDrafts)!;
  expect(list.props.onNewDraft).toBeTypeOf("function");
  expect(list.props.active).toBe(true);
  props.active = false;
  expect(
    render().find((node) => node.type === PreservedDrafts)?.props.active,
  ).toBe(false);
  expect(h.open).not.toHaveBeenCalled();
});

it("restores the actual automatic target, ignoring the old preference and late selection", async () => {
  const write = vi
    .spyOn(draftPersistence, "flush")
    .mockResolvedValue(undefined);
  try {
    composerDrafts.clear("new");
    props.onRestoreDraft = (key) => composerDrafts.restorePreserved(key);
    composerDrafts.update(keys[0], () => ({
      text: "pending",
      attachments: [],
      pendingConversation: {
        agentId: "B",
        cwd: "/work",
        nativeSessionId: "original",
        service: { id: "original", model: "picked" },
        serviceRevision: "old-context",
      },
      sendPending: true,
      savedChoice: {
        agentId: "A",
        cwd: "/work",
        service: { id: "other", model: "other", revision: "another" },
        config: { model: "other" },
      },
    }));
    const list = render().find((node) => node.type === PreservedDrafts)!;
    await (list.props.onRestore as Function)(keys[0]);
    props.initialAgentId = "A";
    props.initialAgentRevision = 1;
    expect(composer().props.workContext).toEqual({
      agentId: "B",
      cwd: "/work",
    });
    expect(newConversationChoice).toEqual({
      agentId: "B",
      cwd: "/work",
      service: { id: "original", model: "picked", revision: "" },
      config: {},
      reviewRequired: true,
    });
    expect(composerDrafts.read("new").sendPending).toBe(true);
    expect(h.open).not.toHaveBeenCalled();
  } finally {
    write.mockRestore();
  }
});

it("saves once before a blank draft and never calls restore or opens a connection", async () => {
  options.onNewDraft = undefined;
  expect(blank()).toBeUndefined();
  options.onNewDraft = next;
  const original = composerDrafts.read("new");
  let finish!: () => void;
  parallel.separateDraft.mockImplementationOnce(
    (_draft, open, current) =>
      new Promise<void>((resolve) => {
        finish = () => {
          if (current()) open();
          resolve();
        };
      }),
  );
  const entry = blank()!;
  expect(entry.props.children).toBe("另开空白稿");
  const saving = click(entry);
  await click(entry);
  expect(parallel.separateDraft).toHaveBeenCalledExactlyOnceWith(
    original,
    expect.any(Function),
    expect.any(Function),
  );
  expect(blank()?.props.disabled).toBe(true);
  expect(next).not.toHaveBeenCalled();
  finish();
  await saving;
  expect(next).toHaveBeenCalledOnce();
  expect(restore).not.toHaveBeenCalled();
  expect(h.open).not.toHaveBeenCalled();
});

it.each(["away", "quit", "unmount"] as const)(
  "invalidates a delayed separation on %s, even after returning",
  async (cause) => {
    let release!: () => void;
    parallel.separateDraft.mockImplementationOnce(
      (_draft, open, current) =>
        new Promise<void>((resolve) => {
          release = () => {
            if (current()) open();
            resolve();
          };
        }),
    );
    const request = click(blank()!);
    if (cause === "away") {
      options.active = false;
      history();
      options.active = true;
      history();
    } else if (cause === "quit") draftPersistence.acquireInteractionLock()();
    else for (const slot of h.slots) slot.cleanup?.();
    release();
    await request;
    expect(next).not.toHaveBeenCalled();
  },
);

it("rejects stale buttons and shows a recoverable save failure only on this draft", async () => {
  const first = blank()!;
  composerDrafts.update("new", (draft) => ({ ...draft, text: "换稿" }));
  await click(first);
  parallel.canSeparateDraft.mockReturnValue(false);
  expect(blank()?.props.disabled).toBe(true);
  await click(blank()!);
  expect(parallel.separateDraft).not.toHaveBeenCalled();
  parallel.canSeparateDraft.mockReturnValue(true);
  parallel.separateDraft.mockRejectedValueOnce(new Error("private detail"));
  await click(blank()!);
  const alert = () => history().find((node) => node.props.role === "alert");
  expect(alert()?.props.children).toBe(R.saveFailed);
  expect(next).not.toHaveBeenCalled();
  expect(blank()?.props.disabled).toBe(false);
  composerDrafts.update("new", (draft) => ({ ...draft, text: "再写" }));
  expect(alert()).toBeUndefined();
});

it("withdraws only the original waiting draft, even with identical labels", async () => {
  const a = save(0, "waiting");
  const b = save(1, "waiting");
  const editor = composerDrafts.read("new");
  const first = action(0)!;
  const second = action(1)!;
  expect(first.props["aria-label"]).not.toBe(second.props["aria-label"]);
  expect(first.props.children).toBe(STRINGS.compute.withdraw);
  let finish!: () => void;
  parallel.cancelRetainedSend.mockReturnValueOnce(
    new Promise<void>((resolve) => (finish = resolve)),
  );
  const pending = click(second);
  await click(second);
  expect(parallel.cancelRetainedSend).toHaveBeenCalledExactlyOnceWith(b);
  expect(action(0)?.props.disabled).toBe(false);
  expect(action(1)?.props.disabled).toBe(true);
  finish();
  await pending;
  retained.set(a, "confirming");
  await click(first);
  expect(parallel.cancelRetainedSend).toHaveBeenCalledOnce();
  expect(restore).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
  expect(composerDrafts.read("new")).toBe(editor);
});

it.each(["withdrawing", "confirming"] as const)(
  "projects %s without restore, resend or a second cancellation",
  async (phase) => {
    const saved = save(0, null);
    const oldRestore = action(0)!;
    retained.set(saved, phase);
    expect(
      rows()[0].some((node) => node.props.children === STRINGS.compute[phase]),
    ).toBe(true);
    expect(action(0)).toBeUndefined();
    await click(oldRestore);
    expect(restore).not.toHaveBeenCalled();
    expect(parallel.cancelRetainedSend).not.toHaveBeenCalled();
  },
);

it("offers unknown input for explicit review and never withdraws a replaced row", async () => {
  save(0, "waiting");
  const old = action(0)!;
  save(0, "waiting");
  await click(old);
  expect(parallel.cancelRetainedSend).not.toHaveBeenCalled();
  save(0, "unknown");
  expect(
    rows()[0].some((node) =>
      String(node.props.children).includes("核对原请求"),
    ),
  ).toBe(true);
  expect(restore).not.toHaveBeenCalled();
  await click(action(0)!);
  expect(restore).toHaveBeenCalledExactlyOnceWith(keys[0]);
  expect(next).not.toHaveBeenCalled();
});

it("distinguishes two unconfirmed withdrawals and never displays transport errors", async () => {
  const a = save(0, "waiting");
  save(1, "waiting");
  parallel.cancelRetainedSend.mockRejectedValue(
    new Error("raw transport detail"),
  );
  await click(action(0)!);
  await click(action(1)!);
  const alerts = () =>
    rows().map(
      (row) => row.find((node) => node.props.role === "alert")?.props.children,
    );
  expect(alerts()).toEqual([R.withdrawUnconfirmed, R.withdrawUnconfirmed]);
  retained.set(a, "unknown");
  expect(alerts()).toEqual([undefined, R.withdrawUnconfirmed]);
  expect(action(0)?.props["aria-description"]).toBe(R.retainedUnknown);
  expect(next).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
});

it("shows waiting and unknown counts in the closed history without showing draft contents", () => {
  const first = save(0, "waiting");
  save(1, "unknown");
  const summary = () =>
    history().find((node) => node.props.role === "status")?.props.children;
  expect(summary()).toContain(R.retainedCount(1, STRINGS.compute.waiting));
  expect(summary()).toContain(R.retainedCount(1, R.retainedUnknownShort));
  expect(history().some((node) => node.type === "li")).toBe(false);
  retained.set(first, "confirming");
  expect(summary()).toContain(R.retainedCount(1, STRINGS.compute.confirming));
  expect(summary()).not.toContain(STRINGS.compute.waiting);
  expect(parallel.cancelRetainedSend).not.toHaveBeenCalled();
});

it("ignores previous-view callbacks on return, including a late restore and an old withdraw click", async () => {
  const a = save(0, null);
  save(1, "waiting");
  const first = action(0)!;
  const second = action(1)!;
  const focus = vi.fn();
  const trigger = { isConnected: true };
  const group = {
    open: true,
    contains: () => true,
    ownerDocument: { activeElement: trigger, body: {} },
    querySelector: () => ({ focus }),
  };
  const details = history().find((node) => node.type === "details")!;
  (details.props.ref as { current: unknown }).current = group;
  let release!: () => void;
  restore.mockImplementationOnce(
    () => new Promise<void>((resolve) => (release = resolve)),
  );
  const pending = click(first);
  expect(blank()?.props.disabled).toBe(true);
  await click(blank()!);
  options.active = false;
  history();
  options.active = true;
  history();
  composerDrafts.update("new", () => ({ ...a }));
  release();
  await pending;
  await click(second);
  expect(focus).not.toHaveBeenCalled();
  expect(group.open).toBe(true);
  expect(parallel.cancelRetainedSend).not.toHaveBeenCalled();
  expect(parallel.separateDraft).not.toHaveBeenCalled();
  expect(restore).toHaveBeenCalledOnce();
});

it("avoids an empty duplicate, but allows an attachment-only draft to be separated", () => {
  composerDrafts.clear("new");
  expect(blank()).toBeUndefined();
  composerDrafts.update("new", () => ({
    text: "",
    attachments: [{ kind: "file", id: "note", name: "note.txt" }],
  }));
  expect(blank()?.props.disabled).toBe(false);
});

it("allows a precise withdrawal but blocks restoring over the active waiting editor", async () => {
  const saved = save(0, "waiting");
  save(1, "unknown");
  composerDrafts.update("new", (draft) => ({
    ...draft,
    sendPending: true,
    pendingConversation: {
      agentId: "A",
      cwd: "/work",
      nativeSessionId: "current",
    },
  }));
  const editor = composerDrafts.read("new");
  expect(action(1)?.props.disabled).toBe(true);
  await click(action(1)!);
  expect(restore).not.toHaveBeenCalled();
  await click(action(0)!);
  expect(parallel.cancelRetainedSend).toHaveBeenCalledExactlyOnceWith(saved);
  expect(composerDrafts.read("new")).toBe(editor);
});

it("identifies the target and attachment for equal-title drafts without exposing private fields", async () => {
  options.agents = props.agents.map((agent) => ({
    ...agent,
    name: "Agent " + agent.id,
  }));
  h.credentials.mockResolvedValue([
    {
      id: "same-service",
      revision: "active-revision",
      models: ["picked"],
      label: "Chosen service",
      complete: true,
      deleting: false,
    },
  ]);
  for (const [i, id] of ["A", "B"].entries()) {
    const draft: ComposerDraft = {
      text: "same text",
      attachments: [
        {
          id: "attached",
          kind: "file",
          name: id + ".txt",
          uri: "file:///private/location/" + id + ".txt",
          content: "private material",
        },
      ],
      savedChoice: {
        agentId: "A",
        cwd: "/work",
        service: { id: "old", model: "other", revision: "old-revision" },
        config: {},
      },
      pendingConversation: {
        agentId: id,
        cwd: "/work",
        nativeSessionId: "native-" + id,
        service: { id: "same-service", model: "picked" },
        serviceRevision: i ? "active-revision" : "retired-revision",
      },
      sendPending: true,
    };
    composerDrafts.update(keys[i], () => draft);
    retained.set(draft, i ? "unknown" : "waiting");
  }
  rows();
  await Promise.resolve();
  const visible = rows().map((row) =>
    row
      .filter((node) => node.type === "small")
      .map((node) => node.props.children)
      .join(" "),
  );
  for (const [i, id] of ["A", "B"].entries()) {
    const label = String(action(i)?.props["aria-label"]);
    for (const value of [visible[i], label]) {
      expect(value).toContain("Agent " + id);
      expect(value).toContain("picked");
      expect(value).toContain(id + ".txt");
      expect(value).not.toMatch(/private|native-|other|revision|same-service/);
    }
  }
  expect(visible[0]).not.toContain("Chosen service");
  expect(visible[1]).toContain("Chosen service");
  expect(visible[1]).not.toContain("Agent A");
  expect(h.open).not.toHaveBeenCalled();
});

it.each(["body", "another control", "inactive", "lost focus"])(
  "returns focus when the last row disappears only for its owner (%s)",
  (caseName) => {
    const focus = vi.fn();
    options.onFocusEditor = focus;
    save(0, "waiting");
    const details = history().find((node) => node.type === "details")!;
    const body = {};
    const document = {
      body,
      activeElement: body,
      hasFocus: () => caseName !== "lost focus",
    };
    const trigger = { ownerDocument: document, isConnected: true };
    document.activeElement = trigger;
    (details.props.onFocusCapture as Function)({ target: trigger });
    if (caseName === "inactive") options.active = false;
    trigger.isConnected = false;
    document.activeElement = caseName === "another control" ? {} : body;
    composerDrafts.clear(keys[0]);
    history();
    expect(focus).toHaveBeenCalledTimes(caseName === "body" ? 1 : 0);
    history();
    expect(focus).toHaveBeenCalledTimes(caseName === "body" ? 1 : 0);
  },
);

it("uses the summary when a different retained draft still exists", () => {
  const focus = vi.fn();
  options.onFocusEditor = vi.fn();
  save(0, "waiting");
  save(1, "waiting");
  const details = history().find((node) => node.type === "details")!;
  (details.props.ref as { current: unknown }).current = {
    isConnected: true,
    querySelector: () => ({ focus }),
  };
  const body = {};
  const trigger = {
    ownerDocument: { body, activeElement: body },
    isConnected: false,
  };
  (details.props.onFocusCapture as Function)({ target: trigger });
  composerDrafts.clear(keys[0]);
  history();
  expect(focus).toHaveBeenCalledOnce();
  expect(options.onFocusEditor).not.toHaveBeenCalled();
});
