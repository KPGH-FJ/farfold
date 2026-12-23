import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { launchAgent } from "./task-launchd.mjs";

vi.mock("node:child_process", async (load) => ({
  ...(await load()),
  spawnSync: vi.fn(),
}));
vi.mock("node:os", async (load) => ({
  ...(await load()),
  userInfo: vi.fn(),
  platform: () => "darwin",
}));

// All launchctl interaction and the login identity are replaced, including on
// a Mac. The real plist parser and Node run only against a synthetic sample.
const test = it.runIf(process.platform !== "win32" && !!process.getuid?.());
const label = "ai.farfold.task-host";
const domain = "gui/" + process.getuid?.();
const target = domain + "/" + label;
const ok = { status: 0, stdout: "", stderr: "" };
const absent = {
  status: 113,
  stdout: "",
  stderr: 'Could not find service "' + label + '"',
};
let root, options, file, loaded, actions, fail;

function launchOutput() {
  const text = readFileSync(file, "utf8");
  const marker = text.match(/<array>\n<string>([^<]+)<\/string>/)[1];
  const { node, entry, config, cwd, interval } = options;
  return [
    target + " = {",
    "\tactive count = 0",
    "\tpath = " + file,
    "\ttype = LaunchAgent",
    "\tstate = not running",
    "\tprogram = " + node,
    "\targuments = {",
    ...[marker, entry, "tick", "--config", config].map((v) => "\t\t" + v),
    "\t}",
    "\tworking directory = " + cwd,
    "\trun interval = " + interval + " seconds",
    "\tproperties = runatload | other",
    "}",
  ].join("\n");
}

beforeEach(() => {
  root = mkdtempSync(join(realpathSync(tmpdir()), "launch-fixture-"));
  mkdirSync(join(root, "Library"), { mode: 0o700 });
  file = join(root, "Library", "LaunchAgents", label + ".plist");
  const cwd = join(root, "部署 & <release>");
  const entry = join(cwd, "scripts", "task-host.mjs");
  const config = join(root, "config.json");
  mkdirSync(dirname(entry), { recursive: true, mode: 0o700 });
  writeFileSync(
    entry,
    "process.stdout.write(JSON.stringify({args:process.argv, cwd:process.cwd(), marker:process.argv0}));",
    { mode: 0o600 },
  );
  writeFileSync(config, '{"ignored":"do-not-copy"}', { mode: 0o600 });
  options = {
    cwd,
    node: process.execPath,
    entry,
    config,
    fingerprint: createHash("sha256")
      .update(readFileSync(config))
      .digest("hex"),
    interval: 600,
    version: "a".repeat(40),
    until: new Date(Date.now() + 60000).toISOString(),
  };
  vi.mocked(userInfo).mockReturnValue({ uid: process.getuid(), homedir: root });
  loaded = null;
  fail = null;
  actions = [];
  vi.mocked(spawnSync).mockImplementation((exe, [verb, ...args]) => {
    if (exe === "/bin/ls" && verb === "-lde") return ok;
    expect(exe).toBe("/bin/launchctl");
    if (verb === fail) return { status: 1, stderr: "do-not-copy" };
    if (verb === "print") {
      expect(args).toEqual([target]);
      return loaded ? { ...ok, stdout: loaded } : absent;
    }
    actions.push(verb);
    if (verb === "bootstrap") {
      expect(args).toEqual([domain, file]);
      loaded = launchOutput();
    } else {
      expect([verb, ...args]).toEqual(["bootout", target]);
      loaded = null;
    }
    return ok;
  });
});
afterEach(() => {
  vi.resetAllMocks();
  if (root) rmSync(root, { recursive: true, force: true });
});

test("distinguishes installed from loaded and checks the exact launch arguments", () => {
  expect(launchAgent("status", options)).toMatchObject({
    installed: false,
    loaded: false,
    matched: false,
  });
  expect(existsSync(dirname(file))).toBe(false);
  const result = launchAgent("install", options);
  expect(result).toMatchObject({
    installed: true,
    loaded: true,
    matched: true,
    running: false,
    version: options.version,
    issue: null,
  });
  expect(lstatSync(file).mode & 0o777).toBe(0o600);
  const xml = readFileSync(file, "utf8");
  expect(xml).toContain("部署 &amp; &lt;release&gt;");
  expect(xml).not.toMatch(/KeepAlive|EnvironmentVariables|do-not-copy/);
  expect(xml).toContain("<key>RunAtLoad</key><true/>");
  expect(xml).toContain("<key>StartInterval</key><integer>600</integer>");
  if (process.platform === "darwin") {
    const parsed = JSON.parse(
      execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], {
        encoding: "utf8",
      }),
    );
    expect(parsed).toMatchObject({
      Program: process.execPath,
      Label: label,
      WorkingDirectory: options.cwd,
      ProgramArguments: [
        expect.stringContaining(options.version),
        options.entry,
        "tick",
        "--config",
        options.config,
      ],
      Umask: 63,
      StartInterval: 600,
      RunAtLoad: true,
    });
    const [argv0, ...args] = parsed.ProgramArguments;
    expect(
      JSON.parse(
        execFileSync(parsed.Program, args, {
          cwd: parsed.WorkingDirectory,
          argv0,
          encoding: "utf8",
        }),
      ),
    ).toEqual({
      args: [
        process.execPath,
        options.entry,
        "tick",
        "--config",
        options.config,
      ],
      cwd: options.cwd,
      marker: argv0,
    });
  }
  expect(launchAgent("install", options)).toEqual(result);
  expect(actions).toEqual(["bootstrap"]);
  loaded = null;
  expect(launchAgent("status", options)).toMatchObject({
    installed: true,
    loaded: false,
    matched: false,
    version: null,
    issue: "launch-not-loaded",
  });
  expect(launchAgent("install", options)).toEqual(result);
  expect(launchAgent("remove", options)).toMatchObject({
    loaded: false,
    installed: false,
  });
  expect(launchAgent("remove", options)).toMatchObject({
    loaded: false,
    installed: false,
  });
  expect(actions).toEqual(["bootstrap", "bootstrap", "bootout"]);
  expect(readFileSync(options.config, "utf8")).toContain("do-not-copy");
});

