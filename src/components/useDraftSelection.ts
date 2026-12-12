import { useLayoutEffect, type RefObject } from "react";
import { composerDrafts, type ComposerDraft } from "../runtime/drafts";

type Selection = Pick<
  HTMLTextAreaElement,
  "selectionStart" | "selectionEnd" | "selectionDirection"
> & { owner: string };

// A route can unmount while its draft remains live. Keep only offsets with
// that exact draft, never a copy of its text or a reference to the old DOM.
const selections = new WeakMap<ComposerDraft, Selection>();

export function useDraftSelection(
  owner: string,
  ref: RefObject<HTMLTextAreaElement | null>,
) {
  useLayoutEffect(() => {
    const area = ref.current;
    if (!area) return;
    const draft = composerDrafts.read(owner);
    const saved = selections.get(draft);
    if (saved?.owner === owner && area.value === draft.text) {
      area.setSelectionRange(
        saved.selectionStart,
        saved.selectionEnd,
        saved.selectionDirection,
      );
    }
    return () => {
      // Typing replaces the draft object. Read the final one before detach.
      const current = composerDrafts.read(owner);
      if (!current.text || current.text !== area.value) return;
      const { selectionStart, selectionEnd, selectionDirection } = area;
      selections.set(current, {
        owner,
        selectionStart,
        selectionEnd,
        selectionDirection,
      });
    };
  }, [owner, ref]);
}
