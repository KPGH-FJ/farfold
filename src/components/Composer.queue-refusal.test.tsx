import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { PromptBlock, ThreadState } from "../runtime/sessions";
import { COMPOSER_CONTROLS as C } from "../runtime/composer_strings";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { STRINGS } from "../runtime/strings";
import type { Composer as ComposerComponent } from "./Composer";

const invoke = vi.hoisted(() => vi.fn().mockResolvedValue(null));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: () => ({ ready: true, enabled: () => true }),
}));

function editor(
  Composer: typeof ComposerComponent,
  thread: ThreadState,
  draftKey?: string,
) {
  let input!: {
    value: string;
    disabled: boolean;
    onChange: (event: { target: { value: string } }) => void;
  };
  let send!: { disabled: boolean; onClick: () => void };
  let removeAttachment!: (id: string) => void;
  let resume: typeof send | undefined;
  let review: typeof send | undefined;
  const edits: boolean[] = [];
  const removals: boolean[] = [];
  function visit(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (
        !isValidElement<{
          children?: ReactNode;
          className?: string;
          items?: unknown[];
          onRemove?: (id: string) => void;
          disabled?: boolean;
          "aria-label"?: string;
        }>(child)
      )
        return;
      if (child.type === "button" && child.props.children === C.editQueued)
        edits.push(Boolean(child.props.disabled));
      if (
        child.type === "button" &&
        child.props["aria-label"] === W.removeQueued
      )
        removals.push(Boolean(child.props.disabled));
      if (child.props.items && child.props.onRemove)
        removeAttachment = child.props.onRemove;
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
      if (
        child.type === "button" &&
        child.props.children === STRINGS.repair.reviewUncertain
      )
        review = child.props as typeof send;
      visit(child.props.children);
    });
  }
  function Capture() {
    const tree = Composer({
      thread,
      draftKey,
      imageEnabled: false,
      onGoSettings() {},
    });
    visit(tree);
    return tree;
  }
  const html = renderToStaticMarkup(<Capture />);
  return {
    html,
    removeAttachment,
    edits,
    removals,
    input,
    send,
    resume,
    review,
    type: (value: string) => input.onChange({ target: { value } }),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  invoke.mockReset().mockResolvedValue(null);
  vi.resetModules();
});

