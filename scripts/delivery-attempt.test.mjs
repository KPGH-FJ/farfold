import { expect, it } from "vitest";
import { diagnoseAttempt, sameDelivery } from "./delivery-attempt.mjs";

const base = "dae23771d8135ecbd11026d0819c7575717d582e";
const head = "f491c6cf482cb7a4548422d9ed66853b89efedf1";
const preview = "eb02b66998ccf074993bc6ad6ec009a582f7644f";
const old = "0cc45fd82c71c3e93fc56573827fc6e2f5106ccc";
const target = { base, prBase: base, head, preview, parents: [base, head] };
const run = {
  id: 51284938829,
  run_attempt: 1,
  head_sha: head,
  path: ".github/workflows/delivery.yml",
  pull_requests: [{ number: 237, base: { sha: base } }],
  status: "completed",
  conclusion: "failure",
  event: "pull_request",
};
const scope = {
  name: "Delivery scope and tooling",
  labels: ["ubuntu-24.04"],
  id: 1,
  conclusion: "success",
  head_sha: head,
};
const win = {
  name: "Windows affected engineering checks",
  labels: ["windows-2022"],
  id: 2,
  conclusion: "failure",
  head_sha: head,
};
const stamp = "2026-12-23T08:18:51.2017237Z ";
const log = (b = base) =>
  [
    "[command]/usr/bin/git log -1 --format=%H",
    preview,
    "  PR_HEAD: " + head,
    "  PR_BASE: " + b,
  ]
    .map((x) => stamp + x)
    .join("\r\n");
const check = (options = {}) =>
  diagnoseAttempt({
    run,
    target,
    resolveScope: () => ({
      frontend: false,
      macNative: false,
      windowsNative: true,
    }),
    logs: (id) => (id === 1 ? log() : ""),
    toolSuites: (sha) =>
      sha === preview ? { 14: "scripts/delivery-public.test.mjs" } : {},
    ...options,
    jobs: (options.jobs ?? [scope, win]).map((job) => ({
      run_id: (options.run ?? run).id,
      run_attempt: (options.run ?? run).run_attempt,
      status: "completed",
      ...job,
    })),
  });
it("compares the checked out merge and original event, never refreshed PR refs", () => {
  expect(sameDelivery(run, 237, head)).toBe(true);
  expect(sameDelivery(run, 238, head)).toBe(false);
  expect(
    check({
      jobs: [{ ...scope, conclusion: "failure" }],
      logs: () => log(old),
    }),
  ).toMatchObject({
    state: "stale-event",
    eventBase: old,
    checkout: preview,
    runId: 51284938829,
    attempt: 1,
  });
  expect(check({ target: { ...target, parents: [old, head] } }).state).toBe(
    "stale-event",
  );
  expect(check({ logs: () => log().replace(preview, old) }).state).toBe(
    "stale-event",
  );
  expect(check({ logs: () => "" }).state).toBe("unknown");
  expect(check({ logs: () => log() + "\n" + log(old) }).state).toBe("unknown");
});
it("follows an active run and keeps successful checks separate from acceptance", () => {
  expect(
    check({
      run: { ...run, status: "in_progress", conclusion: null },
      jobs: [scope],
    }).state,
  ).toBe("follow");
  expect(
    check({
      run: { ...run, conclusion: "success" },
      jobs: [
        scope,
        { ...win, conclusion: "success" },
        {
          ...scope,
          id: 3,
          name: "Affected engineering checks",
          conclusion: "skipped",
        },
        { ...scope, id: 4, name: "Farfold delivery check" },
      ],
    }).state,
  ).toBe("verify-results");
});
it("retains the controlled test stage without exposing test output", () => {
  const result = check({
    logs: (id) =>
      id === 1
        ? log()
        : stamp +
          "step=09 ms=1891629 exit=101\r\nprivate content\n" +
          stamp +
          "step=09 ms=1 exit=private",
  });
  expect(result).toMatchObject({
    state: "engineering-failed",
    failures: [{ platform: "Windows", step: "09", exit: "101" }],
  });
  expect(JSON.stringify(result)).not.toContain("private");
  expect(check({ jobs: [scope, { ...win, head_sha: old }] }).state).toBe(
    "unknown",
  );
});
it("requires an explicit runner annotation on the cancelled job", () => {
  const jobs = [
    scope,
    {
      ...win,
      name: "Affected engineering checks",
      runner_id: 0,
      labels: ["macos-15"],
      conclusion: "cancelled",
    },
  ];
  const push = { ...run, event: "push", id: 51281286495 };
  expect(
    check({ jobs, run: push, target: null, annotations: () => [] }).state,
  ).toBe("unknown");
  expect(
    check({
      jobs,
      run: push,
      target: null,
      annotations: () => [
        {
          message:
            "The job was not acquired by Runner of type hosted even after multiple attempts",
        },
      ],
    }),
  ).toMatchObject({
    state: "runner-unavailable",
    failures: [{ platform: "Mac" }],
  });
});

