import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { setImmediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  createCodexWork,
  matchesSettings,
} from "../src-tauri/src/acp_client/codex_work/worker.mjs";
import {
  createTurnEvents,
  historyUpdates,
} from "../src-tauri/src/acp_client/codex_work/events.mjs";
import { applySessionEvent } from "../src/runtime/session_event_projection";
import { freshThreadState } from "../src/runtime/session_projection";
import { afterAll, it } from "vitest";

// Completing a real rollout check requires a POSIX file owner.
const hasRolloutOwner = typeof process.geteuid === "function";
const threadId = "demo-talk";
const turnId = "fixture-turn";
const profile = await mkdtemp(
  join(await realpath(tmpdir()), "farfold-worker-test-"),
);
const cwd = join(profile, "workspace");
const historyRoot = join(profile, "sessions");
const rollout = join(historyRoot, `rollout-fixture-${threadId}.jsonl`);
await mkdir(cwd);
await mkdir(historyRoot);
await writeFile(rollout, "");
afterAll(async () => rm(profile, { recursive: true }));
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

const stdioPeer = `
import { createInterface } from "node:readline";
const { replies, threadId, turnId, limit, oversize, readOnly } = JSON.parse(process.argv[1]);
let turns = 0;
const send = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const notification = (method, params) => ({jsonrpc:"2.0", method, params});
for await (const line of createInterface({input: process.stdin})) {
  const { method, id, params } = JSON.parse(line);
  if (readOnly && (method === "turn/start" || method === "thread/resume") &&
    (params.permissions !== "farfold_readonly_work" || params.threadId !== threadId || params.approvalsReviewer !== "user")) process.exit(2);
  if (id === undefined) continue;
  if (method !== "turn/start") {
    if (!Object.hasOwn(replies, method)) process.exit(2);
    send({jsonrpc:"2.0", id, result: replies[method]});
    continue;
  }
  const nextTurn = turnId + "-" + ++turns;
  send({jsonrpc:"2.0", id, result: {turn: {id: nextTurn}}});
  if (turns === 1 && !readOnly) {
    const item = {
      type: "fileChange",
      id: "near-limit",
      status: "completed",
      changes: Array.from({length: 128}, (_, index) => ({
        path: "part-" + index + ".html",
        kind: {type:"update"},
        diff: index ? "+" : "",
      })),
    };
    const event = notification("item/completed", {threadId, turnId:nextTurn, item});
    const overhead = Buffer.byteLength(JSON.stringify(event));
    item.changes[0].diff = "x".repeat(limit - overhead + (oversize ? 1 : -24));
    send(event);
  }
  send(notification("turn/completed", {threadId, turn: {id: nextTurn, status: "completed"}}));
}
`;

