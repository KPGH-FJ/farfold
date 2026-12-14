import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmod,
  copyFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  parseTaskReference,
  taskReferencePath,
} from "./agent-task-reference.mjs";

const temp = [];
const run = "output/private/task-1/run-1";
const marker = "synthetic-do-not-echo";
const installed = path.resolve("scripts/record-installed-case.mjs");
const receipts = path.resolve("scripts/acceptance-receipts.mjs");
const at = (second) => "2026-10-25T00:00:0" + second + ".000Z";

afterEach(async () => {
  await Promise.all(temp.splice(0).map((dir) => rm(dir, { recursive: true })));
});

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "farfold-observation-"));
  temp.push(root);
  const local = (file) => path.join(root, file);
  const write = (file, data) =>
    writeFile(local(file), JSON.stringify(data), { mode: 0o600 });
  const read = async (file) => JSON.parse(await readFile(local(file), "utf8"));
  await mkdir(local("docs/specs"), { recursive: true });
  await writeFile(local("PRODUCT.md"), "Fixture contract");
  await writeFile(
    local("docs/specs/sample.md"),
    "# Fixture\nShared rule\n## AC-FIX-01\n原要求编号：`P01`。",
  );
  await copyFile(taskReferencePath, local(taskReferencePath));
  const { tasks } = parseTaskReference(
    await readFile(taskReferencePath, "utf8"),
  );
  const binarySha256 = "b".repeat(64);
  await write("spec.json", {
    agentId: "sample-agent",
    caseId: "sample-case",
    binarySha256,
    productCommit: marker,
    observedAgentVersion: "1.0",
    conditions: [
      { id: "P01", excerpt: tasks.get("P01").completion.slice(0, 8) },
    ],
    observations: { "visible-text": true },
  });
  await write("ui.json", {
    startedAt: at(2),
    finishedAt: at(3),
    observations: { "visible-text": true },
  });
  const app = {
    bundleId: "ai.farfold.desktop",
    version: "0.1.7",
    binarySha256,
    installedPath: marker,
  };
  const snapshot = { platform: "darwin-arm64", kernel: "synthetic", app };
  // Replace the observer in this child only. No access to the installed app.
  await writeFile(
    local("fixture.mjs"),
    [
      'import { registerHooks } from "node:module";',
      "registerHooks({ resolve(specifier, context, next) {",
      'if (specifier !== "./observe-installed-app.mjs") return next(specifier, context);',
      "const json = JSON.stringify({..." +
        JSON.stringify(snapshot) +
        ',observedAt:process.argv[2] === "begin" ? "' +
        at(1) +
        '" : "' +
        at(4) +
        '"});',
      'return {shortCircuit:true,url:"data:text/javascript," + encodeURIComponent("export const observeInstalledApp = async () => ("+json+")")};',
      "}});",
    ].join("\n"),
  );
  function invoke(...args) {
    const { status, stdout, stderr } = spawnSync(process.execPath, args, {
      cwd: root,
      encoding: "utf8",
    });
    expect(stdout + stderr).not.toContain(marker);
    expect(stdout + stderr).not.toContain(root);
    return { status, stdout, stderr };
  }
  const record = (mode, dir = run) =>
    invoke(
      "--import",
      "./fixture.mjs",
      installed,
      mode,
      dir,
      mode === "begin" ? "spec.json" : "ui.json",
    );
  const validate = (dir = run) =>
    invoke(receipts, "validate", dir + "/receipt.json");
  return {
    local,
    write,
    read,
    record,
    validate,
    basis: (...ids) => invoke(installed, "basis", ...ids),
  };
}

