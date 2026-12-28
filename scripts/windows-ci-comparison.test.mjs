import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  requiredWindowsAffectedCommands,
  windowsAffectedTests,
} from "./delivery-check.mjs";
import {
  comparisonCommands,
  comparisonEvidence,
  comparisonFailure,
} from "./windows-ci-comparison.mjs";

const reference = comparisonCommands("reference");
const remaining = comparisonCommands("remaining");
const maintenance = comparisonCommands("maintenance");
const parts = maintenance
  .at(-1)
  .slice(maintenance.at(-1).indexOf("--show-output") + 1);

it("compares against the full commands without bypassing the isolated parent", () => {
  const original = requiredWindowsAffectedCommands().slice(1);
  expect(reference).toEqual([
    ...original.slice(0, -1),
    [...original.at(-1).slice(0, -1), "--show-output"],
  ]);
  expect(maintenance.at(-1)).toContain("--show-output");
  expect(remaining.slice(0, -1)).toEqual(reference.slice(2, -1));
  expect(maintenance.slice(0, -1)).toEqual(reference.slice(0, 3));
  expect(maintenance.at(-1)).not.toContain("--exact");
  expect(parts).toContain("worktrees::remove_boundary_tests::");
  expect(parts).toContain("worktrees::manager::remove_recheck_tests::");
  expect(parts).not.toContain(
    "worktrees::manager::cold_restore_recheck_tests::",
  );
  expect(parts).not.toContain("worktrees::recover_tests::");
  expect(remaining.at(-1)).toEqual([
    ...reference.at(-1),
    ...parts.flatMap((p) => ["--skip", p]),
  ]);
  expect(() => comparisonCommands("all")).toThrow();
});

const hot = parts.map((p) => p + "hidden_case");
const other = ["first_case", "manual", ...windowsAffectedTests];
const listed = [...hot, ...other];
const manifest =
  listed.map((n) => n + ": test").join("\r\n") +
  "\r\n\r\n" +
  listed.length +
  " tests, 0 benchmarks\r\n0 tests, 0 benchmarks\r\n";
const ignored =
  "manual: test\r\n\r\n1 test, 0 benchmarks\r\n0 tests, 0 benchmarks\r\n";
const inventory = { tests: manifest, ignored };
function library(rows) {
  const ignored = Number(rows.includes("manual"));
  const cases = rows.map(
    (n) =>
      "test " + n + " ... " + (n === "manual" ? "ignored, manual only" : "ok"),
  );
  return [
    "running " + cases.length + " tests",
    ...cases,
    "",
    "successes:",
    "",
    "successes:",
    ...rows
      .filter((n) => n !== "manual")
      .sort()
      .map((n) => "    " + n),
    "",
    "test result: ok. " +
      (cases.length - ignored) +
      " passed; 0 failed; " +
      ignored +
      " ignored; 0 measured; " +
      (listed.length - rows.length) +
      " filtered out; finished in 3.04s",
  ].join("\r\n");
}
function output(rows) {
  return (
    library(rows) +
    "\r\nrunning 0 tests\r\n\r\nsuccesses:\r\n\r\nsuccesses:\r\n\r\ntest result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s"
  );
}
it("picks up new targets without charging their filtered cases to --lib", () => {
  const added = {
    tests: manifest.replace(
      "\r\n0 tests, 0 benchmarks",
      "\r\nanother_binary: test\r\n1 test, 0 benchmarks",
    ),
    ignored,
  };
  const withTarget = (rows) =>
    output(rows)
      .replace("ok. 0 passed", "ok. 1 passed")
      .replace(
        "running 0 tests\r\n\r\nsuccesses:\r\n\r\nsuccesses:",
        "running 1 test\r\ntest another_binary ... ok\r\n\r\nsuccesses:\r\n\r\nsuccesses:\r\n    another_binary",
      );
  const all = comparisonEvidence("reference", added, withTarget(listed));
  expect([
    ...comparisonEvidence("remaining", added, withTarget(other)),
    ...comparisonEvidence("maintenance", added, library(hot)),
  ]).toEqual(all);
  expect(() => comparisonEvidence("remaining", added, output(other))).toThrow();
  expect(() =>
    comparisonEvidence(
      "maintenance",
      {
        ...added,
        tests: added.tests.replace("another_binary", hot[1] + "_twin"),
      },
      library(hot),
    ),
  ).toThrow();
  expect(() =>
    comparisonEvidence(
      "reference",
      {
        ...added,
        tests: added.tests
          .replace("10 tests", "9 tests")
          .replace("1 test,", "2 tests,"),
      },
      withTarget(listed),
    ),
  ).toThrow();
});
it("counts the parent once even when it captures an isolated process log", () => {
  const payload = [
    "",
    "---- first_case stdout ----",
    "",
    "running 1 test",
    "test isolated ... ok",
    "test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 24 filtered out; finished in 0.10s",
    "completed:isolated",
    "",
  ].join("\r\n");
  const base = output(other);
  const parent = base.replace("successes:\r\n", "successes:\r\n" + payload);
  const parse = (value) => comparisonEvidence("remaining", inventory, value);
  expect(parse(parent)).toEqual(parse(base));
  for (const bad of [
    parent.replace("---- first_case", "---- not_a_parent"),
    parent.replace("---- first_case", "---- manual"),
    parent.replace("test first_case ... ok", ""),
    parent.replace("test isolated ... ok", "test isolated ... FAILED"),
    parent.replace("ok. 1 passed;", "FAILED. 0 passed;"),
    parent.replace("completed:isolated", "completed:isolated" + payload),
    payload + base,
    base + payload,
  ])
    expect(() => parse(bad)).toThrow();
});

