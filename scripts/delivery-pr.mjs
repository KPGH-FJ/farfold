import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateLocalDeliveryRecord } from "./delivery-evidence.mjs";
import { classifyDeliveryPaths } from "./delivery-scope.mjs";
import { requiredAffectedCommands } from "./delivery-check.mjs";

const checkName = "Farfold delivery check";
const sha = /^[a-f0-9]{40}$/;
const jsonFile = (file) => JSON.parse(readFileSync(file, "utf8"));

function gh(...args) {
  return JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));
}

function readPullRequest(number) {
  return gh(
    "pr",
    "view",
    number,
    "--json",
    "url,state,isDraft,baseRefName,baseRefOid,headRefOid,potentialMergeCommit,mergeable,reviewDecision,createdAt",
  );
}

function git(...args) {
  return execFileSync("git", ["--no-replace-objects", ...args]);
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

async function main([number, recordPath, ...extra]) {
  assert.ok(
    /^[1-9]\d*$/.test(number ?? "") && recordPath && !extra.length,
    "Use delivery-pr.mjs <PR number> <delivery-record.json> from the repository root.",
  );
  const record = jsonFile(recordPath);
  const { base, head } = record;
  assert.ok(
    sha.test(base ?? "") && sha.test(head ?? ""),
    "A delivery record needs full base and head SHAs.",
  );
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
  const scope = classifyDeliveryPaths(
    readChangedPaths(pr, base, head, integration),
  );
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
  const evidence = await validateLocalDeliveryRecord(record, {
    base,
    head,
    merge,
    scope,
    sourceTrees,
    freshSince: pr.createdAt,
  });

  const { workflow_runs: runs } = gh(
    "api",
    `repos/{owner}/{repo}/actions/workflows/delivery.yml/runs?event=pull_request&head_sha=${head}&per_page=30`,
  );
  // The run's nested PR refs can be refreshed by GitHub. The per-attempt
  // artifact below preserves the base and synthetic merge actually tested.
  const run = runs.find(
    (item) =>
      item.head_sha === head &&
      item.path === ".github/workflows/delivery.yml" &&
      item.pull_requests.some(
        (candidate) => candidate.number === Number(number),
      ),
  );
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
  const directory = mkdtempSync(join(tmpdir(), "farfold-delivery-"));
  try {
    execFileSync("gh", [
      "run",
      "download",
      String(run.id),
      "--name",
      `delivery-checks-${run.run_attempt}`,
      "--dir",
      directory,
    ]);
    const report = jsonFile(join(directory, "delivery-checks.json"));
    assert.ok(
      report.mode === "affected" &&
        report.head === merge &&
        report.base === base &&
        report.inputsStable &&
        Array.isArray(report.results) &&
        report.results.every(({ exitCode }) => exitCode === 0),
      "The CI report does not match the current synthetic merge commit and base.",
    );
    assert.ok(
      requiredAffectedCommands(scope, base, merge).every((command) =>
        report.results.some(
          (result) =>
            JSON.stringify(result.command) === JSON.stringify(command),
        ),
      ),
      "The CI report does not include all checks required for this scope.",
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  const branch = gh("api", "repos/{owner}/{repo}/branches/main");
  assert.equal(
    branch.commit.sha,
    base,
    "main changed. Review the new base and recheck.",
  );
  const current = readPullRequest(number);
  assert.ok(
    current.state === "OPEN" &&
      !current.isDraft &&
      current.baseRefName === "main" &&
      current.baseRefOid === base &&
      current.headRefOid === head &&
      current.potentialMergeCommit?.oid === merge &&
      current.mergeable === "MERGEABLE" &&
      current.reviewDecision !== "CHANGES_REQUESTED",
    "GitHub PR changed while checking delivery evidence.",
  );
  console.log(
    JSON.stringify(
      {
        pr: pr.url,
        base,
        head,
        testedMerge: merge,
        check: check.html_url,
        branchProtected: branch.protected,
        engineeringRunId: run.id,
        engineeringRunAttempt: run.run_attempt,
        evidence,
        scope,
        decision: "local-evidence-verified",
      },
      null,
      2,
    ),
  );
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
