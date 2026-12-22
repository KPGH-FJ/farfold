import { afterEach, expect, it, vi } from "vitest";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  receiptRoot,
  privateReceiptOptions,
} from "./receipt-directory.fixture.mjs";
import {
  command,
  advance,
  transaction,
  waitForChange,
} from "./task-followup.mjs";
import { register, transition } from "./task-events.mjs";
import * as intake from "./task-intake.mjs";
import * as events from "./task-events.mjs";

const roots = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0))
    rmSync(root, { force: true, recursive: true });
});
const now = "2026-12-21T00:02:00.000Z";
const owner = "lead";
const ci = {
  kind: "ci",
  goal: "P01",
  platform: "dual",
  head: "a".repeat(40),
  base: "b".repeat(40),
  preview: "c".repeat(40),
  pr: 42,
  run: 101,
  attempt: 2,
};
const remote = {
  main: ci.base,
  checkedAt: now,
  prs: [{ ...ci, number: ci.pr }],
};
const first = { goal: "P01", platform: "dual" };
const second = { goal: "P07", platform: "windows" };
const receiptSha256 = "ad".repeat(32);

it("checks one engineering attempt once across goals, preserving independent references", async () => {
  const state = { seen: [], jobs: [], summaries: [], enabled: true };
  const job = register(state.jobs, ci, owner, now);
  for (let n = 0; n < 2; n++)
    expect(register(state.jobs, { ...ci, ...second }, owner, now)).toBe(job);
  const request = vi.fn(() => ({
    id: ci.run,
    run_attempt: ci.attempt,
    event: "pull_request",
    path: ".github/workflows/delivery.yml",
    head_sha: ci.head,
    pull_requests: [
      { number: ci.pr, base: { sha: ci.base }, head: { sha: ci.head } },
    ],
    status: "completed",
    conclusion: "success",
  }));
  const r = await advance(state, {
    phase: "start",
    live: true,
    remote,
    now,
    request,
  });
  expect(request).toHaveBeenCalledTimes(1);
  expect(r.pending).toHaveLength(1);
  expect(r.pending[0].targets).toEqual([first, second]);
  expect(state.summaries).toEqual([]);
  const claim = transition(job, "claim", owner, now);
  expect(() =>
    transition(
      register(state.jobs, { ...ci, ...second }, owner, now),
      "claim",
      owner,
      now,
    ),
  ).toThrow();
  expect(() =>
    register(state.jobs, { ...ci, ...second, attempt: 3 }, owner, now),
  ).toThrow();
  expect(() =>
    register(state.jobs, { ...ci, ...second }, "other", now),
  ).toThrow();
  for (const changed of [
    { pr: 41 },
    { head: ci.base },
    { base: ci.preview },
    { preview: ci.head },
  ]) {
    expect(() =>
      register(state.jobs, { ...ci, ...changed, goal: "P02" }, owner, now),
    ).toThrow();
  }
  transition(job, "done", owner, now, claim);
  expect(register(state.jobs, { ...ci, goal: "P08" }, owner, now).state).toBe(
    "done",
  );
  expect(
    register(state.jobs, { ...ci, ...second, attempt: 3 }, owner, now).id,
  ).not.toBe(job.id);
});

const deadline = {
  kind: "deadline",
  ...first,
  head: ci.head,
  due: "2026-01-01T00:00:00.000Z",
};
async function interrupt(input = deadline) {
  const root = receiptRoot(roots, { privateRun: true });
  await command(root, "init");
  const { id } = await command(
    root,
    "watch",
    { owner, input },
    input.kind === "ci",
  );
  const { claim } = await command(
    root,
    "claim",
    { id, owner },
    input.kind === "ci",
  );
  const {
    pending: [job],
  } = await command(root, "show");
  expect(job).not.toHaveProperty("claim");
  return { root, claim, data: { id, owner, input, revision: job.revision } };
}

