import { describe, expect, it } from "vitest";
import { signals, processSummary } from "./harness-signals.mjs";

const now = "2026-12-20T16:00:00Z"; // Monday in Beijing
const check = (records, options = {}) =>
  signals({ now, phase: "event", records, ...options });
const incident = (kind, taskId = "P01", cause = "specific-cause") => ({
  taskId,
  issue: { kind, cause },
});
const keys = (result) => result.map(({ key }) => key);

function observation(n, slow = false, change = {}) {
  const at = "2026-12-0" + n + "T00:01:00Z";
  return {
    platform: "windows",
    risk: "medium",
    model: "none",
    harnessEvaluation: {
      taskId: "P0" + n,
      runId: "sample-" + n,
      observedAt: at,
      startedAt: new Date(
        Date.parse(at) - (slow ? 50 : 10) * 1000,
      ).toISOString(),
      verification: { at, level: "controlled" },
      ...change,
    },
  };
}
function accepted(n, taskId = "P01", reviewed = false) {
  const row = observation(n, false, { taskId });
  row.harnessEvaluation.verification.level = "installed";
  if (reviewed)
    row.harnessEvaluation.rework = {
      checkedThrough: "2026-12-17T00:01:00Z",
      reopened: false,
    };
  return row;
}

describe("optimization events and recurring causes", () => {
  it.each([
    "engineering",
    "device",
    "misdispatch",
    "draft",
    "permission",
    "wrong-file",
    "unknown",
    "recovery",
  ])("protects the original work on the first %s report", (kind) => {
    const row = incident(kind);
    const result = check([row]);
    expect(result).toHaveLength(1);
    expect(result[0].kind).toBe("event");
    expect(check([row, { ...row }])).toEqual(result);
    expect(check([{ ...row, harnessEvaluation: { invalid: true } }])).toEqual(
      result,
    );
    expect(JSON.stringify(result)).not.toMatch(/P01|specific-cause/);
  });
  it("ignores unrelated reports and never feeds its own checks back", () => {
    const self = {
      ...incident("permission"),
      ...accepted(1),
      optimization: true,
    };
    expect(check([incident("completed"), {}, self])).toEqual([]);
    expect(check([self], { phase: "finish", version: "1.0" })).toEqual([]);
    expect(check(check([incident("draft")]))).toEqual([]);
  });
  it.each(["wait", "manual", "retest"])(
    "requires different tasks for repeated %s",
    (kind) => {
      const a = incident(kind);
      const b = incident(kind, "P02");
      expect(
        check([
          a,
          a,
          { ...a, runId: "second-run" },
          { ...b, optimization: true },
        ]),
      ).toEqual([]);
      expect(check([a, incident(kind, "P02", "other")])).toEqual([]);
      expect(
        check([
          incident(kind, "P01", "unknown"),
          incident(kind, "P02", "unknown"),
        ]),
      ).toEqual([]);
      const original = check([a, b]);
      expect(original.map(({ kind }) => kind)).toEqual(["repeat"]);
      expect(check([b, a, b, incident(kind, "P03")])).toEqual(original);
    },
  );
  it("links one investigation to the same cause across tasks", () => {
    const a = incident("engineering");
    const b = incident("engineering", "P02");
    const result = check([a, b]);
    expect(result.map(({ kind }) => kind)).toEqual(["event", "repeat"]);
    expect(result[0]).toEqual(check([a])[0]);
    expect(check([b, a, b, incident("retest", "P03")])).toEqual(result);
  });
  it("ignores reimported reports and fixes inside the next comparison window", () => {
    const row = (id) => ({ ...incident("retest", id), runId: "R-" + id });
    const done = (id) => ({
      ...row(id),
      issue: { ...row(id).issue, handledBy: "proof" },
    });
    const reports = [done("A"), done("B"), row("A"), row("C")];
    const repeats = (rows) => check(rows).filter((x) => x.kind === "repeat");
    expect(repeats(reports)).toEqual([]);
    expect(repeats([...reports, done("B"), row("D")])).toMatchObject([
      { action: expect.stringContaining("复发") },
    ]);
  });
  it("does not count a run attributed to two tasks twice or lose its safety alert", () => {
    const rows = ["P01", "P02"].map((taskId) => ({
      ...incident("misdispatch", taskId),
      runId: "same-run",
    }));
    expect(check(rows)).toEqual(check([rows[0]]));
    const unknown = rows.map(({ taskId, runId }) => ({
      ...incident("unknown", taskId, "unknown"),
      runId,
    }));
    expect(check(unknown)).toEqual(check([unknown[0]]));
  });
});

