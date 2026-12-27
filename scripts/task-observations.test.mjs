import { afterEach, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  receiptRoot,
  privateReceiptOptions,
} from "./receipt-directory.fixture.mjs";
import { check, identity, register, transition } from "./task-events.mjs";
import * as events from "./task-events.mjs";
import * as intake from "./task-intake.mjs";
import { command, transaction } from "./task-followup.mjs";
import { sample } from "./task-host-demo.mjs";

const roots = [];
const create = () => receiptRoot(roots, { privateRun: true });
const owner = "lead";
const now = "2026-12-24T00:00:00.000Z";
const a = "a".repeat(40),
  b = "b".repeat(40),
  c = "c".repeat(40);
const head = "d".repeat(40);
const repo = { full_name: "KPGH-FJ/farfold" };
const candidate = { goal: "P01", platform: "dual", head, pr: 42 };
const main = { ...candidate, kind: "main", merge: b, run: 123, attempt: 2 };
const pr = {
  number: 42,
  head: { sha: head },
  base: { repo, ref: "main" },
  state: "closed",
  merged: true,
  merged_at: now,
  merge_commit_sha: b,
};
const remote = { main: c, prs: [], checkedAt: now };
const run = {
  id: 123,
  run_attempt: 2,
  head_sha: b,
  head_branch: "main",
  repository: repo,
  path: ".github/workflows/delivery.yml",
  event: "push",
  status: "completed",
  conclusion: "success",
};
const read = (pull, attempt) => (path) => {
  if (path === "pulls/42") return pull;
  if (path === "actions/runs/123/attempts/2") return attempt;
  throw Error("unexpected request");
};
afterEach(() => {
  vi.restoreAllMocks();
  for (const path of roots.splice(0))
    rmSync(path, { recursive: true, force: true });
});

