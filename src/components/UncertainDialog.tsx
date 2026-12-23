import { useState } from "react";
import { AUDIO_INPUT } from "../runtime/audio_input";
import { LIBRARY } from "../runtime/library_strings";
import { STRINGS } from "../runtime/strings";
import type { PromptBlock } from "../runtime/session_types";
import { ATTACHMENT_REVIEW as A } from "../runtime/attachment_review_strings";
import { COMPOSER_CONTROLS as C } from "../runtime/composer_strings";
import { resourceLabel, savedLinkPath } from "../runtime/attachment_labels";
import { useComposerDraft } from "../runtime/drafts";
import {
  optionalCopies,
  type CopySelection,
  type UncertainChoice,
} from "../runtime/uncertain_prompt";
import { WorkspaceDialog } from "./WorkspaceDialog";

export function UncertainDialog({
  blocks,
  threadKey,
  current,
  uncertainError,
  abandonUncertain,
  onClose,
}: {
  blocks: PromptBlock[];
  threadKey: string;
  current: boolean;
  uncertainError: string | null;
  abandonUncertain: (choice: UncertainChoice) => void;
  onClose: () => void;
}) {
  const draft = useComposerDraft("session:" + threadKey);
  const [selection, setSelection] = useState<CopySelection | null>(null);
  const matches = optionalCopies(draft, blocks);
  const names = new Set<string>();
  const locations = new Map<PromptBlock, string>();
  for (const block of blocks) {
    if (block.type !== "resource_link") continue;
    const path = savedLinkPath(block.name, block.uri);
    if (path) {
      locations.set(block, path);
      names.add(block.name);
    }
  }
  const editorFiles = draft.attachments.flatMap((file) => {
    if (file.kind !== "file" || file.documentText || !names.has(file.name))
      return [];
    const path = savedLinkPath(file.name, file.uri);
    return path ? [path] : [];
  });
  const uncertainCurrent = current && (!selection || selection.draft === draft);
  return (
    <WorkspaceDialog title={STRINGS.repair.uncertainTitle} onClose={onClose}>
      <div className="workspace-dialog-body">
        <p>{STRINGS.repair.uncertainNote}</p>
        <div className="uncertain-prompt-preview">
          {blocks.map((block, index) => (
            <div key={index}>
              {block.type === "text" ? (
                <pre>{block.text}</pre>
              ) : (
                <p>
                  {block.type === "audio"
                    ? AUDIO_INPUT.title
                    : block.type === "image"
                      ? STRINGS.composer.imageChip
                      : resourceLabel(block)}
                </p>
              )}
              {locations.has(block) && (
                <pre>
                  {C.queuedShort} · {locations.get(block)}
                </pre>
              )}
              {matches.has(block) && (
                <label>
                  <input
                    type="checkbox"
                    disabled={!uncertainCurrent}
                    checked={selection?.skip.includes(block) ?? false}
                    onChange={(event) => {
                      if (!uncertainCurrent) return;
                      const skip = selection?.skip ?? [];
                      const next = event.target.checked
                        ? [...skip, block]
                        : skip.filter((item) => item !== block);
                      setSelection(next.length ? { draft, skip: next } : null);
                    }}
                  />
                  {block.type === "text"
                    ? STRINGS.repair.uncertainSameText
                    : STRINGS.repair.uncertainSameFile}
                </label>
              )}
            </div>
          ))}
          {editorFiles.length > 0 && (
            <div>
              <p>{A.draft}</p>
              <pre>{editorFiles.join("\n")}</pre>
            </div>
          )}
        </div>
        {(!uncertainCurrent || uncertainError) && (
          <p role="alert">
            {uncertainError ?? STRINGS.repair.uncertainChanged}
          </p>
        )}
      </div>
      <footer>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!uncertainCurrent}
          onClick={() => abandonUncertain(selection ?? true)}
        >
          {STRINGS.repair.uncertainKeep}
        </button>
        <button
          type="button"
          className="btn btn-danger"
          disabled={!uncertainCurrent || !!selection}
          onClick={() => abandonUncertain(false)}
        >
          {STRINGS.repair.uncertainDiscard}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          {LIBRARY.cancel}
        </button>
      </footer>
    </WorkspaceDialog>
  );
}