it(
  "an interrupted owner can rotate only the inspected claim on evidence of non-execution",
  privateReceiptOptions,
  async () => {
    const { root, claim, data } = await interrupt();
    const retry = {
      ...data,
      outcome: "not-started",
      receiptSha256,
      authorized: true,
    };
    for (const change of [
      { owner: "other" },
      { input: { ...deadline, head: ci.base } },
      { receiptSha256: "" },
      { authorized: undefined },
      { revision: undefined },
    ])
      await expect(
        command(root, "recover", { ...retry, ...change }),
      ).rejects.toThrow();
    const path = join(root, "output/private/task-followup/cursor.json");
    const prior = readFileSync(path);
    expect(JSON.stringify(await command(root, "show"))).not.toContain(claim);
    expect(readFileSync(path)).toEqual(prior);
    const next = await command(root, "recover", retry);
    expect(next.claim).toBeTruthy();
    expect(next.claim).not.toBe(claim);
    await expect(command(root, "recover", retry)).rejects.toThrow();
    // Changing only the revision cannot turn old evidence into a fresh check.
    await expect(
      command(root, "recover", {
        ...retry,
        revision: next.pending[0].revision,
      }),
    ).rejects.toThrow();
    await expect(command(root, "done", { ...data, claim })).rejects.toThrow();
    expect(
      (await command(root, "done", { ...data, claim: next.claim })).state,
    ).toBe("done");
  },
);

it(
  "wait hides the earlier CI result after an interrupted action is frozen",
  privateReceiptOptions,
  async () => {
    vi.spyOn(intake, "readRemote").mockReturnValue(remote);
    vi.spyOn(events, "check").mockReturnValue("success");
    const { root, claim, data } = await interrupt(ci);
    const { id } = data;
    const wait = () =>
      waitForChange(
        root,
        {
          owner,
          ids: [id],
          until: new Date(Date.now() + 10000).toISOString(),
        },
        true,
      );
    expect((await wait()).jobs).toEqual([
      { id, state: "claimed", result: "success" },
    ]);
    await command(root, "recover", { ...data, outcome: "unknown" });
    const file = join(root, "output/private/task-followup/cursor.json");
    const before = readFileSync(file);
    const frozen = { id, state: "unverified", result: "unknown" };
    expect((await command(root, "show")).pending[0]).toMatchObject(frozen);
    expect(await wait()).toEqual({ reason: "changed", jobs: [frozen] });
    expect(readFileSync(file)).toEqual(before);
    await expect(command(root, "done", { owner, id, claim })).rejects.toThrow();
  },
);

it(
  "freezes an unknown action and closes only after the original receipt is found",
  privateReceiptOptions,
  async () => {
    const { root, claim, data } = await interrupt();
    const frozen = await command(root, "recover", {
      ...data,
      outcome: "unknown",
    });
    expect(frozen.state).toBe("unverified");
    expect(frozen.claim).toBeUndefined();
    expect(frozen.pending[0].result).toBe("unknown");
    for (const op of ["claim", "done", "cancel"])
      await expect(command(root, op, { ...data, claim })).rejects.toThrow();
    const confirm = {
      ...data,
      revision: frozen.pending[0].revision,
      outcome: "completed",
    };
    await expect(command(root, "recover", confirm)).rejects.toThrow();
    const closed = await command(root, "recover", {
      ...confirm,
      receiptSha256,
    });
    expect(closed.state).toBe("done");
    expect(closed.claim).toBeUndefined();
    expect(
      (await command(root, "watch", { input: deadline, owner })).state,
    ).toBe("done");
  },
);

it.each([
  ["revoked", "cancelled"],
  ["changed", "superseded"],
])(
  "retains %s instead of reissuing a claim",
  privateReceiptOptions,
  async (outcome, expected) => {
    const { root, claim, data } = await interrupt();
    expect((await command(root, "recover", { ...data, outcome })).state).toBe(
      expected,
    );
    await expect(command(root, "done", { ...data, claim })).rejects.toThrow();
    expect(
      (await command(root, "watch", { input: deadline, owner })).state,
    ).toBe(expected);
  },
);

