import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  renameSync,
  lstatSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

const marker = "FAKE" + "LOCALONLYFIXTURE";
const sensitive = ["", "Users", marker].join("/");
const names = ["pre-commit", "commit-msg", "pre-push"];
const checker = "scripts/public-check.mjs";
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  ),
  GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_ALLOW_PROTOCOL: "file",
  GIT_TERMINAL_PROMPT: "0",
};
let root, main, child, peer, initial, base;

function call(dir, args, input) {
  // Run the pinned Node distribution's Corepack CLI without a cmd.exe shell.
  if (process.platform === "win32" && args[0] === "corepack")
    args = [
      process.execPath,
      join(dirname(process.execPath), "node_modules/corepack/dist/corepack.js"),
      ...args.slice(1),
    ];
  const p = spawnSync(args[0], args.slice(1), {
    cwd: dir,
    env,
    input,
    encoding: "utf8",
  });
  const log = (p.stdout || "") + (p.stderr || "");
  expect(log.includes(marker)).toBe(false);
  return { status: p.status, stdout: p.stdout?.trimEnd(), log };
}
function ok(result) {
  expect(result.status, "Expected success from a local fixture").toBe(0);
  return result.stdout;
}
const git = (dir, ...args) => ok(call(dir, ["git", ...args]));
const scan = (dir, ...args) => call(dir, [process.execPath, checker, ...args]);
const install = (dir) => ok(scan(dir, "install"));
const head = (dir) => git(dir, "rev-parse", "HEAD");
const installed = (dir) =>
  join(
    hooks(dir),
    "versions",
    git(dir, "rev-parse", "HEAD:" + checker) + ".mjs",
  );
const refs = () => git(main, "ls-remote", "--refs", "peer");
function hooks(dir) {
  const path = git(
    dir,
    "rev-parse",
    "--path-format=absolute",
    "--git-path",
    "hooks",
  );
  // Preserve every component, including any unexpected alias.
  return path.replaceAll("/", sep);
}
function deny(result, category = "Public check blocked") {
  expect(result.status).not.toBe(0);
  expect(result.log.includes(category)).toBe(true);
  expect(result.log.includes(root)).toBe(false);
  expect(result.log.includes(root.replaceAll(sep, "/"))).toBe(false);
}
function stage(dir, name, body) {
  writeFileSync(join(dir, name), body);
  git(dir, "add", "--", name);
}
function link() {
  git(main, "worktree", "add", "-q", "-b", "linked", child, "HEAD");
}
function startExtension() {
  git(main, "config", "extensions.worktreeConfig", "true");
}
function tryCommit(dir) {
  const before = head(dir);
  stage(dir, "bad.txt", sensitive);
  deny(call(dir, ["git", "commit", "-qm", "synthetic"]));
  expect(head(dir)).toBe(before);
  git(dir, "restore", "--staged", "bad.txt");
  rmSync(join(dir, "bad.txt"));
}
function tryPush(dir) {
  const object = ok(
    call(dir, ["git", "hash-object", "-w", "--stdin"], sensitive),
  );
  const tree = ok(
    call(
      dir,
      ["git", "mktree"],
      "040000 tree " +
        git(dir, "rev-parse", "HEAD:scripts") +
        "\tscripts\n100644 blob " +
        object +
        "\tvalue.txt\n",
    ),
  );
  // This commit bypasses the index and the commit path. Only the push hook sees it.
  const commit = git(dir, "commit-tree", tree, "-m", "synthetic");
  const before = refs();
  deny(
    call(dir, ["git", "push", "-q", "peer", commit + ":refs/heads/synthetic"]),
  );
  expect(refs()).toBe(before);
}
function taskDenied(dir) {
  for (const args of [
    ["status"],
    ["staged"],
    ["review", base, head(dir), join(root, "draft")],
  ])
    deny(scan(dir, ...args));
}

