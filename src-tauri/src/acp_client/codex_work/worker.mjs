import { spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { lstat, realpath, stat } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  canonicalPaths,
  createTurnEvents,
  declineNative,
  historyUpdates,
  promptInput,
} from "./events.mjs";

const maxFrame = 8 * 1024 * 1024;
// Re-encoding a native JSON message can expand compact numbers (1e20 uses
// four bytes on input and 21 on output). Allow for that and bounded owner IDs
// only when sending an event to the host.
const maxHostEventFrame = 6 * maxFrame + 4096;
const maxDisplayLocationBytes = 3 * maxFrame;
const maxEarlyFrames = 128;
const maxEarlyBytes = 1024 * 1024;
const maxHistoryTurns = 1_000;
const maxHistoryBytes = 16 * 1024 * 1024;
const rpcTimeout = 20_000;
const stopTimeout = 30_000;
const newThreadName = "Farfold";
const workPermissions = (target) =>
  target.readOnly ? "farfold_readonly_work" : "farfold_work";
const workspaceAccess = {
  ".": "write",
  ".git": "read",
  ".agents": "read",
  ".codex": "read",
  ".aws": "read",
};
const disabledWorkFeatures = [
  "shell_tool",
  "unified_exec",
  "shell_snapshot",
  "shell_snapshot_v2",
  "skill_mcp_dependency_install",
  "hooks",
  "apps",
  "plugins",
  "browser_use",
  "multi_agent",
  "multi_agent_v2",
  "runtime_agent_instances",
];
const decoder = new TextDecoder("utf-8", { fatal: true });

class RpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

class ScopeRejection extends RpcError {}

const unavailable = () =>
  new RpcError(-32603, "Codex work connection could not be verified");
const invalid = () =>
  new RpcError(-32602, "Codex work request does not match the verified scope");
const unsupported = () => new RpcError(-32601, "Operation is unavailable");
const accountMismatch = () =>
  new RpcError(-32603, "Codex account or workspace could not be verified");
const onlineAccountUnavailable = () =>
  new RpcError(-32603, "未能确认 Codex 官方账号当前可用，请检查网络和登录状态");

const record = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const wireId = (value) =>
  Number.isSafeInteger(value) ||
  (typeof value === "string" && value.length > 0 && value.length <= 256);
const identifier = (value) =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/.test(value);
const accountValue = (value) =>
  typeof value === "string" &&
  value.length > 0 &&
  Buffer.byteLength(value) <= 256 &&
  value.trim() === value &&
  !/[\u0000-\u001f\u007f-\u009f]/.test(value);
const setting = (value) =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,126}$/.test(value);
// Rust's canonical DOS spelling may carry the extended-length prefix.
// Treat it as equivalent only for an otherwise identical absolute disk path.
export function windowsDiskPath(path) {
  if (typeof path !== "string") return undefined;
  const plain = path.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, "");
  if (
    !/^[A-Za-z]:\\/.test(plain) ||
    /[\/:*?"<>|\u0000-\u001f]/.test(plain.slice(2))
  )
    return undefined;
  if (
    plain.length > 3 &&
    plain
      .slice(3)
      .split("\\")
      .some(
        (part) =>
          !part ||
          /[. ]$/.test(part) ||
          /^(?:con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
      )
  )
    return undefined;
  return plain;
}

const nativePath = (path) =>
  process.platform === "win32" ? windowsDiskPath(path) : path;
const sameRoot = (value, cwd) =>
  Array.isArray(value) && value.length === 1 && nativePath(value[0]) === cwd;
const localEnvironment = (cwd) => ({
  environmentId: "local",
  cwd,
  runtimeWorkspaceRoots: [cwd],
});

function isLocalEnvironment(value, cwd) {
  return (
    Array.isArray(value) &&
    value.length === 1 &&
    value[0]?.environmentId === "local" &&
    nativePath(value[0].cwd) === cwd &&
    Array.isArray(value[0].runtimeWorkspaceRoots) &&
    value[0].runtimeWorkspaceRoots.length === 1 &&
    nativePath(value[0].runtimeWorkspaceRoots[0]) === cwd
  );
}

async function directory(cwd) {
  if (nativePath(await realpath(cwd)) !== cwd) throw invalid();
  const info = await stat(cwd, { bigint: true });
  if (!info.isDirectory()) throw invalid();
  return `${info.dev}:${info.ino}`;
}

async function ownedRollout(target, locationPath, threadId) {
  const { historyRoot: root, historyHelper } = target;
  const path = nativePath(locationPath);
  if (typeof path !== "string" || !isAbsolute(path)) throw unavailable();
  const location = relative(root, path);
  const file = basename(path);
  if (
    !location ||
    isAbsolute(location) ||
    location === ".." ||
    location.startsWith(`..${sep}`) ||
    !file.startsWith("rollout-") ||
    !file.endsWith(`-${threadId}.jsonl`) ||
    nativePath(await realpath(root)) !== root ||
    nativePath(await realpath(path)) !== path
  )
    throw unavailable();
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1) throw unavailable();
  if (process.platform === "win32") {
    if (!target.readOnly || !historyHelper || !isAbsolute(historyHelper))
      throw unavailable();
    // Node's Windows uid does not identify the current user. Check the DACL
    // and owner by handle in the application helper before replay or sending.
    const checked = await new Promise((resolveCheck) => {
      const child = spawn(
        historyHelper,
        ["--farfold-codex-history-owner", dirname(root), path],
        {
          shell: false,
          windowsHide: true,
          stdio: "ignore",
          timeout: 5000,
        },
      );
      child.once("error", () => resolveCheck(false));
      child.once("exit", (code, signal) => resolveCheck(code === 0 && !signal));
    });
    if (!checked) throw unavailable();
  } else if (
    typeof process.geteuid !== "function" ||
    info.uid !== process.geteuid()
  ) {
    throw unavailable();
  }
}

