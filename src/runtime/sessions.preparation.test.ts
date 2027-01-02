import { afterEach, beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));
import { threads } from "./sessions";
import { AgentPreparation } from "./agent_preparation";
import { composerDrafts, draftPersistence } from "./drafts";
import { emitOpeningHeader } from "./session_open_test_fixture";
import { ZERO_SEND_STRINGS } from "./conversation_access";
import * as sessionEvents from "./session_event_projection";
const settings = new Map<string, unknown>();
const readOnlyReceipt = {
  accountVerified: true,
  provider: "openai",
  fileAccess: "read-only",
  toolNetwork: false,
  approval: "on-request",
  model: "gpt-6-astra",
  effort: "ultra",
} as const;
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
  h.invoke.mockReset();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await draftPersistence.flush();
});

it("keeps a checked ID as an established read-only conversation across open and reopen without prompt admission", async () => {
  const receipt = readOnlyReceipt;
  const input = { agentId: "receipt-test", cwd: "/receipt" };
  const opens: { purpose: unknown; nativeId: unknown }[] = [];
  h.invoke.mockImplementation(async (command, io) => {
    if (command !== "session_open") return localCommand(command, io);
    opens.push({ purpose: io.openPurpose, nativeId: io.nativeSessionId });
    const result = {
      cwd: input.cwd,
      nativeSessionId: "receipt",
      connectionId: `receipt-connection-${opens.length}`,
      resumed: Boolean(io.nativeSessionId),
      historyEmptyConfirmed: true,
      conversationAccess: { kind: "zero-send", receipt },
    };
    emitOpeningHeader(io, result);
    if (result.resumed)
      io.channel.onmessage({
        kind: "session_history_complete",
        openToken: io.openToken,
      });
    return result;
  });
  const state = await threads.open({
    ...input,
    fresh: true,
    openPurpose: "codex-official-check",
  });
  expect(state.identity).toBe("established");
  expect(state.conversationAccess?.receipt).toEqual(receipt);
  const blocks = [{ type: "text", text: "Keep this message" }] as const;
  await expect(threads.send(state.key, [...blocks])).resolves.toEqual({
    status: "rejected",
    reason: "unavailable",
  });
  expect(state.queued).toEqual([]);
  state.connectionLost = true;
  const reopened = await threads.open({
    ...input,
    nativeSessionId: state.nativeSessionId,
  });
  expect(reopened.key).toBe(state.key);
  expect(reopened.conversationAccess?.receipt).toEqual(receipt);
  expect(opens).toEqual([
    { purpose: "codex-official-check", nativeId: null },
    { purpose: undefined, nativeId: "receipt" },
  ]);
  await threads.continueQueue(reopened.key);
  expect(
    h.invoke.mock.calls.some(([command]) => command === "session_prompt"),
  ).toBe(false);
});

