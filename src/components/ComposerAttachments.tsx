import {
  reviewLabel,
  visibleAttachmentUri,
} from "../runtime/attachment_labels";
import { useId, useRef, useState, type ReactNode } from "react";
import type { DraftAttachment } from "../runtime/drafts";
import { draftImagePreview } from "../runtime/draft_images";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { CONVERSATION_REDESIGN as R } from "../runtime/conversation_redesign_strings";
import "../conversation-redesign.css";

/** Collapse presentation only; all attachments remain in the owner's draft. */
export function ComposerAttachments({
  items,
  onRemove,
  action,
}: {
  items: readonly DraftAttachment[];
  onRemove: (id: string) => void;
  action?: (item: DraftAttachment) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  if (!items.length) return null;
  const visible = expanded ? items : items.slice(0, 3);
  return (
    <section
      className="conversation-attachments"
      aria-label={R.attachments(items.length)}
    >
      <div className="conversation-attachments-heading">
        <span>{R.attachments(items.length)}</span>
        {items.length > 3 && (
          <button
            ref={toggle}
            type="button"
            aria-expanded={expanded}
            aria-controls={id}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded
              ? R.collapseAttachments
              : R.expandAttachments(items.length)}
          </button>
        )}
      </div>
      <div id={id} className={`c-chips${expanded ? " expanded" : ""}`}>
        {visible.map((chip) => {
          const preview = draftImagePreview(chip);
          const label = reviewLabel(chip.name, chip.uri);
          const location = expanded && visibleAttachmentUri(chip.uri);
          return (
            <div key={chip.id} className="c-chip">
              {preview && <img src={preview} alt="" />}
              <span className="conversation-attachment-name">
                <span>{label}</span>
                {location && <small>{location}</small>}
              </span>
              {action?.(chip)}
              <button
                type="button"
                className="x"
                aria-label={W.removeAttachment(label)}
                onClick={() => {
                  onRemove(chip.id);
                  toggle.current?.focus();
                }}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
