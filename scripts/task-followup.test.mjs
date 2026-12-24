import { afterEach, expect, it, vi } from "vitest";
import { cpSync, existsSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  receiptRoot,
  privateReceiptOptions,
} from "./receipt-directory.fixture.mjs";
import {
  check,
  identity,
  observe,
  register,
  transition,
} from "./task-events.mjs";
import { intake, referencedPRs } from "./task-intake.mjs";
import { command, advance } from "./task-followup.mjs";

const now = "2026-12-21T00:02:00.000Z";
const input = {
  kind: "ci",
  goal: "P01",
  platform: "dual",
  base: "a".repeat(40),
  head: "b".repeat(40),
  preview: "c".repeat(40),
  pr: 42,
  run: 101,
  attempt: 2,
};
const remote = {
  checkedAt: now,
  main: input.base,
  prs: [{ ...input, number: input.pr, draft: true }],
};
const run = {
  id: 101,
  run_attempt: 2,
  head_sha: input.head,
  path: ".github/workflows/delivery.yml",
  event: "pull_request",
  pull_requests: [
    { number: 42, head: { sha: input.head }, base: { sha: input.base } },
  ],
  status: "completed",
  conclusion: "success",
};
const roots = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { force: true, recursive: true });
});
function create() {
  return receiptRoot(roots, { privateRun: true });
}
const initial = () => ({ seen: [], jobs: [], summaries: [], enabled: true });
const step = { phase: "switch", live: true, remote, now, request: () => run };

it.each(["success", "failure", "cancelled"])(
  "keeps the first %s once and routes investigation separately",
  async (conclusion) => {
    const state = initial();
    const job = register(state.jobs, input, "lead", now);
    const runStep = () =>
      advance(state, { ...step, request: () => ({ ...run, conclusion }) });
    const first = await runStep();
    expect(job.result).toBe(conclusion);
    expect(first.notices.filter((x) => x.kind === "event").length).toBe(
      Number(conclusion === "failure"),
    );
    expect((await runStep()).notices).toHaveLength(0);
    expect(register(state.jobs, { ...input }, "lead", now)).toBe(job);
    expect(() => register(state.jobs, input, "other", now)).toThrow();
    expect(() =>
      register(state.jobs, { ...input, attempt: 3 }, "lead", now),
    ).toThrow();
    const receipt = transition(job, "claim", "lead", now);
    expect(() => transition(job, "claim", "lead", now)).toThrow();
    expect(() => transition(job, "done", "lead", now, "wrong")).toThrow();
    transition(job, "done", "lead", now, receipt);
    expect((await runStep()).pending).toEqual([]);
    expect(register(state.jobs, input, "lead", now).state).toBe("done");
  },
);

it("rejects changes in run, attempt, workflow, head, preview, or base", () => {
  for (const changes of [
    { id: 1 },
    { run_attempt: 3 },
    { path: "other" },
    { head_sha: input.base },
    { event: "push" },
    { pull_requests: [{ ...run.pull_requests[0], base: { sha: input.head } }] },
  ]) {
    expect(check(input, remote, now, () => ({ ...run, ...changes }))).toBe(
      "stale",
    );
  }
  for (const changes of [
    { base: input.head },
    { head: input.base },
    { preview: input.base },
  ]) {
    expect(
      check(
        input,
        { ...remote, prs: [{ ...remote.prs[0], ...changes }] },
        now,
        () => run,
      ),
    ).toBe("stale");
  }
  expect(check(input, { ...remote, prs: [] }, now, () => run)).toBe("unknown");
  expect(check(input, remote, now, () => ({ ...run, status: "queued" }))).toBe(
    "pending",
  );
  expect(() => identity({ ...input, run: "bad" })).toThrow();
  expect(() => identity({ ...input, path: "discard" })).toThrow();
  const job = register([], input, "lead", now);
  observe(job, "stale", now);
  observe(job, "success", now);
  expect(job.state).toBe("superseded");
});

