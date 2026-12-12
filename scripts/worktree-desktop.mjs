import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  copyFileSync,
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { release } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildSpaceNotice,
  checkBuildFixtures,
  freeBytes,
} from "./delivery-check-environment.mjs";

const scratchPrefix = "/private/tmp/farfold-worktree.";
export const farfoldIdentifier = "ai.farfold.desktop";
const sourceInputs = [
  "index.html",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.json",
  "tsconfig.app.json",
  "tsconfig.node.json",
  "vite.config.ts",
  "public",
  "src",
  "src-tauri",
];
const companion = fileURLToPath(
  new URL("worktree-desktop.swift", import.meta.url),
);

const hash = (input) => createHash("sha256").update(input).digest("hex");

function read(command, args, cwd) {
  return execFileSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

function writeJson(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
}

async function hashFile(file) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

async function identifySource(worktree) {
  const commit = read("git", ["rev-parse", "HEAD"], worktree);
  const files = execFileSync(
    "git",
    [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...sourceInputs,
    ],
    { cwd: worktree, encoding: "utf8" },
  );
  const digest = createHash("sha256");
  for (const file of [...new Set(files.split("\0").filter(Boolean))].sort()) {
    const absolute = path.join(worktree, file);
    digest.update(file).update("\0");
    if (existsSync(absolute)) digest.update(await hashFile(absolute));
    digest.update("\0");
  }
  return { commit, sourceSha256: digest.digest("hex") };
}

export function sandboxProfile(root, binary) {
  const literal = (value) => JSON.stringify(value);
  return `(version 1)
(allow default)
(deny network*)
(deny process-fork)
(deny process-exec)
(allow process-exec (literal ${literal(binary)}))
(deny file-write*)
(allow file-write* (subpath ${literal(path.join(root, "home"))}) (subpath ${literal(path.join(root, "temp"))}) (subpath ${literal(path.join(root, "fixture"))}) (literal "/dev/null"))
(deny file-read-data (subpath "/Users") (subpath "/Volumes") (subpath "/Network") (subpath "/private/var/folders") (subpath "/private/var/root") (subpath "/private/tmp") (subpath "/Library/Keychains"))
(allow file-read-data (subpath ${literal(root)}))
(deny mach-lookup (global-name "com.apple.securityd") (global-name "com.apple.securityd.xpc") (global-name "com.apple.cfnetwork.AuthBrokerAgent"))
`;
}

function assertHost() {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw new Error("The worktree desktop runner requires macOS arm64.");
}

function runPath(input) {
  const root = realpathSync(input);
  if (!/^\/private\/tmp\/farfold-worktree\.[A-Za-z0-9]{6,20}$/.test(root))
    throw new Error(
      "Select the private /private/tmp/farfold-worktree.* directory from build.",
    );
  const stat = statSync(root);
  if (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0)
    throw new Error(
      "The candidate directory must be private and owned by this user.",
    );
  return root;
}

function relativeRunFile(root, name) {
  const file = path.join(root, name);
  if (existsSync(file) && realpathSync(file) !== file)
    throw new Error(`Linked candidate file: ${name}`);
  return file;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

function startLog(file) {
  return openSync(
    file,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_NOFOLLOW,
    0o600,
  );
}

function waitFor(child) {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
}

export function worktreeTarget(worktree) {
  const source = path.join(worktree, "src-tauri");
  if (realpathSync(source) !== source)
    throw new Error("Farfold source must be inside the selected worktree.");
  const target = path.join(source, "target");
  mkdirSync(target, { recursive: true });
  if (realpathSync(target) !== target)
    throw new Error("Use the selected worktree’s own Cargo target directory.");
  return target;
}

async function build() {
  const worktree = realpathSync(read("git", ["rev-parse", "--show-toplevel"]));
  const common = read("git", ["rev-parse", "--git-common-dir"], worktree);
  const local = read("git", ["rev-parse", "--git-dir"], worktree);
  if (common === local) throw new Error("Run build in a linked Git worktree.");
  checkBuildFixtures(worktree);
  const target = worktreeTarget(worktree);
  console.error(buildSpaceNotice(freeBytes(target)));
  const { commit, sourceSha256 } = await identifySource(worktree);
  const root = mkdtempSync(scratchPrefix);
  const worktreeId = hash(worktree + "\n").slice(0, 12);
  const title = `Farfold (${worktreeId})`;
  const config = readJson(path.join(worktree, "src-tauri/tauri.conf.json"));
  if (config.identifier !== farfoldIdentifier)
    throw new Error("The candidate must use the canonical Farfold identifier.");
  const window = config.app.windows.find(({ label }) => label === "main");
  if (!window) throw new Error("The candidate lacks the normal main window.");
  window.incognito = true;
  window.title = title;
  config.bundle.active = false;
  const configPath = path.join(root, "tauri.json");
  writeJson(configPath, config);
  const lock = path.join(target, ".farfold-worktree-desktop-build");
  mkdirSync(lock, { mode: 0o700 });
  try {
    process.stderr.write(`Candidate build and build.log in ${root}\n`);
    const stdio = startLog(path.join(root, "build.log"));
    try {
      const { TAURI_CONFIG: _unused, ...buildEnv } = process.env;
      const result = await waitFor(
        spawn(
          "corepack",
          [
            "pnpm",
            "tauri",
            "build",
            "--no-bundle",
            "--ci",
            "--config",
            configPath,
            "--",
            "--locked",
          ],
          {
            cwd: worktree,
            env: { ...buildEnv, CARGO_TARGET_DIR: target },
            stdio: ["ignore", stdio, stdio],
          },
        ),
      );
      if (result.code !== 0)
        throw new Error(`Candidate build failed. See ${root}/build.log.`);
    } finally {
      closeSync(stdio);
    }
    const after = await identifySource(worktree);
    if (after.commit !== commit || after.sourceSha256 !== sourceSha256)
      throw new Error(
        "Worktree app inputs changed during the candidate build.",
      );
    const binary = path.join(root, "farfold");
    copyFileSync(
      path.join(target, "release", "farfold"),
      binary,
      constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
    );
    const binarySha256 = await hashFile(binary);
    for (const name of ["home", "temp", "fixture"])
      mkdirSync(path.join(root, name), { mode: 0o700 });
    writeFileSync(
      path.join(root, "candidate.sb"),
      sandboxProfile(root, binary),
      { flag: "wx", mode: 0o600 },
    );
    writeJson(path.join(root, "candidate.json"), {
      environment: "controlled-macos-tauri-worktree",
      builtAt: new Date().toISOString(),
      kernel: release(),
      architecture: process.arch,
      commit,
      sourceSha256,
      binarySha256,
      identifier: config.identifier,
      title,
      version: config.version,
    });
    process.stdout.write(`${root}\n`);
  } finally {
    rmdirSync(lock);
  }
}

async function start(run) {
  const root = runPath(run);
  const binary = relativeRunFile(root, "farfold");
  const profile = relativeRunFile(root, "candidate.sb");
  const manifest = readJson(relativeRunFile(root, "candidate.json"));
  if (manifest.identifier !== farfoldIdentifier)
    throw new Error("The recorded candidate uses a noncanonical identifier.");
  if (
    (await hashFile(binary)) !== manifest.binarySha256 ||
    readFileSync(profile, "utf8") !== sandboxProfile(root, binary)
  )
    throw new Error(
      "Candidate binary or isolation profile differs from the recorded build.",
    );
  for (const name of ["home", "temp", "fixture"]) {
    if (!lstatSync(relativeRunFile(root, name)).isDirectory())
      throw new Error(`Invalid candidate directory: ${name}`);
  }
  const lock = path.join(root, "running.lock");
  mkdirSync(lock, { mode: 0o700 });
  const runId = randomUUID();
  const launch = { launch: runId, startedAt: new Date().toISOString() };
  let stdio;
  let child;
  try {
    stdio = startLog(path.join(root, `runtime-${runId}.log`));
    child = spawn("/usr/bin/sandbox-exec", ["-f", profile, binary], {
      cwd: path.join(root, "fixture"),
      env: {
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        LANG: "en_US.UTF-8",
        SHELL: "/bin/zsh",
        HOME: path.join(root, "home"),
        CFFIXED_USER_HOME: path.join(root, "home"),
        TMPDIR: path.join(root, "temp"),
      },
      stdio: ["ignore", stdio, stdio],
    });
    const completion = waitFor(child);
    const stop = () => child.kill("SIGTERM");
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    try {
      writeJson(path.join(lock, "process.json"), { pid: child.pid, ...launch });
      process.stdout.write(
        `${JSON.stringify({ pid: child.pid, ...launch })}\n`,
      );
      const result = await completion;
      writeJson(path.join(root, `exit-${runId}.json`), {
        ...launch,
        ...result,
        endedAt: new Date().toISOString(),
      });
      if (result.code !== 0) process.exitCode = 1;
    } finally {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    }
  } finally {
    if (stdio !== undefined) closeSync(stdio);
    // Keep the invocation receipt. Moving it also prevents an older live PID
    // from being addressed by later AX commands.
    const processFile = path.join(lock, "process.json");
    if (existsSync(processFile)) {
      renameSync(processFile, path.join(root, `process-${runId}.json`));
    }
    rmdirSync(lock);
  }
}

export function readRunningProcess(root, owner) {
  const current = readJson(relativeRunFile(root, "running.lock/process.json"));
  if (!Number.isSafeInteger(current.pid) || current.pid < 2)
    throw new Error("Candidate PID is invalid.");
  if (owner && (current.launch !== owner.launch || current.pid !== owner.pid))
    throw new Error("Running candidate does not belong to this launch.");
  return current;
}

function ax(run, command, args, owner) {
  const root = runPath(run);
  const binary = relativeRunFile(root, "farfold");
  const { pid } = readRunningProcess(root, owner);
  const inode = String(statSync(binary).ino);
  const loaded = read("/usr/sbin/lsof", [
    "-w",
    "-nP",
    "-a",
    "-p",
    String(pid),
    "-d",
    "txt",
    "-Ffin",
  ]);
  if (
    !loaded
      .split("\nf")
      .some(
        (record) =>
          record.split("\n").includes(`n${binary}`) &&
          record.split("\n").includes(`i${inode}`),
      )
  )
    throw new Error(
      "Running process does not have the exact recorded candidate executable open.",
    );
  const title = readJson(relativeRunFile(root, "candidate.json")).title;
  let target = args;
  if (command === "capture") {
    if (args.length !== 1 || !/^[a-zA-Z0-9_-]+\.png$/.test(args[0]))
      throw new Error("Supply a PNG filename within the candidate directory.");
    const output = relativeRunFile(root, args[0]);
    if (existsSync(output)) throw new Error("Capture output already exists.");
    target = [output];
  }
  execFileSync(
    "/usr/bin/swift",
    [companion, command, String(pid), title, ...target],
    {
      stdio: ["ignore", "inherit", "inherit"],
      timeout: 15_000,
    },
  );
}

async function main(args) {
  assertHost();
  if (args[0] === "build" && args.length === 1) return await build();
  if (args[0] === "start" && args.length === 2) return await start(args[1]);
  if (args[0] === "ax" && args[2] === "--owned-run" && args.length >= 6)
    return ax(args[1], args[5], args.slice(6), {
      launch: args[3],
      pid: Number(args[4]),
    });
  if (args[0] === "ax" && args.length >= 3)
    return ax(args[1], args[2], args.slice(3));
  if (args[0] === "preflight" && args.length === 1) {
    execFileSync("/usr/bin/swift", [companion, "preflight"], {
      stdio: "inherit",
      timeout: 15_000,
    });
    return;
  }
  throw new Error("Use build, start RUN, ax RUN COMMAND [ARGS], or preflight.");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
