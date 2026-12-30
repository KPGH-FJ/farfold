import { pendingPreparationRead } from "../runtime/agent_preparation";
import { PREPARATION_ACTION_STRINGS as C } from "../runtime/preparation_action_strings";
import type { Attachment, ThreadState } from "../runtime/session_types";
import { composerDrafts, useComposerDraft } from "../runtime/drafts";
import { threads } from "../runtime/sessions";
import { CONVERSATION_REDESIGN as R } from "../runtime/conversation_redesign_strings";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { Composer } from "./Composer";
import { useEffect, useRef, useState } from "react";
import { userMessageDraftAttachments } from "../runtime/message_actions";

export function useMessageResendEditor(threadKey: string) {
  const key = `resend:${threadKey}`;
  const draft = useComposerDraft(key);
  const [open, setOpen] = useState(false);
  const [continued, setContinued] = useState(false);
  const resume = () => {
    setContinued(true);
    setOpen(true);
  };
  const prepare = (item: { text: string; attachments: Attachment[] }) => {
    if (composerDrafts.hasResendWork(key)) return resume();
    composerDrafts.prefillResend(key, {
      text: item.text,
      attachments: userMessageDraftAttachments(item.attachments),
    });
    setContinued(false);
    setOpen(true);
  };
  return {
    open,
    continued,
    saved: composerDrafts.hasResendWork(key) && !draft.sendPending,
    prepare,
    resume,
    close: () => setOpen(false),
  };
}

/** Reuse dispatch, attachment checks and queue ownership; the main draft is untouched. */
export function MessageResendDialog({
  thread,
  consentAgents,
  imageEnabled,
  audioEnabled,
  embedContext,
  continued,
  onClose,
  onGoSettings,
}: {
  thread: ThreadState;
  consentAgents?: import("../runtime/agents").AgentCardModel[];
  imageEnabled: boolean;
  audioEnabled?: boolean;
  embedContext: boolean;
  continued: boolean;
  onClose: () => void;
  onGoSettings: () => void;
}) {
  const key = `resend:${thread.key}`;
  const draft = useComposerDraft(key);
  const hasEdit = composerDrafts.hasResendWork(key);
  const acceptsSend = useRef(true);
  useEffect(() => {
    acceptsSend.current = true;
    return () => {
      acceptsSend.current = false;
    };
  }, []);
  const close = () => {
    if (composerDrafts.read(key).sendPending) return;
    acceptsSend.current = false;
    if (!composerDrafts.hasResendWork(key)) composerDrafts.clear(key);
    onClose();
  };
  const readRequired =
    thread.identity === "draft" && pendingPreparationRead(thread);
  return (
    <WorkspaceDialog
      title={R.editMessage}
      busy={draft.sendPending}
      onClose={close}
    >
      <div className="conversation-message-editor">
        <p>{R.resendNote}</p>
        {continued && <p role="status">{R.resendContinue}</p>}
        <Composer
          consentAgents={consentAgents}
          thread={thread}
          draftKey={key}
          imageEnabled={imageEnabled}
          audioEnabled={audioEnabled}
          embedContext={embedContext}
          onGoSettings={onGoSettings}
          fit
          disabled={readRequired}
          note={readRequired ? C.readRequired : undefined}
          prepareAction={readRequired ? onGoSettings : undefined}
          sendActionLabel={R.resendSend}
          onSend={async (blocks, submitted, resumePause) => {
            if (
              !acceptsSend.current ||
              thread.connectionLost ||
              threads.thread(thread.key) !== thread
            )
              return false;
            if (thread.identity === "draft" && pendingPreparationRead(thread))
              throw new Error(C.readRequired);
            await threads.send(thread.key, blocks, {
              key,
              value: submitted,
              ...(resumePause && { resumePause }),
            });
            onClose();
          }}
        />
        {hasEdit && (
          <footer>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={draft.sendPending}
              onClick={() => {
                if (composerDrafts.read(key).sendPending) return;
                acceptsSend.current = false;
                composerDrafts.clear(key);
                onClose();
              }}
            >
              {R.resendDiscard}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={draft.sendPending}
              onClick={close}
            >
              {R.resendKeep}
            </button>
          </footer>
        )}
      </div>
    </WorkspaceDialog>
  );
}
