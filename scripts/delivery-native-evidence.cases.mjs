import { expect } from "vitest";

// Register from the existing evidence suite so a focused run keeps all native
// checks and each CLI fixture shares the suite's normal per-case cleanup.
export function registerNativeEvidenceCases({
  posixTest,
  runDeliveryCli,
  head,
}) {
  posixTest(
    "requires gated evidence on a Windows producer change without claiming a product installation",
    () => {
      const r = runDeliveryCli({
        adds: ["scripts/delivery-windows.ps1"],
        gated: true,
        product: false,
      });
      expect(r.status, r.stderr).toBe(0);
      expect(JSON.parse(r.stdout).scope).toMatchObject({
        windowsNative: true,
        product: false,
        macNative: false,
      });
    },
  );
  posixTest.each([
    ["both reports", {}, 0],
    [
      "both reports in a complete retry",
      { id: 82, run: { run_attempt: 2 } },
      0,
    ],
    ["a missing gate", { omit: 3 }, 1],
    ["a missing Windows job", { omit: 2 }, 1],
    ["a legacy job list", { legacy: true }, 1],
    ["a skipped Windows job", { jobs: { 2: { conclusion: "skipped" } } }, 1],
    ["a first-attempt gate", { jobs: { 3: { conclusion: "success" } } }, 1],
    [
      "a missing retry gate",
      { run: { run_attempt: 2 }, jobs: { 3: { conclusion: "skipped" } } },
      1,
    ],
    [
      "a wrong runner",
      { run: { run_attempt: 2 }, jobs: { 3: { labels: ["windows-2022"] } } },
      1,
    ],
  ])(
    "validates the tested scheduling workflow with %s",
    (_case, options, status) => {
      const result = runDeliveryCli({
        adds: ["src-tauri/src/lib.rs"],
        gated: true,
        deliveryRuns: [options],
      });
      expect(result.status, result.stderr).toBe(status);
      if (status) expect(result.stdout).toBe("");
      expect(result.stderr).not.toContain("synthetic-private-delivery");
    },
  );

  posixTest(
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
            receipts: [
              { platform: "macos-arm64" },
              { platform: "windows-x64" },
            ],
          },
        },
      });
    },
  );

  posixTest.each([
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
    [
      "missing commands",
      { windowsReport: { results: [] } },
      "CI report differs",
    ],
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
}
