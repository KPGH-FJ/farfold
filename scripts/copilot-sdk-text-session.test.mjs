import { spawnSync } from "node:child_process";
import { fakeChild } from "./copilot-sdk-rpc.fixture.mjs";
import { describe, expect, it, vi } from "vitest";
import {
  CopilotRpc,
  CopilotTextSession,
  serveCopilotText,
  liveTextResult,
  readTextHistory,
} from "../src-tauri/src/acp_client/copilot_sdk/text_worker.mjs";

const target = {
  sessionId: "new-session",
  directory: "/fixture",
  modelId: "fixture/wire-model",
  wireModel: "wire-model",
};

it("rejects malformed UTF-8 in the private startup frame without an ACP response", () => {
  const worker = new URL(
    "../src-tauri/src/acp_client/copilot_sdk/text_worker.mjs",
    import.meta.url,
  );
  const configuration = Buffer.from(
    JSON.stringify({
      directory: process.cwd(),
      inference: {
        providers: [{ name: "fixture", apiKey: "CANARY" }],
        models: [{ provider: "fixture", id: "wire", wireModel: "wire" }],
      },
    }),
  );
  const header = Buffer.alloc(4);
  header.writeUInt32BE(configuration.length);
  const initialize = Buffer.from(
    '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1}}\n',
  );
  const run = (input) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `await import(${JSON.stringify(worker.href)})`,
        "--",
        "--farfold-copilot-sdk-text",
        "/unused/candidate",
        "isolated-writer",
        "isolated-reader",
        process.cwd(),
        "isolated-warm-cache",
      ],
      {
        input: Buffer.concat([header, input, initialize]),
        encoding: "utf8",
        timeout: 3000,
      },
    );
  const valid = run(configuration);
  expect(valid.error).toBeUndefined();
  expect(valid.status).toBe(0);
  expect(JSON.parse(valid.stdout).result.protocolVersion).toBe(1);
  expect(valid.stdout).not.toContain("CANARY");
  expect(valid.stderr).not.toContain("CANARY");
  const malformed = Buffer.from(configuration);
  malformed[malformed.indexOf("CANARY")] = 0xff;
  const rejected = run(malformed);
  expect(rejected.error).toBeUndefined();
  expect(rejected.status).toBe(1);
  expect(rejected.stdout).toBe("");
  expect(rejected.stderr).toBe("");
});
const turn = {
  clientTurnId: "caller",
  messageId: "root",
  text: "测试文字",
  wireModel: target.wireModel,
};
const root = {
  type: "user.message",
  data: { ...turn, content: turn.text, turnId: "0", interactionId: "owned" },
};
const same = { originatingMessageId: "root", turnId: "0" };
const reply = {
  type: "assistant.message",
  data: { ...same, content: "回执", model: "wire-model", toolRequests: [] },
};
const end = { type: "assistant.turn_end", data: { turnId: "0" } };
const idle = { type: "session.idle", data: { mode: "interactive" } };
const abortedIdle = { ...idle, data: { aborted: true } };
const foreignIdle = (aborted) => ({
  ...idle,
  data: { aborted, turnId: "prior", originatingMessageId: "earlier" },
});
const turnStart = {
  type: "assistant.turn_start",
  id: "started",
  data: { turnId: "0", interactionId: "owned" },
};
const abortEvent = {
  type: "abort",
  id: "aborted",
  parentId: "started",
  data: { reason: "user_initiated" },
};
const stoppedEnd = { ...end, parentId: "aborted" };
const modelStopped = {
  type: "model.call_finished",
  data: { turnId: "0", outcome: "cancelled" },
};
const liveStopped = [
  root,
  turnStart,
  abortEvent,
  modelStopped,
  stoppedEnd,
  abortedIdle,
];
const rejection = {
  type: "session.error",
  data: {
    ...same,
    statusCode: 401,
    errorType: "authentication",
    message: "private synthetic diagnostic",
  },
};
const preparationError = {
  type: "session.error",
  data: {
    originatingMessageId: turn.messageId,
    errorType: "query",
    message:
      "Execution failed: MCP initialization before the turn failed: private synthetic diagnostic",
  },
};
const start = {
  type: "session.start",
  data: {
    sessionId: target.sessionId,
    context: { cwd: target.directory },
    selectedModel: target.modelId,
    providerRouting: { capiEnabled: false, registeredModel: target.modelId },
  },
};

