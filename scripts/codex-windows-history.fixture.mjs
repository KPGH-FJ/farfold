// Executed by cargo test with the built Windows fixture, without a browser,
// installed Agent, credentials, network activity or a task submission.
import assert from "node:assert/strict";
import { link, writeFile, unlink } from "node:fs/promises";
import { join, toNamespacedPath } from "node:path";
import {
  cleanup,
  historyRoot,
  methods,
  openParams,
  readSettings,
  readWorker,
  rollout,
  thread,
  threadId,
} from "./codex-work.peer.mjs";

const helper = process.argv[2];
const params = { ...openParams, sessionId: threadId };
const other = join(historyRoot, "rollout-second-" + threadId + ".jsonl");

async function load(first, next, allowed, selected = helper) {
  const f = await readWorker((method) => {
    if (method === "thread/resume")
      return { ...readSettings, thread: { ...thread, path: first } };
    if (method === "thread/read") return { thread: { ...thread, path: next } };
    if (method === "thread/turns/list")
      return {
        data: [],
        nextCursor: null,
        backwardsCursor: null,
        itemsRevision: null,
      };
  }, selected);
  try {
    const pending = f.worker.request("session/load", params);
    if (allowed)
      assert.equal((await pending)._meta?.farfoldVerifiedEmpty, threadId);
    else await assert.rejects(pending);
    assert.ok(!methods(f).includes("turn/start"));
  } finally {
    f.worker.close();
  }
}

try {
  assert.equal(process.platform, "win32");
  assert.ok(helper);
  await writeFile(other, "synthetic");
  await load(toNamespacedPath(rollout), rollout, true);
  await load(rollout, toNamespacedPath(rollout), true);
  await load(rollout, other, false);
  await load(rollout, rollout, false, "");
  const alias = join(historyRoot, "alias");
  await link(rollout, alias);
  await load(rollout, rollout, false);
  await unlink(alias);
  await load(rollout, rollout, true);
} finally {
  await cleanup();
}
