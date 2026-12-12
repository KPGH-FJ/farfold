import type { PromptBlock } from "./session_types";

// Only live identities of restored unsent input; after another cold open every
// restored attachment must be checked again.
const restored = new WeakMap<PromptBlock[], ReadonlySet<number>>();

export function markRestoredQueueAttachments(queue: PromptBlock[][]) {
  for (const blocks of queue) {
    const indices = blocks.flatMap((block, i) =>
      block.type === "text" ? [] : [i],
    );
    if (indices.length) restored.set(blocks, new Set(indices));
  }
}

export function queuedAttachmentsNeedReview(blocks: PromptBlock[]) {
  return restored.has(blocks);
}

export function queuedAttachmentNeedsReview(
  blocks: PromptBlock[],
  index: number,
) {
  return restored.get(blocks)?.has(index) === true;
}

export function pendingQueueAttachmentCount(blocks: PromptBlock[]) {
  return restored.get(blocks)?.size ?? 0;
}

export interface ReviewedQueueUpdate {
  index: number;
  original: PromptBlock[];
  replacement: PromptBlock[];
  pending: number[];
}

export function copyReviewedQueueUpdate(update: ReviewedQueueUpdate) {
  const blocks = structuredClone(update.replacement);
  if (update.pending.length) restored.set(blocks, new Set(update.pending));
  return blocks;
}
