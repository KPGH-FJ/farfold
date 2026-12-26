import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import {
  existsSync,
  renameSync,
  readFileSync,
  lstatSync,
  realpathSync,
} from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { checkPrivatePath } from "./private-evidence.mjs";
import { reservations } from "./task-host-scope.mjs";
import { WriterBusy } from "./task-write-lock.mjs";
import { checkModel } from "./task-model-check.mjs";
import { transferableObservation, reopen } from "./task-handoff.mjs";
import { transaction, capture } from "./task-followup.mjs";
import {
  register,
  identity,
  checkExclusive,
  observe,
  observationOnly,
  targets,
  recover,
  transition,
  pending,
} from "./task-events.mjs";
import {
  operation,
  specification,
  artifactBytes,
  perform,
  save,
  hash,
  timestamp,
  verify,
  inspectInputs,
  isProposal,
  exact,
} from "./task-worker.mjs";
import {
  candidateState,
  checkEvent,
  observeRemote,
  Halt,
  need,
  home,
  preflight,
  sourceCheck,
  launch,
  unchanged,
  toolsReady,
  available,
} from "./task-host-config.mjs";

const on = (ctx, mode, fn, beforeRetry) =>
  transaction(
    ctx.root,
    mode,
    (s, registered) => {
      need(registered, "queue-uninitialized");
      return fn(s);
    },
    beforeRetry,
  );
const mine = (state) => state.jobs.filter((j) => j.host);
const active = (j) =>
  ["waiting", "ready", "claimed", "unverified"].includes(j.state);
const held = (j) => ["claimed", "unverified"].includes(j.state);
const busy = (s) => mine(s).some((j) => j.state === "claimed");
const readOnly = (ctx) =>
  ctx.mode === "main" &&
  ctx.model === null &&
  ctx.jobs.length > 0 &&
  ctx.jobs.every(
    (job) => job.action === "observe" && observationOnly(job.input),
  );
const runnable = (j) => active(j) && !j.host.needsReview;
const attempt = (j) => j.host.history.at(-1);
const dataFor = (ctx, j) => {
  const task = ctx.jobs.find((x) => operation(x) === j.host.op);
  need(
    task &&
      specification(task) === j.host.spec &&
      (j.state === "done" || identity(task.input) === j.id) &&
      j.id === identity(j.input) &&
      ctx.owner === j.owner,
    "handoff-mismatch",
  );
  return task;
};
const bound = (ctx, state) => {
  const h = state.host;
  unchanged(ctx);
  need(
    h?.active && h.owner === ctx.owner && h.fingerprint === ctx.fingerprint,
    "not-enabled",
  );
  return h;
};
const gate = (ctx, state) => {
  const h = bound(ctx, state);
  need(!h.paused && !h.changing, "paused");
  need(Date.now() < Date.parse(ctx.until), "expired");
  return h;
};
function environment(ctx) {
  preflight(ctx, { inputs: false });
  if (ctx.host === "launchd") need(launch(ctx).matched, "unmanaged");
}
function counts(jobs, grant) {
  const attempts = jobs
    .flatMap((j) => j.host.history)
    .filter((a) => !grant || a.grant === grant);
  return {
    claims: attempts.length,
    observations: jobs.filter(
      (j) =>
        j.host.action === "observe" &&
        j.host.result &&
        (!grant || j.host.result.grant === grant),
    ).length,
    workers: attempts.filter((a) => a.pid).length,
    modelIntents: attempts.filter((a) => a.modelIntent).length,
    actions: attempts.filter((a) => a.startedAt).length,
    results: jobs.filter((j) => j.host.result).length,
  };
}
function budgetLeft(ctx, s) {
  const { claims, modelIntents, observations } = counts(mine(s), ctx.grant);
  if (ctx.model !== null && modelIntents >= ctx.model.calls) return 0;
  return Math.max(0, ctx.limit - claims - observations);
}
const budgetReached = (ctx, s) => budgetLeft(ctx, s) === 0;
function needsReview(h) {
  return (
    h.checkFailures >= 3 ||
    (h.checkFailures > 0 && h.diagnostic !== "network-offline")
  );
}
function beijing(t) {
  return t
    ? new Date(Date.parse(t) + 8 * 3600000).toISOString().replace("Z", "+08:00")
    : null;
}
export async function status(ctx, doctor = false) {
  const service =
    ctx.host === "launchd"
      ? launch(ctx)
      : { matched: false, issue: "manual-only" };
  const reasons = [];
  const versions = toolsReady(ctx, doctor);
  try {
    preflight(ctx);
  } catch (e) {
    reasons.push(e instanceof Halt ? e.message : "input-unavailable");
  }
  return on(ctx, "inspect", (s) => {
    const h = s.host ?? {},
      jobs = mine(s),
      now = Date.now();
    if (!h.active) reasons.push("not-enabled");
    if (h.paused) reasons.push("paused");
    if (h.active && h.fingerprint !== ctx.fingerprint)
      reasons.push("grant-changed");
    if (ctx.host !== "launchd" || !service.matched)
      reasons.push("no-external-host");
    if (h.changing) reasons.push("handoff-incomplete");
    if (
      h.active &&
      !h.paused &&
      jobs.some(active) &&
      now - Date.parse(h.lastCheck ?? h.enabledAt) > 2 * ctx.interval * 1000
    )
      reasons.push("missed-checks");
    if (h.diagnostic) reasons.push(h.diagnostic);
    return {
      version: ctx.version,
      owner: ctx.owner,
      active: !!h.active,
      paused: !!h.paused,
      service,
      mode: ctx.mode,
      tools: versions,
      freeMiB: available(ctx.cwd),
      reasons,
      lastCheck: beijing(h.lastCheck),
      nextCheck:
        h.active && !h.paused && now < Date.parse(ctx.until)
          ? beijing(h.nextCheck)
          : null,
      until: beijing(ctx.until),
      checks: h.checks ?? 0,
      ...counts(jobs),
      grantClaims: counts(jobs, ctx.grant).claims,
      grantObservations: counts(jobs, ctx.grant).observations,
      serviceInterval: service.matched ? ctx.interval : null,
      removeWhenIdle:
        !!service.matched &&
        (!jobs.some(active) || now >= Date.parse(ctx.until)),
      jobs: jobs.map((j) => {
        const a = attempt(j);
        return {
          id: j.id,
          goal: j.input.goal,
          owner: j.owner,
          platform: j.input.platform,
          head: j.input.head,
          state: j.state,
          operation: j.host.op,
          intent: j.host.intent,
          action: j.host.action,
          due: beijing(j.input.due),
          revision: j.revision,
          attempt: a?.id,
          worker: a?.pid,
          waitingFor: held(j)
            ? j.state === "claimed" && Date.parse(a.deadline) > now
              ? "worker"
              : "owner-review"
            : active(j)
              ? h.paused
                ? "resume"
                : (j.host.issue ??
                  (j.state === "waiting" ? j.input.kind : "tick"))
              : undefined,
          issue: j.host.issue,
          measurements: j.host.measurements,
          ...(j.references ? { targets: targets(j) } : {}),
          result: j.host.result,
        };
      }),
      external: pending(s.jobs.filter((j) => !j.host)).map((j) => ({
        goal: j.input.goal,
        owner: j.owner,
        due: beijing(j.input.due),
        state: j.state,
        kind: j.input.kind,
        head: j.input.head,
      })),
      includesLegacySchedules: false,
    };
  });
}