it.each([
  {
    id: "bounded",
    status: "completed",
    outcome: "accepted",
  },
  { id: "legacy", status: "completed", outcome: "accepted" },
  {
    id: "mismatch",
    status: "completed",
    outcome: "unknown",
  },
  { id: "retired", status: "completed", outcome: "retired" },
  { id: "rejected", status: "rejected", outcome: "rejected" },
  { id: "unknown", status: "unknown", outcome: "unknown" },
])(
  "admits one explicit checked text send and follows only its matching completion: $id",
  async ({ id, status, outcome }) => {
    const permit = "a".repeat(32);
    const text = "Reply with a short sentence.";
    const blocks = [{ type: "text", text }] as const;
    const sessionId = id === "mismatch" ? "different" : id;
    const sourceEvents = [
      {
        method: "item/reasoning/summaryTextDelta",
        params: { threadId: sessionId, turnId: "turn-1", delta: "First" },
      },
      {
        method: "thread/tokenUsage/updated",
        params: { threadId: sessionId, turnId: "turn-1", usage: { input: 3 } },
      },
    ];
    const applySessionEvent = sessionEvents.applySessionEvent;
    const observed: unknown[] = [];
    vi.spyOn(sessionEvents, "applySessionEvent").mockImplementation(
      (...args) => {
        const [owner, event] = args;
        if (
          event &&
          typeof event === "object" &&
          "method" in event &&
          event.method === "_farfold/session/native_event"
        )
          observed.push({
            key: owner.key,
            connectionId: owner.connectionId,
            displayedItems: owner.items.length,
            event,
          });
        applySessionEvent(...args);
      },
    );
    h.invoke.mockImplementation(async (command, io) => {
      if (command === "session_codex_short_text") {
        if (id === "retired") {
          await threads.close(state.key);
          await threads.open({
            agentId: state.agentId,
            cwd: state.cwd,
            nativeSessionId: state.nativeSessionId,
          });
        }
        return {
          status,
          sessionId,
          turnId: "turn-1",
          reply: "The actual reply.",
          ...(id !== "legacy" && { sourceEvents }),
        };
      }
      if (command !== "session_open") return localCommand(command, io);
      const opened = {
        cwd: io.cwd,
        nativeSessionId: id,
        connectionId: `connection-${id}`,
        resumed: Boolean(io.nativeSessionId),
        historyEmptyConfirmed: true,
        conversationAccess: {
          kind: "zero-send",
          receipt: readOnlyReceipt,
          ...(io.nativeSessionId && { shortText: { permit } }),
        },
      };
      emitOpeningHeader(io, opened);
      if (opened.resumed)
        io.channel.onmessage({
          kind: "session_history_complete",
          openToken: io.openToken,
        });
      return opened;
    });
    const original = await threads.open({
      agentId: "receipt-test",
      cwd: `/receipt-${id}`,
      fresh: true,
      openPurpose: "codex-official-check",
    });
    original.connectionLost = true;
    const state = await threads.open({
      agentId: original.agentId,
      cwd: original.cwd,
      nativeSessionId: original.nativeSessionId,
    });
    expect(state.key).toBe(original.key);
    expect(state.resumed).toBe(true);
    expect(
      h.invoke.mock.calls.some(
        ([command]) => command === "session_codex_short_text",
      ),
    ).toBe(false);
    const key = `session:${state.key}`;
    composerDrafts.update(key, (draft) => ({ ...draft, text }));
    const value = composerDrafts.read(key);
    await expect(threads.send(state.key, [...blocks])).resolves.toEqual({
      status: "rejected",
      reason: "unavailable",
    });
    await expect(
      threads.send(state.key, [...blocks, ...blocks], { key, value }),
    ).rejects.toThrow(ZERO_SEND_STRINGS.sendingUnavailable);
    const submitted = threads.send(state.key, [...blocks], { key, value });
    await threads.cancel(state.key);
    expect(
      h.invoke.mock.calls.some(([command]) => command === "session_cancel"),
    ).toBe(false);
    await expect(
      threads.send(state.key, [...blocks], { key, value }),
    ).rejects.toThrow(ZERO_SEND_STRINGS.sendingUnavailable);
    if (outcome === "accepted") {
      await expect(submitted).resolves.toEqual({ status: "accepted" });
      expect(state.items).toMatchObject([
        { kind: "user", text },
        { kind: "agent", text: "The actual reply." },
        { kind: "settled", status: "done", replyReceived: true },
      ]);
    } else {
      await expect(submitted).rejects.toThrow(
        outcome === "rejected"
          ? ZERO_SEND_STRINGS.shortTextRejected
          : ZERO_SEND_STRINGS.shortTextUnknown,
      );
      if (outcome === "unknown")
        expect(state.items).toMatchObject([
          { kind: "settled", status: "unknown", replyReceived: false },
        ]);
      else expect(state.items).toEqual([]);
      if (outcome === "retired")
        expect(threads.thread(state.key)?.items).toEqual([]);
      expect(composerDrafts.read(key).text).toBe(text);
      expect(state.openError).toBe(
        outcome === "rejected" ? ZERO_SEND_STRINGS.shortTextRecheck : null,
      );
    }
    expect(observed).toEqual(
      id === "bounded"
        ? sourceEvents.map((event) => ({
            key: state.key,
            connectionId: state.connectionId,
            displayedItems: 0,
            event: {
              kind: "notification",
              method: "_farfold/session/native_event",
              params: { sessionId, event },
            },
          }))
        : [],
    );
    expect(state.conversationAccess?.shortText).toBeUndefined();
    expect(state.queued).toEqual([]);
    expect(
      h.invoke.mock.calls.filter(
        ([command]) => command === "session_codex_short_text",
      ),
    ).toEqual([
      [
        "session_codex_short_text",
        {
          agentId: state.agentId,
          cwd: state.cwd,
          sessionId: id,
          connectionId: state.connectionId,
          permit,
          text,
        },
      ],
    ]);
    expect(
      h.invoke.mock.calls.some(([command]) => command === "session_prompt"),
    ).toBe(false);
  },
);

