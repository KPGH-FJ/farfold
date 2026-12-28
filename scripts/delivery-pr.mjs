import {
  sameDelivery,
  repeatIssue,
  obsoleteAttempt,
  diagnoseAttempt,
  compareTarget,
  metadataOnly,
  summarizeAttempts,
  windowsLayout,
} from "./delivery-attempt.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readJsonInput } from "./acceptance-receipts.mjs";
import { readCodexReview } from "./delivery-pr-review.mjs";
import {
  MissingObservations,
  validateLocalDeliveryRecord,
} from "./delivery-evidence.mjs";
import {
  classifyDeliveryPaths,
  supplementInstalledScope,
  ReviewScopeRequired,
} from "./delivery-scope.mjs";
import {
  requiredAffectedCommands,
  requiredWindowsAffectedCommands,
  windowsAffectedTests,
  trackedRustCases,
  trackedToolSuites,
} from "./delivery-check.mjs";

import { successHint } from "./delivery-timing.mjs";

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

function layoutAt(tested) {
  assert.match(tested, sha);
  return windowsLayout(
    git(
      "cat-file",
      "blob",
      tested + ":.github/workflows/delivery.yml",
    ).toString("utf8"),
  );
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

const api = (path) => gh("api", "repos/{owner}/{repo}/" + path);
const validId = (n) => Number.isSafeInteger(n) && n > 0;

function deliveryRuns(head, number) {
  const path = `actions/workflows/delivery.yml/runs?event=pull_request&head_sha=${head}&per_page=30`;
  const runs = [];
  let total;
  for (let page = 1; ; page++) {
    const data = api(path + (page === 1 ? "" : "&page=" + page));
    total ??= data.total_count;
    assert.ok(
      Number.isSafeInteger(total) && total >= 0 && total === data.total_count,
    );
    runs.push(...data.workflow_runs);
    if (runs.length === total) break;
    assert.ok(data.workflow_runs.length && runs.length < total);
  }
  assert.equal(new Set(runs.map((r) => r.id)).size, runs.length);
  assert.ok(runs.every((r) => validId(r.id) && validId(r.run_attempt)));
  return runs.filter((item) => sameDelivery(item, number, head));
}

// Prefer the exact local objects. In read-only diagnosis a missing preview
// must not trigger a fetch or silently turn an incomplete diff into a skip.
function diagnosticScope(base, tested) {
  try {
    if (hasCommit(base) && hasCommit(tested)) {
      const paths = git(
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-relative",
        "--no-renames",
        "--ignore-submodules=none",
        "--name-only",
        "-z",
        base,
        tested,
        "--",
      );
      return {
        ...classifyDeliveryPaths(
          new TextDecoder("utf8", { fatal: true })
            .decode(paths)
            .split("\0")
            .filter(Boolean),
        ),
        windowsLayout: layoutAt(tested),
      };
    }
    const range = api(`compare/${base}...${tested}`);
    if (
      range.merge_base_commit?.sha === base &&
      range.files?.length < 300 &&
      range.commits?.at(-1)?.sha === tested
    ) {
      const source = api(
        "contents/.github/workflows/delivery.yml?ref=" + tested,
      );
      if (source?.encoding !== "base64" || typeof source.content !== "string")
        return;
      return {
        ...classifyDeliveryPaths(
          range.files.flatMap((file) =>
            file.status === "renamed"
              ? [file.filename, file.previous_filename]
              : [file.filename],
          ),
        ),
        windowsLayout: windowsLayout(
          Buffer.from(source.content, "base64").toString("utf8"),
        ),
      };
    }
  } catch {
    // Keep observed failures. Coverage cannot be inferred from missing data.
  }
}

// Never mix jobs from different attempts. Only the scope job's checkout
// and event variables identify the original preview, not refreshed PR refs.
function readAttempt(run, target, resolveScope, diagnoseFailures = true) {
  const { id, run_attempt: attempt } = run;
  assert.ok(validId(id) && validId(attempt));
  const { jobs, total_count } = api(
    `actions/runs/${id}/attempts/${attempt}/jobs`,
  );
  assert.ok(
    jobs.length === total_count && jobs.every((job) => validId(job.id)),
  );
  const logs = (jobId) => {
    try {
      return execFileSync(
        "gh",
        ["api", `repos/{owner}/{repo}/actions/jobs/${jobId}/logs`],
        { encoding: "utf8", stdio: "pipe", maxBuffer: 16 * 1024 * 1024 },
      );
    } catch {
      return "";
    }
  };
  const annotations = (jobId) => {
    try {
      return api("check-runs/" + jobId + "/annotations");
    } catch {
      return [];
    }
  };
  const scope = jobs.find((job) => job.name === "Delivery scope and tooling");
  const detail = diagnoseAttempt({
    run,
    target,
    jobs,
    resolveScope,
    rustCases: trackedRustCases,
    toolSuites: trackedToolSuites,
    logs: (id) => (diagnoseFailures || id === scope?.id ? logs(id) : ""),
    annotations: (id) => (diagnoseFailures ? annotations(id) : []),
  });
  return { detail, jobs, run };
}

// On a known terminal failure only, consult at most the preceding attempt.
// Advisory failures can never suppress the current evidence or trigger CI.
function investigation(selected, target) {
  if (!selected) return;
  const { detail, run, jobs } = selected;
  if (detail.state === "verify-results") return successHint(run, jobs);
  if (
    run.run_attempt < 2 ||
    !detail.coverage ||
    !detail.checkoutVerified ||
    !["runner-unavailable", "engineering-failed"].includes(detail.state)
  )
    return;
  try {
    const prior = api(
      "actions/runs/" + run.id + "/attempts/" + (run.run_attempt - 1),
    );
    if (
      prior.path !== run.path ||
      prior.event !== run.event ||
      prior.head_sha !== run.head_sha ||
      prior.id !== run.id ||
      prior.run_attempt !== run.run_attempt - 1 ||
      prior.status !== "completed"
    )
      return;
    return repeatIssue(selected, readAttempt(prior, target, diagnosticScope));
  } catch {
    return;
  }
}

function diagnose(args) {
  const [, number, attempt] = args;
  const history = args[0] === "--diagnose-run";
  assert.ok(
    args.length === (history ? 3 : 2) &&
      args.slice(1).every((value) => /^[1-9]\d*$/.test(value)),
  );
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
    runs = deliveryRuns(head, number);
  }
  const records = runs.map((run) => readAttempt(run, target, diagnosticScope));
  const attempts = records.map((item) => item.detail);
  const hint = investigation(
    records.find(({ detail }) => !obsoleteAttempt(detail)),
    target,
  );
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
  const summary = summarizeAttempts(attempts);
  const mismatches = target && compareTarget(target);
  // Keep the raw payload differences, including on a recovered run. A
  // checkout can be pending, but cannot be approved until actually observed.
  const stableMetadata =
    mismatches?.length &&
    metadataOnly(mismatches) &&
    target.after.prBase === target.prBase;
  if (stableMetadata && summary.state === "no-current-event") {
    summary.next =
      "当前双亲一致，旧事件没有可用的同次工程。随实质更新取得新事件，按原编号核检出与双端结果，不重跑旧事件。";
  }
  if (mismatches?.length && !stableMetadata) {
    delete summary.selected;
    summary.state = "pr-metadata-mismatch";
    summary.next = "PR 或预览已变化，按当前主线、候选和预览双亲重新核对。";
    for (const detail of summary.attempts) {
      delete detail.cancelled;
      detail.mismatches = [
        ...new Set([...(detail.mismatches ?? []), ...mismatches]),
      ];
      if (detail.state === "verify-results" || detail.state === "follow")
        detail.state = summary.state;
    }
  }
  console.log(
    JSON.stringify(
      {
        target,
        ...(target && { mismatches }),
        ...summary,
        ...(summary.selected && hint && { investigate: hint }),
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
        ? [3, 4].includes(inputs.length) &&
          inputs.slice(0, 3).every((oid) => sha.test(oid))
        : inputs.length === 1 && inputs[0]),
    "Use delivery-pr.mjs --owner-request <PR> <base> <head> <tested merge> [delivery-record.json] or delivery-pr.mjs <PR> <delivery-record.json>.",
  );
  const recordPath = ownerRequest ? inputs[3] : inputs[0];
  const record =
    recordPath === undefined ? null : await readJsonInput(recordPath);
  if (recordPath !== undefined)
    assert.ok(record && typeof record === "object" && !Array.isArray(record));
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
    sha.test(pr.baseRefOid) &&
      api("git/ref/heads/main").object.sha === base &&
      pr.headRefOid === head,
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

  const target = {
    base,
    prBase: pr.baseRefOid,
    head,
    preview: merge,
    parents: integration.parents.map((p) => p.sha),
  };
  const layout = layoutAt(merge);
  let run, metadata, hint;
  for (const candidate of deliveryRuns(head, number)) {
    const { detail, jobs } = readAttempt(
      candidate,
      target,
      () => ({ ...scope, windowsLayout: layout }),
      false,
    );
    if (obsoleteAttempt(detail)) continue;
    assert.ok(
      !detail.coverage?.missing.some((key) => key === "windows"),
      "The required Windows job did not pass for this run.",
    );
    // An unverified, active or failed matching attempt cannot be silently
    // replaced by older green results. Preserve the independent review gate.
    assert.equal(
      detail.state,
      "verify-results",
      "Check the current delivery attempt with --diagnose.",
    );
    if (detail.metadataVerified)
      metadata = { prBase: pr.baseRefOid, eventBase: detail.eventBase };
    hint = successHint(candidate, jobs);
    run = candidate;
    break;
  }
  assert.ok(
    run,
    "No current delivery event. Check the preview with --diagnose.",
  );
  // A successful aggregate job alone cannot prove the Windows job ran.
  // Require the exact, privacy-filtered reports from this attempt.
  for (const windows of scope.windowsNative ? [false, true] : [false]) {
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
  const checked = api(`actions/runs/${run.id}`);
  assert.ok(
    sameDelivery(checked, number, head) &&
      checked.id === run.id &&
      checked.run_attempt === run.run_attempt &&
      checked.status === "completed" &&
      checked.conclusion === "success",
    "Check the current delivery attempt with --diagnose.",
  );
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
      current.baseRefOid === pr.baseRefOid &&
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
        ...(metadata && { metadata }),
        check: checkName,
        branchProtected: branch.protected === true,
        engineeringRunId: run.id,
        engineeringRunAttempt: run.run_attempt,
        ...(hint && { investigate: hint }),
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
            "送批前人工核对同一候选的独审、工程、实机行为原件和自动审查。未提供本地记录时未校验行为。未核实前暂勿批准。",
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
  const category =
    error instanceof MissingObservations || error instanceof ReviewScopeRequired
      ? message
      : [
          "No current delivery event. Check the preview with --diagnose.",
          "Check the current delivery attempt with --diagnose.",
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
