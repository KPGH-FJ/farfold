import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { AgentCardModel } from "../runtime/agents";
import {
  threads,
  type IndexRow,
  type SidebarRow,
  useThreadsSnapshot,
} from "../runtime/sessions";
import {
  historySearch,
  type HistorySearchController,
  type HistorySearchOwner,
} from "../runtime/history_search_controller";
import {
  validHistoryQuery,
  type HistorySearchDisplayHit,
  type HistoryReadTarget,
} from "../runtime/history_search_types";
import {
  historyPreviewAgentKey,
  historyPreviewAssociationKey,
} from "../runtime/history_preview_scope";
import { HISTORY_SEARCH_STRINGS as S } from "../runtime/history_search_strings";
import { STRINGS } from "../runtime/strings";
import {
  HistorySearchResults,
  HistorySearchText,
} from "./HistorySearchResults";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { subscribeAuthenticationChanges } from "../runtime/authentication";
import { subscribeCredentialChanges } from "../runtime/credentials";
import "./HistorySearchPanel.css";

function selectedFacts(index: readonly IndexRow[], ids: readonly string[]) {
  return JSON.stringify(
    ids.map((id) => {
      const row = index.find((candidate) => candidate.id === id);
      return row
        ? [
            historyPreviewAssociationKey(
              [row],
              row.agentId,
              row.nativeSessionId ?? "",
            ),
            row.archived,
          ]
        : null;
    }),
  );
}

