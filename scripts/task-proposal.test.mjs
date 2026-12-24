import { it, expect, afterEach } from "vitest";
import {
  mkdirSync,
  symlinkSync,
  rmSync,
  readFileSync,
  writeFileSync,
  existsSync,
  appendFileSync,
} from "node:fs";
import { join } from "node:path";
import { receiptRoot } from "./receipt-directory.fixture.mjs";
import { hash } from "./task-worker.mjs";
import { transaction } from "./task-followup.mjs";
import { sample } from "./task-host-demo.mjs";

const roots = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
const test = it.runIf(process.platform !== "win32" && !!process.getuid?.());
const options = { timeout: 30000 };

function fixture() {
  const s = sample(receiptRoot(roots));
  const tool = join(s.cwd, ".git", "tools");
  mkdirSync(tool);
  const fixtureFile = (file, body) =>
    writeFileSync(join(tool, file), body, { mode: 0o700 });
  const base = s.config.version,
    preview = "c".repeat(40);
  const dir = join(s.cwd, "src/components");
  mkdirSync(dir, { recursive: true });
  const src = "src/components/AttachmentRecovery.tsx",
    target = "src/components/AttachmentRecovery.test.tsx";
  writeFileSync(join(s.cwd, src), "export const Recovery = 1;");
  writeFileSync(
    join(s.cwd, target),
    'it("opens",()=>expect(true).toBe(true));',
  );
  const page = "src/components/BrowserReadRequest.tsx",
    pageTests = "src/components/BrowserReadRequest.test.tsx";
  writeFileSync(join(s.cwd, page), "export const Page = 1;");
  writeFileSync(
    join(s.cwd, pageTests),
    'it("reads",()=>expect(true).toBe(true));',
  );
  writeFileSync(join(s.cwd, "private.txt"), "EXCLUDED-CONTEXT");
  s.git("add", "src", "private.txt");
  s.git("commit", "-qm", "sample code");
  const head = s.git("rev-parse", "HEAD");
  s.git("checkout", "-q", "--detach", base);
  s.git("remote", "add", "origin", "https://github.com/KPGH-FJ/farfold.git");
  const pr = {
    number: 42,
    isDraft: true,
    headRefOid: head,
    baseRefOid: base,
    baseRefName: "main",
    potentialMergeCommit: {
      oid: preview,
      parents: { nodes: [{ oid: base }, { oid: head }] },
    },
  };
  const payload = {
    data: {
      repository: {
        ref: { target: { oid: base } },
        recent: { nodes: [] },
        pullRequests: { pageInfo: { hasNextPage: false }, nodes: [pr] },
      },
    },
  };
  const refresh = () => fixtureFile("response", JSON.stringify(payload));
  refresh();
  fixtureFile(
    "gh",
    `#!/usr/bin/env node
const fs=require("node:fs");
fs.appendFileSync(__dirname+"/observations","x");
if (fs.existsSync(__dirname+"/network")) {
  console.error(fs.readFileSync(__dirname+"/network","utf8"));
  process.exit(1);
}
process.stdout.write(fs.readFileSync(__dirname+"/response"))`,
  );
  const proposal =
    'it("keeps the unselected attachment after retry",async()=>{open();confirm();expect(threads.send).not.toHaveBeenCalled();expect(threads.continueQueue).not.toHaveBeenCalled();});';
  const pageProposal =
    'it("rejects one request",()=>{const sharing=model();findButton(BrowserReadRequest({sharing}),"取消本次读取").props.onClick();expect(sharing.respond).toHaveBeenCalledWith("request-a", false);expect(sharing.allow).not.toHaveBeenCalled();expect(sharing.stop).not.toHaveBeenCalled();});';
  const reply = (answer) =>
    fixtureFile("response-model", JSON.stringify(answer));
  reply({ test: proposal });
  fixtureFile(
    "codex",
    `#!/usr/bin/env node
const fs=require("node:fs"),assert=require("node:assert/strict");
if(process.argv[2]==="app-server"){
  const changed=fs.existsSync(__dirname+"/switched");
  if (fs.existsSync(__dirname+"/stale")) {
    const r=JSON.parse(fs.readFileSync(__dirname+"/response"));
    r.data.repository.pullRequests.nodes[0].potentialMergeCommit.oid="d".repeat(40);
    fs.writeFileSync(__dirname+"/response",JSON.stringify(r));
  }
  const responses=[null,{}, {account:{type:"chatgpt"}}, {data:[{model:"example",supportedReasoningEfforts:[{reasoningEffort:"high"}]}]}, {accountId:changed?"other":"sample",ordinaryUsageAllowed:true,rateLimits:{primary:{usedPercent:15}}}];
  require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
   const {id}=JSON.parse(line);if(id)console.log(JSON.stringify({id,result:responses[id]}));
  });
}else{
const input=fs.readFileSync(0,"utf8");
for(const option of ["--no-subagents","shell_tool","apps","plugins","computer_use","unified_exec","memories","project_doc_max_bytes=0"])assert.ok(process.argv.includes(option));

assert.ok(!input.includes("EXCLUDED-CONTEXT"));
if(input.includes("P25")){
  assert.ok(input.includes("export const Page") && input.includes("reads") && input.includes("取消本次读取"));
  assert.ok(!input.includes("Recovery") && !input.includes("threads.send"));
}else{
  assert.ok(input.includes("P01") && input.includes("export const Recovery") && input.includes("opens") && input.includes("threads.send"));
  assert.ok(!input.includes("export const Page") && !input.includes("sharing.respond"));
}
assert.ok(process.argv.includes("read-only"));
const out=JSON.parse(fs.readFileSync(__dirname+"/response-model"));
if(out.observation)assert.ok(input.includes(input.includes("P25")?"rejects one request":"unselected attachment after retry"));
fs.appendFileSync(__dirname+"/calls","x");
fs.writeFileSync(process.argv[process.argv.indexOf("-o")+1],JSON.stringify(out));}`,
  );
  // Keep the stand-in ahead of any gh installed beside Node or Git.
  symlinkSync(process.execPath, join(tool, "node"));
  symlinkSync("/usr/bin/git", join(tool, "git"));
  Object.assign(s.config.tools, {
    node: join(tool, "node"),
    git: join(tool, "git"),
    gh: join(tool, "gh"),
    codex: join(tool, "codex"),
  });
  const job = {
    action: "regression",
    intent: "retry-case",
    input: { ...s.job.input, head, platform: "source" },
    pr: 42,
    preview,
    sourceBlob: s.git("rev-parse", head + ":" + src),
    testBlob: s.git("rev-parse", head + ":" + target),
  };
  Object.assign(s.config, {
    mode: "main",
    model: {
      name: "example",
      account: hash("sample"),
      effort: "high",
      calls: 1,
      approval: "bounded",
    },
    limit: 2,
    jobs: [job],
  });
  const calls = () =>
    existsSync(join(tool, "calls"))
      ? readFileSync(join(tool, "calls"), "utf8").length
      : 0;
  const pageJob = {
    ...job,
    intent: "deny-read",
    input: { ...job.input, goal: "P25" },
    sourceBlob: s.git("rev-parse", head + ":" + page),
    testBlob: s.git("rev-parse", head + ":" + pageTests),
  };
  const observations = () =>
    readFileSync(join(tool, "observations"), "utf8").length;
  return {
    s,
    job,
    calls,
    pr,
    refresh,
    reply,
    proposal,
    pageJob,
    pageProposal,
    tool,
    observations,
  };
}
test("rejects a gh shadowed by the first tool directory", options, () => {
  const { s, calls } = fixture();
  const other = join(s.cwd, ".git", "other");
  mkdirSync(other);
  const gh = join(other, "gh");
  writeFileSync(gh, "#!/bin/sh\nexit 1\n", { mode: 0o700 });
  const tools = { ...s.config.tools, gh };
  expect(s.run("configure", { ...s.config, tools }, true).reason).toBe(
    "tool-gh",
  );
  expect(calls()).toBe(0);
});
test(
  "hands off an inert test proposal to a separate read-only invocation, with no checkout edits",
  options,
  () => {
    const { s, job, calls, reply, proposal } = fixture();
    s.setup();
    expect(s.run("tick --dry-run").reason).toBe("ready");
    expect(calls()).toBe(0);
    expect(s.run("tick").result).toBe("proposal-recorded");
    const j = s.read().jobs[0],
      result = j.host.result;
    expect(
      JSON.parse(readFileSync(join(s.cwd, ".git", result.evidence))).answer
        .test,
    ).toBe(proposal);
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(calls()).toBe(1);
    s.run("disable");
    s.run("retire");
    const next = {
      ...job,
      action: "readback",
      intent: "retry-readback",
      prior: j.host.history[0].id,
      receipt: result.receiptSha256,
      input: { ...job.input, due: new Date(Date.now() - 5).toISOString() },
    };
    s.config.jobs = [next];
    s.config.grant = "review";
    s.run("configure", {
      ...s.config,
      model: { ...s.config.model, account: hash("changed") },
    });
    expect(s.run("enable", {}, true).reason).toBe("unverified-prior");
    expect(calls()).toBe(1);
    s.run("retire");
    reply({
      observation:
        "The check guards against an accidental send following a retry.",
      quote: "expect(threads.send).not.toHaveBeenCalled()",
      decision: "needs-work",
    });
    s.setup();
    expect(s.run("tick").result).toBe("revision-requested");
    expect(calls()).toBe(2);
    expect(s.git("status", "--porcelain")).toBe("");
    expect(s.run("tick").reason).toBe("no-ready-work");
  },
);
test(
  "refuses wrong objects, missing delegation, other goals, unverifiable handoff and stale preview before model use",
  options,
  () => {
    const { s, job, calls, pr, refresh } = fixture();
    for (const change of [
      { model: null },
      { mode: "isolated" },
      { limit: 3 },
      { maxSeconds: 901 },
      { model: { ...s.config.model, calls: 2 } },
      { jobs: [{ ...job, source: "../private.txt" }] },
      { jobs: [{ ...job, command: "unexpected" }] },
      { jobs: [{ ...job, action: "execute" }] },
      { jobs: [{ ...job, prompt: "unexpected" }] },
      { jobs: [{ ...job, input: { ...job.input, goal: "P25" } }] },
      {
        jobs: [
          {
            ...job,
            input: {
              ...job.input,
              head: s.git("rev-parse", job.input.head + "^{tree}"),
            },
          },
        ],
      },
      { jobs: [{ ...job, testBlob: job.sourceBlob }] },
      { jobs: [{ ...job, pr: 215 }] },
      { jobs: [{ ...job, input: { ...job.input, goal: "P02" } }] },
      {
        jobs: [
          {
            ...job,
            action: "readback",
            prior: "../untrusted",
            receipt: "a".repeat(64),
          },
        ],
      },
    ]) {
      expect(
        s.run("configure", { ...s.config, ...change }, true).reason,
      ).toBeTruthy();
    }
    s.setup();
    pr.potentialMergeCommit.oid = "d".repeat(40);
    refresh();
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(calls()).toBe(0);
    expect(s.read().jobs[0].state).toBe("superseded");
  },
);
test(
  "refuses a completion claim without a test and freezes it without a resend",
  options,
  () => {
    const { s, calls, reply } = fixture();
    reply({ test: "已完成" });
    s.setup();
    expect(s.run("tick").state).toBe("unverified");
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(calls()).toBe(1);
  },
);
test(
  "binds a readback to the actual completed operation, not an arbitrary file",
  options,
  () => {
    const { s, job, calls } = fixture();
    s.setup();
    s.run("tick");
    const j = s.read().jobs[0];
    s.run("disable");
    s.run("retire");
    const prev = j.host.result;
    const next = {
      ...job,
      action: "readback",
      intent: "next",
      prior: j.host.history[0].id,
      receipt: prev.receiptSha256,
      input: { ...job.input, due: new Date(Date.now() - 5).toISOString() },
    };
    s.config.jobs = [next];
    s.config.grant = "next";
    s.setup();
    appendFileSync(join(s.cwd, ".git", prev.evidence), " ");
    s.run("tick");
    expect(calls()).toBe(1);
    expect(s.run("status").results).toBe(1);
  },
);

