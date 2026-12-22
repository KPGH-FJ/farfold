import type { ComposerDraft, DraftAttachment } from "./drafts";
import { composerDrafts } from "./drafts";
import { draftPersistence } from "./draft_storage";
import type { PromptBlock, ThreadState } from "./session_types";
import { resourceDraftAttachment, audioDraftAttachment } from "./prompt_blocks";
import { fileBasename, attachmentLocationKey } from "./file_paths";
import { savedFilePath } from "./attachment_labels";
import { hasQueueInput } from "./draft_queue_handoff";
import { pauseQueue, removeQueued } from "./queue";
import { nextItemId } from "./session_projection";
import { STRINGS } from "./strings";

/** Preserve the submitted input as editable user-owned input, not a retry.
 * This conversion never reads a file, calls an Agent, or replaces later typing. */
function restoreParts(blocks: readonly PromptBlock[]) {
  const text: string[] = [];
  const attachments: DraftAttachment[] = [];
  for (const block of blocks) {
    if (block.type === "text") text.push(block.text);
    else if (block.type === "audio")
      attachments.push(audioDraftAttachment(block, { recovered: true }));
    else if (block.type === "image")
      attachments.push({
        id: crypto.randomUUID(),
        kind: "image",
        name: `image.${block.mimeType.split("/")[1] ?? "png"}`,
        data: block.data,
        mimeType: block.mimeType,
        uri: block.uri,
        recovered: true,
      });
    else {
      attachments.push(
        resourceDraftAttachment(block, { recovered: true, keepContent: true }),
      );
    }
  }
  return { text: text.join("\n"), attachments };
}

function appendParts(
  draft: ComposerDraft,
  parts: ComposerDraft,
): ComposerDraft {
  return {
    ...draft,
    text: [draft.text, parts.text].filter(Boolean).join("\n\n"),
    attachments: [...draft.attachments, ...parts.attachments],
  };
}

export function keepPromptAsDraft(
  draft: ComposerDraft,
  blocks: readonly PromptBlock[],
): ComposerDraft {
  return appendParts(draft, restoreParts(blocks));
}

// Sending trims the text. Use that comparison only for the notice. Matching
// values cannot establish ownership after a restart.
function overlaps(draft: ComposerDraft, parts: ComposerDraft) {
  return (
    (!!parts.text && draft.text.trim() === parts.text) ||
    parts.attachments.some((added) =>
      draft.attachments.some(
        (file) =>
          (added.uri &&
            attachmentLocationKey(file.uri) ===
              attachmentLocationKey(added.uri)) ||
          (!added.uri && !file.uri && added.data && file.data === added.data),
      ),
    )
  );
}

// Only the user can decide whether a restored draft and the queued copy
// refer to the same work. Never infer equivalence for file contents, media,
// multiple references at one location or an active in-memory submission.
export type CopySelection = { draft: ComposerDraft; skip: PromptBlock[] };
export type UncertainChoice = boolean | CopySelection;

export function optionalCopies(draft: ComposerDraft, blocks: PromptBlock[]) {
  const choices = new Set<PromptBlock>();
  if (
    draft.sendPending ||
    draft.queueEdit ||
    draft.pendingConversation ||
    hasQueueInput(blocks)
  )
    return choices;
  const text = blocks.filter((block) => block.type === "text");
  if (
    text.length === 1 &&
    Object.keys(text[0]).every((key) => key === "type" || key === "text") &&
    text[0].text &&
    text[0].text === draft.text.trim() &&
    composerDrafts.isRestoredInput(draft)
  )
    choices.add(text[0]);
  // Compare only plain location links. Repeated names or locations cannot
  // be distinguished safely in a review that displays just the file name.
  const files = blocks.filter((b) => b.type !== "text");
  if (files.length !== 1 || files[0].type !== "resource_link") return choices;
  const link = files[0];
  const local = savedFilePath(link.uri);
  if (
    !local ||
    Object.keys(link).some(
      (key) => !["type", "name", "uri", "mimeType"].includes(key),
    ) ||
    !link.name ||
    fileBasename(local) !== link.name
  )
    return choices;
  const location = attachmentLocationKey(link.uri);
  const candidates = draft.attachments.filter(
    (f) => f.name === link.name || attachmentLocationKey(f.uri) === location,
  );
  if (candidates.length !== 1) return choices;
  const file = candidates[0];
  if (
    file.recovered &&
    file.kind === "file" &&
    file.deliveryMode === "location" &&
    file.mimeType === link.mimeType &&
    file.name === link.name &&
    attachmentLocationKey(file.uri) === location &&
    !file.loading &&
    file.content === undefined &&
    file.data === undefined &&
    !file.documentText &&
    !file.audioClassificationFailed &&
    !file.imageClassificationFailed
  )
    choices.add(link);
  return choices;
}

export function removeUncertainInput(
  thread: ThreadState | undefined,
  original: PromptBlock[],
  keep: UncertainChoice,
): void {
  if (
    draftPersistence.snapshot().interactionLocked ||
    !thread ||
    thread.submitting ||
    thread.uncertainPrompt !== original ||
    !thread.queued.includes(original)
  )
    throw new Error(STRINGS.repair.uncertainChanged);
  let selected = original;
  if (typeof keep !== "boolean") {
    const current = composerDrafts.read(`session:${thread.key}`);
    const choices = optionalCopies(current, original);
    if (
      current !== keep.draft ||
      !keep.skip.length ||
      keep.skip.some((block) => !choices.has(block))
    )
      throw new Error(STRINGS.repair.uncertainChanged);
    selected = original.filter((block) => !keep.skip.includes(block));
  }
  let overlap = false;
  if (keep)
    composerDrafts.keepQueuedInput(
      `session:${thread.key}`,
      original,
      (draft) => {
        const parts = restoreParts(selected);
        overlap = overlaps(draft, parts);
        return appendParts(draft, parts);
      },
    );
  removeQueued(thread, original);
  thread.uncertainPrompt = null;
  pauseQueue(thread, thread.connectionOutcomeUnknown ? "uncertain" : "stopped");
  thread.items.push({
    kind: "notice",
    id: nextItemId(),
    time: Date.now(),
    message: !keep
      ? STRINGS.repair.uncertainAbandoned
      : overlap
        ? STRINGS.repair.uncertainOverlap
        : keep === true
          ? STRINGS.repair.uncertainKept
          : STRINGS.repair.uncertainSelected,
  });
}
