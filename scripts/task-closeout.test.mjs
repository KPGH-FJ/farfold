import { execFileSync, spawnSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { assessCloseout, canReview, checkoutId } from "./task-closeout.mjs";

vi.mock("node:child_process", async (load) => {
  const original = await load();
  return { ...original, spawn: vi.fn(original.spawn) };
});
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  ),
  GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_ALLOW_PROTOCOL: "file",
  GIT_TERMINAL_PROMPT: "0",
};
let parent, root, cwd, baseline;
const tool = resolve("scripts/task-closeout.mjs");
const flags = ["git", "verified", "--idle", "--handed-off"];
function git(location, ...args) {
  return execFileSync("git", args, {
    cwd: location,
    env,
    encoding: "utf8",
    stdio: "pipe",
  }).trim();
}
function check(extra = {}) {
  return assessCloseout({
    cwd,
    baseline,
    manager: "git",
    phase: "verified",
    idle: true,
    handedOff: true,
    ...extra,
  });
}
function cli(...args) {
  const run = spawnSync(process.execPath, [tool, ...args], {
    cwd,
    env,
    encoding: "utf8",
  });
  expect(run.stderr).toBe("");
  expect(run.stdout).not.toContain(parent);
  return { status: run.status, data: JSON.parse(run.stdout) };
}
function add(path, content = "synthetic") {
  const file = join(cwd, path);
  mkdirSync(resolve(file, ".."), { recursive: true });
  writeFileSync(file, content);
  return file;
}
beforeEach(() => {
  // Windows TEMP can use an 8.3 alias. Register the fixture with the same
  // long path Git reports, keeping the checkout identity checks exact.
  const temp = mkdtempSync(join(tmpdir(), "handoff-fixture-"));
  parent =
    process.platform === "win32"
      ? realpathSync.native(temp)
      : realpathSync(temp);
  root = join(parent, "base");
  cwd = join(parent, "candidate");
  git(parent, "init", "-q", "-b", "main", root);
  git(root, "config", "user.name", "Synthetic");
  git(root, "config", "user.email", "sample@example.invalid");
  git(root, "config", "commit.gpgSign", "false");
  writeFileSync(
    join(root, ".gitignore"),
    "/output/private/\n/output/cache/\n/src-tauri/target/\n/node_modules/\n/dist/\n",
  );
  git(root, "add", ".gitignore");
  git(root, "commit", "-qm", "baseline");
  baseline = git(root, "rev-parse", "HEAD");
  git(root, "worktree", "add", "-q", "--detach", cwd, baseline);
});
afterEach(() => {
  vi.mocked(spawn).mockReset();
  rmSync(parent, { recursive: true, force: true });
});

// Each of these scenarios starts multiple Git processes across repeated checks.
const repeatedGitChecks =
  process.platform === "win32" ? { timeout: 30_000 } : {};

test(
  "interruption, transfer, retained history and verified synthetic exit",
  repeatedGitChecks,
  async () => {
    expect((await check({ manager: "codex" })).decision).toBe("retain");
    expect((await check({ idle: false })).reasons).toContain("activity");
    expect(
      (await check({ phase: "interrupted", handedOff: false })).reasons,
    ).toEqual(["handoff", "evidence"]);
    git(cwd, "commit", "--allow-empty", "-qm", "unpublished");
    const old = git(cwd, "rev-parse", "HEAD");
    expect((await check()).reasons).toContain("unmerged");
    git(cwd, "switch", "--detach", baseline);
    expect((await check()).reasons).toContain("unprotected");
    git(root, "branch", "saved", old);
    const original = add("output/private/fixture");
    const held = await check();
    expect(held.reasons).toContain("files");
    expect(held.resources.evidence).toBe(1);
    const retained = join(parent, "owner");
    cpSync(original, retained);
    expect(readFileSync(retained)).toEqual(readFileSync(original));
    rmSync(join(cwd, "output/private"), { recursive: true });
    const assessment = cli(baseline, ...flags);
    expect(assessment.status).toBe(0);
    expect(
      canReview(assessment.data, {
        baseline,
        head: baseline,
        checkoutId: checkoutId(cwd),
      }),
    ).toBe(true);
    // Only the synthetic fixture has a separate exit authorization in this test.
    git(root, "worktree", "remove", cwd);
    expect(existsSync(cwd)).toBe(false);
    expect(existsSync(retained)).toBe(true);
    expect(git(root, "rev-parse", "saved")).toBe(old);
  },
);

