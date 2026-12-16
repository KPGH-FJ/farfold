import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { posix as path } from "node:path";
import {
  canonicalJson,
  publicReceiptSummary,
  readJsonInput as json,
  sealReceipt,
} from "./acceptance-receipts.mjs";
import {
  parseTaskReference,
  taskReferencePath,
} from "./agent-task-reference.mjs";
import { readTaskScenarios } from "./task-scenarios.mjs";
import { validProductScope } from "./acceptance-current.mjs";
import { checkPrivatePath, writeWindowsReceipt } from "./private-evidence.mjs";
import { observeInstalledApp } from "./observe-installed-app.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const source = "installed-ui";
const level = "installed";
const jsonText = (value) => `${JSON.stringify(value, null, 2)}\n`;
// Sealed references always use forward slashes, even on Windows.
const write = async (file, value) =>
  process.platform === "win32"
    ? writeWindowsReceipt(await realpath("."), file, jsonText(value))
    : writeFile(file, jsonText(value), { flag: "wx", mode: 0o600 });
const timestamp = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value));

function inputs(snapshot) {
  const { observedAt, ...identity } = snapshot;
  return {
    installation: sha256(canonicalJson(identity)),
    ...(snapshot.platform === "windows-x64"
      ? { installerSha256: snapshot.installerSha256 }
      : {}),
  };
}

// Include the rules shared by all scenarios in a related file. A progress
// update in the reference table alone does not change the case definition.
async function basisFingerprint(reference, ids) {
  const { byTask } = readTaskScenarios(process.cwd(), reference.tasks);
  const files = new Set(["PRODUCT.md"]);
  const requirements = ids.map((id) => {
    const task = reference.tasks.get(id);
    assert.ok(task);
    for (const target of byTask.get(id) ?? []) files.add(target.split("#")[0]);
    const { progress: _progress, ...rule } = task;
    return rule;
  });
  const documents = await Promise.all(
    [...files].sort().map(async (file) => [file, sha256(await readFile(file))]),
  );
  return sha256(
    canonicalJson({
      requirements,
      documents,
      // NEW items can require several packages without a single package
      // field. Include shared conditions and indirect dependencies as well.
      packages: [...reference.packages],
      common: reference.common,
      scope: reference.scope,
    }),
  );
}

