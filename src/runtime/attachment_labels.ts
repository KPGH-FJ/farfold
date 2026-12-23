import { ATTACHMENT_REVIEW as S } from "./attachment_review_strings";
import { fileBasename, filePathUri, localFileUriPath } from "./file_paths";
import type { PromptBlock } from "./session_types";

const bidiControl = /\p{Bidi_Control}/u;

export function savedFilePath(uri?: string) {
  if (!uri) return;
  const path = localFileUriPath(uri);
  // URL parsing can silently rewrite relative names, separators and dot segments.
  // A UNC share called localhost also loses its host during URL parsing.
  // Show only an unambiguous path in the form saved by the file picker.
  if (
    !path ||
    path.endsWith("/") ||
    bidiControl.test(path) ||
    filePathUri(path) !== uri
  )
    return;
  return path;
}

// History and queue editing can copy either the full URI or its last nonempty
// segment into the name. That segment may even be credentials or query data.
export function reviewLabel(name: string, uri?: string) {
  if (bidiControl.test(name)) return S.file;
  if (!uri || (name !== uri && name !== uri.split("/").filter(Boolean).at(-1)))
    return name;
  const path = savedFilePath(uri);
  return path ? fileBasename(path) : S.file;
}

/** Only show the original spelling of a local location. Older drafts may
 * contain unescaped Unicode characters instead of the picker encoding. */
export function visibleAttachmentUri(uri?: string) {
  if (!uri) return;
  if (bidiControl.test(uri) || /[\uD800-\uDFFF]/u.test(uri)) return;
  const canonical = uri.replace(/[^\x00-\x7f]+/gu, (text) =>
    encodeURIComponent(text),
  );
  return savedFilePath(canonical) ? uri : undefined;
}

// A link label may be a saved alias. Only describe a location when the
// original picker spelling and the stored file name agree.
export function savedLinkPath(name: string, uri?: string) {
  const path = savedFilePath(uri);
  return path && fileBasename(path) === name ? path : undefined;
}

export function resourceLabel(
  block: Extract<PromptBlock, { type: "resource" | "resource_link" }>,
) {
  if (block.type === "resource_link") return reviewLabel(block.name, block.uri);
  const path = savedFilePath(block.resource.uri);
  return path ? fileBasename(path) : S.file;
}
