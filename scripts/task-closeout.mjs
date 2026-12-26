// Assessment is read-only. Only "start" registers hooks. An opted-in repository
// may also update its private follow-up cursor on start.
// A separately authorized post-merge exit has its own entry point.
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import {
  createReadStream,
  lstatSync,
  realpathSync,
  statfsSync,
  readdirSync,
  opendirSync,
  readFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const gitFlags = [
  "--no-optional-locks",
  "--no-replace-objects",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.untrackedCache=false",
];
const commitId = /^[a-f0-9]{40}$/;
const validId = (s) => typeof s === "string" && commitId.test(s);
function requireFact(ok) {
  if (!ok) throw new Error("Unverified task state");
}

// Only fixed-size metadata goes through a synchronous pipe.
function git(cwd, ...args) {
  const r = spawnSync("git", [...gitFlags, ...args], { cwd, encoding: "utf8" });
  requireFact(
    !r.error &&
      r.status === 0 &&
      !r.stderr &&
      (r.stdout.endsWith("\n") || r.stdout === ""),
  );
  return r.stdout.replace(/\r?\n$/, "");
}

// A copied .git pointer resolves a toplevel too. Verify both directions before
// trusting this checkout's status or letting Git update any local setting.
function pointer(file, prefix, base, target) {
  const st = lstatSync(file);
  requireFact(
    st.isFile() &&
      st.nlink === 1 &&
      st.size <= 16384 &&
      realpathSync(file) === file,
  );
  const value = new TextDecoder("utf-8", { fatal: true })
    .decode(readFileSync(file))
    .replace(/\r?\n$/, "");
  requireFact(value.startsWith(prefix) && !/[\r\n\0]/.test(value));
  const path = resolve(base, value.slice(prefix.length));
  requireFact(path === target && realpathSync(path) === path);
}
export function rootCheck(cwd) {
  requireFact(
    ![
      "GIT_DIR",
      "GIT_CONFIG",
      "GIT_WORK_TREE",
      "GIT_INDEX_FILE",
      "GIT_COMMON_DIR",
      "GIT_OBJECT_DIRECTORY",
      "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    ].some((k) => process.env[k] !== undefined),
  );
  requireFact(
    realpathSync(cwd) === cwd &&
      realpathSync(git(cwd, "rev-parse", "--show-toplevel")) === cwd,
  );
  const dot = resolve(cwd, ".git");
  const common = resolve(
    git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"),
  );
  const admin = resolve(git(cwd, "rev-parse", "--absolute-git-dir"));
  requireFact(realpathSync(admin) === admin && realpathSync(common) === common);
  const primary = admin === common;
  if (primary) requireFact(dot === common && lstatSync(dot).isDirectory());
  else {
    requireFact(resolve(admin, "..") === resolve(common, "worktrees"));
    pointer(dot, "gitdir: ", cwd, admin);
    pointer(resolve(admin, "gitdir"), "", admin, dot);
    pointer(resolve(admin, "commondir"), "", admin, common);
  }
  return { primary, common, admin };
}

// Bind receipts to this physical checkout. Do not expose local paths in output.
export function checkoutId(cwd) {
  const { admin, common } = rootCheck(cwd);
  const hash = createHash("sha256");
  for (const file of [cwd, resolve(cwd, ".git"), admin, common]) {
    const { dev, ino, birthtimeNs } = lstatSync(file, { bigint: true });
    hash.update(
      JSON.stringify([file, String(dev), String(ino), String(birthtimeNs)]),
    );
  }
  return hash.digest("hex");
}

// Keep at most one partial record. Never interpret a short read as a clean tree.
// Drain both pipes even when parsing fails so a failed child cannot block us.
function readRecords(cwd, args, separator, consume) {
  return new Promise((done, reject) => {
    const child = spawn("git", [...gitFlags, ...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    let tail = Buffer.alloc(0),
      failed = false;
    const fail = () => {
      failed = true;
    };
    child.on("error", fail);
    child.stderr.on("error", fail).on("data", fail);
    child.stdout.on("error", fail).on("data", (chunk) => {
      if (failed) return;
      const bytes = tail.length ? Buffer.concat([tail, chunk]) : chunk;
      let start = 0;
      try {
        for (;;) {
          const end = bytes.indexOf(separator, start);
          if (end < 0) break;
          requireFact(end > start && end - start <= 65536);
          consume(decoder.decode(bytes.subarray(start, end)));
          start = end + 1;
        }
        tail = bytes.subarray(start);
        requireFact(tail.length <= 65536);
      } catch {
        fail();
      }
    });
    child.on("close", (code) => {
      if (failed || code !== 0 || tail.length)
        reject(new Error("Incomplete Git output"));
      else done();
    });
  });
}

function protectedPath(name) {
  return /(?:^|\/)(?:\.aoci|\.git|\.env(?:\..*)?|private|acceptance-private|evidence|receipts?|recovery|restore|backups?|archives?|snapshots?|install[-_]?data)(?:[./_-]|$)|\.app(?:\/|$)|\.(?:sqlite\d*|db\d*)(?:[-.].*)?$|\.(?:bak|bundle|pack|patch|diff|pem|key|p12|pfx|app|dmg|zip|tar|gz|7z|log)$/i.test(
    name,
  );
}

function classify(cwd, status, name) {
  if (protectedPath(name)) return "evidence";
  if (status !== "!!" && status !== "??") return "work";
  // Ignoring a directory is not proof that its contents are disposable.
  if (status !== "!!" || name.endsWith("/")) return "unknown";
  if (
    !/^(?:node_modules\/|dist\/|output\/cache\/|src-tauri\/gen\/|(?:src-tauri\/)?target\/(?:debug|release)\/|[^/]+\.tsbuildinfo$)/.test(
      name,
    )
  )
    return "unknown";
  const info = lstatSync(resolve(cwd, name));
  if (!info.isFile() || info.nlink !== 1) return "unknown";
  return "generatedCandidates";
}

function checkName(name) {
  requireFact(
    name.length > 0 &&
      !/^(?:\/|[a-z]:)/i.test(name) &&
      !name.includes("\\") &&
      !/(?:^|\/)\.{1,2}(?:\/|$)|\/\//.test(name),
  );
}

async function countResources(cwd) {
  const counts = { generatedCandidates: 0, evidence: 0, work: 0, unknown: 0 };
  let renamed;
  await readRecords(
    cwd,
    [
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--ignored=traditional",
      "--ignore-submodules=none",
    ],
    0,
    (entry) => {
      if (renamed) {
        checkName(entry);
        if (protectedPath(entry)) renamed.kind = "evidence";
        counts[renamed.kind]++;
        renamed = undefined;
        return;
      }
      const status = entry.slice(0, 2),
        name = entry.slice(3);
      requireFact(
        entry[2] === " " &&
          /^(?:\?\?|!!|[ MADRCUT]{2})$/.test(status) &&
          status !== "  ",
      );
      checkName(name);
      const kind = classify(cwd, status, name);
      if (/[RC]/.test(status)) renamed = { kind };
      else counts[kind]++;
    },
  );
  requireFact(!renamed);
  return counts;
}

// Reflogs can be long too. Check bounded groups of commits, never passing paths
// or an unbounded list of refs on the command line.
// Git's formatted reflog reports the new endpoint only. An old endpoint
// can be the sole remaining reference after a reset or an expired entry.
// Read just two object IDs per line and discard the private message.
async function logEndpoints(file, consume) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return;
  requireFact(stat.isFile() && stat.nlink === 1 && realpathSync(file) === file);
  let prefix = "";
  for await (const chunk of createReadStream(file)) {
    let from = 0;
    while (from < chunk.length) {
      const end = chunk.indexOf(10, from);
      if (prefix.length < 82)
        prefix += chunk.toString(
          "latin1",
          from,
          Math.min(from + 82 - prefix.length, end < 0 ? chunk.length : end),
        );
      if (end < 0) break;
      requireFact(/^[0-9a-f]{40} [0-9a-f]{40} $/.test(prefix));
      for (const id of [prefix.slice(0, 40), prefix.slice(41, 81)])
        if (!/^0+$/.test(id)) consume(id);
      prefix = "";
      from = end + 1;
    }
  }
  requireFact(!prefix);
}

export async function protectedHistory(cwd, head, original, removing = null) {
  const { admin, common } = rootCheck(cwd);
  const pending = new Set(original ? [head, original] : [head]);
  let protectedAll = true;
  function flush() {
    if (!pending.size || !protectedAll) return;
    const lost = git(
      cwd,
      "rev-list",
      "--max-count=1",
      ...pending,
      "--not",
      ...(removing ? ["refs/heads/main"] : ["--branches"]),
      "--tags",
      "--glob=refs/archive/*",
    );
    protectedAll = lost === "";
    pending.clear();
  }
  function consume(id) {
    requireFact(validId(id));
    if (protectedAll) pending.add(id);
    if (pending.size >= 128) flush();
  }
  // The second check runs in the primary checkout after the linked tree
  // exits. Only the two named reflogs are about to disappear then.
  if (!removing || admin !== common) {
    await readRecords(
      cwd,
      ["reflog", "show", "--format=%H", "HEAD"],
      10,
      consume,
    );
    await logEndpoints(resolve(admin, "logs/HEAD"), consume);
  }
  if (removing) {
    for (const ref of removing) {
      checkName(ref);
      requireFact(ref.startsWith("refs/"));
      await logEndpoints(resolve(common, "logs", ref), consume);
    }
  }
  flush();
  return protectedAll;
}

// Only ordinary linked-checkout files may disappear at exit. Local refs,
// unfinished operations, unknown extensions and nested locks are not covered by
// the shared branch/HEAD history test. Never descend into a linked directory.
function adminState(cwd, admin, primary, reasons, details) {
  // Report only fixed categories. A familiar name never exempts a lock or file.
  const lock = primary ? "shared-lock" : "worktree-lock";
  function block(reason, kind = "other-local-state") {
    reasons.add(reason);
    details?.add(reason === "locked" ? lock : kind);
  }
  const entries = readdirSync(admin, { withFileTypes: true });
  const locks = (name) =>
    name.endsWith(".lock") ||
    [
      "locked",
      "MERGE_HEAD",
      "rebase-merge",
      "rebase-apply",
      "CHERRY_PICK_HEAD",
      "REVERT_HEAD",
      "REBASE_HEAD",
      "AUTO_MERGE",
      "BISECT_START",
      "sequencer",
    ].includes(name);
  if (entries.some((e) => locks(e.name))) block("locked");
  if (primary) {
    if (
      lstatSync(resolve(admin, "logs"), {
        throwIfNoEntry: false,
      })?.isDirectory() &&
      lstatSync(resolve(admin, "logs/HEAD.lock"), { throwIfNoEntry: false })
    )
      block("locked");
    return;
  }
  const ordinary = new Set([
    "HEAD",
    "index",
    "gitdir",
    "commondir",
    "COMMIT_EDITMSG",
    "ORIG_HEAD",
    "config.worktree",
  ]);
  let original;
  for (const item of entries) {
    if (item.name === "logs" && item.isDirectory()) {
      for (const log of readdirSync(resolve(admin, "logs"), {
        withFileTypes: true,
      })) {
        if (locks(log.name)) block("locked");
        else if (log.name !== "HEAD" || !log.isFile()) block("local-state");
      }
    } else if (item.name === "refs" && item.isDirectory()) {
      // Newer Git can initialize an empty refs/ even in a linked checkout.
      const refs = resolve(admin, item.name);
      const st = lstatSync(refs);
      if (
        !st.isDirectory() ||
        st.dev !== lstatSync(admin).dev ||
        realpathSync(refs) !== refs ||
        readdirSync(refs).length !== 0
      )
        block("local-state");
    } else if (!item.isFile() || !ordinary.has(item.name)) {
      if (!locks(item.name)) {
        let kind;
        if (item.isFile() && item.name === "gc.log") kind = "maintenance-log";
        if (item.isFile() && item.name === "FETCH_HEAD") kind = "fetch-head";
        if (item.isDirectory() && item.name === "info") kind = "worktree-info";
        block("local-state", kind);
      }
    } else if (
      item.name === "config.worktree" ||
      item.name === "COMMIT_EDITMSG"
    ) {
      const file = resolve(admin, item.name);
      const stat = lstatSync(file);
      requireFact(
        stat.size <= 65536 && stat.nlink === 1 && realpathSync(file) === file,
      );
      const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
        .decode(readFileSync(file))
        .replace(/\r\n/g, "\n");
      if (item.name === "config.worktree") {
        const target = resolve(admin, "../../farfold-public-hooks-v2");
        const hooks =
          process.platform === "win32" ? target.replaceAll("\\", "/") : target;
        // Only the exact project registration can be recreated by start.
        if (content !== "[core]\n\thooksPath = " + hooks + "\n")
          block("local-state", "worktree-config");
      } else {
        // Switching back to the baseline leaves the last commit's message here.
        // protectedHistory will separately require both revisions to be safe.
        const recent = [
          "HEAD",
          ...git(cwd, "reflog", "show", "-n", "2", "--format=%H", "HEAD")
            .split("\n")
            .filter(validId),
        ];
        if (
          !recent.some(
            (id) =>
              content.replace(/\n+$/, "") ===
              git(cwd, "log", "-1", "--format=%B", id).replace(/\n+$/, ""),
          )
        )
          block("local-state");
      }
    } else if (item.name === "ORIG_HEAD") {
      original = git(cwd, "rev-parse", "--verify", "ORIG_HEAD^{commit}");
      requireFact(validId(original));
    }
  }
  return original;
}
// A nested .git in an otherwise empty ignored folder can be invisible to
// status. Only walk an apparently clean, idle candidate. Do not read any file
// contents, follow symlinks, or cross into another mounted filesystem.
function inventoryMatches(cwd, tracked) {
  const device = lstatSync(cwd).dev;
  let remaining = tracked;
  function visit(dir) {
    const st = lstatSync(dir);
    requireFact(st.isDirectory() && st.dev === device);
    const stream = opendirSync(dir);
    try {
      for (let entry; (entry = stream.readSync());) {
        if (entry.name.toLowerCase() === ".git") {
          if (dir !== cwd || entry.name !== ".git" || !entry.isFile())
            return false;
        } else if (entry.isDirectory()) {
          if (!visit(resolve(dir, entry.name))) return false;
        } else if (
          (!entry.isFile() && !entry.isSymbolicLink()) ||
          --remaining < 0
        )
          return false;
      }
      return true;
    } finally {
      stream.closeSync();
    }
  }
  return visit(cwd) && remaining === 0;
}
// For an authorized exit, Git status alone is insufficient. A clean filter or
// an unchanged stat tuple can mask distinct bytes. Hash one bounded file at a
// time and keep any links, unsupported modes or non-canonical copies for review.
async function exactTrackedBytes(cwd, head) {
  await readRecords(cwd, ["ls-tree", "-r", "-z", head], 0, (row) => {
    const split = row.indexOf("\t");
    const [mode, type, oid] = row.slice(0, split).split(" ");
    const name = row.slice(split + 1);
    checkName(name);
    requireFact(
      split > 0 &&
        type === "blob" &&
        validId(oid) &&
        ["100644", "100755"].includes(mode),
    );
    const path = resolve(cwd, name);
    const st = lstatSync(path);
    requireFact(
      st.isFile() &&
        st.nlink === 1 &&
        // A shared core.fileMode=false can hide an edit to Git's executable bit.
        Boolean(st.mode & 0o100) === (mode === "100755") &&
        st.size <= 64 * 1024 * 1024 &&
        realpathSync(path) === path,
    );
    const actual = createHash("sha1")
      .update("blob " + st.size + "\0")
      .update(readFileSync(path))
      .digest("hex");
    requireFact(actual === oid);
  });
}
function indexStamp(admin) {
  const st = lstatSync(resolve(admin, "index"), { bigint: true });
  requireFact(st.isFile() && st.nlink === 1n);
  return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join("-");
}
function freeSpace(cwd) {
  const { bsize, bavail } = statfsSync(cwd);
  const bytes = bsize * bavail;
  requireFact(Number.isSafeInteger(bytes) && bytes >= 0);
  return bytes;
}
function reference(id) {
  return typeof id === "string" && /^[a-f0-9]{16,64}$/.test(id) ? id : null;
}

export async function assessCloseout({
  cwd,
  baseline,
  manager,
  phase,
  idle,
  handedOff,
  taskRef,
  ownerRef,
  retiringRefs,
}) {
  const reasons = new Set();
  const adminDetails = new Set();
  const record = {
    manager: ["git", "codex"].includes(manager) ? manager : "unknown",
    phase: ["verified", "interrupted", "started"].includes(phase)
      ? phase
      : "unknown",
    taskRef: reference(taskRef),
    ownerRef: reference(ownerRef),
    baseline: validId(baseline) ? baseline : null,
    head: null,
    checkoutId: null,
    idle: idle === true,
    handedOff: handedOff === true,
    observedAt: new Date().toISOString(),
    availableBytes: null,
    removedBytes: 0,
  };
  let resources = null;
  if (manager !== "git") reasons.add("native-or-unknown");
  if (phase !== "verified") reasons.add("handoff");
  if (!record.idle) reasons.add("activity");
  if (!record.handedOff) reasons.add("evidence");
  const run = (...args) => git(cwd, ...args);
  try {
    requireFact(
      record.baseline &&
        (taskRef === undefined || record.taskRef) &&
        (ownerRef === undefined || record.ownerRef),
    );
    const { primary, admin, common } = rootCheck(cwd);
    record.checkoutId = checkoutId(cwd);
    record.availableBytes = freeSpace(cwd);
    if (primary) reasons.add("primary");
    if (!primary) adminState(cwd, common, true, reasons, adminDetails);
    const original = adminState(cwd, admin, primary, reasons, adminDetails);
    const stamp = indexStamp(admin);
    const head = run("rev-parse", "--verify", "HEAD");
    requireFact(
      validId(head) &&
        run("rev-parse", "--verify", baseline + "^{commit}") === baseline,
    );
    record.head = head;
    if (run("rev-list", "--max-count=1", head, "^" + baseline))
      reasons.add("unmerged");
    resources = await countResources(cwd);
    if (Object.values(resources).some((n) => n > 0)) reasons.add("files");
    // Git may silently omit assume-unchanged or sparse paths from status.
    let tracked = 0;
    await readRecords(cwd, ["ls-files", "-v", "-z"], 0, (entry) => {
      tracked++;
      requireFact(entry.length >= 3 && entry[1] === " ");
      if (entry[0] !== "H") reasons.add("hidden");
    });
    if (!(await protectedHistory(cwd, head, original, retiringRefs)))
      reasons.add("unprotected");
    // A writer can add ignored evidence without changing either HEAD or index.
    if (!reasons.size) {
      if (!inventoryMatches(cwd, tracked)) reasons.add("hidden");
      if (retiringRefs && !reasons.size) await exactTrackedBytes(cwd, head);
      resources = await countResources(cwd);
      if (Object.values(resources).some((n) => n > 0)) reasons.add("files");
    }
    if (!primary) adminState(cwd, common, true, reasons, adminDetails);
    requireFact(
      adminState(cwd, admin, primary, reasons, adminDetails) === original,
    );
    requireFact(
      stamp === indexStamp(admin) &&
        head === run("rev-parse", "--verify", "HEAD") &&
        rootCheck(cwd).admin === admin &&
        record.checkoutId === checkoutId(cwd),
    );
  } catch {
    reasons.add("unknown");
  }
  return {
    decision: reasons.size ? "retain" : "review",
    reasons: [...reasons],
    adminDetails: [...adminDetails].sort(),
    resources,
    record,
  };
}

// This authorizes only human review. A successful process by itself is never
// evidence of a clean tree. Bind the receipt to the task being considered.
export function canReview(
  result,
  { baseline, head, taskRef, ownerRef, checkoutId: expectedId },
) {
  const rec = result?.record;
  return (
    result?.decision === "review" &&
    Array.isArray(result.reasons) &&
    result.reasons.length === 0 &&
    validId(baseline) &&
    validId(head) &&
    rec?.baseline === baseline &&
    typeof expectedId === "string" &&
    /^[a-f0-9]{64}$/.test(expectedId) &&
    rec.checkoutId === expectedId &&
    typeof rec.observedAt === "string" &&
    Number.isFinite(Date.parse(rec.observedAt)) &&
    new Date(rec.observedAt).toISOString() === rec.observedAt &&
    (taskRef === undefined || reference(taskRef) !== null) &&
    (ownerRef === undefined || reference(ownerRef) !== null) &&
    rec.head === head &&
    rec.taskRef === (taskRef ?? null) &&
    rec.ownerRef === (ownerRef ?? null) &&
    rec.manager === "git" &&
    rec.phase === "verified" &&
    rec.idle === true &&
    rec.handedOff === true &&
    rec.removedBytes === 0 &&
    Number.isSafeInteger(rec.availableBytes) &&
    rec.availableBytes >= 0 &&
    Object.keys(result.resources ?? {}).length === 4 &&
    ["generatedCandidates", "evidence", "work", "unknown"].every(
      (k) => result.resources?.[k] === 0,
    )
  );
}

// On some Git versions a global, included or command-scope extension looks
// enabled to "config --get", yet "config --worktree" writes shared config.
// Only a unique true value in the common config itself permits installation.
function directWorktreeConfig(cwd, common) {
  const file = resolve(common, "config");
  const st = lstatSync(file);
  requireFact(st.isFile() && st.nlink === 1 && realpathSync(file) === file);
  const unique = (...args) => {
    const r = spawnSync(
      "git",
      [
        ...gitFlags,
        "config",
        ...args,
        "--type=bool",
        "--show-scope",
        "--show-origin",
        "--get-all",
        "extensions.worktreeConfig",
      ],
      { cwd, encoding: "utf8" },
    );
    if (r.error || r.status !== 0 || r.stderr) return false;
    const m = /^local\tfile:([^\t\r\n]+)\ttrue\n$/.exec(r.stdout);
    return !!m && resolve(cwd, m[1]) === file;
  };
  return unique("--local", "--no-includes") && unique();
}

function start(cwd) {
  const { admin, common, primary } = rootCheck(cwd);
  // Do not import a replacement launcher before checking its committed bytes.
  const path = "scripts/public-task.mjs";
  const id = git(cwd, "rev-parse", "--verify", "HEAD:" + path);
  const st = lstatSync(resolve(cwd, path));
  requireFact(
    validId(id) &&
      st.isFile() &&
      st.nlink === 1 &&
      realpathSync(resolve(cwd, path)) === resolve(cwd, path) &&
      git(cwd, "rev-parse", "--verify", ":" + path) === id &&
      git(cwd, "hash-object", "--no-filters", path) === id,
  );
  const reasons = new Set();
  adminState(cwd, admin, primary, reasons);
  if (!primary) adminState(cwd, common, true, reasons);
  const separate = !reasons.has("locked") && directWorktreeConfig(cwd, common);
  // Shared hooks require a separate assessment by the repository manager.
  for (const mode of separate ? ["install", "status"] : ["status"]) {
    requireFact(rootCheck(cwd).admin === admin);
    const r = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "import { runTask } from './scripts/public-task.mjs'; if(await runTask() === true) process.stdout.write('checked'); else process.exitCode = 1;",
        "guard",
        mode,
      ],
      { cwd, encoding: "utf8" },
    );
    requireFact(
      !r.error && r.status === 0 && !r.stderr && r.stdout === "checked",
    );
  }
  requireFact(rootCheck(cwd).admin === admin);
  return {
    ready: true,
    decision: "retain",
    reasons: ["started"],
    availableBytes: freeSpace(cwd),
    removedBytes: 0,
  };
}

function options(checks) {
  const parsed = {};
  for (const flag of checks) {
    const [key, value, ...other] = flag.split("=");
    const name = new Map([
      ["--idle", "idle"],
      ["--handed-off", "handedOff"],
      ["--task-ref", "taskRef"],
      ["--owner-ref", "ownerRef"],
    ]).get(key);
    requireFact(name && !(name in parsed) && !other.length);
    if (name === "idle" || name === "handedOff") {
      requireFact(value === undefined);
      parsed[name] = true;
    } else {
      requireFact(reference(value));
      parsed[name] = value;
    }
  }
  return parsed;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [baseline, ...args] = process.argv.slice(2);
  let result;
  process.exitCode = 2;
  try {
    const cwd = process.cwd();
    if (baseline === "start") {
      requireFact(process.argv.length === 3);
      result = start(cwd);
      if (result.ready === true) process.exitCode = 0;
    } else if (baseline === "reuse") {
      // Compare committed revisions only. No claim of ownership, idle state,
      // handoff or permission to change the checkout.
      requireFact(process.argv.length === 4);
      const [expected] = args;
      result = await assessCloseout({ cwd, baseline: expected });
      const { head } = result.record;
      const tree = (id) => git(cwd, "rev-parse", "--verify", id + "^{tree}");
      result.revision = result.reasons.includes("unknown")
        ? "unknown"
        : head === expected
          ? "same-head"
          : tree(head) === tree(expected)
            ? "same-tree"
            : "different-tree";
    } else {
      const [manager, phase, ...checks] = args;
      const facts = options(checks);
      result = await assessCloseout({
        cwd,
        baseline,
        manager,
        phase,
        ...facts,
      });
      if (result.decision === "review") {
        requireFact(
          canReview(result, {
            baseline,
            head: git(cwd, "rev-parse", "--verify", "HEAD"),
            checkoutId: checkoutId(cwd),
            ...facts,
          }),
        );
        process.exitCode = 0;
      }
    }
  } catch {
    result = { ready: false, decision: "retain", reasons: ["unknown"] };
  }
  if (
    baseline !== "reuse" &&
    (result.ready === true || result.record?.checkoutId)
  ) {
    try {
      const { lifecycle } = await import("./task-followup.mjs");
      result.followup = await lifecycle(
        baseline === "start"
          ? "start"
          : result.decision === "review"
            ? "finish"
            : "switch",
        { readOnly: baseline !== "start", finishTask: result.record?.taskRef },
      );
    } catch {
      result.followup = { cursor: "接回检查不可用，手动核原任务。" };
    }
  }
  console.log(JSON.stringify(result));
}
