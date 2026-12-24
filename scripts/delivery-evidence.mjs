import assert from "node:assert/strict";
import { resolve, win32 } from "node:path";
import { createHash } from "node:crypto";
import {
  canonicalJson,
  planRevalidation,
  readJsonInput,
  validateReceipt,
} from "./acceptance-receipts.mjs";
import { stableChecks } from "./delivery-check.mjs";
import {
  supplementInstalledScope,
  assertInstalledEvidencePlatforms,
  isEvidencePlatform,
} from "./delivery-scope.mjs";

const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/;
const dated = (value) =>
  typeof value === "string" &&
  timestamp.test(value) &&
  Number.isFinite(Date.parse(value));
const sha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;

async function reviewedJson(file, expectedDigest, rootDir) {
  assert.ok(
    typeof file === "string" && file && digest.test(expectedDigest),
    "A reviewed JSON file and its SHA-256 digest are required.",
  );
  assert.ok(
    !file.split(/[\\/]/).includes(".."),
    "Unsafe reviewed record path.",
  );
  let loaded;
  try {
    loaded = await readJsonInput(resolve(rootDir, file), true, rootDir);
  } catch {
    throw new Error("Reviewed record could not be read safely.");
  }
  assert.ok(loaded.sha256 === expectedDigest, "Reviewed record bytes changed.");
  return loaded.value;
}

async function validateStableReport(stable, head, rootDir) {
  const report = await reviewedJson(stable.report, stable.sha256, rootDir);
  assert.ok(
    report.mode === "stable" &&
      report.platform === "darwin-arm64" &&
      report.inputsStable === true &&
      report.head === head &&
      Array.isArray(report.results) &&
      report.results.every(({ exitCode }) => exitCode === 0),
    "Applicable stable checks must pass on the reviewed candidate.",
  );
  assert.deepEqual(
    report.results.map(({ command }) => command),
    stableChecks,
    "Stable check command list changed.",
  );
}

async function verifyReuse({
  entry,
  manifest,
  receipt,
  report,
  review,
  base,
  head,
  now,
  freshSince,
  rootDir,
}) {
  const ref = entry.revalidation;
  assert.ok(ref, "Historical evidence needs a current revalidation capture.");
  const capture = await reviewedJson(ref.path, ref.sha256, rootDir);
  assert.ok(
    capture?.base === base &&
      capture?.head === head &&
      capture?.receiptSha256 === entry.sha256,
    "Revalidation capture identity differs from this candidate or receipt.",
  );
  assert.ok(
    dated(capture.capturedAt) &&
      Date.parse(capture.capturedAt) >= Date.parse(receipt.finishedAt) &&
      Date.parse(capture.capturedAt) <= Date.parse(now),
    "Current inputs were not captured between receipt completion and delivery.",
  );
  assert.ok(
    dated(freshSince) &&
      Date.parse(capture.capturedAt) >= Date.parse(freshSince),
    "Current inputs must be captured within the current pull request window.",
  );
  assert.ok(
    Array.isArray(capture.currentDependencies) &&
      Array.isArray(capture.missingEvidence) &&
      Array.isArray(capture.concerns),
    "Historical evidence needs explicit dependencies, evidence availability, and known concerns.",
  );
  const dependencyIds = capture.currentDependencies.map(
    (item) => item?.dependencyId,
  );
  assert.equal(
    new Set(dependencyIds).size,
    dependencyIds.length,
    "The current capture has duplicate dependencies.",
  );
  const required = new Set(
    manifest.expectedCases.flatMap(({ dependencies }) => dependencies),
  );
  assert.ok(
    [...required].every((id) => dependencyIds.includes(id)),
    "The current capture is missing applicable dependency fingerprints.",
  );
  const revalidation = planRevalidation(manifest, {
    currentInputs: capture.currentInputs,
    changes: capture.currentDependencies,
    missingEvidence: capture.missingEvidence,
    concerns: capture.concerns,
    priorResults: report.cases,
    now,
  });
  if (revalidation.error)
    throw new Error(`Evidence revalidation failed: ${revalidation.error}.`);
  const reasons = [
    ...new Set(
      revalidation.cases
        .filter(({ action }) => action !== "reuse-candidate")
        .flatMap(({ reasons }) => reasons),
    ),
  ];
  assert.ok(
    revalidation.cases.length > 0 &&
      revalidation.cases.every(({ action }) => action === "reuse-candidate"),
    `Historical evidence must be revalidated: ${reasons.join(", ")}.`,
  );
  const bindings = review.revalidations;
  assert.ok(
    Array.isArray(bindings) &&
      bindings.filter(
        (binding) =>
          binding?.receiptSha256 === entry.sha256 &&
          binding?.revalidationSha256 === ref.sha256,
      ).length === 1,
    "Independent review of this candidate must bind the receipt and current revalidation digests.",
  );
  return { revalidationSha256: ref.sha256, revalidatedAt: capture.capturedAt };
}