it("keeps diagnostics separate and requires both sources of every result", () => {
  const good = output(other);
  const tagged = good.replace(
    "successes:\r\n",
    "successes:\r\n\r\n---- first_case stdout ----\r\nwire=ordinary\r\n",
  );
  expect(comparisonEvidence("remaining", inventory, tagged)).toEqual(
    comparisonEvidence("remaining", inventory, good),
  );
  const line = "test first_case ... ok";
  const interrupted = good.replace(
    line,
    "test first_case ... wire=partial\r\nok",
  );
  const diagnosticsOnly = interrupted.replace(
    "successes:\r\n",
    "successes:\r\n" + line + "\r\n",
  );
  for (const bad of [
    interrupted,
    diagnosticsOnly,
    good.replace("    first_case\r\n", ""),
    good.replace("    first_case", "    manually_renamed"),
    good.replace("    first_case", "    first_case\r\n    first_case"),
    good.replace("successes:", ""),
    good.replace("running 0 tests", "running 1 test"),
    good.replace("running 0 tests", "running 0 tests\r\n" + line),
  ]) {
    expect(() => comparisonEvidence("remaining", inventory, bad)).toThrow();
  }
});

it("compares statuses and identities independent of scheduling order", () => {
  const full = comparisonEvidence("reference", inventory, output(listed));
  const split = [
    ...comparisonEvidence("remaining", inventory, output(other)),
    ...comparisonEvidence(
      "maintenance",
      inventory,
      library([...hot].reverse()),
    ),
  ];
  expect(split).toEqual(full);
  expect(split[0]).toMatchObject({ passed: 5, ignored: 1 });
  expect(JSON.stringify(split)).not.toContain("hidden_case");
  const changed = output(other)
    .replace("ignored, manual only", "ok")
    .replace("    first_case\r\n", "    first_case\r\n    manual\r\n")
    .replace("5 passed", "6 passed")
    .replace("1 ignored", "0 ignored");
  expect(() => comparisonEvidence("remaining", inventory, changed)).toThrow();
  const none = {
    tests: manifest,
    ignored: "0 tests, 0 benchmarks\n0 tests, 0 benchmarks",
  };
  expect(comparisonEvidence("remaining", none, changed)[0].digest).not.toEqual(
    full[0].digest,
  );
});
it.each([
  ["empty", ""],
  ["missing", library(hot.slice(1))],
  ["duplicate", library([...hot, hot[0]])],
  ["swapped", library([...hot.slice(1), other[0]])],
  ["extra", library(listed)],
  ["failed", library(hot).replace("0 failed", "1 failed")],
  ["wrong total", library(hot).replace("0 ignored", "1 ignored")],
  ["incomplete", library(hot).slice(0, -2)],
])("rejects %s rows in a comparison", (_kind, rows) => {
  expect(() => comparisonEvidence("maintenance", inventory, rows)).toThrow();
});
it.each([
  [
    "different ignored name with the same total",
    ignored.replace("manual", "first_case"),
  ],
  ["unknown ignored test", ignored.replace("manual", "alien")],
  ["duplicate ignored test", ignored + ignored],
  ["unlisted target", ignored.replace("0 tests, 0 benchmarks", "")],
  ["ignored count mismatch", ignored.replace("1 test", "0 tests")],
  ["without inventory", ""],
])("rejects %s", (_kind, skipped) => {
  expect(() =>
    comparisonEvidence(
      "remaining",
      { ...inventory, ignored: skipped },
      output(other),
    ),
  ).toThrow();
});
it("checks every direct control against the inventory on both machines", () => {
  for (const name of windowsAffectedTests) {
    const wrong = { ...inventory, tests: manifest.replace(name, "alternate") };
    const disabled = { ...inventory, ignored: ignored.replace("manual", name) };
    for (const sample of [wrong, disabled]) {
      expect(() =>
        comparisonEvidence("maintenance", sample, library(hot)),
      ).toThrow();
    }
  }
});

