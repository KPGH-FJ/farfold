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

import { threads } from "./sessions";
import { AgentPreparation } from "./agent_preparation";
import { authenticationRequired, useAuthentication } from "./authentication";
import type { ThreadState, PromptBlock } from "./session_types";
import type { PromptAdmission } from "./queue";
import { draftPersistence, composerDrafts } from "./drafts";
import { emitOpeningHeader } from "./session_open_test_fixture";

afterEach(async () => {
  await draftPersistence.flush();
  vi.restoreAllMocks();
});

type Channel = { onmessage(value: unknown): void };
type Prompt = {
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

// The transport supplies the wait state independently of the host's capacity.
it.each(["same Agent", "different Agents"])(
  "cancels only a waiting request while two conversations keep streaming (%s)",
  async (kind) => {
    const agentId = kind === "same Agent" ? "one" : "two";
    const cwd = "/fixture";
    let waiting!: Prompt;
    let release!: (result: PromptAdmission) => void;
    let receiptId = 20;
    const channel = transport((args) => {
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
      return { status: "accepted" };
    });
    const a = await threads.open({ agentId, cwd });
    await threads.send(a.key, [{ type: "text", text: "work A" }]);
    const b = await threads.open({
      agentId: kind === "same Agent" ? agentId : "third",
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
    await threads.cancel(state.key);
    release({ status: "rejected", reason: "send_wait_cancelled" });
    await request;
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
