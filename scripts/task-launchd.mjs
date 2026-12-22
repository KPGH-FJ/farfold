import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { platform, userInfo } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

const label = "ai.farfold.task-host";
class LaunchError extends Error {}
function requireFact(ok, code = "launch-unsafe") {
  if (!ok) throw new LaunchError(code);
}
function run(program, args) {
  return spawnSync(program, args, {
    stdio: "pipe",
    encoding: "utf8",
    timeout: 5000,
    maxBuffer: 256 * 1024,
  });
}
function safePaths(paths) {
  const r = run("/bin/ls", ["-lde", ...paths]);
  requireFact(
    r.status === 0 && !r.stderr && !/^\s*\d+: .*\ballow\b/m.test(r.stdout),
  );
}
function owned(
  path,
  { directory = false, privateFile = false, executable = false } = {},
) {
  const s = lstatSync(path);
  requireFact(
    (s.uid === process.getuid() || (executable && s.uid === 0)) &&
      (directory ? s.isDirectory() : s.isFile() && s.nlink === 1) &&
      !(s.mode & (privateFile ? 0o077 : 0o022)) &&
      (!executable || s.mode & 0o111) &&
      realpathSync(path) === path,
  );
  return s;
}
function xml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function definition({
  node,
  entry,
  config,
  cwd,
  version,
  interval,
  until,
  fingerprint,
}) {
  for (const p of [node, entry, config, cwd]) {
    requireFact(
      typeof p === "string" &&
        isAbsolute(p) &&
        resolve(p) === p &&
        !/[\x00-\x1f\x7f]/.test(p),
      "launch-path",
    );
  }
  requireFact(
    entry === join(cwd, "scripts/task-host.mjs") &&
      typeof version === "string" &&
      /^[0-9a-f]{40}$/.test(version) &&
      typeof fingerprint === "string" &&
      /^[0-9a-f]{64}$/.test(fingerprint) &&
      Number.isInteger(interval) &&
      interval >= 60 &&
      interval <= 86400 &&
      typeof until === "string" &&
      Number.isFinite(Date.parse(until)) &&
      new Date(until).toISOString() === until,
    "launch-config",
  );
  // Program is execv's absolute executable. Use argv[0] for the reviewed
  // deployment identity so a changed plist cannot stand in for a loaded job.
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        node,
        entry,
        config,
        cwd,
        version,
        interval,
        until,
        fingerprint,
      ]),
    )
    .digest("hex");
  const args = [
    label + "@" + version + "-" + digest,
    entry,
    "tick",
    "--config",
    config,
  ];
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>Program</key><string>${xml(node)}</string>
<key>ProgramArguments</key><array>
${args.map((a) => "<string>" + xml(a) + "</string>").join("\n")}
</array>
<key>WorkingDirectory</key><string>${xml(cwd)}</string>
<key>RunAtLoad</key><true/>
<key>StartInterval</key><integer>${interval}</integer>
<key>Umask</key><integer>63</integer>
<key>ProcessType</key><string>Background</string>
</dict></plist>
`;
  return { args, plist };
}

function service(target, path, options, args) {
  const r = run("/bin/launchctl", ["print", target]);
  if (
    r.status === 113 &&
    r.stderr.includes('Could not find service "' + label + '"')
  )
    return null;
  requireFact(r.status === 0 && !r.stderr, "launch-unknown");
  // launchctl's diagnostic format is not stable. A changed or incomplete
  // report must never authorize bootstrap or removal of a different service.
  const lines = r.stdout.split("\n");
  const field = (name) => {
    const prefix = "\t" + name + " = ";
    const found = lines.filter((l) => l.startsWith(prefix));
    return found.length === 1 ? found[0].slice(prefix.length) : undefined;
  };
  const start = lines.indexOf("\targuments = {");
  const id = lines[start + 1]?.match(
    /^\t\tai\.farfold\.task-host@([a-f0-9]{40})-[a-f0-9]{64}$/,
  );
  const flags = field("properties")?.split(" | ") ?? [];
  const matched =
    lines[0] === target + " = {" &&
    field("type") === "LaunchAgent" &&
    field("path") === path &&
    field("program") === options.node &&
    field("working directory") === options.cwd &&
    field("run interval") === options.interval + " seconds" &&
    flags.includes("runatload") &&
    !flags.includes("keepalive") &&
    start > 0 &&
    field("arguments") === "{" &&
    args.every((a, i) => lines[start + 1 + i] === "\t\t" + a) &&
    lines[start + args.length + 1] === "\t}";
  const running =
    !["not running", "waiting"].includes(field("state")) ||
    field("active count") !== "0" ||
    lines.some((l) => l.startsWith("\tpid = "));
  return { matched, running, version: start > 0 && id ? id[1] : null };
}

function manage(action, options) {
  requireFact(
    platform() === "darwin" && process.getuid?.() > 0,
    "launch-requires-macos-user",
  );
  const { uid, homedir } = userInfo();
  requireFact(uid === process.getuid() && uid === process.geteuid());
  const library = join(homedir, "Library");
  const dir = join(library, "LaunchAgents");
  const path = join(dir, label + ".plist");
  const domain = "gui/" + uid;
  const target = domain + "/" + label;
  const { args, plist } = definition(options);
  owned(library, { directory: true });
  if (action === "install") {
    requireFact(Date.parse(options.until) > Date.now(), "launch-expired");
    requireFact(options.node === process.execPath, "launch-node");
    owned(options.node, { executable: true });
    owned(options.cwd, { directory: true });
    owned(options.entry);
    const grant = owned(options.config, { privateFile: true });
    requireFact(
      grant.size <= 65536 &&
        createHash("sha256")
          .update(readFileSync(options.config))
          .digest("hex") === options.fingerprint,
      "launch-grant-changed",
    );
    safePaths([
      options.node,
      options.cwd,
      options.entry,
      options.config,
      library,
    ]);
    if (!lstatSync(dir, { throwIfNoEntry: false }))
      mkdirSync(dir, { mode: 0o700 });
  }
  const directory = lstatSync(dir, { throwIfNoEntry: false });
  if (directory) {
    owned(dir, { directory: true });
    safePaths([library, dir]);
  }
  function inspect() {
    const file = lstatSync(path, { throwIfNoEntry: false });
    let same = false;
    if (file) {
      owned(path, { privateFile: true });
      safePaths([path]);
      same =
        file.size === Buffer.byteLength(plist) &&
        readFileSync(path, "utf8") === plist;
    }
    const host = service(target, path, options, args);
    const result = {
      label,
      installed: !!file,
      loaded: !!host,
      matched: same && !!host?.matched,
      running: host?.running ?? false,
      version: host?.version ?? null,
      issue:
        file && !same
          ? "launch-plist-conflict"
          : host && (!same || !host.matched)
            ? "launch-loaded-conflict"
            : host
              ? null
              : file
                ? "launch-not-loaded"
                : "launch-not-installed",
    };
    return { file, result };
  }
  if (action === "status") return inspect().result;
  requireFact(action === "install" || action === "remove", "launch-action");
  if (!directory) {
    const { result } = inspect();
    requireFact(!result.loaded, "launch-loaded-conflict");
    return result;
  }
  // Serialize mutations without a queue lock. Never reclaim a stale guard.
  const lock = join(dir, "." + label + ".busy");
  requireFact(!lstatSync(lock, { throwIfNoEntry: false }), "launch-busy");
  mkdirSync(lock, { mode: 0o700 });
  try {
    const { file, result } = inspect();
    requireFact(
      result.matched ||
        (!result.loaded &&
          ["launch-not-installed", "launch-not-loaded"].includes(result.issue)),
      result.issue,
    );
    const verifyFile = (before, after) => {
      requireFact(
        before && after && before.dev === after.dev && before.ino === after.ino,
        "launch-plist-changed",
      );
    };
    if (action === "install") {
      if (result.matched) return result;
      if (!file) {
        const temp = join(lock, "new");
        writeFileSync(temp, plist, { flag: "wx", mode: 0o600, flush: true });
        try {
          linkSync(temp, path);
        } finally {
          unlinkSync(temp);
        }
      }
      const next = inspect();
      requireFact(next.result.issue === "launch-not-loaded", "launch-changed");
      const fresh = Date.parse(options.until) > Date.now();
      const load = fresh
        ? run("/bin/launchctl", ["bootstrap", domain, path])
        : null;
      const after = inspect();
      if (!file && after.result.issue === "launch-not-loaded") {
        verifyFile(next.file, after.file);
        unlinkSync(path);
      }
      requireFact(fresh, "launch-expired");
      requireFact(
        load.status === 0 && after.result.matched,
        "launch-bootstrap-unconfirmed",
      );
      return after.result;
    }
    if (!file) return result;
    // The caller first persists pause and checks outstanding executor claims.
    // A running launchd job is retained for a later explicit handoff.
    requireFact(!result.running, "launch-running");
    if (result.loaded) {
      const remove = run("/bin/launchctl", ["bootout", target]);
      requireFact(remove.status === 0, "launch-bootout-unconfirmed");
    }
    const next = inspect();
    verifyFile(file, next.file);
    requireFact(
      next.result.issue === "launch-not-loaded",
      "launch-bootout-unconfirmed",
    );
    unlinkSync(path);
    const after = inspect().result;
    requireFact(!after.loaded && !after.installed, "launch-residual");
    return after;
  } finally {
    rmdirSync(lock);
  }
}

export function launchAgent(action, options) {
  try {
    return manage(action, options);
  } catch (error) {
    const issue =
      error instanceof LaunchError ? error.message : "launch-unsafe";
    if (action !== "status") throw new LaunchError(issue);
    return {
      label,
      loaded: null,
      installed: null,
      matched: false,
      running: null,
      version: null,
      issue,
    };
  }
}
