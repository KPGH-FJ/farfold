import "./browser-reading-surface.css";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { PlusIcon, XIcon } from "@phosphor-icons/react";
import type { BrowserWorkspaceClient } from "../runtime/browser_workspace";
import { BrowserTabs } from "../runtime/browser_tabs";
import { BROWSER_WORKSPACE_STRINGS as S } from "../runtime/browser_workspace_strings";
import type {
  RememberedBrowserOpen,
  RememberedBrowserOwner,
  RememberedBrowserPagesClient,
} from "../runtime/browser_remembered";
import { BrowserRememberedPages } from "./BrowserRememberedPages";
import {
  BrowserWorkspacePage,
  type BrowserWorkspaceProps as PageProps,
} from "./BrowserWorkspacePage";

function pageTabAddress(value: string | undefined): URL | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

export interface BrowserWorkspaceProps extends Omit<
  PageProps,
  | "client"
  | "initialPage"
  | "onCloseReady"
  | "presentationSuspended"
  | "rememberedRequest"
  | "onRememberedRequestConsumed"
> {
  client: BrowserWorkspaceClient;
  /** Includes pending native opens, so leaving a task never drops an owner. */
  onOwnersChange?: (ownsPages: boolean) => void;
  rememberedOwner?: RememberedBrowserOwner | null;
  rememberedClient?: RememberedBrowserPagesClient;
}