it.each([
  [
    "AGENT_OPEN_SEND_OUTCOME_UNKNOWN",
    "上条消息结果尚未确认，草稿已保留。请暂时不要重发。",
  ],
  [
    "AGENT_OPEN_SERVICE_RUNTIME_UNVERIFIED",
    "无法确认本次连接的 Agent 程序支持所选 API 服务。原内容已保留。请在设置中检查程序和服务后重试。",
  ],
])(
  "presents %s on cold open and keeps the original draft protected",
  async (reason, message) => {
    const input = {
      agentId: "receipt-test",
      cwd: "/receipt-unknown",
      nativeSessionId: reason,
    };
    const key = `${input.agentId}:${input.cwd}:${input.nativeSessionId}`;
    const draftKey = `session:${key}`;
    const text = "Keep this pending draft.";
    h.invoke.mockImplementation(async (command, io) => {
      if (command === "agent_work_get") return { cwd: io.cwd };
      if (command === "session_open") throw reason;
      return localCommand(command, io);
    });
    composerDrafts.update(draftKey, (draft) => ({ ...draft, text }));

    await expect(threads.open(input)).rejects.toBe(reason);
    expect(threads.thread(key)).toMatchObject({
      openError: message,
      connectionLost: true,
    });
    await expect(
      threads.send(key, [{ type: "text", text }], {
        key: draftKey,
        value: composerDrafts.read(draftKey),
      }),
    ).rejects.toThrow("消息未发送");
    expect(composerDrafts.read(draftKey).text).toBe(text);
    expect(
      h.invoke.mock.calls.filter(([command]) =>
        ["session_prompt", "session_codex_short_text"].includes(command),
      ),
    ).toEqual([]);
  },
);

it("rechecks the same checked conversation after a confirmed non-send and keeps the draft until manual send", async () => {
  const input = {
    agentId: "receipt-test",
    cwd: "/receipt-expired",
    nativeSessionId: "expired",
  };
  const text = "Keep this draft for a manual send.";
  const blocks = [{ type: "text", text }] as const;
  const opens: unknown[] = [];
  const sends: unknown[] = [];
  const oldPermit = "a".repeat(32);
  const newPermit = "b".repeat(32);
  h.invoke.mockImplementation(async (command, io) => {
    if (command === "agent_work_get") return { cwd: io.cwd };
    if (command === "session_codex_short_text") {
      sends.push(io.permit);
      return io.permit === oldPermit
        ? { status: "rejected", message: "Expired" }
        : {
            status: "completed",
            sessionId: input.nativeSessionId,
            turnId: "manual",
            reply: "Done.",
          };
    }
    if (command !== "session_open") return localCommand(command, io);
    opens.push(io.nativeSessionId);
    const opened = {
      cwd: io.cwd,
      nativeSessionId: io.nativeSessionId,
      connectionId: `checked-${opens.length}`,
      resumed: true,
      historyEmptyConfirmed: true,
      conversationAccess: {
        kind: "zero-send",
        receipt: readOnlyReceipt,
        shortText: { permit: opens.length === 1 ? oldPermit : newPermit },
      },
    };
    emitOpeningHeader(io, opened);
    io.channel.onmessage({
      kind: "session_history_complete",
      openToken: io.openToken,
    });
    return opened;
  });

  const state = await threads.open(input);
  const key = `session:${state.key}`;
  composerDrafts.update(key, (draft) => ({ ...draft, text }));
  const value = composerDrafts.read(key);
  await expect(
    threads.send(state.key, [...blocks], { key, value }),
  ).rejects.toThrow(ZERO_SEND_STRINGS.shortTextRejected);
  expect(state.items).toEqual([]);
  expect(state.conversationAccess?.shortText).toBeUndefined();
  expect(state.conversationAccess?.receipt).toBeUndefined();
  expect(state.openError).toBe(ZERO_SEND_STRINGS.shortTextRecheck);

  const reopened = await threads.reconnect(state.key);
  expect(reopened?.key).toBe(state.key);
  expect(reopened?.openError).toBeNull();
  expect(reopened?.conversationAccess?.receipt).toEqual(readOnlyReceipt);
  expect(opens).toEqual([input.nativeSessionId, input.nativeSessionId]);
  expect(composerDrafts.read(key).text).toBe(text);
  expect(sends).toEqual([oldPermit]);
  await expect(
    threads.send(state.key, [...blocks], {
      key,
      value: composerDrafts.read(key),
    }),
  ).resolves.toEqual({ status: "accepted" });
  expect(sends).toEqual([oldPermit, newPermit]);
});

