import type {
  ComposerDraft,
  ConversationChoice,
  PendingConversation,
} from "./drafts";
import type { PendingAttempt } from "./pending_conversation";

// The dispatch callbacks already own the attempt. A retained draft must not
// keep a disconnected session alive or match a new request by name/content.
const moving = new WeakMap<PendingConversation, WeakRef<PendingAttempt>>();

export function followPendingDraft(attempt: PendingAttempt) {
  if (attempt.draftKey === "new")
    moving.set(attempt.target, new WeakRef(attempt));
}

/** Called only at an explicit editor/shelf move. The clone made on restore
 * has fresh attachment checks, but still represents the same submitted files. */
export function movePendingDraft(
  from: string,
  source: ComposerDraft,
  key: string,
  draft: ComposerDraft,
) {
  const target = source.pendingConversation;
  if (!target || !draft.pendingConversation) return;
  const ref = moving.get(target);
  const attempt = ref?.deref();
  if (
    !ref ||
    !attempt ||
    attempt.target !== target ||
    attempt.draftKey !== from
  )
    return;
  moving.delete(target);
  attempt.draftKey = key;
  attempt.target = draft.pendingConversation;
  if (attempt.snapshot === source) attempt.snapshot = draft;
  if (attempt.submitted.attachments === source.attachments)
    attempt.submitted = {
      ...attempt.submitted,
      attachments: draft.attachments,
    };
  moving.set(attempt.target, ref);
}

/** Automatic dispatch may have used a different target from the last manual
 * selection. Never carry that selection's settings to the actual recipient. */
export function pendingDraftChoice(
  choice: ConversationChoice,
  target?: PendingConversation,
): ConversationChoice {
  if (!target) return choice;
  const same =
    choice.agentId === target.agentId &&
    choice.service?.id === target.service?.id &&
    choice.service?.model === target.service?.model &&
    (!target.service || choice.service?.revision === target.serviceRevision);
  if (same) return choice;
  // An older target may only carry a process context, not a credential revision.
  const binding = moving.get(target)?.deref()?.state.serviceBinding?.revision;
  const revision = binding && binding === target.serviceRevision ? binding : "";
  return {
    agentId: target.agentId,
    cwd: choice.cwd ?? target.cwd,
    service: target.service ? { ...target.service, revision } : null,
    config: {},
    reviewRequired: true,
  };
}
