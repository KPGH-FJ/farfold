import { afterEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) =>
    snapshot(),
}));

import {
  captureConversationExport,
  hasExportableContent,
} from "./conversation_archive_snapshot";
import { transcriptMarkdown } from "./conversation_export";

import {
  loadedSearchHitIsCurrent,
  searchLoadedConversations,
} from "./loaded_search";
import {
  attachmentSearchCandidates,
  attachmentSearchSourceCurrent,
} from "./attachment_search_source";
import { threads } from "./sessions";
import { AgentPreparation } from "./agent_preparation";
import { authenticationRequired, useAuthentication } from "./authentication";
import type { ThreadState, PromptBlock } from "./session_types";
import type { PromptAdmission } from "./queue";
import { draftPersistence, composerDrafts, draftQueues } from "./drafts";
import {
  emitOpeningHeader,
  promptOfferEvent,
} from "./session_open_test_fixture";

afterEach(async () => {
  await draftPersistence.flush();
  vi.restoreAllMocks();
});

type Channel = { onmessage(value: unknown): void };
type Prompt = {
  sessionId: string;
  promptToken: string;
  content: { text: string }[];
  admissionChannel: Channel;
  connectionId: string;
};
const calls = (name: string) =>
  h.invoke.mock.calls.filter(([command]) => command === name);

function transport(
  prompt: (
    args: Prompt,
    channel: Channel,
  ) => PromptAdmission | Promise<PromptAdmission>,
) {
  h.invoke.mockClear();
  const channels = new Map<string, Channel>();
  const sessions = new Map<string, number>();
  h.invoke.mockImplementation(async (command: string, args) => {
    if (command === "settings_get") return null;
    if (command === "session_open") {
      const index = sessions.get(args.agentId) ?? 0;
      sessions.set(args.agentId, index + 1);
      const id = args.service?.id;
      const result = {
        cwd: args.cwd,
        nativeSessionId: String(index),
        connectionId: "c" + channels.size,
        ...(id && {
          service: {
            id,
            model: args.service.model,
            fingerprint: "address-" + id,
          },
          serviceContext: "source-" + id,
        }),
        configCheck: { status: "ready", issues: [], current: { choices: [] } },
        configOptions: [],
        resumed: false,
      };
      channels.set(result.connectionId, args.channel);
      emitOpeningHeader(args, result);
      return result;
    }
    if (command === "session_prompt")
      return prompt(args, channels.get(args.connectionId)!);
    if (command === "session_prompt_cancel")
      return { receiptId: 11, outcome: "cancelledBeforeOffer" };
    return [];
  });
  return (thread: ThreadState) => channels.get(thread.connectionId!)!;
}
function chunk(channel: Channel, text: string) {
  channel.onmessage({
    update: {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    },
  });
}
it("retains the local attachment when capacity opens after its file disappeared", async () => {
  let restored = false;
  transport((args, channel) => {
    if (restored || args.content.length === 1) {
      const receiptId = restored ? 12 : 10;
      args.admissionChannel.onmessage({ receiptId, phase: "offered" });
      channel.onmessage({
        kind: "turnEnd",
        promptReceiptId: receiptId,
        stopReason: "end_turn",
      });
      return { status: "accepted" };
    }
    args.admissionChannel.onmessage({ receiptId: 11, phase: "waiting" });
    return { status: "rejected", reason: "attachment_unavailable" };
  });
  const state = await threads.open({ agentId: "waiting-file", cwd: "/owned" });
  const original = h.invoke.getMockImplementation()!;
  h.invoke.mockImplementation((name, args) =>
    name === "draft_attachment_check"
      ? Promise.resolve(null)
      : original(name, args),
  );
  await threads.send(state.key, [{ type: "text", text: "Earlier work" }]);
  expect(state.identity).toBe("established");
  const input: PromptBlock[] = [
    { type: "text", text: "Use the selected file" },
    {
      type: "resource_link",
      name: "owned.txt",
      uri: "file:///owned/owned.txt",
    },
  ];
  const before = structuredClone(input);
  const key = "session:" + state.key;
  composerDrafts.update(key, () => ({
    text: "Independent draft",
    attachments: [],
  }));
  await threads.send(state.key, input);
  await draftPersistence.flush();
  expect(state.queued).toEqual([before]);
  expect(state.queuePaused).toBeTruthy();
  expect(state.uncertainPrompt).toBeNull();
  expect(state.items.filter((item) => item.kind === "user")).toHaveLength(1);
  expect(
    state.items.some(
      (item) => item.kind === "notice" && item.message.includes("附件"),
    ),
  ).toBe(true);
  expect(composerDrafts.read(key).text).toBe("Independent draft");
  expect(threads.canContinueQueue(state)).toBe(true);
  restored = true;
  await draftPersistence.flush();
  expect(calls("session_prompt")).toHaveLength(2);
  await threads.continueQueue(state.key);
  expect(calls("session_prompt")).toHaveLength(3);
  expect(calls("session_prompt")[2][1].content).toEqual(before);
  expect(state.queued).toEqual([]);
  expect(composerDrafts.read(key).text).toBe("Independent draft");
});