async function stdioFixture(oversize, readOnly = false) {
  const original = { ...thread, name: "Farfold", path: rollout };
  const limit = 8 * 1024 * 1024;
  const replies = {
    initialize: { userAgent: "fixture" },
    "accountSession/list": account,
    "account/read": onlineAccount,
    "config/read": readOnly ? readConfig() : workConfig,
    "thread/resume": {
      ...(readOnly ? readSettings : settings),
      thread: original,
    },
    "thread/read": { thread: original },
    "thread/turns/list": { data: [], nextCursor: null },
  };
  const workerPath = fileURLToPath(
    new URL(
      "../src-tauri/src/acp_client/codex_work/worker.mjs",
      import.meta.url,
    ),
  );
  const child = spawn(
    process.execPath,
    [
      workerPath,
      cwd,
      digest,
      target.model,
      target.effort,
      ...(readOnly ? ["--read-only-work", join(dirname(cwd), "original")] : []),
      process.execPath,
      "--input-type=module",
      "-e",
      stdioPeer,
      JSON.stringify({ replies, threadId, turnId, limit, oversize, readOnly }),
    ],
    {
      env: { ...process.env, CODEX_HOME: profile },
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const incoming = lines[Symbol.asyncIterator]();
  const next = async () => {
    const { value, done } = await incoming.next();
    return done ? undefined : JSON.parse(value);
  };
  function send(id, method, params) {
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
    );
  }
  const close = () => {
    child.stdin.destroy();
    child.kill();
    lines.close();
  };
  try {
    send(1, "initialize", { protocolVersion: 1 });
    assert.equal((await next())?.result?.protocolVersion, 1);
    send(2, "session/load", { ...openParams, sessionId: threadId });
    const opened = await next();
    assert.equal(opened?.id, 2);
    if (readOnly)
      assert.equal(
        opened.result.configOptions.find((o) => o.id === "mode").currentValue,
        "read-only",
      );
    return { send, next, close, limit };
  } catch (error) {
    close();
    throw error;
  }
}

it("forwards an owned near-limit stdio frame and its expanded edit before the prompt result", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const { send, next, close, limit } = await stdioFixture(false);
  try {
    send(3, "session/prompt", promptParams);
    const source = await next();
    assert.equal(source?.method, "_farfold/session/native_event");
    assert.equal(
      Buffer.byteLength(JSON.stringify(source.params.event)),
      limit - 24,
    );
    assert.ok(Buffer.byteLength(JSON.stringify(source)) > limit);
    const edit = await next();
    assert.equal(edit?.method, "session/update");
    assert.equal(edit.params.update.locations.length, 128);
    assert.equal(edit.params.update.content.length, 128);
    const sourceDiff = source.params.event.params.item.changes[0].diff;
    const displayedDiff = edit.params.update.content[0].content.text;
    assert.equal(
      createHash("sha256").update(displayedDiff).digest("hex"),
      createHash("sha256")
        .update("part-0.html\n")
        .update(sourceDiff)
        .digest("hex"),
    );
    assert.ok(Buffer.byteLength(JSON.stringify(edit)) > limit);
    const completion = await next();
    assert.equal(completion?.id, 3);
    assert.equal(completion.result?.stopReason, "end_turn");
    send(4, "session/prompt", promptParams);
    const following = await next();
    assert.equal(following?.id, 4);
    assert.equal(following.result?.stopReason, "end_turn");
  } finally {
    close();
  }
});

it("rejects a stdio frame whose input itself exceeds the limit", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const { send, next, close } = await stdioFixture(true);
  try {
    send(3, "session/prompt", promptParams);
    assert.equal(await next(), undefined);
  } finally {
    close();
  }
});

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

function projectedTools(events, live) {
  const state = freshThreadState("fixture", "codex", cwd, threadId);
  for (const { method, params } of events) {
    const event =
      method === "session/update"
        ? { update: params.update }
        : { kind: "notification", method, params };
    applySessionEvent(state, event, live);
  }
  assert.ok(state.items.every(({ kind }) => kind === "tool"));
  return state.items.map(({ call }) => call);
}

it("opens and starts exactly one native turn with the verified local workspace scope", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const f = await fixture();
  const opened = await f.worker.request("session/new", openParams);
  assert.equal(opened.sessionId, threadId);
  assert.deepEqual(methods(f).slice(-6), [
    "accountSession/list",
    "account/read",
    "thread/start",
    "thread/name/set",
    "thread/read",
    "accountSession/list",
  ]);
  const result = f.worker.request("session/prompt", promptParams);
  await f.waitFor("turn/start");
  f.worker.notification("item/agentMessage/delta", {
    threadId,
    turnId,
    itemId: "reply",
    delta: "Received",
  });
  f.worker.notification("turn/completed", {
    threadId,
    turn: { id: "old-turn", status: "completed" },
  });
  f.worker.notification("turn/completed", {
    threadId,
    turn: { id: turnId, status: "completed" },
  });
  assert.deepEqual(await result, { stopReason: "end_turn" });
  assert.equal(
    methods(f).filter((method) => method === "accountSession/list").length,
    3,
  );
  const starts = f.calls.filter(([method]) => method === "turn/start");
  assert.equal(starts.length, 1);
  assert.deepEqual(
    f.calls.filter(([name]) => name === "account/read"),
    [
      ["account/read", { refreshToken: false }],
      ["account/read", { refreshToken: false }],
    ],
  );
  assert.deepEqual(methods(f).slice(-3), [
    "accountSession/list",
    "account/read",
    "turn/start",
  ]);
  assert.equal(starts[0][1].threadId, threadId);
  assert.deepEqual(starts[0][1].environments, [environment]);
  assert.equal(starts[0][1].permissions, "farfold_work");
  assert.equal(starts[0][1].sandboxPolicy, undefined);
  assert.equal(f.events[0].params.update.content.text, "Received");
  assert.equal(f.failed(), 0);
});

