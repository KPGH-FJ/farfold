import { useState, useRef } from "react";
import { AgentServiceAccess } from "./AgentServiceAccess";
import { serviceOrigin } from "./useComputeResources";
import type { Credential, ServiceCapability } from "../runtime/credentials";
import {
  apiConfigurationState,
  emptyServiceGuidance,
} from "../runtime/service_capability";
import { ACCESS_STRINGS as S } from "../runtime/access_strings";
import { STRINGS } from "../runtime/strings";
import {
  availableServices,
  ServicePicker,
  type ServiceChoice,
} from "./ServicePicker";
import { R5_SERVICE_STRINGS as R } from "../runtime/r5_service_strings";

/** One API preparation surface, shown only while supported or not yet known. */
export function AgentServiceSection({
  agentId,
  capability,
  error,
  items,
  value,
  onChange,
  onRetry,
  onOpenApi,
  disabled,
  readonly,
  editing = true,
  onChangeService,
  onEditService,
  onChangeMethod,
}: {
  agentId: string;
  capability: ServiceCapability | null;
  error: boolean;
  items: Credential[];
  value: ServiceChoice | null;
  onChange: (value: ServiceChoice | null) => void;
  onRetry: () => void;
  onOpenApi: () => void;
  disabled: boolean;
  readonly: boolean;
  editing?: boolean;
  onChangeService?: () => void;
  onEditService?: () => void;
  onChangeMethod?: () => void;
}) {
  const state = apiConfigurationState(capability);
  const choices = availableServices(items, capability);
  const selected = choices.find(
    (item) => item.id === value?.id && item.revision === value.revision,
  );
  const format =
    Object.entries(STRINGS.credentials.formats).find(
      ([type]) => type === selected?.apiType,
    )?.[1] ?? selected?.apiType;
  const empty =
    capability && state === "supported" && !error && !choices.length
      ? emptyServiceGuidance(capability, items)
      : null;
  const blocked = disabled || error || state !== "supported";
  const [expanded, setExpanded] = useState<string | null>(null);
  const context = JSON.stringify([
    agentId,
    blocked,
    readonly,
    editing,
    value,
    selected?.revision,
  ]);
  const currentContext = useRef(context);
  currentContext.current = context;
  const manage = (action: (() => void) | undefined, changesSource = true) => {
    if (
      !blocked &&
      (!changesSource || !readonly) &&
      currentContext.current === context
    )
      action?.();
  };
  if (state === "unsupported") return null;
  return (
    <div className="agent-setup-api">
      {!editing && selected && (
        <>
          <div className="journey-connection-summary agent-service-summary">
            <div>
              <strong>{selected.label}</strong>
              <p>{format}</p>
            </div>
            <span>{R.selected}</span>
          </div>
          {!readonly &&
            (onChangeService || onEditService || onChangeMethod) && (
              <details
                key={context}
                className="agent-account-more"
                onToggle={(event) =>
                  setExpanded(event.currentTarget.open ? context : null)
                }
              >
                <summary>{R.manage}</summary>
                <p className="auth-note">{serviceOrigin(selected)}</p>
                {expanded === context && (
                  <AgentServiceAccess
                    agentId={agentId}
                    service={selected}
                    model={value?.model ?? ""}
                  />
                )}
                <div className="auth-actions">
                  <button
                    type="button"
                    className="btn btn-text"
                    disabled={blocked}
                    onClick={() => manage(onOpenApi, false)}
                  >
                    {STRINGS.compute.manage}
                  </button>
                  {onChangeService && (
                    <button
                      className="btn btn-text"
                      disabled={blocked}
                      onClick={() => manage(onChangeService)}
                    >
                      {R.changeService}
                    </button>
                  )}
                  {onEditService && (
                    <button
                      className="btn btn-text"
                      disabled={blocked}
                      onClick={() => manage(onEditService)}
                    >
                      {R.editService}
                    </button>
                  )}
                  {onChangeMethod && (
                    <button
                      className="btn btn-text"
                      disabled={blocked}
                      onClick={() => manage(onChangeMethod)}
                    >
                      {R.changeMethod}
                    </button>
                  )}
                </div>
              </details>
            )}
        </>
      )}
      {state === "supported" &&
        !error &&
        choices.length > 0 &&
        editing &&
        !readonly && (
          <ServicePicker
            agentId={agentId}
            value={value}
            onChange={onChange}
            mode="service"
            emptyLabel={R.chooseService}
            disabled={disabled}
            data={{ items, capability, error, onRetry }}
          />
        )}
      {(error ||
        state === "unknown" ||
        (!selected && (!editing || !choices.length))) && (
        <p role={error ? "alert" : "status"}>
          {error
            ? S.loadFailed
            : state === "unknown"
              ? STRINGS.common.loading
              : empty
                ? empty.message
                : !editing
                  ? R.unavailable
                  : null}
        </p>
      )}
      {error ? (
        <button className="btn btn-ghost" onClick={onRetry}>
          {S.retry}
        </button>
      ) : state === "supported" && (editing || empty) ? (
        <button
          className={empty ? "btn btn-primary" : "btn btn-ghost"}
          disabled={blocked}
          onClick={() => manage(onOpenApi, false)}
        >
          {empty?.add ? R.addService : S.openApi}
        </button>
      ) : null}
    </div>
  );
}
