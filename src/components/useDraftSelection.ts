import { useLayoutEffect, type RefObject } from "react";
import { composerDrafts, draftTextEdit } from "../runtime/drafts";

type Selection = Pick<
  HTMLTextAreaElement,
  "selectionStart" | "selectionEnd" | "selectionDirection"
> & { owner: string };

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
      } else if (!saved && composerDrafts.isRestoredInput(draft)) {
        area.setSelectionRange(area.value.length, area.value.length);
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
      });
    };
  }, [owner, ref]);
}