it("checks the label, preserves mixed failures and diagnoses the tooling job", () => {
  const front = {
    ...win,
    name: "Affected engineering checks",
    labels: ["ubuntu-24.04"],
  };
  const logs = (id) => (id === 1 ? log() : stamp + "step=05 ms=12 exit=1");
  expect(check({ jobs: [scope, front], logs })).toMatchObject({
    state: "engineering-failed",
    failures: [{ platform: "Ubuntu", step: "05" }],
  });
  for (const labels of [
    undefined,
    ["macos-15", "ubuntu-24.04"],
    ["windows-2022"],
  ])
    expect(check({ jobs: [scope, { ...front, labels }], logs }).state).toBe(
      "unknown",
    );
  expect(
    check({
      jobs: [{ ...scope, conclusion: "failure" }],
      logs: () =>
        [
          log(),
          logs(2),
          stamp + "tool-suite=15",
          stamp + "tool-case=PUB03-timeout",
        ].join("\n"),
    }),
  ).toMatchObject({
    state: "engineering-failed",
    failures: [
      {
        platform: "Ubuntu",
        step: "05",
        job: "tooling",
        suite: 15,
        testCase: "PUB03",
        category: "timeout",
      },
    ],
  });
  for (const extra of [
    ["tool-suite=15", "tool-suite=abc", "tool-case=PUB03-timeout"],
    ["tool-suite=17", "tool-case=PUB03-timeout"],
    ["tool-suite=15", "tool-case=PUB00-timeout"],
    ["tool-suite=15", "tool-case=PUB01-assertion hidden"],
    ["tool-suite=15", "tool-case=PUB01-timeout", "tool-case=PUB02-unknown"],
    ["tool-case=PUB01-timeout"],
  ]) {
    const result = check({
      jobs: [{ ...scope, conclusion: "failure" }],
      logs: () => [log(), logs(2), ...extra.map((x) => stamp + x)].join("\n"),
    });
    if (extra.includes("tool-suite=abc"))
      expect(result.failures[0].suite).toBeUndefined();
    expect(result.failures[0].testCase).toBeUndefined();
    expect(result.failures[0].category).toBeUndefined();
  }
  const cancelled = {
    ...front,
    id: 3,
    labels: ["macos-15"],
    runner_id: 0,
    conclusion: "cancelled",
  };
  expect(
    check({
      jobs: [scope, cancelled, win],
      annotations: () => [
        {
          message:
            "The job was not acquired by Runner of type hosted even after multiple attempts",
        },
      ],
    }),
  ).toMatchObject({
    state: "unknown",
    failures: [
      { platform: "Mac", runner: "unavailable" },
      { platform: "Windows", reason: "unknown" },
    ],
  });
});

