import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const worker = readFileSync(new URL("./read.mjs", import.meta.url), "utf8");
const sessionId = "00000000-0000-0000-0000-000000000001";
const imageId = "00000000-0000-0000-0000-000000000002";
const invocationId = "00000000-0000-0000-0000-000000000003";
const resultId = "00000000-0000-0000-0000-000000000004";
const cwd = "/fixture";
const request = {
  sessionId,
  cwd,
  messageIds: [],
  toolIds: ["call_a", "call_d"],
};

function tools(id, outcome, isError = true) {
  return user(
    [
      {
        type: "tool_result",
        tool_use_id: id,
        is_error: isError,
        content: "omitted raw tool content",
      },
    ],
    {
      tool_result_meta: [
        { id, non_execution_kind: outcome, user_feedback: "omitted feedback" },
      ],
    },
  );
}

function user(content, extras = {}) {
  return {
    type: "user",
    session_id: sessionId,
    message: { role: "user", content },
    ...extras,
  };
}

function run(t, messages, input = request) {
  const tmp = mkdtempSync(join(tmpdir(), "farfold-qoder-worker-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const fixture = join(tmp, "fixture.mjs");
  writeFileSync(
    fixture,
    `
    export function getSessionInfo(id, options) {
      if (options.includeWorktrees !== false) throw Error();
      return { sessionId: ${JSON.stringify(sessionId)}, cwd: ${JSON.stringify(cwd)} };
    }
    export function getSessionMessages(id, options) {
      if (id !== ${JSON.stringify(sessionId)} || options.dir !== ${JSON.stringify(cwd)} ||
          options.includeWorktrees !== false || options.view !== "historical") throw Error();
      return ${JSON.stringify(messages)};
    }
  `,
  );
  return spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", worker, "--", fixture],
    { encoding: "utf8", input: JSON.stringify(input) + "\n", timeout: 8000 },
  );
}

test("returns only requested tools and requested images from the exact history", (t) => {
  const png = { type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" };
  const result = run(
    t,
    [
      user(
        [
          {
            type: "image",
            source: {
              type: "base64",
              media_type: png.mimeType,
              data: png.data,
            },
          },
        ],
        { uuid: imageId },
      ),
      tools("call_a", "interrupted"),
      tools("call_d", "user-rejected"),
      tools("call_other", "interrupted"),
    ],
    { ...request, messageIds: [imageId] },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    sessionId,
    cwd,
    images: [{ messageId: imageId, content: png }],
    toolOutcomes: [
      { toolCallId: "call_a", outcome: "interrupted" },
      { toolCallId: "call_d", outcome: "user-rejected" },
    ],
  });
});

test("omits tool outcomes with unknown type, ambiguous IDs, foreign owner, or no matching failed result", (t) => {
  const good = tools("call_a", "interrupted");
  const duplicate = tools("call_d", "user-rejected");
  const result = run(
    t,
    [
      duplicate,
      duplicate,
      tools("call_unknown", "cancelled"),
      tools("call_success", "interrupted", false),
      { ...tools("call_foreign", "interrupted"), session_id: "foreign" },
      user([], {
        tool_result_meta: [
          { id: "call_orphan", non_execution_kind: "interrupted" },
        ],
      }),
      good,
    ],
    {
      ...request,
      toolIds: [
        ...request.toolIds,
        "call_unknown",
        "call_success",
        "call_foreign",
        "call_orphan",
      ],
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).toolOutcomes, [
    { toolCallId: "call_a", outcome: "interrupted" },
  ]);
});

test("returns no data when explicit working directory or target IDs disagree", (t) => {
  for (const input of [
    { ...request, cwd: "/other" },
    { ...request, toolIds: ["call_a", "call_a"] },
    { ...request, toolIds: ["call_a\n"] },
  ]) {
    const result = run(t, [tools("call_a", "interrupted")], input);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
  }
});

test("confirms a cancelled tool only when its own started execution is proven", (t) => {
  const executed = { kind: "cancelled", timedOut: false, processStarted: true };
  const cancelled = (id, details) => ({
    ...tools(id, "cancelled"),
    tool_use_result: details,
  });
  const ambiguous = cancelled("call_many", executed);
  ambiguous.message.content.push({
    type: "tool_result",
    tool_use_id: "call_not_requested",
    is_error: true,
  });
  const result = run(
    t,
    [
      cancelled("call_a", executed),
      cancelled("call_unstarted", { ...executed, processStarted: false }),
      cancelled("call_waiting", { kind: "cancelled", timedOut: false }),
      cancelled("call_timeout", { ...executed, timedOut: true }),
      cancelled("call_conflict", { ...executed, kind: "failure" }),
      ambiguous,
    ],
    {
      ...request,
      toolIds: [
        "call_a",
        "call_unstarted",
        "call_waiting",
        "call_timeout",
        "call_conflict",
        "call_many",
      ],
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).toolOutcomes, [
    { toolCallId: "call_a", outcome: "interrupted" },
  ]);
});

const execution = { kind: "cancelled", processStarted: true, timedOut: false };
const cancelTime = "2026-12-03T02:37:24.354Z";
const resultTime = "2026-12-03T02:37:24.911Z";
const liveRequest = {
  sessionId,
  cwd,
  toolId: "call_a",
  notBeforeMs: Date.parse(cancelTime),
};
const topLevel = { parent_agent_id: null, parent_tool_use_id: null };

function liveInvocation() {
  return {
    type: "assistant",
    session_id: sessionId,
    uuid: invocationId,
    ...topLevel,
    timestamp: "2026-12-03T02:37:04.002Z",
    message: {
      role: "assistant",
      content: [{ type: "tool_use", id: "call_a", input: { private: "raw" } }],
    },
  };
}

function liveResult(outcome = "cancelled", details = execution) {
  return {
    ...tools("call_a", outcome),
    uuid: resultId,
    timestamp: resultTime,
    tool_use_result: details,
    ...topLevel,
  };
}

function readLive(t, messages, input = liveRequest) {
  const result = run(t, messages, input);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("returns a bounded interruption proof for a single recent started tool", (t) => {
  const expected = {
    sessionId,
    cwd,
    toolId: liveRequest.toolId,
    proof: { messageId: resultId, occurredAtMs: Date.parse(resultTime) },
  };
  assert.deepEqual(readLive(t, [liveInvocation(), liveResult()]), expected);
  assert.deepEqual(
    readLive(t, [liveInvocation(), liveResult("interrupted")]),
    expected,
  );
  assert.deepEqual(
    readLive(t, [liveInvocation(), liveResult()], {
      ...liveRequest,
      notBeforeMs: Date.parse(resultTime),
    }),
    expected,
  );
});

test("rejects stale, ambiguous, nested, and unproven live interruptions", (t) => {
  const invoked = liveInvocation();
  const proof = liveResult();
  const extraResult = liveResult();
  extraResult.message.content.push({
    type: "tool_result",
    tool_use_id: "call_other",
    is_error: true,
  });
  for (const messages of [
    [],
    [proof],
    [invoked, proof, invoked],
    [invoked, proof, { ...proof, timestamp: invoked.timestamp }],
    [invoked, proof, { ...proof, message: { role: "other" } }],
    [invoked, { ...proof, uuid: invocationId }],
    [invoked, { ...proof, session_id: "foreign" }],
    [invoked, { ...proof, timestamp: "2026-12-03T02:37:24.353Z" }],
    [invoked, { ...proof, timestamp: Date.parse(resultTime) }],
    [invoked, { ...proof, parent_agent_id: "child" }],
    [invoked, { ...proof, parent_tool_use_id: "call_parent" }],
    [invoked, { ...proof, parent_tool_use_id: undefined }],
    [invoked, { ...proof, tool_result_meta: [] }],
    [invoked, liveResult("user-rejected")],
    [invoked, { ...liveResult("interrupted"), tool_use_result: undefined }],
    [invoked, liveResult("interrupted", { kind: "interrupted" })],
    [invoked, liveResult("cancelled", { ...execution, processStarted: false })],
    [invoked, liveResult("cancelled", { ...execution, timedOut: true })],
    [invoked, extraResult],
    [{ ...invoked, timestamp: resultTime }, proof],
    [
      invoked,
      { ...proof, message: tools("call_a", "cancelled", false).message },
    ],
  ]) {
    assert.equal(readLive(t, messages).proof, null);
  }
});

test("rejects an invalid time or a mixed live and historical request", (t) => {
  for (const input of [
    { ...liveRequest, notBeforeMs: 0 },
    { ...liveRequest, notBeforeMs: Number.MAX_SAFE_INTEGER },
    { ...liveRequest, notBeforeMs: "1796265444354" },
    { ...liveRequest, toolId: "" },
    { ...liveRequest, cwd: "/other" },
    { ...liveRequest, messageIds: [imageId] },
  ]) {
    const result = run(t, [liveInvocation(), liveResult()], input);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
  }
});