test(
  "a changed account cannot use the grant; the owner can recover a proven non-start once",
  options,
  () => {
    const { s, calls, job } = fixture();
    const switchPath = join(s.cwd, ".git/tools/switched");
    s.setup();
    writeFileSync(switchPath, "changed");
    expect(s.run("tick").state).toBe("unverified");
    expect(calls()).toBe(0);
    expect(s.run("status")).toMatchObject({
      claims: 1,
      actions: 0,
      modelIntents: 0,
    });
    s.run("pause");
    const { id, revision, owner, host } = s.read().jobs[0],
      attemptId = host.history[0].id;
    const request = {
      id,
      owner,
      revision,
      attemptId,
      outcome: "not-started",
      authorized: true,
    };
    const proof = JSON.stringify({ ...request, head: job.input.head });
    writeFileSync(
      join(s.privateDir, "task-host", "review-" + attemptId + ".json"),
      proof,
      { mode: 0o600 },
    );
    rmSync(switchPath);
    expect(
      s.run("recover", { ...request, receiptSha256: hash(proof) }).state,
    ).toBe("ready");
    expect(s.run("resume").state).toBe("done");
    expect(calls()).toBe(1);
    expect(s.run("status")).toMatchObject({
      claims: 2,
      actions: 1,
      modelIntents: 1,
    });
  },
);