export function HistorySearchPanel({
  active,
  agents,
  agentOwners,
  rows,
  query,
  initialAgentId = "",
  scopeKey = "",
  onOpen,
  controller = historySearch,
}: {
  active: boolean;
  agents: AgentCardModel[];
  agentOwners?: ReadonlyMap<string, object>;
  rows: SidebarRow[];
  query: string;
  initialAgentId?: string;
  scopeKey?: string;
  onOpen(row: SidebarRow, opener?: HTMLElement): void;
  controller?: HistorySearchController;
}) {
  const snapshot = useThreadsSnapshot();
  const [agentId, setAgentId] = useState(initialAgentId);
  const [selections, setSelections] = useState<Record<string, Set<string>>>({});
  const selected = selections[agentId] ?? new Set<string>();
  const setSelected = (
    update: Set<string> | ((old: Set<string>) => Set<string>),
  ) =>
    setSelections((old) => ({
      ...old,
      [agentId]:
        typeof update === "function"
          ? update(old[agentId] ?? new Set())
          : update,
    }));
  const [preview, setPreview] = useState<HistorySearchDisplayHit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sourceOwner, setSourceOwner] = useState<object>(() => ({}));
  const live = useRef({ active, rows, agents, agentOwners, query, scopeKey });
  live.current = { active, rows, agents, agentOwners, query, scopeKey };
  const mounted = useRef(false);
  const selectionFieldset = useRef<HTMLFieldSetElement>(null);
  const activeOwner = useRef<HistorySearchOwner | null>(null);
  const chosenIds = [...selected];
  const selectionKey = JSON.stringify(chosenIds);
  const selectedRows = chosenIds.map((id) =>
    snapshot.index.find((row) => row.id === id),
  );
  const factsKey = selectedFacts(snapshot.index, chosenIds);
  const capturedRows = useRef({
    key: selectionKey,
    facts: factsKey,
    rows: selectedRows,
  });
  if (
    capturedRows.current.key !== selectionKey ||
    capturedRows.current.facts !== factsKey
  )
    capturedRows.current = {
      key: selectionKey,
      facts: factsKey,
      rows: selectedRows,
    };
  const captured = capturedRows.current.rows;
  const selectionAvailable = captured.every(
    (row) =>
      row?.nativeSessionId &&
      row.agentId === agentId &&
      !snapshot.threads.has(row.id) &&
      rows.some((candidate) => candidate.key === row.id),
  );
  const agentOwner = agentOwners?.get(agentId);
  const agentSource = historyPreviewAgentKey(
    agents.find((agent) => agent.id === agentId),
  );
  const owner = useMemo((): HistorySearchOwner => {
    let retired = false;
    const authority: HistorySearchOwner = {
      agentId,
      current() {
        if (retired) return false;
        const current = live.current,
          state = threads.getSnapshot();
        const valid =
          mounted.current &&
          activeOwner.current === authority &&
          current.active &&
          current.query === query &&
          current.scopeKey === scopeKey &&
          current.agentOwners?.get(agentId) === agentOwner &&
          historyPreviewAgentKey(
            current.agents.find((agent) => agent.id === agentId),
          ) === agentSource &&
          selectedFacts(state.index, chosenIds) === factsKey &&
          captured.every(
            (row) =>
              row?.nativeSessionId &&
              row.agentId === agentId &&
              !state.threads.has(row.id) &&
              current.rows.some((r) => r.key === row.id),
          );
        if (!valid) retired = true;
        return valid;
      },
    };
    return authority;
    // Equal values after any view/scope/program change must receive a new owner.
  }, [
    agentId,
    agentOwner,
    agentSource,
    factsKey,
    sourceOwner,
    selectionKey,
    scopeKey,
    query,
    active,
    captured,
    selectionAvailable,
  ]);
  activeOwner.current = owner;
  useEffect(() => {
    const retire = (agent?: string) => {
      const current = activeOwner.current;
      if (!current || (agent && current.agentId !== agent)) return;
      controller.retire(current);
      if (mounted.current) {
        setPreview(null);
        // Only a new view authority; this never restarts the retired read.
        setSourceOwner({});
      }
    };
    const stopIndex = threads.subscribe?.(() => {
      const current = activeOwner.current;
      if (current && !current.current()) retire();
    });
    const stopAuthentication = subscribeAuthenticationChanges(retire);
    const stopCredentials = subscribeCredentialChanges(() => retire());
    return () => {
      stopIndex?.();
      stopAuthentication();
      stopCredentials();
    };
  }, [controller]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.retire(owner);
    };
  }, [controller, owner]);
  useEffect(() => {
    setPreview(null);
    setError(null);
    if (!active || !owner.current()) controller.retire(owner);
    return () => controller.retire(owner);
  }, [active, controller, owner]);
  useSyncExternalStore(
    controller.subscribe,
    controller.snapshot,
    controller.snapshot,
  );
  useEffect(() => {
    if (!owner.current()) controller.retire(owner);
  });
  const view = controller.get(agentId);
  const flight = view.flight;
  const visibleOperation =
    flight?.owner === owner && owner.current() ? flight.operation : null;
  const displayOperation =
    visibleOperation?.source === "officialSessionLoad" &&
    visibleOperation.pendingCleanup
      ? { ...visibleOperation, hits: [] }
      : visibleOperation;
  const canOpenOriginal =
    !flight ||
    flight.source !== "officialSessionLoad" ||
    (flight.operation.settled && !flight.operation.pendingCleanup);
  useEffect(() => {
    if (
      visibleOperation?.source === "officialSessionLoad" &&
      visibleOperation.pendingCleanup
    )
      setPreview(null);
  }, [visibleOperation]);
  useEffect(() => {
    if (
      !active ||
      !flight ||
      flight.source === "officialSessionLoad" ||
      flight.unconfirmed ||
      flight.admissionClosed ||
      flight.operation?.settled
    )
      return;
    const timer = setInterval(
      () => controller.check(agentId, flight.expected.requestId),
      1000,
    );
    return () => clearInterval(timer);
  }, [
    active,
    agentId,
    controller,
    flight,
    flight?.admissionClosed,
    flight?.unconfirmed,
    flight?.operation?.settled,
  ]);
  const candidateRows = rows.filter((r) => r.agentId === agentId);
  const names = new Map(agents.map((a) => [a.id, a.name]));
  for (const row of rows)
    if (!names.has(row.agentId)) names.set(row.agentId, row.agentId);
  const title = (id: string) =>
    rows.find((r) => r.key === id)?.title || STRINGS.sessions.untitled;
  const canRead = (row: SidebarRow) => {
    const indexed = snapshot.index.find((r) => r.id === row.key);
    return Boolean(indexed?.nativeSessionId && !snapshot.threads.has(row.key));
  };
  const loadedCount = candidateRows.filter((row) =>
    snapshot.threads.has(row.key),
  ).length;
  const select = (id: string, checked: boolean) => {
    controller.retire(owner);
    setSelected((old) => {
      const next = new Set(old);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const chooseAgent = (id: string) => {
    controller.retire(owner);
    setAgentId(id);
    setPreview(null);
  };
  const clearInvalidSelection = (event: {
    currentTarget: HTMLButtonElement;
  }) => {
    if (
      !mounted.current ||
      activeOwner.current !== owner ||
      !live.current.active ||
      controller.get(agentId).flight
    )
      return;
    const current = threads.getSnapshot();
    const remaining = chosenIds.filter((id) => {
      const row = current.index.find((candidate) => candidate.id === id);
      return (
        row?.nativeSessionId &&
        !current.threads.has(id) &&
        live.current.rows.some((candidate) => candidate.key === id)
      );
    });
    if (remaining.length === chosenIds.length) return;
    const fieldset = selectionFieldset.current;
    if (fieldset?.ownerDocument.activeElement === event.currentTarget)
      fieldset.focus();
    controller.retire(owner);
    setSelected(new Set(remaining));
    setError(null);
  };
  const choosePreview = (hit: HistorySearchDisplayHit) => {
    if (
      active &&
      owner.current() &&
      controller.get(agentId).flight === flight &&
      flight?.owner === owner &&
      !(
        flight.source === "officialSessionLoad" &&
        flight.operation.pendingCleanup
      ) &&
      flight.operation?.hits.some((currentHit) => currentHit === hit)
    )
      setPreview(hit);
  };
  const openOriginal = () => {
    if (
      !preview ||
      !active ||
      !owner.current() ||
      controller.get(agentId).flight !== flight ||
      flight?.owner !== owner ||
      !canOpenOriginal ||
      !flight.operation?.hits.some((currentHit) => currentHit === preview)
    ) {
      setError(S.stale);
      return;
    }
    const row = live.current.rows.find((r) => r.key === preview.rowId);
    const indexed = threads
      .getSnapshot()
      .index.find((r: IndexRow) => r.id === preview.rowId);
    if (!row || !indexed || indexed.agentId !== agentId) {
      setError(S.sourceMissing);
      return;
    }
    setPreview(null);
    controller.retire(owner);
    onOpen(row);
  };
  const stateLabel =
    flight?.source === "officialSessionLoad"
      ? flight.operation.pendingCleanup
        ? S.readClosePending
        : flight.unconfirmed
          ? S.readUnconfirmed
          : flight.operation.settled
            ? S.complete
            : flight.cancelRequested
              ? S.readSettling
              : S.reading
      : !flight
        ? null
        : flight.admissionClosed
          ? S.closed
          : flight.unconfirmed
            ? S.unconfirmed
            : flight.operation?.settled
              ? flight.operation.state === "completed"
                ? S.complete
                : flight.operation.state === "cancelled"
                  ? S.cancelled
                  : S.failed
              : flight.operation?.state === "pendingCleanup"
                ? S.cleanup
                : flight.cancelRequested
                  ? S.cancelling
                  : S.reading;
  const previewCurrent =
    preview && displayOperation?.hits.some((hit) => hit === preview)
      ? preview
      : null;
  return (
    <section className="history-search-panel" aria-label={S.title}>
      <h2>{S.title}</h2>
      {controller
        .trackedAgents()
        .filter((id) => id !== agentId)
        .map((id) => (
          <button
            key={id}
            type="button"
            className="btn btn-ghost"
            onClick={() => chooseAgent(id)}
          >
            {S.track(names.get(id) ?? id)}
          </button>
        ))}
      <details className="history-search-coverage">
        <summary>{S.details}</summary>
        <p>{S.boundary}</p>
        <p>{S.limit}</p>
      </details>
      <label className="history-search-agent">
        {S.chooseAgent}
        <select value={agentId} onChange={(e) => chooseAgent(e.target.value)}>
          <option value="">{S.chooseAgent}</option>
          {[...names].map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {agentId && (
        <fieldset
          ref={selectionFieldset}
          tabIndex={-1}
          disabled={Boolean(flight)}
        >
          <legend>
            {S.chooseConversations} · {S.selected(selected.size)}
          </legend>
          {!candidateRows.length && <p>{S.noCandidates}</p>}
          <div className="history-search-candidates">
            {candidateRows.map((row) => (
              <label key={row.key}>
                <input
                  type="checkbox"
                  checked={selected.has(row.key)}
                  disabled={
                    !canRead(row) ||
                    (!selected.has(row.key) && selected.size >= 20)
                  }
                  onChange={(e) => select(row.key, e.target.checked)}
                />
                <span>
                  {row.title || STRINGS.sessions.untitled}
                  <small>
                    {!canRead(row)
                      ? snapshot.threads.has(row.key)
                        ? S.loaded
                        : S.errors.noNativeHistory
                      : row.cwd}
                  </small>
                </span>
              </label>
            ))}
          </div>
          {loadedCount > 0 && <p>{S.alreadyLoaded(loadedCount)}</p>}
        </fieldset>
      )}
      {!flight && view.selection?.source === "officialSdk" && (
        <div className="history-search-coverage">
          <p>{S.registeredScope}</p>
          {view.selection.availability === "available" && (
            <p>{S.registeredCheck}</p>
          )}
        </div>
      )}
      {!flight && (
        <div className="history-search-actions">
          <button
            className="btn btn-primary"
            type="button"
            disabled={
              !active ||
              !agentId ||
              !selected.size ||
              view.preparing ||
              !validHistoryQuery(query)
            }
            onClick={() => {
              if (
                !mounted.current ||
                activeOwner.current !== owner ||
                !owner.current()
              ) {
                setError(S.stale);
                return;
              }
              const current = threads.getSnapshot();
              const targets: HistoryReadTarget[] = chosenIds.map((id) => {
                const row = current.index.find(
                  (candidate) => candidate.id === id,
                )!;
                return {
                  rowId: row.id,
                  agentId: row.agentId,
                  cwd: row.cwd,
                  nativeSessionId: row.nativeSessionId,
                  unavailable: current.threads.has(id)
                    ? "alreadyOpen"
                    : row.nativeSessionId
                      ? null
                      : "noNativeHistory",
                };
              });
              setError(null);
              controller.startRead(owner, query, targets);
            }}
          >
            {S.readSelected}
          </button>
          <details>
            <summary>{S.savedRecords}</summary>
            <button
              className="btn btn-ghost"
              type="button"
              disabled={!active || !agentId || !selected.size || view.preparing}
              onClick={() => {
                if (
                  !mounted.current ||
                  activeOwner.current !== owner ||
                  !live.current.active
                )
                  return;
                if (!owner.current()) {
                  setError(S.stale);
                  return;
                }
                setError(null);
                void controller.prepare(owner, chosenIds);
              }}
            >
              {view.preparing ? S.preparing : S.prepare}
            </button>
            <button
              className="btn btn-ghost"
              type="button"
              disabled={
                !active ||
                view.selection?.availability !== "available" ||
                !validHistoryQuery(query)
              }
              onClick={() => controller.start(owner, query)}
            >
              {S.start}
            </button>
          </details>
          {!selectionAvailable && (
            <button
              className="btn btn-ghost"
              type="button"
              disabled={!active}
              onClick={clearInvalidSelection}
            >
              {S.clearInvalidSelection}
            </button>
          )}
          {query && !validHistoryQuery(query) && <p>{S.queryInvalid}</p>}
          <small>{S.officialStartup}</small>
        </div>
      )}
      {flight?.source === "officialSdk" && !visibleOperation && (
        <p>{S.registeredScope}</p>
      )}
      {view.error && <p role="status">{S.errors[view.error]}</p>}
      {view.selection?.availability === "unavailable" && (
        <ul>
          {view.selection.rows
            .filter((r) => r.code)
            .map((r) => (
              <li key={r.rowId}>
                {title(r.rowId)} · {S.errors[r.code!]}
              </li>
            ))}
        </ul>
      )}
      {flight && (
        <>
          <p role="status">{stateLabel}</p>
          {flight.source !== "officialSessionLoad" &&
            flight.owner !== owner &&
            !flight.admissionClosed &&
            !flight.operation?.settled && <p>{S.retained}</p>}
          {flight.error && <p>{S.errors[flight.error]}</p>}
          <div className="history-search-actions">
            {flight.source === "officialSessionLoad" &&
              !flight.operation.settled && (
                <>
                  <p>
                    {flight.operation.pendingCleanup
                      ? S.readClosePending
                      : S.readWaitOriginal}
                  </p>
                  {flight.operation.pendingCleanup ? (
                    <button
                      className="btn btn-ghost"
                      type="button"
                      disabled={flight.releasing || !flight.returned}
                      onClick={() => {
                        void controller
                          .retryReadClose(agentId, flight.expected.requestId)
                          .then((ok) => {
                            if (
                              !ok &&
                              live.current.active &&
                              controller.get(agentId).flight === flight
                            )
                              setError(S.releaseFailed);
                          });
                      }}
                    >
                      {S.readRetryClose}
                    </button>
                  ) : (
                    !flight.cancelRequested &&
                    flight.operation.state !== "unconfirmed" && (
                      <button
                        className="btn btn-ghost"
                        type="button"
                        onClick={() =>
                          controller.cancel(agentId, flight.expected.requestId)
                        }
                      >
                        {S.cancel}
                      </button>
                    )
                  )}
                </>
              )}
            {flight.source !== "officialSessionLoad" &&
              !flight.admissionClosed &&
              !flight.operation?.settled && (
                <>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={flight.checking}
                    onClick={() =>
                      controller.check(agentId, flight.expected.requestId)
                    }
                  >
                    {flight.checking ? S.checking : S.check}
                  </button>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={flight.cancelling}
                    onClick={() =>
                      controller.cancel(agentId, flight.expected.requestId)
                    }
                  >
                    {S.cancel}
                  </button>
                </>
              )}
            {(flight.admissionClosed || flight.operation?.settled) && (
              <button
                className="btn btn-ghost"
                type="button"
                disabled={flight.releasing}
                onClick={() => {
                  void controller
                    .dismiss(agentId, flight.expected.requestId)
                    .then((ok) => {
                      if (
                        !ok &&
                        live.current.active &&
                        controller.get(agentId).flight === flight
                      )
                        setError(S.releaseFailed);
                    });
                }}
              >
                {S.dismiss}
              </button>
            )}
          </div>
          {displayOperation && (
            <HistorySearchResults
              operation={displayOperation}
              title={title}
              onPreview={choosePreview}
            />
          )}
        </>
      )}
      {(!selectionAvailable || error) && (
        <p role="alert">{!selectionAvailable ? S.stale : error}</p>
      )}
      {active && previewCurrent && (
        <WorkspaceDialog title={S.preview} onClose={() => setPreview(null)}>
          <div className="workspace-dialog-body">
            <p>
              {visibleOperation?.source === "officialSessionLoad"
                ? S.readPreviewScope
                : S.previewScope}
            </p>
            <h3>{title(previewCurrent.rowId)}</h3>
            <HistorySearchText hit={previewCurrent} />
            {previewCurrent.textTruncated && <p>{S.truncated}</p>}
            {previewCurrent.matchesTruncated && <p>{S.matchesTruncated}</p>}
            <p>
              {visibleOperation?.source === "officialSdk"
                ? S.registeredOpen
                : visibleOperation?.source === "officialSessionLoad"
                  ? S.readOpenScope
                  : S.openScope}
            </p>
          </div>
          <footer>
            <button
              className="btn btn-primary"
              type="button"
              disabled={!canOpenOriginal}
              onClick={openOriginal}
            >
              {S.openConversation}
            </button>
          </footer>
        </WorkspaceDialog>
      )}
    </section>
  );
}
