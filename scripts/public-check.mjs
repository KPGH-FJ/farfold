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
  // Treat JSON-escaped separators the same way as ordinary file paths.
  const s = value
    .replace(/\\u00(?:2[fF]|5[cC])/g, "/")
    .replace(/\\\//g, "/")
    .replace(/\\+/g, "/");
  requireCheck(!/\/(?:Users|home)\/[^/\r\n"'<> \t]/i.test(s), "home-path");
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
function blob(path, hash, mode) {
  pathCheck(path);
  requireCheck(/^100(?:644|755)$/.test(mode), "link-or-submodule");
  const receiptTest = path === "scripts/acceptance-receipts.test.mjs";
  if (checked.has(hash)) return;
  requireCheck(
    oid.test(hash) && Number(git("cat-file", "-s", hash)) <= max,
    "large-object",
  );
  const data = run(["cat-file", "blob", hash]);
  // Preserve the exact, reviewed negative fixture in both sides of an old diff.
  // Never cache an exemption for another path, even if the blob is identical.
  if (receiptTest) {
    const sample = [
      "f.receipt.attempts[0].context.apiKey",
      "=",
      '"private-value";',
    ].join(" ");
    text(data.replace(sample, ""));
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
        blob(path, oldHash, oldMode);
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
const files = [script, ...hooks.keys()];
function hash(data) {
  return createHash("sha256").update(data).digest("hex");
}
function readFile(path, executable = false) {
  const st = lstatSync(path);
  requireCheck(
    st.isFile() &&
      realpathSync(path) === path &&
      (!executable || process.platform === "win32" || (st.mode & 0o100) !== 0),
    "invalid-hook",
  );
  if (executable) accessSync(path, constants.X_OK);
  return readFileSync(path);
}
function source(root) {
  const dir = resolve(root, "scripts/public-hooks");
  requireCheck(readdirSync(dir).length === hooks.size, "existing-hooks");
  for (const [name, mode] of hooks) {
    const expected =
      "#!/bin/sh\nexec node scripts/public-check.mjs " + mode + ' "$@"\n';
    requireCheck(
      readFile(resolve(dir, name), true).equals(Buffer.from(expected)),
      "invalid-hook",
    );
  }
  return readFile(resolve(root, "scripts", script));
}
function launcher(mode) {
  return Buffer.from(
    [
      "#!/bin/sh",
      'guard="${0%/*}/public-check.mjs"',
      'if [ -f "$guard" ] && [ ! -L "$guard" ] && command -v node >/dev/null 2>&1; then',
      '  exec node "$guard" ' + mode + ' "$@"',
      "fi",
      'echo "Public check blocked (1): missing-check." >&2',
      "exit 1",
      "",
    ].join("\n"),
  );
}
function bundle() {
  const root = realpathSync(".");
  requireCheck(
    realpathSync(git("rev-parse", "--show-toplevel")) === root,
    "root",
  );
  const common = realpathSync(
    git("rev-parse", "--path-format=absolute", "--git-common-dir"),
  );
  const data = source(root);
  requireCheck(
    readFile(fileURLToPath(import.meta.url)).equals(data),
    "scanner-mismatch",
  );
  const target = resolve(common, "farfold-public-hooks-" + hash(data));
  const contents = new Map([[script, data]]);
  for (const [name, mode] of hooks) contents.set(name, launcher(mode));
  return { common, target, data, contents };
}
function checkFiles(dir, expected, exact = true) {
  requireCheck(
    realpathSync(dir) === dir &&
      (!exact || readdirSync(dir).length === files.length),
    "existing-hooks",
  );
  for (const [name, data] of expected)
    requireCheck(
      readFile(resolve(dir, name), name !== script).equals(data),
      "invalid-hook",
    );
}
function hookPath() {
  return git("rev-parse", "--path-format=absolute", "--git-path", "hooks");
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
  return { scope, origin, dir };
}
function verifyOrigin(setting, common) {
  const { scope, origin, dir } = setting;
  requireCheck(scope === "worktree" || scope === "local", "existing-hooks");
  const file =
    scope === "worktree"
      ? git(
          "rev-parse",
          "--path-format=absolute",
          "--git-path",
          "config.worktree",
        )
      : resolve(common, "config");
  requireCheck(
    origin.startsWith("file:") &&
      resolve(origin.slice(5)) === file &&
      realpathSync(file) === file &&
      dir === hookPath(),
    "existing-hooks",
  );
}
function verifyLegacy(dir, { common, data, contents }) {
  // Refresh a previous installed version only when it is the scanner in the
  // checked-out commit. A lookalike directory or a modified copy is not enough.
  const previous = resolve(dir, script);
  if (dir.startsWith(resolve(common, "farfold-public-hooks-"))) {
    const old = readFile(previous);
    requireCheck(
      dir === resolve(common, "farfold-public-hooks-" + hash(old)) &&
        git("hash-object", "--no-filters", previous) ===
          git("rev-parse", "HEAD:scripts/public-check.mjs"),
      "existing-hooks",
    );
    checkFiles(dir, new Map(contents).set(script, old));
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
        .some((record) => record.split("\0")[0] === "worktree " + root),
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
    checkFiles(dir, plan.contents);
    return new Map();
  }
  // A hook owner may explicitly compose the exact launchers with their
  // existing checks. Never edit or run arbitrary hooks during installation.
  const manifest = resolve(dir, "farfold-chain");
  requireCheck(
    existsSync(manifest) && dir === resolve(plan.common, "hooks"),
    "missing-check",
  );
  checkFiles(dir, plan.contents, false);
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
function prepare({ target, contents }) {
  if (!existsSync(target)) {
    mkdirSync(target, { mode: 0o700 });
    for (const [name, bytes] of contents)
      writeFileSync(resolve(target, name), bytes, {
        flag: "wx",
        mode: name === script ? 0o600 : 0o700,
      });
  }
  checkFiles(target, contents);
}
function install() {
  const plan = bundle();
  const { common, target } = plan;
  const previous = readSetting();
  const dir = hookPath();
  if (dir === target || existsSync(resolve(dir, "farfold-chain")))
    return ready(plan);
  const separate = spawnSync(
    "git",
    ["config", "--type=bool", "--get", "extensions.worktreeConfig"],
    { encoding: "utf8" },
  );
  requireCheck([0, 1].includes(separate.status), "shared-config");
  const perTree = separate.stdout.trim() === "true";
  if (previous) {
    verifyOrigin(previous, common);
    requireCheck(
      previous.scope === (perTree ? "worktree" : "local"),
      "existing-hooks",
    );
    verifyLegacy(dir, plan);
  } else {
    requireCheck(
      dir === resolve(common, "hooks") &&
        (!existsSync(dir) ||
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
  git("config", perTree ? "--worktree" : "--local", "core.hooksPath", target);
  ready(plan);
}
function dispatch(mode, args, chain) {
  const input = mode === "push" ? readFileSync(0) : undefined;
  if (mode === "push") pushes(args[1], decoder.decode(input));
  else if (mode === "message") text(decoder.decode(readFileSync(args[0])));
  else changes(run(["diff", "--cached", ...diff, "--"]), false);
  const next = chain.get(mode);
  if (next && resolve(process.argv[1]) === resolve(hookPath(), script)) {
    const chained = spawnSync(next, args, { input, stdio: "pipe" });
    requireCheck(chained.status === 0, "chained-hook");
  }
}
try {
  const [mode, ...args] = process.argv.slice(2);
  const [a, b, file] = args;
  if (mode === "install") install();
  else if (mode === "prepare-chain") prepare(bundle());
  else if (mode === "status") ready();
  else if ([...hooks.values()].includes(mode)) dispatch(mode, args, ready());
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
      const description = decoder.decode(readFileSync(file === "-" ? 0 : file));
      requireCheck(mode !== "review" || description.trim(), "review-input");
      text(description);
    }
  } else requireCheck(false);
} catch {
  if (!reasons.size) reasons.add("unreadable");
  console.error(
    "Public check blocked (1): " +
      [...reasons].join(", ") +
      ". Review locally. Use an anonymized summary or a restricted handoff.",
  );
  process.exitCode = 1;
}
