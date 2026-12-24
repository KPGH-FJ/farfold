// Maintainer entry for the two manual windows.yml operations. Never invoked by CI.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { open, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkPrivatePath } from "./private-evidence.mjs";
import { verifyWindowsBuild } from "./record-delivery-build.mjs";
import { commonDir, sameRepository } from "./task-intake.mjs";

const repo = "KPGH-FJ/farfold";
const workflow = "actions/workflows/windows.yml";
const path = ".github/workflows/windows.yml";
const account = "flynvn";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const valid = (id) => Number.isSafeInteger(id) && id > 0;
const runRef = (r) => ({ id: r.id, attempt: r.run_attempt });
const refText = (r) => `${r.id}/${r.run_attempt}`;
const directRun = (r) => `actions/runs/${r.id}`;
const maxBuffer = 128 * 1024 ** 2;
const git = (...args) =>
  execFileSync("git", ["--no-replace-objects", ...args], {
    encoding: "utf8",
    stdio: "pipe",
  }).trim();
function github(route, body) {
  const url = route === "user" ? route : `repos/${repo}/${route}`;
  const bytes = execFileSync(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      "-H",
      "X-GitHub-Api-Version: 2026-03-10",
      url,
      ...(body ? ["--method", "POST", "--input", "-"] : []),
    ],
    {
      input: body ? JSON.stringify(body) : undefined,
      stdio: "pipe",
      maxBuffer,
      timeout: 45000,
    },
  );
  return route.endsWith("/zip") ? bytes : JSON.parse(bytes);
}

// A partial answer must never mean "no previous build". The exact head filter
// normally returns very few runs. Refuse oversized or incomplete responses.
function all(data, key) {
  const rows = data[key];
  assert.ok(Array.isArray(rows) && rows.length === data.total_count);
  return rows;
}
function verifyRun(r, target) {
  assert.ok(valid(r.id) && valid(r.run_attempt));
  assert.equal(r.workflow_id, target.workflowId);
  assert.equal(r.repository.full_name, repo);
  assert.equal(r.head_sha, target.head);
  assert.ok(
    [
      path,
      path + "@" + r.head_branch,
      path + "@refs/heads/" + r.head_branch,
      path + "@" + target.head,
    ].includes(r.path),
  );
  assert.equal(r.event, "workflow_dispatch");
  assert.ok(
    [
      "queued",
      "requested",
      "waiting",
      "pending",
      "in_progress",
      "completed",
    ].includes(r.status),
  );
}
function original(r, branch, scope) {
  return (
    r?.run_attempt === 1 &&
    r.head_branch === branch &&
    r.actor?.login === account &&
    (r.inputs === undefined || r.inputs?.scope === scope)
  );
}
export function inspectRun(api, r, target) {
  verifyRun(r, target);
  const jobs = all(
    api(directRun(r) + `/attempts/${r.run_attempt}/jobs?per_page=100`),
    "jobs",
  );
  for (const j of jobs) {
    assert.equal(j.run_id, r.id);
    assert.equal(j.head_sha, r.head_sha);
    assert.equal(j.run_attempt, r.run_attempt);
  }
  const names = new Map(jobs.map((j) => [j.name, j]));
  assert.equal(names.size, jobs.length);
  const controls = ["frontend", "rust", "verify"].map((name) =>
    names.get(name),
  );
  const installer = names.get("installer");
  const steps = new Map(
    (installer?.steps ?? []).map((s) => [s.name, s.conclusion]),
  );
  const full = "Build unsigned per-user installer";
  const life = "Build and bind the explicit installation lifecycle candidate";
  // A queued run can have no evaluated steps at all. Never infer Full from
  // omission of a lifecycle record, including after an early cancellation.
  const executed = (name) => ["success", "failure"].includes(steps.get(name));
  const lifecycle = executed(life) && steps.get(full) === "skipped";
  const engineering = controls
    .slice(0, 2)
    .some(
      (j) =>
        j?.status === "in_progress" ||
        ["success", "failure"].includes(j?.conclusion),
    );
  assert.ok(!lifecycle || !engineering);
  const complete =
    engineering || (executed(full) && steps.get(life) === "skipped");
  const scope = lifecycle ? "InstallLifecycle" : complete ? "Full" : undefined;
  if (scope && r.inputs) assert.equal(r.inputs.scope, scope);
  if (r.status !== "completed") return { scope, state: "follow" };
  if (!scope) return { state: "unknown" };
  if (["failure", "cancelled", "timed_out"].includes(r.conclusion))
    return { scope, state: "needs-review" };
  assert.equal(r.conclusion, "success");
  assert.ok(
    controls.every(
      (j) =>
        j?.status === "completed" &&
        j.conclusion === (lifecycle ? "skipped" : "success"),
    ),
  );
  assert.equal(installer.status, "completed");
  assert.equal(installer.conclusion, "success");
  assert.equal(steps.get(lifecycle ? life : full), "success");
  assert.equal(steps.get(lifecycle ? full : life), "skipped");
  assert.equal(steps.get("Keep unsigned build artifact"), "success");
  for (const step of [
    "Verify per-user installation and uninstall data retention without App launch",
    "Keep explicit installation lifecycle receipts",
  ])
    assert.equal(steps.get(step), lifecycle ? "success" : "skipped");
  return { scope, state: "inspect", installer };
}

