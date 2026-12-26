import { expect, it, vi } from "vitest";
import { fakeChild } from "./copilot-sdk-rpc.fixture.mjs";
import {
  CopilotRpc,
  CopilotTextSession,
  liveTextResult,
  readTextHistory,
  serveCopilotText,
} from "../src-tauri/src/acp_client/copilot_sdk/text_worker.mjs";

const target = {
  sessionId: "sample",
  directory: "/fixture",
  modelId: "fixture/model",
  wireModel: "model",
};
const boot = {
  type: "session.start",
  data: {
    sessionId: target.sessionId,
    context: { cwd: target.directory },
    selectedModel: target.modelId,
    providerRouting: { registeredModel: target.modelId, capiEnabled: false },
  },
};

function turn(id, change = {}) {
  const identity = {
    turnId: "turn-" + id,
    interactionId: "interaction-" + id,
    clientTurnId: "client-" + id,
    ...change,
  };
  const messageId = change.messageId ?? "message-" + id;
  const owner = { ...identity, originatingMessageId: messageId };
  const question = {
    type: "user.message",
    id: "question-" + id,
    data: { ...identity, messageId, content: "same text" },
  };
  const start = {
    type: "assistant.turn_start",
    id: "start-" + id,
    parentId: question.id,
    data: identity,
  };
  const reply = {
    type: "assistant.message",
    id: "answer-" + id,
    parentId: start.id,
    data: {
      ...owner,
      model: target.wireModel,
      content: "answer " + id,
      toolRequests: [],
    },
  };
  const end = {
    type: "assistant.turn_end",
    id: "end-" + id,
    parentId: reply.id,
    data: owner,
  };
  const abort = {
    type: "abort",
    id: "abort-" + id,
    parentId: start.id,
    data: { reason: "user_initiated" },
  };
  const stopped = { ...end, parentId: abort.id };
  return { question, start, reply, end, abort, stopped };
}
const prior = turn("prior");
const { question, start, reply, end, abort, stopped } = turn("current");
it.each(["stop", "reply", "end before text"])(
  "checks idle ownership before closing the reader (%s)",
  async (mode) => {
    const stopping = mode === "stop";
    const lateText = mode === "end before text";
    const root = question.data;
    const other = prior.question.data;
    const foreign = {
      turnId: other.turnId,
      originatingMessageId: other.messageId,
    };
    const own = { turnId: root.turnId, originatingMessageId: root.messageId };
    for (const [label, owner, opposite, expected] of [
      ["own opposite", own, true, "unknown"],
      ["mixed opposite", { ...own, turnId: other.turnId }, true, "unknown"],
      ["mixed", { ...foreign, turnId: root.turnId }, false, "unknown"],
      ["malformed", { originatingMessageId: " " }, false, "unknown"],
      ["only foreign", foreign, false, "unknown"],
      ["foreign", foreign, false, stopping ? "cancelled" : "reply"],
      ...(lateText
        ? [
            ["early valid", own, false, "reply"],
            ["legacy", {}, false, "reply"],
          ]
        : []),
      [
        "foreign opposite",
        { clientTurnId: other.clientTurnId },
        true,
        stopping ? "cancelled" : "reply",
      ],
    ]) {
      let sends = 0;
      let stops = 0;
      let session;
      let t;
      const observed = [];
      const child = fakeChild(({ method, params, id }, write) => {
        if (method === "session.model.getCurrent")
          return write({ id, result: { modelId: target.modelId } });
        if (method === "session.tools.getCurrentMetadata")
          return write({ id, result: { tools: [] } });
        const event = (event) => ({
          method: "session.event",
          params: { sessionId: target.sessionId, event },
        });
        if (method === "session.send") {
          t = turn("current", { clientTurnId: params.clientTurnId });
          sends++;
          write(
            { id, result: { messageId: root.messageId } },
            event(t.question),
            event(t.start),
          );
          if (stopping) return setImmediate(() => session.stop());
          if (lateText) write(event({ ...t.end, parentId: undefined }));
          else write(event(t.reply), event(t.end));
        } else {
          if (method !== "session.abort") throw Error("unexpected request");
          stops++;
          write(
            { id, result: { success: true } },
            event(t.abort),
            event({
              type: "model.call_finished",
              data: { turnId: root.turnId, outcome: "cancelled" },
            }),
            event(t.stopped),
          );
        }
        write(
          event({
            type: "session.idle",
            data: { ...owner, aborted: opposite ? !stopping : stopping },
          }),
        );
        if (lateText) write(event(t.reply));
        if (label === "only foreign") child.stdout.end();
        else
          write(
            event({
              type: "session.idle",
              data: { ...own, aborted: stopping },
            }),
          );
      });
      const rpc = new CopilotRpc(child);
      try {
        session = new CopilotTextSession(rpc, target);
        const result = await session.send(root.content, (frame) =>
          observed.push(frame.params.event),
        );
        expect(result.kind, label).toBe(expected);
        if (expected === "unknown")
          expect(await session.send(root.content), label).toEqual({
            kind: "blocked",
          });
        expect(sends).toBe(1);
        expect(stops).toBe(Number(stopping));
        expect(
          observed.filter((event) => event.type === "session.idle"),
        ).toHaveLength(expected === "unknown" ? 1 : 2);
      } finally {
        rpc.close();
      }
    }
  },
);