it.each([
  "original",
  "cleared text",
  "edited",
  "reselected before save",
  "reselected then discard",
  "removed before save",
  "added before save",
  "removed and reverted",
  "added and reverted",
  "retyped after save",
  "edited before reply",
  "edited before save",
  "added after save",
  "reselected after save",
  "replaced after save",
  "reverted",
  "replacement",
  "resend",
  "save refused",
  "late ending",
  "late cancel",
  "after save",
  "discard",
] as const)(
  "keeps one copy of an unknown follow-up across the final save (%s)",
  async (scenario) => {
    const reselect =
      scenario === "reselected before save" ||
      scenario === "reselected then discard";
    const addedBefore =
      scenario === "added before save" || scenario === "added and reverted";
    const removedBefore =
      reselect ||
      scenario === "removed before save" ||
      scenario === "removed and reverted" ||
      scenario === "retyped after save";
    const added =
      scenario === "added after save" || scenario === "reselected after save";
    const editedUntilSaved =
      addedBefore ||
      removedBefore ||
      scenario === "edited before reply" ||
      scenario === "edited before save" ||
      scenario === "replaced after save" ||
      added;
    const { Composer } = await import("./Composer");
    const { threads } = await import("../runtime/sessions");
    const {
      composerDrafts,
      draftPersistence,
      draftTextEdit,
      parseDraftSnapshot,
    } = await import("../runtime/drafts");
    const { DRAFT_STORAGE_KEY } = await import("../runtime/draft_storage");
    const a = threads.markOpenFailed("a:/p:a", "a", "/p", "a", "fixture");
    const b = threads.markOpenFailed("a:/p:b", "a", "/p", "b", "fixture");
    a.openError = b.openError = null;
    a.connectionId = "owned";
    const key = "session:" + a.key;
    const source = scenario === "resend" ? "resend:" + a.key : key;
    const body = "Original";
    const original = {
      text: body,
      attachments:
        scenario === "cleared text"
          ? []
          : [
              {
                id: "file",
                kind: "file" as const,
                name: "note.txt",
                uri: "file:///p/note.txt",
                deliveryMode: "location" as const,
              },
            ],
    };
    let disk: unknown;
    let saving = false;
    let refuse = scenario === "save refused";
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    invoke.mockImplementation(async (command, args) => {
      if (command === "session_prompt_cancel")
        return { receiptId: 11, outcome: "cancelledBeforeOffer" };
      if (command === "session_prompt") {
        args.admissionChannel.onmessage({ receiptId: 11, phase: "waiting" });
        if (scenario === "edited before reply") {
          expect(editor(Composer, a).input.disabled).toBe(false);
          editor(Composer, a).type("Later");
        }
        return { status: "unknown" };
      }
      if (command === "settings_set" && args.key === DRAFT_STORAGE_KEY) {
        const queue = args.value.queues[a.key];
        if (!saving && queue?.outcomeUnknown && queue.uncertainIndex === 0) {
          saving = true;
          await gate;
        }
        if (saving && refuse) throw "FARFOLD_STORAGE:busy:fixture";
        disk = structuredClone(args.value);
      }
      return command === "session_index_list" ? [] : null;
    });
    await draftPersistence.load();
    const pick = async () => {
      const { addPickedAttachments } =
        await import("../runtime/composer_attachment_import");
      await addPickedAttachments(key, ["/p/note.txt"], false, (error) => {
        throw new Error(String(error));
      });
    };
    if (reselect) {
      editor(Composer, a).type(body);
      await pick();
    } else composerDrafts.update(key, () => original);
    const picked = composerDrafts.read(key).attachments[0]?.id;
    let replacement: string | undefined;
    if (source !== key)
      composerDrafts.update(source, () => structuredClone(original));
    const selection = draftTextEdit(original);
    editor(Composer, a, source).send.onClick();
    try {
      await vi.waitFor(() => expect(saving).toBe(true));
      editor(Composer, b).type("Other");
      if (scenario === "after save") {
        release();
        await vi.waitFor(() => expect(composerDrafts.read(key).text).toBe(""));
      }
      if (scenario === "cleared text") editor(Composer, a).type("");
      if (scenario === "edited") editor(Composer, a).type("Later");
      if (editedUntilSaved) {
        if (removedBefore) {
          composerDrafts.update(key, (draft) => ({
            ...draft,
            attachments: [],
          }));
          if (reselect) {
            await pick();
            replacement = composerDrafts.read(key).attachments[0].id;
            expect(replacement).not.toBe(picked);
          }
        } else if (addedBefore) {
          composerDrafts.update(key, (draft) => ({
            ...draft,
            attachments: [
              ...draft.attachments,
              { ...original.attachments[0], id: "new-choice" },
            ],
          }));
        } else if (scenario !== "edited before reply") {
          expect(editor(Composer, a).input.disabled).toBe(false);
          editor(Composer, a).type("Later");
        }
        if (
          scenario === "removed and reverted" ||
          scenario === "added and reverted"
        ) {
          editor(Composer, a).type("Later");
          editor(Composer, a).type(body);
        }
        release();
        await vi.waitFor(() =>
          expect(composerDrafts.read(key).sendPending).toBeFalsy(),
        );
        expect(composerDrafts.handingOff(key)).toBe(false);
        if (scenario === "retyped after save") {
          editor(Composer, a).type("Other text");
          editor(Composer, a).type(body);
        }
        if (added) {
          composerDrafts.update(key, (draft) => ({
            ...draft,
            attachments: [
              ...(scenario === "added after save" ? draft.attachments : []),
              { ...original.attachments[0], id: "new-choice" },
            ],
          }));
        }
        if (scenario === "replaced after save") {
          composerDrafts.clear(key);
          composerDrafts.update(key, () => original);
        }
      }
      if (scenario === "reverted") {
        editor(Composer, a).type("Later");
        editor(Composer, a).type(body);
      }
      if (scenario === "replacement") {
        composerDrafts.clear(key);
        composerDrafts.update(key, () => structuredClone(original));
      }
      expect(editor(Composer, a).review?.disabled).toBe(false);
      const held = a.queued[0];
      threads.abandonUncertainPrompt(
        a.key,
        held,
        scenario !== "discard" && scenario !== "reselected then discard",
      );
      expect(() => threads.abandonUncertainPrompt(a.key, held, true)).toThrow();
      expect(a.connectionOutcomeUnknown).toBe(true);
      expect(threads.canContinueQueue(a)).toBe(false);
      await threads.continueQueue(a.key);
      if (scenario === "late cancel") {
        await threads.cancel(a.key);
        expect(
          invoke.mock.calls.filter(
            ([command]) => command === "session_prompt_cancel",
          ),
        ).toHaveLength(1);
      }
      if (scenario === "late ending") {
        (
          threads as unknown as {
            applyChannelEvent(key: string, event: unknown, live: boolean): void;
          }
        ).applyChannelEvent(
          a.key,
          { kind: "turnEnd", promptReceiptId: 11, stopReason: "end_turn" },
          true,
        );
        expect(a.items.some((item) => item.kind === "settled")).toBe(true);
      }
    } finally {
      release();
    }
    if (refuse) {
      await vi.waitFor(() =>
        expect(draftPersistence.snapshot().error).toBeTruthy(),
      );
      expect(composerDrafts.read(key).text).toBe(body);
      refuse = false;
    }
    await vi.waitFor(() =>
      expect(composerDrafts.read(source).sendPending).toBeFalsy(),
    );
    await draftPersistence.flush();
    await new Promise(setImmediate);
    const now = composerDrafts.read(key);
    const saved = new Map(parseDraftSnapshot(disk)!.composers).get(key);
    if (source !== key) expect(composerDrafts.hasContent(source)).toBe(false);
    const independent =
      scenario === "replacement" ||
      scenario === "resend" ||
      scenario === "replaced after save";
    const expected =
      scenario.startsWith("edited") || added
        ? "Later\n\nOriginal"
        : independent || scenario === "retyped after save"
          ? "Original\n\nOriginal"
          : scenario === "discard"
            ? ""
            : body;
    expect(now.text).toBe(expected);
    expect(saved?.text ?? "").toBe(expected);
    const count =
      scenario === "discard"
        ? 0
        : independent ||
            added ||
            addedBefore ||
            scenario === "reselected before save"
          ? 2
          : original.attachments.length;
    if (added || addedBefore) {
      expect(now.attachments[0].id).toBe("new-choice");
      expect(saved?.attachments[0].id).toBe("new-choice");
    }
    expect(now.attachments).toHaveLength(count);
    expect(saved?.attachments ?? []).toHaveLength(count);
    if (reselect) {
      expect(now.attachments[0].id).toBe(replacement);
      expect(saved?.attachments[0].id).toBe(replacement);
    }
    if (count && scenario !== "reselected then discard")
      expect(now.attachments.at(-1)).toMatchObject({
        name: "note.txt",
        recovered: true,
      });
    if (
      scenario === "original" ||
      scenario === "added before save" ||
      scenario === "removed before save"
    )
      expect(draftTextEdit(now)).toBe(selection);
    expect(a.queued).toEqual([]);
    expect(editor(Composer, b).input.value).toBe("Other");
    expect(
      invoke.mock.calls.filter(([command]) => command === "session_prompt"),
    ).toHaveLength(1);
  },
);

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
    const frozen = [...existing.map(() => false), true];
    expect(during.edits).toEqual(frozen);
    expect(during.removals).toEqual(frozen);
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
    const released = editor(Composer, thread);
    expect(released.input.value).toBe(active);
    expect(released.edits).toEqual(expected.map(() => false));
    expect(released.removals).toEqual(expected.map(() => false));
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

