import {
  AUDIO_INPUT,
  AudioInputError,
  parseLocalAudio,
  type LocalAudio,
  addAudioBytes,
} from "./audio_input";
import {
  composerDrafts,
  draftPersistence,
  type ComposerDraft,
  type DraftAttachment,
} from "./drafts";
import {
  DraftAttachmentCheckError,
  prepareDraftAttachments,
  validateQueuedAttachments,
} from "./draft_attachments";
import { threads } from "./sessions";
import type { PromptBlock, ThreadState } from "./session_types";
import { ATTACHMENT_REVIEW as S } from "./attachment_review_strings";
import {
  queuedAttachmentNeedsReview,
  pendingQueueAttachmentCount,
  type ReviewedQueueUpdate,
  queuedAttachmentsNeedReview,
} from "./recovered_attachments";
import {
  DocumentInputError,
  type ApprovedDocumentText,
} from "./document_input_types";
import { resourceDocumentText } from "./prompt_blocks";
import {
  fileBasename,
  filePathUri,
  localFileUriPath,
  literalPickerPath,
  ambiguousPickerName,
} from "./file_paths";

export interface AttachmentReviewEntry {
  id: string;
  label: string;
  group: string;
  /** Saved location for display only, not a new file check. */
  savedPath?: string;
  locked?: string;
  onlyQueuedContent?: boolean;
  /** Transient complete retained text/scope for explicit recovery inspection. */
  documentText?: ApprovedDocumentText;
  audio?: LocalAudio | null;
}
export interface AttachmentReview {
  draftKey: string;
  draft: ComposerDraft;
  generation: number;
  thread: ThreadState | null;
  queue: PromptBlock[][];
  queueContents: string[];
  entries: AttachmentReviewEntry[];
}
const draftId = (index: number) => `draft:${index}`;
const queueId = (index: number, block: number) => `queue:${index}:${block}`;
const draftLocked = (draft: ComposerDraft) =>
  draft.sendPending || draft.pendingConversation ? S.protected : undefined;
function queueLocked(
  thread: ThreadState,
  blocks: PromptBlock[],
  index: number,
) {
  if (thread.uncertainPrompt === blocks || (thread.submitting && index === 0))
    return S.protected;
  if (composerDrafts.read(`queue-edit:${thread.key}`).queueEdit)
    return S.editing;
  return undefined;
}
const bidiControl = /\p{Bidi_Control}/u;

