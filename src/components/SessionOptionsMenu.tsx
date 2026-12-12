import { CONVERSATION_REDESIGN as R } from "../runtime/conversation_redesign_strings";
import { REDESIGN } from "../runtime/redesign_strings";
import {
  isThoughtConfigOption,
  protectedConfigIds,
} from "../runtime/protected_config";
import { STRINGS } from "../runtime/strings";
import {
  configValueLabel,
  modelConfigOption,
  type ConfigOptionView,
  type ThreadState,
} from "../runtime/sessions";
import { ConfigurationOptionEditor } from "./ConfigurationChangeReview";
import { InfoIcon, SlidersHorizontalIcon } from "@phosphor-icons/react";
import { WorkspacePopover } from "./WorkspacePopover";
import {
  TRANSCRIPT_DETAILS,
  transcriptDiagnostics,
} from "./TranscriptDiagnostics";
import "../conversation-redesign.css";

/** Translate only known common titles; a category can hold unrelated controls. */
function hasStandardModeName(option: ConfigOptionView) {
  const name = option.name.trim().toLowerCase();
  return name === "mode" || name === "session mode";
}

function optionLabel(option: ConfigOptionView) {
  return hasStandardModeName(option) ? STRINGS.options.modeName : option.name;
}

function OptionRow({
  thread,
  option,
  onApply,
}: {
  thread: ThreadState;
  option: ConfigOptionView;
  onApply?: (id: string, value: unknown) => Promise<void>;
}) {
  const label = optionLabel(option);
  const editable =
    option.type === "boolean" ||
    (option.type === "select" && option.options.length > 0);
  const recorded = protectedConfigIds(
    thread.configOptions,
    thread.configCheck?.protectedIds,
  ).has(option.id);
  const description =
    option.description?.trim().toLowerCase() === "session permission mode"
      ? STRINGS.options.permissionModeDescription
      : hasStandardModeName(option) &&
          option.description === "Session operating mode"
        ? STRINGS.options.modeDescription
        : option.description || R.descriptionUnknown;
  const details = (
    <details className="conversation-option-details">
      <summary>{R.optionDetails}</summary>
      <p>{description}</p>
      <p>{R.optionScope}</p>
      <p>{recorded ? R.optionTiming : R.optionTimingTransient}</p>
    </details>
  );
  if (!editable)
    return (
      <section className="conversation-option">
        <div className="so-row">
          <span className="so-name">{label}</span>
          <span>{configValueLabel(option) || R.optionReadOnly}</span>
        </div>
        <p className="conversation-option-note">{R.optionReadOnly}</p>
        {details}
      </section>
    );
  return (
    <details className="conversation-extra-setting">
      <summary>
        <span className="so-name">{label}</span>
        <span>{configValueLabel(option)}</span>
      </summary>
      <ConfigurationOptionEditor
        thread={thread}
        option={option}
        label={label}
        onApply={onApply}
      />
      {details}
    </details>
  );
}

export function sessionOptions(thread: ThreadState, composer = false) {
  // The model option has its own row in the panel;
  // everything else is listed here.
  const modelId = modelConfigOption(thread.configOptions)?.id;
  const reasoningId = thread.configOptions.find(isThoughtConfigOption)?.id;
  return thread.configOptions.filter(
    (o) =>
      o.id !== modelId &&
      o.id !== thread.permissionConfigId &&
      !(composer && o.id === reasoningId),
  );
}

export function DraftConversationOptions({
  thread,
  showSettings,
  showDiagnostics,
  active,
  onApply,
}: {
  thread: ThreadState;
  showSettings: boolean;
  showDiagnostics: boolean;
  active: boolean;
  onApply: (id: string, value: unknown) => Promise<void>;
}) {
  const settings = showSettings && sessionOptions(thread, true).length > 0;
  const diagnostics =
    showDiagnostics &&
    transcriptDiagnostics(thread.items, thread.reportedDetails, settings);
  if (!settings && !diagnostics) return null;
  return (
    <WorkspacePopover
      title={settings ? REDESIGN.moreSettings : TRANSCRIPT_DETAILS}
      label={
        settings ? <SlidersHorizontalIcon size={15} /> : <InfoIcon size={16} />
      }
      disabled={!active}
      iconOnly
    >
      {settings && (
        <SessionOptionsList thread={thread} composer onApply={onApply} />
      )}
      {diagnostics}
    </WorkspacePopover>
  );
}

export function SessionOptionsList({
  thread,
  composer = false,
  onApply,
}: {
  thread: ThreadState;
  composer?: boolean;
  onApply?: (id: string, value: unknown) => Promise<void>;
}) {
  const rest = sessionOptions(thread, composer);
  return (
    <>
      {rest.map((option) => (
        <OptionRow
          key={option.id}
          thread={thread}
          option={option}
          onApply={onApply}
        />
      ))}
    </>
  );
}
