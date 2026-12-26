import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { constants, existsSync } from "node:fs";
import { open, readFile, rename, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { reservations } from "./task-host-scope.mjs";
import { withWriteLock } from "./task-write-lock.mjs";
import { checkPrivatePath } from "./private-evidence.mjs";
import {
  commonDir,
  readRemote,
  intake,
  sameRepository,
} from "./task-intake.mjs";
import {
  register,
  observe,
  check,
  transition,
  checkExclusive,
  recover,
  targets,
  pending,
  visibleResult,
  identity,
  networkEvent,
  observationOnly,
  runEvent,
} from "./task-events.mjs";

const dir = "output/private/task-followup";
const file = dir + "/cursor.json";
const fresh = () => ({
  schema: 2,
  jobs: [],
  seen: [],
  summaries: [],
  enabled: true,
});
const code = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/;
const decisions = { switch: "wait", help: "manual", reuse: "retest" };
function issueKind(record) {
  const kind =
    record.issue?.kind ??
    (Object.hasOwn(decisions, record.decision)
      ? decisions[record.decision]
      : undefined);
  if (record.decision === "expected" && Object.values(decisions).includes(kind))
    return;
  if (
    kind === "wait" &&
    ["scheduled", "approval"].includes(record.harnessEvaluation?.workflow?.wait)
  )
    return;
  // The host's reserved cause denotes successful reuse, including on old cursors.
  if (
    kind === "retest" &&
    (record.issue?.cause ?? record.cause) === "already-verified"
  )
    return "retry-blocked";
  return kind;
}
const taskOf = (row) => row.harnessEvaluation?.taskId ?? row.taskId;
const runOf = (row) => row.harnessEvaluation?.runId ?? row.runId;

// Surface unresolved reports independently of the one-shot notice keys. A
// crash after producing a notice neither assigns its owner nor proves a fix.
function issueSummary(row) {
  return {
    taskId: taskOf(row),
    runId: runOf(row),
    kind: row.issue.kind,
    ...(issueKind(row) === "retry-blocked" && { blocked: true }),
    cause: row.issue.cause,
    read: !!row.readAt,
    owner: row.owner,
    handledBy: row.issue.handledBy,
    occurredAt:
      row.issue.occurredAt ?? row.harnessEvaluation?.workflow?.occurredAt,
    handledAt: row.issue.handledAt,
    previous: row.previous,
    proofSha256: row.proofSha256,
    status: row.issue.handledBy
      ? "recorded"
      : row.owner
        ? "assigned"
        : "reported",
  };
}
async function processReport(state, view, now) {
  try {
    const { processSummary } = await import("./harness-signals.mjs");
    const aliases = new Map();
    for (const { input, id } of state.jobs) {
      if (!runEvent(input)) continue;
      assert.equal(identity(input), id);
      // Associate automatic reports and delivery observations without
      // rewriting cursor keys, handling receipts or ownership.
      const run = "delivery-" + input.run + "-" + input.attempt;
      for (const key of [id, id + "-failure", id + "-unknown"])
        aliases.set(key, run);
    }
    const tasks = new Set(view.foreground.map(({ goal }) => goal));
    const waiting = new Set();
    for (const job of view.pending) {
      for (const { goal } of job.targets ?? [job.input]) tasks.add(goal);
      if (job.state === "waiting") waiting.add(aliases.get(job.id) ?? job.id);
    }
    return {
      activeTasks: tasks.size,
      waitingJobs: waiting.size,
      ...processSummary(state.summaries, Date.parse(now), aliases),
    };
  } catch {
    // The independent issue and pending lists must remain available.
    return null;
  }
}

function status(state) {
  const issues = state.summaries.filter((row) => row.issue).map(issueSummary);
  const foreground = (state.foreground ?? [])
    .filter((row) => ["claimed", "unknown"].includes(row.status))
    .map(({ id, goal, owner, head, kind, platform, revision, status }) => ({
      id,
      goal,
      owner,
      head,
      kind,
      platform,
      revision,
      status,
    }));
  const observations = state.jobs
    .filter((j) => observationOnly(j.input) && j.observedAt)
    .map(({ id, input, owner, result, observedAt, state, references }) => ({
      id,
      input,
      owner,
      result,
      observedAt,
      state,
      references,
      observationOnly: true,
    }));
  const view = { issues, foreground, observations };
  if (
    state.coordination?.version === 1 &&
    Array.isArray(state.coordination.tasks)
  ) {
    view.coordination = state.coordination.tasks
      .filter((t) => !["done", "cancelled"].includes(t.phase))
      .map(({ goal, pr, phase, rev }) => ({ goal, pr, phase, rev }));
  }
  if (state.host?.active !== true) return view;
  const { paused, version, lastCheck } = state.host;
  return {
    ...view,
    host: { paused, version, lastCheck },
  };
}

// Bind the original report to a private, independently reviewed comparison.
// Checking its bytes and fields cannot replace inspection of the actual work.
async function proofBytes(root, prefix, proofSha256) {
  assert.match(proofSha256, /^[a-f0-9]{64}$/);
  const relative = dir + "/" + prefix + "-" + proofSha256 + ".json";
  await checkPrivatePath(root, relative);
  const handle = await open(
    join(root, relative),
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  let bytes;
  try {
    const st = await handle.stat();
    assert.ok(st.isFile() && st.nlink === 1 && st.size > 0 && st.size <= 16384);
    bytes = Buffer.alloc(st.size);
    assert.equal((await handle.read(bytes)).bytesRead, st.size);
    assert.equal((await handle.stat()).size, st.size);
  } finally {
    await handle.close();
  }
  assert.equal(createHash("sha256").update(bytes).digest("hex"), proofSha256);
  return bytes;
}

// Only an explicit, private observation can support transfer after a crash.
// The proof format and hash pin the review. Inspect its primary evidence too.
export async function stoppedReview(root, sha) {
  return JSON.parse((await proofBytes(root, "stopped", sha)).toString("utf8"));
}

async function verifyProof(
  root,
  { taskId, runId, kind, cause, handledBy, owner, proofSha256 },
) {
  const bytes = await proofBytes(root, "fix", proofSha256);
  const proof = JSON.parse(bytes.toString("utf8"));
  const { reviewer } = proof;
  assert.match(reviewer, code);
  assert.doesNotMatch(reviewer, /^(unknown|none)$/i);
  assert.notEqual(reviewer.toLowerCase(), owner.toLowerCase());
  if (kind === "external") {
    const { recoverySha256, restoredAt } = proof;
    assert.deepEqual(proof, {
      taskId,
      runId,
      kind,
      cause,
      handledBy,
      owner,
      reviewer,
      recoverySha256,
      restoredAt,
    });
    assert.equal(new Date(restoredAt).toISOString(), restoredAt);
    assert.ok(Date.parse(restoredAt) <= Date.now());
    // The original private response remains separate. Its meaning, source
    // and time must be confirmed by the named independent reviewer.
    await proofBytes(root, "recovery", recoverySha256);
    return;
  }
  const { candidate, regression, control } = proof;
  const reference = { ...proof };
  for (const key of ["candidate", "reviewer", "regression", "control"])
    delete reference[key];
  assert.deepEqual(reference, { taskId, runId, kind, cause, handledBy, owner });
  assert.match(candidate, /^(?!0{40}$)[a-f0-9]{40}$/);
  assert.notEqual(regression.id, control.id);
  for (const test of [regression, control]) {
    assert.deepEqual(Object.keys(test).sort(), [
      "after",
      "before",
      "expected",
      "id",
    ]);
    for (const value of [reviewer, ...Object.values(test)]) {
      assert.match(value, code);
      assert.doesNotMatch(value, /^(unknown|none)$/i);
    }
    assert.equal(test.after, test.expected);
    assert.equal(test.before === test.expected, test === control);
  }
}

async function reviewStatus(root, report) {
  for (const issue of report.issues ?? []) {
    if (!issue.proofSha256 || issue.status !== "recorded") continue;
    try {
      await verifyProof(root, issue);
      issue.status = "verified";
    } catch {
      // Lost or changed evidence reopens the original item on every entry.
      issue.proofUnavailable = true;
    }
  }
  return report;
}

async function acknowledge(
  root,
  state,
  { taskId, runId, kind, cause, owner, proofSha256 },
  now,
) {
  assert.match(taskId, code);
  assert.match(runId, code);
  const matches = state.summaries.filter(
    (row) =>
      runOf(row) === runId &&
      taskOf(row) === taskId &&
      row.issue &&
      (!kind || row.issue.kind === kind) &&
      (!cause || row.issue.cause === cause),
  );
  assert.equal(matches.length, 1);
  const [row] = matches;
  row.readAt ??= now;
  if (proofSha256 !== undefined) {
    assert.ok(owner && row.owner === owner && row.issue.handledBy);
    if (row.proofSha256 && row.proofSha256 !== proofSha256) {
      const previous = issueSummary(row);
      await reviewStatus(root, { issues: [previous] });
      assert.ok(previous.proofUnavailable);
      (row.previousProofs ??= []).push(row.proofSha256);
      delete row.reviewedAt;
    }
    await verifyProof(root, { ...issueSummary(row), proofSha256 });
    row.proofSha256 = proofSha256;
    row.reviewedAt ??= now;
    return;
  }
  if (owner !== undefined) {
    assert.match(owner, code);
    assert.doesNotMatch(owner, /^(unknown|none)$/i);
    if (row.issue.cause && !/^(unknown|none)$/i.test(row.issue.cause)) {
      for (const other of state.summaries)
        if (
          other.issue?.cause === row.issue.cause &&
          other.owner &&
          !other.issue.handledBy
        )
          assert.equal(other.owner, owner);
    }
    if (row.owner) assert.equal(row.owner, owner);
    else {
      row.owner = owner;
      row.assignedAt = now;
    }
  }
}

// A private cursor is opt-in per repository, outside each checkout. There is no
// hook, timer or network request during ordinary offline reads.
export async function transaction(root, mode, work, beforeRetry) {
  if (mode === "init")
    await checkPrivatePath(root, dir, { directory: true, create: true });
  if (!existsSync(join(root, dir))) {
    assert.ok(["inspect", "auto"].includes(mode));
    return work(fresh(), false);
  }
  const write = mode !== "inspect";
  const run = async () => {
    let prior = "";
    if (mode !== "init") {
      await checkPrivatePath(root, file);
      prior = await readFile(join(root, file), "utf8");
    }
    const state = mode === "init" ? fresh() : JSON.parse(prior);
    assert.ok([1, 2, 3].includes(state.schema));
    // First explicit write adopts the existing cursor under the same lock.
    // Old clients reject schema 2 instead of ignoring frozen claims.
    // Only the host can opt into schema 3. Never downgrade a protected cursor.
    if (mode === "write" && state.schema === 1) state.schema = 2;
    const result = await work(state, true);
    const contents = JSON.stringify(state);
    if (write && prior !== contents) {
      const next = dir + "/" + randomUUID();
      await writeFile(join(root, next), contents, {
        mode: 0o600,
        flag: "wx",
        flush: true,
      });
      await checkPrivatePath(root, next);
      await rename(join(root, next), join(root, file));
      assert.ok((await readFile(join(root, file), "utf8")) === contents);
    }
    return result;
  };
  return write ? withWriteLock(root, dir, run, beforeRetry) : run();
}

// Keep only the counters used by the screen. Never copy an entire evidence
// attachment, issue description or arbitrary diagnostic into the cursor.
async function summary(record, now) {
  const out = {};
  if (record.optimization === true) return null;
  for (const k of ["platform", "risk", "model", "taskId", "runId"]) {
    if (record[k] !== undefined) {
      assert.match(record[k], code);
      out[k] = record[k];
    }
  }
  // Only the caller at the decision point knows whether a handoff, request
  // for help or repeat test was avoidable. Scheduled waits, authorizations
  // and required regressions never imply an incident.
  if (record.decision !== undefined)
    assert.ok(
      record.decision === "expected" ||
        Object.hasOwn(decisions, record.decision),
    );
  if (record.issue) assert.match(record.issue.kind, code);
  const issue = record.issue ?? record;
  const kind = issueKind(record);
  if (kind) {
    out.issue = { kind };
    if (issue.cause !== undefined) {
      assert.match(issue.cause, code);
      out.issue.cause = issue.cause;
    }
    for (const field of ["occurredAt", "handledAt"]) {
      const value = issue[field];
      if (value === undefined) continue;
      assert.ok(field !== "handledAt" || issue.handledBy);
      assert.match(value, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/);
      const utc = new Date(value).toISOString();
      assert.equal(utc, value.replace(/(\d\d:\d\d:\d\d)Z$/, "$1.000Z"));
      assert.ok(Date.parse(utc) <= Date.parse(now));
      out.issue[field] = utc;
    }
    if (issue.handledBy !== undefined) {
      for (const id of [out.issue.cause, issue.handledBy]) {
        assert.match(id, code);
        assert.doesNotMatch(id, /^(unknown|none)$/i);
      }
      assert.match(issue.handledBy, /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/);
      out.issue.handledBy = issue.handledBy;
    }
  }
  // A generic expected action may instead be approval or ordinary reuse.
  if (
    record.decision === "expected" &&
    record.issue?.kind === "retest" &&
    record.issue.cause !== "already-verified"
  )
    out.requiredRegression = true;
  if (record.firstUsable !== undefined) {
    assert.equal(typeof record.firstUsable, "boolean");
    out.firstUsable = record.firstUsable;
  }
  if (record.reminders !== undefined) {
    assert.ok(Number.isSafeInteger(record.reminders) && record.reminders >= 0);
    out.reminders = record.reminders;
  }
  if (record.harnessEvaluation) {
    const { readSample } = await import("./harness-evaluation.mjs");
    const sample = readSample(record.harnessEvaluation);
    // A future event would be skipped now and mistaken for a duplicate later.
    if (sample.workflow?.occurredAt)
      assert.ok(Date.parse(sample.workflow.occurredAt) <= Date.parse(now));
    for (const key of ["taskId", "runId"])
      if (out[key] !== undefined) assert.equal(out[key], sample[key]);
    out.harnessEvaluation = Object.fromEntries(
      Object.entries(sample).filter(([key]) =>
        [
          "taskId",
          "runId",
          "observedAt",
          "updatedAt",
          "startedAt",
          "verification",
          "tokens",
          "human",
          "process",
          "workflow",
          "rework",
        ].includes(key),
      ),
    );
  }
  assert.match(taskOf(out), code);
  assert.match(runOf(out), code);
  return out;
}
const knownCause = (issue) =>
  issue?.cause && !/^(unknown|none)$/i.test(issue.cause);

function issueTime(row) {
  const workflow = row.harnessEvaluation?.workflow?.occurredAt;
  const { occurredAt, handledAt } = row.issue ?? {};
  if (workflow && occurredAt)
    assert.equal(Date.parse(occurredAt), Date.parse(workflow));
  const at = occurredAt ?? workflow;
  if (handledAt && at) assert.ok(Date.parse(at) <= Date.parse(handledAt));
  return at;
}

function add(state, row, now) {
  const run = state.summaries.filter((x) => runOf(x) === runOf(row));
  const rows = run.filter((x) => taskOf(x) === taskOf(row));
  const shared = run.some((x) => taskOf(x) !== taskOf(row));
  for (const other of run) {
    for (const field of [
      "observedAt",
      "startedAt",
      "tokens",
      "human",
      "process",
      "workflow",
    ]) {
      const a = other.harnessEvaluation?.[field],
        b = row.harnessEvaluation?.[field];
      if (a !== undefined && b !== undefined) assert.deepEqual(a, b);
    }
  }
  for (const other of rows) {
    for (const field of [
      "platform",
      "risk",
      "model",
      "firstUsable",
      "reminders",
    ])
      if (field in other && field in row)
        assert.deepEqual(other[field], row[field]);
  }
  const [first] = rows;
  let prior = first;
  if (row.issue) {
    const same = rows.filter(
      (x) =>
        x.issue?.kind === row.issue.kind ||
        (row.issue.kind === "retry-blocked" && issueKind(x) === row.issue.kind),
    );
    const matches = same.filter(
      (x) =>
        !knownCause(row.issue) ||
        !knownCause(x.issue) ||
        x.issue.cause === row.issue.cause,
    );
    assert.ok(matches.length <= 1);
    prior = matches[0] ?? rows.find((x) => !x.issue);
    // Preserve the original proof identity of a pre-upgrade blocked retry.
    if (prior?.issue && row.issue.kind === "retry-blocked")
      row.issue.kind = prior.issue.kind;
  } else if (row.harnessEvaluation) {
    prior = rows.find((x) => x.harnessEvaluation) ?? first;
  }
  // A first registration is a conservative bound for subsequent events.
  // Never refresh it on replay or synthesize dates for legacy receipts.
  if (
    row.issue?.handledBy &&
    !prior?.issue?.handledBy &&
    Object.values(decisions).includes(row.issue.kind)
  )
    row.issue.handledAt ??= now;
  if (!prior) {
    issueTime(row);
    state.summaries.push(row);
    return { changed: true, shared, stored: row };
  }
  if (!isDeepStrictEqual(row, prior)) {
    // Enrich a known run without replacing facts or counting it a second time.
    const merge = (left, right) => {
      const result = { ...left };
      for (const [name, value] of Object.entries(right)) {
        if (Object.hasOwn(result, name)) {
          if (name === "issue") {
            const issue = { ...result.issue };
            assert.equal(issue.kind, value.kind);
            if (value.cause && !/^(unknown|none)$/i.test(value.cause)) {
              if (issue.cause && !/^(unknown|none)$/i.test(issue.cause))
                assert.equal(issue.cause, value.cause);
              issue.cause = value.cause;
            }
            if (value.handledBy) {
              if (issue.handledBy)
                assert.equal(issue.handledBy, value.handledBy);
              issue.handledBy = value.handledBy;
            }
            for (const field of ["occurredAt", "handledAt"]) {
              if (value[field] === undefined) continue;
              if (issue[field]) assert.equal(issue[field], value[field]);
              issue[field] = value[field];
            }
            result.issue = issue;
            continue;
          }
          if (name === "updatedAt")
            assert.ok(Date.parse(value) >= Date.parse(result[name]));
          else assert.deepEqual(result[name], value);
        }
        result[name] = value;
      }
      return result;
    };
    const { harnessEvaluation: a, ...old } = prior;
    const { harnessEvaluation: b, ...extra } = row;
    const next = merge(old, extra);
    if (b?.rework && !a?.rework && a)
      assert.ok(
        Date.parse(b.updatedAt) >= Date.parse(b.rework.checkedThrough) &&
          Date.parse(b.updatedAt) > Date.parse(a.updatedAt ?? a.observedAt),
      );
    if (a || b) next.harnessEvaluation = merge(a, b ?? {});
    const at = issueTime(next);
    const newEvidence =
      next.issue &&
      (!prior.issue ||
        next.issue.cause !== prior.issue.cause ||
        (at && !issueTime(prior)));
    // A new incident or its first receipt takes effect at intake. Backdating
    // the receipt would label intervening reports as recurrences.
    if (
      (!prior.issue && next.issue) ||
      (!prior.issue?.handledBy && next.issue?.handledBy)
    ) {
      state.summaries.splice(state.summaries.indexOf(prior), 1);
      state.summaries.push(prior);
    }
    const changed = !isDeepStrictEqual(prior, next);
    Object.assign(prior, next);
    return { changed, shared, stored: newEvidence && prior };
  }
  return { changed: false, shared };
}

function measurement(record, status, reason) {
  const item = { status };
  if (reason) item.reason = reason;
  for (const [name, value] of Object.entries({
    taskId: taskOf(record),
    runId: runOf(record),
    kind: issueKind(record),
    cause: record.issue?.cause ?? record.cause,
  }))
    if (typeof value === "string" && code.test(value)) item[name] = value;
  return item;
}

async function collect(state, record, now) {
  if (!record || record.optimization === true) return {};
  try {
    const row = await summary(record, now);
    const { changed, shared, stored } = add(state, row, now);
    return {
      row,
      changed: changed && stored,
      shared: shared && changed && !!row.harnessEvaluation,
      measurement: measurement(row, changed ? "recorded" : "duplicate"),
    };
  } catch {
    // An incomplete or conflicting measurement must not suppress a safety signal.
    const emergency = {
      issue: {
        kind: record.issue?.kind,
        cause: Object.values(decisions).includes(record.issue?.kind)
          ? undefined
          : record.issue?.cause,
      },
      taskId: record.harnessEvaluation?.taskId ?? record.taskId,
      runId: record.harnessEvaluation?.runId ?? record.runId,
    };
    return {
      emergency,
      measurement: measurement(record, "unrecorded", "invalid-or-conflicting"),
    };
  }
}

export async function advance(
  state,
  {
    phase,
    now,
    remote,
    record,
    batch = [],
    version,
    live = false,
    request,
    finishTask,
    observed,
    skipReason,
  },
) {
  if (remote)
    state.lastCheck = { main: remote.main, checkedAt: remote.checkedAt };
  const offline = [];
  const incoming = [...batch];
  const sources = new Map();
  for (const job of state.jobs) {
    if (job.host) continue;
    if (
      (job.state !== "waiting" &&
        !(job.state === "ready" && networkEvent(job.input))) ||
      (!live && job.input.kind !== "deadline")
    )
      continue;
    const result =
      observed && networkEvent(job.input)
        ? observed(job)
        : check(job.input, remote, now, request);
    if (result === null) continue;
    if (result === "offline") offline.push(job.id);
    if (
      job.state === "ready" &&
      result !== job.result &&
      result !== "offline"
    ) {
      job.state = "waiting";
      delete job.observedAt;
      delete job.result;
    }
    observe(job, result, now);
    if (result === "failure" || result === "unknown") {
      for (const { goal } of targets(job)) {
        sources.set(incoming.length, job);
        incoming.push({
          taskId: goal,
          runId: job.id + "-" + result,
          issue: { kind: result === "failure" ? "engineering" : "unknown" },
        });
      }
    }
  }
  const evaluated = await screen(state, {
    now,
    record,
    batch: incoming,
    skipReason,
    phase,
    version,
    finishTask,
  });
  for (const [index, job] of sources) {
    const row = evaluated.measurements[index];
    if (row?.status !== "unrecorded" || skipReason) continue;
    const previous = (job.measurements ??= []);
    if (!previous.some((x) => isDeepStrictEqual(x, row))) previous.push(row);
  }
  return {
    pending: pending(state.jobs),
    offline,
    ...(live ? { remoteChecked: !!remote } : {}),
    ...evaluated,
    lastCheck: state.lastCheck,
  };
}

// The host already holds the original cursor transaction. It must not
// advance unrelated (in particular, dedicated operator) deadlines.
export async function capture(
  state,
  record,
  now = new Date().toISOString(),
  batch = [],
) {
  return screen(state, { now, record, batch, phase: "event", local: true });
}
async function screen(
  state,
  { now, record, batch, phase, version, finishTask, skipReason, local },
) {
  let notices = [];
  const inputs = [...batch, record].filter(Boolean);
  const measurements = [];
  if (
    !state.enabled ||
    (skipReason && inputs.length) ||
    // Exclude a trial itself, never an unrelated job observed at intake.
    (record?.optimization === true && !batch.length)
  ) {
    for (const item of inputs)
      measurements.push(
        measurement(
          item,
          "unrecorded",
          skipReason ?? (state.enabled ? "excluded" : "paused"),
        ),
      );
  } else {
    try {
      const { signals } = await import("./harness-signals.mjs");
      const incomplete = [],
        changed = new Set();
      let row,
        shared = false;
      for (const item of inputs) {
        const result = await collect(state, item, now);
        if (result.changed) changed.add(result.changed);
        if (result.emergency) incomplete.push(result.emergency);
        if (result.shared) shared = true;
        if (item === record) row = result.row;
        measurements.push(
          result.measurement ?? measurement(item, "unrecorded", "excluded"),
        );
      }
      const records = [...state.summaries, ...incomplete];
      // Only identify the closing task. The merged incident is already in
      // intake order and replaying a stale copy here could reopen it.
      if (phase === "finish" && !record?.optimization)
        records.push({
          taskId: row?.harnessEvaluation?.taskId ?? row?.taskId ?? finishTask,
        });
      const focus = local ? new Set(inputs.map(taskOf)) : undefined;
      notices = signals({
        now,
        records,
        phase,
        version,
        focus,
        changed,
      }).filter((item) => !state.seen.includes(item.key));
      for (const { link } of notices) {
        if (!link) continue;
        const row = [...changed].find(
          (x) =>
            taskOf(x) === link.taskId &&
            runOf(x) === link.runId &&
            x.issue?.kind === link.kind &&
            x.issue.cause === link.cause,
        );
        row.previous = link.previous;
      }
      state.seen.push(...notices.map((item) => item.key));
      if (shared)
        notices.push({
          action: "共享运行已分目标保留，逐目标成本分摊不可用。",
        });
      if (incomplete.length)
        notices.push({
          action: "部分指标不可用，保留原观察并核对缺测和冲突。",
        });
    } catch {
      for (const missing of inputs.slice(measurements.length))
        measurements.push(measurement(missing, "unrecorded", "unavailable"));
      notices = [{ action: "优化检查不可用，保留原始摘要，单独排查。" }];
    }
  }
  return { notices, measurements, ...status(state) };
}

// Reuse only the summaries the operator selected for the existing report.
// A broken or disabled screen must never change its output or exit status.
export async function evaluateSelected(records) {
  if (!records.length || !sameRepository()) return [];
  const root = commonDir(process.cwd());
  if (!existsSync(join(root, dir))) return [];
  return transaction(root, "auto", async (state) => {
    const result = await screen(state, {
      phase: "event",
      now: new Date().toISOString(),
      batch: records,
      local: true,
    });
    if (result.measurements.some((item) => item.status === "unrecorded"))
      result.notices.push({
        action: "部分观察未记，保留所选原件，核对状态后只补缺项。",
      });
    return result.notices;
  });
}

// Read remote evidence against a snapshot, never while holding the shared
// cursor lock. A cancellation, recovery or other intervening change wins.
export async function probe(root, remote, cmd, data, registeredId) {
  if (!remote) return () => "offline";
  const jobs = await transaction(root, "inspect", (state) => state.jobs);
  const watch =
    cmd === "watch" ? jobs.find((j) => j.id === registeredId) : null;
  if (cmd === "watch") assert.ok(watch && watch.owner === data.owner);
  const single = cmd === "claim" || cmd === "recover";
  const observations = new Map();
  const until = performance.now() + 12_000;
  for (const job of jobs) {
    if (job.host || !networkEvent(job.input)) continue;
    if (watch && watch !== job) continue;
    if (single && job.id !== data.id) continue;
    if (cmd === "recover") {
      if (
        observationOnly(job.input) ||
        !["completed", "not-started"].includes(data.outcome)
      )
        continue;
    } else if (!["waiting", "ready"].includes(job.state)) continue;
    const left = Math.floor(until - performance.now());
    if (left <= 0) break;
    const result = check(
      job.input,
      remote,
      new Date().toISOString(),
      undefined,
      left,
    );
    observations.set(job.id, { job, result });
  }
  return (job) => {
    if ((single && job.id !== data.id) || (watch && job.id !== watch.id))
      return null;
    const prior = observations.get(job.id);
    return prior && isDeepStrictEqual(prior.job, job)
      ? prior.result
      : "offline";
  };
}

export async function lifecycle(
  phase,
  { live = false, readOnly = false, finishTask, record, batch = [] } = {},
) {
  if (!sameRepository())
    return {
      stale: true,
      measurements: [...batch, record]
        .filter(Boolean)
        .map((item) => measurement(item, "unrecorded", "repository-mismatch")),
      summary: ["入口与所在树未核为同库，未读写游标，未联网。"],
    };
  let remote;
  if (live) {
    try {
      remote = readRemote();
    } catch {
      /* Explicitly labelled offline below. */
    }
  }
  let report;
  try {
    const root = commonDir(process.cwd());
    const observed = live ? await probe(root, remote) : undefined;
    report = await transaction(
      root,
      readOnly ? "inspect" : "auto",
      async (state, enabled) => ({
        ...(await advance(state, {
          phase,
          remote,
          observed,
          now: new Date().toISOString(),
          live,
          finishTask,
          record,
          batch,
          skipReason: readOnly
            ? "read-only"
            : !enabled
              ? "unregistered"
              : undefined,
        })),
        cursor: enabled ? (readOnly ? "只读" : "本机接回") : "未登记，仅预览",
      }),
    );
    await reviewStatus(root, report);
  } catch {
    report = {
      cursor: "接回状态不可读或正在处理，先核原任务，不重试外部操作。",
      measurements: [...batch, record]
        .filter(Boolean)
        .map((item) => measurement(item, "unrecorded", "unavailable")),
    };
  }
  return { ...report, ...intake({ remote, lastCheck: report.lastCheck }) };
}

export async function command(root, cmd, data = {}, live = false) {
  if (["show", "ack", "init", "pause", "resume", "capture"].includes(cmd))
    live = false;
  const registeredAt = new Date().toISOString();
  const watch = (state) => {
    assert.ok(
      !reservations(state)(data.input),
      "Use the designated owner for new work",
    );
    const count = state.jobs.length;
    const job = register(state.jobs, data.input, data.owner, registeredAt);
    assert.ok(!job.host);
    if (state.coordination?.tasks.some((t) => t.watch === job.id))
      assert.ok(!job.references?.length);
    // Only a newly registered client is known to support the hosted schema.
    if (state.jobs.length > count) job.observerCompatible = true;
    return job;
  };
  // Publish registration before the first network read. A crash, a late
  // event or an intervening cancellation can now be reconciled by scan.
  const registeredId =
    cmd === "watch" && live
      ? await transaction(root, "write", (state) => watch(state).id)
      : undefined;
  let remote;
  if (live) {
    try {
      remote = readRemote();
    } catch {
      /* Preserve offline waits. */
    }
  }
  const mode =
    cmd === "init"
      ? "init"
      : cmd === "show"
        ? "inspect"
        : cmd === "capture"
          ? "auto"
          : "write";
  const observed = live
    ? await probe(root, remote, cmd, data, registeredId)
    : undefined;
  const response = await transaction(root, mode, async (state, registered) => {
    if (cmd === "capture" && !registered)
      return {
        measurements: [measurement(data, "unrecorded", "unregistered")],
        notices: [],
      };
    const now = new Date().toISOString();
    let job, claim;
    if (cmd === "watch") {
      job = live ? state.jobs.find((j) => j.id === registeredId) : watch(state);
      assert.ok(
        job &&
          !job.host &&
          job.owner === data.owner &&
          !reservations(state)(data.input),
      );
    } else if (
      ["claim", "done", "cancel", "available", "recover"].includes(cmd)
    ) {
      job = state.jobs.find((j) => j.id === data.id);
      assert.ok(job && job.id === identity(job.input));
      assert.equal(data.owner, job.owner);
      assert.ok(!job.host || cmd === "available");
      const task = state.coordination?.tasks.find((t) => t.watch === job.id);
      if (task) {
        const { localActor } = await import("./task-coordination.mjs");
        const actor = localActor(root);
        assert.ok(task.tree === actor.tree && task.actor === actor.actor);
        if (
          cmd === "claim" ||
          (cmd === "recover" && data.outcome === "not-started")
        )
          assert.equal(task.phase, "wait");
        if (cmd === "cancel") assert.notEqual(task.phase, "handoff");
      }
      if (
        cmd === "claim" ||
        (cmd === "recover" && data.outcome === "not-started")
      )
        checkExclusive(state.jobs, job);
      if (cmd === "recover") {
        let latest = job.result;
        if (
          networkEvent(job.input) &&
          ["completed", "not-started"].includes(data.outcome)
        ) {
          assert.ok(live);
          latest = observed(job);
        }
        claim = recover(job, data, now, latest);
      } else if (cmd === "available") {
        assert.equal(job.input.kind, "device");
        assert.deepEqual(data.input, job.input);
        observe(job, "available", now);
      } else if (cmd === "claim" && networkEvent(job.input)) {
        assert.ok(live && remote);
        const latest = observed(job);
        assert.equal(job.state, "ready");
        if (latest === "stale") {
          job.state = "superseded";
          job.closedAt = now;
        } else {
          assert.equal(latest, job.result);
          claim = transition(job, cmd, data.owner, now);
        }
      } else claim = transition(job, cmd, data.owner, now, data.claim);
    } else if (cmd === "capture") {
      return capture(state, data, now);
    } else if (cmd === "ack") {
      assert.ok(state.enabled);
      await acknowledge(root, state, data, now);
      return status(state);
    } else if (["pause", "resume"].includes(cmd)) {
      state.enabled = cmd === "resume";
      const missed = state.enabled
        ? state.jobs.flatMap((job) => {
            const rows = (job.host ?? job).measurements ?? [];
            return rows.filter(
              (row) =>
                row.status === "unrecorded" &&
                row.reason === "paused" &&
                row.kind,
            );
          })
        : [];
      const restored = await screen(state, {
        phase: "event",
        local: true,
        now,
        batch: missed.map(({ taskId, runId, kind, cause }) => ({
          taskId,
          runId,
          issue: { kind, cause },
        })),
      });
      for (const [index, row] of missed.entries())
        if (restored.measurements[index]?.status !== "unrecorded") {
          delete row.reason;
          row.status = restored.measurements[index].status;
        }
      return {
        ...restored,
        enabled: state.enabled,
        pending: pending(state.jobs),
      };
    } else if (cmd === "show") {
      const view = {
        pending: pending(state.jobs),
        enabled: state.enabled,
        lastCheck: state.lastCheck,
        registered: state.jobs.length,
        ...status(state),
      };
      return {
        ...view,
        process: registered ? await processReport(state, view, now) : null,
      };
    } else assert.ok(["init", "scan", "record", "finish"].includes(cmd));
    const batch = [];
    if (cmd === "recover" && job.state === "unverified")
      batch.push({
        taskId: job.input.goal,
        runId:
          job.id +
          "-recovery-" +
          (job.claimedAt ?? job.registeredAt).replace(/[^a-z0-9]/gi, ""),
        issue: { kind: "recovery" },
      });
    if (cmd === "watch" && job.state === "done" && job.result === "failure")
      batch.push({
        taskId: data.input.goal,
        runId: job.id + "-failure",
        issue: { kind: "engineering" },
      });
    const result = await advance(state, {
      batch,
      phase: cmd === "finish" ? "finish" : cmd === "scan" ? "start" : "event",
      now,
      remote,
      observed,
      live,
      record: ["record", "finish"].includes(cmd) ? data : undefined,
      version: data.version,
    });
    if (batch.length)
      for (const row of result.measurements.slice(0, batch.length)) {
        const previous = (job.measurements ??= []);
        if (
          !previous.some(
            (x) => x.runId === row.runId && x.taskId === row.taskId,
          )
        )
          previous.push(row);
      }
    return {
      ...result,
      enabled: state.enabled,
      id: job?.id,
      state: job?.state,
      ...(job && (runEvent(job.input) || observationOnly(job.input))
        ? {
            targets: targets(job),
            ...(job.state === "done" ? { result: job.result } : {}),
          }
        : {}),
      claim,
    };
  });
  await reviewStatus(root, response);
  if (cmd === "finish" || cmd === "scan")
    return {
      ...response,
      ...intake({ remote, lastCheck: response.lastCheck }),
    };
  return response;
}

// Sleep outside the cursor lock. A wake-up is a hint only. The owning
// executor still scans and claims against the actual source before acting.
export async function waitForChange(
  root,
  { owner, ids, until },
  live,
  pause = sleep,
) {
  assert.match(owner, code);
  assert.ok(Array.isArray(ids) && ids.length > 0 && ids.length <= 8);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Date(until).toISOString(), until);
  const budget = Date.parse(until) - Date.now();
  assert.ok(budget > 0 && budget <= 30 * 60_000);
  const limit = performance.now() + budget;
  const snapshot = () =>
    transaction(root, "inspect", async (state) => {
      // The observation role is stable across a handoff. The old operator
      // must still stop watching at the next bounded read, including when
      // ownership changes during the network request.
      const linked = state.coordination?.tasks.filter(
        (t) => t.watch && ids.includes(t.watch),
      );
      if (linked?.length) {
        const { localActor } = await import("./task-coordination.mjs");
        const ctx = localActor(root);
        if (
          linked.some(
            (t) =>
              t.actor !== ctx.actor ||
              t.tree !== ctx.tree ||
              t.phase !== "wait",
          )
        )
          return null;
      }
      const jobs = ids.map((id) => {
        const job = state.jobs.find((j) => j.id === id);
        assert.ok(job && job.owner === owner && identity(job.input) === id);
        return job;
      });
      return jobs;
    });
  const remaining = (end) =>
    Math.floor(Math.min(limit - performance.now(), end - Date.now()));
  const deadline = Date.parse(until);
  for (;;) {
    const jobs = await snapshot();
    if (!jobs) return { reason: "changed", jobs: [] };
    const next = Math.min(
      deadline,
      ...jobs
        .filter((j) => j.input.kind === "deadline")
        .map((j) => Date.parse(j.input.due)),
    );
    const network = jobs.filter((j) => networkEvent(j.input));
    let uncertain = false;
    if (network.length && jobs.every((j) => j.state === "waiting")) {
      let remote;
      const timeout = remaining(next);
      if (live && timeout > 0) {
        try {
          remote = readRemote(timeout);
        } catch {
          /* Preserve all waits. */
        }
      }
      uncertain = !remote;
      for (const job of network) {
        const left = remaining(next);
        if (!remote || left <= 0) break;
        const result = check(
          job.input,
          remote,
          new Date().toISOString(),
          undefined,
          left,
        );
        if (remaining(next) <= 0) break;
        if (result === "offline" || result === "unknown") uncertain = true;
        observe(job, result, new Date().toISOString());
        if (job.state !== "waiting") break;
      }
    }
    // Re-read even on the last pass. Cancellations and claims during network
    // I/O win over remote hints. Deadlines use the time after the final read.
    const current = await snapshot();
    if (!current) return { reason: "changed", jobs: [] };
    const now = new Date().toISOString();
    const visible = jobs.map((job, i) => {
      const v = current[i].state === "waiting" ? job : current[i];
      if (v.state === "waiting" && v.input.kind === "deadline")
        observe(v, check(v.input, null, now), now);
      return { id: v.id, state: v.state, result: visibleResult(v) };
    });
    if (visible.some((j) => j.state !== "waiting"))
      return { reason: "changed", jobs: visible };
    if (remaining(deadline) <= 0) return { reason: "timeout", jobs: visible };
    if (uncertain) return { reason: "unconfirmed", jobs: visible };
    await pause(Math.max(1, Math.min(45000, remaining(next))));
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    assert.ok(sameRepository());
    const [cmd, option, ...extra] = process.argv.slice(2);
    assert.ok(!extra.length && (!option || option === "--live"));
    const data = ["show", "scan", "init", "pause", "resume"].includes(cmd)
      ? {}
      : JSON.parse((await import("node:fs")).readFileSync(0, "utf8"));
    console.log(
      JSON.stringify(
        cmd === "wait"
          ? await waitForChange(commonDir(process.cwd()), data, !!option)
          : await command(commonDir(process.cwd()), cmd, data, !!option),
      ),
    );
  } catch {
    console.error(
      "接回检查未完成。核对登记、输入、锁、权限和网络，不重复启动原操作。",
    );
    process.exitCode = 1;
  }
}