async function verifyInstalledBuild(
  entry,
  { manifest, installedRequired, merge, sourceTrees, rootDir },
) {
  if (!entry.build && !installedRequired)
    return { buildSha256: null, sourceTree: null };
  assert.ok(
    entry.build,
    "Applicable installation evidence needs a digest-bound build record from the candidate checkout.",
  );
  const build = await reviewedJson(
    entry.build.path,
    entry.build.sha256,
    rootDir,
  );
  assert.ok(
    build?.schemaVersion === 1 &&
      sha.test(build.sourceCommit) &&
      sha.test(build.sourceTree) &&
      build.sourceCommit === entry.productCommit &&
      build.binarySha256 === entry.binarySha256 &&
      build.platform === manifest.context.platform &&
      build.bundleVersion === manifest.context.app.version &&
      (!build.platform.startsWith("windows-") ||
        (digest.test(build.installerSha256) &&
          build.installerSha256 === manifest.inputs.installerSha256)) &&
      dated(build.builtAt) &&
      Date.parse(build.builtAt) <= Date.parse(manifest.preparedAt),
    "The build record must match the sealed installation and predate test preparation.",
  );
  assert.equal(
    build.sourceTree,
    sourceTrees?.[entry.productCommit],
    "Installed build source tree differs from the GitHub candidate.",
  );
  assert.equal(
    build.sourceTree,
    sourceTrees?.[merge],
    "Installed build source tree differs from the tested merge preview.",
  );
  return { buildSha256: entry.build.sha256, sourceTree: build.sourceTree };
}