it("rejects a legacy receipt returned for the checked-conversation action", async () => {
  h.invoke.mockImplementation(async (command, io) => {
    if (command !== "session_open") return localCommand(command, io);
    const result = {
      cwd: io.cwd,
      nativeSessionId: "legacy",
      connectionId: "legacy",
      resumed: false,
    };
    emitOpeningHeader(io, result);
    return result;
  });
  await expect(
    threads.open({
      agentId: "receipt-test",
      cwd: "/invalid-receipt",
      fresh: true,
      openPurpose: "codex-official-check",
    }),
  ).rejects.toThrow(ZERO_SEND_STRINGS.openFailed);
  expect(
    h.invoke.mock.calls.filter(([command]) => command === "session_open"),
  ).toHaveLength(1);
});

it.each([
  ["codex-official-work", "workspaceWriteVerified"],
  ["codex-official-readonly-work", "readOnlyWorkVerified"],
] as const)(
  "opens %s without sending, then admits one ordinary prompt and reopens its original history",
  async (purpose, flag) => {
    const input = {
      agentId: "work-receipt-test",
      cwd: "/work-receipt/" + purpose,
    };
    let opens = 0;
    h.invoke.mockImplementation(async (command, io) => {
      if (command === "session_prompt") {
        io.admissionChannel.onmessage({ phase: "offered", receiptId: 41 });
        return { status: "accepted" };
      }
      if (command !== "session_open") return localCommand(command, io);
      opens += 1;
      const result = {
        cwd: input.cwd,
        nativeSessionId: "work",
        connectionId: `work-connection-${opens}`,
        resumed: Boolean(io.nativeSessionId),
        [flag]: true,
        configCheck: {
          status: "ready",
          issues: [],
          protectedIds: [],
          current: { choices: [] },
        },
      };
      emitOpeningHeader(io, result);
      if (result.resumed) {
        for (const [role, content] of [
          ["user", "One ordinary prompt"],
          ["agent", "Original file stays available"],
        ]) {
          io.channel.onmessage({
            sessionId: result.nativeSessionId,
            update: {
              sessionUpdate: `${role}_message_chunk`,
              content: { type: "text", text: content },
            },
          });
        }
        io.channel.onmessage({
          kind: "session_history_complete",
          openToken: io.openToken,
        });
      }
      return result;
    });
    const prompts = () =>
      h.invoke.mock.calls.filter(([command]) => command === "session_prompt");
    const state = await threads.open({
      ...input,
      fresh: true,
      openPurpose: purpose,
    });
    expect(state[flag]).toBe(true);
    expect(state.conversationAccess).toBeUndefined();
    expect(state.identity).toBe("established");
    expect(prompts()).toHaveLength(0);
    const message = [{ type: "text" as const, text: "One ordinary prompt" }];
    await expect(threads.send(state.key, message)).resolves.toMatchObject({
      status: "accepted",
    });
    expect(prompts()).toHaveLength(1);
    expect(prompts()[0]?.[1]).toMatchObject({
      sessionId: state.nativeSessionId,
      content: message,
    });
    state.connectionLost = true;
    const reopened = await threads.open({
      ...input,
      nativeSessionId: state.nativeSessionId,
    });
    expect(reopened.key).toBe(state.key);
    expect(reopened[flag]).toBe(true);
    expect(reopened.items).toContainEqual(
      expect.objectContaining({ text: "Original file stays available" }),
    );
    expect(prompts()).toHaveLength(1);
    if (flag === "readOnlyWorkVerified") {
      reopened.connectionLost = true;
      h.invoke.mockImplementation(async (command, io) => {
        if (command !== "session_open") return localCommand(command, io);
        const result = {
          cwd: input.cwd,
          nativeSessionId: state.nativeSessionId,
          connectionId: "unsafe",
          resumed: true,
          workspaceWriteVerified: true,
        };
        emitOpeningHeader(io, result);
        io.channel.onmessage({
          kind: "session_history_complete",
          openToken: io.openToken,
        });
        return result;
      });
      await expect(
        threads.open({ ...input, nativeSessionId: state.nativeSessionId }),
      ).rejects.toThrow();
      expect(prompts()).toHaveLength(1);
    }
  },
);

