import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  requiredAffectedCommands,
  requiredWindowsAffectedCommands,
  windowsAffectedTests,
} from "./delivery-check.mjs";
import {
  codexReviewProof,
  pullRequestComments,
} from "./delivery-codex-review.mjs";
import { verifyDeliveryPrivateAttestation } from "./delivery-private-attestation.mjs";
import { classifyDeliveryPaths } from "./delivery-scope.mjs";

const sha = /^[0-9a-f]{40}$/;
const workflowPath = ".github/workflows/delivery.yml";
const publisherWorkflow = ".github/workflows/delivery-final.yml";
const publisherWorkflowId = 428841202;
const publisherOwnerId = "244309353";
const leaseAccepted = "farfold-cloud-publisher-lease-accepted";
const engineeringCheck = "Farfold delivery check";
const windowsCheck = "Windows affected engineering checks";
export const finalCheck = "Farfold final delivery";
const privateProofMarker = "<!-- farfold-private-delivery:v1 -->";

const witnessSnapshot = `query($node: ID!) {
  node(id: $node) {
    __typename
    ... on IssueComment {
      id fullDatabaseId body createdAt updatedAt lastEditedAt
      author { __typename ... on User { databaseId } }
      userContentEdits(first: 3) {
        totalCount
        pageInfo { hasNextPage }
        nodes { editedAt deletedAt editor { __typename ... on User { databaseId } } }
      }
    }
  }
}`;

function sameTuple(left, right) {
  return (
    left.base === right.base &&
    left.head === right.head &&
    left.merge === right.merge
  );
}

export function privateEvidenceFor(
  comments,
  target,
  scope,
  run,
  now,
  publicKey,
  graphql,
) {
  if (!scope.product && !scope.governance) return null;
  assert.ok(
    typeof publicKey === "string" && publicKey.trim(),
    "Missing configuration: a trusted custodian public key is required.",
  );
  const witnesses = comments.filter(
    (comment) =>
      comment.author_association === "OWNER" &&
      comment.user?.type === "User" &&
      Number.isSafeInteger(comment.id) &&
      typeof comment.body === "string" &&
      comment.body.startsWith(privateProofMarker + "\n"),
  );
  const [witness] = witnesses;
  assert.ok(
    witnesses.length === 1 && Buffer.byteLength(witness.body) <= 24000,
    "Applicable private evidence or policy assessment needs exactly one authenticated custodian record.",
  );
  const raw = witness.body.slice(privateProofMarker.length).trim();
  const fenced = raw.match(/^```json\s*([\s\S]+?)\s*```$/i);
  let envelope;
  try {
    envelope = JSON.parse(fenced?.[1] ?? raw);
  } catch {
    throw new Error("Private custodian record is not a bounded JSON envelope.");
  }
  const verified = verifyDeliveryPrivateAttestation(envelope, {
    publicKey,
    target,
    scope,
    run,
    now,
    witnessId: witness.id,
  });
  // GitHub records the original body and the new body after the first edit.
  // A signed comment is single-use. Any further edit requires a fresh signed ID.
  assert.ok(
    /^[A-Za-z0-9_+/=-]{3,180}$/.test(witness.node_id ?? ""),
    "Private evidence comment lacks a verifiable node identity.",
  );
  const node = graphql(witnessSnapshot, witness.node_id)?.data?.node;
  const history = node?.userContentEdits;
  const owner = (actor) =>
    actor?.__typename === "User" && actor.databaseId === witness.user.id;
  assert.ok(
    node?.__typename === "IssueComment" &&
      node.id === witness.node_id &&
      node.fullDatabaseId === String(witness.id) &&
      node.body === witness.body &&
      node.createdAt === witness.created_at &&
      node.updatedAt === witness.updated_at &&
      owner(node.author) &&
      history?.totalCount === 2 &&
      history.pageInfo?.hasNextPage === false &&
      history.nodes?.length === 2 &&
      typeof node.lastEditedAt === "string" &&
      history.nodes[0]?.editedAt === node.lastEditedAt &&
      history.nodes[1]?.editedAt === node.createdAt &&
      history.nodes.every(
        (edit) => edit?.deletedAt === null && owner(edit.editor),
      ),
    "Private evidence comment was edited again or its one-time publication could not be verified.",
  );
  return {
    evidenceId: witness.id,
    evidenceDigest: createHash("sha256")
      .update(JSON.stringify(envelope))
      .digest("hex"),
    executionId: verified.executionId,
  };
}

