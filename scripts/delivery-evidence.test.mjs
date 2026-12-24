import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  linkSync,
  renameSync,
  symlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  canonicalJson,
  planRevalidation,
  validateReceipt,
} from "./acceptance-receipts.mjs";
import {
  requiredAffectedCommands,
  requiredWindowsAffectedCommands,
  windowsAffectedTests,
  stableChecks,
} from "./delivery-check.mjs";
import { classifyDeliveryPaths } from "./delivery-scope.mjs";
import { receiptRoot } from "./receipt-directory.fixture.mjs";
import { validateLocalDeliveryRecord } from "./delivery-evidence.mjs";

const base = "1".repeat(40);
const head = "2".repeat(40);
const merge = "3".repeat(40);
const headTree = "4".repeat(40);
const mergeTree = headTree;
const defaultCandidate = { base, head, merge, headTree, mergeTree };
const binarySha256 = "a".repeat(64);
const now = "2026-11-24T09:30:00Z";
const freshSince = "2026-10-23T23:40:00Z";
const roots = [];
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function fixture({
  reviewBy,
  mode = "fresh",
  platform = "macos-arm64",
  candidate = defaultCandidate,
  rootDir = receiptRoot(roots),
  installedPath,
  folder,
  observationId = "ui",
  combined = false,
} = {}) {
  const { base, head, merge, headTree, mergeTree } = candidate;
  const windows = platform.startsWith("windows-");
  const directory = folder
    ? "output/" + folder
    : windows
      ? "output/windows"
      : "output";
  const file = (name) => directory + "/" + name;
  mkdirSync(join(rootDir, directory), { recursive: true });
  function writeJson(path, value) {
    const bytes = JSON.stringify(value);
    writeFileSync(join(rootDir, path), bytes);
    return digest(bytes);
  }
  const context = {
    agentId: "delivery-controlled-sample",
    platform,
    productCommit: head,
    app: {
      bundleId: "ai.farfold.desktop",
      version: "0.1.7",
      binarySha256,
      installedPath:
        installedPath ??
        (windows
          ? "C:\\Synthetic\\Farfold\\farfold.exe"
          : "/Applications/Farfold.app"),
    },
    observedAgentVersion: "sample-v1",
  };
  const identity = {
    platform,
    kernel: "synthetic",
    app: context.app,
    installerSha256: "b".repeat(64),
    running: { pid: 42, started: "2026-10-23T23:59:00Z" },
  };
  const inputs = windows
    ? {
        installation: digest(canonicalJson(identity)),
        installerSha256: identity.installerSha256,
      }
    : { installation: "private-fingerprint-fixture" };
  const manifest = {
    schemaVersion: 1,
    runId: "expiry-control",
    preparedAt: "2026-10-24T00:00:00Z",
    ...(reviewBy ? { reviewBy } : {}),
    context,
    inputs,
    dependencies: [{ id: "app", kind: "app", fingerprint: binarySha256 }],
    expectedCases: [
      {
        caseId: "draft",
        agentId: context.agentId,
        standardIds: [],
        requirementIds: ["P01"],
        level: "installed",
        expectedOutcome: "success",
        safety: "observation",
        coveredConditions: [
          {
            conditionId: "requirement:P01",
            condition: "Draft held",
            excerpt: "Draft held",
          },
        ],
        requiredObservations: [
          {
            observationId,
            kind: "draft-readback",
            source: "installed-ui",
            expectedValue: true,
          },
        ],
        dependencies: ["app"],
      },
    ],
  };
  if (combined) {
    const required = manifest.expectedCases[0].requiredObservations;
    required.push({ ...required[0], observationId: "restore" });
  }
  const manifestSha256 = writeJson(file("manifest.json"), manifest);
  const original = "Synthetic draft guard observation";
  const originalPath = file("private-ui-observation.txt");
  writeFileSync(join(rootDir, originalPath), original);
  const finishedAt = "2026-10-24T00:02:00Z";
  const receipt = {
    schemaVersion: 1,
    runId: manifest.runId,
    manifest: {
      path: file("manifest.json"),
      sha256: manifestSha256,
      visibility: "private",
    },
    attempts: [
      {
        attemptId: "one",
        caseId: "draft",
        startedAt: "2026-10-24T00:01:00Z",
        finishedAt,
        status: "completed",
        outcome: "success",
        level: "installed",
        context,
        inputsBefore: inputs,
        inputsAfter: inputs,
        observations: [
          {
            observationId,
            kind: "draft-readback",
            source: "installed-ui",
            value: true,
            evidenceIndexes: [0],
          },
        ],
        evidence: [
          {
            path: originalPath,
            sha256: digest(original),
            visibility: "private",
            level: "installed",
            source: "installed-ui",
          },
        ],
      },
    ],
    inputsAfter: inputs,
    finishedAt,
  };
  if (windows) {
    const attempt = receipt.attempts[0];
    if (combined)
      attempt.observations.push({
        ...attempt.observations[0],
        observationId: "restore",
      });
    const observed = {
      startedAt: attempt.startedAt,
      finishedAt,
      observations: Object.fromEntries(
        attempt.observations.map((o) => [o.observationId, true]),
      ),
    };
    attempt.evidence = [
      ["ui.json", "installed-ui", observed],
      [
        "before.json",
        "os-observation",
        { ...identity, observedAt: manifest.preparedAt },
      ],
      ["after.json", "os-observation", { ...identity, observedAt: finishedAt }],
    ].map(([name, source, value]) => ({
      path: file(name),
      sha256: writeJson(file(name), value),
      visibility: "private",
      level: "installed",
      source,
    }));
  }
  const receiptSha256 = writeJson(file("receipt.json"), receipt);
  const buildReport = {
    schemaVersion: 1,
    sourceCommit: head,
    sourceTree: headTree,
    binarySha256,
    platform: context.platform,
    bundleVersion: context.app.version,
    ...(windows ? { installerSha256: identity.installerSha256 } : {}),
    builtAt: "2026-10-23T23:45:00Z",
  };
  const build = {
    path: file("build.json"),
    sha256: writeJson(file("build.json"), buildReport),
  };
  const entry = {
    mode,
    path: file("receipt.json"),
    sha256: receiptSha256,
    productCommit: head,
    binarySha256,
    requirementIds: ["P01"],
    build,
  };
  const record = {
    base,
    head,
    review: {
      base,
      head,
      verdict: "approved",
      reviewer: "control",
      summary: "Review record fixture",
    },
    stable: {
      required: true,
      reason: "App paths changed",
      report: file("stable.json"),
      sha256: writeJson(file("stable.json"), {
        mode: "stable",
        platform: "darwin-arm64",
        inputsStable: true,
        head,
        results: stableChecks.map((command) => ({ command, exitCode: 0 })),
      }),
    },
    installed: {
      required: true,
      reason: "App paths changed",
      receipts: [entry],
    },
  };
  const capture = {
    base,
    head,
    receiptSha256,
    capturedAt: "2026-11-24T09:00:00Z",
    currentInputs: inputs,
    currentDependencies: [{ dependencyId: "app", fingerprint: binarySha256 }],
    missingEvidence: [],
    concerns: [],
  };
  function bindCapture({ reviewed = true } = {}) {
    const path = file("current-inputs.json");
    entry.revalidation = { path, sha256: writeJson(path, capture) };
    if (reviewed)
      record.review.revalidations = [
        { receiptSha256, revalidationSha256: entry.revalidation.sha256 },
      ];
  }
  if (mode === "reuse") bindCapture();
  const options = {
    base,
    head,
    merge,
    now,
    freshSince,
    rootDir,
    scope: { product: true, macProduct: true, windowsProduct: false },
    sourceTrees: { [head]: headTree, [merge]: mergeTree },
  };
  return {
    record,
    options,
    entry,
    receipt,
    identity,
    manifest,
    capture,
    bindCapture,
    buildReport,
    originalPath,
    writeJson,
  };
}

