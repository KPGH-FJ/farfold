import type { Credential } from "../runtime/credentials";
import { STRINGS } from "../runtime/strings";
import {
  hasVerifiedSource,
  serviceFor,
  useComputeResources,
} from "./useComputeResources";

const S = STRINGS.compute;

/** The program's service picker establishes compatibility only. Read the same
 * model-specific permissions shown in Settings without opening a connection. */
export function AgentServiceAccess({
  agentId,
  service,
  model,
}: {
  agentId: string;
  service: Credential;
  model: string;
}) {
  const view = useComputeResources(
    true,
    JSON.stringify([agentId, service.id, service.revision]),
  );
  if (view.loading) return <p role="status">{STRINGS.common.loading}</p>;
  const data = view.data;
  if (!data || view.failed) return <p role="status">{S.readFailed}</p>;
  const paths = data.snapshot.paths.filter(
    (item) =>
      item.agentId === agentId &&
      item.serviceId === service.id &&
      item.serviceRevision === service.revision &&
      (!model || item.model === model) &&
      serviceFor(item, data.services),
  );
  if (!paths.length || new Set(paths.map((item) => item.instanceId)).size !== 1)
    return <p className="auth-note">{S.noPaths}</p>;
  return (
    <ul className="compute-service-access">
      {paths.map((path) => (
        <li key={path.pathId}>
          {path.model} · {S.accessLabels[path.access]}
          {path.paused
            ? " · " + S.paused
            : !path.available
              ? " · " + S.unavailable
              : ""}
          {hasVerifiedSource(path) &&
            " · " + S.costSource + " · " + path.source}
        </li>
      ))}
    </ul>
  );
}