export function githubClient(repo, env, execute = execFileSync) {
  const { FARFOLD_FINAL_PUBLISHER_TOKEN: publisherToken, ...readEnv } = env;
  const appId = Number(env.FARFOLD_FINAL_PUBLISHER_APP_ID);
  assert.ok(
    /^[1-9][0-9]*$/.test(env.FARFOLD_FINAL_PUBLISHER_APP_ID ?? "") &&
      Number.isSafeInteger(appId) &&
      appId !== 15368 &&
      publisherToken?.trim() &&
      publisherToken !== readEnv.GH_TOKEN,
    "Missing configuration: a dedicated final-publisher App and token are required.",
  );
  const writeEnv = { ...readEnv, GH_TOKEN: publisherToken };
  const checks = new Map();

  function run(args, options = {}) {
    try {
      return execute("gh", args, {
        env: readEnv,
        stdio: [
          options.input === undefined ? "ignore" : "pipe",
          "pipe",
          "ignore",
        ],
        maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
        timeout: 30000,
        ...options,
      });
    } catch {
      throw new Error(
        "GitHub API request failed or exceeded its bounded response.",
      );
    }
  }
  const isPublisherCheck = (check, head, key) =>
    Number.isSafeInteger(check?.id) &&
    check.id > 0 &&
    check.head_sha === head &&
    check.name === finalCheck &&
    check.external_id === key &&
    check.app?.id === appId &&
    check.app.slug !== "github-actions";

  function write(method, path, body) {
    return JSON.parse(
      run(
        [
          "api",
          "--method",
          method,
          `repos/${repo}/check-runs${path}`,
          "--input",
          "-",
        ],
        { env: writeEnv, input: JSON.stringify(body), encoding: "utf8" },
      ),
    );
  }

  function uniquePublisherCheck(api, head) {
    // GitHub's ref-level check-run list excludes suites beyond its 1,000-suite window.
    const suites = api(`commits/${head}/check-suites?per_page=1`);
    assert.ok(
      Number.isSafeInteger(suites.total_count) &&
        suites.total_count >= 0 &&
        suites.total_count <= 1000 &&
        Array.isArray(suites.check_suites) &&
        suites.check_suites.length === Math.min(suites.total_count, 1),
      "GitHub cannot confirm a complete check history for this commit.",
    );
    const existing = api(
      `commits/${head}/check-runs?check_name=${encodeURIComponent(finalCheck)}&app_id=${appId}&filter=all&per_page=100`,
    );
    assert.ok(
      Array.isArray(existing.check_runs) &&
        existing.total_count === existing.check_runs.length &&
        existing.total_count <= 1,
      "GitHub did not return a complete, unique result from the dedicated publisher.",
    );
    return existing.check_runs[0];
  }

  function checkState(check) {
    return [
      check.details_url,
      check.status,
      check.conclusion ?? null,
      check.started_at ?? null,
      check.completed_at ?? null,
      check.output?.title ?? null,
      check.output?.summary ?? null,
      check.output?.text ?? null,
      check.output?.annotations_count ?? 0,
    ];
  }

  function verifyPriorPublisherRun(api, existing, serverUrl, target) {
    const prefix = `https://github.com/${repo}/actions/runs/`;
    const priorUrl = existing.details_url;
    const priorId = Number(priorUrl?.slice(prefix.length));
    const currentNumber = Number(env.GITHUB_RUN_NUMBER);
    assert.ok(
      Number.isSafeInteger(priorId) &&
        priorId > 0 &&
        priorUrl === prefix + priorId &&
        serverUrl === prefix + env.GITHUB_RUN_ID &&
        String(priorId) !== env.GITHUB_RUN_ID &&
        Number.isSafeInteger(currentNumber) &&
        currentNumber > 0 &&
        existing.status === "completed" &&
        ["success", "failure"].includes(existing.conclusion),
      "The existing check has no eligible prior publisher run or state.",
    );
    const previous = api(`actions/runs/${priorId}`);
    assert.ok(
      previous?.id === priorId &&
        previous.html_url === priorUrl &&
        previous.path === publisherWorkflow &&
        previous.workflow_id === publisherWorkflowId &&
        previous.event === "workflow_dispatch" &&
        previous.head_branch === "main" &&
        previous.head_sha === target.base &&
        previous.repository?.id === target.repositoryId &&
        previous.head_repository?.id === target.repositoryId &&
        previous.actor?.id === Number(publisherOwnerId) &&
        previous.triggering_actor?.id === Number(publisherOwnerId) &&
        previous.run_attempt === 1 &&
        Number.isSafeInteger(previous.run_number) &&
        previous.run_number > 0 &&
        previous.run_number < currentNumber &&
        previous.status === "completed" &&
        ["success", "failure", "cancelled", "timed_out"].includes(
          previous.conclusion,
        ),
      "The existing check did not come from an earlier completed protected publisher run.",
    );
    verifyPriorPublisherTarget(api, priorId, target);
  }

  function verifyPriorPublisherTarget(api, priorId, target) {
    const { total_count: count, jobs } = api(
      `actions/runs/${priorId}/attempts/1/jobs?per_page=100`,
    );
    assert.ok(
      Array.isArray(jobs) && count === jobs.length && count <= 100,
      "Could not read the earlier protected publisher job list.",
    );
    const matching = jobs.filter(
      (job) => job.name === "Publish final delivery result",
    );
    const [job] = matching;
    assert.ok(
      matching.length === 1 &&
        Number.isSafeInteger(job.id) &&
        job.id > 0 &&
        job.run_id === priorId &&
        job.run_attempt === 1 &&
        job.head_sha === target.base &&
        job.status === "completed",
      "Could not authenticate the earlier protected publishing job.",
    );
    const steps = job.steps?.filter(
      (step) =>
        step.name ===
        "Verify engineering run and authenticated independent review",
    );
    assert.ok(
      steps?.length === 1,
      "The earlier publisher verification step is missing or ambiguous.",
    );
    const start = Date.parse(steps[0].started_at);
    const end = Date.parse(steps[0].completed_at);
    assert.ok(
      Number.isFinite(start) && end >= start,
      "The earlier publisher verification step has no bounded log window.",
    );
    // gh guards raw logs even on a pipe. This read stays bounded and is never printed.
    const log = run(
      [
        "api",
        "--allow-escape-sequences",
        `repos/${repo}/actions/jobs/${job.id}/logs`,
      ],
      { encoding: "utf8", maxBuffer: 512 * 1024 },
    );
    const markerPrefix = `{"event":"${leaseAccepted}",`;
    const acceptance = /"event"\s*:\s*"farfold-cloud-publisher-lease-accepted"/;
    const lines = log.split(/\r?\n/).filter((line) => acceptance.test(line));
    assert.equal(
      lines.length,
      1,
      "The earlier publisher's accepted delivery target is missing or ambiguous.",
    );
    const [line] = lines;
    assert.ok(
      !/[\u0000-\u001f\u007f-\u009f]/u.test(line),
      "The earlier publisher's accepted delivery target contains control characters.",
    );
    const at = line.indexOf(" ");
    const time = Date.parse(line.slice(0, at));
    const payload = line.slice(at + 1);
    assert.ok(
      at > 0 &&
        time >= start &&
        time < end + 1000 &&
        payload.startsWith(markerPrefix),
      "The earlier publisher target was not logged by the protected verification step.",
    );
    const row = JSON.parse(payload);
    assert.ok(
      row.event === leaseAccepted &&
        row.runId === String(priorId) &&
        row.pr === target.number &&
        row.base === target.base &&
        row.head === target.head &&
        row.merge === target.merge &&
        /^[a-f0-9]{64}$/.test(row.digest ?? ""),
      "The earlier protected publisher did not accept this exact delivery target.",
    );
  }

  function updateCheck(api, binding, expected, conclusion, summary) {
    const { head, key, serverUrl } = binding;
    const { id } = expected;
    // The protected workflow serializes its writers. GitHub's check-run PATCH
    // does not offer a conditional update against the state read here.
    const current = uniquePublisherCheck(api, head);
    assert.ok(
      isPublisherCheck(current, head, key) &&
        current.id === id &&
        isDeepStrictEqual(checkState(current), checkState(expected)),
      "Cannot update a publisher check whose owning run or observed state changed.",
    );
    const updated = write("PATCH", `/${id}`, {
      status: "completed",
      conclusion,
      details_url: serverUrl,
      output: { title: finalCheck, summary },
    });
    const confirmed = api(`check-runs/${id}`);
    const listed = uniquePublisherCheck(api, head);
    assert.ok(
      [updated, confirmed, listed].every(
        (check) =>
          isPublisherCheck(check, head, key) &&
          check.id === id &&
          check.details_url === serverUrl &&
          check.status === "completed" &&
          check.conclusion === conclusion &&
          check.output?.title === finalCheck &&
          check.output?.summary === summary &&
          isDeepStrictEqual(checkState(check), checkState(listed)),
      ),
      "GitHub did not confirm the exact requested check result.",
    );
    return listed;
  }

  return {
    api(path) {
      try {
        return JSON.parse(
          run(["api", `repos/${repo}/${path}`], { encoding: "utf8" }),
        );
      } catch {
        throw new Error("Could not read verified data from the GitHub API.");
      }
    },
    graphql(query, node) {
      try {
        const response = JSON.parse(
          run(
            ["api", "graphql", "-f", `query=${query}`, "-f", `node=${node}`],
            {
              encoding: "utf8",
            },
          ),
        );
        assert.ok(!response.errors);
        return response;
      } catch {
        throw new Error(
          "Could not authenticate the current Codex comment editor through GitHub GraphQL.",
        );
      }
    },
    report(artifact, entry) {
      const bytes = run(
        ["api", `repos/${repo}/actions/artifacts/${artifact.id}/zip`],
        { maxBuffer: 96 * 1024 },
      );
      assert.equal(
        artifact.digest,
        `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
        "Engineering artifact archive digest does not match GitHub metadata.",
      );
      const directory = mkdtempSync(join(tmpdir(), "farfold-final-"));
      try {
        const archive = join(directory, "report.zip");
        writeFileSync(archive, bytes, { mode: 0o600 });
        const unzip = (flag, ...rest) =>
          execFileSync("unzip", [flag, archive, ...rest], {
            encoding: "utf8",
            env: readEnv,
            stdio: ["ignore", "pipe", "ignore"],
            maxBuffer: 64 * 1024,
            timeout: 5000,
          });
        assert.ok(
          unzip("-Z1").trim() === entry,
          "Unexpected engineering artifact contents.",
        );
        return JSON.parse(unzip("-p", entry));
      } catch {
        throw new Error(
          "Engineering artifact is not a bounded, standalone JSON report.",
        );
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
    startCheck(head, serverUrl, key, target) {
      assert.ok(sha.test(head), "Refusing to publish without an exact commit.");
      const existing = uniquePublisherCheck(this.api, head);
      assert.ok(
        !existing ||
          (isPublisherCheck(existing, head, key) && !checks.has(existing.id)),
        "The existing dedicated check belongs to a different delivery.",
      );
      const binding = { head, key, serverUrl };
      // Reuse the same check ID. Claim it as a failure before reading evidence
      // so a previous green cannot survive an interrupted recheck.
      let check;
      if (existing) {
        verifyPriorPublisherRun(this.api, existing, serverUrl, target);
        check = updateCheck(
          this.api,
          binding,
          existing,
          "failure",
          "Rechecking current delivery evidence. The previous approval is no longer effective.",
        );
      } else {
        check = write("POST", "", {
          name: finalCheck,
          head_sha: head,
          status: "in_progress",
          details_url: serverUrl,
          external_id: key,
        });
      }
      assert.ok(
        isPublisherCheck(check, head, key) &&
          check.details_url === serverUrl &&
          !checks.has(check.id) &&
          (existing ||
            (check.status === "in_progress" && check.conclusion == null)),
        "GitHub did not return the exact check from the configured publisher App.",
      );
      checks.set(check.id, { binding, current: check });
      return check.id;
    },
    finishCheck(id, conclusion, summary) {
      const check = checks.get(id);
      assert.ok(
        check && check.current.details_url === check.binding.serverUrl,
        "Cannot update a check that this workflow run does not own.",
      );
      check.current = updateCheck(
        this.api,
        check.binding,
        check.current,
        conclusion,
        summary,
      );
    },
  };
}

export function targetFor(api, pr, trustedBase, repositoryId) {
  const pull = api(`pulls/${pr}`);
  const { base, head, merge_commit_sha: merge } = pull;
  assert.ok(
    pull.number === pr &&
      pull.state === "open" &&
      !pull.draft &&
      base?.ref === "main" &&
      base.repo?.id === repositoryId &&
      base.sha === trustedBase &&
      sha.test(head?.sha ?? "") &&
      sha.test(merge ?? "") &&
      pull.mergeable !== false &&
      Number.isSafeInteger(head.repo?.id) &&
      Number.isSafeInteger(pull.user?.id),
    "Expected an open, ready PR with a current trusted main and GitHub merge preview.",
  );
  const integration = api(`git/commits/${merge}`);
  const headCommit = api(`git/commits/${head.sha}`);
  assert.ok(
    integration.sha === merge &&
      integration.parents?.length === 2 &&
      integration.parents[0].sha === base.sha &&
      integration.parents[1].sha === head.sha &&
      headCommit.sha === head.sha &&
      sha.test(integration.tree?.sha ?? "") &&
      sha.test(headCommit.tree?.sha ?? ""),
    "Current merge preview or candidate tree does not match the base and head.",
  );
  return {
    number: pr,
    base: base.sha,
    head: head.sha,
    merge,
    headRepo: head.repo.id,
    headTree: headCommit.tree.sha,
    mergeTree: integration.tree.sha,
    author: pull.user.id,
    createdAt: pull.created_at,
    previewCreatedAt: integration.committer?.date,
    repositoryId,
  };
}

function latestEngineeringRun(api, target) {
  const currentWorkflow = api("actions/workflows/delivery.yml");
  const runList = api(
    `actions/workflows/delivery.yml/runs?event=pull_request&head_sha=${target.head}&per_page=100`,
  );
  const run = runList.workflow_runs.find(
    (entry) =>
      entry.workflow_id === currentWorkflow.id &&
      entry.path === workflowPath &&
      entry.event === "pull_request" &&
      entry.repository?.id === target.repositoryId &&
      entry.head_repository?.id === target.headRepo &&
      entry.head_sha === target.head &&
      entry.pull_requests?.some(({ number }) => number === target.number),
  );
  assert.ok(
    Number.isSafeInteger(run?.id) &&
      Number.isSafeInteger(run?.run_attempt) &&
      run.status === "completed" &&
      run.conclusion === "success",
    "Current PR needs a successful engineering workflow attempt.",
  );
  return run;
}

function engineeringProof(client, target, scope) {
  const { api } = client;
  const run = latestEngineeringRun(api, target);
  const jobList = api(
    `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`,
  );
  assert.ok(
    jobList.jobs.some(
      ({ name, head_sha, status, conclusion }) =>
        name === engineeringCheck &&
        head_sha === target.head &&
        status === "completed" &&
        conclusion === "success",
    ),
    "Matching engineering aggregate job did not pass.",
  );
  const artifactList = api(`actions/runs/${run.id}/artifacts?per_page=100`);
  const affected = engineeringArtifact(
    client,
    artifactList,
    run,
    target,
    "delivery-checks",
    "affected",
  );
  const commands = new Set(
    affected.results.map(({ command }) => JSON.stringify(command)),
  );
  assert.ok(
    requiredAffectedCommands(scope, target.base, target.merge).every(
      (command) => commands.has(JSON.stringify(command)),
    ),
    "Engineering report omitted a required affected-scope check.",
  );
  if (scope.windowsNative) {
    assert.ok(
      jobList.jobs.some(
        ({ name, head_sha, status, conclusion }) =>
          name === windowsCheck &&
          head_sha === target.head &&
          status === "completed" &&
          conclusion === "success",
      ),
      "Affected Windows engineering job did not pass.",
    );
    const report = engineeringArtifact(
      client,
      artifactList,
      run,
      target,
      "delivery-windows",
      "affected-windows",
    );
    assert.ok(
      report.platform === "win32-x64" &&
        JSON.stringify(report.results.map(({ command }) => command)) ===
          JSON.stringify(
            requiredWindowsAffectedCommands(target.base, target.merge),
          ) &&
        report.results.every(
          ({ signal, error }) => signal === null && error === null,
        ) &&
        Array.isArray(report.tests) &&
        report.tests.length === windowsAffectedTests.length &&
        report.tests.every(
          ({ name, passed, failed, ignored }, i) =>
            name === windowsAffectedTests[i] &&
            passed === 1 &&
            failed === 0 &&
            ignored === 0,
        ),
      "Windows engineering report omitted required native commands or test outcomes.",
    );
  }
  return run;
}

function engineeringArtifact(client, artifactList, run, target, name, mode) {
  const matches = artifactList.artifacts.filter(
    ({ name: label }) => label === `${name}-${run.run_attempt}`,
  );
  const [artifact] = matches;
  assert.ok(
    matches.length === 1 &&
      Number.isSafeInteger(artifact.id) &&
      artifact.workflow_run?.id === run.id &&
      artifact.expired === false &&
      artifact.size_in_bytes > 0 &&
      artifact.size_in_bytes <= 64 * 1024 &&
      typeof artifact.digest === "string" &&
      /^sha256:[0-9a-f]{64}$/.test(artifact.digest),
    "Engineering attempt must have one current bounded report artifact for each affected platform.",
  );
  const report = client.report(artifact, `${name}.json`);
  assert.ok(
    report.mode === mode &&
      report.head === target.merge &&
      report.base === target.base &&
      report.inputsStable === true &&
      Array.isArray(report.results) &&
      report.results.length > 0 &&
      report.results.every(({ exitCode }) => exitCode === 0),
    "Engineering report did not pass on this exact merge preview and base.",
  );
  return report;
}

function inspectScope(api, target) {
  // Scope the exact tested tree against its current parent, not the PR's
  // displayed merge-base diff. GitHub caps the compare file list at 300 even
  // when commit pagination is available.
  const comparison = api(`compare/${target.base}...${target.merge}`);
  const { files } = comparison;
  assert.ok(
    comparison.base_commit?.sha === target.base &&
      comparison.merge_base_commit?.sha === target.base &&
      Array.isArray(files) &&
      files.length > 0 &&
      files.length < 300,
    "GitHub did not provide a complete exact merge-preview file list.",
  );
  const paths = files.flatMap(({ filename, previous_filename, status }) => {
    assert.ok(
      typeof filename === "string" &&
        filename.length > 0 &&
        (!["renamed", "copied"].includes(status) ||
          (typeof previous_filename === "string" &&
            previous_filename.length > 0)),
      "GitHub change did not include all required file paths.",
    );
    return previous_filename ? [filename, previous_filename] : [filename];
  });
  return classifyDeliveryPaths(paths);
}

function deliveryProof(client, target, scope, run, now) {
  const comments = pullRequestComments(client.api, target.number);
  const review = codexReviewProof(
    client.api,
    client.graphql,
    comments,
    target,
    run,
    now,
  );
  const evidence = privateEvidenceFor(
    comments,
    target,
    scope,
    run,
    now,
    client.publicKey,
    client.graphql,
  );
  return { review, evidence };
}

export function verifyFinalDelivery(client, target, now = Date.now()) {
  const scope = inspectScope(client.api, target);
  const run = engineeringProof(client, target, scope);
  const proof = deliveryProof(client, target, scope, run, now);
  return { scope, runId: run.id, runAttempt: run.run_attempt, ...proof };
}

export function publisherDispatch(env, event) {
  const repository = "KPGH-FJ/farfold";
  const owner = "KPGH-FJ";
  const ownerId = publisherOwnerId;
  const repositoryId = "1348426218";
  const main = "refs/heads/main";
  assert.ok(
    env.GITHUB_REPOSITORY === repository &&
      env.GITHUB_REPOSITORY_ID === repositoryId &&
      env.GITHUB_REF === main &&
      env.GITHUB_REF_PROTECTED === "true" &&
      env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
      env.GITHUB_RUN_ATTEMPT === "1" &&
      env.GITHUB_ACTOR === owner &&
      env.GITHUB_ACTOR_ID === ownerId &&
      env.GITHUB_TRIGGERING_ACTOR === owner &&
      env.GITHUB_WORKFLOW_REF ===
        `${repository}/${publisherWorkflow}@${main}` &&
      sha.test(env.GITHUB_SHA ?? "") &&
      env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA &&
      /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID ?? "") &&
      ["main", main].includes(event?.ref) &&
      event.repository?.full_name === repository &&
      event.repository.id === Number(repositoryId) &&
      event.sender?.login === owner &&
      event.sender.id === Number(ownerId) &&
      event.sender.type === "User",
    "Final delivery publication requires the repository owner's first dispatch from protected main.",
  );
  const raw = event.inputs?.pr_number;
  const digest = event.inputs?.lease_digest;
  const number = Number(raw);
  assert.ok(
    typeof raw === "string" &&
      /^[1-9][0-9]*$/.test(raw) &&
      Number.isSafeInteger(number),
    "Supply the exact pull request number.",
  );
  assert.ok(
    typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest),
    "Supply the SHA-256 digest of the protected publisher lease.",
  );
  return { number, digest };
}

export function finalCheckEnforcement(rules, publisherAppId) {
  assert.ok(
    Array.isArray(rules),
    "GitHub did not return the effective main rules.",
  );
  const named = rules.flatMap((rule) =>
    rule.type === "required_status_checks"
      ? (rule.parameters?.required_status_checks ?? [])
          .filter((check) => check.context === finalCheck)
          .map((check) => ({
            id: check.integration_id,
            strict: rule.parameters.strict_required_status_checks_policy,
          }))
      : [],
  );
  return named.length === 1 &&
    named[0].id === publisherAppId &&
    named[0].strict === true
    ? "required"
    : "advisory";
}

export function publishFinalDelivery(client, target, serverUrl, verifyCurrent) {
  const { repositoryId, number, base, head, merge } = target;
  const key = `farfold:${repositoryId}:${number}:${base}:${head}:${merge}`;
  const checks = [];
  try {
    let startError;
    for (const commit of [head, merge]) {
      try {
        checks.push(client.startCheck(commit, serverUrl, key, target));
      } catch (error) {
        startError ??= error;
      }
    }
    if (startError) throw startError;
    const result = verifyCurrent();
    const summary = JSON.stringify({
      decision: "verified",
      repositoryId,
      pr: number,
      base,
      head,
      merge,
      runId: result.runId,
      runAttempt: result.runAttempt,
      reviewDigest: result.review.reviewDigest,
      evidenceDigest: result.evidence?.evidenceDigest ?? null,
      enforcement: result.enforcement,
    });
    for (const check of checks.toReversed()) {
      client.finishCheck(check, "success", summary);
    }
    return result;
  } catch (error) {
    const unconfirmed = [];
    for (const check of checks) {
      try {
        client.finishCheck(
          check,
          "failure",
          "Final delivery requirements are not satisfied. See workflow log.",
        );
      } catch {
        unconfirmed.push(check);
      }
    }
    if (checks.length !== 2 || unconfirmed.length > 0) {
      throw new Error(
        "Final delivery blocked, but GitHub did not confirm failure on both exact checks.",
        { cause: error },
      );
    }
    console.error(
      "GitHub confirmed both exact final delivery checks are failing.",
    );
    throw error;
  }
}

export function leasedPublisherCredential(raw, number, base, now = Date.now()) {
  assert.ok(raw, "A protected short-lived publisher lease is required.");
  let lease;
  try {
    lease = JSON.parse(raw);
  } catch {
    throw new Error("The protected publisher lease is malformed.");
  }
  assert.ok(
    lease &&
      typeof lease === "object" &&
      Object.keys(lease).sort().join(",") ===
        "base,expiresAt,head,merge,pr,token" &&
      lease.pr === number &&
      lease.base === base &&
      sha.test(lease.base ?? "") &&
      sha.test(lease.head ?? "") &&
      sha.test(lease.merge ?? "") &&
      new Set([lease.base, lease.head, lease.merge]).size === 3 &&
      typeof lease.token === "string" &&
      /^ghs_[A-Za-z0-9_.-]{20,4096}$/.test(lease.token),
    "The protected publisher lease does not match this PR and main.",
  );
  assert.ok(
    typeof lease.expiresAt === "string" &&
      Date.parse(lease.expiresAt) > now &&
      Date.parse(lease.expiresAt) <= now + 60 * 60 * 1000 + 60 * 1000,
    "The protected publisher lease is expired or has an invalid lifetime.",
  );
  return lease;
}

export function boundPublisherLease(
  raw,
  digest,
  number,
  base,
  now = Date.now(),
) {
  assert.ok(
    typeof raw === "string" && raw.length > 0,
    "A protected short-lived publisher lease is required.",
  );
  assert.equal(
    createHash("sha256").update(raw, "utf8").digest("hex"),
    digest,
    "The supplied lease does not match this protected dispatch.",
  );
  return leasedPublisherCredential(raw, number, base, now);
}

function main(env) {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const { number, digest } = publisherDispatch(env, event);
  const {
    GITHUB_REPOSITORY: repo,
    GITHUB_SHA: base,
    GITHUB_RUN_ID: runId,
  } = env;
  const { FARFOLD_FINAL_PUBLISHER_LEASE: rawLease, ...verifyEnv } = env;
  const lease = boundPublisherLease(rawLease, digest, number, base);
  const client = {
    ...githubClient(repo, {
      ...verifyEnv,
      FARFOLD_FINAL_PUBLISHER_TOKEN: lease.token,
    }),
    publicKey: env.FARFOLD_PRIVATE_EVIDENCE_PUBLIC_KEY,
  };
  const snapshot = () =>
    targetFor(client.api, number, base, event.repository.id);
  const serverUrl = `https://github.com/${repo}/actions/runs/${runId}`;
  let target;
  try {
    target = snapshot();
    assert.ok(
      lease.head === target.head && lease.merge === target.merge,
      "The protected publisher lease is for a different head or merge preview.",
    );
  } catch (error) {
    throw new Error(
      "Final delivery was not verified. The exact current PR tuple could not be resolved, so no withdrawal was confirmed.",
      { cause: error },
    );
  }
  console.log(
    JSON.stringify({
      event: leaseAccepted,
      pr: number,
      digest,
      runId,
      base: target.base,
      head: target.head,
      merge: target.merge,
    }),
  );
  const result = publishFinalDelivery(client, target, serverUrl, () => {
    const result = verifyFinalDelivery(client, target);
    assert.ok(
      sameTuple(target, snapshot()),
      "The PR changed during final verification.",
    );
    const branch = client.api("git/ref/heads/main");
    assert.ok(
      branch.object?.sha === base,
      "main changed during final verification.",
    );
    const currentRun = latestEngineeringRun(client.api, target);
    assert.ok(
      currentRun.id === result.runId &&
        currentRun.run_attempt === result.runAttempt,
      "Engineering workflow changed during final verification.",
    );
    const current = deliveryProof(
      client,
      target,
      result.scope,
      currentRun,
      Date.now(),
    );
    assert.ok(
      current.review.reviewDigest === result.review.reviewDigest &&
        current.evidence?.evidenceDigest === result.evidence?.evidenceDigest,
      "Independent review or private evidence changed during final verification.",
    );
    assert.ok(
      Date.parse(lease.expiresAt) > Date.now(),
      "The protected publisher lease expired during final verification.",
    );
    const enforcement = finalCheckEnforcement(
      client.api("rules/branches/main?per_page=100"),
      Number(env.FARFOLD_FINAL_PUBLISHER_APP_ID),
    );
    return { ...result, enforcement };
  });
  console.log(
    JSON.stringify({
      decision: "verified",
      candidate: target.head,
      target: target.merge,
      pr: number,
      ...result,
    }),
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main(process.env);
  } catch (error) {
    console.error(
      error instanceof SyntaxError || error instanceof TypeError
        ? "Final delivery evidence or GitHub metadata is malformed."
        : error.message,
    );
    process.exitCode = 1;
  }
}
