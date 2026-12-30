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
  db = createDraftSqliteFixture();
  let id = 0;
  invoke.mockReset().mockImplementation(async (command, args) => {
    if (command === "settings_get")
      return args.key === db.key ? JSON.parse(db.read() ?? "null") : null;
    if (command === "settings_set") {
      if (args.key === db.key) db.write(args.value);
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
      return { receiptId: args.receiptId, outcome: "cancelledBeforeOffer" };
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

async function send(text: string, automatic: boolean) {
  const draft: ComposerDraft = { text, attachments: [], sendPending: true };
  drafts.composerDrafts.update("new", () => draft);
  const controller = new AbortController();
  const blocks: PromptBlock[] = [{ type: "text", text }];
  const index = prompts.length;
  const job = async () => {
    if (automatic) {
      const { sendAutomaticConversation } = await import("./task_intent");
      return sendAutomaticConversation({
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
  return { controller, result, ...prompt, waiting };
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
