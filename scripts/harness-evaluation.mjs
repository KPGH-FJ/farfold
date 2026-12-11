import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const rosterPath =
  "docs/evidence/2026-11-15-cycle12-continuation/acceptance-roster.json";
const standards = Array.from({ length: 8 }, (_, index) => `S${index + 1}`);
const verificationLevels = {
  controlled: "受控验证",
  desktop: "真实桌面",
  installed: "正式安装",
  "real-agent": "真实 Agent",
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

function integer(value) {
  assert.ok(
    Number.isSafeInteger(value) && value >= 0,
    "expected a measured nonnegative integer",
  );
}

function readSample(sample) {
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
      "rework",
      "postMerge",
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
    requireKeys(sample.verification, ["at", "level"], "invalid verification");
    assert.ok(sample.startedAt, "verification requires an actual start time");
    const verified = time(sample.verification.at);
    assert.ok(verified >= time(sample.startedAt) && verified <= observed);
    assert.ok(
      Object.hasOwn(verificationLevels, sample.verification.level),
      "unexpected recorded verification level",
    );
  }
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
  const runs = new Map();
  for (const sample of samples.map(readSample)) {
    const prior = runs.get(sample.runId);
    if (prior)
      assert.deepEqual(sample, prior, "conflicting evidence for same run");
    runs.set(sample.runId, sample);
  }
  const inRange = (stamp) => time(stamp) >= start && time(stamp) < end;
  const cohort = [...runs.values()].filter((sample) =>
    inRange(sample.startedAt ?? sample.observedAt),
  );
  const duration = [...runs.values()]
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
  for (const sample of runs.values()) {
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
  for (const sample of runs.values()) {
    if (!sample.rework) continue;
    const prior = reworkedTasks.get(sample.taskId);
    const at = sample.verification.at;
    reworkedTasks.set(sample.taskId, {
      at: prior && time(prior.at) <= time(at) ? prior.at : at,
      reopened: sample.rework.reopened || prior?.reopened === true,
    });
  }
  const handoffs = new Map();
  for (const sample of runs.values()) {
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
    duration,
    tokens: cohort
      .filter((sample) => sample.tokens)
      .map(({ runId, taskId, tokens }) => ({ runId, taskId, ...tokens })),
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
  const { from, through, acceptance, metrics } = report;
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
        `${item.taskId} ${item.input + item.output}（${item.coverage === "complete" ? "完整" : "部分"}）`,
    )
    .join("、");
  return [
    "## Harness 研发效能",
    "",
    `北京时间 ${from} 至 ${through}。当期采样任务 ${measuredTaskRuns} 份。`,
    "",
    "| 北京日期 | S1–S8 正式整项累计 | 新增整项 |",
    "| --- | ---: | ---: |",
    ...acceptance.map(
      ({ day, snapshot }) =>
        `| ${day} | ${snapshot ? `${snapshot.passed}/${snapshot.total}` : absent} | ${snapshot?.newPasses?.length ?? absent} |`,
    ),
    "",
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
    github
      ? `GitHub 主线合入 ${github.prNumbers.length} 个 PR，涉及 ${github.mergeCommits.length} 个不同提交。来源为 GitHub 合入记录。`
      : "GitHub 合入数据缺测。",
  ].join("\n");
}

export function generateReport(args, now = new Date()) {
  if (args.length === 1 && args[0] === "--help") {
    return [
      "node scripts/harness-evaluation.mjs --from YYYY-MM-DD --through YYYY-MM-DD",
      "  [--roster DAY=COMMIT]... [--task EVIDENCE_JSON]... [--github] [--format json|markdown]",
      "按北京时间读现有验收、任务证据和 GitHub 合入记录。指标口径见 docs/maintenance/harness-evaluation.md。",
    ].join("\n");
  }
  const options = {
    snapshots: new Map(),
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
      Object.hasOwn(keys, flag) || ["--roster", "--task"].includes(flag),
      "unknown report switch",
    );
    const value = args[++index];
    assert.ok(value && !value.startsWith("--"), "missing report option value");
    if (flag === "--roster") {
      const [day, commit, extra] = value.split("=");
      dateStart(day);
      assert.ok(
        !extra && !options.snapshots.has(day),
        "expected unique DAY=COMMIT",
      );
      assert.match(commit, shaPattern, "roster requires the full commit SHA");
      const raw = execFileSync(
        "git",
        ["show", `${commit}:${rosterPath}`],
        limits,
      );
      options.snapshots.set(day, {
        sourceCommit: commit,
        ...readRoster(JSON.parse(raw)),
      });
    } else if (flag === "--task") {
      options.samples.push(
        JSON.parse(readFileSync(value, "utf8")).harnessEvaluation,
      );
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
    metrics: aggregate(options.samples, github, options.from, options.through),
  };
  return options.format === "json"
    ? JSON.stringify(report, null, 2)
    : renderReport(report);
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    console.log(generateReport(process.argv.slice(2)));
  } catch (error) {
    const message =
      error.code === "ERR_ASSERTION"
        ? error.message
        : "无法读取所选来源或来源格式无效";
    console.error(`Farfold Harness 评测：${message}`);
    process.exitCode = 1;
  }
}
