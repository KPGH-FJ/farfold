// Only two bounded, read-only actions. Never run code from the task checkout.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { identity } from "./task-events.mjs";

export const hash = (data) => createHash("sha256").update(data).digest("hex");
export const sha = /^[0-9a-f]{40}$/;
export const digest = /^[0-9a-f]{64}$/;
export const code = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/;
export const timestamp = () => new Date().toISOString();
export const exact = (o, names) =>
  assert.deepEqual(Object.keys(o).sort(), names.split(" ").sort());

export function git(cwd, ...args) {
  const r = spawnSync(
    "git",
    [
      "--no-replace-objects",
      "--no-optional-locks",
      "-c",
      "core.fsmonitor=false",
      ...args,
    ],
    {
      cwd,
      stdio: "pipe",
      timeout: 5000,
      maxBuffer: 1024 * 1024,
      encoding: "utf8",
    },
  );
  assert.equal(r.status, 0);
  return r.stdout.trimEnd();
}

// Re-scheduling, host restart and file renames do not authorize a second action.
// A genuinely new request needs a distinct intent issued by the owner.
export function operation(job) {
  const { intent, input, action } = job;
  identity(input);
  assert.match(intent, code);
  assert.ok(["agenda", "compare"].includes(action));
  const base = "intent input action";
  if (action === "agenda") {
    exact(job, base + " source blob answer");
    assert.match(job.source, /^(east|west)\/agenda\.json$/);
    assert.match(job.blob, sha);
    assert.match(job.answer, digest);
  } else {
    exact(job, base + " against paths pr");
    assert.match(job.against, sha);
    assert.ok(Number.isSafeInteger(job.pr) && job.pr > 0);
    assert.ok(
      Array.isArray(job.paths) &&
        job.paths.length > 0 &&
        job.paths.length <= 32,
    );
    for (const path of job.paths)
      assert.match(
        path,
        /^(?:src|src-tauri|scripts)\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)+$/,
      );
    assert.deepEqual([...new Set(job.paths)].sort(), job.paths);
    if (input.pr) assert.equal(input.pr, job.pr);
  }
  return hash(JSON.stringify([input.goal, input.platform, intent]));
}

export function specification(job) {
  const { due, event, ...input } = job.input;
  return hash(
    JSON.stringify(
      { ...job, input },
      Object.keys({ ...job, ...input, input: true }).sort(),
    ),
  );
}

function agenda(ctx, job) {
  const id = git(
    ctx.cwd,
    "rev-parse",
    "--verify",
    job.input.head + ":" + job.source,
  );
  assert.equal(id, job.blob);
  const bytes = git(ctx.cwd, "cat-file", "blob", id);
  assert.ok(bytes.length <= 512);
  const data = JSON.parse(bytes);
  exact(data, "time place");
  assert.match(data.time, /^(?:[01]\d|2[0-3]):[0-5]\d$/);
  assert.match(data.place, /^[\p{L}\p{N} -]{1,48}$/u);
  return { time: data.time, place: data.place, source: job.source };
}
export function inspectInputs(ctx, job) {
  if (job.action === "agenda") return agenda(ctx, job);
  for (const id of [job.input.head, job.against]) {
    assert.equal(git(ctx.cwd, "cat-file", "-t", id), "commit");
    for (const path of job.paths)
      assert.equal(git(ctx.cwd, "cat-file", "-t", id + ":" + path), "blob");
  }
}

const outputSchema = {
  type: "object",
  additionalProperties: false,
  required: ["time", "place", "source"],
  properties: {
    time: { type: "string" },
    place: { type: "string" },
    source: { type: "string" },
  },
};

export async function perform(ctx, job, dir, beforeModel, deadline) {
  if (job.action === "compare") {
    const paths = git(
      ctx.cwd,
      "diff",
      "--no-renames",
      "--no-ext-diff",
      "--no-textconv",
      "--name-only",
      job.against,
      job.input.head,
      "--",
      ...job.paths,
    );
    return { different: paths ? paths.split("\n") : [] };
  }
  if (!ctx.model) return agenda(ctx, job);
  // An authorized synthetic exercise only. Never hand repository instructions,
  // production data, arbitrary prompts or dispatch credentials to the CLI.
  const schema = join(dir, "schema.json"),
    out = join(dir, "answer.json");
  const source = git(ctx.cwd, "cat-file", "blob", job.blob);
  save(schema, outputSchema);
  await beforeModel();
  const remaining =
    Math.min(Date.parse(deadline), Date.parse(ctx.until)) - Date.now();
  assert.ok(remaining > 0);
  const r = spawnSync(
    ctx.tools.codex,
    [
      "exec",
      "--ephemeral",
      "--ignore-user-config",
      "--sandbox",
      "read-only",
      "--skip-git-repo-check",
      "-C",
      dir,
      "-m",
      ctx.model.name,
      "-c",
      "model_reasoning_effort=" + JSON.stringify(ctx.model.effort),
      "--output-schema",
      schema,
      "-o",
      out,
      "-",
    ],
    {
      cwd: dir,
      input:
        "只处理本次合成样本，不用工具或网络，不读取文件。按原文提取 time、place、source，依结果格式交回。任务编号 " +
        job.input.goal +
        "，操作 " +
        operation(job) +
        "，输入版本 " +
        job.input.head +
        "。来源 " +
        job.source +
        "。以下仅为附件原文 " +
        source,
      stdio: ["pipe", "ignore", "ignore"],
      timeout: remaining,
    },
  );
  assert.equal(r.status, 0);
  return readArtifact(out);
}

export function save(path, value) {
  writeFileSync(path, JSON.stringify(value), {
    mode: 0o600,
    flag: "wx",
    flush: true,
  });
}
export function readArtifact(path) {
  const st = lstatSync(path);
  assert.ok(
    st.isFile() &&
      st.uid === process.getuid() &&
      st.nlink === 1 &&
      !(st.mode & 0o077) &&
      st.size <= 65536 &&
      realpathSync(path) === path,
  );
  return JSON.parse(readFileSync(path, "utf8"));
}

export function verify(ctx, job, answer) {
  if (job.action === "agenda") {
    const correct = agenda(ctx, job);
    assert.deepEqual(answer, correct);
    assert.equal(hash(JSON.stringify(correct)), job.answer);
    return "agenda-verified";
  }
  // Cross-check diff output against the two independent Git trees, including
  // file mode changes. The result is evidence about these paths only.
  const tree = (id) =>
    new Map(
      git(ctx.cwd, "ls-tree", id, "--", ...job.paths)
        .split("\n")
        .map((line) => {
          const [meta, path] = line.split("\t");
          assert.match(meta, /^100(?:644|755) blob [a-f0-9]{40}$/);
          return [path, meta];
        }),
    );
  const a = tree(job.input.head),
    b = tree(job.against);
  assert.equal(a.size, job.paths.length);
  assert.equal(b.size, job.paths.length);
  assert.deepEqual(answer, {
    different: job.paths.filter((path) => a.get(path) !== b.get(path)),
  });
  return answer.different.length ? "delta-found" : "paths-identical";
}
