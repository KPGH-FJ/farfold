import type { ServiceChoice } from "./ServicePicker";
import type { DraftAttachment } from "../runtime/drafts";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { REDESIGN as R } from "../runtime/redesign_strings";

export type PreparedSelection = {
  requiresReview?: boolean;
  service: ServiceChoice | null;
  config: Record<string, unknown>;
};
export type PendingDraft = {
  id: string;
  selection?: PreparedSelection;
  cwd?: string;
  /** W3-6：从某条消息开新对话时，待回填为新草稿的文字与附件。 */
  seed?: { text: string; attachments: DraftAttachment[] };
  history?: boolean;
};

export function NewDraftReview({
  pendingAgent,
  draft,
  agentName,
  folder,
  error,
}: {
  pendingAgent: PendingDraft;
  draft: { text: string; attachments: readonly DraftAttachment[] };
  agentName: string;
  folder: string | null;
  error: string | null;
}) {
  return (
    <div className="workspace-dialog-body new-draft-review">
      <p>{R.newWithSettingsHint}</p>
      <section>
        <h3>{R.nextDraft}</h3>
        <strong>{agentName}</strong>
        <dl>
          <dt>{R.source}</dt>
          <dd>
            {pendingAgent.selection?.requiresReview
              ? R.unknownSource
              : pendingAgent.selection?.service
                ? `${W.savedSource} · ${pendingAgent.selection.service.model}`
                : R.existing}
          </dd>
          <dt>{R.folder}</dt>
          <dd>{pendingAgent.cwd ?? folder ?? R.noFolder}</dd>
        </dl>
        <p>{R.savedConfig}</p>
      </section>
      {(draft.text || draft.attachments.length > 0) && (
        <section>
          <h3>{R.currentDraft}</h3>
          <p className="new-draft-preview">{draft.text}</p>
          <p>{R.attachmentCount(draft.attachments.length)}</p>
          <p>{R.preserveHint}</p>
        </section>
      )}
      {pendingAgent.seed && (
        <section>
          <h3>{R.includedMessage}</h3>
          <p className="new-draft-preview">{pendingAgent.seed.text}</p>
          <p>{R.attachmentCount(pendingAgent.seed.attachments.length)}</p>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
