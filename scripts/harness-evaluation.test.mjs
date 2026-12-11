import { describe, expect, it } from "vitest";
import {
  acceptanceRows,
  aggregate,
  generateReport,
  readRoster,
} from "./harness-evaluation.mjs";

const from = "2026-12-11";
const sha = "a".repeat(40);
const sample = {
  runId: "P01-AC-REQUEST-05-20261211",
  taskId: "P01",
  observedAt: "2026-12-11T05:00:00Z",
  startedAt: "2026-12-11T03:07:58Z",
  verification: { at: "2026-12-11T04:07:58Z", level: "desktop" },
};

describe("Harness evaluation", () => {
  it("counts only complete S1–S8 standards and verifies authoritative totals", () => {
    const roster = {
      schemaVersion: 1,
      fullPassedCount: 0,
      cellCount: 8,
      agentCount: 1,
      explicitStatuses: { 完整通过: 1, 分项通过: 7 },
      rows: [
        {
          agentId: "agent-a",
          standards: Object.fromEntries(
            Array.from({ length: 8 }, (_, index) => [
              `S${index + 1}`,
              { status: index === 0 ? "完整通过" : "分项通过" },
            ]),
          ),
        },
      ],
    };
    expect([...readRoster(roster).passes]).toEqual(["agent-a/S1"]);
    expect(() => readRoster({ ...roster, fullPassedCount: 1 })).toThrow(
      "whole-Agent",
    );
  });

  it("does not double count reopened successes or create a daily value over gaps or roster changes", () => {
    const snapshot = (ids, passes) => ({
      sourceCommit: sha,
      ids,
      passes: new Set(passes),
    });
    const rows = new Map([
      ["2026-12-08", snapshot(["a"], ["a/S1"])],
      ["2026-12-09", snapshot(["a"], [])],
      ["2026-12-10", snapshot(["a"], ["a/S1", "a/S2"])],
      ["2026-12-11", snapshot(["a", "b"], ["a/S1", "a/S2", "b/S2"])],
      ["2026-12-13", snapshot(["a", "b"], ["a/S1"])],
    ]);
    expect(
      acceptanceRows([...rows.keys(), "2026-12-12"], rows).map(
        ({ snapshot }) => snapshot?.newPasses,
      ),
    ).toEqual([null, [], ["a/S2"], null, null, undefined]);
  });

  it("uses Beijing calendar windows, deduplicates merge commits and excludes unrelated defects", () => {
    const github = [
      {
        number: 171,
        mergedAt: "2026-12-10T15:59:59Z",
        mergeCommit: { oid: sha },
      },
      {
        number: 172,
        mergedAt: "2026-12-10T16:00:00Z",
        mergeCommit: { oid: sha },
      },
      {
        number: 173,
        mergedAt: "2026-12-11T15:59:59Z",
        mergeCommit: { oid: sha },
      },
      {
        number: 174,
        mergedAt: "2026-12-11T16:00:00Z",
        mergeCommit: { oid: "b".repeat(40) },
      },
    ];
    const closed = {
      ...sample,
      rework: {
        reopened: true,
        checkedThrough: "2026-12-18T04:30:00Z",
      },
      postMerge: {
        commit: sha,
        defect: true,
        checkedThrough: "2026-12-17T16:00:00Z",
      },
    };
    const result = aggregate([closed], github, from, from);
    expect(result.github).toEqual({
      prNumbers: [172, 173],
      mergeCommits: [sha],
    });
    expect(result.rework).toEqual({ matches: 1, reviewed: 1 });
    expect(result.mergedDefects).toEqual({ matches: 1, reviewed: 1 });
    expect(aggregate([], github, from, from).mergedDefects).toBeNull();
  });

  it("keeps measured zero and known partial coverage distinct from missing samples", () => {
    const measured = {
      ...sample,
      tokens: { input: 300, cachedInput: 23, output: 15, coverage: "partial" },
      human: { interventions: 0, approvals: 0 },
      handoffs: [
        { id: "cold-p01", passed: true },
        { id: "cold-arch-06", passed: false },
      ],
      process: { effortSeconds: 100, overheadSeconds: 15 },
    };
    const result = aggregate([measured, measured], null, from, from);
    expect(result.duration).toEqual([
      { runId: sample.runId, taskId: "P01", seconds: 3600, level: "desktop" },
    ]);
    expect(result.tokens).toMatchObject([
      { input: 300, cachedInput: 23, output: 15, coverage: "partial" },
    ]);
    expect(result.human).toEqual({
      reviewed: 1,
      interventions: 0,
      approvals: 0,
      seconds: null,
      timed: 0,
    });
    expect(result.handoffs).toEqual({ matches: 1, reviewed: 2 });
    expect(result.process).toEqual({
      reviewed: 1,
      effortSeconds: 100,
      overheadSeconds: 15,
    });
    expect(result.github).toBeNull();
    expect(aggregate([], [], from, from).human).toBeNull();
  });

  it("counts repeated task follow-ups and independently graded handoffs once", () => {
    const first = {
      ...sample,
      rework: { reopened: false, checkedThrough: "2026-12-18T05:00:00Z" },
      handoffs: [{ id: "cold-p01", passed: true }],
    };
    const second = {
      ...first,
      runId: "P01-AC-REQUEST-05-REVIEW",
      rework: { ...first.rework, reopened: true },
    };
    expect(aggregate([first, second], null, from, from)).toMatchObject({
      rework: { matches: 1, reviewed: 1 },
      handoffs: { matches: 1, reviewed: 1 },
    });
    const conflict = {
      ...second,
      handoffs: [{ id: "cold-p01", passed: false }],
    };
    expect(() => aggregate([first, conflict], null, from, from)).toThrow(
      "conflicting results for same handoff",
    );
  });

  it("attributes repeated handoffs and rework to their first Beijing day", () => {
    const dayTwo = "2026-12-12";
    const first = {
      ...sample,
      verification: { ...sample.verification, at: "2026-12-11T15:59:58Z" },
      observedAt: "2026-12-11T15:59:59Z",
      handoffs: [{ id: "cold-p01", passed: true }],
    };
    const second = {
      ...first,
      runId: "P01-DUPLICATE-HANDOFF",
      verification: { ...sample.verification, at: "2026-12-11T16:00:00Z" },
      observedAt: "2026-12-11T16:00:01Z",
    };
    expect(aggregate([second, first], null, from, from).handoffs).toEqual({
      matches: 1,
      reviewed: 1,
    });
    expect(
      aggregate([first, second], null, dayTwo, dayTwo).handoffs,
    ).toBeNull();
    expect(() =>
      aggregate(
        [first, { ...second, handoffs: [{ id: "cold-p01", passed: false }] }],
        null,
        dayTwo,
        dayTwo,
      ),
    ).toThrow("conflicting results for same handoff");

    const reviewed = [first, second].map((item, index) => ({
      ...item,
      updatedAt: "2026-12-18T17:00:00Z",
      rework: { reopened: index === 1, checkedThrough: "2026-12-18T16:30:00Z" },
    }));
    expect(aggregate(reviewed, null, from, from).rework).toEqual({
      matches: 1,
      reviewed: 1,
    });
    expect(aggregate(reviewed, null, dayTwo, dayTwo).rework).toBeNull();
  });

  it("keeps execution and handoff metrics on their original dates after a seven-day evidence update", () => {
    const followupDay = "2026-12-18";
    const execution = {
      ...sample,
      tokens: { input: 300, output: 15, coverage: "complete" },
      human: { interventions: 1, approvals: 0, seconds: 12 },
      handoffs: [{ id: "cold-p01", passed: true }],
      process: { effortSeconds: 100, overheadSeconds: 15 },
    };
    const handoff = {
      runId: "NEW-24-COLD-INTAKE",
      taskId: "NEW-24",
      observedAt: sample.observedAt,
      handoffs: [{ id: "cold-new-24", passed: true }],
    };
    const original = aggregate([execution, handoff], null, from, from);
    const updatedAt = "2026-12-18T05:05:00Z";
    const followup = [
      {
        ...execution,
        updatedAt,
        rework: { reopened: true, checkedThrough: updatedAt },
      },
      { ...handoff, updatedAt },
    ];
    expect(aggregate(followup, null, from, from)).toEqual({
      ...original,
      rework: { matches: 1, reviewed: 1 },
    });
    expect(aggregate(followup, null, followupDay, followupDay)).toEqual(
      aggregate([], null, followupDay, followupDay),
    );
  });

  it("attributes task effort to execution start and an independent handoff to its recorded event", () => {
    const dayTwo = "2026-12-12";
    const overnight = {
      ...sample,
      startedAt: "2026-12-11T15:55:00Z",
      observedAt: "2026-12-11T16:10:00Z",
      verification: { ...sample.verification, at: "2026-12-11T16:05:00Z" },
      tokens: { input: 300, output: 15, coverage: "complete" },
      handoffs: [{ id: "cold-p01", passed: true }],
    };
    expect(aggregate([overnight], null, from, from)).toMatchObject({
      measuredTaskRuns: 1,
      tokens: [{ input: 300, output: 15 }],
      duration: [],
      handoffs: null,
    });
    expect(aggregate([overnight], null, dayTwo, dayTwo)).toMatchObject({
      measuredTaskRuns: 0,
      tokens: [],
      duration: [{ seconds: 600 }],
      handoffs: { matches: 1, reviewed: 1 },
    });
  });

  it("dates a newly appended handoff independently of the original observation", () => {
    const previous = { id: "cold-p01", passed: true };
    const appended = {
      id: "cold-p01-follow-up",
      passed: false,
      at: "2026-12-11T16:00:00Z",
    };
    const revised = {
      ...sample,
      observedAt: "2026-12-11T15:59:59Z",
      updatedAt: appended.at,
      handoffs: [previous, appended],
    };
    const dayTwo = "2026-12-12";
    expect(aggregate([revised], null, from, from).handoffs).toEqual({
      matches: 1,
      reviewed: 1,
    });
    expect(aggregate([revised], null, dayTwo, dayTwo).handoffs).toEqual({
      matches: 0,
      reviewed: 1,
    });
    expect(() =>
      aggregate(
        [{ ...revised, handoffs: [previous, { ...appended, at: "" }] }],
        null,
        from,
        from,
      ),
    ).toThrow("timestamp must be UTC");
    expect(() =>
      aggregate(
        [{ ...revised, updatedAt: revised.observedAt }],
        null,
        from,
        from,
      ),
    ).toThrow("handoff postdates evidence");
  });

  it("rejects content in the metrics payload and conflicting copies of the same run", () => {
    expect(() =>
      aggregate(
        [
          {
            ...sample,
            tokens: {
              input: 1,
              output: 1,
              coverage: "complete",
              message: "private",
            },
          },
        ],
        null,
        from,
        from,
      ),
    ).toThrow("invalid Token counters");
    expect(() =>
      aggregate(
        [sample, { ...sample, human: { interventions: 1, approvals: 0 } }],
        null,
        from,
        from,
      ),
    ).toThrow("conflicting evidence");
  });

  it("keeps absent calendar days distinct from a known zero at the report boundary", () => {
    const report = JSON.parse(
      generateReport([
        "--from",
        "2026-12-10",
        "--through",
        from,
        "--format",
        "json",
      ]),
    );
    expect(report.acceptance).toEqual([
      { day: "2026-12-10", snapshot: null },
      { day: from, snapshot: null },
    ]);
    expect(report.metrics).toMatchObject({
      duration: [],
      rework: null,
      handoffs: null,
      tokens: [],
    });
  });
});