describe("Copilot text outcome attribution", () => {
  const question = { text: turn.text, messageId: turn.messageId };

  it("requires a matching preparation diagnostic and terminal idle without any turn activity", () => {
    expect(liveTextResult([preparationError, idle], turn)).toEqual({
      kind: "preTurnPreparationFailed",
    });
    for (const events of [
      [preparationError],
      [preparationError, abortedIdle],
      [preparationError, foreignIdle(false)],
      [preparationError, { type: "session.idle" }],
      [preparationError, { ...idle, data: { aborted: "false" } }],
      [preparationError, { ...idle, data: { clientTurnId: "prior" } }],
      [preparationError, { ...idle, data: { originatingMessageId: " " } }],
      [
        {
          ...preparationError,
          data: { ...preparationError.data, clientTurnId: "prior" },
        },
        idle,
      ],
      [preparationError, root, idle],
      [preparationError, modelStopped, idle],
      [
        {
          ...preparationError,
          data: { ...preparationError.data, providerCallId: "call" },
        },
        idle,
      ],
    ]) {
      expect(liveTextResult(events, turn)).toEqual({ kind: "unknown" });
    }
    expect(
      liveTextResult([preparationError, idle], { ...turn, messageId: "old" }),
    ).toEqual({
      kind: "unknown",
    });
  });

  it("preserves an earlier reply when a later preparation failure has no recorded user message", () => {
    const laterFailure = {
      ...preparationError,
      data: { ...preparationError.data, originatingMessageId: "later" },
    };
    const page = {
      hasMore: false,
      cursorStatus: "ok",
      events: [start, root, reply, end, laterFailure],
    };
    expect(readTextHistory(page, target)).toEqual([
      { ...question, result: { kind: "reply", text: "回执" } },
    ]);
    expect(
      readTextHistory(
        { ...page, events: [start, root, reply, end, preparationError] },
        target,
      ),
    ).toEqual([{ ...question, result: { kind: "unknown" } }]);
  });

  it("requires the caller ID, official root, matching reply and actual end", () => {
    expect(liveTextResult([root, reply, end, idle], turn)).toEqual({
      kind: "reply",
      text: "回执",
    });
    const otherReply = {
      ...reply,
      data: { ...reply.data, originatingMessageId: "other" },
    };
    const otherModel = {
      ...reply,
      data: { ...reply.data, model: "other-model" },
    };
    const otherRoot = { ...root, data: { ...root.data, messageId: "other" } };
    const tool = {
      type: "tool.execution_start",
      data: { toolCallId: "unexpected" },
    };
    const aborted = { ...idle, data: { aborted: true } };
    for (const events of [
      [root, end, idle],
      [root, otherReply, end, idle],
      [root, otherModel, end, idle],
      [root, otherRoot, reply, end, idle],
      [root, reply, tool, end, idle],
      [root, reply, end, aborted],
      [root, reply, end],
    ])
      expect(liveTextResult(events, turn)).toEqual({ kind: "unknown" });
    expect(
      liveTextResult([root, reply, end, idle], {
        ...turn,
        clientTurnId: "other",
      }),
    ).toEqual({ kind: "unknown" });
  });

  it("reports only the exact structured 401 and discards diagnostic content", () => {
    expect(liveTextResult([root, end, rejection, idle], turn)).toEqual({
      kind: "serviceAuthenticationFailed",
    });
    for (const data of [
      { originatingMessageId: "other" },
      { turnId: "1" },
      { statusCode: 403 },
      { errorType: "other" },
    ]) {
      const event = { ...rejection, data: { ...rejection.data, ...data } };
      expect(liveTextResult([root, end, event, idle], turn)).toEqual({
        kind: "unknown",
      });
    }
  });

  it("recognizes only an acknowledged stop of the original text request", () => {
    expect(liveTextResult(liveStopped, turn)).toEqual({ kind: "unknown" });
    const acknowledgement = { ...turn, stopAcknowledged: true };
    expect(liveTextResult(liveStopped, acknowledgement)).toEqual({
      kind: "cancelled",
    });
    expect(
      liveTextResult(liveStopped, {
        ...acknowledgement,
        messageId: "other",
      }),
    ).toEqual({ kind: "unknown" });
    expect(
      liveTextResult(
        [...liveStopped, { type: "tool.execution_start" }],
        acknowledgement,
      ),
    ).toEqual({ kind: "unknown" });
    expect(
      liveTextResult(
        [root, turnStart, abortEvent, stoppedEnd, abortedIdle],
        acknowledgement,
      ),
    ).toEqual({ kind: "unknown" });
  });

  it.each([0, 1, 2, 4, 5])(
    "does not credit a model cancellation outside the abort at index %i",
    (index) => {
      const events = liveStopped.filter((e) => e !== modelStopped);
      events.splice(index, 0, modelStopped);
      expect(
        liveTextResult(events, { ...turn, stopAcknowledged: true }),
      ).toEqual({ kind: "unknown" });
    },
  );

  it.each([
    ["loop", { ...modelStopped, id: "loop", parentId: "loop" }],
    ["later end", { ...modelStopped, parentId: "finish" }],
    ["earlier event", { ...modelStopped, parentId: "preceding" }],
    [
      "other idle",
      modelStopped,
      { ...abortedIdle, data: { aborted: true, turnId: "1" } },
    ],
    ["idle before end", modelStopped, abortedIdle, true],
  ])(
    "does not credit a conflicting live stop (%s)",
    (_, call, settled = abortedIdle, early = false) => {
      const finish = { ...stoppedEnd, id: "finish" };
      const events = [
        { type: "session.info", id: "preceding" },
        root,
        turnStart,
        abortEvent,
        call,
        ...(early ? [settled, finish] : [finish, settled]),
      ];
      expect(
        liveTextResult(events, { ...turn, stopAcknowledged: true }),
      ).toEqual({ kind: "unknown" });
    },
  );

  it.each(["clientTurnId", "originatingMessageId"])(
    "keeps the current stop when an unrelated success gives another %s",
    (key) => {
      const unrelated = {
        ...modelStopped,
        data: { turnId: "0", outcome: "success", [key]: "other" },
      };
      const events = [
        root,
        turnStart,
        abortEvent,
        unrelated,
        { ...modelStopped, parentId: "aborted" },
        stoppedEnd,
      ];
      expect(
        liveTextResult([...events, abortedIdle], {
          ...turn,
          stopAcknowledged: true,
        }),
      ).toEqual({ kind: "cancelled" });
      expect(
        readTextHistory(
          { events: [start, ...events], hasMore: false, cursorStatus: "ok" },
          target,
        )?.[0].result,
      ).toEqual({ kind: "cancelled" });
    },
  );

  it("keeps an explicitly conflicting Copilot abort unknown after cold read", () => {
    const succeeded = {
      ...modelStopped,
      data: {
        ...modelStopped.data,
        outcome: "success",
        interactionId: "owned",
      },
    };
    const read = (events) =>
      readTextHistory({ events, hasMore: false, cursorStatus: "ok" }, target);
    const stopped = { ...question, result: { kind: "cancelled" } };

    expect(read([start, root, turnStart, abortEvent, stoppedEnd])).toEqual([
      stopped,
    ]);
    expect(
      read([start, root, turnStart, succeeded, abortEvent, stoppedEnd]),
    ).toEqual([stopped]);
    expect(
      read([
        start,
        root,
        turnStart,
        abortEvent,
        { ...succeeded, data: { ...succeeded.data, turnId: "unrelated" } },
        stoppedEnd,
      ]),
    ).toEqual([stopped]);
    expect(
      read([
        start,
        root,
        turnStart,
        abortEvent,
        {
          ...succeeded,
          data: { ...succeeded.data, interactionId: "unrelated" },
        },
        stoppedEnd,
      ]),
    ).toEqual([stopped]);
    expect(
      read([start, root, turnStart, abortEvent, succeeded, stoppedEnd]),
    ).toEqual([{ ...question, result: { kind: "unknown" } }]);
    expect(
      liveTextResult(
        [
          root,
          turnStart,
          abortEvent,
          modelStopped,
          succeeded,
          stoppedEnd,
          abortedIdle,
        ],
        { ...turn, stopAcknowledged: true },
      ),
    ).toEqual({ kind: "unknown" });
  });

  async function loadSnapshot(events) {
    const wire = [];
    const request = vi.fn(async () => ({
      events,
      cursorStatus: "ok",
      hasMore: false,
    }));
    let history;
    await serveCopilotText(
      [
        { method: "initialize", params: { protocolVersion: 1 } },
        {
          method: "session/load",
          params: {
            cwd: target.directory,
            sessionId: target.sessionId,
            mcpServers: [],
          },
        },
      ].map((frame, id) => JSON.stringify({ jsonrpc: "2.0", id, ...frame })),
      (frame) => wire.push(frame),
      {
        target,
        read: async (original, source) => {
          history = await CopilotTextSession.readHistory(
            { request },
            original,
            source,
          );
          return history;
        },
      },
    );
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "sessions.readPersistedEvents",
      { sessionId: target.sessionId, max: 512 },
    );
    expect(wire.at(-1).result).toBeDefined();
    const native = "_farfold/session/native_event";
    expect(
      wire.filter((f) => f.method === native).map((f) => f.params.event),
    ).toEqual(events);
    const frames = wire.filter((f) => f.method && f.method !== native);
    expect(frames.every((f) => f.params.sessionId === target.sessionId)).toBe(
      true,
    );
    return { history, frames };
  }

  const outcome = "_farfold/session/history_outcome";
  const anotherQuestion = {
    type: "user.message",
    data: {
      ...root.data,
      clientTurnId: "other-caller",
      messageId: "other",
      interactionId: "other-interaction",
    },
  };

  it.each(["first", "last"])(
    "keeps a confirmed stop on the %s of two identical questions at load",
    async (position) => {
      const stopped = [root, turnStart, abortEvent, stoppedEnd];
      // A reused turnId alone cannot bind the interruption to another root.
      const answered = [
        anotherQuestion,
        { ...reply, data: { ...reply.data, originatingMessageId: "other" } },
        end,
      ];
      const first = position === "first";
      const { history, frames } = await loadSnapshot([
        start,
        ...(first ? stopped : answered),
        ...(first ? answered : stopped),
      ]);
      expect(history.map(({ result }) => result.kind)).toEqual(
        first ? ["cancelled", "reply"] : ["reply", "cancelled"],
      );
      const user = "user_message_chunk";
      const agent = "agent_message_chunk";
      expect(
        frames.map((f) => f.params.update?.sessionUpdate ?? f.method),
      ).toEqual(
        first ? [user, outcome, user, agent] : [user, agent, user, outcome],
      );
      expect(frames[first ? 1 : 3].params).toEqual({
        sessionId: target.sessionId,
        userMessageId: turn.messageId,
        stopReason: "aborted",
      });
      expect(
        [frames[0], frames[2]].map((f) => f.params.update.messageId),
      ).toEqual(first ? [turn.messageId, "other"] : ["other", turn.messageId]);
      expect(frames[first ? 3 : 1].params.update.content.text).toBe(
        reply.data.content,
      );
    },
  );

  it("keeps an ambiguous or contradictory interruption unknown", async () => {
    const withData = (event, data) => ({
      ...event,
      data: { ...event.data, ...data },
    });
    const repeated = withData(anotherQuestion, { interactionId: "owned" });
    for (const chain of [
      [
        withData(turnStart, { originatingMessageId: "other" }),
        abortEvent,
        stoppedEnd,
      ],
      [turnStart, withData(abortEvent, { turnId: "1" }), stoppedEnd],
      [turnStart, withData(abortEvent, { clientTurnId: "wrong" }), stoppedEnd],
      [turnStart, abortEvent, withData(stoppedEnd, { interactionId: "other" })],
      [turnStart, abortEvent, { ...stoppedEnd, parentId: "other" }],
      [
        turnStart,
        { ...abortEvent, id: turnStart.id },
        { ...stoppedEnd, parentId: turnStart.id },
      ],
      [turnStart, abortEvent, { type: "tool.execution_start" }, stoppedEnd],
      [turnStart, abortEvent, stoppedEnd, repeated],
      [repeated, turnStart, abortEvent, stoppedEnd],
    ]) {
      const { history, frames } = await loadSnapshot([start, root, ...chain]);
      expect(history.every((row) => row.result.kind === "unknown")).toBe(true);
      expect(frames.some((f) => f.method === outcome)).toBe(false);
    }
  });

  it.each([
    "previous reply",
    "future event",
    "duplicate start",
    "duplicate root",
    "cycle through question",
  ])("refuses to resume an abort linked to a %s", async (fault) => {
    const question = { ...root, id: "question" };
    const begin = { ...turnStart, parentId: question.id };
    const finish = { ...stoppedEnd, id: "finish" };
    const prior = {
      ...reply,
      id: "prior",
      data: { ...reply.data, originatingMessageId: "other" },
    };
    const events = [
      start,
      anotherQuestion,
      prior,
      end,
      question,
      begin,
      abortEvent,
      finish,
    ];
    if (fault === "previous reply") begin.parentId = prior.id;
    if (fault === "future event") {
      begin.parentId = "later";
      events.push({ ...idle, id: "later" });
    }
    if (fault === "duplicate start") prior.id = begin.id;
    if (fault === "duplicate root") prior.id = question.id;
    if (fault === "cycle through question") question.parentId = finish.id;
    const { history, frames } = await loadSnapshot(events);
    expect(history[0].result.kind).toBe("reply");
    expect(history[1].result.kind).toBe("unknown");
    expect(frames.some((f) => f.method === outcome)).toBe(false);
    const request = vi.fn(async () => ({
      events,
      cursorStatus: "ok",
      hasMore: false,
    }));
    await expect(
      CopilotTextSession.resume({ request }, target),
    ).rejects.toThrow("outcome not confirmed");
    expect(request.mock.calls.map(([name]) => name)).toEqual([
      "sessions.readPersistedEvents",
    ]);
  });

  it.each(["interactionId", "clientTurnId"])(
    "does not project text with a foreign %s onto an interrupted turn",
    async (key) => {
      const conflict = {
        ...reply,
        data: { ...reply.data, [key]: "unrelated" },
      };
      const { history, frames } = await loadSnapshot([
        start,
        root,
        turnStart,
        abortEvent,
        conflict,
        stoppedEnd,
      ]);
      expect(history[0].result.kind).toBe("unknown");
      expect(history[0].partialText).toBeUndefined();
      expect(frames.map((f) => f.params.update?.content.text)).toEqual([
        root.data.content,
      ]);
    },
  );

  it("keeps a linked stop after a valid earlier turn even when the user event references its predecessor", async () => {
    const question = { ...root, id: "question", parentId: "prior-end" };
    const events = [
      start,
      anotherQuestion,
      { ...reply, data: { ...reply.data, originatingMessageId: "other" } },
      { ...end, id: "prior-end" },
      question,
      { ...turnStart, parentId: question.id },
      abortEvent,
      { ...stoppedEnd, id: "finish" },
    ];
    const { history, frames } = await loadSnapshot(events);
    expect(history.map((h) => h.result.kind)).toEqual(["reply", "cancelled"]);
    expect(frames.filter((f) => f.method === outcome)).toHaveLength(1);
  });

  it.each(["question", "finish"])(
    "rejects an unlinked question pointing to %s",
    async (parentId) => {
      const { history, frames } = await loadSnapshot([
        start,
        { ...root, id: "question", parentId },
        turnStart,
        abortEvent,
        { ...stoppedEnd, id: "finish" },
      ]);
      expect(history[0].result.kind).toBe("unknown");
      expect(frames.some((f) => f.method === outcome)).toBe(false);
    },
  );

  it.each(["interactionId", "clientTurnId", "originatingMessageId"])(
    "never credits a live model cancellation with another %s",
    (key) => {
      const foreign = {
        ...modelStopped,
        data: { ...modelStopped.data, [key]: "another" },
      };
      expect(
        liveTextResult(
          liveStopped.map((e) => (e === modelStopped ? foreign : e)),
          { ...turn, stopAcknowledged: true },
        ),
      ).toEqual({ kind: "unknown" });
    },
  );

  it("does not accept a cyclic or foreign stop chain", async () => {
    const previous = { ...anotherQuestion, id: "earlier-user-event" };
    for (const [begin, finish] of [
      [turnStart, { ...stoppedEnd, id: abortEvent.id }],
      [turnStart, { ...stoppedEnd, id: turnStart.id }],
      [{ ...turnStart, parentId: previous.id }, stoppedEnd],
      [{ ...turnStart, parentId: abortEvent.id }, stoppedEnd],
    ]) {
      const { history, frames } = await loadSnapshot([
        start,
        previous,
        root,
        begin,
        abortEvent,
        finish,
      ]);
      expect(history.at(-1).result.kind).toBe("unknown");
      expect(frames.some((f) => f.method === outcome)).toBe(false);
    }
  });

  const identityKeys = [
    "interactionId",
    "clientTurnId",
    "originatingMessageId",
    "turnId",
  ];
  const owned = {
    ...reply,
    data: {
      ...reply.data,
      interactionId: root.data.interactionId,
      clientTurnId: turn.clientTurnId,
    },
  };

  it.each(
    identityKeys.flatMap((key) => [
      [key, true],
      [key, false],
    ]),
  )(
    "preserves independently owned text despite a conflicting %s on the ending (abort %s)",
    async (key, aborted) => {
      const finish = {
        ...(aborted ? stoppedEnd : end),
        data: { ...end.data, [key]: "other" },
      };
      const events = [
        start,
        root,
        turnStart,
        ...(aborted ? [abortEvent] : []),
        owned,
        finish,
      ];
      const { history, frames } = await loadSnapshot(events);
      expect(history[0]).toMatchObject({
        result: { kind: "unknown" },
        partialText: reply.data.content,
      });
      expect(frames.map((frame) => frame.params.update?.content.text)).toEqual([
        root.data.content,
        reply.data.content,
      ]);
      expect(liveTextResult([...events.slice(1), idle], turn)).toEqual({
        kind: "unknown",
      });
      const request = vi.fn(async () => ({
        events,
        cursorStatus: "ok",
        hasMore: false,
      }));
      await expect(
        CopilotTextSession.resume({ request }, target),
      ).rejects.toThrow("outcome not confirmed");
      expect(request.mock.calls.map(([name]) => name)).toEqual([
        "sessions.readPersistedEvents",
      ]);
    },
  );

  it("does not infer readable text from weak or inconsistent evidence without an abort", async () => {
    const change = (event, data) => ({
      ...event,
      data: { ...event.data, ...data },
    });
    const finish = change(end, { interactionId: "other" });
    const question = { ...root, id: "question" };
    const first = { ...turnStart, parentId: question.id };
    const answer = { ...owned, id: "answer", parentId: first.id };
    const last = { ...finish, id: "last", parentId: answer.id };
    const read = async (...events) =>
      loadSnapshot([start, question, ...events]);
    const valid = await read(first, answer, last);
    expect(valid.history[0]).toMatchObject({
      result: { kind: "unknown" },
      partialText: owned.data.content,
    });
    const weak = [];
    for (const key of identityKeys) {
      const incomplete = structuredClone(answer);
      delete incomplete.data[key];
      weak.push(incomplete, change(answer, { [key]: "foreign" }));
    }
    for (const chain of [
      ...weak.map((message) => [first, message, last]),
      [first, answer, owned, last],
      [first, answer, last, end],
      [first, answer],
      [first, last, answer],
      [first, first, answer, last],
      [answer, last],
      [first, answer, last, { type: "permission.requested" }],
      [first, answer, { ...last, id: "question" }],
      [first, { ...answer, id: first.id }, last],
      [first, { ...answer, parentId: last.id }, last],
      [first, { ...answer, parentId: "missing" }, last],
      [first, answer, { ...last, parentId: last.id }],
      [change(first, { interactionId: "other" }), answer, last],
      [first, change(answer, { model: "other" }), last],
      [first, change(answer, { toolRequests: [{}] }), last],
      [first, answer, { type: "session.error", data: same }, last],
      [first, answer, { type: "tool.execution_start" }, last],
      [first, answer, change(last, { turnId: "another" })],
      [first, answer, change(last, { interactionId: " " })],
      [first, answer, change(last, { interactionId: "back\nline" })],
      [first, answer, { ...last, data: { interactionId: "other" } }],
      [first, answer, change(last, { interactionId: null })],
      [first, answer, { ...last, parentId: "missing" }],
      [first, { ...answer, parentId: answer.id }, last],
      [
        first,
        { ...answer, parentId: "between" },
        { id: "between", type: "model.call_finished", data: same },
        last,
      ],
      [
        first,
        {
          id: "between",
          type: "model.call_finished",
          data: { turnId: "other" },
        },
        { ...answer, parentId: "between" },
        last,
      ],
      [
        first,
        answer,
        last,
        change(anotherQuestion, { interactionId: root.data.interactionId }),
      ],
    ]) {
      const { history, frames } = await read(...chain);
      expect(history[0], JSON.stringify(chain)).toEqual({
        messageId: root.data.messageId,
        text: root.data.content,
        result: { kind: "unknown" },
      });
      expect(
        frames.every(
          (f) => f.params.update?.sessionUpdate === "user_message_chunk",
        ),
      ).toBe(true);
    }
  });

  it("keeps attributable text separate from a conflicting abort and refuses resume", async () => {
    const events = [start, root, turnStart, abortEvent, reply, stoppedEnd];
    const { history, frames } = await loadSnapshot(events);
    expect(history[0].result.kind).toBe("unknown");
    expect(frames.map((frame) => frame.params.update?.content.text)).toEqual([
      root.data.content,
      reply.data.content,
    ]);
    const request = vi.fn(async () => ({
      events,
      cursorStatus: "ok",
      hasMore: false,
    }));
    await expect(
      CopilotTextSession.resume({ request }, target),
    ).rejects.toThrow("outcome not confirmed");
    expect(request.mock.calls.map(([method]) => method)).toEqual([
      "sessions.readPersistedEvents",
    ]);
    expect(liveTextResult([...events.slice(1), idle], turn)).toEqual({
      kind: "unknown",
    });
    const wrong = {
      ...reply,
      data: { ...reply.data, originatingMessageId: "wrong" },
    };
    const foreign = await loadSnapshot([
      start,
      root,
      turnStart,
      abortEvent,
      wrong,
      stoppedEnd,
    ]);
    expect(
      foreign.frames.map((frame) => frame.params.update?.content.text),
    ).toEqual([root.data.content]);
  });

  it("preserves exact user IDs even when unsuitable for stop markers", async () => {
    for (const messageId of ["é".repeat(64), "é".repeat(65), "  ", "a\nb"]) {
      const { frames } = await loadSnapshot([
        start,
        { ...root, data: { ...root.data, messageId } },
        turnStart,
        abortEvent,
        stoppedEnd,
      ]);
      expect(frames[0].params.update.messageId).toBe(messageId);
      expect(frames.filter((f) => f.method === outcome)).toHaveLength(
        messageId === "é".repeat(64) ? 1 : 0,
      );
    }
  });

  it("cold-reads only the original owned session, rejects partial history and isolates roots", () => {
    const another = {
      ...root,
      data: {
        ...root.data,
        messageId: "next",
        clientTurnId: "next-caller",
        content: "第二条",
      },
    };
    const another401 = {
      ...rejection,
      data: { ...rejection.data, originatingMessageId: "next" },
    };
    const page = {
      hasMore: false,
      cursorStatus: "ok",
      events: [start, root, reply, end, another, end, another401],
    };
    expect(readTextHistory(page, target)).toEqual([
      { ...question, result: { kind: "reply", text: "回执" } },
      {
        messageId: "next",
        text: "第二条",
        result: { kind: "serviceAuthenticationFailed" },
      },
    ]);
    expect(readTextHistory({ ...page, hasMore: true }, target)).toBeNull();
    expect(
      readTextHistory({ ...page, cursorStatus: "expired" }, target),
    ).toBeNull();
    expect(
      readTextHistory(page, { ...target, directory: "/different" }),
    ).toBeNull();
    expect(
      readTextHistory(page, { ...target, modelId: "fixture/other" }),
    ).toBeNull();
    expect(
      readTextHistory(
        { ...page, events: [start, root, reply, end, root, end] },
        target,
      ),
    ).toBeNull();
  });
});

