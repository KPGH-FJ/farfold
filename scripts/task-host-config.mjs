import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  realpathSync,
  statfsSync,
  statSync,
  accessSync,
  constants,
} from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { checkPrivatePath } from "./private-evidence.mjs";
import {
  code,
  exact,
  digest,
  git,
  hash,
  inspectInputs,
  isProposal,
  operation,
  artifactBytes,
  save,
  sha,
} from "./task-worker.mjs";
import { api, check, identity } from "./task-events.mjs";
import { readRemote } from "./task-intake.mjs";
import { launchAgent } from "./task-launchd.mjs";

export const home = "output/private/task-host";
export const configFile = home + "/config.json";
export const available = (dir) => {
  const s = statfsSync(dir);
  return Math.floor((s.bavail * s.bsize) / 1048576);
};
const integer = (n, min, max) =>
  Number.isSafeInteger(n) && n >= min && n <= max;

export class Halt extends Error {}
export function need(ok, reason) {
  if (!ok) throw new Halt(reason);
}
export function launch(ctx, action = "status") {
  return launchAgent(action, {
    ...ctx,
    node: ctx.tools.node,
    entry: join(ctx.cwd, "scripts/task-host.mjs"),
  });
}
export function checkConfig(ctx) {
  const {
    owner,
    grant,
    version,
    interval,
    until,
    limit,
    maxSeconds,
    minFreeMiB,
    mode,
    host,
    tools,
    jobs,
    model,
    cwd,
  } = ctx;
  assert.match(owner, code);
  assert.match(grant, code);
  assert.match(version, sha);
  assert.equal(new Date(until).toISOString(), until);
  assert.ok(
    integer(interval, 60, 86400) &&
      integer(limit, 1, 100) &&
      integer(maxSeconds, 5, 900) &&
      integer(minFreeMiB, 128, 1000000),
  );
  assert.ok(
    ["isolated", "main"].includes(mode) && ["manual", "launchd"].includes(host),
  );
  assert.ok(Array.isArray(jobs) && jobs.length && jobs.length <= 32);
  assert.ok(isAbsolute(cwd) && realpathSync(cwd) === cwd);
  exact(tools, "node git corepack gh codex");
  for (const [name, path] of Object.entries(tools)) {
    if (path === null && !["node", "git"].includes(name)) continue;
    assert.ok(
      isAbsolute(path) && basename(path) === name && !/[:\x00-\x1f]/.test(path),
    );
  }
  const ids = new Set(),
    ops = new Set();
  for (const job of jobs) {
    const op = operation(job),
      id = identity(job.input);
    assert.ok(!ids.has(id) && !ops.has(op));
    ids.add(id);
    ops.add(op);
    if (job.input.kind === "deadline") assert.ok(job.input.due < until);
    if (job.action === "observe") {
      assert.ok(
        mode === "main" &&
          model === null &&
          tools.codex === null &&
          jobs.every((other) => other.action === "observe"),
      );
      assert.notEqual(job.input.pr, 215);
      assert.notEqual(job.input.goal, "ARCH-21");
    } else if (isProposal(job)) {
      assert.ok(
        mode === "main" &&
          model &&
          model.calls === 1 &&
          limit === 2 &&
          jobs.length === 1,
      );
    } else if (mode === "isolated")
      assert.ok(["deadline", "device"].includes(job.input.kind));
    else {
      assert.equal(job.action, "compare");
      // These belong to dedicated original conversations.
      assert.notEqual(job.pr, 215);
      assert.notEqual(job.input.goal, "ARCH-21");
    }
  }
  if (mode === "main") assert.ok(tools.gh);
  if (model !== null) {
    exact(
      model,
      mode === "main"
        ? "name effort approval calls account"
        : "name effort approval calls",
    );
    if (mode === "main") assert.match(model.account, digest);
    assert.ok(
      tools.codex &&
        (mode === "isolated"
          ? jobs.every((j) => j.action === "agenda")
          : jobs.every(isProposal)),
    );
    assert.match(model.name, /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/);
    assert.match(model.approval, code);
    assert.ok(
      [
        "none",
        "minimal",
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
        "ultra",
      ].includes(model.effort),
    );
    assert.ok(integer(model.calls, 1, limit));
  }
}