// A digest alone cannot grant access to a different operation's artifact.
function modelBinding(ctx) {
  const { account, name, effort } = ctx.model;
  return hash(JSON.stringify([ctx.tools.codex, account, name, effort]));
}
function checkPrior(s, ctx, job) {
  if (job.action !== "readback") return;
  const entry = mine(s).find((j) => attempt(j)?.id === job.prior);
  need(
    entry?.state === "done" &&
      entry.owner === ctx.owner &&
      entry.host.action === "regression" &&
      entry.host.modelBinding === modelBinding(ctx) &&
      entry.host.result?.verdict === "proposal-recorded" &&
      entry.host.result.receiptSha256 === job.receipt &&
      entry.host.result.evidence === home + "/" + job.prior + "/receipt.json" &&
      attempt(entry).version === ctx.version &&
      attempt(entry).grant !== ctx.grant,
    "unverified-prior",
  );
  const { prior, receipt, ...original } = job;
  const spec = { ...original, action: "regression", intent: entry.host.intent };
  need(
    entry.host.spec === specification(spec) &&
      entry.host.op === operation(spec),
    "prior-input-changed",
  );
}
export async function enable(ctx) {
  preflight(ctx);
  if (!readOnly(ctx)) sourceCheck(ctx, ctx.jobs);
  const marker = randomUUID();
  await on(ctx, "write", async (s) => {
    unchanged(ctx);
    need(!s.host?.active && !busy(s), "already-managed");
    // Do not make old readers unusable underneath an existing owner.
    const external = s.jobs.filter((j) => active(j) && !j.host);
    need(
      !external.length ||
        (readOnly(ctx) && external.every((j) => j.observerCompatible === true)),
      "legacy-owner",
    );
    const heldRows =
      s.foreground?.filter((row) =>
        ["claimed", "unknown"].includes(row.status),
      ) ?? [];
    need(!heldRows.length || readOnly(ctx), "foreground-owner");
    need(!s.host?.changing && !mine(s).some(held), "reconcile-first");
    const prior = s.host;
    const h = (s.host = {
      active: true,
      observationOnly: readOnly(ctx),
      paused: true,
      changing: marker,
      version: ctx.version,
      owner: ctx.owner,
      fingerprint: ctx.fingerprint,
      grant: ctx.grant,
      enabledAt: timestamp(),
      checks: prior?.checks ?? 0,
    });
    s.schema = 3;
    for (const job of ctx.jobs) {
      checkPrior(s, ctx, job);
      const op = operation(job);
      const old = mine(s).find((j) => j.host.op === op);
      if (old) {
        need(
          old.owner === ctx.owner && old.host.spec === specification(job),
          "intent-changed",
        );
        if (old.state === "done") {
          if (job.action === "observe") {
            verifyObservation(old, job);
            continue;
          }
          const prior = await verified(ctx, old);
          need(
            prior && prior.receiptSha256 === old.host.result?.receiptSha256,
            "verify-prior-result",
          );
          continue;
        }
        if (old.host.releasedTo) reopen(ctx, old, s.jobs);
        need(
          ["ready", "waiting"].includes(old.state) &&
            old.id === identity(job.input),
          "review-original",
        );
        continue;
      }
      need(
        !s.jobs.some(
          (j) =>
            j.id === identity(job.input) ||
            (active(j) &&
              j.input.goal === job.input.goal &&
              j.input.platform === job.input.platform),
        ),
        "existing-owner",
      );
      const before = s.jobs.length;
      const j = register(s.jobs, job.input, ctx.owner, timestamp());
      if (s.jobs.length === before) {
        // Two goals may name one original workflow attempt in this grant.
        // Keep the first operation and its exact owner. No second action.
        need(
          job.action === "observe" && j.host?.action === "observe",
          "existing-event",
        );
        // register checked the exact attempt, source and owner. The receipt
        // belongs to the original operation, regardless of target order.
        const original = dataFor(ctx, j);
        if (j.host.releasedTo) reopen(ctx, j, s.jobs);
        if (j.state === "done") {
          checkExclusive(s.jobs, j);
          const { verdict } = verifyObservation(j, original);
          if (verdict === "failure")
            await recordObservationIssue(
              s,
              j,
              job.input.goal,
              verdict,
              timestamp(),
            );
        } else {
          need(j.state === "waiting" && !j.host.result, "existing-event");
        }
        continue;
      }
      j.host = {
        op,
        spec: specification(job),
        intent: job.intent,
        action: job.action,
        ...(isProposal(job) ? { modelBinding: modelBinding(ctx) } : {}),
        history: [],
      };
    }
    for (const j of mine(s).filter(active)) dataFor(ctx, j);
    // Recheck the final aliases, including shared runs, under the lock.
    // Older foreground clients cannot vouch for their prerequisite scope.
    const blocked = reservations(s);
    // A session may be between foreground operations. Keep the task and
    // its upstream work free of competing background reservations.
    if (s.coordination) {
      need(
        s.coordination.version === 1 &&
          s.coordination.tasks.every(
            (t) =>
              ["done", "cancelled"].includes(t.phase) ||
              (readOnly(ctx) &&
                !blocked(t) &&
                !(t.aliases ?? []).some((goal) => blocked({ goal })) &&
                t.needs.every((goal) => !blocked({ goal }))),
          ),
        "foreground-owner",
      );
    }
    need(
      !external.some((j) =>
        targets(j).some((t) => blocked({ ...j.input, ...t })),
      ),
      "legacy-owner",
    );
    // Only explicit null attests that a new claim had no PR. An older
    // record may have dropped that input from the claim or a dependency.
    const independent = (row) =>
      (row?.pr === null || (Number.isSafeInteger(row?.pr) && row.pr > 0)) &&
      !blocked(row);
    need(
      heldRows.every(
        (row) =>
          Array.isArray(row.upstream) &&
          independent(row) &&
          row.upstream.every(independent),
      ),
      "foreground-owner",
    );
    h.nextCheck = h.enabledAt;
  });
  if (ctx.host === "launchd")
    need(launch(ctx, "install").matched, "launch-unconfirmed");
  return on(ctx, "write", (s) => {
    const h = bound(ctx, s);
    need(h.changing === marker, "pause-requested");
    delete h.changing;
    need(timestamp() < ctx.until, "expired");
    h.paused = false;
    return {
      active: true,
      managed: ctx.host === "launchd",
      firstCheckPending: true,
    };
  });
}

