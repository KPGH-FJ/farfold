// One explicitly reviewed Git checkout per invocation. Never force an exit,
// remove arbitrary files, mutate a remote, or infer ownership from a prefix.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  lstatSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  statfsSync,
} from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assessCloseout,
  canReview,
  checkoutId,
  protectedHistory,
  rootCheck,
} from "./task-closeout.mjs";

class Hold extends Error {}
function check(condition, reason = "unknown") {
  if (!condition) throw new Hold(reason);
}
const root = process.cwd();
const main = "refs/heads/main";
const originMain = "refs/remotes/origin/main";
function git(args, input) {
  const r = spawnSync(
    "git",
    ["--no-optional-locks", "--no-replace-objects", ...args],
    {
      cwd: root,
      input,
      stdio: "pipe",
      timeout: 30000,
    },
  );
  check(!r.error && r.status === 0 && !r.stderr.length, "git");
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
    .decode(r.stdout)
    .replace(/\r?\n$/, "");
}
function inside(parent, path) {
  return path === parent || path.startsWith(parent + sep);
}
function privateResource(file, directory = false) {
  const st = lstatSync(file);
  check(
    st.uid === process.getuid() &&
      !(st.mode & 0o077) &&
      realpathSync(file) === file &&
      (directory
        ? st.isDirectory()
        : st.isFile() && st.nlink === 1 && st.size <= 65536),
    "private-input",
  );
}
function readInputs(dir) {
  privateResource(dir, true);
  const digest = createHash("sha256");
  function read(name) {
    const file = resolve(dir, name);
    privateResource(file);
    const bytes = readFileSync(file);
    digest.update(bytes).update("\0");
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  }
  const plan = read("plan.json"),
    review = read("review.json");
  const fields = [
    "taskRef",
    "ownerRef",
    "handoffRef",
    "manager",
    "worktree",
    "branch",
    "head",
    "merge",
    "baseline",
    "tracking",
    "mainVerified",
    "recoveryVerified",
  ];
  check(
    Object.keys(plan).length === fields.length &&
      fields.every((k) => Object.hasOwn(plan, k)),
    "manifest",
  );
  check(plan.manager === "git", "native-or-unknown");
  check(
    plan.mainVerified === true && plan.recoveryVerified === true,
    "handoff",
  );
  check(
    [plan.taskRef, plan.ownerRef, plan.handoffRef].every(
      (v) => typeof v === "string" && /^[a-f0-9]{16,64}$/.test(v),
    ),
    "ownership",
  );
  check(
    [plan.head, plan.merge, plan.baseline].every(
      (v) => typeof v === "string" && /^[a-f0-9]{40}$/.test(v),
    ) &&
      (plan.tracking === null || plan.tracking === plan.head),
    "commit",
  );
  check(
    typeof plan.branch === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(plan.branch) &&
      !/^(?:main|master|head)$/i.test(plan.branch),
    "branch",
  );
  git(["check-ref-format", "refs/heads/" + plan.branch]);
  check(
    typeof plan.worktree === "string" &&
      resolve(plan.worktree) === plan.worktree &&
      !inside(root, plan.worktree) &&
      !inside(plan.worktree, root) &&
      !inside(plan.worktree, dir) &&
      !inside(root, dir),
    "checkout",
  );
  check(
    !/(?:^|\/)\.codex\/worktrees(?:\/|$)/i.test(plan.worktree),
    "native-or-unknown",
  );
  return { plan, review, digest: digest.digest("hex") };
}
// Ref updates use compare-and-swap. Check their lock files before removing
// the checkout as well, so a busy branch cannot cause a predictable partial exit.
function unlocked(common, branch, tracking) {
  for (const name of [
    "packed-refs",
    main,
    originMain,
    branch,
    tracking,
    "logs/" + branch,
    "logs/" + tracking,
  ]) {
    const file = resolve(common, name);
    check(!lstatSync(file + ".lock", { throwIfNoEntry: false }), "locked");
    const st = lstatSync(file, { throwIfNoEntry: false });
    if (st)
      check(
        st.isFile() && st.nlink === 1 && realpathSync(file) === file,
        "refs",
      );
  }
}
function current(plan, branch, tracking) {
  const { common, primary } = rootCheck(root);
  unlocked(common, branch, tracking);
  check(primary && git(["symbolic-ref", "HEAD"]) === main, "primary");
  for (const key of ["task-closeout.mjs", "task-closeout-finish.mjs"]) {
    const path = "scripts/" + key;
    check(
      git(["hash-object", "--no-filters", path]) ===
        git(["rev-parse", "HEAD:" + path]),
      "tooling",
    );
  }
  check(git(["rev-parse", "--is-shallow-repository"]) === "false", "shallow");
  check(
    git(["rev-parse", "--verify", main]) === plan.baseline &&
      git(["rev-parse", "--verify", originMain]) === plan.baseline,
    "baseline",
  );
  const parents = git(["rev-list", "-n", "1", "--parents", plan.merge]).split(
    " ",
  );
  check(
    parents.length === 3 &&
      parents[2] === plan.head &&
      parents[0] === plan.merge,
    "merge",
  );
  const steps = git([
    "rev-list",
    "--first-parent",
    "--count",
    plan.baseline,
    "^" + plan.merge,
  ]);
  check(
    /^\d+$/.test(steps) &&
      git(["rev-parse", "--verify", plan.baseline + "~" + steps]) ===
        plan.merge,
    "merge",
  );
  const expected = new Map([
    [branch, plan.head],
    [main, plan.baseline],
    [originMain, plan.baseline],
  ]);
  if (plan.tracking) expected.set(tracking, plan.tracking);
  const lines = git([
    "for-each-ref",
    "--format=%(refname) %(objectname) %(symref)",
    branch,
    tracking,
    main,
    originMain,
  ]).split("\n");
  check(
    lines.length === expected.size &&
      lines.every((l) => {
        const [name, id, symbol] = l.split(" ");
        return symbol === "" && expected.get(name) === id;
      }),
    "refs",
  );
  return common;
}
// A local remote-tracking name alone cannot establish that the remote branch
// is gone. Compare both names on the configured origin, without fetching.
function checkRemote(plan, branch) {
  check(
    git(["ls-remote", "--refs", "--heads", "origin", main, branch]) ===
      plan.baseline + "\t" + main,
    "remote",
  );
}
function registered(target, branch, expectedHead, dir) {
  const trees = git(["worktree", "list", "--porcelain", "-z"]).split("\0\0");
  check(trees.pop() === "", "registration");
  let found = 0;
  for (const row of trees) {
    const [location, ...data] = row.split("\0");
    check(location.startsWith("worktree "), "registration");
    const path = location.slice(9);
    // Private receipts must survive removal of any checkout. Git may list
    // an older spelling of the root, so check the actual directory as well.
    const actual = realpathSync(path);
    check(!inside(path, dir) && !inside(actual, dir), "private-input");
    if (path === target) {
      check(
        data.includes("branch " + branch) &&
          data.includes("HEAD " + expectedHead) &&
          data.length === 2,
        "registration",
      );
      found++;
    } else
      check(
        !inside(target, path) &&
          !inside(path, target) &&
          !inside(target, actual) &&
          !inside(actual, target) &&
          !data.includes("branch " + branch),
        "registration",
      );
  }
  return found;
}
function fresh(review) {
  const age = Date.now() - Date.parse(review.record.observedAt);
  check(age >= 0 && age <= 15 * 60 * 1000, "expired");
}
async function inspect(dir, inputs, branch, tracking) {
  const { plan, review, digest } = inputs;
  const cwd = plan.worktree;
  const common = current(plan, branch, tracking);
  const target = rootCheck(cwd);
  check(
    !target.primary &&
      target.common === common &&
      registered(cwd, branch, plan.head, dir) === 1,
    "registration",
  );
  const expected = { ...plan, checkoutId: checkoutId(cwd) };
  check(canReview(review, expected), "receipt");
  fresh(review);
  checkRemote(plan, branch);
  const observation = await assessCloseout({
    ...plan,
    cwd,
    phase: "verified",
    idle: true,
    handedOff: true,
    retiringRefs: [branch, tracking],
  });
  check(
    observation.decision === "review",
    observation.reasons.join(",") || "unknown",
  );
  check(canReview(observation, expected), "changed");
  check(
    readInputs(dir).digest === digest &&
      checkoutId(cwd) === expected.checkoutId &&
      registered(cwd, branch, plan.head, dir) === 1,
    "changed",
  );
  check(current(plan, branch, tracking) === common, "changed");
  fresh(review);
  return observation.record.availableBytes;
}
async function finish(args, result) {
  check(process.platform !== "win32", "private-acl");
  const [path, approval] = args;
  check(args.length === 1 || args.length === 2, "arguments");
  check(
    fileURLToPath(import.meta.url) ===
      resolve(root, "scripts/task-closeout-finish.mjs"),
    "primary",
  );
  const dir = resolve(path);
  const claim = resolve(dir, "finish.claim");
  const inputs = readInputs(dir);
  const { plan, digest } = inputs;
  check(!lstatSync(claim, { throwIfNoEntry: false }), "claimed");
  if (approval !== undefined)
    check(approval === "--apply=" + digest, "approval");
  const branch = "refs/heads/" + plan.branch;
  const tracking = "refs/remotes/origin/" + plan.branch;
  result.availableBefore = await inspect(dir, inputs, branch, tracking);
  if (approval === undefined) {
    return { ...result, decision: "preview", digest };
  }

  // An interrupted attempt requires a new review. Use exclusive creation even
  // when two callers have just validated the same preview concurrently.
  writeFileSync(claim, digest + "\n", { flag: "wx", mode: 0o600 });
  result.claimed = true;
  await inspect(dir, inputs, branch, tracking);
  git(["worktree", "remove", "--", plan.worktree]);
  result.treeRemoved = true;
  check(
    !lstatSync(plan.worktree, { throwIfNoEntry: false }) &&
      registered(plan.worktree, branch, plan.head, dir) === 0,
    "registration",
  );
  checkRemote(plan, branch);
  current(plan, branch, tracking);
  check(
    await protectedHistory(root, plan.head, null, [branch, tracking]),
    "unprotected",
  );
  check(
    registered(plan.worktree, branch, plan.head, dir) === 0,
    "registration",
  );
  git(
    ["update-ref", "--no-deref", "--stdin"],
    [
      "start",
      "verify " + main + " " + plan.baseline,
      "verify " + originMain + " " + plan.baseline,
      "delete " + branch + " " + plan.head,
      plan.tracking
        ? "delete " + tracking + " " + plan.tracking
        : "verify " + tracking + " " + "0".repeat(40),
      "prepare",
      "commit",
      "",
    ].join("\n"),
  );
  result.branchRemoved = true;
  result.trackingRemoved = !!plan.tracking;
  check(
    !git(["for-each-ref", "--format=%(refname)", branch, tracking]),
    "readback",
  );
  const { bavail, bsize } = statfsSync(root);
  return {
    ...result,
    decision: "finished",
    availableAfter: bavail * bsize,
    digest,
  };
}

const result = {
  decision: "retain",
  reasons: [],
  claimed: false,
  treeRemoved: false,
  branchRemoved: false,
  trackingRemoved: false,
};
try {
  const outcome = await finish(process.argv.slice(2), result);
  console.log(JSON.stringify(outcome));
} catch (error) {
  result.reasons =
    error instanceof Hold ? error.message.split(",") : ["unknown"];
  process.exitCode = 2;
  console.log(JSON.stringify(result));
}