const page = (...events) => ({
  cursorStatus: "ok",
  hasMore: false,
  events: [
    boot,
    prior.question,
    prior.start,
    prior.reply,
    prior.end,
    ...events,
  ],
});

async function refuse(...events) {
  return readonlyReplay(page(...events), [
    prior.question.data.content,
    prior.reply.data.content,
    question.data.content,
  ]);
}

async function readonlyReplay(history, expected) {
  const calls = [];
  const request = async (method) => {
    calls.push(method);
    if (method !== "sessions.readPersistedEvents")
      throw Error("unexpected write");
    return history;
  };
  const frames = [];
  const commands = [
    { method: "initialize", params: { protocolVersion: 1 } },
    {
      method: "session/load",
      params: {
        cwd: target.directory,
        sessionId: target.sessionId,
        mcpServers: [],
      },
    },
  ];
  await serveCopilotText(
    commands.map((cmd, id) => JSON.stringify({ jsonrpc: "2.0", id, ...cmd })),
    (frame) => frames.push(frame),
    {
      target,
      read: (original, source) =>
        CopilotTextSession.readHistory({ request }, original, source),
    },
  );
  expect(frames.at(-1).result).toBeDefined();
  const updates = frames.filter((f) => f.method === "session/update");
  expect(updates.map((f) => f.params.update.content.text)).toEqual(expected);
  expect(
    frames.some((f) => f.method === "_farfold/session/history_outcome"),
  ).toBe(false);
  await expect(CopilotTextSession.resume({ request }, target)).rejects.toThrow(
    "outcome not confirmed",
  );
  expect(calls).toEqual([
    "sessions.readPersistedEvents",
    "sessions.readPersistedEvents",
  ]);
}

it.each([
  "before second",
  "after question",
  "after answer",
  "foreign parent",
  "late error",
])(
  "keeps a late first answer out of the next same-text turn (%s)",
  async (when) => {
    const late =
      when === "late error"
        ? { ...prior.reply, type: "session.error" }
        : when === "foreign parent"
          ? { ...prior.reply, parentId: start.id }
          : prior.reply;
    const events = [
      boot,
      prior.question,
      prior.start,
      prior.abort,
      prior.stopped,
      question,
      start,
      reply,
      end,
    ];
    events.splice(
      when === "before second"
        ? 5
        : when === "after question"
          ? 6
          : events.length,
      0,
      late,
    );
    const snapshot = { ...page(), events };
    const original = structuredClone(snapshot);
    const rows = readTextHistory(snapshot, target);
    const readable = when !== "foreign parent" && when !== "late error";
    expect(rows[0].result.kind).toBe("unknown");
    expect(rows[0].partialText).toBe(
      readable ? prior.reply.data.content : undefined,
    );
    expect(rows[1].result).toEqual({ kind: "reply", text: reply.data.content });
    await readonlyReplay(snapshot, [
      prior.question.data.content,
      ...(readable ? [prior.reply.data.content] : []),
      question.data.content,
      reply.data.content,
    ]);
    expect(snapshot).toEqual(original);
  },
);

function liveStop(root, begin, interruption, finish, before = []) {
  const { turnId, clientTurnId, messageId, content } = root.data;
  return liveTextResult(
    [
      ...before,
      root,
      begin,
      interruption,
      { type: "model.call_finished", data: { turnId, outcome: "cancelled" } },
      finish,
      { type: "session.idle", data: { aborted: true } },
    ],
    { clientTurnId, messageId, text: content, stopAcknowledged: true },
  ).kind;
}