it("validates the other group in the independent inventory before accepting a shard", () => {
  expect(() =>
    comparisonEvidence(
      "maintenance",
      { ...inventory, ignored: ignored.replace("manual", "unknown_case") },
      library(hot),
    ),
  ).toThrow();
});
it("identifies the failed comparison without reporting names or output", () => {
  const counts = {};
  expect(() =>
    comparisonEvidence(
      "maintenance",
      inventory,
      library([...hot.slice(1), other[0]]),
      (key, count) => {
        counts[key] = count;
      },
    ),
  ).toThrow();
  expect(counts).toMatchObject({
    cases: listed.length,
    expected: hot.length,
    completed: hot.length,
    missing: 1,
    extra: 1,
    modules: parts.length,
    results: 1,
  });
  expect(Object.values(counts).every(Number.isSafeInteger)).toBe(true);
});

it("rejects a second libtest summary even for an ignored child", () => {
  const child = [
    "running 1 test",
    "test manual ... ok",
    "",
    "test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; " +
      (listed.length - 1) +
      " filtered out; finished in 0.21s",
    "",
  ].join("\r\n");
  const part = (s) => comparisonEvidence("remaining", inventory, s)[0];
  for (const bad of [
    child,
    child + child,
    child.replace("manual", "first_case"),
    child.replace("manual", "not_in_the_list"),
    child.replace("0 failed", "1 failed"),
    child.replace(/\d+ filtered/, "4 filtered"),
    child.replace("running 1 test", "running 2 tests"),
  ])
    expect(() => part(bad + output(other))).toThrow();
  expect(() => part(child + output(["manual"]))).toThrow();
  expect(() =>
    comparisonEvidence("reference", inventory, child + output(listed)),
  ).toThrow();
  const empty = output(listed).split("\r\n").at(-1);
  expect(() => part(output(other).replace(empty, ""))).toThrow();
  expect(() => part(output(other) + "\n" + empty)).toThrow();
});
const workflow = readFileSync(
  ".github/workflows/windows-launch-prerequisites.yml",
  "utf8",
).replaceAll("\r", "");
const block = workflow
  .split("\n  comparison:\n")[1]
  .split("\n  verify-comparison:\n")[0];
