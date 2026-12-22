import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { constants, existsSync } from "node:fs";
import {
  mkdir,
  open,
  readFile,
  rename,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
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
const taskOf = (row) => row.harnessEvaluation?.taskId ?? row.taskId;
const runOf = (row) => row.harnessEvaluation?.runId ?? row.runId;

// Surface unresolved reports independently of the one-shot notice keys. A
// crash after producing a notice neither assigns its owner nor proves a fix.
function issueSummary(row) {
  return {
    taskId: taskOf(row),
    runId: runOf(row),
    kind: row.issue.kind,
    cause: row.issue.cause,
    read: !!row.readAt,
    owner: row.owner,
    handledBy: row.issue.handledBy,
    proofSha256: row.proofSha256,
    status: row.issue.handledBy
      ? "recorded"
      : row.owner
        ? "assigned"
        : "reported",
  };
}
function status(state) {
  const issues = state.summaries.filter((row) => row.issue).map(issueSummary);
  if (state.host?.active !== true) return { issues };
  const { paused, version, lastCheck } = state.host;
  return { issues, host: { paused, version, lastCheck } };
}

// Bind the original report to a private, independently reviewed comparison.
// Checking its bytes and fields cannot replace inspection of the actual work.
async function verifyProof(
  root,
  { taskId, runId, kind, cause, handledBy, owner, proofSha256 },
) {
  assert.match(proofSha256, /^[a-f0-9]{64}$/);
  const relative = dir + "/fix-" + proofSha256 + ".json";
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
  const { reviewer, candidate, regression, control, ...reference } = JSON.parse(
    bytes.toString("utf8"),
  );
  assert.deepEqual(reference, { taskId, runId, kind, cause, handledBy, owner });
  assert.match(candidate, /^(?!0{40}$)[a-f0-9]{40}$/);
  assert.notEqual(reviewer.toLowerCase(), owner.toLowerCase());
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
  { taskId, runId, owner, proofSha256 },
  now,
) {
  assert.match(taskId, code);
  assert.match(runId, code);
  const matches = state.summaries.filter(
    (row) => runOf(row) === runId && taskOf(row) === taskId && row.issue,
  );
  assert.equal(matches.length, 1);
  const [row] = matches;
  row.readAt ??= now;
  if (proofSha256 !== undefined) {
    assert.ok(owner && row.owner === owner && row.issue.handledBy);
    if (row.proofSha256) assert.equal(row.proofSha256, proofSha256);
    await verifyProof(root, { ...issueSummary(row), proofSha256 });
    row.proofSha256 = proofSha256;
    row.reviewedAt ??= now;
    return;
  }
  if (owner !== undefined) {
    assert.match(owner, code);
    assert.doesNotMatch(owner, /^(unknown|none)$/i);
    if (row.owner) assert.equal(row.owner, owner);
    else {
      row.owner = owner;
      row.assignedAt = now;
    }
  }
}

// A private cursor is opt-in per repository, outside each checkout. There is no
// hook, timer or network request during ordinary offline reads.
export async function transaction(root, mode, work) {
  if (mode === "init")
    await checkPrivatePath(root, dir, { directory: true, create: true });
  if (!existsSync(join(root, dir))) {
    assert.ok(["inspect", "auto"].includes(mode));
    return work(fresh(), false);
  }
  await checkPrivatePath(root, dir, { directory: true });
  const lock = join(root, dir, "busy");
  const write = mode !== "inspect";
  if (write) await mkdir(lock, { mode: 0o700 });
  try {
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
    }
    return result;
  } finally {
    if (write) await rmdir(lock);
  }
}

