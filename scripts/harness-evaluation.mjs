import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { directoryPath, parseAgentIds } from "./acceptance-index.mjs";
import {
  currentAcceptanceHeadings,
  readCurrentAcceptance,
  validProductScope,
} from "./acceptance-current.mjs";
import { scopedReceiptFinish } from "./acceptance-receipts.mjs";
import { taskStatusPath } from "./agent-task-reference.mjs";

const rosterPath =
  "docs/evidence/2026-11-15-cycle12-continuation/acceptance-roster.json";
const standards = Array.from({ length: 8 }, (_, index) => `S${index + 1}`);
const verificationLevels = {
  controlled: "受控验证",
  desktop: "真实桌面",
  installed: "正式安装",
  "real-agent": "真实 Agent",
};
const performanceComponents = {
  desktop: "客户端",
  ipc: "IPC",
  agent: "外部 Agent",
  model: "模型",
};
const dayMs = 24 * 60 * 60 * 1000;
const shaPattern = /^[a-f0-9]{40}$/;
const stableId = /^[a-z][a-z0-9-]{0,79}$/i;
const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const limits = {
  maxBuffer: 8 * 1024 * 1024,
  encoding: "utf8",
  timeout: 60_000,
};
const repo = "KPGH-FJ/farfold";

function requireKeys(value, fields, subject) {
  assert.ok(
    value && typeof value === "object" && !Array.isArray(value),
    subject,
  );
  assert.ok(
    Object.keys(value).every((key) => fields.includes(key)),
    subject,
  );
}

function time(value) {
  assert.match(value, utc, "timestamp must be UTC");
  const iso = value.includes(".") ? value : value.replace("Z", ".000Z");
  assert.equal(new Date(value).toISOString(), iso, "invalid UTC timestamp");
  return Date.parse(value);
}