describe("comparable observations", () => {
  const rows = [
    observation(1),
    observation(2),
    observation(3, true),
    observation(4, true),
  ];
  it("asks to check denominators on replicated deterioration, deduplicating stable runs", () => {
    const result = check(rows);
    expect(result).toHaveLength(1);
    expect(result[0].key).toMatch(/^data:duration:/);
    expect(result[0].action).toContain("分母");
    expect(check([...rows, ...rows].reverse())).toEqual(result);
    expect(JSON.stringify(result)).not.toMatch(/sample-|windows|medium|none/);
  });
  it("requires independent, valid runs on each side of the comparison", () => {
    const first = rows.slice(0, 3);
    for (const last of [
      rows[2],
      observation(4),
      observation(4, true, { taskId: "P03" }),
      observation(4, true, { runId: "sample-3" }),
      observation(4, true, { observedAt: "bad" }),
      observation(4, true, { observedAt: "2027-01-01T00:01:00Z" }),
      { ...rows[3], optimization: true },
    ])
      expect(check([...first, last])).toEqual([]);
    expect(check([...rows, observation(4)])).toEqual([]); // conflicting evidence
    expect(
      check([
        observation(1, true),
        observation(2, true),
        observation(3),
        observation(4),
      ]),
    ).toEqual([]);
  });
  it("separates platform, risk, model, verification level and unmeasured dimensions", () => {
    for (const fields of [
      { platform: "macos" },
      { risk: "high" },
      { model: "other" },
      { risk: "unknown" },
      { model: undefined },
      accepted(4, "P04", true),
    ]) {
      const last = { ...rows[3], ...fields };
      expect(check([...rows.slice(0, 3), last])).toEqual([]);
    }
  });
  it("does not infer reminders from approvals or turn missing and partial values into zero", () => {
    const observations = [1, 2, 3, 4].map((n) =>
      observation(n, false, {
        human: { interventions: 0, approvals: n },
        tokens: {
          input: n,
          output: n,
          coverage: n === 2 ? "partial" : "complete",
        },
      }),
    );
    observations[3].firstUsable = false;
    observations[3].reminders = 1;
    expect(check(observations)).toEqual([]);
  });
  it("uses separate measured counters and reviewed seven-day outcomes", () => {
    const observations = [1, 2, 3, 4].map((n) => {
      const row = accepted(n, "P0" + n, true);
      row.harnessEvaluation.rework.reopened = n > 2;
      row.harnessEvaluation.tokens = {
        input: n,
        output: 1,
        coverage: "complete",
      };
      return { ...row, firstUsable: n <= 2, reminders: n - 1 };
    });
    expect(
      keys(check(observations))
        .map((key) => key.split(":")[1])
        .sort(),
    ).toEqual(["first", "reminders", "rework", "tokens"]);
  });
});

