import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { hostedMac, probeMac, windowsAdmission } from "./delivery-runner.mjs";

const target = { run: 273, attempt: 2, head: "a".repeat(40) };
const note = {
  annotation_level: "failure",
  message:
    "The job was not acquired by Runner of type hosted even after multiple attempts",
};
function job(n = 2, change = {}) {
  return {
    id: 30000 + n,
    run_id: target.run,
    run_attempt: n,
    head_sha: target.head,
    name: "Affected engineering checks",
    labels: ["macos-15"],
    created_at: "2026-12-27T0" + n + ":00:00Z",
    started_at: "2026-12-27T0" + n + ":00:00Z",
    completed_at: "2026-12-27T0" + n + ":15:01Z",
    status: "completed",
    conclusion: "cancelled",
    runner_id: 0,
    steps: [],
    ...change,
  };
}
const queued = {
  runner_id: null,
  steps: [],
  status: "queued",
  conclusion: null,
  completed_at: null,
};
const running = {
  runner_id: 101,
  steps: [{ status: "in_progress" }],
  status: "in_progress",
  conclusion: null,
  completed_at: null,
};
const done = {
  status: "completed",
  conclusion: "success",
  runner_id: 101,
  steps: [{ status: "completed", conclusion: "success" }],
};
const source =
  (rows, notes = [note], count = rows.length) =>
  (path) => {
    if (path === "actions/runs/273/attempts/2/jobs?per_page=100")
      return { jobs: rows, total_count: count };
    if (path === "check-runs/30002/annotations?per_page=100") return notes;
    throw Error("unexpected request");
  };

it("requires a unique failed assignment in the expected run, attempt, native job and candidate", async () => {
  const proof = await hostedMac(
    target,
    source(
      [job()],
      [note, { annotation_level: "notice", message: "unrelated notice" }],
    ),
  );
  expect(proof.state).toBe("unassigned");
  for (const read of [
    source([]),
    source([job(), job()]),
    source([job()], [note], 2),
    source([job()], []),
    source([job()], [note, note]),
    source(
      [job()],
      [note, { annotation_level: "failure", message: "test failed" }],
    ),
    source([job()], [{ message: note.message }]),
    source([job()], [{ ...note, message: "cancelled by user" }]),
    source([job()], [null]),
    source([job()], null),
    ...[
      { id: 0 },
      { status: "queued" },
      { conclusion: "failure" },
      { runner_id: 356 },
      { runner_id: null },
      { steps: [{ status: "completed" }] },
      { steps: null },
      { head_sha: "d".repeat(40) },
      { labels: ["macos-15", "x"] },
      { labels: ["ubuntu-24.04"] },
      { name: "Windows affected engineering checks" },
      { run_id: 274 },
      { run_attempt: 1 },
      { completed_at: null },
      { created_at: "bad" },
    ].map((x) => source([job(2, x)])),
  ])
    expect((await hostedMac(target, read)).state).not.toBe("unassigned");
});

it("requires evidence of execution, not a timestamp or a nonzero runner alone", async () => {
  for (const [change, state] of [
    [queued, "queued"],
    [running, "running"],
    [done, "succeeded"],
    [{ ...done, runner_id: 0 }, "unknown"],
    [{ ...done, steps: [] }, "unknown"],
    [{ ...done, completed_at: null }, "unknown"],
    [{ ...running, steps: [] }, "unknown"],
    [{ ...running, runner_id: 0 }, "unknown"],
    [{ ...running, steps: [{ status: "queued" }] }, "unknown"],
    [{ ...running, steps: [{ status: "completed" }] }, "running"],
    [
      {
        runner_id: 24,
        status: "completed",
        conclusion: "failure",
        steps: [{}],
      },
      "unknown",
    ],
  ])
    expect((await hostedMac(target, source([job(2, change)]))).state).toBe(
      state,
    );
});

