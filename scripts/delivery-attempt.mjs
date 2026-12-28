// Advisory only. This does not replace the reports, double-parent check or review.
import { unassigned } from "./delivery-runner.mjs";

const next = {
  "pr-metadata-mismatch": "复核 PR 自身基线和当前主线，不复用矛盾的读数。",
  "required-job-missing":
    "按实际差异核对缺失或跳过的作业，同次补齐前暂缓送批。",
  "no-current-event":
    "等待与当前基线、候选和预览一致的有效事件，核对工作流触发条件。不造空提交、不关开 PR、不重跑旧事件。",
  "stale-event": "查新事件和当前预览，不重跑过期事件。",
  follow: "跟进原运行，完成后再核检出与回执。",
  "verify-results": "核同一次尝试的作业、制品和原始回执。",
  "engineering-failed": "保全原件，按平台与阶段定位失败步骤。",
  "runner-unavailable": "保全取消注释，核运行机分配情况。",
  unknown: "核原作业、事件及注释，缺证时不推断原因。",
};
export const windowsJobs = {
  windows: "Windows affected engineering checks",
  admission: "Windows scheduling after Mac assignment",
};

// Bind delivery to the workflow in the actual preview. A missing gate is not
// evidence for the legacy format. Historical previews keep their own format.
export function windowsLayout(source) {
  const names = [
    ...source.matchAll(
      /^  (affected-windows|windows-remaining|windows-maintenance|windows-admission):\r?$/gm,
    ),
  ]
    .map((m) => m[1])
    .sort()
    .join(",");
  if (names === "affected-windows") return "serial";
  if (names === "affected-windows,windows-admission") return "gated";
  throw Error("Unrecognized Windows workflow layout");
}

const platforms = new Map([
  [
    "Affected engineering checks",
    new Map([
      ["macos-15", "Mac"],
      ["ubuntu-24.04", "Ubuntu"],
    ]),
  ],
  [
    "Windows affected engineering checks",
    new Map([["windows-2022", "Windows"]]),
  ],
  ["Delivery scope and tooling", new Map([["ubuntu-24.04", "Ubuntu"]])],
]);
export function sameDelivery(item, number, head) {
  return (
    item.event === "pull_request" &&
    item.head_sha === head &&
    item.path === ".github/workflows/delivery.yml" &&
    item.pull_requests?.filter(
      (candidate) => candidate.number === Number(number),
    ).length === 1
  );
}
function rows(log) {
  return log
    .split(/\r?\n/)
    .map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, ""));
}
function checkout(lines, windows = false) {
  const command = windows
    ? /^\[command\]"[A-Za-z]:\\[^"\r\n]+\\git\.exe" log -1 --format=%H$/
    : /^\[command\]\S*git log -1 --format=%H$/;
  const refs = lines.filter((_, i) => command.test(lines[i - 1]));
  return refs.length === 1 && /^[a-f0-9]{40}$/.test(refs[0]) ? refs[0] : null;
}
function identity(log, push = false) {
  const lines = rows(log);
  function one(pattern) {
    const matches = lines.flatMap(
      (line) => line.match(pattern)?.slice(1) ?? [],
    );
    return matches.length === 1 ? matches[0] : null;
  }
  return {
    eventBase: one(
      push ? /^ +PUSH_BASE: ([a-f0-9]{40})$/ : /^ +PR_BASE: ([a-f0-9]{40})$/,
    ),
    eventHead: one(/^ +PR_HEAD: ([a-f0-9]{40})$/),
    checkout: checkout(lines),
  };
}
function failedStep(log) {
  for (const line of rows(log)) {
    const match =
      /^step=(0[0-9]|1[0-7]) ms=[0-9]{1,9} exit=(-?[0-9]{1,10}|failure|error|signal|invalid)$/.exec(
        line,
      );
    if (match && match[2] !== "0")
      return {
        step: match[1],
        exit: ["1", "2", "101", "error", "signal", "invalid"].includes(match[2])
          ? match[2]
          : "failure",
      };
  }
  return null;
}
// Only a live main ref plus the exact ordered parents can identify a preview.
// Payload metadata is preserved separately. It never supplies a missing ref.
export function previewMatches({ base, head, preview, parents }) {
  return (
    [base, head, preview].every(
      (x) => typeof x === "string" && /^[a-f0-9]{40}$/.test(x),
    ) &&
    parents?.length === 2 &&
    parents[0] === base &&
    parents[1] === head
  );
}

export function metadataOnly(differences) {
  return differences.every((x) =>
    ["pr-base-before", "pr-base-after", "event-base"].includes(x),
  );
}