it.each([true, false])(
  "stops before session.send when Copilot cannot read linked account state at opening=%s",
  async (blockedAtOpen) => {
    let blocked = blockedAtOpen;
    const calls = [];
    const child = fakeChild(
      ({ method, params, id }, write) => {
        calls.push(method);
        if (method === "session.create")
          return write({
            id,
            result: {
              sessionId: params.sessionId,
              nativeSessionId: params.sessionId,
              isRemote: false,
            },
          });
        if (method === "session.model.getCurrent")
          return write({ id, result: { modelId: target.modelId } });
        if (method === "session.tools.getCurrentMetadata")
          return write({ id, result: { tools: [] } });
        throw new Error(`unhandled request ${method}`);
      },
      ({ sessionId }) => {
        expect(typeof sessionId).toBe("string");
        calls.push("session.mcp.listConfigured");
        return blocked
          ? {
              error: {
                code: -32603,
                message:
                  "Request session.mcp.listConfigured failed with message: Failed to read the MCP server's linked account: Persistence error: private canary: Operation not permitted (os error 1)",
              },
            }
          : { result: { servers: [] } };
      },
    );
    const rpc = new CopilotRpc(child);
    try {
      const opening = CopilotTextSession.open(rpc, {
        ...target,
        inference: {},
      });
      if (blockedAtOpen) {
        await expect(opening).rejects.toMatchObject({
          code: -32603,
          message: "Copilot SDK text preparation failed before the turn",
        });
      } else {
        const session = await opening;
        blocked = true;
        expect(await session.send(turn.text)).toEqual({
          kind: "preTurnPreparationFailed",
        });
        expect(await session.send(turn.text)).toEqual({ kind: "blocked" });
      }
      expect(calls.at(-1)).toBe("session.mcp.listConfigured");
      expect(calls).not.toContain("session.send");
    } finally {
      rpc.close();
    }
  },
);