it("keeps diagnostics opt-in with no access to PR results or uploads", () => {
  const flow = workflow;
  expect(
    flow.slice(flow.indexOf("\non:"), flow.indexOf("\npermissions:")),
  ).not.toMatch(/^  (?!workflow_dispatch:)\S/m);
  expect(flow).toContain("if: inputs.cohort != 'DeliveryComparison'");
  const job = block;
  expect(job).toContain("if: inputs.cohort == 'DeliveryComparison'");
  expect(job).toContain("max-parallel: 2");
  expect(job).toContain("persist-credentials: false");
  const comparison = readFileSync("scripts/windows-ci-comparison.mjs", "utf8");
  expect(comparison).not.toMatch(/checkEnvironment|\benv\s*:|GIT_CONFIG/);
  expect(job).toContain("$child.StandardOutput.ReadLine()");
  expect(job).toContain(
    "$child.StandardError.BaseStream.CopyToAsync([System.IO.Stream]::Null)",
  );
  expect(job).toContain("$null = $discard.GetAwaiter().GetResult()");
  expect(job).toContain("exit $child.ExitCode");
  expect(job).not.toMatch(
    /upload-artifact|continue-on-error|secrets\.|actions\/cache/,
  );
  expect(readFileSync(".github/workflows/delivery.yml", "utf8")).not.toContain(
    "windows-ci-comparison",
  );
});