// Keep only the counters used by the screen. Never copy an entire evidence
// attachment, issue description or arbitrary diagnostic into the cursor.
async function summary(record) {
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
  const decisions = { switch: "wait", help: "manual", reuse: "retest" };
  const issue =
    record.issue ??
    (Object.hasOwn(decisions, record.decision)
      ? { kind: decisions[record.decision], cause: record.cause }
      : undefined);
  if (issue) {
    assert.match(issue.kind, code);
    out.issue = { kind: issue.kind };
    if (issue.cause !== undefined) {
      assert.match(issue.cause, code);
      out.issue.cause = issue.cause;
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
  if (typeof record.firstUsable === "boolean")
    out.firstUsable = record.firstUsable;
  if (Number.isSafeInteger(record.reminders)) out.reminders = record.reminders;
  if (record.harnessEvaluation) {
    const { readSample } = await import("./harness-evaluation.mjs");
    const sample = readSample(record.harnessEvaluation);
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
          "rework",
        ].includes(key),
      ),
    );
  }
  assert.match(taskOf(out), code);
  assert.match(runOf(out), code);
  return out;
}
function add(state, row) {
  if (!row) return;
  const prior = state.summaries.find((x) => runOf(x) === runOf(row));
  if (!prior) state.summaries.push(row);
  else if (!isDeepStrictEqual(row, prior)) {
    assert.equal(taskOf(prior), taskOf(row));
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
    // A new incident or its first receipt takes effect at intake. Backdating
    // the receipt would label intervening reports as recurrences.
    if (
      (!prior.issue && next.issue) ||
      (!prior.issue?.handledBy && next.issue?.handledBy)
    ) {
      state.summaries.splice(state.summaries.indexOf(prior), 1);
      state.summaries.push(prior);
    }
    Object.assign(prior, next);
  }
}

async function collect(state, record) {
  if (!record || record.optimization === true) return {};
  try {
    const row = await summary(record);
    add(state, row);
    return { row };
  } catch {
    // An incomplete or conflicting measurement must not suppress a safety signal.
    const emergency = {
      issue: { kind: record.issue?.kind, cause: record.issue?.cause },
      taskId: record.harnessEvaluation?.taskId ?? record.taskId,
      runId: record.harnessEvaluation?.runId ?? record.runId,
    };
    return { emergency };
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
  },
) {
  if (remote)
    state.lastCheck = { main: remote.main, checkedAt: remote.checkedAt };
  const offline = [];
  for (const job of state.jobs) {
    if (job.host) continue;
    if (
      (job.state !== "waiting" &&
        !(
          job.state === "ready" && ["ci", "review"].includes(job.input.kind)
        )) ||
      (!live && job.input.kind !== "deadline")
    )
      continue;
    const result =
      observed && ["ci", "review"].includes(job.input.kind)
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
      await collect(state, {
        taskId: job.input.goal,
        runId: job.id + "-" + result,
        issue: { kind: result === "failure" ? "engineering" : "unknown" },
      });
    }
  }
  return {
    pending: pending(state.jobs),
    offline,
    ...(live ? { remoteChecked: !!remote } : {}),
    ...(await screen(state, {
      now,
      record,
      batch,
      phase,
      version,
      finishTask,
    })),
    lastCheck: state.lastCheck,
  };
}

// The host already holds the original cursor transaction. It must not
// advance unrelated (in particular, dedicated operator) deadlines.
export async function capture(state, record, now = new Date().toISOString()) {
  return screen(state, { now, record, batch: [], phase: "event" });
}
async function screen(
  state,
  { now, record, batch, phase, version, finishTask },
) {
  let notices = [];
  if (state.enabled && record?.optimization !== true) {
    try {
      const { signals } = await import("./harness-signals.mjs");
      const incomplete = [];
      for (const item of batch) {
        const { emergency } = await collect(state, item);
        if (emergency) incomplete.push(emergency);
      }
      const { row, emergency } = await collect(state, record);
      if (emergency) incomplete.push(emergency);
      const records = [...state.summaries, ...incomplete];
      // Only identify the closing task. The merged incident is already in
      // intake order and replaying a stale copy here could reopen it.
      if (phase === "finish")
        records.push({
          taskId: row?.harnessEvaluation?.taskId ?? row?.taskId ?? finishTask,
        });
      notices = signals({ now, records, phase, version }).filter(
        (item) => !state.seen.includes(item.key),
      );
      state.seen.push(...notices.map((item) => item.key));
      if (incomplete.length)
        notices.push({
          action: "部分指标不可用，保留原观察并核对缺测和冲突。",
        });
    } catch {
      notices = [{ action: "优化检查不可用，保留原始摘要，单独排查。" }];
    }
  }
  return { notices, ...status(state) };
}

