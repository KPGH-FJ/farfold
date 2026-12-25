import { it, expect, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import {
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { receiptRoot } from "./receipt-directory.fixture.mjs";
import { demo, sample } from "./task-host-demo.mjs";
import { candidateState, available } from "./task-host-config.mjs";
import { hash, operation } from "./task-worker.mjs";
import { transition, observe } from "./task-events.mjs";
import { transaction } from "./task-followup.mjs";
const roots = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
const test = it.runIf(process.platform !== "win32" && !!process.getuid?.());
const make = (options) => sample(receiptRoot(roots), options);
const change = (s, fn) => transaction(join(s.cwd, ".git"), "write", fn);
const opts = { timeout: 30000 };

test(
  "registrar exits before two real processes contend, verify the selected source and replay once",
  opts,
  async () => {
    const r = await demo(receiptRoot(roots));
    expect(r.counts).toMatchObject({
      actions: 1,
      models: 0,
      claims: 1,
      results: 1,
    });
    expect(r.wakes.filter((x) => x.result === "agenda-verified")).toHaveLength(
      1,
    );
  },
);

test(
  "unmanaged registration, dry run, paused restart, old CLI and explicit cancellation",
  opts,
  () => {
    const s = make();
    expect(s.run("doctor").reason).toBe("no-configuration");
    s.setup();
    const before = readFileSync(s.cursor);
    expect(s.run("tick --dry-run").reason).toBe("ready");
    const status = s.run("status");
    expect(status.reasons).toContain("no-external-host");
    expect(readFileSync(s.cursor)).toEqual(before);
    const j = s.read().jobs[0];
    expect(s.run("enable", {}, true).reason).toBe("already-managed");
    s.run("pause");
    expect(s.run("tick").reason).toBe("paused");
    expect(s.follow("show").host.paused).toBe(true);
    const cancel = { id: j.id, owner: j.owner, operation: j.host.op };
    expect(
      s.run("cancel", { ...cancel, owner: "other" }, true).reason,
    ).toBeTruthy();
    expect(s.run("cancel", cancel).state).toBe("cancelled");
    expect(s.run("disable").active).toBe(false);
    expect(s.read().schema).toBe(2);
    expect(s.run("status").actions).toBe(0);
  },
);

test(
  "a digest for the other file rejects an otherwise successful worker without dispatching again",
  opts,
  () => {
    const s = make();
    s.job.answer = "0".repeat(64);
    s.setup();
    expect(s.run("tick").state).toBe("unverified");
    expect(s.run("tick").reason).toBe("no-ready-work");
    const record = s.read().jobs[0];
    const a = record.host.history[0];
    expect(a.exit).toBe(0);
    const path = join(s.privateDir, "task-host", a.id, "receipt.json");
    const r = JSON.parse(readFileSync(path));
    r.answer = "已完成";
    writeFileSync(path, JSON.stringify(r));
    s.run("pause");
    expect(
      s.run(
        "recover",
        {
          id: record.id,
          attemptId: a.id,
          owner: "lead",
          revision: record.revision,
          outcome: "completed",
          receiptSha256: hash(JSON.stringify(r)),
        },
        true,
      ).reason,
    ).toBe("receipt-required");
    expect(s.run("status")).toMatchObject({ actions: 1, results: 0 });
  },
);

test(
  "lost write-back verifies original artifact, refuses stale recovery and never repeats",
  opts,
  async () => {
    const s = make();
    s.setup();
    s.run("tick");
    const j = s.read().jobs[0];
    const request = {
      id: j.id,
      attemptId: j.host.history[0].id,
      owner: j.owner,
      revision: j.revision,
      outcome: "completed",
      receiptSha256: j.host.result.receiptSha256,
    };
    await change(s, (state) => {
      const job = state.jobs[0];
      job.state = "claimed";
      delete job.host.result;
      delete job.closedAt;
    });
    expect(s.run("tick").reason).toBe("in-flight");
    s.run("pause");
    expect(s.run("recover", { ...request, revision: 0 }, true).reason).toBe(
      "stale-recovery",
    );
    expect(s.run("recover", request).state).toBe("done");
    expect(s.run("recover", request, true).reason).toBe("stale-recovery");
    expect(s.run("resume").reason).toBe("no-ready-work");
    expect(s.run("status")).toMatchObject({
      claims: 1,
      actions: 1,
      results: 1,
    });
  },
);

async function abandoned(s) {
  const id = "abandoned-attempt";
  await change(s, (state) => {
    const j = state.jobs[0],
      now = new Date().toISOString();
    observe(j, "due", now);
    transition(j, "claim", "lead", now);
    j.host.history.push({
      id,
      revision: j.revision,
      supervisor: 2147483646,
      deadline: now,
    });
  });
  const { id: event, owner, revision } = s.read().jobs[0];
  return { id: event, attemptId: id, owner, revision };
}

function pair() {
  const s = make();
  const compare = (goal, pr, path) => ({
    input: { ...s.job.input, goal },
    intent: "inspect-" + goal,
    action: "compare",
    against: s.config.version,
    paths: [path],
    pr,
  });
  s.config.jobs = [
    compare("P01", 224, "scripts/task-host.mjs"),
    compare("P03", 232, "scripts/task-events.mjs"),
  ];
  return s;
}

// In the fixture's own Git common directory, exit the real tick after it
// commits the claim, either before spawn or after the real worker returns.
// Only this foreground process gets the test import. No timer or lock removal.
function interrupt(s, afterWorker = false) {
  s.setup();
  for (const { id, input, owner } of s.read().jobs)
    if (input.kind === "device") s.follow("available", { id, input, owner });
  const hook = `
    import childProcess from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    const spawn = childProcess.spawn;
    childProcess.spawn = (file, args, options) => {
      if (args[1] !== "work") throw Error("unexpected command");
      if (!${afterWorker}) process.exit(86);
      const worker = spawn(file, args, options);
      worker.once("close", code => process.exit(code === 0 ? 86 : 87));
      return worker;
    };
    syncBuiltinESMExports();`;
  const r = spawnSync(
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
  expect(r.status, r.stderr).toBe(86);
  const [x, y] = s.read().jobs;
  expect(x.input.platform).toBe(y.input.platform);
  expect(x.state).toBe("claimed");
  const [a] = x.host.history;
  expect(a.supervisor).toBe(r.pid);
  expect(!!a.pid).toBe(afterWorker);
  expect(x.host.result).toBeUndefined();
  return x;
}

test(
  "an exited claimant does not block an independent same-platform comparison",
  opts,
  () => {
    const s = pair();
    // Exercise different candidate inputs and a real source delta.
    const yJob = s.config.jobs[1];
    yJob.paths = ["src/second.ts"];
    mkdirSync(join(s.cwd, "src"));
    writeFileSync(join(s.cwd, yJob.paths[0]), "export const value = 1;");
    s.git("add", "src");
    s.git("commit", "-qm", "second comparison base");
    yJob.against = s.git("rev-parse", "HEAD");
    writeFileSync(join(s.cwd, yJob.paths[0]), "export const value = 2;");
    s.git("add", "src");
    s.git("commit", "-qm", "second input");
    yJob.input.head = s.config.version = s.git("rev-parse", "HEAD");
    const x = interrupt(s);
    const before = readFileSync(s.cursor);
    expect(s.run("tick --dry-run").reason).toBe("ready");
    expect(readFileSync(s.cursor)).toEqual(before);
    expect(s.run("tick")).toMatchObject({
      state: "done",
      result: "delta-found",
    });
    expect(s.run("tick").reason).toBe("no-ready-work");
    const [frozen, y] = s.read().jobs;
    expect(frozen.state).toBe("unverified");
    expect(frozen.host.history).toEqual(x.host.history);
    expect(frozen.claim).toBeUndefined();
    expect(y.input.goal).toBe("P03");
    expect(y.state).toBe("done");
    const receipt = JSON.parse(
      readFileSync(join(s.cwd, ".git", y.host.result.evidence)),
    );
    expect(receipt.answer.different).toEqual(yJob.paths);
    expect(s.run("status")).toMatchObject({
      claims: 2,
      actions: 1,
      results: 1,
      modelIntents: 0,
    });
  },
);

test(
  "a stopped worker's existing receipt closes only its original claim",
  opts,
  () => {
    const s = pair();
    const x = interrupt(s, true);
    const path = join(
      s.privateDir,
      "task-host",
      x.host.history[0].id,
      "receipt.json",
    );
    const receipt = readFileSync(path);
    expect(s.run("tick").state).toBe("done");
    const [completed, y] = s.read().jobs;
    expect(completed.state).toBe("done");
    expect(completed.host.result.receiptSha256).toBe(hash(receipt));
    expect(completed.host.history).toEqual(x.host.history);
    expect(y.state).toBe("done");
    expect(s.run("status")).toMatchObject({
      claims: 2,
      actions: 2,
      results: 2,
      modelIntents: 0,
    });
  },
);

test(
  "a delayed receipt cannot replace another comparison or redispatch the original",
  opts,
  () => {
    const s = pair();
    const x = interrupt(s, true);
    const attemptId = x.host.history[0].id;
    const path = join(s.privateDir, "task-host", attemptId, "receipt.json");
    renameSync(path, path + ".late");
    expect(s.run("tick").state).toBe("done");
    const [frozen, y] = s.read().jobs;
    expect(frozen.state).toBe("unverified");
    renameSync(path + ".late", path);
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(s.read().jobs).toEqual([frozen, y]);
    expect(s.run("work", { id: x.id, attemptId }, true).reason).toBe(
      "stale-attempt",
    );
    s.run("pause");
    const request = {
      id: x.id,
      owner: x.owner,
      revision: frozen.revision,
      attemptId,
      outcome: "completed",
      receiptSha256: hash(readFileSync(path)),
    };
    expect(s.run("recover", request).state).toBe("done");
    expect(s.read().jobs[1]).toEqual(y);
    expect(s.run("status")).toMatchObject({
      claims: 2,
      actions: 2,
      results: 2,
      modelIntents: 0,
    });
  },
);

for (const issue of [
  "wrong diff",
  "malformed finish",
  "late finish",
  "start before claim",
]) {
  test(
    "an interrupted comparison cannot close on a receipt with " + issue,
    opts,
    async () => {
      const s = pair(),
        x = interrupt(s, true);
      const path = join(
        s.privateDir,
        "task-host",
        x.host.history[0].id,
        "receipt.json",
      );
      const r = JSON.parse(readFileSync(path));
      if (issue === "wrong diff") r.answer.different = s.config.jobs[0].paths;
      if (issue === "malformed finish") r.finishedAt += "invalid";
      if (issue === "start before claim")
        r.startedAt = new Date(Date.parse(x.claimedAt) - 1).toISOString();
      if (issue === "late finish" || issue === "start before claim")
        await change(s, (state) => {
          const a = state.jobs[0].host.history[0];
          if (issue === "late finish")
            a.deadline = new Date(Date.parse(r.finishedAt) - 1).toISOString();
          else a.startedAt = r.startedAt;
        });
      writeFileSync(path, JSON.stringify(r));
      expect(s.run("tick").state).toBe("done");
      const [frozen, y] = s.read().jobs;
      expect(frozen.state).toBe("unverified");
      expect(frozen.host.result).toBeUndefined();
      expect(y.state).toBe("done");
      expect(s.run("status")).toMatchObject({
        claims: 2,
        actions: 2,
        results: 1,
      });
    },
  );
}
for (const field of ["supervisor", "pid"]) {
  test(
    "a live " + field + " blocks even after the deadline",
    opts,
    async () => {
      const s = pair();
      interrupt(s, true);
      await change(s, (state) => {
        const a = state.jobs[0].host.history[0];
        a[field] = process.pid;
        a.deadline = new Date(0).toISOString();
      });
      const before = s.read().jobs;
      expect(s.run("tick").reason).toBe("in-flight");
      expect(s.read().jobs).toEqual(before);
    },
  );
}

test(
  "overlapping source paths stay frozen even under a different goal",
  opts,
  () => {
    const s = pair();
    s.config.jobs[1].paths = s.config.jobs[0].paths;
    interrupt(s);
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(s.run("status").jobs.map((j) => j.state)).toEqual([
      "unverified",
      "ready",
    ]);
    expect(s.read().jobs[1].host.issue).toBe("owner-review");
  },
);

for (const event of ["desktop", "installation-slot", "unspecified"]) {
  test(
    "a device signal never proves disjoint resources: " + event,
    opts,
    () => {
      const s = pair();
      for (const job of s.config.jobs) {
        const { due, ...input } = job.input;
        job.input = { ...input, kind: "device", event };
      }
      interrupt(s);
      expect(s.run("tick").reason).toBe("no-ready-work");
      expect(s.read().jobs[1].host.issue).toBe("owner-review");
      expect(s.run("status")).toMatchObject({
        claims: 1,
        actions: 0,
        results: 0,
      });
    },
  );
}

test(
  "missing worker identity after an action started never implies exit",
  opts,
  async () => {
    const s = pair();
    interrupt(s, true);
    await change(s, (state) => {
      delete state.jobs[0].host.history[0].pid;
    });
    expect(s.run("tick").reason).toBe("in-flight");
    expect(s.run("status")).toMatchObject({ claims: 1, results: 0 });
  },
);

test(
  "an incomplete legacy claim needs owner review, after which a disjoint comparison can run",
  opts,
  async () => {
    const s = make();
    s.config.jobs.push({
      action: "compare",
      against: s.config.version,
      paths: ["scripts/task-events.mjs"],
      pr: 232,
      intent: "independent",
      input: { ...s.job.input, goal: "P03" },
    });
    s.setup();
    const intent = await abandoned(s);
    expect(s.run("tick").reason).toBe("in-flight");
    s.run("pause");
    expect(s.run("recover", { ...intent, outcome: "unknown" }).state).toBe(
      "unverified",
    );
    expect(s.run("resume").state).toBe("done");
    expect(s.run("status").jobs.map((j) => j.state)).toEqual([
      "unverified",
      "done",
    ]);
  },
);

test(
  "relabeling the original agenda as another platform cannot free the same file",
  opts,
  async () => {
    const s = make();
    s.config.jobs.push({
      ...s.job,
      intent: "same-file",
      input: { ...s.job.input, goal: "P03", platform: "second" },
    });
    s.setup();
    const intent = await abandoned(s);
    s.run("pause");
    expect(s.run("recover", { ...intent, outcome: "unknown" }).state).toBe(
      "unverified",
    );
    expect(s.run("resume").reason).toBe("no-ready-work");
    expect(s.read().jobs[1].host.issue).toBe("owner-review");
  },
);

test(
  "a proved pre-start failure may run once after review and resume, replays are ignored",
  opts,
  async () => {
    const s = make();
    s.setup();
    const intent = await abandoned(s);
    s.run("pause");
    const request = { ...intent, outcome: "not-started", authorized: true };
    expect(s.run("recover", request, true).reason).toBeTruthy();
    const proof = JSON.stringify({ ...request, head: s.job.input.head });
    writeFileSync(
      join(s.privateDir, "task-host", "review-" + intent.attemptId + ".json"),
      proof,
      { mode: 0o600 },
    );
    expect(
      s.run("recover", { ...request, receiptSha256: hash(proof) }).state,
    ).toBe("ready");
    expect(s.run("status").actions).toBe(0);
    expect(s.run("resume").state).toBe("done");
    s.run("tick");
    expect(s.run("status")).toMatchObject({
      claims: 2,
      actions: 1,
      results: 1,
    });
  },
);

test(
  "manual resume clears exhausted preflight backoff after review",
  opts,
  async () => {
    const s = make();
    s.setup();
    await change(s, (state) => {
      state.host.checkFailures = 3;
      state.host.diagnostic = "network-or-gh-auth";
    });
    expect(s.run("tick").reason).toBe("review-environment");
    s.run("pause");
    expect(s.run("resume").result).toBe("agenda-verified");
  },
);

test(
  "rescheduling cannot duplicate a business operation, distinct intent and changed version are checked",
  opts,
  () => {
    const s = make();
    expect(operation(s.job)).toBe(
      operation({
        ...s.job,
        input: { ...s.job.input, due: new Date().toISOString() },
      }),
    );
    expect(operation(s.job)).not.toBe(
      operation({ ...s.job, intent: "requested-again" }),
    );
    s.setup();
    s.run("tick");
    s.run("disable");
    s.run("enable");
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(s.run("status").actions).toBe(1);
    s.git("commit", "--allow-empty", "-qm", "changed");
    expect(s.run("tick", {}, true).reason).toBe("host-version-changed");
  },
);

test(
  "unowned or expired configurations and insufficient space cannot dispatch",
  opts,
  () => {
    const s = make();
    const until = s.config.until;
    s.config.until = new Date(Date.now() - 100).toISOString();
    expect(s.run("configure", s.config, true).reason).toBe("expired");
    s.config.until = until;
    expect(
      s.run(
        "configure",
        { ...s.config, tools: { ...s.config.tools, git: "/nonexistent/git" } },
        true,
      ).reason,
    ).toBe("tool-git");
    s.follow("watch", {
      owner: "legacy",
      input: { ...s.job.input, goal: "P04" },
    });
    s.run("configure", s.config);
    expect(s.run("enable", {}, true).reason).toBe("legacy-owner");
    expect(s.run("status").actions).toBe(0);
  },
);

test(
  "old release authorization expires after activation; no new worker",
  opts,
  async () => {
    const s = make();
    s.config.until = new Date(Date.now() + 1800).toISOString();
    s.setup();
    await new Promise((r) =>
      setTimeout(r, Math.max(0, Date.parse(s.config.until) - Date.now() + 5)),
    );
    expect(s.run("tick").reason).toBe("expired");
    expect(s.run("status").actions).toBe(0);
  },
);

test(
  "compare only named Git objects and preserve a changed source as a separate finding",
  opts,
  () => {
    const s = make();
    mkdirSync(join(s.cwd, "src"));
    writeFileSync(join(s.cwd, "src/a.ts"), "base");
    writeFileSync(join(s.cwd, "src/b.ts"), "unchanged");
    s.git("add", "src");
    s.git("commit", "-qm", "source");
    const against = s.git("rev-parse", "HEAD");
    writeFileSync(join(s.cwd, "src/a.ts"), "changed");
    s.git("add", "src");
    s.git("commit", "-qm", "candidate");
    const head = s.git("rev-parse", "HEAD");
    s.config.version = head;
    s.config.jobs = [
      {
        intent: "compare",
        input: { ...s.job.input, head },
        action: "compare",
        against,
        pr: 224,
        paths: ["src/a.ts", "src/b.ts"],
      },
    ];
    const before = readFileSync(s.cursor);
    expect(s.run("compare", s.config.jobs[0])).toMatchObject({
      readOnly: true,
      verdict: "delta-found",
      different: ["src/a.ts"],
    });
    expect(readFileSync(s.cursor)).toEqual(before);
    s.setup();
    expect(s.run("tick").result).toBe("delta-found");
    const path = s.read().jobs[0].host.result.evidence;
    expect(
      JSON.parse(readFileSync(join(s.cwd, ".git", path))).answer.different,
    ).toEqual(["src/a.ts"]);
  },
);

test(
  "the real retry entry checks receipts, reports across tasks and never repeats work",
  opts,
  () => {
    const s = make();
    s.config.jobs.push({
      ...s.job,
      intent: "read-second",
      input: { ...s.job.input, goal: "P03" },
    });
    s.setup();
    for (let i = 0; i < 2; i++) {
      const result = s.run("tick");
      const j = s.read().jobs[i];
      expect(result.state).toBe("done");
      const request = { id: j.id, operation: j.host.op, owner: j.owner };
      const decision = s.run("recheck", request);
      expect(decision.reason).toBe("read-original");
      expect(decision.notices.filter((n) => n.kind === "repeat").length).toBe(
        i,
      );
      expect(s.run("recheck", request).notices).toHaveLength(0);
    }
    expect(s.follow("show").issues.map((i) => i.kind)).toEqual([
      "retry-blocked",
      "retry-blocked",
    ]);
    const j = s.read().jobs[0];
    writeFileSync(join(s.cwd, ".git", j.host.result.evidence), "{}");
    expect(
      s.run("recheck", { id: j.id, owner: j.owner, operation: j.host.op })
        .reason,
    ).toBe("owner-review");
    expect(s.follow("show").issues.at(-1).kind).toBe("recovery");
    expect(s.run("status")).toMatchObject({
      actions: 2,
      results: 2,
      modelIntents: 0,
    });
  },
);

test(
  "superseded approval, storage pressure and no active model grant block starts",
  opts,
  () => {
    const s = make();
    const config = { ...s.config, minFreeMiB: 1000000 };
    if (available(s.cwd) < config.minFreeMiB)
      expect(s.run("configure", config, true).reason).toBe("low-space");
    expect(
      s.run("configure", { ...config, model: { name: "unspecified" } }, true)
        .reason,
    ).toBeTruthy();
    const stale = { ...s.config, version: "f".repeat(40) };
    expect(s.run("configure", stale, true).reason).toBe("version-changed");
    expect(s.read().jobs).toEqual([]);
  },
);

test(
  "a pre-existing explicit desktop signal is required and no legacy command can consume an owned claim",
  opts,
  () => {
    const s = make();
    const { due, ...rest } = s.job.input;
    s.job.input = { ...rest, kind: "device", event: "user-return" };
    s.setup();
    expect(s.run("tick").reason).toBe("no-ready-work");
    const { id, input, owner } = s.read().jobs[0];
    s.follow("available", { id, input, owner });
    expect(s.run("tick --dry-run").reason).toBe("ready");
    expect(s.run("tick").state).toBe("done");
    expect(s.run("status").actions).toBe(1);
  },
);

test("distinguishes a temporarily absent preview from an actual candidate change", () => {
  const ctx = { mode: "main", version: "a".repeat(40) };
  const job = {
    input: { head: "b".repeat(40), preview: "c".repeat(40) },
    pr: 42,
  };
  const pr = {
    number: 42,
    targetsMain: true,
    head: job.input.head,
    base: ctx.version,
  };
  expect(candidateState(ctx, job, { prs: [] })).toBe("unknown");
  expect(candidateState(ctx, job, { prs: [pr] })).toBe("unknown");
  expect(
    candidateState(ctx, job, { prs: [{ ...pr, preview: "d".repeat(40) }] }),
  ).toBe("stale");
  expect(
    candidateState(ctx, job, { prs: [{ ...pr, preview: job.input.preview }] }),
  ).toBe("current");
});

test(
  "withdraw pending events before rollback and preserve results across an explicit new grant",
  opts,
  () => {
    const s = make();
    s.config.limit = 1;
    s.config.jobs.push({
      ...s.job,
      intent: "later",
      input: {
        ...s.job.input,
        goal: "P02",
        due: new Date(Date.now() + 300000).toISOString(),
      },
    });
    s.setup();
    expect(s.run("tick").state).toBe("done");
    expect(s.run("retire", {}, true).reason).toBe("disable-first");
    const second = s.read().jobs[1].id;
    expect(s.run("disable").withdrawn).toEqual([second]);
    expect(s.read().schema).toBe(2);
    expect(s.follow("show").pending).toEqual([]);
    expect(s.run("retire").retired).toHaveLength(64);
    s.config.grant = "second-grant";
    s.job.intent = "explicit-second-request";
    s.job.input.due = new Date().toISOString();
    s.config.jobs = [s.job];
    s.setup();
    expect(s.run("tick").state).toBe("done");
    expect(s.run("status")).toMatchObject({
      actions: 2,
      results: 2,
      grantClaims: 1,
    });
  },
);

test(
  "uses an explicit read-only CLI contract once, checks independent output and stops at the grant limit",
  opts,
  () => {
    const s = make();
    const dir = join(s.cwd, ".git", "synthetic-tools");
    mkdirSync(dir);
    const codex = join(dir, "codex");
    writeFileSync(
      codex,
      `#!/usr/bin/env node
const assert=require("node:assert/strict");
const fs=require("node:fs");
const args=process.argv.slice(2);
const value=k=>args[args.indexOf(k)+1];
assert.equal(args[0],"exec");
assert.equal(value("--sandbox"),"read-only");
assert.equal(value("-m"),"synthetic.1");
assert.equal(value("-c"),'model_reasoning_effort="high"');
assert.equal(value("-C"),process.cwd());
assert.deepEqual(JSON.parse(fs.readFileSync(value("--output-schema"))).required,["time","place","source"]);
const prompt=fs.readFileSync(0,"utf8");
assert.ok(prompt.includes("east/agenda.json") && !prompt.includes("west") && !prompt.includes("白云厅"));
fs.appendFileSync(__dirname+"/called","1");
fs.writeFileSync(value("-o"),JSON.stringify({place:"青竹厅",time:"15:30",source:"east/agenda.json"}));
`,
      { mode: 0o700 },
    );
    s.config.model = {
      name: "synthetic.1",
      effort: "high",
      approval: "test-only",
      calls: 1,
    };
    s.config.tools.codex = codex;
    s.config.jobs.push({
      ...s.job,
      intent: "second",
      input: { ...s.job.input, goal: "P02" },
    });
    s.setup();
    expect(s.run("tick --dry-run").reason).toBe("ready");
    expect(s.run("tick").state).toBe("done");
    expect(s.run("tick").reason).toBe("budget");
    expect(readFileSync(join(dir, "called"), "utf8")).toBe("1");
    expect(s.run("status").modelIntents).toBe(1);
  },
);

test(
  "a completed business operation keeps its original receipt when the owner reschedules",
  opts,
  () => {
    const s = make();
    s.setup();
    s.run("tick");
    s.run("disable");
    const j = s.read().jobs[0];
    s.run("retire");
    expect(s.run("configure", s.config, true).reason).toBe("already-retired");
    s.config.grant = "next-grant";
    s.job.input.due = new Date().toISOString();
    s.setup();
    expect(
      s.run("recheck", { id: j.id, owner: j.owner, operation: j.host.op })
        .reason,
    ).toBe("read-original");
    expect(s.run("status").actions).toBe(1);
    s.run("disable");
    const path = join(s.cwd, ".git", j.host.result.evidence);
    writeFileSync(path, readFileSync(path, "utf8") + " ");
    expect(s.run("enable", {}, true).reason).toBe("verify-prior-result");
    expect(s.run("status").active).toBe(false);
  },
);

function collideBeforeClaim(changeVersion) {
  const s = make();
  s.setup();
  const next = changeVersion
    ? s.git(
        "commit-tree",
        "HEAD^{tree}",
        "-p",
        "HEAD",
        "-m",
        "synthetic version",
      )
    : "";
  // Hold a real second connection only across the first BEGIN. No sleeps
  // or changes to the installed scripts, the environment or the worker.
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { DatabaseSync } from "node:sqlite";
    import { execFileSync } from "node:child_process";
    const exec = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec = function(sql) {
      if (!sql.includes("BEGIN EXCLUSIVE")) return exec.call(this, sql);
      DatabaseSync.prototype.exec = exec;
      const other = new DatabaseSync(".git/output/private/task-followup/writer.sqlite");
      other.exec("PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE");
      try { return exec.call(this, sql); }
      catch (error) {
        if (error.errcode === 5 && !this.isTransaction) console.error("collision-before-claim");
        if ("${next}") execFileSync("git", ["update-ref", "HEAD", "${next}"]);
        throw error;
      } finally { other.close(); }
    };
    await import("./scripts/task-host.mjs");
  `,
      "scripts/task-host.mjs",
      "tick",
    ],
    {
      cwd: s.cwd,
      encoding: "utf8",
      env: { HOME: process.env.HOME, PATH: process.env.PATH },
      timeout: 20000,
    },
  );
  expect(child.stderr).toContain("collision-before-claim");
  return { child, s };
}
test(
  "a checkout change while waiting cannot consume a host claim",
  opts,
  () => {
    const { child, s } = collideBeforeClaim(true);
    expect(s.read().jobs[0].host.history).toHaveLength(0);
    expect(child.stderr).toContain("version-changed");
  },
);
test(
  "a short SQLite collision before the host claim cannot consume a wake",
  opts,
  () => {
    const { child, s } = collideBeforeClaim(false);
    expect(child.status, child.stderr).toBe(0);
    expect(JSON.parse(child.stdout).result).toBe("agenda-verified");
    expect(s.run("tick").reason).toBe("no-ready-work");
    expect(s.run("status")).toMatchObject({
      claims: 1,
      actions: 1,
      results: 1,
    });
  },
);