test("complete NUL-delimited status above the synchronous pipe limit", async () => {
  // This repository deliberately cannot rely on global Git settings.
  if (process.platform === "win32")
    git(root, "config", "--local", "core.longpaths", "true");
  const n = 5400,
    blob = git(root, "rev-parse", "HEAD:.gitignore");
  const input = Array.from(
    { length: n },
    (_, i) => "100644 " + blob + "\t" + "a".repeat(205) + i + "\0",
  ).join("");
  execFileSync("git", ["update-index", "-z", "--index-info"], {
    input,
    cwd,
    env,
    stdio: "pipe",
  });
  const before = execFileSync("git", ["status", "--porcelain", "-z"], {
    cwd,
    env,
    maxBuffer: 3 * 1024 ** 2,
  });
  expect(before.length).toBeGreaterThan(1024 ** 2);
  const result = await check();
  expect(result.reasons).toEqual(["files"]);
  expect(result.resources.work).toBe(n);
  expect(cli(baseline, ...flags).data).toMatchObject({
    decision: "retain",
    resources: { work: n },
  });
});

test("classifies individual ignored files and keeps links, databases and unknowns", async () => {
  add("src-tauri/target/debug/deps/object.o");
  add("src-tauri/target/debug/old.sqlite-wal");
  add("src-tauri/target/backup/archive.txt");
  add("output/private/test.json");
  add("output/cache/stage.js");
  add("node_modules/mod/index.js");
  add("dist/chunk.js");
  const linked = add("dist/alias.js");
  linkSync(linked, join(parent, "outside"));
  add("unclaimed");
  add("dist/tracked.js");
  git(cwd, "add", "-f", "dist/tracked.js");
  const result = await check();
  expect(result.decision).toBe("retain");
  expect(result.resources).toEqual({
    generatedCandidates: 4,
    evidence: 3,
    unknown: 2,
    work: 1,
  });
  expect(JSON.stringify(result)).not.toContain("old.sqlite");
  expect(readFileSync(linked, "utf8")).toBe("synthetic");
  expect(result.record.removedBytes).toBe(0);
});

test("renames count once and a protected old name stays protected", async () => {
  add("docs/evidence/a.txt");
  git(cwd, "add", "docs");
  git(cwd, "commit", "-qm", "test");
  git(cwd, "mv", "docs/evidence/a.txt", "moved.txt");
  expect((await check()).resources).toMatchObject({ work: 0, evidence: 1 });
});

test(
  "hidden status, locks, primary, missing input and bad arguments all retain",
  repeatedGitChecks,
  async () => {
    expect((await check({ cwd: root })).reasons).toContain("primary");
    expect((await check({ baseline: "0".repeat(40) })).reasons).toContain(
      "unknown",
    );
    git(cwd, "update-index", "--assume-unchanged", ".gitignore");
    add(".gitignore", "changed");
    expect((await check()).reasons).toContain("hidden");
    git(root, "worktree", "lock", cwd);
    expect((await check()).reasons).toContain("locked");
    for (const args of [
      [...flags, "--other"],
      [...flags, "--idle"],
      [...flags, "--task-ref=wrong"],
      ["git", "interrupted"],
    ]) {
      const result = cli(baseline, ...args);
      expect(result.status).not.toBe(0);
      expect(result.data.decision).toBe("retain");
    }
  },
);

test("automated readers require the decision, task, head and intact counts", () => {
  const ownerRef = "ab".repeat(8),
    taskRef = "cd".repeat(8);
  const { data, status } = cli(
    baseline,
    ...flags,
    "--task-ref=" + taskRef,
    "--owner-ref=" + ownerRef,
  );
  const expected = {
    baseline,
    head: baseline,
    ownerRef,
    taskRef,
    checkoutId: checkoutId(cwd),
  };
  expect(status).toBe(0);
  expect(canReview(data, expected)).toBe(true);
  expect(canReview(data, { ...expected, checkoutId: undefined })).toBe(false);
  expect(canReview(data, { ...expected, checkoutId: "0".repeat(64) })).toBe(
    false,
  );
  expect(canReview(data, { ...expected, ownerRef: taskRef })).toBe(false);
  expect(canReview(data, { ...expected, head: "f".repeat(40) })).toBe(false);
  for (const response of [
    undefined,
    {},
    { decision: "review", reasons: [] },
    { ...data, decision: "retain" },
    { ...data, reasons: ["unknown"] },
    { ...data, resources: null },
    { ...data, resources: { ...data.resources, other: 9 } },
    { ...data, record: { ...data.record, observedAt: undefined } },
    { ...data, resources: { ...data.resources, unknown: 1 } },
    { ...data, record: { ...data.record, handedOff: false } },
  ])
    expect(canReview(response, expected)).toBe(false);
});

