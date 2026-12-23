// Advisory only. This does not replace the reports, double-parent check or review.
const next = {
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
export function diagnoseAttempt({ run, target, jobs, logs, annotations }) {
  const result = { runId: run.id, attempt: run.run_attempt };
  const answer = (state) => ({ ...result, state, next: next[state] });
  const active = run.status !== "completed";
  if (jobs.some((job) => job.head_sha !== run.head_sha))
    return answer("unknown");
  const scope = jobs.find((job) => job.name === "Delivery scope and tooling");
  const scopeLog =
    scope?.status === "completed" || scope?.conclusion ? logs(scope.id) : "";
  if (run.event === "pull_request") {
    if (!target || run.head_sha !== target.head) return answer("unknown");
    if (!scope || scope.status === "in_progress" || scope.status === "queued")
      return answer(active ? "follow" : "unknown");
    const observed = identity(scopeLog);
    Object.assign(result, observed);
    if (Object.values(observed).some((value) => !value))
      return answer("unknown");
    const { base, head, preview, parents } = target;
    if (
      observed.eventBase !== base ||
      observed.eventHead !== head ||
      observed.checkout !== preview ||
      parents.length !== 2 ||
      parents[0] !== base ||
      parents[1] !== head
    )
      return answer("stale-event");
  } else if (run.event !== "push") return answer("unknown");
  if (active) return answer("follow");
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
    if (failures.some((f) => f.reason)) return answer("unknown");
    return answer(
      failures.some((f) => f.step)
        ? "engineering-failed"
        : "runner-unavailable",
    );
  }
  return answer(
    scope?.conclusion === "success" && run.conclusion === "success"
      ? "verify-results"
      : "unknown",
  );
}
