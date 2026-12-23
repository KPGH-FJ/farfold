import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowSquareOut, X } from "@phosphor-icons/react";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { AgentCardModel, AgentsState } from "../runtime/agents";
import {
  getServiceCapabilities,
  type ServiceCapability,
} from "../runtime/credentials";
import { ACCESS_STRINGS as S } from "../runtime/access_strings";
import { agentStatus, type AgentStatus } from "../runtime/agent_status";
import { STRINGS } from "../runtime/strings";
import { ERROR_STRINGS } from "../runtime/error_strings";
import { uiError } from "../runtime/ui_error";
import { EXTENSION_INVENTORY_STRINGS as E } from "../runtime/extension_inventory_strings";
import { AgentExtensionInventory } from "./AgentExtensionInventory";
import { AgentLogo } from "./AgentLogo";
import { useModalDialog } from "./useModalDialog";
import {
  agentDirectoryDescription,
  agentDirectorySource,
} from "../runtime/agent_directory";
import { AGENT_REDESIGN as U } from "../runtime/agent_redesign_strings";
import "../agent-redesign.css";
import "../agent-directory-presentation.css";
import { AGENT_DETAIL_STRINGS as D } from "../runtime/agent_detail_strings";

/** Public capability snapshot shape (`Handshake::public_json`, camelCase). */
interface DeclaredCapabilities {
  authMethods: { id?: string; name?: string; type?: string }[];
  loadSession: boolean | null;
  prompt: { image: boolean; audio: boolean; embeddedContext: boolean };
  logout: boolean;
  known: boolean;
}

/** Read only declared fields from the stored public handshake snapshot. */
export function declaredCapabilities(
  card: Pick<AgentCardModel, "handshake">,
): DeclaredCapabilities {
  const handshake = card.handshake as {
    authMethods?: { id?: string; name?: string; type?: string }[];
    agentCapabilities?: {
      loadSession?: boolean;
      promptCapabilities?: {
        image?: boolean;
        audio?: boolean;
        embeddedContext?: boolean;
      };
      auth?: { logout?: unknown };
    };
  } | null;
  const prompt = handshake?.agentCapabilities?.promptCapabilities;
  return {
    authMethods: Array.isArray(handshake?.authMethods)
      ? handshake.authMethods
      : [],
    loadSession:
      handshake?.agentCapabilities?.loadSession === true
        ? true
        : handshake
          ? false
          : null,
    prompt: {
      image: prompt?.image === true,
      audio: prompt?.audio === true,
      embeddedContext: prompt?.embeddedContext === true,
    },
    logout: handshake?.agentCapabilities?.auth?.logout != null,
    known: handshake != null,
  };
}

function programSummary(card: AgentCardModel) {
  if (card.localScanComplete === false) return null;
  if (card.status !== "discovered")
    return card.version && STRINGS.agents.connectionVersion(card.version);
  if (card.discoveredAlternatives?.length) return S.chooseLocal;
  return card.version && STRINGS.agents.localVersion(card.version);
}

