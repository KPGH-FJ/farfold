// Git invokes the same scanner for staged objects and for each outbound ref.
// No command stderr, file names, object IDs, remote URLs or matches reach logs.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const max = 4 * 1024 * 1024;
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const zero = /^0+$/;
const decoder = new TextDecoder("utf8", { fatal: true });
const checked = new Set();
const held = new Set();
const reasons = new Set();
function requireCheck(ok, category = "inspection") {
  if (!ok) {
    reasons.add(category);
    throw new Error();
  }
}
function run(args, input) {
  const r = spawnSync("git", ["--no-replace-objects", ...args], {
    input,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
  requireCheck(r.status === 0);
  return decoder.decode(r.stdout);
}
function git(...args) {
  return run(args).trimEnd();
}
function text(value) {
  requireCheck(!value.includes("\0"), "binary");
  // Inspect the original as well as bounded, successively decoded forms.
  // Mixed or repeated ASCII escapes can hide both separators and letters.
  for (let depth = 0; depth <= 3; depth++) {
    inspectText(value);
    const next = value.replace(/(?:%|\\u00|\\x)([2-7][0-9a-f])/gi, (_, hex) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    if (next === value) return;
    value = next;
  }
  requireCheck(false, "nested-encoding");
}
function inspectText(value) {
  // Treat JSON-escaped separators the same way as ordinary file paths.
  const s = value
    .replace(/\\u00(?:2[fF]|5[cC])/g, "/")
    .replace(/\\\//g, "/")
    .replace(/\\+/g, "/");
  requireCheck(!/\/(?:Users|home)\/+[^/\r\n"'<> \t]/i.test(s), "home-path");
  requireCheck(
    !/(?:-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:sk-[\w-]{22,}|gh[pousr]_[\w]{30,}|github_pat_[\w]{32,}|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+)\b|(?:authorization["']?\s*[:=]\s*["']?bearer\s+|(?:api[_-]?key|password|access[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["']?)[^\s"'{}$<>]{10,})/i.test(
      s,
    ),
    "credential",
  );
  requireCheck(
    !/(?:\b(?:native[_-]?session|session|conversation|thread|account|user|device)[_-]?id["']?\s*[:=]\s*["']?[\w-]{12,}|(?:sessions?|conversations?|threads?)\/[0-9a-f-]{10,}|(?:WebKit|WebsiteData)\/[^"\s]*[0-9a-f]{8}-[0-9a-f-]{27}|"(?:role)"\s*:\s*"(?:user|assistant)"\s*,\s*"content"\s*:\s*"[^"]{40,})/i.test(
      s,
    ),
    "identity",
  );
  requireCheck(
    !(
      /"visibility"\s*:\s*"private"/i.test(s) &&
      /"(?:sha256|path)"\s*:/i.test(s)
    ) && !/"(?:path|file)"\s*:\s*"(?:\.\/)?output\/private\//i.test(s),
    "private-record",
  );
  requireCheck(
    !/(?:^|\n)version https:\/\/git-lfs.github.com\/spec\/v1/.test(s),
    "external-object",
  );
  requireCheck(
    !(
      /"path"\s*:/.test(s) &&
      /"(?:link_target|symlink|mode)"\s*:/.test(s) &&
      /"(?:sha256|kind|target)"\s*:/.test(s)
    ),
    "manifest",
  );
}
function pathCheck(path) {
  text(path);
  requireCheck(
    !/(?:^|\/)(?:private|acceptance-private|scratch|\.ssh|\.aws|\.env(?!\.example$)(?:\..*)?|id_rsa|id_ed25519|\.npmrc|\.netrc)(?:\/|$)|(?:^|\/)output\/cache(?:\/|$)|install[-_]?data.*\.(?:raw|txt|jsonl?|csv)(?:\.gz)?$|\.(?:sqlite\d*|db|db3)(?:-(?:wal|shm|journal))?$|\.(?:key|pem|p12|pfx)$/i.test(
      path,
    ),
    "private-path",
  );
  requireCheck(
    !/\.(?:zip|gz|bz2|tar|7z|xz|rar|zst|dmg|pkg|pdf|docx?|xlsx?|pptx?|bin|exe|dll|wasm|app|ipa|jar|pack)$/i.test(
      path,
    ),
    "package",
  );
}
// The earlier compaction peer used the same synthetic name in three replies.
// Only the old side of this exact regular-file transition is eligible. A
// preview merge can present the transition again relative to its first parent.
export function previousCompactionFixture(path, change, source) {
  if (
    path !== "src-tauri/src/acp_client/compaction_activity_wire_tests.rs" ||
    change !==
      ":100644 100644 44c3b78008737d47262c3f5657e1ad8f3871e3e0 20504f8842f78da9ca96f40f2a55f85243970b02 M"
  )
    return;
  const fields = source.split(["'sessionId'", "'compact-tail'"].join(":"));
  if (fields.length === 4) return fields.join("'sessionId':'sample'");
}

// The first repair and the first-parent diff can have different destinations.
// Only these regular-file changes have been reviewed. Keep every operand in
// the scan, including the rest of each line and all decoded forms.
const previousAlphaChanges = new Map([
  [
    "src/components/ImportConversations.saved-details.test.tsx",
    [
      "6aa8cd41876ea2270d559c1a9a076b5fbc50d577",
      ["ef7958641fe398154e2c793059ce91857e593497"],
      [
        [[417], '"different-native-owner"'],
        [[583], '"foreign-opening-native"'],
        [[647], '"replacement-native-owner"'],
      ],
    ],
  ],
  [
    "src/components/ImportConversations.scope.test.tsx",
    [
      "2740505ca9a6243ba82c75689cb74d1e165f9f9a",
      ["f120822fb1d32747bbb7a51db237829e2b1f6713"],
      [[[131], '"original-retired-history"']],
    ],
  ],
  [
    "src/runtime/history_import.receipt-owner.test.ts",
    [
      "7f4fd837aec5f60f205257b46387fadd9e42fff8",
      ["642fd60ab0503458bd38f3ed549b2a509eb8f5d9"],
      [
        [[21], '"requested-native"'],
        [[37], '"actual-acknowledged-native"'],
      ],
    ],
  ],
  [
    "src-tauri/src/acp_client/codex_daily/transport.rs",
    [
      "30008843557993af9b2d1f99cace5dca9cf17d6b",
      [
        "99b7cee12b24bc7bbac92c5582cde2ab32eb5c02",
        "b3a6e16292fc3429b315e25300f7989e9ef34c89",
      ],
      [[[482, 496, 505], ["", "home", "user"].join("/"), "(/home)/user"]],
    ],
  ],
  [
    "src-tauri/src/acp_client/codex_daily/transport/work_network.rs",
    [
      "0c4fd01453eed578d74328b39ab197b5a54516f1",
      ["172651cb53ddfb174866d59c767a3ce2086eec85"],
      [[[321], "password.into()", "( password.into() )"]],
    ],
  ],
  [
    "src-tauri/examples/windows_process_fixture.rs",
    [
      "54896035cd41e1f74bde746c57a1d262cdbd053c",
      ["6d924514f3c6486b0e01b0dded347fd740676f6f"],
      [[[580], "fixture-secret", "( fixture-secret )"]],
    ],
  ],
  [
    "scripts/codex-work-worker.test.mjs",
    [
      "cc263013f41c0687099ecaecb9a0ee7da4b52040",
      [
        "e518c68b7bb0970e5cb179c0754498537f3b5780",
        "b76e0de117e8e9615565a185a22d414fd93572a3",
      ],
      [
        [[31], '"fixture-thread"'],
        [[90], '"fixture-login"'],
        [[92, 100], '"fixture-user1"'],
        [[94], '"fixture-workspace"'],
        [[851], '"another-user"'],
        [[1053], '"different-thread"'],
      ],
    ],
  ],
  [
    "src-tauri/src/acp_client/codex_daily/transport/workspace.rs",
    [
      "2923afba25e453646811b2cb3da62ba8998388d6",
      [
        "9079e186a6536e5bc2ed934f597377b93cdca223",
        "9e06b8e7843b8719b41c7dd23510aca8d8d4b000",
      ],
      [
        [
          [278, 284, 292, 300, 305, 306, 307],
          ["", "home", "user"].join("/"),
          "(/home)/user",
        ],
      ],
    ],
  ],
  [
    "src/runtime/sessions.preparation.test.ts",
    [
      "63bf6ab1ab49971974951e82e54ebcee23dd59a4",
      ["9e06f605a8871bbcd732c28de7ea5da1901092ba"],
      [
        [[54], '"receipt-native-id"'],
        [[341], '"expired-permit"'],
        [[417], '"legacy-result"'],
        [[449], '"official-work"'],
        [[525], '"unverified-work"'],
        [[877], '"separate-mode"'],
        [[942], '"real-category-less-mode"'],
      ],
    ],
  ],
  [
    "src-tauri/src/acp_client/service_config.rs",
    [
      "9ac3f444dc859bf71067a7718c0fed2724b6f653",
      [
        "f7c1d84b4b15ea5d613f4f64b200a7db40a3b5a8",
        "f0270031203c47f6a5fd383df0b10a0ff78340a2",
      ],
      [[[564], '"different-fixture-key"']],
    ],
  ],
  [
    "src-tauri/src/auth.rs",
    [
      "0cf671fbca3c768b94da09c9aff15e911fc7b9fe",
      [
        "0b2765e9b05cf76605ba6df865557f24c1635edf",
        "4472bbc67e2043fb93537d2f7805279af8947bb5",
      ],
      [
        [[174], "api_key_meta.is_some()", "( api_key_meta.is_some() )"],
        [
          [817],
          ["ProtocolApiKey", "new(provider, key)"].join("::"),
          "ProtocolApiKey :: new(provider, key)",
        ],
      ],
    ],
  ],
  [
    "src-tauri/src/acp_client/pump/load_notifications.rs",
    [
      "956c23931623467d2eb9c4f36859473c349c75f9",
      ["d0ea66ec041b839d1b11944cdd14185251cf4bb4"],
      [[[216], '"finite-prefix"']],
    ],
  ],
  [
    "src/components/ThreadView.history-recovery.test.tsx",
    [
      "a2d75a755520c7d1952c42f045e81f0c12094521",
      ["550cfdff1b691ab0782e03782546e44bdaf16ae1"],
      [[[605], '"new-after-unsupported-draft"']],
    ],
  ],
  [
    "src/runtime/sessions.prompt-admission.test.ts",
    [
      "f52ed1516e4bed5cfe786c46252eb198d00becd9",
      [
        "58a42f3e89cd315c30bcc5b857d90ba0f31f2242",
        "3aa9ea01e62cbf873c2b8da2b311825797e2c400",
      ],
      [[[197, 346, 386, 496, 618, 783, 822, 838], '"owned-session"']],
    ],
  ],
  [
    "src/components/ThreadView.tool_activity.test.tsx",
    [
      "2bbb273f43d894a65706981c9a56e3f59eadf62c",
      ["c7361986ddf717628fb9ebcbf4ac738b0a482393"],
      [[[207], '"other-session"']],
    ],
  ],
  [
    "src/runtime/sessions.auth-recovery.test.ts",
    [
      "63f42393638df53004d55638fd8b955cc6ba3dcf",
      ["3ecd4acb8518c3fc9385601000024e227cfbd006"],
      [[[71], '"models-after-login"']],
    ],
  ],
]);
export function previousAlphaSource(path, change, source) {
  if (!change) return;
  const rule = previousAlphaChanges.get(path);
  if (!rule) return;
  const [old, destinations, fields] = rule;
  if (
    !destinations.some((next) => change === `:100644 100644 ${old} ${next} M`)
  )
    return;
  const lines = source.split("\n");
  for (const [numbers, token, replacement = `(${token})`] of fields) {
    for (const number of numbers) {
      const line = lines[number - 1];
      if (line?.split(token).length !== 2) return;
      lines[number - 1] = line.replace(token, replacement);
    }
  }
  return lines.join("\n");
}

// An exact public documentation URL includes a plural directory that
// also looks like a local home path. Require the reviewed file object,
// line and complete URL on each side. The caller verifies the blob ID.
export function reviewedPreparationGuide(path, hash, source) {
  if (path !== "src-tauri/src/acp_client/preparation.rs") return;
  let number;
  if (hash === "bdc0c3f65e1d2523ebb0ff33c1231b77780695c9") number = 139;
  else if (hash === "7a417747ab7ac0df5352937d4dfd69aeb8de2eb9") number = 143;
  else return;
  const url = [
    "https://qwenlm.github.io/qwen-code-docs/en",
    "users",
    "configuration/auth/",
  ].join("/");
  const lines = source.split("\n");
  if (lines[number - 1] !== '            "' + url + '",') return;
  lines[number - 1] = '            "<public-guide>",';
  return lines.join("\n");
}

function blob(path, hash, mode, previousChange) {
  pathCheck(path);
  requireCheck(/^100(?:644|755)$/.test(mode), "link-or-submodule");
  const receiptTest = path === "scripts/acceptance-receipts.test.mjs";
  if (checked.has(hash)) return;
  requireCheck(
    oid.test(hash) && Number(git("cat-file", "-s", hash)) <= max,
    "large-object",
  );
  const data = run(["cat-file", "blob", hash]);
  const reviewed =
    previousCompactionFixture(path, previousChange, data) ??
    previousAlphaSource(path, previousChange, data) ??
    (mode === "100644"
      ? reviewedPreparationGuide(path, hash, data)
      : undefined);
  if (reviewed !== undefined) {
    requireCheck(blobId(Buffer.from(data), hash) === hash);
    text(reviewed);
    return; // Never share a contextual decision with another path or side.
  }
  // Preserve the exact, reviewed negative fixture in both sides of an old diff.
  // Never cache an exemption for another path, even if the blob is identical.
  if (path === "src-tauri/src/acp_client/session_commands.rs") {
    // One exact Rust binding filters an optional input. Keep scanning both
    // operands, all other lines, and the same blob under any other path.
    const binding = "    let native_session_id";
    const value = "native_session_id.filter(|id| !id.is_empty())";
    const lines = data.split("\n");
    const index = lines.indexOf(`${binding} = ${value};`);
    if (index !== -1) lines[index] = `${binding} = (${value});`;
    text(lines.join("\n"));
  } else if (receiptTest) {
    const sample = [
      "f.receipt.attempts[0].context.apiKey",
      "=",
      '"private-value";',
    ].join(" ");
    text(data.replace(sample, ""));
  } else if (path === "src-tauri/src/acp_client/service_connection.rs") {
    // This Rust field constructs a fresh ID. Only the exact source line is
    // an expression. Keep inspecting its contents and never cache by hash.
    const field = "            conversation_id";
    const call = "conversation.then(super::manager::next_connection_id)";
    const lines = data.split("\n");
    const index = lines.indexOf(`${field}: ${call},`);
    if (index !== -1) lines[index] = `${field}: (${call}),`;
    text(lines.join("\n"));
  } else {
    text(data);
    checked.add(hash);
  }
}
function changes(raw, outbound) {
  const records = raw.split("\0");
  requireCheck(records.pop() === "" && records.length % 2 === 0);
  for (let i = 0; i < records.length; i += 2) {
    const row = /^:(\d+) (\d+) ([a-f0-9]+) ([a-f0-9]+) ([ADMT])$/.exec(
      records[i],
    );
    requireCheck(row);
    const [, oldMode, newMode, oldHash, newHash] = row;
    const path = records[i + 1];
    if (!zero.test(newHash)) blob(path, newHash, newMode);
    // A removed line can be just as public as a new one, including in a rename.
    if (outbound && !zero.test(oldHash)) {
      try {
        blob(path, oldHash, oldMode, row[0]);
      } catch {
        requireCheck(false, "deletion-review");
      }
    }
  }
}
const diff = [
  "--no-ext-diff",
  "--no-textconv",
  "--no-renames",
  "--raw",
  "--no-abbrev",
  "-z",
];
function restricted(ref) {
  return /^(?:refs\/(?:archive|replace|notes|remotes|codex)\/|(?:refs\/(?:heads|tags)\/)?(?:codex\/)?(?:recovery(?:[-/]|$)|restricted[-/]))/i.test(
    ref,
  );
}
function inspectRange(tips, bases) {
  // Every advertised tip must ship the same usable guard as this checkout.
  // Old base commits can legitimately predate the guard.
  for (const tip of tips) {
    const { id, task } = policy(tip);
    requireCheck(
      blobId(readFile(fileURLToPath(import.meta.url)), id) === id &&
        blobId(readFile(resolve(taskPath)), task) === task,
      "scanner-mismatch",
    );
  }
  requireCheck(
    git("rev-parse", "--is-shallow-repository") === "false",
    "incomplete-history",
  );
  requireCheck(
    !existsSync(git("rev-parse", "--git-path", "info/grafts")),
    "incomplete-history",
  );
  for (const line of git(
    "for-each-ref",
    "--format=%(objectname)",
    "refs/heads/codex/recovery-*",
    "refs/heads/codex/restricted-*",
  ).split("\n"))
    if (line) held.add(line);
  const list = run(
    ["rev-list", "--stdin"],
    [...tips, ...bases.map((b) => "^" + b)].join("\n") + "\n",
  );
  for (const h of list.trim().split("\n").filter(Boolean)) {
    requireCheck(oid.test(h) && !held.has(h), "recovery");
    text(git("show", "-s", "--format=%B", h));
    changes(
      run([
        "diff-tree",
        "-r",
        "--root",
        "-m",
        "--no-commit-id",
        ...diff,
        h,
        "--",
      ]),
      true,
    );
  }
}
function peel(tip) {
  while (git("cat-file", "-t", tip) === "tag") {
    const tag = git("cat-file", "tag", tip);
    text(tag);
    tip = tag.split("\n")[0].slice(7);
    requireCheck(oid.test(tip));
  }
  requireCheck(git("cat-file", "-t", tip) === "commit", "ref-type");
  return tip;
}
function pushes(remote, lines) {
  const tips = [],
    bases = new Set();
  let first = false;
  for (const line of lines.trim().split("\n").filter(Boolean)) {
    const [src, h, dest, old, ...rest] = line.split(" ");
    requireCheck(!rest.length && oid.test(h) && oid.test(old));
    if (zero.test(h)) continue;
    requireCheck(
      !restricted(src) &&
        !restricted(dest) &&
        /^refs\/(?:heads|tags)\//.test(dest),
      "recovery",
    );
    text(dest);
    tips.push(peel(h));
    if (!zero.test(old)) bases.add(peel(old));
    else first = true;
  }
  if (!tips.length) return;
  // A new branch has no old SHA. Trust only commits advertised at this destination.
  if (first) {
    requireCheck(remote && !remote.startsWith("-"));
    for (const line of git(
      "ls-remote",
      "--refs",
      "--heads",
      "--tags",
      "--",
      remote,
    ).split("\n")) {
      if (!line) continue;
      const [h, ref] = line.split("\t");
      requireCheck(oid.test(h));
      if (restricted(ref)) continue;
      if (
        spawnSync(
          "git",
          ["--no-replace-objects", "cat-file", "-e", h + "^{commit}"],
          { stdio: "ignore" },
        ).status === 0
      )
        bases.add(git("rev-parse", h + "^{commit}"));
    }
  }
  inspectRange(tips, [...bases]);
}
// The Git common directory survives changes in any checkout. Bind the hook
// launchers and scanner as a unit, and check the caller's own sources as well.
const hooks = new Map([
  ["pre-commit", "staged"],
  ["commit-msg", "message"],
  ["pre-push", "push"],
]);
const script = "public-check.mjs";
const scannerPath = "scripts/" + script;
const taskPath = "scripts/public-task.mjs";
function hash(data) {
  return createHash("sha256").update(data).digest("hex");
}
function readFile(path, executable = false) {
  const st = lstatSync(path);
  requireCheck(
    st.isFile() &&
      st.nlink === 1 &&
      realpathSync(path) === path &&
      (!executable || process.platform === "win32" || (st.mode & 0o100) !== 0),
    "invalid-hook",
  );
  if (executable) accessSync(path, constants.X_OK);
  return readFileSync(path);
}
function template(mode) {
  return Buffer.from(
    "#!/bin/sh\nexec node scripts/public-check.mjs " + mode + ' "$@"\n',
  );
}
function source(root) {
  const dir = resolve(root, "scripts/public-hooks");
  requireCheck(readdirSync(dir).length === hooks.size, "existing-hooks");
  for (const [name, mode] of hooks)
    requireCheck(
      readFile(resolve(dir, name), true).equals(template(mode)),
      "invalid-hook",
    );
  return readFile(resolve(root, scannerPath));
}
function blobId(data, id) {
  return createHash(id.length === 40 ? "sha1" : "sha256")
    .update("blob " + data.length + "\0")
    .update(data)
    .digest("hex");
}
// Inspect the index as Git will commit it, not just the files on disk.
function policy(ref) {
  const command = ref
    ? ["ls-tree", "-r", "-z", ref]
    : ["ls-files", "--stage", "-z"];
  const entries = run([
    ...command,
    "--",
    scannerPath,
    taskPath,
    "scripts/public-hooks",
  ]).split("\0");
  requireCheck(
    entries.pop() === "" && entries.length === hooks.size + 2,
    "invalid-policy",
  );
  const found = new Map();
  for (const line of entries) {
    const [meta, path, ...extra] = line.split("\t");
    const [mode, second, third] = meta.split(" ");
    const id = ref ? third : second;
    requireCheck(
      extra.length === 0 &&
        oid.test(id) &&
        (ref ? second === "blob" : third === "0"),
      "invalid-policy",
    );
    found.set(path, { mode, id });
  }
  for (const [name, action] of hooks) {
    const entry = found.get("scripts/public-hooks/" + name);
    requireCheck(
      entry?.mode === "100755" &&
        entry.id === blobId(template(action), entry.id),
      "invalid-hook",
    );
  }
  requireCheck(found.get(scannerPath)?.mode === "100644", "invalid-policy");
  const task = found.get(taskPath);
  requireCheck(task?.mode === "100644", "invalid-policy");
  return { id: found.get(scannerPath).id, task: task.id };
}
// A proposed update must retain the callable entry. Check syntax without
// evaluating staged code, including any of its imports or top-level statements.
function checkUpdate(data, declaration) {
  const syntax = spawnSync(
    process.execPath,
    ["--input-type=module", "--check"],
    { input: data, stdio: "pipe" },
  );
  requireCheck(
    syntax.status === 0 && declaration.test(decoder.decode(data)),
    "invalid-policy",
  );
}
function launcher(mode) {
  return Buffer.from(
    [
      "#!/bin/sh",
      "id=$(git --no-replace-objects rev-parse --verify HEAD:scripts/public-check.mjs 2>/dev/null) || id=",
      "case \"$id\" in ''|*[!0-9a-f]*) id= ;; esac",
      'versions="${0%/*}/versions"',
      'guard="$versions/$id.mjs"',
      'if [ -n "$id" ] && [ ! -L "$versions" ] && [ -f "$guard" ] && [ ! -L "$guard" ] &&',
      '   [ "$(git --no-replace-objects hash-object --no-filters "$guard" 2>/dev/null)" = "$id" ] && command -v node >/dev/null 2>&1; then',
      // Require both a clean exit and a positive result. A module with a
      // missing CLI footer (or an early exit) must not silently allow Git.
      "  if verdict=$(node --input-type=module -e '",
      '    import { pathToFileURL } from "node:url";',
      "    try {",
      "      process.argv[1] = pathToFileURL(process.argv[1]).href;",
      "      const check = await import(process.argv[1]);",
      '      if (check.runPublicCheck() === true) process.stdout.write("checked");',
      "    } catch { process.exitCode = 1; }",
      '  \' "$guard" ' +
        mode +
        ' "$@") && [ "$verdict" = checked ]; then exit 0; fi',
      "fi",
      'echo "Public check blocked (1): missing-check." >&2',
      "exit 1",
      "",
    ].join("\n"),
  );
}
function bundle(staging = false) {
  const root = realpathSync(".");
  requireCheck(
    realpathSync(git("rev-parse", "--show-toplevel")) === root,
    "root",
  );
  const common = realpathSync(
    git("rev-parse", "--path-format=absolute", "--git-common-dir"),
  );
  configFile(common, false);
  configFile(common, true);
  const data = source(root);
  const taskFile = readFile(resolve(root, taskPath));
  const { id, task } = policy("HEAD");
  const { id: index, task: pending } = policy();
  requireCheck(
    blobId(data, index) === index &&
      blobId(taskFile, pending) === pending &&
      ((index === id && pending === task) || staging),
    "scanner-mismatch",
  );
  if (index !== id)
    checkUpdate(data, /^export function runPublicCheck\(\) \{/m);
  if (task !== pending)
    checkUpdate(taskFile, /^export async function runTask\(\) \{/m);
  // Only the installed HEAD copy may authorize an update. A pending version
  // can be inspected as staged data, never installed or used by another tree.
  const trusted =
    index === id ? data : Buffer.from(run(["cat-file", "blob", id]));
  const active = readFile(fileURLToPath(import.meta.url));
  requireCheck(
    blobId(trusted, id) === id &&
      (active.equals(trusted) || (staging && active.equals(data))),
    "scanner-mismatch",
  );
  const target = resolve(common, "farfold-public-hooks-v2");
  return { common, target, data: trusted, version: id + ".mjs" };
}
function checkLaunchers(dir, exact) {
  requireCheck(
    realpathSync(dir) === dir &&
      (!exact || readdirSync(dir).length === hooks.size + 1),
    "existing-hooks",
  );
  for (const [name, mode] of hooks)
    requireCheck(
      readFile(resolve(dir, name), true).equals(launcher(mode)),
      "invalid-hook",
    );
  const versions = resolve(dir, "versions");
  requireCheck(
    realpathSync(versions) === versions && lstatSync(versions).isDirectory(),
    "existing-hooks",
  );
  return versions;
}
function checkFiles(dir, { data, version }, exact = true) {
  const versions = checkLaunchers(dir, exact);
  requireCheck(
    readFile(resolve(versions, version)).equals(data),
    "scanner-mismatch",
  );
}
// Git for Windows reports C:/ paths. Change separators only, without
// resolving relative paths, dot segments, junctions, aliases or case.
function nativeGitPath(path) {
  return process.platform === "win32" && /^[a-z]:[\\/]/i.test(path)
    ? path.replaceAll("/", "\\")
    : path;
}
function hookPath() {
  return nativeGitPath(
    git("rev-parse", "--path-format=absolute", "--git-path", "hooks"),
  );
}
function readSetting() {
  const result = spawnSync(
    "git",
    [
      "config",
      "--show-scope",
      "--show-origin",
      "-z",
      "--get-all",
      "core.hooksPath",
    ],
    { stdio: "pipe" },
  );
  if (result.status === 1) return;
  requireCheck(result.status === 0);
  const fields = decoder.decode(result.stdout).split("\0");
  requireCheck(fields.length === 4 && fields[3] === "", "existing-hooks");
  const [scope, origin, dir] = fields;
  return { scope, origin, dir: nativeGitPath(dir) };
}
function configFile(common, perTree) {
  const dir = perTree
    ? nativeGitPath(git("rev-parse", "--absolute-git-dir"))
    : common;
  requireCheck(
    realpathSync(dir) === dir &&
      (dir === common || resolve(dir, "..") === resolve(common, "worktrees")),
    "existing-hooks",
  );
  const path = resolve(dir, perTree ? "config.worktree" : "config");
  // Git can follow a symlink even if its target doesn't exist yet.
  const st = lstatSync(path, { throwIfNoEntry: false });
  requireCheck(
    st ? st.isFile() && st.nlink === 1 && realpathSync(path) === path : perTree,
    "existing-hooks",
  );
  return path;
}
function verifyOrigin(setting, common) {
  const { scope, origin, dir } = setting;
  requireCheck(scope === "worktree" || scope === "local", "existing-hooks");
  const file = configFile(common, scope === "worktree");
  requireCheck(
    origin.startsWith("file:") &&
      resolve(origin.slice(5)) === file &&
      dir === hookPath(),
    "existing-hooks",
  );
}
function verifyLegacy(dir, { common, data }, perTree) {
  // Never move another tree off its active launchers during a format change.
  // The two preview programs are self-contained but used implicit CLI dispatch.
  if (dir === resolve(common, "farfold-public-hooks")) {
    const versions = resolve(dir, "versions");
    const known = new Set([
      "96770d50292e8f9315e91913459c0409001988855e287ee0d4b3cf146795f3f8",
      "19166abd9af01727b5af41bfd8c87a9b8a5761bdadc961fa1fdf09ed9deff7f2",
    ]);
    requireCheck(
      perTree &&
        realpathSync(versions) === versions &&
        readdirSync(dir).length === hooks.size + 1 &&
        readdirSync(versions).length > 0 &&
        hash(
          Buffer.concat(
            [...hooks.keys()].map((name) => readFile(resolve(dir, name), true)),
          ),
        ) ===
          "9d6691d703a15ab1a57d41bc2f176a66d654e28969e5a3ada0267bc0a4fb10fb",
      "existing-hooks",
    );
    for (const name of readdirSync(versions)) {
      const bytes = readFile(resolve(versions, name));
      const id = name.slice(0, -4);
      requireCheck(
        oid.test(id) &&
          name === id + ".mjs" &&
          id === blobId(bytes, id) &&
          known.has(hash(bytes)),
        "existing-hooks",
      );
    }
    return;
  }
  const oldHash =
    "d6c46b2e859740df0a071dd29568d920575b3784c170f3b09034233a8394fc5e";
  if (dir === resolve(common, "farfold-public-hooks-" + oldHash)) {
    requireCheck(
      realpathSync(dir) === dir &&
        readdirSync(dir).length === hooks.size + 1 &&
        hash(readFile(resolve(dir, script))) === oldHash &&
        hash(
          Buffer.concat(
            [...hooks.keys()].map((name) => readFile(resolve(dir, name), true)),
          ),
        ) ===
          "68d4a9450b55cc76d3a187815d324c940cbad984afea964427881e5b2e1293ed",
      "existing-hooks",
    );
    return;
  }
  // A path suffix alone proves nothing. Only the exact former launchers and a
  // known scanner in a registered, still readable checkout can be migrated.
  const root = resolve(dir, "../..");
  requireCheck(
    dir === resolve(root, "scripts/public-hooks") &&
      realpathSync(
        git(
          "-C",
          root,
          "rev-parse",
          "--path-format=absolute",
          "--git-common-dir",
        ),
      ) === common &&
      run(["worktree", "list", "--porcelain", "-z"])
        .split("\0\0")
        .some((record) => {
          const first = record.split("\0")[0];
          return (
            first.startsWith("worktree ") &&
            nativeGitPath(first.slice("worktree ".length)) === root
          );
        }),
    "existing-hooks",
  );
  const old = source(root);
  requireCheck(
    old.equals(data) ||
      hash(old) ===
        "427959928d4845a18400b24204428d6b22da836e6189e1859eac2778531fa745",
    "existing-hooks",
  );
}
function ready(plan = bundle()) {
  const dir = hookPath();
  const setting = readSetting();
  if (setting) verifyOrigin(setting, plan.common);
  if (dir === plan.target) {
    requireCheck(setting, "missing-check");
    checkFiles(dir, plan);
    return new Map();
  }
  // A hook owner may explicitly compose the exact launchers with their
  // existing checks. Never edit or run arbitrary hooks during installation.
  const manifest = resolve(dir, "farfold-chain");
  requireCheck(
    existsSync(manifest) && dir === resolve(plan.common, "hooks"),
    "missing-check",
  );
  checkFiles(dir, plan, false);
  const names = decoder.decode(readFile(manifest)).trim().split(/\r?\n/);
  const chain = new Map();
  for (const name of names) {
    requireCheck(
      hooks.has(name) && !chain.has(hooks.get(name)),
      "invalid-hook",
    );
    const file = resolve(dir, name + ".local");
    readFile(file, true);
    chain.set(hooks.get(name), file);
  }
  for (const [name, mode] of hooks)
    requireCheck(
      !existsSync(resolve(dir, name + ".local")) || chain.has(mode),
      "invalid-hook",
    );
  return chain;
}
function prepare(plan) {
  const { target, version, data } = plan;
  if (!lstatSync(target, { throwIfNoEntry: false })) {
    mkdirSync(target, { mode: 0o700 });
    mkdirSync(resolve(target, "versions"), { mode: 0o700 });
    for (const [name, mode] of hooks)
      writeFileSync(resolve(target, name), launcher(mode), {
        flag: "wx",
        mode: 0o700,
      });
  }
  const versions = checkLaunchers(target, true);
  const path = resolve(versions, version);
  if (!lstatSync(path, { throwIfNoEntry: false }))
    writeFileSync(path, data, { flag: "wx", mode: 0o600 });
  checkFiles(target, plan);
}
function install() {
  const plan = bundle();
  const { common, target } = plan;
  const previous = readSetting();
  const dir = hookPath();
  const separate = spawnSync(
    "git",
    ["config", "--type=bool", "--get", "extensions.worktreeConfig"],
    { encoding: "utf8" },
  );
  requireCheck([0, 1].includes(separate.status), "shared-config");
  const perTree = separate.stdout.trim() === "true";
  if (previous) verifyOrigin(previous, common);
  if (dir === target) {
    requireCheck(previous, "missing-check");
    checkLaunchers(target, true);
    prepare(plan);
    return ready(plan);
  }
  if (existsSync(resolve(dir, "farfold-chain"))) return ready(plan);
  if (previous) {
    requireCheck(
      previous.scope === (perTree ? "worktree" : "local"),
      "existing-hooks",
    );
    verifyLegacy(dir, plan, perTree);
  } else {
    requireCheck(
      dir === resolve(common, "hooks") &&
        (!lstatSync(dir, { throwIfNoEntry: false }) ||
          (realpathSync(dir) === dir &&
            readdirSync(dir).every((name) => name.endsWith(".sample")))),
      "existing-hooks",
    );
  }
  prepare(plan);
  requireCheck(
    hookPath() === dir &&
      JSON.stringify(previous) === JSON.stringify(readSetting()),
    "existing-hooks",
  );
  configFile(common, false);
  configFile(common, perTree);
  git(
    "config",
    perTree ? "--worktree" : "--local",
    "core.hooksPath",
    process.platform === "win32" ? target.replaceAll("\\", "/") : target,
  );
  ready(plan);
}
function dispatch(mode, args) {
  const plan = bundle(mode !== "push");
  const chain = ready(plan);
  const input = mode === "push" ? readFileSync(0) : undefined;
  if (mode === "push") pushes(args[1], decoder.decode(input));
  else if (mode === "message") text(decoder.decode(readFileSync(args[0])));
  else changes(run(["diff", "--cached", ...diff, "--"]), false);
  const next = chain.get(mode);
  if (
    next &&
    process.argv[1] === import.meta.url &&
    fileURLToPath(import.meta.url) ===
      resolve(hookPath(), "versions", plan.version)
  ) {
    const chained = spawnSync(next, args, { input, stdio: "pipe" });
    requireCheck(chained.status === 0, "chained-hook");
  }
}
// Task, CI and review callers require a positive result. Merely loading
// an empty or truncated module must never authorize the following action.
export function runPublicCheck() {
  checked.clear();
  held.clear();
  reasons.clear();
  try {
    const [mode, ...args] = process.argv.slice(2);
    const [a, b, file] = args;
    if (mode === "install") install();
    else if (mode === "prepare-chain") prepare(bundle());
    else if (mode === "status") ready();
    else if ([...hooks.values()].includes(mode)) dispatch(mode, args);
    else if (mode === "range" || mode === "review") {
      requireCheck(oid.test(a) && oid.test(b) && !zero.test(b));
      if (mode === "review") {
        ready();
        requireCheck(
          args.length === 3 && file && git("rev-parse", "HEAD") === b,
          "review-input",
        );
        requireCheck(
          !restricted(git("rev-parse", "--symbolic-full-name", "HEAD")),
          "recovery",
        );
      }
      inspectRange([peel(b)], zero.test(a) ? [] : [peel(a)]);
      if (file) {
        const description = decoder.decode(
          readFileSync(file === "-" ? 0 : file),
        );
        requireCheck(mode !== "review" || description.trim(), "review-input");
        text(description);
      }
    } else requireCheck(false);
    return true;
  } catch {
    if (!reasons.size) reasons.add("unreadable");
    console.error(
      "Public check blocked (1): " +
        [...reasons].join(", ") +
        ". Review locally. Use an anonymized summary or a restricted handoff.",
    );
    return false;
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url) &&
  runPublicCheck() !== true
)
  process.exitCode = 1;