// The sibling installer archive has no attempt in its name. Require a single
// upload during THIS attempt's installer job and recheck both ZIP digests.
function inspectArtifacts(api, r, installer, target) {
  const files = all(api(directRun(r) + "/artifacts?per_page=100"), "artifacts");
  const needed = ["farfold-windows-x64-unsigned"];
  if (target.scope === "InstallLifecycle")
    needed.push(`farfold-windows-install-lifecycle-${r.id}-${r.run_attempt}`);
  const artifacts = [];
  for (const name of needed) {
    const matches = files.filter((a) => a.name === name);
    if (!matches.length)
      return { state: "needs-review", reason: "missing-artifact" };
    assert.equal(matches.length, 1);
    const [a] = matches;
    assert.equal(a.workflow_run.id, r.id);
    assert.equal(a.workflow_run.head_sha, r.head_sha);
    if (a.workflow_run.head_branch !== undefined)
      assert.equal(a.workflow_run.head_branch, r.head_branch);
    if (a.workflow_run.run_attempt !== undefined)
      assert.equal(a.workflow_run.run_attempt, r.run_attempt);
    if (a.expired === true || Date.parse(a.expires_at) <= Date.now())
      return { state: "needs-review", reason: "expired-artifact" };
    assert.ok(
      valid(a.id) && valid(a.size_in_bytes) && a.size_in_bytes <= maxBuffer,
    );
    assert.ok(a.expired === false && Date.parse(a.expires_at) > Date.now());
    assert.ok(
      Date.parse(installer.started_at) <= Date.parse(a.created_at) &&
        Date.parse(a.created_at) <= Date.parse(installer.completed_at),
    );
    assert.match(a.digest, /^sha256:[a-f0-9]{64}$/);
    assert.ok(!artifacts.some((prior) => prior.id === a.id));
    artifacts.push({ id: a.id, digest: a.digest });
  }
  return { artifacts };
}