it.each([
  ["cancelled", "stopped"],
  ["refusal", "failed"],
  ["end_turn", "no_result"],
] as const)(
  "keeps the first queued draft paused when %s arrives during the pending save",
  async (stopReason, pause) => {
    const { Composer } = await import("./Composer");
    const { threads } = await import("../runtime/sessions");
    const { applyTurnEnd } = await import("../runtime/session_projection");
    const { composerDrafts, draftPersistence } =
      await import("../runtime/drafts");
    const { DRAFT_STORAGE_KEY } = await import("../runtime/draft_storage");
    const thread = threads.markOpenFailed(
      "a:/p:turn",
      "a",
      "/p",
      "turn",
      "fixture",
    );
    thread.openError = null;
    thread.connectionId = "connection";
    thread.running = true;
    const key = "session:" + thread.key;
    const draft = "Wait for my turn";
    const blocks = [{ type: "text", text: draft }];
    let waiting = false;
    let resume!: () => void;
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let saved: unknown = null;
    invoke.mockImplementation(async (command, args) => {
      if (command === "session_prompt") return { status: "accepted" };
      if (command === "settings_set" && args.key === DRAFT_STORAGE_KEY) {
        if (args.value.composers[key]?.sendPending && !waiting) {
          waiting = true;
          await gate;
        }
        saved = structuredClone(args.value);
      }
      return null;
    });
    await draftPersistence.load();
    editor(Composer, thread).type(draft);
    await draftPersistence.flush();
    const { send } = editor(Composer, thread);
    expect(send.disabled).toBe(false);
    send.onClick();
    await vi.waitFor(() => expect(waiting).toBe(true));
    expect(thread.queued).toEqual([]);
    applyTurnEnd(thread, { stopReason });
    expect(thread.queuePaused).toBe(pause);
    resume();
    await vi.waitFor(() => expect(composerDrafts.read(key).text).toBe(""));
    await draftPersistence.flush();
    const prompts = () =>
      invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt");
    expect(prompts()).toHaveLength(0);
    expect(thread.queued).toEqual([blocks]);
    expect(thread.queuePaused).toBe(pause);
    expect(saved).toMatchObject({
      queues: { [thread.key]: { blocks: [blocks] } },
    });
    const button = editor(Composer, thread).resume!;
    expect(button.disabled).toBe(false);
    button.onClick();
    await vi.waitFor(() => expect(prompts()).toHaveLength(1));
    expect(prompts()[0][1].content).toEqual(blocks);
    await draftPersistence.flush();
  },
);

