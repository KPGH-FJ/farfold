import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  constants,
  closeSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  appId,
  custody,
  repository,
  repositoryId,
  withCheckWriter,
} from "./delivery-app-transport.mjs";

const api = "https://api.github.com";
const repoPath = "repos/" + repository;
const ownerId = 244309353;
const envName = "farfold-final-publisher";
const envPath = "environments/" + envName;
const leaseName = "FARFOLD_FINAL_PUBLISHER_LEASE";
const originalKey = "FARFOLD_FINAL_PUBLISHER_PRIVATE_KEY";
const workflowFile = "delivery-final.yml";
const workflowPath = ".github/workflows/" + workflowFile;
const jobName = "Publish final delivery result";
const checkName = "Farfold final delivery";
const ghSha256 =
  "2216d48b34858d5b4b13daad2c9e9c46f8c8952476646e1fb367e864074608e8";
const checkScope = Object.freeze({ checks: "write", contents: "read" });
const oid = /^[a-f0-9]{40}$/;
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Translate only the existing credential helper's trusted GET/POST/DELETE operations.
// No authorization strings, response bodies or subprocess stderr enter diagnostics.
function makeIssuanceReader(fetcher, observe) {
  return async (auth, path, options = {}) => {
    const { method = "GET", status = 200, body } = options;
    const mint =
      method === "POST" &&
      /^\/app\/installations\/[1-9][0-9]*\/access_tokens$/.test(path);
    const allowed =
      (method === "GET" &&
        [
          "/app",
          "/" + repoPath + "/installation",
          "/installation/repositories?per_page=2",
        ].includes(path)) ||
      mint ||
      (method === "DELETE" && path === "/installation/token");
    assert.ok(allowed, "Unexpected credential API operation.");
    if (mint)
      assert.deepEqual(body, {
        repository_ids: [repositoryId],
        permissions: checkScope,
      });
    let response;
    try {
      response = await fetcher(api + path, {
        method,
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(25_000),
        headers: {
          accept: "application/vnd.github+json",
          authorization: "Bearer " + auth,
          "content-type": "application/json",
          "user-agent": "Farfold-protected-cloud-lease",
          "x-github-api-version": "2022-11-28",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new Error("GitHub credential API request failed.");
    }
    if (response.status !== status) {
      await response.body?.cancel();
      throw new Error(
        "GitHub credential API did not confirm " +
          method +
          " (HTTP " +
          response.status +
          ").",
      );
    }
    if (status === 204) return null;
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("GitHub credential API returned an unreadable record.");
    }
    if (mint) observe(result);
    return result;
  };
}

export async function withValidatedCloudCredential(
  use,
  {
    fetcher = fetch,
    credential = withCheckWriter,
    credentialDependencies = {},
  } = {},
) {
  let issued;
  const get = makeIssuanceReader(fetcher, (record) => {
    assert.ok(!issued, "The cloud issuer may mint only one check credential.");
    issued = {
      token: record.token,
      expiresAt: record.expires_at,
      permissions: record.permissions,
    };
  });
  try {
    // The callback only runs after the existing helper validates real GitHub App,
    // installation, exact returned permissions, expiration and repository membership.
    return await credential(
      () => {
        assert.ok(
          issued && /^ghs_[A-Za-z0-9_.-]{20,4096}$/.test(issued.token),
          "The validated issuance did not provide a supported installation token.",
        );
        const { metadata, ...actual } = issued.permissions ?? {};
        assert.deepEqual(actual, checkScope);
        assert.ok(metadata === undefined || metadata === "read");
        return use(issued);
      },
      { ...credentialDependencies, get },
    );
  } finally {
    if (issued) delete issued.token;
  }
}

function complete(page, field) {
  assert.ok(
    Array.isArray(page?.[field]) &&
      page.total_count === page[field].length &&
      page.total_count < 100,
    "GitHub returned an incomplete " + field + " listing.",
  );
  return page[field];
}

function readEnvironmentSecret(github) {
  const envSecrets = complete(
    github.read(envPath + "/secrets?per_page=100"),
    "secrets",
  );
  const matches = envSecrets.filter(({ name }) => name === leaseName);
  assert.ok(
    matches.length <= 1,
    "The Environment secret listing is ambiguous.",
  );
  return matches[0] ?? null;
}

function sameSecret(a, b) {
  return (
    a?.name === leaseName &&
    b?.name === leaseName &&
    a.created_at === b.created_at &&
    a.updated_at === b.updated_at
  );
}

function validateTarget(target) {
  const { pr, base, head, merge } = target ?? {};
  assert.ok(
    positive(pr) &&
      [base, head, merge].every((sha) => oid.test(sha ?? "")) &&
      new Set([base, head, merge]).size === 3,
    "Expected one exact authorized PR, base, head and merge preview.",
  );
  return { pr, base, head, merge };
}

function verifyCurrentTarget(github, target) {
  const pull = github.read("pulls/" + target.pr);
  const ref = github.read("git/ref/heads/main");
  assert.ok(
    ref.ref === "refs/heads/main" &&
      ref.object?.sha === target.base &&
      pull.number === target.pr &&
      pull.state === "open" &&
      !pull.draft &&
      pull.merged === false &&
      pull.base?.ref === "main" &&
      pull.base.repo?.id === repositoryId &&
      pull.base.sha === target.base &&
      pull.head?.repo?.id === repositoryId &&
      pull.head.sha === target.head &&
      pull.merge_commit_sha === target.merge,
    "The current GitHub PR, main or merge preview differs from the authorized lease tuple.",
  );
}

function verifyPublisherInputs(github, target) {
  const user = github.owner();
  const repo = github.read("");
  assert.ok(
    user.id === ownerId &&
      user.login === "KPGH-FJ" &&
      repo.id === repositoryId &&
      repo.full_name === repository &&
      repo.default_branch === "main" &&
      repo.permissions?.admin === true,
    "The protected publisher needs the enrolled repository owner.",
  );
  verifyCurrentTarget(github, target);
  const commit = github.read("git/commits/" + target.merge);
  assert.equal(commit.sha, target.merge);
  assert.deepEqual(
    commit.parents?.map(({ sha }) => sha),
    [target.base, target.head],
    "GitHub did not publish an exact merge preview.",
  );
  const workflow = github.read("actions/workflows/" + workflowFile);
  assert.ok(
    positive(workflow.id) &&
      workflow.path === workflowPath &&
      workflow.state === "active",
    "The exact publisher workflow is unavailable.",
  );
  const source = github.read(
    "contents/" + workflowPath + "?ref=" + target.base,
  );
  const workflowBytes = Buffer.from(source.content ?? "", "base64");
  assert.ok(
    source.type === "file" &&
      source.path === workflowPath &&
      source.encoding === "base64" &&
      workflowBytes.length > 0 &&
      workflowBytes.length < 32 * 1024 &&
      createHash("sha1")
        .update("blob " + workflowBytes.length + "\0")
        .update(workflowBytes)
        .digest("hex") === source.sha &&
      /^\s+lease_digest:\s*$/m.test(workflowBytes.toString("utf8")) &&
      workflowBytes.includes(Buffer.from("environment: " + envName)),
    "The protected main does not contain the lease-bound publisher.",
  );
  const environment = github.read(envPath);
  assert.ok(environment.name === envName && positive(environment.id));
  assert.deepEqual(environment.deployment_branch_policy, {
    protected_branches: false,
    custom_branch_policies: true,
  });
  assert.deepEqual(
    environment.protection_rules?.map(({ type }) => type),
    ["branch_policy"],
  );
  const branches = complete(
    github.read(envPath + "/deployment-branch-policies?per_page=100"),
    "branch_policies",
  );
  assert.ok(
    branches.length === 1 &&
      branches[0].type === "branch" &&
      branches[0].name === "main" &&
      positive(branches[0].id),
    "Only the Branch main deployment policy may read the cloud credential.",
  );
  const app = github.read(
    envPath + "/variables/FARFOLD_FINAL_PUBLISHER_APP_ID",
  );
  assert.ok(
    app.name === "FARFOLD_FINAL_PUBLISHER_APP_ID" &&
      app.value === String(appId),
    "The enrolled publishing App changed.",
  );
  const repoSecrets = complete(
    github.read("actions/secrets?per_page=100"),
    "secrets",
  );
  assert.ok(
    repoSecrets.every(({ name }) => name !== leaseName && name !== originalKey),
    "Repository-level publisher credentials are not permitted.",
  );
  const envSecrets = complete(
    github.read(envPath + "/secrets?per_page=100"),
    "secrets",
  );
  assert.ok(
    envSecrets.every(({ name }) => name !== originalKey),
    "A long-lived publisher credential exists in the cloud.",
  );
  assert.ok(
    envSecrets.every(({ name }) => name !== leaseName),
    "An existing Environment lease is occupied.",
  );
  return {
    workflowId: workflow.id,
    workflowBlob: source.sha,
    environmentId: environment.id,
    branchPolicyId: branches[0].id,
  };
}

function validateRun(run, target, workflowId, id) {
  assert.ok(
    run?.id === id &&
      run.workflow_id === workflowId &&
      run.event === "workflow_dispatch" &&
      run.path === workflowPath &&
      run.head_branch === "main" &&
      run.head_sha === target.base &&
      run.actor?.id === ownerId &&
      run.triggering_actor?.id === ownerId &&
      run.run_attempt === 1 &&
      run.repository?.id === repositoryId &&
      run.head_repository?.id === repositoryId,
    "The exact main-only owner workflow run could not be authenticated.",
  );
}

export function verifyHostedChecks(read, target, receipt) {
  assert.ok(
    Number.isSafeInteger(receipt.runId) &&
      receipt.runId > 0 &&
      ["success", "failure"].includes(receipt.conclusion),
    "The exact hosted run must have a success or failure conclusion.",
  );
  const link =
    "https://github.com/" + repository + "/actions/runs/" + receipt.runId;
  const key = `farfold:${repositoryId}:${target.pr}:${target.base}:${target.head}:${target.merge}`;
  const checkIDs = [target.head, target.merge].map((sha) => {
    // GitHub only searches the 1,000 most recent check suites for a ref's checks.
    const suites = read("commits/" + sha + "/check-suites?per_page=1");
    assert.ok(
      Number.isSafeInteger(suites?.total_count) &&
        suites.total_count >= 0 &&
        suites.total_count <= 1000 &&
        Array.isArray(suites.check_suites) &&
        suites.check_suites.length === Math.min(suites.total_count, 1),
      "The complete hosted check suite range cannot be verified.",
    );
    const listing = read(
      "commits/" +
        sha +
        "/check-runs?filter=all&app_id=" +
        appId +
        "&check_name=" +
        encodeURIComponent(checkName) +
        "&per_page=100",
    );
    const rows = complete(listing, "check_runs");
    assert.ok(rows.length === 1, "Missing or ambiguous hosted Farfold check.");
    const [candidate] = rows;
    assert.ok(Number.isSafeInteger(candidate.id) && candidate.id > 0);
    const exact = read("check-runs/" + candidate.id);
    assert.ok(
      [candidate, exact].every(
        (check) =>
          check.id === candidate.id &&
          check.head_sha === sha &&
          check.name === checkName &&
          check.app?.id === appId &&
          check.external_id === key &&
          check.details_url === link &&
          check.status === "completed" &&
          check.conclusion === receipt.conclusion,
      ),
      "The protected hosted check does not bind this run, App and candidate.",
    );
    return { id: candidate.id, sha, conclusion: exact.conclusion };
  });
  assert.notEqual(checkIDs[0].id, checkIDs[1].id);
  return checkIDs;
}

async function readConfirmedRun(
  github,
  target,
  workflowId,
  runId,
  leaseDigest,
  deadline,
  clock,
  wait,
) {
  while (clock() < deadline) {
    const run = github.read("actions/runs/" + runId);
    validateRun(run, target, workflowId, runId);
    if (run.status === "completed") {
      assert.ok(
        ["success", "failure"].includes(run.conclusion),
        "The exact hosted run did not record a success or failure conclusion.",
      );
      const jobs = complete(
        github.read("actions/runs/" + runId + "/attempts/1/jobs?per_page=100"),
        "jobs",
      );
      const matched = jobs.filter(({ name }) => name === jobName);
      assert.ok(
        matched.length === 1,
        "The exact publisher job is missing or ambiguous.",
      );
      const [job] = matched;
      assert.ok(
        positive(job.id) &&
          job.run_id === runId &&
          job.run_attempt === 1 &&
          job.head_sha === target.base &&
          job.status === "completed" &&
          job.conclusion === run.conclusion,
        "The publisher job does not match the protected run.",
      );
      const marker = JSON.stringify({
        event: "farfold-cloud-publisher-lease-accepted",
        pr: target.pr,
        digest: leaseDigest,
        runId: String(runId),
        base: target.base,
        head: target.head,
        merge: target.merge,
      });
      const log = github.log(job.id);
      const markerEvents = log.match(
        /"event"\s*:\s*"farfold-cloud-publisher-lease-accepted"/g,
      );
      assert.ok(
        markerEvents?.length === 1 &&
          log.split(/\r?\n/).some((line) => line.endsWith(marker)),
        "The protected cloud job did not confirm one exact lease digest, run and target tuple.",
      );
      const terminal = {
        runId,
        runAttempt: 1,
        jobId: job.id,
        conclusion: run.conclusion,
      };
      return {
        ...terminal,
        checks: verifyHostedChecks(github.read, target, terminal),
      };
    }
    await wait(4_000);
  }
  throw Error(
    "The exact cloud publication was not confirmed before the issuer deadline.",
  );
}

function observeSecret(github) {
  try {
    const metadata = readEnvironmentSecret(github);
    return { observation: metadata ? "present" : "absent", metadata };
  } catch {
    return { observation: "unavailable" };
  }
}

function confirmedOwnedSecret(metadata, started, now) {
  if (!sameSecret(metadata, metadata)) return false;
  const updated = Date.parse(metadata.updated_at);
  return (
    metadata.created_at === metadata.updated_at &&
    updated >= started - 60_000 &&
    updated <= now + 60_000
  );
}

function removeOwnedSecret(github, owned, retain) {
  const before = observeSecret(github);
  if (before.observation === "absent") return;
  if (!sameSecret(owned, before.metadata)) {
    retain("cleanup-ownership-unconfirmed", before.observation);
    throw Error(
      "The Environment lease metadata changed or could not be read. No secret was deleted.",
    );
  }
  retain("delete-attempting", before.observation);
  let acknowledged = false;
  try {
    github.deleteSecret();
    acknowledged = true;
  } catch {
    // A failed client operation does not prove that GitHub did not receive it.
  }
  const after = observeSecret(github);
  if (!acknowledged || after.observation !== "absent") {
    retain("cleanup-unconfirmed", after.observation);
    throw Error(
      "GitHub did not confirm deletion and readback of the issuer Environment secret.",
    );
  }
}

async function publishLease(
  github,
  target,
  bound,
  credential,
  clock,
  wait,
  lifecycle,
) {
  const { token, expiresAt, permissions } = credential;
  const started = clock();
  const expires = Date.parse(expiresAt);
  assert.ok(
    expires > started && expires <= started + 3_660_000,
    "Unexpected GitHub installation token expiry.",
  );
  const rawLease = JSON.stringify({
    base: target.base,
    expiresAt,
    head: target.head,
    merge: target.merge,
    pr: target.pr,
    token,
  });
  const leaseDigest = digest(rawLease);
  const retain = (phase, observation) =>
    lifecycle.hold({ leaseDigest, expiresAt, phase, observation });
  assert.equal(
    readEnvironmentSecret(github),
    null,
    "An Environment lease appeared before upload.",
  );
  retain("upload-attempting", "absent");
  let acknowledged = false;
  try {
    github.putSecret(rawLease);
    acknowledged = true;
  } catch {
    // Even if the caller saw an error, GitHub may still store the lease.
  }
  const observed = observeSecret(github);
  const owned = observed.metadata;
  if (!acknowledged || !confirmedOwnedSecret(owned, started, clock())) {
    retain(
      acknowledged ? "upload-ownership-unconfirmed" : "upload-unconfirmed",
      observed.observation,
    );
    throw Error(
      "GitHub did not confirm upload and ownership of the Environment lease. No workflow was dispatched or secret deleted.",
    );
  }
  retain("owned-secret", observed.observation);
  let publicationError;
  try {
    const result = github.dispatch(bound.workflowId, {
      ref: "main",
      inputs: {
        pr_number: String(target.pr),
        lease_digest: leaseDigest,
      },
    });
    assert.ok(
      positive(result.workflow_run_id) &&
        result.run_url ===
          api + "/" + repoPath + "/actions/runs/" + result.workflow_run_id,
      "GitHub did not return the exact dispatch run ID. Do not repeat an ambiguous dispatch.",
    );
    const verified = await readConfirmedRun(
      github,
      target,
      bound.workflowId,
      result.workflow_run_id,
      leaseDigest,
      Math.min(started + 12 * 60_000, expires),
      clock,
      wait,
    );
    return {
      event: "farfold-cloud-publisher-lease-verified",
      repository,
      repositoryId,
      appId,
      target,
      ...bound,
      leaseDigest,
      expiresAt,
      permissions,
      ...verified,
    };
  } catch (error) {
    publicationError = error;
    throw error;
  } finally {
    try {
      removeOwnedSecret(github, owned, retain);
      lifecycle.confirmRemoved();
    } catch (cleanupError) {
      if (!publicationError) throw cleanupError;
      throw new AggregateError(
        [publicationError, cleanupError],
        "Publication also failed. " + cleanupError.message,
      );
    }
  }
}

export async function runCloudPublisherLease(
  target,
  {
    github,
    lock,
    credential = withValidatedCloudCredential,
    clock = Date.now,
    wait = sleep,
  } = {},
) {
  const exact = validateTarget(target);
  return lock(async ({ hold, release }) => {
    const bound = verifyPublisherInputs(github, exact);
    let marker;
    let secretRemoved = false;
    const lifecycle = {
      hold(details) {
        marker = {
          schemaVersion: 1,
          environment: envName,
          repository,
          repositoryId,
          appId,
          target: exact,
          ...details,
          recordedAt: new Date(clock()).toISOString(),
          revocationConfirmed: false,
        };
        hold(marker);
      },
      confirmRemoved() {
        secretRemoved = true;
      },
    };
    let primaryError;
    let receipt;
    try {
      await credential(async (value) => {
        try {
          receipt = await publishLease(
            github,
            exact,
            bound,
            value,
            clock,
            wait,
            lifecycle,
          );
        } catch (error) {
          primaryError = error;
        }
      });
    } catch (error) {
      if (!marker) throw error;
      hold({
        ...marker,
        phase: "token-revocation-unconfirmed",
        previousPhase: marker.phase,
        secretRemoved,
        recordedAt: new Date(clock()).toISOString(),
      });
      throw Error(
        "The check lease could have reached GitHub and token revocation is unconfirmed. The protected issuer lock is retained.",
      );
    }
    if (marker) {
      if (secretRemoved) release();
      else
        hold({
          ...marker,
          recordedAt: new Date(clock()).toISOString(),
          revocationConfirmed: true,
        });
    }
    if (primaryError) throw primaryError;
    assert.ok(
      receipt && secretRemoved,
      "The complete cloud lease operation was not verified.",
    );
    verifyCurrentTarget(github, exact);
    return {
      ...receipt,
      credentialRevoked: true,
      environmentSecretRemoved: true,
    };
  });
}

function runOwner(stage, args, options = {}) {
  const binary = join(stage, "gh");
  const profile = join(stage, "gh-config");
  const safePath = "/usr/bin:/bin:/usr/sbin:/sbin";
  try {
    return execFileSync(
      "/bin/launchctl",
      [
        "asuser",
        "501",
        "/usr/bin/sudo",
        "-n",
        "-H",
        "-u",
        "#501",
        "/usr/bin/env",
        "-i",
        "PATH=" + safePath,
        "HOME=/Users/tw",
        "GH_CONFIG_DIR=" + profile,
        "GH_PROMPT_DISABLED=1",
        "GH_NO_UPDATE_NOTIFIER=1",
        binary,
        ...args,
      ],
      {
        encoding: "utf8",
        timeout: 60_000,
        maxBuffer: 4 * 1024 * 1024,
        env: { PATH: safePath },
        stdio: ["pipe", "pipe", "pipe"],
        ...options,
      },
    );
  } catch (error) {
    const status = Number.isInteger(error?.status)
      ? " (exit " + error.status + ")"
      : "";
    throw Error(
      "The pinned GitHub owner operation did not complete" + status + ".",
    );
  }
}

export function protectedGitHubAdapter(stage) {
  assert.ok(
    process.geteuid() === 0 &&
      /^\/usr\/local\/libexec\/\.farfold-replacement\.[A-Za-z0-9]+$/.test(
        stage,
      ),
    "The credential issuer must run inside the protected Farfold stage.",
  );
  const directory = lstatSync(stage);
  const binary = join(stage, "gh");
  const gh = lstatSync(binary);
  assert.ok(
    directory.isDirectory() &&
      directory.uid === 0 &&
      !(directory.mode & 0o022) &&
      gh.isFile() &&
      gh.uid === 0 &&
      gh.nlink === 1 &&
      (gh.mode & 0o777) === 0o555 &&
      digest(readFileSync(binary)) === ghSha256,
    "Unexpected protected GitHub executable or directory.",
  );
  const args = ["api", "--hostname", "github.com"];
  const json = (...rest) => JSON.parse(runOwner(stage, [...args, ...rest]));
  const scoped = (route) => repoPath + (route ? "/" + route : "");
  return {
    owner: () => json("user"),
    read: (route) => json(scoped(route)),
    log: (job) =>
      runOwner(stage, [...args, scoped("actions/jobs/" + job + "/logs")]),
    putSecret: (value) =>
      runOwner(
        stage,
        [
          "secret",
          "set",
          leaseName,
          "--env",
          envName,
          "--repo",
          "github.com/" + repository,
          "--app",
          "actions",
        ],
        { input: value },
      ),
    deleteSecret: () =>
      runOwner(stage, [
        ...args,
        "--method",
        "DELETE",
        scoped(envPath + "/secrets/" + leaseName),
      ]),
    dispatch: (workflow, body) =>
      JSON.parse(
        runOwner(
          stage,
          [
            ...args,
            "--method",
            "POST",
            "--header",
            "X-GitHub-Api-Version: 2026-03-10",
            scoped("actions/workflows/" + workflow + "/dispatches"),
            "--input",
            "-",
          ],
          { input: JSON.stringify(body) },
        ),
      ),
  };
}

export async function withCloudLeaseLock(directory, owner, use) {
  const dir = openSync(
    directory,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  const path = join(directory, "cloud-publisher-lease.lock");
  let fd;
  let retained = false;
  try {
    const stat = fstatSync(dir);
    assert.ok(
      stat.isDirectory() && stat.uid === owner && (stat.mode & 0o777) === 0o700,
    );
    try {
      fd = openSync(
        path,
        constants.O_WRONLY |
          constants.O_CREAT |
          constants.O_EXCL |
          constants.O_NOFOLLOW,
        0o600,
      );
    } catch (error) {
      if (error.code === "EEXIST")
        throw Error(
          "A protected publisher lease or unresolved prior cleanup already owns this lock.",
        );
      throw error;
    }
    fsyncSync(dir);
    return await use({
      hold(marker) {
        retained = true;
        ftruncateSync(fd, 0);
        writeSync(fd, JSON.stringify(marker) + "\n", 0, "utf8");
        fsyncSync(fd);
      },
      release() {
        retained = false;
      },
    });
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
      if (!retained) {
        unlinkSync(path);
        fsyncSync(dir);
      }
    }
    closeSync(dir);
  }
}

export function withProtectedCloudLeaseLock(use) {
  assert.equal(
    process.geteuid(),
    0,
    "The publishing lock requires existing root custody.",
  );
  return withCloudLeaseLock(custody, 0, use);
}

export const runProtectedCloudPublisherLease = (stage, target) =>
  runCloudPublisherLease(target, {
    github: protectedGitHubAdapter(stage),
    lock: withProtectedCloudLeaseLock,
  });