it.each(["assistant.message", "session.error"])(
  "does not discard an earlier %s attributed to the interrupted question",
  async (type) => {
    const before = { ...reply, type, parentId: undefined };
    const events = [before, question, start, abort, stopped];
    const history = { ...page(), events: [boot, ...events] };
    expect(liveStop(question, start, abort, stopped, [before])).toBe("unknown");
    expect(readTextHistory(history, target)[0].result.kind).toBe("unknown");
    expect(readTextHistory(page(...events), target)[1].result.kind).toBe(
      "unknown",
    );
    const calls = [];
    await expect(
      CopilotTextSession.resume(
        {
          request(method) {
            calls.push(method);
            return history;
          },
        },
        target,
      ),
    ).rejects.toThrow("outcome not confirmed");
    expect(calls).toEqual(["sessions.readPersistedEvents"]);
    const unrelated = { ...prior.reply, type, parentId: undefined };
    expect(liveStop(question, start, abort, stopped, [unrelated])).toBe(
      "cancelled",
    );
    expect(
      readTextHistory(
        {
          ...history,
          events: [boot, unrelated, question, start, abort, stopped],
        },
        target,
      )[0].result.kind,
    ).toBe("cancelled");
  },
);

it.each([
  [end.id, "reply"],
  ["idle", "unknown"],
  ["before", "unknown"],
  ["missing", "unknown"],
])(
  "checks the supplied idle parent %s for ordinary answers",
  (parentId, expected) => {
    const { clientTurnId, messageId, content } = question.data;
    const events = [
      { type: "session.info", id: "before" },
      question,
      start,
      reply,
      end,
      { type: "session.idle", id: "idle", parentId, data: {} },
    ];
    expect(
      liveTextResult(events, {
        clientTurnId,
        messageId,
        text: content,
        wireModel: target.wireModel,
      }).kind,
    ).toBe(expected);
  },
);

it("accepts the same owned stop live and after reopening", () => {
  expect(liveStop(question, start, abort, stopped)).toBe("cancelled");
  const history = readTextHistory(
    page(question, start, abort, stopped),
    target,
  );
  expect(history.map((row) => row.result.kind)).toEqual(["reply", "cancelled"]);
});

it.each([
  ["event ID matching an earlier user message", true],
  ["same user message", false],
  ["same user message", true],
  ["same user message", true, "reply"],
  ["previous reply as question parent", false],
  ["foreign parent", false],
  ["blank ID", false],
  ["reused ID", false],
  ["reused ID without end edge", false],
  ["previous reply as question parent", true],
  ["reused ID", true],
  ["reused ID", false, "reply"],
  ["reused ID", true, "reply"],
  ["reused ID", true, "cancelled"],
  ["start ID", true, "cancelled"],
  ["start ID", false, "reply"],
  ["reused ID", true, "long history"],
  ["previous reply as question parent", true, "cancelled"],
])(
  "checks same-text replies with %s and resume=%s after %s",
  async (sample, resume, gap) => {
    const events = [boot];
    const separateIds = sample === "event ID matching an earlier user message";
    const valid = sample === "previous reply as question parent" || separateIds;
    let sends = 0;
    let preceding = 1;
    const repeated = sample === "same user message";
    const messageId = (n) =>
      "message-" + (repeated && n === preceding + 1 ? 1 : n);
    const connection = {
      request(method) {
        if (method === "sessions.readPersistedEvents")
          return { ...page(), events };
        if (method === "session.resume")
          return {
            sessionId: target.sessionId,
            nativeSessionId: target.sessionId,
            isRemote: false,
          };
        if (method === "sessions.close") return {};
        if (method === "session.model.getCurrent")
          return { modelId: target.modelId };
        if (method === "session.tools.getCurrentMetadata") return { tools: [] };
        if (method === "session.mcp.listConfigured") return { servers: [] };
        if (method === "session.send") return { messageId: messageId(++sends) };
        throw Error("unexpected request");
      },
      readTurn(_, clientTurnId) {
        const t = turn(sends + 1, {
          clientTurnId,
          messageId: messageId(sends + 1),
        });
        if (sends === preceding && !repeated) {
          if (separateIds) {
            t.reply.id = "message-1";
            t.end.parentId = t.reply.id;
          } else if (valid) t.question.parentId = "answer-1";
          else if (sample === "foreign parent") t.reply.parentId = "answer-1";
          else {
            t.reply.id =
              sample === "blank ID"
                ? " "
                : sample === "start ID"
                  ? "start-1"
                  : "answer-1";
            if (sample === "reused ID without end edge") delete t.end.parentId;
            else t.end.parentId = t.reply.id;
          }
        }
        const batch = [t.question, t.start, t.reply, t.end];
        events.push(...batch);
        return {
          admitted() {},
          close() {},
          finished: Promise.resolve([
            ...batch,
            { type: "session.idle", data: {} },
          ]),
        };
      },
    };
    let session = new CopilotTextSession(connection, target);
    const send = () => session.send(question.data.content);
    expect(await send()).toEqual({ kind: "reply", text: "answer 1" });
    if (gap === "reply" || gap === "long history") {
      preceding = gap === "reply" ? 2 : 513;
      for (let i = 2; i <= preceding; i++) {
        expect(await send()).toEqual({ kind: "reply", text: "answer " + i });
      }
    }
    if (gap === "cancelled") {
      const t = turn("stopped");
      events.push(t.question, t.start, t.abort, t.stopped);
    }
    if (resume) {
      await session.close();
      session = await CopilotTextSession.resume(connection, target);
    }
    const last = valid
      ? { kind: "reply", text: "answer " + (sends + 1) }
      : { kind: "unknown" };
    expect(await send()).toEqual(last);
    const history = readTextHistory({ ...page(), events }, target);
    if (repeated) expect(history).toBeNull();
    else
      expect(history.map((row) => row.result.kind)).toEqual([
        ...Array(preceding).fill("reply"),
        ...(gap === "cancelled" ? [gap] : []),
        last.kind,
      ]);
    expect((await send()).kind).toBe(valid ? "reply" : "blocked");
    expect(sends).toBe(preceding + (valid ? 2 : 1));
  },
);