it("explains a parked send after dismissing the old notice, even after removing the last queued item", async () => {
  const { Composer } = await import("./Composer");
  const { composerDrafts } = await import("../runtime/drafts");
  const { freshThreadState } = await import("../runtime/session_projection");
  const { COMPOSER_CONTROLS: C } = await import("../runtime/composer_strings");
  const thread = freshThreadState("parked-feedback", "a", "/fixture", "cold");
  thread.identity = "established";
  thread.historicalOutcomeUnknown = true;
  thread.historicalOutcomeRestored = "parked";
  thread.queuePaused = "stopped";
  thread.queued = [[{ type: "text", text: "Held input" }]];
  const key = `session:${thread.key}`;
  const message = C.pausedAfterHistoricalUnknown;
  composerDrafts.update(key, () => ({ text: "New draft", attachments: [] }));
  try {
    expect(editor(Composer, thread).html).not.toContain(message);
    thread.historicalOutcomeNoticeAcknowledged = true;
    const parked = editor(Composer, thread);
    expect(parked.html).toContain(C.addQueued);
    expect(parked.send.disabled).toBe(true);
    expect(parked.html).toContain(message);
    expect(parked.html).not.toContain(STRINGS.repair.queuePaused);
    expect(parked.html.split(message)).toHaveLength(2);
    expect(parked.html).not.toContain(C.newSendAfterHistoricalUnknown);
    thread.queued = [];
    const removed = editor(Composer, thread);
    expect(removed.html).toContain(message);
    expect(removed.html).not.toContain(C.newSendAfterHistoricalUnknown);
    expect(composerDrafts.read(key).text).toBe("New draft");
    thread.openError = "Cannot open this conversation";
    expect(editor(Composer, thread).html).not.toContain(message);
    thread.openError = null;
    thread.historicalOutcomeRestored = "idle";
    expect(editor(Composer, thread).html).not.toContain(message);
    expect(invoke.mock.calls.some(([cmd]) => cmd === "session_prompt")).toBe(
      false,
    );
  } finally {
    composerDrafts.clear(key);
  }
});

it.each(["unchanged", "replaced", "failed"] as const)(
  "only releases the original pause across a file check (%s)",
  async (scenario) => {
    const { Composer } = await import("./Composer");
    const { threads } = await import("../runtime/sessions");
    const { composerDrafts, draftPersistence } =
      await import("../runtime/drafts");
    const { pauseQueue } = await import("../runtime/queue");
    await draftPersistence.load();
    const thread = threads.markOpenFailed(
      "a:/p:file",
      "a",
      "/p",
      "file",
      "fixture",
    );
    thread.openError = null;
    thread.connectionId = "connection";
    pauseQueue(thread, scenario === "failed" ? "failed" : "work_disabled");
    let pending = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    invoke.mockImplementation(async (cmd) => {
      if (cmd === "draft_attachment_check" && !pending) {
        pending = true;
        await gate;
      }
      if (cmd === "session_prompt") return { status: "accepted" };
      return null;
    });
    const key = "session:" + thread.key;
    const file = { name: "report.txt", uri: "file:///p/report.txt" };
    composerDrafts.update(key, () => ({
      text: "Checked report",
      attachments: [
        { id: "file", kind: "file", deliveryMode: "location", ...file },
      ],
    }));
    await draftPersistence.flush();
    const view = editor(Composer, thread);
    expect(view.send.disabled).toBe(false);
    view.send.onClick();
    await vi.waitFor(() => expect(pending).toBe(true));
    if (scenario === "replaced") {
      threads.updateWork(thread.cwd, {}, false);
      threads.updateWork(thread.cwd, {}, true);
      expect(thread.queuePaused).toBe("work_disabled");
    }
    release();
    await vi.waitFor(() => expect(composerDrafts.read(key).text).toBe(""));
    await draftPersistence.flush();
    const prompts = invoke.mock.calls.filter(
      ([cmd]) => cmd === "session_prompt",
    );
    const content = [
      { type: "text", text: "Checked report" },
      { type: "resource_link", ...file },
    ];
    if (scenario === "replaced") {
      expect(prompts).toHaveLength(0);
      expect(thread.queued).toEqual([content]);
      expect(thread.queuePaused).toBe("work_disabled");
    } else {
      expect(prompts).toHaveLength(1);
      expect(prompts[0][1].content).toEqual(content);
      expect(thread.queued).toEqual([]);
    }
  },
);

