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
import { requiredWindowsAffectedCommands } from "./delivery-check.mjs";
import {
  comparisonCommands,
  comparisonEvidence,
} from "./windows-ci-comparison.mjs";

const reference = comparisonCommands("reference");
const remaining = comparisonCommands("remaining");
const maintenance = comparisonCommands("maintenance");
const parts = maintenance
  .at(-1)
  .slice(maintenance.at(-1).indexOf("--nocapture") + 1);

it("compares against the full commands without bypassing the isolated parent", () => {
  expect(reference).toEqual(requiredWindowsAffectedCommands().slice(1));
  expect(remaining.slice(0, -1)).toEqual(reference.slice(0, -1));
  expect(maintenance[0]).toEqual(reference[2]);
  expect(maintenance.at(-1)).not.toContain("--exact");
  expect(parts).toContain("worktrees::remove_boundary_tests::");
  expect(parts).toContain("worktrees::manager::remove_recheck_tests::");
  expect(parts).not.toContain(
    "worktrees::manager::cold_restore_recheck_tests::",
  );
  expect(remaining.at(-1)).toEqual([
    ...reference.at(-1),
    ...parts.flatMap((p) => ["--skip", p]),
  ]);
  expect(() => comparisonCommands("all")).toThrow();
});

const hot = parts.map((p) => p + "hidden_case");
const other = ["first_case", "manual"];
const listed = [...hot, ...other];
const inventory =
  listed.map((n) => n + ": test").join("\r\n") +
  "\r\n\r\n" +
  listed.length +
  " tests, 0 benchmarks\r\n0 tests, 0 benchmarks\r\n";
function output(rows) {
  const ignored = Number(rows.includes("manual"));
  const cases = rows.map(
    (n) =>
      "test " + n + " ... " + (n === "manual" ? "ignored, manual only" : "ok"),
  );
  return [
    ...cases,
    "test result: ok. " +
      (cases.length - ignored) +
      " passed; 0 failed; " +
      ignored +
      " ignored; 0 measured; " +
      (listed.length - rows.length) +
      " filtered out; finished in 3.04s",
  ].join("\r\n");
}
it("compares statuses and identities independent of scheduling order", () => {
  const full = comparisonEvidence("reference", inventory, output(listed));
  const split = [
    ...comparisonEvidence("remaining", inventory, output(other)),
    ...comparisonEvidence("maintenance", inventory, output([...hot].reverse())),
  ];
  expect(split).toEqual(full);
  expect(split[0]).toMatchObject({ passed: 1, ignored: 1 });
  expect(JSON.stringify(split)).not.toContain("hidden_case");
  const changed = output(other)
    .replace("ignored, manual only", "ok")
    .replace("1 passed", "2 passed")
    .replace("1 ignored", "0 ignored");
  expect(
    comparisonEvidence("remaining", inventory, changed)[0].digest,
  ).not.toEqual(full[0].digest);
});
it.each([
  ["empty", ""],
  ["missing", output(hot.slice(1))],
  ["duplicate", output([...hot, hot[0]])],
  ["swapped", output([...hot.slice(1), other[0]])],
  ["extra", output(listed)],
  ["failed", output(hot).replace("0 failed", "1 failed")],
  ["wrong total", output(hot).replace("0 ignored", "1 ignored")],
  ["incomplete", output(hot).slice(0, -2)],
])("rejects %s rows in a comparison", (_kind, rows) => {
  expect(() => comparisonEvidence("maintenance", inventory, rows)).toThrow();
});
it("identifies the failed comparison without reporting names or output", () => {
  const counts = {};
  expect(() =>
    comparisonEvidence(
      "maintenance",
      inventory,
      output([...hot.slice(1), other[0]]),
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

it("accounts for complete isolated child output without counting a child as its parent", () => {
  // windows_conpty::run prints the stdout of an ignored child, including
  // libtest's own result, once for each parent that calls it.
  const child = [
    "running 1 test",
    "test manual ... ok",
    "",
    "test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; " +
      (listed.length - 1) +
      " filtered out; finished in 0.21s",
    "",
  ].join("\r\n");
  const full = comparisonEvidence(
    "reference",
    inventory,
    child + child + output(listed),
  );
  const part = (s) => comparisonEvidence("remaining", inventory, s)[0];
  expect(part(child + child + output(other))).toEqual(full[0]);
  expect(full[0]).toMatchObject({ passed: 1, ignored: 1 });
  expect(part(child + output(other)).digest).not.toBe(full[0].digest);
  expect(part(output(other)).digest).not.toBe(full[0].digest);
  for (const bad of [
    child.replace("manual", "first_case"),
    child.replace("manual", "not_in_the_list"),
    child.replace("0 failed", "1 failed"),
    child.replace(/\d+ filtered/, "4 filtered"),
    child.replace("running 1 test", "running 2 tests"),
  ])
    expect(() => part(bad + output(other))).toThrow();
  expect(() => part(child + output(["manual"]))).toThrow();
});
const workflow = readFileSync(
  ".github/workflows/windows-launch-prerequisites.yml",
  "utf8",
).replaceAll("\r", "");
const block = workflow
  .split("\n  comparison:\n")[1]
  .split("\n  selected:\n")[0];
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
      const body = block
        .split("run: |\n")
        .at(-1)
        .replace(/^ {10}/gm, "")
        .replace("${{ matrix.lane }}", "reference");
      writeFileSync(
        script,
        "$ErrorActionPreference = 'Stop'\n$env:PATH = (Get-Location).Path\n" +
          body,
      );
      const published = [
        "stage=results",
        "timing=cold7 ms=32 ok=1",
        "inventory=missing count=1",
        "group=remaining passed=1 ignored=0 digest=" + "f".repeat(64),
        "stage=incomplete",
      ];
      const rows = [
        "#< CLIXML",
        '<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04"><S S="warning">hidden</S></Objs>',
        "inventory=unknown count=0",
        "inventory=missing count=100000",
        "stage=results hidden",
        ...published,
      ];
      writeFileSync(
        join(root, "scripts/windows-ci-comparison.mjs"),
        "console.error('hidden'.repeat(30000));\n" +
          JSON.stringify(rows) +
          ".forEach(row => console.log(row));\n" +
          "process.exitCode = process.argv[2] === 'reference' ? 7 : 9;\n",
      );
      const result = spawnSync(
        "pwsh",
        ["-NoProfile", "-NonInteractive", "-File", script],
        {
          cwd: root,
          encoding: "utf8",
          timeout: 15000,
        },
      );
      if (result.error?.code === "ENOENT")
        return skip("PowerShell is unavailable");
      expect(result.status).toBe(7);
      expect(result.stdout.trim().split(/\r?\n/)).toEqual(published);
      expect(result.stderr.trim()).toBe("");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