/** Runtime-only tabs. Page controls and native scopes remain one common implementation. */
export function BrowserWorkspace({
  client,
  taskKey,
  onOwnersChange,
  onStateChange,
  onVisibilityChange,
  rememberedOwner = null,
  rememberedClient,
  ...props
}: BrowserWorkspaceProps) {
  const tabs = useMemo(
    () => new BrowserTabs(client, taskKey),
    [client, taskKey],
  );
  const state = useSyncExternalStore(
    tabs.subscribe,
    tabs.getSnapshot,
    tabs.getSnapshot,
  );
  const visible = props.active && props.visible !== false;
  const tabList = useRef<HTMLDivElement>(null);
  const closeFocus = useRef<{
    id: string;
    button: HTMLButtonElement;
    cancel: () => void;
  } | null>(null);
  const prefix = useId();
  const [rememberedRequest, setRememberedRequest] = useState<{
    tabId: string;
    input: RememberedBrowserOpen;
  } | null>(null);
  const current = useRef({
    taskKey,
    active: props.active,
    visible: props.visible,
    rememberedOwner,
  });
  current.current = {
    taskKey,
    active: props.active,
    visible: props.visible,
    rememberedOwner,
  };
  const openingRemembered = useRef(false);
  const lifetime = useRef(0);
  const callbacks = useRef({
    onOwnersChange,
    onStateChange,
    onVisibilityChange,
  });
  callbacks.current = { onOwnersChange, onStateChange, onVisibilityChange };
  tabs.setActive(visible);
  useLayoutEffect(() => () => closeFocus.current?.cancel(), [tabs, visible]);
  useLayoutEffect(() => {
    const pending = closeFocus.current;
    if (!visible || !pending || state.changing) return;
    pending.cancel();
    const { button } = pending;
    const doc = button.ownerDocument;
    const focused = doc.activeElement;
    if (
      !doc.hasFocus() ||
      (focused !== button &&
        focused !== doc.body &&
        focused !== doc.documentElement)
    )
      return;
    const target = state.tabs.some((tab) => tab.id === pending.id)
      ? button
      : tabList.current?.querySelector<HTMLButtonElement>(
          '[role="tab"][aria-selected="true"]',
        );
    if (target?.isConnected && !target.disabled && target !== focused)
      target.focus();
  }, [state, visible]);
  useEffect(() => {
    ++lifetime.current;
    let live = true;
    let stop: (() => void) | undefined;
    void tabs.start().then((unlisten) => {
      if (live) stop = unlisten;
      else unlisten();
    });
    return () => {
      ++lifetime.current;
      live = false;
      stop?.();
      tabs.retire();
    };
  }, [tabs]);
  const selected = state.tabs.find((tab) => tab.id === state.selected);
  const page = selected?.page ?? null;
  useLayoutEffect(() => {
    const notify = () =>
      callbacks.current.onOwnersChange?.(
        tabs
          .getSnapshot()
          .tabs.some((tab) => !!tab.page || tab.opening || tab.closing),
      );
    // Notify synchronously when open reserves its owner, before a route can
    // unmount this task while the native create reply is still pending.
    const stop = tabs.subscribe(notify);
    notify();
    return stop;
  }, [tabs]);
  useEffect(() => {
    callbacks.current.onStateChange?.(page);
  }, [page]);
  function closeTab(id: string, button: HTMLButtonElement) {
    const now = tabs.getSnapshot();
    if (!visible || now.changing || !now.tabs.some((tab) => tab.id === id))
      return;
    closeFocus.current?.cancel();
    const doc = button.ownerDocument;
    if (doc.activeElement === button) {
      const cancel = () => {
        doc.removeEventListener("focusin", moved, true);
        closeFocus.current = null;
      };
      const moved = (event: FocusEvent) => {
        if (
          event.target !== button &&
          event.target !== doc.body &&
          event.target !== doc.documentElement
        )
          cancel();
      };
      closeFocus.current = { id, button, cancel };
      doc.addEventListener("focusin", moved, true);
    }
    void tabs.close(id);
  }
  const suspended = state.changing || state.failed || !state.ready;
  return (
    <div className="browser-workspace-tabs-shell">
      {props.active && (
        <>
          <div className="browser-workspace-tabs-row">
            <div
              ref={tabList}
              role="tablist"
              aria-label={S.tabs}
              className="browser-workspace-tabs"
              onKeyDown={(event) => {
                const buttons = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>(
                    '[role="tab"]',
                  ),
                );
                const index = buttons.indexOf(
                  event.target as HTMLButtonElement,
                );
                if (index < 0) return;
                const next =
                  event.key === "ArrowRight"
                    ? (index + 1) % buttons.length
                    : event.key === "ArrowLeft"
                      ? (index + buttons.length - 1) % buttons.length
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? buttons.length - 1
                          : -1;
                if (next >= 0) {
                  event.preventDefault();
                  buttons[next]?.focus();
                }
              }}
            >
              {state.tabs.map((tab, index) => {
                const address = tab.page?.localFileName
                  ? null
                  : pageTabAddress(tab.page?.url);
                const neighbors = address
                  ? state.tabs.flatMap((other, position) => {
                      const url = other.page?.localFileName
                        ? null
                        : pageTabAddress(other.page?.url);
                      return url?.host === address.host
                        ? [{ url, position }]
                        : [];
                    })
                  : [];
                const repeatedPath = neighbors.filter(
                  ({ url }) => url.pathname === address?.pathname,
                );
                const caption =
                  address &&
                  (neighbors.length === 1
                    ? address.host
                    : [
                        address.host,
                        address.pathname,
                        repeatedPath.length > 1
                          ? String(
                              repeatedPath.findIndex(
                                ({ position }) => position === index,
                              ) + 1,
                            )
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · "));
                const tabTitle = (entry: typeof tab) =>
                  entry.page?.localFileName || entry.page?.url || S.newTab;
                const baseTitle = tabTitle(tab);
                const siblings = state.tabs.filter(
                  (entry) => tabTitle(entry) === baseTitle,
                );
                const ordinal =
                  siblings.length > 1 ? ` · ${siblings.indexOf(tab) + 1}` : "";
                const title = baseTitle + ordinal;
                const closeBusy = state.changing || tab.closing;
                const holdCloseFocus =
                  closeBusy && closeFocus.current?.id === tab.id;
                return (
                  <div className="browser-workspace-tab" key={tab.id}>
                    <button
                      type="button"
                      role="tab"
                      id={`${prefix}-${tab.id}`}
                      aria-controls={`${prefix}-panel-${tab.id}`}
                      aria-selected={tab.id === state.selected}
                      tabIndex={tab.id === state.selected ? 0 : -1}
                      title={title}
                      aria-label={title}
                      disabled={state.changing || tab.closing}
                      onClick={() => void tabs.select(tab.id)}
                    >
                      <span>{tab.opening ? S.loading : caption || title}</span>
                    </button>
                    <button
                      type="button"
                      className="browser-workspace-tab-close"
                      aria-label={S.closeTab(title)}
                      title={S.close}
                      disabled={closeBusy && !holdCloseFocus}
                      aria-disabled={holdCloseFocus || undefined}
                      onClick={(event) => closeTab(tab.id, event.currentTarget)}
                    >
                      <XIcon size={12} aria-hidden="true" />
                    </button>
                    <span className="browser-workspace-sr-only">
                      {index + 1}
                    </span>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label={S.addTab}
              title={S.addTab}
              disabled={state.changing || !state.ready}
              onClick={() => void tabs.add()}
            >
              <PlusIcon size={16} aria-hidden="true" />
            </button>
            {rememberedClient && (
              <BrowserRememberedPages
                owner={rememberedOwner}
                client={rememberedClient}
                page={page}
                active={
                  props.active &&
                  (props.visible ?? true) &&
                  !state.changing &&
                  !state.failed
                }
                onOpen={async (input) => {
                  if (openingRemembered.current) return false;
                  const expected = current.current;
                  if (
                    expected.taskKey !== input.owner.sessionId ||
                    !expected.active ||
                    expected.visible === false ||
                    expected.rememberedOwner?.sessionId !==
                      input.owner.sessionId ||
                    expected.rememberedOwner.createdAt !== input.owner.createdAt
                  )
                    return false;
                  openingRemembered.current = true;
                  const epoch = lifetime.current;
                  try {
                    const tabId = await tabs.add();
                    const now = current.current;
                    if (
                      epoch !== lifetime.current ||
                      !tabId ||
                      now.taskKey !== expected.taskKey ||
                      !now.active ||
                      now.visible === false ||
                      now.rememberedOwner?.sessionId !==
                        input.owner.sessionId ||
                      now.rememberedOwner.createdAt !== input.owner.createdAt
                    )
                      return false;
                    setRememberedRequest({ tabId, input });
                    return true;
                  } finally {
                    openingRemembered.current = false;
                  }
                }}
              />
            )}
          </div>
          {!state.failed &&
            !state.changing &&
            page &&
            !tabs.isSelected(state.selected) && (
              <div className="browser-tabs-error" role="status">
                {S.waitingSelection}
                <button
                  type="button"
                  onClick={() => void tabs.select(state.selected)}
                >
                  {S.showSelected}
                </button>
              </div>
            )}
          {state.failed && (
            <div className="browser-tabs-error" role="alert">
              {S.selectionFailed}
              <button
                type="button"
                onClick={() => void tabs.select(state.selected)}
              >
                {S.retrySelection}
              </button>
            </div>
          )}
        </>
      )}
      {state.tabs.map((tab) => (
        <div
          key={tab.id}
          id={`${prefix}-panel-${tab.id}`}
          role="tabpanel"
          aria-labelledby={`${prefix}-${tab.id}`}
          hidden={!props.active || state.selected !== tab.id}
          className="browser-workspace-tab-panel"
        >
          <fieldset
            disabled={suspended || tab.closing}
            className="browser-workspace-tab-controls"
          >
            <BrowserWorkspacePage
              {...props}
              taskKey={taskKey}
              client={tabs.pageClient(tab.id)}
              initialPage={tab.page}
              active={props.active && state.selected === tab.id}
              presentationSuspended={suspended}
              htmlRequest={state.selected === tab.id ? props.htmlRequest : null}
              rememberedRequest={
                rememberedRequest?.tabId === tab.id &&
                rememberedRequest.input.owner.sessionId === taskKey &&
                rememberedOwner?.sessionId === taskKey &&
                rememberedRequest.input.owner.createdAt ===
                  rememberedOwner.createdAt
                  ? rememberedRequest.input
                  : null
              }
              onRememberedRequestConsumed={() => {
                setRememberedRequest((value) =>
                  value?.tabId === tab.id ? null : value,
                );
              }}
              toolbar={state.selected === tab.id ? props.toolbar : null}
              onStateChange={(next) => tabs.observe(tab.id, next)}
              onCloseReady={(close) => tabs.registerCloser(tab.id, close)}
              onVisibilityChange={(visible) => {
                if (tabs.getSnapshot().selected === tab.id)
                  callbacks.current.onVisibilityChange?.(visible);
              }}
            />
          </fieldset>
        </div>
      ))}
    </div>
  );
}