it.each([
  "before click",
  "checking attachment",
  "saving queue",
  "permission last",
] as const)(
  "requires a send decision after confirming permissions (%s)",
  async (when) => {
    const { Composer } = await import("./Composer");
    const { threads, normalizeConfigOptions } =
      await import("../runtime/sessions");
    const { composerDrafts, draftPersistence } =
      await import("../runtime/drafts");
    const { DRAFT_STORAGE_KEY } = await import("../runtime/draft_storage");
    const { pauseQueue } = await import("../runtime/queue");
    await draftPersistence.load();
    const thread = threads.markOpenFailed(
      "a:/p:permission",
      "a",
      "/p",
      "permission",
      "fixture",
    );
    thread.openError = null;
    thread.connectionId = "connection";
    const modes = (currentValue: string) => [
      {
        id: "mode",
        name: "Mode",
        category: "mode",
        type: "select",
        currentValue,
        options: [
          { value: "ask", name: "Ask" },
          { value: "review", name: "Review" },
        ],
      },
    ];
    thread.permissionConfigId = "mode";
    thread.permissionState = "ready";
    thread.configOptions = normalizeConfigOptions(modes("ask"));
    pauseQueue(thread, "stopped");
    const channel = threads as unknown as {
      applyChannelEvent(key: string, event: unknown): void;
    };
    const reportPermission = () => {
      for (const permissionState of ["changing", "ready"])
        channel.applyChannelEvent(thread.key, {
          kind: "permissionState",
          permissionConfigId: "mode",
          permissionState,
        });
    };
    let confirm!: () => void;
    const decision = new Promise<void>((resolve) => {
      confirm = resolve;
    });
    let waiting = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    invoke.mockImplementation(async (cmd, args) => {
      if (cmd === "session_set_config") {
        if (when === "permission last") await decision;
        if (when !== "saving queue") reportPermission();
        return {
          configOptions: modes(args.value),
          configCheck: { status: "ready", issues: [], current: {} },
          permissionConfigId: "mode",
          permissionState: "ready",
          service: null,
        };
      }
      if (
        !waiting &&
        (((when === "checking attachment" || when === "permission last") &&
          cmd === "draft_attachment_check") ||
          (when === "saving queue" &&
            cmd === "settings_set" &&
            args.key === DRAFT_STORAGE_KEY &&
            args.value.queues[thread.key]?.blocks.length === 1))
      ) {
        waiting = true;
        await gate;
      }
      if (cmd === "session_prompt") return { status: "accepted" };
      return null;
    });
    const key = "session:" + thread.key;
    const file = { name: "report.txt", uri: "file:///p/report.txt" };
    const text = "Review report";
    composerDrafts.update(key, () => ({
      text,
      attachments: [
        { id: "file", kind: "file", deliveryMode: "location", ...file },
      ],
    }));
    await draftPersistence.flush();
    const change = async () => {
      await threads.setConfig(thread.key, "mode", "review");
      if (when === "saving queue") reportPermission();
      expect(thread.permissionState).toBe("ready");
      expect(thread.configOptions[0].currentValue).toBe("review");
      expect(thread.queuePaused).toBe("stopped");
    };
    if (when === "before click") await change();
    const view = editor(Composer, thread);
    expect(view.send.disabled).toBe(false);
    view.send.onClick();
    if (when !== "before click") {
      try {
        await vi.waitFor(() => expect(waiting).toBe(true));
        if (when === "saving queue") {
          const holding = editor(Composer, thread);
          expect(holding.edits).toEqual([true]);
          expect(holding.removals).toEqual([true]);
        }
        if (when === "permission last") {
          const pending = change();
          expect(thread.configuring).toBe(true);
          release();
          await new Promise<void>((done) => setTimeout(done, 0));
          expect(
            invoke.mock.calls.some(([cmd]) => cmd === "session_prompt"),
          ).toBe(false);
          confirm();
          await pending;
        } else await change();
      } finally {
        confirm();
        release();
      }
    }
    await vi.waitFor(() => expect(composerDrafts.read(key).text).toBe(""));
    await draftPersistence.flush();
    const prompts = () =>
      invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt");
    const content = [
      { type: "text", text },
      { type: "resource_link", ...file },
    ];
    if (when !== "before click") {
      expect(prompts()).toHaveLength(0);
      expect(thread.queued).toEqual([content]);
      expect(thread.queuePaused).toBe("stopped");
      const held = editor(Composer, thread);
      expect(held.edits).toEqual([false]);
      expect(held.removals).toEqual([false]);
      await threads.continueQueue(thread.key);
      await draftPersistence.flush();
    }
    expect(prompts()).toHaveLength(1);
    expect(prompts()[0][1].content).toEqual(content);
    expect(thread.queued).toEqual([]);
  },
);

