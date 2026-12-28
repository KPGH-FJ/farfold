// Manual experiment only. Nothing written here is a delivery receipt.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import {
  parseWindowsTestResult,
  requiredWindowsAffectedCommands,
  windowsAffectedTests,
  rustFailureCase,
} from "./delivery-check.mjs";

// Use substring filters on the parent harness. --exact would bypass the
// isolation slot and the timeout of the child process in these suites.
// The shorter lane also runs recover_tests and cold_restore_recheck_tests.
// Both partitions use the same filters, in opposite directions.
const modules = [
  "worktrees::remove_boundary_tests::",
  "worktrees::manager::remove_recheck_tests::",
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
  const original = tests.pop();
  assert.equal(original.at(-1), "--nocapture");
  const suite = [...original.slice(0, -1), "--show-output"];
  // Put the formatting and all-target checks on the shorter lane. Both
  // machines still build the process fixture and run the parent test harness.
  if (lane === "maintenance")
    return [
      fmt,
      clippy,
      fixture,
      [...suite.slice(0, -2), "--lib", "--", "--show-output", ...modules],
    ];
  if (lane === "reference") return [fmt, clippy, fixture, ...tests, suite];
  assert.equal(lane, "remaining");
  return [
    fixture,
    ...tests,
    [...suite, ...modules.flatMap((name) => ["--skip", name])],
  ];
}

// Rust's --list includes disabled tests. Query --ignored --list separately
// to establish which outcomes are legal before accepting a partition.
// Some isolated tests print a child libtest transcript to stderr. In
// --show-output this belongs to a successful parent's captured output,
// never to the outer result stream. Only discard unambiguous frames.
function outerResults(output) {
  const text = output.replaceAll("\r\n", "\n");
  const sections = text.split(/^successes:\n/m);
  assert.equal(sections.length % 2, 1);
  for (let i = 1; i < sections.length; i += 2) {
    const frames = sections[i].split(/^---- ([\w:]+) stdout ----\n/m);
    assert.equal(frames[0], "\n");
    const parents = new Set(sections[i + 1].split("\n\n", 1)[0].split("\n"));
    for (let j = 1; j < frames.length; j += 2) {
      assert.ok(parents.delete("    " + frames[j]));
      const log = frames[j + 1];
      assert.doesNotMatch(log, /^test .+ \.\.\. FAILED$/m);
      const child = log.match(/^test result:.*$/gm) ?? [];
      if (child.length) {
        assert.equal(child.length, 1);
        assert.match(log, /^running 1 test$/m);
        assert.match(
          child[0],
          /^test result: ok\. 1 passed; 0 failed; 0 ignored; 0 measured; \d+ filtered out; finished in \d+\.\d+s$/,
        );
      }
    }
    sections[i] = "\n";
  }
  return sections.join("successes:\n");
}

// libtest can interleave prints and status lines under --nocapture. Buffer
// diagnostics with --show-output and require its final list of passed names
// to agree with the individual rows of each test binary, including empty ones.
// Never use a diagnostic or the final list to fill in a missing row.
function checkSuccessLists(text, rows, summaries) {
  const starts = [...text.matchAll(/^running (\d+) tests?$/gm)];
  const sections = [...text.matchAll(/^successes:$/gm)];
  assert.equal(starts.length, summaries.length);
  assert.equal(sections.length, summaries.length * 2);
  let next = 0;
  for (const [i, summary] of summaries.entries()) {
    const start = starts[i];
    const first = sections[2 * i].index;
    const last = sections[2 * i + 1].index;
    assert.ok(i === 0 || summaries[i - 1].index < start.index);
    assert.ok(start.index < first && last < summary.index);
    const printed = text.slice(last, summary.index);
    assert.match(printed, /^successes:\n(?:    [\w:]+\n)*\n$/);
    const names = [...printed.matchAll(/^    ([\w:]+)$/gm)].map((m) => m[1]);
    const passed = Number(summary[1]),
      ignored = Number(summary[2]);
    assert.equal(Number(start[1]), passed + ignored);
    const block = rows.slice(next, next + passed + ignored);
    assert.equal(block.length, passed + ignored);
    assert.ok(block.every((r) => start.index < r.index && r.index < first));
    const actual = block.filter((r) => r[2] === "ok").map((r) => r[1]);
    assert.equal(actual.length, passed);
    assert.deepEqual(actual.sort(), names.sort());
    next += block.length;
  }
  assert.equal(next, rows.length);
}

function list(text) {
  const names = text.replaceAll("\r\n", "\n").split("\n").filter(Boolean);
  const suites = [],
    totals = [];
  let current = [];
  for (const line of names) {
    if (/^[\w:]+: test$/.test(line)) {
      current.push(line.slice(0, -6));
      continue;
    }
    assert.match(line, /^\d+ tests?, 0 benchmarks?$/);
    assert.equal(current.length, parseInt(line, 10));
    totals.push(line);
    suites.push(current);
    current = [];
  }
  assert.ok(totals.length && current.length === 0);
  const cases = suites.flat();
  assert.equal(new Set(cases).size, cases.length);
  return { names, totals, cases, listed: cases.length, suites };
}

