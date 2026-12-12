import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { PromptBlock, ThreadState } from "../runtime/sessions";
import { STRINGS } from "../runtime/strings";
import type { Composer as ComposerComponent } from "./Composer";

const invoke = vi.hoisted(() => vi.fn().mockResolvedValue(null));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: () => ({ ready: true, enabled: () => true }),
}));

function editor(Composer: typeof ComposerComponent, thread: ThreadState) {
  let input!: {
    value: string;
    disabled: boolean;
    onChange: (event: { target: { value: string } }) => void;
  };
  let send!: { disabled: boolean; onClick: () => void };
  let resume: typeof send | undefined;
  function visit(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (!isValidElement<{ children?: ReactNode; className?: string }>(child))
        return;
      if (child.type === "textarea") input = child.props as typeof input;
      if (
        child.type === "button" &&
        child.props.className?.startsWith("c-send")
      )
        send = child.props as typeof send;
      if (
        child.type === "button" &&
        child.props.children === STRINGS.repair.continueQueue
      )
        resume = child.props as typeof send;
      visit(child.props.children);
    });
  }
  function Capture() {
    const tree = Composer({ thread, imageEnabled: false, onGoSettings() {} });
    visit(tree);
    return tree;
  }
  const html = renderToStaticMarkup(<Capture />);
  return {
    html,
    input,
    send,
    resume,
    type: (value: string) => input.onChange({ target: { value } }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  invoke.mockReset().mockResolvedValue(null);
  vi.resetModules();
});