it("keeps a conversation's API failure after a passed probe and a successful second service on the same model", async () => {
  const target = { agentId: "api-recovery", cwd: "/api-recovery" };
  const first = { id: "first", model: "shared-model", revision: "r1" };
  const other = { ...first, id: "other" };
  const required = (source: string) =>
    authenticationRequired(
      useAuthentication(),
      target.agentId,
      target.cwd,
      source,
    );

  const sent: { connectionId: string; text: string }[] = [];
  transport((args, channel) => {
    const text = args.content[0].text;
    const receiptId = sent.push({ connectionId: args.connectionId, text });
    args.admissionChannel.onmessage({ receiptId, phase: "offered" });
    channel.onmessage(promptOfferEvent(args, receiptId));
    const fail = text === "original work";
    if (!fail)
      chunk(
        channel,
        text === "independent work" ? "other result" : "FARFOLD-probe",
      );
    channel.onmessage({
      kind: "turnEnd",
      promptReceiptId: receiptId,
      ...(fail ? { error: "AUTH_REQUIRED" } : { stopReason: "end_turn" }),
    });
    return { status: "accepted" };
  });
  const probe = new AgentPreparation(threads, () => "probe");
  const selected = {
    ...target,
    agentName: "Example",
    program: "fixture",
    service: first,
  };
  await probe.prepare(selected);
  const testPrompt = probe.getSnapshot().prompt;
  await probe.start();
  expect(probe.getSnapshot().phase).toBe("passed");

  const original = await threads.open({ ...target, service: first });
  await threads.send(original.key, [{ type: "text", text: "original work" }]);
  expect(required("source-first")).toBe(true);
  expect(required("source-other")).toBe(false);
  expect(original.items).toContainEqual(
    expect.objectContaining({ kind: "user", text: "original work" }),
  );
  const history = structuredClone(original.items);
  const next = await threads.open({ ...target, service: other });
  await threads.send(next.key, [{ type: "text", text: "independent work" }]);
  expect(next.items).toContainEqual(
    expect.objectContaining({ kind: "agent", text: "other result" }),
  );
  expect(required("source-other")).toBe(false);
  expect(required("source-first")).toBe(true);
  expect(original.connectionOutcomeUnknown).toBe(true);
  await probe.prepare(selected, true);
  expect(probe.getSnapshot().phase).toBe("untested");
  expect(required("source-first")).toBe(true);
  expect(sent).toHaveLength(3);
  await probe.start();
  expect(probe.getSnapshot().phase).toBe("passed");
  expect(required("source-first")).toBe(false);
  expect(original.connectionOutcomeUnknown).toBe(true);
  expect(original.items).toEqual(history);
  expect(calls("session_open").map(([, args]) => args.service)).toEqual([
    first,
    first,
    other,
    first,
  ]);
  expect(sent).toEqual([
    { connectionId: "c0", text: testPrompt },
    { connectionId: "c1", text: "original work" },
    { connectionId: "c2", text: "independent work" },
    { connectionId: "c3", text: testPrompt },
  ]);
});

const localInput = (): PromptBlock[] => [
  { type: "text", text: "HeldBody" },
  {
    type: "resource_link",
    uri: "file:///synthetic/HeldFolder/HeldFile.txt",
    name: "HeldFile.txt",
  },
];