it("keeps an unknown notification in the original work turn without projecting an outcome", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const f = await fixture();
  await f.worker.request("session/new", openParams);
  const result = f.worker.request("session/prompt", promptParams);
  await f.waitFor("turn/start");
  const method = "item/future/update";
  const params = { threadId, turnId, item: { id: "future", value: 13 } };
  f.worker.notification(method, { ...params, turnId: "other-turn" });
  f.worker.notification(method, params);
  f.worker.notification("turn/completed", {
    threadId,
    turn: { id: turnId, status: "completed" },
  });
  assert.deepEqual(await result, { stopReason: "end_turn" });
  assert.deepEqual(f.events, [
    {
      method: "_farfold/session/native_event",
      params: { sessionId: threadId, event: { method, params } },
    },
  ]);
});

it.runIf(!hasRolloutOwner)(
  "declines to read a work history without a verifiable file owner",
  async () => {
    const f = await fixture();
    await assert.rejects(
      f.worker.request("session/load", { ...openParams, sessionId: threadId }),
      /could not be verified/,
    );
    assert.equal(f.events.length, 0);
    assert.ok(!methods(f).includes("thread/turns/list"));
    assert.ok(!methods(f).includes("turn/start"));
  },
);

it("keeps the same completed tool result in live and restored conversation events", () => {
  const item = {
    id: "portable-command",
    type: "commandExecution",
    command: "fixture",
    status: "completed",
    aggregatedOutput: "controlled output",
    exitCode: 0,
  };
  const params = { threadId, turnId, item };
  const method = "item/completed";
  const envelope = { method, params };
  const live = [];
  const events = createTurnEvents({
    threadId,
    cwd,
    emit: (update) => live.push(update),
    requestPermission() {
      throw new Error("a completed tool does not request approval");
    },
  });
  events.setTurnId(turnId);
  events.notify(method, { ...params, turnId: "another-turn" }, {});
  assert.deepEqual(live, []);
  events.notify(method, params, envelope);
  const replayed = historyUpdates(
    threadId,
    [{ id: turnId, items: [item] }],
    cwd,
  );
  assert.deepEqual(live[0], {
    sessionUpdate: "codex_native_event",
    notification: envelope,
  });
  assert.deepEqual(replayed[0], {
    sessionUpdate: "codex_native_event",
    history: { threadId, turnId, item },
  });
  assert.deepEqual(live[1], replayed[1]);
  assert.equal(live[1].toolCallId, turnId + ":" + item.id);
  assert.equal(live[1].content[0].content.text, item.aggregatedOutput);
});

it("retains an unfamiliar history item with its original thread and turn", () => {
  const item = { id: "future-history", type: "futureItem", detail: { a: 1 } };
  const updates = historyUpdates(threadId, [{ id: turnId, items: [item] }]);
  assert.deepEqual(updates, [
    {
      sessionUpdate: "codex_native_event",
      history: { threadId, turnId, item },
    },
  ]);
});

