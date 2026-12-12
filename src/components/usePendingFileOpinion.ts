import { useRef, useState } from "react";
import { fileFeedbackDrafts } from "../runtime/drafts";
import type { VerifiedFile } from "../runtime/file_delivery";
import type { FileFeedbackAnchor } from "../runtime/file_feedback_anchor";

type Location = FileFeedbackAnchor | null;
interface PendingLocation {
  owner: string;
  file: VerifiedFile;
  anchor: Location;
}

function locationKey(anchor: Location) {
  return anchor && JSON.stringify(anchor, Object.keys(anchor).sort());
}

/** Only coordinates from an already verified user selection enter here. No file body is retained. */
export function usePendingFileOpinion({
  owner,
  file,
  threadKey,
  path,
  contentId,
  canEdit,
  openEditor,
}: {
  owner: string;
  file?: VerifiedFile;
  threadKey: string;
  path: string;
  contentId: string;
  canEdit: () => boolean;
  openEditor: () => void;
}) {
  const next = useRef<PendingLocation | null>(null),
    previous = useRef({ owner, file });
  const [displayed, setDisplayed] = useState<PendingLocation | null>(null);
  if (previous.current.owner !== owner || previous.current.file !== file) {
    previous.current = { owner, file };
    next.current = null;
  }
  function remember(value: PendingLocation | null) {
    next.current = value;
    setDisplayed(value);
  }
  function move(anchor: Location) {
    const {
      anchor: _previous,
      lineInput: _lineInput,
      ...retained
    } = fileFeedbackDrafts.read(threadKey, path, contentId);
    fileFeedbackDrafts.update(threadKey, path, {
      ...retained,
      contentId,
      scope: "file",
      selection: null,
      ...(anchor ? { anchor } : {}),
    });
    openEditor();
  }
  return {
    waiting: displayed !== null && displayed === next.current,
    keepCurrent() {
      if (canEdit()) remember(null);
    },
    moveExisting() {
      if (
        !displayed ||
        next.current !== displayed ||
        displayed.owner !== owner ||
        displayed.file !== file ||
        !canEdit()
      )
        return;
      remember(null);
      move(displayed.anchor);
    },
    choose(anchor: Location) {
      if (!file || !canEdit()) return;
      const prior = fileFeedbackDrafts.read(threadKey, path, contentId);
      if (
        prior.text.trim() &&
        locationKey(prior.anchor ?? null) !== locationKey(anchor)
      ) {
        remember({ owner, file, anchor });
        openEditor();
        return;
      }
      remember(null);
      move(anchor);
    },
    afterTransfer() {
      const target = next.current;
      if (
        !target ||
        target.owner !== owner ||
        target.file !== file ||
        !canEdit()
      )
        return false;
      remember(null);
      // A new note may have been created synchronously by another editor.
      if (fileFeedbackDrafts.read(threadKey, path, contentId).text.trim())
        return false;
      move(target.anchor);
      return true;
    },
  };
}