it("keeps offline work and independently resumes it after restart", async () => {
  const state = initial();
  register(state.jobs, input, "lead", now);
  const due = {
    kind: "deadline",
    goal: "P07",
    platform: "windows",
    head: input.base,
    due: now,
  };
  expect(check(due, null, "2026-12-21T00:01:59Z")).toBe("pending");
  register(state.jobs, due, "lead", now);
  const offline = await advance(state, {
    ...step,
    request: () => {
      throw Error();
    },
  });
  expect(offline.offline).toHaveLength(1);
  expect(offline.pending.map((x) => x.state)).toEqual(["waiting", "ready"]);
  const restored = JSON.parse(JSON.stringify(state));
  expect((await advance(restored, step)).pending.map((x) => x.result)).toEqual([
    "success",
    "due",
  ]);
});

it("a draft is not an automated review and ambiguous results need attention", () => {
  const { run: _run, attempt: _attempt, ...rest } = input;
  const review = { ...rest, kind: "review" };
  expect(check(review, remote, now, () => [])).toBe("pending");
  const ready = { ...remote, prs: [{ ...remote.prs[0], draft: false }] };
  expect(
    check(review, ready, now, () => [
      { body: "<!-- codex-pull-request-review-summary -->" },
    ]),
  ).toBe("unknown");
});

it(
  "serializes claimants and keeps the same receipt through a retry",
  privateReceiptOptions,
  async () => {
    const root = create();
    const data = {
      owner: "lead",
      input: {
        kind: "device",
        platform: "win",
        head: input.head,
        event: "login",
        goal: "P01",
      },
    };
    await command(root, "init");
    const { id } = await command(root, "watch", data);
    await expect(
      command(root, "available", {
        ...data,
        id,
        input: { ...data.input, event: "wrong" },
      }),
    ).rejects.toThrow();
    expect((await command(root, "available", { ...data, id })).state).toBe(
      "ready",
    );
    const request = { id, owner: data.owner };
    const actions = await Promise.allSettled([
      command(root, "claim", request),
      command(root, "claim", request),
    ]);
    const winners = actions.filter((r) => r.status === "fulfilled");
    expect(winners).toHaveLength(1);
    expect((await command(root, "show")).pending[0].state).toBe("claimed");
    const { claim } = winners[0].value;
    expect(
      (await command(root, "done", { ...request, claim })).pending,
    ).toEqual([]);
    expect((await command(root, "watch", data)).state).toBe("done");
    expect((await command(root, "show")).registered).toBe(1);
  },
);

it(
  "pausing optimization preserves evidence boundaries and recovery",
  privateReceiptOptions,
  async () => {
    const root = create();
    await command(root, "init");
    const r = {
      taskId: "P01",
      runId: "sample",
      issue: { kind: "recovery", cause: "handoff" },
      raw: "never-save",
      secret: "never-save",
    };
    await command(root, "pause");
    expect((await command(root, "record", r)).notices).toEqual([]);
    const { id } = await command(root, "watch", { input, owner: "lead" });
    expect((await command(root, "cancel", { id, owner: "lead" })).state).toBe(
      "cancelled",
    );
    await command(root, "resume");
    expect(
      (
        await command(root, "record", {
          ...r,
          optimization: true,
          version: "1",
        })
      ).notices,
    ).toEqual([]);
    expect((await command(root, "record", r)).notices[0].kind).toBe("event");
    expect((await command(root, "record", r)).notices).toEqual([]);
    expect(
      (await command(root, "record", { ...r, taskId: "P02", runId: "second" }))
        .notices[0].kind,
    ).toBe("repeat");
    const path = join(root, "output/private/task-followup/cursor.json");
    expect(readFileSync(path, "utf8")).not.toContain("never-save");
  },
);

const draft = (runId, handledBy) => ({
  taskId: "P01",
  runId,
  issue: { kind: "draft", cause: "overlap", handledBy },
});

