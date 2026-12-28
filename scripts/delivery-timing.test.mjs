import { expect, it } from "vitest";
import {
  measureDelivery,
  successHint,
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

const gated = (attempt = 1) => {
  const rows = jobs(attempt);
  return [
    ...rows,
    {
      ...rows[0],
      id: 10 * attempt + 4,
      name: "Windows scheduling after Mac assignment",
      ...(attempt === 1
        ? { runner_id: null, steps: [], conclusion: "skipped" }
        : { runner_id: 120 }),
    },
  ];
};
it("separates platform and retry costs without reading beyond this attempt", () => {
  expect(measureDelivery(run, page(gated()))).toMatchObject({
    macSeconds: 90,
    windowsSeconds: 170,
    scheduling: { jobs: 0, ubuntuSeconds: 0 },
  });
  const all = [...gated(), ...gated(2)];
  const paid = measureDelivery(retry, page(all));
  expect(paid.scheduling).toMatchObject({ jobs: 1, ubuntuSeconds: 14 });
  expect(successHint(retry, all)).toMatchObject({ reason: "retry" });
  all.at(-1).conclusion = "failure";
  expect(() => measureDelivery(retry, page(all))).toThrow();
  const long = { ...run, updated_at: iso(2800) };
  expect(successHint(long, gated())).toMatchObject({ reason: "long-dual" });
  expect(successHint(long, [])).toBeUndefined();
  const sample = measureDelivery(long, page(gated()));
  expect(
    summarizeDelivery(
      Array.from({ length: 10 }, (_, id) => ({ ...sample, id: id + 1 })),
    ).investigations,
  ).toContainEqual(expect.objectContaining({ reason: "timing" }));
});
it("separates multiple unassigned attempts from a consecutive failure and rejects impossible times", () => {
  const rows = [...jobs(1), ...jobs(2), ...jobs(3)];
  for (const j of rows) {
    if (j.name === "Farfold delivery check") j.conclusion = "failure";
    if (j.labels[0] !== "macos-15") continue;
    if (j.run_attempt === 2) j.conclusion = "failure";
    else Object.assign(j, { conclusion: "cancelled", runner_id: 0, steps: [] });
  }
  const read = () =>
    measureDelivery(
      {
        ...retry,
        conclusion: "failure",
        run_attempt: 3,
        run_started_at: iso(800),
        updated_at: iso(1000),
      },
      page(rows),
      () => [
        {
          message:
            "The job was not acquired by Runner of type hosted even after multiple attempts",
        },
      ],
    );
  const result = summarizeDelivery([read()]);
  expect(result.macUnassigned).toBe(2);
  expect(result.investigations[0].next).toContain("多次");
  expect(result.investigations[0].next).not.toContain("连续");
  // Earlier attempts can overlap even if both end before the final retry.
  const second = rows[5];
  rows[5] = {
    ...second,
    conclusion: "cancelled",
    runner_id: 0,
    steps: [],
    started_at: iso(30),
    completed_at: iso(100),
  };
  expect(read).toThrow();
  rows[5] = { ...second, started_at: iso(190) };
  expect(read).toThrow();
  rows[5] = { ...second, started_at: iso(198) };
  expect(read().missedMac).toBe(2);
  rows[5] = second;
  rows[9].started_at = rows[1].started_at;
  rows[9].completed_at = rows[1].completed_at;
  expect(read().missedMac).toBe(1);
  rows[9].completed_at = iso(840);
  expect(read).toThrow();
  rows[9].started_at = iso(890);
  expect(read).toThrow();
});

it("accounts for admission time and Windows activity on fresh, confirmed Mac misses only", () => {
  const rows = [...gated(), ...gated(2)];
  const miss = { runner_id: 0, steps: [], conclusion: "cancelled" };
  const skip = { runner_id: null, steps: [], conclusion: "skipped" };
  for (const row of rows) {
    if (row.labels[0] === "macos-15") Object.assign(row, miss);
    if (row.name === "Farfold delivery check") row.conclusion = "failure";
    if (row.run_attempt === 2 && row.labels[0] === "windows-2022")
      Object.assign(row, skip);
  }
  const notes = () => [
    {
      message:
        "The job was not acquired by Runner of type hosted even after multiple attempts",
      annotation_level: "failure",
    },
  ];
  const read = (annotations = notes) =>
    measureDelivery(
      { ...retry, conclusion: "failure" },
      page(rows),
      annotations,
    );
  const gate = rows[9];
  Object.assign(gate, {
    conclusion: "failure",
    started_at: iso(415),
    completed_at: iso(512),
    steps: [
      {
        name: "Check whether Windows should start",
        status: "completed",
        conclusion: "failure",
        started_at: iso(417),
        completed_at: iso(511),
      },
    ],
  });
  const result = summarizeDelivery([read(), { id: 23, state: "unknown" }]);
  expect(result.scheduling).toEqual({
    jobs: 1,
    ubuntuSeconds: 97,
    skippedOnMiss: 1,
    windowsSecondsOnMiss: 170,
  });
  expect(result.machineSeconds.windows).toBe(170);
  expect(
    summarizeDelivery([{ id: 23, state: "unknown" }]).scheduling,
  ).toBeNull();
  expect(
    summarizeDelivery([{ ...read(), scheduling: undefined }]).scheduling,
  ).toBeNull();
  const check = gate.steps[0];
  gate.steps = [{ ...check, name: "Prepare pinned runtime" }];
  expect(read().scheduling.skippedOnMiss).toBe(0);
  gate.steps = [check, { ...check }];
  expect(read().scheduling.skippedOnMiss).toBe(0);
  gate.steps = [{ ...check, completed_at: iso(418) }];
  gate.completed_at = iso(418);
  expect(read().scheduling.skippedOnMiss).toBe(0);
  gate.completed_at = iso(512);
  expect(read().scheduling.skippedOnMiss).toBe(0);
  gate.steps = [check];
  for (const patch of [
    {},
    { ...read().scheduling, jobs: -1 },
    { ...read().scheduling, skippedOnMiss: 1.1 },
  ])
    expect(
      summarizeDelivery([{ ...read(), scheduling: patch }]).scheduling,
    ).toBeNull();
  const oldTime = rows[1].started_at;
  rows[1].started_at = rows[6].started_at;
  expect(() => read()).toThrow();
  rows[1].started_at = oldTime;
  const unconfirmed = measureDelivery(
    { ...retry, conclusion: "failure" },
    page(rows),
    (id) => (id === rows[1].id ? [] : notes()),
  );
  expect(unconfirmed.scheduling.skippedOnMiss).toBe(0);
  expect(read(() => []).scheduling).toEqual({
    jobs: 1,
    ubuntuSeconds: 97,
    skippedOnMiss: 0,
    windowsSecondsOnMiss: 0,
  });
  gate.conclusion = "cancelled";
  expect(read().scheduling.skippedOnMiss).toBe(0);
  gate.conclusion = "failure";
  Object.assign(rows[7], miss);
  expect(read().scheduling.skippedOnMiss).toBe(0);
  Object.assign(rows[7], gated(2)[2], { started_at: iso(520) });
  gate.conclusion = "success";
  expect(read().scheduling).toEqual({
    jobs: 1,
    ubuntuSeconds: 97,
    skippedOnMiss: 0,
    windowsSecondsOnMiss: 240,
  });
  Object.assign(rows[7], rows[2], { id: 22, run_attempt: 2 });
  expect(read().scheduling.windowsSecondsOnMiss).toBe(170);
  const old = jobs();
  Object.assign(old[1], miss);
  old[3].conclusion = "failure";
  expect(
    measureDelivery({ ...run, conclusion: "failure" }, page(old), notes)
      .scheduling,
  ).toEqual({
    jobs: 0,
    ubuntuSeconds: 0,
    skippedOnMiss: 0,
    windowsSecondsOnMiss: 170,
  });
});
