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

import {
  previousAlphaSource,
  reviewedPreparationGuide,
  previousCompactionFixture,
} from "./public-check.mjs";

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

const workerSource = "scripts/codex-work-worker.test.mjs";
const previousWorker = "cc263013f41c0687099ecaecb9a0ee7da4b52040";
const updatedWorker = "e518c68b7bb0970e5cb179c0754498537f3b5780";
const previewWorker = "b76e0de117e8e9615565a185a22d414fd93572a3";
const workerChange = `:100644 100644 ${previousWorker} ${updatedWorker} M`;
const workerFields = [
  [31, "fixture-thread"],
  [90, "fixture-login"],
  [92, "fixture-user1"],
  [94, "fixture-workspace"],
  [100, "fixture-user1"],
  [851, "another-user"],
  [1053, "different-thread"],
];

test("only exact previous regular-file transitions isolate the reviewed tokens", () => {
  const lines = Array(1054).fill("");
  for (const [number, field] of workerFields)
    lines[number - 1] = `before "${field}" after`;
  lines[30] += " " + fixture;
  lines[1053] = encodeURIComponent(fixture);
  const source = lines.join("\n");
  const inspect = (change, path = workerSource, data = source) =>
    previousAlphaSource(path, change, data);
  for (const next of [updatedWorker, previewWorker]) {
    const result = inspect(workerChange.replace(updatedWorker, next));
    expect(result).toBe(source.replace(/"([a-z0-9-]+)"/g, '("$1")'));
  }
  for (const change of [
    undefined,
    workerChange.replace(previousWorker, newFixture),
    workerChange.replace(updatedWorker, oldFixture),
    workerChange.replace("100644 ", "100755 "),
    workerChange.replace(" 100644 ", " 100755 "),
    `:100644 100644 ${updatedWorker} ${previousWorker} M`,
    `:100644 000000 ${previousWorker} ${"0".repeat(40)} D`,
  ])
    expect(inspect(change)).toBeUndefined();
  expect(inspect(workerChange, "scripts/another.mjs")).toBeUndefined();
  for (const data of [
    "\n" + source,
    source.replace("fixture-thread", marker),
    source.replace('"fixture-user1"', '"fixture-user1" "fixture-user1"'),
  ])
    expect(inspect(workerChange, workerSource, data)).toBeUndefined();
});

test("the exact same synthetic values on a new side still block publication", () => {
  const previous = ok(git("rev-parse", "HEAD"));
  const sample = ["const threadId", '"fixture-thread";'].join(" = ");
  stage(workerSource, sample);
  rejected(cmd("staged"));
  rejected(save());
  // Commit only inside the isolated fixture to exercise the outbound check.
  ok(save("--no-verify"));
  const next = ok(git("rev-parse", "HEAD"));
  rejected(cmd("range", previous, next));
  stage(workerSource, "");
  ok(save());
  const result = cmd("range", next, ok(git("rev-parse", "HEAD")));
  rejected(result);
  expect(result.err).toContain("deletion-review");
});

test(
  "previous Rust expressions and path samples keep both operands under inspection",
  multiplePushes,
  () => {
    const auth = "src-tauri/src/auth.rs";
    const authChange =
      ":100644 100644 0cf671fbca3c768b94da09c9aff15e911fc7b9fe 0b2765e9b05cf76605ba6df865557f24c1635edf M";
    const fields = Array(817).fill("");
    fields[173] = ["is_api_key", "api_key_meta.is_some(),"].join(": ");
    fields[816] = ["ProtocolApiKey", "new(provider, key)"].join("::");
    const original = fields.join("\n");
    const inspected = previousAlphaSource(auth, authChange, original);
    expect(inspected).toContain("( api_key_meta.is_some() )");
    expect(inspected).toContain("ProtocolApiKey :: new(provider, key)");
    stage(auth, original);
    rejected(cmd("staged"));
    stage(auth, inspected);
    ok(cmd("staged"));
    fields[173] += encodeURIComponent(fixture);
    stage(auth, previousAlphaSource(auth, authChange, fields.join("\n")));
    rejected(cmd("staged"));
    stage(auth, "");
    const workspace =
      "src-tauri/src/acp_client/codex_daily/transport/workspace.rs";
    const workspaceChange =
      ":100644 100644 2923afba25e453646811b2cb3da62ba8998388d6 9079e186a6536e5bc2ed934f597377b93cdca223 M";
    const paths = Array(307).fill("");
    for (const number of [278, 284, 292, 300, 305, 306, 307])
      paths[number - 1] = ["", "home", "user", "sample"].join("/");
    stage(workspace, paths.join("\n"));
    rejected(cmd("staged"));
    const reviewed = () =>
      previousAlphaSource(workspace, workspaceChange, paths.join("\n"));
    stage(workspace, reviewed());
    ok(cmd("staged"));
    paths[306] += " " + fixture;
    stage(workspace, reviewed());
    rejected(cmd("staged"));
  },
);

