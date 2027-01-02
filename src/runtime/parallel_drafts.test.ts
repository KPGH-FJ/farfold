import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createDraftSqliteFixture,
  draftSqliteAvailable,
} from "./draft_sqlite.test-support";
import { emitOpeningHeader } from "./session_open_test_fixture";
import type { ComposerDraft } from "./drafts";
import type { PromptBlock } from "./session_types";
import type { PromptAdmission } from "./queue";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useState: vi.fn(react.useState) };
});
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));
const agentId = "selected";
const cwd = "/owned";
const service = { id: "original", model: "picked", revision: "same-revision" };
let drafts: typeof import("./drafts");
let runtime: typeof import("./parallel_drafts");
let threads: typeof import("./sessions").threads;
type Prompt = {
  args: {
    sessionId: string;
    connectionId: string;
    content: PromptBlock[];
    promptToken: string;
    admissionChannel: { onmessage: (x: unknown) => void };
  };
  resolve: (v: PromptAdmission) => void;
};
let prompts: Prompt[];
let cancel: ((receiptId: number) => Promise<unknown>) | undefined;
let duringClose: (() => void) | undefined;
let beforeWrite: (() => Promise<void>) | undefined;
let db: ReturnType<typeof createDraftSqliteFixture>;
const calls = (name: string) =>
  invoke.mock.calls
    .filter(([key]) => key === name)
    .map(([, payload]) => payload);
const editor = () => drafts.composerDrafts.read("new");
const saved = () => drafts.composerDrafts.preserved();
async function load() {
  vi.resetModules();
  drafts = await import("./drafts");
  runtime = await import("./parallel_drafts");
  threads = (await import("./sessions")).threads;
  await drafts.draftPersistence.load();
}
beforeEach(async () => {
  if (!draftSqliteAvailable) return;
  prompts = [];
  cancel = undefined;
  duringClose = undefined;
  beforeWrite = undefined;
  db = createDraftSqliteFixture();
  let id = 0;
  invoke.mockReset().mockImplementation(async (command, args) => {
    if (command === "settings_get")
      return args.key === db.key ? JSON.parse(db.read() ?? "null") : null;
    if (command === "settings_set") {
      if (args.key === db.key) {
        if (beforeWrite) await beforeWrite();
        db.write(args.value);
      }
      return;
    }
    if (command === "compute_prepare")
      return {
        kind: "prepared",
        reference: "once-" + args.input.id,
        agentId,
        cwd,
        service,
      };
    if (command === "session_open") {
      const n = ++id;
      const reply = {
        cwd,
        nativeSessionId: "new-" + n,
        connectionId: "conn-" + n,
        resumed: false,
        service: {
          id: service.id,
          model: service.model,
          fingerprint: "expected",
        },
        serviceBinding: { revision: service.revision },
        configOptions: [],
        configCheck: { status: "ready", issues: [], current: { choices: [] } },
      };
      emitOpeningHeader(args, reply);
      return reply;
    }
    if (command === "session_prompt")
      return new Promise((resolve) => prompts.push({ args, resolve }));
    if (command === "session_prompt_cancel")
      return cancel
        ? cancel(args.receiptId)
        : { receiptId: args.receiptId, outcome: "cancelledBeforeOffer" };
    if (command === "session_close") duringClose?.();
    if (command === "draft_attachment_check") return null;
    return [];
  });
  await load();
  Object.assign(drafts.newConversationChoice, {
    agentId,
    cwd,
    service,
    config: {},
  });
});
afterEach(async () => {
  if (!draftSqliteAvailable) return;
  try {
    await drafts.draftPersistence.flush();
  } finally {
    db.close();
  }
});

