// Only the official local history API. This worker is evaluated in the
// app's read-only, offline process and never starts a Qoder runtime.
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const MAX_TARGETS = 4096;
const MAX_REQUEST_CHARS = 750000;
const MAX_TIMESTAMP_MS = 8640000000000000;
const MAX_IMAGES = 64;
const MAX_ENCODED_BYTES = 8 * 1024 * 1024;
const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isUuid = (value) =>
  typeof value === "string" && value.length === 36 && UUID.test(value);
const isToolId = (value) =>
  typeof value === "string" &&
  /^[a-z0-9][a-z0-9_.:-]{0,127}$/i.test(value) &&
  !/[\r\n]/.test(value);
const validIds = (values, valid) =>
  Array.isArray(values) &&
  values.length <= MAX_TARGETS &&
  values.every(valid) &&
  new Set(values).size === values.length;

const timestampMs = (value) => {
  if (typeof value !== "string") return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value
    ? time
    : NaN;
};

async function request() {
  const input = createInterface({ input: process.stdin, terminal: false });
  try {
    for await (const line of input) {
      if (line.length > MAX_REQUEST_CHARS) break;
      const value = JSON.parse(line);
      if (
        !isUuid(value.sessionId) ||
        typeof value.cwd !== "string" ||
        !value.cwd.startsWith("/")
      )
        break;
      if (Object.hasOwn(value, "notBeforeMs")) {
        if (
          Object.keys(value).length !== 4 ||
          !isToolId(value.toolId) ||
          !Number.isSafeInteger(value.notBeforeMs) ||
          value.notBeforeMs <= 0 ||
          value.notBeforeMs > MAX_TIMESTAMP_MS
        )
          break;
        return value;
      }
      if (
        !validIds(value.messageIds, isUuid) ||
        !validIds(value.toolIds, isToolId) ||
        (!value.messageIds.length && !value.toolIds.length)
      )
        break;
      return value;
    }
  } finally {
    input.close();
    process.stdin.pause();
  }
  throw new Error();
}

function startedCancellation(row) {
  const execution = row.tool_use_result;
  return (
    execution?.kind === "cancelled" &&
    execution.processStarted === true &&
    execution.timedOut === false
  );
}

function ownedMainMessage(row, sessionId, role) {
  return (
    row?.type === role &&
    row.message?.role === role &&
    isUuid(row.uuid) &&
    row.session_id === sessionId &&
    row.parent_tool_use_id === null &&
    row.parent_agent_id === null
  );
}

function interruptionProof(messages, { sessionId, toolId, notBeforeMs }) {
  let invocation;
  let result;
  for (const row of messages) {
    const parts = Array.isArray(row.message?.content)
      ? row.message.content
      : [];
    for (const part of parts) {
      if (part?.type === "tool_use" && part.id === toolId) {
        if (invocation || !ownedMainMessage(row, sessionId, "assistant"))
          return null;
        invocation = row;
      }
      if (part?.type === "tool_result" && part.tool_use_id === toolId) {
        if (
          result ||
          !ownedMainMessage(row, sessionId, "user") ||
          part.is_error !== true ||
          parts.filter((p) => p?.type === "tool_result").length !== 1 ||
          !startedCancellation(row)
        )
          return null;
        result = row;
      }
    }
    const metadata = row.tool_result_meta;
    if (
      Array.isArray(metadata) &&
      metadata.some((item) => item?.id === toolId)
    ) {
      if (
        row !== result ||
        metadata.length !== 1 ||
        !["cancelled", "interrupted"].includes(metadata[0].non_execution_kind)
      )
        return null;
    } else if (row === result) {
      return null;
    }
  }
  if (!invocation || !result || invocation.uuid === result.uuid) return null;
  const startedAt = timestampMs(invocation.timestamp);
  const occurredAtMs = timestampMs(result.timestamp);
  // A same-ID result from before this cancel cannot settle the live tool.
  return startedAt <= notBeforeMs && occurredAtMs >= notBeforeMs
    ? { messageId: result.uuid, occurredAtMs }
    : null;
}

function imagesFrom(messages, sessionId, requested) {
  const images = [];
  const seen = new Set();
  let total = 0;
  for (const row of messages) {
    if (row.type !== "user" || !requested.has(row.uuid)) continue;
    if (seen.has(row.uuid) || row.session_id !== sessionId) throw new Error();
    seen.add(row.uuid);
    if (row.message?.role !== "user" || !Array.isArray(row.message.content))
      continue;
    for (const part of row.message.content) {
      if (part?.type !== "image" || part.source?.type !== "base64") continue;
      const { media_type: mimeType, data } = part.source;
      if (
        !IMAGE_TYPES.has(mimeType) ||
        typeof data !== "string" ||
        !data.length
      )
        continue;
      total += data.length;
      if (images.length >= MAX_IMAGES || total > MAX_ENCODED_BYTES)
        throw new Error();
      images.push({
        messageId: row.uuid,
        content: { type: "image", mimeType, data },
      });
    }
  }
  return images;
}

function toolOutcomesFrom(messages, sessionId, requested) {
  if (!requested.size) return [];
  const results = new Set();
  const metadata = new Set();
  const ambiguous = new Set();
  const outcomes = new Map();
  for (const row of messages) {
    if (row.type !== "user" || row.message?.role !== "user") continue;
    const failedInRow = new Set();
    let resultCount = 0;
    for (const part of Array.isArray(row.message.content)
      ? row.message.content
      : []) {
      if (part?.type !== "tool_result") continue;
      resultCount += 1;
      const id = part.tool_use_id;
      if (!requested.has(id)) continue;
      if (results.has(id) || row.session_id !== sessionId) ambiguous.add(id);
      results.add(id);
      if (part.is_error === true) failedInRow.add(id);
    }
    for (const item of Array.isArray(row.tool_result_meta)
      ? row.tool_result_meta
      : []) {
      const id = item?.id;
      if (!requested.has(id)) continue;
      if (metadata.has(id) || !failedInRow.has(id)) ambiguous.add(id);
      metadata.add(id);
      const outcome = item.non_execution_kind;
      if (outcome === "interrupted" || outcome === "user-rejected")
        outcomes.set(id, outcome);
      // The SDK puts execution details on the message, not the result part.
      // They can prove a cancellation only when exactly one result owns them.
      if (
        outcome === "cancelled" &&
        resultCount === 1 &&
        startedCancellation(row)
      )
        outcomes.set(id, "interrupted");
    }
  }
  return Array.from(outcomes)
    .filter(([id]) => !ambiguous.has(id))
    .map(([toolCallId, outcome]) => ({ toolCallId, outcome }));
}

try {
  const input = await request();
  const { sessionId, cwd } = input;
  const { getSessionInfo, getSessionMessages } = await import(
    pathToFileURL(process.argv[1]).href
  );
  const owner = { dir: cwd, includeWorktrees: false };
  const info = await getSessionInfo(sessionId, owner);
  if (info?.sessionId !== sessionId || info.cwd !== cwd) throw new Error();
  const messages = await getSessionMessages(sessionId, {
    ...owner,
    view: "historical",
  });
  const output = Object.hasOwn(input, "notBeforeMs")
    ? {
        sessionId,
        cwd,
        toolId: input.toolId,
        proof: interruptionProof(messages, input),
      }
    : {
        sessionId,
        cwd,
        images: imagesFrom(messages, sessionId, new Set(input.messageIds)),
        toolOutcomes: toolOutcomesFrom(
          messages,
          sessionId,
          new Set(input.toolIds),
        ),
      };
  process.stdout.write(`${JSON.stringify(output)}\n`);
} catch {
  process.exitCode = 1;
}