test(
  "historical Windows diagnostics and synthetic paths keep unrelated bytes visible",
  multiplePushes,
  () => {
    const cases = [
      [
        "src-tauri/src/acp_client/codex_daily/transport.rs",
        "30008843557993af9b2d1f99cace5dca9cf17d6b",
        [
          "99b7cee12b24bc7bbac92c5582cde2ab32eb5c02",
          "b3a6e16292fc3429b315e25300f7989e9ef34c89",
        ],
        [482, 496, 505],
        ["", "home", "user", "selected"].join("/"),
      ],
      [
        "src-tauri/src/acp_client/codex_daily/transport/work_network.rs",
        "0c4fd01453eed578d74328b39ab197b5a54516f1",
        ["172651cb53ddfb174866d59c767a3ce2086eec85"],
        [321],
        ["password", "password.into(),"].join(": "),
      ],
      [
        "src-tauri/examples/windows_process_fixture.rs",
        "54896035cd41e1f74bde746c57a1d262cdbd053c",
        ["6d924514f3c6486b0e01b0dded347fd740676f6f"],
        [580],
        ["Authorization:", "Bearer", "fixture-secret"].join(" "),
      ],
    ];
    for (const [file, from, destinations, numbers, token] of cases) {
      const lines = Array(numbers.at(-1)).fill("");
      for (const n of numbers) lines[n - 1] = token;
      const source = lines.join("\n");
      stage(file, source);
      rejected(cmd("staged"));
      for (const to of destinations) {
        const row = `:100644 100644 ${from} ${to} M`;
        const inspect = (body) => previousAlphaSource(file, row, body);
        const visible = inspect(source);
        expect(visible).toBeDefined();
        expect(visible).not.toBe(source);
        expect(inspect(source + token)).toBeUndefined();
        expect(
          previousAlphaSource(file, row.replace(to, oldFixture), source),
        ).toBeUndefined();
        stage(file, visible);
        ok(cmd("staged"));
        stage(file, inspect(source + " " + encodeURIComponent(fixture)));
        rejected(cmd("staged"));
      }
      stage(file, "");
    }
  },
);

test("only the two reviewed copies of the exact public guide keep the surrounding scan", () => {
  const file = "src-tauri/src/acp_client/preparation.rs";
  const url = [
    "https://qwenlm.github.io/qwen-code-docs/en",
    "users",
    "configuration/auth/",
  ].join("/");
  const line = '            "' + url + '",';
  for (const [hash, n] of [
    ["bdc0c3f65e1d2523ebb0ff33c1231b77780695c9", 139],
    ["7a417747ab7ac0df5352937d4dfd69aeb8de2eb9", 143],
  ]) {
    const source = "\n".repeat(n - 1) + line;
    const scan = (body) => reviewedPreparationGuide(file, hash, body);
    expect(
      reviewedPreparationGuide("elsewhere.rs", hash, source),
    ).toBeUndefined();
    expect(reviewedPreparationGuide(file, oldFixture, source)).toBeUndefined();
    expect(scan(source.replace("qwenlm", "example"))).toBeUndefined();
    expect(scan("\n" + source)).toBeUndefined();
    expect(scan(source + " " + fixture)).toBeUndefined();
    stage(file, source);
    rejected(cmd("staged"));
    stage(file, scan(source));
    ok(cmd("staged"));
    stage(file, scan(source + "\n" + fixture));
    rejected(cmd("staged"));
  }
});
test("only the reviewed previous synthetic history IDs are recognized", () => {
  for (const [file, old, next, fields] of [
    [
      "src/components/ImportConversations.saved-details.test.tsx",
      "6aa8cd41876ea2270d559c1a9a076b5fbc50d577",
      "ef7958641fe398154e2c793059ce91857e593497",
      [
        [417, "different-native-owner"],
        [583, "foreign-opening-native"],
        [647, "replacement-native-owner"],
      ],
    ],
    [
      "src/components/ImportConversations.scope.test.tsx",
      "2740505ca9a6243ba82c75689cb74d1e165f9f9a",
      "f120822fb1d32747bbb7a51db237829e2b1f6713",
      [[131, "original-retired-history"]],
    ],
    [
      "src/runtime/history_import.receipt-owner.test.ts",
      "7f4fd837aec5f60f205257b46387fadd9e42fff8",
      "642fd60ab0503458bd38f3ed549b2a509eb8f5d9",
      [
        [21, "requested-native"],
        [37, "actual-acknowledged-native"],
      ],
    ],
  ]) {
    const row = ":100644 100644 " + old + " " + next + " M";
    const lines = Array(fields.at(-1)[0]).fill("");
    for (const [n, id] of fields)
      lines[n - 1] = 'nativeSessionId: "' + id + '"';
    const source = lines.join("\n");
    const inspect = (data) => previousAlphaSource(file, row, data);
    expect(
      previousAlphaSource(file, row.replace(next, old), source),
    ).toBeUndefined();
    expect(inspect(source + "\n" + fixture)).toBe(
      source.replace(/"([a-z-]+)"/g, '("$1")') + "\n" + fixture,
    );
    expect(inspect(source.replace(fields[0][1], "unknown"))).toBeUndefined();
    stage(file, source);
    rejected(cmd("staged"));
    stage(file, inspect(source));
    ok(cmd("staged"));
    stage(file, inspect(source + "\n" + fixture));
    rejected(cmd("staged"));
    stage(file, "");
  }
});
