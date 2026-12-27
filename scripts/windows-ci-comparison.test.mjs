import { readFileSync } from "node:fs";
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
it("keeps diagnostics opt-in with no access to PR results or uploads", () => {
  const flow = readFileSync(
    ".github/workflows/windows-launch-prerequisites.yml",
    "utf8",
  ).replaceAll("\r", "");
  expect(
    flow.slice(flow.indexOf("\non:"), flow.indexOf("\npermissions:")),
  ).not.toMatch(/^  (?!workflow_dispatch:)\S/m);
  expect(flow).toContain("if: inputs.cohort != 'DeliveryComparison'");
  const job = flow.split("\n  comparison:\n")[1].split("\n  selected:\n")[0];
  expect(job).toContain("if: inputs.cohort == 'DeliveryComparison'");
  expect(job).toContain("max-parallel: 2");
  expect(job).toContain("persist-credentials: false");
  expect(job).not.toMatch(
    /upload-artifact|continue-on-error|secrets\.|actions\/cache/,
  );
  expect(readFileSync(".github/workflows/delivery.yml", "utf8")).not.toContain(
    "windows-ci-comparison",
  );
});