it("keeps owned live tool envelopes and projects their recorded completion", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const f = await fixture();
  await f.worker.request("session/new", openParams);
  const result = f.worker.request("session/prompt", promptParams);
  await f.waitFor("turn/start");

  const command = {
    id: "command-1",
    type: "commandExecution",
    command: "printf fixture",
    status: "inProgress",
    cwd,
  };
  const completed = {
    ...command,
    status: "completed",
    aggregatedOutput: "fixture stdout\nfixture stderr\n",
    exitCode: 0,
    extraProviderData: ["keep"],
  };
  const change = {
    id: "change-1",
    type: "fileChange",
    status: "completed",
    changes: [
      {
        path: "fixture.txt",
        kind: { type: "update", move_path: "renamed.txt" },
        diff: "@@ -1 +1 @@\n-old text\n+new text\n",
      },
    ],
  };
  const frames = [
    ["item/started", command],
    ["item/completed", completed],
    ["item/completed", change],
  ].map(([method, item], index) => ({
    jsonrpc: "2.0",
    method,
    params: { threadId, turnId, item },
    sequenceNumber: index,
  }));
  for (const frame of frames) {
    const foreign = { ...frame, params: { ...frame.params, turnId: "other" } };
    f.worker.notification(foreign.method, foreign.params, foreign);
    f.worker.notification(frame.method, frame.params, frame);
  }
  f.worker.notification("turn/completed", {
    threadId,
    turn: { id: turnId, status: "completed" },
  });
  assert.deepEqual(await result, { stopReason: "end_turn" });
  assert.deepEqual(
    f.events.filter(({ method }) => method === "_farfold/session/native_event"),
    frames.map((event) => ({
      method: "_farfold/session/native_event",
      params: { sessionId: threadId, event },
    })),
  );
  const tools = f.events
    .filter(({ method }) => method === "session/update")
    .map(({ params }) => params.update);
  assert.deepEqual(
    tools.map(({ sessionUpdate, toolCallId }) => [sessionUpdate, toolCallId]),
    [
      ["tool_call", `${turnId}:${command.id}`],
      ["tool_call_update", `${turnId}:${command.id}`],
      ["tool_call", `${turnId}:${change.id}`],
    ],
  );
  assert.deepEqual(tools[1].rawInput, { command: command.command });
  assert.deepEqual(
    tools[1].content.map(({ content }) => content.text),
    [completed.aggregatedOutput, "退出码 0"],
  );
  assert.deepEqual(tools[2].locations, [
    { path: join(cwd, "fixture.txt") },
    { path: join(cwd, "renamed.txt") },
  ]);
  assert.deepEqual(
    tools[2].content.map(({ content }) => content.text),
    [`fixture.txt\n${change.changes[0].diff}`],
  );
  const projected = projectedTools(f.events, true);
  assert.deepEqual(
    projected.map(({ toolCallId }) => toolCallId),
    [`${turnId}:${command.id}`, `${turnId}:${change.id}`],
  );
  assert.deepEqual(projected[0].content[0], {
    type: "text",
    text: completed.aggregatedOutput,
  });
});

it("replays original tool items without projecting a path outside the workspace", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const items = [
    {
      id: "saved-command",
      type: "commandExecution",
      command: "printf saved",
      status: "failed",
      aggregatedOutput: "saved failure output\n",
      exitCode: 2,
    },
    {
      id: "saved-edit",
      type: "fileChange",
      status: "completed",
      changes: [
        { path: "new.txt", kind: { type: "add" }, diff: "added body\n" },
        { path: "gone.txt", kind: { type: "delete" }, diff: "removed body\n" },
      ],
    },
    {
      id: "out-of-scope-edit",
      type: "fileChange",
      status: "completed",
      changes: [
        {
          path: "safe.txt",
          kind: { type: "update", move_path: "../outside.txt" },
          diff: "external contents",
        },
      ],
    },
  ];
  items.push(
    {
      id: "protected-edit",
      type: "fileChange",
      status: "completed",
      changes: [
        {
          path: ".git/config",
          kind: { type: "update" },
          diff: "protected input",
        },
      ],
    },
    {
      id: "symlink-edit",
      type: "fileChange",
      status: "completed",
      changes: [
        {
          path: "outside-link/fixture.txt",
          kind: { type: "add" },
          diff: "outside input",
        },
      ],
    },
  );
  await symlink(historyRoot, join(cwd, "outside-link"), "dir");
  let confirmFirstFrame;
  let releaseFirstFrame;
  const confirmed = new Promise((resolve) => {
    confirmFirstFrame = resolve;
  });
  const drained = new Promise((resolve) => {
    releaseFirstFrame = resolve;
  });
  const f = await fixture(
    (method) =>
      method === "thread/turns/list"
        ? { nextCursor: null, data: [{ id: turnId, items }] }
        : undefined,
    (first) => {
      if (first.params?.event?.item?.id !== "saved-command") return;
      confirmFirstFrame();
      return drained;
    },
  );
  const loading = f.worker.request("session/load", {
    ...openParams,
    sessionId: threadId,
  });
  await confirmed;
  assert.equal(f.events.length, 1);
  releaseFirstFrame();
  await loading;
  assert.deepEqual(
    f.events.filter(({ method }) => method === "_farfold/session/native_event"),
    items.map((item) => ({
      method: "_farfold/session/native_event",
      params: { sessionId: threadId, event: { threadId, turnId, item } },
    })),
  );
  const tools = f.events
    .filter(({ method }) => method === "session/update")
    .map(({ params }) => params.update);
  assert.deepEqual(
    tools.map(({ toolCallId }) => toolCallId),
    items.map(({ id }) => `${turnId}:${id}`),
  );
  assert.deepEqual(tools[0].rawInput, { command: items[0].command });
  assert.deepEqual(
    tools[0].content.map(({ content }) => content.text),
    [items[0].aggregatedOutput, "退出码 2"],
  );
  assert.deepEqual(
    tools[1].content.map(({ content }) => content.text),
    ["new.txt\nadded body\n", "gone.txt\nremoved body\n"],
  );
  assert.equal(tools[2].locations, undefined);
  assert.equal(tools[2].content, undefined);
  assert.equal(tools[3].locations, undefined);
  assert.equal(tools[3].content, undefined);
  assert.deepEqual(tools[4].locations, []);
  assert.deepEqual(tools[4].content, []);
  const projected = projectedTools(f.events, false);
  assert.deepEqual(
    projected.map(({ toolCallId }) => toolCallId),
    tools.map(({ toolCallId }) => toolCallId),
  );
  assert.deepEqual(projected[1].content[0], {
    type: "text",
    text: "new.txt\nadded body\n",
  });
  assert.ok(!methods(f).includes("turn/start"));
});

