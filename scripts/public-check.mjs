// Git invokes the same scanner for staged objects and for each outbound ref.
// No command stderr, file names, object IDs, remote URLs or matches reach logs.
import { spawnSync } from "node:child_process";
import {
  lstatSync,
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { resolve } from "node:path";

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
function install() {
  requireCheck(
    realpathSync(git("rev-parse", "--show-toplevel")) === realpathSync("."),
    "root",
  );
  const here = resolve("scripts/public-hooks");
  for (const h of ["pre-commit", "commit-msg", "pre-push"]) {
    const path = resolve(here, h);
    const st = lstatSync(path);
    requireCheck(
      st.isFile() &&
        realpathSync(path) === path &&
        (process.platform === "win32" || (st.mode & 0o100) !== 0),
      "invalid-hook",
    );
  }
  const configured = spawnSync("git", ["config", "--get", "core.hooksPath"], {
    encoding: "utf8",
  });
  if (configured.status === 0 && configured.stdout.trim() === here) return;
  requireCheck(configured.status === 1, "existing-hooks");
  const existing = git("rev-parse", "--git-path", "hooks");
  requireCheck(
    !existsSync(existing) ||
      readdirSync(existing).every((n) => n.endsWith(".sample")),
    "existing-hooks",
  );
  const linked =
    git("rev-parse", "--absolute-git-dir") !==
    git("rev-parse", "--path-format=absolute", "--git-common-dir");
  const cfg = spawnSync(
    "git",
    ["config", "--bool", "--get", "extensions.worktreeConfig"],
    { encoding: "utf8" },
  );
  const local = cfg.stdout.trim() === "true";
  requireCheck(
    local ||
      (!linked &&
        git("worktree", "list", "--porcelain")
          .split("\n")
          .filter((x) => x.startsWith("worktree ")).length === 1),
    "shared-config",
  );
  git("config", local ? "--worktree" : "--local", "core.hooksPath", here);
}
try {
  const [mode, a, b, file] = process.argv.slice(2);
  if (mode === "install") install();
  else if (mode === "staged")
    changes(run(["diff", "--cached", ...diff, "--"]), false);
  else if (mode === "message") text(decoder.decode(readFileSync(a)));
  else if (mode === "push") pushes(b, readFileSync(0, "utf8"));
  else if (mode === "range") {
    requireCheck(oid.test(a) && oid.test(b) && !zero.test(b));
    inspectRange([peel(b)], zero.test(a) ? [] : [peel(a)]);
    if (file) text(decoder.decode(readFileSync(file)));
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
