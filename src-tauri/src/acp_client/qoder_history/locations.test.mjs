import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const worker = readFileSync(
  new URL("./locations.mjs", import.meta.url),
  "utf8",
);
const ids = Array.from(
  { length: 129 },
  (_, index) =>
    `00000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`,
);
const directory = "/owned/project";

function stub(t) {
  const dir = mkdtempSync(join(tmpdir(), "farfold-qoder-locations-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sdk = join(dir, "sdk.mjs");
  writeFileSync(
    sdk,
    `
export function getSessionInfo(id, options) {
  const number = Number(id.slice(-12));
  if (options !== undefined) {
    if (options.dir !== ${JSON.stringify(directory)} || options.includeWorktrees !== false)
      throw Error("unexpected explicit lookup options");
    if (number <= 2) return { sessionId: id, cwd: number === 1 ? options.dir : "/other" };
    return;
  }
  if (arguments.length !== 1) throw Error("unexpected default lookup options");
  const present = (cwd) => ({ sessionId: id, cwd, title: "private", text: "private" });
  switch (number) {
    case 1: return present(${JSON.stringify(directory)});
    case 2: return present("/other");
    case 3: return { ...present("/foreign"), sessionId: ${JSON.stringify(ids[128])} };
    case 4: return present("relative/folder");
    case 5: return present("/null\\0byte");
    case 6: return present("/" + "☺".repeat(1366));
    case 7: throw Error("unavailable");
    case 8: return present("");
  }
}
`,
  );
  return (cwd, nativeIds) =>
    spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", worker, "--", sdk],
      {
        encoding: "utf8",
        input: `${JSON.stringify({ cwd, nativeIds })}\n`,
        timeout: 8000,
      },
    );
}

test("default lookup returns only requested sessions with safe directories", (t) => {
  const run = stub(t);
  const result = run(null, ids.slice(0, 128));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    locations: [
      { sessionId: ids[0], cwd: directory },
      { sessionId: ids[1], cwd: "/other" },
    ],
  });

  const oversized = run(null, ids);
  assert.equal(oversized.status, 1);
  assert.equal(oversized.stdout, "");
});

test("explicit lookup preserves selection scope, output shape and page cap", (t) => {
  const run = stub(t);
  const result = run(directory, ids.slice(0, 32));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    cwd: directory,
    nativeIds: [ids[0]],
  });

  const oversized = run(directory, ids.slice(0, 33));
  assert.equal(oversized.status, 1);
  assert.equal(oversized.stdout, "");
});
