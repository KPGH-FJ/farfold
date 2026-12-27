import { expect, it } from "vitest";
import {
  measureDelivery,
  readTiming,
  summarizeDelivery,
} from "./delivery-timing.mjs";

const iso = (t) =>
  new Date((1767225600 + t) * 1000).toISOString().replace(".000", "");
const run = {
  repository: { full_name: "KPGH-FJ/farfold" },
  id: 12,
  run_attempt: 1,
  event: "pull_request",
  head_sha: "a".repeat(40),
  path: ".github/workflows/delivery.yml",
  status: "completed",
  conclusion: "success",
  created_at: iso(0),
  run_started_at: iso(1),
  updated_at: iso(200),
};
const labels = ["ubuntu-24.04", "macos-15", "windows-2022", "ubuntu-24.04"];
function jobs(attempt = 1) {
  const offset = (attempt - 1) * 400;
  return [
    "Delivery scope and tooling",
    "Affected engineering checks",
    "Windows affected engineering checks",
    "Farfold delivery check",
  ].map((name, i) => ({
    id: attempt * 10 + i,
    run_id: run.id,
    run_attempt: attempt,
    name,
    head_sha: run.head_sha,
    runner_id: i + 100,
    labels: [labels[i]],
    started_at: iso(offset + [1, 20, 20, 195][i]),
    completed_at: iso(offset + [15, 110, 190, 198][i]),
    status: "completed",
    conclusion: "success",
    steps: [{}],
  }));
}
const page = (jobs) => ({ jobs, total_count: jobs.length });
const retry = {
  ...run,
  run_attempt: 2,
  run_started_at: iso(400),
  updated_at: iso(600),
};
it("separates wall time, prior attempts, machine seconds and parallel costs", () => {
  const first = jobs();
  first[1].conclusion = first[3].conclusion = "failure";
  const row = measureDelivery(retry, page([...jobs(2), ...first]));
  expect(row).toMatchObject({
    seconds: 600,
    finalSeconds: 200,
    machines: { ubuntu: 34, macos: 180, windows: 340 },
    group: "macos+windows",
    retryMachineSeconds: 277,
  });
  const next = jobs(2);
  next[2] = { ...first[2], id: next[2].id, run_attempt: 2 };
  const reused = measureDelivery(retry, page([...first, ...next]));
  expect(reused).toMatchObject({
    group: "carried",
    carried: 1,
    retryMachineSeconds: 107,
    machines: { windows: 170 },
  });
  expect(summarizeDelivery([reused])).toMatchObject({
    successWithCarriedJobs: [12],
    carriedJobs: 1,
    groups: {},
  });
  expect(Object.keys(summarizeDelivery([reused]).groups)).toEqual([]);
  // Old times alone do not prove reuse. A different runner makes this
  // incompatible with both the first execution and the final attempt.
  next[2].runner_id++;
  expect(() => measureDelivery(retry, page([...first, ...next]))).toThrow();
});

it.each(["run", "jobs", "annotations"])(
  "isolates an unavailable %s response to the affected observation",
  (missing) => {
    const data = readTiming(["12", "13"], (path) => {
      if (path === "actions/runs/13") return { ...run, id: 13 };
      if (path.startsWith("actions/runs/13/jobs?"))
        return page(jobs().map((job) => ({ ...job, run_id: 13 })));
      if (path === "actions/runs/12" && missing !== "run")
        return { ...run, conclusion: "failure" };
      if (
        path.startsWith("actions/runs/12/jobs?") &&
        missing === "annotations"
      ) {
        const rows = jobs();
        Object.assign(rows[1], {
          runner_id: 0,
          conclusion: "cancelled",
          steps: [],
        });
        return page(rows);
      }
      throw new Error("hidden details");
    });
    expect(data.summary).toMatchObject({
      sampled: 2,
      unknown: [12],
      measured: 1,
    });
    expect(data.rows[1].group).toBe("macos+windows");
    expect(JSON.stringify(data)).not.toContain("hidden");
  },
);