function dateStart(day) {
  assert.match(day, /^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");
  return time(`${day}T00:00:00Z`) - 8 * 60 * 60 * 1000;
}

export function readRoster(roster) {
  assert.equal(roster.schemaVersion, 1, "unsupported roster");
  assert.equal(roster.rows.length, roster.agentCount, "roster size mismatch");
  assert.equal(roster.cellCount, roster.agentCount * standards.length);
  const ids = new Set();
  const passes = new Set();
  const statuses = new Map();
  for (const row of roster.rows) {
    assert.match(row.agentId, stableId, "invalid roster Agent ID");
    assert.ok(!ids.has(row.agentId), "duplicate Agent");
    ids.add(row.agentId);
    assert.equal(Object.keys(row.standards).length, standards.length);
    for (const standard of standards) {
      const status = row.standards[standard]?.status;
      assert.equal(typeof status, "string", "missing standard status");
      statuses.set(status, (statuses.get(status) ?? 0) + 1);
      if (status === "完整通过") passes.add(`${row.agentId}/${standard}`);
    }
  }
  assert.deepEqual(
    Object.fromEntries(statuses),
    roster.explicitStatuses,
    "roster totals changed",
  );
  assert.equal(
    [...ids].filter((id) => standards.every((s) => passes.has(`${id}/${s}`)))
      .length,
    roster.fullPassedCount,
    "roster whole-Agent total or explicit pass terminology changed",
  );
  return { ids: [...ids].sort(), passes };
}

export function acceptanceRows(days, snapshots) {
  const rows = new Map();
  const seen = new Set();
  let previous;
  for (const [day, snapshot] of [...snapshots].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const comparable =
      previous &&
      dateStart(day) - dateStart(previous.day) === dayMs &&
      previous.snapshot.ids.join("/") === snapshot.ids.join("/");
    const newPasses = comparable
      ? [...snapshot.passes].filter((key) => !seen.has(key))
      : null;
    for (const key of snapshot.passes) seen.add(key);
    rows.set(day, {
      sourceCommit: snapshot.sourceCommit,
      passed: snapshot.passes.size,
      total: snapshot.ids.length * standards.length,
      newPasses,
    });
    previous = { day, snapshot };
  }
  return days.map((day) => ({ day, snapshot: rows.get(day) ?? null }));
}

export function currentAcceptanceRows(days, snapshots, verificationSources) {
  const records = new Map();
  const seen = new Set();
  let previousDay;
  for (const [day, snapshot] of [...snapshots].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const comparable =
      previousDay && dateStart(day) - dateStart(previousDay) === dayMs;
    const axes = Object.entries(snapshot.axes).map(
      ([axis, { total, results, rows }]) => {
        const passed = rows.filter(({ status }) => status === "通过");
        const uncounted = passed.filter(({ id }) => !seen.has(`${axis}/${id}`));
        for (const { id } of passed) seen.add(`${axis}/${id}`);
        const observed = uncounted.filter(({ evidence }) =>
          evidence.some(
            ({ path, verifiedAt }) =>
              verifiedAt !== undefined &&
              verificationSources.get(path) ===
                snapshot.evidenceBlobs.get(path) &&
              verificationSources.has(path) &&
              time(verifiedAt) >= dateStart(day) &&
              time(verifiedAt) < dateStart(day) + dayMs,
          ),
        );
        return [
          axis,
          {
            total,
            results,
            newPasses: comparable ? observed.map(({ id }) => id) : null,
            unconfirmedNewPasses: comparable
              ? uncounted.length - observed.length
              : null,
          },
        ];
      },
    );
    records.set(day, {
      sourceCommit: snapshot.sourceCommit,
      axes: Object.fromEntries(axes),
      baseline: !comparable,
    });
    previousDay = day;
  }
  return days.map((day) => ({ day, snapshot: records.get(day) ?? null }));
}

function integer(value) {
  assert.ok(
    Number.isSafeInteger(value) && value >= 0,
    "expected a measured nonnegative integer",
  );
}

function performanceKey({ operation, component, scope, unit, comparison }) {
  return JSON.stringify([
    operation,
    component,
    scope,
    unit,
    comparison ?? null,
  ]);
}

function readPerformance(rows) {
  assert.ok(
    Array.isArray(rows) && rows.length > 0,
    "performance samples must be present",
  );
  const seen = new Set();
  for (const row of rows) {
    requireKeys(
      row,
      [
        "operation",
        "component",
        "scope",
        "unit",
        "samples",
        "comparison",
        "variant",
      ],
      "invalid performance observation",
    );
    assert.match(row.operation, stableId, "invalid operation");
    assert.match(row.scope, stableId, "invalid workload scope");
    assert.ok(
      Object.hasOwn(performanceComponents, row.component),
      "unknown performance component",
    );
    assert.ok(
      ["ms", "mib", "percent", "count"].includes(row.unit),
      "unknown performance unit",
    );
    assert.ok(
      Array.isArray(row.samples) &&
        row.samples.length > 0 &&
        row.samples.every((n) => Number.isFinite(n) && n >= 0),
      "performance requires measured nonnegative samples",
    );
    if (row.comparison === undefined) assert.equal(row.variant, undefined);
    else {
      assert.match(row.comparison, stableId, "invalid performance comparison");
      assert.ok(
        ["before", "after"].includes(row.variant),
        "comparison needs before or after",
      );
    }
    const key = `${performanceKey(row)}:${row.variant ?? "baseline"}`;
    assert.ok(!seen.has(key), "duplicate performance observation");
    seen.add(key);
  }
}

function performanceSummary(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const right = Math.floor(sorted.length / 2);
  return {
    samples: sorted.length,
    median:
      sorted.length % 2
        ? sorted[right]
        : (sorted[right - 1] + sorted[right]) / 2,
    min: sorted[0],
    max: sorted.at(-1),
  };
}

function performanceResults(runs, inRange, end) {
  const observations = [];
  const groups = new Map();
  for (const { runId, taskId, observedAt, performance } of runs) {
    if (time(observedAt) >= end) continue;
    const current = inRange(observedAt);
    for (const { samples, ...row } of performance ?? []) {
      if (current)
        observations.push({
          runId,
          taskId,
          ...row,
          ...performanceSummary(samples),
        });
      if (
        row.comparison !== undefined &&
        (row.variant === "before" || current)
      ) {
        const key = performanceKey(row);
        const group = groups.get(key) ?? {
          before: [],
          after: [],
          series: row,
        };
        group[row.variant].push(...samples);
        groups.set(key, group);
      }
    }
  }
  const comparisons = [];
  for (const { before, after, series } of groups.values()) {
    if (before.length && after.length) {
      const { variant: _variant, ...scope } = series;
      const baseline = performanceSummary(before);
      const candidate = performanceSummary(after);
      comparisons.push({
        ...scope,
        before: baseline,
        after: candidate,
        delta: candidate.median - baseline.median,
      });
    }
  }
  return { observations, comparisons };
}

export function readSample(sample) {
  requireKeys(
    sample,
    [
      "runId",
      "taskId",
      "observedAt",
      "updatedAt",
      "startedAt",
      "verification",
      "tokens",
      "human",
      "handoffs",
      "process",
      "workflow",
      "rework",
      "postMerge",
      "performance",
    ],
    "invalid evaluation attachment",
  );
  assert.match(sample.runId, stableId, "expected stable run ID");
  assert.match(
    sample.taskId,
    /^(?:ARCH-\d+|DEV-\d+|NEW-\d+|[PH]\d+|ISSUE-\d+)$/,
    "invalid task ID",
  );
  const observed = time(sample.observedAt);
  const latestEvidence =
    sample.updatedAt === undefined ? observed : time(sample.updatedAt);
  assert.ok(latestEvidence >= observed, "update predates original observation");
  if (sample.startedAt !== undefined)
    assert.ok(time(sample.startedAt) <= observed);
  if (sample.verification !== undefined) {
    requireKeys(
      sample.verification,
      ["at", "level", "productScope"],
      "invalid verification",
    );
    assert.ok(sample.startedAt, "verification requires an actual start time");
    const verified = time(sample.verification.at);
    assert.ok(verified >= time(sample.startedAt) && verified <= observed);
    assert.ok(
      typeof sample.verification.level === "string" &&
        Object.hasOwn(verificationLevels, sample.verification.level),
      "unexpected recorded verification level",
    );
    const scope = sample.verification.productScope;
    if (scope !== undefined) {
      const agentId =
        typeof scope?.id === "string" ? scope.id.split("/")[0] : undefined;
      assert.ok(
        validProductScope(scope, agentId),
        "invalid verified product scope",
      );
    }
  }
  if (sample.performance !== undefined) readPerformance(sample.performance);
  if (sample.tokens !== undefined) {
    requireKeys(
      sample.tokens,
      ["input", "output", "cachedInput", "coverage"],
      "invalid Token counters",
    );
    integer(sample.tokens.input);
    integer(sample.tokens.output);
    if (sample.tokens.cachedInput !== undefined) {
      integer(sample.tokens.cachedInput);
      assert.ok(
        sample.tokens.cachedInput <= sample.tokens.input,
        "cache is part of input",
      );
    }
    assert.ok(["complete", "partial"].includes(sample.tokens.coverage));
  }
  if (sample.human !== undefined) {
    requireKeys(
      sample.human,
      ["interventions", "approvals", "seconds"],
      "invalid human intervention",
    );
    integer(sample.human.interventions);
    integer(sample.human.approvals);
    if (sample.human.seconds !== undefined) integer(sample.human.seconds);
  }
  if (sample.handoffs !== undefined) {
    assert.ok(Array.isArray(sample.handoffs));
    const ids = new Set();
    for (const handoff of sample.handoffs) {
      requireKeys(
        handoff,
        ["id", "passed", "at"],
        "invalid independently graded handoff",
      );
      assert.match(handoff.id, stableId, "invalid handoff ID");
      assert.ok(!ids.has(handoff.id), "duplicate handoff");
      ids.add(handoff.id);
      assert.equal(typeof handoff.passed, "boolean");
      if (handoff.at !== undefined)
        assert.ok(
          time(handoff.at) <= latestEvidence,
          "handoff postdates evidence",
        );
    }
  }
  if (sample.process !== undefined) {
    requireKeys(
      sample.process,
      ["effortSeconds", "overheadSeconds"],
      "invalid process time",
    );
    integer(sample.process.effortSeconds);
    integer(sample.process.overheadSeconds);
    assert.ok(sample.process.effortSeconds > 0);
    assert.ok(sample.process.overheadSeconds <= sample.process.effortSeconds);
  }
  if (sample.workflow !== undefined) {
    const row = sample.workflow;
    const stamps = ["occurredAt", "detectedAt", "resumedAt", "firstUsableAt"];
    const counts = [
      "duplicateDevelopment",
      "duplicateVerification",
      "machineSeconds",
    ];
    requireKeys(
      row,
      [...stamps, ...counts, "wait"],
      "invalid workflow measurement",
    );
    let last = -Infinity;
    for (const key of stamps) {
      if (row[key] === undefined) continue;
      const at = time(row[key]);
      assert.ok(
        at >= last && at <= latestEvidence,
        "invalid workflow timeline",
      );
      last = at;
    }
    for (const key of counts) if (row[key] !== undefined) integer(row[key]);
    if (row.wait !== undefined)
      assert.ok(
        ["approval", "device", "execution", "scheduled", "external"].includes(
          row.wait,
        ),
      );
  }
  if (sample.rework !== undefined) {
    requireKeys(
      sample.rework,
      ["reopened", "checkedThrough"],
      "invalid rework follow-up",
    );
    assert.equal(typeof sample.rework.reopened, "boolean");
    assert.ok(
      sample.verification && sample.verification.level !== "controlled",
      "rework needs a previous product acceptance",
    );
    assert.ok(
      time(sample.rework.checkedThrough) >=
        time(sample.verification.at) + 7 * dayMs,
    );
  }
  if (sample.postMerge !== undefined) {
    requireKeys(
      sample.postMerge,
      ["commit", "defect", "checkedThrough"],
      "invalid merge follow-up",
    );
    assert.match(sample.postMerge.commit, shaPattern, "invalid merge commit");
    assert.equal(typeof sample.postMerge.defect, "boolean");
    time(sample.postMerge.checkedThrough);
  }
  return sample;
}

function githubRows(rows, start, end) {
  if (rows === null) return null;
  const selected = rows.filter(
    (row) => time(row.mergedAt) >= start && time(row.mergedAt) < end,
  );
  const prNumbers = new Set();
  const commits = new Map();
  for (const row of selected) {
    assert.ok(!prNumbers.has(row.number), "duplicate GitHub PR");
    prNumbers.add(row.number);
    const commit = row.mergeCommit?.oid;
    assert.match(commit, shaPattern, "missing GitHub merge commit");
    const mergedAt = time(row.mergedAt);
    commits.set(commit, Math.min(commits.get(commit) ?? mergedAt, mergedAt));
  }
  return { prNumbers: [...prNumbers].sort((a, b) => a - b), commits };
}

export function aggregate(samples, github, from, through) {
  const start = dateStart(from);
  const end = dateStart(through) + dayMs;
  assert.ok(start < end, "date interval reversed");
  const runs = new Map(),
    goals = new Map(),
    outcomes = new Map();
  for (const sample of samples.map(readSample)) {
    const { runId, taskId } = sample;
    const key = JSON.stringify([runId, taskId]);
    const prior = outcomes.get(key);
    if (prior) {
      assert.deepEqual(sample, prior, "conflicting evidence for same run");
      continue;
    }
    outcomes.set(key, sample);
    if (!goals.has(runId)) goals.set(runId, []);
    goals.get(runId).push(taskId);
    const run = runs.get(runId);
    if (!run) runs.set(runId, sample);
    else {
      // A shared run has one cost and clock. Its individual verification,
      // reopening and handoff observations remain bound to each goal.
      const costs = ({
        taskId,
        verification,
        rework,
        handoffs,
        postMerge,
        updatedAt,
        ...cost
      }) => cost;
      assert.deepEqual(
        costs(run),
        costs(sample),
        "conflicting evidence for shared run",
      );
    }
  }
  const inRange = (stamp) => time(stamp) >= start && time(stamp) < end;
  const cohort = [...runs.values()].filter((sample) =>
    inRange(sample.startedAt ?? sample.observedAt),
  );
  const duration = [...outcomes.values()]
    .filter((sample) => sample.verification && inRange(sample.verification.at))
    .map(({ runId, taskId, startedAt, verification }) => ({
      runId,
      taskId,
      level: verification.level,
      seconds: (time(verification.at) - time(startedAt)) / 1000,
    }));
  const rate = (values) =>
    values.length
      ? { matches: values.filter(Boolean).length, reviewed: values.length }
      : null;
  const activity = githubRows(github, start, end);
  const mergedResults = new Map();
  for (const sample of outcomes.values()) {
    const result = sample.postMerge;
    const mergedAt = result && activity?.commits.get(result.commit);
    if (
      mergedAt === undefined ||
      time(result.checkedThrough) < mergedAt + 7 * dayMs
    )
      continue;
    assert.ok(
      !mergedResults.has(result.commit) ||
        result.defect === mergedResults.get(result.commit),
      "conflicting reviewed defects for same merge",
    );
    mergedResults.set(result.commit, result.defect);
  }
  const reworkedTasks = new Map();
  for (const sample of outcomes.values()) {
    if (!sample.rework) continue;
    const prior = reworkedTasks.get(sample.taskId);
    const at = sample.verification.at;
    reworkedTasks.set(sample.taskId, {
      at: prior && time(prior.at) <= time(at) ? prior.at : at,
      reopened: sample.rework.reopened || prior?.reopened === true,
    });
  }
  const handoffs = new Map();
  for (const sample of outcomes.values()) {
    for (const handoff of sample.handoffs ?? []) {
      const prior = handoffs.get(handoff.id);
      assert.ok(
        !prior || prior.passed === handoff.passed,
        "conflicting results for same handoff",
      );
      const at = handoff.at ?? sample.observedAt;
      if (!prior || time(at) < time(prior.at))
        handoffs.set(handoff.id, { at, passed: handoff.passed });
    }
  }
  const withHuman = cohort.filter((sample) => sample.human);
  const timedHumans = withHuman.filter(
    ({ human }) => human.seconds !== undefined,
  );
  const process = cohort.filter((sample) => sample.process);
  return {
    measuredTaskRuns: cohort.length,
    performance: performanceResults(runs.values(), inRange, end),
    deliveryRuns: cohort.map(
      ({
        runId,
        taskId,
        verification,
        tokens,
        human,
        process,
        rework,
        workflow,
      }) => ({
        runId,
        taskId,
        ...(goals.get(runId).length > 1
          ? {
              taskIds: goals.get(runId),
              outcomes: goals.get(runId).map((id) => {
                const result = outcomes.get(JSON.stringify([runId, id]));
                return {
                  taskId: id,
                  verification: result.verification ?? null,
                  rework: result.rework ?? null,
                };
              }),
            }
          : {}),
        ...(workflow ? { workflow } : {}),
        verification: verification ?? null,
        tokens: tokens ?? null,
        human: human ?? null,
        effort: process ?? null,
        rework: rework ?? null,
      }),
    ),
    duration,
    tokens: cohort
      .filter((sample) => sample.tokens)
      .map(({ runId, taskId, tokens }) => ({
        runId,
        taskId,
        ...(goals.get(runId).length > 1 ? { taskIds: goals.get(runId) } : {}),
        ...tokens,
      })),
    rework: rate(
      [...reworkedTasks.values()]
        .filter(({ at }) => inRange(at))
        .map(({ reopened }) => reopened),
    ),
    human: withHuman.length
      ? {
          reviewed: withHuman.length,
          interventions: withHuman.reduce(
            (sum, { human }) => sum + human.interventions,
            0,
          ),
          approvals: withHuman.reduce(
            (sum, { human }) => sum + human.approvals,
            0,
          ),
          seconds: timedHumans.length
            ? timedHumans.reduce((sum, { human }) => sum + human.seconds, 0)
            : null,
          timed: timedHumans.length,
        }
      : null,
    mergedDefects: rate([...mergedResults.values()]),
    handoffs: rate(
      [...handoffs.values()]
        .filter(({ at }) => inRange(at))
        .map(({ passed }) => passed),
    ),
    process: process.length
      ? {
          reviewed: process.length,
          effortSeconds: process.reduce(
            (sum, sample) => sum + sample.process.effortSeconds,
            0,
          ),
          overheadSeconds: process.reduce(
            (sum, sample) => sum + sample.process.overheadSeconds,
            0,
          ),
        }
      : null,
    github: activity && {
      prNumbers: activity.prNumbers,
      mergeCommits: [...activity.commits.keys()].sort(),
    },
  };
}

const absent = "缺测";
const ratio = (result) =>
  result ? `${result.matches}/${result.reviewed}` : absent;

export function renderReport(report) {
  const { from, through, acceptance, currentAcceptance = [], metrics } = report;
  const {
    duration,
    tokens,
    rework,
    human,
    mergedDefects,
    handoffs,
    process,
    github,
    measuredTaskRuns,
    performance,
    deliveryRuns,
  } = metrics;
  const durationText = duration
    .map(
      (item) =>
        `${item.taskId} ${item.seconds.toFixed(1)} 秒（${verificationLevels[item.level]}）`,
    )
    .join("、");
  const tokenText = tokens
    .map(
      (item) =>
        `${item.taskIds?.join("/") ?? item.taskId} ${item.input + item.output}（${item.coverage === "complete" ? "完整" : "部分"}）`,
    )
    .join("、");
  return [
    "## Harness 研发效能",
    "",
    `北京时间 ${from} 至 ${through}。当期采样任务 ${measuredTaskRuns} 份。`,
    "",
    "| 北京日期 | 共用基础设施 | 基础可用接入路径 | 已承诺官方能力 | 差异化能力 |",
    "| --- | --- | --- | --- | --- |",
    ...currentAcceptance.map(({ day, snapshot }) => {
      const cell = (axis) => {
        const row = snapshot?.axes[axis];
        if (!row) return absent;
        const confirmed =
          row.newPasses === null ? "基线" : `新增实证 ${row.newPasses.length}`;
        const unknown = row.unconfirmedNewPasses
          ? `，另 ${row.unconfirmedNewPasses} 项新增日期缺测`
          : "";
        return `${row.results.通过}/${row.total}（${confirmed}${unknown}）`;
      };
      return `| ${day} | ${Object.keys(currentAcceptanceHeadings).map(cell).join(" | ")} |`;
    }),
    "",
    "| 操作 | 来源 / 工况 | 样本 | 中位数 | 范围 |",
    "| --- | --- | ---: | ---: | ---: |",
    ...(performance.observations.length
      ? performance.observations.map(
          (row) =>
            `| ${row.operation} | ${performanceComponents[row.component]} / ${row.scope} | ${row.samples} | ${row.median.toFixed(2)} ${row.unit} | ${row.min.toFixed(2)}–${row.max.toFixed(2)} |`,
        )
      : [`| ${absent} | ${absent} | ${absent} | ${absent} | ${absent} |`]),
    "",
    ...(performance.comparisons.length
      ? performance.comparisons.map(
          (row) =>
            `- ${row.operation}（${row.scope}）中位数变化 ${row.before.median.toFixed(2)} → ${row.after.median.toFixed(2)} ${row.unit}。`,
        )
      : ["同工况性能前后对照缺测。"]),
    "",
    ...(deliveryRuns.length
      ? [
          "| 本次结果 | 实测投入 | Token | 返工 | 人工介入 |",
          "| --- | --- | ---: | --- | --- |",
          ...deliveryRuns.map((row) => {
            const outcomeText = (format) =>
              row.outcomes
                ? row.outcomes
                    .map((item) => item.taskId + " " + format(item))
                    .join("、")
                : format(row);
            const verification = outcomeText((item) =>
              item.verification
                ? verificationLevels[item.verification.level]
                : absent,
            );
            const effort = row.effort
              ? `${row.effort.effortSeconds} 秒`
              : absent;
            const tokenCount = row.tokens
              ? `${row.tokens.input + row.tokens.output}（${row.tokens.coverage === "complete" ? "完整" : "部分"}）`
              : absent;
            const revised = outcomeText((item) =>
              item.rework ? (item.rework.reopened ? "有" : "无") : absent,
            );
            const assistance = row.human
              ? `${row.human.interventions} 次协助、${row.human.approvals} 次审批`
              : absent;
            return `| ${row.runId}（${verification}） | ${effort} | ${tokenCount} | ${revised} | ${assistance} |`;
          }),
          "",
        ]
      : []),
    ...(deliveryRuns.some((row) => row.workflow)
      ? [
          "| 运行 | 发生 | 首次发现 | 恢复执行 | 首次可用 | 等待原因 | 重复开发 | 重复验收 | 机器秒数 |",
          "| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: |",
          ...deliveryRuns
            .filter((row) => row.workflow)
            .map(
              ({ runId, workflow: w }) =>
                "| " +
                [
                  runId,
                  w.occurredAt,
                  w.detectedAt,
                  w.resumedAt,
                  w.firstUsableAt,
                  {
                    approval: "必要批准",
                    device: "设备占用",
                    execution: "执行迟滞",
                    scheduled: "预定",
                    external: "外部",
                  }[w.wait],
                  w.duplicateDevelopment,
                  w.duplicateVerification,
                  w.machineSeconds,
                ]
                  .map((x) => x ?? absent)
                  .join(" | ") +
                " |",
            ),
          "",
        ]
      : []),
    "| 指标 | 当前观察 |",
    "| --- | --- |",
    `| 单任务验收耗时 | ${durationText || absent} |`,
    `| 单任务 Token | ${tokenText || absent} |`,
    `| 任务返工率 | ${ratio(rework)} |`,
    `| 人工介入次数与耗时 | ${human ? `${human.interventions} 次协助、${human.approvals} 次审批（${human.reviewed}/${measuredTaskRuns} 份），耗时 ${human.seconds ?? absent}${human.seconds === null ? "" : ` 秒（${human.timed} 份）`}` : absent} |`,
    `| 合入后缺陷率 | ${ratio(mergedDefects)} |`,
    `| 独立接手成功率 | ${ratio(handoffs)} |`,
    `| 流程自身消耗 | ${process ? `${process.overheadSeconds}/${process.effortSeconds} 秒（${process.reviewed} 份）` : absent} |`,
    "",
    "| 北京日期 | 历史 S1–S8 正式整项累计 | 历史新增整项 |",
    "| --- | ---: | ---: |",
    ...acceptance.map(
      ({ day, snapshot }) =>
        `| ${day} | ${snapshot ? `${snapshot.passed}/${snapshot.total}` : absent} | ${snapshot?.newPasses?.length ?? absent} |`,
    ),
    "",
    github
      ? `GitHub 主线合入 ${github.prNumbers.length} 个 PR，涉及 ${github.mergeCommits.length} 个不同提交。来源为 GitHub 合入记录。`
      : "GitHub 合入数据缺测。",
  ].join("\n");
}

export function generateReport(args, now = new Date(), selected) {
  if (args.length === 1 && args[0] === "--help") {
    return [
      "node scripts/harness-evaluation.mjs --from YYYY-MM-DD --through YYYY-MM-DD",
      "  [--current DAY=COMMIT]... [--roster DAY=COMMIT]... [--task EVIDENCE_JSON]... [--github] [--format json|markdown]",
      "按北京时间读现有验收、任务证据和 GitHub 合入记录。指标口径见 docs/maintenance/harness-evaluation.md。",
    ].join("\n");
  }
  const options = {
    snapshots: new Map(),
    current: new Map(),
    verificationSources: new Map(),
    samples: [],
    github: false,
    format: "markdown",
  };
  const keys = {
    "--from": "from",
    "--through": "through",
    "--format": "format",
  };
  for (let index = 0; index < args.length; index++) {
    const flag = args[index];
    if (flag === "--github") {
      assert.ok(!options.github, "duplicate --github");
      options.github = true;
      continue;
    }
    assert.ok(
      Object.hasOwn(keys, flag) ||
        ["--current", "--roster", "--task"].includes(flag),
      "unknown report switch",
    );
    const value = args[++index];
    assert.ok(value && !value.startsWith("--"), "missing report option value");
    if (["--current", "--roster"].includes(flag)) {
      const [day, commit, extra] = value.split("=");
      dateStart(day);
      const snapshots =
        flag === "--current" ? options.current : options.snapshots;
      assert.ok(
        extra === undefined && !snapshots.has(day),
        "expected unique DAY=COMMIT",
      );
      assert.match(commit, shaPattern, "snapshot requires the full commit SHA");
      const atCommit = (path) =>
        execFileSync("git", ["show", `${commit}:${path}`], limits);
      if (flag === "--current") {
        const source = atCommit(taskStatusPath);
        const agents = parseAgentIds(atCommit(directoryPath));
        const entries = execFileSync(
          "git",
          ["ls-tree", "-r", "--full-tree", "-z", commit, "--", "docs/evidence"],
          limits,
        ).split("\0");
        const evidenceBlobs = new Map();
        for (const entry of entries) {
          const match = /^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/.exec(
            entry,
          );
          if (match) evidenceBlobs.set(match[2], match[1]);
        }
        const axes = readCurrentAcceptance(source, agents, {
          exists: (path) => evidenceBlobs.has(path),
          read: (path) => {
            const blob = evidenceBlobs.get(path);
            return blob
              ? execFileSync("git", ["cat-file", "blob", blob], {
                  ...limits,
                  encoding: null,
                })
              : null;
          },
          receiptFinish: scopedReceiptFinish,
        });
        snapshots.set(day, { sourceCommit: commit, axes, evidenceBlobs });
      } else {
        snapshots.set(day, {
          sourceCommit: commit,
          ...readRoster(JSON.parse(atCommit(rosterPath))),
        });
      }
    } else if (flag === "--task") {
      const raw = readFileSync(value);
      const attachment = JSON.parse(raw.toString("utf8"));
      const receipt =
        attachment?.schemaVersion === 1 &&
        Array.isArray(attachment.attempts) &&
        attachment.manifest;
      if (attachment?.harnessEvaluation !== undefined || !receipt) {
        options.samples.push(readSample(attachment?.harnessEvaluation));
        selected?.push(attachment);
      }
      if (receipt || attachment.harnessEvaluation?.verification?.productScope) {
        const path = relative(process.cwd(), resolve(value))
          .split(sep)
          .join("/");
        const blob = createHash("sha1")
          .update(`blob ${raw.length}\0`)
          .update(raw)
          .digest("hex");
        const prior = options.verificationSources.get(path);
        if (prior)
          assert.equal(
            blob,
            prior,
            "conflicting verification at same source path",
          );
        options.verificationSources.set(path, blob);
      }
    } else {
      options[keys[flag]] = value;
    }
  }
  assert.ok(
    options.from && options.through,
    "--from and --through are required",
  );
  assert.ok(
    ["json", "markdown"].includes(options.format),
    "unknown report format",
  );
  const start = dateStart(options.from);
  const end = dateStart(options.through) + dayMs;
  const dayCount = (end - start) / dayMs;
  assert.ok(
    dayCount >= 1 && dayCount <= 31,
    "choose a date interval of 1 to 31 days",
  );
  const utcDay = (stamp) => new Date(stamp).toISOString().slice(0, 10);
  const days = Array.from({ length: dayCount }, (_, index) =>
    utcDay(start + (index + 1) * dayMs),
  );
  const github = options.github
    ? JSON.parse(
        execFileSync(
          "gh",
          [
            "pr",
            "list",
            "--repo",
            repo,
            "--base",
            "main",
            "--state",
            "merged",
            "--limit",
            "1000",
            "--search",
            `merged:${utcDay(start)}..${utcDay(end)}`,
            "--json",
            "number,mergedAt,mergeCommit",
          ],
          limits,
        ),
      )
    : null;
  assert.ok(
    !github || github.length < 1000,
    "GitHub returned a truncated interval",
  );
  const report = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    from: options.from,
    through: options.through,
    rosterPath,
    rosterSources: Object.fromEntries(
      [...options.snapshots].map(([day, snapshot]) => [
        day,
        snapshot.sourceCommit,
      ]),
    ),
    acceptance: acceptanceRows(days, options.snapshots),
    currentAcceptance: currentAcceptanceRows(
      days,
      options.current,
      options.verificationSources,
    ),
    metrics: aggregate(options.samples, github, options.from, options.through),
  };
  return options.format === "json"
    ? JSON.stringify(report, null, 2)
    : renderReport(report);
}

// Finish module initialization before optional signals reuse readSample.
async function reportSelected() {
  try {
    const selected = [];
    console.log(generateReport(process.argv.slice(2), new Date(), selected));
    if (selected.length) {
      try {
        const { evaluateSelected } = await import("./task-followup.mjs");
        for (const item of await evaluateSelected(selected))
          console.error(item.action);
      } catch {
        console.error("未能同步本地优化提示，原评测结果保留。");
      }
    }
  } catch (error) {
    const message =
      error.code === "ERR_ASSERTION"
        ? error.message
        : "无法读取所选来源或来源格式无效";
    console.error(`Farfold Harness 评测：${message}`);
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  void reportSelected();
}
