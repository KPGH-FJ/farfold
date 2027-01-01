/**
 * Agent catalog/connection client: invoke wrappers over the Tauri commands,
 * the AgentCard view-model derivation, and the `useAgents` state hook.
 *
 * Wire shapes mirror the serde output of `agent_catalog.rs`, `agent_install.rs`,
 * `acp_client/manager.rs`, `meta_store.rs` and `ui_transport.rs` (camelCase).
 */
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentExtensionOwners } from "./agent_extension_owner";
import {
  beginProgramAuthenticationChange,
  invalidateAuthentication,
  hasPendingProgramAuthenticationChange,
  programAuthenticationChanged,
} from "./authentication";
import { isLocalProgramChanged, uiError } from "./ui_error";
import { ERROR_STRINGS } from "./error_strings";
import { threads } from "./sessions";
import { hasActiveWork, hasPendingRequests } from "./session_types";
import { STRINGS } from "./strings";
import { setupStorage } from "./setup_storage";
import type { InstallationInput } from "./installation_input";
import type { Credential } from "./credentials";
import { agentBrand } from "./agent_brands";
import {
  allowAutomaticConnection,
  pauseAutomaticConnection,
} from "./connection_intent";
export { AGENT_BRANDS } from "./agent_brands";

// ---------------------------------------------------------------------------
// Wire types (serde camelCase)
// ---------------------------------------------------------------------------

export type AgentLaunch =
  | { kind: "binary"; binary: string; args: string[] }
  | { kind: "npx"; package: string; args: string[] }
  | { kind: "uvx"; package: string; args: string[] };

export interface DiscoveredBinary {
  agentId: string;
  path: string;
  version: string | null;
}

export type DirectoryRefresh =
  | { status: "updated" | "cached"; fetchedAt: number }
  | { status: "unavailable" };

export type AgentSource = "discovered" | "registry" | "custom";

export interface AgentRow {
  id: string;
  name: string;
  /** `discovered` | `registry` | `custom` */
  source: string;
  command: string;
  args: string[];
  /** Serialized as an array of [key, value] pairs. */
  env: [string, string][];
  version: string | null;
  /** Safe public declaration snapshot from the last successful handshake. */
  handshake: unknown | null;
  createdAt: number;
  updatedAt: number;
}

/** Directory classification from public positioning, not verified local capabilities. */
export interface DirectoryPresentation {
  publisher: string;
  description: string;
  categories: ("编程" | "自动化" | "研究" | "轻量")[];
  sourceUrl: string;
}

export interface CatalogEntry {
  agentId: string;
  displayName: string;
  description: string;
  presentation?: DirectoryPresentation | null;
  registryId: string;
  /** Reviewed discovery scope only; registered programs remain manageable. */
  firstBatchVisible?: boolean;
  installLaunch: AgentLaunch | null;
  /** Set only on direct-launch definitions. A cached installer is unsafe until this scan completes. */
  localScanComplete?: boolean;
  discovered: DiscoveredBinary | null;
  discoveredAlternatives?: DiscoveredBinary[];
  registered: AgentRow | null;
  registryVersion: string | null;
  installable: boolean;
  /** Official device/portable distribution; absent/null is not a platform rejection. */
  platformAvailable?: boolean | null;
  sourceUrl?: string | null;
  icon?: string | null;
  programEnv?: string | null;
  bundledProgram?: boolean;
  installGuide?: string;
  rollbackAvailable?: boolean;
  programPath?: string | null;
}

export interface AccountIdentity {
  kind:
    | "account"
    | "api_key"
    | "gateway"
    | "external"
    | "none"
    | "credential"
    | "missing_credential"
    | "not_required";
  email?: string;
  plan?: string;
  displayName?: string;
}

export interface AgentConnectionStatus {
  /** Ephemeral process identity; never persisted as conversation metadata. */
  connectionId?: string;
  purpose?: "preparation" | "conversation";
  account?: AccountIdentity | null;
  agentId: string;
  cwd: string;
  serviceContext?: string;
  /** `connecting` | `ready` | `closed` | `failed` */
  state: string;
  closeReason?: import("./connection_close").ConnectionCloseReason;
  agentName: string | null;
  agentVersion: string | null;
  authMethods: string[];
}