test.each([
  ["truncated", "?? unfinished", "", 0],
  ["bad name", "?? ../outside\0", "", 0],
  ["missing rename source", "R  changed\0", "", 0],
  ["unknown status", "xx name\0", "", 0],
  ["invalid bytes", Buffer.from([63, 63, 32, 255, 0]), "", 0],
  ["warning", "", "incomplete", 0],
  ["failure", "?? ok\0", "", 1],
])(
  "incomplete state retains without exposing paths (%s)",
  async (_, input, err, code) => {
    const { spawn: real } = await vi.importActual("node:child_process");
    vi.mocked(spawn).mockImplementationOnce(() =>
      real(process.execPath, [
        "-e",
        "process.stdout.write(Buffer.from(process.argv[1],'base64')); process.stderr.write(process.argv[2]); process.exitCode=Number(process.argv[3])",
        Buffer.from(input).toString("base64"),
        err,
        String(code),
      ]),
    );
    expect(await check()).toMatchObject({
      decision: "retain",
      reasons: ["unknown"],
      resources: null,
    });
    // A fixture rejected before status cannot prove the stream was checked.
    expect(vi.mocked(spawn).mock.calls[0]?.[1]).toContain("status");
  },
);

function tooling() {
  for (const path of [
    "scripts/public-task.mjs",
    "scripts/public-check.mjs",
    "scripts/public-hooks",
  ]) {
    cpSync(resolve(path), join(cwd, path), { recursive: true });
  }
  git(cwd, "add", "scripts");
  // A Windows copy does not carry the committed executable bit into a new index.
  if (process.platform === "win32")
    git(
      cwd,
      "update-index",
      "--chmod=+x",
      "--",
      "scripts/public-hooks/pre-commit",
      "scripts/public-hooks/commit-msg",
      "scripts/public-hooks/pre-push",
    );
  git(cwd, "commit", "-qm", "synthetic tooling");
}
test("start checks shared setup without editing it and installs only per-tree", () => {
  tooling();
  const shared = join(root, ".git/config");
  const before = readFileSync(shared);
  const blocked = cli("start");
  expect(blocked.status).not.toBe(0);
  expect(blocked.data.ready).toBe(false);
  expect(readFileSync(shared)).toEqual(before);
  git(root, "config", "extensions.worktreeConfig", "true");
  const separate = readFileSync(shared);
  const original = git(root, "rev-parse", "--git-path", "hooks");
  expect(cli("start")).toMatchObject({
    status: 0,
    data: { ready: true, decision: "retain" },
  });
  expect(cli("start").data.ready).toBe(true);
  expect(readFileSync(shared)).toEqual(separate);
  expect(git(root, "rev-parse", "--git-path", "hooks")).toBe(original);
  expect(git(cwd, "config", "--worktree", "--get", "core.hooksPath")).toContain(
    "farfold-public-hooks-v2",
  );
  writeFileSync(join(cwd, "scripts/public-task.mjs"), "process.exit(0)");
  expect(cli("start").data.ready).toBe(false);
}, 15000);
test("start rejects a missing checker and preserves a third-party hook", () => {
  git(root, "config", "extensions.worktreeConfig", "true");
  expect(cli("start").data.ready).toBe(false);
  tooling();
  const hook = join(root, ".git/hooks/pre-commit");
  writeFileSync(hook, "unverified");
  expect(cli("start").data.ready).toBe(false);
  expect(readFileSync(hook, "utf8")).toBe("unverified");
  expect(
    existsSync(
      join(git(cwd, "rev-parse", "--absolute-git-dir"), "config.worktree"),
    ),
  ).toBe(false);
});

