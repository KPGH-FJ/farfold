import { isActivationKey } from "./button_activation";
import { useBrowserSurfaceBarrier } from "../runtime/browser_surface";
import { useRef, type ReactNode, type RefObject } from "react";
import { LIBRARY } from "../runtime/library_strings";
import { useModalDialog, wrapModalTab } from "./useModalDialog";

export function WorkspaceDialog({
  title,
  children,
  onClose,
  returnFocusRef,
  returnFocusWhen,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
  returnFocusWhen?: () => boolean;
  /** In-flight work locks Escape, backdrop and the close control. */
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const browserReady = useBrowserSurfaceBarrier(true);
  const { onCancel, onClick } = useModalDialog({
    dialogRef: ref,
    open: browserReady,
    busy,
    onDismiss: onClose,
    returnFocusRef,
    returnFocusWhen,
    autoFocus: true,
    backdropDismiss: true,
  });
  return (
    <dialog
      className="workspace-dialog"
      ref={ref}
      aria-label={title}
      aria-busy={busy || undefined}
      onCancel={onCancel}
      onClick={onClick}
      onKeyDown={(event) => {
        // showModal can move a held key onto the close or cancel button.
        const { target, key } = event;
        if (
          event.repeat &&
          target instanceof HTMLElement &&
          target.closest("dialog") === event.currentTarget &&
          (key === "Escape" ||
            (target.tagName === "BUTTON" && isActivationKey(key)))
        ) {
          event.preventDefault();
          return;
        }
        wrapModalTab(event);
      }}
    >
      <div className="workspace-dialog-title">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label={LIBRARY.close}
          disabled={busy}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}