export interface AppInitialSnapshot {
  agents: AgentRow[];
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export function appInitialSnapshot(): Promise<AppInitialSnapshot> {
  return invoke("app_initial_snapshot");
}

export function appDefaultWorkingDirectory(): Promise<string> {
  return invoke("app_default_working_directory");
}

export function catalogList(): Promise<CatalogEntry[]> {
  return invoke("catalog_list");
}

export function catalogScan(): Promise<DirectoryRefresh> {
  return invoke("catalog_scan");
}

export function agentRegister(
  agentId: string,
  path: string,
): Promise<AgentRow> {
  return invoke("agent_register", { agentId, path });
}

export function agentAddCustom(input: {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  secretEnv?: Record<string, string>;
}): Promise<AgentRow> {
  return invoke("agent_add_custom", input);
}

export interface InstallProgress {
  stage: string;
  bytes: number | null;
  total: number | null;
}
async function runProgramCommand<T>(
  command: string,
  args: Record<string, unknown>,
  initialStage: "prepare" | "check",
  onProgress: (progress: InstallProgress) => void,
): Promise<T> {
  const progress = new Channel<InstallProgress>();
  progress.onmessage = onProgress;
  onProgress({ stage: initialStage, bytes: null, total: null });
  try {
    const result = await invoke<T>(command, { ...args, progress });
    onProgress({ stage: "ready", bytes: null, total: null });
    return result;
  } finally {
    // The invocation has settled. A delayed message still belongs to its own attempt.
    progress.onmessage = () => {};
  }
}

export function agentInstall(
  agentId: string,
  onProgress: (p: InstallProgress) => void,
  installationInput?: InstallationInput,
  firstInstall?: { localPath: string | null; registryVersion: string | null },
  reviewedVersion?: string | null,
): Promise<AgentRow> {
  return runProgramCommand(
    "agent_install",
    {
      agentId,
      ...(installationInput ? { installationInput } : {}),
      ...(firstInstall
        ? { firstInstall }
        : reviewedVersion
          ? { reviewedVersion }
          : {}),
    },
    "prepare",
    onProgress,
  );
}

export async function agentConnect(
  agentId: string,
  cwd: string,
  preparationOwner?: string,
): Promise<AgentConnectionStatus> {
  allowAutomaticConnection(agentId);
  const status = await invoke<AgentConnectionStatus>("agent_connect", {
    agentId,
    cwd,
    ...(preparationOwner ? { preparationOwner } : {}),
  });
  return status;
}

export async function agentDisconnect(agentId: string): Promise<boolean> {
  const rollback = pauseAutomaticConnection(agentId);
  try {
    return await invoke("agent_disconnect", { agentId });
  } catch (error) {
    rollback();
    throw error;
  }
}

/** Result of removing Farfold's access to one Agent. */
export interface RemovalOutcome {
  /** `false` means the Agent row was already absent. */
  removed: boolean;
  /** Requested managed installations that stayed on disk, with the reason. */
  keptInstallations: string[];
}

export function agentRemove(
  agentId: string,
  uninstallInstallations: string[] = [],
): Promise<RemovalOutcome> {
  return invoke("agent_remove", { agentId, uninstallInstallations });
}

export function agentStatus(agentId: string): Promise<AgentConnectionStatus[]> {
  return invoke("agent_status", { agentId });
}

// ---------------------------------------------------------------------------
// Auth / settings / PTY commands
// ---------------------------------------------------------------------------

export interface AuthMethodInfo {
  id: string;
  name: string;
  description: string | null;
  /** `agent` | `terminal` | `api-key` | `environment` | `unsupported` */
  kind: string;
  /** Retained wire slot; current public snapshots do not expose command arguments. */
  terminalCommand: string[] | null;
  /** Suggested env var name for `api-key` methods. */
  envName: string | null;
  /** Provider-only protocol key route validated for this live declaration. */
  apiKeyProvider?: string;
  /** Validated public variable names; never environment values. */
  envNames?: string[];
  purpose?: "login" | "setup";
  completion?: "exit_code" | "return_and_verify";
  /** Safe explanation when this declared automatic login cannot be run. */
  unavailableReason?: string | null;
}

export interface AuthMethodsResponse {
  methods: AuthMethodInfo[];
  canLogout: boolean;
  /** Only true while the exact preparation connection is live; borrowed and
   *  cached declarations are display-only and connecting happens on run. */
  executionReady: boolean;
}

export interface AuthRunResult {
  /** `agent` | `terminal` | `api-key` */
  kind: string;
  ptyId: string | null;
}

/** Output frame for a terminal or a protocol authentication attempt. */
export interface PtyChunk {
  id?: string;
  data?: string;
  exit?: number;
  authStatus?: "unknown";
  authStage?: "external-browser";
}

export function authMethods(
  agentId: string,
  target: { cwd?: string | null; source?: string } = {},
): Promise<AuthMethodsResponse> {
  return invoke("auth_methods", {
    agentId,
    cwd: target.cwd ?? null,
    source: target.source ?? null,
  });
}

export function authRun(
  agentId: string,
  methodId: string,
  options: {
    cwd: string;
    source?: string;
    attemptId: string;
    viaTerminal?: boolean;
    credentialId?: string;
    credentialRevision?: string;
    onOutput: Channel<PtyChunk>;
  },
): Promise<AuthRunResult> {
  return invoke("auth_run", {
    agentId,
    methodId,
    cwd: options.cwd,
    source: options.source ?? null,
    attemptId: options.attemptId,
    viaTerminal: options.viaTerminal ?? null,
    credentialId: options.credentialId ?? null,
    credentialRevision: options.credentialRevision ?? null,
    onOutput: options.onOutput,
  });
}

export async function authKeySave(input: {
  agentId: string;
  methodId: string;
  cwd: string;
  source?: string;
  expectedProvider: string;
  label: string;
  key: string;
}): Promise<Credential> {
  const result = await invoke<Credential>("auth_key_save", {
    ...input,
    source: input.source ?? null,
  });
  window.dispatchEvent(new Event("credentials-changed"));
  return result;
}

export function agentLogout(
  agentId: string,
  options: {
    cwd: string;
    expectedConnectionId?: string;
    source?: string;
    attemptId: string;
    onOutput: Channel<PtyChunk>;
  },
): Promise<void> {
  return invoke("agent_logout", {
    agentId,
    ...options,
    source: options.source ?? null,
  });
}

export function settingsGet(key: string): Promise<unknown> {
  return invoke("settings_get", { key });
}

export function settingsSet(key: string, value: unknown): Promise<void> {
  return invoke("settings_set", { key, value });
}

export function ptyWrite(id: string, data: string): Promise<void> {
  return invoke("pty_write", { id, data });
}

export function ptyResize(
  id: string,
  cols: number,
  rows: number,
): Promise<void> {
  return invoke("pty_resize", { id, cols, rows });
}

export function ptyAwait(id: string): Promise<number> {
  return invoke("pty_await", { id });
}

export function ptyClose(id: string): Promise<number | null> {
  return invoke("pty_close", { id });
}

// ---------------------------------------------------------------------------
// AgentCard view-model
// ---------------------------------------------------------------------------

export type AgentCardStatus = "none" | "discovered" | "installed" | "connected";

export interface AgentCardModel {
  id: string;
  name: string;
  description: string;
  presentation?: DirectoryPresentation | null;
  status: AgentCardStatus;
  /** A known process/start failure, independent of saved preparation. */
  connectionFailed?: boolean;
  /** Best-known version: live agent info > installed row > discovered probe. */
  version: string | null;
  /** Display only. The version used for preparation keeps its existing precedence. */
  versionLabel?: string | null;
  /** A discovered executable's version, separate from connection/package info. */
  localVersion?: string | null;
  /** Login methods reported by the live connection (empty when not connected). */
  authMethods: string[];
  /** First use waits for the local paths involved in this choice. */
  localScanComplete?: boolean;
  discoveredPath: string | null;
  discoveredAlternatives?: DiscoveredBinary[];
  registryVersion: string | null;
  source: AgentSource | null;
  installable: boolean;
  registryId?: string;
  firstBatchVisible?: boolean;
  platformAvailable?: boolean | null;
  sourceUrl?: string | null;
  icon?: string | null;
  programEnv?: string | null;
  bundledProgram?: boolean;
  installGuide?: string;
  rollbackAvailable?: boolean;
  programPath?: string | null;
  /** The discovered binary can itself be registered and launched. */
  registerable: boolean;
  custom: boolean;
  /** Raw initialize response JSON (`agentCapabilities`, `authMethods`, …). */
  handshake: unknown | null;
}

function liveConnection(
  statuses: AgentConnectionStatus[] | undefined,
): AgentConnectionStatus | null {
  if (!statuses) return null;
  return (
    statuses.find((status) => status.state === "ready") ??
    statuses.find((status) => status.state === "connecting") ??
    null
  );
}

function versionLabel(
  agentId: string,
  statuses: AgentConnectionStatus[] | undefined,
  registered: AgentRow | null,
  selectedProbe?: string | null,
) {
  const ready = statuses?.filter(
    (item) => item.agentId === agentId && item.state === "ready",
  );
  // A card spans several directories and services. An arbitrary first
  // connection or an old handshake cannot speak for all of them.
  const version = ready?.[0]?.agentVersion;
  if (version && ready.every((item) => item.agentVersion === version))
    return STRINGS.agents.connectionVersion(version);
  if (selectedProbe) return STRINGS.agents.localVersion(selectedProbe);
  return registered?.version
    ? STRINGS.agents.recordedVersion(registered.version)
    : null;
}

export function toAgentCard(
  entry: CatalogEntry,
  statuses: AgentConnectionStatus[] | undefined,
  checkingLocal = false,
): AgentCardModel {
  const live = liveConnection(statuses);
  const connected = live?.state === "ready";
  // A registered binary owns its path. A different PATH entry (even the
  // first result) must not change its version or invalidate preparation.
  const binary = entry.installLaunch?.kind === "binary";
  const selected = binary ? entry.registered : null;
  const selectedLocal = selected?.source === "discovered" ? selected : null;
  const programs = entry.discovered
    ? [entry.discovered, ...(entry.discoveredAlternatives ?? [])]
    : [];
  const discovered = selected
    ? programs.find((item) => item.path === selectedLocal?.command)
    : entry.discovered;
  const localVersion = discovered?.version ?? selectedLocal?.version ?? null;
  const status: AgentCardStatus = connected
    ? "connected"
    : entry.registered
      ? "installed"
      : entry.discovered
        ? "discovered"
        : "none";
  return {
    id: entry.agentId,
    name: entry.displayName,
    description:
      agentBrand({ id: entry.agentId, registryId: entry.registryId })
        ?.description ?? catalogDescription(entry.description),
    presentation: entry.presentation,
    status,
    connectionFailed:
      !connected && !!statuses?.some((item) => item.state === "failed"),
    versionLabel: versionLabel(
      entry.agentId,
      statuses,
      entry.registered,
      selectedLocal ? discovered?.version : null,
    ),
    version:
      live?.agentVersion ??
      (selectedLocal ? localVersion : null) ??
      entry.registered?.version ??
      discovered?.version ??
      null,
    authMethods:
      liveConnection(
        statuses?.filter(
          (status) =>
            !status.serviceContext && status.purpose !== "conversation",
        ),
      )?.authMethods ?? [],
    localVersion,
    localScanComplete:
      connected || entry.registered
        ? undefined
        : entry.localScanComplete && !checkingLocal,
    discoveredPath: selectedLocal?.command ?? discovered?.path ?? null,
    discoveredAlternatives: selected
      ? programs.filter((item) => item.path !== selectedLocal?.command)
      : entry.discoveredAlternatives,
    registryVersion: entry.registryVersion,
    source: (entry.registered?.source as AgentSource | undefined) ?? null,
    installable: entry.installable,
    registryId: entry.registryId,
    firstBatchVisible:
      entry.discovered != null ||
      entry.registered?.source === "custom" ||
      entry.registered?.source === "discovered" ||
      entry.firstBatchVisible === true,
    platformAvailable: entry.platformAvailable,
    sourceUrl: entry.sourceUrl,
    icon: entry.icon,
    programEnv: entry.programEnv,
    bundledProgram: entry.bundledProgram,
    installGuide: entry.installGuide,
    rollbackAvailable: entry.rollbackAvailable,
    programPath: entry.programEnv
      ? (entry.registered?.env.find(
          ([name]) => name === entry.programEnv,
        )?.[1] ?? null)
      : entry.registered?.command,
    registerable: binary && entry.discovered !== null,
    custom: false,
    handshake: entry.registered?.handshake ?? null,
  };
}

/** Directory descriptions are external prose, never launch instructions. */
function catalogDescription(description: string): string {
  return (
    description
      .trim()
      .replace(/\b(?:ACP|adapter|sidecar)\b/gi, "Agent 接入")
      .replace(/\b(?:Runtime|Host)\b/gi, "环境")
      .replace(/\b(?:Session|Turn)\b/gi, "对话")
      .replace(/\bWorking Copy\b/gi, "文件夹")
      .replace(/\b(?:JSON|envelope)\b/gi, "数据")
      .replace(
        /原生|绑定|代次|投影|占用|构建|引用|对账|沉降|上游|握手/g,
        "连接",
      )
      .replace(
        /(Agent 接入|环境|对话|文件夹|数据|连接)(?:[\s/·—–-]+\1)+/g,
        "$1",
      ) || STRINGS.agents.catalogDescription
  );
}

export function customAgentCard(
  row: AgentRow,
  statuses: AgentConnectionStatus[] | undefined,
): AgentCardModel {
  const live = liveConnection(statuses);
  const source: AgentSource =
    row.source === "registry" || row.source === "discovered"
      ? row.source
      : "custom";
  return {
    id: row.id,
    name: row.name,
    description:
      source === "custom"
        ? STRINGS.agents.custom.title
        : STRINGS.agents.catalogDescription,
    status: live?.state === "ready" ? "connected" : "installed",
    connectionFailed:
      live?.state !== "ready" &&
      !!statuses?.some((item) => item.state === "failed"),
    version: live?.agentVersion ?? row.version,
    versionLabel: versionLabel(row.id, statuses, row),
    authMethods:
      liveConnection(
        statuses?.filter(
          (status) =>
            !status.serviceContext && status.purpose !== "conversation",
        ),
      )?.authMethods ?? [],
    discoveredPath: null,
    registryVersion: null,
    source,
    installable: false,
    platformAvailable: null,
    registryId:
      source === "registry" ? row.id.replace(/^registry:/, "") : undefined,
    registerable: false,
    custom: source === "custom",
    firstBatchVisible: source !== "registry",
    handshake: row.handshake ?? null,
  };
}

/** `agentCapabilities.promptCapabilities` from the stored handshake. */
export function promptCapabilities(card: AgentCardModel | null | undefined): {
  image: boolean;
  audio: boolean;
  embeddedContext: boolean;
} {
  const caps = (
    card?.handshake as {
      agentCapabilities?: {
        promptCapabilities?: {
          image?: boolean;
          audio?: boolean;
          embeddedContext?: boolean;
        };
      };
    } | null
  )?.agentCapabilities?.promptCapabilities;
  return {
    image: caps?.image === true,
    audio: caps?.audio === true,
    embeddedContext: caps?.embeddedContext === true,
  };
}

/** Catalog entries plus any registered rows the catalog does not cover
 *  (custom agents), each merged with its live connection status. */
export function mergeAgentCards(
  entries: CatalogEntry[],
  rows: AgentRow[],
  statuses: Record<string, AgentConnectionStatus[]>,
  checkingLocal = false,
): AgentCardModel[] {
  const catalogIds = new Set(entries.map((entry) => entry.agentId));
  const cards = entries.map((entry) =>
    toAgentCard(entry, statuses[entry.agentId], checkingLocal),
  );
  const customs = rows
    .filter((row) => !catalogIds.has(row.id))
    .map((row) => customAgentCard(row, statuses[row.id]));
  return [...cards, ...customs];
}

/** A ready preparation-purpose connection for one location; conversation and
 * service-scoped connections never count, matching the backend auth target. */
export function preparationConnection(
  statuses: readonly AgentConnectionStatus[] | undefined,
  cwd: string | null | undefined,
): AgentConnectionStatus | null {
  if (!statuses || !cwd) return null;
  return (
    statuses.find(
      (status) =>
        status.state === "ready" &&
        status.purpose !== "conversation" &&
        !status.serviceContext &&
        status.cwd === cwd,
    ) ?? null
  );
}

/** A status event ends only its own project and model-source connection. */
export function mergeConnectionStatus(
  existing: AgentConnectionStatus[],
  status: AgentConnectionStatus,
): AgentConnectionStatus[] {
  const remaining = existing.filter((item) =>
    status.connectionId
      ? item.connectionId !== status.connectionId
      : item.connectionId !== undefined ||
        item.cwd !== status.cwd ||
        (item.serviceContext ?? "") !== (status.serviceContext ?? ""),
  );
  return status.state === "closed" ? remaining : [...remaining, status];
}

/** Connection events received during a catalog refresh are newer than its snapshot. */
export function mergeConnectionSnapshots(
  current: Record<string, AgentConnectionStatus[]>,
  snapshot: Record<string, AgentConnectionStatus[]>,
  changed: Set<string>,
): Record<string, AgentConnectionStatus[]> {
  const result = { ...snapshot };
  for (const id of changed) result[id] = current[id] ?? [];
  return result;
}

/** Identity block class + letter, derived from the agent id — one code
 *  path for every agent, custom ones included (no per-agent branches). */
export function agentIdentity(
  agentId: string,
  name: string,
): { cls: string; letter: string } {
  let hash = 0;
  for (let i = 0; i < agentId.length; i++) {
    hash = (hash * 31 + agentId.charCodeAt(i)) >>> 0;
  }
  const letter = (name.trim().charAt(0) || "?").toUpperCase();
  return { cls: `c${hash % 5}`, letter };
}

// ---------------------------------------------------------------------------
// Per-agent "work on this project" preference
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// useAgents hook
// ---------------------------------------------------------------------------

export type AgentBusy = "connect" | "install" | "remove";

export interface AgentsState {
  /** Opaque registered launch selection only; never contains public credentials. */
  extensionOwners?: ReadonlyMap<string, object>;
  loading: boolean;
  loadError: string | null;
  cards: AgentCardModel[];
  connectedCards: AgentCardModel[];
  statuses?: Record<string, AgentConnectionStatus[]>;
  busy: Record<string, AgentBusy | null>;
  scanning: boolean;
  directoryRefresh: DirectoryRefresh | null;
  installProgress: Record<string, InstallProgress>;
  install: (
    card: AgentCardModel,
    input?: InstallationInput,
  ) => Promise<boolean>;
  cancelInstall: (id: string) => Promise<void>;
  selectProgram: (id: string, path: string | null) => Promise<boolean>;
  selectInstallation: (
    id: string,
    installationId: string,
    reattach?: boolean,
  ) => Promise<boolean>;
  errors: Record<string, string | null>;
  failedWorkDirectories?: Record<string, string | null>;
  refresh: () => Promise<void>;
  rescan: () => Promise<void>;
  connect: (
    card: AgentCardModel,
    cwd?: string,
    input?: InstallationInput,
    preparationOwner?: string,
  ) => Promise<boolean>;
  reconnect: (card: AgentCardModel, cwd?: string) => Promise<void>;
  remove: (
    agentId: string,
    options?: { uninstall?: string[] },
  ) => Promise<RemovalOutcome | null>;
  addCustom: (input: {
    name: string;
    command: string;
    args: string[];
    env?: Record<string, string>;
    secretEnv?: Record<string, string>;
  }) => Promise<string | null>;
}

type ProgramSelection = readonly [
  string,
  string[],
  string | null,
  string | null,
];
function selectedProgram(
  row: AgentRow,
  programEnv?: string | null,
): ProgramSelection {
  const program = programEnv
    ? row.env.find(([key]) => key === programEnv)?.[1]
    : null;
  return [row.command, row.args, row.version, program ?? null];
}

// The first report of a new connection is not a switch. Compare accepted
// reports only within one live process; parallel tasks retain their own identity.
function accountChanged(
  previous: AgentConnectionStatus[],
  next: AgentConnectionStatus,
) {
  if (!next.connectionId || next.state !== "ready") return false;
  const before = previous.find(
    (status) =>
      status.connectionId === next.connectionId && status.state === "ready",
  );
  if (!before) return false;
  const a = before.account;
  const b = next.account;
  return (
    a?.kind !== b?.kind ||
    a?.email !== b?.email ||
    a?.displayName !== b?.displayName ||
    a?.plan !== b?.plan
  );
}

export function useAgents(): AgentsState {
  const statusRevisions = useRef(new Map<string, number>());
  const programRead = useRef({
    started: 0,
    applied: 0,
    catalog: [] as CatalogEntry[],
    selections: new Map<string, ProgramSelection>(),
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [entries, setEntries] = useState<CatalogEntry[]>([]);
  const [rows, setRows] = useState<AgentRow[]>([]);
  const [statuses, setStatuses] = useState<
    Record<string, AgentConnectionStatus[]>
  >({});
  const latestStatuses = useRef(statuses);
  const publishStatuses = useCallback((next: typeof statuses) => {
    // Publish once, outside React state updaters. The observer must become
    // stale before a pending preview can resolve, even before the next render.
    const previous = latestStatuses.current;
    latestStatuses.current = next;
    setStatuses(next);
    for (const [id, current] of Object.entries(next)) {
      const prior = previous[id];
      if (
        prior &&
        prior !== current &&
        current.some((status) => accountChanged(prior, status))
      )
        invalidateAuthentication(id);
    }
  }, []);
  const [busy, setBusy] = useState<Record<string, AgentBusy | null>>({});
  const [scanPhase, setScanPhase] = useState<"local" | "directory" | null>(
    null,
  );
  const changedLocalPrograms = useRef(new Set<string>());
  const scanInProgress = useRef<{
    waitingForLocal: boolean;
    previousChanges: Set<string>;
  } | null>(null);
  const [directoryRefresh, setDirectoryRefresh] =
    useState<DirectoryRefresh | null>(null);
  const [installProgress, setInstallProgress] = useState<
    Record<string, InstallProgress>
  >({});
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [failedWorkDirectories, setFailedWorkDirectories] = useState<
    Record<string, string | null>
  >({});

  const acceptProgram = useCallback((agent: string) => {
    const programs = programRead.current;
    // Native selection completed. Any older snapshot can still describe the former program.
    programs.applied = ++programs.started;
    programs.catalog = programs.catalog.filter(
      (item) => item.agentId !== agent,
    );
    programs.selections.delete(agent);
    programAuthenticationChanged(agent);
  }, []);

  const refresh = useCallback(async () => {
    const version = ++programRead.current.started;
    const programs = programRead.current;
    const isObsolete = () => version < programs.applied;
    const discardObsoleteFailure = (reason: unknown) => {
      if (!isObsolete()) throw reason;
    };
    const loaded = await Promise.all([
      appInitialSnapshot(),
      catalogList(),
    ]).catch(discardObsoleteFailure);
    if (!loaded || isObsolete()) return;
    const [snapshot, catalog] = loaded;
    programs.applied = version;
    programs.catalog = catalog;
    const previous = programs.selections;
    const companionKeys = new Map(
      catalog.map((entry) => [entry.agentId, entry.programEnv]),
    );
    programs.selections = new Map(
      snapshot.agents.map((row) => [
        row.id,
        selectedProgram(row, companionKeys.get(row.id)),
      ]),
    );
    for (const [agent, before] of previous) {
      if (hasPendingProgramAuthenticationChange(agent)) {
        programs.selections.set(agent, before);
        continue;
      }
      const after = programs.selections.get(agent);
      if (!after || JSON.stringify(before) !== JSON.stringify(after))
        programAuthenticationChanged(agent);
    }
    setRows(snapshot.agents);
    setEntries(catalog);
    const catalogIds = new Set(catalog.map((entry) => entry.agentId));
    const ids = [
      ...catalog
        .filter((entry) => entry.registered)
        .map((entry) => entry.agentId),
      ...snapshot.agents
        .filter((row) => !catalogIds.has(row.id))
        .map((row) => row.id),
    ];
    const uniqueIds = [...new Set(ids)];
    const before = new Map(statusRevisions.current);
    const statusPairs = await Promise.all(
      uniqueIds.map(async (id) => [id, await agentStatus(id)] as const),
    ).catch(discardObsoleteFailure);
    if (!statusPairs || isObsolete()) return;
    publishStatuses(
      mergeConnectionSnapshots(
        latestStatuses.current,
        Object.fromEntries(statusPairs),
        new Set(
          [...statusRevisions.current]
            .filter(([id, revision]) => before.get(id) !== revision)
            .map(([id]) => id),
        ),
      ),
    );
    setLoadError(null);
  }, [publishStatuses]);

  const finishLocalScan = useCallback(() => {
    const scan = scanInProgress.current;
    if (!scan?.waitingForLocal) return;
    scan.waitingForLocal = false;
    // Only a new, confirmed local result resolves a prior first-use path
    // error. A cached list read, a failed scan or a later error cannot.
    for (const entry of programRead.current.catalog) {
      if (
        entry.localScanComplete &&
        !entry.registered &&
        scan.previousChanges.has(entry.agentId)
      ) {
        changedLocalPrograms.current.delete(entry.agentId);
        setErrors((prev) => ({ ...prev, [entry.agentId]: null }));
      }
    }
  }, []);

  const rescan = useCallback(async () => {
    if (scanInProgress.current) return;
    // Block an already-rendered install action before catalog_scan reaches the backend.
    scanInProgress.current = {
      waitingForLocal: true,
      previousChanges: new Set(changedLocalPrograms.current),
    };
    setScanPhase("local");
    setDirectoryRefresh(null);
    setErrors((prev) => ({ ...prev, __scan: null }));
    try {
      const outcome = await catalogScan();
      await refresh();
      finishLocalScan();
      setDirectoryRefresh(outcome);
    } catch {
      if (scanInProgress.current?.waitingForLocal)
        setErrors((prev) => ({
          ...prev,
          __scan: STRINGS.agents.errors.scanFailed,
        }));
      else setLoadError(STRINGS.agents.errors.refreshFailed);
    } finally {
      scanInProgress.current = null;
      setScanPhase(null);
    }
  }, [finishLocalScan, refresh]);

  useEffect(() => {
    let cancelled = false;
    const unlistenCatalog = listen<{ phase: "local" | "complete" }>(
      "catalog:updated",
      (event) => {
        const scan = scanInProgress.current;
        void refresh()
          .then(() => {
            if (
              !cancelled &&
              scan?.waitingForLocal &&
              scanInProgress.current === scan &&
              event.payload.phase === "local"
            ) {
              finishLocalScan();
              setScanPhase("directory");
            }
          })
          .catch((reason) => {
            if (!cancelled)
              setLoadError(uiError(reason, STRINGS.repair.requestFailed));
          });
      },
    );
    const unlisten = listen<AgentConnectionStatus>("agent:status", (event) => {
      const status = event.payload;
      if (cancelled || !status?.agentId) return;
      statusRevisions.current.set(
        status.agentId,
        (statusRevisions.current.get(status.agentId) ?? 0) + 1,
      );
      const prev = latestStatuses.current;
      const next = mergeConnectionStatus(prev[status.agentId] ?? [], status);
      publishStatuses({ ...prev, [status.agentId]: next });
    });
    // Subscribe before reading status or starting discovery. A fast local
    // result can otherwise arrive before the catalog listener is ready.
    void Promise.allSettled([unlisten, unlistenCatalog])
      .then(async (listeners) => {
        if (cancelled) return;
        await refresh();
        if (!cancelled && listeners.some((item) => item.status === "rejected"))
          setLoadError(STRINGS.agents.errors.refreshFailed);
      })
      .catch((reason) => {
        if (!cancelled)
          setLoadError(uiError(reason, STRINGS.repair.requestFailed));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      void unlisten.then(
        (off) => off(),
        () => {},
      );
      void unlistenCatalog.then(
        (off) => off(),
        () => {},
      );
    };
  }, [finishLocalScan, refresh, publishStatuses]);

  // One background scan per hook lifetime warms the catalog caches;
  // `catalog_list` itself never probes binaries or the network.
  const scannedRef = useRef(false);
  useEffect(() => {
    if (loading || scannedRef.current) return;
    scannedRef.current = true;
    void rescan();
  }, [loading, rescan]);

  /** Connect target: the project the user picked in settings. No project
   *  → refuse rather than silently spawning an agent in $HOME. */
  const connectCwd = useCallback((cwd?: string): string => {
    if (!cwd) throw new Error(STRINGS.repair.needProjectFirst);
    return cwd;
  }, []);

  const setBusyFor = useCallback((agentId: string, value: AgentBusy | null) => {
    setBusy((prev) => ({ ...prev, [agentId]: value }));
  }, []);

  const setErrorFor = useCallback(
    (agentId: string, value: string | null, cwd?: string) => {
      changedLocalPrograms.current.delete(agentId);
      scanInProgress.current?.previousChanges.delete(agentId);
      setErrors((prev) => ({ ...prev, [agentId]: value }));
      setFailedWorkDirectories((prev) => ({
        ...prev,
        [agentId]:
          value === ERROR_STRINGS.workDirectoryUnavailable
            ? (cwd ?? null)
            : null,
      }));
    },
    [],
  );

  const reportLocalProgramChange = useCallback(
    (agentId: string) => {
      setErrorFor(agentId, STRINGS.agents.errors.reviewLocalProgram);
      changedLocalPrograms.current.add(agentId);
    },
    [setErrorFor],
  );

  // Setup may await a working directory before using its captured card. Confirm
  // the user's exact action against the latest local results, never substitute
  // a download for a vanished path or another program for an install.
  const confirmFirstProgram = useCallback(
    async (card: AgentCardModel, managedInstall = false) => {
      if (!card.localScanComplete || scanInProgress.current?.waitingForLocal)
        return false;
      const matches = (catalog: CatalogEntry[]) => {
        const entry = catalog.find((item) => item.agentId === card.id);
        if (
          !entry?.localScanComplete ||
          entry.registered ||
          ((managedInstall || !card.registerable) &&
            (!entry.installable ||
              entry.registryVersion !== card.registryVersion))
        )
          return false;
        if (!card.registerable) {
          if (!card.bundledProgram || !card.programEnv || !card.discoveredPath)
            return (entry.discovered?.path ?? null) === card.discoveredPath;
          if (!entry.bundledProgram || entry.programEnv !== card.programEnv)
            return false;
        } else if (entry.installLaunch?.kind !== "binary") return false;
        return (
          !!card.discoveredPath &&
          (entry.discovered?.path === card.discoveredPath ||
            !!entry.discoveredAlternatives?.some(
              (item) => item.path === card.discoveredPath,
            ))
        );
      };
      const programs = programRead.current;
      const before = programs.applied;
      const latest = await catalogList();
      // A rescan can finish while this read is in flight. Check both snapshots
      // in that case, allowing a version-only update for the same path.
      return (
        !scanInProgress.current?.waitingForLocal &&
        matches(latest) &&
        (before === programs.applied || matches(programs.catalog))
      );
    },
    [],
  );

  const connect = useCallback(
    async (
      card: AgentCardModel,
      cwd?: string,
      input?: InstallationInput,
      preparationOwner?: string,
    ) => {
      setBusyFor(card.id, "connect");
      setErrorFor(card.id, null);
      try {
        const target = connectCwd(cwd);
        if (
          card.status === "installed" ||
          card.status === "connected" ||
          card.custom
        ) {
          // Already registered: connect directly. A ready conversation
          // connection does not block the preparation connection.
        } else if (
          card.localScanComplete !== undefined &&
          !(await confirmFirstProgram(card))
        ) {
          reportLocalProgramChange(card.id);
          return false;
        } else if (card.registerable && card.discoveredPath) {
          await agentRegister(card.id, card.discoveredPath);
          acceptProgram(card.id);
        } else {
          setBusyFor(card.id, "install");
          const finish = beginProgramAuthenticationChange(card.id);
          try {
            await agentInstall(
              card.id,
              (p) => setInstallProgress((prev) => ({ ...prev, [card.id]: p })),
              input,
              card.localScanComplete
                ? {
                    localPath: card.discoveredPath,
                    registryVersion: card.registryVersion,
                  }
                : undefined,
              card.registryVersion,
            );
            acceptProgram(card.id);
          } finally {
            finish();
          }
          setBusyFor(card.id, "connect");
        }
        await agentConnect(card.id, target, preparationOwner);
        return true;
      } catch (reason) {
        if (card.localScanComplete && isLocalProgramChanged(reason)) {
          reportLocalProgramChange(card.id);
          return false;
        }
        setErrorFor(
          card.id,
          uiError(reason, STRINGS.agents.errors.connectFailed),
          cwd,
        );
        return false;
      } finally {
        await refresh().catch((reason) => {
          setLoadError(uiError(reason, STRINGS.agents.errors.refreshFailed));
        });
        setBusyFor(card.id, null);
      }
    },
    [
      acceptProgram,
      confirmFirstProgram,
      reportLocalProgramChange,
      connectCwd,
      refresh,
      setBusyFor,
      setErrorFor,
    ],
  );

  /** Drop the live connection and connect again (picks up env/auth changes). */
  const reconnect = useCallback(
    async (card: AgentCardModel, cwd?: string) => {
      setBusyFor(card.id, "connect");
      setErrorFor(card.id, null);
      try {
        if (
          [...threads.getSnapshot().threads.values()].some(
            (t) =>
              t.agentId === card.id &&
              (t.running ||
                t.submitting ||
                t.stopping ||
                t.stopUnconfirmed ||
                hasActiveWork(t) ||
                hasPendingRequests(t) ||
                t.uncertainPrompt),
          )
        )
          throw new Error(STRINGS.credentials.activeTasks);
        const target = connectCwd(cwd);
        await agentDisconnect(card.id);
        await agentConnect(card.id, target);
      } catch (reason) {
        setErrorFor(
          card.id,
          uiError(reason, STRINGS.agents.errors.connectFailed),
          cwd,
        );
        throw reason;
      } finally {
        await refresh().catch((reason) => {
          setLoadError(uiError(reason, STRINGS.agents.errors.refreshFailed));
        });
        setBusyFor(card.id, null);
      }
    },
    [connectCwd, refresh, setBusyFor, setErrorFor],
  );

  const remove = useCallback(
    async (agentId: string, options?: { uninstall?: string[] }) => {
      setBusyFor(agentId, "remove");
      setErrorFor(agentId, null);
      setErrors((prev) => ({ ...prev, __remove: null }));
      try {
        const outcome = await agentRemove(agentId, options?.uninstall ?? []);
        // Removal has already changed the registration. A separate progress
        // save failure stays retryable in setupStorage without undoing it.
        if (outcome.removed) {
          await setupStorage.forget(agentId).catch(() => undefined);
          if (outcome.keptInstallations.length)
            setErrors((prev) => ({
              ...prev,
              __remove: STRINGS.agents.errors.keptInstallations(
                outcome.keptInstallations,
              ),
            }));
        }
        return outcome;
      } catch (reason) {
        setErrorFor(agentId, uiError(reason, STRINGS.repair.requestFailed));
        return null;
      } finally {
        await refresh().catch((reason) => {
          setLoadError(uiError(reason, STRINGS.repair.requestFailed));
        });
        setBusyFor(agentId, null);
      }
    },
    [refresh, setBusyFor, setErrorFor],
  );

  const addCustom = useCallback(
    async (input: {
      name: string;
      command: string;
      args: string[];
      env?: Record<string, string>;
      secretEnv?: Record<string, string>;
    }) => {
      setErrors((prev) => ({ ...prev, __custom: null }));
      try {
        const added = await agentAddCustom({ ...input, env: input.env ?? {} });
        await refresh().catch((reason) => {
          setLoadError(uiError(reason, STRINGS.repair.requestFailed));
        });
        return added.id;
      } catch (reason) {
        setErrors((prev) => ({
          ...prev,
          __custom: uiError(reason, STRINGS.repair.requestFailed),
        }));
        return null;
      }
    },
    [refresh],
  );

  const install = async (card: AgentCardModel, input?: InstallationInput) => {
    setBusyFor(card.id, "install");
    setErrorFor(card.id, null);
    const finish = beginProgramAuthenticationChange(card.id);
    try {
      if (
        card.localScanComplete !== undefined &&
        !(await confirmFirstProgram(card, true))
      ) {
        reportLocalProgramChange(card.id);
        return false;
      }
      await agentInstall(
        card.id,
        (p) => setInstallProgress((prev) => ({ ...prev, [card.id]: p })),
        input,
        card.localScanComplete
          ? {
              localPath: card.discoveredPath,
              registryVersion: card.registryVersion,
            }
          : undefined,
        card.registryVersion,
      );
      acceptProgram(card.id);
      return true;
    } catch (reason) {
      if (card.localScanComplete && isLocalProgramChanged(reason))
        reportLocalProgramChange(card.id);
      else setErrorFor(card.id, uiError(reason, STRINGS.install.failed));
      setInstallProgress((prev) => ({
        ...prev,
        [card.id]: { stage: "stopped", bytes: null, total: null },
      }));
      return false;
    } finally {
      finish();
      await refresh().catch((reason) => {
        setLoadError(uiError(reason, STRINGS.repair.requestFailed));
      });
      setBusyFor(card.id, null);
    }
  };
  const changeProgram = async (
    id: string,
    command: string,
    args: Record<string, unknown> = {},
  ) => {
    setBusyFor(id, "install");
    setErrorFor(id, null);
    const finish = beginProgramAuthenticationChange(id);
    try {
      await runProgramCommand(
        command,
        { agentId: id, ...args },
        "check",
        (event) =>
          setInstallProgress((previous) => ({ ...previous, [id]: event })),
      );
      acceptProgram(id);
      return true;
    } catch (reason) {
      setErrorFor(id, uiError(reason, STRINGS.install.changeFailed));
      return false;
    } finally {
      finish();
      await refresh().catch((reason) => {
        setLoadError(uiError(reason, STRINGS.repair.requestFailed));
      });
      setBusyFor(id, null);
      setInstallProgress((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
  };
  const cancelInstall = async (id: string) => {
    await invoke("agent_install_cancel", { agentId: id }).catch((reason) =>
      setErrorFor(id, uiError(reason, STRINGS.install.cancelFailed)),
    );
  };
  const selectProgram = (id: string, path: string | null) =>
    changeProgram(id, "agent_select_program", { path });
  const selectInstallation = (
    id: string,
    installationId: string,
    reattach = false,
  ) =>
    changeProgram(id, "agent_installation_select", {
      installationId,
      ...(reattach ? { reattach: true } : {}),
    });
  const extensionTracker = useRef<AgentExtensionOwners | null>(null);
  if (!extensionTracker.current)
    extensionTracker.current = new AgentExtensionOwners();
  const extensionOwners = useMemo(() => {
    const registered = new Map(rows.map((row) => [row.id, row]));
    for (const entry of entries) {
      if (entry.registered) registered.set(entry.agentId, entry.registered);
    }
    return extensionTracker.current!.update([...registered.values()]);
  }, [entries, rows]);
  const cards = mergeAgentCards(
    entries,
    rows,
    statuses,
    scanPhase === "local" || !!errors.__scan,
  );
  const connectedCards = cards.filter((card) => card.status === "connected");

  return {
    loading,
    loadError,
    extensionOwners,
    cards,
    connectedCards,
    statuses,
    busy,
    scanning: scanPhase !== null,
    directoryRefresh,
    installProgress,
    install,
    cancelInstall,
    selectProgram,
    selectInstallation,
    errors,
    failedWorkDirectories,
    refresh,
    rescan,
    connect,
    reconnect,
    remove,
    addCustom,
  };
}
