// Manual experiment only. Nothing written here is a delivery receipt.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  parseWindowsTestResult,
  requiredWindowsAffectedCommands,
} from "./delivery-check.mjs";

// Use substring filters on the parent harness. --exact would bypass the
// isolation slot and the timeout of the child process in these suites.
const modules = [
  "worktrees::remove_boundary_tests::",
  "worktrees::manager::remove_recheck_tests::",
  "worktrees::manager::cold_restore_recheck_tests::",
  "worktrees::recover_tests::",
  "worktrees::recovery_tests::",
  "worktrees::recovery_ordinary_windows_tests::",
];
const maintenance = (name) => modules.some((part) => name.includes(part));
const hash = (rows) =>
  createHash("sha256")
    .update(JSON.stringify([...rows].sort()))
    .digest("hex");

export function comparisonCommands(lane) {
  const [, fmt, clippy, fixture, ...tests] = requiredWindowsAffectedCommands();
  const suite = tests.pop();
  if (lane === "maintenance")
    return [
      fixture,
      [...suite.slice(0, -2), "--lib", "--", "--nocapture", ...modules],
    ];
  assert.ok(lane === "reference" || lane === "remaining");
  return [
    fmt,
    clippy,
    fixture,
    ...tests,
    lane === "reference"
      ? suite
      : [...suite, ...modules.flatMap((name) => ["--skip", name])],
  ];
}

// The independent, unfiltered inventory must match the actual completed rows.
// Never count a missing test, or a filtered/ignored test, as a pass.
export function comparisonEvidence(lane, inventory, output) {
  assert.ok(["reference", "remaining", "maintenance"].includes(lane));
  const names = inventory.replaceAll("\r", "").split("\n").filter(Boolean);
  const totals = names.filter((line) =>
    /^\d+ tests?, 0 benchmarks?$/.test(line),
  );
  const cases = names
    .filter((line) => /^[\w:]+: test$/.test(line))
    .map((line) => line.slice(0, -6));
  assert.equal(cases.length + totals.length, names.length);
  assert.equal(
    cases.length,
    totals.reduce((n, row) => n + parseInt(row, 10), 0),
  );
  assert.equal(new Set(cases).size, cases.length);
  assert.ok(modules.every((part) => cases.some((name) => name.includes(part))));
  const text = output.replaceAll("\r", "");
  const summaries = [
    ...text.matchAll(
      /^test result: ok\. (\d+) passed; 0 failed; (\d+) ignored; 0 measured; (\d+) filtered out; finished in [\d.]+s$/gm,
    ),
  ];
  assert.ok(summaries.length > 0);
  const rows = [
    ...text.matchAll(
      /^test ([\w:]+)(?: - should panic)? \.\.\. (ok|ignored)(?:, .*)?$/gm,
    ),
  ];
  const expected = cases.filter(
    (name) =>
      lane === "reference" || maintenance(name) === (lane === "maintenance"),
  );
  assert.deepEqual(rows.map(([, name]) => name).sort(), expected.sort());
  for (const [index, outcome] of [
    [1, "ok"],
    [2, "ignored"],
  ]) {
    assert.equal(
      rows.filter((row) => row[2] === outcome).length,
      summaries.reduce((n, s) => n + Number(s[index]), 0),
    );
  }
  assert.equal(
    summaries.reduce((n, s) => n + Number(s[3]), 0),
    cases.length - rows.length,
  );
  return ["remaining", "maintenance"]
    .filter((key) => lane === "reference" || lane === key)
    .map((key) => {
      const selected = rows.filter(
        ([, name]) => maintenance(name) === (key === "maintenance"),
      );
      const passed = selected.filter((r) => r[2] === "ok").length;
      assert.ok(passed > 0);
      return {
        key,
        passed,
        ignored: selected.length - passed,
        digest: hash(selected.map(([, name, status]) => [name, status])),
      };
    });
}

function execute([program, ...args], label) {
  const start = performance.now();
  const result = spawnSync(program, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (label)
    console.log(
      "timing=" +
        label +
        " ms=" +
        Math.round(performance.now() - start) +
        " ok=" +
        Number(result.status === 0),
    );
  assert.equal(result.status, 0);
  return result.stdout;
}

function compare(lane) {
  assert.equal(process.platform + "-" + process.arch, "win32-x64");
  const head = process.env.GITHUB_SHA;
  assert.match(head, /^[a-f0-9]{40}$/);
  const clean = () => {
    assert.equal(execute(["git", "rev-parse", "HEAD"]).trim(), head);
    assert.equal(execute(["git", "status", "--porcelain"]).trim(), "");
  };
  clean();
  const commands = comparisonCommands(lane);
  let suite;
  for (const [i, cmd] of commands.entries()) {
    const output = execute(cmd, "cold" + i);
    if (cmd.includes("--exact"))
      assert.deepEqual(parseWindowsTestResult(output), {
        passed: 1,
        failed: 0,
        ignored: 0,
      });
    if (i === commands.length - 1) suite = output;
  }
  const full = requiredWindowsAffectedCommands().at(-1);
  const inventory = execute([...full.slice(0, -2), "--", "--list"], "list");
  const evidence = comparisonEvidence(lane, inventory, suite);
  if (lane === "reference") {
    // Upper bound only. Rebuild the same two targets in this same clean VM.
    execute(commands[1], "warm1");
    execute(commands[2], "warm2");
  }
  clean();
  for (const { key, passed, ignored, digest } of evidence)
    console.log(
      "group=" +
        key +
        " passed=" +
        passed +
        " ignored=" +
        ignored +
        " digest=" +
        digest,
    );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    compare(process.argv[2]);
  } catch {
    console.log("comparison=incomplete");
    process.exitCode = 1;
  }
}