test("does not replace or unload a different job or substitute the on-disk revision for the loaded one", () => {
  launchAgent("install", options);
  const original = loaded;
  const old = "b".repeat(40);
  loaded = original.replace(options.version, old);
  expect(launchAgent("status", options)).toMatchObject({
    loaded: true,
    matched: false,
    version: old,
  });
  for (const modified of [
    loaded,
    original.replace("600 seconds", "60 seconds"),
    original.replace("tick", "other"),
    original.replace("runatload", "keepalive"),
  ]) {
    loaded = modified;
    expect(() => launchAgent("install", options)).toThrow(
      "launch-loaded-conflict",
    );
    expect(() => launchAgent("remove", options)).toThrow(
      "launch-loaded-conflict",
    );
  }
  loaded = original;
  expect(() => launchAgent("remove", { ...options, version: old })).toThrow(
    "launch-plist-conflict",
  );
  writeFileSync(file, "unrelated");
  expect(() => launchAgent("install", options)).toThrow(
    "launch-plist-conflict",
  );
  expect(() => launchAgent("remove", options)).toThrow("launch-plist-conflict");
  expect(readFileSync(file, "utf8")).toBe("unrelated");
  expect(actions).toEqual(["bootstrap"]);
});

test("retains running or uncertain work and unloads only the idle original", () => {
  launchAgent("install", options);
  const original = loaded;
  for (const change of [
    "state = running",
    "state = launching",
    "state = waiting\n\tpid = 12",
  ]) {
    loaded = original.replace("state = not running", change);
    expect(() => launchAgent("remove", options)).toThrow("launch-running");
  }
  loaded = original;
  fail = "print";
  expect(launchAgent("status", options)).toMatchObject({
    issue: "launch-unknown",
    loaded: null,
  });
  expect(() => launchAgent("remove", options)).toThrow("launch-unknown");
  fail = "bootout";
  expect(() => launchAgent("remove", options)).toThrow(
    "launch-bootout-unconfirmed",
  );
  expect(existsSync(file)).toBe(true);
  expect(actions).toEqual(["bootstrap"]);
  fail = null;
  expect(launchAgent("remove", options)).toMatchObject({
    loaded: false,
    installed: false,
  });
});

test("refuses a stale lock, another owner's plist and an expired first load", () => {
  expect(() =>
    launchAgent("install", { ...options, until: new Date(1).toISOString() }),
  ).toThrow("launch-expired");
  expect(() => launchAgent("install", { ...options, interval: 1 })).toThrow(
    "launch-config",
  );
  expect(() =>
    launchAgent("install", { ...options, entry: "./other" }),
  ).toThrow("launch-path");
  chmodSync(options.config, 0o644);
  expect(() => launchAgent("install", options)).toThrow("launch-unsafe");
  chmodSync(options.config, 0o600);
  mkdirSync(dirname(file), { mode: 0o700 });
  symlinkSync(options.config, file);
  expect(() => launchAgent("install", options)).toThrow("launch-unsafe");
  rmSync(file);
  mkdirSync(join(dirname(file), "." + label + ".busy"));
  expect(() => launchAgent("install", options)).toThrow("launch-busy");
  expect(actions).toHaveLength(0);
  expect(existsSync(file)).toBe(false);
});

test("a definitive bootstrap failure removes only its own newly created plist", () => {
  fail = "bootstrap";
  expect(() => launchAgent("install", options)).toThrow(
    "launch-bootstrap-unconfirmed",
  );
  expect(existsSync(file)).toBe(false);
  fail = null;
  launchAgent("install", options);
  loaded = null;
  fail = "bootstrap";
  expect(() => launchAgent("install", options)).toThrow(
    "launch-bootstrap-unconfirmed",
  );
  expect(existsSync(file)).toBe(true);
});

test("binds the exact private grant and the verified Node path to this installation", () => {
  expect(() =>
    launchAgent("install", { ...options, node: join(root, "other") }),
  ).toThrow("launch-node");
  launchAgent("install", options);
  writeFileSync(options.config, '{"ignored":"changed"}');
  expect(() => launchAgent("install", options)).toThrow("launch-grant-changed");
  const changed = {
    ...options,
    fingerprint: createHash("sha256")
      .update(readFileSync(options.config))
      .digest("hex"),
  };
  expect(launchAgent("status", changed)).toMatchObject({
    loaded: true,
    version: options.version,
    matched: false,
    issue: "launch-plist-conflict",
  });
  expect(() => launchAgent("remove", changed)).toThrow("launch-plist-conflict");
  expect(actions).toEqual(["bootstrap"]);
});