it(
  "persists each new recurrence once across cursor reloads",
  privateReceiptOptions,
  async () => {
    const root = create();
    await command(root, "init");
    const report = async (row) => (await command(root, "record", row)).notices;
    const handled = draft("a", "proof-a");
    expect(await report(handled)).toMatchObject([{ kind: "handled" }]);
    for (const run of ["b", "c"]) {
      expect(await report(draft(run))).toMatchObject([
        { kind: "event", action: expect.stringContaining("复发") },
      ]);
      expect(await report(draft(run))).toEqual([]);
    }
    expect(await report(handled)).toEqual([]);
    expect(await report(draft("b", "proof-b"))).toMatchObject([
      { kind: "handled" },
    ]);
    expect(await report(draft("c"))).toEqual([]);
    expect(await report(draft("d"))).toMatchObject([{ kind: "event" }]);
  },
);

it("does not relabel earlier reports when handling arrives late or a task finishes", async () => {
  const state = initial();
  const note = async (record, phase = "event") =>
    (await advance(state, { now, phase, record })).notices.map((x) => x.kind);
  expect(await note(draft("a"))).toEqual(["event"]);
  expect(await note(draft("b"))).toEqual([]);
  expect(await note(draft("a", "proof-a"))).toEqual(["handled"]);
  expect(await note(draft("b"), "finish")).toEqual([
    "period",
    "period",
    "period",
  ]);
  expect(await note(draft("c"))).toEqual(["event"]);
  expect(await note(draft("a", "proof-a"))).toEqual([]);
  expect(await note(draft("c"))).toEqual([]);
  expect(await note(draft("d"))).toEqual(["event"]);
});

it.skipIf(process.platform === "win32")(
  "does not follow a redirected cursor or write in a fresh repository",
  async () => {
    const root = create();
    const path = join(root, "output/private/task-followup");
    expect((await command(root, "show")).pending).toEqual([]);
    expect(existsSync(path)).toBe(false);
    symlinkSync(join(root, "output/private/run"), path);
    await expect(command(root, "record", {})).rejects.toThrow();
    expect(existsSync(join(path, "cursor.json"))).toBe(false);
  },
);

it("labels stale or unverified history and retains the last successful time", () => {
  const git = (...args) =>
    execFileSync("git", ["--no-replace-objects", ...args], {
      stdio: "pipe",
      encoding: "utf8",
    }).trim();
  const head = git("rev-parse", "HEAD");
  const result = intake({ remote: { ...remote, main: head, prs: [] } });
  expect(result.stale).toBe(false);
  const offline = intake({ lastCheck: { main: head, checkedAt: now } });
  expect(offline.summary.join(" ")).toContain(now);
  const other = intake({ cwd: create() });
  expect(other.stale).toBe(true);
});

it("includes bare PR numbers and inherited ranges alongside links", () => {
  expect([
    ...referencedPRs(
      "[#42](https://example.invalid/pull/42) #43–#46 #47–49 和 #50",
    ),
  ]).toEqual([42, 43, 44, 45, 46, 47, 48, 49, 50]);
});

it.skipIf(process.platform === "win32")(
  "an opted-in report can load its evaluator, release the lock and deduplicate a later run",
  () => {
    const cwd = create();
    const options = { cwd, encoding: "utf8", stdio: "pipe", timeout: 10000 };
    execFileSync("git", ["init", "--quiet", "--template="], options);
    cpSync("scripts", join(cwd, "scripts"), { recursive: true });
    const tool = join(cwd, "scripts/task-followup.mjs");
    const evaluate = join(cwd, "scripts/harness-evaluation.mjs");
    execFileSync(process.execPath, [tool, "init"], options);
    const args = [
      evaluate,
      "--from",
      "2026-12-11",
      "--through",
      "2026-12-11",
      "--task",
      join(
        process.cwd(),
        "docs/evidence/2026-12-11-harness-engineering/p01-summary.json",
      ),
      "--format",
      "json",
    ];
    const cursor = join(cwd, ".git/output/private/task-followup/cursor.json");
    const evaluateOnce = () => {
      expect(
        JSON.parse(execFileSync(process.execPath, args, options)).metrics
          .measuredTaskRuns,
      ).toBe(1);
      const state = JSON.parse(readFileSync(cursor, "utf8"));
      expect(state.summaries).toHaveLength(1);
      expect(existsSync(join(cursor, "../busy"))).toBe(false);
      return state;
    };
    expect(evaluateOnce()).toEqual(evaluateOnce());
    const before = readFileSync(cursor);
    const query = execFileSync(
      process.execPath,
      [join(process.cwd(), "scripts/read-agent-task.mjs"), "P01"],
      options,
    );
    expect(query).toContain("未核为同库");
    expect(readFileSync(cursor)).toEqual(before);
  },
);