export async function control(ctx, cmd) {
  if (cmd === "resume") {
    const generation = await on(ctx, "inspect", (s) => {
      const h = bound(ctx, s);
      need(h.paused && !h.changing, "not-paused");
      return h.generation;
    });
    environment(ctx);
    if (!readOnly(ctx)) sourceCheck(ctx, []);
    await on(ctx, "write", (s) => {
      const h = bound(ctx, s);
      need(
        h.paused && h.generation === generation && !h.changing && !busy(s),
        "reconcile-first",
      );
      for (const j of mine(s).filter(active)) {
        dataFor(ctx, j);
        delete j.host.needsReview;
      }
      h.checkFailures = 0;
      delete h.retryAfter;
      delete h.diagnostic;
      h.paused = false;
    });
    return tick(ctx, false);
  }
  const marker = randomUUID();
  const result = await on(ctx, "write", (s) => {
    const h = bound(ctx, s);
    h.paused = true;
    h.generation = marker;
    if (cmd === "disable") h.changing = marker;
    else delete h.changing;
    return { paused: true, inFlight: busy(s), unverified: mine(s).some(held) };
  });
  if (cmd === "pause" || result.unverified) return result;
  if (ctx.host === "launchd") launch(ctx, "remove");
  return on(ctx, "write", (s) => {
    const h = bound(ctx, s);
    need(
      h.changing === marker && h.paused && !mine(s).some(held),
      "handoff-incomplete",
    );
    delete h.changing;
    h.active = false;
    h.disabledAt = timestamp();
    // Withdraw only this grant's unclaimed registrations. Leave the
    // original jobs, proof and all external owners untouched.
    const withdrawn = [];
    for (const j of mine(s).filter(active)) {
      dataFor(ctx, j);
      if (
        j.state === "waiting" &&
        transferableObservation(j) &&
        !h.checkFailures
      )
        j.host.withdrawn = ctx.fingerprint;
      transition(j, "cancel", ctx.owner, h.disabledAt);
      withdrawn.push(j.id);
    }
    s.schema = 2;
    h.nextCheck = null;
    return { ...result, active: false, withdrawn };
  });
}

export async function cancel(ctx, { id, owner, operation: op }) {
  return on(ctx, "write", (s) => {
    const h = bound(ctx, s);
    const j = mine(s).find((x) => x.id === id);
    need(
      h.paused &&
        owner === h.owner &&
        j?.host.op === op &&
        ["ready", "waiting"].includes(j.state),
      "check-owner-or-intent",
    );
    transition(j, "cancel", owner, timestamp());
    return { id, state: j.state };
  });
}

function current(s, id, attemptId) {
  const j = mine(s).find((j) => j.id === id);
  need(
    j?.state === "claimed" && attempt(j)?.id === attemptId && !!j.claim,
    "stale-attempt",
  );
  return j;
}