// Only the two initial commits and the empty local peer setup are common.
// Copy files, never hardlink the index, config, hooks, objects, or refs.
const fresh = () =>
  realpathSync.native(mkdtempSync(join(tmpdir(), "public delivery ")));
let seed;
function pointAt(dir) {
  root = dir;
  main = join(root, "first");
  child = join(root, "next");
  peer = join(root, "peer.git");
}
beforeAll(() => {
  seed = fresh();
  pointAt(seed);
  mkdirSync(main);
  git(main, "init", "-q", "-b", "main");
  git(main, "config", "user.name", "Synthetic");
  git(main, "config", "user.email", "test@example.invalid");
  git(main, "commit", "--allow-empty", "-qm", "initial");
  initial = head(main);
  mkdirSync(join(main, "scripts"));
  for (const file of [
    checker,
    "scripts/public-task.mjs",
    "scripts/public-hooks",
    "package.json",
  ])
    cpSync(resolve(file), join(main, file), { recursive: true });
  git(main, "add", "scripts", "package.json");
  if (process.platform === "win32")
    git(
      main,
      "update-index",
      "--chmod=+x",
      "--",
      ...names.map((name) => "scripts/public-hooks/" + name),
    );
  git(main, "commit", "-qm", "tooling");
  base = head(main);
  git(main, "init", "-q", "--bare", peer);
  // Git itself repeats the push URL on failure. Never pass a private URL.
  git(main, "remote", "add", "peer", "../peer.git");
  git(main, "push", "-q", "peer", "main");
  writeFileSync(join(root, "draft"), "Synthetic summary");
});
afterAll(() => {
  if (seed) rmSync(seed, { recursive: true, force: true });
});
beforeEach(() => {
  pointAt(fresh());
  cpSync(seed, root, { recursive: true, verbatimSymlinks: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test.each([
  [true, true],
  [true, false],
  [false, true],
  [false, false],
])(
  "survives a switch in the first tree (per-tree config %s, install first %s)",
  (separate, installFirst) => {
    if (separate) startExtension();
    if (!installFirst) link();
    install(main);
    if (installFirst) link();
    install(child);
    install(child);
    ok(scan(child, "status"));
    expect(hooks(child).startsWith(join(main, "scripts"))).toBe(false);
    git(main, "switch", "--detach", "-q", initial);
    expect(existsSync(join(main, checker))).toBe(false);
    stage(child, "ok.txt", "synthetic");
    git(child, "commit", "-qm", "clean");
    git(child, "push", "-q", "peer", "linked");
    expect(refs()).toContain(head(child) + "\trefs/heads/linked");
    tryCommit(child);
    tryPush(child);
    const h = head(child);
    deny(call(child, ["git", "commit", "--allow-empty", "-qm", sensitive]));
    expect(head(child)).toBe(h);
    ok(scan(child, "review", base, h, join(root, "draft")));
    if (separate && installFirst)
      ok(
        call(child, [
          "corepack",
          "pnpm",
          "--silent",
          "privacy:review",
          base,
          h,
          join(root, "draft"),
        ]),
      );
    writeFileSync(join(root, "draft"), sensitive);
    deny(scan(child, "review", base, h, join(root, "draft")));
  },
  20000,
);

test("new clone does not assume hooks carry across clones", () => {
  git(main, "clone", "-q", "--branch", "main", peer, child);
  taskDenied(child);
  install(child);
  ok(scan(child, "status"));
});
test("worktree-only installation leaves the shared configuration and another checkout untouched", () => {
  startExtension();
  link();
  const shared = join(main, ".git", "config");
  const before = readFileSync(shared);
  install(child);
  expect(readFileSync(shared)).toEqual(before);
  taskDenied(main);
  ok(scan(child, "status"));
});
test("refuses a pre-existing executable or custom configuration without modifying it", () => {
  const original = join(hooks(main), "pre-push");
  writeFileSync(original, "#!/bin/sh\nexit 71\n", { mode: 0o700 });
  deny(scan(main, "install"), "existing-hooks");
  taskDenied(main);
  expect(readFileSync(original, "utf8")).toBe("#!/bin/sh\nexit 71\n");
  git(main, "config", "core.hooksPath", "custom");
  deny(scan(main, "install"), "existing-hooks");
  expect(git(main, "config", "core.hooksPath")).toBe("custom");
  taskDenied(main);
});
test.each(["missing", "different", "foreign", "extra"])(
  "rejects %s foreign or incomplete legacy hook sources",
  (kind) => {
    startExtension();
    link();
    const path =
      kind === "foreign"
        ? join(root, "scripts", "public-hooks")
        : join(main, "scripts", "public-hooks");
    if (kind === "foreign")
      cpSync(join(main, "scripts"), join(root, "scripts"), { recursive: true });
    const hook = join(path, "pre-push");
    if (kind === "missing") rmSync(hook);
    if (kind === "different") writeFileSync(hook, "#!/bin/sh\nexit 0\n");
    if (kind === "extra")
      writeFileSync(join(path, "post-commit"), "#!/bin/sh\nexit 0\n");
    git(child, "config", "--worktree", "core.hooksPath", path);
    deny(scan(child, "install"));
    expect(hooks(child)).toBe(path);
    taskDenied(child);
  },
);
test("rejects missing source or damaged installed hooks before continuing any task", () => {
  install(main);
  const path = hooks(main);
  const source = join(main, "scripts", "public-hooks", "commit-msg");
  rmSync(source);
  taskDenied(main);
  tryCommit(main);
  tryPush(main);
  git(main, "restore", "scripts/public-hooks/commit-msg");
  rmSync(join(path, "pre-push"));
  taskDenied(main);
  deny(scan(main, "install"));
});
test.skipIf(process.platform === "win32")(
  "rejects links and non-executable hooks",
  () => {
    install(main);
    const active = join(hooks(main), "pre-push");
    chmodSync(active, 0o600);
    taskDenied(main);
    rmSync(active);
    symlinkSync(join(main, "scripts", "public-hooks", "pre-push"), active);
    taskDenied(main);
    deny(scan(main, "install"));
  },
);
test("requires the scanner in the active checkout and the verified copy", () => {
  install(main);
  rmSync(join(main, checker));
  tryCommit(main);
  tryPush(main);
  git(main, "restore", checker);
  rmSync(installed(main));
  taskDenied(main);
  tryCommit(main);
  tryPush(main);
});

test.each([true, false])(
  "migrates only a verified project path in the right scope (%s)",
  (separate) => {
    if (separate) startExtension();
    const path = join(main, "scripts", "public-hooks");
    git(
      main,
      "config",
      separate ? "--worktree" : "--local",
      "core.hooksPath",
      path,
    );
    link();
    // Simulate Git versions that copy the originating worktree's configuration.
    if (separate) git(child, "config", "--worktree", "core.hooksPath", path);
    expect(hooks(child)).toBe(path);
    taskDenied(child);
    install(child);
    expect(hooks(child)).not.toBe(path);
    if (separate) expect(hooks(main)).toBe(path);
    git(main, "switch", "--detach", "-q", initial);
    tryCommit(child);
    tryPush(child);
  },
  15000,
);

test("refuses a parent segment even when it points back to the installed hooks", () => {
  install(main);
  // The versions directory exists. Keep the literal parent segment in Git.
  const alias = [hooks(main), "versions", ".."].join(sep);
  git(main, "config", "--local", "core.hooksPath", alias);
  expect(
    git(main, "config", "--local", "--get", "core.hooksPath") === alias,
  ).toBe(true);
  const config = join(main, ".git", "config");
  const before = readFileSync(config);
  deny(scan(main, "install"), "existing-hooks");
  taskDenied(main);
  expect(readFileSync(config)).toEqual(before);
});

test("does not replace a hook override supplied by another configuration source", () => {
  const path = join(main, "scripts", "public-hooks");
  const config = join(root, "included");
  git(main, "config", "--file", config, "core.hooksPath", path);
  git(main, "config", "include.path", config);
  const before = readFileSync(join(main, ".git", "config"));
  deny(scan(main, "install"));
  taskDenied(main);
  expect(readFileSync(join(main, ".git", "config"))).toEqual(before);
  expect(hooks(main)).toBe(path);
});

test.skipIf(process.platform === "win32")(
  "preserves complete multi-ref input in an explicitly composed pre-push",
  () => {
    const dir = hooks(main);
    ok(scan(main, "prepare-chain"));
    expect(hooks(main)).toBe(dir);
    const managed = join(main, ".git", "farfold-public-hooks-v2");
    for (const name of [...names, "versions"])
      cpSync(join(managed, name), join(dir, name), { recursive: true });
    const other = join(dir, "pre-push.local");
    writeFileSync(other, "#!/bin/sh\ncat > captured\nexit 0\n", {
      mode: 0o700,
    });
    writeFileSync(join(dir, "farfold-chain"), "pre-push\n");
    ok(scan(main, "status"));
    git(main, "branch", "other");
    stage(main, "file", "safe");
    git(main, "commit", "-qm", "safe");
    git(main, "push", "-q", "peer", "main", "other");
    const capture = join(main, "captured");
    const record = readFileSync(capture, "utf8").trimEnd().split("\n");
    expect(record.sort()).toEqual([
      "refs/heads/main " + head(main) + " refs/heads/main " + base,
      "refs/heads/other " + base + " refs/heads/other " + "0".repeat(40),
    ]);
    tryPush(main);
    expect(readFileSync(capture, "utf8").trimEnd().split("\n").sort()).toEqual(
      record,
    );
    writeFileSync(
      other,
      "#!/bin/sh\ncat > captured\necho " + marker + " >&2\nexit 1\n",
    );
    stage(main, "file", "still safe");
    git(main, "commit", "-qm", "next");
    const before = refs();
    deny(call(main, ["git", "push", "-q", "peer", "main"]), "chained-hook");
    expect(refs()).toBe(before);
    rmSync(other);
    taskDenied(main);
  },
  15000,
);

test("requires an explicit PR summary at the current head and refuses a restricted alias", () => {
  install(main);
  stage(main, "file", "ordinary change");
  git(main, "commit", "-qm", "review");
  deny(scan(main, "review", base, head(main)));
  deny(scan(main, "review", base, base, join(root, "draft")));
  git(main, "branch", "codex/restricted-synthetic");
  deny(scan(main, "review", base, head(main), join(root, "draft")));
  const before = refs();
  deny(call(main, ["git", "push", "-q", "peer", "HEAD:refs/heads/alias"]));
  expect(refs()).toBe(before);
});

test("does not trust another checkout's scanner or a modified installed copy", () => {
  install(main);
  const file = installed(main);
  const original = readFileSync(file);
  writeFileSync(file, Buffer.concat([original, Buffer.from("\n// changed\n")]));
  taskDenied(main);
  deny(scan(main, "install"));
  expect(readFileSync(file)).not.toEqual(original);
});
test.each([true, false])(
  "binds each checkout to its committed version and never installs an unstaged edit (%s)",
  (separate) => {
    if (separate) startExtension();
    install(main);
    link();
    install(child);
    const before = hooks(child);
    const known = installed(child);
    const version = readFileSync(join(main, checker), "utf8");
    writeFileSync(join(main, checker), version + "\n// next version\n");
    taskDenied(main);
    deny(scan(main, "install"));
    ok(scan(child, "status"));
    git(main, "add", checker);
    deny(scan(main, "install"));
    ok(call(main, ["corepack", "pnpm", "--silent", "privacy:check"]));
    git(main, "commit", "-qm", "reviewed update");
    taskDenied(main);
    install(main);
    ok(scan(main, "status"));
    ok(scan(child, "status"));
    expect(hooks(child)).toBe(before);
    expect(installed(main)).not.toBe(known);
    expect(readFileSync(known, "utf8")).toBe(version);
    tryCommit(child);
    tryPush(main);
  },
  20000,
);
test("rejects overriding the effective hooks for a single invocation", () => {
  install(main);
  deny(
    call(main, [
      "git",
      "-c",
      "core.hooksPath=" + hooks(main),
      "hook",
      "run",
      "pre-commit",
    ]),
  );
  ok(scan(main, "status"));
});
test.skipIf(process.platform === "win32")(
  "a failed task gate cannot continue to a commit, push or automated review",
  () => {
    const active = hooks(main);
    const saved = join(active, "pre-push");
    writeFileSync(saved, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    const h = head(main);
    const inbox = refs();
    // No external service. Reaching the mock would leave a visible side effect.
    const mock = join(root, "review");
    writeFileSync(mock, "#!/bin/sh\ntouch sent\n", { mode: 0o700 });
    for (const action of [
      "corepack pnpm --silent privacy:install && git commit --allow-empty -qm install",
      "corepack pnpm --silent privacy:check && git commit --allow-empty -qm commit",
      "corepack pnpm --silent privacy:status && git push -q peer HEAD:refs/heads/forbidden",
      'corepack pnpm --silent privacy:review "$1" "$1" "$2" && "$3"',
    ])
      deny(
        call(main, ["sh", "-c", action, "test", h, join(root, "draft"), mock]),
      );
    expect(head(main)).toBe(h);
    expect(refs()).toBe(inbox);
    expect(existsSync(join(main, "sent"))).toBe(false);
    expect(readFileSync(saved, "utf8")).toContain("exit 0");
  },
  20000,
);

test.skipIf(process.platform === "win32").each([
  [true, false],
  [false, false],
  [true, true],
  [false, true],
])(
  "never writes through a config link (per-tree %s, dangling %s)",
  (separate, dangling) => {
    if (separate) startExtension();
    const path = join(main, ".git", separate ? "config.worktree" : "config");
    const target = join(root, "external");
    if (separate) writeFileSync(path, "[example]\n\tvalue = safe\n");
    const data = readFileSync(path);
    if (dangling) rmSync(path);
    else renameSync(path, target);
    symlinkSync(target, path);
    deny(scan(main, "install"));
    expect(lstatSync(path).isSymbolicLink()).toBe(true);
    if (dangling) expect(existsSync(target)).toBe(false);
    else expect(readFileSync(target)).toEqual(data);
    expect(existsSync(join(main, ".git", "farfold-public-hooks-v2"))).toBe(
      false,
    );
  },
);
test.each(["scanner", "task", "mode", "content"])(
  "rejects index-only %s damage and invalid outbound tips",
  (kind) => {
    install(main);
    const path = "scripts/public-hooks/commit-msg";
    if (kind === "scanner") git(main, "rm", "-q", "--cached", checker);
    if (kind === "task")
      git(main, "rm", "-q", "--cached", "scripts/public-task.mjs");
    if (kind === "mode") git(main, "update-index", "--chmod=-x", path);
    if (kind === "content") {
      const id = ok(
        call(
          main,
          ["git", "hash-object", "-w", "--stdin"],
          "#!/bin/sh\nexit 0\n",
        ),
      );
      git(main, "update-index", "--cacheinfo", "100755," + id + "," + path);
    }
    taskDenied(main);
    deny(call(main, ["git", "commit", "-qm", "broken"]));
    expect(head(main)).toBe(base);
    const invalid = git(
      main,
      "commit-tree",
      git(main, "write-tree"),
      "-p",
      base,
      "-m",
      "fixture",
    );
    git(main, "read-tree", "HEAD");
    const before = refs();
    deny(
      call(main, [
        "git",
        "push",
        "-q",
        "peer",
        invalid + ":refs/heads/rejected",
      ]),
    );
    expect(refs()).toBe(before);
  },
);
test.skipIf(process.platform === "win32")(
  "suppresses Node loader diagnostics in the task commands",
  () => {
    install(main);
    rmSync(join(main, checker));
    for (const mode of ["install", "status", "check", "review"])
      deny(call(main, ["corepack", "pnpm", "--silent", "privacy:" + mode]));
  },
  15000,
);

test
  .skipIf(process.platform === "win32")
  .each([
    "",
    "// truncated\n",
    "export function runPublicCheck() {}\n",
    "export function runPublicCheck() { return true; }\n",
  ])(
  "does not treat a loadable but inactive scanner as a successful task (%#)",
  (contents) => {
    install(main);
    stage(main, "synthetic", sensitive);
    writeFileSync(join(main, checker), contents);
    const draft = join(root, "draft");
    writeFileSync(draft, sensitive);
    for (const mode of [
      "install",
      "status",
      "check",
      "prepare-chain",
      "review",
    ]) {
      const args = mode === "review" ? [base, head(main), draft] : [];
      deny(
        call(main, [
          "corepack",
          "pnpm",
          "--silent",
          "privacy:" + mode,
          ...args,
        ]),
      );
    }
    deny(
      call(main, [
        "sh",
        "-c",
        'corepack pnpm --silent privacy:review "$1" "$1" "$2" && touch sent',
        "test",
        base,
        draft,
      ]),
    );
    expect(existsSync(join(main, "sent"))).toBe(false);
    deny(call(main, ["git", "commit", "-qm", "broken"]));
    expect(head(main)).toBe(base);
  },
  20000,
);
test.skipIf(process.platform === "win32")(
  "checks common configuration provenance again after a worktree installation",
  () => {
    startExtension();
    install(main);
    const path = join(main, ".git", "config");
    const copy = join(root, "config-copy");
    const original = readFileSync(path);
    renameSync(path, copy);
    symlinkSync(copy, path);
    deny(scan(main, "install"));
    taskDenied(main);
    tryCommit(main);
    tryPush(main);
    expect(readFileSync(copy)).toEqual(original);
  },
);

test.each([checker, "scripts/public-task.mjs"])(
  "rejects truncation of %s even if it is staged for an update",
  (path) => {
    install(main);
    for (const data of [
      "",
      "// truncated",
      "export function runPublicCheck() {",
    ]) {
      stage(main, path, data);
      deny(call(main, ["git", "commit", "-qm", "incomplete upgrade"]));
      expect(head(main)).toBe(base);
    }
    git(main, "restore", "--source=HEAD", "--staged", "--worktree", path);
    const valid =
      readFileSync(join(main, path), "utf8") + "\n// reviewed update\n";
    stage(main, path, valid);
    deny(scan(main, "install"));
    ok(call(main, ["corepack", "pnpm", "--silent", "privacy:check"]));
    git(main, "commit", "-qm", "upgrade");
    install(main);
    ok(scan(main, "status"));
    tryCommit(main);
  },
  15000,
);

test("Git requires a positive check even when an upgrade loses its direct CLI call", () => {
  install(main);
  const contents = readFileSync(join(main, checker), "utf8");
  const end = contents.lastIndexOf("\nif (\n  process.argv[1]");
  expect(end).toBeGreaterThan(0);
  stage(main, checker, contents.slice(0, end) + "\n");
  ok(call(main, ["corepack", "pnpm", "--silent", "privacy:check"]));
  git(main, "commit", "-qm", "upgrade");
  ok(call(main, ["corepack", "pnpm", "--silent", "privacy:install"]));
  ok(call(main, ["corepack", "pnpm", "--silent", "privacy:status"]));
  tryCommit(main);
  tryPush(main);
  const before = head(main);
  deny(call(main, ["git", "commit", "--allow-empty", "-qm", sensitive]));
  expect(head(main)).toBe(before);
  stage(main, "normal.txt", "synthetic");
  git(main, "commit", "-qm", "clean");
  git(main, "push", "-q", "peer", "main");
  expect(refs()).toContain(head(main) + "\trefs/heads/main");
}, 20000);
