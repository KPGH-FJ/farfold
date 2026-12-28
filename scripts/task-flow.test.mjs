import { afterEach, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { transaction } from "./task-followup.mjs";
import { brief, improvement } from "./task-flow-report.mjs";
import { dirname, join } from "node:path";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { sample } from "./task-host-demo.mjs";
import { receiptRoot } from "./receipt-directory.fixture.mjs";
import { overlaps, pushAdvice } from "./task-flow.mjs";

const roots = [];
afterEach(() => {
  for (const dir of roots.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
const local = it.runIf(process.platform !== "win32" && !!process.getuid?.());
const timeout = { timeout: 30000 };
const stamp = "e".repeat(64);
const thread = (n) => "1000000" + n + "-0000-0000-0000-000000000000";
function fixture() {
  const s = sample(receiptRoot(roots));
  const { git, cwd } = s;
  mkdirSync(join(cwd, "plans"));
  writeFileSync(join(cwd, "plans/agent-access.md"), "# Plan\n## 当前可做\n");
  git("add", "plans");
  git("commit", "-qm", "synthetic plan");
  const base = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/main", base);
  const bin = join(cwd, ".git", "bin");
  mkdirSync(bin);
  const file = join(bin, "replies.json");
  const save = () => writeFileSync(file, JSON.stringify(replies));
  // A private PATH stub only accepts the expected read operations. Never use
  // a real account, repository, GitHub CLI or application in these exercises.
  writeFileSync(
    join(bin, "gh"),
    [
      "#!" + process.execPath,
      "const path=process.argv[5];",
      'const data=JSON.parse(require("node:fs").readFileSync(__dirname+"/replies.json","utf8"));',
      "const result=data[path];if(result===undefined)process.exit(9);",
      'console.log(typeof result==="string"?result:JSON.stringify(result));',
    ].join("\n"),
    { mode: 0o700 },
  );
  const prs = [],
    recent = [];
  const repository = {
    ref: { target: { oid: base } },
    recent: { nodes: recent },
    pullRequests: { nodes: prs, pageInfo: { hasNextPage: false } },
  };
  const replies = { graphql: { data: { repository } } };
  const trees = [];
  for (const n of [1, 2]) {
    const dir = join(receiptRoot(roots), "tree");
    git("worktree", "add", "--quiet", "-b", "work" + n, dir, base);
    writeFileSync(join(dir, "shared.md"), "example " + n + "\n");
    git("-C", dir, "add", "shared.md");
    git("-C", dir, "commit", "-qm", "example " + n);
    const head = git("-C", dir, "rev-parse", "HEAD");
    const preview = git(
      "commit-tree",
      head + "^{tree}",
      "-p",
      base,
      "-p",
      head,
      "-m",
      "test preview",
    );
    prs.push({
      number: n,
      isDraft: false,
      headRefOid: head,
      baseRefName: "main",
      baseRefOid: base,
      mergeStateStatus: "CLEAN",
      reviewDecision: "APPROVED",
      potentialMergeCommit: {
        oid: preview,
        parents: { nodes: [{ oid: base }, { oid: head }] },
      },
    });
    trees.push({ dir, head, preview });
    const prefix = "repos/KPGH-FJ/farfold/";
    replies[prefix + "pulls/" + n + "/reviews?per_page=100"] = [
      {
        user: { type: "User", login: "KPGH-FJ" },
        id: n,
        submitted_at: "2026-01-01T00:00:00Z",
        state: "APPROVED",
        commit_id: head,
      },
    ];
    replies[prefix + "actions/runs/" + n] = {
      id: n,
      run_attempt: 1,
      event: "pull_request",
      path: ".github/workflows/delivery.yml",
      head_sha: head,
      status: "completed",
      conclusion: "success",
      pull_requests: [{ number: n, head: { sha: head }, base: { sha: base } }],
    };
    replies[prefix + "actions/runs/" + n + "/attempts/1/jobs"] = {
      jobs: [
        {
          id: n,
          name: "Delivery scope and tooling",
          run_id: n,
          run_attempt: 1,
          head_sha: head,
          status: "completed",
          conclusion: "success",
        },
      ],
      total_count: 1,
    };
    replies[prefix + "actions/jobs/" + n + "/logs"] = [
      "  PR_BASE: " + base,
      "  PR_HEAD: " + head,
      "[command]git log -1 --format=%H",
      preview,
      "preview-check=" + [n, 1, base, head, preview].join("/"),
    ].join("\n");
  }
  save();
  function call(agent, which, args, data) {
    const follow = args.startsWith("follow ");
    return [
      process.execPath,
      [
        join(
          cwd,
          follow ? "scripts/task-followup.mjs" : "scripts/read-agent-task.mjs",
        ),
        ...args.split(" ").slice(follow ? 1 : 0),
      ],
      {
        cwd: trees[which - 1].dir,
        env: {
          PATH: bin + ":" + dirname(process.execPath) + ":/usr/bin:/bin",
          HOME: cwd,
          ...(agent ? { CODEX_THREAD_ID: thread(agent) } : {}),
        },
        input: JSON.stringify(data ?? {}),
        encoding: "utf8",
        timeout: 12000,
        stdio: "pipe",
      },
    ];
  }
  function run(agent, which, cmd, data, fail = false) {
    const out = spawnSync(...call(agent, which, cmd, data));
    expect(out.status, out.stderr || out.stdout).toBe(fail ? 1 : 0);
    if (fail && cmd.startsWith("follow ")) return out.stderr;
    return JSON.parse(fail ? out.stderr : out.stdout);
  }
  function enter(n, goal, route = "fix") {
    return run(n, n, "--flow enter --live", {
      goal,
      pr: n,
      authorized: true,
      route,
    });
  }
  function ready(n, goal, rev = 1) {
    return run(n, n, "--flow update --live", {
      goal,
      phase: "ready",
      rev,
      verified: true,
      preflight: {
        base,
        pr: n,
        head: trees[n - 1].head,
        testedMerge: trees[n - 1].preview,
        engineeringRunId: n,
        engineeringRunAttempt: 1,
        branchProtected: true,
        check: "Farfold delivery check",
        checkedAt: new Date().toISOString(),
        decision: "manual-verification-required",
      },
    });
  }
  const cursor = () =>
    readFileSync(
      join(cwd, ".git/output/private/task-followup/cursor.json"),
      "utf8",
    );
  return {
    s,
    run,
    call,
    enter,
    ready,
    cursor,
    save,
    trees,
    base,
    prs,
    replies,
    repository,
  };
}
local(
  "three separate chats can enter, hand over and recover without reading another chat or changing other work",
  timeout,
  () => {
    const { run, enter, trees, cursor, base } = fixture();
    const snapshot = cursor();
    const report = run(1, 1, "--flow --read-only --live");
    expect(report).toMatchObject({
      entryCurrent: true,
      order: [],
      main: base,
      leader: null,
      overlap: { pairs: [{ prs: [1, 2], count: 1, source: false }] },
    });
    expect(cursor()).toBe(snapshot);
    expect(
      run(0, 1, "--flow enter --live", { goal: "A", authorized: true }, true)
        .status,
    ).toBe("identity");
    const a = enter(1, "A");
    expect(a.leader.mine).toBe(true);
    const b = enter(2, "B");
    expect(b.leader.mine).toBe(false);
    expect(b.tasks[0].head).toBe(trees[0].head);
    const before = cursor();
    expect(
      run(2, 2, "--flow enter --live", { goal: "A", authorized: true }, true)
        .status,
    ).toBe("follow");
    expect(cursor()).toBe(before);
    run(1, 1, "--flow update --live", {
      goal: "A",
      rev: 1,
      phase: "handoff",
      proof: stamp,
    });
    expect(run(2, 2, "--flow sync --live").leader.mine).toBe(true);
    expect(
      run(3, 1, "--flow adopt --live", { goal: "A", rev: 2, authorized: true })
        .tasks[0],
    ).toMatchObject({ mine: true, rev: 3 });
    expect(
      run(
        1,
        1,
        "--flow update --live",
        { goal: "A", rev: 3, phase: "verify" },
        true,
      ).status,
    ).toBe("follow");
    const held = run(3, 1, "--flow update", {
      goal: "A",
      rev: 3,
      phase: "wait",
      block: "quota",
    });
    expect(held.tasks[0].block).toBe("quota");
    expect(
      run(3, 1, "--flow update", { goal: "A", rev: 4, phase: "working" }, true)
        .status,
    ).toBe("offline");
    expect(cursor()).not.toContain(thread(3));
    expect(
      run(3, 1, "--flow update --live", { goal: "A", rev: 4, phase: "working" })
        .tasks[1].goal,
    ).toBe("B");
  },
);
local(
  "two competing processes publish one owner and leave existing records intact",
  timeout,
  async () => {
    const { call, cursor } = fixture();
    const attempt = async (n) => {
      const [cmd, args, options] = call(n, n, "--flow enter --live", {
        goal: "shared",
        authorized: true,
      });
      const child = spawn(cmd, args, options);
      const done = once(child, "close");
      let out = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (b) => (out += b));
      child.stdin.end(options.input);
      const [code] = await done;
      return { code, data: JSON.parse(out) };
    };
    const both = await Promise.all([attempt(1), attempt(2)]);
    expect(both.map((r) => r.code).sort()).toEqual([0, 1]);
    expect(both.find((r) => r.code === 1).data.status).toBe("follow");
    expect(JSON.parse(cursor()).coordination.tasks).toHaveLength(1);
  },
);
local(
  "an approved queue turn is bound to the exact live attempt, old leader, branch and original claim",
  timeout,
  () => {
    const { enter, ready, run, trees, prs, save, replies, cursor } = fixture();
    enter(1, "system", "system");
    enter(2, "fast", "incident");
    expect(ready(1, "system").ticket).toBeNull();
    const { ticket } = ready(2, "fast");
    expect(ticket?.pr).toBe(2);
    const item = {
      id: "merge-2",
      goal: "fast",
      owner: "developer",
      head: trees[1].head,
      revision: 1,
      priority: "delivery",
      coverage: "new",
      input: "checked",
      platform: "github",
      kind: "merge",
      pr: 2,
    };
    const input = {
      items: [item],
      owner: item.owner,
      id: item.id,
      ticket,
      authorized: true,
    };
    const peek = run(1, 2, "--work --read-only", input);
    expect(peek.next.candidate).toBeUndefined();
    expect(peek.actions[0].decision).toBe("follow");
    const mine = run(2, 2, "--work --read-only", input);
    expect(mine.ready).toEqual([]);
    expect(mine.actions[0].decision).toBe("coordination");
    expect(run(1, 2, "--work claim", input, true).status).toBe("follow");
    expect(
      run(2, 2, "--work claim", { ...input, ticket: undefined }, true).status,
    ).toBe("stale");
    const reviews =
      replies["repos/KPGH-FJ/farfold/pulls/2/reviews?per_page=100"];
    reviews[0].state = "DISMISSED";
    save();
    expect(run(2, 2, "--work claim", input, true).status).toBe("approval");
    reviews[0].state = "APPROVED";
    save();
    const held = run(2, 2, "--work claim", input);
    const check = { ...input, claim: held.claim };
    expect(run(2, 2, "--work check", check).current).toBe(true);
    const prior = cursor();
    expect(run(2, 2, "--flow --read-only --live").ticket).toBeNull();
    expect(cursor()).toBe(prior);
    const attempt = replies["repos/KPGH-FJ/farfold/actions/runs/2"];
    attempt.run_attempt = 2;
    save();
    expect(run(2, 2, "--work check", check, true).status).toBe("approval");
    attempt.run_attempt = 1;
    prs[1].potentialMergeCommit.oid = "e".repeat(40);
    save();
    expect(run(2, 2, "--work check", check, true).status).toBe("stale");
    run(2, 2, "--work unknown", check);
    expect(run(2, 2, "--work claim", input, true).status).toBe("unknown");
    expect(run(1, 1, "--flow sync --live").merge.status).toBe("unknown");
  },
);
it("never reports a missing diff as independent", () => {
  const prs = [1, 2, 3].map((number) => ({
    number,
    targetsMain: true,
    head: String(number),
  }));
  expect(
    overlaps({ prs }, (_, head) => {
      if (head === "1") throw new Error();
      return ["docs/status.md", "src/index.ts"];
    }),
  ).toEqual({
    unexamined: [1],
    pairs: [{ prs: [2, 3], source: true, status: true, count: 2 }],
  });
});

local(
  "a crash between commit and checkpoint requires a bound, reviewed forward change; an ordinary handoff cannot cross heads",
  timeout,
  async () => {
    const { s, run, trees, cursor } = fixture();
    const before = run(1, 1, "--flow enter --live", {
      goal: "interrupted",
      route: "explore",
      authorized: true,
    });
    const t = before.tasks[0];
    const { dir } = trees[0];
    s.git(
      "-C",
      dir,
      "commit",
      "--allow-empty",
      "-qm",
      "progress before interruption",
    );
    const currentHead = s.git("-C", dir, "rev-parse", "HEAD");
    await transaction(join(s.cwd, ".git"), "write", (state) => {
      state.coordination.lease.until = Date.now() - 1;
      state.coordination.tasks[0].updated -= 600000;
    });
    const check = run(3, 1, "--flow --read-only --live");
    const diffSha256 = check.tasks[0].diffSha256;
    expect(diffSha256).toMatch(/^[a-f0-9]{64}$/);
    const observed = {
      goal: t.goal,
      rev: t.rev,
      owner: t.owner,
      head: t.head,
      currentHead,
      diffSha256,
      stopped: true,
      noWriter: true,
      noPendingOperation: true,
      resumeAllowed: true,
      sourceSha256: stamp,
      observedAt: new Date().toISOString(),
    };
    function handover(record) {
      const data = JSON.stringify(record);
      const stopped = createHash("sha256").update(data).digest("hex");
      writeFileSync(
        join(dirname(s.cursor), "stopped-" + stopped + ".json"),
        data,
        { mode: 0o600 },
      );
      return { goal: t.goal, rev: t.rev, authorized: true, stopped };
    }
    const prior = cursor();
    for (const error of [
      { head: currentHead },
      { diffSha256: stamp },
      { currentHead: t.head },
      { resumeAllowed: false },
      { noPendingOperation: false },
      { stopped: false },
    ]) {
      expect(
        run(
          3,
          1,
          "--flow adopt --live",
          handover({ ...observed, ...error }),
          true,
        ).status,
      ).toMatch(/stale|evidence/);
      expect(cursor()).toBe(prior);
    }
    const resumed = run(3, 1, "--flow adopt --live", handover(observed));
    expect(resumed.tasks[0]).toMatchObject({
      head: currentHead,
      rev: 2,
      mine: true,
      phase: "working",
    });
    expect(resumed.usage.adoptions).toBe(1);
    run(3, 1, "--flow update --live", {
      goal: t.goal,
      rev: 2,
      phase: "done",
      proof: stamp,
    });
    const finished = run(3, 1, "--flow --read-only");
    expect(finished.history).toMatchObject([
      { goal: t.goal, head: currentHead, phase: "done", proof: stamp },
    ]);
    expect(finished.tasks).toHaveLength(0);
  },
);
it("a compact readback distinguishes unresolved harm, recurrence and missing proof from approved or ordinary work", () => {
  const actions = improvement(
    [
      { taskId: "safe", status: "verified", kind: "manual" },
      { taskId: "incident", status: "assigned", kind: "draft" },
      {
        taskId: "again",
        status: "reported",
        kind: "retest",
        previous: { taskId: "safe" },
      },
      {
        taskId: "lost",
        status: "recorded",
        kind: "device",
        proofUnavailable: true,
      },
    ],
    { tokens: null },
    true,
  );
  expect(actions.open.map((i) => i.action)).toEqual([
    "stop",
    "recheck",
    "restore",
  ]);
  const text = brief({
    tasks: [],
    order: [],
    work: [],
    waits: [],
    improvement: actions,
  });
  expect(text).toContain("暂停相关试验");
  expect(text).not.toContain("safe");
});

local(
  "one successful delivery advances main and invalidates the other turn without transferring its approval",
  timeout,
  () => {
    const { s, run, enter, ready, trees, prs, save, repository } = fixture();
    enter(1, "first");
    enter(2, "second");
    const old = ready(2, "second").ticket;
    const chosen = ready(1, "first");
    expect(chosen.order).toEqual(["first", "second"]);
    const other = run(2, 2, "--flow --read-only --live");
    expect(other.pushAdvice).toEqual({ first: 1, reason: "dependencies" });
    expect(other.ticket).toBeNull();
    const turn = (n, goal, ticket) => {
      const item = {
        id: goal + "-merge",
        goal,
        owner: "owner-" + n,
        head: trees[n - 1].head,
        revision: 1,
        priority: "delivery",
        coverage: "new",
        input: "reviewed",
        platform: "github",
        kind: "merge",
        pr: n,
      };
      return {
        id: item.id,
        items: [item],
        owner: item.owner,
        ticket,
        authorized: true,
      };
    };
    expect(run(2, 2, "--work claim", turn(2, "second", old), true).status).toBe(
      "stale",
    );
    const issue = turn(1, "first", chosen.ticket);
    const { claim } = run(1, 1, "--work claim", issue);
    expect(run(1, 1, "--work check", { ...issue, claim })).toEqual({
      current: true,
    });
    const merge = trees[0].preview;
    s.git("merge", "--ff-only", merge);
    s.git("update-ref", "refs/remotes/origin/main", merge);
    repository.ref.target.oid = merge;
    repository.recent.nodes.push({
      ...prs.shift(),
      state: "MERGED",
      mergeCommit: { oid: merge },
    });
    prs[0].baseRefOid = merge;
    prs[0].potentialMergeCommit = {
      oid: "c".repeat(40),
      parents: { nodes: [{ oid: merge }, { oid: trees[1].head }] },
    };
    save();
    run(1, 1, "--work done", { ...issue, claim, proof: "readback" });
    const finish = {
      goal: "first",
      rev: 2,
      phase: "done",
      proof: stamp,
      merge,
    };
    expect(
      run(
        1,
        1,
        "--flow update --live",
        { ...finish, merge: trees[1].preview },
        true,
      ).status,
    ).toBe("inspect");
    const completed = run(1, 1, "--flow update --live", finish);
    expect(completed.tasks[0]).toMatchObject({
      goal: "second",
      decision: "revalidate",
      changedEntry: true,
    });
    const after = run(2, 2, "--flow --read-only --live");
    expect(after.order).toEqual([]);
    expect(after.ticket).toBeNull();
    expect(after.history[0]).toMatchObject({ goal: "first", merged: merge });
    expect(after.pushAdvice).toEqual({ reason: "dependencies" });
    expect(run(2, 2, "--work claim", turn(2, "second", old), true).status).toBe(
      "stale",
    );
  },
);
local(
  "an explicitly portable CI wait survives a handoff without repeating the run or giving an old thread a claim",
  timeout,
  () => {
    const { enter, run, base, trees, cursor, replies, save } = fixture();
    enter(1, "checks");
    const source = replies["repos/KPGH-FJ/farfold/actions/runs/1"];
    source.status = "in_progress";
    source.conclusion = null;
    save();
    const input = {
      kind: "ci",
      goal: "checks",
      pr: 1,
      platform: "github",
      head: trees[0].head,
      base,
      preview: trees[0].preview,
      run: 1,
      attempt: 1,
    };
    const snapshot = cursor();
    const wait = {
      goal: "checks",
      rev: 1,
      phase: "wait",
      block: "ci",
      watch: input,
    };
    expect(
      run(1, 1, "--flow update --live", { ...wait, watch: stamp }, true).status,
    ).toBe("inspect");
    expect(
      run(
        1,
        1,
        "--flow update --live",
        { ...wait, watch: { ...input, preview: base } },
        true,
      ).status,
    ).toBe("inspect");
    expect(cursor()).toBe(snapshot);
    const registered = run(1, 1, "--flow update --live", wait);
    const { id, owner } = registered.waits[0];
    expect(owner).toMatch(/^flow-[a-f0-9]+$/);
    expect(registered.tasks[0].watch).toBe(id);
    expect(JSON.parse(cursor()).coordination.tasks[0].watch).toBe(
      JSON.parse(cursor()).jobs[0].id,
    );
    run(1, 1, "--flow update --live", {
      goal: "checks",
      rev: 2,
      phase: "handoff",
      proof: stamp,
    });
    source.status = "completed";
    source.conclusion = "success";
    save();
    const a = run(3, 1, "--flow --read-only --live");
    expect(a.waits[0]).toMatchObject({
      id,
      owner,
      observation: "success",
      state: "waiting",
    });
    const adopted = run(3, 1, "--flow adopt --live", {
      goal: "checks",
      rev: 3,
      authorized: true,
    });
    expect(adopted.tasks[0]).toMatchObject({
      phase: "wait",
      mine: true,
      block: "ci",
      watch: id,
    });
    // The shared role survives handoff. A waiting command from the old
    // chat should still notice that it is no longer the operator.
    const until = new Date(Date.now() + 4000).toISOString();
    expect(run(1, 1, "follow wait", { owner, ids: [id], until }).reason).toBe(
      "changed",
    );
    expect(
      run(
        3,
        1,
        "--flow update --live",
        { goal: "checks", rev: 4, phase: "working" },
        true,
      ).status,
    ).toBe("inspect");
    run(3, 1, "follow scan --live");
    const untouched = cursor();
    const old = {
      id: "old",
      owner,
      goal: "checks",
      platform: "github",
      head: input.head,
      revision: 1,
      priority: "usage",
      coverage: "new",
      input: "previous",
      kind: "verify",
      waits: [id],
    };
    expect(
      run(
        1,
        1,
        "--work withdraw",
        { items: [old], owner, id: "old", proof: "cancel" },
        true,
      ).status,
    ).toBe("follow");
    expect(run(1, 1, "follow claim --live", { owner, id }, true)).toContain(
      "接回检查未完成",
    );
    expect(cursor()).toBe(untouched);
    const held = run(3, 1, "follow claim --live", { owner, id });
    expect(held.state).toBe("claimed");
    run(3, 1, "--flow update", { goal: "checks", rev: 4, phase: "pause" });
    const frozen = cursor();
    const restart = {
      owner,
      id,
      input,
      outcome: "not-started",
      authorized: true,
      revision: 1,
      receiptSha256: stamp,
    };
    expect(run(3, 1, "follow recover --live", restart, true)).toContain(
      "接回检查未完成",
    );
    expect(cursor()).toBe(frozen);
    const resume = {
      goal: "checks",
      rev: 5,
      phase: "wait",
      block: "ci",
      authorized: true,
    };
    expect(run(1, 1, "--flow update --live", resume, true).status).toBe(
      "follow",
    );
    expect(
      run(3, 1, "--flow update --live", { ...resume, authorized: false }, true)
        .status,
    ).toBe("paused");
    expect(cursor()).toBe(frozen);
    run(3, 1, "--flow update --live", resume);
    expect(JSON.parse(cursor()).jobs).toEqual(JSON.parse(frozen).jobs);
    const renewed = run(3, 1, "follow recover --live", restart);
    expect(renewed.state).toBe("claimed");
    expect(renewed.claim).not.toBe(held.claim);
    run(3, 1, "--flow update", { goal: "checks", rev: 6, phase: "pause" });
    run(3, 1, "follow done", { owner, id, claim: renewed.claim });
    const resumed = run(3, 1, "--flow update --live", {
      goal: "checks",
      rev: 7,
      authorized: true,
      phase: "working",
    });
    expect(resumed.tasks[0].watch).toBeUndefined();
    expect(resumed.waits).toEqual([]);
    expect(JSON.parse(cursor()).jobs).toHaveLength(1);
  },
);
local(
  "a real follow-up record, later recurrence and an expected decision stay distinct in a new session",
  timeout,
  () => {
    const { s, run, cursor } = fixture();
    s.follow("record", {
      taskId: "P02",
      runId: "one",
      issue: {
        kind: "wait",
        cause: "late-result",
        handledBy: "change",
        handledAt: "2026-01-02T00:00:00Z",
      },
    });
    s.follow("record", {
      taskId: "P02",
      runId: "two",
      issue: {
        kind: "wait",
        cause: "late-result",
        occurredAt: "2026-01-03T00:00:00Z",
      },
    });
    s.follow("record", { taskId: "P02", runId: "three", decision: "expected" });
    const untouched = cursor();
    const report = run(2, 2, "--flow --read-only");
    expect(report.improvement.open).toMatchObject([
      { runId: "one", action: "verify" },
      { runId: "two", action: "recheck", recurrence: true },
    ]);
    expect(report.improvement.comparisons).toBe(0);
    expect(brief(report)).toContain("疑似复发或缺原件 1 条");
    expect(cursor()).toBe(untouched);
  },
);
local(
  "an active pre-existing checkout blocks another goal and a completed step points at its real successor",
  timeout,
  () => {
    const { enter, run, trees, cursor } = fixture();
    const item = {
      id: "old",
      owner: "lead",
      head: trees[0].head,
      goal: "legacy",
      kind: "develop",
      priority: "usage",
      input: "initial",
      revision: 1,
      coverage: "new",
      platform: "local",
    };
    const older = { items: [item], id: item.id, owner: item.owner };
    const first = run(1, 1, "--work claim", older);
    const before = cursor();
    expect(
      run(
        2,
        1,
        "--flow enter --live",
        { goal: "another", authorized: true },
        true,
      ).status,
    ).toBe("resource");
    expect(cursor()).toBe(before);
    const move = enter(2, "other");
    expect(move.work[0].here).toBe(false);
    expect(
      run(1, 1, "--work check", { ...older, claim: first.claim }).current,
    ).toBe(true);
    run(1, 1, "--work done", {
      ...older,
      claim: first.claim,
      proof: "complete",
    });
    enter(1, "sequence");
    const a = { ...item, id: "first", goal: "sequence" };
    const b = { ...a, id: "second", kind: "verify", needs: { first: 1 } };
    const request = { ...older, id: "first", items: [a, b] };
    const started = run(1, 1, "--work claim", request);
    const result = run(1, 1, "--work done", {
      ...request,
      claim: started.claim,
      proof: "done",
    });
    expect(result.next.candidate).toBe("second");
  },
);

it("coordinates shared files and queue pressure without issuing a ticket or assuming a cheap rebase", () => {
  const local = {
    goal: "ci",
    mine: true,
    here: true,
    head: "ours",
    pr: 12,
    route: "system",
    phase: "working",
    shared: [],
  };
  const product = {
    goal: "product",
    pr: 9,
    head: "theirs",
    route: "feature",
    phase: "ready",
    shared: [],
  };
  const view = {
    entryCurrent: true,
    registered: true,
    main: "main",
    head: "ours",
    behind: 1,
    tasks: [local, product],
    order: ["product"],
    pulls: [
      {
        number: 12,
        head: "ours",
        targetsMain: true,
        preview: "preview",
        mergeState: "BEHIND",
      },
      { number: 9, head: "theirs", targetsMain: true, preview: "ready" },
    ],
  };
  const advice = (files, patch = {}, own = {}) =>
    pushAdvice(
      { ...view, tasks: [{ ...local, ...own }, product], ...patch },
      () => ({
        upstream: files,
        local: ["src/ours.ts"],
      }),
    );
  expect(advice([], { order: [], behind: 0, productFirst: 23 })).toEqual({
    reason: "combine",
    first: 23,
  });
  expect(advice([], { order: [], behind: 0 })).toBeUndefined();
  for (const decision of ["unknown", "inspect", "host", "check-main"]) {
    expect(advice([], {}, { decision })).toEqual({ reason: "pending" });
  }
  expect(advice([], { merge: { status: "unknown", goal: "product" } })).toEqual(
    { reason: "pending" },
  );
  expect(
    advice([], { work: [{ goal: "ci", kind: "publish", status: "claimed" }] }),
  ).toEqual({ reason: "pending" });
  expect(
    advice([], { work: [{ goal: "ci", kind: "develop", status: "unknown" }] }),
  ).toEqual({ reason: "pending" });
  expect(advice([], {}, { decision: "preview" })).toEqual({
    reason: "inspect",
  });
  expect(advice(["docs/help.md"])).toEqual({ reason: "combine", first: 9 });
  expect(advice(["src/ours.ts"]).reason).toBe("dependencies");
  expect(advice(["src-tauri/src/lib.rs"]).reason).toBe("review-upstream");
  for (const producer of [
    "scripts/delivery-windows.ps1",
    "scripts/delivery-runner.mjs",
  ]) {
    expect(advice([producer, "docs/help.md"]).reason).toBe("review-checks");
    expect(advice([producer, "src-tauri/src/lib.rs"]).reason).toBe(
      "review-upstream",
    );
    expect(advice([producer, "src/other.ts"]).reason).toBe("review-upstream");
  }
  expect(advice([".github/workflows/delivery.yml"]).reason).toBe(
    "review-checks",
  );
  expect(
    advice(["README.md"], {
      overlap: { pairs: [{ prs: [9, 12] }], unexamined: [] },
    }).reason,
  ).toBe("dependencies");
  expect(advice([], { overlap: { pairs: [], unexamined: [12] } }).reason).toBe(
    "inspect",
  );
  expect(advice(["README.md"], {}, { phase: "ready" }).reason).toBe("combine");
  expect(
    advice(["README.md"], { order: ["ci"] }, { phase: "ready" }).reason,
  ).toBe("refresh");
  expect(advice(["docs/x.md"], {}, { route: "incident" }).reason).toBe(
    "refresh",
  );
  expect(advice(["docs/x.md"], {}, { sameHeadNewBase: 2 })).toMatchObject({
    repeat: 2,
    first: 9,
  });
  expect(advice(["docs/x.md"], { entryCurrent: false })).toBeUndefined();
  expect(advice(["docs/x.md"], {}, { here: false })).toBeUndefined();
  expect(advice(["docs/x.md"], {}, { phase: "wait" })).toBeUndefined();
  expect(
    pushAdvice(view, () => {
      throw Error("private");
    }),
  ).toEqual({ reason: "inspect", first: 9 });
  const hint = advice(["docs/x.md"]);
  const rendered = brief({
    ...view,
    pushAdvice: hint,
    work: [],
    waits: [],
    improvement: { enabled: true, open: [] },
  });
  expect(rendered).toContain("先核 #9");
  expect(rendered).toContain("实质更新");
  expect(rendered).not.toContain("docs/x.md");
  expect(view.order).toEqual(["product"]);
  expect(view).not.toHaveProperty("ticket");
});

local(
  "advises before a real branch sync, with no registry or checkout write",
  timeout,
  () => {
    const { s, run, enter, trees, prs, repository, save, cursor } = fixture();
    prs.pop();
    save();
    enter(1, "ongoing", "feature");
    const before = cursor();
    for (const [path, reason] of [
      ["README.md", "combine"],
      [".github/workflows/delivery.yml", "review-checks"],
    ]) {
      const file = join(s.cwd, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "synthetic upstream\n");
      s.git("add", path);
      s.git("commit", "-qm", "advance upstream");
      const main = s.git("rev-parse", "HEAD");
      s.git("update-ref", "refs/remotes/origin/main", main);
      repository.ref.target.oid = main;
      const preview = s.git(
        "commit-tree",
        main + "^{tree}",
        "-p",
        main,
        "-p",
        trees[0].head,
        "-m",
        "preview",
      );
      prs[0].baseRefOid = main;
      prs[0].mergeStateStatus = "BEHIND";
      prs[0].potentialMergeCommit = {
        oid: preview,
        parents: { nodes: [{ oid: main }, { oid: trees[0].head }] },
      };
      save();
      const result = run(1, 1, "--flow --read-only --live");
      expect(result.pushAdvice).toEqual({ reason });
      expect(result.ticket).toBeNull();
      expect(cursor()).toEqual(before);
      expect(s.git("-C", trees[0].dir, "rev-parse", "HEAD")).toBe(
        trees[0].head,
      );
    }
  },
);