// Only ESRCH is evidence of absence. A worker cannot act without first
// publishing its pid and rechecking the original claim under the cursor lock.
function absent(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
}
function stopped(a) {
  return (
    absent(a?.supervisor) &&
    (a.pid === undefined ? !a.startedAt && !a.modelIntent : absent(a.pid))
  );
}
function interrupted(ctx, j) {
  const a = attempt(j);
  return (
    !ctx.model &&
    j.claim &&
    stopped(a) &&
    !a.modelIntent &&
    a.revision === j.revision &&
    a.claimedAt === j.claimedAt &&
    a.version === ctx.version &&
    a.grant === ctx.grant
  );
}

// Only named Git inputs prove separation. A device event cannot distinguish
// a shared desktop or install slot. Changing the platform doesn't release it.
function paths(job) {
  if (job.input.kind === "device") return null;
  if (job.action === "compare") return job.paths;
  if (job.action === "agenda") return [job.source];
  return null;
}
function conflicts(ctx, other, job) {
  if (!held(other)) return false;
  if (
    !other.host ||
    ctx.model ||
    (job.action !== "compare" && other.input.platform === job.input.platform) ||
    other.input.goal === job.input.goal ||
    !stopped(attempt(other))
  )
    return true;
  const prior = paths(dataFor(ctx, other)),
    next = paths(job);
  return !prior || !next || next.some((path) => prior.includes(path));
}

// A stopped screen can miss more than one distinct fact on the same job.
// Keep unresolved measurements until that exact fact has been recorded.
function remember(j, measurements) {
  const rows = (j.host.measurements ??= []);
  for (const item of measurements) {
    const prior = rows.find((row) =>
      ["taskId", "runId", "kind", "cause"].every((k) => row[k] === item[k]),
    );
    if (!prior) rows.push(item);
    else if (prior.status === "unrecorded" && item.status !== "unrecorded")
      rows[rows.indexOf(prior)] = item;
  }
}

async function freeze(s, j, issue) {
  j.state = "unverified";
  delete j.claim;
  j.host.issue = issue;
  const { measurements } = await capture(s, {
    taskId: j.input.goal,
    runId: attempt(j).id,
    issue: { kind: "recovery" },
  });
  remember(j, measurements);
}

function verifyObservation(j, job) {
  const result = j.host.result;
  need(
    j.id === identity(job.input) &&
      j.host.op === operation(job) &&
      j.host.spec === specification(job) &&
      result?.observedAt === j.observedAt &&
      result?.verdict === j.result &&
      result?.event === j.id &&
      result?.observationOnly === true,
    "verify-prior-result",
  );
  return result;
}

// A later goal may share a failure, even after the host was retired.
// Keep the run identity and leave existing or deferred measurements intact.
async function recordObservationIssue(s, j, taskId, verdict, at) {
  const runId = j.id + "-" + verdict;
  const kind = verdict === "failure" ? "engineering" : "unknown";
  if (
    j.host.measurements?.some(
      (row) =>
        row.taskId === taskId && row.runId === runId && row.kind === kind,
    )
  )
    return;
  const { measurements } = await capture(
    s,
    { taskId, runId, issue: { kind } },
    at,
  );
  remember(j, measurements);
}

// The only deliverable is the observed state of the exact registered event.
// No operation token, worker, candidate execution or approval is involved.
async function recordObservations(ctx, s, observations) {
  const completed = [];
  for (const j of mine(s).filter(runnable)) {
    if (budgetReached(ctx, s)) break;
    const job = dataFor(ctx, j);
    need(
      job.action === "observe" && j.state === "waiting",
      "check-observation",
    );
    const latest = observations.get(j.id);
    if (!latest) continue;
    if (latest === "offline") throw new Halt("network-or-gh-auth");
    checkExclusive(s.jobs, j);
    const at = timestamp();
    observe(j, latest, at);
    j.host.lastObservationAt = at;
    j.host.lastObservation = latest;
    if (latest === "unknown") {
      j.host.issue = "check-original";
      j.host.needsReview = true;
    }
    if (latest === "failure" || latest === "unknown") {
      for (const { goal } of targets(j))
        await recordObservationIssue(s, j, goal, latest, at);
    }
    if (j.state === "waiting") continue;
    delete j.host.issue;
    const result = (j.host.result = {
      event: j.id,
      verdict: latest,
      observedAt: at,
      observationOnly: true,
      grant: ctx.grant,
      uncovered: "acceptance-merge-and-install-permission",
    });
    completed.push(result);
  }
  return {
    reason: completed.length ? "observed" : "no-ready-work",
    observations: completed,
  };
}

