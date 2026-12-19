import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: mock.invoke,
  Channel: class {},
}));
import { threads, normalizeConfigOptions, type PromptBlock } from "./sessions";
import { applyConfigCheck } from "./config_check";
import { ownsConfigurationPause } from "./configuration_pause";
import { sendNewConversation } from "./new_conversation";
import { emitOpeningHeader } from "./session_open_test_fixture";
import { applyConnectionLost } from "./session_projection";
import {
  composerDrafts,
  draftPersistence,
  newConversationChoice,
  parseDraftSnapshot,
} from "./drafts";
import { DRAFT_STORAGE_KEY } from "./draft_storage";
import { STRINGS } from "./strings";
import { PROMPT_ADMISSION as P } from "./prompt_admission_strings";
import {
  rememberPendingConversation,
  abandonPendingConversation,
  finishPendingConversation,
} from "./pending_conversation";
const settings = new Map<string, unknown>();
function localCommand(command: string, args?: Record<string, unknown>) {
  if (command === "settings_get")
    return args?.key === "autoArchiveDays"
      ? 30
      : (settings.get(String(args?.key)) ?? null);
  if (command === "settings_set") {
    settings.set(String(args?.key), structuredClone(args?.value));
    return null;
  }
  return [];
}
beforeEach(() => {
  settings.clear();
  mock.invoke.mockReset();
  mock.invoke.mockImplementation(async (command, args) =>
    localCommand(command, args),
  );
});

function permissionDraft(id: string) {
  mock.invoke.mockClear();
  const s = threads.markOpenFailed(`a:/p:${id}`, "a", "/p", id, "");
  s.identity = "draft";
  s.openError = null;
  s.permissionConfigId = "mode";
  s.permissionState = "ready";
  s.configOptions = normalizeConfigOptions([
    {
      id: "mode",
      name: "Mode",
      category: "mode",
      type: "select",
      currentValue: "ask",
      options: [{ value: "ask", name: "Ask for approval" }],
    },
  ]);
  mock.invoke.mockImplementation(async (command: string, args) => {
    if (command === "session_set_config")
      return {
        configOptions: s.configOptions,
        configCheck: { status: "ready", issues: [], current: {} },
        permissionConfigId: "mode",
        permissionState: "ready",
        service: null,
      };
    if (command === "session_prompt") return { status: "accepted" };
    return localCommand(command, args);
  });
  return s;
}

it("admits an explicitly sent ordinary first message after confirming permissions on an empty draft", async () => {
  const s = permissionDraft("first-after-permission");
  await threads.setConfig(s.key, "mode", "ask");
  expect(s.permissionState).toBe("ready");
  expect(s.queuePaused).toBe("stopped");
  expect(
    mock.invoke.mock.calls.some(([name]) => name === "session_prompt"),
  ).toBe(false);
  composerDrafts.update("new", () => ({
    text: "first real input",
    attachments: [],
    sendPending: true,
  }));
  const attempt = await rememberPendingConversation(
    "new",
    composerDrafts.read("new"),
    s,
  );
  await expect(
    sendNewConversation(s.key, [{ type: "text", text: "first real input" }]),
  ).resolves.toBeUndefined();
  finishPendingConversation(attempt, "accepted");
  expect(
    mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
  ).toHaveLength(1);
  expect(s.identity).toBe("established");
  expect(s.queued).toEqual([]);
  expect(composerDrafts.read("new").text).toBe("");
  const promptIndex = mock.invoke.mock.calls.findIndex(
    ([command]) => command === "session_prompt",
  );
  expect(
    mock.invoke.mock.calls
      .slice(0, promptIndex)
      .some(
        ([command, args]) =>
          command === "settings_set" &&
          args.key === DRAFT_STORAGE_KEY &&
          args.value.activity[s.key]?.ended === false &&
          args.value.queues[s.key]?.uncertainIndex === 0,
      ),
  ).toBe(true);
});

