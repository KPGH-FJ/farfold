import {
  sameDelivery,
  diagnoseAttempt,
  compareTarget,
} from "./delivery-attempt.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readJsonInput } from "./acceptance-receipts.mjs";
import { readCodexReview } from "./delivery-pr-review.mjs";
import { validateLocalDeliveryRecord } from "./delivery-evidence.mjs";
import {
  classifyDeliveryPaths,
  supplementInstalledScope,
} from "./delivery-scope.mjs";
import {
  requiredAffectedCommands,
  requiredWindowsAffectedCommands,
  windowsAffectedTests,
  trackedToolSuites,
} from "./delivery-check.mjs";

const checkName = "Farfold delivery check";
const sha = /^[a-f0-9]{40}$/;

function gh(...args) {
  return JSON.parse(
    execFileSync("gh", args, { encoding: "utf8", stdio: "pipe" }),
  );
}

function requirePublicCheck(args, input) {
  const source = new URL("./public-check.mjs", import.meta.url);
  const message =
    "Publication verification failed. Check local hooks and review inputs.";
  assert.ok(
    git("hash-object", "--no-filters", fileURLToPath(source)).equals(
      git("rev-parse", "--verify", "HEAD:scripts/public-check.mjs"),
    ),
    message,
  );
  const run =
    "process.exitCode=1;import(process.argv[1]).then(m=>{if(m.runPublicCheck()===true)process.exitCode=0})";
  const check = spawnSync(process.execPath, ["-e", run, source.href, ...args], {
    input,
    stdio: "pipe",
  });
  assert.equal(check.status, 0, message);
}

function readPullRequest(number) {
  return gh(
    "pr",
    "view",
    number,
    "--json",
    "url,state,isDraft,title,body,baseRefName,baseRefOid,headRefOid,potentialMergeCommit,mergeable,reviewDecision,createdAt",
  );
}

function git(...args) {
  return execFileSync("git", ["--no-replace-objects", ...args], {
    stdio: "pipe",
  });
}

function hasCommit(oid) {
  const result = spawnSync(
    "git",
    ["--no-replace-objects", "cat-file", "-e", `${oid}^{commit}`],
    { stdio: "ignore" },
  );
  if (result.error) throw result.error;
  return result.status === 0;
}

