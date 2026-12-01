import { expect, it } from "vitest";
import { CopilotTextSession } from "../src-tauri/src/acp_client/copilot_sdk/text_worker.mjs";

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