it.each(
  [false, true].flatMap((paused) => [
    { paused, edit: "unchanged", persistent: false },
    { paused, edit: "reverted", persistent: false },
    { paused, edit: "remove attachment", persistent: false },
    { paused, edit: "next draft", persistent: false },
    { paused, edit: "next draft", persistent: true },
  ]),
)(
  "keeps the submitted input after a refused queue write (paused=$paused, edit=$edit, persistent=$persistent)",
  async ({ paused, edit, persistent }) => {
    const { Composer } = await import("./Composer");
    const { threads } = await import("../runtime/sessions");
    const { composerDrafts, draftPersistence, draftQueues } =
      await import("../runtime/drafts");
    const { DRAFT_STORAGE_KEY } = await import("../runtime/draft_storage");
    const id = "a:/p:queue";
    const key = "session:" + id;
    const first = "Original message";
    const next = "Following draft";
    const active = edit === "next draft" ? next : first;
    const changed = active !== first || edit === "remove attachment";
    const prior: PromptBlock[] = [{ type: "text", text: "Already queued" }];
    const original: PromptBlock[] = [{ type: "text", text: first }];
    const file = { name: "file.txt", uri: "file:///p/file.txt" };
    if (edit === "remove attachment")
      original.push({ type: "resource_link", ...file });
    const existing = paused ? [prior] : [];
    const expected = changed ? [...existing, original] : existing;
    let disk: unknown = null;
    let waiting = false;
    let keepFailing = persistent;
    let refuse!: () => void;
    const gate = new Promise<void>((resolve) => {
      refuse = resolve;
    });
    invoke.mockImplementation(async (command, args) => {
      if (command === "session_prompt") return { status: "accepted" };
      if (command === "settings_get" && args.key === DRAFT_STORAGE_KEY)
        return structuredClone(disk);
      if (command !== "settings_set" || args.key !== DRAFT_STORAGE_KEY)
        return null;
      // The editor's pending marker has already been saved. Block only the
      // first write that transfers the submitted input to this queue.
      if (
        !waiting &&
        args.value.queues[id]?.blocks.length === existing.length + 1
      ) {
        waiting = true;
        await gate;
        throw "FARFOLD_STORAGE:busy:queue write refused";
      }
      if (waiting && keepFailing) throw "FARFOLD_STORAGE:busy:still locked";
      disk = structuredClone(args.value);
      return null;
    });
    await draftPersistence.load();
    const thread = threads.markOpenFailed(id, "a", "/p", "queue", "fixture");
    thread.openError = null;
    thread.connectionId = "connection";
    if (paused) {
      thread.queuePaused = "unavailable";
      await expect(threads.send(id, prior)).resolves.toEqual({
        status: "queued",
      });
    }
    editor(Composer, thread).type(first);
    if (edit === "remove attachment")
      composerDrafts.update(key, (current) => ({
        ...current,
        attachments: [
          { id: "file", kind: "file", deliveryMode: "location", ...file },
        ],
      }));
    await draftPersistence.flush();
    const { send } = editor(Composer, thread);
    expect(send.disabled).toBe(false);
    send.onClick();
    await vi.waitFor(() => expect(waiting).toBe(true));
    expect(thread.queued).toEqual([...existing, original]);
    expect(disk).toMatchObject({
      composers: { [key]: { text: first, sendPending: true } },
    });
    const during = editor(Composer, thread);
    expect(during.input.disabled).toBe(false);
    if (edit === "remove attachment")
      composerDrafts.update(key, (current) => ({
        ...current,
        attachments: [],
      }));
    else if (edit !== "unchanged") {
      during.type(next);
      if (edit === "reverted") during.type(first);
    }
    refuse();
    await vi.waitFor(() => {
      expect(composerDrafts.read(key).sendPending).not.toBe(true);
      expect(draftPersistence.snapshot().saving).toBe(false);
    });
    expect(editor(Composer, thread).input.value).toBe(active);
    expect(composerDrafts.preserved()).toEqual([]);
    expect(thread.queued).toEqual(expected);
    if (paused) {
      expect(thread.queued[0]).toBe(prior);
      expect(thread.queuePaused).toBe("unavailable");
    } else if (changed) expect(thread.queuePaused).toBeTruthy();
    expect(thread.uncertainPrompt).toBeNull();
    const savedQueue = expected.length
      ? { blocks: expected, uncertainIndex: null }
      : null;
    expect(draftQueues.read(id)).toEqual(savedQueue);
    if (persistent) {
      expect(draftPersistence.snapshot().error).toBeTruthy();
      keepFailing = false;
    }
    await draftPersistence.flush();
    expect(disk).toMatchObject({
      composers: { [key]: { text: active, sendPending: false } },
    });
    expect(disk).toHaveProperty(
      "queues",
      savedQueue ? { [id]: savedQueue } : {},
    );

    vi.resetModules();
    const cold = await import("../runtime/drafts");
    await cold.draftPersistence.load();
    const { threads: reopened } = await import("../runtime/sessions");
    const restored = reopened.markOpenFailed(id, "a", "/p", "queue", "fixture");
    expect(cold.composerDrafts.read(key)).toMatchObject({
      text: active,
      attachments: [],
      sendPending: false,
    });
    expect(cold.composerDrafts.preserved()).toEqual([]);
    expect(restored.queued).toEqual(expected);
    if (expected.length) expect(restored.queuePaused).toBe("stopped");
    const prompts = () =>
      invoke.mock.calls.filter(([command]) => command === "session_prompt");
    expect(prompts()).toHaveLength(0);
    restored.openError = null;
    restored.connectionId = "reopened";
    if (edit === "remove attachment")
      expect(reopened.canContinueQueue(restored)).toBe(false);
    if (!paused && edit === "next draft") {
      const { Composer: ColdComposer } = await import("./Composer");
      const { resume } = editor(ColdComposer, restored);
      expect(resume?.disabled).toBe(false);
      resume!.onClick();
      await vi.waitFor(() => expect(restored.queued).toEqual([]));
      await cold.draftPersistence.flush();
      expect(prompts()).toHaveLength(1);
      expect(prompts()[0]![1]).toMatchObject({
        sessionId: "queue",
        connectionId: "reopened",
        content: original,
      });
      expect(editor(ColdComposer, restored).input.value).toBe(next);
      expect(disk).toMatchObject({ composers: { [key]: { text: next } } });
      expect(cold.draftQueues.read(id)?.blocks ?? []).toEqual([]);
    }
  },
);

