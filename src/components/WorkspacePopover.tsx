import { useBrowserSurfaceBarrier } from "../runtime/browser_surface";
import { LIBRARY } from "../runtime/library_strings";
import { CaretDownIcon } from "@phosphor-icons/react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { WorkspacePopoverScope } from "./WorkspacePopoverScope";
import {
  useWorkspacePopupPosition,
  workspacePopupScale,
} from "./useWorkspacePopupPosition";

/** Compact controls share one dismissable, keyboard-accessible popup. */
export function WorkspacePopover({
  label,
  title,
  children,
  disabled = false,
  iconOnly = false,
  className = "",
}: {
  label: ReactNode;
  title: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  disabled?: boolean;
  iconOnly?: boolean;
  className?: string;
}) {
  const [instance, setInstance] = useState<object | null>(null);
  const open = instance !== null;
  const current = useRef<object | null>(null);
  const browserReady = useBrowserSurfaceBarrier(open);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const childPanels = useRef(new Set<HTMLElement>());
  const position = useWorkspacePopupPosition({
    anchorRef: button,
    panelRef: panel,
    open: open && browserReady,
    maximumHeight: 390,
  });
  const portalHost =
    open && typeof document !== "undefined"
      ? (button.current?.closest<HTMLDialogElement>("dialog[open]") ??
        document.body)
      : null;
  const scope = useMemo(
    () => ({
      register(element: HTMLElement) {
        childPanels.current.add(element);
        return () => {
          childPanels.current.delete(element);
        };
      },
    }),
    [],
  );
  const containsChild = (target: EventTarget | null) =>
    [...childPanels.current].some((element) =>
      element.contains(target as Node),
    );
  const contains = (target: EventTarget | null) =>
    Boolean(
      panel.current?.contains(target as Node) ||
      button.current?.contains(target as Node) ||
      containsChild(target),
    );
  const dismiss = () => {
    current.current = null;
    setInstance(null);
  };

  useLayoutEffect(() => {
    if (!open || !browserReady) return;
    const element = panel.current;
    if (!element) return;
    const activeWhenScheduled = document.activeElement;
    const frame = requestAnimationFrame(() => {
      if (
        panel.current !== element ||
        !element.isConnected ||
        document.activeElement !== activeWhenScheduled
      )
        return;
      const candidate = element.querySelector<HTMLElement>(
        "button:not(:disabled):not(.workspace-popup-close), input:not(:disabled), select:not(:disabled), summary",
      );
      const bounds = element.getBoundingClientRect();
      const scaleX = workspacePopupScale(bounds.width, element.offsetWidth);
      const scaleY = workspacePopupScale(bounds.height, element.offsetHeight);
      const top = bounds.top + element.clientTop * scaleY;
      const left = bounds.left + element.clientLeft * scaleX;
      const rect = candidate?.getBoundingClientRect();
      const visible =
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        rect.top >= top &&
        rect.bottom <= top + element.clientHeight * scaleY &&
        rect.left >= left &&
        rect.right <= left + element.clientWidth * scaleX;
      (visible ? candidate : element)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, browserReady]);
  useEffect(() => {
    if (disabled) dismiss();
  }, [disabled]);
  useEffect(() => {
    if (!open || !browserReady) return;
    const outside = (event: Event) => {
      if (!contains(event.target)) dismiss();
    };
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.key !== "Escape" ||
        !contains(document.activeElement)
      )
        return;
      event.preventDefault();
      dismiss();
      button.current?.focus({ preventScroll: true });
    };
    const scroll = (event: Event) => {
      if (
        !panel.current?.contains(event.target as Node) &&
        !containsChild(event.target)
      )
        dismiss();
    };
    window.addEventListener("mousedown", outside);
    window.addEventListener("focusin", outside);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", outside);
      window.removeEventListener("focusin", outside);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("keydown", key);
    };
  }, [open, browserReady]);
  const toggle = () => {
    if (open) dismiss();
    else {
      const next = {};
      current.current = next;
      setInstance(next);
    }
  };
  const finish = () => {
    if (!instance || current.current !== instance) return;
    const active = document.activeElement;
    if (contains(active) || active === document.body)
      button.current?.focus({ preventScroll: true });
    dismiss();
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`workspace-control ${className}${iconOnly ? " workspace-control-icon" : ""}`}
        disabled={disabled}
        title={title}
        aria-label={title}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={toggle}
      >
        {label}
        {!iconOnly && (
          <CaretDownIcon className="workspace-control-chevron" size={11} />
        )}
      </button>
      {open &&
        browserReady &&
        portalHost &&
        createPortal(
          <div
            ref={panel}
            className="workspace-control-panel"
            style={position}
            tabIndex={-1}
            role="dialog"
            aria-label={title}
          >
            <div className="workspace-control-title">
              {title}
              {position.width !== undefined && (
                <button
                  type="button"
                  className="workspace-popup-close icon-button"
                  aria-label={LIBRARY.close}
                  onClick={finish}
                >
                  ×
                </button>
              )}
            </div>
            <WorkspacePopoverScope.Provider
              value={{ ...scope, host: portalHost }}
            >
              {typeof children === "function" ? children(finish) : children}
            </WorkspacePopoverScope.Provider>
          </div>,
          portalHost,
        )}
    </>
  );
}