async function pendingExport(agentId: string, first = false) {
  let args!: Prompt;
  let resolve!: (value: PromptAdmission) => void;
  const channel = transport((input) => {
    args = input;
    return new Promise<PromptAdmission>((release) => {
      resolve = release;
    });
  });
  const state = await threads.open({ agentId, cwd: "/synthetic" });
  state.identity = first ? "draft" : "established";
  state.title = first ? "" : "Earlier work";
  const original = h.invoke.getMockImplementation()!;
  h.invoke.mockImplementation((name, input) =>
    name === "draft_attachment_check"
      ? Promise.resolve(null)
      : original(name, input),
  );
  return {
    state,
    capture: () =>
      captureConversationExport(state, state.title || "Title", "Agent"),
    event: (value: unknown) => channel(state).onmessage(value),
    send: async (phase: "waiting" | "offered") => {
      const request = threads.send(state.key, localInput());
      await vi.waitFor(() => expect(args).toBeDefined());
      args.admissionChannel.onmessage({ receiptId: 11, phase });
      return { request, resolve };
    },
  };
}

it.each(["cancelled", "accepted", "unknown"] as const)(
  "search keeps the prior identical message and attachment while a follow-up is %s",
  async (outcome) => {
    const { state, send, event } = await pendingExport("search-" + outcome);
    const earlier = {
      kind: "user" as const,
      id: "previous",
      text: "HeldBody",
      streaming: false,
      time: 0,
      attachments: [
        { name: "HeldFile.txt", uri: "file:///synthetic/earlier/HeldFile.txt" },
      ],
    };
    state.items.push(earlier);
    const keys = [state.key];
    const states = new Map([[state.key, state]]);
    const check = async (ids: string[]) => {
      const result = await searchLoadedConversations(keys, states, "HeldBody", {
        yieldControl: async () => {},
        parseMarkdown: async (value) => [value],
      });
      const { candidates } = attachmentSearchCandidates(keys, states);
      expect.soft(result.matches).toBe(ids.length);
      expect.soft(result.hits.map((h) => h.itemId)).toEqual(ids);
      expect.soft(candidates.map((c) => c.itemId)).toEqual(ids);
      expect(
        result.hits.every((h) => loadedSearchHitIsCurrent(h, states)),
      ).toBe(true);
      expect(
        candidates.every((c) => attachmentSearchSourceCurrent(c, states)),
      ).toBe(true);
      expect(candidates[0].path).toBe("/synthetic/earlier/HeldFile.txt");
    };
    const { request, resolve } = await send("waiting");
    const next = state.items.find(
      (item) => item.kind === "user" && item !== earlier,
    )!;
    await check([earlier.id]);
    if (outcome === "cancelled") {
      await threads.cancel(state.key);
      resolve({ status: "rejected", reason: "send_wait_cancelled" });
      await request;
      await check([earlier.id]);
      return;
    }
    resolve({ status: outcome });
    await request;
    if (outcome === "unknown") {
      event({ kind: "turnEnd", promptReceiptId: 999, stopReason: "end_turn" });
      await check([earlier.id]);
      event({ kind: "turnEnd", promptReceiptId: 11, stopReason: "end_turn" });
    }
    await check([earlier.id, next.id]);
    expect(attachmentSearchCandidates(keys, states).candidates[1].path).toBe(
      "/synthetic/HeldFolder/HeldFile.txt",
    );
  },
);

it("cannot export a waiting first message and a cancelled draft cannot leak through a frozen snapshot", async () => {
  const { state, capture, send } = await pendingExport("export-cancel", true);
  const { request, resolve } = await send("waiting");
  expect(state.items).toMatchObject([
    { kind: "user", text: "HeldBody", attachments: [{ name: "HeldFile.txt" }] },
  ]);
  expect(hasExportableContent(state)).toBe(false);
  expect(capture).toThrow(expect.objectContaining({ code: "empty" }));
  expect(transcriptMarkdown(state, "Title", "Agent")).not.toContain("Held");
  state.items.push({
    kind: "agent",
    id: "loaded",
    text: "Loaded",
    streaming: false,
    time: 0,
    attachments: [{ name: "Loaded.txt", text: "Original" }],
  });
  const frozen = capture();
  await threads.cancel(state.key);
  resolve({ status: "rejected", reason: "send_wait_cancelled" });
  await request;
  expect(JSON.stringify(frozen)).not.toContain("Held");
  expect(frozen.candidates).toMatchObject([
    { origin: { itemOrdinal: 1, role: "agent" }, displayName: "Loaded.txt" },
  ]);
  expect(JSON.stringify(capture())).not.toContain("Held");
});