test.each(["global", "command", "include", "multiple"])(
  "start never enables shared hooks from %s config",
  (source) => {
    tooling();
    const override = join(parent, "inherited-config");
    const layer = { ...env };
    writeFileSync(override, "[extensions]\n\tworktreeConfig = true\n");
    if (source === "global") layer.GIT_CONFIG_GLOBAL = override;
    if (source === "include") git(root, "config", "include.path", override);
    if (source === "command")
      Object.assign(layer, {
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "extensions.worktreeConfig",
        GIT_CONFIG_VALUE_0: "true",
      });
    if (source === "multiple") {
      git(root, "config", "extensions.worktreeConfig", "true");
      git(root, "config", "--add", "extensions.worktreeConfig", "true");
    }
    const config = join(root, ".git/config"),
      before = readFileSync(config);
    const original = git(root, "rev-parse", "--git-path", "hooks");
    const result = spawnSync(process.execPath, [tool, "start"], {
      cwd,
      env: layer,
      encoding: "utf8",
    });
    expect(result.status).not.toBe(0);
    expect(JSON.parse(result.stdout).ready).toBe(false);
    expect(readFileSync(config)).toEqual(before);
    expect(git(root, "rev-parse", "--git-path", "hooks")).toBe(original);
    expect(existsSync(join(root, ".git/farfold-public-hooks-v2"))).toBe(false);
  },
);

test("an old commit reachable only from ORIG_HEAD cannot be lost", async () => {
  git(cwd, "config", "core.logAllRefUpdates", "false");
  const orphan = execFileSync(
    "git",
    ["commit-tree", baseline + "^{tree}", "-m", "local"],
    { env, cwd, encoding: "utf8" },
  ).trim();
  git(cwd, "update-ref", "ORIG_HEAD", orphan);
  expect((await check()).reasons).toContain("unprotected");
  git(root, "branch", "retained", orphan);
  expect((await check()).decision).toBe("review");
});

test("only an empty per-worktree refs directory is ordinary", async () => {
  const refs = join(git(cwd, "rev-parse", "--absolute-git-dir"), "refs");
  mkdirSync(refs, { recursive: true });
  expect((await check()).decision).toBe("review");
  mkdirSync(join(refs, "worktree"));
  expect((await check()).reasons).toContain("local-state");
});

test("a per-worktree refs link to an empty directory is retained", async () => {
  const refs = join(git(cwd, "rev-parse", "--absolute-git-dir"), "refs");
  const outside = join(parent, "empty");
  mkdirSync(outside);
  if (existsSync(refs)) rmdirSync(refs);
  symlinkSync(outside, refs, "junction");
  expect((await check()).reasons).toContain("local-state");
  expect(realpathSync(refs)).toBe(outside);
});

test.each([
  "refs/worktree/saved",
  "refs/rewritten/unpublished",
  "refs/bisect/candidate",
  "config.worktree.lock",
  "logs/HEAD.lock",
  "REBASE_HEAD",
  "AUTO_MERGE",
  "unclaimed",
])(
  "retain per-tree history, locks and unknown admin entries (%s)",
  async (name) => {
    const dir = git(cwd, "rev-parse", "--absolute-git-dir");
    const path = join(dir, name);
    mkdirSync(resolve(path, ".."), { recursive: true });
    writeFileSync(path, baseline + "\n");
    expect((await check()).decision).toBe("retain");
    expect(existsSync(path)).toBe(true);
  },
);

test("recheck after a writer adds ignored evidence during history inspection", async () => {
  const { spawn: real } = await vi.importActual("node:child_process");
  vi.mocked(spawn).mockImplementation((program, args, options) => {
    if (args.includes("reflog")) add("output/private/interrupted");
    return real(program, args, options);
  });
  const result = await check();
  expect(result.decision).toBe("retain");
  expect(result.resources.evidence).toBe(1);
});

test("nested administrative data and packaged applications keep recovery priority", async () => {
  add("node_modules/old/.git/interrupted");
  expect((await check()).decision).toBe("retain");
  add(
    "src-tauri/target/release/bundle/macos/Synthetic.app/Contents/MacOS/sample",
  );
  expect((await check()).resources.evidence).toBeGreaterThan(0);
});

