import type { RefObject } from "react";
import { CaretDownIcon } from "@phosphor-icons/react";
import type { AgentCardModel } from "../runtime/agents";
import { configValueLabel, type ThreadState } from "../runtime/sessions";
import type { ConfigOptionView } from "../runtime/session_types";
import { STRINGS } from "../runtime/strings";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { DraftConversationOptions } from "./SessionOptionsMenu";
import type { ServiceChoice } from "./ServicePicker";
import { AgentLogo } from "./AgentLogo";
import { ReasoningControl } from "./ReasoningControl";
import { PermissionControl } from "./PermissionControl";

export function draftManualControls({
  agentId,
  currentAgent,
  candidateSelected,
  draft,
  service,
  canChoose,
  modelOption,
  selectedModel,
  sourceLabel,
  opening,
  checking,
  sendingPaused,
  needsPreparation,
  showDiagnostics,
  agentChoiceTrigger,
  modelChoiceTrigger,
  openAgent,
  openModel,
  applyDraftConfig,
}: {
  agentId: string | null;
  currentAgent?: AgentCardModel;
  candidateSelected: boolean;
  draft: ThreadState | null;
  service: ServiceChoice | null;
  canChoose: boolean;
  modelOption?: ConfigOptionView | null;
  selectedModel?: string | null;
  sourceLabel?: string;
  opening: boolean;
  checking: boolean;
  sendingPaused: boolean;
  needsPreparation: boolean;
  showDiagnostics: boolean;
  agentChoiceTrigger: RefObject<HTMLButtonElement | null>;
  modelChoiceTrigger: RefObject<HTMLButtonElement | null>;
  openAgent: () => void;
  openModel: () => void;
  applyDraftConfig: (id: string, value: unknown) => Promise<void>;
}) {
  return (
    <>
      <button
        type="button"
        ref={agentChoiceTrigger}
        className="new-choice-trigger"
        aria-label={W.agentChoice}
        aria-haspopup="dialog"
        disabled={!canChoose || draft?.submitting || draft?.running}
        onClick={openAgent}
      >
        <span className="workspace-agent-label">
          {candidateSelected && currentAgent && (
            <AgentLogo card={currentAgent} />
          )}
          <span>
            {candidateSelected
              ? (currentAgent?.name ?? W.agentChoice)
              : W.agentChoice}
          </span>
        </span>
        <CaretDownIcon size={10} />
      </button>
      {agentId && (
        <>
          <span className="workspace-control-divider" />
          <button
            type="button"
            ref={modelChoiceTrigger}
            className="new-choice-trigger workspace-model-control"
            aria-label={W.modelChoice}
            title={!needsPreparation ? sourceLabel : undefined}
            aria-description={!needsPreparation ? sourceLabel : undefined}
            aria-haspopup="dialog"
            onClick={openModel}
            disabled={
              !canChoose ||
              needsPreparation ||
              draft?.submitting ||
              draft?.running ||
              checking
            }
          >
            <span className="workspace-model-label">
              <span>
                {service?.model ??
                  (modelOption && typeof modelOption.currentValue === "string"
                    ? configValueLabel(modelOption)
                    : (selectedModel ??
                      (opening
                        ? STRINGS.empty.opening
                        : sendingPaused && !needsPreparation
                          ? W.modelPaused
                          : W.modelPending)))}
              </span>
              {!needsPreparation && sourceLabel && (
                <small className="workspace-model-source">{sourceLabel}</small>
              )}
            </span>
            <CaretDownIcon size={10} />
          </button>
        </>
      )}
      {candidateSelected && draft && (
        <ReasoningControl
          thread={draft}
          inactive={!canChoose}
          onApply={applyDraftConfig}
        />
      )}
      {candidateSelected && draft && (
        <PermissionControl thread={draft} inactive={!canChoose} />
      )}
      {draft && (
        <DraftConversationOptions
          thread={draft}
          showSettings={candidateSelected}
          showDiagnostics={showDiagnostics && draft.identity === "draft"}
          active={canChoose}
          onApply={applyDraftConfig}
        />
      )}
    </>
  );
}