it("exports the original same-text message during an offer and both only after acceptance", async () => {
  const { state, capture, send } = await pendingExport("export-duplicate");
  state.items.push({
    kind: "user",
    id: "delivered",
    text: "HeldBody",
    streaming: false,
    time: 0,
    attachments: [],
  });
  const { request, resolve } = await send("offered");
  const frozen = capture();
  resolve({ status: "accepted" });
  await request;
  for (const body of [
    frozen.markdown,
    frozen.archiveMarkdown,
    frozen.detailedMarkdown,
    frozen.detailedArchiveMarkdown,
  ]) {
    expect(body.match(/HeldBody/g)).toHaveLength(1);
    expect(body).not.toMatch(/HeldFolder|HeldFile/);
  }
  expect(frozen.candidates).toEqual([]);
  const confirmed = capture();
  expect(confirmed.markdown.match(/HeldBody/g)).toHaveLength(2);
  expect(confirmed.candidates).toMatchObject([
    {
      origin: { itemOrdinal: 1 },
      source: { kind: "local", path: "/synthetic/HeldFolder/HeldFile.txt" },
    },
  ]);
});

it("keeps unknown delivery out of exports after admission cleanup until its own typed ending", async () => {
  const { state, capture, event, send } = await pendingExport("export-late");
  const { request, resolve } = await send("offered");
  resolve({ status: "unknown" });
  await request;
  expect(state.promptSubmission).toBeUndefined();
  expect(state.items.some((item) => item.kind === "user")).toBe(true);
  event({ kind: "turnEnd", promptReceiptId: 999, stopReason: "end_turn" });
  expect(hasExportableContent(state)).toBe(false);
  event({ kind: "turnEnd", promptReceiptId: 11, stopReason: "end_turn" });
  expect(capture().markdown).toContain("HeldBody");
  expect(capture().candidates).toHaveLength(1);
});

it("does not expose an unconfirmed first prompt through an automatic export title after a transport error", async () => {
  const { state, event, send } = await pendingExport("export-title", true);
  const { request, resolve } = await send("offered");
  event({
    kind: "turnEnd",
    promptReceiptId: 11,
    error: "owned transport error",
  });
  resolve({ status: "unknown" });
  await request;
  expect(transcriptMarkdown(state, state.title ?? "", "Agent")).not.toContain(
    "Held",
  );
});

