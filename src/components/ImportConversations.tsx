import { useEffect, useRef, useState, type RefObject } from "react";
import {
  ChatCircleTextIcon,
  CheckCircleIcon,
  CircleNotchIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import type { AgentCardModel } from "../runtime/agents";
import { isAgentPresentable } from "../runtime/agent_directory";
import { threads, type IndexRow } from "../runtime/sessions";
import {
  closeHistoryPreview,
  commitHistoryPreview,
  discoverHistory,
  hasPreviewContent,
  previewHistory,
  readHistoryPreview,
  type DiscoveredConversation,
  type HistoryPreview,
} from "../runtime/history_import";
import { SETTINGS_REDESIGN as R } from "../runtime/settings_redesign_strings";
import "../settings-library-redesign.css";
import {
  historyEmptyMessage,
  IMPORT_STRINGS as S,
} from "../runtime/import_strings";
import { LIBRARY } from "../runtime/library_strings";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { HistoryReadStatus } from "./HistoryReadStatus";
import { AgentLogo } from "./AgentLogo";
import { chooseDirectory } from "../runtime/dialogs";
import {
  captureProgramAuthentication,
  hasPendingProgramAuthenticationChange,
  pendingProgramAuthenticationChange,
  subscribeAuthenticationChanges,
} from "../runtime/authentication";
import { subscribeCredentialChanges } from "../runtime/credentials";
import {
  historyPreviewAgentKey,
  historyPreviewAssociationKey,
  historyPreviewRowKey,
  type PreviewInterest,
} from "../runtime/history_preview_scope";
import { renderHistoryPreviewBody } from "./HistoryPreviewBody";
import {
  KnownHistoryImport,
  renderHistoryImportModes,
} from "./KnownHistoryImport";
import { renderHistoryImportFooter } from "./HistoryImportFooter";
import { KnownHistoryReader } from "../runtime/known_history_import";
import {
  findSavedHistory,
  resolveAddedConversation,
  type AddedConversation,
  type ListedConversation,
} from "../runtime/history_saved_rows";
import { agentOpenError } from "../runtime/ui_error";
import { importConversationBatch } from "./ImportConversations.batch";
import { listedHistoryIndex } from "../runtime/listed_history_index";

export { importConversationBatch } from "./ImportConversations.batch";

interface LookupPagination {
  cursor: string | null;
  requested: ReadonlySet<string>;
  repeated: boolean;
}

const EMPTY_PAGINATION: LookupPagination = {
  cursor: null,
  requested: new Set(),
  repeated: false,
};

interface KnownReadSupport {
  agentKey: string;
  context: object;
}

interface LookupDraft {
  rows: DiscoveredConversation[];
  pagination: LookupPagination;
  missingLocationCount: number;
  searched: boolean;
  choosing: boolean;
  unsupported: boolean;
  knownReadSupport: KnownReadSupport | null;
  query: string;
  selected: Set<string>;
  previewId: string | null;
  added: Record<string, AddedConversation>;
  failed: Set<string>;
}

export function ImportConversations({
  agents,
  index = threads.getSnapshot().index,
  open,
  initialAgentId = null,
  requestRevision = 0,
  defaultCwd,
  onClose,
  onOpen,
  onPrepare,
  onNew,
  returnFocusRef,
}: {
  agents: AgentCardModel[];
  index?: readonly IndexRow[];
  open: boolean;
  initialAgentId?: string | null;
  requestRevision?: number;
  defaultCwd?: string | null;
  onClose: () => void;
  onOpen: (row: IndexRow) => void;
  onPrepare?: (agentId: string | undefined, cwd: string | null) => void;
  onNew?: (agentId: string) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const historyAgents = new Set(index.map((row) => row.agentId));
  const available = agents.filter(
    (card) =>
      (card.status === "installed" || card.status === "connected") &&
      (isAgentPresentable(card) || historyAgents.has(card.id)),
  );
  const firstAvailableId = available[0]?.id ?? "";
  const requestedAgentId = available.find(
    (card) => card.id === initialAgentId,
  )?.id;
  const [agentQuery, setAgentQuery] = useState("");
  const visibleAgents = available.filter((card) =>
    card.name
      .toLocaleLowerCase()
      .includes(agentQuery.trim().toLocaleLowerCase()),
  );
  const [agentId, setAgentId] = useState(requestedAgentId ?? firstAvailableId);
  const agentIdRef = useRef(agentId);
  agentIdRef.current = agentId;
  const [lookupCwd, setLookupCwd] = useState<string | null>(null);
  const lookupRevision = useRef(0);
  const requestedContext = `${requestRevision}\0${initialAgentId ?? ""}`;
  const requestedContextRef = useRef(requestedContext);
  requestedContextRef.current = requestedContext;
  const [rows, setRows] = useState<DiscoveredConversation[]>([]);
  const [pagination, setPagination] = useState(EMPTY_PAGINATION);
  const { cursor } = pagination;
  const [missingLocationCount, setMissingLocationCount] = useState(0);
  const [searched, setSearched] = useState(false);
  const [choosing, setChoosing] = useState(true);
  const [knownMode, setKnownMode] = useState(false),
    [knownFooter, setKnownFooter] = useState<HTMLDivElement | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const [knownReadSupport, setKnownReadSupport] =
    useState<KnownReadSupport | null>(null);
  const knownReadContexts = useRef(new Map<string, object>());
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [receivedPreview, setPreview] = useState<HistoryPreview | null>(null);
  const previewRef = useRef<HistoryPreview | null>(null);
  const previewInterest = useRef<PreviewInterest | null>(null);
  const pendingImports = useRef(new Set<PreviewInterest>());
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [listing, setListing] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const [, refreshKnown] = useState(0);
  const knownReader = useRef<KnownHistoryReader | null>(null);
  if (!knownReader.current)
    knownReader.current = new KnownHistoryReader(() => {
      if (mounted.current) refreshKnown((value) => value + 1);
    });
  const known = knownReader.current;
  const openRef = useRef(open);
  openRef.current = open;
  const [error, setError] = useState<string | null>(null);
  const [preparationCwd, setPreparationCwd] = useState<
    { cwd: string | null } | undefined
  >();
  const [message, setMessage] = useState<string | null>(null);
  const [added, setAdded] = useState<Record<string, AddedConversation>>({});
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const lookupDrafts = useRef(new Map<string, LookupDraft>());
  const agentLocations = useRef(new Map<string, string | null>());
  useEffect(() => {
    lookupDrafts.current.set(JSON.stringify([agentId, lookupCwd]), {
      rows,
      pagination,
      missingLocationCount,
      searched,
      choosing,
      unsupported,
      knownReadSupport,
      query,
      selected,
      previewId,
      added,
      failed,
    });
    agentLocations.current.set(agentId, lookupCwd);
  }, [
    agentId,
    lookupCwd,
    rows,
    pagination,
    missingLocationCount,
    searched,
    choosing,
    unsupported,
    knownReadSupport,
    query,
    selected,
    previewId,
    added,
    failed,
  ]);
  const restoreDiscovery = (nextAgent: string, nextCwd: string | null) => {
    lookupRevision.current++;
    known.reset();
    const saved = lookupDrafts.current.get(
      JSON.stringify([nextAgent, nextCwd]),
    );
    setAgentId(nextAgent);
    setLookupCwd(nextCwd);
    setRows(saved?.rows ?? []);
    setMissingLocationCount(saved?.missingLocationCount ?? 0);
    setSearched(saved?.searched ?? false);
    setChoosing(!saved?.searched);
    setKnownMode(false);
    setUnsupported(saved?.unsupported ?? false);
    setKnownReadSupport(saved?.knownReadSupport ?? null);
    setQuery(saved?.query ?? "");
    setPagination(saved?.pagination ?? EMPTY_PAGINATION);
    setPreviewId(saved?.previewId ?? null);
    setSelected(new Set(saved?.selected));
    setAdded(saved?.added ?? {});
    setFailed(new Set(saved?.failed));
    setError(null);
    setPreparationCwd(undefined);
    setMessage(null);
  };
  const currentLookup = (revision: number, context: string) =>
    mounted.current &&
    lookupRevision.current === revision &&
    requestedContextRef.current === context;
  const selectedAgentId = available.find((card) => card.id === agentId)?.id;
  const selectedAgent = (choosing ? visibleAgents : available).find(
    (card) => card.id === selectedAgentId,
  );
  const selectedAgentKey = historyPreviewAgentKey(selectedAgent);
  const canReadKnown = () =>
    !!knownReadSupport &&
    knownReadSupport.agentKey === selectedAgentKey &&
    knownReadSupport.context === knownReadContexts.current.get(agentId);
  const newConversationAgentId =
    selectedAgent && isAgentPresentable(selectedAgent)
      ? selectedAgent.id
      : null;
  const viewKey = JSON.stringify([
    requestedContext,
    open,
    agentId,
    lookupCwd,
    query,
    knownMode,
    selectedAgentKey,
    newConversationAgentId,
  ]);
  const viewScope = useRef({ key: viewKey });
  if (viewScope.current.key !== viewKey) viewScope.current = { key: viewKey };
  const latestView = useRef({ rows, agentId, lookupCwd });
  latestView.current = { rows, agentId, lookupCwd };
  const currentListedRow = (
    row: DiscoveredConversation,
    rowKey = historyPreviewRowKey(row),
  ) => {
    const current = latestView.current.rows.find(
      (item) => item.nativeSessionId === row.nativeSessionId,
    );
    return (
      !!current &&
      !current.locationConflict &&
      (!!current.alreadyAddedId ||
        listedHistoryIndex(threads.getSnapshot().index, agentId).accepts(
          current,
          added[current.nativeSessionId]?.saved.id,
        )) &&
      historyPreviewRowKey(current) === rowKey
    );
  };
  const createPreviewInterest = (
    row: DiscoveredConversation,
  ): PreviewInterest => {
    const scope = viewScope.current;
    const revision = lookupRevision.current;
    const context = requestedContextRef.current;
    const rowKey = historyPreviewRowKey(row);
    const association = historyPreviewAssociationKey(
      threads.getSnapshot().index,
      agentId,
      row.nativeSessionId,
    );
    const controller = new AbortController();
    let active = true;
    return {
      agentId,
      inquirySignal: controller.signal,
      retire: () => {
        active = false;
        controller.abort();
      },
      inquiryCurrent: () => {
        if (!active) return false;
        try {
          active =
            !controller.signal.aborted &&
            openRef.current &&
            currentLookup(revision, context) &&
            viewScope.current === scope &&
            latestView.current.agentId === agentId &&
            currentListedRow(row, rowKey) &&
            historyPreviewAssociationKey(
              threads.getSnapshot().index,
              agentId,
              row.nativeSessionId,
            ) === association;
        } catch {
          active = false;
        }
        return active;
      },
    };
  };
  const previewCurrent = previewInterest.current?.inquiryCurrent() ?? false;
  for (const owner of pendingImports.current) owner.inquiryCurrent();
  const preview = previewCurrent ? receivedPreview : null;
  useEffect(() => {
    const owner = previewInterest.current;
    if (owner && !owner.inquiryCurrent()) owner.retire();
    for (const pending of pendingImports.current)
      if (!pending.inquiryCurrent()) pending.retire();
  }, [viewKey, rows, index]);
  useEffect(() => {
    const retire = (agent?: string) => {
      if (agent) knownReadContexts.current.delete(agent);
      else knownReadContexts.current.clear();
      if (!agent || agent === agentIdRef.current) {
        known.retire();
        if (mounted.current) setKnownReadSupport(null);
      }
      const owner = previewInterest.current;
      if (owner && (!agent || owner.agentId === agent)) {
        owner.retire();
        if (mounted.current) setPreview(null);
      }
      for (const pending of pendingImports.current)
        if (!agent || pending.agentId === agent) pending.retire();
    };
    const checkIndex = () => {
      const owner = previewInterest.current;
      if (owner && !owner.inquiryCurrent()) {
        owner.retire();
        if (mounted.current) setPreview(null);
      }
      for (const pending of pendingImports.current)
        if (!pending.inquiryCurrent()) pending.retire();
    };
    const stopIndex = threads.subscribe?.(checkIndex);
    const stopAuthentication = subscribeAuthenticationChanges(retire);
    const stopCredentials = subscribeCredentialChanges(() => retire());
    return () => {
      stopIndex?.();
      stopAuthentication();
      stopCredentials();
      previewInterest.current?.retire();
      for (const pending of pendingImports.current) pending.retire();
    };
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void known.release().catch(() => undefined);
      const p = previewRef.current;
      if (p) void closeHistoryPreview(p).catch(() => undefined);
    };
  }, []);
  const savedIndex = listedHistoryIndex(index, agentId);
  const joinedRow = (
    row: DiscoveredConversation,
    snapshot = index,
    lookup = savedIndex,
  ) =>
    lookup.accepts(
      row,
      row.alreadyAddedId ?? added[row.nativeSessionId]?.saved.id,
    )
      ? resolveAddedConversation(row, agentId, snapshot, lookup.byId, added)
      : null;
  const visible = rows.filter((row) => {
    const saved = joinedRow(row);
    return `${row.title ?? ""} ${row.cwd} ${saved?.title ?? ""} ${saved?.cwd ?? ""}`
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase());
  });
  const canAdd = (r: DiscoveredConversation) =>
    !r.locationConflict &&
    savedIndex.accepts(r, added[r.nativeSessionId]?.saved.id) &&
    r.canLoad &&
    r.locationAvailable &&
    !r.alreadyAddedId &&
    !r.isOpen &&
    !added[r.nativeSessionId];
  const selectable = visible.filter(canAdd);
  const selectedRows = rows.filter(
    (r) => canAdd(r) && selected.has(r.nativeSessionId),
  );
  const allSelected =
    selectable.length > 0 &&
    selectable.every((row) => selected.has(row.nativeSessionId));
  const hiddenSelected = selectedRows.filter(
    (row) => !visible.includes(row),
  ).length;
  const release = async () => {
    await known.release();
    const owner = previewInterest.current;
    owner?.retire();
    const p = previewRef.current;
    if (!p) return;
    try {
      await closeHistoryPreview(p);
    } catch {
      throw new Error(S.cleanupFailed);
    }
    if (previewRef.current !== p) return;
    previewRef.current = null;
    if (previewInterest.current === owner) previewInterest.current = null;
    if (mounted.current) setPreview(null);
  };
  const work = async (fn: () => Promise<void>) => {
    if (inFlight.current) return;
    const revision = lookupRevision.current;
    const context = requestedContextRef.current;
    const scope = viewScope.current;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setPreparationCwd(undefined);
    setMessage(null);
    try {
      await fn();
    } catch (reason) {
      if (currentLookup(revision, context) && viewScope.current === scope)
        setError(reason instanceof Error ? reason.message : S.loadFailed);
    } finally {
      if (!openRef.current) {
        try {
          await release();
        } catch {
          if (mounted.current) setError(S.cleanupFailed);
        }
      }
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  useEffect(() => {
    if (!open) void work(release);
  }, [open]);
  const handledRequest = useRef(-1);
  const attemptedFallback = useRef<string | null>(null);
  useEffect(() => {
    if (!open || selectedAgentId) attemptedFallback.current = null;
    if (!open || busy || inFlight.current) return;
    const target =
      handledRequest.current !== requestRevision ? requestedAgentId : undefined;
    if (target) handledRequest.current = requestRevision;
    const nextAgent = target ?? selectedAgentId ?? firstAvailableId;
    if (agentId === nextAgent) return;
    if (!selectedAgentId) {
      const fallback = JSON.stringify([
        requestRevision,
        requestedAgentId,
        agentId,
        firstAvailableId,
      ]);
      // Leave a failed preview release visible until eligibility changes or
      // the user explicitly retries by changing Agent or closing the dialog.
      if (attemptedFallback.current === fallback) return;
      attemptedFallback.current = fallback;
    }
    void work(async () => {
      const context = requestedContextRef.current;
      const revision = lookupRevision.current;
      const scope = viewScope.current;
      await release();
      if (
        !openRef.current ||
        !currentLookup(revision, context) ||
        viewScope.current !== scope
      )
        return;
      restoreDiscovery(
        nextAgent,
        agentLocations.current.get(nextAgent) ?? null,
      );
    });
  }, [
    open,
    busy,
    requestRevision,
    requestedAgentId,
    selectedAgentId,
    firstAvailableId,
    agentId,
  ]);
  const close = () => {
    openRef.current = false;
    onClose();
  };
  const preparationFailure = (
    reason: unknown,
    cwd: string | null,
    authentication: ReturnType<typeof captureProgramAuthentication>,
  ) => {
    if (
      !authentication.current() ||
      String(reason).replace(/^Error:\s*/, "") !== "AUTH_REQUIRED"
    )
      return false;
    const effectiveCwd = cwd ?? defaultCwd;
    if (effectiveCwd) authentication.observe(effectiveCwd, reason);
    setPreparationCwd({ cwd });
    return true;
  };
  const needsPreparation =
    !available.length ||
    (selectedAgent && selectedAgent.status !== "connected") ||
    preparationCwd !== undefined;
  const prepare = () => {
    if (!onPrepare || !needsPreparation) return;
    const target = selectedAgent?.id;
    const cwd = preparationCwd?.cwd ?? lookupCwd;
    const revision = lookupRevision.current;
    const context = requestedContextRef.current;
    const scope = viewScope.current;
    void work(async () => {
      await release();
      if (
        !openRef.current ||
        !currentLookup(revision, context) ||
        viewScope.current !== scope
      )
        return;
      openRef.current = false;
      onPrepare(target, cwd);
    });
  };
  const discover = (more = false) =>
    work(async () => {
      if (!selectedAgent || (more && !cursor)) return;
      const requestedCursor = more ? cursor : null;
      const revision = lookupRevision.current;
      const context = requestedContextRef.current;
      const scope = viewScope.current;
      await release();
      const replacing = pendingProgramAuthenticationChange(agentId);
      if (replacing) await replacing;
      if (
        !openRef.current ||
        !currentLookup(revision, context) ||
        viewScope.current !== scope
      )
        return;
      setPreviewId(null);
      setKnownReadSupport(null);
      setListing(true);
      const authentication = captureProgramAuthentication(agentId);
      const knownReadContext = knownReadContexts.current.get(agentId) ?? {};
      knownReadContexts.current.set(agentId, knownReadContext);
      const page = await discoverHistory(
        agentId,
        requestedCursor ?? undefined,
        lookupCwd,
      )
        .catch((reason) => {
          if (
            !authentication.current() ||
            !currentLookup(revision, context) ||
            viewScope.current !== scope
          )
            return null;
          throw new Error(
            preparationFailure(reason, lookupCwd, authentication)
              ? S.authRequired
              : (agentOpenError(reason) ?? S.listFailed),
          );
        })
        .finally(() => setListing(false));
      if (
        !page ||
        !authentication.current() ||
        !openRef.current ||
        !currentLookup(revision, context) ||
        viewScope.current !== scope
      )
        return;
      const previousRows = new Map(
        rows.map((row) => [row.nativeSessionId, row]),
      );
      const merged = more
        ? new Map(previousRows)
        : new Map<string, DiscoveredConversation>();
      for (const row of page.sessions) {
        const existing = merged.get(row.nativeSessionId);
        if (existing?.locationConflict) continue;
        merged.set(
          row.nativeSessionId,
          existing && existing.cwd !== row.cwd
            ? { ...existing, locationConflict: true }
            : row,
        );
      }
      const nextRows = [...merged.values()];
      setRows(nextRows);
      const retainEligible = (previous: Set<string>) =>
        new Set(
          nextRows
            .filter((row) => {
              const original = previousRows.get(row.nativeSessionId);
              return (
                canAdd(row) &&
                previous.has(row.nativeSessionId) &&
                !!original &&
                !original.locationConflict &&
                historyPreviewRowKey(original) === historyPreviewRowKey(row)
              );
            })
            .map((row) => row.nativeSessionId),
        );
      setSelected(retainEligible);
      setFailed(retainEligible);
      const requested = new Set(requestedCursor ? pagination.requested : []);
      if (requestedCursor) requested.add(requestedCursor);
      const nextCursor = page.nextCursor || null;
      const repeated = nextCursor !== null && requested.has(nextCursor);
      setPagination({
        cursor: repeated ? null : nextCursor,
        requested,
        repeated,
      });
      setMissingLocationCount(
        (count) => (more ? count : 0) + (page.missingLocationCount ?? 0),
      );
      setSearched(true);
      setChoosing(false);
      setUnsupported(page.status === "unsupported");
      if (
        page.canLoad === true &&
        knownReadContexts.current.get(agentId) === knownReadContext
      )
        setKnownReadSupport({
          agentKey: selectedAgentKey,
          context: knownReadContext,
        });
    });
  const view = (row: DiscoveredConversation) =>
    work(async () => {
      if (!selectedAgent || !currentListedRow(row)) return;
      const revision = lookupRevision.current;
      const context = requestedContextRef.current;
      const scope = viewScope.current;
      await release();
      const replacing = pendingProgramAuthenticationChange(agentId);
      if (replacing) await replacing;
      if (
        !openRef.current ||
        !currentLookup(revision, context) ||
        viewScope.current !== scope ||
        !currentListedRow(row)
      )
        return;
      setPreviewId(row.nativeSessionId);
      if (row.alreadyAddedId || added[row.nativeSessionId]) return;
      if (!row.locationAvailable) throw new Error(S.locationHint);
      if (!row.canLoad) throw new Error(S.noLoad);
      if (row.isOpen) throw new Error(S.busy);
      const owner = createPreviewInterest(row);
      if (!owner.inquiryCurrent()) return;
      previewInterest.current = owner;
      const authentication = captureProgramAuthentication(agentId);
      const loaded = await readHistoryPreview(agentId, row, owner).catch(
        (reason) => {
          if (!owner.inquiryCurrent()) return null;
          throw new Error(
            preparationFailure(reason, row.cwd, authentication)
              ? S.authRequired
              : reason instanceof Error && reason.message === S.noContent
                ? S.noContent
                : S.loadFailed,
          );
        },
      );
      if (!loaded) return;
      previewRef.current = loaded;
      if (!owner.inquiryCurrent()) {
        await release();
        return;
      }
      setPreview(loaded);
      if (!loaded.replayComplete) throw new Error(S.loadFailed);
      if (!hasPreviewContent(loaded)) throw new Error(S.noContent);
    });
  const add = (targets = selectedRows) =>
    work(async () => {
      if (!selectedAgent) return;
      const revision = lookupRevision.current;
      const context = requestedContextRef.current;
      const scope = viewScope.current;
      const eligible = targets.filter(canAdd);
      const resultKey = JSON.stringify([agentId, lookupCwd]);
      const originalDraft: LookupDraft = {
        rows,
        pagination,
        missingLocationCount,
        searched,
        choosing,
        unsupported,
        knownReadSupport,
        query,
        selected,
        previewId,
        added,
        failed,
      };
      const owners = new Map(
        eligible.map((row) => [row, createPreviewInterest(row)]),
      );
      for (const owner of owners.values()) pendingImports.current.add(owner);
      try {
        // A read receipt is never promoted. Unknown exact cleanup ends this
        // action before the batch can issue a fresh load or try another row.
        await release();
        const currentAction = () =>
          openRef.current &&
          currentLookup(revision, context) &&
          viewScope.current === scope &&
          eligible.every((row) => currentListedRow(row));
        if (!currentAction()) return;
        const completed = new Set<string>();
        const receipts: Record<string, AddedConversation> = {};
        const { count, failures, cleanupFailed } =
          await importConversationBatch(eligible, {
            save: async (row) => {
              const owner = owners.get(row);
              if (!owner || !currentAction() || !owner.inquiryCurrent())
                return null;
              previewInterest.current = owner;
              const current = await previewHistory(agentId, row, owner);
              previewRef.current = current;
              if (!owner.inquiryCurrent()) {
                await release();
                return null;
              }
              return commitHistoryPreview(current, row.title);
            },
            release,
            onAdded: (nativeSessionId, saved) => {
              completed.add(nativeSessionId);
              receipts[nativeSessionId] = {
                saved,
                index: threads.getSnapshot().index,
              };
            },
          });
        // Interest controls further reads and writes, not the outcome of a
        // commit already dispatched for this lookup. Retain its exact saved
        // receipt and explicit failures without publishing to another lookup.
        const previous = lookupDrafts.current.get(resultKey) ?? originalDraft;
        const settled = new Set([...completed, ...failures]);
        const result: LookupDraft = {
          ...previous,
          added: { ...previous.added, ...receipts },
          selected: new Set([
            ...[...previous.selected].filter((id) => !completed.has(id)),
            ...failures,
          ]),
          failed: new Set([
            ...[...previous.failed].filter((id) => !settled.has(id)),
            ...failures,
          ]),
        };
        lookupDrafts.current.set(resultKey, result);
        if (
          !mounted.current ||
          lookupRevision.current !== revision ||
          latestView.current.agentId !== agentId ||
          latestView.current.lookupCwd !== lookupCwd
        )
          return;
        setAdded(result.added);
        setSelected(result.selected);
        setFailed(result.failed);
        if (completed.size && !completed.has(previewId ?? ""))
          setPreviewId([...completed][0]);
        setMessage(count > 0 ? S.addedCount(count) : null);
        if (cleanupFailed) setError(S.cleanupFailed);
        else if (failures.length) setError(S.addFailed);
        if (!currentAction()) return;
        try {
          await threads.refreshIndex();
        } catch {
          throw new Error(S.refreshFailed);
        }
      } finally {
        for (const owner of owners.values())
          pendingImports.current.delete(owner);
      }
    });
  const openSaved = (
    resolve: () => IndexRow | null | undefined,
    interested: () => boolean,
  ) =>
    work(async () => {
      if (!interested()) return;
      if (!resolve()) throw new Error(S.savedUnavailable);
      await release();
      if (!interested()) return;
      const found = resolve();
      if (!found) throw new Error(S.savedUnavailable);
      close();
      onOpen(found);
    });
  const openExisting = (row: DiscoveredConversation) => {
    const revision = lookupRevision.current;
    const context = requestedContextRef.current;
    const scope = viewScope.current;
    return openSaved(
      () => {
        const index = threads.getSnapshot().index;
        return joinedRow(row, index, listedHistoryIndex(index, agentId));
      },
      () =>
        openRef.current &&
        currentLookup(revision, context) &&
        viewScope.current === scope &&
        currentListedRow(row),
    );
  };
  const knownScope = viewScope.current;
  const knownContext = requestedContextRef.current;
  const knownRevision = lookupRevision.current;
  const knownCurrent = () =>
    openRef.current &&
    currentLookup(knownRevision, knownContext) &&
    viewScope.current === knownScope;
  const findSaved = (id: string, expected?: IndexRow) =>
    findSavedHistory(threads.getSnapshot().index, agentId, id, expected);
  const draftScope = JSON.stringify([agentId, requestedContext, open]);
  const knownIdDraft = useRef({ scope: draftScope, value: "" });
  if (knownIdDraft.current.scope !== draftScope)
    knownIdDraft.current = { scope: draftScope, value: "" };
  const canReadOfficial = !choosing && canReadKnown();
  const showingKnown = knownMode && !listing && canReadOfficial;
  const switchMode = (next: boolean) =>
    void work(async () => {
      await release();
      if (knownCurrent()) setKnownMode(next);
    });
  const readKnown = async (
    id: string,
    cwd: string,
    interested: () => boolean,
  ) => {
    const replacing = pendingProgramAuthenticationChange(agentId);
    if (replacing) await replacing;
    if (!selectedAgent || !canReadKnown() || !knownCurrent() || !interested())
      return;
    const index = threads.getSnapshot().index;
    const saved = findSavedHistory(index, agentId, id);
    if (saved) return saved;
    if (!cwd) throw new Error(S.knownInvalid);
    const association = historyPreviewAssociationKey(index, agentId, id);
    const authentication = captureProgramAuthentication(agentId);
    await known.read(
      agentId,
      { nativeSessionId: id, cwd },
      () =>
        interested() &&
        authentication.current() &&
        !hasPendingProgramAuthenticationChange(agentId) &&
        canReadKnown() &&
        knownCurrent() &&
        historyPreviewAssociationKey(
          threads.getSnapshot().index,
          agentId,
          id,
        ) === association,
      () => preparationFailure("AUTH_REQUIRED", cwd, authentication),
    );
  };
  const previewRow = visible.find((r) => r.nativeSessionId === previewId);
  const nextAdded =
    !selectedRows.length && message
      ? (rows.find(
          (r) =>
            r.nativeSessionId === previewId &&
            added[r.nativeSessionId] &&
            joinedRow(r),
        ) ?? rows.find((r) => added[r.nativeSessionId] && joinedRow(r)))
      : undefined;
  const nextPrimary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open && nextAdded && !busy && !showingKnown)
      nextPrimary.current?.focus();
  }, [open, nextAdded, busy, showingKnown]);
  // Exactly three user-visible results: joined, nothing to join, or an
  // incomplete/uncertain outcome whose technical detail stays collapsed.
  const failedRows = rows.filter((r) => failed.has(r.nativeSessionId));
  const omittedAllLocations = rows.length === 0 && missingLocationCount > 0;
  const outcome =
    error || failed.size
      ? "incomplete"
      : message
        ? "imported"
        : searched &&
            !listing &&
            !choosing &&
            !pagination.repeated &&
            !omittedAllLocations &&
            (unsupported || !visible.length)
          ? "none"
          : null;
  const chooseAgent = (nextAgent: string) => {
    if (nextAgent === agentId) {
      if (searched) setChoosing(false);
      return;
    }
    void work(async () => {
      const revision = lookupRevision.current;
      const context = requestedContextRef.current;
      const scope = viewScope.current;
      await release();
      if (
        !openRef.current ||
        !currentLookup(revision, context) ||
        viewScope.current !== scope
      )
        return;
      restoreDiscovery(
        nextAgent,
        agentLocations.current.get(nextAgent) ?? null,
      );
    });
  };
  const changeLocation = (useDefault = false) =>
    work(async () => {
      const revision = lookupRevision.current;
      const context = requestedContextRef.current;
      const scope = viewScope.current;
      const next = useDefault
        ? null
        : await chooseDirectory(lookupCwd ?? undefined);
      if (
        (!useDefault && !next) ||
        !openRef.current ||
        !currentLookup(revision, context) ||
        viewScope.current !== scope ||
        next === lookupCwd
      )
        return;
      await release();
      if (
        !openRef.current ||
        !currentLookup(revision, context) ||
        viewScope.current !== scope
      )
        return;
      restoreDiscovery(agentId, next);
    });
  const startNew = () => {
    if (!onNew || !newConversationAgentId) return;
    const revision = lookupRevision.current;
    const context = requestedContextRef.current;
    const scope = viewScope.current;
    void work(async () => {
      await release();
      if (
        !openRef.current ||
        !currentLookup(revision, context) ||
        viewScope.current !== scope
      )
        return;
      close();
      onNew(newConversationAgentId);
    });
  };
  const knownEntry = (
    <KnownHistoryImport
      key={JSON.stringify([agentId, lookupCwd, requestRevision])}
      reader={known}
      idDraft={knownIdDraft.current}
      canReadOfficial={canReadOfficial}
      findSaved={findSaved}
      busy={busy}
      initialCwd={lookupCwd}
      footer={showingKnown ? knownFooter : undefined}
      current={() => knownCurrent() && (!canReadOfficial || showingKnown)}
      run={work}
      release={release}
      read={readKnown}
      openExisting={(saved, interested) =>
        openSaved(
          () => findSaved(saved.nativeSessionId ?? "", saved),
          () => knownCurrent() && interested(),
        )
      }
      add={() => known.add(() => threads.refreshIndex())}
    />
  );
  const step = listing ? 1 : choosing ? 0 : 2;
  const emptyMessage = historyEmptyMessage(
    unsupported,
    !!query.trim(),
    !!cursor,
  );
  return open ? (
    <WorkspaceDialog
      title={S.title}
      onClose={close}
      returnFocusRef={returnFocusRef}
    >
      <div className="history-import" aria-busy={busy || undefined}>
        <HistoryReadStatus agentId={agentId} purpose="preview" active={open} />
        <p className="history-step">
          <span className="sr-only">{S.stepsLabel} </span>
          {step + 1} / {S.steps.length}{" "}
          <strong aria-current="step">{S.steps[step]}</strong>
        </p>
        <details className="history-location history-hint">
          <summary>
            {S.location} · {lookupCwd ?? S.defaultScope}
          </summary>
          <p>{lookupCwd ? S.selectedScopeHint : S.defaultScopeHint}</p>
          <div className="history-search">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => void changeLocation()}
            >
              {S.chooseLocation}
            </button>
            {lookupCwd && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => void changeLocation(true)}
              >
                {S.resetScope}
              </button>
            )}
          </div>
        </details>
        {choosing && !listing ? (
          <>
            <h3>{S.chooseHeading}</h3>
            <p className="history-hint">{S.preserveHint}</p>
            <div className="history-agent-search">
              <input
                type="search"
                aria-label={R.searchAgents}
                placeholder={R.searchAgents}
                value={agentQuery}
                onChange={(event) => setAgentQuery(event.target.value)}
              />
              <span>
                {R.agentCount(visibleAgents.length, available.length)}
              </span>
            </div>
            {available.length > 0 && visibleAgents.length === 0 && (
              <div className="history-empty" role="status">
                <strong>{R.noAgents}</strong>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setAgentQuery("")}
                >
                  {R.clearSearch}
                </button>
              </div>
            )}
            <div className="history-agent-grid">
              {visibleAgents.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  aria-pressed={agentId === card.id}
                  disabled={busy}
                  onClick={() => chooseAgent(card.id)}
                >
                  <AgentLogo card={card} />
                  <span>
                    <strong>{card.name}</strong>
                    <small>
                      {card.status === "connected" ? S.connected : S.installed}
                    </small>
                  </span>
                  {agentId === card.id && (
                    <CheckCircleIcon
                      className="history-agent-check"
                      size={18}
                    />
                  )}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="history-source-row">
              <div>
                {selectedAgent && <AgentLogo card={selectedAgent} />}
                <strong>{selectedAgent?.name}</strong>
                <span>{S.existingConversations}</span>
              </div>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() =>
                  void work(async () => {
                    const scope = viewScope.current;
                    await release();
                    if (openRef.current && viewScope.current === scope)
                      setChoosing(true);
                  })
                }
              >
                {S.changeAgent}
              </button>
            </div>
            <p className="history-hint">{S.hint}</p>
          </>
        )}
        {!available.length && (
          <div className="history-empty">
            <ChatCircleTextIcon size={27} />
            <strong>{S.noAgentsTitle}</strong>
            <p>{S.noAgents}</p>
            {onPrepare && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={prepare}
              >
                {S.addAgent}
              </button>
            )}
          </div>
        )}
        {canReadOfficial &&
          !listing &&
          renderHistoryImportModes({
            known: showingKnown,
            busy,
            onChange: switchMode,
          })}
        {onPrepare && needsPreparation && available.length > 0 && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={prepare}
          >
            {S.prepareAgent}
          </button>
        )}
        {selectedAgent &&
          !listing &&
          (canReadOfficial ? (
            <div hidden={!showingKnown} className="history-known-panel">
              {knownEntry}
            </div>
          ) : (
            <details className="history-location history-hint">
              <summary>{S.savedLookupTitle}</summary>
              {knownEntry}
            </details>
          ))}
        {!showingKnown && outcome === "incomplete" && (
          <div className="history-outcome partial" role="alert">
            <WarningCircleIcon size={20} />
            <div>
              <strong>{S.operationIncomplete}</strong>
              {message && <p>{message}</p>}
              {!!failed.size && <p>{S.partialHint}</p>}
              <details className="history-outcome-details">
                <summary>{S.outcomeDetails}</summary>
                {error && <p>{error}</p>}
                {!!failedRows.length && (
                  <ul>
                    {failedRows.map((row) => (
                      <li key={row.nativeSessionId}>
                        {row.title ?? S.unknownTitle}
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            </div>
          </div>
        )}
        {!showingKnown && !choosing && !listing && missingLocationCount > 0 && (
          <div className="history-outcome partial" role="alert">
            <WarningCircleIcon size={20} />
            <p>{S.missingLocations(missingLocationCount)}</p>
          </div>
        )}
        {!showingKnown && !choosing && !listing && pagination.repeated && (
          <div className="history-outcome partial" role="alert">
            <WarningCircleIcon size={20} />
            <p>{S.repeatedCursor}</p>
          </div>
        )}
        {!showingKnown && outcome === "imported" && (
          <div className="history-outcome" role="status">
            <CheckCircleIcon size={20} />
            <div>
              <strong>{message}</strong>
              <p>{S.joinedHint}</p>
            </div>
          </div>
        )}
        {!showingKnown && listing && (
          <div className="history-empty" role="status">
            <CircleNotchIcon className="spin" size={25} />
            <strong>{S.searching}</strong>
            <p>{S.searchingHint}</p>
          </div>
        )}
        {!showingKnown && !choosing && !listing && searched && (
          <div className="history-search">
            <input
              aria-label={S.query}
              placeholder={S.query}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy || !agentId}
              onClick={() => void discover()}
            >
              {S.again}
            </button>
          </div>
        )}
        {!showingKnown &&
          !choosing &&
          !listing &&
          (outcome === "none" ? (
            <div className="history-empty">
              <ChatCircleTextIcon size={27} />
              <strong>{emptyMessage.title}</strong>
              <p>{emptyMessage.hint}</p>
              {unsupported && onNew && newConversationAgentId && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={startNew}
                >
                  {S.newChat}
                </button>
              )}
              {!unsupported && !!query.trim() && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setQuery("")}
                >
                  {S.clearQuery}
                </button>
              )}
            </div>
          ) : (
            <div className="history-columns">
              <div className="history-results">
                {selectable.length > 0 && (
                  <label className="history-select-all">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={allSelected}
                      onChange={() =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          selectable.forEach((r) =>
                            allSelected
                              ? next.delete(r.nativeSessionId)
                              : next.add(r.nativeSessionId),
                          );
                          return next;
                        })
                      }
                    />
                    {S.all}
                  </label>
                )}
                {visible.map((row) => {
                  const joined =
                    !row.locationConflict &&
                    !!(row.alreadyAddedId || added[row.nativeSessionId]);
                  const saved = joinedRow(row);
                  return (
                    <div
                      className={`history-row ${previewId === row.nativeSessionId ? "active" : ""}`}
                      key={row.nativeSessionId}
                    >
                      <input
                        type="checkbox"
                        aria-label={row.title ?? S.unknownTitle}
                        disabled={busy || !canAdd(row)}
                        checked={selected.has(row.nativeSessionId)}
                        onChange={() =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (next.has(row.nativeSessionId))
                              next.delete(row.nativeSessionId);
                            else next.add(row.nativeSessionId);
                            return next;
                          })
                        }
                      />
                      <button
                        type="button"
                        disabled={busy || row.locationConflict}
                        onClick={() => void view(row)}
                      >
                        <strong>{row.title ?? S.unknownTitle}</strong>
                        <small>
                          {row.locationConflict
                            ? S.locationConflict
                            : joined
                              ? S.added
                              : !row.locationAvailable
                                ? S.locationMissing
                                : !row.canLoad
                                  ? S.noLoad
                                  : row.isOpen
                                    ? S.busy
                                    : row.cwd === defaultCwd
                                      ? LIBRARY.ordinary
                                      : row.cwd}
                        </small>
                        {joined && (
                          <>
                            <small>
                              {S.returnedLocation}：{row.cwd || S.notProvided}
                            </small>
                            {saved ? (
                              <>
                                <small>
                                  {S.savedTitle}：
                                  {saved.title?.trim()
                                    ? saved.title
                                    : S.unknownTitle}
                                </small>
                                <small>
                                  {S.savedLocation}：
                                  {saved.cwd || S.notProvided}
                                </small>
                              </>
                            ) : (
                              <small>{S.savedUnavailable}</small>
                            )}
                          </>
                        )}
                      </button>
                      {failed.has(row.nativeSessionId) && canAdd(row) && (
                        <div className="history-row-failure">
                          <small>{S.rowFailed}</small>
                          <button
                            type="button"
                            className="btn btn-text"
                            disabled={busy}
                            onClick={() => void add([row])}
                          >
                            {S.retryRow}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="history-preview">
                <h3>{S.preview}</h3>
                {previewRow ? (
                  <>
                    <h4>{previewRow.title ?? S.unknownTitle}</h4>
                    {!previewRow.alreadyAddedId &&
                      !added[previewRow.nativeSessionId] && (
                        <div className="history-recheck">
                          <p>
                            {R.body}：
                            {preview?.nativeSessionId ===
                              previewRow.nativeSessionId &&
                            preview.replayComplete
                              ? R.bodyReceived
                              : R.bodyUnknown}
                          </p>
                          {previewRow.canLoad &&
                            previewRow.locationAvailable &&
                            !previewRow.isOpen && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-ghost"
                                  disabled={busy}
                                  onClick={() => void view(previewRow)}
                                >
                                  {R.previewRecheck}
                                </button>
                                <small>{R.previewRecheckHint}</small>
                              </>
                            )}
                        </div>
                      )}
                    {previewRow.alreadyAddedId ||
                    added[previewRow.nativeSessionId] ? (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={busy || !joinedRow(previewRow)}
                        onClick={() => openExisting(previewRow)}
                      >
                        {S.open}
                      </button>
                    ) : preview &&
                      preview.nativeSessionId === previewRow.nativeSessionId ? (
                      preview.replayComplete ? (
                        <>{renderHistoryPreviewBody(preview, defaultCwd)}</>
                      ) : (
                        <p>{S.loadFailed}</p>
                      )
                    ) : (
                      <p>{busy ? S.working : S.previewHint}</p>
                    )}
                  </>
                ) : (
                  <p>{S.previewHint}</p>
                )}
              </div>
            </div>
          ))}
        {!showingKnown && !choosing && searched && !unsupported && cursor && (
          <button
            type="button"
            className="btn btn-ghost history-load-more"
            disabled={busy}
            onClick={() => void discover(true)}
          >
            {S.more}
          </button>
        )}
      </div>
      {showingKnown ? (
        <footer>
          <button type="button" className="btn btn-ghost" onClick={close}>
            {S.cancel}
          </button>
          <div ref={setKnownFooter} />
        </footer>
      ) : (
        renderHistoryImportFooter({
          busy,
          choosing,
          hasAgent: Boolean(selectedAgent),
          selected: selectedRows.length,
          hiddenSelected,
          canClear: selected.size > 0,
          retry:
            selectedRows.length > 0 &&
            selectedRows.every((row) => failed.has(row.nativeSessionId)),
          next: nextPrimary,
          open: nextAdded ? () => void openExisting(nextAdded) : undefined,
          onStart: () => void (choosing ? discover() : add()),
          onClear: () => setSelected(new Set()),
          onClose: close,
        })
      )}
    </WorkspaceDialog>
  ) : null;
}