async function readBuild(api, r, installer, target) {
  const snapshot = inspectArtifacts(api, r, installer, target);
  if (snapshot.state) return snapshot;
  const { artifacts } = snapshot;
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "farfold-win-")));
  try {
    let installerSha256;
    for (const [index, a] of artifacts.entries()) {
      let bytes;
      try {
        bytes = api(`actions/artifacts/${a.id}/zip`);
      } catch (error) {
        if (error.code !== "ETIMEDOUT") throw error;
        // Even explicit replacement must not turn a read timeout into a POST.
        return { state: "unknown", reason: "download-timeout", artifacts };
      }
      assert.equal("sha256:" + sha256(bytes), a.digest);
      const zip = join(tmp, index + ".zip");
      writeFileSync(zip, bytes, { flag: "wx", mode: 0o600 });
      // Read only named entries to stdout, never extract archive paths.
      const unzip = (...args) =>
        execFileSync("/usr/bin/unzip", args, {
          maxBuffer,
          timeout: 15000,
          stdio: "pipe",
          env: { LANG: "C" },
        });
      const names = unzip("-Z1", zip).toString().trimEnd().split("\n");
      if (index === 0) {
        assert.equal(names.length, 1);
        const { version } = JSON.parse(
          git("show", target.head + ":src-tauri/tauri.conf.json"),
        );
        assert.match(version, /^\d{1,6}(?:\.\d{1,6}){2}$/);
        assert.equal(names[0], `Farfold_${version}_x64-setup.exe`);
        const payload = unzip("-p", zip, names[0]);
        assert.ok(payload.length > 0);
        installerSha256 = sha256(payload);
        writeFileSync(join(tmp, "setup.exe"), payload, {
          flag: "wx",
          mode: 0o600,
        });
      } else
        for (const file of [
          "build-selection",
          "build.result",
          "lifecycle.result",
          "installed-images",
          "inputs-before",
          "inputs-after",
        ]) {
          const name = file + ".json";
          assert.equal(names.filter((n) => n === name).length, 1);
          writeFileSync(join(tmp, name), unzip("-p", zip, name), {
            flag: "wx",
            mode: 0o600,
          });
        }
    }
    const build =
      artifacts.length === 2
        ? await verifyWindowsBuild(tmp, join(tmp, "setup.exe"), r.head_sha)
        : undefined;
    const current = api(directRun(r));
    verifyRun(current, target);
    assert.deepEqual(runRef(current), runRef(r));
    assert.equal(current.head_branch, r.head_branch);
    assert.equal(current.actor?.login, r.actor?.login);
    assert.equal(current.created_at, r.created_at);
    if (current.inputs) assert.equal(current.inputs.scope, target.scope);
    assert.equal(current.conclusion, "success");
    assert.equal(current.status, "completed");
    const proof = inspectRun(api, current, target);
    assert.equal(proof.state, "inspect");
    assert.equal(proof.scope, target.scope);
    assert.deepEqual(proof.installer, installer);
    assert.deepEqual(
      inspectArtifacts(api, current, proof.installer, target),
      snapshot,
    );
    return { state: "reuse", artifacts, installerSha256, build };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// An append-only claim, exclusive decision and optional binding. Earlier
// two-record registrations have no proof of whether a POST was attempted.
// A claim with no reply survives errors, process exit and eventual consistency.
async function registration(root, target) {
  // Recreating a workflow with the same path must not hide a pending claim.
  const { workflowId, ...key } = target;
  const dir = "output/private/windows-build/" + sha256(JSON.stringify(key));
  const folder = join(root, dir);
  const inspect = async () => {
    await checkPrivatePath(root, dir, { directory: true });
    return readdir(folder);
  };
  let files;
  try {
    files = await inspect();
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    files = [];
  }
  const n = files.length;
  for (let i = 0; i < n; i++) assert.ok(files.includes(i + ".json"));
  async function read(i) {
    await checkPrivatePath(root, dir + "/" + i + ".json");
    return JSON.parse(await readFile(join(folder, i + ".json"), "utf8"));
  }
  let claim = null,
    bound = null,
    pendingClaim;
  for (let i = 0; i < n;) {
    const index = i;
    const entry = await read(i++);
    assert.deepEqual(entry.target, target);
    const hash = sha256(JSON.stringify(entry));
    if (Object.hasOwn(entry, "gate")) {
      assert.equal(entry.gate, index);
      if (i === n) {
        claim = entry;
        bound = null;
        pendingClaim = hash;
        break;
      }
      const decision = await read(i++);
      assert.equal(decision.claim, hash);
      // A voided replacement must not conceal the previously bound run.
      if (decision.phase === "voided") {
        assert.equal(decision.actor, account);
        assert.match(decision.review, /^[a-f0-9]{64}$/);
        assert.ok(valid(decision.at));
        continue;
      }
      assert.equal(decision.phase, "sending");
    }
    claim = entry;
    bound = i < n ? await read(i++) : null;
    if (bound)
      assert.ok(valid(bound.id) && bound.attempt === 1 && bound.claim === hash);
  }
  async function add(i, value) {
    if (!n) {
      try {
        await checkPrivatePath(root, dir, { directory: true, create: true });
      } catch (e) {
        if (e.code !== "EEXIST") throw e;
      }
    }
    await checkPrivatePath(root, dir, { directory: true });
    const handle = await open(join(folder, i + ".json"), "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify(value));
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
  const bind = (chosen, id) => {
    assert.ok(valid(id) && !chosen.previous.includes(id));
    const link = { id, attempt: 1, claim: sha256(JSON.stringify(chosen)) };
    return add(chosen === claim ? n : n + 2, link);
  };
  // The original process and an authorized cancellation compete for exactly
  // the same exclusive file. A resumed sender that lost cannot reach POST.
  async function reserve(value) {
    await add(n, value);
    await add(n + 1, {
      claim: sha256(JSON.stringify(value)),
      phase: "sending",
    });
    const directory = await open(folder, "r");
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  }
  return {
    claim,
    bound,
    bind,
    reserve,
    gate: n,
    pendingClaim,
    voidPending: (review) =>
      add(n, {
        claim: pendingClaim,
        phase: "voided",
        actor: account,
        at: Date.now(),
        review,
      }),
  };
}

export async function windowsBuild(
  root,
  [action, head, branch, scope, ref, ...extra],
  api,
) {
  assert.ok(["check", "dispatch", "bind", "replace", "void"].includes(action));
  assert.ok(["Full", "InstallLifecycle"].includes(scope));
  assert.equal(extra.length, action === "void" ? 1 : 0);
  if (action === "bind" || action === "replace")
    assert.match(ref, /^[1-9]\d*\/[1-9]\d*$/);
  else if (action === "void") assert.match(ref, /^[a-f0-9]{64}$/);
  else assert.equal(ref, undefined);
  assert.match(head, /^[0-9a-f]{40}$/);
  assert.match(branch, /^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,159}$/);
  assert.equal(git("cat-file", "-t", head), "commit");
  git("check-ref-format", "refs/heads/" + branch);
  const workflowBlob = git("rev-parse", "--verify", head + ":" + path);
  assert.equal(workflowBlob, git("rev-parse", "--verify", "HEAD:" + path));
  const remote = api(`contents/${path}?ref=${head}`);
  assert.equal(remote.path, path);
  assert.equal(remote.sha, workflowBlob);
  assert.equal(remote.type, "file");
  const info = api(workflow);
  assert.ok(valid(info.id) && info.path === path);
  const target = {
    repo,
    head,
    workflowBlob,
    workflowId: info.id,
    platform: "windows-x64",
    intent:
      scope === "Full"
        ? "engineering-and-unsigned-build"
        : "install-and-uninstall-retention",
    scope,
  };
  const { claim, bound, bind, reserve, gate, pendingClaim, voidPending } =
    await registration(root, target);
  let registered = bound?.id;
  const result = (out) => ({
    ...target,
    ...(registered && registered !== out.id
      ? { registeredRun: { id: registered, attempt: 1 } }
      : {}),
    ...out,
  });
  const scan = () => {
    const runs = all(
      api(
        `${workflow}/runs?event=workflow_dispatch&head_sha=${head}&per_page=100`,
      ),
      "workflow_runs",
    );
    for (const r of runs) verifyRun(r, target);
    assert.equal(new Set(runs.map((r) => r.id)).size, runs.length);
    return [...runs].sort((a, b) => b.id - a.id);
  };
  const runs = scan();
  function verifyBranch() {
    assert.equal(api("user").login, account);
    const live = api("git/ref/heads/" + branch);
    assert.equal(live.ref, "refs/heads/" + branch);
    assert.equal(live.object.type, "commit");
    assert.equal(live.object.sha, head);
  }
  if (action === "void") {
    assert.equal(pendingClaim, ref);
    assert.equal(claim.branch, branch);
    assert.deepEqual(
      runs.map((r) => r.id),
      claim.previous,
    );
    assert.deepEqual(runs.map(refText), claim.priorRefs);
    const file = "output/private/windows-build/review-" + ref + ".json";
    await checkPrivatePath(root, file);
    const bytes = await readFile(join(root, file));
    assert.equal(sha256(bytes), extra[0]);
    assert.deepEqual(JSON.parse(bytes), {
      claim: ref,
      head,
      branch,
      scope,
      outcome: "not-sent",
      authorized: true,
    });
    verifyBranch();
    assert.deepEqual(scan().map(refText), claim.priorRefs);
    await voidPending(extra[0]);
    return result({ state: "voided", claim: ref });
  }
  if (pendingClaim) {
    assert.notEqual(action, "bind");
    return result({
      state: "unknown",
      ...(action === "check" && claim.branch === branch && { pendingClaim }),
    });
  }
  if (claim && !bound) {
    // Missing identity cannot exclude a second dispatch. Keep the original
    // frozen until every newly listed run can be distinguished.
    const unseen = runs.filter((r) => !claim.previous.includes(r.id));
    if (
      unseen.some((r) => {
        const stamp = r.created_at;
        if (typeof stamp !== "string" || !Number.isFinite(Date.parse(stamp)))
          return true;
        const iso = new Date(stamp).toISOString();
        return (
          typeof r.actor?.login !== "string" ||
          !/^\S+$/.test(r.actor.login) ||
          typeof r.head_branch !== "string" ||
          !/^\S+$/.test(r.head_branch) ||
          (stamp !== iso && stamp !== iso.replace(".000Z", "Z"))
        );
      })
    ) {
      assert.notEqual(action, "bind");
      return result({ state: "unknown" });
    }
    const candidates = unseen.filter(
      (r) =>
        r.head_branch === claim.branch &&
        r.actor?.login === account &&
        // GitHub timestamps have second precision. Never widen this to
        // accept a run from well before the original dispatch.
        Date.parse(r.created_at) >= Math.floor(claim.at / 1000) * 1000 &&
        Date.parse(r.created_at) <= claim.at + 300000,
    );
    if (action !== "bind")
      return result({ state: "unknown", candidates: candidates.map(runRef) });
    assert.equal(claim.branch, branch);
    // A rerun or a not-yet-classified sibling makes the response ambiguous.
    // A positively verified other scope does not.
    const matches = candidates.filter((candidate) => {
      assert.equal(candidate.run_attempt, 1);
      const proof = inspectRun(api, candidate, target);
      assert.ok(proof.scope);
      return proof.scope === scope;
    });
    assert.equal(matches.length, 1);
    const [r] = matches;
    assert.equal(refText(r), ref);
    const direct = api(directRun(r));
    assert.equal(direct.id, r.id);
    assert.equal(direct.created_at, r.created_at);
    assert.ok(original(direct, branch, scope));
    assert.equal(inspectRun(api, direct, target).scope, scope);
    const identity = (row) => [
      refText(row),
      row.actor?.login,
      row.head_branch,
      row.created_at,
      row.inputs?.scope,
    ];
    assert.deepEqual(scan().map(identity), runs.map(identity));
    await bind(claim, r.id);
    registered = r.id;
  } else assert.notEqual(action, "bind");
  if (registered) {
    const r = runs.find((r) => r.id === registered);
    if (!original(r, claim.branch, scope))
      return result({ state: "unknown", id: registered, attempt: 1 });
  }
  // Prioritize the original even when another branch has a newer run.
  const ordered = registered
    ? [
        ...runs.filter((r) => r.id === registered),
        ...runs.filter((r) => r.id !== registered),
      ]
    : runs;
  let review;
  const usable = [];
  for (const r of ordered) {
    const prior = inspectRun(api, r, target);
    if (prior.scope && prior.scope !== scope) {
      if (r.id === registered)
        return result({ ...runRef(r), state: "unknown" });
      continue;
    }
    if (prior.state === "unknown" || prior.state === "follow")
      return result({
        ...runRef(r),
        state: prior.state,
        scopeConfirmed: !!prior.scope,
      });
    usable.push({ r, prior });
  }
  for (const { r, prior } of usable) {
    const checked =
      prior.state === "inspect"
        ? await readBuild(api, r, prior.installer, target)
        : { state: "needs-review", reason: r.conclusion };
    if (checked.state === "reuse" || checked.state === "unknown")
      return result({ ...runRef(r), ...checked });
    review ??= { ...runRef(r), ...checked };
  }
  if (review && action !== "replace") return result(review);
  if (action === "replace")
    assert.ok(review && ref === `${review.id}/${review.attempt}`);
  else if (action !== "dispatch") return result({ state: "available" });
  assert.equal(info.state, "active");
  assert.deepEqual(scan().map(refText), runs.map(refText));
  verifyBranch();
  const intent = {
    gate,
    target,
    branch,
    at: Date.now(),
    previous: runs.map((r) => r.id),
    priorRefs: runs.map(refText),
    replace: ref ?? null,
  };
  await reserve(intent);
  registered = undefined;
  let id;
  try {
    ({ workflow_run_id: id } = api(workflow + "/dispatches", {
      ref: branch,
      inputs: { scope },
    }));
    await bind(intent, id);
    const received = api(directRun({ id }));
    verifyRun(received, target);
    assert.equal(received.id, id);
    assert.ok(original(received, branch, scope));
    return result({ state: "dispatched", ...runRef(received) });
  } catch {
    return result({ state: "unknown", id: valid(id) ? id : undefined });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    assert.ok(process.platform !== "win32" && sameRepository());
    assert.equal(
      realpathSync(process.argv[1]),
      join(process.cwd(), "scripts/windows-build.mjs"),
    );
    assert.equal(
      execFileSync("git", ["--no-optional-locks", "status", "--porcelain"], {
        stdio: "pipe",
      }).length,
      0,
    );
    const result = await windowsBuild(
      commonDir(process.cwd()),
      process.argv.slice(2),
      github,
    );
    console.log(JSON.stringify(result));
    if (["unknown", "needs-review"].includes(result.state))
      process.exitCode = 2;
  } catch {
    console.error(
      "Windows build blocked. Check inputs, original registration, run and receipts. Do not redispatch.",
    );
    process.exitCode = 1;
  }
}
