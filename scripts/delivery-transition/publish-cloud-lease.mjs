import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { appId, repository, repositoryId } from "./delivery-app-transport.mjs";
import { runProtectedCloudPublisherLease } from "./cloud-publisher-issuer.mjs";

const stage = dirname(fileURLToPath(import.meta.url));
export const requestName = "publisher-lease-request.json";
const hash = /^[a-f0-9]{64}$/;
const oid = /^[a-f0-9]{40}$/;

export function decodeAuthorizedRequest(bytes, expectedSha) {
  assert.ok(
    hash.test(expectedSha) &&
      Buffer.isBuffer(bytes) &&
      bytes.length > 0 &&
      bytes.length <= 2048 &&
      createHash("sha256").update(bytes).digest("hex") === expectedSha,
    "The protected lease request does not match its exact enrollment.",
  );
  const row = JSON.parse(bytes);
  const {
    schemaVersion,
    repository: repo,
    repositoryId: id,
    appId: app,
    pr,
    base,
    head,
    merge,
  } = row ?? {};
  assert.deepEqual(Object.keys(row).sort(), [
    "appId",
    "base",
    "head",
    "merge",
    "pr",
    "repository",
    "repositoryId",
    "schemaVersion",
  ]);
  assert.ok(
    schemaVersion === 1 &&
      repo === repository &&
      id === repositoryId &&
      app === appId &&
      Number.isSafeInteger(pr) &&
      pr > 0 &&
      [base, head, merge].every((sha) => oid.test(sha ?? "")) &&
      new Set([base, head, merge]).size === 3,
    "The protected request does not bind Farfold and one precise candidate.",
  );
  return { pr, base, head, merge };
}

function protectedTarget(expectedSha) {
  assert.ok(
    process.geteuid() === 0 &&
      /^\/usr\/local\/libexec\/\.farfold-replacement\.[A-Za-z0-9]+$/.test(
        stage,
      ),
    "Install this entry through the existing protected Farfold launcher.",
  );
  const fd = openSync(
    join(stage, requestName),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    assert.ok(
      stat.isFile() &&
        stat.uid === 0 &&
        stat.nlink === 1 &&
        !(stat.mode & 0o022) &&
        stat.size > 0 &&
        stat.size <= 2048,
      "The exact enrolled lease request is not protected.",
    );
    return decodeAuthorizedRequest(readFileSync(fd), expectedSha);
  } finally {
    closeSync(fd);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    assert.ok(
      process.argv.length === 3 && hash.test(process.argv[2]),
      "Expected only the enrolled request SHA-256.",
    );
    const outcome = await runProtectedCloudPublisherLease(
      stage,
      protectedTarget(process.argv[2]),
    );
    console.log(JSON.stringify(outcome));
  } catch (error) {
    const message = String(error?.message ?? "No usable result")
      .split("\n")[0]
      .slice(0, 240)
      .replace(/\bgh[sopru]_[A-Za-z0-9_.-]+\b/g, "[credential]")
      .replace(
        /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
        "[credential]",
      );
    console.error(
      JSON.stringify({
        event: "farfold-cloud-publisher-lease-stopped",
        message,
      }),
    );
    process.exitCode = 1;
  }
}