it("preserves parallelism on a first run, ambiguous response, or ordinary failure", async () => {
  let requests = 0;
  const read = async () => {
    requests++;
    throw Error("not accessible");
  };
  expect(await windowsAdmission({ ...target, attempt: 1 }, read)).toBe(
    "parallel",
  );
  expect(requests).toBe(0);
  expect(await windowsAdmission(target, read)).toBe("parallel");
  expect(requests).toBe(1);
  for (const patch of [
    { run: "12/path" },
    { run: 0 },
    { attempt: -2 },
    { attempt: 0 },
    { head: "other" },
  ]) {
    expect(await windowsAdmission({ ...target, ...patch }, read)).toBe(
      "parallel",
    );
  }
  expect(requests).toBe(1);
  expect(
    await windowsAdmission(target, () => ({
      total_count: 1,
      jobs: [job(1, { conclusion: "failure", steps: [{}] })],
    })),
  ).toBe("parallel");
});

it("only withholds the repeat Windows workload if the current attempt also lost its Mac", async () => {
  for (const [steps, expected, delays] of [
    [[queued, running], "assigned", 1],
    [[queued, done], "assigned", 1],
    [[queued, {}], "unassigned", 1],
    [[{}], "unassigned", 0],
    [[{ created_at: job(1).created_at }], "parallel", 0],
    [[{ id: job(1).id }], "parallel", 0],
    [[{ steps: [{}] }], "parallel", 0],
    [[queued, { run_attempt: 1 }], "parallel", 1],
    [[queued, { id: 31000 }], "parallel", 1],
  ]) {
    let waits = 0;
    const read = (path) => {
      if (path === "actions/runs/273/attempts/1/jobs?per_page=100")
        return { total_count: 1, jobs: [job(1)] };
      if (path === "check-runs/30001/annotations?per_page=100") return [note];
      return source([job(2, steps[waits])])(path);
    };
    expect(
      await windowsAdmission(target, read, async () => {
        waits++;
      }),
    ).toBe(expected);
    expect(waits).toBe(delays);
  }
});

it("bounds queue observation and falls back to the complete checks", async () => {
  let waits = 0;
  const read = (path) => {
    if (path.includes("/annotations")) return [note];
    return {
      total_count: 1,
      jobs: [path.includes("/attempts/1/") ? job(1) : job(2, queued)],
    };
  };
  expect(
    await windowsAdmission(target, read, async () => {
      waits++;
    }),
  ).toBe("parallel");
  expect(waits).toBeGreaterThan(0);
  expect(waits).toBeLessThanOrEqual(32);
});

it("rechecks delayed confirmation but stops on conflicts, rejection and rate limits", async () => {
  const ok = job(2, done);
  for (const [from, to, state, waits] of [
    [job(2, running), ok, "succeeded", 1],
    [job(2, running), { ...ok, id: 999 }, "unknown", 1],
    [job(2, running), job(), "unknown", 1],
    [job(2, running), job(2, running), "pending", 1],
    [job(2, { runner_id: 18 }), ok, "unknown", 0],
    ["timeout", ok, "succeeded", 1],
    ["timeout", "timeout", "network", 1],
    [502, 502, "server", 1],
    [403, ok, "denied", 0],
    [429, ok, "limited", 0],
    ["limit", ok, "limited", 0],
    ["busy", ok, "limited", 0],
    ["malformed", ok, "invalid", 0],
    ["pages", ok, "invalid", 0],
  ]) {
    let requests = 0,
      elapsed = 0;
    const calls = [];
    const endpoint = "https://api.github.com/repos/KPGH-FJ/farfold/";
    const notes = endpoint + "check-runs/30002/annotations?per_page=100";
    const send = async (url, options) => {
      calls.push([url, options.redirect, Object.keys(options.headers).sort()]);
      if (url === notes) return Response.json([note]);
      const value = requests++ ? to : from;
      if (value === "timeout") throw Error("private");
      if (value === "malformed") return new Response("private");
      if (value === "pages")
        return new Response("{}", { headers: { link: "private" } });
      if (value === "limit")
        return new Response("private", {
          status: 403,
          headers: { "x-ratelimit-remaining": "0" },
        });
      if (value === "busy")
        return new Response("private", {
          status: 503,
          headers: { "retry-after": "120" },
        });
      if (typeof value === "number")
        return new Response("private", { status: value });
      return Response.json({ jobs: [value], total_count: 1 });
    };
    expect(
      await probeMac(target, send, async (ms) => {
        elapsed += ms;
      }),
    ).toBe(state);
    const paths = Array(waits + 1).fill(
      endpoint + "actions/runs/273/attempts/2/jobs?per_page=100",
    );
    if (to?.conclusion === "cancelled") paths.push(notes);
    expect(calls).toEqual(
      paths.map((url) => [url, "error", ["accept", "user-agent"]]),
    );
    expect(requests).toBe(waits + 1);
    expect(elapsed).toBe(waits * 5000);
  }
});