it.each(["turnId", "interactionId", "clientTurnId", "messageId"])(
  "keeps an unusable %s from confirming a stop or a reply",
  async (key) => {
    for (const value of [" ", "bad\nvalue"]) {
      const t = turn("current", { [key]: value });
      await refuse(t.question, t.start, t.abort, t.stopped);
      expect(liveStop(t.question, t.start, t.abort, t.stopped)).toBe("unknown");
      await refuse(t.question, t.start, t.reply, t.end);
    }
  },
);

it.each([" ", "id\u0001"])(
  "rejects an unusable event ID throughout a linked history",
  async (id) => {
    const bad = { ...start, id };
    const next = { ...reply, parentId: id };
    const conflict = { ...end, data: { ...end.data, interactionId: "other" } };
    await refuse(question, bad, next, conflict);
    await refuse({ ...question, parentId: id }, start, reply, end);
    await refuse(question, start, abort, { ...stopped, id });
    expect(liveStop(question, start, abort, { ...stopped, id })).toBe(
      "unknown",
    );
    expect(liveStop({ ...question, parentId: id }, start, abort, stopped)).toBe(
      "unknown",
    );
    await refuse(question, bad, { ...abort, parentId: id }, stopped);
    await refuse(
      question,
      start,
      { ...abort, id },
      { ...stopped, parentId: id },
    );
    const middle = {
      type: "model.call_finished",
      id,
      parentId: start.id,
      data: { turnId: question.data.turnId },
    };
    await refuse(question, start, middle, next, end);
  },
);

it.each([prior.reply.id, "missing", reply.id, end.id])(
  "rejects a reply pointing to %s with and without an abort",
  async (parentId) => {
    const wrong = { ...reply, parentId };
    await refuse(question, start, wrong, end);
    await refuse(question, start, abort, wrong, stopped);
  },
);

it("rejects duplicate IDs and other turns in the start or parent chain", async () => {
  const duplicate = { ...reply, id: prior.reply.id };
  await refuse(question, start, abort, duplicate, stopped);
  await refuse(question, start, duplicate, { ...end, parentId: duplicate.id });
  const duplicateQuestion = { ...question, id: prior.question.id };
  await refuse(
    duplicateQuestion,
    { ...start, parentId: duplicateQuestion.id },
    reply,
    end,
  );
  await refuse(question, start, { ...start, id: "other-start" }, reply, end);
  const foreign = { ...start, data: prior.start.data };
  await refuse(question, foreign, reply, end);
  await refuse(question, foreign, abort, reply, stopped);
  const middle = {
    type: "model.call_finished",
    id: "middle",
    parentId: start.id,
    data: prior.start.data,
  };
  await refuse(question, start, middle, { ...reply, parentId: middle.id }, end);
  await refuse(question, start, reply, { ...end, parentId: prior.reply.id });
});

it("keeps older text and stop records without optional event or interaction fields", () => {
  const { turnId, messageId, clientTurnId, content } = question.data;
  const oldQuestion = {
    type: question.type,
    data: { turnId, messageId, clientTurnId, content },
  };
  const oldReply = {
    type: reply.type,
    data: {
      turnId,
      originatingMessageId: messageId,
      model: target.wireModel,
      content: "readable",
      toolRequests: [],
    },
  };
  const oldEnd = { type: end.type, data: { turnId } };
  const result = (...events) => readTextHistory(page(...events), target).at(-1);
  expect(result(oldQuestion, oldReply, oldEnd).result).toEqual({
    kind: "reply",
    text: "readable",
  });
  const live = (...events) =>
    liveTextResult([...events, { type: "session.idle", data: {} }], {
      clientTurnId,
      messageId,
      text: content,
      wireModel: target.wireModel,
    });
  expect(live(oldQuestion, oldReply, oldEnd).kind).toBe("reply");
  expect(live(oldReply, oldQuestion, oldEnd).kind).toBe("unknown");
  const oldStart = {
    type: start.type,
    id: start.id,
    data: { turnId, interactionId: question.data.interactionId },
  };
  const oldStop = { ...oldEnd, parentId: abort.id };
  expect(result(question, oldStart, abort, oldStop).result).toEqual({
    kind: "cancelled",
  });
  expect(result(question, oldStart, abort, oldReply, oldStop)).toMatchObject({
    partialText: "readable",
    result: { kind: "unknown" },
  });
});

