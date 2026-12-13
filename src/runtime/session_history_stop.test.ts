import { expect, it } from "vitest";
import { SessionOpenReplay } from "./session_open_replay";
import { STRINGS } from "./strings";

it.each(["text only", "earlier turn", "matching turn"] as const)(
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
    if (evidence !== "text only")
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
    expect(state.items).toMatchObject(
      evidence === "matching turn"
        ? [...replies, { kind: "notice", message: STRINGS.thread.stopped }]
        : replies,
    );
  },
);
