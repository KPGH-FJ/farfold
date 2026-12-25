import { expect, it } from "vitest";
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