it.each([
  [{}, "reply"],
  [{ turnId: question.data.turnId }, "reply"],
  [{ turnId: prior.question.data.turnId }, "unknown"],
  [{ clientTurnId: prior.question.data.clientTurnId }, "unknown"],
  [{ originatingMessageId: prior.question.data.messageId }, "unknown"],
])(
  "requires any supplied idle owner to match the live question (%j)",
  (data, expected) => {
    const { clientTurnId, messageId, content } = question.data;
    const events = [
      question,
      start,
      reply,
      end,
      { type: "session.idle", data },
    ];
    expect(
      liveTextResult(events, {
        clientTurnId,
        messageId,
        text: content,
        wireModel: target.wireModel,
      }).kind,
    ).toBe(expected);
  },
);

it.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])(
  "requires a unique stop owner with resume=%s and stop first=%s",
  async (resume, stopFirst) => {
    const cases = ["neither", "turn", "interaction", "both"];
    const anchors = ["question-1", "bridge-1", "start-1", "abort-1", "end-1"];
    const ancestors = [
      "prefix-1",
      "question-1",
      "start-1",
      "answer-1",
      "end-1",
    ];
    if (stopFirst)
      cases.push(
        ...anchors,
        "prefix-1",
        "answer at prefix",
        "message-1",
        "call-1",
      );
    else
      cases.push(
        "ordinary",
        ...ancestors,
        "independent-1",
        "message-1",
        "before prefix-1",
        "before answer-1",
        "before independent-1",
        "unlinked stop",
        "unlinked reply",
        "unlinked control",
      );
    for (const same of cases) {
      const unlinked = same.startsWith("unlinked ");
      const breaksPrefix = unlinked && same !== "unlinked control";
      const ordinary = same === "ordinary" || same === "unlinked reply";
      const linked = !stopFirst && same.endsWith("-1");
      const before = same.startsWith("before ");
      const events = [boot];
      let sends = 0;
      let stops = 0;
      let resumes = 0;
      let session;
      const connection = {
        async request(method) {
          if (method === "sessions.readPersistedEvents")
            return { ...page(), events };
          if (method === "session.resume") {
            resumes++;
            return {
              sessionId: target.sessionId,
              nativeSessionId: target.sessionId,
              isRemote: false,
            };
          }
          if (method === "sessions.close") return {};
          if (method === "session.model.getCurrent")
            return { modelId: target.modelId };
          if (method === "session.tools.getCurrentMetadata")
            return { tools: [] };
          if (method === "session.mcp.listConfigured") return { servers: [] };
          if (method === "session.send")
            return { messageId: "message-" + ++sends };
          if (method === "session.abort") {
            stops++;
            return { success: true };
          }
          throw Error("unexpected request");
        },
        readTurn(_, clientTurnId) {
          const second = sends === 1;
          const stopping = stopFirst ? sends === 0 : second && !ordinary;
          const t = turn(sends + 1, {
            clientTurnId,
            ...(second &&
              ["turn", "both", "ordinary"].includes(same) && {
                turnId: "turn-1",
              }),
            ...(second &&
              ["interaction", "both", "ordinary"].includes(same) && {
                interactionId: "interaction-1",
              }),
          });
          const batch = [t.question, t.start];
          if ((linked || unlinked) && sends === 0) {
            t.question.parentId = "prefix-1";
            batch.push({ type: "session.info", id: "independent-1" });
          }
          if (unlinked && second)
            batch.push({
              type: "session.info",
              id: breaksPrefix ? "prefix-1" : "extra",
            });
          if (linked && second) {
            t.question.parentId = "end-1";
            if (before) batch.push({ type: "session.info", id: same.slice(7) });
          }
          if (stopping) {
            // The stop chain identifies its owner by this pair, not the text.
            const { turnId, interactionId } = t.question.data;
            t.start.data = { turnId, interactionId };
            t.stopped.data = { turnId };
            if (stopFirst) {
              t.question.parentId = "prefix-1";
              const bridge = {
                type: "session.info",
                id: "bridge-1",
                parentId: t.question.id,
              };
              t.start.parentId = bridge.id;
              batch.splice(1, 0, bridge);
            }
            batch.push(
              t.abort,
              {
                type: "model.call_finished",
                id: "call-" + (sends + 1),
                data: { turnId, outcome: "cancelled" },
              },
              t.stopped,
            );
          } else {
            if (second && same === "answer at prefix") {
              t.reply.id = "prefix-1";
              t.end.parentId = t.reply.id;
            }
            if ((linked ? sends === 2 : second) && same.endsWith("-1")) {
              batch.push({
                type: "model.call_finished",
                id: same,
                data: { turnId: t.question.data.turnId, outcome: "success" },
              });
            }
            batch.push(t.reply, t.end);
          }
          events.push(...batch);
          return {
            admitted() {
              if (stopping) session.stop();
            },
            requestStop() {
              return true;
            },
            close() {},
            finished: Promise.resolve([
              ...batch,
              { type: "session.idle", data: { aborted: stopping } },
            ]),
          };
        },
      };
      session = new CopilotTextSession(connection, target);
      const send = () => session.send(question.data.content);
      const first = stopFirst ? "cancelled" : "reply";
      expect((await send()).kind).toBe(first);
      if (resume) {
        await session.close();
        session = await CopilotTextSession.resume(connection, target);
      }
      let ambiguous = before
        ? ancestors.includes(same.slice(7))
        : !linked &&
          ["both", "prefix-1", "answer at prefix", ...anchors].includes(same);
      const expected =
        stopFirst || ordinary
          ? { kind: "reply", text: "answer 2" }
          : { kind: ambiguous ? "unknown" : "cancelled" };
      expect(await send(), same).toEqual(expected);
      expect(stops).toBe(ordinary ? 0 : 1);
      const history = readTextHistory({ ...page(), events }, target);
      expect(history[0].result.kind).toBe(
        (stopFirst && ambiguous) || same === "before prefix-1" || breaksPrefix
          ? "unknown"
          : first,
      );
      expect(history[1].result).toEqual(expected);
      if (linked && !before) {
        // A later independent answer reuses an ID from *before* the stop.
        ambiguous = ancestors.includes(same);
        const third = { kind: "reply", text: "answer 3" };
        expect(await send()).toEqual(third);
        const reopened = readTextHistory({ ...page(), events }, target);
        expect(reopened[1].result.kind).toBe(
          ambiguous ? "unknown" : "cancelled",
        );
        expect(reopened[2].result).toEqual(third);
      }
      if (ambiguous || breaksPrefix) {
        await expect(
          CopilotTextSession.resume(connection, target),
        ).rejects.toThrow("outcome not confirmed");
        expect(resumes).toBe(Number(resume));
      }
      const blocked = ambiguous || breaksPrefix;
      expect((await send()).kind, same).toBe(blocked ? "blocked" : "reply");
      expect(sends).toBe((blocked ? 2 : 3) + Number(linked && !before));
    }
  },
);