it.each([
  { workspaceWriteVerified: "true" },
  { workspaceWriteVerified: true, readOnlyWorkVerified: true },
  { workspaceWriteVerified: true, conversationAccess: { kind: "zero-send" } },
  { workspaceWriteVerified: true, service: { id: "another-source" } },
])(
  "blocks an official work response lacking exclusive write verification: %j",
  async (receipt) => {
    h.invoke.mockImplementation(async (command, io) => {
      if (command !== "session_open") return localCommand(command, io);
      const result = {
        cwd: io.cwd,
        nativeSessionId: "unverified",
        connectionId: "unverified-work-connection",
        resumed: false,
        ...receipt,
      };
      emitOpeningHeader(io, result);
      return result;
    });
    await expect(
      threads.open({
        agentId: "work-receipt-test",
        cwd: "/invalid-work",
        fresh: true,
        openPurpose: "codex-official-work",
      }),
    ).rejects.toThrow(ZERO_SEND_STRINGS.openWorkFailed);
    expect(
      h.invoke.mock.calls.some(([command]) => command === "session_prompt"),
    ).toBe(false);
  },
);

const waitTarget = { agentId: "draft-wait", cancelWaitingDraft: true } as const;
type DraftOpening = {
  wire: Parameters<typeof emitOpeningHeader>[0] & {
    draftWaitChannel: { onmessage(event: unknown): void };
  };
  ready(): void;
  reject(reason: string): void;
};

function draftOpens() {
  const opens: DraftOpening[] = [];
  const cancellations: { token: string; confirm(result: boolean): void }[] = [];
  h.invoke.mockImplementation((command: string, args) => {
    if (command === "session_cancel_waiting_draft")
      return new Promise<boolean>((resolve) => {
        cancellations.push({ token: args.openToken, confirm: resolve });
      });
    if (command !== "session_open")
      return Promise.resolve(localCommand(command, args));
    return new Promise((resolve, reject) => {
      const result = {
        cwd: args.cwd,
        nativeSessionId: `draft-wait-${args.openToken}`,
        connectionId: `connection-${args.openToken}`,
        resumed: false,
      };
      opens.push({
        wire: args,
        ready: () => {
          emitOpeningHeader(args, result);
          resolve(result);
        },
        reject,
      });
    });
  });
  return { opens, cancellations };
}

it("keeps a shared draft open when another interested caller joins as the first leaves", async () => {
  const { opens, cancellations } = draftOpens();
  const a = new AbortController();
  const b = new AbortController();
  const input = { ...waitTarget, cwd: "/coalesced" };
  const first = threads.open({ ...input, inquirySignal: a.signal });
  const { openToken, draftWaitChannel } = opens[0].wire;
  draftWaitChannel.onmessage({ openToken });
  a.abort();
  const second = threads.open({ ...input, inquirySignal: b.signal });
  expect(second).toBe(first);
  await Promise.resolve();
  expect(cancellations).toEqual([]);
  opens[0].ready();
  expect((await second).cwd).toBe(input.cwd);
  b.abort();
  draftWaitChannel.onmessage({ openToken });
  expect(cancellations).toEqual([]);
});

