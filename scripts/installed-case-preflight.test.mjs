import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  parseTaskReference,
  taskReferencePath,
} from "./agent-task-reference.mjs";
import {
  privateReceiptOptions,
  receiptRoot,
} from "./receipt-directory.fixture.mjs";

const roots = [];
const run = "output/private/run/";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true });
});

// The child runs the unmodified recorder and observer. Supply only the observer's
// host, clock, desktop query and drive mapping. Actual bytes, hashes, process
// comparisons, private output and receipt validation all run in the fixture.
const host = String.raw`
import * as fs from "node:fs";
import path from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
const { started, now, files, desktop } = JSON.parse(fs.readFileSync("host.json"));
const observer = new URL("observe-installed-app.mjs", pathToFileURL(process.argv[1])).href;
export const hostProcess = { argv: process.argv, platform: "win32", arch: "x64", env: { SystemRoot: "C:\\Synthetic" } };
export class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
}
export default path.win32;
export const spawnSync = () => ({ status: 0, stdout: JSON.stringify({
  ...desktop, apps: [{ ...desktop.apps[0], started }],
}) });
export function execFileSync() { throw Error("Unexpected program"); }
export function readdirSync() { throw Error("Unexpected directory"); }
function local(file) {
  if (!Object.hasOwn(files, file)) throw Error("Unexpected file");
  return path.resolve(files[file]);
}
export const createReadStream = (file) => fs.createReadStream(local(file));
export const statSync = (file) => fs.statSync(local(file));
export const realpathSync = (file) => fs.realpathSync(local(file)) === local(file) ? file : null;
registerHooks({
  resolve(id, context, next) {
    if (context.parentURL === observer && ["node:child_process", "node:fs", "node:path"].includes(id))
      return { shortCircuit: true, url: import.meta.url };
    return next(id, context);
  },
  load(url, context, next) {
    const result = next(url, context);
    if (url === observer)
      result.source = 'import {hostProcess as process, Clock as Date} from ' + JSON.stringify(import.meta.url) + ';\n' + result.source;
    return result;
  },
});
`;

function fixture() {
  const cwd = receiptRoot(roots, { privateRun: true });
  const local = (name) => path.join(cwd, name);
  const write = (name, data) =>
    writeFileSync(
      local(name),
      typeof data === "string" ? data : JSON.stringify(data),
      { mode: 0o600 },
    );
  const read = (name) => JSON.parse(readFileSync(local(run + name)));
  const installerPath = "C:\\Synthetic\\setup.exe";
  const install = "C:\\Synthetic\\Farfold";
  const binary = "farfold.exe";
  const installedPath = path.win32.join(install, binary);
  const files = {
    [installerPath]: "setup",
    [installedPath]: "image",
    [path.win32.join(install, "release-manifest.json")]: "manifest",
  };
  const version = "0.1.7";
  const desktop = {
    desktop: true,
    apps: [{ path: installedPath, pid: 30 }],
    binary,
    version,
    install: '"' + install + '"',
  };
  write("setup", "sample installer");
  write("image", "sample program");
  write("manifest", { version });
  write("fixture.mjs", host);
  mkdirSync(local("docs/specs"), { recursive: true });
  write("PRODUCT.md", "Fixture contract");
  write("docs/specs/sample.md", "# Fixture\n## AC-FIX-01\n原要求编号：`P01`。");
  copyFileSync(taskReferencePath, local(taskReferencePath));
  const { tasks } = parseTaskReference(readFileSync(taskReferencePath, "utf8"));
  const observations = { "sample-visible": true };
  write("spec.json", {
    caseId: "sample-case",
    agentId: "sample-agent",
    observedAgentVersion: "synthetic",
    productCommit: "a".repeat(40),
    bundleVersion: version,
    installerPath,
    installerSha256: digest("sample installer"),
    binarySha256: digest("sample program"),
    conditions: [
      { id: "P01", excerpt: tasks.get("P01").completion.slice(0, 8) },
    ],
    observations,
  });
  function invoke(...args) {
    const { status, stdout, stderr } = spawnSync(process.execPath, args, {
      cwd,
      encoding: "utf8",
    });
    expect(stdout + stderr).not.toContain(cwd);
    if (status === 1) expect(stderr).toContain("Cannot record evidence.");
    expect(stdout + stderr).not.toContain("Synthetic");
    return status;
  }
  function record(mode, name, day = 25, startedOn = day) {
    const at = (second, date = day) => "2026-10-" + date + "T00:00:0" + second;
    write("host.json", {
      files,
      desktop,
      started: at(0, startedOn) + ".0001234Z",
      now: at(mode === "begin" ? 1 : 4) + ".000Z",
    });
    write("ui.json", {
      startedAt: at(2) + ".000Z",
      finishedAt: at(3) + ".000Z",
      observations,
    });
    return invoke(
      "--import",
      "./fixture.mjs",
      path.resolve("scripts/record-installed-case.mjs"),
      mode,
      run + name,
      mode === "begin" ? "spec.json" : "ui.json",
    );
  }
  return {
    record,
    read,
    write,
    removeSetup: () => rmSync(local("setup")),
    sealed: (name) => existsSync(local(run + name + "/receipt.json")),
    validate: (name) =>
      invoke(
        path.resolve("scripts/acceptance-receipts.mjs"),
        "validate",
        run + name + "/receipt.json",
      ),
  };
}

describe("Windows installed case rehearsal with synthetic files", () => {
  it(
    "can review a finished case after cleanup but cannot open a new case without the package",
    privateReceiptOptions,
    () => {
      const f = fixture();
      expect(f.record("begin", "first")).toBe(0);
      expect(f.record("finish", "first")).toBe(0);
      f.removeSetup();
      expect(f.validate("first")).toBe(0);
      expect(f.record("begin", "next", 26)).toBe(1);
      expect(f.sealed("next")).toBe(false);
    },
  );
  it.each(["removed", "setup", "image", "manifest"])(
    "refuses to seal when the installation changes between observations (%s)",
    privateReceiptOptions,
    (change) => {
      const f = fixture();
      expect(f.record("begin", "first")).toBe(0);
      if (change === "removed") f.removeSetup();
      else
        f.write(
          change,
          change === "manifest" ? { version: "0.1.8" } : "replacement",
        );
      expect(f.record("finish", "first")).toBe(1);
      expect(f.read("first/before.json").installerSha256).toBe(
        digest("sample installer"),
      );
      expect(f.sealed("first")).toBe(false);
    },
  );
  it(
    "does not mistake a date change alone for a restart",
    privateReceiptOptions,
    () => {
      const f = fixture();
      expect(f.record("begin", "first")).toBe(0);
      expect(f.record("finish", "first", 26, 25)).toBe(0);
      expect(f.validate("first")).toBe(0);
    },
  );
  it(
    "requires a separate case after a next-day restart even with the same PID",
    privateReceiptOptions,
    () => {
      const f = fixture();
      expect(f.record("begin", "first")).toBe(0);
      expect(f.record("finish", "first", 26)).toBe(1);
      expect(f.sealed("first")).toBe(false);
      expect(f.read("first/before.json").running).toEqual({
        pid: 30,
        started: "2026-10-25T00:00:00.000Z",
      });
      expect(f.read("first/after.json").running).toEqual({
        pid: 30,
        started: "2026-10-26T00:00:00.000Z",
      });
      expect(f.record("begin", "restart", 26)).toBe(0);
      expect(f.record("finish", "restart", 26)).toBe(0);
      f.removeSetup();
      expect(f.validate("restart")).toBe(0);
      expect(f.sealed("first")).toBe(false);
    },
  );
});