it("never offers a turn before durable same-thread proof", async () => {
  let finishRead;
  const delayed = new Promise((finish) => {
    finishRead = finish;
  });
  const f = await fixture((method) =>
    method === "thread/read" ? delayed : undefined,
  );
  const opening = f.worker.request("session/new", openParams);
  await f.waitFor("thread/read");
  await assert.rejects(
    f.worker.request("session/prompt", promptParams),
    /verified scope/,
  );
  finishRead({
    thread: {
      ...thread,
      name: "Farfold",
      path: join(profile, `rollout-fixture-${threadId}.jsonl`),
    },
  });
  await assert.rejects(opening, /could not be verified/);
  assert.ok(!methods(f).includes("turn/start"));
});

it("refuses a changed workspace account before starting any provider turn", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const f = await fixture((method, calls) => {
    if (
      method === "accountSession/list" &&
      calls.filter(([name]) => name === method).length === 3
    ) {
      const wrong = structuredClone(account);
      wrong.sessions[0].selectedWorkspaceAccountId = "other-workspace";
      wrong.sessions[0].workspaces = [];
      return wrong;
    }
  });
  await f.worker.request("session/new", openParams);
  await assert.rejects(
    f.worker.request("session/prompt", promptParams),
    /account or workspace/,
  );
  assert.ok(!methods(f).includes("turn/start"));
});

it("refuses merged permissions that would make an unrelated directory writable", async () => {
  const broadened = structuredClone(workConfig);
  broadened.config.permissions.farfold_work.filesystem["/another-folder"] =
    "write";
  const f = await fixture((method) =>
    method === "config/read" ? broadened : undefined,
  );
  await assert.rejects(
    f.worker.request("session/new", openParams),
    /could not be verified/,
  );
  assert.ok(!methods(f).includes("thread/start"));
  assert.ok(!methods(f).includes("turn/start"));
});

it("rechecks for configured MCP processes before sending", async ({ skip }) => {
  skip(!hasRolloutOwner);
  const broadened = structuredClone(workConfig);
  broadened.config.mcp_servers.extra = { enabled: true };
  const f = await fixture((method, calls) => {
    if (
      method === "config/read" &&
      calls.filter(([name]) => name === method).length === 3
    )
      return broadened;
  });
  await f.worker.request("session/new", openParams);
  await assert.rejects(
    f.worker.request("session/prompt", promptParams),
    /could not be verified/,
  );
  assert.ok(!methods(f).includes("turn/start"));
});

it.each([
  { ...onlineAccount, account: { type: "apiKey" } },
  { ...onlineAccount, userId: "other-user" },
  { ...onlineAccount, workspaceRouting: null },
  {
    ...onlineAccount,
    workspaceRouting: {
      ...onlineAccount.workspaceRouting,
      chatgptAccountId: "another-workspace",
    },
  },
  {
    ...onlineAccount,
    workspaceRouting: {
      ...onlineAccount.workspaceRouting,
      backendOrigin: "https://chatgpt.com.example",
    },
  },
])(
  "requires online confirmation before opening a new conversation %#",
  async (unverified) => {
    const f = await fixture((method) =>
      method === "account/read" ? unverified : undefined,
    );
    await assert.rejects(
      f.worker.request("session/new", openParams),
      /未能确认 Codex 官方账号当前可用/,
    );
    assert.deepEqual(methods(f).slice(-2), [
      "accountSession/list",
      "account/read",
    ]);
    assert.ok(!methods(f).includes("thread/start"));
    assert.ok(!methods(f).includes("turn/start"));
  },
);