it("records the first verified seven-day update without replacing the original observation", async () => {
  const state = initial();
  const sample = {
    runId: "same",
    taskId: "P01",
    startedAt: "2026-12-01T00:00:00Z",
    observedAt: "2026-12-01T00:01:00Z",
    verification: { level: "desktop", at: "2026-12-01T00:01:00Z" },
  };
  const accept = (record) =>
    advance(state, {
      now,
      phase: "event",
      record: { harnessEvaluation: record },
    });
  expect((await accept(sample)).notices[0].key).toContain("period:rework");
  const reviewed = {
    ...sample,
    updatedAt: now,
    rework: { reopened: false, checkedThrough: now },
  };
  expect((await accept(reviewed)).notices).toEqual([]);
  expect(state.summaries[0].harnessEvaluation).toEqual(reviewed);
  const conflict = await accept({ ...reviewed, taskId: "P07" });
  expect(conflict.notices[0].action).toContain("不可用");
  expect(state.summaries[0].harnessEvaluation).toEqual(reviewed);
});

it("does not retire pending or ambiguous bot reviews, and catches a changed attempt before claiming", async () => {
  const { run: r, attempt: a, ...rest } = input;
  const review = { ...rest, kind: "review" };
  const open = { ...remote, prs: [{ ...remote.prs[0], draft: false }] };
  const state = initial();
  const job = register(state.jobs, review, "lead", now);
  const comment = (status, security = status) => {
    const part = {
      commit_sha: review.head,
      status,
      has_unresolved_findings: false,
    };
    return [
      {
        user: { login: "chatgpt-codex-connector[bot]" },
        performed_via_github_app: { slug: "chatgpt-codex-connector" },
        body:
          "<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 " +
          JSON.stringify({
            code_review: part,
            security_review: { ...part, status: security },
          }) +
          " -->",
      },
    ];
  };
  for (const [code, security, expected] of [
    ["running", "failed", "unknown"],
    ["unexpected", "running", "unknown"],
    ["queued", "unknown", "unknown"],
    ["running", "completed", "pending"],
    ["completed", "running", "pending"],
  ]) {
    expect(check(review, open, now, () => comment(code, security))).toBe(
      expected,
    );
  }
  for (const status of ["running", "in_progress", "unexpected"]) {
    await advance(state, {
      ...step,
      remote: open,
      request: () => comment(status),
    });
    expect(job.state).toBe("waiting");
    expect(job.result).toBe(status === "unexpected" ? "unknown" : undefined);
    expect(() => transition(job, "claim", "lead", now)).toThrow();
  }
  await advance(state, {
    ...step,
    remote: open,
    request: () => comment("completed"),
  });
  expect(job.result).toBe("review");
  const ci = register(state.jobs, input, "lead", now);
  await advance(state, step);
  expect(ci.state).toBe("ready");
  await advance(state, {
    ...step,
    request: () => ({ ...run, run_attempt: 3 }),
  });
  expect(ci.state).toBe("superseded");
});

it("preserves urgent findings through partial, corrected and conflicting measurement imports", async () => {
  const state = initial();
  const row = { taskId: "P01", runId: "sample" };
  const accept = (record) => advance(state, { now, phase: "event", record });
  await accept(row);
  expect(
    (await accept({ ...row, platform: "mac", issue: { kind: "permission" } }))
      .notices[0].kind,
  ).toBe("event");
  expect(state.summaries).toHaveLength(1);
  expect(state.summaries[0].platform).toBe("mac");
  for (const extra of [
    { platform: "win" },
    { harnessEvaluation: { invalid: true } },
  ]) {
    const issue = { kind: "draft", cause: extra.platform ?? "invalid" };
    const result = await accept({ ...row, ...extra, issue });
    expect(result.notices[0].kind).toBe("event");
  }
  expect(state.summaries[0].platform).toBe("mac");
});

