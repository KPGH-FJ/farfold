import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowLeft,
  ArrowsClockwise,
  MagnifyingGlass,
  Plus,
  SlidersHorizontal,
  X,
} from "@phosphor-icons/react";
import type { AgentCardModel, AgentsState } from "../runtime/agents";
import type { ComposerDraft } from "../runtime/drafts";
import {
  agentDirectoryDescription,
  matchesAgentDirectory,
  isAgentPresentable,
  presentableAgents,
  type DirectoryCategory,
} from "../runtime/agent_directory";
import {
  authenticationRequired,
  authenticationActivity,
  useAuthentication,
} from "../runtime/authentication";
import { authActive } from "../runtime/auth_activity";
import {
  allowAutomaticConnection,
  isAutomaticConnectionAllowed,
  subscribeConnectionIntent,
} from "../runtime/connection_intent";
import { useConnectionHold } from "../runtime/connection_hold";
import { PREPARATION_ACTION_STRINGS as C } from "../runtime/preparation_action_strings";
import { agentStatus } from "../runtime/agent_status";
import { isMyAgent } from "../runtime/my_agents";
import { ACCESS_STRINGS as S } from "../runtime/access_strings";
import { STRINGS } from "../runtime/strings";
import { ERROR_STRINGS } from "../runtime/error_strings";
import { programProgress } from "../runtime/program_progress";
import { AgentDetails } from "./AgentDetails";
import { AgentLogo } from "./AgentLogo";
import { ResumeDraftButton } from "./ResumeDraftButton";
import {
  AgentSetup,
  initialAgentSetupProgress,
  type AgentSetupProgress,
  type AgentSetupSelection,
} from "./AgentSetup";
import "../agent-hub.css";
import "../agent-redesign.css";
import "../agent-directory-presentation.css";
import { AGENT_REDESIGN as U } from "../runtime/agent_redesign_strings";
import {
  preparationFor,
  pendingPreparationRead,
  preparationProgram,
  usePreparationChanges,
} from "../runtime/agent_preparation";
import {
  listCredentials,
  subscribeCredentialChanges,
  type ServiceEditRequest,
} from "../runtime/credentials";
import {
  setupStorage,
  useSetupStorage,
  SETUP_STORAGE_STRINGS,
} from "../runtime/setup_storage";
import {
  locateAgentRepair,
  type AgentRepairRequest,
  type ConversationRepairContext,
} from "../runtime/agent_repair";

export interface AgentPreparationContext {
  agentId?: string;
  cwd: string;
  selection?: AgentSetupSelection;
  returnLabel?: string;
  locationLabel?: string;
  useDraftDirectory?: boolean;
  repair?: AgentRepairRequest;
  conversation?: ConversationRepairContext;
  /** Prepare a separate draft choice and return to its unchanged origin. */
  preserveOrigin?: boolean;
  applyToDraft?: (selection: AgentSetupSelection) => boolean;
}
export interface AgentHubSurface {
  selected: string | null;
  detail: string | null;
  intent: "use" | "manage";
  view: "discover" | "added";
  query: string;
  source: string;
  availability: string;
  category?: DirectoryCategory;
}
export interface AgentHubOrigin {
  target: string | null;
  intent: "use" | "manage";
  directoryView: "discover" | "added";
  context?: AgentPreparationContext;
  surface?: AgentHubSurface;
  draft: ComposerDraft | null;
}

export function preparationProgressKey(
  agentId: string,
  context?: AgentPreparationContext,
): string {
  return JSON.stringify([
    agentId,
    context?.cwd ?? null,
    context?.agentId === agentId ? (context.selection ?? null) : null,
  ]);
}
function progressDirectory(scope: string, fallback?: string) {
  try {
    const value: unknown = JSON.parse(scope);
    if (Array.isArray(value) && value[1] === null) return undefined;
    return Array.isArray(value) && typeof value[1] === "string"
      ? value[1]
      : fallback;
  } catch {
    return fallback;
  }
}