it("keeps long previews in a single ordered list separate from the input and stop action", async () => {
  const { Composer } = await import("./Composer");
  const { freshThreadState } = await import("../runtime/session_projection");
  const thread = freshThreadState("long", "a", "/work", "one");
  thread.identity = "established";
  thread.connectionId = "active";
  thread.running = true;
  const body = "draft line\n".repeat(42);
  thread.queued = ["first", "second"].map((end) => [
    { type: "text", text: body + end },
  ]);
  const { html } = editor(Composer, thread);
  const list = html.match(/<ol class="queue-items">([\s\S]*?)<\/ol>/)?.[1];
  expect(list).toBeDefined();
  expect(list!.match(/<li class="queued">/g)).toHaveLength(2);
  expect(list!.match(/<details class="queue-message-preview">/g)).toHaveLength(
    2,
  );
  expect(list!.match(/class="queue-message-full" tabIndex="0"/gi)).toHaveLength(
    2,
  );
  expect(list).toContain(body + "first");
  expect(list).toContain(body + "second");
  expect(list!.indexOf(body + "first")).toBeLessThan(
    list!.indexOf(body + "second"),
  );
  expect(html.slice(html.indexOf("</ol>"))).toContain("<textarea");
  expect(html.slice(html.indexOf("</ol>"))).toContain('class="c-stop"');
});