const after = { base, prBase: base, head, preview, openMain: true };
const success = { ...run, conclusion: "success" };
it.each([
  [old, base, "pr-base-before"],
  [base, old, "pr-base-after"],
])("isolates PR-only drift before %s and after %s", (prBase, later, key) => {
  const detail = check({
    run: success,
    jobs: [scope],
    target: { ...target, prBase, after: { ...after, prBase: later } },
  });
  expect(detail).toMatchObject({
    state: "pr-metadata-mismatch",
    mismatches: [key],
    checkoutVerified: true,
  });
});
it("preserves a completed engineering failure across a later change of preview or main", () => {
  const result = check({
    target: {
      ...target,
      prBase: base,
      after: { ...after, base: old, preview: old },
    },
    logs: (id) => (id === 1 ? log() : stamp + "step=09 ms=1 exit=101"),
  });
  expect(result).toMatchObject({
    state: "engineering-failed",
    failures: [{ platform: "Windows", step: "09", exit: "101" }],
  });
  expect(result.mismatches).toEqual(
    expect.arrayContaining([
      "main-changed",
      "preview-changed",
      "pr-base-after",
    ]),
  );
  const retired = check({
    target: { ...target, preview: old },
    logs: (id) => (id === 1 ? log() : stamp + "step=09 ms=1 exit=101"),
  });
  expect(retired).toMatchObject({
    state: "engineering-failed",
    checkoutVerified: false,
    mismatches: ["checkout"],
  });
});
it("distinguishes scope runner cancellation from an unverified checkout", () => {
  const stopped = { ...scope, runner_id: 0, conclusion: "cancelled" };
  const options = {
    jobs: [stopped],
    logs: () => "",
    annotations: () => [
      {
        message:
          "The job was not acquired by Runner of type hosted even after multiple attempts",
      },
    ],
  };
  expect(check(options)).toMatchObject({
    state: "runner-unavailable",
    checkoutVerified: false,
    checkout: null,
    failures: [{ job: "tooling", runner: "unavailable" }],
  });
  const push = { ...options, run: { ...run, event: "push" }, target: null };
  expect(check(push)).toMatchObject({
    state: "runner-unavailable",
    checkoutVerified: false,
    checkout: null,
  });
  expect(check({ ...push, annotations: () => [] })).toMatchObject({
    state: "unknown",
    checkoutVerified: false,
  });
  expect(check({ ...options, annotations: () => [] }).state).toBe("unknown");
  expect(
    check({ ...options, jobs: [{ ...stopped, runner_id: 42 }] }).state,
  ).toBe("unknown");
});

it("requires all selected producers on the original push and recognizes expected skips", () => {
  const pushed = { ...success, event: "push", head_sha: preview };
  const jobs = [
    scope,
    { ...win, conclusion: "skipped" },
    {
      ...scope,
      id: 3,
      name: "Affected engineering checks",
      conclusion: "skipped",
    },
    { ...scope, id: 4, name: "Farfold delivery check" },
  ].map((job) => ({ ...job, head_sha: preview }));
  const options = {
    run: pushed,
    target: null,
    jobs,
    logs: () => log().replace("PR_BASE:", "PUSH_BASE:"),
  };
  expect(check(options)).toMatchObject({
    state: "required-job-missing",
    coverage: { skipped: ["affected"], missing: ["windows"] },
  });
  expect(
    check({
      ...options,
      resolveScope: () => ({
        frontend: false,
        macNative: false,
        windowsNative: false,
      }),
    }),
  ).toMatchObject({
    state: "verify-results",
    eventBase: base,
    checkout: preview,
    coverage: { skipped: ["affected", "windows"], missing: [] },
  });
  for (const unknown of [
    { logs: () => log() },
    { resolveScope: () => undefined },
    { jobs: jobs.map((job) => ({ ...job, run_attempt: 2 })) },
    { jobs: jobs.map((job) => ({ ...job, run_id: 99 })) },
    { jobs: [...jobs, jobs[0]] },
  ])
    expect(check({ ...options, ...unknown }).state).toBe("unknown");
});

it("preserves the Windows suite failure even when an exact case passed and Mac had no runner", () => {
  const jobs = [
    scope,
    win,
    {
      ...scope,
      id: 3,
      name: "Affected engineering checks",
      labels: ["macos-15"],
      conclusion: "cancelled",
      runner_id: 0,
    },
  ];
  const result = check({
    jobs,
    run: { ...run, id: 51327774533 },
    annotations: () => [
      {
        message:
          "The job was not acquired by Runner of type hosted even after multiple attempts",
      },
    ],
    logs: (id) =>
      id === 1 ? log() : "step=14 ms=474 exit=0\nstep=09 ms=2300879 exit=101",
  });
  expect(result).toMatchObject({
    state: "engineering-failed",
    failures: [
      { platform: "Windows", step: "09", exit: "101" },
      { platform: "Mac", runner: "unavailable" },
    ],
  });
  expect(
    check({ logs: (id) => (id === 1 ? log() : "step=08 ms=3 exit=-123456") })
      .failures[0].exit,
  ).toBe("failure");
});
