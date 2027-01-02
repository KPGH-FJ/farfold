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

type ResourceData = Awaited<ReturnType<typeof readComputeResources>>;

/** A pause belongs to one stored API, even if it has no compatible routes.
 * Missing or contradictory evidence cannot mean that the service is active. */
export function servicePaused(
  snapshot: ComputeSnapshot | undefined,
  services: Credential[],
  owner: Credential,
): boolean | undefined {
  if (
    !snapshot?.revision?.trim() ||
    !owner.id?.trim() ||
    !owner.revision?.trim() ||
    !Array.isArray(snapshot.serviceStates)
  )
    return;
  const owners = services.filter((service) => service.id === owner.id);
  const service = owners[0];
  const states = snapshot.serviceStates.filter(
    (item) => item.serviceId === owner.id,
  );
  const state = states[0];
  // Only the pause control can use this link from the same saved key.
  // Selection and authorization still require their exact launch revisions.
  const normalized = state?.normalizedRevision;
  const revision = normalized ?? owner.revision;
  if (
    owners.length !== 1 ||
    service.deleting ||
    service.purpose === "authentication" ||
    service.revision !== owner.revision ||
    states.length !== 1 ||
    state.serviceRevision !== owner.revision ||
    !revision.trim() ||
    typeof state.paused !== "boolean" ||
    snapshot.paths.some(
      (path) =>
        path.serviceId === owner.id &&
        (path.serviceRevision !== revision ||
          path.paused !== state.paused ||
          !service.complete ||
          !service.models.some(
            (model) => (normalized ? model.trim() : model) === path.model,
          )),
    )
  )
    return;
  return state.paused;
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
    item.billingWorkspace === path.billingWorkspace &&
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
    data: ResourceData | null;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const latest = result?.scope === scope ? result : null;
  const loading = active && (!latest || refreshing);
  const failed = !!latest && !latest.data;
  const ticket = useRef(0);
  const mounted = useRef(false);
  const pending = useRef<Promise<ResourceData | null> | null>(null);
  const read = () => {
    if (!mounted.current || !active || owner.current !== scope) return;
    const request = ++ticket.current;
    setRefreshing(true);
    pending.current = readComputeResources().catch(() => null);
    void pending.current.then((data) => {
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
  // Expiration changes only the local view. Never start a provider read
  // or a credential prompt from this timer.
  useEffect(() => {
    const paths = latest?.data?.snapshot.paths;
    if (!active || !paths || refreshing) return;
    const now = Date.now();
    let next = Infinity;
    for (const path of paths) {
      const expires = path.sourceExpiresAtMs;
      if (
        expires !== undefined &&
        Number.isSafeInteger(expires) &&
        expires > now
      )
        next = Math.min(next, expires);
    }
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(read, Math.min(next - now, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [latest, refreshing, scope]);
  const revision = ticket.current;
  // update() publishes one synchronous change event. Share that event's read
  // with the dialog and reject an intervening refresh, replacement or unmount.
  const sameWrite = () =>
    mounted.current &&
    owner.current === scope &&
    ticket.current === revision + 1;
  return {
    data: latest?.data ?? null,
    failed: failed && !loading,
    loading,
    read,
    afterWrite: async () => {
      if (!sameWrite()) return null;
      const data = await pending.current;
      return sameWrite() ? data : null;
    },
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

function currentSource(path: ComputePath) {
  const { sourceObservedAtMs: at, sourceExpiresAtMs: expires } = path;
  const now = Date.now();
  return (
    at !== undefined &&
    expires !== undefined &&
    Number.isSafeInteger(at) &&
    Number.isSafeInteger(expires) &&
    at > 0 &&
    at <= now &&
    now < expires
  );
}

export function hasVerifiedSource(
  path: ComputePath,
): path is ComputePath & { sourceVerified: true; source: string } {
  return (
    path.sourceVerified === true &&
    currentSource(path) &&
    path.billingWorkspace === undefined &&
    typeof path.source === "string" &&
    !!path.source.trim() &&
    !/[\p{Cc}\p{Bidi_Control}]/u.test(path.source)
  );
}

/** Issuer-confirmed usage does not identify which account will pay next. */
export function hasWorkspaceReading(path: ComputePath) {
  return (
    path.sourceVerified === false &&
    currentSource(path) &&
    path.source === null &&
    typeof path.billingWorkspace === "string" &&
    !!path.billingWorkspace.trim() &&
    !/[\p{Cc}\p{Bidi_Control}]/u.test(path.billingWorkspace) &&
    !!path.usage &&
    Number.isSafeInteger(path.usage.observedAtMs) &&
    path.usage.observedAtMs > 0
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
