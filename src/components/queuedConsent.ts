import { resourceLabel, savedFilePath } from "../runtime/attachment_labels";
import { ATTACHMENT_REVIEW as A } from "../runtime/attachment_review_strings";
import { fileBasename } from "../runtime/file_paths";
import { QUEUED_CONSENT as Q } from "../runtime/queued_consent_strings";
import type { PromptBlock } from "../runtime/session_types";

// Remember object references and primitive fields, including nested file
// provenance. Do not stringify, copy or publish the media and file bodies.
function captureBlocks(blocks: readonly PromptBlock[]) {
  const checks: (() => boolean)[] = [];
  const seen = new Set<object>();
  function remember(value: object) {
    if (seen.has(value)) return;
    seen.add(value);
    const fields = Object.entries(value);
    const length = Array.isArray(value) ? value.length : undefined;
    checks.push(
      () =>
        (!Array.isArray(value) || value.length === length) &&
        Object.keys(value).length === fields.length &&
        fields.every(
          ([key, original]) =>
            Object.hasOwn(value, key) && Reflect.get(value, key) === original,
        ),
    );
    for (const [, field] of fields)
      if (field && typeof field === "object") remember(field);
  }
  remember(blocks);
  return () => checks.every((check) => check());
}

// The normal queue preview expands saved file locations. This disclosure
// deliberately contains only a short message excerpt and safe labels.
const hidden =
  /(?:[a-z][a-z\d+.-]{0,20}:\/\/|(?:data|file|mailto):|(?:[a-z]:)?[\\/]|[a-z\d+_=-]{40,}|[a-z\d+]{4,38}={1,2}|[\p{Bidi_Control}\p{Cc}])/iu;

function attachment(kind: string, name?: string) {
  return name && name !== A.file && !hidden.test(name) && !/[?#%@]/.test(name)
    ? [kind, name].join(" · ")
    : kind;
}
function excerpt(text: string) {
  const line = text
    .slice(0, 320)
    .trim()
    .split(/\s+/gu)
    .map((word) => (hidden.test(word) ? "…" : word))
    .join(" ");
  const short = Array.from(line).slice(0, 160).join("");
  return short === line && text.length <= 320 ? short : short.trimEnd() + "…";
}

const present = (value: unknown) => typeof value === "string" && !!value.trim();

export function queuedConsentMaterial(blocks: readonly PromptBlock[]) {
  if (!Array.isArray(blocks) || !blocks.length) return null;
  const files: string[] = [];
  const lines: string[] = [];
  for (const block of blocks) {
    switch (block?.type) {
      case "text":
        if (typeof block.text !== "string") return null;
        if (block.text.trim()) lines.push(block.text);
        break;
      case "resource":
        if (
          typeof block.resource?.text !== "string" ||
          !present(block.resource.uri) ||
          !present(block.resource.mimeType)
        )
          return null;
        files.push(attachment(Q.fileText, resourceLabel(block)));
        break;
      case "resource_link":
        if (!present(block.uri) || typeof block.name !== "string") return null;
        files.push(attachment(Q.fileLocation, resourceLabel(block)));
        break;
      case "audio":
      case "image": {
        if (
          !present(block.data) ||
          !present(block.mimeType) ||
          (block.uri !== undefined && typeof block.uri !== "string")
        )
          return null;
        const path = savedFilePath(block.uri);
        files.push(
          attachment(
            block.type === "audio" ? Q.audio : A.image,
            path ? fileBasename(path) : undefined,
          ),
        );
        break;
      }
      default:
        return null;
    }
  }
  if (!lines.length && !files.length) return null;
  return {
    files,
    queuedText: excerpt(lines.join(" ")),
    unchanged: captureBlocks(blocks),
  };
}
