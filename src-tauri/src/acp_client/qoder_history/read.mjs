// Only the official local history API. This worker is evaluated in the
// app's read-only, offline process and never starts a Qoder runtime.
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const MAX_MESSAGES = 4096;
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

async function request() {
  const input = createInterface({ input: process.stdin, terminal: false });
  try {
    for await (const line of input) {
      if (line.length > 170000) break;
      const value = JSON.parse(line);
      if (
        !isUuid(value.sessionId) ||
        typeof value.cwd !== "string" ||
        !value.cwd.startsWith("/") ||
        !Array.isArray(value.messageIds) ||
        !value.messageIds.length ||
        value.messageIds.length > MAX_MESSAGES ||
        !value.messageIds.every(isUuid) ||
        new Set(value.messageIds).size !== value.messageIds.length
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

try {
  const { sessionId, cwd, messageIds } = await request();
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
  const images = imagesFrom(messages, sessionId, new Set(messageIds));
  process.stdout.write(`${JSON.stringify({ sessionId, cwd, images })}\n`);
} catch {
  process.exitCode = 1;
}
