// Only evaluate the scanner in the reviewed commit. Loading the working copy
// first would let a truncated module report a successful task without a check.
import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

function git(...args) {
  return execFileSync("git", ["--no-replace-objects", ...args], {
    encoding: "utf8",
    stdio: "pipe",
  }).trimEnd();
}
function verified(path, id) {
  const st = lstatSync(path);
  return (
    st.isFile() &&
    st.nlink === 1 &&
    realpathSync(path) === path &&
    git("hash-object", "--no-filters", path) === id
  );
}

export async function runTask() {
  const id = git("rev-parse", "--verify", "HEAD:scripts/public-check.mjs");
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id)) throw new Error();
  let path = resolve("scripts/public-check.mjs");
  if (!verified(path, id)) {
    // A scanner update is inspected as staged data by the previously
    // installed program. Never run the replacement to authorize itself.
    if (process.argv[2] !== "staged") throw new Error();
    const gitHooks = git(
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "hooks",
    );
    const hooks =
      process.platform === "win32" && /^[a-z]:[\\/]/i.test(gitHooks)
        ? gitHooks.replaceAll("/", "\\")
        : gitHooks;
    const common = realpathSync(
      git("rev-parse", "--path-format=absolute", "--git-common-dir"),
    );
    if (
      ![
        resolve(common, "hooks"),
        resolve(common, "farfold-public-hooks"),
        resolve(common, "farfold-public-hooks-v2"),
      ].includes(hooks)
    )
      throw new Error();
    path = resolve(hooks, "versions", id + ".mjs");
    if (!verified(path, id)) throw new Error();
  }
  const scanner = await import(pathToFileURL(path));
  return scanner.runPublicCheck();
}