// The transport supplies the wait state independently of the host's capacity.
it.each([
  ["same Agent", false],
  ["different Agents", false],
  ["same Agent", true],
  ["different Agents", true],
] as const)(
  "cancels only a waiting request while two conversations keep streaming (%s, admission lost first %s)",
  async (kind, late) => {
    const agentId =
      (kind === "same Agent" ? "one" : "two") + (late ? "-late" : "");
    const cwd = "/fixture";
    let waiting!: Prompt;
    let release!: (result: PromptAdmission) => void;
    let receiptId = 20;
    const channel = transport((args, stream) => {
      if (args.content[0].text === "waiting work") {
        waiting = args;
        waiting.admissionChannel.onmessage({ receiptId: 11, phase: "waiting" });
        return new Promise<PromptAdmission>((resolve) => {
          release = resolve;
        });
      }
      args.admissionChannel.onmessage({
        receiptId: ++receiptId,
        phase: "offered",
      });
      stream.onmessage(promptOfferEvent(args, receiptId));
      return { status: "accepted" };
    });
    const a = await threads.open({ agentId, cwd });
    await threads.send(a.key, [{ type: "text", text: "work A" }]);
    const b = await threads.open({
      agentId: kind === "same Agent" ? agentId : late ? "third-late" : "third",
      cwd,
    });
    await threads.send(b.key, [{ type: "text", text: "work B" }]);
    const state = await threads.open({ agentId, cwd });
    if (kind === "different Agents")
      expect(a.nativeSessionId).toBe(b.nativeSessionId);
    const blocks: PromptBlock[] = [
      { type: "text", text: "waiting work" },
      {
        type: "resource_link",
        uri: "https://example.com/owned",
        name: "owned public link",
      },
    ];
    const originalBlocks = structuredClone(blocks);
    const draft = {
      text: "keep local draft",
      attachments: [{ id: "notes", kind: "file" as const, name: "notes.txt" }],
    };
    composerDrafts.update("session:" + state.key, () => structuredClone(draft));
    const request = threads.send(state.key, blocks);
    await vi.waitFor(() => expect(waiting).toBeDefined());
    expect([a.running, b.running, state.running]).toEqual([true, true, false]);
    expect(state.promptAdmission).toMatchObject({
      phase: "waiting",
      cancelling: false,
    });
    chunk(channel(a), "A1");
    chunk(channel(b), "B1");
    if (late) {
      expect(state.identity).toBe("draft");
      const invoke = h.invoke.getMockImplementation()!;
      let confirm!: () => void;
      h.invoke.mockImplementation((command, args) =>
        command === "session_prompt_cancel"
          ? new Promise((resolve) => {
              confirm = () =>
                resolve({ receiptId: 11, outcome: "cancelledBeforeOffer" });
            })
          : invoke(command, args),
      );
      const cancel = threads.cancel(state.key);
      await vi.waitFor(() => expect(confirm).toBeDefined());
      release({ status: "unknown" });
      await request;
      expect(state.uncertainPrompt).toBe(blocks);
      confirm();
      await cancel;
    } else {
      await threads.cancel(state.key);
      release({ status: "rejected", reason: "send_wait_cancelled" });
      await request;
    }
    expect(calls("session_prompt_cancel").map(([, args]) => args)).toEqual([
      expect.objectContaining({
        promptToken: waiting.promptToken,
        connectionId: state.connectionId,
        receiptId: 11,
      }),
    ]);
    expect(calls("session_cancel")).toHaveLength(0);
    expect([a.running, b.running]).toEqual([true, true]);
    chunk(channel(b), "B2");
    channel(b).onmessage({
      kind: "turnEnd",
      promptReceiptId: 22,
      stopReason: "end_turn",
    });
    expect([a.running, b.running]).toEqual([true, false]);
    waiting.admissionChannel.onmessage({ receiptId: 11, phase: "offered" });
    chunk(channel(a), "A2");
    channel(a).onmessage({
      kind: "turnEnd",
      promptReceiptId: 21,
      stopReason: "end_turn",
    });
    await draftPersistence.flush();
    const replies = (thread: ThreadState) =>
      thread.items
        .filter((item) => item.kind === "agent")
        .map((item) => item.text)
        .join("");
    expect([a, b, state].map(replies)).toEqual(["A1A2", "B1B2", ""]);
    expect(state).toMatchObject({
      queuePaused: "stopped",
      queued: [originalBlocks],
      promptAdmission: null,
      running: false,
      submitting: false,
    });
    expect([a.running, b.running]).toEqual([false, false]);
    expect(state.items.some((item) => item.kind === "user")).toBe(false);
    expect(composerDrafts.read(`session:${state.key}`)).toMatchObject(draft);
    expect(
      calls("session_prompt").map(([, args]) => args.connectionId),
    ).toEqual([a.connectionId, b.connectionId, state.connectionId]);
  },
);

async function waitingConversation(name: string, lost = false) {
  const blocks: PromptBlock[] = [
    { type: "text", text: "Waiting work" },
    {
      type: "resource_link",
      uri: "https://example.com/owned",
      name: "owned public link",
    },
  ];
  let args!: Prompt;
  let resolve!: (result: PromptAdmission) => void;
  let reply!: (value: { receiptId: number; outcome: string }) => void;
  const channel = transport(async (input) => {
    if (args) return { status: "accepted" };
    args = input;
    input.admissionChannel.onmessage({ phase: "waiting", receiptId: 11 });
    const result = await new Promise<PromptAdmission>((done) => {
      resolve = done;
    });
    if (lost) throw new Error("lost admission reply");
    return result;
  });
  const invoke = h.invoke.getMockImplementation()!;
  h.invoke.mockImplementation((command, params) =>
    command === "session_prompt_cancel"
      ? new Promise((done) => {
          reply = done;
        })
      : invoke(command, params),
  );
  const state = await threads.open({ agentId: "one", cwd: "/fixture/" + name });
  state.identity = "established";
  const draftKey = "session:" + state.key;
  composerDrafts.update(draftKey, () => ({
    text: "Independent draft",
    attachments: [],
  }));
  const draft = composerDrafts.read(draftKey);
  const request = threads.send(state.key, blocks);
  await vi.waitFor(() => expect(args).toBeDefined());
  const cancel = threads.cancel(state.key);
  await vi.waitFor(() => expect(reply).toBeDefined());
  return {
    state,
    blocks,
    args,
    request,
    cancel,
    resolve,
    reply,
    draft,
    event: (value: unknown) => channel(state).onmessage(value),
  };
}

