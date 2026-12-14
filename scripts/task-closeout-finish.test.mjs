import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  linkSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, test } from "vitest";

// All operations, including the simulated upstream, stay inside a fresh fixture.
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  ),
  GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_ALLOW_PROTOCOL: "file",
  GIT_TERMINAL_PROMPT: "0",
};
let parent, root, target, upstream, handoff, plan, review;
const branch = "codex/fixture";
const local = "refs/heads/" + branch;
const tracking = "refs/remotes/origin/" + branch;
function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: "pipe",
  }).trim();
}
function save(name, object) {
  const path = join(handoff, name);
  writeFileSync(path, JSON.stringify(object), { mode: 0o600 });
}
function finish(...args) {
  const r = spawnSync(
    process.execPath,
    [join(root, "scripts/task-closeout-finish.mjs"), handoff, ...args],
    { cwd: root, env, encoding: "utf8" },
  );
  expect(r.stderr).toBe("");
  expect(r.stdout).not.toContain(parent);
  expect(r.stdout).not.toContain(branch);
  return { status: r.status, ...JSON.parse(r.stdout) };
}
function retained(...args) {
  const result = finish(...args);
  expect(result.status).not.toBe(0);
  expect(result.decision).toBe("retain");
  expect(result.reasons.length).toBeGreaterThan(0);
  if (process.platform === "win32") {
    expect(result).toMatchObject({
      status: 2,
      reasons: ["private-acl"],
      claimed: false,
      treeRemoved: false,
      branchRemoved: false,
      trackingRemoved: false,
    });
    expect(existsSync(join(handoff, "finish.claim"))).toBe(false);
  }
  expect(existsSync(target)).toBe(true);
  expect(git(root, "rev-parse", local)).toBe(plan.head);
  expect(git(root, "rev-parse", tracking)).toBe(plan.head);
  return result;
}
beforeEach(() => {
  // Match Git's long spelling even when Windows supplies a short TEMP path.
  const temp = mkdtempSync(join(tmpdir(), "git-closeout-"));
  parent =
    process.platform === "win32"
      ? realpathSync.native(temp)
      : realpathSync(temp);
  root = join(parent, "primary");
  upstream = join(parent, "upstream");
  target = join(parent, "linked");
  handoff = join(parent, "handoff");
  mkdirSync(handoff, { mode: 0o700 });
  git(parent, "init", "-q", "-b", "main", root);
  git(root, "config", "user.name", "Synthetic");
  git(root, "config", "user.email", "sample@example.invalid");
  git(root, "config", "commit.gpgSign", "false");
  writeFileSync(join(root, ".gitignore"), "/dist/\n/output/private/\n");
  mkdirSync(join(root, "scripts"));
  for (const name of ["task-closeout.mjs", "task-closeout-finish.mjs"]) {
    copyFileSync(resolve("scripts", name), join(root, "scripts", name));
  }
  git(root, "add", ".");
  git(root, "commit", "-qm", "base");
  git(root, "worktree", "add", "-q", "-b", branch, target, "main");
  writeFileSync(join(target, "source"), "checked");
  git(target, "add", "source");
  git(target, "commit", "-qm", "candidate");
  git(root, "merge", "-q", "--no-ff", "-m", "verified", branch);
  const baseline = git(root, "rev-parse", "HEAD");
  const head = git(target, "rev-parse", "HEAD");
  git(parent, "init", "--bare", "-q", "-b", "main", upstream);
  git(root, "remote", "add", "origin", upstream);
  git(root, "push", "-q", "origin", "main");
  git(root, "update-ref", tracking, head);
  plan = {
    manager: "git",
    taskRef: "a".repeat(16),
    ownerRef: "b".repeat(16),
    handoffRef: "c".repeat(16),
    worktree: target,
    branch,
    head,
    baseline,
    merge: baseline,
    tracking: head,
    mainVerified: true,
    recoveryVerified: true,
  };
  review = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "scripts/task-closeout.mjs",
        baseline,
        "git",
        "verified",
        "--idle",
        "--handed-off",
        "--task-ref=" + plan.taskRef,
        "--owner-ref=" + plan.ownerRef,
      ],
      { cwd: target, env, stdio: "pipe", encoding: "utf8" },
    ),
  );
  save("plan.json", plan);
  save("review.json", review);
});
afterEach(() => {
  if (parent) rmSync(parent, { recursive: true, force: true });
});
const posix = test.runIf(process.platform !== "win32");
test("wrong owner, altered receipt, missing authorization or native ownership retain", () => {
  // A valid review still cannot authorize exit without verified private ACLs.
  if (process.platform === "win32") {
    expect(review).toMatchObject({ decision: "review", reasons: [] });
    retained();
  }
  save("plan.json", { ...plan, manager: "codex" });
  retained();
  for (const patch of [
    { ownerRef: "d".repeat(16) },
    { mainVerified: false },
    { recoveryVerified: false },
    { branch: "main" },
    { tracking: null },
    { merge: plan.head },
    { worktree: root },
    { unexpected: true },
  ]) {
    save("plan.json", { ...plan, ...patch });
    retained();
  }
  save("plan.json", plan);
  for (const patch of [
    { checkoutId: "0".repeat(64) },
    { observedAt: new Date(0).toISOString() },
    { handedOff: false },
  ]) {
    save("review.json", { ...review, record: { ...review.record, ...patch } });
    retained();
  }
  save("review.json", review);
  retained("--apply");
  retained("--apply=" + "0".repeat(64));
  retained("--apply=" + "0".repeat(64), "--force");
}, 30000);
posix(
  "preview never edits Git, single use apply removes just the reviewed checkout and refs",
  () => {
    // Reproduce the empty admin directory created by newer Git on older hosts.
    mkdirSync(join(git(target, "rev-parse", "--absolute-git-dir"), "refs"), {
      recursive: true,
    });
    const preview = finish();
    expect(preview).toMatchObject({
      status: 0,
      decision: "preview",
      reasons: [],
    });
    expect(preview.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(existsSync(join(handoff, "finish.claim"))).toBe(false);
    expect(existsSync(target)).toBe(true);
    const token = "--apply=" + preview.digest;
    expect(finish(token)).toMatchObject({
      status: 0,
      decision: "finished",
      treeRemoved: true,
      branchRemoved: true,
      trackingRemoved: true,
    });
    expect(existsSync(target)).toBe(false);
    expect(
      git(root, "for-each-ref", "--format=%(refname)", tracking, local),
    ).toBe("");
    expect(git(root, "rev-parse", "main")).toBe(plan.baseline);
    expect(git(upstream, "rev-parse", "main")).toBe(plan.baseline);
    expect(existsSync(join(handoff, "finish.claim"))).toBe(true);
    expect(finish(token).decision).toBe("retain");
  },
  15000,
);
posix(
  "no stale tracking record is also a valid explicit plan",
  () => {
    git(root, "update-ref", "-d", tracking, plan.head);
    save("plan.json", { ...plan, tracking: null });
    const preview = finish();
    expect(preview.decision).toBe("preview");
    expect(finish("--apply=" + preview.digest)).toMatchObject({
      decision: "finished",
      trackingRemoved: false,
    });
  },
  15000,
);
posix(
  "review for a sibling at the same commit cannot substitute for this checkout",
  () => {
    const sibling = join(parent, "sibling");
    git(root, "worktree", "add", "--detach", "-q", sibling, plan.head);
    const other = JSON.parse(
      execFileSync(
        process.execPath,
        [
          "scripts/task-closeout.mjs",
          plan.baseline,
          "git",
          "verified",
          "--idle",
          "--handed-off",
          "--task-ref=" + plan.taskRef,
          "--owner-ref=" + plan.ownerRef,
        ],
        { cwd: sibling, env, stdio: "pipe", encoding: "utf8" },
      ),
    );
    save("review.json", other);
    retained();
  },
  15000,
);
posix(
  "recheck ignored evidence, local settings, message drafts, locks and upstream state after preview",
  () => {
    const preview = finish();
    expect(preview.decision).toBe("preview");
    const token = "--apply=" + preview.digest;
    const admin = git(target, "rev-parse", "--absolute-git-dir");
    for (const file of [
      join(target, "dist", "draft"),
      join(target, "output", "private", "result"),
      join(admin, "config.worktree"),
      join(admin, "COMMIT_EDITMSG"),
      join(admin, "locked"),
      join(admin, "codex-archive.config"),
    ]) {
      const original = existsSync(file) ? readFileSync(file) : null;
      mkdirSync(resolve(file, ".."), { recursive: true });
      writeFileSync(
        file,
        file.endsWith("config.worktree")
          ? "[example]\n\tvalue = kept\n"
          : "kept",
      );
      retained(token);
      expect(readFileSync(file, "utf8")).toContain("kept");
      if (original) writeFileSync(file, original);
      else rmSync(file);
    }
    git(upstream, "update-ref", local, plan.head);
    retained(token);
    git(upstream, "update-ref", "-d", local, plan.head);
    git(upstream, "update-ref", "refs/heads/main", plan.head);
    retained(token);
    git(upstream, "update-ref", "refs/heads/main", plan.baseline);
    chmodSync(join(handoff, "review.json"), 0o644);
    retained(token);
    expect(existsSync(join(handoff, "finish.claim"))).toBe(false);
  },
  30000,
);
posix(
  "unprotected historical old-side commit in branch log blocks removing refs",
  () => {
    const preview = finish();
    expect(preview.decision).toBe("preview");
    const orphan = git(
      root,
      "commit-tree",
      plan.baseline + "^{tree}",
      "-m",
      "unpublished",
    );
    const path = join(root, ".git", "logs", local);
    appendFileSync(
      path,
      orphan +
        " " +
        plan.head +
        " Example <example@example.invalid> 1700000000 +0000\ttransition\n",
    );
    retained("--apply=" + preview.digest);
  },
  15000,
);

posix(
  "foreign hard links, hidden changes, altered handoff and existing claims never exit",
  () => {
    const preview = finish();
    expect(preview.decision).toBe("preview");
    const token = "--apply=" + preview.digest;
    const outside = join(parent, "outside");
    linkSync(join(target, "source"), outside);
    retained(token);
    expect(readFileSync(outside, "utf8")).toBe("checked");
    rmSync(outside);
    git(target, "update-index", "--assume-unchanged", "source");
    writeFileSync(join(target, "source"), "working");
    retained(token);
    expect(readFileSync(join(target, "source"), "utf8")).toBe("working");
    writeFileSync(join(target, "source"), "checked");
    git(target, "update-index", "--no-assume-unchanged", "source");
    save("plan.json", { ...plan, handoffRef: "d".repeat(16) });
    retained(token);
    save("plan.json", plan);
    writeFileSync(join(handoff, "finish.claim"), "claimed");
    retained(token);
  },
  20000,
);

posix(
  "a branch lock or historical orphan in the exact tracking log cannot be ignored",
  () => {
    const preview = finish();
    expect(preview.decision).toBe("preview");
    const token = "--apply=" + preview.digest;
    const file = join(root, ".git", local + ".lock");
    writeFileSync(file, "busy");
    retained(token);
    rmSync(file);
    const orphan = git(
      root,
      "commit-tree",
      plan.baseline + "^{tree}",
      "-m",
      "local",
    );
    appendFileSync(
      join(root, ".git", "logs", tracking),
      orphan +
        " " +
        plan.head +
        " Example <example@example.invalid> 1700000000 +0000\tsettled\n",
    );
    retained(token);
  },
  20000,
);

posix(
  "Git ignoring chmod must not discard a local executable-bit change",
  () => {
    git(root, "config", "core.fileMode", "false");
    const preview = finish();
    expect(preview.decision).toBe("preview");
    expect(git(target, "ls-tree", "HEAD", "source")).toMatch(/^100644 /);
    chmodSync(join(target, "source"), 0o755);
    expect(git(target, "status", "--porcelain")).toBe("");
    retained("--apply=" + preview.digest);
    expect(existsSync(join(handoff, "finish.claim"))).toBe(false);
    expect(readFileSync(join(target, "source"), "utf8")).toBe("checked");
  },
  20000,
);

posix(
  "even a third registered checkout cannot hold the plan and approval",
  () => {
    const sibling = join(parent, "sibling");
    git(root, "worktree", "add", "--detach", "-q", sibling, plan.head);
    const preview = finish();
    expect(preview.decision).toBe("preview");
    handoff = join(sibling, "output", "private", "handoff");
    mkdirSync(handoff, { recursive: true, mode: 0o700 });
    save("plan.json", plan);
    save("review.json", review);
    retained("--apply=" + preview.digest);
    expect(existsSync(join(handoff, "finish.claim"))).toBe(false);
    retained();
  },
  20000,
);