describe("dispatch to the existing acceptance revalidation rules", () => {
  it("rejects the same candidate with an expired receipt that still matches every observation", async () => {
    const f = fixture({ reviewBy: now });
    const predecessor = await validateReceipt(f.receipt, {
      rootDir: f.options.rootDir,
    });
    expect(predecessor.allExpectedOutcomesMatched).toBe(true);
    expect(
      planRevalidation(f.manifest, {
        now,
        currentInputs: f.manifest.inputs,
        priorResults: predecessor.cases,
      }).cases,
    ).toMatchObject([
      { action: "revalidate", reasons: ["review-horizon-reached"] },
    ]);
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("review-horizon-reached");
  });

  it("accepts freshly executed candidate evidence without a review horizon and exports no private paths or inputs", async () => {
    const f = fixture();
    const summary = await validateLocalDeliveryRecord(f.record, f.options);
    expect(summary.installed.receipts[0]).toMatchObject({
      mode: "fresh",
      platform: "macos-arm64",
      preparedAt: f.manifest.preparedAt,
      reviewBy: null,
      revalidationSha256: null,
      revalidatedAt: null,
      buildSha256: f.entry.build.sha256,
      sourceTree: headTree,
    });
    expect(JSON.stringify(summary)).not.toMatch(
      /private-fingerprint|output\/|private-ui-observation/,
    );
  });

  it("requires native Windows receipt bytes rather than a macOS substitute", async () => {
    const f = fixture();
    f.options.scope = {
      product: true,
      macProduct: false,
      windowsProduct: true,
    };
    f.record.stable.required = false;
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("native Windows installed evidence");
  });

  it("accepts a sealed Windows fixture under Windows-only scope without the seven macOS checks", async () => {
    const f = fixture({ platform: "windows-x64" });
    f.options.scope = {
      product: true,
      macProduct: false,
      windowsProduct: true,
    };
    f.record.stable = { required: false, reason: "Candidate is Windows-only" };
    const summary = await validateLocalDeliveryRecord(f.record, f.options);
    expect(summary.stable).toEqual({ required: false, sha256: null });
    expect(summary.installed.receipts[0]).toMatchObject({
      platform: "windows-x64",
      sourceTree: headTree,
    });
  });

  it("requires both installed platforms on a mixed-platform candidate", async () => {
    const f = fixture({ platform: "windows-x64" });
    f.options.scope.windowsProduct = true;
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("macOS arm64 installed evidence");
  });

  it.each([
    ["a different version", { bundleVersion: "0.1.8" }],
    ["a different program", { binarySha256: "e".repeat(64) }],
    ["a different installer", { installerSha256: "f".repeat(64) }],
    ["a Mac build", { platform: "macos-arm64" }],
  ])("rejects Windows observations for %s", async (_name, mismatch) => {
    const f = fixture({ platform: "windows-x64" });
    f.entry.build.sha256 = f.writeJson(f.entry.build.path, {
      ...f.buildReport,
      ...mismatch,
    });
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("build record must match");
  });

  it("rejects Mac paths in evidence labelled as Windows", async () => {
    const f = fixture({
      platform: "windows-x64",
      installedPath: "/Applications/Farfold.app",
    });
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("Windows Farfold executable");
  });

  it.each([
    [
      "missing observations",
      (f, attempt) => {
        attempt.observations = [];
      },
      "matching installed observations",
    ],
    [
      "missing process proof",
      (f, attempt) => {
        attempt.evidence.pop();
      },
      "before and after observations",
    ],
    [
      "a changed process",
      (f, attempt) => {
        const ref = attempt.evidence[2];
        ref.sha256 = f.writeJson(ref.path, {
          ...f.identity,
          running: { ...f.identity.running, pid: 43 },
          observedAt: attempt.finishedAt,
        });
      },
      "Windows process identity",
    ],
    [
      "a changed UI original",
      (f, attempt) => {
        const ref = attempt.evidence[0];
        ref.sha256 = f.writeJson(ref.path, {
          startedAt: attempt.startedAt,
          finishedAt: attempt.finishedAt,
          observations: { ui: false },
        });
      },
      "Windows UI originals",
    ],
  ])(
    "rejects Windows evidence with %s even after resealing",
    async (_name, change, message) => {
      const f = fixture({ platform: "windows-x64" });
      change(f, f.receipt.attempts[0]);
      f.entry.sha256 = f.writeJson(f.entry.path, f.receipt);
      await expect(
        validateLocalDeliveryRecord(f.record, f.options),
      ).rejects.toThrow(message);
    },
  );

  it("returns only the missing Windows behavior and keeps both verified draft observations", async () => {
    const f = fixture();
    const windows = { platform: "windows-x64", rootDir: f.options.rootDir };
    const win = fixture(windows);
    f.record.installed.receipts.push(win.entry);
    const required = (platform, observationId) => ({
      platform,
      caseId: "draft",
      observationIds: [observationId],
      reason: "Observation decided before verification",
    });
    f.record.review.additionalInstalled = [
      required("macos-arm64", "ui"),
      required("windows-x64", "ui"),
      required("windows-x64", "restore"),
    ];
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow(/missing.*3@windows-x64/);
    // Supply a separate sealed case with the extra observation, without
    // replacing either original or splitting an older multi-case receipt.
    const extra = fixture({
      ...windows,
      folder: "supplement",
      observationId: "restore",
    });
    f.record.installed.receipts.push(extra.entry);
    const summary = await validateLocalDeliveryRecord(f.record, f.options);
    expect(summary.installed.receipts.map((x) => x.receiptSha256)).toEqual([
      f.entry.sha256,
      win.entry.sha256,
      extra.entry.sha256,
    ]);
    expect(JSON.stringify(summary)).not.toContain("restore");
    f.record.review.additionalInstalled[2].platform = "macos-arm64";
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow(/missing.*3@macos-arm64/);
    f.record.review.additionalInstalled[2] = {
      ...required("windows-x64", "ui"),
      observationIds: ["ui", "restore"],
    };
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow(/missing.*3@windows-x64/);
    const paired = fixture({
      ...windows,
      folder: "together",
      combined: true,
    });
    f.record.installed.receipts.push(paired.entry);
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).resolves.toHaveProperty("installed");
  });

  it("adds an installed platform and exact case through the existing candidate review without waiving Mac evidence", async () => {
    const f = fixture();
    const extra = {
      platform: "windows-x64",
      caseId: "draft",
      reason: "Cross-platform recovery risk",
    };
    f.record.review.additionalInstalled = [extra];
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("native Windows installed evidence");
    const windows = fixture({
      platform: "windows-x64",
      rootDir: f.options.rootDir,
    });
    f.record.installed.receipts.push(windows.entry);
    const summary = await validateLocalDeliveryRecord(f.record, f.options);
    expect(summary.installed.receipts.map((item) => item.platform)).toEqual([
      "macos-arm64",
      "windows-x64",
    ]);
    expect(JSON.stringify(summary)).not.toContain(extra.reason);
    extra.caseId = "different";
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("matching platform and case");
    extra.caseId = "draft";
    f.record.installed.receipts.shift();
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("macOS arm64 installed evidence");
  });

  it.each([
    { reason: " " },
    { caseId: "" },
    { platform: "Windows" },
    { required: false },
  ])("rejects invalid supplement %o", async (fields) => {
    const f = fixture();
    f.record.review.additionalInstalled = [
      {
        platform: "macos-arm64",
        caseId: "draft",
        reason: "Shared draft",
        ...fields,
      },
    ];
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("Supplemental verification");
  });

  it("supplements installed Mac coverage without reclassifying the original engineering scope", async () => {
    const f = fixture();
    f.options.scope = classifyDeliveryPaths(["scripts/check-design.mjs"]);
    f.record.stable = { required: false, reason: "No product change" };
    f.record.review.additionalInstalled = [
      { platform: "macos-arm64", caseId: "draft", reason: "Manual check" },
    ];
    const result = await validateLocalDeliveryRecord(f.record, f.options);
    expect(result.stable.required).toBe(false);
    expect(result.installed.required).toBe(true);
    f.options.scope = classifyDeliveryPaths(["src/components/ThreadView.tsx"]);
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("stable applicability");
  });

  it("keeps the baseline Mac requirement for a wordmark and allows explicit Windows verification", async () => {
    const f = fixture();
    f.options.scope = classifyDeliveryPaths(["public/brand/wordmark.svg"]);
    const result = await validateLocalDeliveryRecord(f.record, f.options);
    expect(result.installed.receipts.map((r) => r.platform)).toEqual([
      "macos-arm64",
    ]);
    f.record.review.additionalInstalled = [
      {
        platform: "windows-x64",
        caseId: "draft",
        reason: "Windows brand check",
      },
    ];
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("native Windows installed evidence");
    const windows = fixture({
      platform: "windows-x64",
      rootDir: f.options.rootDir,
    });
    f.record.installed.receipts.push(windows.entry);
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).resolves.toMatchObject({ installed: { required: true } });
    f.record.review.additionalInstalled[0].platform = "windows-arm64";
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("matching platform and case");
  });

  it("applies extra evidence to a tooling-only candidate and binds it to the reviewed head", async () => {
    const f = fixture({ platform: "windows-x64" });
    f.options.scope = classifyDeliveryPaths(["scripts/check-design.mjs"]);
    f.record.review.additionalInstalled = [
      { platform: "windows-x64", caseId: "draft", reason: "Desktop behavior" },
    ];
    f.record.stable = { required: false, reason: "Windows only" };
    const accepted = await validateLocalDeliveryRecord(f.record, f.options);
    expect(accepted.installed.required).toBe(true);
    f.record.review.head = "0".repeat(40);
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("independent review");
  });

  it("accepts historical evidence when current inputs and dependencies match and the review binds the updated capture", async () => {
    const f = fixture({ reviewBy: "2027-01-01T00:00:00Z", mode: "reuse" });
    f.options.freshSince = "2026-11-24T08:00:00Z";
    const summary = await validateLocalDeliveryRecord(f.record, f.options);
    expect(summary.installed.receipts[0]).toMatchObject({
      mode: "reuse",
      revalidationSha256: f.entry.revalidation.sha256,
      revalidatedAt: f.capture.capturedAt,
    });
  });

  it("does not let a prior receipt escape revalidation by declaring it fresh", async () => {
    const f = fixture();
    f.options.freshSince = "2026-11-24T08:00:00Z";
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("older evidence requires reuse and revalidation");
  });

  it("rejects a revalidation capture made before this pull request", async () => {
    const f = fixture({ reviewBy: "2027-01-01T00:00:00Z", mode: "reuse" });
    f.options.freshSince = "2026-11-24T08:00:00Z";
    f.capture.capturedAt = "2026-11-24T07:45:00Z";
    f.bindCapture();
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow(
      "Current inputs must be captured within the current pull request window",
    );
  });

  it.each([
    [
      "missing current inputs",
      (c) => {
        delete c.currentInputs;
      },
      "current-inputs-missing-or-changed",
    ],
    [
      "changed dependency",
      (c) => {
        c.currentDependencies[0].fingerprint = "different";
      },
      "dependency-changed",
    ],
    [
      "missing dependency",
      (c) => {
        c.currentDependencies = [];
      },
      "missing applicable dependency",
    ],
    [
      "known unavailable original",
      (c) => {
        c.missingEvidence = [{ caseId: "draft" }];
      },
      "evidence-missing",
    ],
    [
      "current capture for the wrong candidate",
      (c) => {
        c.head = merge;
      },
      "capture identity differs",
    ],
  ])(
    "rejects complete historic receipt with %s",
    async (_label, change, message) => {
      const f = fixture({ reviewBy: "2027-01-01T00:00:00Z", mode: "reuse" });
      change(f.capture);
      f.bindCapture();
      await expect(
        validateLocalDeliveryRecord(f.record, f.options),
      ).rejects.toThrow(message);
    },
  );

  it("requires a horizon for reuse even when a newly executed receipt would be valid", async () => {
    const f = fixture({ mode: "reuse" });
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("review-horizon-not-defined");
  });

  it
    .skipIf(process.platform === "win32")
    .each(["symlink", "hardlink", "parent"])(
    "refuses a reviewed receipt with identical bytes through a %s alias",
    async (type) => {
      const f = fixture();
      const root = f.options.rootDir;
      const file = join(root, f.entry.path);
      if (type === "parent") {
        symlinkSync(join(root, "output"), join(root, "alias"));
        f.entry.path = "alias/receipt.json";
      } else {
        const outside = join(root, "preserved.json");
        renameSync(file, outside);
        (type === "hardlink" ? linkSync : symlinkSync)(outside, file);
      }
      await expect(
        validateLocalDeliveryRecord(f.record, f.options),
      ).rejects.toThrow("could not be read safely");
    },
  );

  it("rejects historical receipt when an original cannot be inspected", async () => {
    const f = fixture({ reviewBy: "2027-01-01T00:00:00Z", mode: "reuse" });
    rmSync(join(f.options.rootDir, f.originalPath));
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("evidence-unreadable");
  });

  it("rejects a reuse-candidate whose current capture was replaced after independent review", async () => {
    const f = fixture({ reviewBy: "2027-01-01T00:00:00Z", mode: "reuse" });
    f.capture.capturedAt = "2026-11-24T09:01:00Z";
    f.bindCapture({ reviewed: false });
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow("Independent review of this candidate must bind");
  });

  it.each([
    [
      "different base",
      (f) => {
        f.options.base = "7".repeat(40);
      },
      "does not match this base and candidate",
    ],
    [
      "different head",
      (f) => {
        f.options.head = "7".repeat(40);
      },
      "does not match this base and candidate",
    ],
    [
      "self-exemption from installed evidence",
      (f) => {
        f.record.installed.required = false;
      },
      "applicability claim differs",
    ],
    [
      "app identity mismatch",
      (f) => {
        f.entry.binarySha256 = "b".repeat(64);
      },
      "identity differs from the reviewed build",
    ],
    [
      "build record missing",
      (f) => {
        delete f.entry.build;
      },
      "needs a digest-bound build record",
    ],
    [
      "source tree mismatch",
      (f) => {
        f.options.sourceTrees[head] = "f".repeat(40);
      },
      "source tree differs from the GitHub candidate",
    ],
    [
      "head build differs from tested merge preview",
      (f) => {
        f.options.sourceTrees[merge] = "f".repeat(40);
      },
      "source tree differs from the tested merge preview",
    ],
  ])("rejects verification with %s", async (_label, change, message) => {
    const f = fixture();
    change(f);
    await expect(
      validateLocalDeliveryRecord(f.record, f.options),
    ).rejects.toThrow(message);
  });
});

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function createPreview({ adds, removes, diverged, ownerRequest }) {
  const remote = mkdtempSync(join(tmpdir(), "farfold-delivery-git-"));
  roots.push(remote);
  git(remote, "init", "--quiet");
  git(remote, "config", "user.name", "Delivery fixture");
  git(remote, "config", "user.email", "fixture@example.invalid");
  git(remote, "config", "commit.gpgsign", "false");
  function write(path) {
    const target = join(remote, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, "fixture content\n");
  }
  function commit(message) {
    git(remote, "add", "-A");
    git(remote, "commit", "--quiet", "-m", message);
    return git(remote, "rev-parse", "HEAD");
  }
  if (ownerRequest)
    for (const name of ["public-check.mjs", "public-task.mjs", "public-hooks"])
      cpSync(
        fileURLToPath(new URL("./" + name, import.meta.url)),
        join(remote, "scripts", name),
        { recursive: true },
      );
  write("docs/original.md");
  removes.forEach(write);
  const initial = commit("Initial base");
  removes.forEach((file) => rmSync(join(remote, file)));
  adds.forEach(write);
  const head = commit("PR changes");
  const headTree = git(remote, "rev-parse", "HEAD^{tree}");
  let base = initial;
  let mergeTree = headTree;
  if (diverged) {
    git(remote, "checkout", "--quiet", "--detach", initial);
    write("src/base-only.ts");
    base = commit("Advance base independently");
    git(remote, "merge", "--quiet", "--no-ff", "--no-commit", head);
    mergeTree = git(remote, "write-tree");
  }
  const merge = git(
    remote,
    "commit-tree",
    mergeTree,
    "-p",
    base,
    "-p",
    head,
    "-m",
    "Synthetic merge",
  );
  git(remote, "update-ref", "refs/pull/2/merge", merge);
  return { base, head, merge, headTree, mergeTree, remote };
}