const probe = readFileSync(
  ".github/workflows/windows-launch-prerequisites.yml",
  "utf8",
).replaceAll("\r", "");
const experiment = probe
  .split("\n  mac-probe:\n")[1]
  .split("\n  selected:\n")[0];
it("keeps the scheduling probe opt-in, read-only and separate from Windows and delivery evidence", () => {
  expect(probe).toContain(
    "if: inputs.cohort != 'DeliveryComparison' && inputs.cohort != 'DeliveryScheduling'",
  );
  expect(
    experiment.match(/inputs\.cohort == 'DeliveryScheduling'/g),
  ).toHaveLength(4);
  expect(experiment.match(/runs-on: macos-15/g)).toHaveLength(2);
  for (const state of ["abandoned", "cancelled"]) {
    const match = "needs.mac-probe.result == '" + state + "'";
    expect(experiment.split(match)).toHaveLength(3);
  }
  expect(experiment).toContain(
    "success/succeeded|cancelled/unassigned|abandoned/unassigned)",
  );
  expect(experiment).toContain("needs.mac-evidence.result == 'success'");
  expect(experiment).toContain("persist-credentials: false");
  expect(experiment).not.toMatch(
    /: write|upload-artifact|continue-on-error|github\.token|secrets\./,
  );
});

it.skipIf(process.platform === "win32")(
  "cross-checks the scheduler signal with independent assignment evidence",
  () => {
    const script = experiment
      .split("Confirm the original assignment from hosted metadata")[1]
      .split("run: |\n")[1]
      .split("\n  mac-replacement:")[0];
    for (const PROBE of ["success", "abandoned", "cancelled", "failure", ""]) {
      for (const fact of ["succeeded", "unassigned", "unknown", "running"]) {
        const result = spawnSync(
          "bash",
          ["-c", 'node() { echo "$fact"; }\n' + script],
          { encoding: "utf8", env: { PROBE, fact } },
        );
        const ok =
          PROBE === "success"
            ? fact === "succeeded"
            : ["abandoned", "cancelled"].includes(PROBE) &&
              fact === "unassigned";
        expect(result.status).toBe(ok ? 0 : 1);
        const outcome = ok || fact === "unknown" ? fact : "conflict";
        expect(result.stdout).toBe("schedule=" + outcome + "\n");
      }
    }
  },
);

it.skipIf(process.platform === "win32")(
  "requires either one original host or exactly one verified replacement",
  () => {
    const script = experiment
      .split("Check a single assignment or a proven replacement")[1]
      .split("run: |\n")[1];
    for (const [values, accepted, attempt = "1"] of [
      ["success/success/skipped", true],
      ["success/success/skipped", false, "2"],
      ["success/skipped/skipped", false],
      ["success/skipped/skipped", false, "2"],
      ["cancelled/success/success", false, "2"],
      ["cancelled/success/success", true],
      ["abandoned/success/success", true],
      ["abandoned/success/success", false, "2"],
      ["abandoned/skipped/skipped", false],
      ["abandoned/skipped/success", false],
      ["abandoned/failure/success", false],
      ["abandoned/success/abandoned", false],
      ["success/skipped/success", false],
      ["cancelled/skipped/success", false],
      ["cancelled/success/cancelled", false],
      ["failure/success/success", false],
      ["skipped/skipped/skipped", false],
      ["cancelled/success/failure", false],
    ]) {
      const [PROBE, EVIDENCE, REPLACEMENT] = values.split("/");
      const result = spawnSync("bash", ["-eu", "-c", script], {
        env: { PROBE, EVIDENCE, REPLACEMENT, GITHUB_RUN_ATTEMPT: attempt },
        timeout: 2000,
      });
      expect(result.status).toBe(accepted ? 0 : 1);
    }
  },
);
