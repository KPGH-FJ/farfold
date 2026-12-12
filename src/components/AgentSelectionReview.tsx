import type { AgentSetupSelection } from "./AgentSetup";
import type { Credential } from "../runtime/credentials";
import type { ConfigOptionView } from "../runtime/session_types";
import { modelConfigOption } from "../runtime/session_projection";
import { AGENT_REDESIGN as U } from "../runtime/agent_redesign_strings";
import { ACCESS_STRINGS as S } from "../runtime/access_strings";
import { STRINGS } from "../runtime/strings";

function findSelectedService(
  selection: AgentSetupSelection,
  services: Credential[],
) {
  const choice = selection.service;
  return services.find(
    (item) => item.id === choice?.id && item.revision === choice.revision,
  );
}

function configLabel(option: ConfigOptionView | undefined, raw: unknown) {
  if (raw === undefined) return U.configurationUnknown;
  if (typeof raw === "boolean")
    return raw ? STRINGS.options.enabled : STRINGS.options.disabled;
  if (typeof raw === "number") return String(raw);
  if (typeof raw !== "string") return U.notProvided;
  return option?.options.find((item) => item.value === raw)?.name ?? raw;
}

export function AgentCommitSelection({
  selection,
  services,
  options,
  apiChoice,
}: {
  selection: AgentSetupSelection;
  services: Credential[];
  options: ConfigOptionView[];
  apiChoice: boolean;
}) {
  const model = modelConfigOption(options);
  const service = findSelectedService(selection, services);
  return (
    <dl className="agent-commit-selection" aria-label={U.commitSelection}>
      <dt>{U.source}</dt>
      <dd>
        {apiChoice ? (service?.label ?? S.chooseService) : U.existingSource}
      </dd>
      <dt>{U.model}</dt>
      <dd>
        {apiChoice
          ? selection.service?.model || U.modelUnselected
          : configLabel(
              model ?? undefined,
              selection.config[model?.id ?? "model"],
            )}
      </dd>
    </dl>
  );
}

/** Compare recorded choices without substituting a different service revision. */
export function selectionReviewRows(
  before: AgentSetupSelection,
  after: AgentSetupSelection,
  services: Credential[],
  options: ConfigOptionView[],
): { key: string; name: string; before: string; after: string }[] {
  const source = (selection: AgentSetupSelection) => {
    if (!selection.service) return U.existingSource;
    const service = findSelectedService(selection, services);
    return service
      ? `${service.label} · ${service.endpoint}`
      : U.selectedSource;
  };
  const sourceChanged =
    before.service?.id !== after.service?.id ||
    before.service?.revision !== after.service?.revision;
  const modelChanged = before.service?.model !== after.service?.model;
  const modelId = modelConfigOption(options)?.id ?? "model";
  const comparingApi = !!(before.service || after.service);
  return [
    ...(sourceChanged
      ? [
          {
            key: "source",
            name: U.source,
            before: source(before),
            after: source(after),
          },
        ]
      : []),
    ...(modelChanged
      ? [
          {
            key: "service:model",
            name: U.model,
            before: before.service?.model || U.configurationUnknown,
            after: after.service?.model || U.configurationUnknown,
          },
        ]
      : []),
    ...Array.from(
      new Set([...Object.keys(before.config), ...Object.keys(after.config)]),
    )
      .filter((id) => before.config[id] !== after.config[id])
      .map((id) => {
        const option = options.find((item) => item.id === id);
        return {
          key: `option:${id}`,
          name:
            id === modelId && comparingApi
              ? U.reportedModel
              : (option?.name ?? id),
          before: configLabel(option, before.config[id]),
          after: configLabel(option, after.config[id]),
        };
      }),
  ];
}

export function AgentSelectionReview({
  before,
  after,
  services,
  options,
  draftOnly = false,
}: {
  before: AgentSetupSelection;
  after: AgentSetupSelection;
  services: Credential[];
  options: ConfigOptionView[];
  draftOnly?: boolean;
}) {
  const rows = selectionReviewRows(before, after, services, options);
  if (!rows.length) return null;
  return (
    <details className="agent-selection-diff" open={draftOnly || undefined}>
      <summary>{U.comparison}</summary>
      <table>
        <thead>
          <tr>
            <th scope="col">{U.otherOptions}</th>
            <th scope="col">{U.before}</th>
            <th scope="col">{U.after}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row">{row.name}</th>
              <td>{row.before}</td>
              <td>
                {draftOnly && row.after === U.configurationUnknown
                  ? U.notProvided
                  : row.after}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
