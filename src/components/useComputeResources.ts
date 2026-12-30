import { useEffect, useRef, useState } from "react";
import {
  getComputeResources,
  subscribeComputeChanges,
  type ComputePath,
  type ComputeSnapshot,
} from "../runtime/compute";
import { listCredentials, type Credential } from "../runtime/credentials";
import type { AgentCardModel } from "../runtime/agents";
import { STRINGS } from "../runtime/strings";

export async function readComputeResources() {
  const [snapshot, services] = await Promise.all([
    getComputeResources(),
    listCredentials(),
  ]);
  return { snapshot, services };
}

/** A refreshed row must identify the same program, payer and permission. */
export function sameComputePath(item: ComputePath, path: ComputePath) {
  return (
    item.pathId === path.pathId &&
    item.pathRevision === path.pathRevision &&
    item.instanceId === path.instanceId &&
    item.agentId === path.agentId &&
    item.model === path.model &&
    item.serviceId === path.serviceId &&
    item.serviceRevision === path.serviceRevision &&
    item.source === path.source &&
    item.sourceVerified === path.sourceVerified &&
    item.access === path.access &&
    item.external === path.external &&
    item.paid === path.paid &&
    item.priority === path.priority &&
    (item.combinationPriority ?? null) === (path.combinationPriority ?? null) &&
    item.paused === path.paused &&
    item.available === path.available
  );
}

/** Read only the two non-secret views. A credential list is never a grant. */
export function useComputeResources(active: boolean, context = "") {
  // Retire the previous program before its effect cleanup or the next paint.
  const owner = useRef({ active, context });
  if (owner.current.active !== active || owner.current.context !== context)
    owner.current = { active, context };
  const scope = owner.current;
  const [result, setResult] = useState<{
    scope: typeof scope;
    data: { snapshot: ComputeSnapshot; services: Credential[] } | null;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const latest = result?.scope === scope ? result : null;
  const loading = active && (!latest || refreshing);
  const failed = !!latest && !latest.data;
  const ticket = useRef(0);
  const mounted = useRef(false);
  const read = () => {
    if (!mounted.current || !active || owner.current !== scope) return;
    const request = ++ticket.current;
    setRefreshing(true);
    void readComputeResources()
      .catch(() => null)
      .then((data) => {
        if (ticket.current !== request || owner.current !== scope) return;
        setResult({ scope, data });
        setRefreshing(false);
      });
  };
  useEffect(() => {
    if (!active) return;
    mounted.current = true;
    const stop = subscribeComputeChanges(read);
    read();
    return () => {
      mounted.current = false;
      ticket.current++;
      stop();
    };
  }, [scope]);
  const revision = ticket.current;
  return {
    data: latest?.data ?? null,
    failed: failed && !loading,
    loading,
    read,
    current: () =>
      mounted.current &&
      active &&
      !!latest?.data &&
      !loading &&
      owner.current === scope &&
      revision === ticket.current,
  };
}

export function serviceFor(path: ComputePath, services: Credential[]) {
  return services.find(
    (service) =>
      service.id === path.serviceId &&
      service.revision === path.serviceRevision &&
      !service.deleting &&
      service.complete &&
      service.purpose !== "authentication" &&
      service.models.includes(path.model),
  );
}

export function hasVerifiedSource(
  path: ComputePath,
): path is ComputePath & { sourceVerified: true; source: string } {
  return (
    path.sourceVerified === true &&
    typeof path.source === "string" &&
    !!path.source.trim() &&
    !/[\p{Cc}\p{Bidi_Control}]/u.test(path.source)
  );
}

export function describePath(
  path: ComputePath,
  services: Credential[],
  cards: AgentCardModel[],
) {
  const service = serviceFor(path, services);
  const agent = cards.find((card) => card.id === path.agentId);
  return {
    agent,
    service,
    label: [
      agent?.name ?? STRINGS.credentials.unknownAgent,
      path.model,
      service?.label ?? STRINGS.service.unavailable,
    ].join(" · "),
    source: hasVerifiedSource(path) ? path.source : STRINGS.compute.unknown,
  };
}

/** Never echo credentials, a query string or a fragment from a configured URL. */
export function serviceOrigin(service: Credential) {
  try {
    const url = new URL(service.endpoint);
    if (url.protocol === "https:") return url.origin;
  } catch {
    /* An incomplete service has no safe destination to present. */
  }
  return STRINGS.compute.unknown;
}
