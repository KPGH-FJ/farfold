import { useLayoutEffect, useRef } from "react";

export function fitSuggestions(menu: HTMLDivElement) {
  const anchor = menu.offsetParent?.getBoundingClientRect();
  if (!anchor) return;
  const frame = menu
    .closest(".thread-main, .empty-wrap")
    ?.getBoundingClientRect();
  const height = menu.ownerDocument.documentElement.clientHeight;
  // Leave space for the gap at the anchor and at the edge of the scroll area.
  const above = anchor.top - Math.max(0, frame?.top ?? 0) - 12;
  const below = Math.min(height, frame?.bottom ?? height) - anchor.bottom - 12;
  const openBelow = above < 100 && below > above;
  menu.toggleAttribute("data-below", openBelow);
  menu.style.maxHeight = `${Math.max(0, Math.min(240, openBelow ? below : above))}px`;

  const selected = menu.querySelector(".pm.on");
  if (!selected) return;
  const bounds = menu.getBoundingClientRect();
  const row = selected.getBoundingClientRect();
  // scrollIntoView would also move the transcript or the surrounding editor.
  if (row.top < bounds.top + 5) menu.scrollTop += row.top - bounds.top - 5;
  else if (row.bottom > bounds.bottom - 5)
    menu.scrollTop += row.bottom - bounds.bottom + 5;
}

export function useSuggestionMenu(
  kind: "command" | "file" | null,
  index: number,
  count: number,
) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!kind || !menu) return;
    const update = () => fitSuggestions(menu);
    const onScroll = (event: Event) => {
      if (
        event.target instanceof Element &&
        event.target.contains(menu) &&
        event.target !== menu
      )
        update();
    };
    const observer = new ResizeObserver(update);
    if (menu.parentElement) observer.observe(menu.parentElement);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", update);
    };
  }, [kind]);
  useLayoutEffect(() => {
    if (kind && ref.current) fitSuggestions(ref.current);
  }, [kind, index, count]);
  return ref;
}
