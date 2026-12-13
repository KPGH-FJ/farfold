// Closeout is read-only. Only the explicit "start" command can register hooks.
import { spawn, spawnSync } from "node:child_process";
import { lstatSync, realpathSync, statfsSync } from "node:fs";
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

function rootCheck(cwd) {
  requireFact(
    ![
      "GIT_DIR",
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
  return /(?:^|\/)(?:\.aoci|\.git|\.env(?:\..*)?|private|acceptance-private|evidence|receipts?|recovery|restore|backups?|archives?|snapshots?|install[-_]?data)(?:[./_-]|$)|\.(?:sqlite\d*|db\d*)(?:[-.].*)?$|\.(?:bak|bundle|pack|patch|diff|pem|key|p12|pfx|app|dmg|zip|tar|gz|7z|log)$/i.test(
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

export async function countResources(cwd) {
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
async function protectedHistory(cwd, head) {
  const pending = new Set([head]);
  let protectedAll = true;
  function flush() {
    if (!pending.size || !protectedAll) return;
    const lost = git(
      cwd,
      "rev-list",
      "--max-count=1",
      ...pending,
      "--not",
      "--branches",
      "--tags",
      "--glob=refs/archive/*",
    );
    protectedAll = lost === "";
    pending.clear();
  }
  await readRecords(
    cwd,
    ["reflog", "show", "--format=%H", "HEAD"],
    10,
    (id) => {
      requireFact(validId(id));
      if (protectedAll) pending.add(id);
      if (pending.size >= 128) flush();
    },
  );
  flush();
  return protectedAll;
}

function lockCheck(admin) {
  return [
    "locked",
    "index.lock",
    "HEAD.lock",
    "MERGE_HEAD",
    "rebase-merge",
    "rebase-apply",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "BISECT_START",
    "sequencer",
  ].some(
    (name) =>
      lstatSync(resolve(admin, name), { throwIfNoEntry: false }) !== undefined,
  );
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
}) {
  const reasons = new Set();
  const record = {
    manager: ["git", "codex"].includes(manager) ? manager : "unknown",
    phase: ["verified", "interrupted", "started"].includes(phase)
      ? phase
      : "unknown",
    taskRef: reference(taskRef),
    ownerRef: reference(ownerRef),
    baseline: validId(baseline) ? baseline : null,
    head: null,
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
    rootCheck(cwd);
    record.availableBytes = freeSpace(cwd);
    const admin = run("rev-parse", "--absolute-git-dir");
    if (
      realpathSync(admin) ===
      realpathSync(
        run("rev-parse", "--path-format=absolute", "--git-common-dir"),
      )
    )
      reasons.add("primary");
    if (lockCheck(admin)) reasons.add("locked");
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
    await readRecords(cwd, ["ls-files", "-v", "-z"], 0, (entry) => {
      requireFact(entry.length >= 3 && entry[1] === " ");
      if (entry[0] !== "H") reasons.add("hidden");
    });
    if (!(await protectedHistory(cwd, head))) reasons.add("unprotected");
    if (lockCheck(admin)) reasons.add("locked");
    requireFact(
      stamp === indexStamp(admin) &&
        head === run("rev-parse", "--verify", "HEAD") &&
        run("rev-parse", "--absolute-git-dir") === admin,
    );
  } catch {
    reasons.add("unknown");
  }
  return {
    decision: reasons.size ? "retain" : "review",
    reasons: [...reasons],
    resources,
    record,
  };
}

// This authorizes only human review. A successful process by itself is never
// evidence of a clean tree. Bind the receipt to the task being considered.
export function canReview(result, { baseline, head, taskRef, ownerRef }) {
  const rec = result?.record;
  return (
    result?.decision === "review" &&
    Array.isArray(result.reasons) &&
    result.reasons.length === 0 &&
    validId(baseline) &&
    validId(head) &&
    rec?.baseline === baseline &&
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
    ["generatedCandidates", "evidence", "work", "unknown"].every(
      (k) => result.resources?.[k] === 0,
    )
  );
}

function start(cwd) {
  rootCheck(cwd);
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
  const separate = git(
    cwd,
    "config",
    "--bool",
    "--default",
    "false",
    "--get",
    "extensions.worktreeConfig",
  );
  requireFact(["true", "false"].includes(separate));
  // Shared hooks require a separate assessment by the repository manager.
  for (const mode of separate === "true" ? ["install", "status"] : ["status"]) {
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
  const [baseline, manager, phase, ...checks] = process.argv.slice(2);
  let result;
  process.exitCode = 2;
  try {
    const cwd = process.cwd();
    if (baseline === "start") {
      requireFact(process.argv.length === 3);
      result = start(cwd);
      if (result.ready === true) process.exitCode = 0;
    } else {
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
            ...facts,
          }),
        );
        process.exitCode = 0;
      }
    }
  } catch {
    result = { ready: false, decision: "retain", reasons: ["unknown"] };
  }
  console.log(JSON.stringify(result));
}