it("never submits a pending prompt if the same process rejects online routing", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const f = await fixture((method, calls) => {
    if (
      method === "account/read" &&
      calls.filter(([name]) => name === method).length === 2
    ) {
      return Promise.reject(
        new Error(
          "workspace routing unauthorized (401) with internal diagnostics",
        ),
      );
    }
  });
  await f.worker.request("session/new", openParams);
  await assert.rejects(f.worker.request("session/prompt", promptParams), {
    code: -32603,
    message: "未能确认 Codex 官方账号当前可用，请检查网络和登录状态",
  });
  assert.deepEqual(methods(f).slice(-2), [
    "accountSession/list",
    "account/read",
  ]);
  assert.equal(f.calls.filter(([name]) => name === "account/read").length, 2);
  assert.ok(!methods(f).includes("turn/start"));
  assert.equal(f.failed(), 0);
});

it("rejects a different source, a wider root and tool networking", () => {
  assert.equal(matchesSettings(settings, target), true);
  assert.equal(
    matchesSettings({ ...settings, modelProvider: "other" }, target),
    false,
  );
  assert.equal(
    matchesSettings(
      {
        ...settings,
        sandbox: { ...settings.sandbox, writableRoots: ["/other"] },
      },
      target,
    ),
    false,
  );
  assert.equal(
    matchesSettings(
      { ...settings, sandbox: { ...settings.sandbox, networkAccess: true } },
      target,
    ),
    false,
  );
  assert.equal(
    matchesSettings(
      { ...settings, sandbox: { ...settings.sandbox, excludeSlashTmp: false } },
      target,
    ),
    false,
  );
  assert.equal(
    matchesSettings(
      {
        ...settings,
        environments: [{ ...environment, environmentId: "remote" }],
      },
      target,
    ),
    false,
  );
});

it("preserves the selected choices and blocks send after a confirmed source change", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const f = await fixture();
  const opened = await f.worker.request("session/new", openParams);
  const params = {
    sessionId: threadId,
    configId: "model",
    value: target.model,
  };
  assert.deepEqual(
    await f.worker.request("session/set_config_option", params),
    { configOptions: opened.configOptions },
  );
  await assert.rejects(
    f.worker.request("session/set_config_option", {
      ...params,
      value: "another-model",
    }),
    /verified scope/,
  );
  f.worker.notification("thread/settings/updated", {
    threadId,
    threadSettings: { ...settings, modelProvider: "other" },
  });
  await assert.rejects(
    f.worker.request("session/prompt", promptParams),
    /verified scope/,
  );
  assert.ok(!methods(f).includes("turn/start"));
});

it("relays a same-turn file approval once and closes on late permission drift without claiming the request failed", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  let resolveApproval;
  const approval = new Promise((resolve) => {
    resolveApproval = resolve;
  });
  const f = await fixture(undefined, (msg) => {
    if (msg.method === "session/request_permission") resolveApproval(msg);
  });
  await f.worker.request("session/new", openParams);
  const result = f.worker.request("session/prompt", promptParams);
  await f.waitFor("turn/start");
  await setImmediate();
  const itemId = "edit-item";
  const path = join(cwd, "new-file");
  f.worker.notification("item/started", {
    threadId,
    turnId,
    item: {
      id: itemId,
      type: "fileChange",
      status: "inProgress",
      changes: [{ path, kind: { type: "add" } }],
    },
  });
  const params = { threadId, turnId, itemId };
  const decision = f.worker.reverse("item/fileChange/requestApproval", params);
  const request = await approval;
  assert.equal(request.params.sessionId, threadId);
  assert.deepEqual(request.params.toolCall.locations, [{ path }]);
  f.worker.hostResponse({
    id: request.id,
    result: { outcome: { outcome: "selected", optionId: "allow_once" } },
  });
  assert.deepEqual(await decision, { decision: "accept" });
  assert.deepEqual(
    await f.worker.reverse("item/fileChange/requestApproval", params),
    { decision: "decline" },
  );
  f.worker.notification("thread/settings/updated", {
    threadId,
    threadSettings: {
      ...settings,
      sandbox: { ...settings.sandbox, networkAccess: true },
    },
  });
  assert.equal(await result, undefined);
  assert.equal(f.failed(), 1);
});