function runDeliveryCli({
  adds = ["public/brand/wordmark.svg"],
  removes = [],
  diverged = false,
  product = true,
  installed = true,
  objects = "present",
  additionalInstalled,
  currentPr,
  deliveryRuns,
  diagnose = false,
  windowsJob = "success",
  windowsReport,
  ownerRequest,
  previewTree,
  reviewBy,
} = {}) {
  const candidate = createPreview({ adds, removes, diverged, ownerRequest });
  const { base, head, merge, headTree, mergeTree, remote } = candidate;
  const f = fixture({ reviewBy, candidate });
  const scope = classifyDeliveryPaths([...adds, ...removes]);
  if (product && installed && scope.windowsProduct) {
    const windows = fixture({
      reviewBy,
      candidate,
      platform: "windows-x64",
      rootDir: f.options.rootDir,
    });
    f.record.installed.receipts.push(windows.entry);
  }
  if (!product)
    f.record.stable = { required: false, reason: "No product changes" };
  if (!product || !installed) {
    f.record.installed = {
      required: false,
      reason: "No product changes",
      receipts: [],
    };
  }
  const cwd = f.options.rootDir;
  git(cwd, "init", "--quiet");
  const repoUrl = "https://github.com/fixture/repo";
  const fetchUrl = pathToFileURL(
    objects === "unavailable" ? join(cwd, "missing-repository") : remote,
  ).href;
  git(cwd, "config", `url.${fetchUrl}.insteadOf`, `${repoUrl}.git`);
  if (objects === "present")
    git(cwd, "fetch", "--quiet", "--no-write-fetch-head", remote, base, merge);
  const hasMerge = () =>
    spawnSync("git", ["cat-file", "-e", `${merge}^{commit}`], { cwd })
      .status === 0;
  if (ownerRequest) {
    git(cwd, "update-ref", "--no-deref", "HEAD", head);
    git(cwd, "read-tree", head);
    git(cwd, "checkout-index", "--all");
    if (!ownerRequest.uninstalled)
      execFileSync(process.execPath, ["scripts/public-check.mjs", "install"], {
        cwd,
        stdio: "pipe",
      });
  }
  if (ownerRequest?.inactive !== undefined)
    writeFileSync(join(cwd, "scripts/public-check.mjs"), ownerRequest.inactive);
  const before = hasMerge();
  const refs = git(cwd, "for-each-ref");
  f.record.review.additionalInstalled = additionalInstalled;
  f.writeJson("output/record.json", f.record);
  const pr = {
    url: `${repoUrl}/pull/2`,
    title: ownerRequest?.title ?? "Synthetic delivery",
    body: ownerRequest?.body ?? "Synthetic PR description",
    state: "OPEN",
    createdAt: freshSince,
    isDraft: false,
    baseRefName: "main",
    baseRefOid: base,
    headRefOid: head,
    mergeable: "MERGEABLE",
    potentialMergeCommit: { oid: merge },
  };
  const preview = {
    sha: merge,
    parents: [{ sha: base }, { sha: head }],
    tree: { sha: previewTree ?? mergeTree },
  };
  const ghResults = {
    pr,
    currentPr: { ...pr, ...currentPr },
    [`git/commits/${merge}`]: preview,
    [`git/commits/${head}`]: { sha: head, tree: { sha: headTree } },
    "git/ref/heads/main": { object: { sha: base } },
    "branches/main": { commit: { sha: base }, protected: true },
    windows: {
      mode: "affected-windows",
      platform: "win32-x64",
      base,
      head: merge,
      inputsStable: true,
      results: requiredWindowsAffectedCommands(base, merge).map((command) => ({
        command,
        exitCode: 0,
      })),
      tests: windowsAffectedTests.map((name) => ({
        name,
        passed: 1,
        failed: 0,
        ignored: 0,
      })),
      ...windowsReport,
    },
    report: {
      mode: "affected",
      base,
      head: merge,
      inputsStable: true,
      results: requiredAffectedCommands(scope, base, merge).map((command) => ({
        command,
        exitCode: 0,
      })),
    },
  };
  const runs = (deliveryRuns ?? [{}]).map((options, index) => {
    const id = options.id ?? index + 1;
    const run = {
      id,
      run_attempt: 1,
      head_sha: head,
      event: "pull_request",
      path: ".github/workflows/delivery.yml",
      status: "completed",
      conclusion: "success",
      pull_requests: [{ number: 2 }],
      ...options.run,
    };
    const affected = scope.frontend || scope.macNative;
    const jobs = [
      ["Delivery scope and tooling", "ubuntu-24.04", "success"],
      [
        "Affected engineering checks",
        scope.macNative ? "macos-15" : "ubuntu-24.04",
        affected ? "success" : "skipped",
      ],
      [
        "Windows affected engineering checks",
        "windows-2022",
        scope.windowsNative ? windowsJob : "skipped",
      ],
      ["Farfold delivery check", "ubuntu-24.04", "success"],
    ]
      .map(([name, label, conclusion], i) => ({
        name,
        id: id * 10 + i,
        run_id: id,
        run_attempt: run.run_attempt,
        head_sha: head,
        status: "completed",
        labels: [label],
        conclusion,
        ...options.jobs?.[i],
      }))
      .filter((_, i) => options.omit !== i);
    ghResults[`actions/runs/${id}/attempts/${run.run_attempt}/jobs`] = {
      jobs,
      total_count: jobs.length,
    };
    ghResults[`actions/runs/${id}`] = { ...run, ...options.current };
    ghResults[`actions/jobs/${id * 10}/logs`] = [
      "[command]/usr/bin/git log -1 --format=%H",
      options.checkout ?? merge,
      "  PR_BASE: " + (options.base ?? base),
      "  PR_HEAD: " + (options.head ?? head),
      options.scopeLog ?? "synthetic-private-delivery",
    ].join("\n");
    return run;
  });
  ghResults[
    `actions/workflows/delivery.yml/runs?event=pull_request&head_sha=${head}&per_page=30`
  ] = {
    total_count: runs.length,
    workflow_runs: runs,
  };
  if (ownerRequest) {
    const review = {
      commit_sha: head,
      status: "completed",
      has_unresolved_findings: false,
    };
    const state = {
      code_review: { ...review, ...ownerRequest.code },
      security_review: {
        ...review,
        has_unresolved_findings: null,
        ...ownerRequest.security,
      },
    };
    ghResults["issues/2/comments?per_page=100"] = [
      [],
      [
        {
          user: { login: "chatgpt-codex-connector[bot]" },
          performed_via_github_app: { slug: "chatgpt-codex-connector" },
          html_url: pr.url + "#issuecomment-42",
          updated_at: now,
          body:
            "<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 " +
            JSON.stringify(state) +
            " -->",
          ...ownerRequest.comment,
        },
      ],
    ];
  }
  f.writeJson("gh-results.json", ghResults);
  writeFileSync(
    join(f.options.rootDir, "gh"),
    `#!${process.execPath}
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const results = JSON.parse(readFileSync("gh-results.json", "utf8"));
const [method, path] = process.argv.slice(2);
console.error("synthetic-private-delivery");
if (method === "run" && path === "download") {
  const dir = process.argv[process.argv.indexOf("--dir") + 1];
  const name = process.argv[process.argv.indexOf("--name") + 1];
  if (name === "delivery-windows-1") {
    writeFileSync(join(dir, "delivery-windows.json"), JSON.stringify(results.windows));
  } else if (name === "delivery-checks-1") {
    writeFileSync(join(dir, "delivery-checks.json"), JSON.stringify(results.report));
  } else process.exit(8);
} else {
  const key = method === "pr" ? (existsSync("gh-pr-read") ? "currentPr" : "pr") : path.split("/").slice(3).join("/");
  if (method === "pr") writeFileSync("gh-pr-read", "");
  if (!(key in results)) {
    console.error("Unexpected GitHub request: " + key);
    process.exit(8);
  }
  console.log(key.endsWith("/logs") ? results[key] : JSON.stringify(results[key]));
}
`,
    { mode: 0o700 },
  );
  const cli = fileURLToPath(new URL("./delivery-pr.mjs", import.meta.url));
  const args = diagnose
    ? ["--diagnose", "2"]
    : ownerRequest
      ? ["--owner-request", "2", base, head, ownerRequest.merge ?? merge]
      : ["2", "output/record.json"];
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    env: { ...process.env, PATH: `${cwd}:${process.env.PATH}` },
    encoding: "utf8",
  });
  return {
    ...result,
    before,
    after: hasMerge(),
    refsUnchanged: refs === git(cwd, "for-each-ref"),
    fetchHeadWritten: existsSync(join(cwd, ".git", "FETCH_HEAD")),
    contacted: existsSync(join(cwd, "gh-pr-read")),
  };
}

