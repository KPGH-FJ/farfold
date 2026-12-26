import { afterEach, expect, it, vi } from "vitest";
import { composerDrafts, draftQueues } from "./drafts";
import { conversationKey } from "./conversation_key";
import { threads } from "./sessions";
import { SessionOpenReplay } from "./session_open_replay";
import { STRINGS } from "./strings";

it.each([
  "text only",
  "earlier turn",
  "matching turn",
  "failed",
  "cancelled",
] as const)(
  "keeps the same partial reply and checks its own stop evidence (%s)",
  (evidence) => {
    const input = {
      agentId: "sample",
      cwd: "/sample",
      nativeSessionId: "history",
    };
    const connectionId = "opened";
    const replay = new SessionOpenReplay(input, undefined, undefined, "own");
    replay.push({
      kind: "sessionOpening",
      openToken: replay.token,
      cwd: input.cwd,
      sessionId: input.nativeSessionId,
      connectionId,
    });
    for (const id of ["first", "second"]) {
      replay.push({
        update: {
          sessionUpdate: "user_message_chunk",
          messageId: id,
          content: { type: "text", text: "List the steps" },
        },
      });
      replay.push({
        update: {
          sessionUpdate: "agent_message_chunk",
          messageId: "answer-" + id,
          content: {
            type: "text",
            text: id === "first" ? "One, two." : "One, tw",
          },
        },
      });
    }
    const toolOnly = evidence === "failed" || evidence === "cancelled";
    if (toolOnly) {
      replay.push({
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "last-step",
          title: "Check result",
          status: "in_progress",
        },
      });
      replay.push({
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "last-step",
          status: evidence,
        },
      });
    }
    if (evidence === "earlier turn" || evidence === "matching turn")
      replay.push({
        kind: "historicalReplyStopped",
        nativeSessionId: input.nativeSessionId,
        connectionId,
        userMessageId: evidence === "matching turn" ? "second" : "first",
      });
    expect(
      replay.receiveMarker({
        kind: "session_history_complete",
        openToken: replay.token,
      }),
    ).toBe(true);
    const state = replay.accept(
      {
        cwd: input.cwd,
        nativeSessionId: input.nativeSessionId,
        connectionId,
        resumed: true,
        configOptions: [],
        warnings: [],
      },
      null,
    );
    const replies = [
      { kind: "user", messageId: "first" },
      { kind: "agent", text: "One, two." },
      { kind: "user", messageId: "second" },
      { kind: "agent", text: "One, tw" },
    ];
    if (toolOnly) {
      expect(state.items).toMatchObject([
        ...replies,
        { kind: "tool", call: { toolCallId: "last-step", status: evidence } },
      ]);
      return;
    }
    expect(state.items).toMatchObject(
      evidence === "matching turn"
        ? [...replies, { kind: "notice", message: STRINGS.thread.stopped }]
        : replies,
    );
  },
);

it.each([true, false])(
  "separates identical questions with no first reply and scopes the stop to its owner (%s)",
  (stopped) => {
    const input = {
      agentId: "sample",
      cwd: "/fixture",
      nativeSessionId: "original",
    };
    const connectionId = "opened";
    const replay = new SessionOpenReplay(input);
    replay.push({
      kind: "sessionOpening",
      openToken: replay.token,
      cwd: input.cwd,
      sessionId: input.nativeSessionId,
      connectionId,
    });
    const text = "Read this";
    for (const messageId of ["root", "next"]) {
      replay.push({
        update: {
          sessionUpdate: "user_message_chunk",
          messageId,
          content: { type: "text", text },
        },
      });
      if (messageId === "root" && stopped)
        replay.push({
          kind: "historicalReplyStopped",
          connectionId,
          nativeSessionId: input.nativeSessionId,
          userMessageId: messageId,
        });
    }
    replay.push({
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Second reply" },
      },
    });
    expect(
      replay.receiveMarker({
        kind: "session_history_complete",
        openToken: replay.token,
      }),
    ).toBe(true);
    const state = replay.accept(
      {
        cwd: input.cwd,
        nativeSessionId: input.nativeSessionId,
        connectionId,
        resumed: true,
        configOptions: [],
        warnings: [],
      },
      null,
    );
    expect(state.items).toMatchObject([
      { kind: "user", messageId: "root", text },
      ...(stopped ? [{ kind: "notice", message: STRINGS.thread.stopped }] : []),
      { kind: "user", messageId: "next", text },
      { kind: "agent", text: "Second reply" },
    ]);
    expect(state.queued).toEqual([]);
  },
);

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    onmessage = (_event: unknown) => {};
  },
}));