test.each(["primary", "linked"])(
  "copied %s pointers cannot use the original registration",
  async (kind) => {
    tooling();
    const tip = git(cwd, "rev-parse", "HEAD");
    git(root, "merge", "--ff-only", tip);
    git(root, "config", "extensions.worktreeConfig", "true");
    const original = kind === "primary" ? root : cwd;
    const admin = git(original, "rev-parse", "--absolute-git-dir");
    const clone = join(parent, "alias");
    mkdirSync(clone);
    cpSync(join(original, "scripts"), join(clone, "scripts"), {
      recursive: true,
    });
    cpSync(join(original, ".gitignore"), join(clone, ".gitignore"));
    writeFileSync(join(clone, ".git"), "gitdir: " + admin + "\n");
    writeFileSync(join(original, "unpublished"), "retained");
    const shared = join(root, ".git/config"),
      before = readFileSync(shared);
    cwd = clone;
    expect((await check({ baseline: tip })).reasons).toContain("unknown");
    expect(cli("start").data.ready).toBe(false);
    expect(readFileSync(shared)).toEqual(before);
    expect(existsSync(join(admin, "config.worktree"))).toBe(false);
    expect(existsSync(join(root, ".git/farfold-public-hooks-v2"))).toBe(false);
  },
);

test.each([
  "locked",
  "index.lock",
  "HEAD.lock",
  "config.worktree.lock",
  "MERGE_HEAD",
  "common/config.lock",
])("start does not install during %s", (name) => {
  tooling();
  git(root, "config", "extensions.worktreeConfig", "true");
  const dir = git(cwd, "rev-parse", "--absolute-git-dir");
  const file = name.startsWith("common/")
    ? join(root, ".git/config.lock")
    : join(dir, name);
  writeFileSync(file, "active");
  expect(cli("start").data.ready).toBe(false);
  expect(readFileSync(file, "utf8")).toBe("active");
  expect(existsSync(join(dir, "config.worktree"))).toBe(false);
  expect(existsSync(join(root, ".git/farfold-public-hooks-v2"))).toBe(false);
});

test(
  "reuse compares committed trees without approving even a clean checkout",
  repeatedGitChecks,
  () => {
    const shared = join(root, ".git/config");
    const before = readFileSync(shared);
    const { data, status } = cli("reuse", baseline);
    expect(status).toBe(2);
    expect(data).toMatchObject({
      decision: "retain",
      revision: "same-head",
      record: { head: baseline, checkoutId: checkoutId(cwd), removedBytes: 0 },
    });
    expect(data.ready).toBeUndefined();
    expect(data.followup).toBeUndefined();
    expect(
      canReview(data, {
        baseline,
        head: baseline,
        checkoutId: checkoutId(cwd),
      }),
    ).toBe(false);
    git(root, "commit", "--allow-empty", "-qm", "same content");
    const same = git(root, "rev-parse", "HEAD");
    add(".gitignore", "unsaved");
    expect(cli("reuse", same).data).toMatchObject({
      decision: "retain",
      revision: "same-tree",
      resources: { work: 1 },
    });
    writeFileSync(join(root, "extra"), "different");
    git(root, "add", "extra");
    git(root, "commit", "-qm", "new input");
    expect(cli("reuse", git(root, "rev-parse", "HEAD")).data.revision).toBe(
      "different-tree",
    );
    expect(cli("reuse", "0".repeat(40)).data.revision).toBe("unknown");
    expect(cli("reuse", baseline, "--idle").data.reasons).toEqual(["unknown"]);
    expect(readFileSync(shared)).toEqual(before);
    expect(readFileSync(join(cwd, ".gitignore"), "utf8")).toBe("unsaved");
  },
);

test("shared and local blockers stay protected without disclosing names", async () => {
  const admin = git(cwd, "rev-parse", "--absolute-git-dir");
  writeFileSync(join(root, ".git/private-tool.lock"), "active");
  for (const name of ["gc.log", "FETCH_HEAD", "private-name", "index.lock"]) {
    writeFileSync(join(admin, name), "keep");
  }
  mkdirSync(join(admin, "info"), { recursive: true });
  const result = await check();
  expect(result.decision).toBe("retain");
  expect(result.reasons).toEqual(["locked", "local-state"]);
  expect(result.adminDetails).toEqual([
    "fetch-head",
    "maintenance-log",
    "other-local-state",
    "shared-lock",
    "worktree-info",
    "worktree-lock",
  ]);
  expect(JSON.stringify(result)).not.toContain("private");
  expect(readFileSync(join(admin, "gc.log"), "utf8")).toBe("keep");
});