it.each([true, false])(
  "binds the terminal preparation rejection with the RPC receipt first=%s",
  async (receiptFirst) => {
    let sends = 0;
    const child = fakeChild(({ method, params, id }, write) => {
      if (method === "session.create") {
        expect(params.mcp).toMatchObject({
          disabledServers: expect.arrayContaining(["github-mcp-server"]),
          oauthTokenStorage: "in-memory",
        });
        return write({
          id,
          result: {
            sessionId: params.sessionId,
            nativeSessionId: params.sessionId,
            isRemote: false,
          },
        });
      }
      if (method === "session.model.getCurrent")
        return write({ id, result: { modelId: target.modelId } });
      if (method === "session.tools.getCurrentMetadata")
        return write({ id, result: { tools: [] } });
      expect(method).toBe("session.send");
      sends++;
      const receipt = { id, result: { messageId: turn.messageId } };
      const events = [preparationError, idle].map((event) => ({
        method: "session.event",
        params: { sessionId: params.sessionId, event },
      }));
      if (receiptFirst) {
        write(receipt);
        setImmediate(() => write(...events));
      } else {
        write(...events, receipt);
      }
    });
    const rpc = new CopilotRpc(child);
    try {
      const session = await CopilotTextSession.open(rpc, {
        ...target,
        inference: {},
      });
      expect(await session.send(turn.text)).toEqual({
        kind: "preTurnPreparationFailed",
      });
      expect(await session.send(turn.text)).toEqual({ kind: "blocked" });
      expect(sends).toBe(1);
    } finally {
      rpc.close();
    }
  },
);