// Bind the scope job's independent ref check to this attempt and actual checkout.
// Never treat an old failure or a new aggregate alone as a recovered check.
function checkedPreview(log, run, target, observed) {
  const proof = rows(log).filter((line) => line.startsWith("preview-check="));

  const { base, head, preview } = target;
  const expected = [run.id, run.run_attempt, base, head, preview].join("/");
  return (
    proof.length === 1 &&
    proof[0] === "preview-check=" + expected &&
    previewMatches(target) &&
    run.head_sha === head &&
    observed.checkout === preview &&
    observed.eventHead === head &&
    !!observed.eventBase
  );
}

export function compareTarget(target) {
  const { base, prBase, preview, head, parents, after } = target;
  const differences = [];
  if (prBase !== base) differences.push("pr-base-before");
  if (parents.length !== 2 || parents[0] !== base)
    differences.push("preview-base");
  if (parents[1] !== head) differences.push("preview-head");
  if (after) {
    if (!after.openMain) differences.push("pr-state");
    if (after.base !== base) differences.push("main-changed");
    if (after.prBase !== after.base) differences.push("pr-base-after");
    if (after.head !== head) differences.push("head-changed");
    if (after.preview !== preview) differences.push("preview-changed");
  }
  return differences;
}

// A successful aggregate is insufficient when the selected producer was
// skipped or used the wrong runner. Only expose the fixed names below.
function coverage(jobs, scope, attempt) {
  const has = (key) => jobs.some((j) => j.name === windowsJobs[key]);
  const layout = scope.windowsLayout ?? (has("admission") ? "gated" : "serial");
  const skipped = [],
    missing = [],
    unexpected = [],
    failed = [];
  const requirements = [
    ["Delivery scope and tooling", "tooling", "ubuntu-24.04"],
    [
      "Affected engineering checks",
      "affected",
      scope.macNative ? "macos-15" : scope.frontend ? "ubuntu-24.04" : null,
    ],
    ...(layout === "serial"
      ? []
      : [
          [
            windowsJobs.admission,
            "admission",
            scope.macNative && scope.windowsNative && attempt > 1
              ? "ubuntu-24.04"
              : null,
          ],
        ]),
    [
      windowsJobs.windows,
      "windows",
      scope.windowsNative ? "windows-2022" : null,
    ],
    ["Farfold delivery check", "summary", "ubuntu-24.04"],
  ];
  if (jobs.some((j) => !requirements.some(([name]) => name === j.name)))
    unexpected.push("other");
  for (const [name, key, runner] of requirements) {
    const job = jobs.find((item) => item.name === name);
    if (!job || job.status !== "completed") missing.push(key);
    else if (!runner) {
      if (job.conclusion === "skipped") skipped.push(key);
      else unexpected.push(key);
    } else if (job.conclusion === "skipped") missing.push(key);
    else if (job.labels?.length !== 1 || job.labels[0] !== runner)
      unexpected.push(key);
    else if (job.conclusion !== "success") failed.push(key);
  }
  return { skipped, missing, unexpected, failed };
}

// The per-attempt detail remains available even for a superseded failure.
// Emit just one recovery action for the current target, never per old event.
export function obsoleteAttempt(item) {
  return (
    item.state === "stale-event" ||
    (!item.metadataVerified &&
      item.mismatches?.some((key) =>
        ["event-base", "event-head", "checkout"].includes(key),
      ))
  );
}

export function summarizeAttempts(attempts) {
  const selected = attempts.find((item) => !obsoleteAttempt(item));
  const state = selected?.state ?? "no-current-event";
  return {
    state,
    ...(selected && {
      selected: { runId: selected.runId, attempt: selected.attempt },
    }),
    next: next[state],
    attempts: attempts.map(({ next: _next, ...item }) => item),
  };
}

export function assessPreview(scopeLog, run, target, scopeFinished = true) {
  const active = run.status !== "completed";
  let assessment;
  const result = {};
  const observed = identity(scopeLog);
  const mismatches = compareTarget(target);
  const { base, head, preview } = target;
  if (observed.eventBase && observed.eventBase !== base)
    mismatches.push("event-base");
  if (observed.eventHead && observed.eventHead !== head)
    mismatches.push("event-head");
  if (observed.checkout && observed.checkout !== preview)
    mismatches.push("checkout");
  const checked = !!observed.checkout && observed.checkout === preview;
  Object.assign(result, observed, { checkoutVerified: checked, mismatches });
  if (
    mismatches.length &&
    (!target.after || target.prBase === target.after.prBase) &&
    metadataOnly(mismatches) &&
    checkedPreview(scopeLog, run, target, observed)
  ) {
    result.metadataVerified = true;
    result.effectiveBase = base;
  } else if (
    mismatches.some((k) =>
      [
        "event-base",
        "event-head",
        "checkout",
        "preview-base",
        "preview-head",
      ].includes(k),
    )
  )
    assessment = "stale-event";
  else if (
    mismatches.length &&
    !(active && !scopeLog && metadataOnly(mismatches))
  )
    assessment = "pr-metadata-mismatch";
  else if (
    Object.values(observed).some((v) => !v) &&
    (!active || scopeFinished)
  )
    assessment = "unknown";
  return { result, assessment };
}

