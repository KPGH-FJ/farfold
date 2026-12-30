import { captureDraftConfiguration } from "./config_check";
import { conversationKey } from "./conversation_key";
import {
  composerDrafts,
  draftPersistence,
  type ComposerDraft,
  type PendingConversation,
} from "./drafts";
import { threads, type ThreadState } from "./sessions";
import { SENDING_STRINGS } from "./sending_strings";
import { followPendingDraft } from "./pending_draft_move";

export interface PendingAttempt {
  draftKey: string;
  submitted: ComposerDraft;
  snapshot: ComposerDraft;
  target: PendingConversation;
  unchangedAtTarget: boolean;
  retainRejectedInput?: (key: string) => void;
  configurationCurrent?: () => boolean;
  state: ThreadState;
  connectionId?: string;
  returnedToEditor?: true;
  waitingCancelled?: true;
}

/** Save the actual opened target before any first-message dispatch. */
export async function rememberPendingConversation(
  draftKey: string,
  submitted: ComposerDraft,
  state: ThreadState,
): Promise<PendingAttempt> {
  const current = composerDrafts.read(draftKey);
  if (!current.sendPending || current.pendingConversation)
    throw new Error(SENDING_STRINGS.inputChanged);
  const target: PendingConversation = {
    agentId: state.agentId,
    cwd: state.cwd,
    nativeSessionId: state.nativeSessionId,
    service: state.service
      ? { id: state.service.id, model: state.service.model }
      : undefined,
    // Old open replies provided only their opaque process context. Preserve
    // the recovery hint. Native recovery always reads the original index.
    serviceRevision: state.serviceBinding?.revision ?? state.serviceContext,
  };
  const configurationCurrent = captureDraftConfiguration(state);
  composerDrafts.update(draftKey, (draft) => ({
    ...draft,
    sendPending: true,
    pendingConversation: target,
  }));
  const attempt: PendingAttempt = {
    draftKey,
    submitted,
    snapshot: composerDrafts.read(draftKey),
    target,
    unchangedAtTarget: current === submitted,
    configurationCurrent,
    state,
    connectionId: state.connectionId,
  };
  followPendingDraft(attempt);
  if (draftKey === "new")
    attempt.retainRejectedInput = composerDrafts.captureRejectedNew(
      submitted,
      target,
    );
  try {
    await draftPersistence.flush();
    if (composerDrafts.read(draftKey).pendingConversation !== target)
      throw new Error(SENDING_STRINGS.inputChanged);
    return attempt;
  } catch (error) {
    finishPendingConversation(attempt, "rejected");
    throw error;
  }
}

/** A later edit inherits the target marker but never becomes the sent input. */
export function finishPendingConversation(
  attempt: PendingAttempt,
  outcome: "accepted" | "rejected" | "unknown",
) {
  if (outcome === "unknown") return;
  const current = composerDrafts.read(attempt.draftKey);
  if (current.pendingConversation !== attempt.target) return;
  if (
    outcome === "rejected" &&
    attempt.state.identity === "draft" &&
    attempt.state.connectionId === attempt.connectionId &&
    !attempt.state.uncertainPrompt &&
    !attempt.state.connectionOutcomeUnknown
  )
    attempt.retainRejectedInput?.(attempt.draftKey);
  if (
    outcome === "accepted" &&
    // A text edit can span the service check and target save. Compare with
    // the submitted input, keeping a replacement even for the same file.
    current.sendPending &&
    current.text === attempt.submitted.text &&
    current.attachments === attempt.submitted.attachments
  ) {
    composerDrafts.clear(attempt.draftKey);
  } else {
    composerDrafts.update(attempt.draftKey, (draft) => ({
      ...draft,
      sendPending: false,
      pendingConversation: undefined,
    }));
  }
}

/** Recovery never consults the currently selected Agent/source or sends input. */
export async function recoverPendingConversation(
  target: PendingConversation,
): Promise<string> {
  const key = conversationKey(
    target.agentId,
    target.cwd,
    target.nativeSessionId,
  );
  const existing = threads.thread(key);
  if (existing && !existing.connectionLost && !existing.openError) return key;
  const restored = await threads.open({
    agentId: target.agentId,
    cwd: target.cwd,
    nativeSessionId: target.nativeSessionId,
    service: target.service,
    serviceRevision: target.serviceRevision,
  });
  return restored.key;
}

/** Called only by the explicit abandonment confirmation; input stays intact. */
export function abandonPendingConversation(
  draftKey: string,
  target: PendingConversation,
) {
  if (composerDrafts.read(draftKey).pendingConversation !== target) return;
  composerDrafts.update(draftKey, (draft) => ({
    ...draft,
    sendPending: false,
    pendingConversation: undefined,
  }));
}