it.each([true, false])(
  "keeps reading after an unconfirmed preparation failure, receipt first=%s",
  async (receiptFirst) => {
    const foreign = { ...idle, data: { originatingMessageId: "earlier" } };
    const mixed = {
      ...idle,
      data: { originatingMessageId: turn.messageId, clientTurnId: "prior" },
    };
    for (const [label, early, later] of [
      ["diagnostic", [], "turn"],
      ["only foreign", [foreignIdle(false)], "close"],
      ["foreign", [foreignIdle(false)], "turn"],
      ["other message", [foreign], "turn"],
      ["mixed", [mixed], "turn"],
      ["other error", [idle], "turn"],
      ["reused message", [idle], "turn"],
      ["owned after foreign", [foreignIdle(false)], "owned"],
    ]) {
      const seen = [];
      const reused = label === "reused message";
      let sends = 0;
      const child = fakeChild(({ method, params, id }, write) => {
        if (method === "session.model.getCurrent")
          return write({ id, result: { modelId: target.modelId } });
        if (method === "session.tools.getCurrentMetadata")
          return write({ id, result: { tools: [] } });
        expect(method).toBe("session.send");
        const { clientTurnId, sessionId } = params;
        const event = (event) => ({
          method: "session.event",
          params: { sessionId, event },
        });
        const owner = { clientTurnId, originatingMessageId: turn.messageId };
        const receipt = { id, result: { messageId: turn.messageId } };
        const question = { ...root, data: { ...root.data, clientTurnId } };
        const activity = [question, reply, end, idle].map(event);
        sends++;
        if (sends === 1 && reused) return write(receipt, ...activity);
        const diagnostic = {
          ...preparationError,
          data: { ...preparationError.data, clientTurnId },
        };
        if (label === "other error") diagnostic.data.clientTurnId = "prior";
        const frames = [diagnostic, ...early].map(event);
        if (receiptFirst) write(receipt);
        setImmediate(() => {
          if (receiptFirst) write(...frames);
          else write(...frames, receipt);
          setImmediate(() => {
            if (later === "close") child.stdout.end();
            if (later === "turn") write(...activity);
            if (later === "owned") write(event({ ...idle, data: owner }));
          });
        });
      });
      const rpc = new CopilotRpc(child);
      try {
        const session = new CopilotTextSession(rpc, target);
        if (reused) expect((await session.send(turn.text)).kind).toBe("reply");
        const result = await session.send(turn.text, (frame) =>
          seen.push(frame.params.event.type),
        );
        expect(result.kind, label).toBe(
          later === "owned" ? "preTurnPreparationFailed" : "unknown",
        );
        if (later === "turn")
          expect(seen, label).toContain("assistant.message");
        if (later === "owned") expect(seen, label).toHaveLength(3);
        expect((await session.send(turn.text)).kind).toBe("blocked");
        expect(sends).toBe(reused ? 2 : 1);
      } finally {
        rpc.close();
      }
    }
  },
);

