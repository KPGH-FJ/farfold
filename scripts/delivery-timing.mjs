// Advisory only. Workflow time cannot establish candidate identity, artifact
// provenance or product acceptance. Never poll or write to the task cursor.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const repo = "KPGH-FJ/farfold";
const roles = new Map([
  ["Delivery scope and tooling", ["ubuntu-24.04"]],
  ["Affected engineering checks", ["macos-15", "ubuntu-24.04"]],
  ["Windows affected engineering checks", ["windows-2022"]],
  ["Farfold delivery check", ["ubuntu-24.04"]],
]);
const unassigned =
  "The job was not acquired by Runner of type hosted even after multiple attempts";
const positive = (n) => Number.isSafeInteger(n) && n > 0;
function time(value) {
  assert.match(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  const s = Date.parse(value) / 1000;
  assert.ok(positive(s));
  return s;
}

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
  // Only the four known jobs, once per attempt, including skipped jobs.
  assert.equal(total_count, attempt * roles.size);
  assert.equal(jobs.length, total_count);
  assert.equal(new Set(jobs.map((job) => job.id)).size, total_count);
  const machines = { ubuntu: 0, macos: 0, windows: 0 };
  const seen = new Map();
  let carried = 0,
    retryMachineSeconds = 0,
    missedMac = 0,
    unconfirmedMac = 0;
  let group;
  for (let i = 1; i <= attempt; i++) {
    const batch = jobs.filter((job) => job.run_attempt === i);
    assert.equal(new Set(batch.map((job) => job.name)).size, roles.size);
    let reused = false;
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
          if (annotations(j.id).some((note) => note.message === unassigned))
            missedMac++;
          else unconfirmedMac++;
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
      assert.ok(i === attempt ? a >= last : b <= last);
      seen.set(key, j.conclusion);
      machines[os] += b - a;
      if (i > 1) retryMachineSeconds += b - a;
    }
    if (i === attempt && conclusion === "success") {
      const [scope, affected, windows, verify] = [...roles.keys()].map((name) =>
        batch.find((j) => j.name === name),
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
    carried,
    missedMac,
    unconfirmedMac,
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
    for (const metric of ["seconds", "finalSeconds"]) {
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
      retried: set.filter((r) => r.attempt > 1).length,
      beforeFinalSeconds: set.reduce(
        (n, r) => n + r.seconds - r.finalSeconds,
        0,
      ),
    };
  }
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
    macUnassigned: sum((r) => r.missedMac),
    macUnconfirmed: sum((r) => r.unconfirmedMac),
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
      const page =
        run.status === "completed"
          ? read("actions/runs/" + run.id + "/jobs?filter=all&per_page=100")
          : null;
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
