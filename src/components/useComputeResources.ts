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

/** Read only the two non-secret views. A credential list is never a grant. */
export function useComputeResources(active: boolean, context = "") {
  type View = { snapshot: ComputeSnapshot; services: Credential[] };
  const [data, setData] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(active);
  const ticket = useRef(0);
  const read = () => {
    const request = ++ticket.current;
    setFailed(false);
    setLoading(true);
    void Promise.all([getComputeResources(), listCredentials()])
      .then(([snapshot, services]) => {
        if (ticket.current === request) {
          setData({ snapshot, services });
          setLoading(false);
        }
      })
      .catch(() => {
        if (ticket.current === request) {
          setFailed(true);
          setLoading(false);
          setData(null);
        }
      });
  };
  useEffect(() => {
    if (!active) return;
    const stop = subscribeComputeChanges(read);
    read();
    return () => {
      ticket.current++;
      stop();
    };
  }, [active, context]);
  const revision = ticket.current;
  return {
    data,
    failed,
    loading,
    read,
    current: () => !loading && revision === ticket.current,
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
    source:
      path.sourceVerified && path.source
        ? path.source
        : STRINGS.compute.unknown,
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
