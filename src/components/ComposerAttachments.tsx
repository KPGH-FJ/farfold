import {
  draftAttachmentDisplay,
  savedLinkPath,
  visibleAttachmentUri,
} from "../runtime/attachment_labels";
import { useId, useRef, useState, type ReactNode } from "react";
import type { DraftAttachment } from "../runtime/drafts";
import { draftImagePreview } from "../runtime/draft_images";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { CONVERSATION_REDESIGN as R } from "../runtime/conversation_redesign_strings";
import "../conversation-redesign.css";

// Keep the original spelling of older, unescaped Unicode links for display.
// This does not establish file identity or make them eligible for combining.
function legacyChipUri(item: DraftAttachment) {
  if (
    item.documentText ||
    item.kind === "audio" ||
    !item.uri ||
    !/[^\x00-\x7f]/u.test(item.uri)
  )
    return;
  const uri = visibleAttachmentUri(item.uri);
  if (uri && decodeURIComponent(uri.split("/").at(-1)!) === item.name)
    return uri;
}

// Retained document or audio content may no longer have the same source as
// its attachment URI. Do not present an unrelated location as its origin.
function chipLocation(
  item: DraftAttachment,
  showUri: boolean,
  display = draftAttachmentDisplay(item),
) {
  if (display.ambiguous) return;
  if (showUri && !item.documentText && item.kind !== "audio")
    return visibleAttachmentUri(item.uri);
  const path = savedLinkPath(item.name, item.uri);
  if (item.documentText && item.documentText.local?.source.path !== path)
    return;
  if (item.kind === "audio" && item.localAudio?.file.path !== path) return;
  return path ?? legacyChipUri(item);
}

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
  // A retained unknown request can leave just two identically named files.
  const canExpand =
    expanded ||
    items.length > 3 ||
    (items.length > 1 &&
      items.some(
        (file, i) =>
          chipLocation(file, false) &&
          items.some((other, j) => i !== j && other.name === file.name),
      ));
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
          const display = draftAttachmentDisplay(chip);
          const label = legacyChipUri(chip) ? chip.name : display.label;
          const location =
            expanded && chipLocation(chip, items.length > 3, display);
          const description = location ? id + "-" + index : undefined;
          return (
            <div key={chip.id} className="c-chip">
              {preview && <img src={preview} alt="" />}
              <span className="conversation-attachment-name">
                <span>{label}</span>
                {location && (
                  <small>
                    <bdi
                      id={description}
                      dir="ltr"
                      style={{
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                      }}
                    >
                      {location}
                    </bdi>
                  </small>
                )}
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
