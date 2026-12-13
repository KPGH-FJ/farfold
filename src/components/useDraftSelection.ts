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

function restoredTop(area: HTMLTextAreaElement, saved: Selection) {
  const { scrollTop, scrollHeight, clientHeight, clientWidth } = saved;
  if (!scrollHeight || !clientHeight) return scrollTop;
  const atBottom =
    scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - 1;

  // Only on reflow, measure the prefix at both widths. Scaling the whole
  // draft would also move the caret when only the text below it rewrapped.
  const end =
    saved.selectionDirection === "backward"
      ? saved.selectionStart
      : saved.selectionEnd;
  // The last line may be on screen while the caret is several rows above it.
  if (atBottom && end === area.value.length) return area.scrollHeight;
  if (area.scrollHeight === scrollHeight) return scrollTop;
  if (
    end &&
    clientWidth &&
    area.clientWidth &&
    clientWidth !== area.clientWidth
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
      const before = measure(clientWidth);
      if (before > scrollTop && before <= scrollTop + clientHeight + 1)
        return scrollTop + measure(area.clientWidth) - before;
    } finally {
      probe.value = "";
      probe.remove();
    }
  }
  // A user may have deliberately scrolled away from the selection.
  return atBottom
    ? area.scrollHeight
    : (scrollTop / scrollHeight) * area.scrollHeight;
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
    return () => {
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