it("stops the acknowledged turn and waits for its original interruption receipt", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const f = await fixture();
  await f.worker.request("session/new", openParams);
  const result = f.worker.request("session/prompt", promptParams);
  await f.waitFor("turn/start");
  await setImmediate();
  f.worker.hostNotification("session/cancel", {
    sessionId: "other-talk",
  });
  f.worker.hostNotification("session/cancel", { sessionId: threadId });
  f.worker.hostNotification("session/cancel", { sessionId: threadId });
  assert.deepEqual(
    f.calls.filter(([method]) => method === "turn/interrupt"),
    [["turn/interrupt", { threadId, turnId }]],
  );
  f.worker.notification("turn/completed", {
    threadId,
    turn: { id: turnId, status: "interrupted" },
  });
  assert.deepEqual(await result, { stopReason: "cancelled" });
});

it("cold loads the same history without a new turn", async ({ skip }) => {
  skip(!hasRolloutOwner);
  const f = await fixture((method) =>
    method === "thread/turns/list"
      ? {
          nextCursor: null,
          data: [
            {
              id: "old-turn",
              items: [
                { id: "old-reply", type: "agentMessage", text: "Saved answer" },
              ],
            },
          ],
        }
      : undefined,
  );
  await f.worker.request("session/load", {
    ...openParams,
    sessionId: threadId,
  });
  assert.equal(f.events[0].params.sessionId, threadId);
  assert.equal(f.events[0].params.update.content.text, "Saved answer");
  assert.ok(!methods(f).includes("account/read"));
  assert.ok(!methods(f).includes("turn/start"));
});

it("does not declare rejection or retry if native turn start loses its result", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const f = await fixture((method) =>
    method === "turn/start"
      ? Promise.reject(new Error("transport lost"))
      : undefined,
  );
  await f.worker.request("session/new", openParams);
  assert.equal(
    await f.worker.request("session/prompt", promptParams),
    undefined,
  );
  assert.equal(f.failed(), 1);
  assert.equal(
    methods(f).filter((method) => method === "turn/start").length,
    1,
  );
});

const readProfile = "farfold_readonly_work";
const readSettings = {
  ...settings,
  activePermissionProfile: { id: readProfile },
  runtimeWorkspaceRoots: [cwd],
  sandbox: {
    type: "readOnly",
    networkAccess: false,
    access: {
      type: "restricted",
      includePlatformDefaults: true,
      readableRoots: [cwd],
    },
  },
};
function readConfig() {
  const result = structuredClone(workConfig);
  const profile = result.config.permissions.farfold_work;
  result.config.default_permissions = readProfile;
  profile.filesystem[":workspace_roots"] = { ".": "read" };
  profile.filesystem[join(dirname(cwd), "original")] = "deny";
  result.config.permissions = { [readProfile]: profile };
  result.config.web_search = "disabled";
  return result;
}
function readWorker(override = () => undefined) {
  return fixture(
    (method, calls) => {
      const alt = override(method, calls);
      if (alt !== undefined) return alt;
      if (method === "config/read") return readConfig();
      if (method === "thread/start" || method === "thread/resume")
        return { ...readSettings, thread: { ...thread, path: rollout } };
    },
    undefined,
    { ...target, readOnly: true, originalRoot: join(dirname(cwd), "original") },
  );
}