it.each([
  {
    receiptId: 11,
    outcome: "cancelledBeforeOffer",
    disconnect: false,
    confirmed: true,
  },
  {
    receiptId: 12,
    outcome: "cancelledBeforeOffer",
    disconnect: false,
    confirmed: false,
  },
  {
    receiptId: 11,
    outcome: "cancelRequested",
    disconnect: false,
    confirmed: false,
  },
  {
    receiptId: 11,
    outcome: "cancelledBeforeOffer",
    disconnect: true,
    confirmed: false,
  },
] as const)(
  "applies a late waiting cancellation only to the same undelivered input: %o",
  async ({ receiptId, outcome, disconnect, confirmed }) => {
    const { request, blocks, state, draft, resolve, reply, cancel, event } =
      await waitingConversation(`reply-${receiptId}-${outcome}-${disconnect}`);
    resolve({ status: "unknown" });
    await expect(request).resolves.toEqual({ status: "unknown" });
    expect(state.uncertainPrompt).toBe(blocks);
    if (disconnect) event({ kind: "connectionLost" });
    reply({ receiptId, outcome });
    await cancel;
    expect(calls("session_prompt")).toHaveLength(1);
    expect(calls("session_prompt_cancel")).toHaveLength(1);
    expect(calls("session_cancel")).toHaveLength(0);
    expect(state.queued).toEqual([blocks]);
    expect(composerDrafts.read(`session:${state.key}`)).toBe(draft);
    if (confirmed) {
      expect(state).toMatchObject({
        submitting: false,
        running: false,
        connectionOutcomeUnknown: false,
        uncertainPrompt: null,
        promptAdmission: null,
        queuePaused: "stopped",
      });
      expect(state.items.some((item) => item.kind === "user")).toBe(false);
      expect(
        state.items.filter(
          (item) =>
            item.kind === "notice" &&
            item.message === "已取消等待，原内容已保留。",
        ),
      ).toHaveLength(1);
    } else {
      expect(state.uncertainPrompt).toBe(blocks);
      expect(state.queuePaused).toBe("uncertain");
    }
  },
);

