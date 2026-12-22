import type { ComposerDraft, DraftAttachment } from "./drafts";
import { composerDrafts } from "./drafts";
import type { PromptBlock, ThreadState } from "./session_types";
import { resourceDraftAttachment, audioDraftAttachment } from "./prompt_blocks";
import { pauseQueue, removeQueued } from "./queue";
import { nextItemId } from "./session_projection";
import { STRINGS } from "./strings";

/** Preserve the submitted input as editable user-owned input, not a retry.
 * This conversion never reads a file, calls an Agent, or replaces later typing. */
export function keepPromptAsDraft(
  draft: ComposerDraft,
  blocks: readonly PromptBlock[],
): ComposerDraft {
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
  return {
    ...draft,
    text: [draft.text, text.join("\n")].filter(Boolean).join("\n\n"),
    attachments: [...draft.attachments, ...attachments],
  };
}

export function removeUncertainInput(
  thread: ThreadState | undefined,
  original: PromptBlock[],
  keep: boolean,
): void {
  if (
    !thread ||
    thread.submitting ||
    thread.uncertainPrompt !== original ||
    !thread.queued.includes(original)
  )
    throw new Error(STRINGS.repair.uncertainChanged);
  let overlap = false;
  if (keep)
    composerDrafts.keepQueuedInput(
      `session:${thread.key}`,
      original,
      (draft) => {
        const kept = keepPromptAsDraft(draft, original);
        // After a restart equal text or the same path can belong to a new
        // draft. Mention an overlap without dropping either user's selection.
        overlap =
          (!!draft.text && kept.text === draft.text + "\n\n" + draft.text) ||
          kept.attachments
            .slice(draft.attachments.length)
            .some((added) =>
              draft.attachments.some(
                (file) =>
                  (added.uri && file.uri === added.uri) ||
                  (!added.uri && added.data && file.data === added.data),
              ),
            );
        return kept;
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
        : STRINGS.repair.uncertainKept,
  });
}