test(
  "selects another reviewed module by grant only and checks its own draft and readback",
  options,
  () => {
    const { s, pageJob, pageProposal, reply, calls } = fixture();
    s.config.jobs = [pageJob];
    reply({ test: pageProposal });
    s.setup();
    const before = readFileSync(s.cursor);
    expect(s.run("tick --dry-run").reason).toBe("ready");
    expect(readFileSync(s.cursor)).toEqual(before);
    expect(calls()).toBe(0);
    expect(s.run("tick").result).toBe("proposal-recorded");
    const [{ host }] = s.read().jobs;
    s.run("disable");
    s.run("retire");
    s.config.grant = "review-page";
    s.config.jobs = [
      {
        ...pageJob,
        action: "readback",
        intent: "review-denial",
        prior: host.history[0].id,
        receipt: host.result.receiptSha256,
        input: { ...pageJob.input, due: new Date().toISOString() },
      },
    ];
    reply({
      decision: "consistent",
      observation: "The decline applies to one request only.",
      quote: "expect(sharing.stop).not.toHaveBeenCalled()",
    });
    s.setup();
    expect(s.run("tick").result).toBe("readback-recorded");
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(calls()).toBe(2);
    expect(s.git("status", "--porcelain")).toBe("");
  },
);

test(
  "refuses an attachment proposal for a page grant and never dispatches it twice",
  options,
  () => {
    const { s, pageJob, calls } = fixture();
    s.config.jobs = [pageJob];
    s.setup();
    expect(s.run("tick").state).toBe("unverified");
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(calls()).toBe(1);
  },
);

