import { useState, type ReactNode } from "react";
import { ArrowSquareOut } from "@phosphor-icons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { uiError } from "../runtime/ui_error";
import type { AgentCardModel, AgentsState } from "../runtime/agents";
import {
  ACCESS_STRINGS as S,
  installationUnavailableLabel,
} from "../runtime/access_strings";
import { STRINGS } from "../runtime/strings";
import {
  AgentInstallOptions,
  useInstallationReview,
} from "./AgentInstallOptions";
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
  onConnect: () => Promise<void>;
  importControl: ReactNode;
}) {
  const canAdd = card.registerable || card.installable;
  const hasInventory =
    registered ||
    inventory.items.length > 0 ||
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
  return (
    <>
      {(card.installable || !registered || progress) && (
        <div className="agent-program">
          {card.installable && (
            <AgentInstallOptions
              {...installation.fieldProps}
              disabled={busy || authBusy || operationPending}
            />
          )}
          {!registered && card.registerable && card.discoveredPath && (
            <div className="agent-program-path">
              {card.localVersion && <strong>{card.localVersion}</strong>}
              <span>{card.discoveredPath}</span>
            </div>
          )}
          {!registered && dependenciesMissing && (
            <p className="auth-note">{R.prepareDependencies}</p>
          )}
          {!registered && !canAdd && (
            <p className="auth-note">
              {installationUnavailableLabel(card.platformAvailable)}
            </p>
          )}
          <div className="agent-program-actions">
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
              !registered &&
              canAdd && (
                <button
                  type="button"
                  className={
                    dependenciesMissing ? "btn btn-ghost" : "btn btn-primary"
                  }
                  disabled={blocked}
                  onClick={() => {
                    if (!blocked) void onConnect().catch(() => undefined);
                  }}
                >
                  {card.registerable ? S.connect : S.install}
                </button>
              )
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
            inventory={inventory}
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
                return false;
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
