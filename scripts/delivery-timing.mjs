// Advisory only. Workflow time cannot establish candidate identity, artifact
// provenance or product acceptance. Never poll or write to the task cursor.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { unassigned } from "./delivery-runner.mjs";
import { windowsJobs } from "./delivery-attempt.mjs";

const repo = "KPGH-FJ/farfold";
const original = new Map([
  ["Delivery scope and tooling", ["ubuntu-24.04"]],
  ["Affected engineering checks", ["macos-15", "ubuntu-24.04"]],
  [windowsJobs.windows, ["windows-2022"]],
  ["Farfold delivery check", ["ubuntu-24.04"]],
]);
const positive = (n) => Number.isSafeInteger(n) && n > 0;
function time(value) {
  assert.match(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  const s = Date.parse(value) / 1000;
  assert.ok(positive(s));
  return s;
}

// Observed use only. The gate's Ubuntu time and overlapping Windows time
// are already in machine totals, not additional usage or estimated savings.
const schedulingUsage = () => ({
  jobs: 0,
  ubuntuSeconds: 0,
  skippedOnMiss: 0,
  windowsSecondsOnMiss: 0,
});

export function measureDelivery(run, page, annotations = () => []) {
  const { id, run_attempt: attempt, head_sha: head, event, conclusion } = run;
  assert.ok(positive(id) && positive(attempt) && attempt <= 25);
  assert.equal(run.repository.full_name, repo);
  assert.equal(run.path, ".github/workflows/delivery.yml");
  assert.ok(
    event === "pull_request" ||
      (event === "push" && run.head_branch === "main"),
  );
  assert.match(head, /^[a-f0-9]{40}$/);
  const start = time(run.created_at);
  if (run.status !== "completed") {
    assert.ok(
      ["queued", "requested", "waiting", "pending", "in_progress"].includes(
        run.status,
      ),
    );
    return { id, state: "active" };
  }
  assert.ok(
    ["success", "failure", "cancelled", "timed_out"].includes(conclusion),
  );
  const last = attempt === 1 ? start : time(run.run_started_at),
    end = time(run.updated_at);
  assert.ok(start <= last && last <= end);
  const { jobs, total_count } = page;
  // All attempts of one run must have the same known layout, including skips.
  const gated = jobs.some((j) => j.name === windowsJobs.admission);
  const roles = new Map(original);
  if (gated) roles.set(windowsJobs.admission, ["ubuntu-24.04"]);
  assert.equal(total_count, attempt * roles.size);
  assert.equal(jobs.length, total_count);
  assert.equal(new Set(jobs.map((job) => job.id)).size, total_count);
  const machines = { ubuntu: 0, macos: 0, windows: 0 };
  const seen = new Map();
  let carried = 0,
    retryMachineSeconds = 0,
    missedMac = 0,
    unconfirmedMac = 0;
  let group, windowsSeconds, macSeconds;
  const missedAt = new Set();
  const scheduling = schedulingUsage();
  let previousMiss = false;
  let previousEnd = start;
  for (let i = 1; i <= attempt; i++) {
    const batch = jobs.filter((job) => job.run_attempt === i);
    // A fresh execution cannot overlap an earlier attempt. Jobs in the
    // same attempt can run concurrently, regardless of API order.
    let batchEnd = previousEnd;
    const fresh = (a, b) => {
      assert.ok(a >= previousEnd && (i === attempt ? a >= last : b <= last));
      batchEnd = Math.max(batchEnd, b);
    };
    assert.equal(new Set(batch.map((job) => job.name)).size, roles.size);
    const windowsBefore = machines.windows;
    let reused = false,
      freshMiss = false;
    let missEnd, decisionEnd;
    for (const j of batch) {
      assert.ok(
        positive(j.id) &&
          j.run_id === id &&
          j.head_sha === head &&
          j.status === "completed",
      );
      assert.ok(
        j.labels.length === 1 && roles.get(j.name)?.includes(j.labels[0]),
      );
      const os = j.labels[0].split("-")[0];
      if (j.conclusion === "skipped") {
        // GitHub uses null for intentionally skipped jobs, and zero for
        // some historical exports. Neither is an unassigned cancellation.
        assert.ok(j.runner_id === null || j.runner_id === 0);
        assert.ok(
          j.steps === null || (Array.isArray(j.steps) && !j.steps.length),
        );
        continue;
      }
      if (j.runner_id === 0) {
        assert.equal(j.conclusion, "cancelled");
        assert.ok(Array.isArray(j.steps) && !j.steps.length);
        if (os === "macos") {
          if (unassigned(j, annotations)) {
            const a = time(j.started_at),
              b = time(j.completed_at);
            assert.ok(start <= a && a < b && b <= end);
            const key = JSON.stringify([a, b]);
            if (!missedAt.has(key)) {
              fresh(a, b);
              missedMac++;
              freshMiss = true;
              missEnd = b;
              missedAt.add(key);
            }
          } else unconfirmedMac++;
        }
        continue;
      }
      assert.ok(
        positive(j.runner_id) &&
          ["success", "failure", "cancelled", "timed_out"].includes(
            j.conclusion,
          ),
      );
      const a = time(j.started_at),
        b = time(j.completed_at);
      assert.ok(start <= a && a <= b && b <= end);
      // GitHub can give a carried job a NEW id in a retry. Match the
      // original execution, including its runner and both timestamps.
      const key = JSON.stringify([j.name, os, j.runner_id, a, b]);
      if (seen.has(key)) {
        assert.equal(seen.get(key), j.conclusion);
        reused = true;
        carried++;
        continue;
      }
      // Only a confirmed carried job can predate the last attempt.
      fresh(a, b);
      seen.set(key, j.conclusion);
      machines[os] += b - a;
      if (j.name === windowsJobs.admission) {
        scheduling.jobs++;
        scheduling.ubuntuSeconds += b - a;
        // A failed checkout or setup on the same job is not a scheduling
        // decision. A missing or early decision is not evidence either.
        const failures = Array.isArray(j.steps)
          ? j.steps.filter((s) => s?.conclusion === "failure")
          : [];
        const [step] = failures;
        if (
          j.conclusion === "failure" &&
          failures.length === 1 &&
          step.name === "Check whether Windows should start" &&
          step.status === "completed"
        ) {
          const started = Date.parse(step.started_at) / 1000;
          const ended = Date.parse(step.completed_at) / 1000;
          if (a <= started && started <= ended && ended <= b)
            decisionEnd = ended;
        }
      }
      if (i > 1) retryMachineSeconds += b - a;
    }
    if (freshMiss && !reused) {
      scheduling.windowsSecondsOnMiss += machines.windows - windowsBefore;
      if (
        previousMiss &&
        decisionEnd >= missEnd &&
        batch.filter(
          (j) => j.labels[0] === "windows-2022" && j.conclusion === "skipped",
        ).length === 1
      )
        scheduling.skippedOnMiss++;
    }
    previousEnd = batchEnd;
    previousMiss = freshMiss && !reused;
    if (i === attempt && conclusion === "success") {
      const job = (name) => batch.find((j) => j.name === name);
      const [scope, affected, , verify] = [...original.keys()].map(job);
      const windows = job(windowsJobs.windows);
      if (gated)
        assert.equal(
          job(windowsJobs.admission).conclusion,
          i > 1 &&
            affected.conclusion === "success" &&
            affected.labels[0] === "macos-15" &&
            windows.conclusion === "success"
            ? "success"
            : "skipped",
        );
      assert.equal(scope.conclusion, "success");
      assert.equal(verify.conclusion, "success");
      assert.ok(
        [affected, windows].every((j) =>
          ["success", "skipped"].includes(j.conclusion),
        ),
      );
      const platforms = [affected, windows]
        .filter((j) => j.conclusion === "success")
        .map((j) => j.labels[0].split("-")[0]);
      group = reused ? "carried" : platforms.join("+") || "tooling";
      if (!reused) {
        const duration = (j) => time(j.completed_at) - time(j.started_at);
        if (platforms.includes("macos")) macSeconds = duration(affected);
        if (windows.conclusion === "success") {
          windowsSeconds = duration(windows);
        }
      }
    }
  }
  return {
    id,
    event,
    state: conclusion,
    attempt,
    group,
    created: start,
    seconds: end - start,
    finalSeconds: end - last,
    machines,
    retryMachineSeconds,
    scheduling,
    carried,
    missedMac,
    unconfirmedMac,
    ...(windowsSeconds !== undefined && { windowsSeconds }),
    ...(macSeconds !== undefined && { macSeconds }),
  };
}

function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (p) => sorted[Math.ceil(p * sorted.length) - 1] ?? null;
  return { count: sorted.length, p50: percentile(0.5), p90: percentile(0.9) };
}

