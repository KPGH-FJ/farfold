import { useBrowserSurfaceBarrier } from "../runtime/browser_surface";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useWorkspacePopupPosition } from "./useWorkspacePopupPosition";
import { LIBRARY } from "../runtime/library_strings";

const focusable =
  "button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], [tabindex]";
const visible = (element: HTMLElement | null): element is HTMLElement =>
  Boolean(
    element?.isConnected &&
    !element.closest("[hidden], [inert]") &&
    element.getClientRects().length,
  );
const controls = (element: HTMLElement) =>
  Array.from(element.querySelectorAll<HTMLElement>(focusable)).filter(
    (control) =>
      visible(control) &&
      !control.matches(":disabled") &&
      control.tabIndex >= 0,
  );

export function WorkspaceActionMenu({
  anchor,
  title,
  children,
  onClose,
}: {
  anchor: HTMLElement | null;
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const browserReady = useBrowserSurfaceBarrier(true);
  const close = useRef(onClose);
  const activeAnchor = useRef(anchor);
  close.current = onClose;
  activeAnchor.current = anchor;
  // A native modal makes body-level siblings inert, including other portals.
  const dialog = anchor?.closest<HTMLDialogElement>("dialog[open]");
  const position = useWorkspacePopupPosition({
    anchor,
    panelRef: panel,
    open: browserReady && visible(anchor),
    align: "end",
  });
  const compact = position.width !== undefined;
  useLayoutEffect(() => {
    if (!browserReady) return;
    if (!visible(anchor)) {
      close.current();
      return;
    }
    const element = panel.current;
    if (
      element &&
      position.visibility === "visible" &&
      (document.activeElement === anchor ||
        document.activeElement === document.body ||
        element.contains(document.activeElement))
    )
      (
        controls(element).find((control) => !control.dataset?.menuClose) ??
        element
      ).focus({ preventScroll: true });
  }, [anchor, browserReady, position.visibility]);
  useEffect(() => {
    if (!browserReady) return;
    const current = panel.current;
    const outside = (event: MouseEvent) => {
      if (
        !current?.contains(event.target as Node) &&
        !anchor?.contains(event.target as Node)
      )
        close.current();
    };
    const dismiss = () => close.current();
    const scroll = (event: Event) => {
      if (!current?.contains(event.target as Node)) dismiss();
    };
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (!visible(anchor)) {
        dismiss();
        return;
      }
      if (!current?.contains(document.activeElement)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      }
      if (event.key === "Tab") {
        const available = controls(current);
        const edge = event.shiftKey ? available[0] : available.at(-1);
        if (
          !available.length ||
          document.activeElement === edge ||
          document.activeElement === current
        ) {
          event.preventDefault();
          (event.shiftKey ? available.at(-1) : available[0])?.focus();
        }
      }
    };
    window.addEventListener("mousedown", outside);
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", scroll, true);
    return () => {
      window.removeEventListener("mousedown", outside);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", scroll, true);
      if (
        activeAnchor.current === anchor &&
        visible(anchor) &&
        (current?.contains(document.activeElement) ||
          document.activeElement === document.body)
      )
        anchor.focus({ preventScroll: true });
    };
  }, [anchor, browserReady]);
  if (!browserReady) return null;
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      tabIndex={-1}
      aria-label={title}
      className="workspace-action-menu"
      data-presentation={compact ? "sheet" : undefined}
      style={position}
    >
      {compact && (
        <div className="workspace-action-caption">
          <strong>{title}</strong>
          <button
            type="button"
            className="icon-button"
            data-menu-close="true"
            aria-label={LIBRARY.close}
            onClick={onClose}
          >
            ×
          </button>
        </div>
      )}
      {children}
    </div>,
    dialog ?? document.body,
  );
}
