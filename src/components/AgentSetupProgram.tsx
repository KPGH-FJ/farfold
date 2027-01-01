import { useState, type ReactNode } from "react";
import { ArrowSquareOut } from "@phosphor-icons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { uiError } from "../runtime/ui_error";
import type { AgentCardModel, AgentsState } from "../runtime/agents";
import {
  ACCESS_STRINGS as S,
  installationUnavailableLabel,
} from "../runtime/access_strings";
import { INSTALLATION_INPUT_STRINGS } from "../runtime/installation_strings";
import { STRINGS } from "../runtime/strings";
import {
  AgentInstallOptions,
  useInstallationReview,
} from "./AgentInstallOptions";
import { InstallationNotice } from "./InstallationNotice";
import { ProgramManager, type ProgramInventory } from "./ProgramManager";
import { R5_PROGRAM_STRINGS as R } from "../runtime/r5_program_strings";

function ProgramGuide({ url }: { url: string }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className="btn btn-text"
        onClick={() => {
          setError(null);
          void openUrl(url).catch((reason) =>
            setError(uiError(reason, STRINGS.access.failure)),
          );
        }}
      >
        {R.officialGuide}
        <ArrowSquareOut size={13} aria-hidden="true" />
      </button>
      {error && (
        <p className="ac-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** Present the shared program controls; execution and ownership stay in setup. */
export function agentSetupProgram({
  active = true,
  card,
  agents,
  inventory,
  installation,
  registered,
  needsProgramInstall,
  prerequisitesReady,
  installPrerequisitesReady,
  busy,
  authBusy,
  operationPending,
  progress,
  intent,
  managementEntry = false,
  onRemoveAgent,
  onConnect,
  importControl,
}: {
  active?: boolean;
  card: AgentCardModel;
  agents: AgentsState;
  inventory: ProgramInventory;
  installation: ReturnType<typeof useInstallationReview>;
  registered: boolean;
  needsProgramInstall: boolean;
  prerequisitesReady: boolean;
  installPrerequisitesReady: boolean;
  busy: boolean;
  authBusy: boolean;
  operationPending: boolean;
  progress: { label: string; canCancelInstall: boolean } | null;
  intent: "use" | "manage";
  managementEntry?: boolean;
  /** Opens the unified removal flow; the dialog itself confirms. */
  onRemoveAgent: () => void;
  onConnect: (target?: AgentCardModel) => Promise<void>;
  importControl: ReactNode;
}) {
  if (!registered && card.localScanComplete === false && !progress) {
    const retry =
      !agents.scanning && (agents.errors.__scan || agents.loadError);
    return (
      <div className="agent-program">
        <p className="auth-note" role="status">
          {retry ? S.retryLocal : S.checkingLocal}
        </p>
        {retry && (
          <div className="agent-program-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void agents.rescan()}
            >
              {S.refresh}
            </button>
          </div>
        )}
      </div>
    );
  }
  const localPrograms =
    !registered &&
    (card.registerable ||
      (card.installable && card.bundledProgram && card.programEnv)) &&
    card.discoveredPath
      ? [
          { path: card.discoveredPath, version: card.localVersion },
          ...(card.discoveredAlternatives ?? []),
        ]
      : [];
  const multiple = localPrograms.length > 1;
  const companion =
    !registered && card.status === "discovered" && !card.registerable;
  const canAdd = card.registerable || card.installable;
  // The local choices are actionable above. Avoid repeating them as
  // disabled version-switch entries before any program is registered.
  const managedInventory = localPrograms.length
    ? {
        ...inventory,
        items: inventory.items.filter(
          (item) =>
            item.source !== "external" ||
            item.programOnly ||
            item.managedRoot ||
            !localPrograms.some((program) => program.path === item.path),
        ),
      }
    : inventory;
  const hasInventory =
    registered ||
    managedInventory.items.length > 0 ||
    (localPrograms.length > 0 && card.installable) ||
    !!card.programEnv ||
    !!inventory.error;
  const guide =
    card.installGuide ?? card.presentation?.sourceUrl ?? card.sourceUrl;
  const dependenciesMissing = card.registerable
    ? !prerequisitesReady
    : needsProgramInstall && !installPrerequisitesReady;
  const blocked =
    busy ||
    authBusy ||
    operationPending ||
    dependenciesMissing ||
    (needsProgramInstall && !installation.ready);
  const managedOnly = registered || card.registerable;
  const notice = card.installable && (
    <InstallationNotice
      plan={installation.plan}
      reason={
        card.source === "discovered" || (!registered && card.registerable)
          ? "separate"
          : registered
            ? "update"
            : card.programEnv
              ? "component"
              : "prepare"
      }
    />
  );
  const installOptions = card.installable && (
    <AgentInstallOptions
      {...installation.fieldProps}
      disabled={busy || authBusy || operationPending}
    />
  );
  const connectButton = (path?: string) => (
    <button
      type="button"
      className={dependenciesMissing ? "btn btn-ghost" : "btn btn-primary"}
      disabled={blocked}
      aria-label={path ? S.connectLocal(path) : undefined}
      onClick={() => {
        if (!blocked)
          void onConnect(path ? { ...card, discoveredPath: path } : card).catch(
            () => undefined,
          );
      }}
    >
      {card.registerable ? S.connect : S.install}
    </button>
  );
  return (
    <>
      {(card.installable || !registered || progress) && (
        <div className="agent-program">
          {companion && <p className="auth-note">{S.companionHint}</p>}
          {!managedOnly && notice}
          {(!card.registerable || !localPrograms.length) && installOptions}
          {localPrograms.length > 0 && (
            <>
              {(multiple || !companion) && (
                <p className="auth-note">
                  {multiple ? S.chooseLocal : S.useLocal}
                </p>
              )}
              {localPrograms.map(({ path, version }) => (
                <div key={path} className="agent-program-path">
                  {version && <strong>{version}</strong>}
                  <span>{path}</span>
                  {multiple && !progress && connectButton(path)}
                </div>
              ))}
            </>
          )}
          {!registered &&
            dependenciesMissing &&
            installation.fieldProps.loaded && (
              <p className="auth-note">{R.prepareDependencies}</p>
            )}
          {!registered && !canAdd && (
            <p className="auth-note">
              {installationUnavailableLabel(card.platformAvailable)}
            </p>
          )}
          <div className="agent-program-actions">
            {!registered && card.localScanComplete && !progress && (
              <button
                type="button"
                className="btn btn-text"
                disabled={
                  busy || authBusy || operationPending || agents.scanning
                }
                onClick={() => void agents.rescan()}
              >
                {S.refresh}
              </button>
            )}
            {!registered && !hasInventory && guide && (
              <ProgramGuide key={guide} url={guide} />
            )}
            {progress ? (
              <div className="agent-setup-progress" role="status">
                <span>{progress.label}</span>
                {progress.canCancelInstall && (
                  <button
                    type="button"
                    className="btn btn-text"
                    onClick={() => void agents.cancelInstall(card.id)}
                  >
                    {STRINGS.access.cancelOperation}
                  </button>
                )}
              </div>
            ) : (
              !registered && !multiple && canAdd && connectButton()
            )}
          </div>
        </div>
      )}
      <div className="agent-setup-management" hidden={!hasInventory}>
        <fieldset
          className="agent-setup-program-guard"
          disabled={authBusy || operationPending}
        >
          <ProgramManager
            active={active}
            card={card}
            agents={agents}
            inventory={managedInventory}
            installOptions={
              managedOnly ? (
                <>
                  {notice}
                  {card.registerable &&
                    localPrograms.length > 0 &&
                    installOptions}
                </>
              ) : undefined
            }
            showHeading={localPrograms.length ? false : undefined}
            sharedProgressVisible={!!progress}
            prerequisitesReady={prerequisitesReady}
            onConnect={() => onConnect()}
            connectDisabled={
              busy || authBusy || operationPending || !prerequisitesReady
            }
            installDisabled={
              !installation.ready ||
              !installPrerequisitesReady ||
              busy ||
              authBusy ||
              operationPending
            }
            onInstall={async () => {
              const input = installation.read();
              if (
                input === null ||
                !installPrerequisitesReady ||
                busy ||
                authBusy ||
                operationPending
              )
                throw new Error(INSTALLATION_INPUT_STRINGS.unconfirmed);
              return agents.install(card, input);
            }}
          />
        </fieldset>
        {registered && (intent === "manage" || managementEntry) && (
          <button
            className="btn btn-ghost"
            disabled={busy || authBusy || operationPending}
            onClick={onRemoveAgent}
          >
            {STRINGS.access.remove}
          </button>
        )}
      </div>
      {intent === "manage" && importControl}
    </>
  );
}