function deferred() {
  let resolve;
  const promise = new Promise((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

async function* messages(stream) {
  let pieces = [];
  let size = 0;
  for await (const chunk of stream) {
    if (!Buffer.isBuffer(chunk)) throw invalid();
    for (let offset = 0; offset < chunk.length;) {
      const newline = chunk.indexOf(10, offset);
      const end = newline === -1 ? chunk.length : newline;
      const part = chunk.subarray(offset, end);
      size += part.length;
      if (size > maxFrame) throw invalid();
      if (part.length) pieces.push(part);
      if (newline === -1) break;
      if (size) {
        const message = JSON.parse(decoder.decode(Buffer.concat(pieces, size)));
        if (!record(message)) throw invalid();
        yield message;
      }
      pieces = [];
      size = 0;
      offset = end + 1;
    }
  }
  if (size) throw invalid();
}

function writer(stream) {
  return (message, complete, limit = maxFrame) => {
    const line = `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`;
    const size = Buffer.byteLength(line);
    if (
      size > limit ||
      stream.writableLength + size > limit ||
      !stream.writable
    )
      throw unavailable();
    stream.write(line, complete);
  };
}

function displayLocationsFit(locations) {
  let bytes = 2;
  for (const { path } of locations) {
    // The path string plus its object key, delimiters and separator.
    bytes += Buffer.byteLength(JSON.stringify(path)) + 10;
    if (bytes > maxDisplayLocationBytes) return false;
  }
  return true;
}

function errorResult(error) {
  if (error instanceof ScopeRejection)
    return {
      error: {
        code: -32603,
        message: "Codex work scope could not be confirmed before turn/start",
      },
    };
  const safe = error instanceof RpcError ? error : unavailable();
  return { error: { code: safe.code, message: safe.message } };
}

class NativeRpc {
  #pending = new Map();
  #id = 0;
  #closed = false;

  constructor(child) {
    this.child = child;
    this.write = writer(child.stdin);
    child.stdin.on("error", () => this.close());
    child.once("error", () => this.close());
    child.once("exit", () => this.close());
  }

  async read(notification, reverser) {
    try {
      for await (const message of messages(this.child.stdout)) {
        if (message.jsonrpc !== undefined && message.jsonrpc !== "2.0")
          throw invalid();
        if (typeof message.method === "string") {
          if (message.id === undefined) {
            await notification(message.method, message.params, message);
            continue;
          }
          if (!wireId(message.id)) throw invalid();
          void this.reverse(message, reverser);
          continue;
        }
        const pending = this.#pending.get(message.id);
        if (!pending) throw invalid();
        this.#pending.delete(message.id);
        clearTimeout(pending.timer);
        if (
          Object.hasOwn(message, "result") &&
          !Object.hasOwn(message, "error")
        ) {
          pending.resolve(message.result);
        } else {
          pending.reject(unavailable());
        }
      }
    } finally {
      this.close();
    }
  }

  async reverse({ id, method, params }, handler) {
    let reply;
    try {
      reply = { result: await handler(method, params) };
    } catch (error) {
      reply = errorResult(error);
    }
    try {
      if (!this.#closed) this.write({ id, ...reply });
    } catch {
      this.close();
    }
  }

  request(method, params) {
    if (this.#closed || this.#pending.size >= 4)
      return Promise.reject(unavailable());
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.close(), rpcTimeout);
      this.#pending.set(id, { resolve, reject, timer });
      try {
        this.write({ id, method, params });
      } catch {
        this.close();
      }
    });
  }

  notify(method, params) {
    this.write({ method, params });
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    for (const { reject, timer } of this.#pending.values()) {
      clearTimeout(timer);
      reject(unavailable());
    }
    this.#pending.clear();
    this.child.stdin.destroy();
    this.child.stdout.destroy();
    if (this.child.exitCode === null && this.child.signalCode === null)
      this.child.kill();
  }
}

function matchesAccountDigest(userId, workspace, expectedDigest) {
  if (
    !/^[0-9a-f]{64}$/.test(expectedDigest ?? "") ||
    !accountValue(userId) ||
    !accountValue(workspace)
  )
    return false;
  const hash = createHash("sha256").update(
    "Farfold Codex App Server ChatGPT account\0",
  );
  for (const value of [userId, workspace]) {
    const size = Buffer.alloc(8);
    size.writeBigUInt64BE(BigInt(Buffer.byteLength(value)));
    hash.update(size).update(value);
  }
  return timingSafeEqual(hash.digest(), Buffer.from(expectedDigest, "hex"));
}

export function matchesAccount(value, expectedDigest) {
  if (
    !record(value) ||
    !accountValue(value.activeSessionId) ||
    !Array.isArray(value.sessions) ||
    value.sessions.some(
      (item) =>
        !record(item) ||
        !accountValue(item.sessionId) ||
        typeof item.isActive !== "boolean",
    )
  )
    return false;
  const active = value.sessions.filter(
    (item) => item.isActive || item.sessionId === value.activeSessionId,
  );
  if (active.length !== 1) return false;
  const [selected] = active;
  const {
    userId,
    selectedWorkspaceAccountId: workspace,
    workspaces,
  } = selected;
  if (
    !selected.isActive ||
    selected.sessionId !== value.activeSessionId ||
    !Array.isArray(workspaces) ||
    workspaces.some((item) => !record(item) || !accountValue(item.accountId)) ||
    (workspaces.length &&
      workspaces.filter((item) => item.accountId === workspace).length !== 1)
  )
    return false;
  return matchesAccountDigest(userId, workspace, expectedDigest);
}

function matchesOnlineAccount(value, expectedDigest) {
  return (
    record(value) &&
    record(value.account) &&
    value.account.type === "chatgpt" &&
    record(value.workspaceRouting) &&
    value.workspaceRouting.backendOrigin === "https://chatgpt.com" &&
    matchesAccountDigest(
      value.userId,
      value.workspaceRouting.chatgptAccountId,
      expectedDigest,
    )
  );
}

function matchesWorkConfig(value, target) {
  const config = value?.config;
  const profile = config?.permissions?.[workPermissions(target)];
  const files = profile?.filesystem;
  const network = profile?.network;
  const mcpServers = config?.mcp_servers;
  if (
    config?.default_permissions !== workPermissions(target) ||
    config.service_tier != null ||
    (target.readOnly && config.web_search !== "disabled") ||
    !record(profile) ||
    profile.extends != null ||
    profile.workspace_roots != null ||
    profile.credentials != null ||
    !record(files) ||
    !record(network) ||
    network.enabled !== false ||
    Object.entries(network).some(
      ([key, option]) => key !== "enabled" && option != null,
    ) ||
    !record(mcpServers) ||
    Object.values(mcpServers).some((server) => server?.enabled !== false) ||
    config.projects?.[target.cwd]?.trust_level !== "untrusted" ||
    !Array.isArray(config.project_root_markers) ||
    config.project_root_markers.length !== 0 ||
    !Array.isArray(config.notify) ||
    config.notify.length !== 0 ||
    config.allow_login_shell !== false ||
    config.shell_environment_policy?.inherit !== "none" ||
    disabledWorkFeatures.some(
      (feature) => config.features?.[feature] !== false,
    ) ||
    config.model_catalog_json != null
  )
    return false;
  const {
    ":minimal": minimal,
    ":workspace_roots": roots,
    glob_scan_max_depth: globDepth,
    ...blocked
  } = files;
  const expected = target.readOnly ? { ".": "read" } : workspaceAccess;
  return (
    minimal === "read" &&
    globDepth == null &&
    record(roots) &&
    Object.keys(roots).length === Object.keys(expected).length &&
    Object.entries(expected).every(
      ([path, access]) => roots[path] === access,
    ) &&
    blocked[dirname(target.historyRoot)] === "deny" &&
    (!target.readOnly || blocked[target.originalRoot] === "deny") &&
    Object.entries(blocked).every(
      ([path, access]) => isAbsolute(path) && access === "deny",
    )
  );
}

function matchesPolicy(value, sandbox, target) {
  const mode = value.collaborationMode;
  if (
    value.model !== target.model ||
    value.modelProvider !== "openai" ||
    value.serviceTier != null ||
    (mode != null &&
      (mode.settings?.model !== target.model ||
        (mode.settings.reasoning_effort != null &&
          mode.settings.reasoning_effort !== target.effort))) ||
    nativePath(value.cwd) !== target.cwd ||
    value.approvalPolicy !== "on-request" ||
    value.approvalsReviewer !== "user" ||
    value.activePermissionProfile?.id !== workPermissions(target) ||
    value.activePermissionProfile?.extends != null ||
    !record(sandbox) ||
    sandbox.networkAccess !== false
  )
    return false;
  // v2 exposes file rules through config/read and activePermissionProfile.
  // Its readOnly tag only confirms the sandbox kind and tool network.
  if (target.readOnly)
    return sandbox.type === "readOnly" && Object.keys(sandbox).length === 2;
  return (
    sandbox.type === "workspaceWrite" &&
    sandbox.excludeTmpdirEnvVar === true &&
    sandbox.excludeSlashTmp === true &&
    Array.isArray(sandbox.writableRoots) &&
    sandbox.writableRoots.length === 0
  );
}

export function matchesSettings(value, target) {
  return (
    record(value) &&
    value.reasoningEffort === target.effort &&
    sameRoot(value.runtimeWorkspaceRoots, target.cwd) &&
    !Object.hasOwn(value, "sandboxPolicy") &&
    !Object.hasOwn(value, "effort") &&
    (!Object.hasOwn(value, "environments") ||
      isLocalEnvironment(value.environments, target.cwd)) &&
    matchesPolicy(value, value.sandbox, target)
  );
}

function matchesSettingsUpdate(value, target) {
  return (
    record(value) &&
    value.effort === target.effort &&
    isLocalEnvironment(value.environments, target.cwd) &&
    !Object.hasOwn(value, "sandbox") &&
    !Object.hasOwn(value, "reasoningEffort") &&
    (!Object.hasOwn(value, "runtimeWorkspaceRoots") ||
      sameRoot(value.runtimeWorkspaceRoots, target.cwd)) &&
    matchesPolicy(value, value.sandboxPolicy, target)
  );
}

function configOptions(target) {
  return [
    ["model", "Model", "model", target.model],
    ["reasoning_effort", "Reasoning effort", "thought_level", target.effort],
    target.readOnly
      ? ["mode", "Permissions", "mode", "read-only", "Read only"]
      : ["mode", "Permissions", "mode", "workspace-write", "Workspace access"],
  ].map(([id, name, category, value, label]) => ({
    id,
    name,
    category,
    type: "select",
    currentValue: value,
    options: [{ value, name: label ?? value }],
  }));
}

export function createCodexWork(target, native, host, fail) {
  let initialized = false;
  let attemptedOpen = false;
  let openingDrift = false;
  let accountEpoch = 0;
  let owner;
  let active;
  let pendingUpdates = Promise.resolve();
  const approvals = new Map();
  let approvalId = 0;
  const options = configOptions(target);

  async function verifyAccount() {
    const epoch = accountEpoch;
    const value = await native.request("accountSession/list", {
      refreshWorkspaceMetadata: false,
    });
    if (epoch !== accountEpoch || !matchesAccount(value, target.accountDigest))
      throw accountMismatch();
  }

  async function verifyOnlineAccount() {
    const epoch = accountEpoch;
    let account;
    try {
      account = await native.request("account/read", { refreshToken: false });
    } catch {
      throw onlineAccountUnavailable();
    }
    if (
      epoch !== accountEpoch ||
      !matchesOnlineAccount(account, target.accountDigest)
    )
      throw onlineAccountUnavailable();
  }

  async function verifyWorkspace() {
    const current = await directory(target.cwd);
    if (target.directory !== undefined && current !== target.directory)
      throw unavailable();
  }

  async function verifyWorkConfig(cwd) {
    const config = await native.request("config/read", {
      cwd,
      includeLayers: false,
    });
    if (!matchesWorkConfig(config, target)) throw unavailable();
  }

  function emit(update) {
    const source = owner;
    const current = () => owner === source && source.valid;
    pendingUpdates = pendingUpdates
      .then(async () => {
        if (!current()) return;
        const sessionId = source.id;
        if (update.sessionUpdate === "history_outcome") {
          const { userMessageId, stopReason } = update;
          return host({
            method: "_farfold/session/history_outcome",
            params: { sessionId, userMessageId, stopReason },
          });
        }
        if (update.sessionUpdate === "codex_native_event") {
          return host({
            method: "_farfold/session/native_event",
            params: { sessionId, event: update.notification ?? update.history },
          });
        }
        let display = update;
        if (update.kind === "edit" && update.locations) {
          if (
            update.content &&
            !(await canonicalPaths(
              target.cwd,
              update.locations.map(({ path }) => path),
            ))
          ) {
            display = { ...update, content: [], locations: [] };
          } else if (!displayLocationsFit(update.locations)) {
            // Repeating the absolute workspace prefix can grow this derived
            // list independently of the source size. The original event was
            // sent separately and the displayed patch still contains its path.
            display = { ...update, locations: [] };
          }
        }
        if (current())
          return host({
            method: "session/update",
            params: { sessionId, update: display },
          });
      })
      .catch(fail);
    return pendingUpdates;
  }

  function finishApprovals() {
    for (const complete of approvals.values())
      complete({ outcome: "cancelled" });
    approvals.clear();
  }

  function requestPermission(params) {
    if (approvals.size >= 8) throw unavailable();
    const id = `codex-work-approval-${++approvalId}`;
    const result = deferred();
    approvals.set(id, result.resolve);
    try {
      host({
        id,
        method: "session/request_permission",
        params: { ...params, sessionId: owner.id },
      });
    } catch (error) {
      approvals.delete(id);
      throw error;
    }
    return result.promise;
  }

  async function open(method, params) {
    const resumed = method === "session/load";
    if (
      attemptedOpen ||
      nativePath(params.cwd) !== target.cwd ||
      !Array.isArray(params.mcpServers) ||
      params.mcpServers.length ||
      (resumed && !identifier(params.sessionId)) ||
      (!resumed && params.sessionId !== undefined)
    )
      throw invalid();
    attemptedOpen = true;
    const epoch = accountEpoch;
    await verifyWorkspace();
    await verifyWorkConfig();
    await verifyWorkConfig(target.cwd);
    await verifyAccount();
    if (!resumed || target.readOnly) await verifyOnlineAccount();
    if (epoch !== accountEpoch) throw accountMismatch();
    const config = {
      model_reasoning_effort: target.effort,
      web_search: "disabled",
    };
    const requested = {
      model: target.model,
      modelProvider: "openai",
      cwd: target.cwd,
      permissions: workPermissions(target),
      runtimeWorkspaceRoots: [target.cwd],
      approvalPolicy: "on-request",
      approvalsReviewer: "user",
      config,
    };
    const result = await native.request(
      resumed ? "thread/resume" : "thread/start",
      {
        ...requested,
        ...(resumed
          ? { threadId: params.sessionId, excludeTurns: true }
          : {
              ephemeral: false,
              environments: [localEnvironment(target.cwd)],
            }),
      },
    );
    const thread = result?.thread;
    if (
      openingDrift ||
      !matchesSettings(result, target) ||
      !validThread(thread) ||
      !["idle", "notLoaded"].includes(thread.status?.type) ||
      (resumed && thread.id !== params.sessionId)
    )
      throw unavailable();
    owner = { id: thread.id, path: thread.path, valid: true, ready: false };
    if (resumed) await ownedRollout(target, thread.path, thread.id);
    else {
      await native.request("thread/name/set", {
        threadId: owner.id,
        name: newThreadName,
      });
    }
    const history = resumed ? await replay() : undefined;
    await verifyIdleThread(!resumed);
    await verifyAccount();
    if (!owner.valid || epoch !== accountEpoch) throw unavailable();
    for (const update of history?.updates ?? []) {
      await emit(update);
      if (!owner.valid || epoch !== accountEpoch) throw unavailable();
    }
    owner.ready = true;
    return resumed
      ? {
          configOptions: options,
          ...(history.empty && { _meta: { farfoldVerifiedEmpty: owner.id } }),
        }
      : { sessionId: owner.id, configOptions: options };
  }

  function validThread(thread) {
    return (
      identifier(thread?.id) &&
      thread.sessionId === thread.id &&
      nativePath(thread.cwd) === target.cwd &&
      thread.ephemeral === false &&
      thread.modelProvider === "openai" &&
      (thread.model == null || thread.model === target.model) &&
      (thread.reasoningEffort == null ||
        thread.reasoningEffort === target.effort) &&
      Array.isArray(thread.turns) &&
      thread.turns.length === 0 &&
      (thread.environments == null ||
        isLocalEnvironment(thread.environments, target.cwd))
    );
  }

  // turn/start may append to a running turn. Check the loaded thread on
  // this same connection after replay and before each new submission.
  async function verifyIdleThread(initial = false) {
    if (!owner.valid) throw unavailable();
    const { thread } = await native.request("thread/read", {
      threadId: owner.id,
      includeTurns: false,
    });
    if (
      !validThread(thread) ||
      thread.id !== owner.id ||
      thread.status?.type !== "idle" ||
      thread.model !== target.model ||
      thread.reasoningEffort !== target.effort ||
      !isLocalEnvironment(thread.environments, target.cwd) ||
      (initial && thread.name !== newThreadName) ||
      (owner.path != null && nativePath(owner.path) !== nativePath(thread.path))
    ) {
      owner.valid = false;
      throw unavailable();
    }
    await ownedRollout(target, thread.path, owner.id);
    owner.path = thread.path;
  }

  async function replay() {
    const turns = [];
    let empty = false;
    const seen = new Set();
    let cursor;
    let bytes = 0;
    do {
      const page = await native.request("thread/turns/list", {
        threadId: owner.id,
        sortDirection: "asc",
        itemsView: "full",
        limit: 50,
        ...(cursor ? { cursor } : {}),
      });
      if (
        !Array.isArray(page?.data) ||
        turns.length + page.data.length > maxHistoryTurns ||
        (page.nextCursor !== null &&
          (typeof page.nextCursor !== "string" ||
            !page.nextCursor.length ||
            page.nextCursor.length > 8192 ||
            seen.has(page.nextCursor)))
      )
        throw unavailable();
      bytes += Buffer.byteLength(JSON.stringify(page.data));
      if (bytes > maxHistoryBytes) throw unavailable();
      // A completed zero-turn response is stronger than having no
      // display updates (e.g. a non-text turn). Never infer it from those.
      if (!cursor && !page.data.length && page.nextCursor === null)
        empty =
          // Full pages are read fresh, never reused across a resume. The
          // native protocol may serialize the optional revision as null.
          page.backwardsCursor == null &&
          Object.keys(page).every(
            (k) =>
              ["data", "nextCursor", "backwardsCursor"].includes(k) ||
              (k === "itemsRevision" && page.itemsRevision === null),
          );
      turns.push(...page.data);
      cursor = page.nextCursor;
      if (cursor) {
        if (!page.data.length) throw unavailable();
        seen.add(cursor);
      }
    } while (cursor);
    return { updates: historyUpdates(owner.id, turns, target.cwd), empty };
  }

  function interrupt(run) {
    if (!run.id || run.interrupting || run.terminal) return;
    run.interrupting = true;
    run.stopTimer = setTimeout(fail, stopTimeout);
    void native
      .request("turn/interrupt", { threadId: owner.id, turnId: run.id })
      .catch(() => {
        // A failed acknowledgement can race a real completion. Only that completion settles the turn.
      });
  }

  function bindTurn(run, id) {
    if (
      !identifier(id) ||
      (run.id && run.id !== id) ||
      (run.startedId && run.startedId !== id)
    )
      throw unavailable();
    if (run.id) return;
    run.id = id;
    run.events.setTurnId(id);
    for (const [method, params, envelope] of run.early)
      observeTurn(run, method, params, envelope);
    run.early.length = 0;
    if (run.cancelled) interrupt(run);
  }

  function observeTurn(run, method, params, envelope) {
    if (run.terminal) return;
    if (method === "turn/completed") {
      if (params.turn?.id !== run.id) return;
      run.terminal = params.turn;
      run.done.resolve(params.turn);
      return;
    }
    run.events.notify(method, params, envelope);
  }

  function notification(method, params, envelope) {
    try {
      if (method === "account/updated") {
        if (
          params?.reason === "workspaceRoutingReady" &&
          params.authMode === "chatgpt" &&
          (params.planType == null || setting(params.planType))
        )
          return;
        accountEpoch += 1;
        if (owner) owner.valid = false;
        if (active?.sent || (owner?.ready && !active)) fail();
        return;
      }
      if (
        !attemptedOpen ||
        (owner && (params?.threadId !== owner.id || !owner.valid))
      )
        return;
      const run = active;
      // A server event may overtake the open response or arrive during
      // replay. This connection must never join another turn.
      const drift =
        (method === "thread/settings/updated" &&
          !matchesSettingsUpdate(params?.threadSettings, target)) ||
        (method === "thread/status/changed" &&
          params?.status?.type !== "idle" &&
          !(run?.sent && params?.status?.type === "active")) ||
        (method === "turn/started" && !run?.sent) ||
        method === "model/rerouted";
      if (drift) {
        if (!owner) openingDrift = true;
        else owner.valid = false;
        if (run?.sent) {
          if (method === "model/rerouted") {
            // Preserve the original event before closing as outcome unknown.
            return pendingUpdates
              .then(() =>
                host({
                  method: "_farfold/session/native_event",
                  params: {
                    sessionId: owner.id,
                    event: envelope ?? { method, params },
                  },
                }),
              )
              .then(fail, fail);
          }
          fail();
        } else if (owner?.ready && !run) {
          // Retire the displayed verification as soon as the idle owner drifts.
          fail();
        }
        return;
      }
      if (!owner || method === "thread/settings/updated") return;
      if (!run?.sent) return;
      if (method === "turn/started") {
        const id = params.turn?.id;
        if (
          !identifier(id) ||
          (run.id && run.id !== id) ||
          (run.startedId && run.startedId !== id)
        )
          throw unavailable();
        run.startedId = id;
      } else if (run.id) observeTurn(run, method, params, envelope);
      else {
        run.earlyBytes += Buffer.byteLength(
          JSON.stringify(envelope ?? { method, params }),
        );
        if (
          run.early.length >= maxEarlyFrames ||
          run.earlyBytes > maxEarlyBytes
        )
          fail();
        else run.early.push([method, params, envelope]);
      }
    } catch {
      fail();
    }
    return pendingUpdates;
  }

  async function reverse(method, params) {
    // No approval may extend the file or network boundary of a read-only task.
    if (target.readOnly) return declineNative(method);
    const run = active;
    if (
      !run?.id ||
      run.cancelled ||
      run.terminal ||
      params?.threadId !== owner?.id ||
      params?.turnId !== run.id
    )
      return declineNative(method);
    return run.events.request(method, params);
  }

  async function prompt(params) {
    if (active || !owner?.valid) throw invalid();
    const input = promptInput(params.prompt);
    const run = {
      done: deferred(),
      early: [],
      earlyBytes: 0,
      cancelled: false,
      sent: false,
      events: createTurnEvents({
        threadId: owner.id,
        cwd: target.cwd,
        emit,
        requestPermission,
      }),
    };
    active = run;
    try {
      await verifyWorkConfig(target.cwd);
      await verifyAccount();
      await verifyOnlineAccount();
      await verifyWorkspace();
      await verifyIdleThread();
      if (!owner.valid) throw unavailable();
      if (run.cancelled) return { stopReason: "cancelled" };
      run.sent = true;
      const result = await native.request("turn/start", {
        threadId: owner.id,
        input,
        cwd: target.cwd,
        runtimeWorkspaceRoots: [target.cwd],
        environments: [localEnvironment(target.cwd)],
        model: target.model,
        effort: target.effort,
        approvalPolicy: "on-request",
        approvalsReviewer: "user",
        permissions: workPermissions(target),
      });
      bindTurn(run, result?.turn?.id);
      const terminal = await run.done.promise;
      if (!terminal) return;
      await run.events.finish();
      await pendingUpdates;
      if (terminal.status === "interrupted") return { stopReason: "cancelled" };
      if (terminal.status === "completed") return { stopReason: "end_turn" };
      if (terminal.status === "failed")
        throw new RpcError(-32603, "Codex reported that this request failed");
      fail();
    } catch (error) {
      if (!run.sent) {
        // Only this branch can certify no turn/start. Keep the pipe open
        // for its matching reply, but never reuse the obsolete verification.
        owner.valid = false;
        const safe = error instanceof RpcError ? error : unavailable();
        throw new ScopeRejection(-32603, safe.message);
      }
      if (run.terminal?.status === "failed") throw error;
      // No known outcome: never reply as rejected or retry the native prompt.
      fail();
    } finally {
      clearTimeout(run.stopTimer);
      finishApprovals();
      active = undefined;
    }
  }

  async function request(method, params) {
    if (!record(params)) throw invalid();
    if (method === "initialize") {
      if (initialized || params.protocolVersion !== 1) throw invalid();
      initialized = true;
      const result = await native.request("initialize", {
        clientInfo: {
          name: "farfold_codex_work",
          title: "Farfold",
          version: "1",
        },
        capabilities: { experimentalApi: true },
      });
      if (typeof result?.userAgent !== "string" || !result.userAgent.length)
        throw unavailable();
      native.notify("initialized", {});
      return {
        protocolVersion: 1,
        agentInfo: { name: "farfold-codex-work", version: "1" },
        authMethods: [],
        agentCapabilities: { loadSession: true },
      };
    }
    if (!initialized) throw invalid();
    if (method === "session/new" || method === "session/load")
      return await open(method, params);
    if (!owner?.ready || params.sessionId !== owner.id) throw invalid();
    if (method === "session/prompt") return prompt(params);
    if (method === "session/set_config_option") {
      if (
        active ||
        !owner.valid ||
        !options.some(
          (opt) =>
            opt.id === params.configId && opt.currentValue === params.value,
        )
      )
        throw invalid();
      await verifyAccount();
      if (!owner.valid) throw unavailable();
      return { configOptions: options };
    }
    throw unsupported();
  }

  return {
    request,
    notification,
    reverse,
    hostNotification(method, params) {
      if (
        method === "session/cancel" &&
        active &&
        params?.sessionId === owner?.id
      ) {
        active.cancelled = true;
        finishApprovals();
        interrupt(active);
      }
    },
    hostResponse(message) {
      const complete = approvals.get(message.id);
      if (!complete) return;
      approvals.delete(message.id);
      complete(message.result?.outcome ?? { outcome: "cancelled" });
    },
    close() {
      active?.done.resolve(undefined);
      finishApprovals();
    },
  };
}

async function run([cwd, accountDigest, model, effort, command, ...args]) {
  const profile = process.env.CODEX_HOME;
  const readOnly = command === "--read-only-work";
  let originalRoot;
  let historyHelper;
  if (process.platform === "win32" && !readOnly) throw unavailable();
  if (readOnly) {
    originalRoot = args.shift();
    if (process.platform === "win32") {
      historyHelper = args.shift();
      if (
        !historyHelper ||
        !isAbsolute(historyHelper) ||
        !windowsDiskPath(cwd) ||
        !windowsDiskPath(originalRoot) ||
        !windowsDiskPath(profile)
      )
        throw unavailable();
    }
    command = args.shift();
    if (
      typeof originalRoot !== "string" ||
      !isAbsolute(originalRoot) ||
      originalRoot === profile
    )
      throw unavailable();
  }
  if (
    typeof cwd !== "string" ||
    !isAbsolute(cwd) ||
    !setting(model) ||
    !setting(effort) ||
    !/^[0-9a-f]{64}$/.test(accountDigest ?? "") ||
    typeof command !== "string" ||
    !isAbsolute(command) ||
    typeof profile !== "string" ||
    !isAbsolute(profile)
  )
    throw unavailable();
  const workspace = await directory(cwd);
  await directory(profile);
  const child = spawn(command, args, {
    cwd: dirname(fileURLToPath(import.meta.url)),
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
    shell: false,
  });
  const native = new NativeRpc(child);
  const writeHost = writer(process.stdout);
  // Wait for each write to finish so source and display frames do not share
  // the stream's buffer. Replies and approval requests keep the original cap.
  let pendingHost = Promise.resolve();
  function host(message) {
    pendingHost = pendingHost
      .then(() => {
        if (failed) return;
        return new Promise((resolve, reject) => {
          const event =
            message.method === "_farfold/session/native_event" ||
            message.method === "session/update";
          writeHost(
            message,
            (error) => (error ? reject(error) : resolve()),
            event ? maxHostEventFrame : maxFrame,
          );
        });
      })
      .catch(fail);
    return pendingHost;
  }
  const stopped = deferred();
  let failed = false;
  function fail() {
    failed = true;
    stopped.resolve();
  }
  const session = createCodexWork(
    {
      cwd,
      accountDigest,
      model,
      effort,
      directory: workspace,
      readOnly,
      originalRoot,
      historyHelper,
      historyRoot: join(profile, "sessions"),
    },
    native,
    host,
    fail,
  );
  const invoking = new Set();
  async function handle(message) {
    let reply;
    try {
      const result = await session.request(
        message.method,
        message.params ?? {},
      );
      if (result === undefined) return;
      reply = { result };
    } catch (error) {
      reply = errorResult(error);
    }
    if (!failed) await host({ id: message.id, ...reply });
  }
  async function readHost() {
    for await (const message of messages(process.stdin)) {
      if (message.jsonrpc !== "2.0") throw invalid();
      if (typeof message.method !== "string") {
        session.hostResponse(message);
      } else if (message.id === undefined) {
        session.hostNotification(message.method, message.params);
      } else {
        if (
          !wireId(message.id) ||
          invoking.has(message.id) ||
          invoking.size >= 8
        )
          throw invalid();
        invoking.add(message.id);
        void handle(message)
          .catch(fail)
          .finally(() => invoking.delete(message.id));
      }
    }
  }

  process.stdout.on("error", fail);
  try {
    await Promise.race([
      stopped.promise,
      readHost(),
      native.read(session.notification, session.reverse),
    ]);
  } finally {
    failed = true;
    session.close();
    native.close();
    process.stdin.destroy();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await run(process.argv.slice(2)).catch(() => {
    process.exitCode = 1;
  });
}