async function begin(dir, specFile) {
  const spec = await json(specFile);
  if (spec.productScope !== undefined) {
    assert.ok(
      validProductScope(spec.productScope, spec.agentId, spec.accessPath),
      "Invalid current product scope.",
    );
  }
  if (spec.accessPath !== undefined) {
    assert.ok(
      typeof spec.accessPath === "string" &&
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(spec.accessPath),
      "Invalid observed access path.",
    );
  }
  const before = await observeInstalledApp(
    spec.threadSha256,
    spec.installerPath,
  );
  if (before.platform === "windows-x64") {
    assert.match(spec.productCommit, /^[0-9a-f]{40}$/);
    assert.match(spec.installerSha256, /^[0-9a-f]{64}$/);
    assert.equal(before.installerSha256, spec.installerSha256);
    assert.equal(before.app.version, spec.bundleVersion);
  }
  assert.equal(
    before.app.binarySha256,
    spec.binarySha256,
    "Observed app differs from declared build.",
  );
  const version = before.rollout?.agentVersion ?? spec.observedAgentVersion;
  assert.ok(
    typeof version === "string" && version,
    "Supply the observed Agent program version when no rollout is used.",
  );
  assert.ok(
    typeof spec.productCommit === "string" && spec.productCommit,
    "Supply actual build provenance, including any unrecorded source identity.",
  );
  if (spec.reviewBy !== undefined)
    assert.ok(
      timestamp(spec.reviewBy) &&
        Date.parse(spec.reviewBy) > Date.parse(before.observedAt),
      "Use a review horizon after the start of the run.",
    );
  assert.ok(
    /^[a-z][a-z0-9-]+$/.test(spec.agentId) &&
      /^[a-z][a-z0-9-]+$/.test(spec.caseId),
    "Invalid case or Agent ID.",
  );
  assert.ok(
    Array.isArray(spec.conditions) && spec.conditions.length > 0,
    "Specify covered requirement excerpts.",
  );
  assert.ok(
    spec.observations &&
      Object.getPrototypeOf(spec.observations) === Object.prototype &&
      Object.keys(spec.observations).length,
    "Specify expected UI observations.",
  );
  const task = parseTaskReference(await readFile(taskReferencePath, "utf8"));
  const coveredConditions = spec.conditions.map(({ id, excerpt }) => {
    const condition = task.tasks.get(id)?.completion;
    assert.ok(
      typeof excerpt === "string" && excerpt && condition?.includes(excerpt),
      `Excerpt missing from requirement ${id}.`,
    );
    return { conditionId: `requirement:${id}`, condition, excerpt };
  });
  const requiredObservations = Object.entries(spec.observations).map(
    ([observationId, expectedValue]) => {
      assert.ok(
        /^[a-z][a-z0-9-]+$/.test(observationId) &&
          typeof expectedValue === "boolean",
        "Expected named Boolean UI observations.",
      );
      return { observationId, kind: "ui-readback", source, expectedValue };
    },
  );
  const requirementIds = [...new Set(spec.conditions.map(({ id }) => id))];
  const manifest = {
    schemaVersion: 1,
    runId: path.basename(dir),
    preparedAt: before.observedAt,
    ...(spec.reviewBy ? { reviewBy: spec.reviewBy } : {}),
    context: {
      agentId: spec.agentId,
      ...(spec.accessPath === undefined ? {} : { accessPath: spec.accessPath }),
      platform: before.platform,
      productCommit: spec.productCommit,
      app: before.app,
      observedAgentVersion: version,
    },
    inputs: inputs(before),
    dependencies: [
      {
        id: "acceptance-basis",
        kind: "source",
        fingerprint: await basisFingerprint(task, requirementIds),
      },
      { id: "formal-app", kind: "app", fingerprint: before.app.binarySha256 },
      {
        id: "observed-platform",
        kind: "platform",
        fingerprint: `${before.platform}:${before.kernel}`,
      },
      { id: "observed-agent", kind: "agent-version", fingerprint: version },
      ...(before.rollout
        ? [
            {
              id: "owned-rollout",
              kind: "fixture",
              fingerprint: before.rollout.sha256,
            },
          ]
        : []),
    ],
    expectedCases: [
      {
        caseId: spec.caseId,
        agentId: spec.agentId,
        standardIds: [],
        requirementIds,
        ...(spec.productScope === undefined
          ? {}
          : { productScope: spec.productScope }),
        level,
        expectedOutcome: "success",
        safety: "observation",
        coveredConditions,
        requiredObservations,
        dependencies: [
          "acceptance-basis",
          "formal-app",
          "observed-platform",
          "observed-agent",
          ...(before.rollout ? ["owned-rollout"] : []),
        ],
      },
    ],
  };
  await checkPrivatePath(await realpath("."), dir, {
    directory: true,
    create: true,
  });
  await write(path.join(dir, "manifest.json"), manifest);
  await write(path.join(dir, "before.json"), before);
  return { preparedAt: before.observedAt };
}

