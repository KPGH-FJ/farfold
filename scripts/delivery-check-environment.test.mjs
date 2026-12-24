import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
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

it("keeps prior results without certifying an interrupted run or overwriting it", async () => {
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
    await expect(runDeliveryChecks(args)).rejects.toThrow(
      "Simulated interruption",
    );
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
    await expect(runDeliveryChecks(args)).rejects.toThrow("EEXIST");
    expect(spawnSync).toHaveBeenCalledTimes(2);
    expect(readFileSync(file, "utf8")).toBe(captured);
  } finally {
    log.mockRestore();
    vi.resetAllMocks();
    rmSync(root, { recursive: true, force: true });
  }
});

it.each([
  ["success", 0, {}, "0"],
  ["empty", 4, { stdout: "running 0 tests\r\n" }, "invalid"],
  [
    "ignored",
    5,
    {
      stdout:
        "running 1 test\r\ntest result: ok. 0 passed; 0 failed; 1 ignored;\r\n",
    },
    "invalid",
  ],
  ["failed", 6, { status: 101, stdout: "hidden" }, "101"],
  ["signal", 7, { status: null, signal: "hidden" }, "signal"],
  ["unavailable", 2, { status: null, error: { code: "hidden" } }, "error"],
])(
  "limits Windows public diagnostics and preserves suite gating on %s",
  async (kind, index, change, status) => {
    const root = mkdtempSync(join(tmpdir(), "farfold-steps-"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const file = join(root, "checks.json");
      const head = "b".repeat(40);
      const ok = kind === "success";
      vi.stubGlobal("process", {
        ...process,
        platform: "win32",
        arch: "x64",
        env: { ...process.env, GITHUB_SHA: head },
        exitCode: 0,
      });
      execFileSync.mockImplementation((program, [action]) => {
        if (program === "rustc") return "rustc 1.96.0";
        if (action === "rev-parse") return head;
        if (action === "status") return "";
        if (action === "diff") return "src-tauri/src/agent_install.rs\0";
        throw new Error("Unexpected command");
      });
      let call = 0;
      spawnSync.mockImplementation((_program, args, opts) => {
        expect(opts.stdio).toEqual(
          args.includes("--exact") ? ["ignore", "pipe", "ignore"] : "ignore",
        );
        return {
          status: 0,
          signal: null,
          stdout:
            "hidden\r\nrunning 1 test\r\ntest result: ok. 1 passed; 0 failed; 0 ignored;\r\n",
          ...(call++ === index ? change : {}),
        };
      });
      await runDeliveryChecks([
        "public",
        "affected-windows",
        file,
        "a".repeat(40),
      ]);
      expect(process.exitCode).toBe(ok ? 0 : 1);
      expect(call).toBe(ok ? 9 : 8);
      const ids = ["01", "07", "08", "10", "11", "12", "13", "14", "09"];
      expect(log.mock.calls).toEqual(
        ids.map((id, i) => {
          const code = i === index ? status : !ok && i === 8 ? "deferred" : "0";
          return [
            expect.stringMatching(
              new RegExp("^step=" + id + " ms=[0-9]+ exit=" + code + "$"),
            ),
          ];
        }),
      );
      if (ok) {
        const raw = readFileSync(file, "utf8");
        expect(raw).not.toContain("hidden");
        expect(JSON.parse(raw).tests).toHaveLength(4);
      } else expect(existsSync(file)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      log.mockRestore();
      vi.resetAllMocks();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

it.each([
  ["normal", -1, [0, 1, 2, 3, 4, 5, 6]],
  ["frontend failure", 2, [0, 1, 2, 4]],
  ["format failure", 4, [0, 1, 2, 3, 4]],
  ["clippy failure", 5, [0, 1, 2, 3, 4, 5]],
])(
  "Mac stable keeps failures and rechecks all seven after repair (%s)",
  async (_case, fail, indices) => {
    const dir = mkdtempSync(join(tmpdir(), "farfold-stable-"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const file = join(dir, "checks.json");
      vi.stubGlobal("process", {
        ...process,
        platform: "darwin",
        arch: "arm64",
        exitCode: 0,
      });
      execFileSync.mockImplementation((program, [action]) => {
        if (program === "rustc") return "rustc";
        if (action === "rev-parse") return "b".repeat(40);
        if (action === "status") return "";
        throw new Error("Unexpected command");
      });
      let step = 0;
      spawnSync.mockImplementation(() => ({
        status: step++ === fail ? 1 : 0,
        signal: null,
      }));
      await runDeliveryChecks(["stable", file]);
      const report = JSON.parse(readFileSync(file, "utf8"));
      expect(process.exitCode).toBe(fail < 0 ? 0 : 1);
      expect(report.results.map((r) => r.command)).toEqual(
        indices.map((i) => stableChecks[i]),
      );
      expect(report.results.filter((r) => r.exitCode)).toHaveLength(
        fail < 0 ? 0 : 1,
      );
      if (fail >= 0) {
        process.exitCode = 0;
        const retry = join(dir, "after.json");
        await runDeliveryChecks(["stable", retry]);
        expect(process.exitCode).toBe(0);
        expect(
          JSON.parse(readFileSync(retry, "utf8")).results.map((r) => r.command),
        ).toEqual(stableChecks);
      }
    } finally {
      vi.unstubAllGlobals();
      log.mockRestore();
      vi.resetAllMocks();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