describe("Beijing schedule and task follow-up", () => {
  it("coalesces missed periods on active runs only, across the Sunday boundary", () => {
    const sunday = check([], { phase: "start", now: "2026-12-20T15:59:59Z" });
    const monday = check([], { phase: "start" });
    expect(check([])).toEqual([]);
    expect(monday.map(({ kind }) => kind)).toEqual(["period", "period"]);
    expect(
      monday.find(({ key }) => key.startsWith("period:week:")).action,
    ).toContain("只读、暂停或未获授权时跳过");
    expect(keys(monday).filter((key) => keys(sunday).includes(key))).toEqual(
      [],
    );
    expect(
      check([], { phase: "switch", now: "2026-12-21T14:00:00+08:00" }),
    ).toEqual(monday);
    const tuesday = check([], { phase: "switch", now: "2026-12-21T16:00:00Z" });
    expect(
      keys(tuesday).filter((key) => keys(monday).includes(key)),
    ).toHaveLength(1);
    expect(
      check([], { phase: "start", now: "2027-03-03T01:00:00Z" }),
    ).toHaveLength(2);
  });
  it("checks each closing task and release once across repeated input", () => {
    const run = (taskId, version = "release-a") =>
      check([{ taskId: "P03" }, { taskId }], { phase: "finish", version });
    const once = run("P02");
    expect(once).toHaveLength(4);
    expect(run("P02")).toEqual(once);
    expect(
      run("P01").filter(({ key }) => !keys(once).includes(key)),
    ).toHaveLength(1);
    expect(
      run("P02", "release-b").filter(({ key }) => !keys(once).includes(key)),
    ).toHaveLength(1);
    expect(JSON.stringify(once)).not.toMatch(/release-|P02/);
    expect(check([], { phase: "finish" })).toHaveLength(2);
  });
  it("uses the earliest qualifying product verification and honors an existing follow-up", () => {
    const original = accepted(1);
    const later = accepted(3);
    const controlled = observation(1, false, { runId: "controlled" });
    expect(check([controlled])).toEqual([]);
    expect(check([original], { now: "2026-12-08T00:00:59Z" })).toEqual([]);
    const due = check([later, original, original], {
      now: "2026-12-08T00:01:00Z",
    });
    expect(due).toHaveLength(1);
    expect(due[0].key).toMatch(/^period:rework:/);
    expect(check([original, later])).toEqual(due);
    expect(check([original, accepted(3, "P01", true)])).toEqual([]);
    expect(
      check([accepted(1, "P01", true)], { now: "2026-12-08T00:01:00Z" }),
    ).toEqual(due);
  });
  it("rejects invalid schedules without including raw input", () => {
    for (const options of [
      { phase: "private" },
      { now: "private" },
      { now: "2026-12-20T16:00:00" },
    ])
      expect(() => check([], options)).toThrow("检查时间或执行阶段无效");
  });
});

it("separates handled issues from reminders and protects a new occurrence", () => {
  const one = { ...incident("draft"), runId: "first" };
  const fixed = { ...one, issue: { ...one.issue, handledBy: "proof-1" } };
  const next = { ...one, runId: "second" };
  const original = check([one]);
  expect(check([fixed]).map((x) => x.kind)).toEqual(["handled"]);
  const reported = check([fixed, next]);
  expect(reported.map((r) => r.kind)).toEqual(["handled", "event"]);
  expect(reported[1].action).toContain("复发");
  expect(reported[1].action).toContain("保护");
  expect(reported[1].key).not.toBe(original[0].key);
  expect(check([fixed, next, next])).toEqual(reported);
  const third = { ...one, runId: "third" };
  const both = check([fixed, next, third, next, third]);
  expect(both.slice(0, 2)).toEqual(reported);
  expect(both.map((r) => r.kind)).toEqual(["handled", "event", "event"]);
  expect(both[2].action).toEqual(reported[1].action);
  expect(JSON.stringify(both)).not.toMatch(/proof-1|second|third/);
});

it("keeps a safety alert when the handling reference is missing or ambiguous", () => {
  const issue = { ...incident("permission"), runId: "one" };
  for (const ref of ["none", "unknown", "private/path"]) {
    expect(
      check([{ ...issue, issue: { ...issue.issue, handledBy: ref } }]),
    ).toEqual(check([issue]));
  }
  const later = {
    ...issue,
    runId: "second",
    issue: { ...issue.issue, handledBy: "r2" },
  };
  expect(check([issue, later]).map((x) => x.kind)).toEqual([
    "event",
    "handled",
  ]);
});

it("does not let an earlier Mac follow-up silence a later Windows risk on the same goal", () => {
  const mac = { ...accepted(1, "P01", true), platform: "mac" };
  const win = accepted(4);
  expect(check([mac])).toEqual([]);
  const missing = check([mac, win]);
  expect(missing).toMatchObject([
    { kind: "period", action: expect.stringContaining("旧回访") },
  ]);
  expect(check([win, mac, win])).toEqual(missing);
  expect(check([mac, accepted(4, "P01", true)])).toEqual([]);
  expect(check([mac, { ...win, platform: "mac" }])).toEqual([]);
  expect(check([mac, { ...win, platform: "mac", risk: "high" }])).toEqual(
    missing.map((row) => ({ ...row, key: expect.any(String) })),
  );
});