it.each([
  ["discarded frame over limit", 2, [], false],
  ["last frame within limit", 3, [], true],
  ["plain information", 4, [["session.info", { message: "note" }]], true],
  ["activity", 4, [["model.call_start", {}]], false],
  [
    "conflicting information",
    4,
    [["session.info", { message: "note", clientTurnId: "other" }]],
    false,
  ],
  [
    "unknown notification",
    4,
    [["session.new_event", { message: "note" }]],
    false,
  ],
  [
    "activity then information",
    5,
    [
      ["model.call_start", {}],
      ["session.info", { message: "note" }],
    ],
    false,
  ],
])("waits for the late send receipt (%s)", async (_, limit, tail, accepted) => {
  const sessionId = target.sessionId;
  const messageId = "current";
  const clientTurnId = "caller";
  const event = (type, data) => ({
    method: "session.event",
    params: { sessionId, event: { type, data } },
  });
  const child = fakeChild(({ id }, write) => {
    write(
      event("session.error", {
        originatingMessageId: messageId,
        errorType: "query",
        message:
          "Execution failed: MCP initialization before the turn failed: fixture",
      }),
      event("session.idle", { originatingMessageId: "previous" }),
      event("session.idle", { originatingMessageId: messageId }),
      ...tail.map(([type, data]) => event(type, data)),
      { id, result: { messageId } },
    );
    setImmediate(() => child.stdout.end());
  });
  const rpc = new CopilotRpc(child);
  try {
    const collect = async () => {
      const reader = rpc.readTurn(sessionId, clientTurnId, limit);
      const receipt = await rpc.request("session.send", { sessionId });
      reader.admitted(receipt.messageId);
      return reader.finished;
    };
    if (!accepted) await expect(collect()).rejects.toThrow();
    else {
      const events = await collect();
      expect(events).toHaveLength(2 + tail.length);
      expect(liveTextResult(events, { messageId, clientTurnId })).toEqual({
        kind: "preTurnPreparationFailed",
      });
    }
  } finally {
    rpc.close();
  }
});