afterEach(() => invoke.mockReset());

it.each(["failed", "cancelled"])(
  "does not release uncertain work after an earlier stop and a later partial reply with a %s tool",
  async (status) => {
    const agentId = "cold-partial";
    const cwd = "/history-stop";
    const native = "repeat-" + status;
    const key = conversationKey(agentId, cwd, native);
    const draftKey = "session:" + key;
    const connectionId = "opened-" + status;
    const text = "Compare the two outlines";
    const queue = [text, "Keep the second outline"].map((value) => [
      { type: "text" as const, text: value },
    ]);
    const draft = { text: "Notes for later", attachments: [] };
    draftQueues.write(key, queue, 0, true);
    composerDrafts.update(draftKey, () => draft);
    invoke.mockImplementation(async (command, args) => {
      if (command === "agent_work_get") return { cwd: args.cwd };
      if (command !== "session_open") return [];
      const deliver = args.channel.onmessage;
      deliver({
        kind: "sessionOpening",
        openToken: args.openToken,
        cwd,
        sessionId: native,
        connectionId,
      });
      const earlier = {
        kind: "historicalReplyStopped",
        nativeSessionId: native,
        connectionId,
        userMessageId: "earlier",
      };
      for (const messageId of ["earlier", "later"]) {
        deliver({
          update: {
            sessionUpdate: "user_message_chunk",
            messageId,
            content: { type: "text", text },
          },
        });
        if (messageId === "earlier") deliver(earlier);
      }
      deliver({
        update: {
          sessionUpdate: "agent_message_chunk",
          messageId: "partial",
          content: { type: "text", text: "The first outline has" },
        },
      });
      deliver({
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "read",
          title: "Read outlines",
          status: status === "failed" ? "pending" : "in_progress",
        },
      });
      deliver({
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "read",
          status,
        },
      });
      deliver(earlier);
      deliver({ kind: "session_history_complete", openToken: args.openToken });
      return { cwd, nativeSessionId: native, connectionId, resumed: true };
    });
    try {
      const opened = await threads.open({
        agentId,
        cwd,
        nativeSessionId: native,
      });
      expect(opened.items.filter((item) => item.kind !== "raw")).toMatchObject([
        { kind: "user", messageId: "earlier", text },
        { kind: "notice", message: STRINGS.thread.stopped },
        { kind: "user", messageId: "later", text },
        { kind: "agent", text: "The first outline has" },
        { kind: "tool", call: { toolCallId: "read", status } },
      ]);
      expect(threads.canContinueQueue(opened)).toBe(false);
      threads.acknowledgeHistoricalOutcome(opened);
      await threads.continueQueue(key);
      expect(opened.historicalOutcomeNoticeAcknowledged).toBe(true);
      expect(opened.historicalOutcomeUnknown).toBe(true);
      expect(opened.uncertainPrompt).toBe(opened.queued[0]);
      expect(opened.queued).toEqual(queue);
      expect(composerDrafts.read(draftKey)).toEqual(draft);
      expect(invoke.mock.calls.map(([command]) => command)).not.toContain(
        "session_prompt",
      );
    } finally {
      await threads.close(key);
      composerDrafts.clear(draftKey);
      draftQueues.write(key, [], null);
    }
  },
);
