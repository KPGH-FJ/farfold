import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fsyncSync,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  watch,
  writeFileSync,
} from "node:fs";
import { hostname, release, userInfo } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  parseVerificationArguments,
  verifyFeature,
} from "./verify-feature.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const runIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const schema = "farfold-development-run/v1";
const now = () => new Date().toISOString();
const digest = (value) => createHash("sha256").update(value).digest("hex");
const own = () => ({ host: hostname(), account: userInfo().username });
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const inputBinding = "worktree-inputs/v2";
const worktreeInputPaths = [
  ".",
  ":(exclude,top)output/**",
  ":(exclude,top).aoci/**",
  ":(exclude,top)aoci.txt",
  ":(exclude,top)aoci.code.txt",
  ":(exclude,top)aoci.meta.txt",
];

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

function syncDirectory(dir) {
  if (process.platform === "win32") return;
  const fd = openSync(dir, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Immutable facts keep an interrupted write invisible, and either competing
// publication uses the same recorded result. All files live on one filesystem.
function publish(file, value) {
  const stage = `${file}.${randomUUID()}.tmp`;
  try {
    const fd = openSync(stage, "wx", 0o600);
    try {
      writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      linkSync(stage, file);
      syncDirectory(dirname(file));
      return true;
    } catch (error) {
      if (error.code === "EEXIST") return false;
      throw error;
    }
  } finally {
    try {
      unlinkSync(stage);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}

function runFolder(workspace, runId) {
  assert.match(runId, runIdPattern, "Invalid development run ID.");
  return join(workspace, "output", "development-runs", runId);
}

function readRun(workspace, runId) {
  const dir = runFolder(workspace, runId);
  const read = (name) => readJson(join(dir, name));
  const run = read("run.json");
  assert.ok(
    run?.schema === schema &&
      run.runId === runId &&
      run.workspace === workspace,
    "Development run or workspace identity not found.",
  );
  return {
    dir,
    run,
    worker: read("worker.json"),
    event: read("check-finished.json"),
    cancellation: read("cancel.json"),
    result: read("result.json"),
  };
}

function git(workspace, ...args) {
  return execFileSync("git", args, {
    cwd: workspace,
    maxBuffer: 48 * 1024 * 1024,
  });
}

function receiptInputs(workspace, receiptFile) {
  if (!receiptFile) return null;
  const path = resolve(workspace, receiptFile);
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  let bytes;
  try {
    const stat = fstatSync(fd);
    assert.ok(
      stat.isFile() && stat.size <= 4 * 1024 * 1024,
      "Verification receipt must be a regular file up to 4 MiB.",
    );
    bytes = readFileSync(fd);
  } finally {
    closeSync(fd);
  }
  const receipt = JSON.parse(bytes);
  const artifacts = [
    receipt.manifest?.path,
    ...(receipt.attempts ?? []).flatMap(({ evidence }) =>
      (evidence ?? []).map(({ path }) => path),
    ),
  ];
  const base = realpathSync(workspace);
  const inputs = [...new Set(artifacts)].sort().map((file) => {
    assert.ok(
      typeof file === "string" &&
        /^(?:docs\/(?:evidence|maintenance)|output)\//.test(file) &&
        !file.includes("\\") &&
        !file.split("/").includes(".."),
      "Invalid verification receipt artifact path.",
    );
    const path = realpathSync(resolve(workspace, file));
    const target = relative(base, path);
    assert.ok(
      target &&
        !target.startsWith("..") &&
        !isAbsolute(target) &&
        lstatSync(path).isFile(),
      "Receipt artifact is outside the verification workspace.",
    );
    return [file, digest(readFileSync(path))];
  });
  return { sha256: digest(bytes), inputs };
}

export function verificationCandidate(workspace, options) {
  const commit = git(workspace, "rev-parse", "HEAD").toString().trim();
  const tracked = git(
    workspace,
    "diff",
    "--binary",
    "--no-ext-diff",
    "--no-textconv",
    "HEAD",
    "--",
    ...worktreeInputPaths,
  );
  const untracked = git(
    workspace,
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ...worktreeInputPaths,
  )
    .toString()
    .split("\0")
    .filter(Boolean);
  // Source files can enter any versionable path. Generated evidence and
  // ignored inputs are only dependencies when the verification names them.
  const base = realpathSync(workspace);
  const selection = {
    taskId: options.taskId,
    tests: options.tests ?? [],
    packages: options.packages ?? [],
    explicitInputs: options.inputs ?? [],
    receiptPath: options.receipt ?? null,
  };
  const inputs = [
    ...new Set([...untracked, ...selection.tests, ...selection.explicitInputs]),
  ]
    .sort()
    .map((file) => {
      const path = resolve(workspace, file);
      const target = relative(base, realpathSync(path));
      assert.ok(
        target &&
          target !== ".." &&
          !target.startsWith(`..${sep}`) &&
          !isAbsolute(target) &&
          lstatSync(path).isFile(),
        `Verification input is not a regular file inside the workspace: ${file}`,
      );
      return [file, digest(readFileSync(path))];
    });
  const receipt = receiptInputs(workspace, options.receipt);
  const environment = {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    kernel: release(),
  };
  return {
    commit,
    inputBinding,
    sha256: digest(
      JSON.stringify({
        inputBinding,
        commit,
        diff: digest(tracked),
        selection,
        inputs,
        receipt,
        environment,
      }),
    ),
    receiptSha256: receipt?.sha256 ?? null,
    environment,
  };
}

function workerStillMatches(worker) {
  try {
    process.kill(worker.pid, 0);
    return worker.startedProcess === processIdentity(worker.pid);
  } catch {
    return false;
  }
}

function processIdentity(pid) {
  return execFileSync("ps", ["-p", String(pid), "-o", "lstart="], {
    encoding: "utf8",
  }).trim();
}

function eventMatches(state) {
  const { event, run, worker } = state;
  return Boolean(
    event &&
    worker &&
    event.type === "verification-finished" &&
    event.runId === run.runId &&
    event.attemptId === run.attemptId &&
    event.executorId === worker.executorId &&
    event.candidateSha256 === run.candidate.sha256 &&
    event.report?.taskId === run.options.taskId &&
    ["passed", "failed", "blocked", "insufficient", "unknown"].includes(
      event.report.status,
    ) &&
    digest(JSON.stringify(event.report)) === event.reportSha256,
  );
}

const stamp = (run) => ({
  runId: run.runId,
  attemptId: run.attemptId,
  candidateSha256: run.candidate.sha256,
});
const terminalState = (status) =>
  ({ passed: "completed", insufficient: "blocked" })[status] ?? status;

function resultMatches(state) {
  const { event, result, run, cancellation, worker } = state;
  if (!same(result.identity, stamp(run))) return false;
  if (result.settlement === "event")
    return (
      eventMatches(state) &&
      result.reportSha256 === event.reportSha256 &&
      result.verification === event.report.status &&
      result.status === terminalState(event.report.status) &&
      result.acceptanceVerified === false
    );
  if (result.settlement === "drift") return result.status === "blocked";
  return (
    result.settlement === "cancellation" &&
    result.status === "cancelled" &&
    cancellation &&
    (!worker || eventMatches(state))
  );
}

function view(state) {
  const { run, worker, event, result, cancellation } = state;
  const identity = {
    runId: run.runId,
    attemptId: run.attemptId,
    taskId: run.options.taskId,
    candidate: run.candidate,
  };
  if (!same(run.owner, own()))
    return {
      ...identity,
      status: "unknown",
      reason: "Execution owner is unverified.",
    };
  if (result) {
    if (resultMatches(state)) return { ...identity, ...result };
    return {
      ...identity,
      status: "unknown",
      reason: "Stored result does not match this attempt.",
    };
  }
  if (event)
    return {
      ...identity,
      status: eventMatches(state) ? "ready" : "unknown",
      reason: eventMatches(state)
        ? "Verification event available."
        : "Verification event does not match this attempt.",
    };
  if (worker && !workerStillMatches(worker))
    return {
      ...identity,
      status: "unknown",
      reason: "Executor left without a verified event.",
    };
  return {
    ...identity,
    status: "waiting",
    event: "verification-finished",
    executor: worker ? "running" : "unclaimed",
    cancellationRequested: Boolean(cancellation),
  };
}

export function startDevelopmentRun(workspace, options) {
  const candidate = verificationCandidate(workspace, options);
  const runId = randomUUID();
  const dir = runFolder(workspace, runId);
  mkdirSync(resolve(dir, ".."), { recursive: true, mode: 0o700 });
  mkdirSync(dir, { mode: 0o700 });
  syncDirectory(dirname(dir));
  syncDirectory(dirname(dirname(dir)));
  publish(join(dir, "run.json"), {
    schema,
    runId,
    attemptId: randomUUID(),
    workspace,
    candidate,
    options,
    owner: own(),
    startedAt: now(),
  });
  return view(readRun(workspace, runId));
}

export async function checkDevelopmentRun(workspace, runId) {
  const state = readRun(workspace, runId);
  const { dir, run } = state;
  assert.ok(same(run.owner, own()), "Execution owner is unverified.");
  assert.ok(!state.result && !state.cancellation, "The attempt has stopped.");
  assert.ok(
    !state.event,
    "An event already occupies this attempt; verify its provenance.",
  );
  assert.ok(
    same(run.candidate, verificationCandidate(workspace, run.options)),
    "Candidate changed before verification. Inspect the attempt before continuing.",
  );
  const worker = {
    executorId: randomUUID(),
    pid: process.pid,
    startedProcess: processIdentity(process.pid),
    beganAt: now(),
  };
  assert.ok(
    publish(join(dir, "worker.json"), worker),
    "The attempt already has an executor.",
  );
  const latest = readRun(workspace, runId);
  assert.ok(
    !latest.event,
    "An event already occupies this attempt; verify its provenance.",
  );
  let report;
  if (latest.cancellation || latest.result)
    report = {
      taskId: run.options.taskId,
      status: "unknown",
      detail: "Cancellation was recorded before execution.",
    };
  else {
    try {
      report = await verifyFeature(run.options, workspace);
      if (!same(run.candidate, verificationCandidate(workspace, run.options)))
        report = {
          ...report,
          status: "unknown",
          detail: "The candidate changed during verification.",
        };
    } catch (error) {
      report = {
        taskId: run.options.taskId,
        status: "unknown",
        detail: error.message,
      };
    }
  }
  const event = {
    type: "verification-finished",
    runId,
    attemptId: run.attemptId,
    executorId: worker.executorId,
    candidateSha256: run.candidate.sha256,
    finishedAt: now(),
    reportSha256: digest(JSON.stringify(report)),
    report,
  };
  assert.ok(
    publish(join(dir, "check-finished.json"), event),
    "The verification event was already recorded.",
  );
  return view(readRun(workspace, runId));
}

export function resumeDevelopmentRun(workspace, runId) {
  const state = readRun(workspace, runId);
  const { dir, run, result, event, worker, cancellation } = state;
  if (result || !same(run.owner, own())) return view(state);
  let outcome;
  if (cancellation && (!worker || eventMatches(state))) {
    outcome = {
      settlement: "cancellation",
      status: "cancelled",
      reason: "Cancellation settled against the recorded executor.",
    };
  } else if (eventMatches(state)) {
    outcome = candidateUnchanged(workspace, run)
      ? {
          settlement: "event",
          status: terminalState(event.report.status),
          verification: event.report.status,
          reportSha256: event.reportSha256,
          report: join(dir, "check-finished.json"),
          acceptanceVerified: false,
        }
      : {
          settlement: "drift",
          status: "blocked",
          reason:
            "Candidate changed or is unreadable; the old result remains available.",
        };
  } else if (!worker && !event && !candidateUnchanged(workspace, run)) {
    outcome = {
      settlement: "drift",
      status: "blocked",
      reason: "Candidate changed before an executor was assigned.",
    };
  }
  if (!outcome) return view(state);
  publish(join(dir, "result.json"), {
    ...outcome,
    identity: stamp(run),
    settledAt: now(),
  });
  return view(readRun(workspace, runId));
}

function candidateUnchanged(workspace, run) {
  try {
    return same(run.candidate, verificationCandidate(workspace, run.options));
  } catch {
    return false;
  }
}

export function cancelDevelopmentRun(workspace, runId) {
  const state = readRun(workspace, runId);
  const { dir, run } = state;
  if (state.result || !same(run.owner, own())) return view(state);
  publish(join(dir, "cancel.json"), { requestedAt: now() });
  return resumeDevelopmentRun(workspace, runId);
}

export function watchDevelopmentRun(workspace, runId, timeoutMs = 30_000) {
  return new Promise((resolveResult, reject) => {
    const { dir } = readRun(workspace, runId);
    const watcher = watch(dir, (_event, file) => {
      if (
        !file ||
        ["check-finished.json", "result.json", "cancel.json"].includes(file)
      )
        inspect();
    });
    const timer = setTimeout(() => inspect(true), timeoutMs);
    const stop = () => {
      clearTimeout(timer);
      watcher.close();
    };
    function inspect(expired = false) {
      try {
        const result = resumeDevelopmentRun(workspace, runId);
        if (!expired && result.status === "waiting") return;
        stop();
        resolveResult(result);
      } catch (error) {
        stop();
        reject(error);
      }
    }
    watcher.on("error", (error) => {
      stop();
      reject(error);
    });
    inspect();
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const [command, ...args] = process.argv.slice(2);
    let result;
    if (command === "start")
      result = startDevelopmentRun(
        root,
        parseVerificationArguments(args, { allowInputs: true }),
      );
    else {
      assert.equal(args.length, 1, "Supply one development run ID.");
      const [id] = args;
      if (command === "status") result = view(readRun(root, id));
      else if (command === "check")
        result = await checkDevelopmentRun(root, id);
      else if (command === "resume") result = resumeDevelopmentRun(root, id);
      else if (command === "watch")
        result = await watchDevelopmentRun(root, id);
      else if (command === "cancel") result = cancelDevelopmentRun(root, id);
      else
        throw new Error(
          "Use development-run.mjs start|status|check|watch|resume|cancel.",
        );
    }
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