it("waits independently on different PRs for the same user goal", () => {
  const jobs = [];
  register(jobs, input, "lead", now);
  register(
    jobs,
    { ...input, pr: 43, run: 123, head: "d".repeat(40) },
    "lead",
    now,
  );
  expect(jobs).toHaveLength(2);
  expect(() => register(jobs, { ...input, attempt: 3 }, "lead", now)).toThrow();
});
it("evaluates all existing follow-ups before emitting any notification regardless of file order", async () => {
  const a = {
    runId: "early",
    taskId: "P01",
    startedAt: "2026-12-01T00:00:00Z",
    observedAt: "2026-12-01T00:01:00Z",
    verification: { level: "desktop", at: "2026-12-01T00:01:00Z" },
  };
  const b = {
    ...a,
    runId: "later",
    updatedAt: now,
    rework: { reopened: false, checkedThrough: now },
  };
  for (const items of [
    [a, b],
    [b, a],
  ]) {
    const result = await advance(initial(), {
      now,
      phase: "event",
      batch: items.map((harnessEvaluation) => ({ harnessEvaluation })),
    });
    expect(result.notices).toEqual([]);
  }
});

it("retires a superseded baseline even if conflicts prevent a new preview", () => {
  const prs = [{ ...remote.prs[0], preview: null }];
  expect(check(input, { ...remote, prs }, now)).toBe("unknown");
  expect(check(input, { ...remote, main: input.head, prs }, now)).toBe("stale");
  expect(
    check(input, { ...remote, prs: [{ ...prs[0], head: input.base }] }, now),
  ).toBe("stale");
});

it("wakes an active executor on the first registered change, without claiming or consuming reminders", async () => {
  const root = create();
  await command(root, "init");
  const due = new Date(Date.now() + 3600000).toISOString();
  const owner = "lead";
  const data = {
    owner,
    input: {
      kind: "deadline",
      goal: "P01",
      head: input.head,
      platform: "dual",
      due,
    },
  };
  const { id } = await command(root, "watch", data);
  const until = new Date(Date.now() + 90000).toISOString();
  const pause = async () => {
    await command(root, "cancel", { id, owner });
  };
  const { waitForChange } = await import("./task-followup.mjs");
  const file = join(root, "output/private/task-followup/cursor.json");
  const original = readFileSync(file, "utf8");
  await expect(
    waitForChange(root, { owner: "other", ids: [id], until }, false),
  ).rejects.toThrow();
  await expect(
    waitForChange(root, { owner, ids: [id], until: due }, false),
  ).rejects.toThrow();
  expect(readFileSync(file, "utf8")).toBe(original);
  expect(
    (await waitForChange(root, { owner, ids: [id], until }, false, pause))
      .reason,
  ).toBe("changed");
});