it.each(
  ["interrupted", "rejected", "unknown", "accepted"].flatMap((outcome) =>
    ["revert", "next", "replace"].map((edit) => ({ outcome, edit })),
  ),
)(
  "keeps a single owner after a successful queue write ($outcome, $edit)",
  async ({ outcome, edit }) => {
    const { Composer } = await import("./Composer");
    const { threads } = await import("../runtime/sessions");
    const { composerDrafts, draftPersistence, parseDraftSnapshot } =
      await import("../runtime/drafts");
    const { DRAFT_STORAGE_KEY, DRAFT_STRINGS } =
      await import("../runtime/draft_storage");
    const id = "a:/p:queue";
    const key = "session:" + id;
    const first = "Original message";
    const next = "Following draft";
    const blocks = [{ type: "text", text: first }];
    let disk: unknown = null;
    let waiting = false;
    let acknowledge!: () => void;
    const gate = new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    invoke.mockImplementation(async (command, args) => {
      if (command === "session_prompt")
        return outcome === "rejected"
          ? { status: "rejected", reason: "send_wait_timeout" }
          : { status: outcome };
      if (command !== "settings_set" || args.key !== DRAFT_STORAGE_KEY)
        return null;
      if (!waiting && args.value.queues[id]?.blocks.length) {
        waiting = true;
        await gate;
      }
      disk = structuredClone(args.value);
      return null;
    });
    await draftPersistence.load();
    const thread = threads.markOpenFailed(id, "a", "/p", "queue", "fixture");
    thread.openError = null;
    thread.connectionId = "connection";
    editor(Composer, thread).type(first);
    await draftPersistence.flush();
    const send = vi.spyOn(threads, "send");
    editor(Composer, thread).send.onClick();
    await vi.waitFor(() => expect(waiting).toBe(true));
    expect(thread.queued).toEqual([blocks]);
    // A fresh mount loses its local busy ref while the original writer is live.
    const remounted = editor(Composer, thread);
    expect.soft(remounted.html).not.toContain(DRAFT_STRINGS.reviewed);
    if (edit === "replace") {
      composerDrafts.clear(key);
      editor(Composer, thread).type(first);
    } else {
      remounted.type(next);
      if (edit === "revert") remounted.type(first);
    }
    if (outcome === "interrupted") draftPersistence.acquireInteractionLock()();
    acknowledge();
    await send.mock.results[0]!.value;
    await vi.waitFor(() =>
      expect(composerDrafts.read(key).sendPending).not.toBe(true),
    );
    await draftPersistence.flush();
    const snapshot = parseDraftSnapshot(disk)!;
    const expected = edit === "revert" ? "" : edit === "next" ? next : first;
    const queue = outcome === "accepted" ? [] : [blocks];
    expect.soft(editor(Composer, thread).input.value).toBe(expected);
    expect
      .soft(new Map(snapshot.composers).get(key)?.text ?? "")
      .toBe(expected);
    expect(thread.queued).toEqual(queue);
    const stored = new Map(snapshot.queues).get(id);
    expect(stored?.blocks ?? []).toEqual(queue);
    expect(stored?.uncertainIndex ?? null).toBe(
      outcome === "unknown" ? 0 : null,
    );
    expect(thread.uncertainPrompt).toEqual(
      outcome === "unknown" ? blocks : null,
    );
    if (queue.length) expect(thread.queuePaused).toBeTruthy();
    const prompts = invoke.mock.calls.filter(
      ([name]) => name === "session_prompt",
    );
    expect(prompts.map(([, args]) => args.content)).toEqual(
      outcome === "interrupted" ? [] : [blocks],
    );
  },
);