async function plan(ctx, s, { observations, snapshot, receipt, generation }) {
  const h = gate(ctx, s);
  need(generation === h.generation, "state-changed");
  if (h.retryAfter && Date.now() < Date.parse(h.retryAfter))
    return { reason: "backoff" };
  if (needsReview(h)) return { reason: "review-environment" };
  // A successful retry only restores observation. Dispatch still requires
  // a fresh normal decision against the current candidate and grant.
  if (h.checkFailures > 0) return { reason: "network-restored" };
  if (readOnly(ctx)) return recordObservations(ctx, s, observations);
  if (snapshot) {
    const j = mine(s).find((row) => row.id === snapshot.id);
    // No ownership transfer. Recheck the exact claim after unlocked I/O,
    // and never promote a late receipt once the attempt has been frozen.
    if (isDeepStrictEqual(j, snapshot) && interrupted(ctx, j)) {
      const latest = observations.get(j.id);
      const matches =
        j.input.kind === "device"
          ? j.result === "available" && latest === "pending"
          : latest === j.result &&
            !["offline", "unknown", "pending", "stale"].includes(latest);
      if (receipt && matches) {
        j.host.result = receipt;
        transition(j, "done", ctx.owner, timestamp(), j.claim);
      } else await freeze(s, j, "check-original");
    }
  }
  if (busy(s)) return { reason: "in-flight" };
  const candidates = [];
  for (const j of mine(s).filter(active)) {
    if (held(j)) continue;
    const job = dataFor(ctx, j);
    const latest = observations.get(j.id);
    if (!latest) continue;
    if (["unknown", "offline"].includes(latest)) {
      j.host.issue = latest;
      continue;
    }
    delete j.host.issue;
    if (latest === "stale") {
      j.state = "superseded";
      j.closedAt = timestamp();
      j.host.issue = "candidate-changed";
      continue;
    }
    if (j.input.kind !== "device") {
      if (j.state === "ready" && latest !== j.result) j.state = "waiting";
      observe(j, latest, timestamp());
    }
    if (j.state !== "ready") continue;
    if (s.jobs.some((other) => conflicts(ctx, other, job))) {
      j.host.issue = "owner-review";
      continue;
    }
    if (j.host.retryAfter && timestamp() < j.host.retryAfter) continue;
    if (j.host.history.length >= 3) {
      j.host.issue = "attempt-limit";
      continue;
    }
    candidates.push({ job, j });
  }
  if (!candidates.length) return { reason: "no-ready-work" };
  if (budgetReached(ctx, s)) return { reason: "budget" };
  const { j } = candidates.sort((a, b) =>
    (a.j.input.due ?? "~").localeCompare(b.j.input.due ?? "~"),
  )[0];
  checkExclusive(s.jobs, j);
  return { id: j.id, reason: "ready" };
}

// The original snapshot has already passed the private path checks. GETs
// and GraphQL pagination are synchronous. Read the atomic cursor again at
// each boundary, without ever acquiring the writer lock across the network.
function observationGate(ctx, original, selected, charged) {
  const file = join(ctx.root, "output/private/task-followup/cursor.json");
  return (limit) => {
    try {
      const st = lstatSync(file);
      need(
        st.isFile() &&
          st.uid === process.getuid() &&
          st.nlink === 1 &&
          !(st.mode & 0o077) &&
          realpathSync(file) === file,
        "state-changed",
      );
      const s = JSON.parse(readFileSync(file, "utf8"));
      const h = gate(ctx, s);
      need(
        s.schema === 3 &&
          h.generation === original.generation &&
          h.enabledAt === original.enabledAt &&
          h.version === ctx.version &&
          h.grant === ctx.grant &&
          !needsReview(h) &&
          h.checkFailures === original.checkFailures &&
          h.retryAfter === original.retryAfter,
        "state-changed",
      );
      const current = mine(s).find((j) => j.id === selected.id);
      need(isDeepStrictEqual(current, selected), "state-changed");
      if (selected.state === "claimed")
        need(interrupted(ctx, current), "state-changed");
      else {
        need(!busy(s), "state-changed");
        need(budgetLeft(ctx, s) > charged, "budget");
      }
      const remaining = Date.parse(ctx.until) - Date.now();
      need(remaining > 0, "expired");
      return Math.min(limit, remaining);
    } catch (error) {
      if (error instanceof Halt) throw error;
      throw new Halt("state-changed");
    }
  };
}

async function observations(ctx) {
  const { jobs, snapshot, host } = await on(ctx, "inspect", (s) => {
    const host = gate(ctx, s);
    const claimed = mine(s).filter((j) => j.state === "claimed");
    const [snapshot] = claimed;
    if (
      claimed.length > 1 ||
      (snapshot && !interrupted(ctx, snapshot)) ||
      needsReview(host) ||
      timestamp() < host.retryAfter
    )
      return { jobs: [], host };
    let jobs = mine(s).filter(
      (j) =>
        j === snapshot ||
        (!j.host.needsReview && ["waiting", "ready"].includes(j.state)),
    );
    // Never query a second independent event on the last allowance. An
    // interrupted worker's original receipt already has its own claim.
    if (readOnly(ctx) && jobs.length > budgetLeft(ctx, s)) {
      // Pending observations do not consume a result. Rotate across wakes
      // so a long wait cannot indefinitely hide another ready event.
      const offset = host.checks % jobs.length;
      jobs = [...jobs.slice(offset), ...jobs.slice(0, offset)].slice(
        0,
        budgetLeft(ctx, s),
      );
    } else if (snapshot && (budgetReached(ctx, s) || ctx.mode === "main"))
      jobs = [snapshot];
    for (const j of jobs) dataFor(ctx, j);
    return { jobs, snapshot, host };
  });
  const now = timestamp();
  const due = jobs.filter(
    (j) => j.input.kind !== "deadline" || j.input.due <= now,
  );
  const first = due[0];
  const guard = first && observationGate(ctx, host, first, 0);
  const observations = new Map();
  let charged = 0;
  if (first) {
    let boundary = guard;
    try {
      const remote = readOnly(ctx)
        ? observeRemote(guard)
        : sourceCheck(ctx, [], guard);
      for (const j of due) {
        const job = dataFor(ctx, j);
        boundary = observationGate(ctx, host, j, charged);
        const source =
          remote && job.action !== "observe"
            ? candidateState(ctx, job, remote)
            : "current";
        const latest =
          source === "current"
            ? checkEvent(job.input, remote, now, boundary)
            : source;
        observations.set(j.id, latest);
        if (job.action === "observe") charged++;
      }
      if (ctx.mode === "main") boundary(10000);
    } catch (error) {
      // A timed-out request may have used the last of the grant. In that
      // case leave the previous generation intact, including its diagnostics.
      if (
        ctx.mode === "main" &&
        !(
          error instanceof Halt &&
          [
            "expired",
            "paused",
            "not-enabled",
            "grant-changed",
            "state-changed",
            "budget",
          ].includes(error.message)
        )
      )
        boundary(10000);
      throw error;
    }
  }
  return {
    observations,
    generation: host.generation,
    snapshot,
    receipt: snapshot && (await verified(ctx, snapshot, true)),
  };
}