it.each(
  ["model", "thought_level"].flatMap((category) =>
    [
      "unchanged",
      "before click",
      "checking attachment",
      "reply last",
      "saving input",
      "saving queue",
    ].map((when) => ({
      category,
      when,
    })),
  ),
)(
  "keeps an established send with the clicked $category ($when)",
  async ({ category, when }) => {
    const { Composer } = await import("./Composer");
    const { threads, normalizeConfigOptions } =
      await import("../runtime/sessions");
    const { composerDrafts, draftPersistence } =
      await import("../runtime/drafts");
    const { DRAFT_STORAGE_KEY } = await import("../runtime/draft_storage");
    await draftPersistence.load();
    const thread = threads.markOpenFailed(
      "a:/p:choice",
      "a",
      "/p",
      "choice",
      "fixture",
    );
    thread.openError = null;
    thread.connectionId = "connection";
    const option = (currentValue: string) => [
      {
        id: category,
        name: category,
        category,
        type: "select",
        currentValue,
        options: [
          { value: "first", name: "First" },
          { value: "second", name: "Second" },
        ],
      },
    ];
    const check = (value: string) => ({
      status: "ready" as const,
      issues: [],
      current: { choices: [{ id: category, category, type: "select", value }] },
      protectedIds: [category],
    });
    thread.configOptions = normalizeConfigOptions(option("first"));
    thread.configCheck = check("first");
    if (when === "saving queue") {
      const { pauseQueue } = await import("../runtime/queue");
      pauseQueue(thread, "stopped");
    }
    const key = "session:" + thread.key;
    const file = { name: "report.txt", uri: "file:///p/report.txt" };
    const text = "Review report";
    const attachments = [
      {
        id: "file",
        kind: "file" as const,
        deliveryMode: "location" as const,
        ...file,
      },
    ];
    composerDrafts.update(key, () => ({ text, attachments }));
    await draftPersistence.flush();
    const send = vi.spyOn(threads, "send");
    let confirm!: () => void;
    const decision = new Promise<void>((resolve) => {
      confirm = resolve;
    });
    let waiting = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    invoke.mockImplementation(async (cmd, args) => {
      if (cmd === "session_set_config") {
        if (when === "reply last") await decision;
        return {
          configOptions: option(args.value),
          configCheck: check(args.value),
          permissionConfigId: null,
          permissionState: "ready",
          service: null,
        };
      }
      if (
        !waiting &&
        (((when === "checking attachment" || when === "reply last") &&
          cmd === "draft_attachment_check") ||
          (when === "saving input" &&
            cmd === "settings_set" &&
            args.key === DRAFT_STORAGE_KEY &&
            args.value.composers[key]?.sendPending) ||
          (when === "saving queue" &&
            cmd === "settings_set" &&
            args.key === DRAFT_STORAGE_KEY &&
            args.value.queues[thread.key]?.blocks.length === 1))
      ) {
        waiting = true;
        await gate;
      }
      if (cmd === "session_prompt") return { status: "accepted" };
      return null;
    });
    const change = async () => {
      await threads.setConfig(thread.key, category, "second");
      expect(thread.configCheck).toMatchObject(check("second"));
      expect(thread.configOptions[0].currentValue).toBe("second");
    };
    const offers = () =>
      invoke.mock.calls
        .filter(([cmd]) => cmd === "session_prompt")
        .map(([, args]) => args);
    const click = () => {
      const view = editor(Composer, thread);
      expect(view.send.disabled).toBe(false);
      view.send.onClick();
    };
    if (when === "before click") await change();
    click();
    if (when !== "unchanged" && when !== "before click") {
      try {
        await vi.waitFor(() => expect(waiting).toBe(true));
        expect(offers()).toEqual([]);
        if (when === "reply last") {
          const updating = change();
          release();
          await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
          expect(offers()).toEqual([]);
          confirm();
          await updating;
          await expect(send.mock.results[0].value).rejects.toThrow(
            "发送设置已变化，消息尚未发送，请核对后再试",
          );
        } else await change();
      } finally {
        confirm();
        release();
      }
      await new Promise<void>((done) => setTimeout(done, 0));
      await draftPersistence.flush();
      expect(offers().map((offer) => offer.expectedCurrent)).toEqual([]);
      if (when === "saving queue") {
        expect(thread.queuePaused).toBe("stopped");
        expect(thread.queued).toHaveLength(1);
        expect(composerDrafts.read(key).text).toBe("");
        await threads.continueQueue(thread.key);
      } else {
        expect(thread.queued).toEqual([]);
        const remaining = composerDrafts.read(key);
        expect(remaining).toMatchObject({ text, attachments });
        expect(remaining.sendPending).not.toBe(true);
        click();
      }
    }
    await vi.waitFor(() => expect(offers()).toHaveLength(1));
    await draftPersistence.flush();
    expect(offers()[0]).toMatchObject({
      expectedCurrent: check(when === "unchanged" ? "first" : "second").current,
      content: [
        { type: "text", text },
        { type: "resource_link", ...file },
      ],
    });
    expect(composerDrafts.read(key).text).toBe("");
    expect(thread.queued).toEqual([]);
  },
);
it("keeps the revised meeting and the other same-name invitation across a late unknown save and two reopens", async () => {
  const { Composer } = await import("./Composer");
  const { threads } = await import("../runtime/sessions");
  const { composerDrafts, draftPersistence } =
    await import("../runtime/drafts");
  const { DRAFT_STORAGE_KEY } = await import("../runtime/draft_storage");
  const { addPickedAttachments } =
    await import("../runtime/composer_attachment_import");
  const { filePathUri } = await import("../runtime/file_paths");
  const id = "a:/p:meeting";
  const key = "session:" + id;
  const first = "会议改期通知，周五 14:00 见。";
  const revised = "会议改期通知，周五 16:00 见。";
  const name = "邀请函.txt";
  const east = "/东区/" + name;
  const west = "/西区/" + name;
  const pick = (path: string) =>
    addPickedAttachments(key, [path], false, (reason) => {
      throw new Error(String(reason));
    });
  let disk: unknown = null;
  let waiting = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "session_prompt") {
      args.admissionChannel.onmessage({ receiptId: 19, phase: "waiting" });
      return { status: "unknown" };
    }
    if (cmd === "settings_get" && args.key === DRAFT_STORAGE_KEY)
      return structuredClone(disk);
    if (cmd === "settings_set" && args.key === DRAFT_STORAGE_KEY) {
      const queue = args.value.queues[id];
      if (!waiting && queue?.outcomeUnknown && queue.uncertainIndex === 0) {
        waiting = true;
        await gate;
      }
      disk = structuredClone(args.value);
    }
    return cmd === "session_index_list" ? [] : null;
  });
  await draftPersistence.load();
  const thread = threads.markOpenFailed(id, "a", "/p", "meeting", "fixture");
  thread.openError = null;
  thread.connectionId = "owned";
  editor(Composer, thread).type(first);
  await pick(east);
  const old = composerDrafts.read(key).attachments[0];
  editor(Composer, thread).send.onClick();
  try {
    await vi.waitFor(() => expect(waiting).toBe(true));
    const held = editor(Composer, thread);
    expect(held.input.disabled).toBe(false);
    held.type(revised);
    held.removeAttachment(old.id);
    expect(composerDrafts.read(key).attachments).toEqual([]);
    await pick(west);
  } finally {
    release();
  }
  const replacement = composerDrafts.read(key).attachments[0].id;
  expect(replacement).not.toBe(old.id);
  await vi.waitFor(() =>
    expect(composerDrafts.read(key).sendPending).toBeFalsy(),
  );
  await draftPersistence.flush();
  const reopen = async () => {
    vi.resetModules();
    const restored = await import("../runtime/drafts");
    await restored.draftPersistence.load();
    const { threads: store } = await import("../runtime/sessions");
    const s = store.markOpenFailed(id, "a", "/p", "meeting", "fixture");
    s.openError = null;
    s.connectionId = "reopened";
    const { Composer: Cold } = await import("./Composer");
    return { ...restored, s, store, view: editor(Cold, s) };
  };
  const cold = await reopen();
  expect(cold.view.input.disabled).toBe(false);
  expect(cold.view.input.value).toBe(revised);
  expect(cold.composerDrafts.read(key).attachments).toMatchObject([
    { id: replacement, name, uri: filePathUri(west), recovered: true },
  ]);
  expect(cold.s.uncertainPrompt).toMatchObject([
    { type: "text", text: first },
    { name, uri: filePathUri(east) },
  ]);
  expect(cold.s.queued).toEqual([cold.s.uncertainPrompt]);
  expect(cold.s.queuePaused).toBeTruthy();
  expect(cold.store.canContinueQueue(cold.s)).toBe(false);
  const queue = cold.view.html.match(
    /<ol class="queue-items">([\s\S]*?)<\/ol>/,
  )?.[1];
  expect(queue).toContain(east);
  expect(queue?.match(/<summary[^>]*>(.*?)<\/summary>/)?.[1]).toBe(first);
  expect(queue).not.toContain(west);
  const followup = revised + "请提前五分钟到场。";
  cold.view.type(followup);
  await cold.draftPersistence.flush();
  const next = await reopen();
  expect(next.view.input.value).toBe(followup);
  expect(next.s.queued).toEqual(cold.s.queued);
  expect(next.s.queuePaused).toBeTruthy();
  expect(next.composerDrafts.read(key).attachments).toMatchObject([
    { id: replacement, name, uri: filePathUri(west), recovered: true },
  ]);
  expect(
    invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
  ).toHaveLength(1);
});