// Reuse only the summaries the operator selected for the existing report.
// A broken or disabled screen must never change its output or exit status.
export async function evaluateSelected(records) {
  if (!records.length || !sameRepository()) return [];
  const root = commonDir(process.cwd());
  if (!existsSync(join(root, dir))) return [];
  return transaction(root, "auto", async (state) => {
    if (!state.enabled) return [];
    return (
      await advance(state, {
        phase: "event",
        now: new Date().toISOString(),
        batch: records,
      })
    ).notices;
  });
}

// Read remote evidence against a snapshot, never while holding the shared
// cursor lock. A cancellation, recovery or other intervening change wins.
async function probe(root, remote, cmd, data, registeredAt) {
  if (!remote) return () => "offline";
  const jobs = await transaction(root, "inspect", (state) => state.jobs);
  const watch =
    cmd === "watch"
      ? register(jobs, data.input, data.owner, registeredAt)
      : null;
  const single = cmd === "claim" || cmd === "recover";
  const observations = new Map();
  const until = performance.now() + 12_000;
  for (const job of jobs) {
    if (job.host || !["ci", "review"].includes(job.input.kind)) continue;
    if (watch && watch !== job) continue;
    if (single && job.id !== data.id) continue;
    if (cmd === "recover") {
      if (!["completed", "not-started"].includes(data.outcome)) continue;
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
  { live = false, readOnly = false, finishTask } = {},
) {
  if (!sameRepository())
    return {
      stale: true,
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
        })),
        cursor: enabled ? (readOnly ? "只读" : "本机接回") : "未登记，仅预览",
      }),
    );
    await reviewStatus(root, report);
  } catch {
    report = {
      cursor: "接回状态不可读或正在处理，先核原任务，不重试外部操作。",
    };
  }
  return { ...report, ...intake({ remote, lastCheck: report.lastCheck }) };
}

export async function command(root, cmd, data = {}, live = false) {
  if (["show", "ack", "init", "pause", "resume"].includes(cmd)) live = false;
  let remote;
  if (live) {
    try {
      remote = readRemote();
    } catch {
      /* Preserve offline waits. */
    }
  }
  const mode = cmd === "init" ? "init" : cmd === "show" ? "inspect" : "write";
  const registeredAt = new Date().toISOString();
  const observed = live
    ? await probe(root, remote, cmd, data, registeredAt)
    : undefined;
  const response = await transaction(root, mode, async (state) => {
    const now = new Date().toISOString();
    let job, claim;
    if (cmd === "watch") {
      assert.ok(!state.host?.active, "Use the designated owner for new work");
      job = register(state.jobs, data.input, data.owner, registeredAt);
      assert.ok(!job.host);
    } else if (
      ["claim", "done", "cancel", "available", "recover"].includes(cmd)
    ) {
      job = state.jobs.find((j) => j.id === data.id);
      assert.ok(job && job.id === identity(job.input));
      assert.equal(data.owner, job.owner);
      assert.ok(!job.host || cmd === "available");
      if (
        cmd === "claim" ||
        (cmd === "recover" && data.outcome === "not-started")
      )
        checkExclusive(state.jobs, job);
      if (cmd === "recover") {
        let latest = job.result;
        if (
          ["ci", "review"].includes(job.input.kind) &&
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
      } else if (cmd === "claim" && ["ci", "review"].includes(job.input.kind)) {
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
    } else if (cmd === "ack") {
      await acknowledge(root, state, data, now);
      return status(state);
    } else if (["pause", "resume"].includes(cmd))
      state.enabled = cmd === "resume";
    else if (cmd === "show")
      return {
        pending: pending(state.jobs),
        enabled: state.enabled,
        lastCheck: state.lastCheck,
        registered: state.jobs.length,
        ...status(state),
      };
    else assert.ok(["init", "scan", "record", "finish"].includes(cmd));
    const result = await advance(state, {
      phase: cmd === "finish" ? "finish" : cmd === "scan" ? "start" : "event",
      now,
      remote,
      observed,
      live,
      record: ["record", "finish"].includes(cmd) ? data : undefined,
      version: data.version,
    });
    return {
      ...result,
      enabled: state.enabled,
      id: job?.id,
      state: job?.state,
      ...(job?.input.kind === "ci"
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
    const next = Math.min(
      deadline,
      ...jobs
        .filter((j) => j.input.kind === "deadline")
        .map((j) => Date.parse(j.input.due)),
    );
    const network = jobs.filter((j) => ["ci", "review"].includes(j.input.kind));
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