export async function tick(ctx, dry) {
  let obs;
  try {
    const blocked = await on(ctx, "inspect", (s) => {
      const h = gate(ctx, s);
      if (needsReview(h)) return "review-environment";
      if (h.retryAfter && timestamp() < h.retryAfter) return "backoff";
      const probe = h.checkFailures > 0;
      if (
        (probe ||
          (!busy(s) &&
            mine(s).some((j) => ["waiting", "ready"].includes(j.state)))) &&
        budgetReached(ctx, s)
      )
        return "budget";
      return null;
    });
    if (blocked) return { reason: blocked };
    environment(ctx);
    obs = await observations(ctx);
  } catch (e) {
    const reason = e instanceof Halt ? e.message : "preflight-failed";
    if (
      !dry &&
      ![
        "not-enabled",
        "paused",
        "grant-changed",
        "expired",
        "state-changed",
        "budget",
      ].includes(reason)
    )
      await on(ctx, "write", (s) => {
        const h = bound(ctx, s);
        if (h.paused) return;
        h.diagnostic = reason;
        h.checkFailures = Math.min((h.checkFailures ?? 0) + 1, 3);
        const retry = new Date(
          Date.now() + ctx.interval * 1000 * 2 ** h.checkFailures,
        ).toISOString();
        if (needsReview(h)) delete h.retryAfter;
        else h.retryAfter = retry;
        h.nextCheck =
          h.retryAfter && retry < ctx.until && !budgetReached(ctx, s)
            ? retry
            : null;
      });
    return { reason };
  }
  const decide = async (s) => {
    const result = await plan(ctx, s, obs);
    if (dry) return result;
    const h = s.host;
    h.checks++;
    if (!["backoff", "review-environment"].includes(result.reason)) {
      h.checkFailures = 0;
      delete h.retryAfter;
      delete h.diagnostic;
      h.lastCheck = timestamp();
      h.nextCheck =
        mine(s).some(runnable) && !budgetReached(ctx, s)
          ? new Date(
              Math.min(Date.parse(ctx.until), Date.now() + ctx.interval * 1000),
            ).toISOString()
          : null;
      if (result.reason === "budget") h.diagnostic = "budget";
    }
    if (!result.id) return result;
    const j = mine(s).find((j) => j.id === result.id),
      at = timestamp();
    const claim = transition(j, "claim", ctx.owner, at);
    need(
      j.state === "claimed" && claim && claim === j.claim,
      "claim-unconfirmed",
    );
    const a = {
      id: randomUUID(),
      claimedAt: at,
      revision: j.revision,
      version: ctx.version,
      grant: ctx.grant,
      supervisor: process.pid,
      deadline: new Date(Date.now() + ctx.maxSeconds * 1000).toISOString(),
    };
    j.host.history.push(a);
    return { ...result, attemptId: a.id };
  };
  // Only the pre-claim decision may wait for a competing writer. Check
  // ownership on every collision, then re-plan under lock. Worker launch,
  // completion and recovery are outside this retry boundary.
  const beforeRetry = async () => {
    await on(ctx, "inspect", (s) => {
      need(gate(ctx, s).generation === obs.generation, "state-changed");
      if (busy(s)) throw new WriterBusy();
    });
    environment(ctx);
  };
  const decision = await on(
    ctx,
    dry ? "inspect" : "write",
    decide,
    beforeRetry,
  );
  if (dry || !decision.id) return decision;
  return startWorker(ctx, decision);
}

// A separate process must reread the durable intent. A dispatch id is not a
// claim credential. Credentials never appear in argv, status or child output.
export async function execute(ctx, { id, attemptId }) {
  environment(ctx);
  const job = await on(ctx, "inspect", (s) => {
    gate(ctx, s);
    return dataFor(ctx, current(s, id, attemptId));
  });
  need(job.action !== "observe", "observation-only");
  const remote = sourceCheck(ctx, [job]);
  const latest = checkEvent(job.input, remote, timestamp());
  inspectInputs(ctx, job);
  const folder = home + "/" + attemptId;
  await checkPrivatePath(ctx.root, folder, { directory: true, create: true });
  const dir = join(ctx.root, folder);
  // Recheck after all potentially slow observations, immediately before work.
  environment(ctx);
  let { startedAt, deadline } = await on(ctx, "write", (s) => {
    gate(ctx, s);
    const j = current(s, id, attemptId),
      a = attempt(j);
    need(
      !a.pid &&
        !a.startedAt &&
        a.supervisor === process.ppid &&
        Date.parse(a.deadline) > Date.now(),
      "worker-changed",
    );
    need(
      j.input.kind === "device"
        ? j.result === "available"
        : latest === j.result,
      "source-changed",
    );
    if (!ctx.model) a.startedAt = timestamp();
    a.pid = process.pid;
    return { startedAt: a.startedAt, deadline: a.deadline };
  });
  const beforeModel = async () => {
    if (isProposal(job)) {
      environment(ctx);
      sourceCheck(ctx, [job]);
      await checkModel(ctx, dir);
      environment(ctx);
      sourceCheck(ctx, [job]);
      inspectInputs(ctx, job);
    }
    return on(ctx, "write", (s) => {
      checkPrior(s, ctx, job);
      gate(ctx, s);
      const a = attempt(current(s, id, attemptId));
      need(
        !a.modelIntent && a.pid === process.pid && a.deadline > timestamp(),
        "model-gate",
      );
      a.modelIntent = true;
      startedAt = a.startedAt = timestamp();
    });
  };
  const answer = await perform(ctx, job, dir, beforeModel, deadline);
  const receipt = {
    id,
    attemptId,
    operation: operation(job),
    head: job.input.head,
    startedAt,
    finishedAt: timestamp(),
    answer,
  };
  save(join(dir, "receipt.json"), receipt);
  return { returned: true };
}

