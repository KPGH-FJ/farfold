import { useEffect, useRef } from "react";

/** Follow a review only while it owns focus. */
export function useWorktreeReviewFocus(focusOrigin?: HTMLElement | null) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const section = panel.current;
    const dialog = section?.closest("dialog");
    if (!section || !dialog?.open) return;
    const doc = dialog.ownerDocument,
      origin = focusOrigin ?? doc.activeElement;
    if (!(origin instanceof HTMLElement) || !dialog.contains(origin)) return;
    section.querySelector<HTMLElement>("h3")?.focus();
    return () => {
      const focus = doc.activeElement;
      if (focus !== doc.body && !section.contains(focus)) return;
      queueMicrotask(() => {
        if (
          section.isConnected ||
          !dialog.isConnected ||
          !dialog.open ||
          (doc.activeElement !== focus && doc.activeElement !== doc.body)
        )
          return;
        const target =
          origin.isConnected &&
          dialog.contains(origin) &&
          !origin.matches(":disabled") &&
          origin.getClientRects().length
            ? origin
            : dialog.querySelector<HTMLElement>(
                ".worktree-list-heading button:not(:disabled)",
              );
        target?.focus({ preventScroll: !focusOrigin });
      });
    };
  }, []);
  return panel;
}
