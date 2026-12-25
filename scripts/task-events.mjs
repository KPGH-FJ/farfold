import { assessPreview, previewMatches } from "./delivery-attempt.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { inspectRun } from "./windows-build.mjs";
import { reviewProgress } from "./delivery-pr-review.mjs";

const sha = /^[a-f0-9]{40}$/;
const code = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const active = (job) =>
  ["waiting", "ready", "claimed", "unverified"].includes(job.state);
const exact = (object, keys) =>
  assert.deepEqual(Object.keys(object).sort(), keys.sort());
export const observationOnly = ({ kind }) =>
  ["approval", "windows", "main"].includes(kind);
export const networkEvent = (input) =>
  observationOnly(input) || ["ci", "review"].includes(input.kind);
export const runEvent = ({ kind }) => ["ci", "main", "windows"].includes(kind);

export function identity(input) {
  const keys = ["kind", "goal", "platform", "head"];
  assert.ok(networkEvent(input) || ["device", "deadline"].includes(input.kind));
  for (const name of ["goal", "platform"]) assert.match(input[name], code);
  assert.match(input.head, sha);
  if (networkEvent(input)) {
    keys.push("pr");
    assert.ok(positive(input.pr));
    if (input.kind === "main") {
      keys.push("merge");
      assert.match(input.merge, sha);
    } else if (input.kind === "windows") {
      keys.push("scope", "workflowId");
      assert.equal(input.platform, "windows");
      assert.ok(["Full", "InstallLifecycle"].includes(input.scope));
      assert.ok(positive(input.workflowId));
    } else {
      keys.push("base", "preview");
      assert.match(input.base, sha);
      assert.match(input.preview, sha);
    }
    if (runEvent(input)) {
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

const target = ({ goal, platform }) => ({ goal, platform });
export const targets = (job) => [target(job.input), ...(job.references ?? [])];

// Keep the first cursor id (including legacy registrations). Changing the
// business goal does not create another engineering action for the same run.
function sameAttempt(a, b) {
  return (
    runEvent(a) && runEvent(b) && a.run === b.run && a.attempt === b.attempt
  );
}
export function checkExclusive(jobs, job) {
  // Old cursors can already contain two independently registered goals.
  // Preserve both records and let the owner reconcile any duplicate waits.
  assert.ok(
    !jobs.some(
      (other) =>
        other !== job &&
        sameAttempt(other.input, job.input) &&
        (active(other) || other.state === "done"),
    ),
    "Resolve the other registration first",
  );
}
// A retired event can have more than one goal. Returning it to the
// foreground has the same exclusion rules as registering each goal.
export function checkWaitAvailable(jobs, input) {
  assert.ok(
    !jobs.some(
      (j) =>
        active(j) &&
        j.input.kind === input.kind &&
        j.input.pr === input.pr &&
        targets(j).some((x) => isDeepStrictEqual(x, target(input))),
    ),
    "Resolve the original wait first",
  );
}
export function register(jobs, input, owner, now) {
  const id = identity(input);
  assert.match(owner, code);
  const records = jobs.filter(
    (j) => j.id === id || sameAttempt(j.input, input),
  );
  const viable = records.filter((j) => active(j) || j.state === "done");
  const choices = viable.length ? viable : records;
  assert.ok(choices.length <= 1, "Reconcile the previous registrations first");
  const [same] = choices;
  if (same) {
    assert.equal(same.owner, owner);
    assert.equal(same.id, identity(same.input));
    assert.deepEqual({ ...same.input, ...target(input) }, input);
    if (targets(same).some((x) => isDeepStrictEqual(x, target(input))))
      return same;
  }
  checkWaitAvailable(jobs, input);
  if (same) {
    (same.references ??= []).push(target(input));
    return same;
  }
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
      "approved",
      "changes-requested",
    ].includes(result),
  );
  if (result === "unknown") {
    job.result = "unknown";
    return;
  }
  job.observedAt = now;
  job.result = result;
  job.state = result === "stale" ? "superseded" : "ready";
  // A read-only result is itself the requested output. No worker, token or
  // authority to merge, install or dispatch can be generated by this path.
  if (observationOnly(job.input)) {
    if (job.state === "ready") job.state = "done";
    job.closedAt = now;
  }
}

export function transition(job, command, owner, now, claim) {
  assert.equal(owner, job.owner);
  if (command === "claim") {
    assert.ok(!observationOnly(job.input));
    assert.equal(job.state, "ready");
    assert.notEqual(job.result, "unknown");
    job.state = "claimed";
    job.claimedAt = now;
    job.revision = (job.revision ?? 0) + 1;
    job.claim = randomUUID();
    return job.claim;
  }
  if (command === "cancel" && ["waiting", "ready"].includes(job.state)) {
    job.state = "cancelled";
  } else {
    assert.equal(command, "done");
    assert.equal(job.state, "claimed");
    assert.ok(job.claim && job.claim === claim);
    job.state = "done";
    delete job.claim;
  }
  job.closedAt = now;
}

export function api(path, timeout = 10000) {
  assert.ok(positive(timeout));
  const output = execFileSync(
    "gh",
    ["api", "--hostname", "github.com", "repos/KPGH-FJ/farfold/" + path],
    {
      stdio: "pipe",
      encoding: "utf8",
      timeout: Math.min(timeout, 10000),
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  return /^actions\/jobs\/[1-9]\d*\/logs$/.test(path)
    ? output
    : JSON.parse(output);
}
const repository = "KPGH-FJ/farfold";

function ownerDecision(input, read) {
  const reviews = read("pulls/" + input.pr + "/reviews?per_page=100");
  if (!Array.isArray(reviews) || reviews.length >= 100) return "unknown";
  const decisions = reviews.filter(
    (r) =>
      r.user?.login === "KPGH-FJ" &&
      !["PENDING", "COMMENTED"].includes(r.state),
  );
  if (!decisions.length) return "pending";
  // GitHub returns PR reviews in chronological order. Never fall back to an
  // earlier approval after dismissal, a request for changes or a new head.
  const last = decisions.at(-1);
  if (
    last.user.type !== "User" ||
    !positive(last.id) ||
    !Number.isFinite(Date.parse(last.submitted_at))
  )
    return "unknown";
  if (last.state === "DISMISSED" || last.commit_id !== input.head)
    return "pending";
  if (last.state === "CHANGES_REQUESTED") return "changes-requested";
  return last.state === "APPROVED" ? "approved" : "unknown";
}

function originalAttempt(input, read) {
  const pr = read("pulls/" + input.pr);
  if (
    pr.number !== input.pr ||
    pr.base?.ref !== "main" ||
    pr.base?.repo?.full_name !== repository ||
    pr.head?.sha !== input.head
  )
    return "unknown";
  if (input.kind === "main") {
    if (!pr.merged || !pr.merged_at)
      return pr.state === "open" ? "pending" : "unknown";
    if (pr.merge_commit_sha !== input.merge) return "unknown";
  }
  const run = read("actions/runs/" + input.run + "/attempts/" + input.attempt);
  if (
    run.id !== input.run ||
    run.run_attempt !== input.attempt ||
    run.repository?.full_name !== repository
  )
    return "unknown";
  if (input.kind === "windows") {
    if (run.actor?.login !== "flynvn") return "unknown";
    const proof = inspectRun(read, run, input);
    if (proof.scope && proof.scope !== input.scope) return "unknown";
    if (proof.state === "follow") return "pending";
    if (
      proof.scope !== input.scope ||
      !["inspect", "needs-review"].includes(proof.state)
    )
      return "unknown";
  } else if (
    run.head_sha !== input.merge ||
    run.path !== ".github/workflows/delivery.yml" ||
    run.event !== "push" ||
    run.head_branch !== "main"
  )
    return "unknown";
  if (
    ["queued", "requested", "waiting", "pending", "in_progress"].includes(
      run.status,
    )
  )
    return "pending";
  if (run.status !== "completed") return "unknown";
  if (run.conclusion === "timed_out") return "failure";
  return ["success", "failure", "cancelled"].includes(run.conclusion)
    ? run.conclusion
    : "unknown";
}

// A current preview identifies what to observe, never a successful attempt.
export function previewState(pr, base, head, preview) {
  if (!pr) return "unknown";
  if (
    pr.targetsMain === false ||
    pr.head !== head ||
    pr.base !== base ||
    (preview && pr.preview && pr.preview !== preview)
  )
    return "stale";
  if (!pr.preview) return "unknown";
  if (pr.parents || pr.prBase) {
    if (!pr.targetsMain || !previewMatches(pr)) return "unknown";
  }
  return "current";
}

function observedAttempt(read, run, pr, input, eventBase) {
  if (!pr.parents || !previewMatches(pr)) return "stale";
  if (run.status !== "completed") return "pending";
  const { jobs, total_count } = read(
    "actions/runs/" + input.run + "/attempts/" + input.attempt + "/jobs",
  );
  if (!Array.isArray(jobs) || jobs.length !== total_count) return "unknown";
  const selected = jobs.filter((j) => j.name === "Delivery scope and tooling");
  const job = selected[0];
  if (
    selected.length !== 1 ||
    !positive(job.id) ||
    job.run_id !== input.run ||
    job.run_attempt !== input.attempt ||
    job.head_sha !== input.head ||
    job.status !== "completed"
  )
    return "unknown";
  const log = read("actions/jobs/" + job.id + "/logs");
  if (typeof log !== "string" || !log) return "unknown";
  const { assessment } = assessPreview(log, run, {
    ...pr,
    prBase: pr.prBase ?? eventBase,
  });
  if (assessment === "stale-event") return "stale";
  if (
    assessment ||
    (run.conclusion === "success" && job.conclusion !== "success")
  )
    return "unknown";
  return "current";
}

export function check(
  input,
  remote,
  now,
  request = api,
  timeout,
  onError = () => "offline",
) {
  identity(input);
  if (input.kind === "deadline")
    return Date.parse(input.due) <= Date.parse(now) ? "due" : "pending";
  if (input.kind === "device") return "pending";
  if (!remote) return "offline";
  const limit = timeout === undefined ? Infinity : performance.now() + timeout;
  const read = (path) => {
    const left = Math.floor(limit - performance.now());
    if (left <= 0) throw new Error("observation-timeout");
    return request(path, Number.isFinite(left) ? left : undefined);
  };
  if (["main", "windows"].includes(input.kind)) {
    try {
      return originalAttempt(input, read);
    } catch (error) {
      return error.code === "ERR_ASSERTION" ? "unknown" : onError(error);
    }
  }
  const pr = remote.prs.find((x) => x.number === input.pr);
  if (remote.main !== input.base) return "stale";
  const state = previewState(pr, input.base, input.head, input.preview);
  if (state !== "current") return state;
  try {
    if (input.kind === "approval") {
      if (pr.draft) return "pending";
      return ownerDecision(input, read);
    }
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
    const run = read("actions/runs/" + input.run);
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
    if (matches[0].head?.sha !== input.head) return "stale";
    if (!sha.test(matches[0].base?.sha)) return "unknown";
    if (pr.parents || matches[0].base.sha !== input.base || pr.prBase) {
      const verified = observedAttempt(
        read,
        run,
        pr,
        input,
        matches[0].base.sha,
      );
      if (verified !== "current") return verified;
    }
    if (run.status !== "completed") return "pending";
    return ["success", "failure", "cancelled"].includes(run.conclusion)
      ? run.conclusion
      : "unknown";
  } catch (error) {
    return onError(error);
  }
}

// Recovery is a compare-and-swap by the original owner after inspecting
// the external receipt. A missing response is never proof of non-execution.
export function recover(job, data, now, latest) {
  assert.ok(!observationOnly(job.input));
  assert.equal(data.id, job.id);
  assert.equal(data.owner, job.owner);
  assert.deepEqual(data.input, job.input);
  assert.ok(["claimed", "unverified"].includes(job.state));
  assert.equal(data.revision, job.revision ?? 0);
  const { outcome, receiptSha256 } = data;
  assert.ok(
    ["completed", "not-started", "revoked", "changed", "unknown"].includes(
      outcome,
    ),
  );
  const verified = ["completed", "not-started"].includes(outcome);
  if (outcome === "not-started") assert.equal(data.authorized, true);
  const prior = job.recoveryChecks?.at(-1);
  // Only the last unresolved check may resume after a lost connection.
  // A new observation, a new claim or an explicit unknown supersedes it.
  if (verified) {
    assert.match(receiptSha256, /^[a-f0-9]{64}$/);
    if (job.recoveryChecks?.some((x) => x.receiptSha256 === receiptSha256)) {
      assert.ok(
        prior.receiptSha256 === receiptSha256 &&
          !prior.consumed &&
          prior.outcome === outcome,
      );
    } else (job.recoveryChecks ??= []).push({ receiptSha256, outcome });
  } else if (prior) prior.consumed = true;

  delete job.claim;
  if (outcome === "revoked") job.state = "cancelled";
  else if (outcome === "changed" || latest === "stale")
    job.state = "superseded";
  else if (
    !verified ||
    latest !== job.result ||
    ["unknown", "pending", "offline"].includes(latest)
  ) {
    job.state = "unverified";
  } else {
    job.recoveryChecks.at(-1).consumed = true;
    if (outcome === "not-started") {
      job.state = "ready";
      return transition(job, "claim", job.owner, now);
    }
    job.state = "done";
  }
  job.revision = data.revision + 1;
  if (job.state !== "unverified") job.closedAt = now;
}

export function visibleResult(job) {
  return job.state === "unverified" ? "unknown" : job.result;
}

export function pending(jobs) {
  return jobs.filter(active).map((job) => {
    const { id, input, owner, state, registeredAt, observedAt, claimedAt } =
      job;
    return {
      id,
      input,
      owner,
      state,
      result: visibleResult(job),
      registeredAt,
      observedAt,
      claimedAt,
      ...(runEvent(input) ? { targets: targets(job) } : {}),
      ...(["claimed", "unverified"].includes(state)
        ? { revision: job.revision ?? 0 }
        : {}),
    };
  });
}
