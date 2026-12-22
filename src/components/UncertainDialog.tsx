import { useState } from "react";
import { AUDIO_INPUT } from "../runtime/audio_input";
import { LIBRARY } from "../runtime/library_strings";
import { STRINGS } from "../runtime/strings";
import { basename, type PromptBlock } from "../runtime/sessions";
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
                      : block.type === "resource"
                        ? basename(block.resource.uri)
                        : block.name}
                </p>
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