async function send(text: string, automatic: boolean, file?: string) {
  const phases: string[] = [];
  const attachment = file && {
    kind: "file" as const,
    id: "attached",
    name: file,
    uri: "file:///owned/" + file,
    deliveryMode: "location" as const,
  };
  const draft: ComposerDraft = {
    text,
    attachments: attachment ? [attachment] : [],
    sendPending: true,
  };
  drafts.composerDrafts.update("new", () => draft);
  const controller = new AbortController();
  const blocks: PromptBlock[] = [{ type: "text", text }];
  if (attachment)
    blocks.push({
      type: "resource_link",
      name: attachment.name,
      uri: attachment.uri,
    });
  const index = prompts.length;
  const job = async () => {
    if (automatic) {
      const { sendAutomaticConversation } = await import("./task_intent");
      return sendAutomaticConversation({
        onPhase: (phase) => phases.push(phase),
        blocks,
        draft,
        cwd,
        current: () => true,
        signal: controller.signal,
      });
    }
    const { sendPreparedDraft } =
      await import("../components/sendPreparedDraft");
    const state = await threads.open({
      agentId,
      cwd,
      fresh: true,
      service,
      serviceRevision: service.revision,
      draftIntent: { id: crypto.randomUUID(), attempt: 1 },
    });
    await sendPreparedDraft({
      key: state.key,
      submittedDraft: draft,
      blocks,
      requireAvailable: () => {},
      requireTarget: () => {},
      handedOffKeys: new Set(),
      interrupted: () => false,
      abandoned: () => false,
    });
    return state.key;
  };
  const result = job().then(
    (key) => ({ key }),
    (error) => ({ error }),
  );
  await vi.waitFor(() => expect(prompts.length).toBe(index + 1));
  const prompt = prompts[index];
  const waiting = () =>
    prompt.args.admissionChannel.onmessage({
      receiptId: 11 + index,
      phase: "waiting",
    });
  return { controller, result, phases, ...prompt, waiting };
}

it.skipIf(!draftSqliteAvailable).each([false, true])(
  "keeps two independently cancellable first sends, first automatic=%s",
  async (automatic) => {
    const first = await send("first", automatic);
    expect(runtime.canSeparateDraft(editor())).toBe(false);
    first.waiting();
    expect(runtime.canSeparateDraft(editor())).toBe(true);
    const remount = vi.fn(() => first.controller.abort());
    await runtime.separateDraft(editor(), remount);
    expect(remount).toHaveBeenCalledOnce();
    const [key, held] = saved()[0];
    expect(held.pendingConversation?.nativeSessionId).toBe(
      first.args.sessionId,
    );
    expect(runtime.retainedSend(held)).toBe("waiting");
    expect(editor().text).toBe("");
    expect(calls("session_prompt_cancel")).toHaveLength(0);
    expect(calls("compute_cancel_preparation")).toHaveLength(0);
    const second = await send("second", !automatic);
    second.waiting();
    expect(first.args.connectionId).not.toBe(second.args.connectionId);
    expect(first.args.promptToken).not.toBe(second.args.promptToken);
    await runtime.cancelRetainedSend(held);
    expect(runtime.retainedSend(held)).toBe("withdrawing");
    await expect(runtime.cancelRetainedSend(held)).rejects.toThrow();
    expect(calls("session_prompt_cancel")).toMatchObject([
      {
        sessionId: first.args.sessionId,
        connectionId: first.args.connectionId,
        promptToken: first.args.promptToken,
        receiptId: 11,
      },
    ]);
    first.resolve({ status: "rejected", reason: "send_wait_cancelled" });
    await first.result;
    expect(saved()).toHaveLength(1);
    expect(drafts.composerDrafts.read(key)).toMatchObject({
      text: "first",
      sendPending: false,
      savedChoice: { service },
    });
    expect(editor()).toMatchObject({
      text: "second",
      sendPending: true,
      pendingConversation: { nativeSessionId: second.args.sessionId },
    });
    await expect(runtime.cancelRetainedSend(held)).rejects.toThrow();
    second.resolve({ status: "accepted" });
    expect(await second.result).toHaveProperty("key");
    expect(editor().text).toBe("");
    expect(calls("session_prompt").map((x) => x.content)).toEqual([
      [{ type: "text", text: "first" }],
      [{ type: "text", text: "second" }],
    ]);
    expect(calls("session_prompt_cancel")).toHaveLength(1);
    await drafts.draftPersistence.flush();
    await load();
    expect(saved()[0][1]).toMatchObject({
      text: "first",
      sendPending: false,
      savedChoice: { service },
    });
    expect(calls("session_prompt")).toHaveLength(2);
  },
);

