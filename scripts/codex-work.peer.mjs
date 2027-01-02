import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createCodexWork } from "../src-tauri/src/acp_client/codex_work/worker.mjs";

// POSIX tests use the current UID. Windows runs the owner check with the
// compiled native helper in the Rust job.
const hasRolloutOwner = typeof process.geteuid === "function";
const threadId = "demo-talk";
const turnId = "fixture-turn";
const sandbox = await mkdtemp(
  join(await realpath(tmpdir()), "farfold-worker-test-"),
);
const profile = join(sandbox, "codex-app-server");
const cwd = join(sandbox, "workspace");
const historyRoot = join(profile, "sessions");
const rollout = join(historyRoot, `rollout-fixture-${threadId}.jsonl`);
await mkdir(profile);
await mkdir(cwd);
await mkdir(historyRoot);
await writeFile(rollout, "");
export const cleanup = () => rm(sandbox, { recursive: true });
const digest = createHash("sha256")
  .update("Farfold Codex App Server ChatGPT account\0")
  .update(Buffer.from("0000000000000009", "hex"))
  .update("demo-user")
  .update(Buffer.from("0000000000000009", "hex"))
  .update("demo-team")
  .digest("hex");
const target = {
  cwd,
  accountDigest: digest,
  model: "fixture-model",
  effort: "high",
  historyRoot,
};
const environment = {
  environmentId: "local",
  cwd,
  runtimeWorkspaceRoots: [cwd],
};
const settings = {
  model: target.model,
  modelProvider: "openai",
  reasoningEffort: target.effort,
  serviceTier: null,
  runtimeWorkspaceRoots: [cwd],
  cwd,
  approvalPolicy: "on-request",
  approvalsReviewer: "user",
  activePermissionProfile: { id: "farfold_work", extends: null },
  sandbox: {
    type: "workspaceWrite",
    writableRoots: [],
    networkAccess: false,
    excludeTmpdirEnvVar: true,
    excludeSlashTmp: true,
  },
};
const thread = {
  id: threadId,
  sessionId: threadId,
  modelProvider: "openai",
  model: target.model,
  reasoningEffort: target.effort,
  environments: [environment],
  cwd,
  ephemeral: false,
  turns: [],
  status: { type: "idle" },
};
const account = {
  activeSessionId: "demo-login",
  sessions: [
    {
      sessionId: "demo-login",
      isActive: true,
      userId: "demo-user",
      selectedWorkspaceAccountId: "demo-team",
      workspaces: [{ accountId: "demo-team" }],
    },
  ],
};
const onlineAccount = {
  account: { type: "chatgpt" },
  userId: "demo-user",
  workspaceRouting: {
    chatgptAccountId: "demo-team",
    backendOrigin: "https://chatgpt.com",
  },
};
const workConfig = {
  config: {
    default_permissions: "farfold_work",
    permissions: {
      farfold_work: {
        filesystem: {
          ":minimal": "read",
          ":workspace_roots": {
            ".": "write",
            ".git": "read",
            ".agents": "read",
            ".codex": "read",
            ".aws": "read",
          },
          [dirname(historyRoot)]: "deny",
        },
        network: { enabled: false },
      },
    },
    projects: { [cwd]: { trust_level: "untrusted" } },
    project_root_markers: [],
    notify: [],
    mcp_servers: {},
    allow_login_shell: false,
    shell_environment_policy: { inherit: "none" },
    features: {
      shell_tool: false,
      unified_exec: false,
      shell_snapshot: false,
      shell_snapshot_v2: false,
      skill_mcp_dependency_install: false,
      hooks: false,
      apps: false,
      plugins: false,
      browser_use: false,
      multi_agent: false,
      multi_agent_v2: false,
      runtime_agent_instances: false,
    },
  },
};
const openParams = { cwd, mcpServers: [] };
const promptParams = {
  sessionId: threadId,
  prompt: [{ type: "text", text: "Fixture input" }],
};

async function fixture(
  override = () => undefined,
  onHost = () => undefined,
  selected = target,
) {
  const calls = [];
  const events = [];
  const waiters = new Map();
  let failed = 0;
  const native = {
    async request(method, params) {
      calls.push([method, params]);
      waiters.get(method)?.();
      const alternate = override(method, calls);
      if (alternate !== undefined) return alternate;
      switch (method) {
        case "initialize":
          return { userAgent: "fixture" };
        case "accountSession/list":
          return account;
        case "account/read":
          return onlineAccount;
        case "config/read":
          return workConfig;
        case "thread/start":
          return { ...settings, thread };
        case "thread/resume":
          return { ...settings, thread: { ...thread, path: rollout } };
        case "thread/name/set":
          return {};
        case "thread/read":
          return { thread: { ...thread, name: "Farfold", path: rollout } };
        case "thread/turns/list":
          return { data: [], nextCursor: null };
        case "turn/start":
          return { turn: { id: turnId } };
        case "turn/interrupt":
          return {};
        default:
          throw new Error(`unexpected fixture method ${method}`);
      }
    },
    notify(method, params) {
      calls.push([method, params]);
    },
  };
  const worker = createCodexWork(
    selected,
    native,
    (message) => {
      events.push(message);
      return onHost(message);
    },
    () => {
      failed += 1;
      worker.close();
    },
  );
  await worker.request("initialize", { protocolVersion: 1 });
  return {
    worker,
    calls,
    events,
    failed: () => failed,
    waitFor(method) {
      if (calls.some(([name]) => name === method)) return Promise.resolve();
      return new Promise((resolve) => waiters.set(method, resolve));
    },
  };
}

const methods = (fixture) => fixture.calls.map(([method]) => method);

const readProfile = "farfold_readonly_work";
const readSettings = {
  ...settings,
  activePermissionProfile: { id: readProfile },
  sandbox: { type: "readOnly", networkAccess: false },
};
function readConfig(root = historyRoot) {
  const result = structuredClone(workConfig);
  const profile = result.config.permissions.farfold_work;
  result.config.default_permissions = readProfile;
  profile.filesystem[":workspace_roots"] = { ".": "read" };
  delete profile.filesystem[dirname(historyRoot)];
  profile.filesystem[dirname(root)] = "deny";
  profile.filesystem[join(dirname(cwd), "original")] = "deny";
  result.config.permissions = { [readProfile]: profile };
  result.config.web_search = "disabled";
  return result;
}
function readWorker(
  override = () => undefined,
  historyHelper,
  root = historyRoot,
) {
  return fixture(
    (method, calls) => {
      const alt = override(method, calls);
      if (alt !== undefined) return alt;
      if (method === "config/read") return readConfig(root);
      if (method === "thread/start" || method === "thread/resume")
        return { ...readSettings, thread: { ...thread, path: rollout } };
    },
    undefined,
    {
      ...target,
      readOnly: true,
      historyRoot: root,
      originalRoot: join(dirname(cwd), "original"),
      historyHelper,
    },
  );
}

export {
  hasRolloutOwner,
  threadId,
  turnId,
  profile,
  cwd,
  historyRoot,
  rollout,
  digest,
  target,
  environment,
  settings,
  thread,
  account,
  onlineAccount,
  workConfig,
  openParams,
  promptParams,
  fixture,
  methods,
  readProfile,
  readSettings,
  readConfig,
  readWorker,
};