async function artifact(ctx, j, timely) {
  const a = attempt(j),
    job = ctx.jobs.find((task) => operation(task) === j.host.op);
  assert.equal(specification(job), j.host.spec);
  const relative = home + "/" + a.id + "/receipt.json";
  await checkPrivatePath(ctx.root, relative);
  const path = join(ctx.root, relative),
    bytes = artifactBytes(path),
    r = JSON.parse(bytes);
  exact(r, "id attemptId operation head startedAt finishedAt answer");
  if (timely) {
    // Only an ordered set of the worker's canonical UTC instants can
    // close an interrupted claim without an explicit recovery decision.
    const times = [a.claimedAt, a.startedAt, r.finishedAt, a.deadline];
    for (const time of times) assert.equal(new Date(time).toISOString(), time);
    assert.ok(
      a.pid && a.claimedAt <= a.startedAt && r.finishedAt <= a.deadline,
    );
  }
  assert.ok(
    a.startedAt &&
      r.startedAt === a.startedAt &&
      r.finishedAt >= a.startedAt &&
      r.finishedAt <= timestamp(),
  );
  assert.equal(r.attemptId, a.id);
  assert.equal(r.operation, j.host.op);
  assert.equal(r.head, j.input.head);
  assert.equal(r.id, j.id);
  const verdict = verify(ctx, job, r.answer);
  return {
    verdict,
    evidence: relative,
    receiptSha256: hash(bytes),
    verifiedAt: timestamp(),
    uncovered:
      job.action === "agenda"
        ? "product-and-desktop"
        : "behavior-installation-and-approval",
    next: isProposal(job)
      ? "review-before-use"
      : job.action === "agenda"
        ? "independent-review"
        : "review-source-delta",
  };
}
async function verified(ctx, j, timely = false) {
  try {
    return await artifact(ctx, j, timely);
  } catch {
    return null;
  }
}

async function startWorker(ctx, { id, attemptId }) {
  const child = spawn(
    process.execPath,
    [join(ctx.cwd, "scripts/task-host.mjs"), "work", "--config", ctx.config],
    {
      cwd: ctx.cwd,
      stdio: ["pipe", "ignore", "ignore"],
    },
  );
  const exit = await new Promise((resolve) => {
    child.once("error", () => resolve({ code: null, spawnFailed: !child.pid }));
    child.once("close", (code) => resolve({ code }));
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ id, attemptId }));
  });
  const snapshot = await on(ctx, "inspect", (s) => current(s, id, attemptId));
  const result = exit.code === 0 ? await verified(ctx, snapshot) : null;
  return on(ctx, "write", async (s) => {
    const h = bound(ctx, s),
      j = current(s, id, attemptId),
      a = attempt(j);
    need(
      j.claim === snapshot.claim && j.revision === snapshot.revision,
      "stale-write",
    );
    a.exit = exit.code;
    a.exitAt = timestamp();
    if (exit.spawnFailed && !a.startedAt) {
      // Only a proved failure to spawn may be retried without a new review.
      delete j.claim;
      j.state = "ready";
      j.host.issue = "spawn-failed";
      j.host.retryAfter = new Date(
        Date.now() + ctx.interval * 1000 * 2 ** j.host.history.length,
      ).toISOString();
    } else if (!result || a.exitAt > a.deadline) {
      await freeze(s, j, a.exitAt > a.deadline ? "overrun" : "check-original");
    } else {
      // Writing the original task and closing its event are one atomic rename.
      j.host.result = result;
      transition(j, "done", ctx.owner, timestamp(), snapshot.claim);
      if (!mine(s).some(active) || budgetReached(ctx, s)) h.nextCheck = null;
    }
    return {
      id,
      attemptId,
      state: j.state,
      result: j.host.result?.verdict,
      reason: j.host.issue,
    };
  });
}

