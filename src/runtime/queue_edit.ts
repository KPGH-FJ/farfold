import {
  composerDrafts,
  type ComposerDraft,
  type DraftAttachment,
} from "./drafts";
import type { PromptBlock } from "./session_types";
import { queuedAttachmentNeedsReview } from "./recovered_attachments";
import { resourceDraftAttachment, audioDraftAttachment } from "./prompt_blocks";

const liveTargets = new WeakMap<
  NonNullable<ComposerDraft["queueEdit"]>,
  PromptBlock[]
>();

export function queueEditorKey(threadKey: string) {
  return `queue-edit:${threadKey}`;
}
export function startQueueEditor(
  threadKey: string,
  index: number,
  blocks: PromptBlock[],
) {
  const attachments: DraftAttachment[] = [];
  const text: string[] = [];
  for (const [blockIndex, block] of blocks.entries()) {
    if (block.type === "text") text.push(block.text);
    else if (block.type === "audio")
      attachments.push(
        audioDraftAttachment(block, {
          recovered: queuedAttachmentNeedsReview(blocks, blockIndex),
        }),
      );
    else if (block.type === "image")
      attachments.push({
        id: crypto.randomUUID(),
        kind: "image",
        name: `image.${block.mimeType.split("/")[1] ?? "png"}`,
        data: block.data,
        mimeType: block.mimeType,
        uri: block.uri,
        recovered: queuedAttachmentNeedsReview(blocks, blockIndex),
      });
    else {
      attachments.push(
        resourceDraftAttachment(block, {
          recovered: queuedAttachmentNeedsReview(blocks, blockIndex),
        }),
      );
    }
  }
  const editing = { index, original: structuredClone(blocks) };
  liveTargets.set(editing, blocks);
  const prefill = {
    text: text.join("\n"),
    attachments,
    queueEdit: editing,
  };
  composerDrafts.prefillQueueEdit(queueEditorKey(threadKey), prefill);
}

/** Content equality cannot identify duplicate messages. A cold edit keeps its
 * text but requires a fresh target selection instead of guessing ownership. */
export function queueEditorTarget(
  draft: ComposerDraft,
  queued: PromptBlock[][],
) {
  const target = draft.queueEdit && liveTargets.get(draft.queueEdit);
  return target &&
    queued.includes(target) &&
    JSON.stringify(target) === JSON.stringify(draft.queueEdit?.original)
    ? target
    : null;
}

export function closeQueueEditor(threadKey: string) {
  const key = queueEditorKey(threadKey);
  const draft = composerDrafts.read(key);
  if (composerDrafts.unchangedQueueEdit(draft)) composerDrafts.clear(key);
}

export function copyQueueEditToDraft(
  threadKey: string,
  editing: ComposerDraft,
  appendTo?: ComposerDraft,
) {
  const destinationKey = `session:${threadKey}`;
  const destination = composerDrafts.read(destinationKey);
  if (
    appendTo !== undefined
      ? destination !== appendTo
      : Boolean(destination.text || destination.attachments.length)
  )
    return false;
  return composerDrafts.transferQueueEdit(
    queueEditorKey(threadKey),
    editing,
    destinationKey,
    destination,
  );
}
