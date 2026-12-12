import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { threads, type ThreadState } from "../runtime/sessions";
import {
  getSessionToolsController,
  type SessionToolsSnapshot,
} from "../runtime/session_tools_controller";
import type {
  SessionToolConfigurationReport,
  SessionToolsReport,
  SessionToolStartupReport,
} from "../runtime/session_tools_types";
import { SESSION_TOOLS_STRINGS as S } from "../runtime/session_tools_strings";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { SessionToolManagement } from "./SessionToolManagement";
import { SessionToolRecovery } from "./SessionToolRecovery";
import "./SessionToolsDialog.css";
import { useReportFilter } from "./useReportFilter";

const CONFIGURATION_SCOPE = ":configuration";

function reportAnnouncement(view: SessionToolsSnapshot): string {
  if (view.phase === "loading") return S.loading;
  if (view.checking) return S.checking;
  if (view.error) return S.errors[view.error];
  if (view.unresolved) return S.pending;
  const operation = view.operation;
  if (operation?.state !== "ready") return "";
  const configuration = operation.configurationReport;
  const report = configuration ?? operation.report;
  if (!report) return "";
  const count = report.reportedItemCount;
  const unit = configuration ? S.configuration.count : S.countUnit;
  const summary = `${S.count} ${count} ${unit}`;
  if (count > 0) return `${summary}。`;
  if (configuration) return `${summary}，配置情况仍未确认。`;
  if (operation.extensionName) return `${summary}，该扩展的工具情况仍未确认。`;
  return `${summary}。${S.incomplete}`;
}