it("keeps an active run separate and recognizes an unassigned cancellation only with an exact annotation", () => {
  const rows = jobs();
  rows[1] = { ...rows[1], runner_id: 0, conclusion: "cancelled", steps: [] };
  rows[3].conclusion = "failure";
  const observed = measureDelivery(
    { ...run, conclusion: "failure" },
    page(rows),
    (id) => {
      expect(id).toBe(rows[1].id);
      return [
        {
          message:
            "The job was not acquired by Runner of type hosted even after multiple attempts",
        },
      ];
    },
  );
  expect(observed).toMatchObject({
    missedMac: 1,
    machines: { macos: 0, windows: 170 },
  });
  expect(
    measureDelivery({ ...run, conclusion: "failure" }, page(rows)),
  ).toMatchObject({ missedMac: 0, unconfirmedMac: 1 });
  const active = readTiming(["--recent", "1"], (path) => {
    expect(path).toMatch(/^actions\/workflows\/delivery\.yml\/runs\?/);
    return {
      workflow_runs: [{ ...run, status: "in_progress", conclusion: null }],
    };
  });
  expect(active.summary).toMatchObject({ active: [12], measured: 0 });
  expect(active.rows[0]).not.toHaveProperty("seconds");
});

it("accepts actual skipped-job nulls, exposes no raw metadata and reads only fixed paths", () => {
  const rows = jobs();
  for (const i of [1, 2])
    rows[i] = {
      ...rows[i],
      conclusion: "skipped",
      runner_id: null,
      steps: [],
      labels: [i === 1 ? labels[0] : labels[2]],
    };
  const responses = {
    "actions/runs/12": { ...run, display_title: "hidden" },
    "actions/runs/12/jobs?filter=all&per_page=100": page(rows),
  };
  const data = readTiming(["12"], (path) => responses[path]);
  expect(data.rows[0].group).toBe("tooling");
  expect(JSON.stringify(data)).not.toContain("hidden");
  for (const args of [
    [],
    ["0"],
    ["12", "12"],
    ["x/y"],
    ["--recent", "101"],
    ["--recent", "-1"],
    ["--recent", "1", "extra"],
  ]) {
    const seen = [];
    expect(() => readTiming(args, (path) => seen.push(path))).toThrow();
    expect(seen).toEqual([]);
  }
});

it.each([
  (j) => j.pop(),
  (j) => j.push({ ...j[0] }),
  (j) => (j[0].id = j[1].id),
  (j) => j[0].run_id++,
  (j) => j[0].run_attempt++,
  (j) => (j[0].head_sha = "b".repeat(40)),
  (j) => (j[2].conclusion = "failure"),
  (j) => (j[2].name = "hidden"),
  (j) => (j[2].labels = ["other"]),
  (j) => (j[2].started_at = iso(210)),
  (j) => (j[2].completed_at = null),
  (j) => (j[1].runner_id = 0),
])(
  "does not report an ambiguous or inconsistent job set as green (%#)",
  (mutate) => {
    const batch = jobs();
    mutate(batch);
    const data = readTiming(["12"], (path) =>
      path.endsWith("/12") ? run : page(batch),
    );
    expect(data.summary).toMatchObject({
      unknown: [12],
      measured: 0,
      groups: {},
    });
  },
);

it("flags sustained delays only with comparable completed samples", () => {
  const row = measureDelivery(run, page(jobs()));
  const samples = Array.from({ length: 20 }, (_, i) => ({
    ...row,
    id: 100 + i,
    created: i,
    seconds: i < 10 ? 2400 : 6000,
    finalSeconds: 2500,
  }));
  expect(summarizeDelivery(samples).groups[row.group]).toMatchObject({
    observed: { p50: 2400, p90: 6000 },
    aboveTarget: ["elapsed-p90"],
    slower: [
      { event: "pull_request", metric: "seconds", prior: 2400, current: 6000 },
    ],
  });
  samples[0].event = "push";
  expect(summarizeDelivery(samples).groups[row.group].slower).toEqual([]);
  expect(
    summarizeDelivery(samples.slice(-9)).groups[row.group].aboveTarget,
  ).toEqual([]);
  expect(() => summarizeDelivery([row, row])).toThrow();
});

it("includes the exact ten percent regression boundary", () => {
  const row = measureDelivery(run, page(jobs()));
  const samples = Array.from({ length: 20 }, (_, i) => ({
    ...row,
    id: 100 + i,
    created: i,
    seconds: i < 10 ? 3000 : 3300,
    finalSeconds: i < 10 ? 3000 : 3299,
  }));
  expect(summarizeDelivery(samples).groups[row.group].slower).toEqual([
    { event: "pull_request", metric: "seconds", prior: 3000, current: 3300 },
  ]);
});