export interface AgentHubProps {
  preparationContext?: AgentPreparationContext;
  agents: AgentsState;
  /** Conversation history membership, part of the shared "我的 Agent" rule. */
  historyAgentIds?: ReadonlySet<string>;
  onReturn: () => void;
  returnToDraftOnClose?: boolean;
  onResumeDraft?: () => void;
  onStart: (
    agentId: string,
    selection?: AgentSetupSelection,
    destination?: "new-conversation",
  ) => void;
  onOpenApi: (edit?: ServiceEditRequest) => void;
  onCustom?: (opener: HTMLButtonElement) => void;
  onImport?: (agentId: string, opener?: HTMLElement) => void;
  onOpenConversation?: (threadKey: string) => void;
  initialAgentId?: string | null;
  initialIntent?: "use" | "manage";
  initialView?: "discover" | "added";
  requestRevision?: number;
  returnLabel?: string;
  restoredState?: AgentHubSurface;
  onStateChange?: (state: AgentHubSurface) => void;
  active?: boolean;
}

export function agentSourceLabel(card: AgentCardModel) {
  return card.custom
    ? S.custom
    : card.source === "discovered" || card.status === "discovered"
      ? S.local
      : S.registry;
}

const NO_HISTORY: ReadonlySet<string> = new Set();

