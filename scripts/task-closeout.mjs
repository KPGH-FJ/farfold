// Read-only handoff aid. The task owner supplies facts Git cannot infer.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function assessCloseout({
  cwd,
  baseline,
  manager,
  phase,
  idle,
  handedOff,
}) {
  const reasons = new Set();
  const git = (...args) =>
    execFileSync(
      "git",
      ["--no-optional-locks", "--no-replace-objects", ...args],
      { cwd, encoding: "utf8", stdio: "pipe" },
    ).trimEnd();
  if (manager !== "git") reasons.add("native-or-unknown");
  if (phase !== "verified") reasons.add("handoff");
  if (idle !== true) reasons.add("activity");
  if (handedOff !== true) reasons.add("evidence");
  try {
    if (!/^[0-9a-f]{40}$/.test(baseline)) throw new Error();
    if (git("rev-parse", "--show-toplevel") !== cwd) throw new Error();
    const admin = git("rev-parse", "--absolute-git-dir");
    if (
      admin === git("rev-parse", "--path-format=absolute", "--git-common-dir")
    )
      reasons.add("primary");
    if (
      [
        "locked",
        "index.lock",
        "MERGE_HEAD",
        "rebase-merge",
        "rebase-apply",
        "CHERRY_PICK_HEAD",
      ].some((name) => existsSync(resolve(admin, name)))
    )
      reasons.add("locked");
    if (git("rev-list", "--count", "HEAD", "^" + baseline) !== "0")
      reasons.add("unmerged");
    if (
      git(
        "status",
        "--porcelain",
        "--untracked-files=normal",
        "--ignored=matching",
        "-z",
      )
    )
      reasons.add("files");
    const revisions = new Set([
      git("rev-parse", "HEAD"),
      ...git("reflog", "show", "--format=%H", "HEAD")
        .split("\n")
        .filter(Boolean),
    ]);
    for (const h of revisions) {
      if (
        !git(
          "for-each-ref",
          "--contains",
          h,
          "--format=%(refname)",
          "refs/heads",
          "refs/tags",
          "refs/archive",
        )
      ) {
        reasons.add("unprotected");
        break;
      }
    }
  } catch {
    reasons.add("unknown");
  }
  return {
    decision: reasons.size ? "retain" : "review",
    reasons: [...reasons],
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [baseline, manager, phase, ...checks] = process.argv.slice(2);
  const result = assessCloseout({
    cwd: process.cwd(),
    baseline,
    manager,
    phase,
    idle: checks.includes("--idle"),
    handedOff: checks.includes("--handed-off"),
  });
  console.log(JSON.stringify(result));
}