it("holds a read-only work profile from first send through stop and a cold reply on the same thread", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  for (const resumed of [false, true]) {
    const f = await readWorker();
    const opened = await f.worker.request(
      resumed ? "session/load" : "session/new",
      {
        ...openParams,
        ...(resumed ? { sessionId: threadId } : {}),
      },
    );
    assert.equal(
      opened.configOptions.find((o) => o.id === "mode").currentValue,
      "read-only",
    );
    assert.ok(!methods(f).includes("turn/start"));
    const starts = f.calls.filter(
      ([method]) => method === (resumed ? "thread/resume" : "thread/start"),
    );
    assert.equal(starts.length, 1);
    assert.equal(starts[0][1].permissions, readProfile);
    if (resumed) assert.equal(starts[0][1].threadId, threadId);
    const result = f.worker.request("session/prompt", promptParams);
    await f.waitFor("turn/start");
    await setImmediate();
    assert.deepEqual(
      f.calls
        .filter(([method]) => method === "turn/start")
        .map(([, p]) => [
          p.permissions,
          p.threadId,
          p.approvalPolicy,
          p.approvalsReviewer,
          p.runtimeWorkspaceRoots,
        ]),
      [[readProfile, threadId, "on-request", "user", [cwd]]],
    );
    assert.deepEqual(methods(f).slice(-4), [
      "config/read",
      "accountSession/list",
      "account/read",
      "turn/start",
    ]);
    const params = { threadId, turnId, itemId: "attempt" };
    f.worker.notification("item/started", {
      threadId,
      turnId,
      item: {
        id: "attempt",
        type: "fileChange",
        status: "inProgress",
        changes: [
          {
            path: join(cwd, "blocked.txt"),
            kind: { type: "add" },
            diff: "test",
          },
        ],
      },
    });
    for (const kind of ["fileChange", "commandExecution"])
      assert.deepEqual(
        await f.worker.reverse("item/" + kind + "/requestApproval", params),
        { decision: "decline" },
      );
    assert.deepEqual(
      await f.worker.reverse("item/permissions/requestApproval", params),
      { permissions: {}, scope: "turn" },
    );
    assert.equal(
      f.events.some((e) => e.method === "session/request_permission"),
      false,
    );
    if (!resumed)
      f.worker.hostNotification("session/cancel", { sessionId: threadId });
    f.worker.notification("turn/completed", {
      threadId,
      turn: { id: turnId, status: resumed ? "completed" : "interrupted" },
    });
    assert.deepEqual(await result, {
      stopReason: resumed ? "end_turn" : "cancelled",
    });
    assert.equal(
      methods(f).filter((m) => m === "turn/interrupt").length,
      resumed ? 0 : 1,
    );
    assert.equal(f.failed(), 0);
  }
});

it("rejects broader, unverified or mismatched read scope and never promotes a writable profile", () => {
  const selected = { ...target, readOnly: true };
  assert.equal(matchesSettings(readSettings, selected), true);
  assert.equal(matchesSettings(settings, selected), false);
  assert.equal(matchesSettings(readSettings, target), false);
  for (const change of [
    { activePermissionProfile: settings.activePermissionProfile },
    { runtimeWorkspaceRoots: [cwd, profile] },
    { sandbox: settings.sandbox },
    { sandbox: { type: "readOnly", networkAccess: false } },
    { sandbox: { ...readSettings.sandbox, access: { type: "fullAccess" } } },
    {
      sandbox: {
        ...readSettings.sandbox,
        access: { type: "restricted", readableRoots: [cwd, profile] },
      },
    },
    { sandbox: { ...readSettings.sandbox, networkAccess: true } },
    { sandbox: { ...readSettings.sandbox, writableRoots: [cwd] } },
    { approvalsReviewer: "auto_review" },
    { approvalPolicy: "never" },
  ])
    assert.equal(
      matchesSettings({ ...readSettings, ...change }, selected),
      false,
    );
});

it("rechecks both protected directories and denies scope changes before a read-only turn", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  for (const change of [
    (config) => {
      config.permissions[readProfile].filesystem[":workspace_roots"]["."] =
        "write";
    },
    (config) => {
      delete config.permissions[readProfile].filesystem[
        join(dirname(cwd), "original")
      ];
    },
    (config) => {
      config.permissions[readProfile].network.enabled = true;
    },
    (config) => {
      config.web_search = "live";
    },
  ]) {
    let changed = false;
    const f = await readWorker((method) => {
      if (method === "config/read" && changed) {
        const result = readConfig();
        change(result.config);
        return result;
      }
    });
    await f.worker.request("session/new", openParams);
    changed = true;
    await assert.rejects(f.worker.request("session/prompt", promptParams));
    assert.ok(!methods(f).includes("turn/start"));
  }
});

it("carries the read-only launch mode into a separate worker and through the native stdio request", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const { send, next, close } = await stdioFixture(false, true);
  try {
    send(3, "session/prompt", promptParams);
    const reply = await next();
    assert.equal(reply.id, 3);
    assert.equal(reply.result.stopReason, "end_turn");
  } finally {
    close();
  }
});
it("rejects a settings change arriving before the thread open response", async ({
  skip,
}) => {
  skip(!hasRolloutOwner);
  const f = await readWorker((method) => {
    if (method === "thread/start")
      f.worker.notification("thread/settings/updated", {
        threadId,
        threadSettings: settings,
      });
  });
  await assert.rejects(f.worker.request("session/new", openParams));
  assert.ok(!methods(f).includes("turn/start"));
});