// Absolute tool locations belong to the private grant. Never source a shell
// initialization file or forward arbitrary environment settings from JSON.
function readyTool(path) {
  const st = statSync(path);
  assert.ok(
    st.isFile() && [process.getuid(), 0].includes(st.uid) && !(st.mode & 0o022),
  );
  accessSync(path, constants.X_OK);
}
export function toolsReady(ctx, diagnose = false) {
  const result = {};
  process.env.PATH = [
    dirname(ctx.tools.node),
    dirname(ctx.tools.git),
    ...(ctx.tools.gh ? [dirname(ctx.tools.gh)] : []),
    "/usr/bin",
    "/bin",
  ].join(":");
  for (const [name, path] of Object.entries(ctx.tools)) {
    try {
      if (!path) throw new Error();
      readyTool(path);
      if (name === "node") assert.equal(realpathSync(path), process.execPath);
      if (["git", "gh"].includes(name)) {
        const selected = process.env.PATH.split(":")
          .map((dir) => join(dir, name))
          .find((p) => existsSync(p));
        assert.equal(selected, path);
      }
      if (diagnose) {
        const raw = execFileSync(path, ["--version"], {
          encoding: "utf8",
          stdio: "pipe",
          timeout: 4000,
        });
        result[name] = raw.match(/\d+\.\d+(?:\.\d+)?/)?.[0] ?? "unknown";
      } else result[name] = "present";
    } catch {
      result[name] = "unavailable";
    }
  }
  return result;
}
export function preflight(ctx, { inputs = true } = {}) {
  const versions = toolsReady(ctx);
  for (const name of [
    "git",
    "node",
    ...(ctx.mode === "main" ? ["gh"] : []),
    ...(ctx.model ? ["codex"] : []),
  ])
    need(versions[name] !== "unavailable", "tool-" + name);
  need(git(ctx.cwd, "rev-parse", "HEAD") === ctx.version, "version-changed");
  if (ctx.mode === "isolated") {
    need(
      !git(ctx.cwd, "remote") && join(ctx.cwd, ".git") === ctx.root,
      "isolation-required",
    );
  } else {
    need(
      /^(?:https:\/\/github\.com\/|git@github\.com:)KPGH-FJ\/farfold(?:\.git)?$/.test(
        git(ctx.cwd, "remote", "get-url", "origin"),
      ),
      "repository-mismatch",
    );
  }
  need(available(ctx.cwd) >= ctx.minFreeMiB, "low-space");
  need(Date.now() < Date.parse(ctx.until), "expired");
  if (inputs) for (const job of ctx.jobs) inspectInputs(ctx, job);
}
export function candidateState(ctx, job, remote) {
  if (ctx.mode === "isolated") return "current";
  const pr = remote.prs.find((row) => row.number === job.pr);
  if (!pr) return "unknown";
  if (
    !pr.targetsMain ||
    pr.head !== job.input.head ||
    pr.base !== ctx.version ||
    ((job.preview ?? job.input.preview) &&
      pr.preview &&
      pr.preview !== (job.preview ?? job.input.preview))
  )
    return "stale";
  return pr.preview ? "current" : "unknown";
}
// Treat only an unambiguous, local transport failure as retryable. A
// malformed response, auth failure, timeout or service error needs review.
// Never copy CLI diagnostics (which may contain private data) to the queue.
export function observationFailure(error) {
  if (
    error?.status === 1 &&
    !error.stdout?.trim() &&
    typeof error.stderr === "string" &&
    /^(?:Post "https:\/\/api\.github\.com\/graphql"|Get "https:\/\/api\.github\.com\/repos\/KPGH-FJ\/farfold\/[\w/?=.%-]+"): dial tcp [\d.\[\]a-f:]+:443: connect: network is (?:down|unreachable)$/i.test(
      error.stderr.trim(),
    )
  )
    return "network-offline";
  return "network-or-gh-auth";
}
function stopObservation(error) {
  if (error instanceof Halt) throw error;
  throw new Halt(observationFailure(error));
}
export function observeRemote(beforeRequest) {
  try {
    return readRemote(undefined, undefined, beforeRequest);
  } catch (error) {
    stopObservation(error);
  }
}
export function checkEvent(input, remote, now, beforeRequest) {
  const read = beforeRequest
    ? (path, limit = 10000) => api(path, beforeRequest(limit))
    : undefined;
  return check(input, remote, now, read, undefined, stopObservation);
}
export function sourceCheck(ctx, jobs, beforeRequest) {
  if (ctx.mode === "isolated") return;
  const remote = observeRemote(beforeRequest);
  need(remote.main === ctx.version, "main-changed");
  for (const job of jobs) {
    const state = candidateState(ctx, job, remote);
    need(
      state === "current",
      state === "stale" ? "candidate-changed" : "candidate-unknown",
    );
  }
  return remote;
}
export async function configure(base, data) {
  exact(
    data,
    "version owner grant interval until limit maxSeconds minFreeMiB mode host tools jobs model",
  );
  const ctx = { ...base, ...data };
  checkConfig(ctx);
  preflight(ctx);
  await checkPrivatePath(base.root, home, {
    directory: true,
    create: !existsSync(join(base.root, home)),
  });
  const grant = { ...data, cwd: ctx.cwd };
  const fingerprint = hash(JSON.stringify(grant));
  need(
    !existsSync(join(base.root, home, "grant-" + fingerprint + ".json")),
    "already-retired",
  );
  save(ctx.config, grant);
  return { configured: true, active: false, version: ctx.version };
}
export async function load(base) {
  await checkPrivatePath(base.root, configFile);
  const bytes = artifactBytes(base.config);
  const conf = JSON.parse(bytes);
  exact(
    conf,
    "version owner grant interval until limit maxSeconds minFreeMiB mode host tools jobs model cwd",
  );
  assert.equal(conf.cwd, base.cwd);
  const ctx = {
    ...conf,
    ...base,
    fingerprint: hash(bytes),
  };
  checkConfig(ctx);
  return ctx;
}
export function unchanged(ctx) {
  need(hash(artifactBytes(ctx.config)) === ctx.fingerprint, "grant-changed");
}
