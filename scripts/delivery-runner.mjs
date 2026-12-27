import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";

// "started_at" is populated even when the hosted runner was never acquired.
// The diagnostic API can also supply older records without annotation levels.
const unavailable =
  "The job was not acquired by Runner of type hosted even after multiple attempts";

export function unassigned(job, annotations) {
  if (
    job.status !== "completed" ||
    job.conclusion !== "cancelled" ||
    job.runner_id !== 0 ||
    !Array.isArray(job.steps) ||
    job.steps.length !== 0
  )
    return false;
  const notes = annotations?.(job.id);
  return (
    Array.isArray(notes) &&
    notes.some(
      (note) =>
        note?.message === unavailable &&
        (note.annotation_level === undefined ||
          note.annotation_level === "failure"),
    ) &&
    !notes.some(
      (note) =>
        note?.annotation_level === "failure" && note.message !== unavailable,
    )
  );
}

const positive = (n) => Number.isSafeInteger(n) && n > 0;
const valid = ({ run, attempt, head }) =>
  positive(run) &&
  positive(attempt) &&
  typeof head === "string" &&
  /^[a-f0-9]{40}$/.test(head);

// The repository is public. Read only two fixed kinds of metadata. No token,
// checkout, URL from the response, or free-form output is needed.
async function metadata(path, send = fetch, mark = () => {}) {
  const response = await send(
    "https://api.github.com/repos/KPGH-FJ/farfold/" + path,
    {
      redirect: "error",
      signal: AbortSignal.timeout(4000),
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "Farfold-CI",
      },
    },
  ).catch(() => {
    mark("network");
    throw Error("network");
  });
  if (!response.ok) {
    if (
      response.status === 429 ||
      response.headers.has("retry-after") ||
      response.headers.get("x-ratelimit-remaining") === "0"
    )
      mark("limited");
    else mark(response.status >= 500 ? "server" : "denied");
    throw Error("unavailable");
  }
  if (response.headers.has("link")) {
    mark("invalid");
    throw Error("metadata");
  }
  return response.json().catch(() => {
    mark("invalid");
    throw Error("metadata");
  });
}

// The manual probe reads a finished job. One delayed confirmation can
// resolve publication lag. A rate limit or conflicting identity stops it.
export async function probeMac(target, send = fetch, wait = pause) {
  let initial;
  for (let i = 0; i < 2; i++) {
    let problem;
    const found = await hostedMac(target, (path) =>
      metadata(path, send, (code) => {
        problem = code;
      }),
    );
    if (problem) {
      if (i || (problem !== "network" && problem !== "server")) return problem;
    } else {
      if (
        initial &&
        (found.id !== initial.id ||
          found.created !== initial.created ||
          (initial.state === "running" && found.state === "unassigned"))
      )
        return "unknown";
      if (!["running", "queued"].includes(found.state)) return found.state;
      initial = found;
    }
    if (!i) await wait(5000);
  }
  return "pending";
}

export async function hostedMac(target, read = metadata) {
  const unknown = { state: "unknown" };
  if (!valid(target)) return unknown;
  try {
    const { run, attempt, head } = target;
    const { jobs, total_count } = await read(
      `actions/runs/${run}/attempts/${attempt}/jobs?per_page=100`,
    );
    if (
      !Array.isArray(jobs) ||
      jobs.length !== total_count ||
      jobs.some(
        (j) =>
          !positive(j.id) ||
          j.run_id !== run ||
          j.run_attempt !== attempt ||
          j.head_sha !== head,
      ) ||
      new Set(jobs.map((j) => j.id)).size !== jobs.length
    )
      return unknown;
    const candidates = jobs.filter(
      (j) => j.name === "Affected engineering checks",
    );
    if (candidates.length !== 1) return unknown;
    const job = candidates[0];
    if (job.labels?.length !== 1 || job.labels[0] !== "macos-15")
      return unknown;
    const { id, status, runner_id, steps, conclusion } = job;
    const created = Date.parse(job.created_at);
    if (!positive(created)) return unknown;
    if (
      status === "in_progress" &&
      conclusion === null &&
      positive(runner_id) &&
      steps.some((s) => ["in_progress", "completed"].includes(s.status))
    )
      return { state: "running", id, created };
    if (
      status === "queued" &&
      conclusion === null &&
      (runner_id === 0 || runner_id === null) &&
      (steps === null || (Array.isArray(steps) && !steps.length))
    )
      return { state: "queued", id, created };
    const ended = Date.parse(job.completed_at);
    if (
      status === "completed" &&
      conclusion === "success" &&
      positive(runner_id) &&
      ended >= created &&
      Array.isArray(steps) &&
      steps.some((s) => s.status === "completed" && s.conclusion === "success")
    )
      return { state: "succeeded", id, created, ended };
    if (
      status !== "completed" ||
      conclusion !== "cancelled" ||
      runner_id !== 0 ||
      !positive(ended) ||
      ended < created ||
      !Array.isArray(steps) ||
      steps.length
    )
      return unknown;
    const notes = await read(`check-runs/${id}/annotations?per_page=100`);
    // A scheduling decision requires the original level as well. Additional
    // service notices are normal, but ambiguous or conflicting failures are not.
    if (
      !Array.isArray(notes) ||
      notes.filter((n) => n.annotation_level === "failure").length !== 1 ||
      !notes.every((n) => ["failure", "notice"].includes(n.annotation_level)) ||
      !unassigned(job, () => notes)
    )
      return unknown;
    return { state: "unassigned", id, created, ended };
  } catch {
    return unknown;
  }
}

// Admission only. "parallel" and "assigned" both require the entire Windows
// suite. "unassigned" must fail the attempt and can never satisfy a check.
export async function windowsAdmission(target, read = metadata, wait = pause) {
  if (!valid(target) || target.attempt === 1) return "parallel";
  const previous = await hostedMac(
    { ...target, attempt: target.attempt - 1 },
    read,
  );
  if (previous.state !== "unassigned") return "parallel";
  let first;
  for (let i = 0; i <= 31; i++) {
    const current = await hostedMac(target, read);
    if (
      current.state === "unknown" ||
      current.created <= previous.ended ||
      current.id === previous.id ||
      (first && (current.id !== first.id || current.created !== first.created))
    )
      return "parallel";
    first ??= current;
    if (current.state === "running" || current.state === "succeeded")
      return "assigned";
    if (current.state === "unassigned") return "unassigned";
    if (i < 31) await wait(30000);
  }
  return "parallel";
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const target = {
    run: Number(process.env.GITHUB_RUN_ID),
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT),
    head:
      process.env.GITHUB_EVENT_NAME === "pull_request"
        ? process.env.PR_HEAD
        : process.env.GITHUB_SHA,
  };
  if (process.argv[2] === "probe") {
    console.log(await probeMac(target));
  } else if (process.argv[2] === "admit") {
    console.log(await windowsAdmission(target));
  } else {
    process.exitCode = 1;
  }
}
