import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
  mkdirSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { receiptRoot } from "./receipt-directory.fixture.mjs";
import { windowsBuild } from "./windows-build.mjs";

const roots = [];
afterEach(() => {
  for (const dir of roots.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
const head = execFileSync("git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const file = ".github/workflows/windows.yml";
const blob = execFileSync("git", ["rev-parse", "HEAD:" + file], {
  encoding: "utf8",
}).trim();
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const full = "Full",
  life = "InstallLifecycle";
const branch = "codex/synthetic";
const actor = { login: "flynvn" };
const repository = { full_name: "KPGH-FJ/farfold" };
const workflow = { id: 77, path: file, state: "active" };
const run = (id, scope = full) => ({
  id,
  head_sha: head,
  head_branch: branch,
  repository,
  actor,
  workflow_id: workflow.id,
  path: file,
  run_attempt: 1,
  event: "workflow_dispatch",
  status: "in_progress",
  conclusion: null,
  created_at: new Date().toISOString(),
  run_started_at: new Date(Date.now() - 5000).toISOString(),
  scope,
});
const page = (key, rows) => ({ total_count: rows.length, [key]: rows });
const buildStep = "Build unsigned per-user installer";
const lifeStep = "Build and bind the explicit installation lifecycle candidate";
const keep = "Keep unsigned build artifact";
const install =
  "Verify per-user installation and uninstall data retention without App launch";
const receiptStep = "Keep explicit installation lifecycle receipts";

function jobs(r) {
  const lifecycle = r.scope === life;
  return ["frontend", "rust", "verify", "installer"].map((name) => ({
    name,
    run_id: r.id,
    head_sha: r.head_sha,
    run_attempt: r.run_attempt,
    status: lifecycle && name !== "installer" ? "completed" : r.status,
    started_at: r.run_started_at,
    completed_at: r.created_at,
    conclusion: name === "installer" || !lifecycle ? r.conclusion : "skipped",
    steps:
      name === "installer"
        ? [buildStep, lifeStep, keep, install, receiptStep].map((name) => ({
            name,
            conclusion:
              name === keep || (name !== buildStep) === lifecycle
                ? r.conclusion
                : "skipped",
          }))
        : [],
  }));
}

function sample() {
  const root = receiptRoot(roots);
  const f = {
    root,
    runs: [],
    artifacts: [],
    dispatches: [],
    actor,
    branchHead: head,
    jobs,
  };
  function api(path, body) {
    if (path === "user") return f.actor;
    if (path === `git/ref/heads/${branch}`)
      return {
        ref: "refs/heads/" + branch,
        object: { type: "commit", sha: f.branchHead },
      };
    if (path === `contents/${file}?ref=${head}`)
      return { sha: f.blob ?? blob, type: "file", path: file };
    if (path === "actions/workflows/windows.yml") return workflow;
    if (
      path ===
      `actions/workflows/windows.yml/runs?event=workflow_dispatch&head_sha=${head}&per_page=100`
    )
      return { ...page("workflow_runs", f.runs), ...f.page };
    if (path === "actions/workflows/windows.yml/dispatches") {
      f.dispatches.push(body);
      if (f.drop) throw Error("lost");
      return { workflow_run_id: 100 + f.dispatches.length };
    }
    for (const r of f.runs) {
      const route = "actions/runs/" + r.id;
      if (path === route) return { ...r, ...f.direct };
      if (path === route + `/attempts/${r.run_attempt}/jobs?per_page=100`)
        return page("jobs", f.jobs(r));
      if (path === route + "/artifacts?per_page=100")
        return page("artifacts", f.artifacts);
    }
    for (const a of f.artifacts)
      if (path === `actions/artifacts/${a.id}/zip`) {
        if (f.timeout)
          throw Object.assign(new Error("private"), { code: "ETIMEDOUT" });
        const bytes = readFileSync(join(root, a.id + ".zip"));
        if (f.changeArchive) a.id++;
        return bytes;
      }
    if (
      path === "actions/runs/" + (100 + f.dispatches.length) &&
      f.dispatches.length
    )
      return {
        ...run(100 + f.dispatches.length, f.dispatches.at(-1).inputs.scope),
        ...f.received,
      };
    throw Error("unexpected request " + path);
  }
  f.call = (mode = "dispatch", scope = full, ...rest) =>
    windowsBuild(root, [mode, head, branch, scope, ...rest], api);
  return f;
}

const testLead = it.skipIf(process.platform === "win32");
testLead(
  "requires the exact workflow, branch head, actor, input and complete scan before a POST",
  async () => {
    for (const change of [
      { branchHead: "a".repeat(40) },
      { blob: "b".repeat(40) },
      { actor: { login: "other" } },
      { page: { total_count: 2 } },
    ]) {
      const f = Object.assign(sample(), change);
      await expect(f.call()).rejects.toThrow();
      expect(f.dispatches).toEqual([]);
    }
    const f = sample();
    await expect(f.call("dispatch", "typo")).rejects.toThrow();
    expect(f.dispatches).toEqual([]);
  },
);
testLead(
  "reserves once across concurrent callers, follows a running original, separates actual scope",
  async () => {
    const f = sample();
    expect((await f.call("check")).state).toBe("available");
    expect(existsSync(join(f.root, "output"))).toBe(false);
    const result = await Promise.allSettled([f.call(), f.call()]);
    expect(result.filter((r) => r.value?.state === "dispatched")).toHaveLength(
      1,
    );
    expect(f.dispatches).toEqual([{ ref: branch, inputs: { scope: full } }]);
    expect((await f.call()).state).toBe("unknown");
    f.runs.push(run(101));
    expect(await f.call()).toMatchObject({
      state: "follow",
      id: 101,
      attempt: 1,
    });
    expect(f.dispatches).toHaveLength(1);
    f.runs[0].status = "completed";
    f.runs[0].conclusion = "failure";
    expect((await f.call()).state).toBe("needs-review");
    expect((await f.call("dispatch", life)).state).toBe("dispatched");
    expect(f.dispatches).toEqual([
      { ref: branch, inputs: { scope: full } },
      { ref: branch, inputs: { scope: life } },
    ]);
  },
);
testLead(
  "does not retry a lost dispatch even after the candidate appears",
  async () => {
    const f = sample();
    f.drop = true;
    expect((await f.call()).state).toBe("unknown");
    f.drop = false;
    expect((await f.call()).state).toBe("unknown");
    f.runs.push(run(101));
    expect((await f.call()).state).toBe("unknown");
    expect(f.dispatches).toHaveLength(1);
    expect((await f.call("bind", full, "101/1")).state).toBe("follow");
    expect((await f.call()).state).toBe("follow");
    expect(f.dispatches).toHaveLength(1);
  },
);
testLead(
  "refuses to bind an old run, a different actor or an ambiguous response",
  async () => {
    const f = sample();
    f.drop = true;
    f.runs.push({
      ...run(99, life),
      status: "completed",
      conclusion: "failure",
    });
    await f.call();
    await expect(f.call("bind", full, "99/1")).rejects.toThrow();
    f.runs.push({ ...run(100), actor: { login: "other" } });
    await expect(f.call("bind", full, "100/1")).rejects.toThrow();
    f.runs.push(run(101), run(102));
    await expect(f.call("bind", full, "101/1")).rejects.toThrow();
    expect(f.dispatches).toHaveLength(1);
  },
);

testLead.each([
  { actor: null },
  { head_branch: null },
  { created_at: null },
  { created_at: "2026" },
])(
  "keeps an incomplete sibling frozen after a lost response: %o",
  async (missing) => {
    const f = sample();
    f.drop = true;
    await f.call();
    f.runs.push(run(101), { ...run(102), ...missing });
    await expect(f.call("bind", full, "101/1")).rejects.toThrow();
    expect(await f.call("check")).toMatchObject({ state: "unknown" });
    expect((await f.call()).state).toBe("unknown");
    expect(f.dispatches).toHaveLength(1);
  },
);

testLead(
  "rechecks sibling identity before binding a lost response",
  async () => {
    const f = sample();
    f.drop = true;
    await f.call();
    const sibling = run(102);
    f.runs.push(run(101), { ...sibling, head_branch: "other" });
    let scans = 0;
    f.page = {
      get workflow_runs() {
        return ++scans === 1 ? f.runs : [f.runs[0], sibling];
      },
    };
    await expect(f.call("bind", full, "101/1")).rejects.toThrow();
    expect((await f.call("check")).state).toBe("unknown");
    expect(f.dispatches).toHaveLength(1);
  },
);

testLead(
  "rejects late-indexed old runs, rerun ambiguity and changed direct evidence after response loss",
  async () => {
    const f = sample();
    f.drop = true;
    await f.call();
    f.runs.push({
      ...run(77),
      created_at: new Date(Date.now() - 35000).toISOString(),
      status: "completed",
      conclusion: "failure",
    });
    await expect(f.call("bind", full, "77/1")).rejects.toThrow();
    expect((await f.call("replace", full, "77/1")).state).toBe("unknown");
    f.runs = [{ ...run(99), run_attempt: 2 }, run(100)];
    await expect(f.call("bind", full, "100/1")).rejects.toThrow();
    f.runs.shift();
    f.direct = { run_attempt: 2 };
    await expect(f.call("bind", full, "100/1")).rejects.toThrow();
    expect((await f.call()).state).toBe("unknown");
    expect(f.dispatches).toHaveLength(1);
  },
);

testLead(
  "only binds unambiguous scopes after both responses are lost",
  async () => {
    const f = sample();
    f.drop = true;
    expect((await f.call()).state).toBe("unknown");
    expect((await f.call("dispatch", life)).state).toBe("unknown");
    f.runs.push(run(101), run(102, life));
    await expect(f.call("bind", full, "101/1")).rejects.toThrow();
    Object.assign(f.runs[1], { status: "completed", conclusion: "failure" });
    expect((await f.call("bind", full, "101/1")).state).toBe("follow");
    expect((await f.call("bind", life, "102/1")).state).toBe("needs-review");
    expect(f.dispatches).toHaveLength(2);
  },
);

testLead(
  "checks explicit response input and keeps following the registered run over a new candidate",
  async () => {
    const f = sample();
    f.received = { inputs: { scope: life } };
    expect((await f.call()).state).toBe("unknown");
    f.runs.push({ ...run(101), inputs: { scope: life } });
    expect((await f.call()).state).toBe("unknown");
    expect(f.dispatches).toHaveLength(1);
    const g = sample();
    await g.call();
    g.runs.push(run(101), { ...run(102), head_branch: "other" });
    expect(await g.call("check")).toMatchObject({ state: "follow", id: 101 });
    expect(g.dispatches).toHaveLength(1);
  },
);

testLead(
  "never silently follows a changed attempt or branch after registration",
  async () => {
    const f = sample();
    expect((await f.call()).state).toBe("dispatched");
    f.runs.push({ ...run(101), run_attempt: 2 });
    expect((await f.call()).state).toBe("unknown");
    f.runs[0] = { ...run(101), head_branch: "other" };
    expect((await f.call()).state).toBe("unknown");
    expect(f.dispatches).toHaveLength(1);
  },
);

testLead(
  "prioritizes an older active original over a newer package; checks differing scope independently",
  async () => {
    const f = successful(full);
    f.runs.push(run(44));
    expect(await f.call()).toMatchObject({
      state: "follow",
      id: 44,
      scopeConfirmed: true,
    });
    expect((await f.call("dispatch", life)).state).toBe("dispatched");
    expect(f.dispatches).toEqual([{ ref: branch, inputs: { scope: life } }]);
  },
);
function successful(scope) {
  const f = sample();
  const r = { ...run(47, scope), status: "completed", conclusion: "success" };
  f.runs.push(r);
  const id = () => 20 + f.artifacts.length;
  const pack = (name, files) => {
    const path = join(f.root, id() + ".zip");
    execFileSync("/usr/bin/zip", ["-q", path, ...files], { cwd: f.root });
    const zip = readFileSync(path);
    f.artifacts.push({
      id: id(),
      name,
      digest: "sha256:" + digest(zip),
      size_in_bytes: zip.length,
      expired: false,
      created_at: r.created_at,
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      workflow_run: { id: r.id, head_sha: r.head_sha },
    });
  };
  const config = JSON.parse(
    execFileSync("git", ["show", head + ":src-tauri/tauri.conf.json"], {
      encoding: "utf8",
    }),
  );
  const exe = `Farfold_${config.version}_x64-setup.exe`;
  writeFileSync(join(f.root, exe), "synthetic-package");
  pack("farfold-windows-x64-unsigned", [exe]);
  if (scope === life) {
    const files = [];
    const add = (key, value) => {
      const bytes = JSON.stringify(value);
      files.push(key + ".json");
      writeFileSync(join(f.root, key + ".json"), bytes);
      return digest(bytes);
    };
    const origin = { sourceHead: head, scope };
    const program = digest("synthetic-image");
    const inputsAfterSha256 = add("inputs-after", { demo: "case" });
    const selectionSha256 = add("build-selection", {
      ...origin,
      identifier: config.identifier,
      version: config.version,
      definitions: {
        PRODUCTNAME: "Farfold",
        BUNDLEID: config.identifier,
        VERSION: config.version,
        MAINBINARYNAME: "farfold",
        ARCH: "x64",
        INSTALLMODE: "currentUser",
      },
      installerSha256: digest("synthetic-package"),
      bundledMainImageSha256: program,
      inputsBeforeSha256: add("inputs-before", { demo: "case" }),
      inputsAfterSha256,
    });
    add("installed-images", {
      main: { sha256: program },
      expectedBundledMainSha256: program,
    });
    add("build.result", {
      ...origin,
      passed: true,
      naturalBuildExitCode: 0,
      preprocessNaturalExitCode: 0,
      sourceInputsStable: true,
      finishedAtUtc: r.run_started_at,
    });
    add("lifecycle.result", {
      ...origin,
      passed: true,
      selectionSha256,
      inputsAfterSha256,
      AppOrAgentLaunchRequested: false,
      startedAtUtc: r.created_at,
    });
    pack("farfold-windows-install-lifecycle-47-1", files);
  }
  return f;
}

testLead(
  "checks both lifecycle archives against the package, attempt, source and image; never substitutes Full",
  async () => {
    const f = successful(life);
    const checked = await f.call("dispatch", life);
    expect(checked).toMatchObject({
      id: 47,
      attempt: 1,
      state: "reuse",
      platform: "windows-x64",
      scope: life,
      build: {
        sourceCommit: head,
        binarySha256: digest("synthetic-image"),
        installerSha256: digest("synthetic-package"),
      },
    });
    expect(checked.artifacts).toHaveLength(2);
    expect(f.dispatches).toEqual([]);
    expect((await f.call("dispatch", full)).state).toBe("dispatched");
    expect(f.dispatches).toEqual([{ ref: branch, inputs: { scope: full } }]);
  },
);
testLead(
  "Full only reuses a verified engineering and unsigned installer result",
  async () => {
    const f = successful(full);
    const checked = await f.call();
    expect(checked).toMatchObject({
      id: 47,
      attempt: 1,
      state: "reuse",
      scope: full,
      installerSha256: digest("synthetic-package"),
    });
    expect(checked.build).toBeUndefined();
    expect(f.dispatches).toEqual([]);
  },
);
testLead(
  "blocks mismatched run and receipt, stale attempt and altered archive",
  async () => {
    const f = successful(life);
    for (const change of [
      { workflow_run: { id: 91, head_sha: head } },
      { created_at: "2021-01-01T00:00:00Z" },
      { digest: "sha256:" + digest("other") },
    ]) {
      const saved = f.artifacts[0];
      f.artifacts[0] = { ...saved, ...change };
      await expect(f.call("dispatch", life)).rejects.toThrow();
      f.artifacts[0] = saved;
    }
    f.jobs = (r) => jobs(r).map((j) => ({ ...j, run_attempt: 2 }));
    await expect(f.call("dispatch", life)).rejects.toThrow();
    f.jobs = (r) =>
      jobs(r).map((j) =>
        j.name === "rust" ? { ...j, conclusion: "success" } : j,
      );
    await expect(f.call("dispatch", life)).rejects.toThrow();
    f.jobs = jobs;
    f.artifacts[1].name = "farfold-windows-install-lifecycle-47-2";
    expect((await f.call("dispatch", life)).state).toEqual("needs-review");
    expect(f.dispatches).toHaveLength(0);
  },
);
testLead(
  "never auto-replaces expired packages; explicit replacement also needs an exact original and one reservation",
  async () => {
    const f = successful(full);
    f.artifacts[0].expired = true;
    expect(await f.call()).toMatchObject({
      state: "needs-review",
      reason: "expired-artifact",
    });
    await expect(f.call("replace", full, "47/2")).rejects.toThrow();
    expect(f.dispatches).toHaveLength(0);
    expect((await f.call("replace", full, "47/1")).state).toBe("dispatched");
    expect((await f.call("replace", full, "47/1")).state).toBe("unknown");
    expect(f.dispatches).toHaveLength(1);
  },
);
testLead(
  "follows a queued direct-button run without guessing scope and refuses mismatched dispatch readback",
  async () => {
    const f = sample();
    f.runs.push({ ...run(70), status: "queued" });
    f.jobs = () => [];
    expect(await f.call("dispatch", life)).toMatchObject({
      state: "follow",
      scopeConfirmed: false,
      id: 70,
    });
    expect(f.dispatches).toHaveLength(0);
    const other = sample();
    other.received = { head_sha: "d".repeat(40) };
    expect(await other.call()).toMatchObject({ state: "unknown", id: 101 });
    expect((await other.call()).state).toBe("unknown");
    expect(other.dispatches).toHaveLength(1);
  },
);

testLead(
  "CLI uses a private Git common directory, one versioned dispatch and readback after restart",
  async () => {
    const root = receiptRoot(roots),
      cwd = join(root, "checkout"),
      bin = join(root, "bin");
    mkdirSync(cwd);
    mkdirSync(bin);
    mkdirSync(join(cwd, "scripts"));
    for (const name of [
      "windows-build",
      "record-delivery-build",
      "private-evidence",
      "acceptance-current",
      "acceptance-receipts",
      "task-scenarios",
      "task-intake",
      "delivery-attempt",
      "delivery-runner",
    ]) {
      const module = "scripts/" + name + ".mjs";
      cpSync(module, join(cwd, module));
    }
    mkdirSync(join(cwd, ".github/workflows"), { recursive: true });
    cpSync(file, join(cwd, file));
    const git = (...args) =>
      execFileSync("git", args, {
        cwd,
        env: { HOME: root, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1" },
        encoding: "utf8",
      }).trim();
    git("init", "-q");
    git("add", "scripts", file);
    git(
      "-c",
      "user.name=sample",
      "-c",
      "user.email=sample@example.invalid",
      "commit",
      "-qm",
      "isolated fixture",
    );
    const target = git("rev-parse", "HEAD");
    const r = { ...run(63), head_sha: target, path: file + "@" + branch };
    symlinkSync("/usr/bin/git", join(bin, "git"));
    // The child's PATH contains only this fixture and the Git binary. The new
    // test repository has no remote and never shares state with the real one.
    const fake = `#!${process.execPath}
 const assert=require("node:assert/strict"), fs=require("node:fs");
 const [, , api,flag,host,h,version,url,...tail]=process.argv;
 assert.deepEqual([api,flag,host,h,version],["api","--hostname","github.com","-H","X-GitHub-Api-Version: 2026-03-10"]);
 const posts="../posts",r=${JSON.stringify(r)}, base="repos/KPGH-FJ/farfold/";
 const existing=fs.existsSync(posts);
 const routes={
   user:{login:"flynvn"},
   [base+"contents/${file}?ref=${target}"]:{sha:"${blob}",type:"file",path:"${file}"},
   [base+"actions/workflows/windows.yml"]:${JSON.stringify(workflow)},
   [base+"actions/workflows/windows.yml/runs?event=workflow_dispatch&head_sha=${target}&per_page=100"]:{total_count:existing?1:0,workflow_runs:existing?[r]:[]},
   [base+"git/ref/heads/${branch}"]:{ref:"refs/heads/${branch}",object:{type:"commit",sha:"${target}"}},
   [base+"actions/runs/63"]:r,
   [base+"actions/runs/63/attempts/1/jobs?per_page=100"]:${JSON.stringify(page("jobs", jobs(r)))}
 };
 if(url===base+"actions/workflows/windows.yml/dispatches"){
    assert.deepEqual(tail,["--method","POST","--input","-"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(0)),{ref:"${branch}",inputs:{scope:"Full"}});
    fs.appendFileSync(posts,"x");
    console.log(JSON.stringify({workflow_run_id:63}));
 }else{
    assert.deepEqual(tail,[]);
    assert.ok(Object.hasOwn(routes,url));
    console.log(JSON.stringify(routes[url]));
 }`;
    writeFileSync(join(bin, "gh"), fake, { mode: 0o700 });
    const runCli = (mode) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          ["scripts/windows-build.mjs", mode, target, branch, full],
          {
            cwd,
            env: { PATH: bin, HOME: root, GIT_CONFIG_NOSYSTEM: "1" },
            stdio: "pipe",
          },
        ),
      );
    expect(runCli("check").state).toBe("available");
    expect(runCli("dispatch")).toMatchObject({
      state: "dispatched",
      id: 63,
      attempt: 1,
    });
    expect(runCli("dispatch")).toMatchObject({
      state: "follow",
      id: 63,
      attempt: 1,
    });
    expect(readFileSync(join(root, "posts"), "utf8")).toEqual("x");
  },
  20000,
);

async function beforeSend(legacy = false, previous = [], replacement = false) {
  const f = sample();
  const { state, ...target } = await f.call("check");
  expect(state).toBe("available");
  const { workflowId, ...key } = target;
  const folder = join(
    f.root,
    "output/private/windows-build",
    digest(JSON.stringify(key)),
  );
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const gate = replacement ? 2 : 0;
  if (replacement) {
    const original = JSON.stringify({
      target,
      branch,
      at: Date.now() - 86400001,
      previous: [],
      replace: null,
    });
    writeFileSync(join(folder, "0.json"), original, { mode: 0o600 });
    writeFileSync(
      join(folder, "1.json"),
      JSON.stringify({ claim: digest(original), id: 47, attempt: 1 }),
      { mode: 0o600 },
    );
  }
  const intent = {
    target,
    branch,
    at: Date.now() - 86400000,
    previous,
    priorRefs: previous.map((id) => id + "/1"),
    replace: replacement ? "47/1" : null,
    ...(!legacy && { gate }),
  };
  const data = JSON.stringify(intent);
  writeFileSync(join(folder, gate + ".json"), data, { mode: 0o600 });
  const ref = digest(data);
  const review = JSON.stringify({
    claim: ref,
    head,
    branch,
    scope: full,
    outcome: "not-sent",
    authorized: true,
  });
  const proof = join(
    f.root,
    "output/private/windows-build",
    "review-" + ref + ".json",
  );
  writeFileSync(proof, review, { mode: 0o600 });
  return { f, folder, ref, data, proof, sha: digest(review) };
}

testLead(
  "requires explicit authorization tied to an unopened dispatch and preserves both records",
  async () => {
    const { f, folder, ref, data, sha } = await beforeSend();
    expect(await f.call("check")).toMatchObject({
      state: "unknown",
      pendingClaim: ref,
    });
    expect((await f.call()).state).toBe("unknown");
    await expect(f.call("void", full, ref)).rejects.toThrow();
    await expect(f.call("void", full, "0".repeat(64), sha)).rejects.toThrow();
    f.runs.push(run(100));
    await expect(f.call("void", full, ref, sha)).rejects.toThrow();
    f.runs = [];
    expect((await f.call("void", full, ref, sha)).state).toBe("voided");
    expect(readFileSync(join(folder, "0.json"), "utf8")).toBe(data);
    expect(
      JSON.parse(readFileSync(join(folder, "1.json"), "utf8")),
    ).toMatchObject({
      claim: ref,
      phase: "voided",
      review: sha,
      actor: "flynvn",
    });
    expect(() =>
      writeFileSync(join(folder, "1.json"), "sending", { flag: "wx" }),
    ).toThrow();
    await expect(f.call("void", full, ref, sha)).rejects.toThrow();
    expect((await f.call("check")).state).toBe("available");
    expect(f.dispatches).toHaveLength(0);
    expect((await f.call()).state).toBe("dispatched");
    expect(f.dispatches).toHaveLength(1);
  },
);
testLead(
  "cannot void legacy claims or cross a durable sending record even if no run is visible",
  async () => {
    for (const legacy of [true, false]) {
      const { f, folder, ref, sha } = await beforeSend(legacy);
      if (!legacy)
        writeFileSync(
          join(folder, "1.json"),
          JSON.stringify({ claim: ref, phase: "sending" }),
          { mode: 0o600 },
        );
      expect((await f.call("check")).pendingClaim).toBeUndefined();
      await expect(f.call("void", full, ref, sha)).rejects.toThrow();
      expect((await f.call()).state).toBe("unknown");
      expect(f.dispatches).toHaveLength(0);
    }
  },
);

testLead(
  "rejects an unrelated review, a changed review and a rerun under the same run number",
  async () => {
    const { f, proof, ref, sha } = await beforeSend(false, [47]);
    f.runs = [{ ...run(47), run_attempt: 2 }];
    await expect(f.call("void", full, ref, sha)).rejects.toThrow();
    f.runs = [run(47)];
    await expect(f.call("void", full, ref, "e".repeat(64))).rejects.toThrow();
    const other = JSON.stringify({
      ...JSON.parse(readFileSync(proof, "utf8")),
      scope: life,
    });
    writeFileSync(proof, other);
    await expect(f.call("void", full, ref, digest(other))).rejects.toThrow();
    expect((await f.call()).state).toBe("unknown");
    expect(f.dispatches).toHaveLength(0);
  },
);

testLead(
  "preserves the original binding after voiding an unsent replacement",
  async () => {
    const { f, ref, sha } = await beforeSend(false, [47], true);
    f.runs = [{ ...run(47), status: "completed", conclusion: "failure" }];
    expect((await f.call("void", full, ref, sha)).state).toBe("voided");
    expect(await f.call("check")).toMatchObject({
      state: "needs-review",
      id: 47,
    });
    f.runs = [];
    expect(await f.call()).toMatchObject({ state: "unknown", id: 47 });
    expect(f.dispatches).toHaveLength(0);
  },
);

testLead.each([full, life])(
  "a download timeout freezes the original %s archive without redispatch or scope change",
  async (scope) => {
    const f = successful(scope);
    f.timeout = true;
    for (const action of ["check", "dispatch", "replace"]) {
      expect(
        await f.call(action, scope, ...(action === "replace" ? ["47/1"] : [])),
      ).toMatchObject({
        state: "unknown",
        id: 47,
        attempt: 1,
        scope,
        reason: "download-timeout",
        artifacts: [
          { id: 20, digest: f.artifacts[0].digest },
          ...f.artifacts.slice(1).map(({ id, digest }) => ({ id, digest })),
        ],
      });
    }
    f.timeout = false;
    expect(await f.call("check", scope)).toMatchObject({
      state: "reuse",
      id: 47,
      attempt: 1,
    });
    expect(f.dispatches).toHaveLength(0);
  },
);

testLead(
  "rejects a changed source, attempt or archive after reading the download",
  async () => {
    for (const change of [
      { direct: { head_branch: "other" } },
      { direct: { actor: { login: "other" } } },
      { direct: { inputs: { scope: life } } },
      { direct: { run_attempt: 2 } },
      { changeArchive: true },
      { jobs: (r) => jobs(r).map((j) => ({ ...j, run_attempt: undefined })) },
    ]) {
      const f = Object.assign(successful(full), change);
      await expect(f.call()).rejects.toThrow();
      expect(f.dispatches).toHaveLength(0);
    }
  },
);
