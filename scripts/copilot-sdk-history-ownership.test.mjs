import { expect, it } from "vitest";
import {
  CopilotTextSession,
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
  const history = page(...events);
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
  expect(updates.map((f) => f.params.update.content.text)).toEqual([
    prior.question.data.content,
    prior.reply.data.content,
    question.data.content,
  ]);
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

it.each(["turnId", "interactionId", "clientTurnId", "messageId"])(
  "keeps an unusable %s from confirming a stop or a reply",
  async (key) => {
    for (const value of [" ", "bad\nvalue"]) {
      const t = turn("current", { [key]: value });
      await refuse(t.question, t.start, t.abort, t.stopped);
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
