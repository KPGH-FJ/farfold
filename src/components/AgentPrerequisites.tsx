import { useEffect, useRef, useState } from "react";
import { InstallationNotice, MeasureInstallation } from "./InstallationNotice";
import type { ProgramInventory } from "./ProgramManager";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  cancelDependencyInstall,
  getAgentPreparation,
  installAgentDependency,
  officialLink,
  type DependencyInstallMode,
  type PreparationInfo,
} from "../runtime/preparation";
import { PREPARATION_STRINGS as S } from "../runtime/preparation_strings";
import { STRINGS } from "../runtime/strings";
import { uiError } from "../runtime/ui_error";
import {
  canCancelProgramInstall,
  installProgressLabel,
} from "../runtime/program_progress";

export function AgentPrerequisites({
  agentId,
  selectedProgram,
  inventory,
  refreshKey,
  onChange,
  onInstallReadyChange,
  onBusyChange,
  onBeforeInstall,
  onInstalled,
  onInfoChange,
}: {
  agentId: string;
  selectedProgram?: string | null;
  inventory?: Pick<ProgramInventory, "items" | "loading" | "error">;
  refreshKey?: string | number;
  onChange: (ready: boolean) => void;
  onInstallReadyChange?: (ready: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  onBeforeInstall?: () => Promise<void>;
  onInstalled?: () => Promise<void>;
  onInfoChange?: (info: PreparationInfo | null) => void;
}) {
  const [info, setInfo] = useState<PreparationInfo | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [error, setError] = useState<string | string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [stage, setStage] = useState<{
    label: string;
    canCancel: boolean;
  } | null>(null);
  const [notice, setNotice] = useState<{
    before: Set<string>;
    added?: string[];
  } | null>(null);
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  const installing = useRef<{
    agentId: string;
    cancelled: boolean;
    canCancel: boolean;
    selectionChanged: boolean;
  } | null>(null);
  const callbacks = useRef({
    onChange,
    onInstallReadyChange,
    onBusyChange,
    onInstalled,
    onInfoChange,
  });
  callbacks.current = {
    onChange,
    onInstallReadyChange,
    onBusyChange,
    onInstalled,
    onInfoChange,
  };
  const updateReadiness = (result: PreparationInfo) => {
    callbacks.current.onInfoChange?.(result);
    callbacks.current.onChange(
      result.dependencies
        .filter((item) => item.requiredForUse !== false)
        .every((item) => item.status === "ready"),
    );
    callbacks.current.onInstallReadyChange?.(
      result.dependencies
        .filter((item) => item.requiredForInstall)
        .every((item) => item.status === "ready"),
    );
  };

  useEffect(() => {
    setError(null);
    setBusy(false);
    setCancelling(false);
    return () => {
      generation.current++;
      if (
        installing.current?.agentId === agentId &&
        installing.current.canCancel
      )
        void cancelDependencyInstall(agentId).catch(() => undefined);
      installing.current = null;
      callbacks.current.onBusyChange?.(false);
    };
  }, [agentId]);

  useEffect(() => {
    // Discovery and version updates can arrive with the install result.
    // A different selection retires the suggestion to select a candidate.
    // Installing a missing program may itself change the selection, so
    // keep any error from its final check with the Agent.
    if (installing.current) installing.current.selectionChanged = true;
    setNotice(null);
  }, [agentId, selectedProgram]);

  useEffect(() => {
    if (!notice || !inventory || inventory.loading || inventory.error) return;
    // The install result describes preparation, not the new installation.
    // Bind the suggestion to newly observed managed IDs, never a version label.
    if (!notice.added) {
      const added = inventory.items
        .filter(
          (item) =>
            item.programOnly && item.managedRoot && !notice.before.has(item.id),
        )
        .map((item) => item.id);
      if (added.length)
        setNotice((current) =>
          current === notice ? { ...notice, added } : current,
        );
      return;
    }
    const { added } = notice;
    if (inventory.items.some((item) => added.includes(item.id))) return;
    setNotice(null);
    setError((previous) => {
      const remaining = [previous]
        .flat()
        .filter(
          (message): message is string =>
            !!message &&
            message !== S.installedCheckFailed &&
            message !== S.refreshProgramsFailed,
        );
      return remaining.length ? remaining : null;
    });
  }, [notice, inventory?.items, inventory?.loading, inventory?.error]);

  useEffect(() => {
    if (installing.current?.agentId === agentId) return;
    const ticket = ++generation.current;
    setInfo(null);
    callbacks.current.onInfoChange?.(null);
    setCheckError(null);
    callbacks.current.onChange(false);
    callbacks.current.onInstallReadyChange?.(false);
    void getAgentPreparation(agentId, reload > 0)
      .then((result) => {
        if (ticket !== generation.current) return;
        setInfo(result);
        updateReadiness(result);
      })
      .catch((reason) => {
        if (ticket === generation.current)
          setCheckError(uiError(reason, S.checkFailed));
      });
    return () => {
      generation.current++;
    };
  }, [agentId, refreshKey, reload]);

  // Without a successful starting list, older managed copies could be
  // mistaken for the one just installed. ProgramManager owns list retries.
  const candidateBlocked = !!(notice || inventory?.loading || inventory?.error);
  const install = async (
    dependencyId: string,
    mode: DependencyInstallMode = "install_missing",
  ) => {
    const dependency = info?.dependencies.find(
      (item) => item.id === dependencyId,
    );
    if (
      !dependency ||
      (mode === "prepare_candidate"
        ? !dependency.canInstallCandidate || candidateBlocked
        : !dependency.installable || dependency.status === "ready") ||
      installing.current
    )
      return;
    const ticket = ++generation.current;
    const operation = {
      agentId,
      cancelled: false,
      canCancel: true,
      selectionChanged: false,
    };
    const candidate = {
      before: new Set(inventory?.items.map((item) => item.id)),
    };
    let published = false;
    let needsCheck = false;
    installing.current = operation;
    setBusy(true);
    setCancelling(false);
    setError(null);
    setNotice(null);
    setStage(null);
    callbacks.current.onBusyChange?.(true);
    try {
      if (mode === "install_missing" && dependency.requiredForUse !== false)
        await onBeforeInstall?.();
      if (installing.current !== operation || operation.cancelled) return;
      const result = await installAgentDependency(
        agentId,
        dependencyId,
        (p) => {
          if (installing.current === operation && !published) {
            operation.canCancel &&= canCancelProgramInstall(p);
            if (p.stage === "ready") {
              published = true;
              if (mode === "prepare_candidate" && !operation.selectionChanged)
                setNotice(candidate);
            }
            setStage({
              canCancel: operation.canCancel,
              label: installProgressLabel(
                p,
                published
                  ? S.loading
                  : mode === "prepare_candidate" && p.stage === "check"
                    ? S.candidateChecking
                    : (S.installStages[p.stage] ??
                      STRINGS.install.stages[p.stage] ??
                      S.installing),
              ),
            });
          }
        },
        mode,
      ).catch((reason) => {
        // The native job reports ready only after saving. The subsequent
        // preparation read can fail independently of that commit.
        if (!published) throw reason;
        return null;
      });
      if (installing.current !== operation) return;
      // A refresh invalidates old readiness, but a successful install still
      // changed this Agent's inventory. A different owner must never inherit it.
      operation.canCancel = false;
      setStage({ label: S.refreshingPrograms, canCancel: false });
      if (result && ticket === generation.current) {
        setInfo(result);
        updateReadiness(result);
      }
      needsCheck = !result;
      setError(result ? null : S.installedCheckFailed);
      if (
        !published &&
        mode === "prepare_candidate" &&
        !operation.selectionChanged
      )
        setNotice(candidate);
      try {
        await callbacks.current.onInstalled?.();
      } catch (reason) {
        if (installing.current === operation) {
          const message = uiError(reason, S.refreshProgramsFailed);
          setError(result ? message : [S.installedCheckFailed, message]);
        }
      }
    } catch (reason) {
      if (installing.current === operation)
        setError(uiError(reason, S.installFailed));
    } finally {
      if (installing.current === operation) {
        installing.current = null;
        setBusy(false);
        setCancelling(false);
        callbacks.current.onBusyChange?.(false);
        if (needsCheck || ticket !== generation.current)
          setReload((value) => value + 1);
      }
    }
  };

  const cancel = async () => {
    const operation = installing.current;
    if (!operation?.canCancel || cancelling) return;
    operation.cancelled = true;
    setCancelling(true);
    try {
      await cancelDependencyInstall(agentId);
      // The install result owns completion; a sent cancellation is not completion.
    } catch (reason) {
      if (installing.current !== operation || !operation.canCancel) return;
      setCancelling(false);
      setError(uiError(reason, S.cancelFailed));
    }
  };

  if (info?.dependencies.length === 0 && !error && !notice) return null;
  const prepared = !!info?.dependencies.every(
    (item) => item.status === "ready",
  );
  const content = (
    <>
      <div className="program-dependency-heading">
        {!prepared && <h4>{S.dependencies}</h4>}
        {!busy && (checkError || error || !!info?.dependencies.length) && (
          <button
            className="btn btn-text"
            onClick={() => {
              setError(null);
              setNotice(null);
              setReload((value) => value + 1);
            }}
          >
            {S.retry}
          </button>
        )}
      </div>
      {!info && !checkError && <p role="status">{S.loading}</p>}
      {info?.dependencies.map((item) => (
        <div className="agent-setup-program" key={item.id}>
          <div className="program-dependency-summary">
            <strong>{item.name}</strong>
            <span
              className={
                item.status === "ready"
                  ? "program-selected"
                  : "program-not-selected"
              }
            >
              {item.status === "missing" && item.canInstallCandidate
                ? S.missingProgram
                : S[item.status]}
            </span>
          </div>
          {item.status !== "ready" && item.installable && (
            <InstallationNotice
              plan={item.installationPlan}
              reason="dependency"
            />
          )}
          {item.status !== "ready" && item.installable && (
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void install(item.id)}
            >
              {busy ? S.installing : S.install}
            </button>
          )}
          <details className="program-dependency-details">
            <summary>{S.details}</summary>
            {item.detail && <p>{item.detail}</p>}
            {item.status === "ready" &&
              item.installationPlan?.tool &&
              item.installationPlan.present && (
                <MeasureInstallation
                  key={item.managedLocation}
                  target={{ kind: "shared", tool: item.installationPlan.tool }}
                />
              )}
            {(item.programVersion != null ||
              item.componentVersion != null ||
              item.versionRequirement ||
              item.canInstallCandidate) && (
              <>
                <p>
                  {S.programVersion}：{item.programVersion ?? S.unknownVersion}
                </p>
                <p>
                  {S.componentVersion}：
                  {item.componentVersion ?? S.unknownVersion}
                </p>
                {item.versionRequirement ? (
                  <>
                    <p>
                      {S.officialRequirement}：{item.versionRequirement.range}
                    </p>
                    <p>{S.versionStates[item.versionRequirement.state]}</p>
                    {officialLink(item.versionRequirement.sourceUrl) && (
                      <button
                        className="btn btn-text"
                        onClick={() =>
                          void openUrl(
                            item.versionRequirement!.sourceUrl,
                          ).catch((reason) =>
                            setError(uiError(reason, S.openFailed)),
                          )
                        }
                      >
                        {S.requirementSource}
                      </button>
                    )}
                  </>
                ) : (
                  <p>{S.requirementUnknown}</p>
                )}
              </>
            )}
            <p>
              {S.location}：{item.managedLocation}
            </p>
            <p>
              {S.command}：{item.checkCommand}
            </p>
            {officialLink(item.sourceUrl) && (
              <button
                className="btn btn-text"
                onClick={() =>
                  void openUrl(item.sourceUrl).catch((reason) =>
                    setError(uiError(reason, S.openFailed)),
                  )
                }
              >
                {S.source}
              </button>
            )}
            {item.canInstallCandidate && (
              <div className="program-candidate-action">
                <InstallationNotice
                  plan={item.installationPlan}
                  reason="alternate"
                />
                <button
                  className="btn btn-ghost"
                  disabled={busy || candidateBlocked}
                  onClick={() => void install(item.id, "prepare_candidate")}
                >
                  {S.installCandidate}
                </button>
                <p className="auth-note">{S.candidateScope}</p>
              </div>
            )}
          </details>
        </div>
      ))}
    </>
  );
  return (
    <section
      className="agent-preparation-dependencies"
      aria-label={S.dependencies}
    >
      {prepared ? (
        <details className="program-check-details">
          <summary>{S.checkDetails}</summary>
          {content}
        </details>
      ) : (
        content
      )}
      {busy && (
        <div className="agent-setup-progress" role="status">
          <span>{stage?.label ?? S.installing}</span>
          {stage?.canCancel !== false && (
            <button
              className="btn btn-text"
              disabled={cancelling}
              onClick={() => void cancel()}
            >
              {cancelling ? S.cancelling : S.cancel}
            </button>
          )}
        </div>
      )}
      {checkError && (
        <p className="ac-error" role="alert">
          {checkError}
        </p>
      )}
      {error &&
        [error].flat().map((message, index) => (
          <p key={index} className="ac-error" role="alert">
            {message}
          </p>
        ))}
      {notice && (
        <p className="auth-note" role="status">
          {S.candidateInstalled}
        </p>
      )}
    </section>
  );
}