it(
  "requires fresh matching remote evidence before resuming a CI claim",
  privateReceiptOptions,
  async () => {
    vi.spyOn(intake, "readRemote").mockReturnValue(remote);
    const check = vi.spyOn(events, "check").mockReturnValue("success");
    const { root, claim, data } = await interrupt(ci);
    const req = {
      ...data,
      outcome: "not-started",
      authorized: true,
      receiptSha256,
    };
    await expect(command(root, "recover", req)).rejects.toThrow();
    for (const result of ["unknown", "offline", "stale"]) {
      check.mockReturnValue(result);
      const resultRow = await command(root, "recover", req, true);
      expect(resultRow.claim).toBeUndefined();
      expect(resultRow.state).toBe(
        result === "stale" ? "superseded" : "unverified",
      );
      await expect(command(root, "done", { ...data, claim })).rejects.toThrow();
      req.revision = resultRow.pending[0]?.revision;
    }
    expect(
      (await command(root, "watch", { input: { ...ci, ...second }, owner }))
        .state,
    ).toBe("superseded");
  },
);

it("binds handling to the original incident once and rejects conflicting or unscoped evidence", async () => {
  const state = { seen: [], jobs: [], summaries: [], enabled: true };
  const record = { taskId: "P01", runId: "one" };
  const issue = { kind: "draft", cause: "cold" };
  const accept = (data) =>
    advance(state, { now, phase: "event", record: { ...record, issue: data } });
  await accept(issue);
  await accept({ ...issue, handledBy: "review1" });
  await accept(issue);
  expect(state.summaries[0].issue.handledBy).toBe("review1");
  expect(
    (await accept({ ...issue, handledBy: "review2" })).notices.at(-1).action,
  ).toContain("不可用");
  expect(state.summaries[0].issue.handledBy).toBe("review1");
  for (const bad of [
    { kind: "draft" },
    { kind: "draft", cause: "unknown" },
    { ...issue, handledBy: "bad/path" },
    { ...issue, handledBy: "not.receipt" },
  ]) {
    record.runId += "1";
    expect(
      (await accept({ handledBy: "review", ...bad })).notices.at(-1).action,
    ).toContain("不可用");
  }
  expect(state.summaries).toHaveLength(1);
});

it(
  "returns the same intake summary when a task finishes or scans without touching live services",
  privateReceiptOptions,
  async () => {
    const root = receiptRoot(roots, { privateRun: true });
    const probe = vi
      .spyOn(intake, "intake")
      .mockReturnValue({ summary: ["test"], stale: true });
    vi.spyOn(intake, "readRemote").mockReturnValue(remote);
    await command(root, "init");
    for (const op of ["finish", "scan"]) {
      const result = await command(
        root,
        op,
        { taskId: "P01", runId: "one" },
        true,
      );
      expect(result.summary).toEqual(["test"]);
      expect(probe.mock.calls.at(-1)[0].remote).toEqual(remote);
    }
    expect(probe).toHaveBeenCalledTimes(2);
  },
);

it(
  "preserves legacy ids and blocks ambiguous parallel claims until the owner resolves them",
  privateReceiptOptions,
  async () => {
    const root = receiptRoot(roots, { privateRun: true });
    await command(root, "init");
    const a = register([], ci, owner, now);
    const b = register([], { ...ci, ...second }, owner, now);
    for (const job of [a, b]) events.observe(job, "success", now);
    const token = transition(a, "claim", owner, now);
    delete a.revision;
    await transaction(root, "write", async (state) => state.jobs.push(a, b));
    const listed = (await command(root, "show")).pending;
    expect(listed.map((x) => x.id)).toEqual([a.id, b.id]);
    expect(listed[0].revision).toBe(0);
    vi.spyOn(intake, "readRemote").mockReturnValue(remote);
    vi.spyOn(events, "check").mockReturnValue("success");
    await expect(
      command(root, "claim", { id: b.id, owner }, true),
    ).rejects.toThrow();
    await command(root, "cancel", { id: b.id, owner });
    const resumed = await command(
      root,
      "recover",
      {
        owner,
        id: a.id,
        input: ci,
        revision: 0,
        outcome: "not-started",
        receiptSha256,
        authorized: true,
      },
      true,
    );
    expect(resumed.claim).toBeTruthy();
    expect(resumed.claim).not.toBe(token);
    await expect(
      command(root, "done", { id: a.id, owner, claim: token }),
    ).rejects.toThrow();
    await command(root, "done", { id: a.id, owner, claim: resumed.claim });
    expect((await command(root, "show")).pending).toEqual([]);
  },
);

