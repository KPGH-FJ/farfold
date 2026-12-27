import { execFileSync, spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import {
  affectedFormatCommand,
  requiredAffectedCommands,
  runDeliveryChecks,
} from "./delivery-check.mjs";

vi.mock("node:child_process", () => ({
  execFileSync: vi.fn(),
  spawn: vi.fn(),
  spawnSync: vi.fn(),
}));

const files = ["src/hidden.ts", "src-tauri/src/hidden.rs"];
const base = "a".repeat(40);
const head = "b".repeat(40);
const required = requiredAffectedCommands(
  { frontend: true, native: true },
  base,
  head,
);
const commands = [
  required[0],
  affectedFormatCommand(files),
  ...required.slice(1),
];

it.each([
  ["diff", 1, [6, 8, 9]],
  ["format", 2, [6, 8, 9]],
  ["docs", 3, [6, 8, 9]],
  ["types", 4, [6, 8, 9]],
  ["tests", 5, [6, 8, 9]],
  ["build", 6, [8, 9]],
  ["rustfmt", 7, [8, 9]],
  ["clippy", 8, [9]],
  ["cargo test", 9, []],
  ["repair", 0, []],
  ["local diagnostic", 5, []],
])(
  "affected checks keep the actual failure and require full repair (%s)",
  async (kind, failure, deferred) => {
    const publish = kind !== "local diagnostic";
    const dir = mkdtempSync(join(tmpdir(), "farfold-prerequisites-"));
    const file = join(dir, "report.json");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const ran = [];
    try {
      vi.stubGlobal("process", {
        ...process,
        env: { ...process.env, GITHUB_SHA: head },
        exitCode: 0,
      });
      execFileSync.mockImplementation((program, [action]) => {
        if (program === "rustc") return "rustc 1.96.0";
        if (action === "rev-parse") return head;
        if (action === "status") return "";
        if (action === "diff") return files.join("\0") + "\0";
        throw new Error("Unexpected lookup");
      });
      function run(program, args) {
        const command = [program, ...args];
        ran.push(command);
        const failed =
          failure &&
          JSON.stringify(command) === JSON.stringify(commands[failure - 1]);
        return { status: failed ? 1 : 0, signal: null };
      }
      spawnSync.mockImplementation(run);
      spawn.mockImplementation((program, args) => {
        const { status } = run(program, args);
        const child = new EventEmitter();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        queueMicrotask(() => {
          child.stdout.end();
          child.stderr.end();
          child.emit("close", status, null);
        });
        return child;
      });
      await runDeliveryChecks([
        ...(publish ? ["public"] : []),
        "affected",
        file,
        base,
      ]);
      expect(ran).toEqual(
        commands.filter((_, index) => !deferred.includes(index + 1)),
      );
      expect(process.exitCode).toBe(failure ? 1 : 0);
      if (!publish) {
        expect(JSON.parse(readFileSync(file, "utf8")).results).toHaveLength(
          commands.length,
        );
        return;
      }
      expect(log.mock.calls).toEqual(
        commands.map((_, i) => {
          const id = i + 1;
          const result = deferred.includes(id)
            ? "ms=0 exit=deferred"
            : "ms=[0-9]+ exit=" + Number(id === failure);
          return [
            expect.stringMatching(
              new RegExp("^step=0" + id + " " + result + "$"),
            ),
          ];
        }),
      );
      if (failure) expect(existsSync(file)).toBe(false);
      else {
        const raw = readFileSync(file, "utf8");
        expect(raw).not.toContain("hidden");
        expect(JSON.parse(raw).results).toEqual(
          required.map((command) => ({ command, exitCode: 0 })),
        );
      }
    } finally {
      vi.unstubAllGlobals();
      log.mockRestore();
      vi.resetAllMocks();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
