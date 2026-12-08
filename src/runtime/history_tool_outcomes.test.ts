import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
import { SessionOpenReplay } from "./session_open_replay";

const owner = {
  openToken: "open",
  connectionId: "connection",
  sessionId: "session",
  cwd: "/owned",
};

function newReplay() {
  return new SessionOpenReplay(
    { agentId: "fixture", cwd: owner.cwd, nativeSessionId: owner.sessionId },
    undefined,
    undefined,
    owner.openToken,
  );
}

function start(replay = newReplay()) {
  replay.push({ kind: "sessionOpening", ...owner });
  replay.push({
    sessionId: owner.sessionId,
    update: {
      sessionUpdate: "user_message_chunk",
      content: { type: "text", text: "Original message" },
    },
  });
  return replay;
}

function tool(toolCallId: string, status: string, update = "tool_call") {
  return {
    sessionId: owner.sessionId,
    update: {
      sessionUpdate: update,
      toolCallId,
      kind: "execute",
      status,
      rawOutput: { original: "opaque receipt" },
    },
  };
}

function supplement(outcomes: Array<{ toolCallId: string; outcome: string }>) {
  return { kind: "historyToolOutcomes", ...owner, outcomes };
}

function mark(replay: SessionOpenReplay) {
  replay.receiveMarker({
    kind: "session_history_complete",
    openToken: owner.openToken,
  });
}

function calls(replay: SessionOpenReplay) {
  mark(replay);
  return replay
    .accept(
      {
        cwd: owner.cwd,
        nativeSessionId: owner.sessionId,
        connectionId: owner.connectionId,
        resumed: true,
        configOptions: [],
        warnings: [],
      },
      null,
    )
    .items.flatMap((item) => (item.kind === "tool" ? [item.call] : []));
}

it("enriches the exact failed or cancelled step and preserves raw status and output", () => {
  const replay = start();
  replay.push(tool("interrupted", "failed"));
  replay.push(
    supplement([
      { toolCallId: "interrupted", outcome: "interrupted" },
      { toolCallId: "rejected", outcome: "user-rejected" },
      { toolCallId: "missing", outcome: "user-rejected" },
      { toolCallId: "done", outcome: "user-rejected" },
      { toolCallId: "live", outcome: "interrupted" },
    ]),
  );
  replay.push(tool("rejected", "cancelled"));
  replay.push(tool("done", "completed"));
  replay.push(tool("live", "in_progress"));

  const [interrupted, rejected, done, live] = calls(replay);
  expect(interrupted).toMatchObject({
    toolCallId: "interrupted",
    status: "failed",
    rawOutput: { original: "opaque receipt" },
    historyOutcome: "interrupted",
  });
  expect(rejected).toMatchObject({
    toolCallId: "rejected",
    status: "cancelled",
    historyOutcome: "user-rejected",
  });
  expect(done).not.toHaveProperty("historyOutcome");
  expect(live).not.toHaveProperty("historyOutcome");
});

it.each(["openToken", "connectionId", "sessionId", "cwd"] as const)(
  "ignores outcomes for a different %s",
  (field) => {
    const replay = start();
    replay.push(tool("target", "failed"));
    replay.push({
      ...supplement([{ toolCallId: "target", outcome: "interrupted" }]),
      [field]: "foreign",
    });
    expect(calls(replay)[0]).not.toHaveProperty("historyOutcome");
  },
);

it("does not accept duplicate or unrecognized results from a supplement batch", () => {
  const replay = start();
  replay.push(tool("target", "failed"));
  replay.push(
    supplement([
      { toolCallId: "target", outcome: "interrupted" },
      { toolCallId: "target", outcome: "user-rejected" },
    ]),
  );
  replay.push(
    supplement([{ toolCallId: "target", outcome: "permission-denied" }]),
  );
  expect(calls(replay)[0]).not.toHaveProperty("historyOutcome");
});

it("keeps pre-header, following and repeated history disclosures out of the live view", () => {
  const outcome = supplement([
    { toolCallId: "target", outcome: "interrupted" },
  ]);
  const replay = newReplay();
  replay.push(outcome);
  start(replay);
  replay.push(tool("target", "failed"));
  mark(replay);
  replay.push(outcome);
  expect(calls(replay)[0]).not.toHaveProperty("historyOutcome");
});

it("keeps a verified outcome across sparse metadata updates", () => {
  const replay = start();
  replay.push(tool("target", "failed"));
  replay.push(supplement([{ toolCallId: "target", outcome: "user-rejected" }]));
  mark(replay);
  replay.push({
    sessionId: owner.sessionId,
    update: {
      sessionUpdate: "tool_call_update",
      toolCallId: "target",
      status: null,
      title: "Later metadata",
    },
  });
  expect(calls(replay)[0]).toMatchObject({
    title: "Later metadata",
    status: "failed",
    historyOutcome: "user-rejected",
  });
});

it("lets the next exact raw status transition retire an old display outcome", () => {
  const replay = start();
  replay.push(tool("target", "failed"));
  replay.push(supplement([{ toolCallId: "target", outcome: "user-rejected" }]));
  mark(replay);
  replay.push(tool("target", "completed", "tool_call_update"));
  const [call] = calls(replay);
  expect(call.status).toBe("completed");
  expect(call).not.toHaveProperty("historyOutcome");
});
