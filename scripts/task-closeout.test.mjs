import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  realpathSync,
  writeFileSync,
  existsSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "vitest";
import { assessCloseout } from "./task-closeout.mjs";

test("synthetic interruption, handoff, protection and verified exit", () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "handoff-fixture-")));
  const root = join(parent, "base"),
    cwd = join(parent, "candidate"),
    retained = join(parent, "owner");
  const git = (location, ...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Synthetic",
        "-c",
        "user.email=sample@example.invalid",
        "-c",
        "commit.gpgSign=false",
        ...args,
      ],
      { cwd: location, encoding: "utf8", stdio: "pipe" },
    ).trim();
  try {
    git(parent, "init", "-q", "-b", "main", root);
    writeFileSync(join(root, ".gitignore"), "/output/private/\n");
    git(root, "add", ".gitignore");
    git(root, "commit", "-qm", "baseline");
    const baseline = git(root, "rev-parse", "HEAD");
    git(root, "worktree", "add", "--detach", cwd, baseline);
    const check = (extra = {}) =>
      assessCloseout({
        cwd,
        baseline,
        manager: "git",
        phase: "verified",
        idle: true,
        handedOff: true,
        ...extra,
      });
    expect(check({ manager: "codex" }).decision).toBe("retain");
    expect(check({ idle: false }).reasons).toContain("activity");
    expect(check({ phase: "interrupted", handedOff: false }).reasons).toEqual([
      "handoff",
      "evidence",
    ]);
    git(cwd, "commit", "--allow-empty", "-qm", "unpublished");
    const old = git(cwd, "rev-parse", "HEAD");
    git(cwd, "switch", "--detach", baseline);
    expect(check().reasons).toContain("unprotected");
    git(root, "branch", "saved", old);
    const dir = join(cwd, "output/private");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "fixture"), "synthetic");
    expect(check().reasons).toContain("files");
    writeFileSync(retained, "synthetic");
    rmSync(dir, { recursive: true });
    expect(check()).toEqual({ decision: "review", reasons: [] });
    git(root, "worktree", "remove", cwd);
    expect(existsSync(cwd)).toBe(false);
    expect(existsSync(retained)).toBe(true);
    expect(git(root, "rev-parse", "saved")).toBe(old);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