it("requires the matching result of each group in this attempt only", () => {
  const join = workflow
    .split("\n  verify-comparison:\n")[1]
    .split(/\n  [\w-]+:\n/)[0];
  expect(join).toContain("needs: comparison");
  expect(join).toContain("if: inputs.cohort == 'DeliveryComparison'");
  expect(join).toContain("permissions: {}");
  expect(join).not.toMatch(/uses:|continue-on-error|always\(|secrets\./);
  for (const part of ["maintenance", "remaining"]) {
    for (const label of [part, "full_" + part])
      expect(block).toContain(
        label + ": ${{ steps.records.outputs." + label + " }}",
      );
    const key = "needs.comparison.outputs." + part;
    expect(join).toContain(
      "test '${{ startsWith(" +
        key +
        ", format('{0}/{1}/', github.run_id, github.run_attempt)) && " +
        key +
        " == needs.comparison.outputs.full_" +
        part +
        " }}' = true",
    );
  }
});

it.skipIf(process.platform === "win32")(
  "streams only bounded comparison markers and preserves failure through PowerShell",
  { timeout: 20000 },
  ({ skip }) => {
    const root = mkdtempSync(join(tmpdir(), "farfold-comparison-"));
    try {
      mkdirSync(join(root, "scripts"));
      symlinkSync(process.execPath, join(root, "node.exe"));
      writeFileSync(join(root, "python.exe"), "#!/bin/sh\nexit 0\n", {
        mode: 0o700,
      });
      const script = join(root, "compare.ps1");
      const outputFile = join(root, "result.txt");
      const body = block
        .split("run: |\n")
        .at(-1)
        .replace(/^ {10}/gm, "")
        .replaceAll("${{ github.run_id }}", "18")
        .replaceAll("${{ github.run_attempt }}", "2");
      const published = [
        "stage=results",
        "timing=cold7 ms=32 ok=1",
        "inventory=missing count=1",
        "group=remaining passed=1 ignored=0 digest=" + "f".repeat(64),
        "stage=incomplete",
        "stage=rust-failure",
        "rust-case=78",
      ];
      const rows = [
        "#< CLIXML",
        '<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04"><S S="warning">hidden</S></Objs>',
        "inventory=unknown count=0",
        "inventory=missing count=100000",
        "stage=results hidden",
        "stage=rust-failure hidden",
        "rust-case=0001",
        "rust-case=100000",
        "rust-case=78 hidden",
        ...published,
      ];
      function run(lane, lines, code = 0) {
        writeFileSync(outputFile, "");
        writeFileSync(
          script,
          "$ErrorActionPreference = 'Stop'\n$env:PATH = (Get-Location).Path\n" +
            "$env:CARGO_INCREMENTAL = '1'\n$env:CARGO_PROFILE_DEV_DEBUG = 'full'\n" +
            "$env:GITHUB_OUTPUT = [IO.Path]::Combine($env:PATH, 'result.txt')\n" +
            body.replaceAll("${{ matrix.lane }}", lane),
        );
        writeFileSync(
          join(root, "scripts/windows-ci-comparison.mjs"),
          "if (process.env.GITHUB_OUTPUT !== undefined) process.exit(8);\n" +
            "if (process.env.CARGO_INCREMENTAL !== '1' || process.env.CARGO_PROFILE_DEV_DEBUG !== (process.argv[2] === 'reference' ? 'full' : 'limited')) process.exit(82);\n" +
            "console.error('hidden'.repeat(30000));\n" +
            JSON.stringify(lines) +
            ".forEach(row => console.log(row));\n" +
            "process.exitCode = process.argv[2] === " +
            JSON.stringify(lane) +
            " ? " +
            code +
            " : 9;\n",
        );
        return spawnSync(
          "pwsh",
          ["-NoProfile", "-NonInteractive", "-File", script],
          { cwd: root, encoding: "utf8", timeout: 15000 },
        );
      }
      const result = run("reference", rows, 7);
      if (result.error?.code === "ENOENT")
        return skip("PowerShell is unavailable");
      expect(result.status).toBe(7);
      expect(result.stdout.trim().split(/\r?\n/)).toEqual(published);
      expect(result.stderr.trim()).toBe("");
      const saved = () => readFileSync(outputFile, "utf8").trim();
      expect(saved()).toBe("");
      const manifest = "manifest=" + "a".repeat(64);
      const a = published[3],
        b = a.replace("remaining", "maintenance");
      for (const [lane, lines] of [
        ["maintenance", [manifest, a]],
        ["reference", [manifest, a]],
        ["reference", [manifest, a, a, b]],
        ["remaining", [manifest, a, b]],
        ["reference", [a, b]],
        ["remaining", [manifest, manifest, a]],
      ]) {
        expect(run(lane, lines).status).toBe(1);
        expect(saved()).toBe("");
      }
      expect(run("reference", [manifest, b, "hidden", a]).status).toBe(0);
      expect(saved().split(/\r?\n/).sort()).toEqual([
        "full_maintenance=18/2/" + manifest + "/" + b,
        "full_remaining=18/2/" + manifest + "/" + a,
      ]);
      expect(run("remaining", [manifest, a]).status).toBe(0);
      expect(saved()).toBe("remaining=18/2/" + manifest + "/" + a);
      expect(run("maintenance", [manifest, b]).status).toBe(0);
      expect(saved()).toBe("maintenance=18/2/" + manifest + "/" + b);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);

it("classifies failures without exposing output, signals, arbitrary error details or an unverified ID", () => {
  const failed = (change) =>
    comparisonFailure("untrusted", {
      status: 101,
      stdout: "sensitive",
      ...change,
    });
  expect(failed({ status: 1 })).toEqual(["stage=command-failure"]);
  expect(failed({ error: { code: "ENOBUFS" } })).toEqual([
    "stage=buffer-limit",
  ]);
  expect(failed({ error: { code: "private" } })).toEqual([
    "stage=launch-error",
  ]);
  expect(failed({ signal: "private" })).toEqual(["stage=signal"]);
  expect(failed({})).toEqual(["stage=rust-error"]);
  const text =
    "\nrunning 1 test\ntest case ... FAILED\n\nsuccesses:\n\nsuccesses:\n\nfailures:\n\n---- case stdout ----\nprivate\n\nfailures:\n    case\n\ntest result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 42 filtered out; finished in 0.34s\n\n";
  expect(failed({ stdout: text })).toEqual(["stage=rust-failure"]);
  expect(failed({ stdout: text + "more" })).toEqual(["stage=rust-error"]);
  expect(failed({ stdout: "successes:\n" + text })).toEqual([
    "stage=rust-failure",
  ]);
});
