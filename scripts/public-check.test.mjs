import { test, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  cpSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, dirname, join } from "node:path";

import { previousCompactionFixture } from "./public-check.mjs";

let root, repo, dest;
const marker = "DEMO" + "LOCALLOOKUP";
const fixture = ["", "Users", marker, "local.demo"].join("/");
function execute(program, args, cwd = repo) {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_ALLOW_PROTOCOL: "file",
  };
  for (const k of [
    "GIT_DIR",
    "GIT_INDEX_FILE",
    "GIT_WORK_TREE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  ])
    delete env[k];
  const p = spawnSync(program, args, { cwd, env, encoding: "utf8" });
  return { code: p.status, out: p.stdout.trim(), err: p.stderr };
}
function ok(x) {
  expect(x.code, x.err.replaceAll(marker, "[fixture]")).toBe(0);
  return x.out;
}
const git = (...args) => execute("git", args);
const cmd = (...args) =>
  execute(process.execPath, ["scripts/public-check.mjs", ...args]);
function rejected(x) {
  expect(x.code).not.toBe(0);
  expect(x.err).toContain("Public check blocked");
  expect(x.err + x.out).not.toContain(marker);
}
function stage(name, data) {
  const file = join(repo, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  ok(git("add", "-f", "--", name));
}
const save = (...args) => git("commit", "-q", "-m", "synthetic", ...args);
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "delivery-fixture-")));
  repo = join(root, "local");
  dest = join(root, "peer.git");
  mkdirSync(repo);
  ok(git("init", "-q", "-b", "main"));
  ok(git("config", "user.name", "Synthetic"));
  ok(git("config", "user.email", "test@example.invalid"));
  ok(git("init", "-q", "--bare", dest));
  ok(git("remote", "add", "peer", dest));
  mkdirSync(join(repo, "scripts"));
  for (const name of ["public-hooks", "public-task.mjs", "public-check.mjs"])
    cpSync(resolve("scripts", name), join(repo, "scripts", name), {
      recursive: true,
    });
  ok(git("add", "scripts"));
  // Git for Windows cannot infer the tracked hook modes from a copied file.
  if (process.platform === "win32")
    ok(
      git(
        "update-index",
        "--chmod=+x",
        "--",
        "scripts/public-hooks/pre-commit",
        "scripts/public-hooks/commit-msg",
        "scripts/public-hooks/pre-push",
      ),
    );
  ok(save());
  ok(cmd("install"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});
// Each of these four local publication scenarios runs multiple Git pushes
// and their real hooks. The Windows process startup cost alone can dominate
// the default limit. Keep every hook, rejection and peer-state assertion.
const multiplePushes = process.platform === "win32" ? { timeout: 30_000 } : {};

const connectionSource = "src-tauri/src/acp_client/service_connection.rs";
const field = "conversation_id" + ": ";
const selection = "conversation.then(super::manager::next_connection_id),";
const assignment = "            " + field + selection;
test(
  "only the known Rust field expression is code, including in a removed line",
  multiplePushes,
  () => {
    stage(connectionSource, assignment + "\n");
    ok(save());
    const previous = ok(git("rev-parse", "HEAD"));
    stage(connectionSource, "fn example() {}\n");
    ok(save());
    ok(cmd("range", previous, ok(git("rev-parse", "HEAD"))));
  },
);
test.each([
  ["other source", "src/other.rs", assignment],
  ["same field with a value", connectionSource, field + marker],
  [
    "same spelling as a value",
    connectionSource,
    field + selection.split(".")[0],
  ],
  [
    "other session",
    connectionSource,
    assignment + "\n" + "sessionId: " + marker,
  ],
  [
    "another copy of the line",
    connectionSource,
    assignment + "\n" + assignment,
  ],
  ["same line with a suffix", connectionSource, assignment + marker],
  ["adjacent value", connectionSource, assignment + "\n" + field + marker],
  [
    "encoded value",
    connectionSource,
    assignment + "\n" + field + "%41".repeat(15),
  ],
])("protects %s near a connection expression", (_case, name, data) => {
  stage(name, data);
  rejected(save());
});
test("a checked Rust expression does not exempt a second path with the same blob", () => {
  stage(connectionSource, assignment + "\n");
  ok(cmd("staged"));
  stage("src-tauri/src/second.rs", assignment + "\n");
  rejected(cmd("staged"));
});

