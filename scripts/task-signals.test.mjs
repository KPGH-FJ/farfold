import { afterEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { advance, capture, command, transaction } from "./task-followup.mjs";
import * as events from "./task-events.mjs";
import * as intake from "./task-intake.mjs";
import {
  receiptRoot,
  privateReceiptOptions,
} from "./receipt-directory.fixture.mjs";

const roots = [];
const now = "2026-12-22T07:00:00.000Z";
const fresh = () => ({
  schema: 2,
  jobs: [],
  summaries: [],
  seen: [],
  enabled: true,
});
const ids = (taskId) => ({ taskId, runId: "R-" + taskId });
const sample = (id, kind, handledBy) => ({
  ...ids(id),
  issue: { kind, cause: "case-a", handledBy },
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

it.each(["wait", "manual", "retest"])(
  "flags the first dated %s after handling and keeps the two-goal threshold across restarts",
  async (kind) => {
    let state = fresh();
    const row = (id, done = false) =>
      sample(id, kind, done ? "fix-1" : undefined);
    const records = [
      row("A"),
      row("A"),
      row("B"),
      row("B"),
      row("A", true),
      row("B", true),
      row("A"),
      { ...row("X"), optimization: true },
      row("C"),
      row("D"),
      row("D"),
    ];
    const hits = [];
    for (const [i, record] of records.entries()) {
      if (i === 6) state = JSON.parse(JSON.stringify(state));
      const result = await advance(state, {
        phase: "event",
        now: "2026-12-22T06:00:00.000Z",
        record,
      });
      for (const notice of result.notices) {
        expect(notice.kind).toBeDefined();
        if (notice.kind === "repeat") hits.push(record.taskId);
      }
    }
    expect(hits).toEqual(["B", "D"]);
    expect(state.summaries).toHaveLength(4);
    const timed = (task, run, second, handledBy) => ({
      taskId: task,
      runId: run,
      issue: {
        kind,
        cause: "case-a",
        handledBy,
        [handledBy ? "handledAt" : "occurredAt"]:
          `2026-12-22T06:00:0${second}.000Z`,
      },
    });
    const check = async (record) =>
      (await capture(state, record, now)).notices.map((n) => n.kind);
    expect(await check(timed("D", "R-D", 2, "fix-2"))).toEqual(["handled"]);
    expect(await check(row("D"))).toEqual([]);
    expect(await check(timed("old", "old", 1))).toEqual([]);
    expect(await check(timed("late", "late", 1, "fix-old"))).toEqual([]);
    expect(
      await check({ ...timed("trial", "trial", 3), optimization: true }),
    ).toEqual([]);
    const first = timed("E", "R-E", 3);
    expect(await check(first)).toEqual(["recurrence"]);
    state = JSON.parse(JSON.stringify(state));
    expect(await check(first)).toEqual([]);
    expect(await check(timed("E", "E-2", 4))).toEqual([]);
    expect(await check(timed("F", "R-F", 5))).toEqual(["repeat"]);
    expect(await check(timed("E", "R-E", 6, "fix-3"))).toEqual(["handled"]);
    expect(await check(timed("E", "E-3", 7))).toEqual(["recurrence"]);
  },
);

it("keeps backfill, uncertain order and a shared run out of first recurrence", async () => {
  const state = fresh();
  const handled = sample("A", "wait", "proof-1");
  const old = sample("old", "wait");
  await capture(state, handled, now);
  delete state.summaries[0].issue.handledAt; // Pre-upgrade receipt with its original seen key.
  state.summaries.push(old);
  const [legacy] = state.seen;
  const captureKinds = async (record, batch) =>
    (await capture(state, record, now, batch)).notices.map((n) => n.kind);
  expect(await captureKinds(old)).not.toContain("recurrence");
  const handledAt = "2026-12-21T00:00:00.000Z";
  expect(
    await captureKinds({ ...handled, issue: { ...handled.issue, handledAt } }),
  ).toEqual([]);
  expect(await captureKinds(old)).toEqual([]);
  expect(state.seen).toContain(legacy);
  const event = {
    taskId: "old",
    runId: "fresh",
    decision: "switch",
    cause: "case-a",
    occurredAt: now,
  };
  for (const change of [
    { cause: "unknown" },
    { cause: "other" },
    { decision: "expected" },
    {
      decision: "expected",
      issue: { kind: "wait", cause: "case-a", occurredAt: now },
    },
    { decision: "help" },
    { occurredAt: undefined },
    { occurredAt: handledAt },
  ])
    expect(
      await captureKinds({
        ...event,
        ...change,
        runId: "run-" + state.summaries.length,
      }),
    ).not.toContain("recurrence");
  expect(
    await captureKinds(event, [{ ...event, taskId: "shared" }]),
  ).not.toContain("recurrence");
  expect(
    await captureKinds({
      ...event,
      runId: "new-risk",
      issue: { kind: "permission" },
    }),
  ).toContain("event");
  const confirmed = {
    taskId: "P02",
    runId: "confirmed",
    observedAt: now,
    workflow: { occurredAt: now },
  };
  for (const wait of ["approval", "scheduled"]) {
    const harnessEvaluation = {
      ...confirmed,
      runId: wait,
      workflow: { occurredAt: now, wait },
    };
    expect(
      await captureKinds({
        harnessEvaluation,
        issue: { kind: "wait", cause: "case-a" },
      }),
    ).toEqual([]);
  }
  const future = "2026-12-23T00:00:00.000Z";
  const premature = {
    harnessEvaluation: {
      ...confirmed,
      observedAt: future,
      workflow: { occurredAt: future },
    },
    issue: { kind: "wait", cause: "case-a" },
  };
  expect((await capture(state, premature, now)).measurements[0].status).toBe(
    "unrecorded",
  );
  const conflict = {
    harnessEvaluation: confirmed,
    issue: { kind: "wait", cause: "case-a", occurredAt: handledAt },
  };
  expect((await capture(state, conflict, now)).measurements[0].status).toBe(
    "unrecorded",
  );
  expect(
    await captureKinds({
      harnessEvaluation: confirmed,
      issue: { kind: "wait", cause: "case-a" },
    }),
  ).toEqual(["recurrence", "repeat"]);
});

it("uses the latest handling for late evidence and never opens a second cycle on a shared receipt", async () => {
  const state = fresh();
  const row = (taskId, runId, second, receipt) => ({
    taskId,
    runId,
    issue: {
      kind: "manual",
      cause: "same",
      handledBy: receipt,
      [receipt ? "handledAt" : "occurredAt"]:
        second && `2026-12-22T06:00:0${second}.000Z`,
    },
  });
  const send = async (...args) =>
    (await capture(state, row(...args), now)).notices.filter(
      (n) => n.kind === "recurrence",
    );
  await send("A", "one", 1, "fix-1");
  await send("B", "two");
  await send("B", "three");
  await send("C", "four", 4, "fix-2");
  expect(await send("B", "two", 2)).toEqual([]);
  expect(await send("B", "three", 5)).toMatchObject([
    { link: { previous: { taskId: "C", runId: "four" } } },
  ]);
  await send("D", "four", 4, "fix-2");
  expect(await send("B", "five", 6)).toEqual([]);
  const invalid = row("A", "bad", 2, "bad");
  invalid.issue.occurredAt = now;
  expect((await capture(state, invalid, now)).measurements[0].status).toBe(
    "unrecorded",
  );
});

it("distinguishes a blocked retry on legacy cursors without duplicating the original work", async () => {
  const state = fresh();
  const old = {
    ...ids("P01"),
    issue: { kind: "retest", cause: "already-verified" },
    owner: "tools",
  };
  state.summaries.push(old);
  const result = await capture(
    state,
    { ...ids("P01"), decision: "reuse", cause: "already-verified" },
    now,
  );
  expect(result.measurements).toMatchObject([
    { kind: "retry-blocked", status: "duplicate" },
  ]);
  expect(result.issues).toMatchObject([{ owner: "tools", blocked: true }]);
  expect(state.summaries).toEqual([old]);
});

// Every call starts a fresh process in a distinct Git common directory.
// No change to the caller's cursor or network access is needed.
function standalone() {
  // On Windows, let Git descendants inherit the fixture's private ACL
  // instead of whatever grants happen to be present on TEMP.
  const cwd = join(
    receiptRoot(roots, { privateRun: true }),
    "output/private/run",
  );
  const options = { cwd, encoding: "utf8", stdio: "pipe", timeout: 20_000 };
  execFileSync("git", ["init", "--quiet", "--template="], options);
  cpSync("scripts", join(cwd, "scripts"), { recursive: true });
  const run = (cmd, data = {}) =>
    JSON.parse(
      execFileSync(process.execPath, ["scripts/task-followup.mjs", cmd], {
        ...options,
        input: JSON.stringify(data),
      }),
    );
  run("init");
  const root = join(cwd, ".git");
  return {
    cwd,
    run,
    root,
    file: join(root, "output/private/task-followup/cursor.json"),
  };
}

it(
  "recovers unacknowledged reports after CLI exit and keeps read, owner and proof distinct",
  { timeout: process.platform === "win32" ? 180000 : 15000 },
  () => {
    const { run, file } = standalone();
    const decision = (taskId, decision = "reuse") => ({
      ...ids(taskId),
      decision,
      cause: "case-a",
      detail: "not-for-the-cursor",
    });
    run("record", decision("normal", "expected"));
    run("finish", decision("A"));
    const hit = run("record", decision("B")).notices;
    expect(hit.map((n) => n.kind)).toEqual(["repeat"]);
    const before = readFileSync(file);
    expect(() => run("init")).toThrow();
    expect(run("show").issues).toMatchObject(
      ["A", "B"].map((taskId) => ({
        ...ids(taskId),
        kind: "retest",
        read: false,
        status: "reported",
      })),
    );
    expect(readFileSync(file)).toEqual(before);
    expect(before.toString()).not.toContain("not-for-the-cursor");
    expect(run("ack", ids("A")).issues[0]).toMatchObject({
      read: true,
      status: "reported",
    });
    for (const id of ["A", "B"]) {
      const { issues } = run("ack", { ...ids(id), owner: "tools" });
      expect(issues.find((row) => row.taskId === id)).toMatchObject({
        read: true,
        status: "assigned",
        owner: "tools",
      });
      expect(() => run("ack", { ...ids(id), owner: "other" })).toThrow();
      run("record", sample(id, "retest", "proof"));
    }
    expect(
      run("show").issues.every(
        (row) => row.status === "recorded" && row.owner === "tools",
      ),
    ).toBe(true);
    expect(run("record", decision("A")).notices).toEqual([]);
    expect(run("record", decision("C", "switch")).notices).toEqual([]);
    const again = run("finish", decision("D", "help"));
    expect(again.notices.filter((n) => n.kind === "repeat")).toMatchObject([
      { action: expect.stringContaining("复发") },
    ]);
    expect(again.issues.slice(-2)).toMatchObject([
      { kind: "wait", read: false },
      { kind: "manual", read: false },
    ]);
  },
);

it(
  "requires a scoped review with both observations before hiding an issue in the task CLI",
  { timeout: process.platform === "win32" ? 180000 : 20000 },
  () => {
    const { cwd, root, run, file } = standalone();
    for (const path of [
      "plans",
      "docs/specs",
      "docs/agent-access-requirements.md",
      "docs/status.md",
    ])
      cpSync(path, join(cwd, path), { recursive: true });
    const readTask = (record) =>
      execFileSync(
        process.execPath,
        [
          "scripts/read-agent-task.mjs",
          "P02",
          record ? "--record" : "--read-only",
        ],
        {
          cwd,
          input: record && JSON.stringify(record),
          encoding: "utf8",
          stdio: "pipe",
          timeout: 20000,
        },
      );
    const assigned = { ...ids("P02"), owner: "tools" };
    const proof = {
      ...assigned,
      kind: "retest",
      cause: "case-a",
      handledBy: "proof-1",
      reviewer: "review",
      candidate: "b".repeat(40),
      regression: {
        id: "duplicate",
        expected: "one",
        before: "two",
        after: "one",
      },
      control: { id: "distinct", expected: "two", before: "two", after: "two" },
    };
    const save = (document) => {
      const bytes = JSON.stringify(document);
      const proofSha256 = createHash("sha256").update(bytes).digest("hex");
      const path = join(
        root,
        "output/private/task-followup/fix-" + proofSha256 + ".json",
      );
      writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
      return { path, ack: { ...assigned, proofSha256 } };
    };
    const { path, ack } = save(proof);
    const original = sample("P02", "retest", "proof-1");
    original.issue.handledAt = "2026-12-21T05:00:00.000Z";
    run("record", original);
    expect(run("show").issues[0].status).toBe("recorded");
    expect(readTask()).toContain("待复核 P02");
    expect(() => run("ack", ack)).toThrow(); // Not previously assigned.
    run("ack", assigned);
    const before = readFileSync(file);
    for (const change of [
      { taskId: "P03" },
      { runId: "R-other" },
      { handledBy: "another-proof" },
      { owner: "someone-else" },
      { reviewer: "tools" },
      { regression: { ...proof.regression, before: "one" } },
      { control: { ...proof.control, after: "one" } },
      { control: undefined },
    ])
      expect(() => run("ack", save({ ...proof, ...change }).ack)).toThrow();
    expect(() => run("ack", { ...ack, proofSha256: "0".repeat(64) })).toThrow();
    expect(readFileSync(file)).toEqual(before);
    expect(run("ack", ack).issues[0].status).toBe("verified");
    const verified = readFileSync(file);
    expect(run("show").issues[0].status).toBe("verified");
    expect(readTask()).not.toContain("待复核 P02");
    expect(run("ack", ack).issues[0].status).toBe("verified");
    expect(readFileSync(file)).toEqual(verified);
    writeFileSync(path, JSON.stringify(proof) + "\n");
    expect(run("show").issues[0].status).toBe("recorded");
    expect(readTask()).toContain("待复核 P02");
    expect(() => run("ack", ack)).toThrow();
    expect(readFileSync(file)).toEqual(verified);

    const next = {
      taskId: "P02",
      runId: "next",
      decision: "reuse",
      cause: "case-a",
      occurredAt: now,
    };
    expect(readTask(next)).toContain("疑似复发，核原件");
    const after = readFileSync(file);
    const view = run("show");
    expect(view.issues).toMatchObject([
      { ...assigned, status: "recorded" },
      {
        runId: "next",
        status: "reported",
        read: false,
        previous: { ...assigned, handledBy: "proof-1" },
      },
    ]);
    expect(view.issues[1].owner).toBeUndefined();
    expect(readTask()).toContain("查前次 P02/R-P02 处置 proof-1 原主责 tools");
    expect(readTask()).not.toContain("疑似复发");
    expect(readFileSync(file)).toEqual(after);
    expect(run("finish", next).measurements).toMatchObject([
      { status: "duplicate" },
    ]);
    expect(
      run("record", { ...next, taskId: "P03", runId: "next-2" }).notices.map(
        (n) => n.kind,
      ),
    ).toEqual(["repeat"]);
  },
);

it("isolates host decisions from unrelated due waits, keeps unknown causes and excludes self-evaluation", async () => {
  const state = fresh();
  const job = events.register(
    state.jobs,
    {
      kind: "deadline",
      head: "a".repeat(40),
      platform: "win",
      goal: "P01",
      due: now,
    },
    "lead",
    now,
  );
  for (const id of ["A", "B"]) {
    expect(
      (await capture(state, { ...ids(id), decision: "help" }, now)).notices,
    ).toEqual([]);
  }
  expect(
    (
      await capture(
        state,
        { ...sample("X", "manual"), optimization: true },
        now,
      )
    ).issues,
  ).toHaveLength(2);
  expect((await capture(state, sample("A", "manual"), now)).notices).toEqual(
    [],
  );
  expect(
    (await capture(state, sample("B", "manual"), now)).notices,
  ).toMatchObject([{ kind: "repeat" }]);
  expect(
    (await capture(state, { ...ids("A"), decision: "help" }, now)).notices,
  ).toEqual([]);
  expect(state.summaries[0].issue.cause).toBe("case-a");
  expect(job.state).toBe("waiting");
});

it(
  "does not let the original queue CLI act as a second dispatcher",
  privateReceiptOptions,
  async () => {
    const root = receiptRoot(roots, { privateRun: true });
    await command(root, "init");
    const owner = "lead";
    const input = {
      kind: "deadline",
      head: "a".repeat(40),
      platform: "mac",
      goal: "P01",
      due: now,
    };
    const id = events.identity(input);
    const host = { paused: true, version: "A", lastCheck: now };
    const update = (fn) => transaction(root, "write", (state) => fn(state));
    await update((state) => {
      state.schema = 3;
      state.host = { ...host, active: true, privateValue: "hidden" };
      events.register(state.jobs, input, owner, now).host = {
        operation: "test",
      };
    });
    expect((await command(root, "show")).host).toEqual(host);
    const scan = await command(root, "scan");
    expect(scan.host).toEqual(host);
    expect(scan.pending[0].state).toBe("waiting");
    await expect(command(root, "watch", { owner, input })).rejects.toThrow();
    await expect(command(root, "cancel", { owner, id })).rejects.toThrow();
    await update((state) => events.observe(state.jobs[0], "due", now));
    await expect(command(root, "claim", { owner, id })).rejects.toThrow();
    const claim = await update((state) =>
      events.transition(state.jobs[0], "claim", owner, now),
    );
    await expect(command(root, "done", { owner, id, claim })).rejects.toThrow();
    await expect(
      command(root, "recover", {
        owner,
        id,
        revision: 1,
        input,
        outcome: "unknown",
      }),
    ).rejects.toThrow();
    expect((await command(root, "show")).pending[0].state).toBe("claimed");
    await update((state) => {
      expect(state.schema).toBe(3);
      state.host.active = false;
    });
    expect((await command(root, "show")).host).toBeUndefined();
  },
);

it(
  "releases the cursor during network checks and rejects an intervening cancellation",
  { timeout: process.platform === "win32" ? 90000 : 15000 },
  async () => {
    const { run, root } = standalone();
    const owner = "lead";
    const input = {
      kind: "ci",
      goal: "P01",
      platform: "dual",
      head: "a".repeat(40),
      base: "b".repeat(40),
      preview: "c".repeat(40),
      pr: 42,
      run: 123,
      attempt: 1,
    };
    const unlocked = () =>
      expect(existsSync(join(root, "output/private/task-followup/busy"))).toBe(
        false,
      );
    vi.spyOn(intake, "readRemote").mockImplementation(() => {
      unlocked();
      return { main: input.base, checkedAt: now, prs: [] };
    });
    const check = vi.spyOn(events, "check").mockImplementation(() => {
      unlocked();
      return "success";
    });
    const { id, state } = await command(root, "watch", { input, owner }, true);
    expect(state).toBe("ready");
    check.mockImplementationOnce(() => {
      unlocked();
      expect(run("cancel", { id, owner }).state).toBe("cancelled");
      return "success";
    });
    await expect(command(root, "claim", { id, owner }, true)).rejects.toThrow();
    expect(run("show").pending).toEqual([]);
    expect(check).toHaveBeenCalledTimes(2);
  },
);

it(
  "captures locally with an explicit readback, preserving unrelated due events, paused reports and both incidents",
  privateReceiptOptions,
  async () => {
    const root = receiptRoot(roots, { privateRun: true });
    const item = { ...ids("A"), decision: "help", cause: "setup" };
    expect((await command(root, "capture", item)).measurements).toMatchObject([
      { status: "unrecorded", reason: "unregistered" },
    ]);
    await command(root, "init");
    const input = {
      kind: "deadline",
      head: "a".repeat(40),
      platform: "mac",
      goal: "P01",
      due: now,
    };
    await transaction(root, "write", (state) => {
      events.register(state.jobs, input, "lead", now);
      state.summaries.push({
        harnessEvaluation: {
          ...ids("P01"),
          startedAt: "2026-01-01T00:00:00Z",
          observedAt: now,
          verification: { level: "installed", at: "2026-01-01T00:01:00Z" },
        },
      });
    });
    const before = await command(root, "show");
    const first = await command(root, "capture", item);
    expect(first.measurements).toEqual([
      { ...ids("A"), status: "recorded", kind: "manual", cause: "setup" },
    ]);
    expect(first.notices).toEqual([]);
    expect((await command(root, "capture", item)).measurements[0].status).toBe(
      "duplicate",
    );
    const next = { ...ids("A"), issue: { kind: "draft", cause: "lost" } };
    await command(root, "pause");
    expect((await command(root, "capture", next)).measurements).toMatchObject([
      { status: "unrecorded", reason: "paused" },
    ]);
    await command(root, "resume");
    expect((await command(root, "capture", next)).notices).toMatchObject([
      { kind: "event" },
    ]);
    const other = { ...next, taskId: "B" };
    await command(root, "capture", other);
    const late = { ...ids("A"), issue: { kind: "draft", cause: "other" } };
    expect((await command(root, "capture", late)).measurements[0].status).toBe(
      "recorded",
    );
    const saved = await command(root, "show");
    expect(saved.pending).toEqual(before.pending);
    expect(
      saved.issues.map((row) => [row.taskId, row.kind, row.cause]),
    ).toEqual([
      ["A", "manual", "setup"],
      ["A", "draft", "lost"],
      ["B", "draft", "lost"],
      ["A", "draft", "other"],
    ]);
    await expect(command(root, "ack", ids("A"))).rejects.toThrow();
    await command(root, "ack", {
      ...ids("A"),
      kind: "draft",
      cause: "lost",
      owner: "tools",
    });
    await expect(
      command(root, "ack", { ...ids("B"), runId: next.runId, owner: "other" }),
    ).rejects.toThrow();
    const report = await command(root, "capture", { ...next, reminders: -1 });
    expect(report.measurements[0]).toMatchObject({
      status: "unrecorded",
      reason: "invalid-or-conflicting",
    });
    expect((await command(root, "show")).issues.map((x) => x.read)).toEqual([
      false,
      true,
      false,
      false,
    ]);
    expect(
      (await command(root, "scan")).notices.some((x) =>
        x.key?.startsWith("period:rework:"),
      ),
    ).toBe(true);
  },
);

it(
  "backfills only the paused failed observation and leaves an unrelated deadline pending on resume",
  privateReceiptOptions,
  async () => {
    const root = receiptRoot(roots, { privateRun: true });
    await command(root, "init");
    const owner = "lead";
    const input = {
      kind: "main",
      goal: "P01",
      platform: "dual",
      head: "a".repeat(40),
      merge: "b".repeat(40),
      pr: 42,
      run: 1,
      attempt: 2,
    };
    await command(root, "pause");
    vi.spyOn(intake, "readRemote").mockReturnValue({
      main: "c".repeat(40),
      prs: [],
      checkedAt: now,
    });
    vi.spyOn(events, "check").mockReturnValue("failure");
    const result = await command(root, "watch", { owner, input }, true);
    expect(result.measurements[0]).toMatchObject({
      status: "unrecorded",
      reason: "paused",
    });
    await transaction(root, "write", (s) =>
      events.register(
        s.jobs,
        {
          kind: "deadline",
          goal: "P02",
          head: input.head,
          platform: "mac",
          due: now,
        },
        owner,
        now,
      ),
    );
    expect((await command(root, "resume")).measurements).toMatchObject([
      { status: "recorded", kind: "engineering" },
    ]);
    expect((await command(root, "resume")).measurements).toEqual([]);
    const saved = await command(root, "show");
    expect(saved.issues).toHaveLength(1);
    expect(saved.pending[0].state).toBe("waiting");
  },
);

it(
  "requires the independently reviewed recovery original and reopens after its loss",
  privateReceiptOptions,
  async () => {
    const root = receiptRoot(roots, { privateRun: true });
    await command(root, "init");
    const report = sample("A", "external", "restored");
    await command(root, "capture", report);
    const assigned = { ...ids("A"), owner: "tools" };
    await command(root, "ack", assigned);
    const save = (prefix, value) => {
      const bytes = JSON.stringify(value);
      const sha = createHash("sha256").update(bytes).digest("hex");
      const file = join(
        root,
        "output/private/task-followup",
        prefix + "-" + sha + ".json",
      );
      writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
      return { file, sha };
    };
    const original = save("recovery", { outcome: "ok" });
    const proof = save("fix", {
      ...assigned,
      ...report.issue,
      reviewer: "independent",
      restoredAt: "2026-01-01T00:00:00.000Z",
      recoverySha256: original.sha,
    });
    expect(
      (await command(root, "ack", { ...assigned, proofSha256: proof.sha }))
        .issues[0].status,
    ).toBe("verified");
    writeFileSync(original.file, "changed");
    expect((await command(root, "show")).issues[0].proofUnavailable).toBe(true);
  },
);

it.each(["P01", "P02"])(
  "rejects inconsistent measurements on a shared run for %s but surfaces the incident",
  async (taskId) => {
    const state = fresh();
    const row = (id, machineSeconds, kind, observedAt = now) => ({
      harnessEvaluation: {
        taskId: id,
        runId: "shared",
        observedAt,
        workflow: { machineSeconds },
      },
      issue: { kind, cause: "shared-fault" },
    });
    expect(
      (await capture(state, row("P01", 42, "manual"), now)).measurements[0]
        .status,
    ).toBe("recorded");
    const bad = await capture(state, row(taskId, 84, "permission"), now);
    expect(bad.measurements[0]).toMatchObject({
      status: "unrecorded",
      reason: "invalid-or-conflicting",
    });
    expect(bad.notices).toContainEqual(
      expect.objectContaining({ kind: "event" }),
    );
    const skew = await capture(
      state,
      row(taskId, 42, "retest", "2026-12-22T06:00:00.000Z"),
      now,
    );
    expect(skew.measurements[0].status).toBe("unrecorded");
    expect(state.summaries).toHaveLength(1);
    expect(
      (await capture(state, row(taskId, 42, "permission"), now)).measurements[0]
        .status,
    ).toBe("recorded");
    expect(
      (await capture(state, row(taskId, 42, "permission"), now)).measurements[0]
        .status,
    ).toBe("duplicate");
  },
);

it("leaves earlier unrelated safety notices unread during local capture", async () => {
  const state = fresh();
  state.summaries.push(sample("old", "permission"));
  expect(
    (await capture(state, { ...ids("new"), decision: "help" }, now)).notices,
  ).toEqual([]);
  expect(state.seen).toEqual([]);
  expect((await advance(state, { phase: "event", now })).notices).toMatchObject(
    [{ kind: "event" }],
  );
});

it(
  "shows process evidence without new receipts or duplicate engineering attempts",
  privateReceiptOptions,
  async () => {
    const root = receiptRoot(roots, { privateRun: true });
    expect((await command(root, "show")).process).toBeNull();
    await command(root, "init");
    await transaction(root, "write", async (state) => {
      const input = {
        kind: "ci",
        goal: "P01",
        platform: "mac",
        head: "a".repeat(40),
        base: "b".repeat(40),
        preview: "c".repeat(40),
        pr: 1,
        run: 41,
        attempt: 1,
      };
      const job = events.register(state.jobs, input, "lead", now);
      events.register(state.jobs, { ...input, goal: "P02" }, "lead", now);
      events.observe(job, "failure", now);
      events.register(state.jobs, { ...input, pr: 2, run: 42 }, "lead", now);
      state.foreground = [
        { goal: "P02", status: "claimed" },
        { goal: "P03", status: "unknown" },
        { goal: "P04", status: "done" },
      ];
      const failure = (taskId, runId) => ({
        taskId,
        runId,
        issue: { kind: "engineering" },
      });
      const rows = [
        failure("P01", job.id + "-failure"),
        failure("P02", job.id + "-failure"),
        failure("P01", "delivery-41-1"),
        failure("P02", "delivery-41-2"),
        {
          taskId: "P02",
          runId: "blocked",
          decision: "reuse",
          cause: "already-verified",
        },
        { taskId: "P02", runId: "normal", decision: "expected" },
        {
          taskId: "P02",
          runId: "needed",
          decision: "expected",
          issue: { kind: "retest" },
        },
        {
          taskId: "P02",
          runId: "extra",
          decision: "reuse",
          cause: "avoidable",
        },
      ];
      for (const row of rows) await capture(state, row, now);
    });
    const file = join(root, "output/private/task-followup/cursor.json");
    const before = readFileSync(file, "utf8");
    const view = await command(root, "show");
    expect(view.process).toMatchObject({
      activeTasks: 3,
      waitingJobs: 1,
      observedIds: 6,
      engineering: 2,
      engineeringTasks: 2,
      blockedRetry: 1,
      requiredRegression: 1,
      repeatedWork: 1,
    });
    expect(view.issues).toHaveLength(6);
    expect(readFileSync(file, "utf8")).toBe(before);

    // A broken registration cannot hide the original reports or guess a total.
    await transaction(root, "write", (state) => {
      state.jobs[0].input.attempt = 3;
    });
    const damaged = await command(root, "show");
    expect(damaged.process).toBeNull();
    expect(damaged.issues).toEqual(view.issues);
  },
);