it.each([
  "kept",
  "removed",
  "replaced connection",
  "offered",
  "compaction",
  "tool",
] as const)(
  "does not let a late waiting cancellation override %s work",
  async (scenario) => {
    const { request, blocks, state, args, resolve, reply, cancel, event } =
      await waitingConversation(scenario);
    resolve({ status: "unknown" });
    await request;
    if (scenario === "kept" || scenario === "removed") {
      threads.abandonUncertainPrompt(state.key, blocks, scenario === "kept");
    } else if (scenario === "replaced connection") {
      state.connectionId = "new-connection";
    } else if (scenario === "offered") {
      args.admissionChannel.onmessage({ phase: "offered", receiptId: 11 });
    } else if (scenario === "tool") {
      event({ kind: "toolActivity", toolCallIds: ["pending-tool"] });
      expect(state.activeToolCallIds).toHaveLength(1);
      event({ kind: "toolActivity", toolCallIds: [], reason: "process_ended" });
      event({
        kind: "compactionActivity",
        connectionId: state.connectionId,
        sessionId: state.nativeSessionId,
        compactionIds: [],
        uncertain: false,
        reason: "process_ended",
      });
    } else {
      event({
        kind: "compactionActivity",
        connectionId: state.connectionId,
        sessionId: state.nativeSessionId,
        compactionIds: [],
        uncertain: true,
        reason: "process_ended",
      });
      expect(state.compactionActivity?.processEnded).toBe(true);
    }
    const draft = composerDrafts.read(`session:${state.key}`);
    reply({ receiptId: 11, outcome: "cancelledBeforeOffer" });
    await cancel;
    if (scenario === "tool" || scenario === "compaction") {
      expect(state.uncertainPrompt).toBeNull();
      expect(draftQueues.read(state.key)?.outcomeUnknown).toBe(true);
      event({ kind: "connectionLost" });
    }
    expect(state.connectionOutcomeUnknown).toBe(true);
    expect(threads.canContinueQueue(state)).toBe(false);
    expect(composerDrafts.read(`session:${state.key}`)).toBe(draft);
    expect(calls("session_prompt")).toHaveLength(1);
    if (scenario === "kept" || scenario === "removed") {
      expect(state.queued).toHaveLength(0);
      expect(state.uncertainPrompt).toBeNull();
    } else {
      expect(state.queued).toEqual([blocks]);
      if (scenario === "offered" || scenario === "replaced connection")
        expect(state.uncertainPrompt).toBe(blocks);
    }
  },
);
it("requires an explicit continuation after the cancellation outlives the lost admission IPC", async () => {
  const { request, blocks, state, args, resolve, reply, cancel, event } =
    await waitingConversation("explicit", true);
  event({ kind: "toolActivity", toolCallIds: ["background"] });
  event({ kind: "toolActivity", toolCallIds: [] });
  const next: PromptBlock[] = [{ type: "text", text: "Next queued input" }];
  await threads.send(state.key, next);
  resolve({ status: "unknown" });
  await request;
  expect(draftQueues.read(state.key)?.uncertainIndex).toBe(0);
  reply({ receiptId: 11, outcome: "cancelledBeforeOffer" });
  await cancel;
  await draftPersistence.flush();
  expect(threads.canContinueQueue(state)).toBe(true);
  expect(state.queuePaused).toBe("stopped");
  expect(state.queued).toEqual([blocks, next]);
  expect(draftQueues.read(state.key)?.uncertainIndex).toBeNull();
  expect(draftQueues.read(state.key)?.outcomeUnknown).not.toBe(true);
  expect(calls("session_prompt")).toHaveLength(1);
  const retry = threads.continueQueue(state.key);
  await vi.waitFor(() => expect(calls("session_prompt")).toHaveLength(2));
  const retried = calls("session_prompt")[1][1];
  expect(retried.content).toEqual(blocks);
  expect(retried.promptToken).not.toBe(args.promptToken);
  await retry;
  expect(state.queued).toEqual([next]);
  expect(calls("session_prompt")).toHaveLength(2);
  expect(calls("session_cancel")).toHaveLength(0);
});

it.each([
  "confirmed",
  "foreign",
  "requested",
  "lost",
  "same ending",
  "foreign ending",
  "conflict",
  "offered",
  "background",
] as const)(
  "preserves the exact cancellation across quit before the send reply (%s)",
  async (route) => {
    const {
      request,
      blocks,
      args,
      state,
      draft,
      resolve,
      reply,
      cancel,
      event,
    } = await waitingConversation("quit-" + route);
    const confirmed =
      route === "confirmed" ||
      route === "background" ||
      route === "foreign ending";
    const next: PromptBlock[] = [{ type: "text", text: "Next request" }];
    state.queued.push(next);
    args.admissionChannel.onmessage({
      receiptId: 11,
      phase: route === "offered" ? "offered" : "preparing",
    });
    reply({
      receiptId: route === "foreign" ? 12 : 11,
      outcome:
        route === "requested" ? "cancelRequested" : "cancelledBeforeOffer",
    });
    await cancel;
    if (route === "same ending" || route === "foreign ending")
      event({
        kind: "turnEnd",
        promptReceiptId: route === "same ending" ? 11 : 12,
        stopReason: "end_turn",
      });
    if (route === "conflict")
      args.admissionChannel.onmessage({ receiptId: 11, phase: "offered" });
    if (route === "lost") event({ kind: "connectionLost" });
    if (route === "background") state.activeToolCallIds = ["active-tool"];
    try {
      threads.pauseQueuesForExit(true);
      await draftPersistence.flush();
      const saved = draftQueues.read(state.key);
      expect(saved?.blocks).toEqual([blocks, next]);
      expect(saved?.uncertainIndex).toBe(confirmed ? null : 0);
      if (confirmed)
        expect(!!saved?.outcomeUnknown).toBe(route === "background");
      expect(composerDrafts.read(`session:${state.key}`)).toBe(draft);
      expect(state.queuePaused).toBeTruthy();
      expect(calls("session_prompt")).toHaveLength(1);
    } finally {
      resolve({ status: "unknown" });
      await request;
    }
    expect(state.queued).toEqual([blocks, next]);
    expect(calls("session_prompt")).toHaveLength(1);
  },
);