it("does not resume existing queued or uncertain work when a new message is explicitly sent", async () => {
  for (const unknown of [false, true]) {
    const s = permissionDraft(`retained-after-permission-${unknown}`);
    const previous: PromptBlock[] = [{ type: "text", text: "previous" }];
    s.queued = [previous];
    await threads.setConfig(s.key, "mode", "ask");
    if (unknown) {
      s.uncertainPrompt = previous;
      s.queuePaused = "uncertain";
    }
    const next: PromptBlock[] = [{ type: "text", text: "new explicit input" }];
    await expect(sendNewConversation(s.key, next)).rejects.toThrow();
    expect(s.queued[0]).toBe(previous);
    expect(s.queuePaused).toBe(unknown ? "uncertain" : "stopped");
    expect(
      mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(0);
  }
});

it("does not clear an empty pause while execution, stopping, reconnect, or its outcome is unresolved", async () => {
  for (const field of [
    "running",
    "stopping",
    "stopUnconfirmed",
    "reconnecting",
    "connectionLost",
    "connectionOutcomeUnknown",
  ] as const) {
    const s = permissionDraft(`empty-pause-${field}`);
    await threads.setConfig(s.key, "mode", "ask");
    s[field] = true;
    await expect(
      sendNewConversation(s.key, [{ type: "text", text: "fresh input" }]),
    ).rejects.toThrow();
    expect(s.queuePaused).toBe("stopped");
    expect(
      mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(0);
  }
});

it("admits an explicit first message after work was disabled and restored, while retained queued work stays paused", async () => {
  for (const hasQueued of [false, true]) {
    const s = permissionDraft(`restored-work-${hasQueued}`);
    const retained: PromptBlock[] = [{ type: "text", text: "retained" }];
    if (hasQueued) s.queued = [retained];
    threads.updateWork(s.cwd, { [s.agentId]: false });
    expect(s.queuePaused).toBe("work_disabled");
    threads.updateWork(s.cwd, { [s.agentId]: true });
    expect(s.workEnabled).toBe(true);
    expect(s.queuePaused).toBe("work_disabled");
    const sending = sendNewConversation(s.key, [
      { type: "text", text: "new explicit message" },
    ]);
    if (hasQueued) {
      await expect(sending).rejects.toThrow();
      expect(s.queued[0]).toBe(retained);
      expect(s.queuePaused).toBe("work_disabled");
      expect(
        mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
      ).toHaveLength(0);
    } else {
      await expect(sending).resolves.toBeUndefined();
      expect(s.identity).toBe("established");
      expect(
        mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
      ).toHaveLength(1);
    }
  }
});
afterEach(async () => {
  await draftPersistence.flush();
});

it("does not offer a first prompt when quit was already cancelled during its pre-offer save", async () => {
  const state = permissionDraft("quit-before-first-offer");
  state.permissionState = "ready";
  const draft = { text: "Keep the first input", attachments: [] };
  const blocks: PromptBlock[] = [{ type: "text", text: draft.text }];
  composerDrafts.update("new", () => ({ ...draft, sendPending: true }));
  const attempt = await rememberPendingConversation(
    "new",
    composerDrafts.read("new"),
    state,
  );
  let releaseSave!: () => void;
  const heldSave = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  let writing = false;
  mock.invoke.mockImplementation(async (command, args) => {
    if (
      command === "settings_set" &&
      args?.key === DRAFT_STORAGE_KEY &&
      args.value.queues[state.key]?.uncertainIndex === 0 &&
      !writing
    ) {
      writing = true;
      await heldSave;
    }
    return command === "session_prompt"
      ? { status: "accepted" }
      : localCommand(command, args);
  });
  const sending = Promise.allSettled([sendNewConversation(state.key, blocks)]);
  const prompts = () =>
    mock.invoke.mock.calls.filter(([name]) => name === "session_prompt");
  try {
    await vi.waitFor(() => expect(writing).toBe(true));
    expect(state.queued).toEqual([blocks]);
    expect(state.submitting).toBe(true);
    expect(prompts()).toEqual([]);
    // Exercise the final dispatch guard without relying on the separate
    // exit queue pause to reject this already-preparing request.
    draftPersistence.acquireInteractionLock()();
    expect(draftPersistence.snapshot().interactionLocked).toBe(false);
    releaseSave();
    const [outcome] = await sending;
    expect(prompts()).toEqual([]);
    expect(outcome).toMatchObject({
      status: "rejected",
      reason: { message: STRINGS.repair.sendFailed },
    });
    expect(state.identity).toBe("draft");
    expect(state.queued).toEqual([]);
    expect(state.uncertainPrompt).toBeNull();
    expect(state.submitting).toBe(false);
    finishPendingConversation(attempt, "rejected");
    expect(composerDrafts.read("new")).toMatchObject({
      ...draft,
      sendPending: false,
    });
    expect(composerDrafts.read("new").pendingConversation).toBeUndefined();
    const explicit = [{ type: "text" as const, text: "A new explicit send" }];
    await expect(
      sendNewConversation(state.key, explicit),
    ).resolves.toBeUndefined();
    expect(prompts()).toHaveLength(1);
    expect(prompts()[0]?.[1]?.content).toEqual(explicit);
  } finally {
    releaseSave();
    await sending;
    composerDrafts.clear("new");
  }
});

it("retains rejected first-message input through the editor error without an extra queued copy", async () => {
  const state = threads.markOpenFailed(
    "a:/p:first-rejected",
    "a",
    "/p",
    "first-rejected",
    "",
  );
  state.identity = "draft";
  state.openError = null;
  state.workEnabled = true;
  const blocks: PromptBlock[] = [{ type: "text", text: "Keep my idea" }];
  mock.invoke.mockImplementation(async (command: string, args) =>
    command === "session_prompt"
      ? { status: "rejected", reason: "failed" }
      : localCommand(command, args),
  );
  await expect(sendNewConversation(state.key, blocks)).rejects.toThrow();
  expect(blocks).toEqual([{ type: "text", text: "Keep my idea" }]);
  expect(state.queued).toEqual([]);
  expect(state.identity).toBe("draft");
  expect(state.items).toEqual([]);
});

it("does not turn an unknown first-message result into a retryable editor draft", async () => {
  const state = threads.markOpenFailed(
    "a:/p:first-unknown",
    "a",
    "/p",
    "first-unknown",
    "",
  );
  state.identity = "draft";
  state.openError = null;
  state.workEnabled = true;
  const blocks: PromptBlock[] = [{ type: "text", text: "Do this once" }];
  mock.invoke.mockImplementation(async (command: string, args) =>
    command === "session_prompt"
      ? { status: "unknown" }
      : localCommand(command, args),
  );
  await expect(sendNewConversation(state.key, blocks)).resolves.toBeUndefined();
  expect(state.uncertainPrompt).toBe(blocks);
  expect(state.identity).toBe("established");
});

it.each([
  "same",
  "later edit",
  "same independent text",
  "unknown result",
  "malformed reason",
  "malformed before",
  "malformed during save",
  "transport before",
  "transport during save",
  "transport after",
  "lost admission",
] as const)(
  "settles the first editor on a matching late delivery only (%s)",
  async (mode) => {
    const agentId = "first-late-" + mode.replaceAll(" ", "-");
    const nativeSessionId = "first";
    const cwd = "/fixture";
    const text = "send once";
    let channel!: { onmessage(event: unknown): void };
    const end = {
      kind: "turnEnd",
      promptReceiptId: 71,
      stopReason: "end_turn",
    };
    const transport = mode.startsWith("transport");
    const missingProof = transport || mode.startsWith("malformed");
    const unconfirmed = () =>
      channel.onmessage(
        transport
          ? {
              kind: "turnEnd",
              promptReceiptId: 71,
              error: "controlled transport error",
            }
          : { ...end, stopReason: ["end_turn"] },
      );
    let duringSave = false;
    mock.invoke.mockImplementation(async (command, args) => {
      if (command === "settings_set" && duringSave) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (duringSave && state.uncertainPrompt && !state.promptSubmission) {
          duringSave = false;
          unconfirmed();
        }
      }
      if (command === "session_open") {
        channel = args.channel;
        const opening = {
          cwd,
          nativeSessionId,
          connectionId: "connection-" + agentId,
          resumed: false,
          configOptions: [],
          service: null,
          configCheck: {
            status: "ready",
            issues: [],
            current: { choices: [] },
          },
        };
        emitOpeningHeader(args, opening);
        return opening;
      }
      if (command === "session_prompt") {
        args.admissionChannel.onmessage({ receiptId: 71, phase: "offered" });
        if (mode.endsWith(" before")) unconfirmed();
        if (mode.endsWith(" during save")) {
          duringSave = true;
          composerDrafts.update("new", (d) => ({ ...d, text: text + "!" }));
          composerDrafts.update("new", (d) => ({ ...d, text }));
        }
        if (mode === "lost admission") throw new Error("lost acknowledgement");
        return { status: "unknown" };
      }
      if (command === "session_touch")
        return {
          id: args.expectedSessionKey,
          agentId,
          cwd,
          nativeSessionId,
          title: args.title,
        };
      return localCommand(command, args);
    });
    const state = await threads.open({ agentId, cwd });
    composerDrafts.update("new", () => ({
      text,
      attachments: [],
      sendPending: true,
    }));
    const attempt = await rememberPendingConversation(
      "new",
      composerDrafts.read("new"),
      state,
    );
    const blocks: PromptBlock[] = [{ type: "text", text }];
    await sendNewConversation(state.key, blocks, attempt);
    expect(state.uncertainPrompt).toBe(blocks);
    finishPendingConversation(attempt, "unknown");
    expect(duringSave).toBe(false);
    channel.onmessage({ ...end, promptReceiptId: 72 });
    channel.onmessage({
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "reply" },
      },
    });
    expect(composerDrafts.read("new").pendingConversation).toBe(attempt.target);
    if (mode === "later edit")
      composerDrafts.update("new", (d) => ({ ...d, text: "next" }));
    if (mode === "same independent text") {
      composerDrafts.clear("new");
      composerDrafts.update("new", () => ({ text, attachments: [] }));
    }
    if (mode === "malformed reason" || mode === "transport after")
      unconfirmed();
    else if (!missingProof)
      channel.onmessage({
        ...end,
        resultUnconfirmed: mode === "unknown result",
      });
    await draftPersistence.flush();
    const saved = parseDraftSnapshot(settings.get(DRAFT_STORAGE_KEY))!;
    for (const current of [
      composerDrafts.read("new"),
      new Map(saved.composers).get("new"),
    ]) {
      if (missingProof) {
        expect(state.uncertainPrompt).toBe(blocks);
        expect(state.queued).toContain(blocks);
        expect(current?.pendingConversation).toEqual(attempt.target);
        expect(current?.sendPending).toBe(true);
        continue;
      }
      expect(current?.pendingConversation).toBeUndefined();
      expect(current?.sendPending).toBeFalsy();
      expect(current?.text ?? "").toBe(
        mode === "later edit"
          ? "next"
          : mode === "same independent text"
            ? text
            : "",
      );
    }
    if (mode === "unknown result") {
      expect(state.historicalOutcomeUnknown).toBe(true);
      expect(state.queuePaused).toBeTruthy();
    }
    expect(
      mock.invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
    ).toHaveLength(1);
  },
);