test(
  "ordinary code, public aggregate and a discoverable synthetic input can be published",
  multiplePushes,
  () => {
    stage("src/add.ts", "export const sum = 1+1;");
    stage("output/tests/input.json", '{"synthetic":true}');
    stage("docs/report.md", "Synthetic. Items checked 2.");
    ok(save());
    ok(git("push", "peer", "main"));
    expect(ok(git("ls-tree", "-r", "--name-only", "HEAD"))).toContain(
      "input.json",
    );
    stage("src/add.ts", "export const sum = 2+2;");
    ok(save());
    ok(git("push", "peer", "main"));
  },
);
test.each([
  ["observations.txt", fixture],
  ["home.txt", fixture.split("/").slice(0, 3).join("/")],
  ["space.txt", fixture.replace(marker, "two words")],
  ["encoded-percent.txt", encodeURIComponent(encodeURIComponent(fixture))],
  ["encoded-repeat.txt", fixture.replaceAll("/", "//")],
  [
    "encoded-mixed.txt",
    "Synthetic and " + fixture.replace("U", "%55").replaceAll("/", "\\u002f"),
  ],
  ["encoded-letter.txt", fixture.replace("s", "\\u0073")],
  [
    "encoded-id.txt",
    JSON.stringify({ nativeSessionId: "%41" + "%42".repeat(14) }),
  ],
  ["encoded-binary.txt", Buffer.from(encodeURIComponent(fixture), "utf16le")],
  ["key.conf", "API_" + "KEY=" + marker],
  [
    "private.json",
    JSON.stringify({
      visibility: "private",
      path: ["output", "private", marker].join("/"),
      sha256: "0".repeat(64),
    }),
  ],
  ["evidence.txt", fixture.replaceAll("/", "\\/")],
  ["x.json", JSON.stringify({ nativeSessionId: marker })],
  ["raw.txt", "sk-" + marker.repeat(3)],
  ["test.db-wal", "SQLite"],
  ["output/private/item", "data"],
  ["install" + "-data-final.jsonl", "{}"],
  ["a.json", JSON.stringify({ path: "file", kind: "regular", mode: 0 })],
  ["evidence.zip", "data"],
  ["record.txt", Buffer.from([0, 1])],
  ["large.dat", Buffer.alloc(4 * 1024 * 1024 + 1, 65)],
])("stops the staged %s object without printing it", (name, body) => {
  stage(name, body);
  rejected(save());
});
test("already tracked paths and rename destinations are inspected", () => {
  stage("file.txt", "sample");
  ok(save());
  stage("file.txt", fixture);
  rejected(save());
  stage("file.txt", "sample");
  ok(git("mv", "file.txt", "file.db"));
  rejected(save());
});
test("copy destination and commit messages are checked", () => {
  stage("x", "synthetic");
  ok(save());
  stage("copy.db", "synthetic");
  rejected(save());
  ok(git("rm", "-f", "copy.db"));
  stage("y", "safe");
  rejected(git("commit", "-m", fixture));
});
test(
  "intermediate objects prevent a multi-ref publication even on a new branch",
  multiplePushes,
  () => {
    stage("clean", "valid");
    ok(save());
    ok(git("push", "peer", "main"));
    ok(git("switch", "-c", "feature"));
    stage("bad", fixture);
    ok(save("--no-verify"));
    ok(git("rm", "bad"));
    ok(save());
    ok(git("branch", "clean", "main"));
    rejected(git("push", "peer", "clean", "feature"));
    expect(ok(git("ls-remote", "--heads", "peer", "feature", "clean"))).toBe(
      "",
    );
  },
);
test(
  "allow a local repair but do not re-display its removed lines",
  multiplePushes,
  () => {
    stage("observed.json", fixture);
    ok(save("--no-verify"));
    const old = ok(git("rev-parse", "HEAD"));
    ok(git("push", "--no-verify", "peer", "main"));
    stage("observed.json", "{}");
    ok(save());
    const result = git("push", "peer", "main");
    rejected(result);
    expect(result.err).toContain("deletion-review");
    rejected(cmd("range", old, ok(git("rev-parse", "HEAD"))));
  },
);
test(
  "recovery refs, their aliases, and tagged historical objects are held back",
  multiplePushes,
  () => {
    stage("clean", "test");
    ok(save());
    ok(git("branch", "codex/recovery-test"));
    rejected(git("push", "peer", "codex/recovery-test"));
    rejected(git("push", "peer", "HEAD:refs/heads/alias"));
    ok(git("tag", "-a", "test-tag", "-m", fixture));
    rejected(git("push", "peer", "test-tag"));
  },
);
test("review summaries, hooks already installed and custom hooks", () => {
  stage("clean", "test");
  ok(save());
  ok(cmd("install"));
  const rev = ok(git("rev-parse", "HEAD"));
  writeFileSync(join(repo, "description"), fixture);
  rejected(cmd("range", rev, rev, "description"));
  ok(git("config", "core.hooksPath", "custom"));
  rejected(cmd("install"));
  expect(ok(git("config", "core.hooksPath"))).toBe("custom");
  expect(existsSync(join(repo, "scripts/public-hooks/pre-push"))).toBe(true);
});

