/**
 * elicitation/create（form 模式）表单卡：按 requestedSchema 渲染字段
 * （text/select/number/boolean/multi-select），提交或取消经
 * `session_elicitation_respond` 回给 Agent。
 */
import { guardApprovalKey } from "./approval_visibility";
import { useId, useMemo, useRef } from "react";
import type { PendingElicitation } from "../runtime/session_types";
import { UrlElicitationCard } from "./UrlElicitationCard";
import { INQUIRY } from "../runtime/elicitation_strings";
import { STRINGS } from "../runtime/strings";
import {
  fieldsFromSchema,
  formAnswer,
  type FieldSpec,
} from "../runtime/elicitation_form";

function Field({
  spec,
  error,
  value,
  onChange,
}: {
  spec: FieldSpec;
  error?: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const hintId = useId();
  const numberInput = useRef<HTMLInputElement>(null);
  const invalid = error
    ? { "aria-invalid": true, "aria-describedby": hintId }
    : undefined;
  const hint = error && (
    <span id={hintId} className="el-req" role="status">
      {error}
    </span>
  );
  const label = (
    <span className="el-label">
      {spec.title}
      {spec.required && (
        <span className="el-req">{STRINGS.elicitation.requiredMark}</span>
      )}
    </span>
  );
  const desc = spec.description && (
    <span className="el-desc">{spec.description}</span>
  );
  switch (spec.kind) {
    case "unsupported":
      return (
        <div className="el-field">
          {label}
          {desc}
          {hint}
        </div>
      );
    case "boolean":
      return (
        <label className="el-field">
          <input
            type="checkbox"
            checked={Boolean(value)}
            onChange={(e) => onChange(e.target.checked)}
          />
          {label}
          {desc}
        </label>
      );
    case "select":
      return (
        <label className="el-field">
          {label}
          {desc}
          <select
            {...invalid}
            value={spec.choices.findIndex((c) => c.value === value)}
            onChange={(e) =>
              onChange(spec.choices[Number(e.target.value)]?.value)
            }
          >
            <option value={-1} disabled={spec.required}>
              {spec.required ? "" : INQUIRY.unfilled}
            </option>
            {spec.choices.map((c, i) => (
              <option key={c.value} value={i}>
                {c.label}
              </option>
            ))}
          </select>
          {hint}
        </label>
      );
    case "multi":
      return (
        <div className="el-field">
          {label}
          {desc}
          <div className="el-multi">
            {spec.choices.map((c) => {
              const list = Array.isArray(value) ? (value as string[]) : [];
              const checked = list.includes(c.value);
              return (
                <label key={c.value} className="el-check">
                  <input
                    type="checkbox"
                    {...invalid}
                    checked={checked}
                    onChange={(e) =>
                      onChange(
                        e.target.checked
                          ? [...list, c.value]
                          : list.filter((v) => v !== c.value),
                      )
                    }
                  />
                  {c.label}
                </label>
              );
            })}
          </div>
          {hint}
        </div>
      );
    case "integer":
    case "number":
      return (
        <div className="el-field">
          <label className="el-field">
            {label}
            {desc}
            <input
              type="number"
              ref={numberInput}
              {...invalid}
              step={spec.kind === "integer" ? 1 : "any"}
              value={
                typeof value === "string" || typeof value === "number"
                  ? value
                  : ""
              }
              // Native inputs expose the same empty value for a partial exponent
              // and a cleared field. Input events distinguish edits even then.
              onInput={({ currentTarget }) =>
                onChange(
                  currentTarget.validity.badInput ? null : currentTarget.value,
                )
              }
            />
          </label>
          {hint}
          {value === null && !spec.required && (
            <button
              type="button"
              className="btn btn-text"
              onClick={() => {
                // A partial number has no readable text, including after remount.
                if (numberInput.current) numberInput.current.value = "";
                onChange("");
              }}
            >
              {INQUIRY.clearNumber}
            </button>
          )}
        </div>
      );
    default:
      return (
        <label className="el-field">
          {label}
          {desc}
          <input
            type="text"
            {...invalid}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value)}
          />
          {hint}
        </label>
      );
  }
}

export function ElicitationCard({
  request: elicitation,
  onChange,
  onRespond,
  disabled = false,
  acceptanceDisabled = false,
  statusLabel,
  agentName,
}: {
  request: PendingElicitation;
  disabled?: boolean;
  /** Keep explicit decline/cancel available without authorizing new work. */
  acceptanceDisabled?: boolean;
  statusLabel?: string;
  agentName?: string;
  onChange: (name: string, value: unknown) => void;
  onRespond: (
    action: "accept" | "decline" | "cancel",
    values?: Record<string, unknown>,
  ) => void;
}) {
  const fields = useMemo(
    () => fieldsFromSchema(elicitation?.schema ?? null),
    [elicitation?.schema],
  );
  if (elicitation.mode === "url")
    return (
      <UrlElicitationCard
        request={elicitation}
        disabled={disabled}
        acceptanceDisabled={acceptanceDisabled}
        statusLabel={statusLabel}
        agentName={agentName}
        onRespond={onRespond}
      />
    );
  const values = elicitation.values;
  const locked = disabled || elicitation.status !== "pending";

  const answer = fields && formAnswer(fields, values);
  const content = answer?.content;
  const canAccept = !locked && !acceptanceDisabled && !!content;
  const respond = (action: "accept" | "decline" | "cancel") => {
    if (locked) return;
    if (action === "accept") {
      if (canAccept) onRespond(action, content);
    } else onRespond(action, undefined);
  };

  return (
    <div className="approval elicitation">
      {agentName && <div className="tag">{agentName}</div>}
      <div className="tag">
        <i />
        {statusLabel ?? STRINGS.elicitation.needYou}
      </div>
      <div className="ap-title">
        {elicitation.message || STRINGS.elicitation.untitled}
      </div>
      {elicitation.error && (
        <div className="auth-note" role="alert">
          {elicitation.error}
        </div>
      )}
      <fieldset
        className="el-form"
        disabled={locked || acceptanceDisabled}
        style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }}
      >
        {!fields && (
          <span className="el-req" role="status">
            {INQUIRY.unavailable}
          </span>
        )}
        {fields?.map((field) => (
          <Field
            key={field.name}
            spec={field}
            value={
              Object.hasOwn(values, field.name) ? values[field.name] : undefined
            }
            error={answer?.errors.get(field.name)}
            onChange={(v) => onChange(field.name, v)}
          />
        ))}
      </fieldset>
      <div className="ap-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!canAccept}
          onKeyDown={guardApprovalKey}
          onKeyUp={guardApprovalKey}
          onClick={() => respond("accept")}
        >
          <span>
            {elicitation.status === "submitting"
              ? STRINGS.repair.interactionSubmitting
              : STRINGS.elicitation.submit}
          </span>
        </button>
        <button
          type="button"
          className="btn btn-text"
          disabled={locked}
          onKeyDown={guardApprovalKey}
          onKeyUp={guardApprovalKey}
          onClick={() => respond("decline")}
        >
          <span>{INQUIRY.decline}</span>
        </button>
        <button
          type="button"
          className="btn btn-text"
          disabled={locked}
          onKeyDown={guardApprovalKey}
          onKeyUp={guardApprovalKey}
          onClick={() => respond("cancel")}
        >
          <span>{STRINGS.elicitation.cancel}</span>
        </button>
      </div>
      {elicitation.requestSnapshot !== undefined && (
        <details>
          <summary>{INQUIRY.details}</summary>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {JSON.stringify(elicitation.requestSnapshot, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}