it.each([
  ["send_wait_limit", P.full],
  ["send_wait_payload", P.payload],
  ["attachment_unavailable", P.attachmentUnavailable],
  ["send_wait_cancelled", P.cancelled],
  [
    "send_wait_timeout",
    "等待发送已结束，原内容已保留。请检查正在进行的任务，再明确重试。",
  ],
])(
  "preserves the definite %s first-send reason and original attachment draft",
  async (reason, message) => {
    const state = permissionDraft(`first-rejected-${reason}`);
    const attachment = {
      id: "owned-file",
      kind: "file" as const,
      name: "owned.txt",
      uri: "file:///controlled/owned.txt",
      deliveryMode: "location" as const,
    };
    const blocks: PromptBlock[] = [
      { type: "text", text: "Keep this input" },
      { type: "resource_link", name: attachment.name, uri: attachment.uri },
    ];
    composerDrafts.update("new", () => ({
      text: "Keep this input",
      attachments: [attachment],
      sendPending: true,
    }));
    const attempt = await rememberPendingConversation(
      "new",
      composerDrafts.read("new"),
      state,
    );
    let restored = false;
    mock.invoke.mockImplementation(async (command, args) =>
      command === "session_prompt"
        ? restored
          ? { status: "accepted" }
          : { status: "rejected", reason }
        : command === "draft_attachment_check"
          ? null
          : localCommand(command, args),
    );
    await expect(
      sendNewConversation(
        state.key,
        blocks,
        reason === "attachment_unavailable" ? attempt : undefined,
      ),
    ).rejects.toThrow(message);
    finishPendingConversation(attempt, "rejected");
    expect(composerDrafts.read("new")).toMatchObject({
      text: "Keep this input",
      attachments: [attachment],
      sendPending: false,
    });
    expect(composerDrafts.read("new").pendingConversation).toBeUndefined();
    if (reason === "attachment_unavailable")
      expect(state.queuePaused).toBe("failed");
    expect(state.identity).toBe("draft");
    expect(state.uncertainPrompt).toBeNull();
    expect(state.queued).toEqual([]);
    expect(blocks[1]).toMatchObject({ uri: attachment.uri });
    expect(
      mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(1);
    expect(
      mock.invoke.mock.calls
        .filter(
          ([name]) =>
            name === "draft_attachment_check" || name === "session_prompt",
        )
        .map(([name, args]) => (name === "session_prompt" ? name : args)),
    ).toEqual([
      { uri: attachment.uri, embed: false },
      { uri: attachment.uri, embed: false },
      "session_prompt",
    ]);
    if (reason === "attachment_unavailable") {
      restored = true;
      composerDrafts.update("new", (draft) => ({
        ...draft,
        sendPending: true,
      }));
      const draft = composerDrafts.read("new");
      const retry = await rememberPendingConversation("new", draft, state);
      await sendNewConversation(state.key, blocks, retry);
      expect(state.identity).toBe("established");
      expect(
        mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
      ).toHaveLength(2);
      finishPendingConversation(retry, "accepted");
    }
  },
);

it.each(["unrecognized_PRIVATE_MARKER", "constructor", "__proto__"])(
  "does not expose or interpret an opaque rejected first-send reason: %s",
  async (reason) => {
    const state = permissionDraft(`first-opaque-${reason}`);
    mock.invoke.mockImplementation(async (command, args) =>
      command === "session_prompt"
        ? { status: "rejected", reason }
        : localCommand(command, args),
    );
    await expect(
      sendNewConversation(state.key, [{ type: "text", text: "keep" }]),
    ).rejects.toThrow(STRINGS.repair.sendFailed);
    expect(state.queued).toEqual([]);
    expect(
      mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(1);
  },
);

it.each([
  "undo typing",
  "undo before target",
  "undo across target",
  "replaced before target",
  "replaced attachment",
  "independent draft",
  "unknown",
] as const)(
  "settles only the same accepted first draft after undo (%s)",
  async (scenario) => {
    const state = permissionDraft("undo-" + scenario);
    const attachment = {
      id: "first",
      kind: "file" as const,
      name: "first.txt",
      uri: "file:///controlled/first.txt",
      deliveryMode: "location" as const,
    };
    const first = { text: "First message", attachments: [attachment] };
    composerDrafts.update("new", () => ({ ...first, sendPending: true }));
    const submitted = composerDrafts.read("new");
    const type = (text: string) =>
      composerDrafts.update("new", (draft) => ({ ...draft, text }));
    const replaceAttachment = () =>
      composerDrafts.update("new", (draft) => ({
        ...draft,
        attachments: [{ ...attachment, id: "new" }],
      }));
    if (scenario === "undo before target" || scenario === "undo across target")
      type("Later");
    if (scenario === "undo before target") type(first.text);
    if (scenario === "replaced before target") replaceAttachment();
    const attempt = await rememberPendingConversation("new", submitted, state);
    mock.invoke.mockImplementation(async (command, args) => {
      if (command === "draft_attachment_check") return null;
      if (command !== "session_prompt") return localCommand(command, args);
      if (scenario !== "undo before target") {
        if (scenario !== "undo across target") type("Later");
        type(first.text);
      }
      if (scenario === "independent draft") {
        composerDrafts.clear("new");
        composerDrafts.update("new", () => first);
      } else if (scenario === "replaced attachment") replaceAttachment();
      return { status: scenario === "unknown" ? "unknown" : "accepted" };
    });
    await sendNewConversation(
      state.key,
      [
        { type: "text", text: first.text },
        { type: "resource_link", name: attachment.name, uri: attachment.uri },
      ],
      attempt,
    );
    finishPendingConversation(
      attempt,
      state.uncertainPrompt ? "unknown" : "accepted",
    );
    await draftPersistence.flush();
    expect(
      mock.invoke.mock.calls.filter(([cmd]) => cmd === "session_prompt"),
    ).toHaveLength(1);
    expect(composerDrafts.preserved()).toEqual([]);
    const saved = Object.fromEntries(
      parseDraftSnapshot(settings.get(DRAFT_STORAGE_KEY))!.composers,
    );
    if (
      scenario === "undo typing" ||
      scenario === "undo before target" ||
      scenario === "undo across target"
    ) {
      expect(state.identity).toBe("established");
      expect(state.queued).toEqual([]);
      expect(state.uncertainPrompt).toBeNull();
      expect.soft(composerDrafts.hasContent("new")).toBe(false);
      expect(saved.new).toBeUndefined();
    } else {
      expect(saved.new.text).toBe(first.text);
      expect(saved.new.attachments[0].id).toBe(
        scenario === "replaced attachment" ||
          scenario === "replaced before target"
          ? "new"
          : "first",
      );
      expect(Boolean(saved.new.sendPending)).toBe(scenario === "unknown");
    }
  },
);

it.each([
  "next draft",
  "edited before target",
  "attachment removed",
  "save refused",
  "undo edit",
  "accepted",
  "unknown",
] as const)(
  "keeps the submitted first message separate from later input (%s)",
  async (scenario) => {
    const state = permissionDraft(`first-edit-${scenario}`);
    const selection = {
      agentId: state.agentId,
      cwd: "/selected-alias",
      service: null,
      config: { model: "original" },
    };
    Object.assign(newConversationChoice, selection);
    const attachment = {
      id: "first-file",
      kind: "file" as const,
      uri: "file:///controlled/first.txt",
      name: "first.txt",
      deliveryMode: "location" as const,
    };
    const first = { text: "First message", attachments: [attachment] };
    const blocks: PromptBlock[] = [
      { type: "text", text: first.text },
      { type: "resource_link", name: attachment.name, uri: attachment.uri },
    ];
    composerDrafts.update("new", () => ({ ...first, sendPending: true }));
    const submitted = composerDrafts.read("new");
    const next = {
      text: scenario === "attachment removed" ? first.text : "Next message",
      attachments: [],
    };
    const edit = () =>
      composerDrafts.update("new", (draft) => ({ ...draft, ...next }));
    if (scenario === "edited before target") edit();
    const attempt = await rememberPendingConversation("new", submitted, state);
    let refuseSave = scenario === "save refused";
    let editedAt = 0;
    let exposedRejectedQueue = false;
    mock.invoke.mockImplementation(async (command, args) => {
      if (command === "draft_attachment_check") return null;
      if (command === "session_prompt") {
        if (scenario !== "edited before target") edit();
        if (scenario === "undo edit")
          composerDrafts.update("new", (draft) => ({ ...draft, ...first }));
        else newConversationChoice.config = { model: "later" };
        await draftPersistence.flush();
        editedAt = mock.invoke.mock.calls.length;
        if (scenario === "accepted" || scenario === "unknown")
          return { status: scenario };
        return {
          status: "rejected",
          reason:
            scenario === "attachment removed"
              ? "send_wait_cancelled"
              : "send_wait_timeout",
        };
      }
      if (
        editedAt &&
        command === "settings_set" &&
        args.key === DRAFT_STORAGE_KEY &&
        state.queued[0] === blocks &&
        !state.submitting &&
        !state.uncertainPrompt
      )
        exposedRejectedQueue = true;
      if (
        refuseSave &&
        command === "settings_set" &&
        args.key === DRAFT_STORAGE_KEY &&
        Object.keys(args.value.composers).some((key) =>
          key.startsWith("saved-new:"),
        )
      )
        throw new Error("fixture write failed");
      return localCommand(command, args);
    });
    try {
      const sending = sendNewConversation(state.key, blocks, attempt);
      if (scenario === "accepted" || scenario === "unknown") {
        await sending;
        finishPendingConversation(attempt, scenario);
        expect(state.queued).toEqual(scenario === "unknown" ? [blocks] : []);
        expect(composerDrafts.read("new")).toMatchObject({
          ...next,
          sendPending: scenario === "unknown",
        });
        expect(composerDrafts.preserved()).toEqual([]);
        return;
      }
      await expect(sending).rejects.toThrow(
        scenario === "attachment removed" ? P.cancelled : P.timeout,
      );
      finishPendingConversation(attempt, "rejected");
      expect(state.queued).toEqual([]);
      // Even a slow settings write must not expose the rejected queue item
      // for a second send, removal or edit while it is becoming a draft.
      expect(exposedRejectedQueue).toBe(false);
      if (scenario === "undo edit") {
        expect(composerDrafts.read("new")).toMatchObject(first);
        expect(composerDrafts.preserved()).toEqual([]);
        return;
      }
      if (refuseSave) {
        await expect(draftPersistence.flush()).rejects.toThrow();
        const previous = parseDraftSnapshot(settings.get(DRAFT_STORAGE_KEY))!;
        expect(Object.fromEntries(previous.queues)[state.key].blocks).toEqual([
          blocks,
        ]);
        refuseSave = false;
      }
      await draftPersistence.flush();
      expect(composerDrafts.preserved()).toHaveLength(1);
      const [[key]] = composerDrafts.preserved();
      const cold = parseDraftSnapshot(settings.get(DRAFT_STORAGE_KEY))!;
      const drafts = Object.fromEntries(cold.composers);
      expect(drafts.new).toMatchObject({ ...next, sendPending: false });
      expect(drafts[key]).toMatchObject({
        ...first,
        savedChoice: selection,
        sendPending: false,
        pendingConversation: undefined,
        queueEdit: undefined,
      });
      expect(Object.fromEntries(cold.queues)[state.key]).toBeUndefined();
      // No intermediate save may drop the queue before the original is retained.
      expect(editedAt).toBeGreaterThan(0);
      for (const [command, args] of mock.invoke.mock.calls.slice(editedAt)) {
        if (command !== "settings_set" || args.key !== DRAFT_STORAGE_KEY)
          continue;
        if (!args.value.queues[state.key]?.blocks.length)
          expect(args.value.composers[key]).toMatchObject(first);
      }
      expect(await composerDrafts.restorePreserved(key)).toBe(true);
      await draftPersistence.flush();
      expect(composerDrafts.read("new")).toMatchObject(first);
      expect(composerDrafts.read("new").attachments[0].recovered).toBe(true);
      expect(newConversationChoice).toMatchObject(selection);
      expect(
        composerDrafts.preserved().map(([, draft]) => draft),
      ).toMatchObject([next]);
    } finally {
      refuseSave = false;
      composerDrafts.clear("new");
      for (const [key] of composerDrafts.preserved()) composerDrafts.clear(key);
      expect(
        mock.invoke.mock.calls.filter(
          ([command]) => command === "session_prompt",
        ),
      ).toHaveLength(1);
    }
  },
);

it.each(["before", "before with edit", "after with edit"] as const)(
  "keeps one copy across a connection loss relative to dispatch (%s)",
  async (scenario) => {
    const state = permissionDraft(`lost-${scenario}`);
    state.connectionId = "original";
    const blocks: PromptBlock[] = [{ type: "text", text: "Original" }];
    composerDrafts.update("new", () => ({
      text: "Original",
      attachments: [],
      sendPending: true,
    }));
    const attempt = await rememberPendingConversation(
      "new",
      composerDrafts.read("new"),
      state,
    );
    const dispatched = scenario === "after with edit";
    let dropped = false;
    mock.invoke.mockImplementation(async (command, args) => {
      if (
        !dropped &&
        (dispatched
          ? command === "session_prompt"
          : command === "settings_set" &&
            args.key === DRAFT_STORAGE_KEY &&
            state.promptSubmission)
      ) {
        dropped = true;
        if (scenario !== "before")
          composerDrafts.update("new", (draft) => ({ ...draft, text: "Next" }));
        applyConnectionLost(state);
      }
      return command === "session_prompt"
        ? { status: "unknown" }
        : localCommand(command, args);
    });
    try {
      const sending = sendNewConversation(state.key, blocks, attempt);
      if (dispatched) await sending;
      else await expect(sending).rejects.toThrow();
      finishPendingConversation(attempt, dispatched ? "unknown" : "rejected");
      await draftPersistence.flush();
      expect(dropped).toBe(true);
      expect(composerDrafts.read("new").text).toBe(
        scenario === "before" ? "Original" : "Next",
      );
      expect(composerDrafts.preserved().map(([, draft]) => draft.text)).toEqual(
        scenario === "before with edit" ? ["Original"] : [],
      );
      expect(state.queued).toEqual(dispatched ? [blocks] : []);
      expect(
        mock.invoke.mock.calls.filter(
          ([command]) => command === "session_prompt",
        ),
      ).toHaveLength(dispatched ? 1 : 0);
    } finally {
      composerDrafts.clear("new");
      for (const [key] of composerDrafts.preserved()) composerDrafts.clear(key);
    }
  },
);

it.each(["accepted", "unknown"] as const)(
  "does not interpret a timeout reason on a %s first-send result as unsent",
  async (status) => {
    const state = permissionDraft(`first-nonrejection-${status}`);
    const blocks: PromptBlock[] = [{ type: "text", text: "once only" }];
    mock.invoke.mockImplementation(async (command, args) =>
      command === "session_prompt"
        ? { status, reason: "send_wait_timeout" }
        : localCommand(command, args),
    );
    await expect(
      sendNewConversation(state.key, blocks),
    ).resolves.toBeUndefined();
    expect(state.identity).toBe("established");
    expect(state.uncertainPrompt).toBe(status === "unknown" ? blocks : null);
    expect(state.queued).toEqual(status === "unknown" ? [blocks] : []);
    expect(
      mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(1);
  },
);

it.each([false, true])(
  "keeps an invalid first attachment without dispatch or a forged timeout, preserving an independent configuration pause (%s)",
  async (blocked) => {
    const state = permissionDraft("first-attachment-check-failed-" + blocked);
    const attachment = {
      id: "unreadable-file",
      kind: "file" as const,
      name: "unreadable.txt",
      uri: "file:///controlled/unreadable.txt",
      deliveryMode: "location" as const,
    };
    const blocks: PromptBlock[] = [
      { type: "text", text: "retain this attachment" },
      { type: "resource_link", name: attachment.name, uri: attachment.uri },
    ];
    composerDrafts.update("new", () => ({
      text: "retain this attachment",
      attachments: [attachment],
      sendPending: true,
    }));
    const attempt = await rememberPendingConversation(
      "new",
      composerDrafts.read("new"),
      state,
    );
    mock.invoke.mockImplementation(async (command, args) => {
      if (command === "draft_attachment_check") {
        if (blocked) {
          applyConfigCheck(state, {
            status: "blocked",
            issues: [],
            current: { choices: [] },
          });
          applyConfigCheck(state, {
            status: "ready",
            issues: [],
            current: { choices: [] },
          });
        }
        throw new Error("FAILED: PROMPT_QUEUE_TIMEOUT");
      }
      return localCommand(command, args);
    });
    await expect(
      sendNewConversation(state.key, blocks, blocked ? attempt : undefined),
    ).rejects.toThrow(STRINGS.repair.sendFailed);
    finishPendingConversation(attempt, "rejected");
    expect(composerDrafts.read("new")).toMatchObject({
      text: "retain this attachment",
      attachments: [attachment],
      sendPending: false,
    });
    expect(ownsConfigurationPause(state)).toBe(blocked);
    expect(state.queuePaused).toBe(blocked ? "unavailable" : "failed");
    expect(state.identity).toBe("draft");
    expect(state.queued).toEqual([]);
    expect(state.uncertainPrompt).toBeNull();
    expect(
      mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(0);
    expect(
      mock.invoke.mock.calls.filter(
        ([name]) => name === "session_prompt_cancel",
      ),
    ).toHaveLength(0);
  },
);

it.each([
  "exact",
  "edited",
  "undo before target",
  "dispatched",
  "cancelled",
  "cancellation save refused",
  "cancelled during save",
  "repeated queue entry",
  "save refused",
] as const)(
  "saves first-send ownership at confirmed exit (%s)",
  async (scenario) => {
    const state = permissionDraft(`first-attachment-check-at-quit-${scenario}`);
    state.connectionId = "first-quit-connection";
    state.historicalOutcomeUnknown = true;
    const uri = "file:///controlled/first-quit.txt";
    const blocks: PromptBlock[] = [
      { type: "text", text: "first unsent input" },
      { type: "resource_link", name: "first-quit.txt", uri },
    ];
    composerDrafts.update("new", () => ({
      text: "first unsent input",
      attachments: [
        { id: "first-quit", kind: "file", name: "first-quit.txt", uri },
      ],
      sendPending: true,
    }));
    const submitted = composerDrafts.read("new");
    if (scenario === "undo before target") {
      composerDrafts.update("new", (draft) => ({ ...draft, text: "Later" }));
      composerDrafts.update("new", (draft) => ({
        ...draft,
        text: submitted.text,
      }));
    }
    const attempt = await rememberPendingConversation("new", submitted, state);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const duringSave = scenario === "cancelled during save";
    const cancelled =
      duringSave ||
      scenario === "cancelled" ||
      scenario === "cancellation save refused";
    const dispatched = scenario === "dispatched" || cancelled;
    let refuseSave = false;
    mock.invoke.mockImplementation(async (command, args) => {
      if (command === "draft_attachment_check") {
        if (!dispatched) await held;
        return null;
      }
      if (command === "session_prompt_cancel")
        return { receiptId: 11, outcome: "cancelledBeforeOffer" };
      if (command === "session_prompt") {
        if (cancelled)
          args.admissionChannel.onmessage({
            receiptId: 11,
            phase: "preparing",
          });
        await held;
        return { status: "unknown" };
      }
      if (
        command === "settings_set" &&
        args.key === DRAFT_STORAGE_KEY &&
        refuseSave
      )
        throw new Error("fixture handback write failed");
      return localCommand(command, args);
    });
    const sending = sendNewConversation(state.key, blocks, attempt).catch(
      (error: unknown) => error,
    );
    const returns =
      scenario !== "edited" &&
      scenario !== "undo before target" &&
      scenario !== "dispatched";
    try {
      await vi.waitFor(() =>
        expect(state.promptSubmission?.dispatched).toBe(dispatched),
      );
      if (cancelled && !duringSave) {
        await threads.cancel(state.key);
        expect(state.promptAdmission?.notice).toBe(
          "已取消等待，原内容已保留。",
        );
      }
      if (scenario === "edited")
        composerDrafts.update("new", (draft) => ({
          ...draft,
          text: "newer editor contents",
        }));
      if (scenario === "repeated queue entry")
        await expect(threads.send(state.key, blocks)).resolves.toEqual({
          status: "queued",
        });
      const editor = composerDrafts.read("new");
      expect(state.identity).toBe("draft");
      await draftPersistence.flush();
      const before = structuredClone(settings.get(DRAFT_STORAGE_KEY));
      const firstWrite = mock.invoke.mock.calls.length;
      const refused = scenario.endsWith("save refused");
      refuseSave = refused;
      const recheck = threads.pauseQueuesForExit(true);
      if (duringSave) {
        await threads.cancel(state.key);
        expect(state.promptAdmission?.notice).toBe(
          "已取消等待，原内容已保留。",
        );
        recheck?.();
      }
      if (refuseSave) {
        await expect(draftPersistence.flush()).rejects.toThrow();
        expect(settings.get(DRAFT_STORAGE_KEY)).toEqual(before);
        refuseSave = false;
      }
      await draftPersistence.flush();
      const stored = structuredClone(settings.get(DRAFT_STORAGE_KEY));
      if (returns) {
        const writes = mock.invoke.mock.calls
          .slice(firstWrite)
          .filter(
            ([command, args]) =>
              command === "settings_set" && args.key === DRAFT_STORAGE_KEY,
          )
          .map(([, args]) => args.value);
        expect(writes).toEqual(refused ? [stored, stored] : [stored]);
      }
      const cold = parseDraftSnapshot(stored)!;
      const savedEditor = Object.fromEntries(cold.composers).new;
      expect
        .soft(savedEditor)
        .toMatchObject({ text: editor.text, attachments: editor.attachments });
      expect.soft(savedEditor.sendPending).toBe(!returns);
      expect
        .soft(savedEditor.pendingConversation)
        .toEqual(
          returns ? undefined : JSON.parse(JSON.stringify(attempt.target)),
        );
      expect(Object.fromEntries(cold.queues)[state.key]).toMatchObject({
        blocks: returns && scenario !== "repeated queue entry" ? [] : [blocks],
        uncertainIndex: returns ? null : 0,
        outcomeUnknown: true,
      });
      if (returns)
        composerDrafts.update("new", (draft) => ({
          ...draft,
          text: "after return",
        }));
    } finally {
      refuseSave = false;
      if (scenario === "cancellation save refused") applyConnectionLost(state);
      release();
      const result = await sending;
      if (scenario !== "dispatched") expect(result).toBeInstanceOf(Error);
      finishPendingConversation(
        attempt,
        scenario === "dispatched" ? "unknown" : "rejected",
      );
    }
    if (returns) expect(composerDrafts.read("new").text).toBe("after return");
    if (scenario === "cancellation save refused") {
      expect(state.queued).toEqual([]);
      expect(state.uncertainPrompt).toBeNull();
      expect(state.connectionOutcomeUnknown).toBe(false);
      expect(state.identity).toBe("draft");
    }
    if (scenario === "repeated queue entry")
      expect(state.queued).toEqual([blocks]);
    expect(
      mock.invoke.mock.calls.filter(
        ([command]) => command === "session_prompt",
      ),
    ).toHaveLength(dispatched ? 1 : 0);
  },
);

it.each(["model", "effort", "option", "unchanged"])(
  "binds the first send to the confirmed configuration across the pending save (%s)",
  async (field) => {
    const state = permissionDraft("first-config-" + field);
    const choices = { model: "initial", effort: "high" };
    state.configCheck = { status: "ready", issues: [], current: { choices } };
    const text = "Use my selected settings";
    composerDrafts.update("new", () => ({
      text,
      attachments: [],
      sendPending: true,
    }));
    const attempt = await rememberPendingConversation(
      "new",
      composerDrafts.read("new"),
      state,
    );
    const blocks: PromptBlock[] = [{ type: "text", text }];
    let duringQueueSave = false;
    mock.invoke.mockImplementation(async (command, args) => {
      if (
        command === "settings_set" &&
        args.key === DRAFT_STORAGE_KEY &&
        state.submitting &&
        !duringQueueSave
      ) {
        duringQueueSave = true;
        if (field === "option") state.configOptions[0].currentValue = "changed";
        if (field === "model" || field === "effort") choices[field] = "changed";
        if (field === "unchanged")
          state.configCheck = structuredClone(state.configCheck);
      }
      if (command === "session_prompt") return { status: "accepted" };
      return localCommand(command, args);
    });
    try {
      const result = sendNewConversation(state.key, blocks, attempt);
      if (field === "unchanged") {
        await expect(result).resolves.toBeUndefined();
      } else {
        await expect(result).rejects.toThrow();
        expect(composerDrafts.read("new")).toMatchObject({
          text,
          sendPending: false,
        });
        expect(state.queued).toEqual([]);
      }
      expect(duringQueueSave).toBe(true);
      expect(
        mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
      ).toHaveLength(field === "unchanged" ? 1 : 0);
    } finally {
      composerDrafts.clear("new");
    }
  },
);

it.each(["after save", "during save", "edited", "abandoned"] as const)(
  "returns only the original waiting first input on late cancellation (%s)",
  async (scenario) => {
    const retained = new Set(composerDrafts.preserved().map(([key]) => key));
    const s = permissionDraft("late-cancel-" + scenario);
    s.connectionId = "prepared";
    const file = {
      id: "first",
      kind: "file" as const,
      name: "owned.txt",
      uri: "file:///controlled/owned.txt",
      deliveryMode: "location" as const,
    };
    const original = { text: "Keep first message", attachments: [file] };
    const blocks: PromptBlock[] = [
      { type: "text", text: original.text },
      { type: "resource_link", name: file.name, uri: file.uri },
    ];
    composerDrafts.update("new", () => ({ ...original, sendPending: true }));
    const attempt = await rememberPendingConversation(
      "new",
      composerDrafts.read("new"),
      s,
    );
    let fail!: () => void;
    let confirm!: () => void;
    let releaseSave: (() => void) | undefined;
    const during = scenario === "during save";
    mock.invoke.mockImplementation(async (command, args) => {
      if (command === "draft_attachment_check") return null;
      if (command === "session_prompt") {
        args.admissionChannel.onmessage({ receiptId: 11, phase: "waiting" });
        return new Promise((resolve) => {
          fail = () => resolve({ status: "unknown" });
        });
      }
      if (command === "session_prompt_cancel")
        return new Promise((resolve) => {
          confirm = () =>
            resolve({ receiptId: 11, outcome: "cancelledBeforeOffer" });
        });
      if (
        during &&
        command === "settings_set" &&
        args.key === DRAFT_STORAGE_KEY &&
        s.uncertainPrompt === blocks &&
        !releaseSave
      )
        await new Promise<void>((resolve) => {
          releaseSave = resolve;
        });
      return localCommand(command, args);
    });
    try {
      let failed: string | undefined;
      const sending = sendNewConversation(s.key, blocks, attempt).then(
        () =>
          finishPendingConversation(
            attempt,
            s.uncertainPrompt ? "unknown" : "accepted",
          ),
        (error: Error) => {
          failed = error.message;
          finishPendingConversation(
            attempt,
            s.uncertainPrompt ? "unknown" : "rejected",
          );
        },
      );
      await vi.waitFor(() => expect(fail).toBeDefined());
      if (scenario === "edited")
        composerDrafts.update("new", (d) => ({
          ...d,
          text: "New input",
          attachments: [],
        }));
      const cancel = threads.cancel(s.key);
      await vi.waitFor(() => expect(confirm).toBeDefined());
      fail();
      if (during) await vi.waitFor(() => expect(releaseSave).toBeDefined());
      else await sending;
      expect(s.uncertainPrompt).toBe(blocks);
      if (scenario === "abandoned") {
        abandonPendingConversation("new", attempt.target);
        composerDrafts.update("new", () => ({
          text: "Separate draft",
          attachments: [],
        }));
      }
      confirm();
      await cancel;
      releaseSave?.();
      await sending;
      await draftPersistence.flush();
      const current = composerDrafts.read("new");
      if (scenario === "abandoned") {
        expect(current.text).toBe("Separate draft");
        expect(s.queued).toEqual([blocks]);
        expect(s.queuePaused).toBeTruthy();
      } else {
        if (during) expect(failed).toBe(P.cancelledToEditor);
        expect(
          s.items.filter(
            (item) =>
              item.kind === "notice" && item.message === P.cancelledToEditor,
          ),
        ).toHaveLength(1);
        expect(s.uncertainPrompt).toBeNull();
        expect(s.queued).toEqual([]);
        expect(s.items.some((i) => i.kind === "user")).toBe(false);
        expect(current.sendPending).toBe(false);
        expect(current.pendingConversation).toBeUndefined();
        expect(current).toMatchObject(
          scenario === "edited"
            ? { text: "New input", attachments: [] }
            : original,
        );
        const saved = composerDrafts
          .preserved()
          .filter(([key]) => !retained.has(key))
          .map(([, draft]) => draft);
        expect(saved).toHaveLength(scenario === "edited" ? 1 : 0);
        if (scenario === "edited") expect(saved[0]).toMatchObject(original);
        const cold = parseDraftSnapshot(settings.get(DRAFT_STORAGE_KEY))!;
        expect(Object.fromEntries(cold.queues)[s.key]).toBeUndefined();
        expect(Object.fromEntries(cold.composers).new.text).toBe(current.text);
      }
      expect(
        mock.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
      ).toHaveLength(1);
    } finally {
      releaseSave?.();
      composerDrafts.clear("new");
      for (const [key] of composerDrafts.preserved())
        if (!retained.has(key)) composerDrafts.clear(key);
    }
  },
);
