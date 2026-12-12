import { useEffect, useRef, useState, type RefObject } from "react";
import { fileFeedbackDrafts, type SavedFileFeedback } from "../runtime/drafts";
import {
  textFeedbackLineOffsets,
  type TextFeedbackSource,
} from "../runtime/text_feedback_range";
import { sourceDomRange } from "./source_text_dom";

export type FileFeedbackLocation = {
  entry: SavedFileFeedback;
  consume: () => void;
};

export function useOpenedFileFeedback({
  threadKey,
  path,
  contentId,
  owner,
  active,
  text,
  feedbackLocation,
  textSource,
  sourceVisible,
  textContent,
  showSource,
}: {
  threadKey: string;
  path: string;
  contentId: string;
  owner: string;
  active: boolean;
  text: string;
  feedbackLocation?: FileFeedbackLocation;
  textSource?: TextFeedbackSource | null;
  sourceVisible: boolean;
  textContent: RefObject<HTMLDivElement | null>;
  showSource: () => void;
}) {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackAdded, setFeedbackAdded] = useState(false);
  const feedbackInput = useRef<HTMLTextAreaElement>(null);
  const focusRequested = useRef(false);
  const located = useRef<SavedFileFeedback | undefined>(undefined);
  const locateFeedback = feedbackLocation?.entry;

  useEffect(() => {
    setFeedbackOpen(
      Boolean(fileFeedbackDrafts.read(threadKey, path, contentId).text.trim()),
    );
    setFeedbackAdded(false);
  }, [threadKey, path, contentId, owner]);
  useEffect(() => {
    if (!active) {
      focusRequested.current = false;
      if (!text.trim()) setFeedbackOpen(false);
    } else if (feedbackOpen && focusRequested.current) {
      focusRequested.current = false;
      feedbackInput.current?.focus();
    }
  }, [active, feedbackOpen, text]);

  const openFeedbackEditor = () => {
    setFeedbackAdded(false);
    if (feedbackOpen) feedbackInput.current?.focus();
    else {
      focusRequested.current = true;
      setFeedbackOpen(true);
    }
  };

  useEffect(() => {
    if (
      !active ||
      !contentId ||
      !locateFeedback ||
      locateFeedback === located.current ||
      locateFeedback.path !== path ||
      locateFeedback.contentId !== contentId
    )
      return;
    const anchor = locateFeedback.anchor;
    if (anchor?.kind === "text-range" && textSource) {
      if (!sourceVisible) {
        showSource();
        return;
      }
      const reader = textContent.current;
      const pre = reader?.querySelector<HTMLPreElement>("pre.a-term");
      const offsets = textFeedbackLineOffsets(
        textSource,
        anchor.startLine,
        anchor.endLine,
      );
      const range =
        pre &&
        offsets &&
        sourceDomRange(pre, textSource.text, offsets.start, offsets.end);
      if (reader && range)
        reader.scrollTop +=
          range.getBoundingClientRect().top -
          reader.getBoundingClientRect().top -
          reader.clientHeight / 4;
    }
    located.current = locateFeedback;
    openFeedbackEditor();
    feedbackLocation?.consume();
  }, [
    active,
    contentId,
    locateFeedback,
    path,
    sourceVisible,
    textSource,
    textContent,
  ]);

  return {
    feedbackOpen,
    setFeedbackOpen,
    feedbackAdded,
    setFeedbackAdded,
    feedbackInput,
    openFeedbackEditor,
    feedbackVersionChanged: Boolean(
      contentId &&
      locateFeedback?.path === path &&
      locateFeedback.contentId !== contentId,
    ),
  };
}
