import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ThreadState } from "../runtime/session_types";

const messageAttribute = "data-loaded-message";
const toolAttribute = "data-tool-item";
const thoughtAttribute = "data-thought-item";
type Anchor = {
  attribute:
    typeof messageAttribute | typeof toolAttribute | typeof thoughtAttribute;
  id: string;
  offset: number;
};
type ReadingPosition = number | { scrollTop: number; anchor: Anchor };

// A route can unmount while its loaded history remains available in memory.
const readingPositions = new WeakMap<ThreadState, ReadingPosition>();

function capturePosition(transcript: HTMLElement): ReadingPosition {
  const scrollTop = transcript.scrollTop;
  const rect = transcript.getBoundingClientRect();
  const top = rect.top + transcript.clientTop;
  const x = rect.left + transcript.clientLeft + transcript.clientWidth / 2;
  let disclosure: Anchor | undefined;
  // Prefer a message near the middle, with more samples for gaps between rows.
  for (const fraction of [0.5, 0.25, 0.75, 0.05, 0.95]) {
    const y = top + transcript.clientHeight * fraction;
    const hit = transcript.ownerDocument.elementFromPoint(x, y);
    const item = hit?.closest(
      `[${messageAttribute}],[${toolAttribute}],[${thoughtAttribute}]`,
    );
    if (!item || !transcript.contains(item)) continue;
    const messageId = item.getAttribute(messageAttribute);
    const thoughtId = item.getAttribute(thoughtAttribute);
    const id = messageId ?? thoughtId ?? item.getAttribute(toolAttribute);
    if (!id) continue;
    const offset = item.getBoundingClientRect().top - top;
    if (messageId)
      return { scrollTop, anchor: { attribute: messageAttribute, id, offset } };
    // A whole viewport may be inside a disclosure that folds on remount.
    disclosure ??= {
      attribute: thoughtId ? thoughtAttribute : toolAttribute,
      id,
      offset,
    };
  }
  return disclosure ? { scrollTop, anchor: disclosure } : scrollTop;
}

function restorePosition(transcript: HTMLElement, position: ReadingPosition) {
  if (typeof position === "number") {
    transcript.scrollTop = position;
    return;
  }
  const { anchor, scrollTop } = position;
  const item = transcript.querySelector(
    `[${anchor.attribute}="${CSS.escape(anchor.id)}"]`,
  );
  // A collapsed tool group still has its summary painted in the transcript.
  const target = item?.closest("details.workspace-steps:not([open])") ?? item;
  const rect = target?.getBoundingClientRect();
  if (!rect?.height) {
    transcript.scrollTop = scrollTop;
    return;
  }
  const viewportTop =
    transcript.getBoundingClientRect().top + transcript.clientTop;
  // The bottom border can remain visible while the summary is above the viewport.
  const foldedThought =
    anchor.attribute === thoughtAttribute && !item?.hasAttribute("open");
  const minOffset = foldedThought ? 0 : -rect.height;
  const offset = anchor.offset > minOffset ? anchor.offset : 0;
  transcript.scrollTop += rect.top - viewportTop - offset;
}

export function useTranscriptReadingPosition(
  transcriptRef: RefObject<HTMLDivElement | null>,
  thread: ThreadState,
  active: boolean,
) {
  const follow = useRef(!readingPositions.has(thread));
  const [showLatest, setShowLatest] = useState(!follow.current);
  const needsRestore = useRef(true);
  const restoredTop = useRef<number | undefined>(undefined);
  const activeRef = useRef(active);
  activeRef.current = active;
  const currentThread = useRef(thread);
  currentThread.current = thread;
  useLayoutEffect(() => {
    const transcript = transcriptRef.current;
    if (!active || !transcript || !needsRestore.current) return;
    needsRestore.current = false;
    const position = readingPositions.get(thread);
    if (position !== undefined) {
      restorePosition(transcript, position);
      // A folding disclosure can clamp a paused reader to the bottom.
      // The resulting scroll event must not re-enable following.
      restoredTop.current = transcript.scrollTop;
    }
    const following = position === undefined;
    if (follow.current !== following) {
      follow.current = following;
      setShowLatest(!following);
    }
  }, [active, thread, transcriptRef]);
  useLayoutEffect(() => {
    if (!active) return;
    const transcript = transcriptRef.current;
    return () => {
      // Child layout cleanup runs before the route is hidden or removed.
      if (
        transcript?.clientWidth &&
        transcript.clientHeight &&
        currentThread.current === thread &&
        readingPositions.has(thread)
      ) {
        readingPositions.set(thread, capturePosition(transcript));
      }
    };
  }, [active, thread, transcriptRef]);

  const onScroll = () => {
    const transcript = transcriptRef.current;
    if (!active || !transcript?.clientHeight) return;
    if (restoredTop.current === transcript.scrollTop) return;
    restoredTop.current = undefined;
    follow.current =
      transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight <
      60;
    if (follow.current) readingPositions.delete(thread);
    else readingPositions.set(thread, transcript.scrollTop);
    setShowLatest(!follow.current);
  };
  const returnToLatest = () => {
    const transcript = transcriptRef.current;
    if (!activeRef.current || !transcript) return;
    restoredTop.current = undefined;
    follow.current = true;
    readingPositions.delete(thread);
    transcript.scrollTop = transcript.scrollHeight;
    setShowLatest(false);
  };
  return { follow, showLatest, onScroll, returnToLatest };
}