it.each([
  { case: "confirmed", confirmed: true, stillCurrent: true },
  { case: "unconfirmed", confirmed: false, stillCurrent: true },
  { case: "caller-left", confirmed: true, stillCurrent: false },
])(
  "lets a late same-target caller proceed only after confirmed withdrawal: $case",
  async ({ case: name, confirmed, stillCurrent }) => {
    const { opens, cancellations } = draftOpens();
    const a = new AbortController();
    const b = new AbortController();
    const input = { ...waitTarget, cwd: `/late-${name}` };
    const first = threads.open({ ...input, inquirySignal: a.signal });
    const firstResult = first.catch((error) => error);
    const { openToken, draftWaitChannel } = opens[0].wire;
    a.abort();
    await Promise.resolve();
    const late = threads.open({ ...input, inquirySignal: b.signal });
    const lateResult = late.catch((error) => error);
    expect(late).not.toBe(first);
    draftWaitChannel.onmessage({ openToken: "foreign-token" });
    draftWaitChannel.onmessage({ openToken, extra: true });
    expect(cancellations).toEqual([]);
    draftWaitChannel.onmessage({ openToken });
    draftWaitChannel.onmessage({ openToken });
    expect(cancellations.map(({ token }) => token)).toEqual([openToken]);
    opens[0].reject("original waiting open ended");
    expect(await firstResult).toBe("original waiting open ended");
    expect(opens).toHaveLength(1);
    if (!stillCurrent) b.abort();
    cancellations[0].confirm(confirmed);
    if (confirmed && stillCurrent) {
      await vi.waitFor(() => expect(opens).toHaveLength(2));
      expect(opens[1].wire.openToken).not.toBe(openToken);
      opens[1].ready();
      expect(await lateResult).toMatchObject({ cwd: input.cwd });
    } else {
      expect(await lateResult).toBe("original waiting open ended");
      expect(opens).toHaveLength(1);
    }
    expect(
      h.invoke.mock.calls.filter(
        ([name]) => name === "session_cancel_waiting_draft",
      ),
    ).toEqual([["session_cancel_waiting_draft", { openToken }]]);
  },
);

it("isolates simultaneous preparation and ordinary drafts even when both request a fresh session", async () => {
  const opens: ((
    result: Parameters<typeof emitOpeningHeader>[1] & { resumed: boolean },
  ) => void)[] = [];
  h.invoke.mockImplementation((command: string, args) =>
    command === "session_open"
      ? new Promise((resolve) => {
          opens.push((result) => {
            emitOpeningHeader(args, result);
            resolve(result);
          });
        })
      : Promise.resolve(localCommand(command, args)),
  );
  const ordinary = threads.open({
    agentId: "scope-test",
    cwd: "/work",
    fresh: true,
  });
  const preparing = threads.open({
    agentId: "scope-test",
    cwd: "/work",
    fresh: true,
    draftScope: "setup",
  });
  expect(opens).toHaveLength(2);
  opens[0]({
    cwd: "/work",
    nativeSessionId: "ordinary",
    connectionId: "ordinary-connection",
    resumed: false,
  });
  opens[1]({
    cwd: "/work",
    nativeSessionId: "preparation",
    connectionId: "preparation-connection",
    resumed: false,
  });
  const [a, b] = await Promise.all([ordinary, preparing]);
  for (const [command, args] of h.invoke.mock.calls)
    if (command === "session_open")
      expect(args).not.toHaveProperty("draftWaitChannel");
  expect(a.key).not.toBe(b.key);
  expect(await threads.open({ agentId: "scope-test", cwd: "/work" })).toBe(a);
  expect(
    await threads.open({
      agentId: "scope-test",
      cwd: "/work",
      draftScope: "setup",
    }),
  ).toBe(b);
});