function readChangedPaths(pr, base, head, preview) {
  const merge = preview.sha;
  const missing = [base, merge].filter((oid) => !hasCommit(oid));
  if (missing.length) {
    const repository = new URL(pr.url);
    const pullPath = /^\/([\w.-]+)\/([\w.-]+)\/pull\/[1-9]\d*$/;
    assert.ok(
      repository.protocol === "https:" &&
        !repository.username &&
        !repository.password &&
        pullPath.test(repository.pathname),
      "GitHub did not identify a repository for the exact delivery commits.",
    );
    repository.pathname = repository.pathname.replace(pullPath, "/$1/$2.git");
    repository.search = "";
    repository.hash = "";
    try {
      git(
        "fetch",
        "--quiet",
        "--no-tags",
        "--no-write-fetch-head",
        "--no-auto-maintenance",
        "--no-recurse-submodules",
        "--refmap=",
        "--",
        repository.href,
        ...missing,
      );
    } catch (error) {
      throw new Error("Could not fetch the exact delivery commits.", {
        cause: error,
      });
    }
    assert.ok(
      missing.every(hasCommit),
      "Could not fetch the exact delivery commits.",
    );
  }
  const [header] = git("cat-file", "commit", merge)
    .toString("utf8")
    .split("\n\n", 1);
  const identity = header
    .split("\n")
    .filter((line) => line.startsWith("tree ") || line.startsWith("parent "));
  assert.deepEqual(
    identity,
    [`tree ${preview.tree.sha}`, `parent ${base}`, `parent ${head}`],
    "Local merge object differs from the GitHub merge preview.",
  );

  const directory = mkdtempSync(join(tmpdir(), "farfold-delivery-scope-"));
  try {
    const file = join(directory, "paths");
    // With rename detection off, both sides of a move stay in scope.
    git(
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-relative",
      "--no-renames",
      "--ignore-submodules=none",
      "--name-status",
      "-z",
      `--output=${file}`,
      base,
      merge,
      "--",
    );
    const records = new TextDecoder("utf-8", { fatal: true })
      .decode(readFileSync(file))
      .split("\0");
    assert.ok(
      records.pop() === "" && records.length > 0 && records.length % 2 === 0,
      "Git did not provide the complete delivery scope.",
    );
    const paths = [];
    for (let index = 0; index < records.length; index += 2) {
      assert.ok(
        /^[ADMT]$/.test(records[index]),
        "Git reported an unexpected change in the delivery scope.",
      );
      paths.push(records[index + 1]);
    }
    return paths;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function automatedReview(number, head) {
  const pages = gh(
    "api",
    `repos/{owner}/{repo}/issues/${number}/comments?per_page=100`,
    "--paginate",
    "--slurp",
  );
  return readCodexReview(pages.flat(), head);
}

function deliveryRuns(head) {
  const { workflow_runs: runs } = gh(
    "api",
    `repos/{owner}/{repo}/actions/workflows/delivery.yml/runs?event=pull_request&head_sha=${head}&per_page=30`,
  );
  return runs;
}

function diagnose(args) {
  const [, number, attempt] = args;
  const history = args[0] === "--diagnose-run";
  assert.ok(
    args.length === (history ? 3 : 2) &&
      args.slice(1).every((value) => /^[1-9]\d*$/.test(value)),
  );
  const repo = "repos/{owner}/{repo}/";
  const api = (path) => gh("api", repo + path);
  let target, runs;
  if (history) {
    const run = api("actions/runs/" + number + "/attempts/" + attempt);
    assert.ok(
      run.path === ".github/workflows/delivery.yml" &&
        run.event === "push" &&
        run.head_branch === "main" &&
        run.id === Number(number) &&
        run.run_attempt === Number(attempt),
    );
    runs = [run];
  } else {
    const pr = readPullRequest(number);
    const preview = pr.potentialMergeCommit?.oid,
      head = pr.headRefOid;
    assert.ok(
      pr.state === "OPEN" &&
        pr.baseRefName === "main" &&
        sha.test(preview) &&
        sha.test(head),
    );
    const base = api("git/ref/heads/main").object.sha;
    const merge = api("git/commits/" + preview);
    assert.ok(merge.sha === preview && sha.test(base));
    assert.ok(
      merge.parents.every((p) => typeof p.sha === "string" && sha.test(p.sha)),
    );
    assert.match(pr.baseRefOid, sha);
    target = {
      base,
      prBase: pr.baseRefOid,
      head,
      preview,
      parents: merge.parents.map((p) => p.sha),
    };
    runs = deliveryRuns(head).filter((item) =>
      sameDelivery(item, number, head),
    );
  }
  const evidence = runs.map((run) => {
    const { id, run_attempt: attempt } = run;
    assert.ok(Number.isSafeInteger(id) && Number.isSafeInteger(attempt));
    const { jobs } = api(
      "actions/runs/" + id + "/attempts/" + attempt + "/jobs",
    );
    assert.ok(
      jobs.every(
        (job) =>
          job.run_id === id &&
          job.run_attempt === attempt &&
          Number.isSafeInteger(job.id),
      ),
    );
    const attemptLogs = new Map(),
      notes = new Map();
    for (const job of jobs) {
      if (
        job.name === "Delivery scope and tooling" ||
        (job.conclusion === "failure" && job.name !== "Farfold delivery check")
      ) {
        try {
          attemptLogs.set(
            job.id,
            execFileSync(
              "gh",
              ["api", repo + "actions/jobs/" + job.id + "/logs"],
              { encoding: "utf8", stdio: "pipe", maxBuffer: 16 * 1024 * 1024 },
            ),
          );
        } catch {
          /* Missing logs cannot prove a checkout. */
        }
      }
      if (job.conclusion === "cancelled" && job.runner_id === 0) {
        try {
          notes.set(job.id, api("check-runs/" + job.id + "/annotations"));
        } catch {
          /* Cancellation alone has no cause. */
        }
      }
    }
    return {
      run,
      target,
      jobs,
      toolSuites: trackedToolSuites,
      logs: (id) => attemptLogs.get(id) ?? "",
      annotations: (id) => notes.get(id) ?? [],
    };
  });
  if (target) {
    const after = readPullRequest(number);
    const base = api("git/ref/heads/main").object.sha;
    assert.match(base, sha);
    const checked = (value) =>
      typeof value === "string" && sha.test(value) ? value : null;
    target.after = {
      base,
      head: checked(after.headRefOid),
      prBase: checked(after.baseRefOid),
      preview: checked(after.potentialMergeCommit?.oid),
      openMain: after.state === "OPEN" && after.baseRefName === "main",
    };
  }
  const attempts = evidence.map((data) => diagnoseAttempt(data));
  console.log(
    JSON.stringify(
      {
        target,
        ...(target && { mismatches: compareTarget(target) }),
        attempts,
        ...(!attempts.length && {
          next: "没有匹配运行，核事件和工作流触发条件。",
        }),
      },
      null,
      2,
    ),
  );
}

async function main(args) {
  if (["--diagnose", "--diagnose-run"].includes(args[0])) return diagnose(args);
  const ownerRequest = args[0] === "--owner-request";
  const [number, ...inputs] = ownerRequest ? args.slice(1) : args;
  assert.ok(
    /^[1-9]\d*$/.test(number ?? "") &&
      (ownerRequest
        ? inputs.length === 3 && inputs.every((oid) => sha.test(oid))
        : inputs.length === 1 && inputs[0]),
    "Use delivery-pr.mjs --owner-request <PR> <base> <head> <tested merge> or delivery-pr.mjs <PR> <delivery-record.json>.",
  );
  const record = ownerRequest ? null : await readJsonInput(inputs[0]);
  const [base, head, reviewedMerge] = ownerRequest
    ? inputs
    : [record.base, record.head];
  assert.ok(
    sha.test(base ?? "") && sha.test(head ?? ""),
    "A delivery record needs full base and head SHAs.",
  );
  if (ownerRequest) requirePublicCheck(["status"]);
  const pr = readPullRequest(number);
  assert.ok(
    pr.state === "OPEN" && !pr.isDraft && pr.baseRefName === "main",
    "Expected an open, ready PR targeting main.",
  );
  assert.ok(
    pr.baseRefOid === base && pr.headRefOid === head,
    "PR base or head changed after review.",
  );
  assert.ok(
    pr.mergeable === "MERGEABLE" && pr.reviewDecision !== "CHANGES_REQUESTED",
    "PR cannot be merged or has requested changes.",
  );
  const merge = pr.potentialMergeCommit?.oid;
  assert.ok(
    sha.test(merge ?? ""),
    "GitHub has not published a candidate merge commit.",
  );
  if (ownerRequest)
    assert.equal(
      merge,
      reviewedMerge,
      "PR differs from the reviewed merge preview.",
    );
  if (ownerRequest) {
    assert.ok(
      typeof pr.title === "string" &&
        pr.title.trim() &&
        typeof pr.body === "string" &&
        pr.body.trim(),
    );
    requirePublicCheck(["review", base, head, "-"], pr.title + "\n" + pr.body);
  }
  const review = ownerRequest ? automatedReview(number, head) : undefined;
  const integration = gh("api", `repos/{owner}/{repo}/git/commits/${merge}`);
  assert.deepEqual(
    [integration.sha, ...integration.parents.map(({ sha }) => sha)],
    [merge, base, head],
    "GitHub tested merge parents differ from the reviewed base and head.",
  );
  assert.ok(
    sha.test(integration.tree?.sha ?? ""),
    "GitHub did not return the tree of the tested merge preview.",
  );
  const pathsScope = classifyDeliveryPaths(
    readChangedPaths(pr, base, head, integration),
  );
  const scope = supplementInstalledScope(
    pathsScope,
    record?.review?.additionalInstalled,
  );
  let evidence;
  if (record) {
    const receipts = record.installed?.receipts;
    const sourceTrees =
      scope.product ||
      (Array.isArray(receipts) && receipts.some((entry) => entry?.build))
        ? {
            [merge]: integration.tree?.sha,
            [head]: gh("api", `repos/{owner}/{repo}/git/commits/${head}`).tree
              ?.sha,
          }
        : {};
    evidence = await validateLocalDeliveryRecord(record, {
      base,
      head,
      merge,
      scope: pathsScope,
      sourceTrees,
      freshSince: pr.createdAt,
    });
  }

  const runs = deliveryRuns(head);
  // The run's nested PR refs can be refreshed by GitHub. The per-attempt
  // artifact below preserves the base and synthetic merge actually tested.
  const run = runs.find((item) => sameDelivery(item, number, head));
  assert.ok(
    run?.conclusion === "success",
    "A successful delivery workflow run for this PR and base is required.",
  );
  const { jobs } = gh(
    "api",
    `repos/{owner}/{repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`,
  );
  const check = jobs.find(
    (item) => item.name === checkName && item.head_sha === head,
  );
  assert.ok(
    check?.status === "completed" && check.conclusion === "success",
    "The delivery check did not pass for this run.",
  );
  // A successful aggregate job alone cannot prove the Windows job ran.
  // Require the exact, privacy-filtered reports from this attempt.
  for (const windows of scope.windowsNative ? [false, true] : [false]) {
    if (windows) {
      assert.ok(
        jobs.some(
          (job) =>
            job.name === "Windows affected engineering checks" &&
            job.head_sha === head &&
            job.status === "completed" &&
            job.conclusion === "success",
        ),
        "The required Windows job did not pass for this run.",
      );
    }
    const artifact = windows ? "delivery-windows" : "delivery-checks";
    const directory = mkdtempSync(join(tmpdir(), "farfold-delivery-"));
    try {
      execFileSync(
        "gh",
        [
          "run",
          "download",
          String(run.id),
          "--name",
          artifact + "-" + run.run_attempt,
          "--dir",
          directory,
        ],
        { stdio: "pipe" },
      );
      const report = await readJsonInput(join(directory, artifact + ".json"));
      const commands = windows
        ? requiredWindowsAffectedCommands(base, merge)
        : requiredAffectedCommands(scope, base, merge);
      assert.deepEqual(
        report,
        {
          mode: windows ? "affected-windows" : "affected",
          head: merge,
          base,
          inputsStable: true,
          results: commands.map((command) => ({ command, exitCode: 0 })),
          ...(windows
            ? {
                platform: "win32-x64",
                tests: windowsAffectedTests.map((name) => ({
                  name,
                  passed: 1,
                  failed: 0,
                  ignored: 0,
                })),
              }
            : {}),
        },
        "The CI report differs from the required candidate, commands or test results.",
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
  const branch = gh("api", "repos/{owner}/{repo}/branches/main");
  assert.equal(
    branch.commit.sha,
    base,
    "main changed. Review the new base and recheck.",
  );
  if (ownerRequest)
    assert.deepEqual(
      automatedReview(number, head),
      review,
      "Codex review changed while checking delivery evidence. Recheck the findings.",
    );
  const current = readPullRequest(number);
  assert.ok(
    current.state === "OPEN" &&
      (!ownerRequest ||
        (current.title === pr.title && current.body === pr.body)) &&
      !current.isDraft &&
      current.baseRefName === "main" &&
      current.baseRefOid === base &&
      current.headRefOid === head &&
      current.potentialMergeCommit?.oid === merge &&
      current.mergeable === "MERGEABLE" &&
      current.reviewDecision !== "CHANGES_REQUESTED",
    "GitHub PR changed while checking delivery evidence.",
  );
  assert.ok(
    Number.isSafeInteger(run.id) && Number.isSafeInteger(run.run_attempt),
  );
  if (review) {
    requirePublicCheck(["status"]);
    assert.ok(
      typeof review.updatedAt === "string" &&
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(review.updatedAt),
    );
    for (const check of [review.code_review, review.security_review])
      assert.ok([true, false, null].includes(check.findings));
  }
  console.log(
    JSON.stringify(
      {
        pr: Number(number),
        base,
        head,
        testedMerge: merge,
        check: checkName,
        branchProtected: branch.protected === true,
        engineeringRunId: run.id,
        engineeringRunAttempt: run.run_attempt,
        evidence: evidence && {
          stable: evidence.stable,
          installed: {
            required: evidence.installed.required,
            receipts: evidence.installed.receipts.map(
              ({ platform, mode, receiptSha256 }) => ({
                platform,
                mode,
                receiptSha256,
              }),
            ),
          },
        },
        scope,
        automatedReview: review && {
          updatedAt: review.updatedAt,
          code_review: review.code_review,
          security_review: review.security_review,
        },
        checkedAt: new Date().toISOString(),
        decision: ownerRequest
          ? "manual-verification-required"
          : "local-evidence-verified",
        ...(ownerRequest && {
          remaining:
            "送批前人工核对同一候选的独立复核、适用工程与实机原件、自动审查发现及处理。未核实前暂勿批准。",
        }),
      },
      null,
      2,
    ),
  );
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  // Only known fixed categories may reach the terminal. Node errors and
  // assertions can include source excerpts, absolute paths or entire diffs.
  const message = String(error.message).split("\n")[0];
  const category = [
    "The required Windows job did not pass for this run.",
    "The CI report differs from the required candidate, commands or test results.",
    "Publication verification failed. Check local hooks and review inputs.",
    "Could not fetch the exact delivery commits.",
    "Local merge object differs from the GitHub merge preview.",
    "Installed receipt has expired: review-horizon-reached.",
    "The installed applicability claim differs from the assessed candidate scope.",
    "GitHub PR changed while checking delivery evidence.",
    "Wait for an unambiguous Codex review summary. Check the bot comment on the PR.",
    "PR differs from the reviewed merge preview.",
    ...["code_review", "security_review"].flatMap((name) => [
      `${name} is running. Wait for completion.`,
      `${name} does not cover the current candidate.`,
      `${name} has unresolved findings or an unknown findings format.`,
    ]),
  ].find((item) => item === message);
  console.error(
    category ??
      "Delivery verification failed. Check the candidate and reviewed records locally.",
  );
  process.exitCode = 1;
}