test(
  "rechecks the candidate after account inspection before any model intent",
  options,
  () => {
    const { s, calls, tool } = fixture();
    s.setup();
    writeFileSync(join(tool, "stale"), "1");
    expect(s.run("tick").state).toBe("unverified");
    expect(s.run("status")).toMatchObject({ actions: 0, modelIntents: 0 });
    expect(calls()).toBe(0);
  },
);

test("an authorization failure never schedules a blind retry", options, () => {
  const { s, calls, observations, tool } = fixture();
  s.setup();
  writeFileSync(join(tool, "network"), "gh: Bad credentials (HTTP 401)");
  const before = observations();
  expect(s.run("tick").reason).toBe("network-or-gh-auth");
  rmSync(join(tool, "network"));
  expect(s.run("tick").reason).toBe("review-environment");
  expect(observations()).toBe(before + 1);
  expect(s.run("status").nextCheck).toBe(null);
  expect(calls()).toBe(0);
});

const offline =
  'Post "https://api.github.com/graphql": dial tcp 192.0.2.1:443: connect: network is unreachable';
test(
  "only confirmed offline conditions allow bounded read-only observations",
  options,
  async () => {
    const { s, calls, observations, tool } = fixture();
    s.setup();
    writeFileSync(join(tool, "network"), offline);
    const before = observations();
    for (let i = 1; i <= 3; i++) {
      expect(s.run("tick").reason).toBe("network-offline");
      expect(s.read().host.checkFailures).toBe(i);
      expect(observations()).toBe(before + i);
      if (i < 3) {
        expect(s.run("tick").reason).toBe("backoff");
        await transaction(join(s.cwd, ".git"), "write", (state) => {
          state.host.retryAfter = new Date(0).toISOString();
        });
      }
    }
    expect(s.run("tick").reason).toBe("review-environment");
    expect(observations()).toBe(before + 3);
    expect(calls()).toBe(0);
    expect(s.run("status")).toMatchObject({
      nextCheck: null,
      claims: 0,
      actions: 0,
    });
  },
);

test(
  "a restored connection only observes until the next ordinary decision",
  options,
  async () => {
    const { s, tool, calls } = fixture();
    s.setup();
    writeFileSync(join(tool, "network"), offline);
    expect(s.run("tick").reason).toBe("network-offline");
    rmSync(join(tool, "network"));
    await transaction(join(s.cwd, ".git"), "write", (state) => {
      state.host.retryAfter = new Date(0).toISOString();
    });
    expect(s.run("tick").reason).toBe("network-restored");
    expect(s.run("status")).toMatchObject({
      claims: 0,
      actions: 0,
      modelIntents: 0,
    });
    expect(calls()).toBe(0);
    expect(s.run("tick").result).toBe("proposal-recorded");
    expect(calls()).toBe(1);
  },
);

test("a transport retry cannot cross the grant deadline", options, () => {
  const { s, tool, observations, calls } = fixture();
  s.config.until = new Date(Date.now() + 60000).toISOString();
  s.setup();
  writeFileSync(join(tool, "network"), offline);
  const first = observations();
  expect(s.run("tick").reason).toBe("network-offline");
  expect(s.run("status").nextCheck).toBe(null);
  expect(s.run("tick").reason).toBe("backoff");
  expect(observations()).toBe(first + 1);
  expect(calls()).toBe(0);
});