// Compare like events and job sets only. A review hint never blocks shipping.
function changes(set) {
  const signals = [];
  for (const event of ["pull_request", "push"]) {
    const samples = set
      .filter((r) => r.event === event)
      .sort((a, b) => b.created - a.created || b.id - a.id);
    if (samples.length < 20) continue;
    for (const metric of [
      "seconds",
      "finalSeconds",
      "windowsSeconds",
      "macSeconds",
    ]) {
      if (!samples.slice(0, 20).every((r) => Number.isFinite(r[metric])))
        continue;
      const median = (offset) =>
        distribution(samples.slice(offset, offset + 10).map((r) => r[metric]))
          .p50;
      const current = median(0),
        prior = median(10);
      if (current - prior >= 60 && current * 10 >= prior * 11)
        signals.push({ event, metric, prior, current });
    }
  }
  return signals;
}
// Advisory only. Use the already-read attempt. One slow success just prompts
// a comparison, never a repartition or a second CI run.
export function successHint(run, jobs) {
  if (run.conclusion !== "success" || run.status !== "completed") return;
  if (run.run_attempt > 1)
    return {
      reason: "retry",
      next: "核查交付计时的重试成本、沿用作业与触发原因。",
    };
  try {
    const row = measureDelivery(run, { jobs, total_count: jobs.length });
    if (row.group === "macos+windows" && row.finalSeconds > 45 * 60) {
      return {
        reason: "long-dual",
        seconds: row.finalSeconds,
        next: "查近期同类交付的两端耗时和排队，一次超过目标不足以证明变慢。",
      };
    }
  } catch {
    // Timing metadata can be missing even if acceptance evidence is present.
  }
}