const textChunk = {
  type: "assistant.message_delta",
  data: { messageId: "output", deltaContent: "a" },
};
const reasoningChunk = {
  type: "assistant.reasoning_delta",
  data: { reasoningId: "segment", deltaContent: "b" },
};
const progressChunk = {
  type: "assistant.streaming_delta",
  data: { totalResponseSizeBytes: 1024 },
};
const chunks = [textChunk, reasoningChunk, progressChunk];
const streamOf = (n) =>
  Array.from({ length: n }, (_, i) => chunks[i % chunks.length]);

async function streamedTurn(fragments, { stop, tail, earlyStop } = {}) {
  let session,
    t,
    sends = 0,
    stops = 0;
  const seen = [];
  const child = fakeChild(({ method, params, id }, write) => {
    if (method === "session.model.getCurrent")
      return write({ id, result: { modelId: target.modelId } });
    if (method === "session.tools.getCurrentMetadata")
      return write({ id, result: { tools: [] } });
    const push = (events) => {
      for (let n = 0; n < events.length; n += 256)
        write(
          ...events.slice(n, n + 256).map((event) => ({
            method: "session.event",
            params: { sessionId: target.sessionId, event },
          })),
        );
    };
    if (method === "session.send") {
      sends++;
      t = turn("stream", { clientTurnId: params.clientTurnId });
      if (earlyStop) {
        session.stop();
        session.stop();
      }
      write({ id, result: { messageId: t.question.data.messageId } });
      push([t.question, t.start, ...fragments]);
      if (stop) {
        if (!earlyStop)
          setImmediate(() => {
            session.stop();
            session.stop();
          });
        return;
      }
      push(tail ? tail(t) : [t.reply, t.end]);
    } else {
      if (method !== "session.abort") throw new Error("unexpected request");
      stops++;
      write({ id, result: { success: stop === "ok" } });
      push([
        t.abort,
        {
          type: "model.call_finished",
          data: { turnId: t.question.data.turnId, outcome: "cancelled" },
        },
        t.stopped,
      ]);
    }
    push([
      {
        type: "session.idle",
        data: { turnId: t.question.data.turnId, aborted: Boolean(stop) },
      },
    ]);
    child.stdout.end();
  });
  const rpc = new CopilotRpc(child);
  try {
    session = new CopilotTextSession(rpc, target);
    const result = await session.send(question.data.content, (frame) =>
      seen.push(frame.params.event),
    );
    if (result.kind === "unknown")
      expect(await session.send(question.data.content)).toEqual({
        kind: "blocked",
      });
    expect(sends).toBe(1);
    return { result, seen, stops };
  } finally {
    rpc.close();
  }
}

it.each([
  ["text", textChunk],
  ["reasoning", reasoningChunk],
  ["progress", progressChunk],
])(
  "keeps %s fragments separate from the terminal event budget",
  async (_, part) => {
    const { result, seen } = await streamedTurn(Array(513).fill(part));
    expect(seen).toHaveLength(518);
    expect(result).toEqual({ kind: "reply", text: "answer stream" });
  },
);
it("keeps mixed fragments in wire order and trusts only the complete answer", async () => {
  const fragments = streamOf(8192);
  const { result, seen } = await streamedTurn(fragments);
  expect(seen.map((e) => e.type)).toEqual([
    "user.message",
    "assistant.turn_start",
    ...fragments.map((e) => e.type),
    "assistant.message",
    "assistant.turn_end",
    "session.idle",
  ]);
  expect(result).toEqual({ kind: "reply", text: "answer stream" });
});
it.each([
  [true, "ok"],
  [false, "ok"],
  [false, "rejected"],
])(
  "checks stop receipt with long streams (early %s, receipt %s)",
  async (earlyStop, stop) => {
    const { result, stops } = await streamedTurn(streamOf(700), {
      stop,
      earlyStop,
    });
    expect(stops).toBe(1);
    expect(result).toEqual({ kind: stop === "ok" ? "cancelled" : "unknown" });
  },
);
it.each([
  ["missing final answer", (t) => [t.end]],
  [
    "late tool",
    (t) => [t.reply, { type: "tool.execution_start", data: {} }, t.end],
  ],
  [
    "late failure",
    (t) => [t.reply, { type: "session.error", data: {} }, t.end],
  ],
  [
    "duplicate event id",
    (t) => [{ ...textChunk, id: t.reply.id }, t.reply, t.end],
  ],
  [
    "foreign parent",
    (t) => [
      {
        ...reasoningChunk,
        id: "link",
        parentId: t.start.id,
        data: { ...reasoningChunk.data, turnId: "different" },
      },
      { ...t.reply, parentId: "link" },
      t.end,
    ],
  ],
])("long streams cannot settle on %s", async (_, tail) => {
  const { result, seen } = await streamedTurn(streamOf(640), { tail });
  expect(seen.at(-1)?.type).toBe("session.idle");
  expect(result.kind).toBe("unknown");
});
it.each([
  ["fragment count", () => streamOf(8193), 8194],
  ["malformed delta", () => Array(511).fill({ ...textChunk, data: {} }), 512],
  [
    "unknown type",
    () => Array(511).fill({ ...textChunk, type: "other.delta" }),
    512,
  ],
  [
    "discarded idle",
    () =>
      Array(511).fill({ type: "session.idle", data: { turnId: "foreign" } }),
    512,
  ],
  [
    "combined bytes",
    () =>
      Array(2).fill({
        ...textChunk,
        data: {
          messageId: "answer",
          deltaContent: "x".repeat(4 * 1024 * 1024),
        },
      }),
    3,
  ],
])("bounds the accumulated %s and blocks any resend", async (_, make, n) => {
  const { result, seen } = await streamedTurn(make());
  expect(result.kind).toBe("unknown");
  expect(seen.length).toBe(n);
});