it("resumes only a completed original history with tools disabled and without sending", async () => {
  const calls = [];
  let events = [start, root, turnStart, abortEvent, stoppedEnd];
  let tools = [];
  const connection = {
    async request(method, params) {
      calls.push(method);
      expect(params.sessionId).toBe(target.sessionId);
      if (method === "sessions.readPersistedEvents")
        return { events, hasMore: false, cursorStatus: "ok" };
      if (method === "session.resume") {
        expect(params).toMatchObject({
          workingDirectory: target.directory,
          model: target.modelId,
          continuePendingWork: false,
          tools: { availableTools: [] },
          mcp: { oauthTokenStorage: "in-memory" },
          github: { capi: { enabled: false } },
        });
        return {
          sessionId: target.sessionId,
          nativeSessionId: target.sessionId,
          isRemote: false,
        };
      }
      if (method === "session.model.getCurrent")
        return { modelId: target.modelId };
      if (method === "session.mcp.listConfigured") return { servers: [] };
      expect(method).toBe("session.tools.getCurrentMetadata");
      return { tools };
    },
  };
  const original = { ...target, inference: {} };
  expect(
    (await CopilotTextSession.resume(connection, original)).target,
  ).toEqual(target);
  expect(calls).toEqual([
    "sessions.readPersistedEvents",
    "session.resume",
    "session.model.getCurrent",
    "session.tools.getCurrentMetadata",
    "session.mcp.listConfigured",
  ]);
  calls.length = 0;
  events = [
    start,
    root,
    turnStart,
    abortEvent,
    { ...stoppedEnd, parentId: "other" },
  ];
  await expect(CopilotTextSession.resume(connection, original)).rejects.toThrow(
    "outcome not confirmed",
  );
  expect(calls).toEqual(["sessions.readPersistedEvents"]);
  events = [start, root, turnStart, abortEvent, stoppedEnd];
  tools = [{ name: "unexpected" }];
  await expect(CopilotTextSession.resume(connection, original)).rejects.toThrow(
    "text scope not confirmed",
  );
});