it.skipIf(!draftSqliteAvailable)(
  "retains only the original target on unknown admission, even after editing the other draft and restarting",
  async () => {
    const first = await send("same words", true);
    first.waiting();
    await runtime.separateDraft(editor(), () => first.controller.abort());
    const second: ComposerDraft = {
      text: "same words",
      attachments: [
        {
          id: "note",
          kind: "file",
          name: "own.txt",
          uri: "file:///owned/own.txt",
          deliveryMode: "location",
        },
      ],
    };
    drafts.composerDrafts.update("new", () => second);
    first.resolve({ status: "unknown" });
    await first.result;
    await drafts.draftPersistence.flush();
    expect(editor()).toBe(second);
    expect(runtime.retainedSend(saved()[0][1])).toBe("unknown");
    await load();
    expect(saved()[0][1].pendingConversation?.nativeSessionId).toBe(
      first.args.sessionId,
    );
    expect(editor().attachments[0]).toMatchObject({
      id: "note",
      name: "own.txt",
    });
    expect(runtime.retainedSend(saved()[0][1])).toBe("unknown");
    expect(calls("session_prompt")).toHaveLength(1);
    expect(calls("session_prompt_cancel")).toHaveLength(0);
  },
);

it.skipIf(!draftSqliteAvailable)(
  "will not detach an edited or offered request, or clear the new input on a late success",
  async () => {
    const first = await send("draft", true);
    first.waiting();
    const shown = editor();
    const remount = vi.fn();
    await expect(
      runtime.separateDraft(shown, remount, () => false),
    ).rejects.toThrow();
    first.args.admissionChannel.onmessage({ receiptId: 11, phase: "offered" });
    expect(runtime.canSeparateDraft(editor())).toBe(false);
    await expect(runtime.separateDraft(shown, remount)).rejects.toThrow();
    drafts.composerDrafts.update("new", (original) => ({
      ...original,
      text: "later edit",
    }));
    first.resolve({ status: "accepted" });
    await first.result;
    expect(editor().text).toBe("later edit");
    expect(remount).not.toHaveBeenCalled();
  },
);

it.skipIf(!draftSqliteAvailable)(
  "keeps both original input and location on write refusal, then moves it once",
  async () => {
    const original = { text: "offline", attachments: [] };
    drafts.composerDrafts.update("new", () => original);
    const remount = vi.fn();
    const unlock = db.holdWriteLock();
    try {
      await expect(runtime.separateDraft(original, remount)).rejects.toThrow();
    } finally {
      unlock();
    }
    expect(remount).not.toHaveBeenCalled();
    expect(editor()).toBe(original);
    await runtime.separateDraft(original, remount);
    expect(remount).toHaveBeenCalledOnce();
    expect(saved()).toHaveLength(1);
    await load();
    expect(saved()[0][1]).toMatchObject({
      text: "offline",
      savedChoice: { agentId, cwd, service },
    });
    expect(editor().text).toBe("");
  },
);

it.skipIf(!draftSqliteAvailable)(
  "never treats saving an active target before its queue offer as an unknown result",
  async () => {
    const { rememberPendingConversation, finishPendingConversation } =
      await import("./pending_conversation");
    const draft = { text: "first", sendPending: true, attachments: [] };
    drafts.composerDrafts.update("new", () => draft);
    const target = await threads.open({
      agentId,
      cwd,
      service,
      fresh: true,
      serviceRevision: service.revision,
    });
    const pending = await rememberPendingConversation("new", draft, target);
    try {
      expect(runtime.retainedSend(editor())).toBe("confirming");
      expect(runtime.canSeparateDraft(editor())).toBe(false);
      await expect(runtime.separateDraft(editor(), vi.fn())).rejects.toThrow();
    } finally {
      finishPendingConversation(pending, "rejected");
    }
    expect(editor().text).toBe("first");
    expect(calls("session_prompt")).toHaveLength(0);
  },
);