// The Windows lifecycle job does not launch the app. Bind the actual
// process snapshots and UI values from record-installed-case to its build.
async function verifyWindowsObservation(receipt, manifest, rootDir) {
  const { app, platform } = manifest.context;
  assert.ok(
    /^[a-z]:\\(?:[^\\/:*?"<>|]+\\)+farfold\.exe$/i.test(app.installedPath) &&
      win32.normalize(app.installedPath) === app.installedPath,
    "Expected the installed Windows Farfold executable.",
  );
  for (const { caseId } of manifest.expectedCases) {
    const attempt = receipt.attempts.findLast((item) => item.caseId === caseId);
    const snapshots = attempt.evidence.filter(
      (ref) => ref.source === "os-observation",
    );
    assert.ok(
      snapshots.length === 2 && snapshots[0].sha256 !== snapshots[1].sha256,
      "Windows evidence requires distinct before and after observations.",
    );
    for (const [index, ref] of snapshots.entries()) {
      const { observedAt, ...identity } = await reviewedJson(
        ref.path,
        ref.sha256,
        rootDir,
      );
      const installation = createHash("sha256")
        .update(canonicalJson(identity))
        .digest("hex");
      assert.ok(
        dated(observedAt) &&
          (index === 0
            ? Date.parse(observedAt) >= Date.parse(manifest.preparedAt) &&
              Date.parse(observedAt) <= Date.parse(attempt.startedAt)
            : Date.parse(observedAt) >= Date.parse(attempt.finishedAt) &&
              Date.parse(observedAt) <= Date.parse(receipt.finishedAt)) &&
          installation === manifest.inputs.installation &&
          identity.platform === platform &&
          typeof identity.kernel === "string" &&
          identity.kernel.trim() &&
          identity.installerSha256 === manifest.inputs.installerSha256 &&
          digest.test(identity.installerSha256) &&
          canonicalJson(identity.app) === canonicalJson(app) &&
          Number.isSafeInteger(identity.running?.pid) &&
          identity.running.pid > 0 &&
          dated(identity.running.started) &&
          Date.parse(identity.running.started) <= Date.parse(observedAt),
        "Windows process identity or observation window differs from the sealed installation.",
      );
    }
    const observations = attempt.observations.filter(
      (item) => item.source === "installed-ui",
    );
    assert.ok(
      observations.length,
      "A Windows installed UI observation is required.",
    );
    const indexes = new Set(
      observations.flatMap((item) => item.evidenceIndexes),
    );
    for (const index of indexes) {
      const ref = attempt.evidence[index];
      const ui = await reviewedJson(ref.path, ref.sha256, rootDir);
      assert.ok(
        ui.startedAt === attempt.startedAt &&
          ui.finishedAt === attempt.finishedAt &&
          observations
            .filter((item) => item.evidenceIndexes.includes(index))
            .every(
              (item) => ui.observations?.[item.observationId] === item.value,
            ),
        "Windows UI originals differ from the observed case.",
      );
    }
  }
}

async function verifyInstalledReceipt(
  entry,
  {
    base,
    head,
    merge,
    installedRequired,
    sourceTrees,
    review,
    now,
    freshSince,
    rootDir,
  },
) {
  const receipt = await reviewedJson(entry?.path, entry?.sha256, rootDir);
  const report = await validateReceipt(receipt, {
    rootDir,
    retainManifest: true,
  });
  const { manifest } = report;
  const errors = [...new Set(report.errors.map(({ code }) => code))];
  assert.ok(
    report.allExpectedOutcomesMatched &&
      report.cases.every(({ level }) =>
        ["installed", "real-agent"].includes(level),
      ),
    `Installed verification requires matching installed observations${errors.length ? `: ${errors.join(", ")}` : ""}.`,
  );
  assert.ok(
    Date.parse(receipt.finishedAt) <= Date.parse(now),
    "Installed receipt finishes after the delivery time.",
  );
  assert.ok(
    !manifest.reviewBy || Date.parse(now) < Date.parse(manifest.reviewBy),
    "Installed receipt has expired: review-horizon-reached.",
  );
  assert.ok(
    Array.isArray(entry.requirementIds) &&
      entry.requirementIds.length > 0 &&
      entry.requirementIds.every((requirement) =>
        report.cases.some(({ requirementIds }) =>
          requirementIds.includes(requirement),
        ),
      ),
    "Installed receipt requirements differ from the reviewed scope.",
  );
  assert.ok(
    manifest.context.productCommit === entry.productCommit &&
      manifest.context.app.binarySha256 === entry.binarySha256,
    "Installed receipt identity differs from the reviewed build.",
  );
  assert.ok(
    isEvidencePlatform(manifest.context.platform),
    "Installed evidence must identify the actual macOS arm64 or native Windows platform.",
  );
  if (manifest.context.platform === "macos-arm64") {
    assert.equal(
      manifest.context.app.installedPath,
      "/Applications/Farfold.app",
      "Expected the formal macOS application.",
    );
  } else {
    await verifyWindowsObservation(receipt, manifest, rootDir);
  }
  if (installedRequired) {
    assert.ok(
      [head, merge].includes(entry.productCommit),
      "Applicable installation evidence must identify a build of this candidate.",
    );
  }
  assert.ok(
    ["fresh", "reuse"].includes(entry.mode),
    "Specify fresh or reuse as the installed receipt mode.",
  );
  assert.ok(
    entry.mode === "reuse" || !Object.hasOwn(entry, "revalidation"),
    "Newly executed evidence cannot carry a historical revalidation capture.",
  );
  if (entry.mode === "fresh") {
    assert.ok(
      dated(freshSince) &&
        Date.parse(manifest.preparedAt) >= Date.parse(freshSince),
      "Newly executed evidence must be prepared within the current pull request window; older evidence requires reuse and revalidation.",
    );
  }
  const revalidation =
    entry.mode === "reuse"
      ? await verifyReuse({
          entry,
          manifest,
          receipt,
          report,
          review,
          base,
          head,
          now,
          freshSince,
          rootDir,
        })
      : { revalidationSha256: null, revalidatedAt: null };
  const build = await verifyInstalledBuild(entry, {
    manifest,
    installedRequired,
    merge,
    sourceTrees,
    rootDir,
  });
  return {
    mode: entry.mode,
    receiptSha256: entry.sha256,
    manifestSha256: receipt.manifest.sha256,
    productCommit: entry.productCommit,
    binarySha256: entry.binarySha256,
    platform: manifest.context.platform,
    requirementIds: entry.requirementIds,
    // Each required observation has already been checked against its own
    // attempt. A coincidentally named value in a different case cannot count.
    observations: manifest.expectedCases.map(
      ({ caseId, requiredObservations }) => ({
        caseId,
        ids: requiredObservations.map((o) => o.observationId),
      }),
    ),
    preparedAt: manifest.preparedAt,
    finishedAt: receipt.finishedAt,
    reviewBy: manifest.reviewBy ?? null,
    ...revalidation,
    ...build,
  };
}

export class MissingObservations extends Error {}

/** Verify from private originals, then return only fields suitable for a delivery attestation. */
export async function validateLocalDeliveryRecord(
  record,
  {
    base,
    head,
    merge,
    scope,
    sourceTrees,
    freshSince,
    now = new Date().toISOString(),
    rootDir = process.cwd(),
  },
) {
  assert.ok(
    sha.test(base) && sha.test(head) && sha.test(merge) && dated(now),
    "Full candidate identifiers and a valid delivery time are required.",
  );
  assert.ok(
    record?.base === base && record?.head === head,
    "The delivery record does not match this base and candidate.",
  );
  const { review, stable, installed } = record;
  assert.ok(
    review?.verdict === "approved" &&
      review.base === base &&
      review.head === head &&
      typeof review.reviewer === "string" &&
      review.reviewer.trim() &&
      typeof review.summary === "string" &&
      review.summary.trim(),
    "An independent review of this exact base and head must be recorded.",
  );
  const installedScope = supplementInstalledScope(
    scope,
    review.additionalInstalled,
  );
  for (const [name, claim, required] of [
    ["stable", stable, scope.macProduct],
    ["installed", installed, installedScope.product],
  ]) {
    assert.ok(
      claim?.required === required,
      `The ${name} applicability claim differs from the assessed candidate scope.`,
    );
    assert.ok(
      typeof claim?.reason === "string" && claim.reason.trim(),
      `Record why ${name} verification applies or does not apply.`,
    );
  }
  if (scope.macProduct) await validateStableReport(stable, head, rootDir);
  assert.ok(
    Array.isArray(installed.receipts) && installed.receipts.length <= 20,
    "Record a finite list of installed verification receipt paths.",
  );
  const receipts = [];
  for (const entry of installed.receipts) {
    receipts.push(
      await verifyInstalledReceipt(entry, {
        base,
        head,
        merge,
        installedRequired: installedScope.product,
        sourceTrees,
        review,
        now,
        freshSince,
        rootDir,
      }),
    );
  }
  assertInstalledEvidencePlatforms(installedScope, receipts);
  const missing = (review.additionalInstalled ?? []).flatMap(
    ({ platform, caseId, wholeCase, observationIds }, i) =>
      receipts.some(
        (receipt) =>
          receipt.platform === platform &&
          receipt.observations.some(
            (row) =>
              row.caseId === caseId &&
              (wholeCase === true ||
                observationIds.every((id) => row.ids.includes(id))),
          ),
      )
        ? []
        : [String(i + 1) + "@" + platform],
  );
  // Only review positions and previously validated platform names are safe.
  if (missing.length)
    throw new MissingObservations(
      "Additional installed verification needs a matching platform and case. Review entries missing " +
        missing.join(", "),
    );
  return {
    base,
    head,
    merge,
    stable: {
      required: scope.macProduct,
      sha256: scope.macProduct ? stable.sha256 : null,
    },
    installed: {
      required: installedScope.product,
      receipts: receipts.map(({ observations, ...summary }) => summary),
    },
  };
}
