// One bounded, synthetic process exercise. Never touch a real repository,
// service, app, model, installed scheduler or existing task directory.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

// Exercise exactly the non-interactive bootstrap environment, including when
// Vitest injects a module search path for its own worker.
const environment = () => ({
  PATH: [
    process.execPath.slice(0, process.execPath.lastIndexOf("/")),
    "/usr/bin",
    "/bin",
  ].join(":"),
  HOME: process.env.HOME,
});
const clock = () => new Date().toISOString();
const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function sample(cwd, options = {}) {
  assert.ok(
    !Object.keys(process.env).some((k) =>
      /^GIT_(DIR|COMMON_DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/.test(
        k,
      ),
    ),
  );
  const git = (...args) => {
    const r = spawnSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "user.name=Example",
        "-c",
        "user.email=sample@example.invalid",
        "-c",
        "commit.gpgSign=false",
        ...args,
      ],
      { cwd, env: environment(), stdio: "pipe", encoding: "utf8" },
    );
    assert.equal(r.status, 0);
    return r.stdout.trim();
  };
  function run(command, data, fail = false, script = "task-host") {
    const result = spawnSync(
      process.execPath,
      ["scripts/" + script + ".mjs", ...command.split(" ")],
      {
        cwd,
        env: environment(),
        stdio: "pipe",
        input: JSON.stringify(data),
        encoding: "utf8",
        timeout: 20000,
      },
    );
    assert.equal(result.status, fail ? 1 : 0, result.stderr || result.stdout);
    return JSON.parse(fail ? result.stderr : result.stdout);
  }
  const privateDir = join(cwd, ".git/output/private");
  const cursor = join(privateDir, "task-followup/cursor.json");
  const read = () => JSON.parse(readFileSync(cursor, "utf8"));
  const follow = (cmd, data, fail) => run(cmd, data, fail, "task-followup");
  assert.equal(readdirSync(cwd).length, 0);
  mkdirSync(join(cwd, "scripts"));
  for (const name of readdirSync("scripts").filter(
    (n) => n.endsWith(".mjs") && !n.includes(".test."),
  ))
    copyFileSync(join("scripts", name), join(cwd, "scripts", name));
  git("init", "-q", "--template=");
  assert.equal(
    realpathSync(git("rev-parse", "--absolute-git-dir")),
    join(cwd, ".git"),
  );
  for (const [side, time, place] of [
    ["east", "15:30", "青竹厅"],
    ["west", "09:00", "白云厅"],
  ]) {
    mkdirSync(join(cwd, side));
    writeFileSync(
      join(cwd, side, "agenda.json"),
      JSON.stringify({ time, place }),
    );
  }
  const expectation = {
    time: "15:30",
    place: "青竹厅",
    source: "east/agenda.json",
  };
  writeFileSync(join(cwd, ".git/expected.json"), JSON.stringify(expectation), {
    mode: 0o600,
  });
  git("add", "scripts", "west", "east");
  git("commit", "-qm", "isolated sample");
  const version = git("rev-parse", "HEAD");
  follow("init");
  const due = new Date(Date.now() + (options.delay ?? -1000)).toISOString();
  const job = {
    intent: "read-selected",
    input: {
      goal: "P01",
      head: version,
      kind: "deadline",
      platform: "sample",
      due,
    },
    action: "agenda",
    source: expectation.source,
    blob: git("rev-parse", version + ":" + expectation.source),
    answer: hash(expectation),
  };
  const config = {
    version,
    until: new Date(Date.now() + 600000).toISOString(),
    interval: 60,
    mode: "isolated",
    host: "manual",
    tools: {
      node: process.execPath,
      git: "/usr/bin/git",
      corepack: null,
      gh: null,
      codex: null,
    },
    limit: 3,
    maxSeconds: 30,
    minFreeMiB: 128,
    owner: "lead",
    grant: "sample",
    model: null,
    jobs: [job],
  };
  const setup = () => {
    run("configure", config);
    return run("enable");
  };
  return {
    read,
    run,
    follow,
    setup,
    cursor,
    cwd,
    privateDir,
    job,
    config,
    git,
  };
}

export function race(cwd) {
  return Promise.all(
    [1, 2].map(
      () =>
        new Promise((resolve, reject) => {
          const child = spawn(
            process.execPath,
            ["scripts/task-host.mjs", "tick"],
            { cwd, env: environment(), stdio: ["ignore", "pipe", "pipe"] },
          );
          let out = "";
          for (const stream of [child.stdout, child.stderr])
            stream.on("data", (chunk) => (out += chunk));
          child.on("error", reject);
          child.on("close", (code) => {
            try {
              const response = JSON.parse(out);
              if (code !== 0)
                assert.equal(response.reason, "busy-or-already-exists");
              resolve(response);
            } catch (e) {
              reject(e);
            }
          });
        }),
    ),
  );
}

export async function demo(cwd) {
  const s = sample(cwd, { delay: 2400 });
  const registration = s.setup();
  // The registrar has exited. This external observer, not the registrar,
  // owns the timer. It is a process substitute, not a Codex session.
  const registrarExited = clock();
  assert.ok(registrarExited < s.job.input.due);
  const before = s.run("status");
  assert.equal(registration.managed, false);
  assert.ok(before.reasons.includes("no-external-host"));
  await delay(Math.max(0, Date.parse(s.job.input.due) - Date.now() + 5));
  const triggered = clock(),
    wakes = await race(cwd);
  const replay = s.run("tick");
  const status = s.run("status");
  const j = s.read().jobs[0],
    h = j.host.history[0];
  assert.equal(j.state, "done");
  assert.deepEqual(
    [status.claims, status.actions, status.results, status.modelIntents],
    [1, 1, 1, 0],
  );
  const receipt = JSON.parse(
    readFileSync(join(cwd, ".git", j.host.result.evidence), "utf8"),
  );
  assert.deepEqual(
    receipt.answer,
    JSON.parse(readFileSync(join(cwd, ".git/expected.json"), "utf8")),
  );
  assert.ok(
    registrarExited < triggered &&
      triggered <= h.claimedAt &&
      h.claimedAt <= h.startedAt &&
      h.startedAt <= j.closedAt,
  );
  s.run("pause");
  const paused = s.run("tick");
  s.run("resume");
  s.run("disable");
  const stopped = s.run("tick");
  assert.equal(paused.reason, "paused");
  assert.equal(stopped.reason, "not-enabled");
  assert.equal(s.read().schema, 2);
  assert.equal(s.follow("show").pending.length, 0);
  return {
    kind: "synthetic-processes",
    registered: j.registeredAt,
    registrarExited,
    due: s.job.input.due,
    triggered,
    wakes,
    replay,
    operation: j.host.op,
    worker: h,
    verifiedAt: j.host.result.verifiedAt,
    closedAt: j.closedAt,
    counts: {
      checks: s.read().host.checks,
      actions: status.actions,
      claims: status.claims,
      results: status.results,
      models: status.modelIntents,
    },
    paused,
    stopped,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.umask(0o077);
  const root = mkdtempSync(join(realpathSync(tmpdir()), "farfold-host-"));
  const report = await demo(root);
  writeFileSync(join(root, ".git/demo.json"), JSON.stringify(report), {
    mode: 0o600,
    flag: "wx",
  });
  console.log(JSON.stringify({ ...report, root }));
}