export function AgentDetails({
  card,
  agents,
  active,
  source,
  onClose,
  onPrepare,
  actionLabel,
  disabled = false,
  onManage,
  canStart = false,
  status,
  returnFocusRef,
}: {
  card: AgentCardModel;
  agents: AgentsState;
  active: boolean;
  source: string;
  onClose: () => void;
  onPrepare: () => void;
  actionLabel?: string;
  disabled?: boolean;
  onManage?: () => void;
  canStart?: boolean;
  status?: AgentStatus;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [readCapability, setReadCapability] = useState<{
    agentId: string;
    status: AgentCardModel["status"];
    value: ServiceCapability;
  } | null>(null);
  const capability =
    readCapability?.agentId === card.id && readCapability.status === card.status
      ? readCapability.value
      : null;
  const [error, setError] = useState<string | null>(null);
  const officialUrl =
    card.presentation?.sourceUrl || card.sourceUrl || card.installGuide;
  const { onCancel, onClick } = useModalDialog({
    dialogRef: dialog,
    open: active,
    onDismiss: onClose,
    returnFocusRef,
    backdropDismiss: true,
  });
  useEffect(() => {
    let live = true;
    void getServiceCapabilities(card.id)
      .then((value) => {
        if (live)
          setReadCapability(
            value ? { agentId: card.id, status: card.status, value } : null,
          );
      })
      .catch(() => {
        if (live) setReadCapability(null);
      });
    return () => {
      live = false;
    };
  }, [card.id, card.status]);
  const verifiedProgram = agents.extensionOwners?.get(card.id);
  const connected = card.status === "connected";
  const badge =
    status ??
    agentStatus({
      card,
      prepared: canStart,
      localScanFailed: !!agents.errors.__scan,
    });
  const program = programSummary(card);
  const declared = declaredCapabilities(card);
  const promptItems = [
    declared.prompt.image && D.capabilityPromptImage,
    declared.prompt.audio && D.capabilityPromptAudio,
    declared.prompt.embeddedContext && D.capabilityPromptContext,
  ].flatMap((item) => (item ? [item] : []));
  const directoryFailure =
    agents.errors[card.id] === ERROR_STRINGS.workDirectoryUnavailable;
  const failedDirectory = agents.failedWorkDirectories?.[card.id];
  const actionError =
    error ?? (directoryFailure ? null : agents.errors[card.id]);
  return (
    <dialog
      ref={dialog}
      data-agent-redesign="true"
      className="agent-setup-dialog agent-detail-dialog"
      aria-labelledby="agent-detail-title"
      onCancel={onCancel}
      onClick={onClick}
    >
      <header className="agent-setup-header">
        <h2 id="agent-detail-title">
          <AgentLogo card={card} />
          {D.title(card.name)}
        </h2>
        <button className="icon-btn" aria-label={D.close} onClick={onClose}>
          <X size={19} />
        </button>
      </header>
      <div className="agent-setup-body agent-detail-body">
        <div className="agent-detail-identity">
          <div>
            <p>{agentDirectorySource(card) ?? source}</p>
            {program && <p>{program}</p>}
          </div>
          <span className={`agent-hub-badge tone-${badge.tone}`}>
            {badge.label}
          </span>
        </div>
        <p className="agent-detail-description">
          {agentDirectoryDescription(card)}
        </p>
        <details className="agent-detail-capabilities">
          <summary>{U.capabilities}</summary>
          <table className="agent-capability-table">
            <thead>
              <tr>
                <th scope="col">{U.capability}</th>
                <th scope="col">{U.currentInformation}</th>
                <th scope="col">{U.evidenceScope}</th>
              </tr>
            </thead>
            <tbody>
              {[
                [
                  D.capabilityAuth,
                  declared.known
                    ? declared.authMethods.length
                      ? `${D.capabilityAuthCount(declared.authMethods.length)}：${declared.authMethods
                          .map((method) => method.name ?? method.id ?? "")
                          .filter(Boolean)
                          .join("、")}`
                      : D.capabilityAuthNone
                    : D.capabilityAuthUnknown,
                  declared.known ? U.declaredEvidence : U.notRead,
                ],
                [
                  D.capabilityContent,
                  !declared.known
                    ? "连接后读取消息类型"
                    : promptItems.length
                      ? D.capabilityContentList(promptItems)
                      : D.capabilityContentNone,
                  declared.known ? U.declaredEvidence : U.notRead,
                ],
                [
                  D.capabilityHistory,
                  declared.loadSession === true
                    ? D.capabilityHistoryDeclared
                    : declared.loadSession === null
                      ? U.historyUnread
                      : D.capabilityHistoryUnknown,
                  declared.known ? U.declaredEvidence : U.notRead,
                ],
                [
                  D.capabilityApi,
                  capability
                    ? capability.apiTypes.length
                      ? D.capabilityApiYes
                      : D.capabilityApiNo
                    : D.capabilityApiUnknown,
                  capability ? U.apiEvidence : U.notRead,
                ],
                ...(!verifiedProgram
                  ? [[E.heading, "核实程序后可查看清单", U.notRead]]
                  : []),
              ].map(([label, value, evidence]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{value}</td>
                  <td>{evidence}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="auth-note">{D.capabilityHonesty}</p>
        </details>
        {verifiedProgram && (
          <AgentExtensionInventory
            key={card.id}
            agentId={card.id}
            selection={verifiedProgram}
            active={active}
            blocked={
              agents.loading || agents.scanning || !!agents.busy?.[card.id]
            }
          />
        )}
        {officialUrl && (
          <div className="agent-detail-links">
            <button
              className="btn btn-text"
              onClick={() =>
                void openUrl(officialUrl).catch((reason) =>
                  setError(uiError(reason, STRINGS.repair.requestFailed)),
                )
              }
            >
              {S.officialPage}
              <ArrowSquareOut size={13} />
            </button>
          </div>
        )}
        {directoryFailure && (
          <details className="agent-directory-attempt">
            <summary>{D.previousDirectoryUnavailable}</summary>
            {failedDirectory && (
              <p>
                <bdi>{failedDirectory}</bdi>
              </p>
            )}
            <p>
              {canStart
                ? D.chooseDirectoryInConversation
                : D.checkDirectoryBeforeSetup}
            </p>
          </details>
        )}
        {actionError && (
          <p role="alert" className="ac-error">
            {actionError}
          </p>
        )}
      </div>
      <footer className="agent-setup-footer agent-detail-footer">
        {onManage && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={disabled}
            onClick={onManage}
          >
            {U.manage}
          </button>
        )}
        <button
          type="button"
          className="btn btn-primary"
          disabled={disabled}
          onClick={onPrepare}
        >
          {actionLabel ??
            (canStart ? S.start : connected ? S.continueSetup : S.prepare)}
        </button>
      </footer>
    </dialog>
  );
}