// Compare identities, not just totals. No raw case names leave the process.
export function comparisonEvidence(lane, inventory, output, report = () => {}) {
  assert.ok(["reference", "remaining", "maintenance"].includes(lane));
  const { names, totals, cases, listed, suites } = list(inventory.tests);
  const disabled = list(inventory.ignored);
  assert.equal(disabled.totals.length, totals.length);
  const ignored = new Set(disabled.cases);
  const all = new Set(cases);
  assert.ok(disabled.cases.every((name) => all.has(name)));
  // The four direct controls are additional executions. They must also be
  // runnable members of the unfiltered suite and of the remaining partition.
  assert.equal(new Set(windowsAffectedTests).size, 4);
  // The maintenance command uses --lib. Binaries, integration targets and
  // doctests also have their own summaries in the full listing. New tests
  // outside the library are not part of its filtered-out count.
  const library = suites.find((s) => s.includes(windowsAffectedTests[0]));
  assert.ok(library);
  const members = new Set(library);
  for (const name of windowsAffectedTests)
    assert.ok(members.has(name) && !ignored.has(name) && !maintenance(name));
  assert.ok(cases.filter(maintenance).every((name) => members.has(name)));
  const covered = modules.filter((part) =>
    cases.some((name) => name.includes(part)),
  );
  report("lines", names.length);
  report("cases", cases.length);
  report("totals", listed);
  report("modules", covered.length);
  assert.equal(covered.length, modules.length);
  // Isolated child results belong to their parent tests. The outer libtest
  // output must now match the unfiltered inventory without any exceptions.
  const text = outerResults(output);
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
  assert.equal(summaries.length, lane === "maintenance" ? 1 : totals.length);
  assert.equal(summaries.length, [...text.matchAll(/^test result:/gm)].length);
  checkSuccessLists(text, rows, summaries);
  assert.deepEqual(rows.map(([, name]) => name).sort(), expected.sort());
  for (const [index, outcome] of [
    [1, "ok"],
    [2, "ignored"],
  ]) {
    assert.equal(rows.filter((row) => row[2] === outcome).length, total(index));
  }
  assert.equal(
    total(3),
    (lane === "maintenance" ? library.length : cases.length) - rows.length,
  );
  for (const [, name, outcome] of rows)
    assert.equal(outcome, ignored.has(name) ? "ignored" : "ok");
  const inventoryDigest = hash(
    cases.map((name) => [name, ignored.has(name) ? "ignored" : "ok"]),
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
        inventoryDigest,
      };
    });
}

// Public diagnostics are fixed categories. Only a complete, unambiguous Rust
// failure can add its ordinal from the checked-out source. Never print stdout.
export function comparisonFailure(head, result) {
  if (result.error)
    return [
      result.error.code === "ENOBUFS"
        ? "stage=buffer-limit"
        : "stage=launch-error",
    ];
  if (result.signal) return ["stage=signal"];
  if (result.status !== 101) return ["stage=command-failure"];
  const raw = (result.stdout ?? "").replaceAll("\r\n", "\n");
  if (
    !/\ntest result: FAILED\. \d+ passed; [1-9]\d* failed; \d+ ignored; \d+ measured; \d+ filtered out; finished in \d+\.\d+s\n\n$/.test(
      raw,
    )
  )
    return ["stage=rust-error"];
  const lines = ["stage=rust-failure"];
  try {
    const id = rustFailureCase(head, outerResults(raw), true);
    if (id) {
      verifyCheckout(head);
      lines.push("rust-case=" + id);
    }
  } catch {
    // An ambiguous transcript or changed checkout cannot identify a case.
  }
  return lines;
}

function execute([program, ...args], label) {
  const start = performance.now();
  const result = spawnSync(program, args, {
    // Match the Windows delivery job. Its Git environment is inherited as is.
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 64 * 1024 * 1024,
  });
  const ok = result.status === 0 && !result.error && !result.signal;
  if (label)
    console.log(
      "timing=" +
        label +
        " ms=" +
        Math.round(performance.now() - start) +
        " ok=" +
        Number(ok),
    );
  if (!ok) {
    if (label)
      for (const line of comparisonFailure(process.env.GITHUB_SHA, result))
        console.log(line);
    throw Error("command failed");
  }
  return result.stdout;
}

function verifyCheckout(head) {
  assert.equal(execute(["git", "rev-parse", "HEAD"]).trim(), head);
  assert.equal(execute(["git", "status", "--porcelain"]).trim(), "");
}

function compare(lane) {
  console.log("stage=checkout");
  assert.equal(process.platform + "-" + process.arch, "win32-x64");
  const head = process.env.GITHUB_SHA;
  assert.match(head, /^[a-f0-9]{40}$/);
  verifyCheckout(head);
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
  const list = [...full.slice(0, -2), "--", "--list"];
  const inventory = {
    tests: execute(list, "list"),
    ignored: execute([...list, "--ignored"], "ignored"),
  };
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
  verifyCheckout(head);
  console.log("manifest=" + evidence[0].inventoryDigest);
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