it.skipIf(!draftSqliteAvailable)(
  "withdraws by the original token when the first waiting receipt arrives after cancellation",
  async () => {
    const one = await send("do not deliver", true);
    one.controller.abort();
    expect(calls("session_prompt_cancel")).toHaveLength(0);
    expect(calls("compute_cancel_preparation")).toHaveLength(1);
    one.waiting();
    await vi.waitFor(() =>
      expect(calls("session_prompt_cancel")).toHaveLength(1),
    );
    expect(calls("session_prompt_cancel")[0]).toMatchObject({
      receiptId: 11,
      sessionId: one.args.sessionId,
      promptToken: one.args.promptToken,
    });
    one.resolve({ status: "rejected", reason: "send_wait_cancelled" });
    await one.result;
    expect(editor()).toMatchObject({
      text: "do not deliver",
      sendPending: false,
    });
    expect(calls("session_cancel")).toHaveLength(0);
  },
);

const originalFile = "brief.txt";
const sameText = "same title";

it.skipIf(!draftSqliteAvailable).each(
  (
    [
      "unknown then separate",
      "separate then restore",
      "restore then separate again",
    ] as const
  ).flatMap((move) =>
    (["delivered", "withdrawn"] as const).map((outcome) => ({
      move,
      outcome,
    })),
  ),
)(
  "settles a late $outcome on the exact moved input ($move)",
  async ({ move, outcome }) => {
    const prompt = await send(
      sameText,
      move !== "unknown then separate",
      originalFile,
    );
    prompt.waiting();
    const message = calls("session_open")[0].channel;
    const separate = () => runtime.separateDraft(editor(), vi.fn());
    if (move !== "unknown then separate") await separate();
    let confirm!: () => void;
    let stopping: Promise<void> | undefined;
    if (outcome === "withdrawn") {
      cancel = (receiptId) =>
        new Promise((resolve) => {
          confirm = () =>
            resolve({ receiptId, outcome: "cancelledBeforeOffer" });
        });
      const key = (await import("./conversation_key")).conversationKey(
        agentId,
        cwd,
        prompt.args.sessionId,
      );
      stopping = threads.cancel(key);
      await vi.waitFor(() => expect(confirm).toBeDefined());
    }
    prompt.resolve({ status: "unknown" });
    const result = await prompt.result;
    if (!("key" in result)) throw result.error;
    const state = threads.thread(result.key)!;
    expect(state.uncertainPrompt).toBe(state.queued[0]);
    if (move === "unknown then separate") await separate();
    const other = {
      text: sameText,
      attachments: [
        {
          kind: "file" as const,
          id: "attached",
          name: "other.txt",
          uri: "file:///owned/other.txt",
        },
      ],
    };
    drafts.composerDrafts.update("new", () => other);
    if (move !== "unknown then separate") {
      expect(await drafts.composerDrafts.restorePreserved(saved()[0][0])).toBe(
        true,
      );
      await drafts.draftPersistence.flush();
      expect(editor().pendingConversation?.nativeSessionId).toBe(
        prompt.args.sessionId,
      );
      if (move === "restore then separate again") await separate();
    }
    const all = () => [editor(), ...saved().map(([, row]) => row)];
    const original = () =>
      all().find((input) => input.attachments[0]?.name === originalFile);
    const replacement = () =>
      all().find((input) => input.attachments[0]?.name === "other.txt");
    message.onmessage({
      kind: "turnEnd",
      promptReceiptId: 12,
      stopReason: "end_turn",
    });
    expect(original()?.sendPending).toBe(true);
    expect(state.queued.length).toBe(1);
    if (outcome === "withdrawn") {
      confirm();
      await stopping;
    } else {
      message.onmessage({
        kind: "turnEnd",
        promptReceiptId: 11,
        stopReason: "end_turn",
      });
    }
    await drafts.draftPersistence.flush();
    expect.soft(state.uncertainPrompt).toBeNull();
    expect.soft(state.queued).toHaveLength(0);
    function assertSettled() {
      expect(replacement()?.text).toBe(sameText);
      expect(
        all().filter((input) => input.attachments[0]?.name === "other.txt"),
      ).toHaveLength(1);
      expect(
        all().some((input) => input.sendPending || input.pendingConversation),
      ).toBe(false);
      if (outcome === "withdrawn") {
        expect(original()?.text).toBe(sameText);
        expect(
          all().filter((input) => input.attachments[0]?.name === originalFile),
        ).toHaveLength(1);
      } else expect(original()).toBeUndefined();
    }
    assertSettled();
    await load();
    assertSettled();
    expect(calls("session_prompt")).toHaveLength(1);
    expect(calls("session_prompt_cancel")).toHaveLength(
      outcome === "withdrawn" ? 1 : 0,
    );
  },
);

