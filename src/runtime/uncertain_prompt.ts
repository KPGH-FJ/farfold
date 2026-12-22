import type { ComposerDraft, DraftAttachment } from "./drafts";
import { composerDrafts } from "./drafts";
import type { PromptBlock, ThreadState } from "./session_types";
import { resourceDraftAttachment, audioDraftAttachment } from "./prompt_blocks";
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
          (added.uri && file.uri === added.uri) ||
          (!added.uri && !file.uri && added.data && file.data === added.data),
      ),
    )
  );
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
        const parts = restoreParts(original);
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
        : STRINGS.repair.uncertainKept,
  });
}