async function finish(dir, uiFile) {
  const before = await json(path.join(dir, "before.json"));
  const manifestPath = path.join(dir, "manifest.json");
  const manifest = await json(manifestPath);
  const [expected] = manifest.expectedCases;
  const ui = await json(uiFile);
  assert.deepEqual(
    Object.keys(ui).sort(),
    ["finishedAt", "observations", "startedAt"],
    "Expected timestamps and scoped UI observations.",
  );
  assert.ok(
    timestamp(ui.startedAt) && timestamp(ui.finishedAt),
    "Expected UTC ISO timestamps with milliseconds.",
  );
  assert.deepEqual(
    Object.keys(ui.observations).sort(),
    expected.requiredObservations
      .map(({ observationId }) => observationId)
      .sort(),
    "Observed UI fields differ from selected evidence scope.",
  );
  assert.ok(
    Object.values(ui.observations).every((value) => typeof value === "boolean"),
    "Only Boolean UI observations may be stored.",
  );
  const after = await observeInstalledApp(
    before.rollout?.threadSha256,
    before.installerPath,
  );
  assert.ok(
    Date.parse(ui.startedAt) >= Date.parse(before.observedAt) &&
      Date.parse(ui.finishedAt) >= Date.parse(ui.startedAt) &&
      Date.parse(ui.finishedAt) <= Date.parse(after.observedAt),
    "UI observation is outside the recorded window.",
  );
  const matched = expected.requiredObservations.every(
    ({ observationId, expectedValue }) =>
      ui.observations[observationId] === expectedValue,
  );
  const stable =
    canonicalJson(inputs(after)) === canonicalJson(manifest.inputs);
  const uiPath = path.join(dir, "ui-observation.json");
  const afterPath = path.join(dir, "after.json");
  await checkPrivatePath(await realpath("."), dir, { directory: true });
  await write(uiPath, ui);
  await write(afterPath, after);
  assert.ok(
    stable,
    "App, process, environment, or owned rollout changed. Retain these observations and recapture against stable inputs.",
  );

  const basis = manifest.dependencies.find(
    ({ id }) => id === "acceptance-basis",
  );
  assert.ok(
    basis?.kind === "source" && expected.dependencies.includes(basis.id),
  );
  const current = parseTaskReference(await readFile(taskReferencePath, "utf8"));
  assert.equal(
    await basisFingerprint(current, expected.requirementIds),
    basis.fingerprint,
    "Acceptance rules changed. Preserve the observations and start a new case.",
  );

  const evidence = await Promise.all(
    [uiPath, path.join(dir, "before.json"), afterPath].map(
      async (file, index) => ({
        path: file,
        sha256: (await json(file, true)).sha256,
        visibility: "private",
        level,
        source: index === 0 ? source : "os-observation",
      }),
    ),
  );
  const observations = expected.requiredObservations.map(
    ({ expectedValue, ...item }) => ({
      ...item,
      value: ui.observations[item.observationId],
      evidenceIndexes: [0],
    }),
  );
  const actualsPath = path.join(dir, "actuals.json");
  await write(actualsPath, {
    attempts: [
      {
        attemptId: "observed",
        caseId: expected.caseId,
        startedAt: ui.startedAt,
        finishedAt: ui.finishedAt,
        status: "completed",
        outcome: matched ? "success" : "failure",
        level,
        context: manifest.context,
        inputsBefore: inputs(before),
        inputsAfter: inputs(after),
        observations,
        evidence,
      },
    ],
    inputsAfter: inputs(after),
    finishedAt: after.observedAt,
  });
  const report = await sealReceipt(
    manifestPath,
    actualsPath,
    path.join(dir, "receipt.json"),
  );
  if (!report.allExpectedOutcomesMatched) process.exitCode = 1;
  return publicReceiptSummary(report);
}

async function run(mode, ...args) {
  if (mode === "basis") {
    assert.ok(args.length);
    const reference = parseTaskReference(
      await readFile(taskReferencePath, "utf8"),
    );
    return {
      id: "acceptance-basis",
      kind: "source",
      fingerprint: await basisFingerprint(reference, [...new Set(args)]),
    };
  }
  const [dir, input, ...extra] = args;
  assert.ok(
    ["begin", "finish"].includes(mode) &&
      /^output\/private\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(
        dir ?? "",
      ) &&
      input &&
      !extra.length,
  );
  await checkPrivatePath(await realpath("."), dir, {
    directory: true,
    create: mode === "begin",
    newLeaf: mode === "begin",
  });
  return mode === "begin" ? begin(dir, input) : finish(dir, input);
}

try {
  const report = await run(...process.argv.slice(2));
  console.log(jsonText(report).trimEnd());
} catch (error) {
  console.error(
    error instanceof SyntaxError
      ? "Invalid evidence JSON."
      : error.code === "ERR_ASSERTION" &&
          error.message === "Invalid current product scope."
        ? "Invalid current product scope."
        : "Cannot record evidence. Check the inputs and owned output/private/<run> directory.",
  );
  process.exitCode = 1;
}