it("ignores stale idle, buffers before admission and never resends a conflicting result", async () => {
  const methods = [];
  let sends = 0;
  const child = fakeChild(({ method, params, id }, write) => {
    methods.push(method);
    if (method === "status.get")
      return write({ id, result: { protocolVersion: 4 } });
    if (method === "session.create") {
      expect(params.github.capi.enabled).toBe(false);
      expect(params.tools.availableTools).toEqual([]);
      return write({
        id,
        result: {
          sessionId: params.sessionId,
          nativeSessionId: params.sessionId,
          isRemote: false,
        },
      });
    }
    if (method === "session.model.getCurrent")
      return write({ id, result: { modelId: target.modelId } });
    if (method === "session.tools.getCurrentMetadata")
      return write({ id, result: { tools: [] } });
    if (method === "sessions.close") return write({ id, result: {} });
    expect(method).toBe("session.send");
    sends++;
    const event = (e, sessionId = params.sessionId) => ({
      method: "session.event",
      params: { sessionId, event: e },
    });
    write(
      event(idle, "sibling"),
      event(idle),
      event({
        ...root,
        data: { ...root.data, clientTurnId: params.clientTurnId },
      }),
      event(end),
      event(idle),
      event(reply),
      ...(sends === 2 ? [event(rejection)] : []),
      event(foreignIdle(false)),
      event(idle),
      { id, result: { messageId: turn.messageId } },
    );
  });
  const rpc = new CopilotRpc(child);
  try {
    await rpc.checkProtocol();
    const session = await CopilotTextSession.open(rpc, {
      ...target,
      inference: {},
    });
    expect(await session.send(turn.text)).toEqual({
      kind: "reply",
      text: "回执",
    });
    expect(await session.send(turn.text)).toEqual({ kind: "unknown" });
    expect(await session.send(turn.text)).toEqual({ kind: "blocked" });
    expect(await session.close()).toBe(true);
    expect(await session.close()).toBe(false);
    expect(methods.filter((method) => method === "session.send")).toHaveLength(
      2,
    );
    expect(
      methods.filter((method) => method === "sessions.close"),
    ).toHaveLength(1);
  } finally {
    rpc.close();
  }
  expect(child.kill).toHaveBeenCalledOnce();
});

it("closes an unsupported host callback without granting or forwarding it", async () => {
  const methods = [];
  const child = fakeChild(({ method }, write) => {
    methods.push(method);
    write({
      id: 15,
      method: "permission.request",
      params: { private: "synthetic diagnostic" },
    });
  });
  const rpc = new CopilotRpc(child);
  await expect(rpc.checkProtocol()).rejects.toThrow(
    "connection could not be confirmed",
  );
  expect(methods).toEqual(["status.get"]);
  expect(child.kill).toHaveBeenCalledOnce();
});

