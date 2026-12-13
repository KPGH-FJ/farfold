import { useLayoutEffect, type RefObject } from "react";
import { composerDrafts, draftTextEdit } from "../runtime/drafts";

type Selection = Pick<
  HTMLTextAreaElement,
  | "selectionStart"
  | "selectionEnd"
  | "selectionDirection"
  | "scrollTop"
  | "scrollHeight"
  | "clientHeight"
  | "clientWidth"
> & { owner: string };

// Typing can reveal the last glyph while leaving part of the padding and
// line spacing below the viewport. Don't extend this to another text row.
function lastLineVisible(area: HTMLTextAreaElement, gap: number) {
  if (gap <= 1) return true;
  const style = area.ownerDocument.defaultView?.getComputedStyle(area);
  if (!style) return false;
  const leading = parseFloat(style.lineHeight) - parseFloat(style.fontSize);
  return gap <= parseFloat(style.paddingBottom) + leading / 2;
}

function withPrefixHeight(
  area: HTMLTextAreaElement,
  end: number,
  read: (measure: (width: number) => number) => number | undefined,
) {
  const probe = area.ownerDocument.createElement("textarea");
  probe.className = area.className;
  probe.disabled = true;
  probe.spellcheck = false;
  probe.style.cssText =
    "position:absolute;visibility:hidden;overflow:hidden;height:0;min-height:0;pointer-events:none";
  probe.value = area.value.slice(0, end);
  const measure = (width: number) => {
    probe.style.width = width + "px";
    return probe.scrollHeight;
  };
  try {
    area.after(probe);
    return read(measure);
  } finally {
    probe.value = "";
    probe.remove();
  }
}

function restoredTop(area: HTMLTextAreaElement, saved: Selection) {
  const { scrollTop, scrollHeight, clientHeight, clientWidth } = saved;
  if (!scrollHeight || !clientHeight) return scrollTop;
  const gap = scrollHeight - clientHeight - scrollTop;
  const atBottom = scrollTop > 0 && gap <= 1;

  // Only on reflow, measure the prefix at both widths. Scaling the whole
  // draft would also move the caret when only the text below it rewrapped.
  const end =
    saved.selectionDirection === "backward"
      ? saved.selectionStart
      : saved.selectionEnd;
  // The last line may be on screen while the caret is several rows above it.
  if (atBottom && end === area.value.length) return area.scrollHeight;
  if (area.scrollHeight === scrollHeight) return scrollTop;
  if (saved.selectionStart === area.textLength && lastLineVisible(area, gap))
    return area.scrollHeight - clientHeight - gap;
  if (
    end &&
    clientWidth &&
    area.clientWidth &&
    clientWidth !== area.clientWidth
  ) {
    const anchored = withPrefixHeight(area, end, (measure) => {
      const before = measure(clientWidth);
      if (before > scrollTop && before <= scrollTop + clientHeight + 1)
        return scrollTop + measure(area.clientWidth) - before;
    });
    if (anchored !== undefined) return anchored;
  }
  // A user may have deliberately scrolled away from the selection.
  return atBottom
    ? area.scrollHeight
    : (scrollTop / scrollHeight) * area.scrollHeight;
}

// An incoming request leaves less room above the queue. Reveal only a
// previously visible line that would be cut off by the new lower edge.
function revealClippedCaret(area: HTMLTextAreaElement, oldHeight: number) {
  if (!area.selectionStart || area.scrollHeight <= area.clientHeight) return;
  const style = area.ownerDocument.defaultView?.getComputedStyle(area);
  if (!style) return;
  const bottom = withPrefixHeight(
    area,
    area.selectionStart,
    (measure) => measure(area.clientWidth) - parseFloat(style.paddingBottom),
  );
  if (bottom === undefined) return;
  const previous = bottom - area.scrollTop;
  const leading =
    (parseFloat(style.lineHeight) - parseFloat(style.fontSize)) / 2;
  if (previous <= oldHeight + leading && previous > area.clientHeight + leading)
    area.scrollTop = bottom - area.clientHeight;
}

function followCaretOnResize(area: HTMLTextAreaElement, saved?: Selection) {
  if (typeof ResizeObserver === "undefined") return;
  let width = saved?.clientWidth ?? 0;
  let height = saved?.clientHeight ?? 0;
  let gap = saved
    ? Math.max(0, saved.scrollHeight - height - saved.scrollTop)
    : 0;
  const remember = () => {
    // Scroll anchoring can fire before the resize callback.
    if (area.clientWidth === width && area.clientHeight === height)
      gap = Math.max(0, area.scrollHeight - area.clientHeight - area.scrollTop);
  };
  const observer = new ResizeObserver(() => {
    const nextWidth = area.clientWidth;
    const nextHeight = area.clientHeight;
    if (
      nextWidth &&
      nextHeight &&
      (nextWidth < width || nextHeight < height) &&
      area.ownerDocument.activeElement === area &&
      area.selectionStart === area.selectionEnd
    ) {
      if (area.selectionStart === area.textLength) {
        if (lastLineVisible(area, gap))
          area.scrollTop = area.scrollHeight - area.clientHeight - gap;
      } else if (nextWidth === width && nextHeight < height) {
        revealClippedCaret(area, height);
      }
    }
    width = nextWidth;
    height = nextHeight;
    remember();
  });
  observer.observe(area);
  area.addEventListener("scroll", remember);
  return () => {
    observer.disconnect();
    area.removeEventListener("scroll", remember);
  };
}

// A route can unmount while its draft remains live. Keep only offsets with
// that text edit, never a copy of its text or a reference to the old DOM.
const selections = new WeakMap<object, Selection>();

export function useDraftSelection(
  owner: string,
  ref: RefObject<HTMLTextAreaElement | null>,
) {
  useLayoutEffect(() => {
    const area = ref.current;
    if (!area) return;
    const draft = composerDrafts.read(owner);
    const saved = selections.get(draftTextEdit(draft));
    if (area.value === draft.text) {
      if (saved?.owner === owner) {
        area.setSelectionRange(
          saved.selectionStart,
          saved.selectionEnd,
          saved.selectionDirection,
        );
        area.scrollTop = restoredTop(area, saved);
      } else if (!saved && composerDrafts.isRestoredInput(draft)) {
        area.setSelectionRange(area.value.length, area.value.length);
        area.scrollTop = area.scrollHeight;
      }
    }
    const stopFollowing = followCaretOnResize(
      area,
      saved?.owner === owner && area.value === draft.text ? saved : undefined,
    );
    return () => {
      stopFollowing?.();
      // Typing replaces the draft object. Read the final one before detach.
      const current = composerDrafts.read(owner);
      if (!current.text || current.text !== area.value) return;
      const { selectionStart, selectionEnd, selectionDirection } = area;
      selections.set(draftTextEdit(current), {
        owner,
        selectionStart,
        selectionEnd,
        selectionDirection,
        scrollTop: area.scrollTop,
        scrollHeight: area.scrollHeight,
        clientWidth: area.clientWidth,
        clientHeight: area.clientHeight,
      });
    };
  }, [owner, ref]);
}
