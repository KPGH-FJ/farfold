// Advisory only. This does not replace the reports, double-parent check or review.
const next = {
  "pr-metadata-mismatch": "复核 PR 自身基线和当前主线，不复用矛盾的读数。",
  "stale-event": "查新事件和当前预览，不重跑过期事件。",
  follow: "跟进原运行，完成后再核检出与回执。",
  "verify-results": "核同一次尝试的作业、制品和原始回执。",
  "engineering-failed": "保全原件，按平台与阶段定位失败步骤。",
  "runner-unavailable": "保全取消注释，核运行机分配情况。",
  unknown: "核原作业、事件及注释，缺证时不推断原因。",
};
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
    item.head_sha === head &&
    item.path === ".github/workflows/delivery.yml" &&
    item.pull_requests.some((candidate) => candidate.number === Number(number))
  );
}
function rows(log) {
  return log
    .split(/\r?\n/)
    .map((line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, ""));
}
function identity(log) {
  const lines = rows(log);
  function one(pattern) {
    const matches = lines.flatMap(
      (line) => line.match(pattern)?.slice(1) ?? [],
    );
    return matches.length === 1 ? matches[0] : null;
  }
  const refs = lines.filter((_, i) =>
    /^\[command\]\S*git log -1 --format=%H$/.test(lines[i - 1]),
  );
  return {
    eventBase: one(/^ +PR_BASE: ([a-f0-9]{40})$/),
    eventHead: one(/^ +PR_HEAD: ([a-f0-9]{40})$/),
    checkout:
      refs.length === 1 && /^[a-f0-9]{40}$/.test(refs[0]) ? refs[0] : null,
  };
}
function failedStep(log) {
  for (const line of rows(log)) {
    const match =
      /^step=(0[0-9]|1[0-7]) ms=[0-9]{1,9} exit=(-?[0-9]{1,10}|error|signal|invalid)$/.exec(
        line,
      );
    if (match && match[2] !== "0") return { step: match[1], exit: match[2] };
  }
  return null;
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

export function diagnoseAttempt({
  run,
  target,
  jobs,
  logs,
  annotations,
  toolSuites,
}) {
  const result = { runId: run.id, attempt: run.run_attempt };
  const answer = (state) => ({ ...result, state, next: next[state] });
  const active = run.status !== "completed";
  if (jobs.some((job) => job.head_sha !== run.head_sha))
    return answer("unknown");
  const scope = jobs.find((job) => job.name === "Delivery scope and tooling");
  const scopeLog =
    scope?.status === "completed" || scope?.conclusion ? logs(scope.id) : "";
  let assessment;
  if (run.event === "pull_request") {
    if (!target || run.head_sha !== target.head) return answer("unknown");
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
    else if (mismatches.length) assessment = "pr-metadata-mismatch";
    else if (
      Object.values(observed).some((v) => !v) &&
      (!active || scope?.conclusion)
    )
      assessment = "unknown";
  } else if (run.event === "push") {
    const { checkout } = identity(scopeLog);
    result.checkout = checkout;
    result.checkoutVerified = !!checkout && checkout === run.head_sha;
    if (!result.checkoutVerified && (!active || scope?.conclusion))
      assessment = "unknown";
  } else return answer("unknown");
  if (active) return answer(assessment ?? "follow");
  const failures = [];
  for (const job of jobs) {
    const labels = platforms.get(job.name);
    if (!labels || ["success", "skipped"].includes(job.conclusion)) continue;
    const platform = job.labels?.length === 1 && labels.get(job.labels[0]);
    const item = {
      platform: platform || "unknown",
      ...(job === scope && { job: "tooling" }),
    };
    if (platform && job.conclusion === "failure") {
      const step = failedStep(job === scope ? scopeLog : logs(job.id));
      if (step) {
        if (job === scope && step.step === "05") {
          const lines = rows(scopeLog);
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
    if (
      platform &&
      job.conclusion === "cancelled" &&
      job.runner_id === 0 &&
      annotations(job.id).some(
        (item) =>
          item.message ===
          "The job was not acquired by Runner of type hosted even after multiple attempts",
      )
    ) {
      failures.push({ ...item, runner: "unavailable" });
      continue;
    }
    failures.push({ ...item, reason: "unknown" });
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
  return answer(
    scope?.conclusion === "success" && run.conclusion === "success"
      ? "verify-results"
      : "unknown",
  );
}