it("resets both live budgets after a stopped turn with an identical second prompt", async () => {
  const events = [];
  const history = [boot];
  let t,
    session,
    sends = 0;
  const child = fakeChild(({ method, id, params }, write) => {
    if (method === "session.model.getCurrent")
      return write({ id, result: { modelId: target.modelId } });
    if (method === "session.tools.getCurrentMetadata")
      return write({ id, result: { tools: [] } });
    const push = (...events) =>
      write(
        ...events.map((event) => ({
          method: "session.event",
          params: { sessionId: target.sessionId, event },
        })),
      );
    if (method === "session.send") {
      t = turn(++sends, { clientTurnId: params.clientTurnId });
      const root = t.question.data;
      expect(params.prompt).toBe(root.content);
      write({ id, result: { messageId: root.messageId } });
      const notices = Array(300).fill({
        type: "session.info",
        data: { message: "ack" },
      });
      push(t.question, t.start, ...notices, ...streamOf(4200));
      history.push(t.question, t.start);
      if (sends === 1) return setImmediate(() => session.stop());
      push(t.reply, t.end);
      history.push(t.reply, t.end);
    } else {
      if (method !== "session.abort") throw new Error("unexpected request");
      write({ id, result: { success: true } });
      push(
        t.abort,
        {
          type: "model.call_finished",
          data: { turnId: t.question.data.turnId, outcome: "cancelled" },
        },
        t.stopped,
      );
      history.push(t.abort, t.stopped);
    }
    push({
      type: "session.idle",
      data: { turnId: t.question.data.turnId, aborted: sends === 1 },
    });
  });
  const rpc = new CopilotRpc(child);
  try {
    session = new CopilotTextSession(rpc, target);
    const send = () =>
      session.send(question.data.content, (frame) =>
        events.push(frame.params.event.type),
      );
    const results = [await send(), await send()];
    expect(results).toEqual([
      { kind: "cancelled" },
      { kind: "reply", text: "answer 2" },
    ]);
    const page = { events: history, hasMore: false, cursorStatus: "ok" };
    expect(readTextHistory(page, target)?.map((r) => r.result)).toEqual(
      results,
    );
    expect(events.filter((type) => type.endsWith("_delta"))).toHaveLength(8400);
    expect(sends).toBe(2);
  } finally {
    rpc.close();
  }
});

it("does not extend the original turn deadline as chunks arrive", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const child = fakeChild((_, write) =>
    write({
      method: "session.event",
      params: { sessionId: target.sessionId, event: textChunk },
    }),
  );
  const rpc = new CopilotRpc(child);
  try {
    const observed = [];
    const reader = rpc.readTurn(target.sessionId, "turn", 512, (frame) =>
      observed.push(frame),
    );
    await vi.advanceTimersByTimeAsync(44999);
    const pending = rpc.request("fixture", {}).catch(() => {});
    await new Promise((resolve) => setImmediate(resolve));
    expect(observed).toHaveLength(1);
    expect(child.kill).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(reader.finished).rejects.toThrow();
    expect(child.kill).toHaveBeenCalledTimes(1);
    await pending;
  } finally {
    rpc.close();
    vi.useRealTimers();
  }
});
