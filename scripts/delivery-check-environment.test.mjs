import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  buildSpaceNotice,
  checkBuildFixtures,
  checkEnvironment,
  freeBytes,
} from "./delivery-check-environment.mjs";
import { runDeliveryChecks, stableChecks } from "./delivery-check.mjs";

vi.mock("node:child_process", () => ({
  execFileSync: vi.fn(),
  spawnSync: vi.fn(),
}));

it("identifies the missing sparse checkout fixtures before tsc or Cargo", () => {
  const root = mkdtempSync(join(tmpdir(), "farfold-fixtures-"));
  try {
    const source = join(root, "docs/evidence/2026-10-09-capability-hardening");
    expect(() => checkBuildFixtures(root)).toThrow(
      "attachment-archive/backend/actual-wire.json",
    );
    for (const name of [
      "attachment-archive/backend/actual-wire.json",
      "attachment-archive/backend/canonical-wire.json",
      "history-search/backend/actual-wire.json",
      "history-search/backend/final-wire.json",
      "claude-history/backend/actual-wire.json",
    ]) {
      const file = join(source, name);
      mkdirSync(dirname(file), { recursive: true });
      expect(() => checkBuildFixtures(root)).toThrow(name);
      writeFileSync(file, "{}");
    }
    expect(() => checkBuildFixtures(root)).not.toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("shows the prior ENOSPC conditions as advice without gating warm builds", () => {
  expect(freeBytes(".")).toBeGreaterThanOrEqual(0);
  expect(buildSpaceNotice(2122096640)).toContain("Review previous write peaks");
  expect(buildSpaceNotice(12 * 2 ** 30)).toContain("Stagger cold builds");
  expect(buildSpaceNotice(24 * 2 ** 30)).toBe("[delivery] 24.00 GiB free.");
});

it("isolates only the numbered config for cargo test, preserving other Git guards", () => {
  const keep = {
    GIT_PAGER: "cat",
    GIT_TRACE: "0",
    GIT_CONFIG_GLOBAL: "fixture",
    GIT_INDEX_FILE: "index",
    HOME: "unchanged",
  };
  const inherited = Object.freeze({
    ...keep,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "test.only",
    GIT_CONFIG_VALUE_0: "example",
  });
  for (const command of stableChecks.slice(0, -1))
    expect(checkEnvironment(command, inherited)).toBe(inherited);
  expect(checkEnvironment(["git", "status"], inherited)).toBe(inherited);
  expect(checkEnvironment(stableChecks.at(-1), inherited)).toEqual(keep);
  expect(checkEnvironment(stableChecks.at(-1), keep)).toBe(keep);
});

it("keeps prior results without certifying an interrupted run or overwriting it", () => {
  const root = mkdtempSync(join(tmpdir(), "farfold-check-"));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    const file = join(root, "interrupted.json");
    const base = "a".repeat(40);
    const head = "b".repeat(40);
    const args = ["affected", file, base];
    execFileSync.mockImplementation((_program, [action]) => {
      if (action === "rev-parse") return head;
      if (action === "status") return "";
      if (action === "diff") return "docs/guide.md\0";
      throw new Error("Unexpected command");
    });
    spawnSync
      .mockReturnValueOnce({ status: 0, signal: null })
      .mockImplementation(() => {
        throw new Error("Simulated interruption");
      });
    expect(() => runDeliveryChecks(args)).toThrow("Simulated interruption");
    const captured = readFileSync(file, "utf8");
    expect(JSON.parse(captured)).toMatchObject({
      head,
      base,
      inputsStable: false,
      results: [
        {
          command: ["git", "diff", "--check", base, head],
          exitCode: 0,
          elapsedMs: expect.any(Number),
        },
      ],
      pending: {
        command: [
          "corepack",
          "pnpm",
          "exec",
          "prettier",
          "--check",
          "docs/guide.md",
        ],
        startedAt: expect.any(String),
      },
    });
    expect(() => runDeliveryChecks(args)).toThrow("EEXIST");
    expect(spawnSync).toHaveBeenCalledTimes(2);
    expect(readFileSync(file, "utf8")).toBe(captured);
  } finally {
    log.mockRestore();
    vi.resetAllMocks();
    rmSync(root, { recursive: true, force: true });
  }
});
