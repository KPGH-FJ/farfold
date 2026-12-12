import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SidebarSimpleIcon } from "@phosphor-icons/react";
import { LIBRARY } from "../runtime/library_strings";
import { browserSurfaceGuard } from "../runtime/browser_surface";

const NARROW_NAVIGATION = "(max-width: 720px)";
function narrowNavigationMatches() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.(NARROW_NAVIGATION)?.matches === true
  );
}
function subscribeToNavigationWidth(change: () => void) {
  const media =
    typeof window === "undefined"
      ? null
      : window.matchMedia?.(NARROW_NAVIGATION);
  media?.addEventListener("change", change);
  return () => media?.removeEventListener("change", change);
}

export function useWorkspaceNavigation() {
  const [sidebarOpen, setSidebarOpen] = useState(
    () => !narrowNavigationMatches(),
  );
  const narrowLayout = useSyncExternalStore(
    subscribeToNavigationWidth,
    narrowNavigationMatches,
    () => false,
  );
  const navigationOnly = narrowLayout && sidebarOpen;
  const navigationRoot = useRef<HTMLDivElement>(null);
  const pendingNavigationFocus = useRef<"sidebar" | "toggle" | null>(null);
  const openState = useRef(sidebarOpen);
  openState.current = sidebarOpen;
  useEffect(() => {
    setSidebarOpen(!narrowLayout);
  }, [narrowLayout]);
  useEffect(() => {
    const target = pendingNavigationFocus.current;
    if (target === null || (target === "sidebar") !== sidebarOpen) return;
    pendingNavigationFocus.current = null;
    const selector =
      target === "sidebar"
        ? ".product-brand > button"
        : "[data-navigation-toggle]";
    const controls =
      navigationRoot.current?.querySelectorAll<HTMLButtonElement>(selector);
    if (controls)
      Array.from(controls)
        .find((button) => button.getClientRects().length > 0)
        ?.focus({ preventScroll: true });
  }, [sidebarOpen]);
  const changeNavigation = (requested?: boolean) =>
    browserSurfaceGuard.runLatest(() => {
      const open = requested ?? !openState.current;
      openState.current = open;
      pendingNavigationFocus.current = open ? "sidebar" : "toggle";
      setSidebarOpen(open);
    });
  const navToggle = !sidebarOpen ? (
    <button
      type="button"
      className="icon-button"
      aria-label={LIBRARY.expandNav}
      aria-expanded={false}
      data-navigation-toggle
      onClick={() => changeNavigation(true)}
    >
      <SidebarSimpleIcon size={20} />
    </button>
  ) : null;
  const revealRoute = () => {
    if (!narrowNavigationMatches()) return;
    openState.current = false;
    setSidebarOpen(false);
  };
  const fromSidebar =
    <Args extends unknown[]>(action: (...args: Args) => void) =>
    (...args: Args) => {
      revealRoute();
      action(...args);
    };
  return {
    root: navigationRoot,
    narrow: narrowLayout,
    only: navigationOnly,
    open: sidebarOpen,
    toggle: navToggle,
    startHeader: navToggle && (
      <header className="workspace-topbar start-context">{navToggle}</header>
    ),
    select: fromSidebar,
    revealRoute,
    toggleFromMenu: () => changeNavigation(),
    collapse: () => changeNavigation(false),
  };
}
