import { afterEach, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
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

it.runIf(process.platform !== "win32" && !!process.getuid?.())(
  "registers a bounded observation-only host grant, reads B once after the registrar exits and never starts a worker",
  { timeout: 30000 },
  () => {
    const s = sample(receiptRoot(roots));
    const gh = join(s.cwd, "gh");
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
    s.config.tools.gh = gh;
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