it.each(["accepted", "rejected", "unknown"] as const)(
  "returns %s admission without pretending the Agent finished",
  async (status) => {
    h.invoke.mockImplementation(async (command: string, args) =>
      command === "session_prompt" ? { status } : localCommand(command, args),
    );
    const s = threads.markOpenFailed(
      `receipt:/work:${status}`,
      "receipt",
      "/work",
      status,
      "",
    );
    s.openError = null;
    s.connectionLost = false;
    expect(
      await threads.send(s.key, [{ type: "text", text: "check" }]),
    ).toEqual({ status });
    expect(s.items.some((item) => item.kind === "settled")).toBe(false);
  },
);

it("requires explicit preparation of a fresh draft after a rejected test, without resuming a paused queue", async () => {
  h.invoke.mockClear();
  let sequence = 0;
  let prompts = 0;
  h.invoke.mockImplementation(async (command: string, args) => {
    if (command === "session_open") {
      const result = {
        cwd: "/work",
        nativeSessionId: `rejection-${++sequence}`,
        connectionId: `rejection-connection-${sequence}`,
        resumed: false,
      };
      emitOpeningHeader(args, result);
      return result;
    }
    if (command === "session_prompt")
      return ++prompts === 1
        ? { status: "rejected", reason: "failed" }
        : { status: "accepted" };
    return localCommand(command, args);
  });
  const controller = new AgentPreparation(threads, () => "rejected-test");
  const send = vi.spyOn(threads, "send");
  const input = {
    agentId: "rejected-prepare",
    agentName: "Example",
    cwd: "/work",
    program: "program",
    service: null,
  };
  await controller.prepare(input);
  const rejectedKey = controller.getSnapshot().threadKey!;
  const rejected = threads.thread(rejectedKey)!;
  await controller.start();
  expect(controller.getSnapshot().phase).toBe("failed");
  expect(rejected.queuePaused).toBe("failed");
  expect(rejected.queued).toHaveLength(0);

  await controller.start();
  expect(prompts).toBe(1);
  expect(send).toHaveBeenCalledTimes(1);
  expect(rejected.queued).toHaveLength(0);
  await controller.prepare(input, true);
  const freshKey = controller.getSnapshot().threadKey!;
  expect(freshKey).not.toBe(rejectedKey);
  expect(threads.thread(rejectedKey)).toBeUndefined();
  expect(rejected.queuePaused).toBe("failed");
  expect(controller.getSnapshot().phase).toBe("untested");
  expect(prompts).toBe(1);

  await controller.start();
  expect(prompts).toBe(2);
  expect(threads.thread(freshKey)?.identity).toBe("established");
  send.mockRestore();
});

it("retains an unapplied explicit model choice as a read failure until an explicit retry", async () => {
  let sequence = 0;
  const input = {
    agentId: "unapplied-choice",
    agentName: "Example",
    cwd: "/work",
    program: "program",
    service: null,
    config: { model: "chosen", reasoning: "high" },
  };
  h.invoke.mockImplementation(async (command: string, args) => {
    if (command === "session_open") {
      sequence++;
      const result = {
        cwd: "/work",
        nativeSessionId: `choice-${sequence}`,
        connectionId: `choice-connection-${sequence}`,
        resumed: false,
        warnings:
          sequence === 1
            ? ["private upstream details must not become UI text"]
            : [],
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            category: "model",
            currentValue: "chosen",
            options: [],
          },
          {
            id: "reasoning",
            name: "Reasoning",
            type: "select",
            currentValue: sequence === 1 ? "off" : "high",
            options: [],
          },
        ],
      };
      emitOpeningHeader(args, result);
      return result;
    }
    return localCommand(command, args);
  });
  const controller = new AgentPreparation(threads, () => "choice");
  await controller.prepare(input);
  expect(controller.getSnapshot()).toMatchObject({
    phase: "failed",
    input,
    config: { model: "chosen", reasoning: "off" },
    error: expect.any(String),
  });
  expect(controller.getSnapshot().error).not.toContain("private upstream");
  await controller.start();
  await controller.prepare(input);
  expect(sequence).toBe(1);
  expect(input.config).toEqual({ model: "chosen", reasoning: "high" });
  expect(h.invoke.mock.calls.some(([cmd]) => cmd === "session_prompt")).toBe(
    false,
  );
  await controller.prepare(input, true);
  expect(sequence).toBe(2);
  expect(controller.getSnapshot()).toMatchObject({
    phase: "untested",
    error: null,
    config: input.config,
  });
});

