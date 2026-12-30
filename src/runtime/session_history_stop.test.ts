import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transcriptDiagnostics } from "../components/TranscriptDiagnostics";
import { TranscriptSearchContext } from "../components/transcript-search";
import type { ThreadState } from "./session_types";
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

const replayInput = {
  agentId: "sample",
  cwd: "/fixture",
  nativeSessionId: "original",
};
const replayResult = {
  cwd: replayInput.cwd,
  nativeSessionId: replayInput.nativeSessionId,
  connectionId: "opened",
  resumed: true,
  configOptions: [],
  warnings: [],
};

function startReplay(opened = replayResult) {
  const replay = new SessionOpenReplay(
    replayInput,
    undefined,
    undefined,
    "own",
  );
  replay.push({
    kind: "sessionOpening",
    openToken: replay.token,
    cwd: opened.cwd,
    sessionId: opened.nativeSessionId,
    connectionId: opened.connectionId,
  });
  return replay;
}

function finishReplay(replay: SessionOpenReplay) {
  expect(
    replay.receiveMarker({
      kind: "session_history_complete",
      openToken: replay.token,
    }),
  ).toBe(true);
}

const stopSource = {
  kind: "notification",
  method: "_farfold/session/history_outcome",
  params: {
    sessionId: replayInput.nativeSessionId,
    userMessageId: "first",
    stopReason: "aborted",
  },
};
const firstStop = {
  kind: "historicalReplyStopped",
  nativeSessionId: replayInput.nativeSessionId,
  connectionId: replayResult.connectionId,
  userMessageId: "first",
};
const question = (messageId: string) => ({
  update: {
    sessionUpdate: "user_message_chunk",
    messageId,
    content: { type: "text", text: "List the steps" },
  },
});
const diagnostics = (state: ThreadState) =>
  renderToStaticMarkup(
    createElement(
      TranscriptSearchContext.Provider,
      { value: true },
      transcriptDiagnostics(state.items),
    ),
  );

it("labels only the raw notification paired with the first stopped reply", () => {
  const replay = startReplay();
  replay.push(question("first"));
  replay.push(stopSource);
  replay.push(firstStop);
  replay.push(question("second"));
  replay.push({
    update: {
      sessionUpdate: "agent_message_chunk",
      messageId: "answer",
      content: { type: "text", text: "Second reply" },
    },
  });
  finishReplay(replay);
  const state = replay.accept(replayResult, null);
  expect(state.items).toMatchObject([
    { kind: "user", messageId: "first" },
    {
      kind: "raw",
      streamNeutral: true,
      update: { method: stopSource.method, params: stopSource.params },
    },
    { kind: "notice", message: STRINGS.thread.stopped },
    { kind: "user", messageId: "second" },
    { kind: "agent", text: "Second reply" },
  ]);
  const html = diagnostics(state);
  expect(html).toContain(stopSource.method);
  expect(html).toContain("aborted");
  expect(html).toContain("历史停止记录");
  expect(html).not.toContain(STRINGS.thread.rawNotification);
});

it.each([
  ["no local marker", []],
  ["another connection", [{ ...firstStop, connectionId: "other" }]],
  ["another session", [{ ...firstStop, nativeSessionId: "other" }]],
  ["another turn", [question("second"), firstStop]],
  ["unknown marker fields", [{ ...firstStop, extra: true }]],
  [
    "intervening non-rendered notification",
    [
      { kind: "notification", method: "_farfold/session/native_event" },
      firstStop,
    ],
  ],
] as const)("keeps the source unrecognized with %s", (_, events) => {
  const replay = startReplay();
  replay.push(question("first"));
  replay.push(stopSource);
  for (const event of events) replay.push(event);
  finishReplay(replay);
  const html = diagnostics(replay.accept(replayResult, null));
  expect(html).toContain(STRINGS.thread.rawNotification);
  expect(html).toContain(stopSource.method);
  expect(html).not.toContain("历史停止记录");
});

it("cannot pair a notification for the requested ID with a different opened session", () => {
  const opened = { ...replayResult, nativeSessionId: "different" };
  const replay = startReplay(opened);
  replay.push(question("first"));
  replay.push(stopSource);
  replay.push({ ...firstStop, nativeSessionId: opened.nativeSessionId });
  finishReplay(replay);
  const html = diagnostics(replay.accept(opened, null));
  expect(html).toContain(STRINGS.thread.rawNotification);
  expect(html).not.toContain("历史停止记录");
});

it("preserves unpaired, extended and live notifications alongside a trusted pair", () => {
  const replay = startReplay();
  replay.push(question("first"));
  const unmatched = [
    { ...stopSource, params: { ...stopSource.params, extra: "future-detail" } },
    { ...stopSource, params: { ...stopSource.params, userMessageId: "other" } },
    { ...stopSource, params: { ...stopSource.params, stopReason: "complete" } },
    { ...stopSource, params: { ...stopSource.params, sessionId: "other" } },
    { ...stopSource, extra: true },
    { ...stopSource, method: "_future/unknown" },
    { kind: "notification", method: "session/update", params: firstStop },
  ];
  for (const source of unmatched) {
    replay.push(source);
    replay.push(firstStop);
  }
  replay.push(stopSource);
  replay.push(stopSource);
  replay.push(firstStop);
  finishReplay(replay);
  replay.push(stopSource);
  replay.push(firstStop);
  const state = replay.accept(replayResult, null);
  const html = diagnostics(state);
  expect(html).toContain("future-detail");
  expect(html).toContain("_future/unknown");
  expect(html.match(/历史停止记录/g)).toHaveLength(1);
  expect(
    state.items.flatMap((item) =>
      item.kind === "raw" && item.streamNeutral ? [item.label] : [],
    ),
  ).toEqual([
    ...Array(unmatched.length).fill("notification"),
    "notification",
    "historicalReplyStopped",
    "notification",
  ]);
  expect(state.items.filter((item) => item.kind === "notice")).toHaveLength(1);
});

it.each([
  "same",
  "wrong connection",
  "different question",
  "unmarked",
  "only live",
])(
  "keeps failed replies distinct from interrupted or live work (%s)",
  (mode) => {
    const replay = startReplay();
    replay.push(question("first"));
    replay.push({
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "before-error",
        content: { type: "text", text: "Partial answer" },
      },
    });
    if (mode === "only live") finishReplay(replay);
    replay.push({
      ...stopSource,
      params: { ...stopSource.params, stopReason: "failed" },
    });
    if (mode !== "unmarked")
      replay.push({
        ...firstStop,
        kind: "historicalReplyFailed",
        ...(mode === "wrong connection" && { connectionId: "other" }),
        ...(mode === "different question" && { userMessageId: "other" }),
      });
    if (mode !== "only live") finishReplay(replay);
    const state = replay.accept(replayResult, null);
    expect(state.items.find((i) => i.kind === "agent")).toMatchObject({
      text: "Partial answer",
    });
    const notices = state.items.filter((i) => i.kind === "notice");
    if (mode === "same") {
      expect(notices).toMatchObject([
        { message: "这次回复失败，已收到的内容可能不完整。" },
      ]);
      expect(diagnostics(state)).toContain("历史失败记录");
    } else expect(notices).toHaveLength(0);
    expect(state.connectionOutcomeUnknown).toBeFalsy();
  },
);
