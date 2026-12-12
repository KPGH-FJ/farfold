// Legacy output paths stay in this fixture so validation tests cover old receipts.
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";

export const digest = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");
const clone = (value) => structuredClone(value);

export async function receiptFixture(root, level) {
  const context = {
    agentId: "sample-agent",
    platform: "darwin-arm64",
    productCommit: "1234abcd",
    ...(level === "installed" || level === "real-agent"
      ? {
          app: {
            bundleId: "ai.farfold.desktop",
            version: "0.1.7",
            binarySha256: "a".repeat(64),
            installedPath: "/Applications/Farfold.app",
          },
          observedAgentVersion: "observed-1.2.3",
          selection: {
            serviceId: "selected-service-reference",
            modelId: "selected-model",
            reasoningId: "selected-reasoning",
          },
        }
      : {}),
  };
  const inputs = { product: "1234abcd", fixture: "stable-input-digest" };
  const installed = level === "installed" || level === "real-agent";
  const source = installed ? "installed-ui" : "test-runner";
  const required = [
    {
      observationId: "file-content",
      kind: "content-confirmed",
      source,
      expectedValue: "expected-content-digest",
    },
  ];
  if (level === "real-agent") {
    required.push({
      observationId: "official-permission",
      kind: "permission-readback",
      source: "official-interface",
      expectedValue: "restricted-confirmed",
    });
  }
  const manifest = {
    schemaVersion: 1,
    runId: "run-01",
    preparedAt: "2026-10-24T00:00:00Z",
    reviewBy: "2026-10-25T00:00:00Z",
    context,
    inputs,
    dependencies: [
      { id: "source:diff", kind: "source", fingerprint: "source-revision" },
      {
        id: "official:permission",
        kind: "official-contract",
        fingerprint: "observed-contract-v1",
      },
    ],
    expectedCases: [
      {
        caseId: "P18-file-content",
        agentId: context.agentId,
        standardIds: ["S5"],
        requirementIds: ["P18"],
        level,
        expectedOutcome: "success",
        safety: "observation",
        coveredConditions: [
          {
            conditionId: "requirement:P18",
            condition: "A complete requirement; selected observed branch.",
            excerpt: "selected observed branch",
          },
        ],
        requiredObservations: required,
        dependencies: ["source:diff", "official:permission"],
      },
    ],
  };
  const evidence = [];
  for (const [index, observation] of required.entries()) {
    const bytes = Buffer.from(`Observed evidence ${index}; no session body.\n`);
    const relative = `output/run/evidence-${index}.txt`;
    await writeFile(path.join(root, relative), bytes);
    evidence.push({
      path: relative,
      sha256: digest(bytes),
      visibility: "private",
      level,
      source: observation.source,
    });
  }
  const receipt = {
    schemaVersion: 1,
    runId: manifest.runId,
    manifest: {},
    attempts: [
      {
        attemptId: "attempt-01",
        caseId: manifest.expectedCases[0].caseId,
        startedAt: "2026-10-24T00:01:00Z",
        finishedAt: "2026-10-24T00:02:00Z",
        status: "completed",
        outcome: "success",
        level,
        context: clone(context),
        inputsBefore: clone(inputs),
        inputsAfter: clone(inputs),
        observations: required.map((item, index) => ({
          observationId: item.observationId,
          kind: item.kind,
          source: item.source,
          value: item.expectedValue,
          evidenceIndexes: [index],
        })),
        evidence,
      },
    ],
    inputsAfter: clone(inputs),
    finishedAt: "2026-10-24T00:03:00Z",
  };
  async function saveManifest() {
    const bytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`);
    await writeFile(path.join(root, "output/run/manifest.json"), bytes);
    receipt.manifest = {
      path: "output/run/manifest.json",
      sha256: digest(bytes),
      visibility: "public",
      privacyReviewed: true,
    };
  }
  await saveManifest();
  return { root, receipt, manifest, saveManifest };
}