it("does not echo a malformed private delivery record or its location", () => {
  const marker = "synthetic-private-delivery";
  const root = mkdtempSync(join(tmpdir(), "farfold-private-input-"));
  roots.push(root);
  const file = join(root, marker + ".json");
  writeFileSync(file, "{" + marker + "}");
  const cli = fileURLToPath(new URL("./delivery-pr.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "2", file], {
    cwd: root,
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).not.toContain(root);
  expect(result.stderr).not.toContain(marker);
});

it.skipIf(process.platform === "win32")(
  "keeps child diagnostics and unexpected review values private",
  () => {
    const marker = "synthetic-private-delivery";
    const result = runDeliveryCli({
      ownerRequest: { security: { status: marker } },
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain(marker);
  },
);

it.skipIf(process.platform === "win32")(
  "classifies all 302 changed paths from the exact merge, including a move out of product scope",
  () => {
    const result = runDeliveryCli({
      adds: [
        ...Array.from({ length: 300 }, (_, index) => `docs/change-${index}.md`),
        "docs/wordmark.svg",
      ],
      removes: ["public/brand/wordmark.svg"],
    });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      decision: "local-evidence-verified",
      scope: {
        frontend: true,
        macProduct: true,
        windowsProduct: false,
        windowsNative: false,
      },
    });
  },
);

it.skipIf(process.platform === "win32")(
  "requires both CI artifacts and both installations for a common native change",
  () => {
    const result = runDeliveryCli({ adds: ["src-tauri/src/lib.rs"] });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      scope: {
        macNative: true,
        windowsNative: true,
        macProduct: true,
        windowsProduct: true,
      },
      evidence: {
        installed: {
          receipts: [{ platform: "macos-arm64" }, { platform: "windows-x64" }],
        },
      },
    });
  },
);