it("prefers complete modern options over separate modes during model reading", async () => {
  const options = [
    {
      id: "model",
      name: "Model",
      type: "select",
      category: "model",
      currentValue: "chosen",
      options: [],
    },
    {
      id: "thought_level",
      name: "Thinking",
      type: "select",
      category: "thought_level",
      currentValue: "off",
      options: [],
    },
  ];
  h.invoke.mockImplementation(async (command: string, args) => {
    if (command === "session_open") {
      const result = {
        cwd: "/work",
        nativeSessionId: "separate",
        connectionId: "separate-mode-connection",
        resumed: false,
        configOptions: options,
        modes: {
          currentModeId: "off",
          availableModes: [{ id: "off", name: "Off" }],
        },
        warnings: [],
      };
      emitOpeningHeader(args, result);
      args.channel.onmessage({
        update: {
          sessionUpdate: "config_option_update",
          configOptions: options,
        },
      });
      args.channel.onmessage({
        update: {
          sessionUpdate: "config_option_update",
          configOptions: options,
        },
      });
      args.channel.onmessage({
        update: { sessionUpdate: "current_mode_update", currentModeId: "off" },
      });
      return result;
    }
    return localCommand(command, args);
  });
  const controller = new AgentPreparation(threads, () => "modes");
  const config = { model: "chosen", thought_level: "off" };
  await controller.prepare({
    agentId: "separate-mode",
    agentName: "Example",
    cwd: "/work",
    program: "program",
    service: null,
    config,
  });
  expect(controller.getSnapshot()).toMatchObject({
    phase: "untested",
    config,
    error: null,
  });
  expect(
    threads.thread(controller.getSnapshot().threadKey!)?.modesSeparate,
  ).toBe(false);
});

it("keeps a real category-less mode at initial open and routes its changes through config options", async () => {
  const option = {
    id: "mode",
    name: "Actual mode",
    type: "select",
    currentValue: "real-a",
    options: [
      { value: "real-a", name: "A" },
      { value: "real-b", name: "B" },
    ],
  };
  h.invoke.mockImplementation(async (command: string, args) => {
    if (command === "session_open") {
      const result = {
        cwd: "/work",
        nativeSessionId: "mode",
        connectionId: "real-category-less-mode-connection",
        resumed: false,
        configOptions: [option],
        modes: {
          currentModeId: "separate",
          availableModes: [{ id: "separate", name: "Separate" }],
        },
        warnings: [],
      };
      emitOpeningHeader(args, result);
      return result;
    }
    if (command === "session_set_config")
      return {
        configOptions: [{ ...option, currentValue: args.value }],
        configCheck: { status: "ready", issues: [], current: {} },
        permissionConfigId: null,
        permissionState: "ready",
        service: null,
      };
    return localCommand(command, args);
  });
  const controller = new AgentPreparation(threads, () => "real-mode");
  await controller.prepare({
    agentId: "real-category-less-mode",
    agentName: "Example",
    cwd: "/work",
    program: "program",
    service: null,
    config: { mode: "real-a" },
  });
  const snapshot = controller.getSnapshot();
  const state = threads.thread(snapshot.threadKey!)!;
  expect(state.configOptions.map((value) => value.id)).toEqual(["mode"]);
  expect(state.modesSeparate).toBe(false);
  expect(snapshot).toMatchObject({
    phase: "untested",
    config: { mode: "real-a" },
  });
  await threads.setConfig(state.key, "mode", "real-b");
  expect(h.invoke).toHaveBeenCalledWith(
    "session_set_config",
    expect.objectContaining({ configId: "mode", value: "real-b" }),
  );
  expect(
    h.invoke.mock.calls.some(([command]) => command === "session_set_mode"),
  ).toBe(false);
  expect(state.configOptions).toHaveLength(1);
  expect(controller.getSnapshot().config).toEqual({ mode: "real-b" });
});
