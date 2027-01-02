import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { AgentCardModel, AgentsState } from "../runtime/agents";
import { STRINGS } from "../runtime/strings";
import { uiError } from "../runtime/ui_error";
import {
  canCancelProgramInstall,
  installProgressLabel,
} from "../runtime/program_progress";
import { threads } from "../runtime/sessions";
import { R5_PROGRAM_STRINGS as R } from "../runtime/r5_program_strings";
import { ProgramChangeReview, type ProgramChange } from "./ProgramChangeReview";
import { AGENT_REDESIGN as U } from "../runtime/agent_redesign_strings";
import { MeasureInstallation } from "./InstallationNotice";
import { DangerConfirm } from "./DangerConfirm";
import "../r5-program-access.css";
export interface Installation {
  id: string;
  source: string;
  path: string;
  version: string | null;
  managedRoot: string | null;
  programOnly: boolean;
  selected: boolean;
  inUse: boolean;
  canUninstall: boolean;
  canReattach?: boolean;
  sdkConversationScope?: "existingSettings" | "savedApi";
  sdkConversations?: boolean;
  sdkProgramCheck?: boolean;
}
type SdkProgramReport = { version: string; protocolSupported: boolean };
export function useProgramInventory(
  card: AgentCardModel,
  busy: unknown,
  enabled = true,
) {
  const [items, setItems] = useState<Installation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const revision = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++revision.current;
    setLoading(true);
    try {
      const next = await invoke<Installation[]>("agent_installations", {
        agentId: card.id,
      });
      if (ticket === revision.current) {
        setItems(next);
        setError(null);
      }
    } catch (e) {
      if (ticket === revision.current)
        setError(uiError(e, STRINGS.access.loadProgramsFailed));
    } finally {
      if (ticket === revision.current) setLoading(false);
    }
  }, [card.id]);
  useEffect(() => {
    if (enabled) void refresh();
    return () => {
      revision.current++;
    };
  }, [
    refresh,
    card.status,
    card.version,
    card.discoveredPath,
    card.localVersion,
    JSON.stringify(card.discoveredAlternatives),
    card.localScanComplete,
    card.programEnv,
    card.programPath,
    busy,
    enabled,
  ]);
  return { items, error, loading, refresh };
}
export type ProgramInventory = ReturnType<typeof useProgramInventory>;
export function programSummary(
  card: AgentCardModel,
  inventory: Pick<ProgramInventory, "items" | "loading" | "error">,
): string {
  const S = STRINGS.access;
  if (inventory.loading) return S.loading;
  if (inventory.error) return S.unknownVersion;
  const programs = inventory.items.filter(
    (item) => item.programOnly === Boolean(card.programEnv),
  );
  const selected = programs.find((item) => item.selected);
  const version =
    selected?.version ??
    (card.status === "discovered" ? card.localVersion : null);
  const label =
    version ??
    (card.bundledProgram && !card.programPath && card.source
      ? STRINGS.install.bundledProgram
      : S.unknownVersion);
  if (label === STRINGS.install.bundledProgram && programs.length === 0)
    return label;
  return `${label} · ${S.installedCount(programs.length)}`;
}
export function ProgramManager({
  active = true,
  card,
  agents,
  inventory,
  onInstall,
  installOptions,
  installDisabled = false,
  showHeading = true,
  sharedProgressVisible = false,
  onConnect,
  connectDisabled = false,
  prerequisitesReady = true,
}: {
  active?: boolean;
  card: AgentCardModel;
  agents: AgentsState;
  inventory: ProgramInventory;
  onInstall?: () => Promise<unknown>;
  installOptions?: ReactNode;
  installDisabled?: boolean;
  showHeading?: boolean;
  sharedProgressVisible?: boolean;
  onConnect?: () => Promise<void>;
  connectDisabled?: boolean;
  prerequisitesReady?: boolean;
}) {
  const S = STRINGS.access;
  const { items, refresh } = inventory;
  const [busy, setBusy] = useState<
    "check" | "sdk" | "remove" | "connect" | null
  >(null);
  const checking = busy === "check" || busy === "sdk";
  const [actionError, setError] = useState<string | null>(null);
  const [catalogReadError, setCatalogReadError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [sdkCheck, setSdkCheck] = useState<{
    owner: string;
    report: SdkProgramReport | null;
    error?: string;
  } | null>(null);
  const operationPending = useRef(false);
  const [change, setChange] = useState<ProgramChange | null>(null);
  const [changeRequested, setChangeRequested] = useState(false);
  const operationBusy = !!busy || !!agents.busy[card.id];
  // Program changes end safe idle connections themselves on the backend;
  // only in-flight operations, inventory state and explicit blockers lock.
  const locked = operationBusy || inventory.loading || !!inventory.error;
  const listError = catalogReadError ?? agents.loadError;
  const readAgentList = async () => {
    try {
      await agents.refresh();
      setCatalogReadError(null);
    } catch (reason) {
      setCatalogReadError(uiError(reason, STRINGS.agents.errors.refreshFailed));
    }
  };
  const act = async (
    kind: "check" | "sdk" | "remove" | "connect",
    fn: () => Promise<unknown>,
  ) => {
    if (
      operationPending.current ||
      locked ||
      (kind === "connect" && (connectDisabled || !prerequisitesReady))
    )
      return false;
    operationPending.current = true;
    setBusy(kind);
    setError(null);
    if (sdkCheck?.error) setSdkCheck(null);
    try {
      const result = await fn();
      if (result === false) return false;
      if (kind !== "connect") {
        setConfirm(null);
        await readAgentList();
      }
      return true;
    } catch (e) {
      setError(uiError(e, S.failure));
      return false;
    } finally {
      try {
        await refresh();
      } finally {
        operationPending.current = false;
        setBusy(null);
      }
    }
  };
  const progress = agents.installProgress[card.id];
  const companionProgramsApply = Boolean(card.programEnv);
  const current = items.find(
    (item) => item.selected && item.programOnly === companionProgramsApply,
  );
  const component = companionProgramsApply
    ? items.find((item) => item.selected && !item.programOnly)
    : undefined;
  const sdkOwner =
    current?.sdkProgramCheck && !inventory.error
      ? JSON.stringify([card.id, current.id, current.path, current.version])
      : null;
  // Returning to the same program must not revive a previous check, even
  // if its reply arrived after the selection changed.
  if (sdkCheck && sdkCheck.owner !== sdkOwner) setSdkCheck(null);
  const error =
    actionError ?? (sdkCheck?.owner === sdkOwner ? sdkCheck.error : null);
  const ready = card.status === "connected" || prerequisitesReady;
  // A dependency found on the system can be ready without an explicit
  // program choice. Keep a separately installed version within reach.
  const unconfigured =
    companionProgramsApply &&
    !current &&
    !card.programPath &&
    !card.bundledProgram;
  const currentStatus =
    card.status === "connected"
      ? unconfigured ||
        (companionProgramsApply && !current && !prerequisitesReady)
        ? U.componentConnected
        : U.programReady
      : prerequisitesReady
        ? S.prepared
        : R.preparationRequired;
  // A separately installed program needs an explicit choice. Surface it
  // without promoting a component or a discovered path to the active program.
  const registered = card.status === "installed" || card.status === "connected";
  const externalProgram =
    card.source === "discovered" || (!registered && card.registerable);
  const canReattach = (item: Installation) =>
    !registered &&
    !!item.managedRoot &&
    !item.programOnly &&
    item.canReattach === true;
  const choices =
    inventory.loading || inventory.error
      ? []
      : items.filter(
          (item) =>
            canReattach(item) ||
            (unconfigured &&
              registered &&
              item.programOnly &&
              item.managedRoot),
        );
  const otherItems = items.filter(
    (item) => item.id !== current?.id && !choices.includes(item),
  );
  const scopeFor = (update = false) =>
    JSON.stringify([
      card.id,
      card.status,
      card.programEnv,
      card.programPath,
      card.source,
      card.bundledProgram,
      items,
      locked,
      installDisabled,
      update
        ? [
            card.registryId,
            card.registryVersion,
            card.installable,
            card.platformAvailable,
          ]
        : null,
    ]);
  // A previously invalidated choice must stay invalid even when a catalog
  // refresh later returns exactly the same values. Each new review owns its
  // own callbacks, including when the user reopens an identical choice.
  const pendingChange = useRef<ProgramChange | null>(null);
  if (
    change &&
    pendingChange.current === change &&
    (!active || change.scope !== scopeFor(change.update))
  ) {
    pendingChange.current = null;
  }
  const reviewChange = (
    candidate: string,
    apply: ProgramChange["apply"],
    action: "select" | "component" | "update" | "reattach" = "select",
  ) => {
    const update = action === "update";
    if (locked || (update && installDisabled)) return;
    const changingComponent = companionProgramsApply && action !== "select";
    const selected = changingComponent ? component : current;
    const next: ProgramChange = {
      scope: scopeFor(update),
      component: changingComponent,
      reattach: action === "reattach",
      replaceExternal: update && externalProgram,
      current: selected
        ? `${selected.version ?? S.unknownVersion} · ${selected.path}`
        : changingComponent
          ? S.unknownVersion
          : (card.programPath ??
            (card.bundledProgram
              ? STRINGS.install.bundledProgram
              : U.unspecifiedProgram)),
      candidate,
      apply,
      update,
    };
    setChangeRequested(false);
    pendingChange.current = next;
    setChange(next);
  };

  const canSelectProgram = registered && !!card.programEnv;
  const externalSetup = !registered && !card.installable && !card.registerable;
  const officialUrl =
    card.installGuide ?? card.presentation?.sourceUrl ?? card.sourceUrl;
  const officialGuide = officialUrl && (
    <button
      className="btn btn-ghost"
      onClick={() =>
        void openUrl(officialUrl).catch((e) => setError(uiError(e, S.failure)))
      }
    >
      {externalProgram ? U.externalUpdate : R.officialGuide}
    </button>
  );
  const managementActions = (item: Installation) => (
    <>
      {(item.sdkConversationScope || item.sdkConversations) && (
        <button
          className="btn btn-ghost"
          disabled={locked}
          onClick={() => {
            void act("sdk", () =>
              threads.changeDraftRoute(card.id, () =>
                invoke<boolean | null>("agent_sdk_conversation_select", {
                  agentId: card.id,
                  installationId: item.sdkConversations ? null : item.id,
                }),
              ),
            );
          }}
        >
          {item.sdkConversations
            ? R.sdkDisable
            : item.sdkConversationScope === "savedApi"
              ? R.sdkSavedApiForNew
              : R.sdkForNew}
        </button>
      )}
      {item.managedRoot && item.canUninstall && (
        <button
          className="btn btn-ghost"
          disabled={locked}
          onClick={() => {
            if (!locked && item.canUninstall) setConfirm(item.id);
          }}
        >
          {S.uninstall}
        </button>
      )}
    </>
  );
  const renderInstallation = (
    item: Installation,
    primary = false,
    appliesToLaunch = !item.programOnly || companionProgramsApply,
  ) => (
    <div
      className="program-row"
      data-selected={appliesToLaunch && item.selected}
      key={item.id}
    >
      <div className="program-row-main">
        <div className="program-row-summary">
          <div className="program-row-title">
            <strong>
              {primary ? card.name : (item.version ?? S.unknownVersion)}
            </strong>
            <span
              className={
                appliesToLaunch && item.selected && (!primary || ready)
                  ? "program-selected"
                  : "program-not-selected"
              }
            >
              {primary
                ? currentStatus
                : item.selected && appliesToLaunch
                  ? item.inUse
                    ? S.inUse
                    : S.selected
                  : S.notSelected}
            </span>
          </div>
          {!primary && (
            <p className="program-row-description">
              {item.programOnly || !card.programEnv ? S.program : S.component}
              {" · "}
              {item.managedRoot ? S.managed : R.external}
            </p>
          )}
          {item.sdkConversations && (
            <p className="program-row-description">
              {item.sdkConversationScope === "savedApi"
                ? R.sdkSavedApiSelected
                : item.sdkConversationScope === "existingSettings"
                  ? R.sdkSelected
                  : R.sdkSelectionNeedsCheck}
            </p>
          )}
          {item.sdkConversationScope === "savedApi" && (
            <p className="program-row-description">{R.sdkSavedApiScope}</p>
          )}
          {item.sdkProgramCheck &&
            sdkCheck?.report &&
            sdkCheck.owner === sdkOwner && (
              <p className="program-row-description" role="status">
                {sdkCheck.report.protocolSupported
                  ? R.sdkProgramReady(sdkCheck.report.version)
                  : R.sdkProgramUnsupported(sdkCheck.report.version)}
              </p>
            )}
          <details className="program-path">
            <summary>{R.installationDetails}</summary>
            {primary && (
              <p>
                {item.programOnly || !card.programEnv ? S.program : S.component}{" "}
                ·{" "}
                {item.managedRoot && item.version
                  ? R.inventoryVersion(item.version)
                  : (item.version ?? S.unknownVersion)}
              </p>
            )}
            <p>
              {item.managedRoot
                ? S.managed
                : item.source === "unverified"
                  ? S.unverifiedInstall
                  : S.external}
            </p>
            <p className="installation-path">{item.path}</p>
            {item.managedRoot && (
              <MeasureInstallation
                key={"usage-" + item.id}
                target={{
                  kind: "managed",
                  agentId: card.id,
                  installationId: item.id,
                }}
              />
            )}
          </details>
        </div>
        <div className="ac-actions">
          {primary && card.status === "installed" && onConnect && (
            <button
              className={
                prerequisitesReady ? "btn btn-primary" : "btn btn-ghost"
              }
              disabled={locked || connectDisabled || !prerequisitesReady}
              onClick={() => void act("connect", onConnect)}
            >
              {U.programCheck}
            </button>
          )}
          {!item.selected && appliesToLaunch && (
            <button
              className="btn btn-primary"
              disabled={locked || (!registered && !canReattach(item))}
              onClick={() =>
                reviewChange(
                  `${item.version ?? S.unknownVersion} · ${item.path}`,
                  canReattach(item)
                    ? () => agents.selectInstallation(card.id, item.id, true)
                    : () => agents.selectInstallation(card.id, item.id),
                  canReattach(item)
                    ? "reattach"
                    : item.programOnly
                      ? "select"
                      : "component",
                )
              }
            >
              {companionProgramsApply && !item.programOnly
                ? U.selectComponent
                : S.select}
            </button>
          )}
          {item.sdkProgramCheck && sdkOwner && (
            <button
              className="btn btn-ghost"
              disabled={locked}
              onClick={() => {
                void act("sdk", async () => {
                  const pending = { owner: sdkOwner, report: null };
                  setSdkCheck(pending);
                  try {
                    const report = await invoke<SdkProgramReport>(
                      "agent_sdk_program_check",
                      { agentId: card.id, installationId: item.id },
                    );
                    setSdkCheck((check) =>
                      check === pending ? { ...pending, report } : check,
                    );
                  } catch (reason) {
                    const error = uiError(reason, S.failure);
                    setSdkCheck((check) =>
                      check === pending ? { ...pending, error } : check,
                    );
                    return false;
                  }
                });
              }}
            >
              {R.sdkProgramCheck}
            </button>
          )}
          {choices.includes(item) &&
          (item.canUninstall ||
            item.sdkConversationScope ||
            item.sdkConversations) ? (
            <details>
              <summary>{U.otherActions}</summary>
              {managementActions(item)}
            </details>
          ) : (
            managementActions(item)
          )}
        </div>
      </div>
      {confirm === item.id && (
        <DangerConfirm
          busy={!!busy}
          confirmLabel={S.uninstallConfirm}
          confirmDisabled={locked || !item.canUninstall}
          onConfirm={() => {
            if (!item.canUninstall) return;
            void act("remove", () =>
              invoke("agent_installation_uninstall", {
                agentId: card.id,
                installationId: item.id,
              }),
            );
          }}
          cancelLabel={S.cancel}
          onCancel={() => setConfirm(null)}
        >
          <p>{S.uninstallHint}</p>
          <p className="installation-path">{item.path}</p>
        </DangerConfirm>
      )}
    </div>
  );
  const refreshButton = (
    <button
      className="btn btn-text"
      disabled={!!busy || inventory.loading}
      onClick={() => {
        void refresh();
        if (listError) void readAgentList();
      }}
    >
      {S.retry}
    </button>
  );
  const compact =
    !showHeading &&
    card.status === "discovered" &&
    card.registerable &&
    !inventory.error &&
    !listError;
  return (
    <section className="program-manager" aria-label={S.manage}>
      {!compact && (
        <div className="program-manager-heading s-head-row">
          {showHeading && <h3 className="s-h">{R.currentProgram}</h3>}
          {refreshButton}
        </div>
      )}
      {(error || inventory.error || agents.errors[card.id] || listError) && (
        <div role="alert" className="ac-error">
          {error ?? inventory.error ?? agents.errors[card.id] ?? listError}
        </div>
      )}
      {(checking ||
        (!sharedProgressVisible &&
          (busy === "connect" || agents.busy[card.id] === "install"))) && (
        <p role="status">
          {busy === "connect"
            ? STRINGS.agents.connecting
            : checking
              ? S.checking
              : installProgressLabel(
                  progress,
                  STRINGS.install.stages[progress?.stage ?? "prepare"] ??
                    STRINGS.common.loading,
                )}
          {!sharedProgressVisible &&
            busy !== "connect" &&
            busy !== "sdk" &&
            agents.busy[card.id] === "install" &&
            canCancelProgramInstall(progress) && (
              <button
                className="btn btn-text"
                onClick={() => void agents.cancelInstall(card.id)}
              >
                {S.cancelOperation}
              </button>
            )}
        </p>
      )}
      {inventory.loading && (
        <p role="status" className="auth-note">
          {S.loading}
        </p>
      )}
      {!current &&
        (card.status === "installed" || card.status === "connected") && (
          <div className="program-empty">
            <div className="program-row-title">
              <strong>{card.name}</strong>
              <span
                className={ready ? "program-selected" : "program-not-selected"}
              >
                {currentStatus}
              </span>
            </div>
            {card.status === "installed" && onConnect && (
              <button
                className={
                  prerequisitesReady ? "btn btn-primary" : "btn btn-ghost"
                }
                disabled={locked || connectDisabled || !prerequisitesReady}
                onClick={() => void act("connect", onConnect)}
              >
                {U.programCheck}
              </button>
            )}
          </div>
        )}
      {!current &&
        otherItems.length === 0 &&
        card.status !== "installed" &&
        card.status !== "connected" &&
        !card.registerable &&
        !inventory.loading &&
        !inventory.error && <p className="auth-note">{S.installationsEmpty}</p>}
      {current && (
        <div className="program-current">
          {renderInstallation(current, true)}
        </div>
      )}
      {choices.length > 0 && (
        <div className="program-installations">
          <p className="auth-note">
            {!registered
              ? U.retainedProgram
              : prerequisitesReady
                ? U.keepOrChooseInstalled
                : U.chooseInstalled}
          </p>
          {choices.map((item) => renderInstallation(item))}
        </div>
      )}
      {(externalSetup || externalProgram) && officialGuide}
      {(!externalSetup || otherItems.length > 0) && (
        <details className="program-installation-management">
          <summary>{R.manageInstallations}</summary>
          {!!otherItems.length && (
            <div className="program-installations">
              {otherItems.map((item) => renderInstallation(item))}
            </div>
          )}
          {installOptions}
          <div className="ac-actions program-actions">
            {compact && refreshButton}
            {card.installable && (registered || card.registerable) && (
              <button
                className="btn btn-ghost"
                disabled={locked || installDisabled || !onInstall}
                onClick={() => {
                  if (onInstall)
                    reviewChange(
                      card.registryVersion
                        ? card.name + " " + card.registryVersion
                        : U.candidateUpdate,
                      onInstall,
                      "update",
                    );
                }}
              >
                {externalProgram
                  ? U.installAndSelect
                  : card.programEnv
                    ? S.componentUpdate
                    : STRINGS.install.update}
              </button>
            )}
            {!externalSetup && !externalProgram && officialGuide}
            {canSelectProgram && (
              <button
                className="btn btn-ghost"
                disabled={locked}
                onClick={() =>
                  void (async () => {
                    if (locked) return;
                    try {
                      const path = await open({
                        directory: false,
                        multiple: false,
                      });
                      if (typeof path === "string")
                        reviewChange(path, () =>
                          agents.selectProgram(card.id, path),
                        );
                    } catch (e) {
                      setError(uiError(e, S.failure));
                    }
                  })()
                }
              >
                {STRINGS.install.chooseProgram}
              </button>
            )}
            {canSelectProgram && card.bundledProgram && card.programPath && (
              <button
                className="btn btn-text"
                disabled={locked}
                onClick={() =>
                  reviewChange(U.candidateBundled, () =>
                    agents.selectProgram(card.id, null),
                  )
                }
              >
                {STRINGS.install.bundled}
              </button>
            )}
          </div>
        </details>
      )}
      {active && change && (
        <ProgramChangeReview
          change={change}
          busy={operationBusy}
          error={
            changeRequested && !operationBusy
              ? (actionError ?? agents.errors[card.id])
              : null
          }
          valid={!locked && pendingChange.current === change}
          onClose={() => {
            if (pendingChange.current === change) pendingChange.current = null;
            setChange((current) => (current === change ? null : current));
          }}
          onConfirm={() => {
            if (locked || pendingChange.current !== change) return;
            setChangeRequested(true);
            void act("check", change.apply).then((saved) => {
              if (!saved) return;
              if (pendingChange.current === change)
                pendingChange.current = null;
              setChange((current) => (current === change ? null : current));
            });
          }}
        />
      )}
    </section>
  );
}
