import { Channel, invoke } from "@tauri-apps/api/core";
import type { InstallProgress } from "./agents";
import type { InstallationOptions } from "./installation_input";
import { PREPARATION_STRINGS as S } from "./preparation_strings";

export interface OfficialVersionRequirement {
  componentVersion: string | null;
  range: string;
  sourceUrl: string;
  state: "satisfied" | "unsatisfied" | "unknown";
}

export type SharedTool = "node" | "uv" | "python";
export interface InstallationPlan {
  location: string;
  reserveMiB: number;
  node?: { location: string; reserveMiB: number; present: boolean };
  tool?: SharedTool;
  present?: boolean;
  version?: string;
  blocked?: string;
}
export interface AgentDependency {
  installationPlan?: InstallationPlan;
  id: string;
  name: string;
  status: "ready" | "missing" | "failed";
  detail?: string | null;
  sourceUrl: string;
  installable: boolean;
  managedLocation: string;
  checkCommand: string;
  requiredForInstall?: boolean;
  requiredForUse?: boolean;
  programVersion?: string | null;
  componentVersion?: string | null;
  versionRequirement?: OfficialVersionRequirement | null;
  canInstallCandidate?: boolean;
}

export interface PreparationLink {
  label: string;
  url: string;
  kind: "account" | "documentation";
  methodIds?: string[];
  description?: string;
}

export interface PreparationInfo {
  installationPlan?: InstallationPlan;
  dependencies: AgentDependency[];
  links: PreparationLink[];
  actions?: PreparationAction[];
  officialReadOnlyCheck?: OfficialReadOnlyCheck;
  officialConversationCheck?: OfficialReadOnlyCheck;
  connectionGuidance?: ConnectionGuidance[];
  officialMethodRoles?: OfficialMethodRole[];
  installationOptions?: InstallationOptions;
}

export interface OfficialReadOnlyCheck {
  zeroSend?: boolean;
  workspaceWrite?: boolean;
  readOnlyWork?: boolean;
  id: string;
  modelOptionId: string;
  reasoningOptionId: string;
}

export interface ConnectionGuidance {
  kind: "official_setup" | "official_sign_in";
  label: string;
  url: string;
  command?: string;
  methodId?: string;
}

export interface OfficialMethodRole {
  methodId: string;
  kind: "agent" | "terminal";
  role: "reuse" | "credential" | "configuration" | "external";
}

export interface PreparationAction {
  id: string;
  purpose:
    | "service_configuration"
    | "account_login"
    | "separate_profile_login"
    | "separate_profile_logout";
  transport: "terminal";
  command: string;
  args: string[];
  sourceUrl: string;
}

export const getAgentPreparation = (agentId: string, refresh = false) =>
  invoke<PreparationInfo>("agent_preparation", { agentId, refresh });

export type DependencyInstallMode = "install_missing" | "prepare_candidate";

interface ActiveInstall {
  requestId: string;
  settled: boolean;
  started: boolean;
  cancelled: boolean;
  cancelBeforeStart: boolean;
  pending: Set<Promise<void>>;
}
const activeInstalls = new Map<string, ActiveInstall>();

function cancelOwned(agentId: string, operation: ActiveInstall): Promise<void> {
  if (operation.settled) return Promise.resolve();
  operation.cancelled = true;
  if (!operation.started) operation.cancelBeforeStart = true;
  const pending = invoke<void>("agent_dependency_cancel", {
    agentId,
    requestId: operation.requestId,
  });
  operation.pending.add(pending);
  void pending
    .finally(() => operation.pending.delete(pending))
    .catch(() => undefined);
  return pending;
}

export async function installAgentDependency(
  agentId: string,
  dependencyId: string,
  progress: (value: InstallProgress) => void,
  mode: DependencyInstallMode = "install_missing",
): Promise<PreparationInfo> {
  if (activeInstalls.has(agentId)) throw new Error(S.alreadyInstalling);
  const operation: ActiveInstall = {
    requestId: crypto.randomUUID(),
    settled: false,
    started: false,
    cancelled: false,
    cancelBeforeStart: false,
    pending: new Set(),
  };
  activeInstalls.set(agentId, operation);
  const onProgress = new Channel<InstallProgress>();
  onProgress.onmessage = (value) => {
    if (operation.settled) return;
    const first = !operation.started;
    operation.started = true;
    if (first && operation.cancelled && operation.cancelBeforeStart)
      void cancelOwned(agentId, operation).catch(() => undefined);
    progress(value);
  };
  try {
    return await invoke<PreparationInfo>("agent_dependency_install", {
      agentId,
      dependencyId,
      mode,
      requestId: operation.requestId,
      onProgress,
    });
  } finally {
    operation.settled = true;
    await Promise.allSettled([...operation.pending]);
    if (activeInstalls.get(agentId) === operation)
      activeInstalls.delete(agentId);
  }
}

export function cancelDependencyInstall(agentId: string): Promise<void> {
  const operation = activeInstalls.get(agentId);
  return operation ? cancelOwned(agentId, operation) : Promise.resolve();
}

export function officialLink(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function accountLinksForMethod(
  links: PreparationLink[],
  methodId?: string,
): PreparationLink[] {
  return links.filter(
    (item) =>
      officialLink(item.url) &&
      (!item.methodIds?.length ||
        (!!methodId && item.methodIds.includes(methodId))),
  );
}