it.skipIf(!draftSqliteAvailable)(
  "shows a failed cancellation even when the real cancel method resolves",
  async () => {
    const prompt = await send("only this request", false);
    prompt.waiting();
    await runtime.separateDraft(editor(), vi.fn());
    const held = saved()[0][1];
    cancel = async () => {
      throw new Error("private transport details");
    };
    await expect(runtime.cancelRetainedSend(held)).resolves.toBeUndefined();
    const React = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { PreservedDrafts } = await import("../components/PreservedDrafts");
    const { REDESIGN } = await import("./redesign_strings");
    const collapsed = renderToStaticMarkup(
      React.createElement(PreservedDrafts, { onRestore: vi.fn() }),
    );
    expect(collapsed).toContain(REDESIGN.withdrawUnconfirmed);
    expect(collapsed).not.toContain("only this request");
    vi.mocked(React.useState).mockReturnValueOnce([true, vi.fn()]);
    const markup = renderToStaticMarkup(
      React.createElement(PreservedDrafts, { onRestore: vi.fn() }),
    );
    expect(markup).not.toContain("private transport details");
    expect(markup).toContain(REDESIGN.withdrawUnconfirmed);
    expect(markup).toContain('role="alert"');
    expect(calls("session_prompt_cancel")).toHaveLength(1);
    expect(calls("session_prompt")).toHaveLength(1);
    prompt.resolve({ status: "unknown" });
    await prompt.result;
  },
);

it.skipIf(!draftSqliteAvailable)(
  "recovers the selected automatic target rather than an unrelated manual preference",
  async () => {
    Object.assign(drafts.newConversationChoice, {
      agentId: "manual",
      service: { id: "other", model: "other", revision: "other" },
      config: { reasoning: "other" },
    });
    const prompt = await send("automatic", true);
    prompt.waiting();
    await runtime.separateDraft(editor(), vi.fn());
    prompt.resolve({ status: "unknown" });
    await prompt.result;
    await drafts.draftPersistence.flush();
    await load();
    const [key, draft] = saved()[0];
    expect(draft.pendingConversation?.agentId).toBe(agentId);
    expect(await drafts.composerDrafts.restorePreserved(key)).toBe(true);
    expect(drafts.newConversationChoice).toMatchObject({
      agentId,
      cwd,
      service: { id: service.id, model: service.model },
      config: {},
    });
    expect(editor().sendPending).toBe(true);
    expect(calls("session_prompt")).toHaveLength(1);
  },
);