describe.skipIf(!process.getuid)("private installed receipt", () => {
  it.each(["PRODUCT.md", "docs/specs/sample.md", taskReferencePath])(
    "retains both observations without sealing if %s changes the case",
    async (file) => {
      const { local, read, record } = await fixture();
      expect(record("begin").status).toBe(0);
      const text = await readFile(local(file), "utf8");
      await writeFile(
        local(file),
        file === taskReferencePath
          ? text.replace(/^(\| P01 .*)$/m, (row) => {
              const cells = row.split("|");
              cells[4] += " revised";
              return cells.join("|");
            })
          : text + "\nChanged rule",
      );
      expect(record("finish").status).toBe(1);
      for (const name of ["before", "ui-observation", "after"]) {
        expect(await read(run + "/" + name + ".json")).toBeDefined();
      }
      for (const name of ["actuals", "receipt"]) {
        await expect(
          lstat(local(run + "/" + name + ".json")),
        ).rejects.toMatchObject({ code: "ENOENT" });
      }
    },
  );
  it.each([
    ["P01", "K"],
    ["NEW-24", "B"],
    ["NEW-24", "C"],
  ])(
    "retains observations for %s when work package %s changes",
    async (id, pkg) => {
      const { local, read, write, record } = await fixture();
      const text = await readFile(local(taskReferencePath), "utf8");
      const { tasks } = parseTaskReference(text);
      const spec = await read("spec.json");
      spec.conditions = [{ id, excerpt: tasks.get(id).completion.slice(0, 8) }];
      await write("spec.json", spec);
      expect(record("begin").status).toBe(0);
      const updated = text.replace(
        new RegExp("^(\\| " + pkg + " .*)\\|$", "m"),
        "$1 revised |",
      );
      expect(updated).not.toBe(text);
      await writeFile(local(taskReferencePath), updated);
      expect(record("finish").status).toBe(1);
      for (const name of ["before", "ui-observation", "after"]) {
        expect(await read(run + "/" + name + ".json")).toBeDefined();
      }
      for (const name of ["actuals", "receipt"]) {
        await expect(
          lstat(local(run + "/" + name + ".json")),
        ).rejects.toMatchObject({ code: "ENOENT" });
      }
    },
  );
  it("recomputes the current dependency without an installation or private observation", async () => {
    const { local, read, record, basis } = await fixture();
    expect(record("begin").status).toBe(0);
    const dependency = (await read(run + "/manifest.json")).dependencies.find(
      ({ id }) => id === "acceptance-basis",
    );
    const current = basis("P01");
    expect(current.status).toBe(0);
    expect(JSON.parse(current.stdout)).toEqual(dependency);
    await writeFile(local("PRODUCT.md"), "New contract");
    expect(JSON.parse(basis("P01").stdout).fingerprint).not.toEqual(
      dependency.fingerprint,
    );
    expect(basis().status).toBe(1);
    expect(basis("UNKNOWN").status).toBe(1);
  });
  it("allows updating progress without changing acceptance conditions", async () => {
    const { local, record, validate } = await fixture();
    expect(record("begin").status).toBe(0);
    const text = await readFile(local(taskReferencePath), "utf8");
    const updated = text.replace(/^(\| P01 [^|]*\|[^|]*\|)/m, "$1 Follow-up ");
    expect(updated).not.toBe(text);
    await writeFile(local(taskReferencePath), updated);
    expect(record("finish").status).toBe(0);
    expect(validate().status).toBe(0);
  });
  it("preserves byte checks and rejects link aliases, missing data, broader access or a public label", async () => {
    const { local, write, read, record, validate } = await fixture();
    const prepared = record("begin");
    expect(prepared.status).toBe(0);
    expect(JSON.parse(prepared.stdout)).toEqual({ preparedAt: at(1) });
    expect(record("begin").status).toBe(1);
    for (const dir of ["output/private", "output/private/task-1", run])
      expect((await lstat(local(dir))).mode & 0o777).toBe(0o700);
    expect(record("finish").status).toBe(0);
    const target = run + "/receipt.json";
    expect((await lstat(local(target))).mode & 0o777).toBe(0o600);
    expect(validate().status).toBe(0);
    const receipt = await read(target);
    const ref = receipt.attempts[0].evidence[0];
    expect(ref.visibility).toBe("private");
    const file = local(ref.path);
    await chmod(file, 0o644);
    expect(validate().status).not.toBe(0);
    await chmod(file, 0o600);
    await link(file, local("alias"));
    expect(validate().status).not.toBe(0);
    await rm(local("alias"));
    await rename(file, local("outside"));
    expect(validate().status).not.toBe(0);
    await symlink(local("outside"), file);
    expect(validate().status).not.toBe(0);
    await rm(file);
    await write(ref.path, { changed: marker });
    expect(JSON.parse(validate().stdout).errors).toContainEqual(
      expect.objectContaining({ code: "evidence-digest-mismatch" }),
    );
    await rename(local("outside"), file);
    expect(validate().status).toBe(0);
    ref.visibility = "public";
    ref.privacyReviewed = true;
    await write(target, receipt);
    expect(validate().status).not.toBe(0);
    await symlink(local(run), local("link"));
    expect(validate("link").status).toBe(2);
  });
  it("rejects other roots and pre-existing shared or linked parents before observing", async () => {
    const { local, record } = await fixture();
    for (const dir of [
      "output/run",
      "output/PRIVATE/run",
      "output/private/../run",
      "output/private/run/./child",
    ])
      expect(record("begin", dir).status).toBe(1);
    await mkdir(local("output/private"), { recursive: true, mode: 0o700 });
    await chmod(local("output/private"), 0o755);
    expect(record("begin").status).toBe(1);
    await chmod(local("output/private"), 0o700);
    await symlink(local("docs"), local("output/private/task-1"));
    expect(record("begin").status).toBe(1);
    await expect(lstat(local("docs/run-1"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
  it("keeps untrusted assertion details out of error output", async () => {
    const { write, record } = await fixture();
    expect(record("begin").status).toBe(0);
    await write("ui.json", { [marker]: true });
    const result = record("finish");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Cannot record evidence");
  });
});
