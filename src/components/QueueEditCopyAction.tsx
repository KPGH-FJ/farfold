import { useEffect, useRef, useState } from "react";
import { COMPOSER_CONTROLS as C } from "../runtime/composer_strings";
import { useComposerDraft, type ComposerDraft } from "../runtime/drafts";
import { copyQueueEditToDraft, queueEditorKey } from "../runtime/queue_edit";

export function QueueEditCopyAction({
  threadKey,
  originalConfirmed,
  onCopied,
}: {
  threadKey: string;
  originalConfirmed: boolean;
  onCopied: () => void;
}) {
  const main = useComposerDraft(`session:${threadKey}`);
  const edit = useComposerDraft(queueEditorKey(threadKey));
  const [confirmation, setConfirmation] = useState<{
    main: ComposerDraft;
    edit: ComposerDraft;
  } | null>(null);
  const [changed, setChanged] = useState(false);
  const copyButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (confirmation) {
      restoreFocus.current = true;
      backButton.current?.focus();
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      copyButton.current?.focus();
    }
  }, [confirmation]);
  const copyNote = originalConfirmed ? C.queueCopyNote : C.queueCopyUnchanged;
  const blocked =
    main.sendPending ||
    Boolean(main.pendingConversation) ||
    edit.sendPending ||
    edit.attachments.some((attachment) => attachment.loading) ||
    !(edit.text.trim() || edit.attachments.length);
  const copy = (expected: ComposerDraft, appendTo?: ComposerDraft) => {
    if (copyQueueEditToDraft(threadKey, expected, appendTo)) onCopied();
    else {
      setConfirmation(null);
      setChanged(true);
    }
  };
  return (
    <div>
      {changed && <p role="status">{C.queueCopyChanged}</p>}
      {confirmation ? (
        <>
          <p>
            {C.queueCopyAppendNote} {copyNote}
          </p>
          <button
            type="button"
            ref={backButton}
            className="btn btn-ghost"
            onClick={() => setConfirmation(null)}
          >
            {C.queueCopyBack}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={blocked}
            onClick={() => copy(confirmation.edit, confirmation.main)}
          >
            {C.queueCopyAppend}
          </button>
        </>
      ) : (
        <button
          type="button"
          ref={copyButton}
          className="btn btn-ghost"
          title={copyNote}
          disabled={blocked}
          onClick={() => {
            setChanged(false);
            if (main.text || main.attachments.length)
              setConfirmation({ main, edit });
            else copy(edit);
          }}
        >
          {C.copyQueueEdit}
        </button>
      )}
    </div>
  );
}
