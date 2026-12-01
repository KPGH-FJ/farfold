import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { expect, it } from "vitest";
import {
  CopilotRpc,
  CopilotTextSession,
  serveCopilotText,
} from "../src-tauri/src/acp_client/copilot_sdk/text_worker.mjs";

const target = {
  sessionId: "test-session",
  directory: "/test/project",
  modelId: "test/model",
  wireModel: "test-wire-model",
};
const turn = { turnId: "turn-1", originatingMessageId: "message-1" };
const start = {
  type: "session.start",
  data: {
    sessionId: target.sessionId,
    context: { cwd: target.directory },
    selectedModel: target.modelId,
    providerRouting: { registeredModel: target.modelId, capiEnabled: false },
  },
};
const sent = {
  type: "user.message",
  data: {
    clientTurnId: "client-1",
    messageId: turn.originatingMessageId,
    turnId: turn.turnId,
    content: "original request",
  },
};
const reply = {
  type: "assistant.message",
  data: {
    ...turn,
    model: target.wireModel,
    content: "original reply",
    toolRequests: [],
  },
};
const end = { type: "assistant.turn_end", data: { turnId: turn.turnId } };
const firstPage = {
  events: [
    start,
    ...Array.from({ length: 510 }, () => ({ type: "session.info" })),
    sent,
  ],
  cursor: "opaque-next-page",
  cursorStatus: "ok",
  hasMore: true,
};
const lastPage = { events: [reply, end], cursorStatus: "ok", hasMore: false };

function historyReader(secondPage, initialPage = firstPage) {
  const calls = [];
  const connection = {
    async request(method, params) {
      calls.push(method);
      expect(params.sessionId).toBe(target.sessionId);
      if (method === "sessions.readPersistedEvents") {
        expect(params.max).toBe(512);
        if (calls.length === 1) {
          expect(params).not.toHaveProperty("cursor");
          return initialPage;
        }
        expect(params.cursor).toBe(initialPage.cursor);
        return secondPage;
      }
      if (method === "session.resume") {
        expect(params.continuePendingWork).toBe(false);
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
      return { tools: [] };
    },
  };
  return { calls, connection };
}

it("replays and resumes the original turn when its outcome is on the next history page", async () => {
  const replay = historyReader(lastPage);
  expect(
    await CopilotTextSession.readHistory(replay.connection, target),
  ).toEqual([
    {
      text: "original request",
      result: { kind: "reply", text: "original reply" },
    },
  ]);
  expect(replay.calls).toEqual(Array(2).fill("sessions.readPersistedEvents"));

  const resume = historyReader(lastPage);
  await expect(
    CopilotTextSession.resume(resume.connection, target),
  ).resolves.toMatchObject({ target });
  expect(resume.calls).toEqual([
    "sessions.readPersistedEvents",
    "sessions.readPersistedEvents",
    "session.resume",
    "session.model.getCurrent",
    "session.tools.getCurrentMetadata",
    "session.mcp.listConfigured",
  ]);
});

it("accepts a complete provider page larger than the requested count", async () => {
  const { calls, connection } = historyReader(undefined, {
    ...lastPage,
    events: [...firstPage.events, ...lastPage.events],
  });
  expect(await CopilotTextSession.readHistory(connection, target)).toEqual([
    {
      text: "original request",
      result: { kind: "reply", text: "original reply" },
    },
  ]);
  expect(calls).toEqual(["sessions.readPersistedEvents"]);
});

it.each([
  ["expired snapshot", { events: [], cursorStatus: "expired", hasMore: false }],
  ["reused cursor", { ...firstPage, events: [reply] }],
  ["missing cursor", { ...firstPage, events: [reply], cursor: undefined }],
  ["repeated user message", { ...lastPage, events: [sent, reply, end] }],
])("refuses to resume an incomplete history with %s", async (_name, page) => {
  const { calls, connection } = historyReader(page);
  await expect(CopilotTextSession.resume(connection, target)).rejects.toThrow(
    "original request outcome not confirmed",
  );
  expect(calls).toEqual(Array(2).fill("sessions.readPersistedEvents"));
});

const nativeMethod = "_farfold/session/native_event";
const unknownSource = {
  type: "future.sdk.event",
  id: "future-event",
  data: { exact: [4, null, { future: "opaque value" }] },
};

function request(id, method, params) {
  return JSON.stringify({ jsonrpc: "2.0", id, method, params });
}

function nativeFrames(wire) {
  return wire.filter((frame) => frame.method === nativeMethod);
}

it("preserves owned official live events and keeps private error and auth data in the worker", async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => child.stdout.end();
  let sessionId;
  let sends = 0;
  let originalUnknown;
  const modelRequests = [];

  const frame = (value) => {
    const text = JSON.stringify({ jsonrpc: "2.0", ...value });
    child.stdout.write(
      `Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`,
    );
  };
  const event = (event, owner = sessionId) =>
    frame({ method: "session.event", params: { sessionId: owner, event } });
  child.stdin = new Writable({
    write(buffer, _encoding, complete) {
      const [, body] = buffer.toString().split("\r\n\r\n");
      const { id, method, params } = JSON.parse(body);
      let result;
      switch (method) {
        case "session.create":
          sessionId = params.sessionId;
          result = { sessionId, nativeSessionId: sessionId, isRemote: false };
          break;
        case "session.model.getCurrent":
          result = { modelId: target.modelId };
          break;
        case "session.tools.getCurrentMetadata":
          result = { tools: [] };
          break;
        case "session.mcp.listConfigured":
          result = { servers: [] };
          break;
        case "session.send": {
          modelRequests.push(method);
          const messageId = `sent-${++sends}`;
          const turnId = `turn-${sends}`;
          result = { messageId };
          event({
            type: "user.message",
            data: {
              clientTurnId: params.clientTurnId,
              messageId,
              turnId,
              content: params.prompt,
            },
          });
          if (sends === 1) {
            event(
              { type: "future.foreign", data: { canary: "foreign-only" } },
              "concurring-session",
            );
            const params = {
              sessionId,
              extra: {
                authorization: "private-header",
                keep: "field on the RPC envelope",
              },
              event: unknownSource,
            };
            originalUnknown = {
              jsonrpc: "2.0",
              method: "session.event",
              params,
            };
            frame(originalUnknown);
            event({
              ...reply,
              data: { ...reply.data, turnId, originatingMessageId: messageId },
            });
          } else {
            event({
              type: "session.error",
              data: {
                turnId,
                originatingMessageId: messageId,
                errorType: "authentication",
                statusCode: 401,
                message: "private-provider-message",
                stack: "private-provider-stack",
                wirePayload: "private-provider-body",
              },
            });
          }
          event({ type: "assistant.turn_end", data: { turnId } });
          event({ type: "session.idle", data: {} });
          break;
        }
        default:
          complete(new Error(`unexpected fixture request ${method}`));
          return;
      }
      frame({ id, result });
      complete();
    },
  });

  const rpc = new CopilotRpc(child);
  const wire = [];
  const waits = new Map();
  async function* input() {
    yield request(1, "initialize", { protocolVersion: 1 });
    yield request(2, "session/new", { cwd: target.directory, mcpServers: [] });
    for (const id of [3, 4]) {
      const sent = new Promise((resolve) => waits.set(id, resolve));
      yield request(id, "session/prompt", {
        sessionId,
        prompt: [{ type: "text", text: `one explicit send ${id}` }],
      });
      await sent;
    }
  }
  try {
    await serveCopilotText(
      input(),
      (frame) => {
        wire.push(frame);
        waits.get(frame.id)?.();
      },
      { target, open: () => CopilotTextSession.open(rpc, target) },
    );
  } finally {
    rpc.close();
  }

  expect(modelRequests).toEqual(["session.send", "session.send"]);
  expect(wire.find((frame) => frame.id === 3)?.result?.stopReason).toBe(
    "end_turn",
  );
  expect(wire.find((frame) => frame.id === 4)?.error?.message).toBe(
    "Copilot SDK selected model service authentication failed",
  );
  const native = nativeFrames(wire);
  expect(native.map((frame) => frame.params.sessionId)).toEqual(
    Array(9).fill(sessionId),
  );
  expect(native.map((frame) => frame.params.event.params.event.type)).toEqual([
    "user.message",
    "future.sdk.event",
    "assistant.message",
    "assistant.turn_end",
    "session.idle",
    "user.message",
    "session.error",
    "assistant.turn_end",
    "session.idle",
  ]);
  expect(native[1].params.event).toEqual({
    ...originalUnknown,
    params: {
      ...originalUnknown.params,
      extra: { keep: "field on the RPC envelope" },
    },
  });
  expect(native[6].params.event.params.event.data).toEqual({
    turnId: "turn-2",
    originatingMessageId: "sent-2",
    errorType: "authentication",
    statusCode: 401,
  });
  const ordinary = wire.filter((frame) => frame.method === "session/update");
  expect(ordinary).toHaveLength(1);
  expect(ordinary[0].params.update.content.text).toEqual("original reply");
  expect(wire.indexOf(native[4])).toBeLessThan(wire.indexOf(ordinary[0]));
  expect(JSON.stringify(wire)).not.toMatch(/foreign-only|private-/);
});