it.skipIf(process.platform === "win32").each([
  ["skipped job", { windowsJob: "skipped" }, "required Windows job"],
  ["wrong preview", { windowsReport: { head } }, "CI report differs"],
  [
    "wrong platform",
    { windowsReport: { platform: "darwin-arm64" } },
    "CI report differs",
  ],
  [
    "missing exact tests",
    { windowsReport: { tests: [] } },
    "CI report differs",
  ],
  ["missing commands", { windowsReport: { results: [] } }, "CI report differs"],
])(
  "rejects successful aggregate with Windows %s",
  (_name, options, message) => {
    const result = runDeliveryCli({
      adds: ["src-tauri/src/lib.rs"],
      ...options,
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(message);
  },
);

it.skipIf(process.platform === "win32")(
  "fetches missing exact commit objects without writing refs or FETCH_HEAD",
  () => {
    const result = runDeliveryCli({ objects: "recover" });
    expect(result.stderr).toBe("");
    expect(result).toMatchObject({
      status: 0,
      before: false,
      after: true,
      refsUnchanged: true,
      fetchHeadWritten: false,
    });
  },
);

it.skipIf(process.platform === "win32")(
  "checks a diverged PR against its actual merge preview and excludes changes already on base",
  () => {
    const result = runDeliveryCli({
      adds: ["docs/pr-only.md"],
      diverged: true,
      product: false,
    });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      scope: { product: false },
    });
  },
);

