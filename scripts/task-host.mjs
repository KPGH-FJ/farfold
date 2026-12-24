// Run only from the reviewed, dedicated checkout. Verify the installed tree
// before loading any dispatch code. An untrusted checkout is never an entry.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, existsSync, lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const cwd = dirname(dirname(fileURLToPath(import.meta.url)));
const input = () => JSON.parse(readFileSync(0, "utf8"));
const git = (...args) =>
  execFileSync(
    "/usr/bin/git",
    [
      "--no-optional-locks",
      "--no-replace-objects",
      "-c",
      "core.fsmonitor=false",
      ...args,
    ],
    { cwd, encoding: "utf8", stdio: "pipe", timeout: 10000 },
  ).trim();
function boundary() {
  assert.ok(typeof process.getuid === "function" && process.getuid() !== 0);
  assert.equal(process.cwd(), cwd);
  assert.ok(
    !Object.keys(process.env).some(
      (k) =>
        /^(GIT_(DIR|COMMON_DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|CONFIG|CONFIG_GLOBAL|CONFIG_SYSTEM|CONFIG_PARAMETERS)|NODE_OPTIONS|NODE_PATH)$/.test(
          k,
        ) && process.env[k],
    ),
  );
  for (const [k, v] of Object.entries(process.env))
    if (k.startsWith("GIT_CONFIG_KEY_"))
      assert.match(v, /^(http|credential)\./i);
  const st = lstatSync(cwd);
  assert.ok(
    st.uid === process.getuid() &&
      !(st.mode & 0o022) &&
      realpathSync(cwd) === cwd,
  );
  const root = realpathSync(
    git("rev-parse", "--path-format=absolute", "--git-common-dir"),
  );
  const config = join(root, "output/private/task-host/config.json");
  assert.equal(git("rev-parse", "--show-toplevel"), cwd);
  assert.equal(
    git("status", "--porcelain", "--untracked-files=all", "--", "scripts"),
    "",
  );
  if (existsSync(config)) {
    const file = lstatSync(config);
    assert.ok(
      file.isFile() &&
        file.nlink === 1 &&
        file.uid === process.getuid() &&
        !(file.mode & 0o077) &&
        realpathSync(config) === config,
    );
    const grant = JSON.parse(readFileSync(config, "utf8"));
    assert.equal(grant.cwd, cwd);
    if (grant.version !== git("rev-parse", "HEAD"))
      throw new Error("host-version-changed");
    const committed = git("ls-tree", "-r", "HEAD", "scripts");
    for (const row of committed.split("\n")) {
      const [meta, path] = row.split("\t");
      if (!path?.endsWith(".mjs") || path.includes(".test.")) continue;
      assert.match(meta, /^100(?:644|755) blob [a-f0-9]{40}$/);
      assert.equal(realpathSync(path), join(cwd, path));
      const data = readFileSync(path);
      const blob = createHash("sha1")
        .update("blob " + data.length + "\0")
        .update(data)
        .digest("hex");
      assert.equal(blob, meta.split(" ")[2]);
    }
  }
  return { cwd, root, config };
}

async function main() {
  const [cmd, ...options] = process.argv.slice(2);
  const base = boundary();
  const { configure, load, Halt } = await import("./task-host-config.mjs");
  const {
    status,
    enable,
    control,
    tick,
    execute,
    reconcile,
    cancel,
    recheck,
    retire,
  } = await import("./task-dispatch.mjs");
  const dry = options[0] === "--dry-run";
  if (dry) {
    assert.equal(cmd, "tick");
    options.shift();
  }
  if (options.length) assert.deepEqual(options, ["--config", base.config]);
  if (cmd === "compare") {
    // A read-only shadow observation before cutover. No host or queue writes.
    const job = input();
    assert.equal(job.action, "compare");
    const { operation, inspectInputs, perform, verify } =
      await import("./task-worker.mjs");
    const op = operation(job);
    inspectInputs(base, job);
    const result = await perform(base, job);
    return {
      readOnly: true,
      operation: op,
      head: job.input.head,
      against: job.against,
      verdict: verify(base, job, result),
      ...result,
    };
  }
  if (cmd === "configure") return configure(base, input());
  if (cmd === "handoff") {
    const { handoff } = await import("./task-handoff.mjs");
    return handoff(base, input());
  }
  const inspection = ["doctor", "status"].includes(cmd);
  if (!existsSync(base.config) && inspection) {
    const { command } = await import("./task-followup.mjs");
    const { pending } = await command(base.root, "show");
    return {
      active: false,
      reason: "no-configuration",
      version: git("rev-parse", "HEAD"),
      external: pending.map((j) => ({
        goal: j.input.goal,
        owner: j.owner,
        kind: j.input.kind,
        due: j.input.due,
        state: j.state,
      })),
      includesLegacySchedules: false,
    };
  }
  const ctx = await load(base);
  if (inspection) return status(ctx, cmd === "doctor");
  if (cmd === "retire") return retire(ctx);
  if (cmd === "enable") return enable(ctx);
  if (cmd === "tick") return tick(ctx, dry);
  if (cmd === "work") return execute(ctx, input());
  if (cmd === "recheck") return recheck(ctx, input());
  if (cmd === "cancel") return cancel(ctx, input());
  if (cmd === "recover") return reconcile(ctx, input());
  if (["pause", "resume", "disable"].includes(cmd)) return control(ctx, cmd);
  throw new Halt("unknown-command");
}
try {
  process.umask(0o077);
  console.log(JSON.stringify(await main()));
} catch (e) {
  // No raw tool output, prompts, paths, claim credentials or shell errors.
  const reason =
    e.code === "EEXIST"
      ? "busy-or-already-exists"
      : e.message === "host-version-changed" ||
          e.constructor.name === "Halt" ||
          /^launch-[a-z-]+$/.test(e.message)
        ? e.message
        : "check-entry-config-or-state";
  console.error(JSON.stringify({ reason }));
  process.exitCode = 1;
}
