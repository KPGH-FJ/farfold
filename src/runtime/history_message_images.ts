import {
  attachmentMediaAdmission,
  normalizeMessageAttachment,
} from "./message_attachments";
import type { Attachment, ThreadItem, ThreadState } from "./session_types";

const MAX_IMAGES = 64;
const MAX_ENCODED_BYTES = 8 * 1024 * 1024;
const ownerFields = [
  "kind",
  "openToken",
  "connectionId",
  "sessionId",
  "cwd",
  "images",
];

type HistoryImage = { messageId: string; attachment: Attachment };
type UserMessage = Extract<ThreadItem, { kind: "user" }>;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exact(value: Record<string, unknown>, fields: readonly string[]) {
  return (
    Object.keys(value).length === fields.length &&
    fields.every((key) => Object.hasOwn(value, key))
  );
}

export function isHistoryMessageImages(
  value: unknown,
): value is Record<string, unknown> {
  return (
    record(value) &&
    value.kind === "historyMessageImages" &&
    !Object.hasOwn(value, "update")
  );
}

export function prepareHistoryMessageImages(
  state: ThreadState,
  value: Record<string, unknown>,
  token: string,
): HistoryImage[] | undefined {
  if (
    !exact(value, ownerFields) ||
    value.openToken !== token ||
    !state.connectionId ||
    value.connectionId !== state.connectionId ||
    value.sessionId !== state.nativeSessionId ||
    value.cwd !== state.cwd ||
    state.connectionLost ||
    !Array.isArray(value.images) ||
    !value.images.length ||
    value.images.length > MAX_IMAGES
  )
    return;

  const images: HistoryImage[] = [];
  let encodedBytes = 0;
  for (const entry of value.images) {
    if (!record(entry) || !exact(entry, ["messageId", "content"])) return;
    const { messageId, content } = entry;
    if (
      typeof messageId !== "string" ||
      !messageId.trim() ||
      messageId.length > 1024 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(messageId) ||
      !record(content) ||
      !exact(content, ["type", "mimeType", "data"]) ||
      content.type !== "image" ||
      typeof content.mimeType !== "string" ||
      content.mimeType.length > 64 ||
      typeof content.data !== "string"
    )
      return;
    encodedBytes += content.data.length;
    if (encodedBytes > MAX_ENCODED_BYTES) return;
    const attachment = normalizeMessageAttachment(content);
    if (
      !attachment ||
      attachmentMediaAdmission(attachment).status !== "available"
    )
      return;
    images.push({ messageId, attachment });
  }
  return images;
}

/** Supplemental images do not create messages or reinterpret replayed text. */
export function applyHistoryMessageImages(
  state: ThreadState,
  images: readonly HistoryImage[],
): void {
  const messages = new Map<string, UserMessage | null>();
  for (const item of state.items) {
    if (item.kind !== "user" || !item.messageId) continue;
    messages.set(item.messageId, messages.has(item.messageId) ? null : item);
  }
  for (const { messageId, attachment } of images) {
    const message = messages.get(messageId);
    if (!message) continue;
    const alreadyPresent = message.attachments.some(
      (existing) =>
        existing.kind === "image" &&
        existing.data === attachment.data &&
        existing.mimeType?.toLowerCase() === attachment.mimeType?.toLowerCase(),
    );
    if (!alreadyPresent)
      message.attachments = [...message.attachments, attachment];
  }
}