export function diagnoseAttempt({
  run,
  target,
  jobs,
  logs,
  annotations,
  toolSuites,
  rustCases,
  resolveScope,
}) {
  const result = { runId: run.id, attempt: run.run_attempt };
  const answer = (state) => ({ ...result, state, next: next[state] });
  const active = run.status !== "completed";
  if (
    new Set(jobs.map((j) => j.name)).size !== jobs.length ||
    new Set(jobs.map((j) => j.id)).size !== jobs.length ||
    jobs.some(
      (job) =>
        job.head_sha !== run.head_sha ||
        job.run_id !== run.id ||
        job.run_attempt !== run.run_attempt,
    )
  )
    return answer("unknown");
  const scope = jobs.find((job) => job.name === "Delivery scope and tooling");
  const scopeLog =
    scope?.status === "completed" || scope?.conclusion ? logs(scope.id) : "";
  let assessment;
  if (run.event === "pull_request") {
    if (!target || run.head_sha !== target.head) return answer("unknown");
    const attempt = assessPreview(scopeLog, run, target, !!scope?.conclusion);
    Object.assign(result, attempt.result);
    assessment = attempt.assessment;
  } else if (run.event === "push") {
    const { checkout, eventBase } = identity(scopeLog, true);
    result.checkout = checkout;
    result.eventBase = eventBase;
    result.checkoutVerified = !!checkout && checkout === run.head_sha;
    if (!result.checkoutVerified && (!active || scope?.conclusion))
      assessment = "unknown";
  } else return answer("unknown");
  const verified = !assessment && result.checkoutVerified && result.eventBase;
  if (
    active &&
    (!verified ||
      scope?.status !== "completed" ||
      scope.conclusion !== "success")
  )
    return answer(assessment ?? "follow");
  if (!active && verified) {
    const selected = resolveScope?.(
      result.effectiveBase ?? result.eventBase,
      result.checkout,
    );
    if (selected) result.coverage = coverage(jobs, selected, run.run_attempt);
  }
  const failures = [];
  for (const job of jobs) {
    const labels = platforms.get(job.name);
    if (!labels || ["success", "skipped"].includes(job.conclusion)) continue;
    const platform = job.labels?.length === 1 && labels.get(job.labels[0]);
    // While following, inspect only finished cancellations. Never read a
    // running job's log or derive coverage from an incomplete attempt.
    if (
      active &&
      (!platform ||
        job.status !== "completed" ||
        job.conclusion !== "cancelled")
    )
      continue;
    const item = {
      platform: platform || "unknown",
      ...(job === scope && { job: "tooling" }),
    };
    if (platform && job.conclusion === "failure") {
      const log = job === scope ? scopeLog : logs(job.id);
      const step = failedStep(log);
      if (step) {
        if (
          ["Mac", "Windows"].includes(platform) &&
          step.step === "09" &&
          step.exit === "101" &&
          result.checkoutVerified &&
          !assessment &&
          scope?.conclusion === "success" &&
          result.coverage?.failed.includes(
            platform === "Windows" ? "windows" : "affected",
          ) &&
          !result.coverage.missing.includes("tooling") &&
          !result.coverage.unexpected.includes("tooling") &&
          (run.event === "push"
            ? result.eventBase
            : checkedPreview(scopeLog, run, target, result))
        ) {
          const lines = rows(log);
          const index = lines.findIndex((line) =>
            line.startsWith("rust-case="),
          );
          const id = lines[index]?.match(/^rust-case=([1-9]\d{0,4})$/);
          if (
            id &&
            lines.filter((line) => line.startsWith("step=09 ")).length === 1 &&
            /^step=09 ms=\d{1,9} exit=101$/.test(lines[index - 1]) &&
            !lines
              .slice(index + 1)
              .some((line) => /^(?:step|rust-case)=/.test(line)) &&
            checkout(lines, platform === "Windows") === result.checkout &&
            rustCases?.(result.checkout)?.[Number(id[1]) - 1]
          )
            item.rustCase = Number(id[1]);
        }
        if (platform !== "Windows" && step.step === "05") {
          const lines = rows(log);
          const ids = lines.filter((line) => line.startsWith("tool-suite="));
          if (ids.length === 1 && /^tool-suite=[1-9][0-9]{0,2}$/.test(ids[0])) {
            item.suite = Number(ids[0].split("=")[1]);
            const cases = lines.filter((line) => line.startsWith("tool-case="));
            const detail =
              cases.length === 1 &&
              cases[0].match(
                /^tool-case=(PUB(?:0[1-9]|1[0-9]|20))-(timeout|assertion|unknown)$/,
              );
            if (
              detail &&
              result.checkout &&
              toolSuites?.(result.checkout)?.[item.suite - 1] ===
                "scripts/delivery-public.test.mjs"
            ) {
              [, item.testCase, item.category] = detail;
            }
          }
        }
        failures.push({ ...item, ...step });
        continue;
      }
    }
    if (platform && unassigned(job, annotations)) {
      failures.push({ ...item, runner: "unavailable" });
      continue;
    }
    failures.push({ ...item, reason: "unknown" });
  }
  if (active) {
    if (failures.length) result.cancelled = failures;
    return answer("follow");
  }
  if (failures.length) {
    result.failures = failures;
    // An old run can have a real failure even after its preview is superseded.
    if (failures.some((f) => f.reason)) {
      if (
        failures.every((f) => f.reason === "unknown") &&
        assessment === "stale-event"
      )
        return answer(assessment);
      return answer("unknown");
    }
    return answer(
      failures.some((f) => f.step)
        ? "engineering-failed"
        : "runner-unavailable",
    );
  }
  if (assessment) return answer(assessment);
  if (!result.coverage) return answer("unknown");
  if (result.coverage.missing.length) return answer("required-job-missing");
  return answer(
    !result.coverage.unexpected.length &&
      !result.coverage.failed.length &&
      run.conclusion === "success"
      ? "verify-results"
      : "unknown",
  );
}

