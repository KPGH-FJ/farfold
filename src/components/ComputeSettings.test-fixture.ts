import type { ComputePath } from "../runtime/compute";

export function computePath(agentId: string, serviceId: string): ComputePath {
  return {
    agentId,
    serviceId,
    pathId: agentId + serviceId,
    pathRevision: "path-v1",
    instanceId: agentId + "-local",
    serviceRevision: "version-" + serviceId,
    model: "small",
    access: "unconfirmed",
    paid: "deny",
    external: "deny",
    priority: null,
    paused: false,
    sourceVerified: true,
    source: "Example project",
    available: true,
  };
}