it.each([true, false])(
  "publishes only complete owned persisted source events and still projects exactly the same history (%s)",
  async (complete) => {
    const scoped = {
      ...unknownSource,
      data: { ...unknownSource.data, api_key: "private-stored-token" },
    };
    const reader = historyReader(
      complete
        ? { ...lastPage, events: [scoped, ...lastPage.events] }
        : { ...lastPage, cursorStatus: "expired" },
    );
    const wire = [];
    await serveCopilotText(
      [
        request(1, "initialize", { protocolVersion: 1 }),
        request(2, "session/load", {
          cwd: target.directory,
          sessionId: target.sessionId,
          mcpServers: [],
        }),
      ],
      (frame) => wire.push(frame),
      {
        target,
        read: (original, source) =>
          CopilotTextSession.readHistory(reader.connection, original, source),
      },
    );
    const raw = nativeFrames(wire);
    const ordinary = wire.filter((frame) => frame.method === "session/update");
    if (complete) {
      const expected = [...firstPage.events, unknownSource, ...lastPage.events];
      expect(raw.map((frame) => frame.params.event)).toEqual(expected);
      expect(
        raw.every((frame) => frame.params.sessionId === target.sessionId),
      ).toBe(true);
      expect(wire.indexOf(raw.at(-1))).toBeLessThan(wire.indexOf(ordinary[0]));
      expect(ordinary.map((frame) => frame.params.update.content.text)).toEqual(
        ["original request", "original reply"],
      );
    } else {
      expect(raw).toEqual([]);
      expect(ordinary).toEqual([]);
      expect(wire.at(-1).error.message).toBe(
        "Copilot SDK original history could not be confirmed",
      );
    }
    expect(JSON.stringify(wire)).not.toContain("private-stored-token");
  },
);