it
  .skipIf(!draftSqliteAvailable)
  .each(["moved", "replacement", "write failure"])(
  "settles a late delivery while restoring the original draft (%s)",
  async (mode) => {
    const prompt = await send(sameText, false, originalFile);
    prompt.waiting();
    await runtime.separateDraft(editor(), vi.fn());
    prompt.resolve({ status: "unknown" });
    await prompt.result;
    drafts.composerDrafts.update("new", () => ({
      text: "unrelated",
      attachments: [],
    }));
    await drafts.draftPersistence.flush();
    const key = saved()[0][0];
    let unblock!: () => void;
    const writing = new Promise<void>((resolve) => {
      beforeWrite = () => {
        beforeWrite = undefined;
        resolve();
        return new Promise<void>((done) => {
          unblock = done;
        });
      };
    });
    const unlock = mode === "write failure" ? db.holdWriteLock() : () => {};
    try {
      expect(await drafts.composerDrafts.restorePreserved(key)).toBe(true);
      await writing;
      expect(drafts.draftPersistence.snapshot().saving).toBe(true);
      expect(runtime.retainedSend(editor())).toBe("unknown");
      if (mode === "replacement") {
        drafts.composerDrafts.update("new", (original) => ({
          ...original,
          attachments: original.attachments.map((file) => ({
            ...file,
            uri: "file:///owned/other/brief.txt",
          })),
        }));
      }
      calls("session_open")[0].channel.onmessage({
        kind: "turnEnd",
        promptReceiptId: 11,
        stopReason: "end_turn",
      });
      unblock();
      if (mode === "write failure") {
        await expect(drafts.draftPersistence.flush()).rejects.toThrow();
        expect(drafts.draftPersistence.snapshot().error).toBeTruthy();
      }
    } finally {
      unblock?.();
      unlock();
    }
    const assertInput = () => {
      expect(saved()).toHaveLength(1);
      expect(saved()[0][1].text).toBe("unrelated");
      expect(editor().pendingConversation).toBeUndefined();
      expect(editor().sendPending).toBeFalsy();
      if (mode === "replacement")
        expect(editor()).toMatchObject({
          text: sameText,
          attachments: [
            { name: originalFile, uri: "file:///owned/other/brief.txt" },
          ],
        });
      else expect(editor()).toMatchObject({ text: "", attachments: [] });
    };
    assertInput();
    await drafts.draftPersistence.flush();
    await load();
    assertInput();
    expect(calls("session_prompt")).toHaveLength(1);
    expect(calls("session_prompt_cancel")).toHaveLength(0);
  },
);

it.skipIf(!draftSqliteAvailable)(
  "reports an unconfirmed automatic withdrawal without a second request or a false cancellation",
  async () => {
    const original = await send("pending", true);
    original.waiting();
    expect(original.phases.at(-1)).toBe("waiting");
    cancel = async () => {
      throw new Error("transport");
    };
    original.controller.abort();
    await vi.waitFor(() =>
      expect(calls("session_prompt_cancel")).toHaveLength(1),
    );
    await vi.waitFor(() => expect(original.phases.at(-1)).toBe("unconfirmed"));
    expect(editor()).toMatchObject({ text: "pending", sendPending: true });
    original.args.admissionChannel.onmessage({
      receiptId: 11,
      phase: "offered",
    });
    expect(original.phases.at(-1)).toBe("confirming");
    original.resolve({ status: "unknown" });
    await original.result;
    expect(editor()).toMatchObject({ text: "pending", sendPending: true });
    expect(calls("session_prompt")).toHaveLength(1);
    expect(calls("session_close")).toHaveLength(0);
  },
);