test("missing hook is not reported as enabled", () => {
  rmSync(join(repo, "scripts/public-hooks/commit-msg"));
  rejected(cmd("install"));
});

const sessionCommandSource = "src-tauri/src/acp_client/session_commands.rs";
const binding = "    let native_session_id" + " = ";
const emptyFilter = binding + "native_session_id.filter(|id| !id.is_empty());";
test(
  "the exact empty session filter is checked as Rust on both sides of a change",
  multiplePushes,
  () => {
    stage(sessionCommandSource, emptyFilter + "\n");
    ok(save());
    const prev = ok(git("rev-parse", "HEAD"));
    stage(sessionCommandSource, "fn example() {}\n");
    ok(save());
    ok(cmd("range", prev, ok(git("rev-parse", "HEAD"))));
  },
);
test.each([
  ["another path", "src/other.rs", emptyFilter],
  ["literal value", sessionCommandSource, binding + '"' + marker + '";'],
  ["suffix", sessionCommandSource, emptyFilter + " // " + marker],
  [
    "different filter",
    sessionCommandSource,
    emptyFilter.replace("is_empty", "is_other"),
  ],
  [
    "adjacent value",
    sessionCommandSource,
    emptyFilter + "\n" + binding + marker + ";",
  ],
  [
    "encoded value",
    sessionCommandSource,
    emptyFilter + "\n" + binding + "%41".repeat(15),
  ],
  ["second occurrence", sessionCommandSource, emptyFilter + "\n" + emptyFilter],
])("the empty session filter never exempts %s", (_kind, path, data) => {
  stage(path, data);
  rejected(save());
});
test("the empty session filter never authorizes an identical blob at a second path", () => {
  stage(sessionCommandSource, emptyFilter + "\n");
  ok(cmd("staged"));
  stage("src-tauri/src/second.rs", emptyFilter + "\n");
  rejected(cmd("staged"));
});

const compactionPath =
  "src-tauri/src/acp_client/compaction_activity_wire_tests.rs";
const oldFixture = "44c3b78008737d47262c3f5657e1ad8f3871e3e0";
const newFixture = "20504f8842f78da9ca96f40f2a55f85243970b02";
const transition = `:100644 100644 ${oldFixture} ${newFixture} M`;
const fieldSample = ["'sessionId'", "'compact-tail'"].join(":");
const oldPeer = (fieldSample + "\n").repeat(3);

test("only the reviewed compaction transition isolates three previous fields", () => {
  const inspect = (change, path = compactionPath, data = oldPeer) =>
    previousCompactionFixture(path, change, data);
  expect(inspect(transition, compactionPath, oldPeer + marker)).toBe(
    "'sessionId':'sample'\n".repeat(3) + marker,
  );
  for (const change of [
    undefined,
    transition.replace(oldFixture, "1".repeat(40)),
    transition.replace(newFixture, "2".repeat(40)),
    transition.replace("100644 ", "100755 "),
    transition.replace(" 100644 ", " 100755 "),
    `:100644 100644 ${newFixture} ${oldFixture} M`,
    `:100644 000000 ${oldFixture} ${"0".repeat(40)} D`,
  ])
    expect(inspect(change)).toBeUndefined();
  expect(inspect(transition, "src-tauri/src/other.rs")).toBeUndefined();
  for (const data of [
    oldPeer + fieldSample,
    oldPeer.replace(fieldSample, ""),
    oldPeer.replace("compact-tail", marker),
  ])
    expect(inspect(transition, compactionPath, data)).toBeUndefined();
});

test("the same compaction peer fields still block a staged file", () => {
  stage(compactionPath, oldPeer);
  rejected(save());
});