it("never reuses offline completion evidence to authorize a fresh claim", () => {
  const job = register([], ci, owner, now);
  events.observe(job, "success", now);
  transition(job, "claim", owner, now);
  const proof = {
    id: job.id,
    owner,
    input: ci,
    outcome: "completed",
    revision: job.revision,
    receiptSha256,
  };
  events.recover(job, proof, now, "offline");
  expect(job.state).toBe("unverified");
  expect(() =>
    events.recover(
      job,
      {
        ...proof,
        revision: job.revision,
        authorized: true,
        outcome: "not-started",
      },
      now,
      "success",
    ),
  ).toThrow();
  expect(job.claim).toBeUndefined();
  events.recover(job, { ...proof, revision: job.revision }, now, "success");
  expect(job.state).toBe("done");
});
it("does not attach another goal to a cancelled historical registration", () => {
  const a = register([], ci, owner, now),
    b = register([], { ...ci, ...second }, owner, now);
  transition(a, "cancel", owner, now);
  events.observe(b, "success", now);
  const third = { ...ci, goal: "P04" };
  expect(register([a, b], third, owner, now)).toBe(b);
  expect(events.targets(b)).toContainEqual({ goal: "P04", platform: "dual" });
});
it("retires a known version change even before GitHub computes a new preview", () => {
  const missing = { ...remote, prs: [{ ...remote.prs[0], preview: null }] };
  expect(events.check(ci, missing, now)).toBe("unknown");
  expect(events.check(ci, { ...missing, main: ci.head }, now)).toBe("stale");
  expect(
    events.check(
      ci,
      { ...missing, prs: [{ ...missing.prs[0], head: ci.base }] },
      now,
    ),
  ).toBe("stale");
});
it("protects a late incident on a previously measured run after another run was handled", async () => {
  const state = { seen: [], jobs: [], summaries: [], enabled: true };
  const note = (runId, issue) =>
    advance(state, {
      phase: "event",
      now,
      record: { taskId: "P01", runId, issue },
    });
  const event = { kind: "draft", cause: "overlap" };
  await note("a");
  await note("b", event);
  await note("b", { ...event, handledBy: "report" });
  const result = await note("a", event);
  expect(result.notices.map((x) => x.kind)).toEqual(["event"]);
  expect((await note("a", event)).notices).toEqual([]);
});
it(
  "preserves version-one jobs on read and rejects older writers after explicit adoption",
  privateReceiptOptions,
  async () => {
    const root = receiptRoot(roots, { privateRun: true });
    await command(root, "init");
    const job = register([], ci, owner, now);
    const path = join(root, "output/private/task-followup/cursor.json");
    const { writeFileSync } = await import("node:fs");
    const legacy = JSON.stringify({
      schema: 1,
      jobs: [job],
      summaries: [],
      seen: [],
      enabled: true,
    });
    writeFileSync(path, legacy);
    expect((await command(root, "show")).pending[0].id).toBe(job.id);
    expect(readFileSync(path, "utf8")).toBe(legacy);
    await command(root, "watch", { owner, input: { ...ci, ...second } });
    const upgraded = JSON.parse(readFileSync(path, "utf8"));
    expect(upgraded.schema).toBe(2);
    expect(upgraded.jobs[0].id).toBe(job.id);
    expect(upgraded.jobs).toHaveLength(1);
    await expect(command(root, "init")).rejects.toThrow();
  },
);

it.each(["completed", "not-started", "unknown"])(
  "retires offline evidence before another %s decision",
  (outcome) => {
    const job = register([], ci, owner, now);
    events.observe(job, "success", now);
    transition(job, "claim", owner, now);
    const resume = (outcome, receiptSha256, latest) =>
      events.recover(
        job,
        {
          owner,
          id: job.id,
          input: ci,
          outcome,
          revision: job.revision,
          receiptSha256,
          authorized: true,
        },
        now,
        latest,
      );
    resume("not-started", receiptSha256, "offline");
    resume(
      outcome,
      outcome === "unknown" ? undefined : "bc".repeat(32),
      outcome === "not-started" ? "success" : "offline",
    );
    const claim = job.claim;
    expect(() => resume("not-started", receiptSha256, "success")).toThrow();
    expect(job.claim).toBe(claim);
  },
);