it
  .skipIf(!draftSqliteAvailable)
  .each([
    "empty",
    "other notice",
    "unknown permission",
    "unknown history",
    "other pause",
    "disconnected",
    "other input",
    "stale draft",
    "still busy",
    "unknown activity",
    "save failure",
    "reconnected",
    "changed during close",
    "edited during close",
    "manual",
  ] as const)(
  "retires only an exact retained automatic draft after a definitive late withdrawal (%s)",
  async (mode) => {
    const original = await send("earlier", mode !== "manual", "first.txt");
    original.waiting();
    await runtime.separateDraft(editor(), vi.fn());
    const [draftKey, held] = saved()[0];
    let finish!: () => void;
    cancel = (receiptId) =>
      new Promise((resolve) => {
        finish = () => resolve({ receiptId, outcome: "cancelledBeforeOffer" });
      });
    const withdrawing = runtime.cancelRetainedSend(held);
    await vi.waitFor(() => expect(finish).toBeDefined());
    original.resolve({ status: "unknown" });
    const result = await original.result;
    if (!("key" in result)) throw result.error;
    const target = threads.thread(result.key)!;
    expect(target.uncertainPrompt).toBe(target.queued[0]);
    expect(runtime.retainedSend(held)).toBe("unknown");
    expect(calls("session_close")).toHaveLength(0);
    const note = {
      kind: "notice" as const,
      id: "another",
      message: "keep this notice",
      time: 1,
    };
    if (mode === "other notice") target.items.push(note);
    if (mode === "unknown permission") target.permissionState = "unknown";
    if (mode === "unknown history") target.historicalOutcomeUnknown = true;
    if (mode === "other pause") target.queuePaused = "work_disabled";
    if (mode === "unknown activity")
      target.compactionActivity = {
        sessionId: target.nativeSessionId,
        connectionId: target.connectionId!,
        compactionIds: [],
        processEnded: true,
        uncertain: true,
      };
    if (mode === "other input")
      drafts.composerDrafts.update("session:" + target.key, () => ({
        text: "unfinished",
        attachments: [],
      }));
    if (mode === "disconnected") target.connectionLost = true;
    if (mode === "still busy") target.configuring = true;
    if (mode === "stale draft")
      drafts.composerDrafts.update(draftKey, (input) => ({
        ...input,
        pendingConversation: { ...input.pendingConversation! },
      }));
    drafts.composerDrafts.update("new", () => ({
      text: "later",
      attachments: [],
    }));
    await drafts.draftPersistence.flush();
    if (mode === "reconnected")
      beforeWrite = async () => {
        target.connectionId = "replacement";
      };
    if (mode === "changed during close")
      duringClose = () => {
        target.connectionId = "replacement";
      };
    if (mode === "edited during close")
      duringClose = () => {
        drafts.composerDrafts.update("session:" + target.key, () => ({
          text: "preserve this",
          attachments: [],
        }));
      };
    const release = mode === "save failure" ? db.holdWriteLock() : () => {};
    try {
      finish();
      await withdrawing;
      if (mode === "save failure")
        await expect(drafts.draftPersistence.flush()).rejects.toThrow();
    } finally {
      release();
    }
    await drafts.draftPersistence.flush();
    if (mode === "reconnected") expect(target.connectionId).toBe("replacement");
    if (mode === "empty") {
      expect(calls("session_close")).toMatchObject([
        { sessionId: original.args.sessionId },
      ]);
      expect(calls("session_dismiss")).toMatchObject([
        { nativeSessionId: original.args.sessionId },
      ]);
      expect(threads.thread(result.key)).toBeUndefined();
    } else if (
      mode === "changed during close" ||
      mode === "edited during close"
    ) {
      expect(calls("session_close")).toHaveLength(1);
      expect(threads.thread(result.key)).toBe(target);
      expect(calls("session_dismiss")).toHaveLength(0);
      expect(calls("session_close")[0].reconnectConnectionId).toBe(
        original.args.connectionId,
      );
    } else {
      expect(calls("session_close")).toHaveLength(0);
      expect(threads.thread(result.key)).toBe(target);
    }
    if (mode === "other notice") expect(target.items).toContain(note);
    if (mode === "manual")
      expect(target.items.some((item) => item.kind === "notice")).toBe(true);
    const unresolved =
      mode === "disconnected" ||
      mode === "stale draft" ||
      mode === "unknown activity";
    expect(Boolean(target.uncertainPrompt)).toBe(unresolved);
    expect(target.connectionOutcomeUnknown).toBe(unresolved);
    expect(saved()).toHaveLength(1);
    expect(saved()[0][1]).toMatchObject({
      text: "earlier",
      attachments: [{ name: "first.txt" }],
      sendPending: unresolved,
    });
    expect(editor().text).toBe("later");
    expect(calls("session_prompt")).toHaveLength(1);
    expect(calls("session_prompt_cancel")).toHaveLength(1);
    if (mode === "edited during close") {
      const key = "session:" + result.key;
      expect(drafts.composerDrafts.read(key).text).toBe("preserve this");
      await load();
      expect(drafts.composerDrafts.read(key).text).toBe("preserve this");
      expect(editor().text).toBe("later");
      expect(saved()[0][1]).toMatchObject({
        text: "earlier",
        attachments: [{ name: "first.txt" }],
      });
    }
  },
);
