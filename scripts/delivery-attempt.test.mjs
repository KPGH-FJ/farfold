import { expect, it } from "vitest";
import {
  diagnoseAttempt,
  sameDelivery,
  repeatIssue,
} from "./delivery-attempt.mjs";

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

it.each(["Mac", "Windows"])(
  "binds a single Rust index to the failed %s job, preview and local source",
  (platform) => {
    const windows = platform === "Windows";
    const job = windows
      ? win
      : {
          ...win,
          name: "Affected engineering checks",
          labels: ["macos-15"],
        };
    const command = windows
      ? '"C:\\Program Files\\Git\\cmd\\git.exe"'
      : "/usr/bin/git";
    const checkout = "[command]" + command + " log -1 --format=%H";
    const step = "step=09 ms=2300879 exit=101";
    const lines = [checkout, preview, step, "rust-case=2"];
    const proof =
      "preview-check=" +
      [run.id, run.run_attempt, base, head, preview].join("/");
    const read = (rows, { receipt = proof, ...options } = {}) =>
      check({
        resolveScope: () => ({ macNative: !windows, windowsNative: windows }),
        jobs: [scope, job],
        logs: (id) =>
          id === 1
            ? log() + "\n" + receipt
            : rows.map((line) => stamp + line).join("\r\n"),
        rustCases: (sha) => (sha === preview ? ["first", "hidden"] : []),
        ...options,
      });
    const result = read(lines);
    expect(result.failures).toEqual([
      { platform, step: "09", exit: "101", rustCase: 2 },
    ]);
    expect(result.state).toBe("engineering-failed");
    expect(JSON.stringify(result)).not.toContain("hidden");
    const push = read(lines, {
      run: { ...run, event: "push" },
      logs: (id) =>
        id === 1
          ? log().replace(preview, head).replace("PR_BASE:", "PUSH_BASE:")
          : lines.join("\n").replace(preview, head),
      rustCases: (sha) => (sha === head ? ["first", "hidden"] : []),
    });
    expect(push.failures).toEqual(result.failures);
    for (const inconsistent of [
      read([...lines, "step=00 ms=0 exit=1"]),
      read(lines, { receipt: proof.replace("/1/", "/2/") }),
      read(lines, { receipt: "" }),
      read(lines, { receipt: proof + "\n" + proof }),
      read(lines, { resolveScope: () => undefined }),
      read(lines, {
        resolveScope: () => ({ macNative: windows, windowsNative: !windows }),
      }),
      read(lines, {
        jobs: [{ ...scope, labels: ["macos-15"] }, job],
      }),
      read(lines, {
        jobs: [{ ...scope, status: "in_progress" }, job],
      }),
      read(lines, {
        jobs: [scope, { ...job, status: "in_progress" }],
      }),
    ]) {
      expect
        .soft(inconsistent.failures)
        .toEqual([{ platform, step: "09", exit: "101" }]);
      expect(inconsistent.state).toBe("engineering-failed");
    }
    for (const other of [
      [step, "rust-case=2"],
      [checkout, old, step, "rust-case=2"],
      [...lines, checkout, preview],
      [...lines, step],
      [...lines, "rust-case=hidden"],
      [...lines, "rust-case=2"],
      [checkout, preview, "rust-case=2", step],
      [checkout, preview, "step=11 ms=3 exit=101", "rust-case=2"],
      [checkout, preview, "step=09 ms=3 exit=1", "rust-case=2"],
      ...["0", "02", "3", "100000", "2 hidden"].map((id) => [
        checkout,
        preview,
        step,
        "rust-case=" + id,
      ]),
    ])
      expect(read(other).failures[0].rustCase).toBeUndefined();
    expect(
      read(lines, { rustCases: () => [] }).failures[0].rustCase,
    ).toBeUndefined();
    expect(
      read(lines, { target: { ...target, preview: old } }).failures[0].rustCase,
    ).toBeUndefined();
  },
);
it("requires an explicit runner annotation on the cancelled job", () => {
  const jobs = [
    scope,
    {
      ...win,
      name: "Affected engineering checks",
      runner_id: 0,
      steps: [],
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
    steps: [],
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
  const stopped = {
    ...scope,
    runner_id: 0,
    steps: [],
    conclusion: "cancelled",
  };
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
      steps: [],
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

it("binds a metadata exception to the checkout, live parents and exact run attempt", () => {
  const receipt =
    "preview-check=" + [run.id, run.run_attempt, base, head, preview].join("/");
  const recovered = {
    ...target,
    prBase: old,
    after: { ...after, prBase: old },
  };
  const detail = (line, overrides = {}) =>
    check({
      target: recovered,
      run: success,
      jobs: [scope],
      logs: () => log(old) + "\n" + line,
      ...overrides,
    });
  const good = detail(receipt);
  expect(good).toMatchObject({
    state: "required-job-missing",
    effectiveBase: base,
    eventBase: old,
    checkoutVerified: true,
    metadataVerified: true,
  });
  expect(good.mismatches).toContain("event-base");
  for (const bad of [
    "",
    receipt + "\n" + receipt,
    receipt.replace(base, old),
    receipt.replace(head, old),
    receipt.replace(preview, old),
    receipt.replace("/1/", "/2/"),
    receipt.replace(String(run.id), "1"),
  ])
    expect(detail(bad).metadataVerified).not.toBe(true);
  for (const changed of [
    { head: old },
    { base: old },
    { preview: old },
    { openMain: false },
    { prBase: base },
  ])
    expect(
      detail(receipt, {
        target: { ...recovered, after: { ...recovered.after, ...changed } },
      }).metadataVerified,
    ).not.toBe(true);
  expect(
    detail(receipt, { target: { ...recovered, parents: [old, head] } })
      .metadataVerified,
  ).not.toBe(true);
  expect(
    detail(receipt, {
      logs: () => log(old).replace(preview, old) + "\n" + receipt,
    }).metadataVerified,
  ).not.toBe(true);
});

it.skipIf(process.platform === "win32")(
  "exercises both workflow gates with independent refs and a changing main",
  async () => {
    const { readFileSync } = await import("node:fs");
    const { spawnSync } = await import("node:child_process");
    const workflow = readFileSync(
      ".github/workflows/delivery.yml",
      "utf8",
    ).replaceAll("\r\n", "\n");
    const step = (name) =>
      workflow
        .split("- name: " + name + "\n")[1]
        .split("run: |\n")[1]
        .split("\n      - ")[0];
    const before = step("Identify candidate and its changed paths").split(
      "          if ! (\n",
    )[0];
    const after = step("Recheck live preview after engineering");
    const refs = [
      base + "\trefs/heads/main",
      head + "\trefs/pull/2/head",
      preview + "\trefs/pull/2/merge",
    ].join("\n");
    const checkGate = (script, changes = {}) =>
      spawnSync(
        "bash",
        [
          "-eo",
          "pipefail",
          "-c",
          `
git() {
  case "$*" in
    "rev-parse HEAD") echo "$CHECKOUT";;
    "--no-replace-objects rev-parse HEAD^1") echo "$FIRST";;
    "--no-replace-objects show -s --format=%P HEAD") echo "$PARENTS";;
    "ls-remote --refs https://github.com/KPGH-FJ/farfold.git refs/heads/main refs/pull/2/head refs/pull/2/merge") echo "$REFS";;
    *) exit 2;;
  esac
}
` + script,
        ],
        {
          encoding: "utf8",
          env: {
            PATH: process.env.PATH,
            PR_HEAD: head,
            PR_NUMBER: "2",
            PR_BASE: old,
            GITHUB_BASE_REF: "main",
            GITHUB_SHA: preview,
            GITHUB_RUN_ID: "1",
            GITHUB_RUN_ATTEMPT: "2",
            GITHUB_EVENT_NAME: "pull_request",
            VERIFIED_BASE: base,
            CHECKOUT: preview,
            FIRST: base,
            PARENTS: base + " " + head,
            REFS: refs,
            ...changes,
          },
        },
      );
    expect(checkGate(before).stdout.trim()).toBe(
      "preview-check=1/2/" + base + "/" + head + "/" + preview,
    );
    expect(checkGate(before, { PR_BASE: base }).status).toBe(0);
    expect(checkGate(after).status).toBe(0);
    for (const refsNow of [
      "",
      ...[base, head, preview].map((id) => refs.replace(id, old)),
    ]) {
      for (const step of [before, after])
        expect(checkGate(step, { REFS: refsNow }).status).not.toBe(0);
    }
    for (const change of [
      { PR_HEAD: old },
      { CHECKOUT: old },
      { PARENTS: base + " " + head + " " + old },
      { PR_BASE: "" },
      { PARENTS: head + " " + base },
    ]) {
      expect(checkGate(before, change).status, JSON.stringify(change)).not.toBe(
        0,
      );
    }
  },
);

const macCancelled = {
  ...win,
  id: 3,
  name: "Affected engineering checks",
  labels: ["macos-15"],
  conclusion: "cancelled",
  runner_id: 0,
  steps: [],
};
const windowsRunning = { ...win, status: "in_progress", conclusion: null };
it("keeps completed cancellations unconfirmed when assignment evidence conflicts or is incomplete", () => {
  const note = {
    message:
      "The job was not acquired by Runner of type hosted even after multiple attempts",
    annotation_level: "failure",
  };
  const read = (mac, notes = [note]) =>
    check({
      jobs: [scope, { ...macCancelled, ...mac }],
      annotations: () => notes,
    }).state;
  expect(
    read({}, [note, { annotation_level: "notice", message: "extra" }]),
  ).toBe("runner-unavailable");
  for (const patch of [
    { steps: [{}] },
    { steps: undefined },
    { steps: null },
    { runner_id: 12 },
    { status: "queued" },
  ])
    expect(read(patch)).toBe("unknown");
  for (const notes of [
    [note, { annotation_level: "failure", message: "conflicting failure" }],
    [{ ...note, annotation_level: "notice" }],
    [{ ...note, message: note.message + "!" }],
  ])
    expect(read({}, notes)).toBe("unknown");
});
const activeRun = { ...run, status: "in_progress", conclusion: null };
const waiting = (overrides = {}, mac = {}) =>
  check({
    run: activeRun,
    jobs: [scope, { ...macCancelled, ...mac }, windowsRunning],
    logs(id) {
      expect(id).toBe(scope.id);
      return log();
    },
    annotations() {
      throw Error("unexpected annotation lookup");
    },
    ...overrides,
  });
it("shows an unallocated producer while the same attempt remains active", () => {
  const annotations = (id) => {
    expect(id).toBe(macCancelled.id);
    return [
      { message: "private details" },
      {
        message:
          "The job was not acquired by Runner of type hosted even after multiple attempts",
      },
    ];
  };
  for (const opts of [
    { annotations },
    {
      annotations,
      run: { ...activeRun, event: "push" },
      target: null,
      logs: () => log().replace(preview, head).replace("PR_BASE", "PUSH_BASE"),
    },
  ]) {
    const item = waiting(opts);
    expect(item.state).toBe("follow");
    expect(item.cancelled).toEqual([
      { platform: "Mac", runner: "unavailable" },
    ]);
    expect(item).not.toHaveProperty("failures");
    expect(item).not.toHaveProperty("coverage");
    expect(JSON.stringify(item)).not.toContain("private");
  }
});
it("does not attribute cancellations to capacity without exact evidence", () => {
  const unknown = [{ platform: "Mac", reason: "unknown" }];
  for (const change of [{ runner_id: 42 }, { steps: [{}] }, { steps: null }])
    expect(waiting({}, change).cancelled).toEqual(unknown);
  for (const notes of [
    null,
    [],
    [{}],
    [null],
    [{ message: "Due to capacity constraints" }],
  ])
    expect(waiting({ annotations: () => notes }).cancelled).toEqual(unknown);
});
it("skips partial diagnosis until both preview and job identity are known", () => {
  for (const change of [
    { status: "queued", conclusion: null },
    { status: "in_progress" },
    { labels: ["unknown"] },
    { conclusion: "failure" },
    { run_attempt: 2 },
    { head_sha: old },
    { id: windowsRunning.id },
  ])
    expect(waiting({}, change)).not.toHaveProperty("cancelled");
  const after = { ...target, openMain: true, base: old };
  for (const options of [
    { logs: () => "" },
    { logs: () => log(old) },
    { target: { ...target, after } },
    {
      jobs: [{ ...scope, conclusion: "failure" }, macCancelled, windowsRunning],
    },
    { run: { ...activeRun, event: "push" }, target: null, logs: () => "" },
  ])
    expect(waiting(options)).not.toHaveProperty("cancelled");
});

it("requires Windows and the appropriate scheduling result for the tested workflow", () => {
  const jobs = [
    scope,
    { ...macCancelled, conclusion: "success", runner_id: 1234 },
    {
      ...win,
      id: 4,
      name: "Windows scheduling after Mac assignment",
      labels: ["ubuntu-24.04"],
      conclusion: "skipped",
    },
    {
      ...win,
      id: 5,
      name: "Windows affected engineering checks",
      conclusion: "success",
    },
    { ...scope, id: 7, name: "Farfold delivery check" },
  ];
  const read = (rows = jobs, attempt = 1, layout = "gated") =>
    check({
      run: { ...run, run_attempt: attempt, conclusion: "success" },
      jobs: rows,
      resolveScope: () => ({
        macNative: true,
        windowsNative: true,
        windowsLayout: layout,
      }),
      logs: (id) => (id === 1 ? log() : "step=09 ms=58 exit=2"),
    });
  expect(read().state).toBe("verify-results");
  expect(read(jobs, 2).state).toBe("required-job-missing");
  expect(
    read(
      jobs.map((j) => (j.id === 4 ? { ...j, conclusion: "success" } : j)),
      2,
    ).state,
  ).toBe("verify-results");
  for (const id of [4, 5])
    expect(read(jobs.filter((j) => j.id !== id)).state).toBe(
      "required-job-missing",
    );
  expect(
    read([...jobs, { ...win, id: 11, conclusion: "success" }]).state,
  ).not.toBe("verify-results");
  expect(read(jobs, 1, "serial").state).not.toBe("verify-results");
  const legacy = [
    jobs[0],
    jobs[1],
    { ...win, conclusion: "success" },
    jobs.at(-1),
  ];
  expect(read(legacy).state).toBe("required-job-missing");
  expect(read(legacy, 1, "serial").state).toBe("verify-results");
  expect(
    read(jobs.map((j) => (j.id === 5 ? { ...j, conclusion: "failure" } : j))),
  ).toMatchObject({
    state: "engineering-failed",
    failures: [{ platform: "Windows", step: "09", exit: "2" }],
  });
  expect(
    read(jobs.map((j) => (j.id === 5 ? { ...j, labels: ["ubuntu-24.04"] } : j)))
      .state,
  ).not.toBe("verify-results");
});

it("compares distinct failed executions of the same checkout only", () => {
  const sample = (
    attempt,
    job = win,
    failure = { platform: "Windows", step: "09", exit: "101", rustCase: 5 },
  ) => {
    const time = (v) =>
      new Date(1767225600000 + attempt * 120000 + v * 1000).toISOString();
    return {
      run: { ...run, run_attempt: attempt, run_started_at: time(0) },
      jobs: [
        {
          ...job,
          run_id: run.id,
          run_attempt: attempt,
          id: 100 + attempt,
          status: "completed",
          started_at: time(2),
          completed_at: time(61),
        },
      ],
      detail: {
        runId: run.id,
        attempt,
        checkoutVerified: true,
        checkout: preview,
        eventBase: base,
        coverage: {},
        failures: [failure],
        state: failure.runner ? "runner-unavailable" : "engineering-failed",
      },
    };
  };
  const unavailable = { platform: "Mac", runner: "unavailable" };
  expect(
    repeatIssue(
      sample(2, macCancelled, unavailable),
      sample(1, macCancelled, unavailable),
    )?.reason,
  ).toBe("repeated-mac");
  expect(repeatIssue(sample(2), sample(1))?.reason).toBe("repeated-case");
  const coarse = { platform: "Windows", step: "09", exit: "101" };
  expect(
    repeatIssue(sample(2, win, coarse), sample(1, win, coarse))?.reason,
  ).toBe("repeated-step");
  expect(repeatIssue(sample(2, win, coarse), sample(1))).toBeUndefined();
  for (const mutate of [
    (row) => (row.jobs[0].started_at = sample(1).jobs[0].started_at),
    (row) => (row.jobs[0].id = sample(1).jobs[0].id),
    (row) => (row.jobs[0].conclusion = "success"),
    (row) => (row.detail.failures[0].rustCase = 4),
    (row) => (row.detail.coverage = undefined),
    (row) => (row.detail.attempt = 4),
    (row) => (row.detail.mismatches = ["checkout"]),
    (row) => (row.detail.state = "unknown"),
    (row) => (row.detail.checkout = old),
    (row) => (row.detail.eventBase = old),
    (row) => (row.detail.checkoutVerified = false),
  ]) {
    const current = sample(2);
    mutate(current);
    expect(repeatIssue(current, sample(1))).toBeUndefined();
  }
});