function investigations(groups, repeatMac) {
  const actions = [];
  if (repeatMac.length)
    actions.push({
      reason: "repeated-mac",
      next: "核多次未分配的注释、等待和 Windows 启动记录，避免重复空跑。",
    });
  for (const [group, item] of Object.entries(groups)) {
    if (item.aboveTarget.length || item.slower.length) {
      const windows = item.slower.some((x) => x.metric === "windowsSeconds");
      const mac = item.slower.some((x) => x.metric === "macSeconds");
      actions.push({
        group,
        reason: "timing",
        next: [
          windows && "对比 Windows 步骤和新增慢用例。",
          mac && "核 Mac 准备和执行耗时。",
          "区分排队、重跑和执行，复查前次改进是否持续有效。",
        ]
          .filter(Boolean)
          .join(""),
      });
    }
  }
  return actions;
}
export function summarizeDelivery(rows) {
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  const measured = rows.filter((r) => r.machines);
  const sum = (f) => measured.reduce((total, row) => total + f(row), 0);
  const success = measured.filter(
    (row) => row.group && row.group !== "carried",
  );
  const groups = {};
  for (const group of new Set(success.map((r) => r.group))) {
    const set = success.filter((r) => r.group === group);
    const observed = distribution(set.map((r) => r.seconds));
    const final = distribution(set.map((r) => r.finalSeconds));
    const aboveTarget = [];
    if (group === "macos+windows" && set.length >= 10) {
      if (final.p50 > 45 * 60) aboveTarget.push("final-p50");
      if (observed.p50 > 50 * 60) aboveTarget.push("elapsed-p50");
      if (observed.p90 > 90 * 60) aboveTarget.push("elapsed-p90");
    }
    groups[group] = {
      observed,
      final,
      aboveTarget,
      slower: changes(set),
      ...(set.every((r) => Number.isFinite(r.windowsSeconds)) && {
        windows: distribution(set.map((r) => r.windowsSeconds)),
      }),
      ...(set.every((r) => Number.isFinite(r.macSeconds)) && {
        mac: distribution(set.map((r) => r.macSeconds)),
      }),
      retried: set.filter((r) => r.attempt > 1).length,
      beforeFinalSeconds: set.reduce(
        (n, r) => n + r.seconds - r.finalSeconds,
        0,
      ),
    };
  }
  const scheduling =
    measured.length &&
    measured.every((r) =>
      Object.keys(schedulingUsage()).every(
        (key) =>
          Number.isSafeInteger(r.scheduling?.[key]) && r.scheduling[key] >= 0,
      ),
    )
      ? schedulingUsage()
      : null;
  if (scheduling)
    for (const key of Object.keys(scheduling))
      scheduling[key] = sum((r) => r.scheduling[key]);
  const repeatMac = measured.filter((r) => r.missedMac > 1).map((r) => r.id);
  return {
    sampled: rows.length,
    measured: measured.length,
    active: rows.filter((r) => r.state === "active").map((r) => r.id),
    unknown: rows.filter((r) => r.state === "unknown").map((r) => r.id),
    failures: measured.filter((r) => ["failure", "timed_out"].includes(r.state))
      .length,
    cancelled: measured.filter((r) => r.state === "cancelled").length,
    successWithCarriedJobs: measured
      .filter((r) => r.group === "carried")
      .map((r) => r.id),
    carriedJobs: sum((r) => r.carried),
    machineSeconds: Object.fromEntries(
      ["ubuntu", "macos", "windows"].map((os) => [
        os,
        sum((r) => r.machines[os]),
      ]),
    ),
    retryMachineSeconds: sum((r) => r.retryMachineSeconds),
    scheduling,
    macUnassigned: sum((r) => r.missedMac),
    macUnconfirmed: sum((r) => r.unconfirmedMac),
    repeatMac,
    investigations: investigations(groups, repeatMac),
    groups,
  };
}