describe("process evidence", () => {
  const report = (records) => processSummary(records, Date.parse(now));

  it("keeps incomplete engineering failures separate from product comparisons", () => {
    const failed = {
      runId: "build-1",
      ...incident("engineering"),
    };
    const records = [
      failed,
      failed,
      { ...failed, taskId: "P02" },
      { ...failed, runId: "build-2" },
      { ...failed, runId: "build-3", optimization: true },
    ];
    expect(report(records)).toMatchObject({
      observedIds: 2,
      withoutVerification: 2,
      engineering: 2,
      engineeringTasks: 2,
      machineSeconds: { measured: 0, total: null },
      interventions: { measured: 0, total: null },
      tokens: { measured: 0, total: null },
      repeatedWork: null,
    });
    expect(check(records).map((notice) => notice.kind)).toEqual(["event"]);
  });

  it("counts shared measurements once and retains measured zero, gaps and conflicts", () => {
    const sample = (taskId, machineSeconds) =>
      observation(1, false, {
        taskId,
        verification: undefined,
        workflow: {
          machineSeconds,
          duplicateDevelopment: 0,
          duplicateVerification: 2,
          wait: "device",
        },
        human: { interventions: 0, approvals: 1 },
        tokens: { input: 5, output: 7, coverage: "partial" },
      });
    const a = sample("P01", 5),
      b = sample("P02", 5);
    const records = [a, b, { ...a, issue: { kind: "retest" } }, accepted(2)];
    expect(report(records)).toMatchObject({
      observedIds: 2,
      withoutVerification: 1,
      repeatedWork: 1,
      duplicateDevelopment: { measured: 1, total: 0 },
      duplicateVerification: { measured: 1, total: 2 },
      machineSeconds: { measured: 1, total: 5 },
      interventions: { measured: 1, total: 0 },
      tokens: { measured: 0, total: null },
      waits: { device: 1 },
    });
    expect(report([a, sample("P02", 8)]).machineSeconds).toEqual({
      measured: 0,
      total: null,
    });
    expect(
      report([
        a,
        observation(2, false, {
          tokens: { coverage: "complete", input: 5, output: 7 },
        }),
      ]).tokens,
    ).toEqual({ measured: 1, total: 12 });
  });

  it("distinguishes saved retries, required regressions and actual repeats without recoding approvals", () => {
    const prior = {
      runId: "blocked",
      ...incident("retest", "P01", "already-verified"),
    };
    const records = [
      prior,
      { runId: "blocked", ...incident("retry-blocked") },
      { runId: "extra", ...incident("retest") },
      { runId: "required", taskId: "P01", requiredRegression: true },
      { runId: "normal", taskId: "P01" },
      { runId: "help", ...incident("manual") },
      { runId: "waiting", ...incident("wait") },
      {
        ...observation(1, false, { workflow: { wait: "approval" } }),
        issue: { kind: "wait" },
      },
    ];
    expect(report(records)).toMatchObject({
      blockedRetry: 1,
      requiredRegression: 1,
      repeatedWork: 1,
      manual: 1,
      extraWait: 1,
      waits: { approval: 1 },
    });
    expect(report([prior]).repeatedWork).toBeNull();
  });

  it("does not infer extra work from conflicting counts on a shared attempt", () => {
    const rows = [0, 1].map((duplicateVerification) =>
      observation(1, false, { workflow: { duplicateVerification } }),
    );
    expect(report(rows)).toMatchObject({
      repeatedWork: null,
      duplicateVerification: { measured: 0, total: null },
    });
    rows[0].issue = { kind: "retest" };
    expect(report(rows).repeatedWork).toBe(1);
  });

  it("never promotes a malformed or future sample to measured work or delivery", () => {
    const invalid = observation(1, false, { workflow: { machineSeconds: -1 } });
    const future = observation(2, false, {
      observedAt: "2099-01-01T00:00:00Z",
      workflow: { machineSeconds: 2 },
    });
    expect(
      report(
        [invalid, future].map((row) => ({
          ...row,
          issue: { kind: "engineering" },
        })),
      ),
    ).toMatchObject({
      engineering: 2,
      withoutVerification: 2,
      machineSeconds: { measured: 0, total: null },
    });
  });
});
