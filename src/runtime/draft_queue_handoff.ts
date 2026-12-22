import type { ComposerDraft, DraftAttachment } from "./drafts";
import type { PromptBlock } from "./session_types";

// The pending flag lasts only until the write finishes. A later decision to
// keep an uncertain message still needs to distinguish the original parts
// from text typed or files picked since then. Neither map survives restart.
type Handoff = {
  key: string;
  blocks: PromptBlock[];
  submitted?: ComposerDraft;
};
const pending = new WeakMap<ComposerDraft, Handoff>();
const inputs = new WeakMap<
  PromptBlock[],
  {
    key: string;
    generation: number;
    edit: object;
    files: WeakSet<DraftAttachment>;
  }
>();

export function hasQueueInput(blocks: PromptBlock[]) {
  return inputs.has(blocks);
}

export function holdQueueInput(
  key: string,
  draft: ComposerDraft,
  blocks: PromptBlock[],
  generation: number,
  edit: object,
) {
  const handoff: Handoff = { key, blocks, submitted: draft };
  pending.set(draft, handoff);
  inputs.set(blocks, {
    key,
    generation,
    edit,
    files: new WeakSet(draft.attachments),
  });
  return (current: ComposerDraft) => {
    const unchanged = matchesQueueSource(key, current) === draft;
    delete handoff.submitted;
    return unchanged;
  };
}

export function followQueueEdit(
  key: string,
  current: ComposerDraft,
  next: ComposerDraft,
  textEdit: (draft: ComposerDraft) => object,
) {
  const handoff = pending.get(current);
  if (!handoff?.submitted || handoff.key !== key || !current.sendPending)
    return;
  if (next.sendPending) {
    pending.set(next, handoff);
    return;
  }
  // Returning to the submitted text during this write is still the same
  // edit. Retyping it after the write creates an independent draft.
  const source = inputs.get(handoff.blocks);
  if (
    source &&
    current.text === handoff.submitted.text &&
    next.text === current.text
  )
    source.edit = textEdit(next);
}

export function queueSource(key: string, draft: ComposerDraft) {
  const handoff = pending.get(draft);
  return handoff?.key === key ? handoff.submitted : undefined;
}

export function matchesQueueSource(key: string, draft: ComposerDraft) {
  const source = queueSource(key, draft);
  // A fresh selection at the same path must be saved, not cleared by the
  // completion of the old write.
  return source &&
    source.text === draft.text &&
    source.attachments.length === draft.attachments.length &&
    source.attachments.every((file, i) => file === draft.attachments[i])
    ? source
    : undefined;
}

export function remainingQueueInput(
  key: string,
  current: ComposerDraft,
  blocks: PromptBlock[],
  generation: number,
  edit: object,
) {
  const source = inputs.get(blocks);
  if (source?.key !== key || source.generation !== generation) return;
  const owner = pending.get(current);
  const submitted =
    owner?.key === key && owner.blocks === blocks && owner.submitted;
  const sameText = submitted
    ? current.text === submitted.text
    : source.edit === edit;
  return {
    sameText,
    draft: {
      ...current,
      ...(submitted && { sendPending: false }),
      text: sameText ? "" : current.text,
      attachments: current.attachments.filter(
        (file) => !source.files.has(file),
      ),
    },
  };
}
