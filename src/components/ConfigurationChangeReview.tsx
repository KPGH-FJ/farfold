import { useLayoutEffect, useRef, useState } from "react";
import { useAuthenticationActivity } from "../runtime/authentication";
import { pendingPreparationRead } from "../runtime/agent_preparation";
import { CONVERSATION_REDESIGN as R } from "../runtime/conversation_redesign_strings";
import {
  configOptionChangeBlocked,
  protectedConfigIds,
} from "../runtime/protected_config";
import {
  configValueLabel,
  modelConfigOption,
  threads,
  type ConfigOptionView,
  type ThreadState,
} from "../runtime/sessions";
import { ModelPicker } from "./ModelPicker";
import "../conversation-settings.css";

function connectionOwner(thread: ThreadState) {
  return [
    thread.key,
    thread.identity,
    thread.agentId,
    thread.connectionId,
    thread.nativeSessionId,
    thread.cwd,
    thread.serviceContext,
    thread.service?.id,
    thread.service?.fingerprint,
  ];
}
function selectionOwner(thread: ThreadState, option: ConfigOptionView) {
  return JSON.stringify([
    ...connectionOwner(thread),
    modelConfigOption(thread.configOptions)?.currentValue,
    option.id,
    option.type,
    option.currentValue,
  ]);
}
function reportedValue(option: ConfigOptionView) {
  if (
    option.type === "boolean" &&
    (option.currentValue === "true" || option.currentValue === "false")
  )
    return option.currentValue === "true";
  return option.currentValue;
}

function accepts(option: ConfigOptionView, value: unknown) {
  return option.type === "boolean"
    ? typeof value === "boolean"
    : option.type === "select" &&
        option.options.some((choice) => choice.value === value);
}

/** A pending choice belongs to this open control, connection and reported baseline. */
export function ConfigurationOptionEditor({
  thread,
  option,
  label,
  readOnlyLabel,
  onApply,
  onSaved,
}: {
  thread: ThreadState;
  option: ConfigOptionView;
  label: string;
  readOnlyLabel?: string;
  onApply?: (id: string, value: unknown) => Promise<void>;
  onSaved?: () => void;
}) {
  useAuthenticationActivity(thread.agentId);
  const [selection, setSelection] = useState<{
    owner: string;
    value: unknown;
  } | null>(null);
  const [saving, setSaving] = useState(false),
    [failed, setFailed] = useState(false);
  const busy = useRef(false),
    root = useRef<HTMLDivElement>(null);
  const owner = selectionOwner(thread, option);
  const proposed =
    selection?.owner === owner && accepts(option, selection.value)
      ? selection
      : null;
  const locked = () =>
    configOptionChangeBlocked(thread, option.id) ||
    (thread.identity === "draft" && pendingPreparationRead(thread));
  const disabled = saving || locked();
  const current = reportedValue(option);
  const selected = proposed ? proposed.value : current;
  const candidateName = proposed
    ? configValueLabel({ ...option, currentValue: proposed.value })
    : "";
  const duplicate =
    proposed &&
    option.options.some(
      (choice) =>
        choice.name === candidateName && choice.value !== proposed.value,
    );
  const target = duplicate
    ? `${candidateName} · ${String(proposed.value)}`
    : candidateName;
  const editable =
    option.type === "boolean" ||
    (option.type === "select" && option.options.length > 0);
  function choose(value: unknown) {
    if (busy.current || locked() || !accepts(option, value)) return;
    setFailed(false);
    const explicitDraftChoice =
      thread.identity === "draft" &&
      onApply &&
      protectedConfigIds(
        thread.configOptions,
        thread.configCheck?.protectedIds,
      ).has(option.id);
    setSelection(
      Object.is(value, current) && !explicitDraftChoice
        ? null
        : { owner, value },
    );
  }
  function focusChoice() {
    const element = root.current,
      active = element?.ownerDocument.activeElement;
    if (
      element?.isConnected &&
      (element.contains(active ?? null) ||
        active === element.ownerDocument.body)
    ) {
      const node =
        element.querySelector<HTMLElement>(
          'button[data-current="true"]:not(:disabled),button[role="switch"]:not(:disabled)',
        ) ??
        element.querySelector<HTMLElement>(
          "input:not(:disabled),button[data-choice]:not(:disabled)",
        );
      node?.focus({ preventScroll: true });
    }
  }
  const focusAfterSave = useRef(false);
  useLayoutEffect(() => {
    if (saving || !focusAfterSave.current) return;
    focusAfterSave.current = false;
    focusChoice();
  }, [saving]);
  async function apply() {
    if (!proposed || busy.current || locked()) return;
    const live = threads.thread(thread.key),
      field = live?.configOptions.find((item) => item.id === option.id);
    if (
      live !== thread ||
      !field ||
      selectionOwner(live, field) !== proposed.owner ||
      !accepts(field, proposed.value)
    ) {
      setFailed(true);
      return;
    }
    const originalConnection = JSON.stringify(connectionOwner(live));
    busy.current = true;
    setSaving(true);
    setFailed(false);
    try {
      if (onApply) await onApply(field.id, proposed.value);
      else await threads.setConfig(thread.key, field.id, proposed.value);
      const reported = threads.thread(thread.key);
      const result = reported?.configOptions.find(
        (item) => item.id === option.id,
      );
      if (
        reported !== thread ||
        !result ||
        JSON.stringify(connectionOwner(reported)) !== originalConnection ||
        result.type !== field.type ||
        reported.configError ||
        !Object.is(reportedValue(result), proposed.value)
      )
        throw Error();
      setSelection(null);
      if (onSaved) onSaved();
      else focusAfterSave.current = true;
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return (
    <div ref={root} className="conversation-setting-editor" aria-busy={saving}>
      {option.type === "boolean" && typeof current !== "boolean" ? (
        <div
          role="group"
          aria-label={label}
          className="setting-boolean-choices"
        >
          {[false, true].map((value) => (
            <button
              type="button"
              key={String(value)}
              className="btn btn-ghost"
              data-choice
              aria-pressed={proposed !== null && proposed.value === value}
              disabled={disabled}
              onClick={() => choose(value)}
            >
              {configValueLabel({ ...option, currentValue: value })}
            </button>
          ))}
        </div>
      ) : option.type === "boolean" ? (
        <button
          type="button"
          role="switch"
          aria-label={label}
          aria-checked={selected === true}
          className={`so-toggle${selected === true ? " on" : ""}`}
          disabled={disabled}
          onClick={() => choose(selected !== true)}
        />
      ) : editable ? (
        <ModelPicker
          option={option}
          label={label}
          inline
          selectedValue={selected}
          disabled={disabled}
          onPick={choose}
        />
      ) : (
        <span className="so-value">
          {readOnlyLabel ?? configValueLabel(option)}
        </span>
      )}
      {(proposed || saving) && (
        <div className="conversation-setting-actions">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={saving}
            onClick={() => {
              focusChoice();
              setSelection(null);
              setFailed(false);
            }}
          >
            {R.optionCancel}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={disabled || !proposed}
            onClick={() => void apply()}
          >
            {saving
              ? R.optionChanging
              : `${option.category === "model" ? "切换到" : "应用"} ${target}`}
          </button>
        </div>
      )}
      {disabled && !saving && editable && (
        <p className="conversation-option-note">{R.optionLocked}</p>
      )}
      {failed && <p role="alert">{R.optionSaveError}</p>}
    </div>
  );
}