function get(path) {
  return JSON.parse(
    execFileSync(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        "--method",
        "GET",
        "repos/" + repo + "/" + path,
      ],
      {
        timeout: 15000,
        maxBuffer: 8 * 1024 * 1024,
        encoding: "utf8",
        stdio: "pipe",
      },
    ),
  );
}
export function readTiming(args, read = get) {
  const recent = args[0] === "--recent";
  const count = recent ? Number(args[1]) : args.length;
  assert.ok(positive(count) && count <= 100);
  if (recent) assert.ok(args.length === 2 && String(count) === args[1]);
  else {
    assert.equal(new Set(args).size, args.length);
    assert.ok(
      args.every((x) => positive(Number(x)) && String(Number(x)) === x),
    );
  }
  const runs = recent
    ? read(
        "actions/workflows/delivery.yml/runs?exclude_pull_requests=true&per_page=" +
          count,
      ).workflow_runs
    : args.map((id) => ({ id: Number(id) }));
  assert.ok(Array.isArray(runs) && runs.length > 0 && runs.length <= count);
  assert.equal(new Set(runs.map((r) => r.id)).size, runs.length);
  const rows = runs.map((item) => {
    assert.ok(positive(item.id));
    try {
      const run = recent ? item : read("actions/runs/" + item.id);
      assert.equal(run.id, item.id);
      const path = "actions/runs/" + run.id + "/jobs?filter=all&per_page=100";
      let page = run.status === "completed" ? read(path) : null;
      if (page?.total_count > 100) {
        assert.ok(page.total_count <= 150 && page.jobs.length === 100);
        const extra = read(path + "&page=2");
        assert.equal(extra.total_count, page.total_count);
        page = { ...page, jobs: [...page.jobs, ...extra.jobs] };
      }
      return measureDelivery(run, page, (id) =>
        read("check-runs/" + id + "/annotations?per_page=100"),
      );
    } catch {
      return { id: item.id, state: "unknown" };
    }
  });
  return { summary: summarizeDelivery(rows), rows };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const timing = readTiming(process.argv.slice(2));
    console.log(JSON.stringify(timing, null, 2));
    if (timing.summary.unknown.length === timing.summary.sampled)
      process.exitCode = 1;
  } catch {
    console.error(
      "Unable to read delivery timings. Supply unique run IDs or --recent 1..100 and check GitHub access.",
    );
    process.exitCode = 1;
  }
}
