import { sendNewConversation } from "../runtime/new_conversation";
import {
  rememberPendingConversation,
  finishPendingConversation,
  type PendingAttempt,
} from "../runtime/pending_conversation";
import type { ComposerDraft } from "../runtime/drafts";
import { threads, type PromptBlock } from "../runtime/sessions";
import { STRINGS } from "../runtime/strings";
import { DraftArchiveBlockedError } from "./useDraftArchiveGuard";

/** Keep first-send rejection, uncertainty and draft ownership together while
 * the editor may move to a different agent or an unbound new conversation. */
export async function sendPreparedDraft({
  key,
  submittedDraft,
  blocks,
  requireAvailable,
  requireTarget,
  checkService,
  interrupted,
  handedOffKeys,
  abandoned,
}: {
  key: string;
  submittedDraft: ComposerDraft;
  blocks: PromptBlock[];
  requireAvailable: () => void;
  requireTarget: () => void;
  checkService?: () => Promise<void>;
  interrupted: () => boolean;
  handedOffKeys: Set<string>;
  abandoned: () => boolean;
}): Promise<boolean> {
  handedOffKeys.add(key);
  let pending: PendingAttempt | undefined;
  try {
    requireAvailable();
    const target = threads.thread(key);
    if (!target) throw new Error(STRINGS.repair.sendFailed);
    requireTarget();
    pending = await rememberPendingConversation("new", submittedDraft, target);
    if (checkService) await checkService();
    if (interrupted()) throw new Error(STRINGS.repair.sendFailed);
    requireAvailable();
    requireTarget();
    await sendNewConversation(key, blocks, pending);
    finishPendingConversation(
      pending,
      threads.thread(key)?.uncertainPrompt ? "unknown" : "accepted",
    );
  } catch (error) {
    if (pending)
      finishPendingConversation(
        pending,
        threads.thread(key)?.uncertainPrompt ? "unknown" : "rejected",
      );
    const failed = threads.thread(key);
    if (
      failed?.identity === "draft" &&
      (!pending || failed === pending.state) &&
      (!pending || failed.connectionId === pending.connectionId) &&
      !failed.uncertainPrompt &&
      !failed.items.length &&
      !failed.queued.length
    ) {
      handedOffKeys.delete(key);
      if (abandoned() || error instanceof DraftArchiveBlockedError)
        void threads.discardDraft(key);
    }
    if (pending?.returnedToEditor) return false;
    throw error;
  }
  return true;
}
