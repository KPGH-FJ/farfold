import assert from "node:assert/strict";
import { lstat, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { checkPrivatePath } from "./private-evidence.mjs";

// Node 22 reports this one warning synchronously on first require. The host
// uses stderr for a single JSON error. Don't suppress any other diagnostics
// or change process flags for the caller or its children.
function sqlite() {
  const warn = process.emitWarning;
  try {
    process.emitWarning = function (message, type, ...rest) {
      if (
        type === "ExperimentalWarning" &&
        message ===
          "SQLite is an experimental feature and might change at any time"
      )
        return;
      return warn.call(this, message, type, ...rest);
    };
    return process.getBuiltinModule("node:sqlite");
  } finally {
    process.emitWarning = warn;
  }
}

// Keep the inode stable. SQLite owns only the OS locks on an empty private
// file. No table, journal or second copy of the cursor is needed.
export async function withWriteLock(root, dir, work) {
  await checkPrivatePath(root, dir, { directory: true });
  const path = join(root, dir, "writer.sqlite");
  try {
    await writeFile(path, "", { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  await checkPrivatePath(root, dir + "/writer.sqlite");
  assert.equal((await lstat(path)).size, 0);
  // A lock-only handle never creates a recovery file. Do not let SQLite
  // interpret an unexpected sidecar before the protected transaction.
  for (const suffix of ["-journal", "-wal", "-shm"])
    await assert.rejects(lstat(path + suffix), { code: "ENOENT" });
  const { DatabaseSync } = sqlite();
  const db = new DatabaseSync(path);
  try {
    try {
      // BEGIN on an empty database otherwise creates a rollback header even
      // without SQL writes. Keep that header process-local across abrupt exit.
      db.exec("PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE");
    } catch (error) {
      if (error.errcode === 5) error.code = "EEXIST";
      throw error;
    }
    // Legacy writers use mkdir("busy"). An unmarked legacy directory has
    // no proof of death. Leave it untouched. A complete file marker can
    // only be published under the exclusive lock, so after a crash it is
    // safe to reuse while holding the same lock. Never infer from age.
    const busy = join(root, dir, "busy");
    const marker = "farfold-writer-sqlite-v1\n";
    let existing;
    try {
      existing = await lstat(busy);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (existing) {
      await checkPrivatePath(root, dir + "/busy");
      assert.equal(existing.size, marker.length);
      assert.equal(await readFile(busy, "utf8"), marker);
    } else {
      const temporary = join(root, dir, randomUUID());
      await writeFile(temporary, marker, { flag: "wx", mode: 0o600 });
      // A file rename cannot replace a racing old writer's directory.
      await rename(temporary, busy);
    }
    try {
      return await work();
    } finally {
      await unlink(busy);
    }
  } finally {
    db.close();
  }
}