it(
  "releases a killed writer's OS lock without touching a business claim or legacy ownership",
  privateReceiptOptions,
  async () => {
    const root = create();
    const folder = join(root, "output/private/task-followup");
    const busy = join(folder, "busy");
    await command(root, "init");
    const input = {
      kind: "deadline",
      goal: "P01",
      platform: "mac",
      head,
      due: "2026-01-01T00:00:00.000Z",
    };
    const { id } = await command(root, "watch", { owner, input });
    const { claim } = await command(root, "claim", { id, owner });
    const path = join(folder, "cursor.json");
    const prior = readFileSync(path);
    const exit = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
    import {transaction} from "./scripts/task-followup.mjs";
    await transaction(process.argv[1],"write",s=>{
      s.jobs.length=0;
      process.exit(91);
    })`,
        root,
      ],
      { encoding: "utf8", timeout: 20000 },
    );
    expect(exit.status, exit.stderr).toBe(91);
    expect(existsSync(busy)).toBe(true);
    expect((await command(root, "show")).pending[0].state).toBe("claimed");
    expect(readFileSync(path)).toEqual(prior);
    await transaction(root, "write", async () => {
      await expect(
        command(root, "done", { id, owner, claim }),
      ).rejects.toMatchObject({ code: "EEXIST" });
      expect(existsSync(busy)).toBe(true);
    });
    expect(readFileSync(path)).toEqual(prior);
    expect((await command(root, "done", { id, owner, claim })).state).toBe(
      "done",
    );
    expect(existsSync(busy)).toBe(false);
    mkdirSync(busy, { mode: 0o700 });
    await expect(command(root, "pause")).rejects.toThrow();
    expect(existsSync(busy)).toBe(true);
    expect((await command(root, "show")).enabled).toBe(true);
  },
);

it(
  "records the merged attempt after registration exactly once when current main is C",
  privateReceiptOptions,
  async () => {
    const root = create();
    const file = join(root, "output/private/task-followup/cursor.json");
    await command(root, "init");
    const live = vi.spyOn(intake, "readRemote").mockImplementation(() => {
      const state = JSON.parse(readFileSync(file));
      expect(state.jobs[0].input).toEqual(main);
      expect(existsSync(join(file, "../busy"))).toBe(false);
      return remote;
    });
    const calls = vi.fn(read(pr, run));
    const actual = check;
    // Save the original implementation before wrapping the real probe.
    vi.spyOn(events, "check").mockImplementation((input, remote, now) =>
      actual(input, remote, now, calls),
    );
    const watch = (goal) =>
      command(root, "watch", { owner, input: { ...main, goal } }, true);
    const result = await watch("P01");
    expect(result).toMatchObject({
      state: "done",
      result: "success",
      pending: [],
    });
    expect(live).toHaveBeenCalled();
    expect(result.claim).toBeUndefined();
    expect((await watch("P01")).id).toBe(result.id);
    expect((await watch("P02")).targets).toHaveLength(2);
    expect(calls.mock.calls.map(([path]) => path)).toEqual([
      "pulls/42",
      "actions/runs/123/attempts/2",
    ]);
    const saved = await command(root, "show");
    expect(saved.observations).toMatchObject([
      { observationOnly: true, input: main, result: "success" },
    ]);
    await expect(
      command(root, "claim", { id: result.id, owner }, true),
    ).rejects.toThrow();
    expect(saved.registered).toBe(1);
  },
);

it("keeps wrong or missing original run evidence unverified, never using a later push", () => {
  expect(check(main, remote, now, read(pr, run))).toBe("success");
  for (const change of [
    { head_sha: c },
    { head_branch: "other" },
    { id: 124 },
    { run_attempt: 1 },
    { event: "pull_request" },
    { path: ".github/workflows/other.yml" },
    { repository: { full_name: "wrong" } },
  ])
    expect(check(main, remote, now, read(pr, { ...run, ...change }))).toBe(
      "unknown",
    );
  for (const change of [
    { merge_commit_sha: c },
    { merged: false },
    { head: { sha: c } },
    { number: 41 },
  ])
    expect(check(main, remote, now, read({ ...pr, ...change }, run))).toBe(
      "unknown",
    );
  expect(
    check(main, remote, now, () => {
      throw Error();
    }),
  ).toBe("offline");
  expect(
    check(main, remote, now, read(pr, { ...run, status: "in_progress" })),
  ).toBe("pending");
  const job = register([], main, owner, now);
  expect(() =>
    transition(
      { ...job, state: "ready", result: "success" },
      "claim",
      owner,
      now,
    ),
  ).toThrow();
});

it("requires the current owner review and never treats an approval as merge authority", () => {
  const approval = { ...candidate, kind: "approval", base: a, preview: b };
  const open = {
    main: a,
    prs: [{ ...approval, number: 42, draft: false, targetsMain: true }],
  };
  const approved = {
    id: 1,
    user: { login: "KPGH-FJ", type: "User" },
    state: "APPROVED",
    commit_id: head,
    submitted_at: now,
  };
  const runCheck = (reviews) =>
    check(approval, open, now, (path) => {
      expect(path).toBe("pulls/42/reviews?per_page=100");
      return reviews;
    });
  expect(runCheck([approved])).toBe("approved");
  expect(runCheck([{ ...approved, user: { login: "other" } }])).toBe("pending");
  expect(runCheck([{ ...approved, commit_id: b }])).toBe("pending");
  expect(runCheck([approved, { ...approved, state: "DISMISSED" }])).toBe(
    "pending",
  );
  expect(
    runCheck([approved, { ...approved, state: "CHANGES_REQUESTED" }]),
  ).toBe("changes-requested");
  expect(runCheck(Array(100).fill(approved))).toBe("unknown");
  expect(check(approval, remote, now, () => [approved])).toBe("stale");
  expect(check(approval, { main: a, prs: [] }, now, () => [approved])).toBe(
    "unknown",
  );
});

it("observes the requested Windows workflow attempt and scope without dispatch or download", () => {
  const input = {
    ...candidate,
    kind: "windows",
    platform: "windows",
    run: 123,
    attempt: 2,
    workflowId: 15,
    scope: "Full",
  };
  const attempt = {
    ...run,
    head_sha: head,
    workflow_id: 15,
    path: ".github/workflows/windows.yml",
    event: "workflow_dispatch",
    actor: { login: "flynvn" },
    inputs: { scope: "Full" },
  };
  const one = (name, conclusion = "success") => ({ name, conclusion });
  const rows = ["frontend", "rust", "verify", "installer"].map((name) => ({
    name,
    run_id: 123,
    run_attempt: 2,
    head_sha: head,
    status: "completed",
    conclusion: "success",
    ...(name === "installer"
      ? {
          steps: [
            one("Build unsigned per-user installer"),
            one(
              "Build and bind the explicit installation lifecycle candidate",
              "skipped",
            ),
            one("Keep unsigned build artifact"),
            one(
              "Verify per-user installation and uninstall data retention without App launch",
              "skipped",
            ),
            one("Keep explicit installation lifecycle receipts", "skipped"),
          ],
        }
      : {}),
  }));
  const inspect = (input, change = {}, jobs = rows) =>
    check(input, remote, now, (path) => {
      if (path === "actions/runs/123/attempts/2/jobs?per_page=100")
        return { jobs, total_count: 4 };
      return read(pr, { ...attempt, ...change })(path);
    });
  expect(inspect(input)).toBe("success");
  for (const change of [
    { event: "push" },
    { workflow_id: 12 },
    { head_sha: b },
    { run_attempt: 3 },
    { actor: { login: "other" } },
    { inputs: { scope: "InstallLifecycle" } },
  ])
    expect(inspect(input, change)).toBe("unknown");
  expect(inspect({ ...input, scope: "InstallLifecycle" })).toBe("unknown");
  expect(inspect(input, {}, rows.slice(1))).toBe("unknown");
  expect(() => identity({ ...input, platform: "mac" })).toThrow();
});

// Keep the synthetic gh ahead of any GitHub CLI installed beside Git or
// Node. The host must still reject a different executable selected by PATH.
function observationTools(s) {
  const bin = join(s.cwd, ".git", "observation-bin");
  mkdirSync(bin, { mode: 0o700 });
  for (const name of ["node", "git"]) {
    const path = join(bin, name);
    symlinkSync(s.config.tools[name], path);
    s.config.tools[name] = path;
  }
  s.config.tools.gh = join(bin, "gh");
  return s.config.tools.gh;
}

it.runIf(process.platform !== "win32" && !!process.getuid?.())(
  "registers a bounded observation-only host grant, reads B once after the registrar exits and never starts a worker",
  { timeout: 30000 },
  () => {
    const s = sample(receiptRoot(roots));
    const gh = observationTools(s);
    const requests = join(s.cwd, "reads");
    s.git("remote", "add", "origin", "https://github.com/KPGH-FJ/farfold.git");
    const replies = {
      graphql: {
        data: {
          repository: {
            ref: { target: { oid: c } },
            recent: { nodes: [] },
            pullRequests: { nodes: [], pageInfo: { hasNextPage: false } },
          },
        },
      },
      "repos/KPGH-FJ/farfold/pulls/42": pr,
      "repos/KPGH-FJ/farfold/actions/runs/123/attempts/2": run,
    };
    writeFileSync(
      gh,
      `#!/usr/bin/env node
      const fs=require("node:fs");
      const replies=${JSON.stringify(replies)};
      const path=process.argv[5];
      if(!replies[path]) process.exit(5);
      fs.appendFileSync("reads",path+"\\n");
      console.log(JSON.stringify(replies[path]));`,
      { mode: 0o700 },
    );
    s.config.mode = "main";
    s.config.jobs = [
      { intent: "read-original", action: "observe", input: main },
    ];
    s.config.jobs.push({
      intent: "second-goal",
      action: "observe",
      input: { ...main, goal: "P02" },
    });
    s.config.limit = 1;
    s.setup();
    expect(existsSync(requests)).toBe(false);
    expect(s.read().jobs[0].state).toBe("waiting");
    expect(s.read().jobs).toHaveLength(1);
    expect(s.read().jobs[0].references).toEqual([
      { goal: "P02", platform: "dual" },
    ]);
    s.run("pause");
    expect(s.run("tick").reason).toBe("paused");
    expect(existsSync(requests)).toBe(false);
    const result = s.run("resume");
    expect(result).toMatchObject({
      reason: "observed",
      observations: [{ verdict: "success", observationOnly: true }],
    });
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(s.run("tick").reason).toBe("no-ready-work");
    const status = s.run("status");
    expect(status).toMatchObject({
      actions: 0,
      claims: 0,
      modelIntents: 0,
      workers: 0,
      results: 1,
      grantObservations: 1,
      jobs: [{ state: "done" }],
      nextCheck: null,
    });
    const { id, operation } = status.jobs[0];
    expect(s.run("recheck", { id, operation, owner }).result.verdict).toBe(
      "success",
    );
    expect(readFileSync(requests, "utf8").trim().split("\n")).toEqual(
      Object.keys(replies),
    );
    expect(s.read().jobs[0].claim).toBeUndefined();
  },
);

const hostTest = it.runIf(process.platform !== "win32" && !!process.getuid?.());
function observationGrant({
  cut,
  trigger = "graphql",
  second = false,
  shared = false,
  page = false,
  first = run,
} = {}) {
  const s = sample(receiptRoot(roots));
  const gh = observationTools(s);
  const log = join(s.cwd, "reads");
  s.git("remote", "add", "origin", "https://github.com/KPGH-FJ/farfold.git");
  const replies = {
    graphql: {
      data: {
        repository: {
          ref: { target: { oid: c } },
          recent: { nodes: [] },
          pullRequests: { nodes: [], pageInfo: { hasNextPage: false } },
        },
      },
    },
    "repos/KPGH-FJ/farfold/pulls/42": pr,
    "repos/KPGH-FJ/farfold/actions/runs/123/attempts/2": first,
    "repos/KPGH-FJ/farfold/pulls/43": { ...pr, number: 43 },
    "repos/KPGH-FJ/farfold/actions/runs/124/attempts/2": { ...run, id: 124 },
  };
  writeFileSync(
    gh,
    `#!/usr/bin/env node
    const fs=require("node:fs");
    const path=process.argv[5], cut=${JSON.stringify(cut)}, response=${JSON.stringify(replies)}[path];
    if(!response) process.exit(5);
    if(fs.existsSync(".git/output/private/task-followup/busy")) process.exit(10);
    const first=!fs.existsSync("reads");
    fs.appendFileSync("reads",path+"\\n");
    if (first && ${page}) response.data.repository.pullRequests.pageInfo={hasNextPage:true,endCursor:"next"};
    if(path===${JSON.stringify(trigger)}) {
      const config=".git/output/private/task-host/config.json";
      const file=".git/output/private/task-followup/cursor.json";
      if(cut==="pause" || cut==="generation"){
        const state=JSON.parse(fs.readFileSync(file));
        state.host.generation="operator-intervened";
        state.host.paused=cut==="pause";
        fs.writeFileSync(file,JSON.stringify(state));
      }
      if(cut==="grant-changed") fs.appendFileSync(config," ");
    }
    console.log(JSON.stringify(response));`,
    { mode: 0o700 },
  );
  s.config.mode = "main";
  s.config.jobs = [{ intent: "read-original", action: "observe", input: main }];
  if (shared)
    s.config.jobs.push({
      intent: "shared",
      action: "observe",
      input: { ...main, goal: "P02" },
    });
  if (second)
    s.config.jobs.push({
      intent: "another",
      action: "observe",
      input: { ...main, goal: "P02", pr: 43, run: 124 },
    });
  s.config.limit = 1;
  s.setup();
  return {
    ...s,
    reads: () =>
      existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [],
  };
}

// Only the synthetic tick sees this clock. Expire the unchanged grant
// at the first recorded read, independent of setup and scheduler latency.
function expiryTick(s, beforeRead = false) {
  const hook = `
    import { existsSync } from "node:fs";
    const now = Date.now;
    Date.now = () => ${beforeRead} || existsSync("reads")
      ? ${Date.parse(s.config.until)}
      : now();`;
  const child = spawnSync(
    process.execPath,
    [
      "--import",
      "data:text/javascript," + encodeURIComponent(hook),
      "scripts/task-host.mjs",
      "tick",
    ],
    {
      cwd: s.cwd,
      env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin" },
      timeout: 20000,
      encoding: "utf8",
    },
  );
  expect(child.status, child.stderr).toBe(0);
  return JSON.parse(child.stdout);
}

hostTest(
  "does not read at all when the grant expired before the first request",
  { timeout: 20000 },
  () => {
    const s = observationGrant();
    expect(expiryTick(s, true).reason).toBe("expired");
    expect(s.reads()).toEqual([]);
    expect(s.read().jobs[0].state).toBe("waiting");
    expect(s.read().jobs[0].host.result).toBeUndefined();
  },
);

const firstRequests = [
  "graphql",
  "repos/KPGH-FJ/farfold/pulls/42",
  "repos/KPGH-FJ/farfold/actions/runs/123/attempts/2",
];
hostTest(
  "uses the one remaining observation for a single registered run before querying any further event",
  { timeout: 20000 },
  () => {
    const s = observationGrant({ second: true });
    expect(s.run("tick").reason).toBe("observed");
    expect(s.reads()).toEqual(firstRequests);
    expect(s.read().jobs.map((j) => j.state)).toEqual(["done", "waiting"]);
    expect(s.run("tick").reason).toBe("budget");
    expect(s.reads()).toEqual(firstRequests);
  },
);
for (const [cut, trigger, reason, page] of [
  ["pause", "graphql", "paused", true],
  ["generation", firstRequests[1], "state-changed"],
  ["grant-changed", firstRequests[1], "grant-changed"],
  ["expired", "graphql", "expired"],
])
  hostTest(
    "stops before any further request on " + cut,
    { timeout: 20000 },
    () => {
      const s = observationGrant({ cut, trigger, page });
      let result;
      try {
        result = cut === "expired" ? expiryTick(s) : s.run("tick");
      } finally {
        expect(s.reads()).toEqual(
          firstRequests.slice(0, firstRequests.indexOf(trigger) + 1),
        );
      }
      expect(result.reason).toBe(reason);
      expect(s.read().jobs[0].state).toBe("waiting");
      expect(s.read().jobs[0].host.result).toBeUndefined();
    },
  );

function withdrawal(s) {
  const { id, owner, input, host } = s.read().jobs[0];
  s.run("pause");
  expect(s.run("disable").withdrawn).toEqual([id]);
  const { retired } = s.run("retire");
  return {
    id,
    owner,
    input,
    operation: host.op,
    retired,
    authorized: true,
    to: "foreground",
  };
}
hostTest(
  "reclaims only a withdrawn, unobserved grant with explicit authorization and archived source",
  { timeout: 30000 },
  () => {
    const s = observationGrant();
    const transfer = withdrawal(s);
    const before = readFileSync(s.cursor);
    for (const change of [
      { authorized: false },
      { id: "x" },
      { owner: "other" },
      { operation: "x" },
      { retired: "a".repeat(64) },
      { input: { ...main, attempt: 1 } },
    ]) {
      s.run("handoff", { ...transfer, ...change }, true);
      expect(readFileSync(s.cursor)).toEqual(before);
    }
    expect(s.run("handoff", transfer)).toMatchObject({
      id: transfer.id,
      to: "foreground",
      state: "waiting",
    });
    expect(s.reads()).toEqual([]);
    const saved = s.read().jobs;
    expect(saved).toHaveLength(1);
    expect(saved[0].host).toBeUndefined();
    expect(saved[0].transfers).toHaveLength(1);
    expect(s.follow("watch", { input: main, owner }).id).toBe(transfer.id);
    s.run("handoff", transfer, true);
  },
);

hostTest(
  "resumes the original observation under a renewed matching grant only after separate handoff and enable",
  { timeout: 30000 },
  () => {
    const s = observationGrant();
    const transfer = withdrawal(s);
    s.config.grant = "renewal";
    s.run("configure", s.config);
    expect(s.run("enable", {}, true).reason).toBe("review-original");
    const data = { ...transfer, to: "host", grant: s.config.grant };
    s.run("handoff", { ...data, grant: "other" }, true);
    expect(s.run("handoff", data)).toMatchObject({
      to: "host",
      id: transfer.id,
    });
    expect(s.read().host.active).toBe(false);
    expect(s.reads()).toEqual([]);
    s.run("enable");
    expect(s.run("tick").reason).toBe("observed");
    expect(s.reads()).toEqual(firstRequests);
    const saved = s.read().jobs;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      id: transfer.id,
      state: "done",
      input: main,
    });
    expect(saved[0].transfers).toHaveLength(1);
  },
);

hostTest(
  "preserves both paused recheck gaps and backfills each once after proof loss",
  { timeout: 20000 },
  () => {
    const s = sample(receiptRoot(roots));
    s.setup();
    expect(s.run("tick").state).toBe("done");
    const j = s.read().jobs[0];
    const request = { id: j.id, operation: j.host.op, owner: j.owner };
    s.follow("pause");
    expect(s.run("recheck", request).reason).toBe("read-original");
    writeFileSync(join(s.cwd, ".git", j.host.result.evidence), "{}");
    expect(s.run("recheck", request).reason).toBe("owner-review");
    s.run("recheck", request);
    const missed = s.read().jobs[0].host.measurements;
    expect(missed.map((m) => m.kind)).toEqual(["retry-blocked", "recovery"]);
    expect(missed.every((m) => m.status === "unrecorded")).toBe(true);
    expect(s.follow("resume").measurements.map((m) => m.status)).toEqual([
      "recorded",
      "recorded",
    ]);
    expect(s.follow("resume").measurements).toEqual([]);
    expect(s.follow("show").issues.map((x) => x.kind)).toEqual([
      "retry-blocked",
      "recovery",
    ]);
    expect(s.run("status").actions).toBe(1);
  },
);

hostTest(
  "spends no further allowance after a pending read and checks an independent turn on the next wake",
  { timeout: 20000 },
  () => {
    const s = observationGrant({
      second: true,
      first: { ...run, status: "in_progress" },
    });
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(s.reads()).toEqual(firstRequests);
    expect(s.run("tick").reason).toBe("observed");
    expect(s.read().jobs.map((j) => j.state)).toEqual(["waiting", "done"]);
    expect(s.run("tick").reason).toBe("budget");
    expect(s.reads().length).toBe(6);
  },
);
hostTest(
  "refuses an archive mismatch or a source with an unresolved result even after retirement",
  { timeout: 20000 },
  () => {
    const unknown = observationGrant({ first: { ...run, head_sha: c } });
    unknown.run("tick");
    expect(unknown.read().jobs[0].result).toBe("unknown");
    const transfer = withdrawal(unknown);
    expect(unknown.run("handoff", transfer, true).reason).toBe(
      "review-original",
    );
    expect(unknown.follow("show").pending).toEqual([]);
    const normal = observationGrant();
    const next = withdrawal(normal);
    writeFileSync(
      join(normal.privateDir, "task-host", "grant-" + next.retired + ".json"),
      "{}",
    );
    expect(normal.run("handoff", next, true).reason).toBe("archive-changed");
    expect(normal.follow("show").pending).toEqual([]);
  },
);

hostTest(
  "hands back a confirmed pending attempt without forgetting the last read or issuing a request",
  { timeout: 20000 },
  () => {
    const s = observationGrant({
      first: { ...run, status: "in_progress", conclusion: null },
    });
    expect(s.run("tick").reason).toBe("no-ready-work");
    const last = s.read().jobs[0].host.lastObservationAt;
    expect(last).toBeTruthy();
    const input = withdrawal(s);
    expect(s.run("handoff", input)).toMatchObject({
      id: input.id,
      state: "waiting",
    });
    expect(s.reads()).toEqual(firstRequests);
    expect(s.read().jobs).toMatchObject([
      {
        id: input.id,
        input: main,
        state: "waiting",
        transfers: [{ priorHost: { lastObservationAt: last } }],
      },
    ]);
    expect(s.follow("show").pending).toHaveLength(1);
  },
);

for (const goal of ["P01", "P02"])
  hostTest(
    "keeps a retired event withdrawn if a new owner already watches its replacement for " +
      goal,
    { timeout: 20000 },
    () => {
      const s = observationGrant({ shared: goal === "P02" });
      const transfer = withdrawal(s);
      const replacement = { ...main, goal, head: a, merge: c, run: 789 };
      expect(
        s.follow("watch", { owner: "other", input: replacement }).state,
      ).toBe("waiting");
      const before = readFileSync(s.cursor);
      s.run("handoff", transfer, true);
      expect(readFileSync(s.cursor)).toEqual(before);
      expect(s.follow("show").pending).toMatchObject([
        { owner: "other", input: replacement },
      ]);
    },
  );

hostTest(
  "reuses a finished observation for both goals after retirement and runs only the independent event",
  { timeout: 30000 },
  () => {
    const s = observationGrant({ shared: true });
    expect(s.run("tick").reason).toBe("observed");
    const [completed] = s.read().jobs;
    expect(s.reads()).toEqual(firstRequests);
    s.run("pause");
    s.run("disable");
    s.run("retire");
    s.config.grant = "renewed";
    s.config.jobs.reverse();
    s.config.jobs.push({
      intent: "independent",
      action: "observe",
      input: { ...main, goal: "P03", pr: 43, run: 124 },
    });
    s.setup();
    expect(s.reads()).toEqual(firstRequests);
    expect(s.run("status")).toMatchObject({
      grantObservations: 0,
      claims: 0,
      actions: 0,
    });
    expect(s.run("tick").reason).toBe("observed");
    expect(s.read().jobs).toEqual([
      completed,
      expect.objectContaining({ state: "done", input: s.config.jobs[2].input }),
    ]);
    expect(s.reads()).toEqual([
      ...firstRequests,
      "graphql",
      "repos/KPGH-FJ/farfold/pulls/43",
      "repos/KPGH-FJ/farfold/actions/runs/124/attempts/2",
    ]);
    expect(s.run("status")).toMatchObject({
      results: 2,
      grantObservations: 1,
      claims: 0,
      actions: 0,
    });
  },
);

hostTest(
  "rejects mismatched shared observation evidence even when the referenced goal is first",
  { timeout: 20000 },
  () => {
    const s = observationGrant({ shared: true });
    s.run("tick");
    s.run("pause");
    s.run("disable");
    s.run("retire");
    s.config.grant = "renewed";
    s.config.jobs.reverse();
    s.run("configure", s.config);
    const state = s.read();
    state.jobs[0].host.result.event = "f".repeat(64);
    writeFileSync(s.cursor, JSON.stringify(state));
    const before = readFileSync(s.cursor);
    expect(s.run("enable", {}, true).reason).toBe("verify-prior-result");
    expect(readFileSync(s.cursor)).toEqual(before);
    expect(s.reads()).toEqual(firstRequests);
  },
);

hostTest(
  "accepts reversed shared targets on a pending handoff only for the authorized replacement",
  { timeout: 30000 },
  () => {
    const s = observationGrant({
      shared: true,
      first: { ...run, status: "in_progress", conclusion: null },
    });
    expect(s.run("tick").reason).toBe("no-ready-work");
    const transfer = withdrawal(s);
    s.config.grant = "renewed";
    s.config.jobs.reverse();
    s.run("configure", s.config);
    s.run("enable", {}, true);
    s.run("handoff", { ...transfer, to: "host", grant: s.config.grant });
    s.run("enable");
    expect(s.reads()).toEqual(firstRequests);
    expect(s.read().jobs).toMatchObject([
      {
        id: transfer.id,
        state: "waiting",
        references: [{ goal: "P02", platform: "dual" }],
      },
    ]);
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(s.reads()).toEqual([...firstRequests, ...firstRequests]);
  },
);

hostTest(
  "backfills only the late goal of a failed observation after a measurement pause",
  { timeout: 30000 },
  () => {
    const s = observationGrant({
      shared: true,
      first: { ...run, conclusion: "failure" },
    });
    expect(s.run("tick").reason).toBe("observed");
    s.run("pause");
    s.run("disable");
    s.run("retire");
    s.follow("pause");
    s.config.grant = "renewed";
    s.config.jobs.push({
      intent: "late",
      action: "observe",
      input: { ...main, goal: "P04" },
    });
    s.setup();
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(s.read().jobs[0].host.measurements).toMatchObject([
      { taskId: "P01", status: "recorded" },
      { taskId: "P02", status: "recorded" },
      { taskId: "P04", status: "unrecorded", reason: "paused" },
    ]);
    expect(s.follow("resume").measurements).toMatchObject([
      { taskId: "P04", status: "recorded", kind: "engineering" },
    ]);
    expect(s.follow("resume").measurements).toEqual([]);
    expect(s.follow("show").issues.map((x) => x.taskId)).toEqual([
      "P01",
      "P02",
      "P04",
    ]);
    expect(s.reads()).toEqual(firstRequests);
  },
);
