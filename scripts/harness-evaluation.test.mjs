import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  acceptanceRows,
  aggregate,
  currentAcceptanceRows,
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

  it("treats reclassified and missing-date passes as baseline, then counts a new case from the exact evidence", () => {
    const initial = "2026-12-09";
    const next = "2026-12-10";
    const file = "docs/evidence/infra/summary.json";
    const blob = "b".repeat(40);
    const id = "AC-INFRA-04";
    const axes = (ids, verifiedAt) => ({
      infrastructure: {
        total: 10,
        results: { 通过: ids.length },
        rows: ids.map((id) => ({
          id,
          status: "通过",
          evidence: [
            {
              level: "desktop",
              path: file,
              ...(id === "AC-INFRA-04" && { verifiedAt }),
            },
          ],
        })),
      },
    });
    const snapshot = (ids, verifiedAt = "2026-12-10T15:59:59Z") => ({
      sourceCommit: sha,
      axes: axes(ids, verifiedAt),
      evidenceBlobs: new Map([[file, blob]]),
    });
    const snapshots = new Map([
      [initial, snapshot(["AC-INFRA-01"])],
      [next, snapshot(["AC-INFRA-01", id, "AC-INFRA-02"])],
      [from, snapshot(["AC-INFRA-01", id, "AC-INFRA-02"])],
    ]);
    const rows = currentAcceptanceRows(
      [initial, next, from],
      snapshots,
      new Map([[file, blob]]),
    );
    expect(
      rows.map(({ snapshot }) => snapshot.axes.infrastructure.newPasses),
    ).toEqual([null, [id], []]);
    expect(
      rows.map(
        ({ snapshot }) => snapshot.axes.infrastructure.unconfirmedNewPasses,
      ),
    ).toEqual([null, 1, 0]);
    for (const [evidenceBlob, stamp] of [
      ["other", "2026-12-10T15:59:59Z"],
      [blob, "2026-12-10T16:00:00Z"],
      [blob, "2026-12-09T00:00:00Z"],
    ]) {
      const badSnapshots = new Map(snapshots);
      badSnapshots.set(
        next,
        snapshot(["AC-INFRA-01", id, "AC-INFRA-02"], stamp),
      );
      const [row] = currentAcceptanceRows(
        [next],
        badSnapshots,
        new Map([[file, evidenceBlob]]),
      );
      expect(row.snapshot.axes.infrastructure).toMatchObject({
        newPasses: [],
        unconfirmedNewPasses: 2,
      });
    }
  });

  it.each([
    ["AC-INFRA-04", "AC-INFRA-04", true],
    ["AC-INFRA-01", "AC-REQUEST-05", false],
    ["AC-INFRA-01", "AC-INFRA-01", false],
  ])(
    "checks the frozen %s snapshot and working-tree bytes for desktop %s",
    checkFrozenDesktop,
  );

  function checkFrozenDesktop(id, scenario, canPass) {
    const repo = mkdtempSync(join(tmpdir(), "farfold-harness-"));
    const cli = fileURLToPath(
      new URL("./harness-evaluation.mjs", import.meta.url),
    );
    const git = (...args) =>
      execFileSync("git", args, {
        cwd: repo,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    const write = (file, contents) => {
      const path = join(repo, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, contents);
    };
    const evidence = "docs/evidence/infra/summary.json";
    const tag = (status) =>
      status === "通过" ? "[desktop](evidence/infra/summary.json)" : "—";
    const current = (status) => {
      const header = [
        "| ID | 对象 | 结果 | 原因 | 证据 |",
        "| --- | --- | --- | --- | --- |",
      ];
      return [
        "## 现行产品验收",
        "### 共用基础设施",
        ...header,
        ...Array.from({ length: 10 }, (_, index) => {
          const key = `AC-INFRA-${String(index + 1).padStart(2, "0")}`;
          return key === id
            ? `| ${key} | ${index === 0 ? "本次安装" : "切回"} | ${status} | — | ${tag(status)} |`
            : `| ${key} | 其余 | 未测 | — | — |`;
        }),
        "### 接入路径",
        ...header,
        "### 已承诺官方能力",
        ...header,
        "### 差异化能力",
        ...header,
        "",
      ].join("\n");
    };
    try {
      git("init", "--quiet", "--template=");
      git("config", "user.name", "Harness test");
      git("config", "user.email", "harness-test@example.invalid");
      const commit = (status) => {
        write("docs/status.md", current(status));
        git("add", ".");
        git("-c", "commit.gpgSign=false", "commit", "--quiet", "-m", status);
        return git("rev-parse", "HEAD").trim();
      };
      write(
        "src-tauri/src/acp_client/first_release.rs",
        `const INCLUDED: &[&str] = &[${Array.from({ length: 21 }, (_, index) => `"agent-${index}",`).join("")}];`,
      );
      const baseline = commit("未测");
      const raw = JSON.stringify({
        scenario,
        outcome: "passed",
        candidate: {
          identifier: "ai.farfold.desktop",
          environment: "controlled-macos-tauri-worktree",
          architecture: "arm64",
          version: "0.1.7",
          commit: "a".repeat(40),
          binarySha256: "a".repeat(64),
        },
        samples: [
          {
            startedAt: sample.startedAt,
            endedAt: sample.verification.at,
            outcome: "passed",
            rawReceiptSha256: "b".repeat(64),
            timingsMs: { editorReady: 200, inputObserved: 100 },
          },
        ],
        harnessEvaluation: {
          ...sample,
          verification: {
            ...sample.verification,
            productScope: { axis: "infrastructure", id },
          },
        },
      });
      write(evidence, raw);
      const accepted = commit("通过");
      const read = () =>
        JSON.parse(
          execFileSync(
            process.execPath,
            [
              cli,
              "--from",
              from,
              "--through",
              from,
              "--current",
              `2026-12-10=${baseline}`,
              "--current",
              `${from}=${accepted}`,
              "--task",
              evidence,
              "--format",
              "json",
            ],
            { cwd: repo, encoding: "utf8" },
          ),
        ).currentAcceptance[0].snapshot.axes.infrastructure;
      expect(read()).toMatchObject({
        newPasses: canPass ? [id] : [],
        unconfirmedNewPasses: 0,
      });
      write(evidence, `${raw}\n`);
      expect(read()).toMatchObject({
        newPasses: [],
        unconfirmedNewPasses: canPass ? 1 : 0,
      });
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  }

  it("reports baseline resource measurements and compares only explicitly matched workloads", () => {
    const row = {
      operation: "editor-ready",
      component: "desktop",
      scope: "isolated-draft",
      unit: "ms",
      samples: [40, 60],
    };
    const before = {
      ...sample,
      runId: "prior-run",
      observedAt: "2026-12-10T04:00:00Z",
      startedAt: undefined,
      verification: undefined,
      performance: [
        { ...row, comparison: "draft-baseline", variant: "before" },
      ],
    };
    const after = {
      ...sample,
      performance: [
        {
          ...row,
          comparison: "draft-baseline",
          variant: "after",
          samples: [22, 42, 32],
        },
        {
          ...row,
          scope: "other-workload",
          comparison: "draft-baseline",
          variant: "after",
        },
      ],
    };
    const future = {
      ...after,
      runId: "next-day-sample",
      observedAt: "2026-12-11T16:00:00Z",
      performance: [{ ...after.performance[0], samples: [2500] }],
    };
    expect(
      aggregate([before, after, future], null, from, from).performance,
    ).toMatchObject({
      observations: [
        { median: 32, min: 22, max: 42, samples: 3 },
        { median: 50 },
      ],
      comparisons: [
        { before: { median: 50 }, after: { median: 32 }, delta: -18 },
      ],
    });
    expect(() =>
      aggregate(
        [{ ...sample, performance: [{ ...row, samples: [-1] }] }],
        null,
        from,
        from,
      ),
    ).toThrow("nonnegative samples");
    expect(() =>
      aggregate(
        [
          {
            ...sample,
            verification: {
              ...sample.verification,
              productScope: { axis: ["paths"], id: "agent-a/acp" },
            },
          },
        ],
        null,
        from,
        from,
      ),
    ).toThrow("invalid verified product scope");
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
      deliveryRuns: [
        { ...original.deliveryRuns[0], rework: followup[0].rework },
        original.deliveryRuns[1],
      ],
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

it("retains shared outcomes and counts run cost once, with separate event and execution times", () => {
  const stamp = "2026-12-11T06:00:00Z";
  const workflow = {
    occurredAt: "2026-12-11T00:00:00Z",
    detectedAt: "2026-12-11T00:01:00Z",
    resumedAt: "2026-12-11T05:00:00Z",
    firstUsableAt: stamp,
    wait: "device",
    machineSeconds: 12,
    duplicateDevelopment: 0,
    duplicateVerification: 1,
  };
  const first = {
    taskId: "P01",
    runId: "single-run",
    startedAt: "2026-12-11T00:00:00Z",
    observedAt: stamp,
    verification: { at: stamp, level: "installed" },
    workflow,
    human: { interventions: 1, approvals: 2 },
    tokens: { input: 2, output: 3, coverage: "complete" },
    rework: { checkedThrough: "2026-12-19T06:00:00Z", reopened: true },
  };
  const second = {
    ...first,
    taskId: "P02",
    rework: { ...first.rework, reopened: false },
  };
  const run = (...items) => aggregate(items, null, "2026-12-11", "2026-12-11");
  const result = run(first, first, second);
  expect(result.measuredTaskRuns).toBe(1);
  expect(result.duration).toHaveLength(2);
  expect(result.tokens).toMatchObject([
    { taskIds: ["P01", "P02"], input: 2, output: 3 },
  ]);
  expect(result.deliveryRuns[0].workflow).toEqual(workflow);
  expect(result.human.interventions).toBe(1);
  expect(result.rework).toEqual({ matches: 1, reviewed: 2 });
  expect(() =>
    run(first, { ...second, tokens: { ...second.tokens, input: 5 } }),
  ).toThrow("conflicting evidence");
  for (const fields of [
    { wait: "other" },
    { machineSeconds: -1 },
    { detectedAt: stamp },
    { firstUsableAt: "2026-12-12T00:00:00Z" },
  ])
    expect(() =>
      run({ ...first, workflow: { ...workflow, ...fields } }),
    ).toThrow();
});
