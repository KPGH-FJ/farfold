import { spawnSync } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateReceipt } from "./acceptance-receipts.mjs";
import {
  assertCurrentRequirementCoverage,
  loadEffectiveRequirements,
  resolveEffectiveRequirements,
} from "./effective-requirements.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const reportExit = { passed: 0, failed: 1, blocked: 2, insufficient: 3 };

export function parseVerificationArguments(
  [taskId, ...args],
  { allowInputs = false } = {},
) {
  if (
    !/^(DEV-\d+|AC-[A-Z0-9]+(?:-[A-Z0-9]+)*|P\d+|H\d+|ARCH-\d+|NEW-\d+)$/.test(
      taskId ?? "",
    )
  )
    throw new Error("Give a task or acceptance ID.");
  const tests = [];
  const inputs = [];
  let receipt;
  const packages = [];
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (
      flag === "--test" &&
      /^(?:scripts|src)\/[A-Za-z0-9_./-]+\.test\.(?:mjs|tsx?)$/.test(
        value ?? "",
      ) &&
      !value.split("/").includes("..")
    )
      tests.push(value);
    else if (
      flag === "--receipt" &&
      value &&
      !value.startsWith("--") &&
      !receipt
    )
      receipt = value;
    else if (
      allowInputs &&
      flag === "--input" &&
      value &&
      !value.startsWith("-") &&
      !value.includes("\\") &&
      !value
        .split("/")
        .some((segment) => !segment || segment === "." || segment === "..")
    )
      inputs.push(value);
    else if (
      flag === "--package" &&
      /^[A-NXZ](?:,[A-NXZ])*$/.test(value ?? "") &&
      !packages.length
    )
      packages.push(...value.split(","));
    else throw new Error(`Invalid verification argument: ${flag}`);
  }
  return {
    taskId,
    tests,
    receipt,
    packages,
    ...(inputs.length ? { inputs } : {}),
  };
}

function runCheck(program, args, cwd) {
  const observed = spawnSync(program, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  return {
    command: [program, ...args],
    status:
      observed.error || observed.signal
        ? "blocked"
        : observed.status === 0
          ? "passed"
          : "failed",
    exitCode: observed.status,
    output: observed.stdout?.trim() ?? "",
    detail:
      observed.error?.message ??
      observed.stderr?.trim() ??
      observed.signal ??
      null,
  };
}

export function assertReceiptCoversTask(effective, taskId, packages, manifest) {
  const selected = resolveEffectiveRequirements(effective, [taskId], packages);
  const ids = new Set(
    [...selected.current, ...selected.tasks].map(({ id }) => id),
  );
  const applicable = manifest.expectedCases.filter(({ requirementIds }) =>
    requirementIds.some((id) => ids.has(id)),
  );
  if (!applicable.length) {
    const historical = [
      ...new Set(
        manifest.expectedCases.flatMap(({ requirementIds }) => requirementIds),
      ),
    ]
      .filter((id) =>
        effective.routes
          .get(id)
          ?.scenarioIds.some((scenario) => ids.has(scenario)),
      )
      .sort();
    if (historical.length)
      throw new Error(
        `The receipt covers historical requirements ${historical.join(", ")}; current verification requires evidence bound to the effective specification.`,
      );
    throw new Error("The receipt does not cover the selected task.");
  }
  for (const entry of applicable)
    assertCurrentRequirementCoverage(effective, entry, manifest);
}

export async function verifyFeature(
  { taskId, tests, packages, receipt },
  cwd = root,
) {
  for (const test of tests) {
    const info = await stat(resolve(cwd, test)).catch(() => null);
    if (!info?.isFile())
      return {
        taskId,
        status: "blocked",
        steps: [
          {
            status: "blocked",
            detail: `Selected test file is unavailable: ${test}`,
          },
        ],
      };
  }
  const tasks = [
    taskId,
    ...(packages.length ? ["--package", packages.join(",")] : []),
  ];
  const steps = [];
  for (const [program, args] of [
    [process.execPath, ["scripts/read-agent-task.mjs", ...tasks]],
    [process.execPath, ["scripts/check-project-docs.mjs"]],
    ...(tests.length
      ? [["corepack", ["pnpm", "exec", "vitest", "run", ...tests]]]
      : []),
  ]) {
    const step = runCheck(program, args, cwd);
    steps.push(step);
    if (step.status !== "passed") return { taskId, status: step.status, steps };
  }
  if (receipt) {
    try {
      const value = JSON.parse(await readFile(resolve(cwd, receipt), "utf8"));
      const report = await validateReceipt(value, {
        rootDir: cwd,
        retainManifest: true,
      });
      if (!report.mechanicallyValid || !report.complete)
        throw new Error("The receipt is incomplete or mechanically invalid.");
      const effective = loadEffectiveRequirements(cwd);
      assertReceiptCoversTask(effective, taskId, packages, report.manifest);
      const status = report.allExpectedOutcomesMatched ? "passed" : "failed";
      steps.push({ receipt, status, counts: report.counts });
      if (status === "failed") return { taskId, status, steps };
    } catch (error) {
      steps.push({ receipt, status: "insufficient", detail: error.message });
      return { taskId, status: "insufficient", steps };
    }
  }
  return { taskId, status: "passed", steps, acceptanceVerified: false };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const report = await verifyFeature(
      parseVerificationArguments(process.argv.slice(2)),
    );
    console.log(JSON.stringify(report));
    process.exitCode = reportExit[report.status];
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
