// One disposable worker. Both runs exercise the unchanged reference harness.
// No artifact, reuse, installation or PR evidence is produced by this probe.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const stages = [
  ...Array.from({ length: 8 }, (_, i) => "cold" + i),
  "list",
  "ignored",
  "warm1",
  "warm2",
];
const time =
  /^timing=(cold[0-7]|list|ignored|warm[12]) ms=(\d{1,9}) ok=([01])$/;
const group =
  /^group=(remaining|maintenance) passed=[1-9]\d{0,4} ignored=\d{1,5} digest=[a-f0-9]{64}$/;
const manifest = /^manifest=[a-f0-9]{64}$/;
const split = (text) => text.split(/\r?\n/).filter(Boolean);

export function summary(text) {
  const rows = split(text);
  assert.equal(rows.at(-1), "stage=complete");
  const times = rows
    .filter((r) => r.startsWith("timing="))
    .map((r) => r.match(time));
  assert.deepEqual(
    times.map((m) => m[1]),
    stages,
  );
  assert.ok(times.every((m) => m[3] === "1"));
  const names = rows.filter((r) => r.startsWith("manifest="));
  assert.equal(names.length, 1);
  assert.match(names[0], manifest);
  const groups = rows.filter((r) => r.startsWith("group=")).sort();
  assert.deepEqual(
    groups.map((row) => row.match(group)[1]),
    ["maintenance", "remaining"],
  );
  const cold = times
    .slice(0, 8)
    .reduce((total, match) => total + Number(match[2]), 0);
  return { cold, names, groups };
}

export function compare(a, b) {
  assert.deepEqual(a.names, b.names);
  assert.deepEqual(a.groups, b.groups);
  return [a.cold, b.cold];
}

function measure(profile) {
  const target = mkdtempSync(join(tmpdir(), "farfold-single-"));
  const env = { ...process.env, CARGO_TARGET_DIR: target };
  if (profile === "limited") env.CARGO_PROFILE_DEV_DEBUG = "limited";
  console.log("begin=" + profile);
  try {
    const child = spawnSync(
      process.execPath,
      ["scripts/windows-ci-comparison.mjs", "reference"],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 90 * 60 * 1000,
        env,
      },
    );
    for (const row of split(child.stdout || ""))
      if (
        time.test(row) ||
        group.test(row) ||
        manifest.test(row) ||
        /^rust-case=[1-9]\d{0,4}$/.test(row)
      )
        console.log(row);
    assert.ok(!child.error && !child.signal && child.status === 0);
    return summary(child.stdout);
  } finally {
    // Only this pass's new temporary target, never the checkout or a cache.
    rmSync(target, { recursive: true, force: true, maxRetries: 3 });
  }
}

function run(order) {
  assert.equal(process.platform + "-" + process.arch, "win32-x64");
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(process.env.GITHUB_RUN_ATTEMPT, "1");
  assert.equal(process.env.CARGO_PROFILE_DEV_DEBUG, undefined);
  assert.equal(process.env.CARGO_PROFILE_TEST_DEBUG, undefined);
  assert.ok(["forward", "reverse"].includes(order));
  // Warm only the dependency downloads before both clean builds.
  const fetch = spawnSync(
    "cargo",
    [
      "fetch",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--locked",
      "--target",
      "x86_64-pc-windows-msvc",
    ],
    { stdio: "ignore", timeout: 300000 },
  );
  assert.equal(fetch.status, 0);
  const [first, second] =
    order === "forward" ? ["default", "limited"] : ["limited", "default"];
  const result = compare(measure(first), measure(second));
  console.log("matched=1 firstMs=" + result[0] + " secondMs=" + result[1]);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    run(process.argv[2]);
  } catch {
    console.log("matched=0");
    process.exitCode = 1;
  }
}
