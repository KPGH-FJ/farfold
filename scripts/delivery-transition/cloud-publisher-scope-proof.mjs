import assert from "node:assert/strict";
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  runCloudPublisherLease,
  protectedGitHubAdapter,
  withProtectedCloudLeaseLock,
  withValidatedCloudCredential,
} from "./cloud-publisher-issuer.mjs";
import {
  appId,
  repository,
  repositoryId,
  withMergeTransport,
} from "./delivery-app-transport.mjs";
import {
  decodeAuthorizedRequest,
  requestName,
} from "./publish-cloud-lease.mjs";

const operation = "13422ca9-6a35-4f9d-a430-37f8f05e32e3";
const mergeCommit = "da9f8083e91736ca7e2c1e1abee28e0aea47cf00";
const api = "https://api.github.com/repos/" + repository + "/";
const route = "pulls/30/merge-async/" + operation;
const checkName = "Farfold final delivery";

export async function proveCheckLeaseCannotReadMergeOperation(
  token,
  { merge = withMergeTransport, fetcher = fetch } = {},
) {
  const control = await merge(30, async (request) => {
    const response = await request({ method: "GET", path: route });
    assert.equal(
      response.status,
      200,
      "The enrolled reference operation is not readable. No permission claim is possible.",
    );
    const result = await response.json();
    assert.ok(
      result.status === "merged" && result.details?.sha === mergeCommit,
      "The reference operation did not return the enrolled merge.",
    );
    return response.status;
  });
  let response;
  try {
    response = await fetcher(api + route, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
      headers: {
        accept: "application/vnd.github+json",
        authorization: "Bearer " + token,
        "x-github-api-version": "2026-03-10",
        "user-agent": "Farfold-read-only-permission-control",
      },
    });
  } catch {
    throw Error("The read-only cloud credential control did not reach GitHub.");
  }
  assert.equal(
    response.status,
    403,
    "GitHub did not explicitly deny this check lease access to the merge operation.",
  );
  const row = await response.json();
  assert.equal(
    row.message,
    "Resource not accessible by integration",
    "The denial could not be attributed to credential permission.",
  );
  const accepted = response.headers.get("x-accepted-github-permissions");
  assert.ok(
    accepted === null || /(?:^|[,;]\s*)contents=write(?:$|[,;])/.test(accepted),
    "GitHub did not identify the expected Contents:write permission.",
  );
  return {
    pr: 30,
    operation,
    mergeCommit,
    contentsWriteReadStatus: control,
    cloudLeaseReadStatus: response.status,
    requiredPermission: "contents:write",
    method: "GET",
  };
}

export async function runProtectedCloudPublisherLeaseWithScopeProof(
  stage,
  target,
) {
  const github = protectedGitHubAdapter(stage);
  let scopeProof;
  const receipt = await runCloudPublisherLease(target, {
    github,
    lock: withProtectedCloudLeaseLock,
    credential: (use) =>
      withValidatedCloudCredential(async (value) => {
        scopeProof = await proveCheckLeaseCannotReadMergeOperation(value.token);
        return use(value);
      }),
  });
  const checks = verifyHostedDenial(github.read, target, receipt);
  return {
    ...receipt,
    scopeProof: { ...scopeProof, leaseDigest: receipt.leaseDigest },
    checks,
  };
}

export function verifyHostedDenial(read, target, receipt) {
  assert.ok(
    Number.isSafeInteger(receipt.runId) &&
      receipt.runId > 0 &&
      receipt.conclusion === "failure",
    "A deliberately blocked final publication must record the expected hosted failure.",
  );
  const link =
    "https://github.com/" + repository + "/actions/runs/" + receipt.runId;
  const key = `farfold:${repositoryId}:${target.pr}:${target.base}:${target.head}:${target.merge}`;
  const checkIDs = [target.head, target.merge].map((sha) => {
    const listing = read(
      "commits/" +
        sha +
        "/check-runs?filter=latest&app_id=" +
        appId +
        "&check_name=" +
        encodeURIComponent(checkName),
    );
    assert.ok(
      listing.total_count === 1 && listing.check_runs?.length === 1,
      "Missing or ambiguous hosted Farfold check.",
    );
    const [candidate] = listing.check_runs;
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
          check.conclusion === "failure",
      ),
      "The protected hosted check does not bind this run, App and candidate.",
    );
    return { id: candidate.id, sha, conclusion: exact.conclusion };
  });
  assert.notEqual(checkIDs[0].id, checkIDs[1].id);
  return checkIDs;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const stage = dirname(fileURLToPath(import.meta.url));
    assert.ok(
      process.geteuid() === 0 &&
        process.argv.length === 3 &&
        /^\/usr\/local\/libexec\/\.farfold-replacement\.[A-Za-z0-9]+$/.test(
          stage,
        ),
      "Install the permission check through the existing protected Farfold launcher.",
    );
    const fd = openSync(
      join(stage, requestName),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    let target;
    try {
      const row = fstatSync(fd);
      assert.ok(
        row.isFile() &&
          row.uid === 0 &&
          row.nlink === 1 &&
          !(row.mode & 0o022) &&
          row.size > 0 &&
          row.size <= 2048,
      );
      target = decodeAuthorizedRequest(readFileSync(fd), process.argv[2]);
    } finally {
      closeSync(fd);
    }
    console.log(
      JSON.stringify(
        await runProtectedCloudPublisherLeaseWithScopeProof(stage, target),
      ),
    );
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
        event: "farfold-cloud-publisher-scope-proof-stopped",
        message,
      }),
    );
    process.exitCode = 1;
  }
}