export function AgentHub({
  agents,
  historyAgentIds = NO_HISTORY,
  onReturn,
  returnToDraftOnClose = false,
  onResumeDraft,
  onStart,
  onOpenApi,
  onCustom,
  onImport,
  onOpenConversation,
  initialAgentId,
  initialIntent = "use",
  initialView = "discover",
  requestRevision = 0,
  returnLabel = S.returnConversation,
  restoredState,
  onStateChange,
  preparationContext,
  active = true,
}: AgentHubProps) {
  const [view, setView] = useState<"discover" | "added">(
    restoredState?.view ?? initialView,
  );
  const [query, setQuery] = useState(restoredState?.query ?? "");
  const [category, setCategory] = useState<DirectoryCategory>(
    restoredState?.category ?? "全部",
  );
  const searchInput = useRef<HTMLInputElement>(null);
  const scopeFilters = useRef<
    Partial<Record<typeof view, { query: string; category: DirectoryCategory }>>
  >({});
  function switchScope(next: typeof view) {
    if (next === view) return;
    scopeFilters.current[view] = { query, category };
    const saved = scopeFilters.current[next];
    setView(next);
    setQuery(saved?.query ?? "");
    setCategory(saved?.category ?? "全部");
  }
  const [detail, setDetail] = useState<string | null>(null);
  const detailReturnFocus = useRef<HTMLElement | null>(null);
  const preparationReturnFocus = useRef<HTMLElement | null>(null);
  const preparationFocusEntry = useRef<string | null>(null);
  const [selected, setSelected] = useState<string | null>(
    initialAgentId ?? null,
  );
  const [intent, setIntent] = useState<"use" | "manage">(initialIntent);
  const [conversationProgress, setConversationProgress] = useState<
    Record<string, AgentSetupProgress>
  >({});
  const appliedRepair = useRef<string | null>(null);
  const seenEntry = useRef<string | null>(null);
  const navigationRevision = useRef(0);
  const liveEntry = useRef({ active, entry: "" });
  const currentCards = useRef(agents.cards);
  currentCards.current = agents.cards;
  const isCurrentCandidate = (id: string) =>
    currentCards.current.some(
      (card) => card.id === id && isAgentPresentable(card),
    );
  const [, showAccountProgress] = useState(0);
  const accountIds = agents.cards
    .map((card) => card.id)
    .sort()
    .join("\n");
  useEffect(() => {
    const off = agents.cards.map((card) =>
      authenticationActivity(card.id).subscribe(() =>
        showAccountProgress((revision) => revision + 1),
      ),
    );
    return () => off.forEach((unsubscribe) => unsubscribe());
  }, [accountIds]);
  const accountInProgress = (card: AgentCardModel) =>
    authActive(authenticationActivity(card.id).getSnapshot());
  const configuring = (card: AgentCardModel) =>
    authenticationActivity(card.id).getSnapshot()?.operation.kind ===
    "preparation";
  const setup = useSetupStorage();
  useEffect(() => {
    if (active)
      onStateChange?.({
        selected,
        detail,
        intent,
        view,
        query,
        category,
        source: "all",
        availability: "all",
      });
  }, [active, selected, detail, intent, view, query, category, onStateChange]);
  usePreparationChanges();
  const authentication = useAuthentication();
  useSyncExternalStore(
    subscribeConnectionIntent,
    () =>
      agents.cards
        .filter((card) => !isAutomaticConnectionAllowed(card.id))
        .map((card) => card.id)
        .join("\n"),
    () => "",
  );
  const added = (card: AgentCardModel) => isMyAgent(card, historyAgentIds);
  const entryKey = JSON.stringify([
    initialAgentId,
    initialIntent,
    initialView,
    requestRevision,
    preparationContext,
  ]);
  if (preparationFocusEntry.current !== entryKey) {
    preparationFocusEntry.current = entryKey;
    preparationReturnFocus.current = null;
  }
  const effectiveIntent =
    seenEntry.current === entryKey
      ? intent
      : (restoredState?.intent ?? initialIntent);
  const effectiveSelected =
    seenEntry.current === entryKey
      ? selected
      : restoredState
        ? restoredState.selected
        : (initialAgentId ?? null);
  const selectedCard = agents.cards.find(
    (card) => card.id === effectiveSelected,
  );
  const detailCard = agents.cards.find(
    (card) =>
      card.id ===
      (seenEntry.current === entryKey
        ? detail
        : (restoredState?.detail ?? null)),
  );
  useConnectionHold(
    active && !selectedCard && detailCard ? { agentId: detailCard.id } : null,
  );
  const conversationFor = (agentId: string) =>
    effectiveIntent === "manage" && preparationContext?.agentId === agentId
      ? preparationContext.conversation
      : undefined;
  const preservesOrigin = (agentId: string) =>
    preparationContext?.agentId === agentId &&
    !!preparationContext.preserveOrigin;
  const draftReviewFor = (agentId: string) =>
    preparationContext?.agentId === agentId
      ? preparationContext.applyToDraft
      : undefined;
  const localProgress = (agentId: string) =>
    !!conversationFor(agentId) ||
    preservesOrigin(agentId) ||
    !!draftReviewFor(agentId);
  const progressKey = (agentId: string) =>
    draftReviewFor(agentId)
      ? JSON.stringify([
          agentId,
          preparationContext!.cwd,
          "draft",
          requestRevision,
        ])
      : conversationFor(agentId)
        ? JSON.stringify([
            agentId,
            preparationContext!.cwd,
            "conversation",
            conversationFor(agentId)!.key,
          ])
        : preservesOrigin(agentId) || preparationContext?.useDraftDirectory
          ? preparationProgressKey(agentId, preparationContext)
          : setupStorage.scope(
              agentId,
              preparationProgressKey(agentId, preparationContext),
            );
  const setupIntent = (agentId: string) =>
    draftReviewFor(agentId)
      ? "use"
      : conversationFor(agentId) || preservesOrigin(agentId)
        ? "manage"
        : setupStorage.completed(agentId) &&
            (entrySelection(agentId) ||
              setupStorage.confirmedSelection(agentId))
          ? effectiveIntent
          : "use";
  const entrySelection = (agentId: string) =>
    !preparationContext?.conversation && preparationContext?.agentId === agentId
      ? preparationContext.selection
      : undefined;
  const newSelection = (agentId: string) =>
    entrySelection(agentId) ?? setupStorage.confirmedSelection(agentId);
  const progressFor = (card: AgentCardModel): AgentSetupProgress => {
    const stored = localProgress(card.id)
      ? conversationProgress[progressKey(card.id)]
      : setup.progress[progressKey(card.id)];
    const selection = conversationFor(card.id)
      ? undefined
      : newSelection(card.id);
    if (stored)
      return !stored.selection && selection
        ? {
            ...stored,
            selection,
            choice: selection.service
              ? "api"
              : stored.choice === "api"
                ? "existing"
                : stored.choice,
          }
        : stored;
    return {
      ...initialAgentSetupProgress(selection, card.status === "connected"),
      ...(setupIntent(card.id) === "manage" ? { step: 1 } : {}),
      ...(!conversationFor(card.id) &&
      setupStorage.completed(card.id) &&
      !newSelection(card.id)
        ? { step: 2 }
        : {}),
    };
  };
  const rememberProgress = (agentId: string, progress: AgentSetupProgress) => {
    const scope = progressKey(agentId);
    if (localProgress(agentId)) {
      setConversationProgress((previous) => ({
        ...previous,
        [scope]: progress,
      }));
    } else {
      setupStorage.remember(agentId, scope, progress, {
        preservePending: preparationContext?.useDraftDirectory,
      });
    }
  };
  useEffect(() => {
    if (
      active &&
      setup.ready &&
      selectedCard &&
      !localProgress(selectedCard.id) &&
      !setup.progress[progressKey(selectedCard.id)]
    )
      rememberProgress(selectedCard.id, progressFor(selectedCard));
  }, [active, setup.ready, selectedCard?.id, intent, preparationContext]);
  useEffect(() => {
    if (
      !active ||
      !setup.ready ||
      restoredState ||
      appliedRepair.current === entryKey
    )
      return;
    const card = agents.cards.find((item) => item.id === initialAgentId);
    const repair =
      preparationContext?.agentId === card?.id
        ? preparationContext?.repair
        : undefined;
    if (!card || !repair) return;
    appliedRepair.current = entryKey;
    rememberProgress(card.id, locateAgentRepair(progressFor(card), repair));
  }, [active, setup.ready, entryKey, agents.cards]);
  liveEntry.current = { active, entry: entryKey };
  const prepare = (
    agentId: string,
    nextIntent: "use" | "manage" = "use",
    opener?: HTMLElement | null,
  ) => {
    if (!isCurrentCandidate(agentId)) return;
    preparationReturnFocus.current = opener ?? null;
    navigationRevision.current++;
    setDetail(null);
    setIntent(nextIntent);
    setSelected(agentId);
  };
  const closePreparation = (
    agentId: string,
    reason?: "confirmed-auth-cancel",
  ) => {
    navigationRevision.current++;
    setSelected(null);
    if (
      (reason === "confirmed-auth-cancel" && returnToDraftOnClose) ||
      (initialAgentId === agentId &&
        (initialIntent === "manage" ||
          returnToDraftOnClose ||
          draftReviewFor(agentId)))
    )
      onReturn();
  };
  const viewProgress = (
    card: AgentCardModel,
    step: number,
    opener?: HTMLElement | null,
  ) => {
    preparationReturnFocus.current = opener ?? null;
    navigationRevision.current++;
    rememberProgress(card.id, { ...progressFor(card), step });
    // Keep this entry's intent and all choices; only locate the same operation.
    setDetail(null);
    setSelected(card.id);
  };
  const readRequired = (card: AgentCardModel) =>
    pendingPreparationRead({
      agentId: card.id,
      cwd: preparationContext?.cwd,
      service: newSelection(card.id)?.service,
    });
  const canStart = (card: AgentCardModel) =>
    isAgentPresentable(card) &&
    setupStorage.completed(card.id) &&
    !!newSelection(card.id) &&
    !readRequired(card) &&
    (card.status === "connected" || card.status === "installed") &&
    !authenticationRequired(authentication, card.id, null) &&
    !agents.busy[card.id] &&
    !accountInProgress(card);
  const startOrPrepare = (
    card: AgentCardModel,
    opener?: HTMLElement | null,
  ) => {
    if (!isCurrentCandidate(card.id)) return;
    if (accountInProgress(card)) viewProgress(card, 1, opener);
    else if (canStart(card)) {
      allowAutomaticConnection(card.id);
      setDetail(null);
      setSelected(null);
      onStart(card.id, newSelection(card.id), "new-conversation");
    } else if (readRequired(card)) viewProgress(card, 2, opener);
    else prepare(card.id, "use", opener);
  };
  useEffect(() => {
    for (const card of agents.cards) {
      const preparation = preparationFor(card.id);
      const snapshot = preparation.getSnapshot();
      if (
        snapshot.input &&
        !["stale", "cancelled", "stopping", "unknown"].includes(
          snapshot.phase,
        ) &&
        (card.status !== "connected" ||
          snapshot.input.program !== preparationProgram(card))
      )
        preparation.invalidate();
    }
  }, [agents.cards]);
  useEffect(() => {
    let current = true;
    let revision = 0;
    const off = subscribeCredentialChanges(() => {
      const ticket = ++revision;
      void listCredentials()
        .then((records) => {
          if (!current || ticket !== revision) return;
          for (const card of agents.cards) {
            const preparation = preparationFor(card.id);
            const service = preparation.getSnapshot().input?.service;
            if (!service) continue;
            const record = records.find((item) => item.id === service.id);
            if (
              !record ||
              record.deleting ||
              record.revision !== service.revision ||
              !record.models.includes(service.model)
            )
              preparation.invalidate();
          }
        })
        .catch(() => {
          if (current && ticket === revision)
            for (const card of agents.cards)
              if (preparationFor(card.id).getSnapshot().input?.service)
                preparationFor(card.id).invalidate();
        });
    });
    return () => {
      current = false;
      off();
    };
  }, [agents.cards]);
  const directoryCards = presentableAgents(agents.cards);
  const visible = directoryCards.filter(
    (card) =>
      (view === "discover" || added(card) || !!agents.busy[card.id]) &&
      matchesAgentDirectory(card, query, category),
  );
  const directoryRefresh = view === "discover" ? agents.directoryRefresh : null;
  const directoryFetchedAt =
    directoryRefresh && directoryRefresh.status !== "unavailable"
      ? new Date(directoryRefresh.fetchedAt)
      : null;
  useEffect(() => {
    if (active && seenEntry.current !== entryKey) {
      navigationRevision.current++;
      seenEntry.current = entryKey;
      scopeFilters.current = {};
      setDetail(restoredState?.detail ?? null);
      setIntent(restoredState?.intent ?? initialIntent);
      setSelected(
        restoredState ? restoredState.selected : (initialAgentId ?? null),
      );
      setView(restoredState?.view ?? initialView);
      setQuery(restoredState?.query ?? "");
      setCategory(restoredState?.category ?? "全部");
    }
  }, [entryKey, active]);
  const programStatus = (card: AgentCardModel) =>
    programProgress(agents.busy[card.id], agents.installProgress[card.id]);
  const statusFor = (card: AgentCardModel) =>
    agentStatus({
      card,
      localScanFailed: !!agents.errors.__scan,
      progressLabel: programStatus(card)?.label,
      accountInProgress: accountInProgress(card),
      configuring: configuring(card),
      readRequired: readRequired(card),
      authRequired: authenticationRequired(authentication, card.id, null),
      prepared: setupStorage.completed(card.id) && !!newSelection(card.id),
    });

  function actionFor(card: AgentCardModel) {
    if (programStatus(card)) return S.viewProgress;
    if (accountInProgress(card))
      return configuring(card) ? C.resume : S.resumeLogin;
    if (canStart(card)) return S.start;
    if (readRequired(card)) return "核对设置";
    if (card.localScanComplete === false) return S.prepare;
    if (card.status === "discovered") {
      if (card.registerable) return "接入本机程序";
      return card.installable ? S.viewInstall : S.viewAccess;
    }
    if (added(card)) return "继续接入";
    return card.installable || card.registerable ? "接入" : S.viewAccess;
  }
  function openPrimary(card: AgentCardModel, opener: HTMLElement | null) {
    if (programStatus(card)) viewProgress(card, 0, opener);
    else startOrPrepare(card, opener);
  }

  return (
    <main
      className="main agent-hub-main agent-redesign agent-directory"
      data-view={view}
      hidden={!active}
    >
      <div className="topbar agent-directory-return-bar">
        <button
          type="button"
          className="btn btn-text agent-directory-return"
          onClick={onReturn}
        >
          <ArrowLeft size={15} aria-hidden="true" />
          {returnToDraftOnClose && returnLabel === S.returnConversation
            ? "返回草稿"
            : returnLabel}
        </button>
        {!returnToDraftOnClose && <ResumeDraftButton onClick={onResumeDraft} />}
      </div>
      <div className="agent-hub-scroll">
        <section className="agent-hub-shell">
          <header className="agent-hub-heading">
            <h1>{view === "added" ? S.myAgents : S.exploreTitle}</h1>
            <div className="agent-directory-tools">
              <button
                type="button"
                className="btn btn-text agent-hub-rescan"
                disabled={agents.scanning}
                onClick={() => void agents.rescan()}
                title={agents.scanning ? STRINGS.agents.rescanning : "重新扫描"}
              >
                <ArrowsClockwise size={16} aria-hidden="true" />
                <span className="directory-rescan-label">
                  {agents.scanning ? STRINGS.agents.rescanning : "重新扫描"}
                </span>
              </button>
              {onCustom && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={(event) => onCustom(event.currentTarget)}
                >
                  <Plus size={16} aria-hidden="true" />
                  {S.customAccess}
                </button>
              )}
            </div>
          </header>
          <div className="agent-hub-toolbar">
            <div className="agent-hub-tabs" role="group" aria-label="目录范围">
              {(["discover", "added"] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={view === value}
                  className={view === value ? "active" : ""}
                  onClick={() => switchScope(value)}
                >
                  {value === "added" ? S.myAgents : "目录"}
                </button>
              ))}
            </div>
            <div className="agent-hub-search">
              <MagnifyingGlass size={17} aria-hidden="true" />
              <input
                ref={searchInput}
                aria-label={S.search}
                placeholder={S.searchPlaceholder}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={S.clearSearch}
                  onClick={() => {
                    setQuery("");
                    searchInput.current?.focus();
                  }}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
          <div className="agent-hub-filter-row">
            <div
              className="agent-hub-categories"
              role="group"
              aria-label={S.categoryLabel}
            >
              {S.categories.map((value) => (
                <button
                  key={value}
                  className={`agent-hub-category${category === value ? " active" : ""}`}
                  aria-pressed={category === value}
                  onClick={() => setCategory(value)}
                >
                  {value}
                </button>
              ))}
            </div>
            {(query.trim() || category !== "全部") && (
              <p className="agent-hub-results" role="status">
                {S.available(visible.length)}
              </p>
            )}
            {directoryRefresh?.status === "cached" && (
              <details className="agent-directory-cache">
                <summary>使用已保存的目录</summary>
                <p>
                  {S.directoryCached}
                  {directoryFetchedAt &&
                    Number.isFinite(directoryFetchedAt.getTime()) && (
                      <>
                        {" "}
                        ·{" "}
                        <time dateTime={directoryFetchedAt.toISOString()}>
                          {directoryFetchedAt.toLocaleString("zh-CN", {
                            dateStyle: "medium",
                            timeStyle: "short",
                          })}
                        </time>
                      </>
                    )}
                </p>
              </details>
            )}
          </div>
          {directoryRefresh?.status === "unavailable" && (
            <p className="ac-error" role="alert">
              {S.directoryUnavailable}
            </p>
          )}
          {(agents.loadError ||
            agents.errors.__scan ||
            agents.errors.__remove) && (
            <p className="ac-error" role="alert">
              {agents.loadError ??
                agents.errors.__scan ??
                agents.errors.__remove}
            </p>
          )}
          {setup.error && (
            <p className="ac-error" role="alert">
              {setup.error}
              <button
                className="btn btn-text"
                onClick={() => void setupStorage.flush().catch(() => undefined)}
              >
                {SETUP_STORAGE_STRINGS.retry}
              </button>
            </p>
          )}
          {agents.loading ? (
            <p role="status">{STRINGS.common.loading}</p>
          ) : (
            <ul className="agent-directory-list" aria-label="Agent 列表">
              {visible.map((card) => {
                const ready = canStart(card);
                const status = statusFor(card);
                const error = agents.errors[card.id];
                const actionLabel = actionFor(card);
                const showStatus =
                  status.tone === "error" ||
                  status.tone === "progress" ||
                  status.label === S.needLogin ||
                  (card.status === "discovered" &&
                    actionLabel !== "接入本机程序");
                const descriptionId = `agent-directory-summary-${encodeURIComponent(card.id)}`;
                return (
                  <li
                    className="agent-hub-card agent-directory-row"
                    key={card.id}
                    data-ready={ready}
                  >
                    <button
                      type="button"
                      className="agent-hub-brand agent-directory-open"
                      aria-label={`${S.details} · ${card.name}`}
                      aria-describedby={descriptionId}
                      onClick={(event) => {
                        detailReturnFocus.current = event.currentTarget;
                        setDetail(card.id);
                      }}
                    >
                      <AgentLogo card={card} />
                      <span className="agent-directory-identity">
                        <strong>{card.name}</strong>
                        <span
                          className="agent-directory-description"
                          id={descriptionId}
                        >
                          {agentDirectoryDescription(card)}
                        </span>
                      </span>
                    </button>
                    <div className="agent-directory-row-end">
                      {showStatus && (
                        <span
                          className={`agent-hub-state tone-${status.tone}`}
                          role={
                            status.tone === "progress" ? "status" : undefined
                          }
                        >
                          <span
                            className="agent-hub-status-dot"
                            aria-hidden="true"
                          />
                          {status.label}
                        </span>
                      )}
                      <div className="agent-hub-card-actions">
                        <button
                          type="button"
                          className={`btn agent-hub-start ${ready && view === "added" ? "btn-primary" : "btn-ghost"}`}
                          aria-label={`${actionLabel} · ${card.name}`}
                          disabled={!setup.ready}
                          onClick={(event) =>
                            openPrimary(card, event.currentTarget)
                          }
                        >
                          {actionLabel}
                        </button>
                        {view === "added" && added(card) && (
                          <button
                            type="button"
                            className="icon-btn agent-hub-detail-button"
                            title={U.manage}
                            aria-label={`${U.manage} · ${card.name}`}
                            disabled={!setup.ready}
                            onClick={(event) =>
                              prepare(card.id, "manage", event.currentTarget)
                            }
                          >
                            <SlidersHorizontal size={17} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                    {error &&
                      error !== ERROR_STRINGS.workDirectoryUnavailable && (
                        <p className="ac-error" role="alert">
                          {error}
                        </p>
                      )}
                  </li>
                );
              })}
            </ul>
          )}
          {!agents.loading && visible.length === 0 && (
            <div className="agent-hub-empty">
              <h2>
                {view === "added" && !directoryCards.some(added)
                  ? S.noAdded
                  : S.noMatches}
              </h2>
              <p>
                {view === "added" && !directoryCards.some(added)
                  ? S.noAddedHint
                  : S.noMatchesHint}
              </p>
              <button
                className="btn btn-ghost"
                onClick={() => {
                  if (view === "added" && !directoryCards.some(added))
                    switchScope("discover");
                  else {
                    setQuery("");
                    setCategory("全部");
                    searchInput.current?.focus();
                  }
                }}
              >
                {view === "added" && !directoryCards.some(added)
                  ? S.discover
                  : S.resetSearch}
              </button>
            </div>
          )}
        </section>
      </div>
      {detailCard && (
        <AgentDetails
          key={detailCard.id}
          card={{
            ...detailCard,
            description: agentDirectoryDescription(detailCard),
          }}
          agents={agents}
          active={active}
          source={agentSourceLabel(detailCard)}
          onClose={() => setDetail(null)}
          onPrepare={() => openPrimary(detailCard, detailReturnFocus.current)}
          disabled={!setup.ready}
          actionLabel={actionFor(detailCard)}
          onManage={
            added(detailCard)
              ? () =>
                  prepare(detailCard.id, "manage", detailReturnFocus.current)
              : undefined
          }
          canStart={canStart(detailCard)}
          status={statusFor(detailCard)}
          returnFocusRef={detailReturnFocus}
        />
      )}
      {selectedCard && setup.ready && (
        <AgentSetup
          key={progressKey(selectedCard.id)}
          intent={setupIntent(selectedCard.id)}
          managementEntry={
            effectiveIntent === "manage" && !draftReviewFor(selectedCard.id)
          }
          cwd={progressDirectory(
            progressKey(selectedCard.id),
            preparationContext?.cwd,
          )}
          returnLabel={preparationContext?.returnLabel}
          locationLabel={
            progressKey(selectedCard.id) ===
            preparationProgressKey(selectedCard.id, preparationContext)
              ? preparationContext?.locationLabel
              : progressDirectory(progressKey(selectedCard.id))
          }
          card={selectedCard}
          agents={agents}
          active={active}
          returnFocusRef={preparationReturnFocus}
          progress={progressFor(selectedCard)}
          conversation={conversationFor(selectedCard.id)}
          draftReview={!!draftReviewFor(selectedCard.id)}
          sourceContext={
            conversationFor(selectedCard.id)?.sourceContext ??
            ((draftReviewFor(selectedCard.id) ||
              progressKey(selectedCard.id) ===
                preparationProgressKey(selectedCard.id, preparationContext)) &&
            JSON.stringify(
              progressFor(selectedCard).selection?.service ?? null,
            ) ===
              JSON.stringify(entrySelection(selectedCard.id)?.service ?? null)
              ? preparationContext?.repair?.sourceContext
              : undefined)
          }
          onProgress={(progress) => rememberProgress(selectedCard.id, progress)}
          onClose={(reason) => closePreparation(selectedCard.id, reason)}
          onStart={async (agentId, selection) => {
            const applyToDraft = draftReviewFor(agentId);
            if (applyToDraft) {
              if (
                !selection ||
                !isCurrentCandidate(agentId) ||
                selectedCard.status !== "connected" ||
                !liveEntry.current.active ||
                liveEntry.current.entry !== entryKey
              )
                return;
              if (!applyToDraft(selection)) throw new Error(C.draftChanged);
              setSelected(null);
              return;
            }
            if (conversationFor(agentId) || setupIntent(agentId) === "manage") {
              closePreparation(agentId);
              return;
            }
            if (
              !isCurrentCandidate(agentId) ||
              selectedCard.status !== "connected" ||
              !selection
            )
              return;
            const owner = navigationRevision.current;
            const entry = entryKey;
            const saved = await setupStorage.complete(agentId, selection);
            if (
              !saved ||
              !isCurrentCandidate(agentId) ||
              !liveEntry.current.active ||
              liveEntry.current.entry !== entry ||
              navigationRevision.current !== owner
            )
              return;
            setSelected(null);
            onStart(agentId, saved, "new-conversation");
          }}
          onConfirmManagement={
            conversationFor(selectedCard.id)
              ? undefined
              : async (agentId, selection) => {
                  if (
                    setupIntent(agentId) !== "manage" ||
                    selectedCard.status !== "connected"
                  )
                    return false;
                  const owner = navigationRevision.current;
                  const entry = entryKey;
                  const saved = await setupStorage.complete(agentId, selection);
                  return (
                    !!saved &&
                    liveEntry.current.active &&
                    liveEntry.current.entry === entry &&
                    navigationRevision.current === owner
                  );
                }
          }
          onOpenApi={onOpenApi}
          onOpenConversation={
            onOpenConversation
              ? (key) => {
                  onOpenConversation(key);
                }
              : undefined
          }
          onImport={
            onImport
              ? (agentId, opener) => {
                  onImport(agentId, opener);
                }
              : undefined
          }
        />
      )}
    </main>
  );
}