export function SessionToolConfigurationView({
  report,
  previous = false,
}: {
  report: SessionToolConfigurationReport;
  previous?: boolean;
}) {
  const copy = S.configuration;
  const heading = previous ? S.previousReport : copy.title;
  return (
    <section className="session-tools-report" aria-label={heading}>
      <h3>{heading}</h3>
      <p>
        {previous ? copy.previousCount : S.count} {report.reportedItemCount}{" "}
        {copy.count}
      </p>
      <p className="session-tools-note">
        {S.received}：
        <time>{new Date(report.observedAtMs).toLocaleString()}</time>
      </p>
      <p className="session-tools-note">
        {copy.source} {copy.connection}
      </p>
      {report.reportedItemCount === 0 && <p>{copy.empty}</p>}
      {report.itemsTruncated && <p>{S.truncated}</p>}
      {report.items.length > 0 && (
        <ul className="session-tools-items">
          {report.items.map((item, index) => (
            <li key={index}>
              <strong>{item.name ?? copy.unnamed}</strong>
              <p>{copy.kinds[item.kind]}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A returned catalogue is a report, never a connection or invocation receipt. */
export function SessionToolsReportView({
  report,
  scope,
  filterValue,
  previous = false,
}: {
  report: SessionToolsReport;
  scope?: string;
  filterValue?: { text: string; setText: (text: string) => void };
  previous?: boolean;
}) {
  const filter = useReportFilter(
    report,
    report.items,
    "筛选报告中的工具",
    filterValue,
  );
  return (
    <section className="session-tools-report" aria-label={scope ?? S.title}>
      {scope && <h3>{scope}</h3>}
      <header className="session-tools-report-summary">
        <strong>
          {previous ? `${S.previousReport} ·` : S.count}{" "}
          {report.reportedItemCount} {S.countUnit}
        </strong>
        <span className="session-tools-note">
          {S.received}：
          <time>{new Date(report.observedAtMs).toLocaleString()}</time>
        </span>
      </header>
      <p className="session-tools-note">
        {S.incomplete} {S.limits}
      </p>
      {report.itemsTruncated && <p>{S.truncated}</p>}
      {filter.controls}
      {report.items.length > 0 && (
        <ul className="session-tools-items">
          {report.items.map(
            (item, index) =>
              filter.matches(item) && (
                <li key={index}>
                  <strong>{item.name}</strong>
                  {item.nameTruncated && <p>{S.nameTruncated}</p>}
                  <p>
                    {S.permission}：
                    {item.permission === null
                      ? S.permissionUnknown
                      : S.permissions[item.permission]}
                  </p>
                  {item.description !== null && (
                    <details>
                      <summary>{S.description}</summary>
                      <p className="session-tools-description">
                        {item.description}
                      </p>
                      {item.descriptionTruncated && (
                        <p>{S.descriptionTruncated}</p>
                      )}
                    </details>
                  )}
                </li>
              ),
          )}
        </ul>
      )}
      <p className="session-tools-note">{S.permissionNotice}</p>
    </section>
  );
}

function startupSummary(report: SessionToolStartupReport) {
  const { reportedCount, loadedCount, failedCount, unknownCount } = report;
  const uncounted = reportedCount - loadedCount - failedCount - unknownCount;
  const summary = ["打开对话时的扩展加载记录"];
  if (failedCount > 0) summary.push(`${failedCount} 项加载失败`);
  if (unknownCount > 0) summary.push(`${unknownCount} 项结果未知`);
  if (uncounted > 0) summary.push(`${uncounted} 项未统计`);
  return summary.join(" · ");
}

export function SessionToolStartupView({
  report,
}: {
  report: SessionToolStartupReport;
}) {
  const { reportedCount, loadedCount, failedCount, unknownCount } = report;
  return (
    <section aria-label={S.startup.title}>
      <h3>{S.startup.title}</h3>
      <p>
        {S.startup.reported} {reportedCount} 项结果
      </p>
      {reportedCount > 0 && (
        <p>
          {S.startup.loaded} {loadedCount} 项，{S.startup.failed} {failedCount}{" "}
          项，{S.startup.unknown} {unknownCount} 项。
        </p>
      )}
      {loadedCount + failedCount + unknownCount < reportedCount && (
        <p>{S.startup.truncated}</p>
      )}
      <p className="session-tools-note">{S.startup.limits}</p>
    </section>
  );
}

export function SessionToolsDialog({
  thread,
  title,
  active,
  onClose,
  returnFocusRef,
}: {
  thread: ThreadState;
  title: string;
  active: boolean;
  onClose(): void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const controller = useMemo(
    () => getSessionToolsController(thread, () => threads.thread(thread.key)),
    [thread, thread.connectionId, thread.nativeSessionId, thread.cwd],
  );
  const view = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const capability =
    active && controller.isCurrent() ? thread.sessionToolInventory : null;
  const hasConfiguration = capability?.configuration === true;
  const configurationOnly =
    hasConfiguration && capability.toolsUnavailable === true;
  const operationScope = controller.requestedConfiguration
    ? CONFIGURATION_SCOPE
    : (controller.requestedExtension ?? "");
  const requestedScope = configurationOnly
    ? CONFIGURATION_SCOPE
    : operationScope;
  const [selection, setSelection] = useState(() => ({
    controller,
    name: requestedScope,
  }));
  // The controller can outlive the dialog. Announce only work requested here.
  const [announcedRequest, setAnnouncedRequest] = useState<{
    controller: typeof controller;
    operationId: string;
  } | null>(() => null);
  const mounted = useRef(true);
  const latest = useRef({ active, controller, onClose });
  latest.current = { active, controller, onClose };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const owns = () =>
    mounted.current &&
    latest.current.active &&
    latest.current.controller === controller &&
    controller.isCurrent();
  const close = () => {
    if (mounted.current && latest.current.active) latest.current.onClose();
  };
  const report = controller.isCurrent() ? view.lastReport : null;
  const [shownPreviousScope, showPreviousScope] = useState<string | null>(
    () => null,
  );
  const [filters, setFilters] = useState(() => ({
    controller,
    byScope: new Map<string, string>(),
  }));
  const filterScope = report?.extensionName ?? "";
  const filterValue = {
    text:
      filters.controller === controller
        ? (filters.byScope.get(filterScope) ?? "")
        : "",
    setText: (text: string) => {
      if (!owns()) return;
      const byScope = new Map(
        filters.controller === controller ? filters.byScope : undefined,
      );
      if (text) byScope.set(filterScope, text);
      else byScope.delete(filterScope);
      setFilters({ controller, byScope });
    },
  };
  const emptyExtension =
    controller.isCurrent() && view.operation?.report?.reportedItemCount === 0
      ? view.operation.extensionName
      : undefined;
  const extensions = capability?.extensions;
  const scope =
    !configurationOnly && selection.controller === controller
      ? selection.name
      : requestedScope;
  const configuration = hasConfiguration && scope === CONFIGURATION_SCOPE;
  const currentConfiguration = configuration
    ? view.operation?.configurationReport
    : undefined;
  const selected = configuration || extensions?.includes(scope) ? scope : "";
  const canChooseScope =
    !configurationOnly && (hasConfiguration || !!extensions?.length);
  const reportMatchesScope =
    report &&
    !configuration &&
    report.extensionName === (selected || undefined);
  const previousVisible = shownPreviousScope === selected;
  const currentReport =
    report &&
    !configuration &&
    view.operation?.report === report.value &&
    report.extensionName === (selected || undefined);
  const announcement =
    active &&
    controller.isCurrent() &&
    announcedRequest?.controller === controller &&
    announcedRequest.operationId === view.operationId &&
    selected === operationScope
      ? reportAnnouncement(view)
      : "";
  const blocked = controller.blockedFor(configuration ? true : undefined);
  const error = requestedScope === selected ? (view.error ?? blocked) : blocked;
  const actionDisabled =
    !active ||
    !controller.isCurrent() ||
    (view.unresolved
      ? view.checking || view.phase === "loading"
      : blocked !== null);
  const startup =
    active && controller.isCurrent()
      ? thread.sessionToolInventory?.startup
      : null;
  return (
    <WorkspaceDialog
      title={S.title}
      onClose={close}
      returnFocusRef={returnFocusRef}
      returnFocusWhen={() => active && controller.isCurrent()}
    >
      <p
        className="session-tools-announcement"
        role="status"
        aria-atomic="true"
      >
        {announcement}
      </p>
      <div
        className="workspace-dialog-body session-tools-body"
        aria-busy={view.unresolved || undefined}
      >
        <p className="session-tools-context">{title}</p>
        <p className="session-tools-note">{S.scope}</p>
        {thread.sessionToolRecoveryRequired && (
          <SessionToolRecovery thread={thread} active={active} />
        )}
        {canChooseScope && (
          <label className="session-tools-filter">
            <span>{S.filter}</span>
            <select
              value={selected}
              disabled={
                view.unresolved || blocked === "busy" || blocked === "changed"
              }
              onChange={(event) => {
                if (owns()) {
                  setSelection({ controller, name: event.target.value });
                  setAnnouncedRequest(null);
                  showPreviousScope(null);
                }
              }}
            >
              <option value="">{S.allTools}</option>
              {hasConfiguration && (
                <option value={CONFIGURATION_SCOPE}>
                  {S.configuration.title}
                </option>
              )}
              {extensions?.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        {(view.phase === "idle" ||
          (!view.unresolved &&
            !error &&
            (configuration
              ? !currentConfiguration && !view.lastConfiguration
              : !reportMatchesScope))) && (
          <p>{configuration ? S.configuration.initial : S.initial}</p>
        )}
        {view.unresolved && (
          <p>{view.phase === "loading" ? S.loading : S.pending}</p>
        )}
        {error && <p>{S.errors[error]}</p>}
        {currentConfiguration && (
          <SessionToolConfigurationView report={currentConfiguration} />
        )}
        {configuration &&
          view.lastConfiguration &&
          currentConfiguration !== view.lastConfiguration && (
            <SessionToolConfigurationView
              report={view.lastConfiguration}
              previous
            />
          )}
        {emptyExtension && (
          <p className="session-tools-note">
            <bdi>{emptyExtension}</bdi> · {S.emptyScopedReport}
          </p>
        )}
        {report && !reportMatchesScope && (
          <button
            type="button"
            className="btn btn-text"
            aria-expanded={previousVisible}
            onClick={() => showPreviousScope(previousVisible ? null : selected)}
          >
            {S.previousReport} · <bdi>{report.extensionName ?? S.allTools}</bdi>
          </button>
        )}
        {report && (
          <div hidden={!reportMatchesScope && !previousVisible}>
            <SessionToolsReportView
              report={report.value}
              scope={report.extensionName ?? S.allTools}
              filterValue={filterValue}
              previous={!currentReport}
            />
          </div>
        )}
        {startup && (
          <details className="session-tools-startup">
            <summary>{startupSummary(startup)}</summary>
            <SessionToolStartupView report={startup} />
          </details>
        )}
        <p className="session-tools-note">{S.notice}</p>
        {capability?.management && (
          <SessionToolManagement
            thread={thread}
            active={active}
            readPending={view.unresolved}
          />
        )}
      </div>
      <footer>
        <button type="button" className="btn btn-ghost" onClick={close}>
          {S.close}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          aria-disabled={actionDisabled || undefined}
          onClick={() => {
            if (!owns() || actionDisabled) return;
            const started = view.unresolved
              ? controller.check()
              : controller.read(
                  configuration ? undefined : selected || undefined,
                  configuration ? true : undefined,
                );
            if (!started) return;
            const { operationId } = controller.getSnapshot();
            if (operationId) setAnnouncedRequest({ controller, operationId });
          }}
        >
          {view.unresolved
            ? view.checking
              ? S.checking
              : S.check
            : requestedScope === selected && (view.operation || view.error)
              ? S.refresh
              : S.read}
        </button>
      </footer>
    </WorkspaceDialog>
  );
}
