import {
  reviewLabel,
  savedLinkPath,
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
  const [open, setExpanded] = useState(false);
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  if (!items.length) return null;
  // A retained unknown request can leave just two identically named files.
  const canExpand =
    items.length > 3 ||
    (items.length > 1 &&
      items.some(
        (file, i) =>
          savedLinkPath(file.name, file.uri) &&
          items.some((other, j) => i !== j && other.name === file.name),
      ));
  const expanded = canExpand && open;
  const visible = expanded ? items : items.slice(0, 3);
  return (
    <section
      className="conversation-attachments"
      aria-label={R.attachments(items.length)}
    >
      <div className="conversation-attachments-heading">
        <span>{R.attachments(items.length)}</span>
        {canExpand && (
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
        {visible.map((chip, index) => {
          const preview = draftImagePreview(chip);
          const label = reviewLabel(chip.name, chip.uri);
          const location =
            expanded &&
            (items.length > 3
              ? visibleAttachmentUri(chip.uri)
              : savedLinkPath(chip.name, chip.uri));
          const description = location ? id + "-" + index : undefined;
          return (
            <div key={chip.id} className="c-chip">
              {preview && <img src={preview} alt="" />}
              <span className="conversation-attachment-name">
                <span>{label}</span>
                {location && <small id={description}>{location}</small>}
              </span>
              {action?.(chip)}
              <button
                type="button"
                className="x"
                aria-label={W.removeAttachment(label)}
                aria-describedby={description}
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
