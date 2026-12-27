// Manual experiment only. Nothing written here is a delivery receipt.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  parseWindowsTestResult,
  requiredWindowsAffectedCommands,
} from "./delivery-check.mjs";
import { checkEnvironment } from "./delivery-check-environment.mjs";

// Use substring filters on the parent harness. --exact would bypass the
// isolation slot and the timeout of the child process in these suites.
// Keep the six cold_restore_recheck cases with the shorter, non-maintenance
// lane. The complementary skip list is derived from this same set.
const modules = [
  "worktrees::remove_boundary_tests::",
  "worktrees::manager::remove_recheck_tests::",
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
export function comparisonEvidence(lane, inventory, output, report = () => {}) {
  assert.ok(["reference", "remaining", "maintenance"].includes(lane));
  const names = inventory.replaceAll("\r", "").split("\n").filter(Boolean);
  const totals = names.filter((line) =>
    /^\d+ tests?, 0 benchmarks?$/.test(line),
  );
  const cases = names
    .filter((line) => /^[\w:]+: test$/.test(line))
    .map((line) => line.slice(0, -6));
  const listed = totals.reduce((n, row) => n + parseInt(row, 10), 0);
  const covered = modules.filter((part) =>
    cases.some((name) => name.includes(part)),
  );
  report("lines", names.length);
  report("cases", cases.length);
  report("totals", listed);
  report("modules", covered.length);
  assert.equal(cases.length + totals.length, names.length);
  assert.equal(cases.length, listed);
  assert.equal(new Set(cases).size, cases.length);
  assert.equal(covered.length, modules.length);
  // windows_conpty::run forwards the ignored child's whole libtest stdout.
  // Count that nested run in the digest, never as a top-level pass. Require
  // a complete one-test block and a separate ignored row in the parent.
  const children = [];
  const text = output
    .replaceAll("\r", "")
    .replace(
      /^running 1 test\ntest ([\w:]+) \.\.\. ok\n\ntest result: ok\. 1 passed; 0 failed; 0 ignored; 0 measured; (\d+) filtered out; finished in \d+\.\d+s$/gm,
      (_, name, filtered) => {
        assert.equal(Number(filtered), cases.length - 1);
        children.push(name);
        return "";
      },
    );
  report("children", children.length);
  const summaries = [
    ...text.matchAll(
      /^test result: ok\. (\d+) passed; 0 failed; (\d+) ignored; 0 measured; (\d+) filtered out; finished in \d+\.\d+s$/gm,
    ),
  ];
  const rows = [
    ...text.matchAll(
      /^test ([\w:]+)(?: - should panic)? \.\.\. (ok|ignored)(?:, .*)?$/gm,
    ),
  ];
  const expected = cases.filter(
    (name) =>
      lane === "reference" || maintenance(name) === (lane === "maintenance"),
  );
  const completed = new Set(rows.map(([, name]) => name));
  const wanted = new Set(expected);
  report("expected", expected.length);
  report("completed", rows.length);
  report("results", summaries.length);
  report("missing", expected.filter((name) => !completed.has(name)).length);
  report("extra", rows.filter(([, name]) => !wanted.has(name)).length);
  const total = (index) => summaries.reduce((n, s) => n + Number(s[index]), 0);
  report("passed", total(1));
  report("ignored", total(2));
  report("filtered", total(3));
  assert.ok(summaries.length > 0);
  assert.equal(summaries.length, [...text.matchAll(/^test result:/gm)].length);
  assert.deepEqual(rows.map(([, name]) => name).sort(), expected.sort());
  const ignored = new Set(
    rows.filter((row) => row[2] === "ignored").map((row) => row[1]),
  );
  assert.ok(children.every((name) => ignored.has(name)));
  for (const [index, outcome] of [
    [1, "ok"],
    [2, "ignored"],
  ]) {
    assert.equal(rows.filter((row) => row[2] === outcome).length, total(index));
  }
  assert.equal(total(3), cases.length - rows.length);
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
        digest: hash([
          ...selected.map(([, name, status]) => [name, status]),
          ...children
            .filter((name) => maintenance(name) === (key === "maintenance"))
            .map((name) => [name, "isolated"]),
        ]),
      };
    });
}

function execute([program, ...args], label) {
  const start = performance.now();
  const result = spawnSync(program, args, {
    env: checkEnvironment([program, ...args]),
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
  console.log("stage=checkout");
  assert.equal(process.platform + "-" + process.arch, "win32-x64");
  const head = process.env.GITHUB_SHA;
  assert.match(head, /^[a-f0-9]{40}$/);
  const clean = () => {
    assert.equal(execute(["git", "rev-parse", "HEAD"]).trim(), head);
    assert.equal(execute(["git", "status", "--porcelain"]).trim(), "");
  };
  clean();
  console.log("stage=commands");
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
  console.log("stage=inventory");
  const full = requiredWindowsAffectedCommands().at(-1);
  const inventory = execute([...full.slice(0, -2), "--", "--list"], "list");
  console.log("stage=results");
  const evidence = comparisonEvidence(lane, inventory, suite, (field, count) =>
    console.log("inventory=" + field + " count=" + count),
  );
  if (lane === "reference") {
    console.log("stage=warm");
    // Upper bound only. Rebuild the same two targets in this same clean VM.
    execute(commands[1], "warm1");
    execute(commands[2], "warm2");
  }
  console.log("stage=clean");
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
  console.log("stage=complete");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    compare(process.argv[2]);
  } catch {
    console.log("stage=incomplete");
    process.exitCode = 1;
  }
}