export async function reconcile(ctx, data) {
  const { id, revision, owner, outcome, attemptId } = data;
  const snapshot = await on(ctx, "inspect", (s) => {
    const h = bound(ctx, s);
    need(h.paused && owner === h.owner, "pause-and-check-owner");
    const j = mine(s).find((x) => x.id === id);
    need(
      j && held(j) && attempt(j).id === attemptId && j.revision === revision,
      "stale-recovery",
    );
    return j;
  });
  const a = attempt(snapshot);
  const job = dataFor(ctx, snapshot);
  need(
    ["unknown", "completed", "not-started", "revoked", "changed"].includes(
      outcome,
    ),
    "check-outcome",
  );
  // Never infer execution from the age of a lease. A surviving PID (including
  // PID reuse) blocks recovery even if an observer believes the job is over.
  need(stopped(a), "worker-may-be-live");
  const result = await verified(ctx, snapshot);
  let proof;
  if (outcome === "completed") {
    need(
      result && data.receiptSha256 === result.receiptSha256,
      "receipt-required",
    );
    proof = result.receiptSha256;
  } else if (outcome === "not-started") {
    environment(ctx);
    need(
      !a.startedAt &&
        !a.modelIntent &&
        !existsSync(join(ctx.root, home, a.id, "receipt.json")) &&
        data.authorized === true,
      "cannot-prove-no-start",
    );
    // The original owner supplies an independent, private, per-attempt review.
    const path = join(ctx.root, home, "review-" + a.id + ".json");
    const bytes = artifactBytes(path);
    const review = JSON.parse(bytes);
    assert.deepEqual(review, {
      id,
      revision,
      owner,
      attemptId,
      outcome,
      authorized: true,
      head: job.input.head,
    });
    proof = hash(bytes);
    need(proof === data.receiptSha256, "review-required");
  }
  const latest =
    ["ci", "review"].includes(job.input.kind) && proof
      ? checkEvent(job.input, sourceCheck(ctx, [job]), timestamp())
      : snapshot.result;
  return on(ctx, "write", async (s) => {
    const h = bound(ctx, s),
      j = mine(s).find((x) => x.id === id);
    need(
      h.paused &&
        held(j) &&
        j.revision === revision &&
        attempt(j).id === attemptId,
      "stale-recovery",
    );
    if (outcome === "not-started")
      need(
        timestamp() < ctx.until &&
          !attempt(j).startedAt &&
          !attempt(j).modelIntent,
        "no-permission",
      );
    recover(
      j,
      { ...data, input: j.input, receiptSha256: proof },
      timestamp(),
      latest,
    );
    if (j.state === "done") j.host.result = result;
    if (j.state === "claimed") {
      // recover() verifies the review and invalidates the previous credential.
      // Only a subsequent unpaused tick can start the replacement worker.
      j.state = "ready";
      delete j.claim;
    }
    if (j.state !== "unverified") delete j.host.issue;
    if (outcome === "unknown") {
      const { measurements } = await capture(s, {
        taskId: j.input.goal,
        runId: a.id,
        issue: { kind: "recovery" },
      });
      remember(j, measurements);
    }
    return {
      id,
      state: j.state,
      revision: j.revision,
      measurements: j.host.measurements,
    };
  });
}

// A foreground retry request is a decision point, not another scheduler.
// Match the exact existing operation, then look at its original artifact.
// A required new run always needs its own approved intent.
export async function recheck(ctx, { id, owner, operation: op }) {
  const snapshot = await on(ctx, "inspect", (s) => {
    gate(ctx, s);
    const j = mine(s).find((x) => x.id === id);
    need(
      j?.owner === owner && owner === ctx.owner && j.host.op === op,
      "check-owner-or-intent",
    );
    return j;
  });
  if (!held(snapshot) && snapshot.state !== "done")
    return { reason: "use-tick" };
  const task = dataFor(ctx, snapshot);
  environment(ctx);
  if (task.action === "observe") {
    need(readOnly(ctx) && snapshot.state === "done", "check-observation");
    return {
      reason: "read-original",
      result: verifyObservation(snapshot, task),
    };
  }
  const remote = sourceCheck(ctx, [task]);
  if (["ci", "review"].includes(task.input.kind)) {
    need(
      checkEvent(task.input, remote, timestamp()) === snapshot.result,
      "source-changed",
    );
  }
  const prior =
    snapshot.state === "done" ? await verified(ctx, snapshot) : null;
  return on(ctx, "write", async (s) => {
    gate(ctx, s);
    const j = mine(s).find((x) => x.id === id);
    need(
      j?.state === snapshot.state && j?.revision === snapshot.revision,
      "state-changed",
    );
    if (j.state === "claimed") return { reason: "in-flight" };
    const reusable =
      !!prior && prior.receiptSha256 === j.host.result?.receiptSha256;
    const record = {
      taskId: j.input.goal,
      runId: (reusable ? "retry-" : "proof-") + attempt(j).id,
      ...(reusable
        ? { decision: "reuse", cause: "already-verified" }
        : { issue: { kind: "recovery", cause: "check-original" } }),
    };
    const { notices, measurements } = await capture(s, record);
    remember(j, measurements);
    return {
      reason: reusable ? "read-original" : "owner-review",
      notices,
      measurements,
      result: reusable ? j.host.result : undefined,
    };
  });
}

// Archive only the stopped grant. A later approved release can use the same
// common directory without replacing task history or reviving the old grant.
export async function retire(ctx) {
  if (ctx.host === "launchd") {
    const service = launch(ctx);
    need(
      service.loaded === false && service.installed === false,
      "unload-first",
    );
  }
  return on(ctx, "write", (s) => {
    unchanged(ctx);
    const h = s.host;
    need(!h?.active && !h?.changing && !mine(s).some(active), "disable-first");
    const archive = join(ctx.root, home, "grant-" + ctx.fingerprint + ".json");
    need(!existsSync(archive), "already-retired");
    renameSync(ctx.config, archive);
    const eligible = [];
    for (const j of mine(s))
      if (
        j.host.withdrawn === ctx.fingerprint &&
        j.state === "cancelled" &&
        transferableObservation(j)
      ) {
        j.host.retired = ctx.fingerprint;
        eligible.push({
          id: j.id,
          input: j.input,
          owner: j.owner,
          operation: j.host.op,
        });
      }
    return { retired: ctx.fingerprint, eligible };
  });
}