// Only the adjacent attempt on this exact checkout can explain recurrence.
// A carried job can get a fresh id. Require a separate execution interval.
export function repeatIssue(current, previous) {
  const now = current.detail,
    then = previous.detail;
  if (
    !now.checkoutVerified ||
    !then.checkoutVerified ||
    !now.checkout ||
    now.checkout !== then.checkout ||
    !(now.effectiveBase ?? now.eventBase) ||
    (now.effectiveBase ?? now.eventBase) !==
      (then.effectiveBase ?? then.eventBase) ||
    now.runId !== then.runId ||
    now.attempt !== then.attempt + 1 ||
    current.run.head_sha !== previous.run.head_sha ||
    current.run.event !== previous.run.event
  )
    return;
  const index = ({ detail, run, jobs }) => {
    if (
      !["runner-unavailable", "engineering-failed"].includes(detail.state) ||
      run.status !== "completed" ||
      run.id !== detail.runId ||
      run.run_attempt !== detail.attempt ||
      !detail.coverage ||
      (detail.mismatches?.length && !detail.metadataVerified)
    )
      return [];
    const eligible = [];
    for (const failure of detail.failures ?? []) {
      if (
        !failure.step &&
        !(failure.runner === "unavailable" && failure.platform === "Mac")
      )
        continue;
      const name =
        failure.job === "tooling"
          ? "Delivery scope and tooling"
          : failure.platform === "Windows"
            ? windowsJobs.windows
            : "Affected engineering checks";
      const job = jobs.find((j) => j.name === name);
      if (
        job?.status !== "completed" ||
        job.run_id !== run.id ||
        job.head_sha !== run.head_sha ||
        job.run_attempt !== run.run_attempt ||
        job.conclusion !== (failure.step ? "failure" : "cancelled")
      )
        continue;
      const start = Date.parse(job.started_at),
        end = Date.parse(job.completed_at);
      if (!(start >= Date.parse(run.run_started_at) && end > start)) continue;
      eligible.push({
        key: JSON.stringify([
          name,
          failure.platform,
          failure.runner,
          failure.step,
          failure.exit,
          failure.rustCase,
          failure.suite,
          failure.testCase,
          failure.category,
        ]),
        failure,
        id: job.id,
        start,
        end,
      });
    }
    return eligible;
  };
  const prior = index(previous);
  for (const { key, id, failure, start } of index(current)) {
    if (!prior.some((p) => p.key === key && p.id !== id && p.end <= start))
      continue;
    if (failure.runner)
      return {
        reason: "repeated-mac",
        next: "同一检出连续未分配 Mac，核原注释及 Windows 调度，先查分配问题。",
      };
    return {
      reason:
        failure.rustCase || failure.testCase
          ? "repeated-case"
          : "repeated-step",
      failure,
      next: "同一检出出现重复失败，先查原件和既有处置，按相同条件定位，不据此归为偶发。",
    };
  }
}
