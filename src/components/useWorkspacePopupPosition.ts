import { useLayoutEffect, useState, type RefObject } from "react";

type Position = {
  top: number;
  left: number;
  maxWidth?: number;
  maxHeight?: number;
  width?: number;
  visibility: "hidden" | "visible";
};

const hidden: Position = {
  top: 0,
  left: 0,
  visibility: "hidden",
};
const GUTTER = 12;
const GAP = 8;
const COMPACT_WIDTH = 560;

function popupBounds(view: Window, dialog?: HTMLElement | null) {
  const viewport = view.visualViewport;
  const x = viewport?.offsetLeft ?? 0;
  const y = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? view.innerWidth;
  const height = viewport?.height ?? view.innerHeight;
  const modal = dialog?.getBoundingClientRect();
  return {
    left: Math.max(x, modal?.left ?? x) + GUTTER,
    top: Math.max(y, modal?.top ?? y) + GUTTER,
    right: Math.min(x + width, modal?.right ?? x + width) - GUTTER,
    bottom: Math.min(y + height, modal?.bottom ?? y + height) - GUTTER,
    width,
  };
}

export function workspacePopupScale(visualSize: number, layoutSize: number) {
  return visualSize > 0 && layoutSize > 0 ? visualSize / layoutSize : 1;
}

/** The panel is fixed in its portal. Convert viewport measurements to its CSS pixels. */
export function useWorkspacePopupPosition({
  anchorRef,
  anchor,
  panelRef,
  open,
  align = "start",
  maximumHeight = Infinity,
}: {
  anchorRef?: RefObject<HTMLElement | null>;
  anchor?: HTMLElement | null;
  panelRef: RefObject<HTMLDivElement | null>;
  open: boolean;
  align?: "start" | "end";
  maximumHeight?: number;
}) {
  const [position, setPosition] = useState<Position>(hidden);
  useLayoutEffect(() => {
    const trigger = anchorRef?.current ?? anchor;
    const panel = panelRef.current;
    if (!open || !trigger || !panel) {
      setPosition(hidden);
      return;
    }
    const view = window;
    const dialog = trigger.closest<HTMLElement>("dialog[open]");
    const viewport = view.visualViewport;

    const measure = () => {
      const rect = trigger.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      const scale =
        panel.offsetWidth > 0 && box.width > 0
          ? workspacePopupScale(box.width, panel.offsetWidth)
          : workspacePopupScale(rect.width, trigger.offsetWidth);
      const bounds = popupBounds(view, dialog);
      const availableWidth = bounds.right - bounds.left;
      const availableHeight = bounds.bottom - bounds.top;
      if (availableWidth <= 0 || availableHeight <= 0) return;
      const compact = bounds.width / scale <= COMPACT_WIDTH;
      const naturalHeight = Math.min(
        maximumHeight * scale,
        Math.max(
          box.height,
          (panel.scrollHeight +
            (panel.offsetHeight - panel.clientHeight || 0)) *
            scale,
        ),
      );
      const above = Math.max(0, rect.top - bounds.top - GAP);
      const below = Math.max(0, bounds.bottom - rect.bottom - GAP);
      const downward = below >= naturalHeight || below >= above;
      const sideHeight = downward ? below : above;
      const overlap = sideHeight < Math.min(naturalHeight, 76);
      const height = Math.min(
        maximumHeight * scale,
        compact || overlap ? availableHeight : sideHeight,
      );
      const shown = Math.min(height, naturalHeight);
      const width = compact
        ? availableWidth
        : Math.min(box.width, availableWidth);
      const anchorRight = rect.left + rect.width;
      const left = align === "end" ? anchorRight - width : rect.left;
      const top = compact
        ? bounds.bottom - shown
        : overlap
          ? rect.top
          : downward
            ? rect.bottom + GAP
            : rect.top - shown - GAP;
      const next: Position = {
        top: Math.max(bounds.top, Math.min(top, bounds.bottom - shown)) / scale,
        left:
          (compact
            ? bounds.left
            : Math.max(bounds.left, Math.min(left, bounds.right - width))) /
          scale,
        maxWidth: availableWidth / scale,
        maxHeight: height / scale,
        width: compact ? availableWidth / scale : undefined,
        visibility: "visible",
      };
      setPosition((old) =>
        (Object.keys(next) as (keyof Position)[]).every(
          (key) => old[key] === next[key],
        )
          ? old
          : next,
      );
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    for (const element of [trigger, panel, panel.firstElementChild, dialog]) {
      if (element) observer?.observe(element);
    }
    view.addEventListener("resize", measure);
    viewport?.addEventListener("resize", measure);
    viewport?.addEventListener("scroll", measure);
    return () => {
      observer?.disconnect();
      view.removeEventListener("resize", measure);
      viewport?.removeEventListener("resize", measure);
      viewport?.removeEventListener("scroll", measure);
    };
  }, [anchor, anchorRef, panelRef, open, align, maximumHeight]);
  return position;
}
