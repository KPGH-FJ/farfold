import { expect, it } from "vitest";
import { diagnoseAttempt, sameDelivery } from "./delivery-attempt.mjs";

const base = "dae23771d8135ecbd11026d0819c7575717d582e";
const head = "f491c6cf482cb7a4548422d9ed66853b89efedf1";
const preview = "eb02b66998ccf074993bc6ad6ec009a582f7644f";
const old = "0cc45fd82c71c3e93fc56573827fc6e2f5106ccc";
const target = { base, head, preview, parents: [base, head] };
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
    jobs: [scope, win],
    logs: (id) => (id === 1 ? log() : ""),
    ...options,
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
      jobs: [scope, { ...win, conclusion: "success" }],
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
      logs: () => log() + "\n" + logs(2),
    }),
  ).toMatchObject({
    state: "engineering-failed",
    failures: [{ platform: "Ubuntu", step: "05", job: "tooling" }],
  });
  const cancelled = {
    ...front,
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