it("detects an event that arrived before waiting without running a second operation", async () => {
  const root = create();
  await command(root, "init");
  const owner = "lead";
  const { id } = await command(root, "watch", {
    owner,
    input: {
      kind: "deadline",
      goal: "P01",
      platform: "dual",
      head: input.head,
      due: now,
    },
  });
  const path = join(root, "output/private/task-followup/cursor.json");
  const prior = readFileSync(path, "utf8");
  const { waitForChange } = await import("./task-followup.mjs");
  const reply = await waitForChange(
    root,
    { owner, ids: [id], until: new Date(Date.now() + 10000).toISOString() },
    false,
  );
  expect(reply.reason).toBe("changed");
  expect(reply.jobs[0]).toMatchObject({ state: "ready", result: "due" });
  expect(readFileSync(path, "utf8")).toBe(prior);
});
it("does not let a remote unknown hide a local deadline or mutate the cursor", async () => {
  const root = create();
  await command(root, "init");
  const owner = "lead",
    until = new Date(Date.now() + 30000).toISOString();
  const ci = await command(root, "watch", { owner, input });
  const deadline = await command(root, "watch", {
    owner,
    input: {
      goal: "P01",
      platform: "dual",
      head: input.head,
      kind: "deadline",
      due: now,
    },
  });
  const { waitForChange } = await import("./task-followup.mjs");
  const wait = (...ids) => waitForChange(root, { owner, ids, until }, false);
  expect((await wait(ci.id)).reason).toBe("unconfirmed");
  expect((await wait(ci.id, deadline.id)).reason).toBe("changed");
  await expect(wait(ci.id, ci.id)).rejects.toThrow();
  const token = (await command(root, "claim", { id: deadline.id, owner }))
    .claim;
  const result = await wait(deadline.id);
  expect(result.jobs[0].state).toBe("claimed");
  expect(JSON.stringify(result)).not.toContain(token);
  expect((await command(root, "show")).pending[0].state).toBe("waiting");
});

it("reads a cancellation or a due deadline even if the last sleep runs late", async () => {
  const root = create();
  await command(root, "init");
  const owner = "lead";
  const t = Date.now();
  const until = new Date(t + 60000).toISOString();
  const ids = [];
  for (const goal of ["P01", "P02"]) {
    const { id } = await command(root, "watch", {
      owner,
      input: {
        kind: "deadline",
        goal,
        platform: "dual",
        head: input.head,
        due: new Date(t + 45000).toISOString(),
      },
    });
    ids.push(id);
  }
  const { waitForChange } = await import("./task-followup.mjs");
  try {
    const result = await waitForChange(
      root,
      { owner, ids, until },
      false,
      async () => {
        await command(root, "cancel", { owner, id: ids[0] });
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(t + 61000);
      },
    );
    expect(result.reason).toBe("changed");
    expect(result.jobs.map((j) => j.state)).toEqual(["cancelled", "ready"]);
  } finally {
    vi.useRealTimers();
  }
});

it("stops before asking for runs if the snapshot used the remaining budget", async () => {
  const root = create();
  await command(root, "init");
  const owner = "lead";
  const { id } = await command(root, "watch", { owner, input });
  const t = Date.now(),
    until = new Date(t + 5000).toISOString();
  const events = await import("./task-events.mjs");
  const intake = await import("./task-intake.mjs");
  const { waitForChange } = await import("./task-followup.mjs");
  const live = vi.spyOn(intake, "readRemote").mockImplementation(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(t + 5100);
    return remote;
  });
  const probe = vi.spyOn(events, "check").mockReturnValue("success");
  try {
    const result = await waitForChange(root, { owner, ids: [id], until }, true);
    expect(result.reason).toBe("timeout");
    expect(probe).not.toHaveBeenCalled();
    expect(live.mock.calls[0][0]).toBeGreaterThan(0);
    expect(live.mock.calls[0][0]).toBeLessThanOrEqual(5000);
  } finally {
    vi.useRealTimers();
    vi.restoreAllMocks();
  }
});

it("keeps independent CI failures when a simultaneous optimization sample is excluded", async () => {
  const state = initial();
  register(state.jobs, input, "lead", now);
  const event = {
    ...step,
    request: () => ({ ...run, conclusion: "failure" }),
    record: { optimization: true, taskId: "system", runId: "trial" },
  };
  const result = await advance(state, event);
  expect(result.measurements).toMatchObject([
    { taskId: input.goal, status: "recorded", kind: "engineering" },
    { taskId: "system", status: "unrecorded", reason: "excluded" },
  ]);
  expect(result.notices.length).toBeGreaterThan(0);
  expect((await advance(state, event)).measurements[0].status).toBe(
    "duplicate",
  );
  expect(state.summaries).toHaveLength(1);
  expect(state.summaries[0].runId).toBe(identity(input) + "-failure");
});
