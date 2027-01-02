import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

it("warns locally about committed source length without changing the scope or the public output", () => {
  const cwd = mkdtempSync(join(tmpdir(), "farfold-preflight-"));
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  const options = { cwd, env, stdio: "pipe", encoding: "utf8" };
  const git = (...args) => execFileSync("git", args, options).trim();
  const file = (path, data) => writeFileSync(join(cwd, path), data);
  const commit = (parent) => {
    git("add", "-A");
    const parents = parent ? ["-p", parent] : [];
    const head = git(
      "commit-tree",
      git("write-tree"),
      ...parents,
      "-m",
      "fixture",
    );
    git("update-ref", "HEAD", head);
    env.GITHUB_SHA = head;
    return head;
  };
  const run = (...args) => {
    const result = spawnSync(
      process.execPath,
      [resolve("scripts/delivery-check.mjs"), ...args],
      options,
    );
    expect(result.status).toBe(0);
    return result;
  };
  try {
    git("init", "-q");
    git("config", "user.name", "Preflight fixture");
    git("config", "user.email", "fixture@example.invalid");
    git("config", "core.autocrlf", "false");
    git("config", "grep.patternType", "fixed");
    const lines = "fixture\r\n".repeat(1500);
    file("old.rs", lines + "last");
    file("unchanged.ts", lines + "last");
    const base = commit();
    git("mv", "old.rs", "moved [file].rs");
    file("limit.ts", lines);
    file("over.test.mjs", "\n".repeat(1501));
    const previous = commit(base);
    file("README.md", "follow-up");
    commit(previous);
    file("over.test.mjs", "uncommitted");
    file("limit.ts", lines + "uncommitted");
    const local = run("scope", base);
    const remote = run("public", "scope", base);
    expect(remote.stdout).toEqual(local.stdout);
    expect(remote.stderr).toBe("");
    const followUp = run("scope", base, previous);
    expect(JSON.parse(followUp.stdout).branch).toEqual(
      JSON.parse(local.stdout),
    );
    for (const { stderr } of [local, followUp]) {
      expect(stderr).toContain("moved [file].rs");
      expect(stderr).toContain("over.test.mjs");
      expect(stderr).toContain("1501");
      expect(stderr).not.toMatch(/old\.rs|unchanged|limit\.ts|fixture/);
    }
    // Force the optional grep to reject its pathspec configuration.
    env.GIT_GLOB_PATHSPECS = "1";
    const incomplete = run("scope", base);
    expect(incomplete.stdout).toEqual(local.stdout);
    expect(incomplete.stderr).toContain("未能完整核对");
    delete env.GIT_GLOB_PATHSPECS;
    expect(run("scope", previous).stderr).toBe("");
    file("limit.ts", lines);
    git("--literal-pathspecs", "rm", "-q", "moved [file].rs");
    commit(previous);
    expect(run("scope", base).stderr).toBe("");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