it.skipIf(process.platform === "win32").each([
  [
    "expired installed receipt",
    { reviewBy: "2026-10-25T00:00:00Z" },
    "review-horizon-reached",
  ],
  [
    "missing exact merge commit when Git fetch fails",
    { objects: "unavailable" },
    "Could not fetch the exact delivery commits",
  ],
  [
    "local preview tree mismatching the GitHub object",
    { previewTree: headTree },
    "Local merge object differs from the GitHub merge preview",
  ],
  [
    "product deletion without installation evidence",
    { adds: [], removes: ["public/brand/wordmark.svg"], installed: false },
    "The installed applicability claim differs from the assessed candidate scope",
  ],
  [
    "different base after reading CI",
    { currentPr: { baseRefOid: merge } },
    "PR changed while checking delivery evidence",
  ],
  [
    "different head after reading CI",
    { currentPr: { headRefOid: merge } },
    "PR changed while checking delivery evidence",
  ],
  [
    "different merge preview after reading CI",
    { currentPr: { potentialMergeCommit: { oid: base } } },
    "PR changed while checking delivery evidence",
  ],
])("rejects %s on the actual CLI", (_label, options, message) => {
  const result = runDeliveryCli(options);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(message);
  expect(result.stdout).toBe("");
});

it.skipIf(process.platform === "win32")(
  "checks both Codex reviews before owner handoff, leaving private evidence and findings for human review",
  () => {
    const result = runDeliveryCli({ ownerRequest: {}, installed: false });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      decision: "manual-verification-required",
      automatedReview: {
        updatedAt: now,
        security_review: { unresolved: null },
      },
    });
  },
);