it.each(["withdraw", "replace", "retry"] as const)(
  "keeps the unsent limit warning only on the rejected queue entry after %s",
  async (action) => {
    const { Composer } = await import("./Composer");
    const { threads } = await import("../runtime/sessions");
    const { draftPersistence } = await import("../runtime/drafts");
    const { SENDING_STRINGS } = await import("../runtime/sending_strings");
    const warning = SENDING_STRINGS.computeHold.limits;
    const thread = threads.markOpenFailed(
      "a:/p:limits",
      "a",
      "/p",
      "limits",
      "fixture",
    );
    thread.openError = null;
    thread.connectionId = "owned";
    const input: PromptBlock[] = [{ type: "text", text: "Handout" }];
    let calls = 0;
    invoke.mockImplementation(async (command) => {
      if (command === "session_prompt") {
        if (++calls === 1)
          return { status: "rejected", reason: "compute_limits" };
        return { status: "accepted" };
      }
      return command === "session_index_list" ? [] : null;
    });
    await draftPersistence.load();
    await expect(threads.send(thread.key, input)).resolves.toMatchObject({
      status: "rejected",
      reason: "compute_limits",
    });
    const warnsInThread = () =>
      thread.items.some(
        (item) => item.kind === "notice" && item.message === warning,
      );
    const warningVisible = () =>
      warnsInThread() || editor(Composer, thread).html.includes(warning);
    expect(warningVisible()).toBe(true);
    expect(thread.queued[0]).toBe(input);
    if (action !== "retry") {
      const other = structuredClone(input);
      if (action === "replace") threads.replaceQueued(thread.key, input, other);
      else {
        await threads.send(thread.key, other);
        expect(warningVisible()).toBe(true);
        threads.dequeue(thread.key, 0, input);
      }
      expect(thread.queued).toEqual([other]);
      expect(warningVisible()).toBe(false);
    }
    expect(calls).toBe(1);
    await threads.continueQueue(thread.key);
    expect(calls).toBe(2);
    expect(thread.queued).toHaveLength(0);
    expect(warningVisible()).toBe(false);
    expect(thread.items.filter((item) => item.kind === "user")).toHaveLength(1);
    await draftPersistence.flush();
  },
);