function savedFilePath(uri?: string) {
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

function savedLocation(
  path: string | undefined,
  documentText?: ApprovedDocumentText,
  audio?: LocalAudio | null,
) {
  if (documentText && documentText.local?.source.path !== path) return;
  if (audio !== undefined && audio?.file.path !== path) return;
  return path;
}

// History and queue editing can copy either the full URI or its last nonempty
// segment into the name. That segment may even be credentials or query data.
function reviewLabel(name: string, uri?: string) {
  if (bidiControl.test(name)) return S.file;
  if (!uri || (name !== uri && name !== uri.split("/").filter(Boolean).at(-1)))
    return name;
  const path = savedFilePath(uri);
  return path ? fileBasename(path) : S.file;
}

function draftLabel(item: DraftAttachment) {
  const path = savedFilePath(item.uri);
  if (ambiguousPickerName(item)) return { label: path ? item.name : S.file };
  const literal =
    item.kind === "file" && !path ? literalPickerPath(item.uri) : undefined;
  const confirmed =
    literal &&
    !literal.endsWith("/") &&
    !bidiControl.test(literal) &&
    fileBasename(literal) === item.name;
  return {
    label: confirmed ? item.name : reviewLabel(item.name, item.uri),
    savedPath: savedLocation(
      confirmed ? literal : path,
      item.documentText,
      item.kind === "audio" ? (item.localAudio ?? null) : undefined,
    ),
  };
}

function blockLabel(
  block: PromptBlock,
  path?: string,
  audio?: LocalAudio | null,
) {
  if (block.type === "image") return S.image;
  if (block.type === "audio") return audio?.file.name ?? AUDIO_INPUT.title;
  if (block.type === "resource_link") return reviewLabel(block.name, block.uri);
  if (block.type === "resource") return path ? fileBasename(path) : S.file;
  return "";
}

function safeAudio(value: unknown, uri?: string) {
  try {
    const audio = parseLocalAudio(value);
    // AudioInputDetails also displays the filename from this parsed copy.
    if (audio) audio.file.name = reviewLabel(audio.file.name, uri);
    return audio;
  } catch {
    return null;
  }
}

/** The compact composer only needs a count while typing, not copies of saved documents. */
export function attachmentReviewCount(
  draft: ComposerDraft,
  thread: ThreadState | null,
) {
  return (
    draft.attachments.reduce((sum, item) => sum + Number(!!item.recovered), 0) +
    (thread?.queued.reduce(
      (sum, blocks) => sum + pendingQueueAttachmentCount(blocks),
      0,
    ) ?? 0)
  );
}

export function attachmentReviewEntries(
  draft: ComposerDraft,
  thread: ThreadState | null,
): AttachmentReviewEntry[] {
  const entries: AttachmentReviewEntry[] = draft.attachments.flatMap(
    (item, index) =>
      item.recovered
        ? [
            {
              id: draftId(index),
              ...draftLabel(item),
              group: S.draft,
              ...(item.kind === "audio"
                ? { audio: safeAudio(item.localAudio, item.uri) }
                : {}),
              locked: draftLocked(draft),
              ...(item.documentText !== undefined
                ? { documentText: structuredClone(item.documentText) }
                : {}),
            },
          ]
        : [],
  );
  thread?.queued.forEach((blocks, index) => {
    if (!thread || !queuedAttachmentsNeedReview(blocks)) return;
    const onlyContent =
      blocks.filter((block) => block.type !== "text" || block.text.trim())
        .length === 1;
    blocks.forEach((block, blockIndex) => {
      if (
        block.type !== "text" &&
        queuedAttachmentNeedsReview(blocks, blockIndex)
      ) {
        const documentText =
          block.type === "resource" ? resourceDocumentText(block) : undefined;
        const path = savedFilePath(
          block.type === "resource" ? block.resource.uri : block.uri,
        );
        const audio =
          block.type === "audio"
            ? safeAudio(block.localAudio, block.uri)
            : undefined;
        entries.push({
          id: queueId(index, blockIndex),
          label: blockLabel(block, path, audio),
          group: S.queue(index),
          savedPath: savedLocation(path, documentText, audio),
          onlyQueuedContent: onlyContent,
          ...(audio !== undefined ? { audio } : {}),
          locked: queueLocked(thread, blocks, index),
          ...(documentText !== undefined
            ? { documentText: structuredClone(documentText) }
            : {}),
        });
      }
    });
  });
  return entries;
}

export function captureAttachmentReview(
  draftKey: string,
  thread: ThreadState | null,
): AttachmentReview {
  const draft = composerDrafts.read(draftKey);
  const queue = [...(thread?.queued ?? [])];
  return {
    draftKey,
    draft,
    generation: composerDrafts.generation(draftKey),
    thread,
    queue,
    queueContents: queue.map((blocks) => JSON.stringify(blocks)),
    entries: attachmentReviewEntries(draft, thread),
  };
}

function assertCurrent(review: AttachmentReview) {
  if (
    draftPersistence.snapshot().interactionLocked ||
    composerDrafts.read(review.draftKey) !== review.draft ||
    composerDrafts.generation(review.draftKey) !== review.generation
  )
    throw new Error(S.changed);
  const state = review.thread;
  if (
    state &&
    (threads.thread(state.key) !== state ||
      state.queued.length !== review.queue.length ||
      review.queue.some(
        (blocks, index) =>
          state.queued[index] !== blocks ||
          JSON.stringify(blocks) !== review.queueContents[index],
      ))
  )
    throw new Error(S.changed);
  for (const entry of review.entries) {
    if (entry.locked) continue;
    const [kind, index] = entry.id.split(":");
    if (
      kind === "draft"
        ? draftLocked(review.draft)
        : !state ||
          queueLocked(state, review.queue[Number(index)], Number(index))
    )
      throw new Error(S.changed);
  }
}

function sameSavedImageBytes(
  saved: string,
  checked: string | undefined,
): boolean {
  if (saved === checked) return true;
  // The freshly validated image already bounds both encoded lengths. Allow
  // legacy Base64 padding bits, with the same input alphabet as image review.
  if (
    !checked ||
    saved.length !== checked.length ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(saved)
  )
    return false;
  try {
    return atob(saved) === atob(checked);
  } catch {
    return false;
  }
}

function savedImageChanged(
  original: { uri?: string; data?: string },
  checked: { data?: string },
) {
  return (
    original.uri &&
    original.data &&
    !sameSavedImageBytes(original.data, checked.data)
  );
}

function reviewFailure(entry: AttachmentReviewEntry, error: unknown): Error {
  if (
    error instanceof DocumentInputError ||
    error instanceof AudioInputError ||
    (error instanceof DraftAttachmentCheckError && error.code !== "unreadable")
  )
    return error;
  return new Error(S.unreadable(entry.label));
}

/** Validate independent copies first. Apply only to the exact still-owned input,
 * synchronously, after every check succeeds; never invoke send/continueQueue. */
export async function confirmAttachmentReview(
  review: AttachmentReview,
  selected: ReadonlySet<string>,
  embed: boolean,
  isCurrent: () => boolean,
  onFailedEntry?: (entry: AttachmentReviewEntry) => void,
): Promise<boolean> {
  if (!isCurrent()) return false;
  assertCurrent(review);
  // Report the exact row separately. The caller still receives the original
  // typed error, and a stale check can never identify a replacement row.
  const fail = (entry: AttachmentReviewEntry, error: Error): never => {
    assertCurrent(review);
    onFailedEntry?.(entry);
    throw error;
  };
  const editable = new Map(
    review.entries
      .filter((item) => !item.locked && selected.has(item.id))
      .map((item) => [item.id, item]),
  );
  if (!editable.size) return false;
  const attachments: DraftAttachment[] = [];
  for (const [index, attachment] of review.draft.attachments.entries()) {
    const entry = editable.get(draftId(index));
    if (!entry) {
      attachments.push(attachment);
      continue;
    }
    let checked: DraftAttachment;
    try {
      [checked] = await prepareDraftAttachments([attachment], embed, {
        reparseDocuments: true,
      });
    } catch (error) {
      if (!isCurrent()) return false;
      return fail(entry, reviewFailure(entry, error));
    }
    if (!isCurrent()) return false;
    if (attachment.kind === "image" && savedImageChanged(attachment, checked))
      return fail(entry, new Error(S.imageChanged));
    attachments.push({ ...checked, recovered: false });
  }
  const checkedDraft = review.draft.attachments.some((_, i) =>
    editable.has(draftId(i)),
  );
  if (checkedDraft)
    attachments.reduce(
      (total, item) =>
        addAudioBytes(
          total,
          item.kind === "audio" ? (item.localAudio?.file.size ?? 0) : 0,
        ),
      0,
    );
  const updates: ReviewedQueueUpdate[] = [];
  for (const [index, blocks] of review.queue.entries()) {
    if (!blocks.some((_, i) => editable.has(queueId(index, i)))) continue;
    const replacement: PromptBlock[] = [];
    const pending: number[] = [];
    for (const [blockIndex, block] of blocks.entries()) {
      const entry = editable.get(queueId(index, blockIndex));
      if (!entry) {
        if (queuedAttachmentNeedsReview(blocks, blockIndex))
          pending.push(blockIndex);
        replacement.push(block);
        continue;
      }
      const checked = structuredClone(block);
      try {
        await validateQueuedAttachments([checked], { reparseDocuments: true });
      } catch (error) {
        if (!isCurrent()) return false;
        return fail(entry, reviewFailure(entry, error));
      }
      if (!isCurrent()) return false;
      if (
        block.type === "image" &&
        checked.type === "image" &&
        savedImageChanged(block, checked)
      )
        return fail(entry, new Error(S.imageChanged));
      replacement.push(checked);
    }
    replacement.reduce(
      (total, block) =>
        addAudioBytes(
          total,
          block.type === "audio" ? (block.localAudio?.file.size ?? 0) : 0,
        ),
      0,
    );
    updates.push({ index, original: blocks, replacement, pending });
  }
  if (!isCurrent()) return false;
  assertCurrent(review);
  const state = review.thread;
  if (state && updates.length)
    threads.applyReviewedQueueAttachments(state, updates);
  if (checkedDraft)
    composerDrafts.update(review.draftKey, (current) => {
      if (current !== review.draft) throw new Error(S.changed);
      return { ...current, attachments };
    });
  return true;
}

/** An explicit, single attachment action. Removing the sole content of a
 * queued message belongs to its separate whole-message action in the composer. */
export function removeReviewedAttachment(
  review: AttachmentReview,
  id: string,
  isCurrent: () => boolean,
): boolean {
  if (!isCurrent()) return false;
  assertCurrent(review);
  const entry = review.entries.find((candidate) => candidate.id === id);
  if (!entry || entry.locked || entry.onlyQueuedContent) return false;
  const [kind, position, blockPosition] = id.split(":");
  const index = Number(position);
  if (kind === "draft") {
    composerDrafts.update(review.draftKey, (draft) => ({
      ...draft,
      attachments: draft.attachments.filter((_, i) => i !== index),
    }));
    return true;
  }
  if (!review.thread) return false;
  const blocks = review.queue[index];
  const replacement: PromptBlock[] = [];
  const pending: number[] = [];
  blocks.forEach((block, i) => {
    if (i === Number(blockPosition)) return;
    if (queuedAttachmentNeedsReview(blocks, i))
      pending.push(replacement.length);
    replacement.push(block);
  });
  threads.applyReviewedQueueAttachments(review.thread, [
    { index, original: blocks, replacement, pending },
  ]);
  return true;
}