it.skipIf(process.platform === "win32").each([
  [
    "both reviews running",
    { code: { status: "running" }, security: { status: "running" } },
    "code_review is running",
  ],
  [
    "running security review",
    { security: { status: "running" } },
    "security_review is running",
  ],
  [
    "old review",
    { security: { commit_sha: base } },
    "security_review does not cover",
  ],
  [
    "unresolved findings",
    { security: { has_unresolved_findings: true } },
    "unresolved findings",
  ],
  [
    "missing bot summary",
    { comment: { user: { login: "other" } } },
    "Codex review summary",
  ],
  ["changed preview", { merge: head }, "reviewed merge preview"],
])("withholds owner handoff for %s", (_label, ownerRequest, message) => {
  const result = runDeliveryCli({ ownerRequest });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(message);
  expect(result.stdout).toBe("");
});

it.skipIf(process.platform === "win32")(
  "stops before any GitHub call when a task has no active hooks",
  () => {
    const result = runDeliveryCli({ ownerRequest: { uninstalled: true } });
    expect(result.status).toBe(1);
    expect(result.contacted).toBe(false);
    expect(result.stderr).toContain("Publication verification failed");
  },
);
it.skipIf(process.platform === "win32").each(["title", "body"])(
  "checks the current %s before owner handoff",
  (field) => {
    const marker = "DEMO" + "HIDDENFIELD";
    const result = runDeliveryCli({
      ownerRequest: { [field]: ["", "Users", marker].join("/") },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Publication verification failed");
    expect(result.stdout + result.stderr).not.toContain(marker);
  },
);
it.skipIf(process.platform === "win32")(
  "holds approval if the reviewed description changes",
  () => {
    const result = runDeliveryCli({
      ownerRequest: {},
      currentPr: { body: "updated" },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("PR changed");
  },
);

it
  .skipIf(process.platform === "win32")
  .each(["", "// truncated", "export function runPublicCheck() {}"])(
  "stops before GitHub with an inactive program (%#)",
  (inactive) => {
    const result = runDeliveryCli({ ownerRequest: { inactive } });
    expect(result.status).toBe(1);
    expect(result.contacted).toBe(false);
    expect(result.stderr).toContain("Publication verification failed");
  },
);

it.skipIf(process.platform === "win32")(
  "selects the tested preview when a later stale event for the same PR head arrives first",
  () => {
    const stale = {
      id: 2,
      base: "e".repeat(40),
      scopeLog: "step=05 ms=42 exit=1",
      jobs: { 0: { conclusion: "failure" } },
      run: { conclusion: "failure" },
    };
    const deliveryRuns = [stale, { id: 1 }];
    const result = runDeliveryCli({ deliveryRuns, ownerRequest: {} });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      decision: "manual-verification-required",
      engineeringRunId: 1,
      engineeringRunAttempt: 1,
    });
    const read = runDeliveryCli({ deliveryRuns, diagnose: true });
    expect(read.status).toBe(0);
    expect(read.stdout).not.toContain("synthetic-private-delivery");
    expect(JSON.parse(read.stdout)).toMatchObject({
      selected: { runId: 1, attempt: 1 },
      state: "verify-results",
      attempts: [{ state: "engineering-failed" }, { state: "verify-results" }],
    });
  },
);

it.skipIf(process.platform === "win32").each([
  ["event-base", { base: "e".repeat(40) }],
  ["checkout", { checkout: "f".repeat(40) }],
  ["wrong attempt", { jobs: { 1: { run_attempt: 2 } } }],
  ["missing required job", { omit: 1 }],
  ["unexpected skip", { jobs: { 1: { conclusion: "skipped" } } }],
  ["rerun on readback", { current: { run_attempt: 2 } }],
])("withholds a green aggregate with %s", (_reason, bad) => {
  const result = runDeliveryCli({ deliveryRuns: [bad] });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).not.toContain("synthetic-private-delivery");
});

it.skipIf(process.platform === "win32")(
  "reports one recovery condition for stale events and no matching event",
  () => {
    for (const deliveryRuns of [
      [],
      [
        { id: 3, base: "e".repeat(40) },
        { id: 2, checkout: "a".repeat(40) },
      ],
    ]) {
      const result = runDeliveryCli({ diagnose: true, deliveryRuns });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        state: "no-current-event",
        next: expect.any(String),
      });
      expect(result.stdout.match(/"next":/g)).toHaveLength(1);
    }
  },
);

it.skipIf(process.platform === "win32")(
  "reports only missing review indexes and platforms",
  () => {
    const caseId = "synthetic-private-delivery";
    const platform = "macos-arm64";
    const result = runDeliveryCli({
      additionalInstalled: [{ platform, caseId, reason: "control" }],
    });
    expect(result.stderr).toContain("1@macos-arm64");
    expect(result.stderr).not.toContain("synthetic-private-delivery");
  },
);
