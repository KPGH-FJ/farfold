import { statSync, statfsSync } from "node:fs";
import { join } from "node:path";

// tsc -b compiles these imports even when the desktop build skips Vitest.
const fixtures = [
  "attachment-archive/backend/actual-wire.json",
  "attachment-archive/backend/canonical-wire.json",
  "claude-history/backend/actual-wire.json",
  "history-search/backend/actual-wire.json",
  "history-search/backend/final-wire.json",
].map((file) => `docs/evidence/2026-10-09-capability-hardening/${file}`);

export function checkBuildFixtures(root) {
  const missing = fixtures.filter(
    (file) => !statSync(join(root, file), { throwIfNoEntry: false })?.isFile(),
  );
  if (missing.length)
    throw new Error(
      `Missing TypeScript build fixtures. Check the sparse checkout before building:\n${missing.join("\n")}`,
    );
}

export function freeBytes(directory) {
  const { bavail, bsize } = statfsSync(directory);
  return bavail * bsize;
}

// The storage review's scheduling advice is not a minimum for cached builds.
export function buildSpaceNotice(bytes) {
  const gib = bytes / 2 ** 30;
  const advice =
    gib < 10
      ? "Review previous write peaks, concurrent builds, swap and recovery space."
      : gib < 20
        ? "Stagger cold builds on this volume."
        : "";
  return `[delivery] ${gib.toFixed(2)} GiB free. ${advice}`.trimEnd();
}

export function checkEnvironment([program, action], env = process.env) {
  // Only the Rust worktree tests hit the inherited command-scope Git config.
  // Keep the production override guard and every other Git setting intact.
  if (program !== "cargo" || action !== "test" || !("GIT_CONFIG_COUNT" in env))
    return env;
  return Object.fromEntries(
    Object.entries(env).filter(
      ([key]) => !/^GIT_CONFIG_(?:COUNT|(?:KEY|VALUE)_\d+)$/.test(key),
    ),
  );
}