it.each([true, false])(
  "waits for a single stop receipt with success=%s",
  async (success) => {
    const methods = [];
    const admitted = Promise.withResolvers();
    const child = fakeChild(({ method, params, id }, write) => {
      methods.push(method);
      const event = (entry, sessionId = params.sessionId) => ({
        method: "session.event",
        params: { sessionId, event: entry },
      });
      if (method === "session.create") {
        return write({
          id,
          result: {
            sessionId: params.sessionId,
            nativeSessionId: params.sessionId,
            isRemote: false,
          },
        });
      }
      if (method === "session.model.getCurrent") {
        return write({ id, result: { modelId: target.modelId } });
      }
      if (method === "session.tools.getCurrentMetadata")
        return write({ id, result: { tools: [] } });
      if (method === "session.send") {
        write(
          event({
            ...root,
            data: { ...root.data, clientTurnId: params.clientTurnId },
          }),
          event(turnStart),
          event(abortedIdle),
        );
        admitted.resolve(() =>
          write({ id, result: { messageId: turn.messageId } }),
        );
        return;
      }
      expect(method).toBe("session.abort");
      expect(params.reason).toBe("user_initiated");
      write(
        event(abortedIdle, "sibling"),
        event(foreignIdle(true)),
        ...[abortEvent, modelStopped, stoppedEnd, abortedIdle].map((entry) =>
          event(entry),
        ),
        { id, result: { success } },
      );
    });
    const rpc = new CopilotRpc(child);
    try {
      const session = await CopilotTextSession.open(rpc, {
        ...target,
        inference: {},
      });
      const result = session.send(turn.text);
      const release = await admitted.promise;
      session.stop();
      session.stop();
      expect(
        methods.filter((method) => method === "session.abort"),
      ).toHaveLength(0);
      release();
      expect(await result).toEqual({ kind: success ? "cancelled" : "unknown" });
      session.stop();
      expect(
        methods.filter((method) => method === "session.abort"),
      ).toHaveLength(1);
    } finally {
      rpc.close();
    }
  },
);

it("uses the common wire for a new text prompt and cold reads without allowing cold sends", async () => {
  const writer = {
    target,
    send: vi.fn().mockResolvedValue({ kind: "serviceAuthenticationFailed" }),
    close: vi.fn().mockResolvedValue(true),
  };
  const read = vi
    .fn()
    .mockResolvedValue([
      { text: "原文字", result: { kind: "reply", text: "原回答" } },
    ]);
  const cwd = target.directory;
  const sessionId = target.sessionId;
  async function* input(spec) {
    for (const [id, [method, params]] of spec.entries()) {
      yield JSON.stringify({ jsonrpc: "2.0", id, method, params });
      // The real client waits for the request response before sending the next command.
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  const initialize = ["initialize", { protocolVersion: 1 }];
  const prompt = [
    "session/prompt",
    { sessionId, prompt: [{ type: "text", text: "一次" }] },
  ];
  const output = [];
  const options = {
    target: { ...target, modelName: "Owned fixture" },
    open: async () => writer,
    read,
  };
  await serveCopilotText(
    input([
      initialize,
      ["session/new", { cwd, mcpServers: [] }],
      [
        "session/prompt",
        { sessionId, prompt: [{ type: "image", data: "fake" }] },
      ],
      prompt,
      ["session/close", { sessionId }],
    ]),
    (event) => output.push(event),
    options,
  );
  expect(writer.send).toHaveBeenCalledExactlyOnceWith(
    "一次",
    expect.any(Function),
  );
  expect(writer.close).toHaveBeenCalledOnce();
  expect(
    output.find((event) => event.id === 1).result.configOptions[0].currentValue,
  ).toBe(target.wireModel);
  expect(output.find((event) => event.id === 2).error.code).toBe(-32602);
  expect(output.find((event) => event.id === 3).error.message).toBe(
    "Copilot SDK selected model service authentication failed",
  );
  expect(
    output.find((event) => event.method === "session/update"),
  ).toBeUndefined();

  const cold = [];
  await serveCopilotText(
    input([
      initialize,
      ["session/load", { sessionId, cwd: "/unknown", mcpServers: [] }],
      ["session/load", { sessionId, cwd, mcpServers: [] }],
      prompt,
    ]),
    (event) => cold.push(event),
    options,
  );
  expect(read).toHaveBeenCalledOnce();
  expect(writer.send).toHaveBeenCalledOnce();
  expect(
    cold
      .filter((event) => event.method === "session/update")
      .map((event) => event.params.update.content.text),
  ).toEqual(["原文字", "原回答"]);
  expect(cold.find((event) => event.id === 3).error.code).toBe(-32602);
});

it("forwards the current ACP cancellation while its prompt is still running", async () => {
  const result = Promise.withResolvers();
  const writer = {
    target,
    send: vi.fn(() => result.promise),
    stop: vi.fn(() => result.resolve({ kind: "cancelled" })),
  };
  async function* input() {
    yield JSON.stringify({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: { protocolVersion: 1 },
    });
    yield JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "session/new",
      params: { cwd: target.directory, mcpServers: [] },
    });
    yield JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "session/prompt",
      params: {
        sessionId: target.sessionId,
        prompt: [{ type: "text", text: "只发一次" }],
      },
    });
    for (const sessionId of ["sibling", target.sessionId]) {
      yield JSON.stringify({
        jsonrpc: "2.0",
        method: "session/cancel",
        params: { sessionId },
      });
    }
  }
  const output = [];
  await serveCopilotText(input(), (event) => output.push(event), {
    target,
    open: async () => writer,
  });
  expect(writer.send).toHaveBeenCalledExactlyOnceWith(
    "只发一次",
    expect.any(Function),
  );
  expect(writer.stop).toHaveBeenCalledOnce();
  expect(output.at(-1)).toEqual({
    jsonrpc: "2.0",
    id: 2,
    result: { stopReason: "cancelled" },
  });
});
