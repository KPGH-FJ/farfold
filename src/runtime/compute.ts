import { invoke } from "@tauri-apps/api/core";
import {
  computeChangeEvent as changed,
  subscribeCredentialChanges,
} from "./credentials";

export type ComputeRule = "deny" | "ask" | "allow";
export interface ComputeLimits {
  paid: ComputeRule;
  external: ComputeRule;
}
export interface ComputeScope extends ComputeLimits {
  workspace: string;
}
export interface ComputePath {
  pathId: string;
  pathRevision: string;
  agentId: string;
  instanceId: string;
  serviceId: string;
  serviceRevision: string;
  model: string;
  access: "unconfirmed" | "manual" | "automatic" | "revoked";
  paid: ComputeRule;
  external: ComputeRule;
  priority: number | null;
  combinationPriority?: number | null;
  paused: boolean;
  sourceVerified: boolean;
  sourceObservedAtMs?: number;
  sourceExpiresAtMs?: number;
  billingWorkspace?: string;
  verification?: { provider: string } | null;
  lastInference?: { usdTicks: string; observedAtMs: number };
  usage?: {
    currency: string;
    minor: number;
    remainingMinor: number | null;
    observedAtMs: number;
  } | null;
  quota?: {
    unit: string;
    remaining: number | null;
    observedAtMs: number;
    resetAtMs: number;
  }[];
  source: string | null;
  available: boolean;
}
export interface ComputeSnapshot {
  revision: string;
  automatic: boolean;
  serviceStates: {
    serviceId: string;
    serviceRevision: string;
    normalizedRevision?: string;
    paused: boolean;
  }[];
  paths: ComputePath[];
  global?: ComputeLimits;
  scopes: ComputeScope[];
}

type Expected = { revision: string };
export type ComputeAccessInput = Expected &
  Pick<ComputePath, "pathId" | "access" | "paid" | "external" | "priority"> & {
    combinationPriority: number | null;
  };

export function subscribeComputeChanges(refresh: () => void): () => void {
  const off = subscribeCredentialChanges(refresh);
  window.addEventListener(changed, refresh);
  return () => {
    off();
    window.removeEventListener(changed, refresh);
  };
}

export const getComputeResources = () =>
  invoke<ComputeSnapshot>("compute_resources");

async function update(command: string, input: Expected) {
  const snapshot = await invoke<ComputeSnapshot>(command, { input });
  window.dispatchEvent(new Event(changed));
  return snapshot;
}

export const setComputeAccess = (input: ComputeAccessInput) =>
  update("compute_set_access", input);
export const setComputeAutomatic = (input: Expected & { enabled: boolean }) =>
  update("compute_set_automatic", input);
export const setComputePaused = (
  input: Expected & { serviceId: string; paused: boolean },
) => update("compute_set_paused", input);
export const setComputeGlobalLimits = (input: Expected & ComputeLimits) =>
  update("compute_set_global_limits", input);
export const setComputeScope = (input: Expected & ComputeScope) =>
  update("compute_set_scope", input);

export const verifyComputeSource = (input: Expected & { serviceId: string }) =>
  update("compute_verify_source", input);
