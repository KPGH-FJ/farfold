import { conversationKey } from "./conversation_key";
import {
  composerDrafts,
  draftPersistence,
  newConversationChoice,
  type ComposerDraft,
} from "./drafts";
import { firstPromptOwner } from "./prompt_admission";
import { PROMPT_ADMISSION } from "./prompt_admission_strings";
import { REDESIGN as R } from "./redesign_strings";
import { threads } from "./sessions";

// A draft can leave the editor after the original queue has taken ownership
// of that exact input. No new prompt, copy of the queue or connection.
function bound(draft: ComposerDraft) {
  const target = draft.pendingConversation;
  if (!target || !draft.sendPending) return;
  const thread = threads.thread(
    conversationKey(target.agentId, target.cwd, target.nativeSessionId),
  );
  if (!thread) return;
  const attempt = firstPromptOwner(thread, draft);
  return { thread, attempt };
}

export function retainedSend(draft: ComposerDraft) {
  if (!draft.pendingConversation) return null;
  const current = bound(draft);
  if (
    !current ||
    current.thread.uncertainPrompt ||
    current.thread.connectionOutcomeUnknown
  )
    return "unknown" as const;
  const { thread, attempt } = current;
  if (!attempt)
    // The target is saved before the last service check. Only a real
    // queue receipt can make a live, unsubmitted draft transferable.
    return thread.submitting ||
      (thread.identity === "draft" && !thread.connectionLost)
      ? ("confirming" as const)
      : ("unknown" as const);
  const admission = thread.promptAdmission;
  if (admission?.phase !== "waiting") return "confirming" as const;
  return admission.cancelling || admission.notice === PROMPT_ADMISSION.cancelled
    ? ("withdrawing" as const)
    : ("waiting" as const);
}

/** The cancellation promise also resolves for an unconfirmed transport.
 * Inspect only the admission belonging to this exact waiting input. */
export function retainedWithdrawalUnconfirmed(draft: ComposerDraft) {
  const entry = bound(draft);
  return (
    !!entry?.attempt &&
    entry.thread.promptAdmission?.notice === PROMPT_ADMISSION.unconfirmed
  );
}

export function canSeparateDraft(draft: ComposerDraft) {
  if (
    composerDrafts.read("new") !== draft ||
    !composerDrafts.hasContent("new") ||
    draftPersistence.snapshot().interactionLocked ||
    draft.queueEdit ||
    draft.attachments.some((a) => a.loading)
  )
    return false;
  if (!draft.pendingConversation) return !draft.sendPending;
  const state = retainedSend(draft);
  return state === "waiting" || state === "unknown";
}

export async function separateDraft(
  draft: ComposerDraft,
  onNewDraft: () => void,
  current: () => boolean = () => true,
) {
  const interrupted = draftPersistence.captureInteractionInterruption();
  const generation = composerDrafts.generation("new");
  const selection = JSON.stringify(newConversationChoice);
  const requireCurrent = () => {
    if (
      !current() ||
      interrupted() ||
      generation !== composerDrafts.generation("new") ||
      !canSeparateDraft(draft) ||
      selection !== JSON.stringify(newConversationChoice)
    )
      throw new Error(R.draftChanged);
  };
  requireCurrent();
  if (!draft.pendingConversation) {
    const ticket = await composerDrafts.preserveNew();
    requireCurrent();
    composerDrafts.clearPreservedNew(ticket);
  } else {
    await draftPersistence.flush();
    requireCurrent();
    composerDrafts.retainBoundNew(draft);
  }
  onNewDraft();
  await draftPersistence.flush();
}

export async function cancelRetainedSend(draft: ComposerDraft) {
  const entry = bound(draft);
  const key = entry?.attempt?.draftKey;
  if (
    !entry ||
    !key?.startsWith("saved-new:") ||
    composerDrafts.read(key) !== draft ||
    retainedSend(draft) !== "waiting"
  )
    throw new Error(R.draftChanged);
  await threads.cancel(entry.thread.key);
}
