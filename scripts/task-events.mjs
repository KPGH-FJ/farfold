import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { reviewProgress } from "./delivery-pr-review.mjs";

const sha = /^[a-f0-9]{40}$/;
const code = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const active = (job) => ["waiting", "ready", "claimed"].includes(job.state);
const exact = (object, keys) =>
  assert.deepEqual(Object.keys(object).sort(), keys.sort());
export function identity(input) {
  const keys = ["kind", "goal", "platform", "head"];
  assert.ok(["ci", "review", "device", "deadline"].includes(input.kind));
  for (const name of ["goal", "platform"]) assert.match(input[name], code);
  assert.match(input.head, sha);
  if (["ci", "review"].includes(input.kind)) {
    keys.push("pr", "base", "preview");
    assert.ok(positive(input.pr));
    assert.match(input.base, sha);
    assert.match(input.preview, sha);
    if (input.kind === "ci") {
      keys.push("run", "attempt");
      assert.ok(positive(input.run) && positive(input.attempt));
    }
  } else if (input.kind === "deadline") {
    keys.push("due");
    assert.equal(new Date(input.due).toISOString(), input.due);
  } else {
    keys.push("event");
    assert.match(input.event, code);
  }
  exact(input, keys);
  return createHash("sha256")
    .update(JSON.stringify(keys.map((k) => input[k])))
    .digest("hex");
}

export function register(jobs, input, owner, now) {
  const id = identity(input);
  assert.match(owner, code);
  const same = jobs.find((j) => j.id === id);
  if (same) {
    assert.equal(same.owner, owner);
    return same;
  }
  assert.ok(
    !jobs.some(
      (j) =>
        active(j) &&
        ["kind", "goal", "platform", "pr"].every(
          (k) => j.input[k] === input[k],
        ),
    ),
    "Resolve the original wait first",
  );
  const job = { id, input, owner, state: "waiting", registeredAt: now };
  jobs.push(job);
  return job;
}

// Terminal results only request a review of the original evidence. Nothing in this
// queue dispatches a workflow, sends a prompt or authorizes an installation.
export function observe(job, result, now) {
  if (job.state !== "waiting") return;
  if (result === "pending") delete job.result;
  if (result === "pending" || result === "offline") return;
  assert.ok(
    [
      "success",
      "failure",
      "cancelled",
      "stale",
      "unknown",
      "due",
      "review",
      "findings",
      "available",
    ].includes(result),
  );
  if (result === "unknown") {
    job.result = "unknown";
    return;
  }
  job.observedAt = now;
  job.result = result;
  job.state = result === "stale" ? "superseded" : "ready";
}

export function transition(job, command, owner, now, claim) {
  assert.equal(owner, job.owner);
  if (command === "claim") {
    assert.equal(job.state, "ready");
    assert.notEqual(job.result, "unknown");
    job.state = "claimed";
    job.claimedAt = now;
    job.claim = randomUUID();
    return job.claim;
  }
  if (command === "cancel" && ["waiting", "ready"].includes(job.state)) {
    job.state = "cancelled";
  } else {
    assert.equal(command, "done");
    assert.equal(job.state, "claimed");
    assert.equal(job.claim, claim);
    job.state = "done";
    delete job.claim;
  }
  job.closedAt = now;
}

function api(path, timeout = 10000) {
  assert.ok(positive(timeout));
  return JSON.parse(
    execFileSync(
      "gh",
      ["api", "--hostname", "github.com", "repos/KPGH-FJ/farfold/" + path],
      {
        stdio: "pipe",
        encoding: "utf8",
        timeout: Math.min(timeout, 10000),
        maxBuffer: 4 * 1024 * 1024,
      },
    ),
  );
}
export function check(input, remote, now, request = api, timeout) {
  identity(input);
  if (input.kind === "deadline")
    return Date.parse(input.due) <= Date.parse(now) ? "due" : "pending";
  if (input.kind === "device") return "pending";
  if (!remote) return "offline";
  const pr = remote.prs.find((x) => x.number === input.pr);
  if (remote.main !== input.base) return "stale";
  if (!pr) return "unknown";
  if (
    pr.head !== input.head ||
    pr.base !== input.base ||
    (pr.preview && pr.preview !== input.preview)
  )
    return "stale";
  if (!pr.preview) return "unknown";
  try {
    if (input.kind === "review") {
      if (pr.draft) return "pending";
      const comments = request(
        "issues/" + input.pr + "/comments?per_page=100",
        timeout,
      );
      if (comments.length >= 100) return "unknown";
      if (
        !comments.some((c) =>
          c.body?.includes("<!-- codex-pull-request-review-summary -->"),
        )
      )
        return "pending";
      try {
        return reviewProgress(comments, input.head);
      } catch {
        return "unknown";
      }
    }
    const run = request("actions/runs/" + input.run, timeout);
    if (
      run.id !== input.run ||
      run.run_attempt !== input.attempt ||
      run.event !== "pull_request" ||
      run.path !== ".github/workflows/delivery.yml" ||
      run.head_sha !== input.head
    )
      return "stale";
    const matches = run.pull_requests.filter((p) => p.number === input.pr);
    if (matches.length !== 1) return "unknown";
    if (
      !isDeepStrictEqual(
        [matches[0].base.sha, matches[0].head.sha],
        [input.base, input.head],
      )
    )
      return "stale";
    if (run.status !== "completed") return "pending";
    return ["success", "failure", "cancelled"].includes(run.conclusion)
      ? run.conclusion
      : "unknown";
  } catch {
    return "offline";
  }
}

export function pending(jobs) {
  return jobs
    .filter(active)
    .map(
      ({
        id,
        input,
        owner,
        state,
        result,
        registeredAt,
        observedAt,
        claimedAt,
      }) => ({
        id,
        input,
        owner,
        state,
        result,
        registeredAt,
        observedAt,
        claimedAt,
      }),
    );
}
