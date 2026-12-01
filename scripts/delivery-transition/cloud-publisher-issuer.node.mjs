import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  runCloudPublisherLease,
  withCloudLeaseLock,
  withValidatedCloudCredential,
} from "./cloud-publisher-issuer.mjs";
import { decodeAuthorizedRequest } from "./publish-cloud-lease.mjs";

const id = 1348426218;
const now = 1_795_000_000_000;
const ownerId = 244309353;
const name = "FARFOLD_FINAL_PUBLISHER_LEASE";
const platform = "environments/farfold-final-publisher";
const path = ".github/workflows/delivery-final.yml";
const repo = "KPGH-FJ/farfold";
const expiresAt = new Date(now + 3_600_000).toISOString();
const token = "ghs_issuance_fixture_nonsecret_only";
const permissions = { checks: "write", contents: "read", metadata: "read" };
const target = {
  pr: 81,
  base: "3".repeat(40),
  head: "4".repeat(40),
  merge: "5".repeat(40),
};
const checkDigest = (raw) => createHash("sha256").update(raw).digest("hex");
const initialMetadata = {
  name,
  created_at: new Date(now).toISOString(),
  updated_at: new Date(now).toISOString(),
};

test("the protected entry accepts only the exact enrolled Farfold request bytes", () => {
  const row = {
    schemaVersion: 1,
    repository: repo,
    repositoryId: id,
    appId: 5913751,
    ...target,
  };
  const expected = Buffer.from(JSON.stringify(row) + "\n");
  const sha = checkDigest(expected);
  assert.deepEqual(decodeAuthorizedRequest(expected, sha), target);
  assert.throws(
    () => decodeAuthorizedRequest(Buffer.from(JSON.stringify(row)), sha),
    /exact enrollment/,
  );
  const foreign = Buffer.from(JSON.stringify({ ...row, appId: 1 }) + "\n");
  assert.throws(
    () => decodeAuthorizedRequest(foreign, checkDigest(foreign)),
    /bind Farfold/,
  );
});

function fixture({
  existing = null,
  repoSecrets = [],
  changedRun = {},
  changedJob = {},
  conclusion = "failure",
  missingPreview = false,
  duplicatePreview = false,
  incompletePreview = false,
  previewSuiteCount = 5,
  omitPreviewSuite = false,
  priorPreviewCheckId = 801,
  changedExactCheck = {},
  branches = [{ type: "branch", name: "main", id: 8 }],
  dispatchFailure = false,
  replaceOnDispatch = false,
  declineToEcho = false,
  echoChanges = {},
  extraEcho = null,
  failUpload = false,
  loseUploadAcknowledgement = false,
  loseDeleteAcknowledgement = false,
  acknowledgeDeleteWithoutRemoval = false,
  ignoreUpload = false,
  failReadback = false,
  revokeUnconfirmed = false,
  targetAfterRevoke = target,
  oldWorkflow = false,
} = {}) {
  const operations = [];
  const state = {
    secret: existing,
    raw: "",
    sha: null,
    dispatched: 0,
    uploaded: 0,
    deleted: 0,
    revoked: false,
    locked: false,
    marker: null,
    postUploadObservations: 0,
  };
  const workflowBytes = Buffer.from(
    oldWorkflow
      ? "name: old\n"
      : "    lease_digest:\n    environment: farfold-final-publisher\n",
  );
  const workflowBlob = createHash("sha1")
    .update("blob " + workflowBytes.length + "\0")
    .update(workflowBytes)
    .digest("hex");
  const github = {
    owner() {
      return { id: ownerId, login: "KPGH-FJ" };
    },
    read(route) {
      if (route === platform + "/secrets?per_page=100" && state.uploaded) {
        state.postUploadObservations++;
        if (failReadback) throw Error("Environment readback unavailable");
      }
      const current = state.revoked ? targetAfterRevoke : target;
      const map = {
        "": {
          id,
          full_name: repo,
          default_branch: "main",
          permissions: { admin: true },
        },
        "git/ref/heads/main": {
          ref: "refs/heads/main",
          object: { sha: current.base },
        },
        ["pulls/" + target.pr]: {
          number: target.pr,
          state: "open",
          draft: false,
          merged: false,
          merge_commit_sha: current.merge,
          base: { ref: "main", sha: current.base, repo: { id } },
          head: { sha: current.head, repo: { id } },
        },
        ["git/commits/" + target.merge]: {
          sha: target.merge,
          parents: [target.base, target.head].map((sha) => ({ sha })),
        },
        "actions/workflows/delivery-final.yml": {
          id: 91,
          path,
          state: "active",
        },
        ["contents/" + path + "?ref=" + target.base]: {
          type: "file",
          path,
          sha: workflowBlob,
          encoding: "base64",
          content: workflowBytes.toString("base64"),
        },
        [platform]: {
          name: "farfold-final-publisher",
          id: 61,
          protection_rules: [{ type: "branch_policy" }],
          deployment_branch_policy: {
            protected_branches: false,
            custom_branch_policies: true,
          },
        },
        [platform + "/deployment-branch-policies?per_page=100"]: {
          total_count: branches.length,
          branch_policies: branches,
        },
        [platform + "/variables/FARFOLD_FINAL_PUBLISHER_APP_ID"]: {
          name: "FARFOLD_FINAL_PUBLISHER_APP_ID",
          value: "5913751",
        },
        "actions/secrets?per_page=100": {
          total_count: repoSecrets.length,
          secrets: repoSecrets,
        },
        [platform + "/secrets?per_page=100"]: {
          total_count: state.secret ? 1 : 0,
          secrets: state.secret ? [state.secret] : [],
        },
        "actions/runs/1234": {
          id: 1234,
          workflow_id: 91,
          event: "workflow_dispatch",
          path,
          head_branch: "main",
          head_sha: target.base,
          actor: { id: ownerId },
          triggering_actor: { id: ownerId },
          run_attempt: 1,
          repository: { id },
          head_repository: { id },
          status: "completed",
          conclusion,
          ...changedRun,
        },
        "actions/runs/1234/attempts/1/jobs?per_page=100": {
          total_count: 1,
          jobs: [
            {
              id: 555,
              name: "Publish final delivery result",
              run_id: 1234,
              run_attempt: 1,
              head_sha: target.base,
              status: "completed",
              conclusion,
              ...changedJob,
            },
          ],
        },
      };
      for (const [index, sha] of [target.head, target.merge].entries()) {
        const suiteCount = index === 0 ? 5 : previewSuiteCount;
        map["commits/" + sha + "/check-suites?per_page=1"] = {
          total_count: suiteCount,
          check_suites:
            suiteCount > 0 && (index === 0 || !omitPreviewSuite)
              ? [{ id: 17 }]
              : [],
        };
        const check = {
          id: index === 0 ? 800 : priorPreviewCheckId,
          head_sha: sha,
          name: "Farfold final delivery",
          app: { id: 5913751 },
          status: "completed",
          conclusion,
          details_url: "https://github.com/" + repo + "/actions/runs/1234",
          external_id: `farfold:${id}:${target.pr}:${target.base}:${target.head}:${target.merge}`,
        };
        const visible = index === 0 || !missingPreview;
        const prefix = "commits/" + sha + "/check-runs?filter=";
        const context = "&app_id=5913751&check_name=Farfold%20final%20delivery";
        const latest = visible ? [check] : [];
        map[prefix + "latest" + context] = {
          total_count: latest.length,
          check_runs: latest,
        };
        map[prefix + "latest" + context + "&per_page=100"] =
          map[prefix + "latest" + context];
        const all =
          index === 1 && duplicatePreview
            ? [
                check,
                {
                  ...check,
                  id: 315,
                  details_url: "https://github.com/" + repo + "/actions/runs/7",
                },
              ]
            : latest;
        map[prefix + "all" + context + "&per_page=100"] = {
          total_count:
            index === 1 && incompletePreview ? all.length + 1 : all.length,
          check_runs: all,
        };
        map["check-runs/" + check.id] =
          index === 1 ? { ...check, ...changedExactCheck } : check;
      }
      assert.ok(Object.hasOwn(map, route), "Unexpected fixture route " + route);
      return map[route];
    },
    log(job) {
      assert.equal(job, 555);
      if (declineToEcho) return "verify failed before lease acceptance";
      const marker = {
        event: "farfold-cloud-publisher-lease-accepted",
        pr: target.pr,
        digest: state.sha,
        runId: "1234",
        base: target.base,
        head: target.head,
        merge: target.merge,
      };
      const lines = [{ ...marker, ...echoChanges }];
      if (extraEcho) lines.push({ ...marker, ...extraEcho });
      return lines
        .map((value) => "timestamp " + JSON.stringify(value) + "\n")
        .join("");
    },
    putSecret(raw) {
      operations.push("upload");
      state.uploaded++;
      assert.equal(
        raw,
        JSON.stringify({
          base: target.base,
          expiresAt,
          head: target.head,
          merge: target.merge,
          pr: target.pr,
          token,
        }),
      );
      if (failUpload) throw Error("ambiguous upload");
      if (!ignoreUpload) state.secret = initialMetadata;
      state.raw = raw;
      if (loseUploadAcknowledgement)
        throw Error("upload committed but response lost");
    },
    dispatch(workflow, body) {
      operations.push("dispatch");
      state.dispatched++;
      assert.equal(workflow, 91);
      assert.deepEqual(body, {
        ref: "main",
        inputs: {
          pr_number: String(target.pr),
          lease_digest: checkDigest(state.raw),
        },
      });
      state.sha = body.inputs.lease_digest;
      assert.equal(JSON.stringify(body).includes(token), false);
      if (replaceOnDispatch)
        state.secret = {
          ...initialMetadata,
          updated_at: new Date(now + 10_000).toISOString(),
        };
      if (dispatchFailure) throw Error("dispatch response lost");
      return {
        workflow_run_id: 1234,
        run_url: "https://api.github.com/repos/" + repo + "/actions/runs/1234",
      };
    },
    deleteSecret() {
      operations.push("delete");
      state.deleted++;
      if (!acknowledgeDeleteWithoutRemoval) state.secret = null;
      if (loseDeleteAcknowledgement)
        throw Error("delete committed but response lost");
    },
  };
  const lock = async (use) => {
    assert.equal(state.locked, false, "issuer lock already held");
    operations.push("lock");
    try {
      return await use({
        hold(marker) {
          state.locked = true;
          state.marker = marker;
        },
        release() {
          state.locked = false;
          state.marker = null;
        },
      });
    } finally {
      operations.push(state.locked ? "lock retained" : "unlock");
    }
  };
  const credential = async (use) => {
    operations.push("mint");
    try {
      return await use({ token, expiresAt, permissions });
    } finally {
      operations.push("revoke");
      if (revokeUnconfirmed) throw Error("token revoke reply lost");
      state.revoked = true;
    }
  };
  const start = (input = target) =>
    runCloudPublisherLease(input, {
      github,
      lock,
      credential,
      clock: () => now,
    });
  return { state, operations, start };
}

test("the exact lease bytes travel through the Environment only and the exact independent run is reconciled", async () => {
  const { state, operations, start } = fixture();
  const receipt = await start();
  assert.equal(receipt.event, "farfold-cloud-publisher-lease-verified");
  assert.equal(receipt.leaseDigest, state.sha);
  assert.equal(receipt.credentialRevoked, true);
  assert.equal(receipt.environmentSecretRemoved, true);
  assert.equal(state.locked, false);
  assert.equal(receipt.runId, 1234);
  assert.equal(receipt.conclusion, "failure");
  assert.deepEqual(receipt.checks, [
    { id: 800, sha: target.head, conclusion: "failure" },
    { id: 801, sha: target.merge, conclusion: "failure" },
  ]);
  assert.equal(JSON.stringify(receipt).includes(token), false);
  assert.deepEqual(operations, [
    "lock",
    "mint",
    "upload",
    "dispatch",
    "delete",
    "revoke",
    "unlock",
  ]);
});

test("a successful hosted publication is proven by both exact successful checks", async () => {
  const receipt = await fixture({ conclusion: "success" }).start();
  assert.equal(receipt.conclusion, "success");
  assert.deepEqual(
    receipt.checks.map(({ id, conclusion }) => [id, conclusion]),
    [
      [800, "success"],
      [801, "success"],
    ],
  );
});

test("rejects a stale hosted result after verified cleanup and revocation", async (t) => {
  for (const field of ["base", "head", "merge"]) {
    await t.test(field + " changed", async () => {
      const { state, operations, start } = fixture({
        conclusion: "success",
        targetAfterRevoke: { ...target, [field]: "f".repeat(40) },
      });
      await assert.rejects(start(), /differs from the authorized lease tuple/);
      assert.equal(state.secret, null);
      assert.ok(state.revoked && !state.locked);
      assert.deepEqual(
        operations.filter((operation) =>
          ["dispatch", "delete", "revoke"].includes(operation),
        ),
        ["dispatch", "delete", "revoke"],
      );
    });
  }
});

test("an existing check updated in place remains valid when its only record matches the current run", async () => {
  const receipt = await fixture({
    priorPreviewCheckId: 315,
    previewSuiteCount: 1000,
  }).start();
  assert.deepEqual(
    receipt.checks.map(({ id }) => id),
    [800, 315],
  );
});

test("a lease or job alone cannot produce a receipt without the finished same-run App check pair", async (t) => {
  for (const [title, options, reason] of [
    ["missing check", { missingPreview: true }, /Missing or ambiguous hosted/],
    [
      "a historical same-name check hidden by the latest filter",
      { duplicatePreview: true },
      /Missing or ambiguous hosted/,
    ],
    [
      "an incomplete full check listing",
      { incompletePreview: true },
      /incomplete check_runs listing/,
    ],
    [
      "exceeding the check suite search cap",
      { previewSuiteCount: 1001 },
      /check suite range/,
    ],
    [
      "unavailable suite count",
      { previewSuiteCount: null },
      /check suite range/,
    ],
    [
      "missing suite page despite a nonzero count",
      { omitPreviewSuite: true },
      /check suite range/,
    ],
    [
      "wrong App",
      { changedExactCheck: { app: { id: 15368 } } },
      /does not bind/,
    ],
    [
      "wrong candidate",
      { changedExactCheck: { head_sha: target.head } },
      /does not bind/,
    ],
    [
      "old tuple",
      { changedExactCheck: { external_id: "old" } },
      /does not bind/,
    ],
    [
      "old run",
      {
        changedExactCheck: {
          details_url: "https://github.com/" + repo + "/actions/runs/8",
        },
      },
      /does not bind/,
    ],
    [
      "mismatched check conclusion",
      { changedExactCheck: { conclusion: "success" } },
      /does not bind/,
    ],
    [
      "unfinished check",
      { changedExactCheck: { status: "in_progress" } },
      /does not bind/,
    ],
    [
      "cancelled run",
      { changedRun: { conclusion: "cancelled" } },
      /success or failure/,
    ],
    [
      "mismatched job conclusion",
      { changedJob: { conclusion: "success" } },
      /publisher job does not match/,
    ],
  ]) {
    await t.test(title, async () => {
      const { state, start } = fixture(options);
      await assert.rejects(start(), reason);
      assert.equal(state.dispatched, 1);
      assert.equal(state.deleted, 1);
      assert.equal(state.revoked, true);
    });
  }
});

test("dangerous existing secrets, a Tag or a mismatched PR stop the issuer before minting", async (t) => {
  for (const [label, changes, selected, error] of [
    [
      "existing secret",
      { existing: initialMetadata },
      target,
      /lease is occupied/,
    ],
    [
      "repository fallback",
      { repoSecrets: [{ name }] },
      target,
      /Repository-level/,
    ],
    [
      "old long-lived key",
      { repoSecrets: [{ name: "FARFOLD_FINAL_PUBLISHER_PRIVATE_KEY" }] },
      target,
      /Repository-level/,
    ],
    [
      "old main consumer",
      { oldWorkflow: true },
      target,
      /lease-bound publisher/,
    ],
    [
      "tag policy",
      { branches: [{ type: "tag", name: "main", id: 8 }] },
      target,
      /Branch main/,
    ],
    ["wrong head", {}, { ...target, head: "8".repeat(40) }, /differs/],
  ]) {
    await t.test(label, async () => {
      const { operations, start } = fixture(changes);
      await assert.rejects(start(selected), error);
      assert.deepEqual(operations, ["lock", "unlock"]);
    });
  }
});

test("an ambiguous dispatch is attempted once, then confirmed-owned secret is removed and the token revoked", async () => {
  const { state, start } = fixture({ dispatchFailure: true });
  await assert.rejects(start(), /dispatch response lost/);
  assert.equal(state.dispatched, 1);
  assert.equal(state.secret, null);
  assert.equal(state.revoked, true);
  assert.equal(state.locked, false);
});

test("run impersonation or a missing digest proof is rejected, with owned secret removal", async (t) => {
  for (const [label, cfg, pattern] of [
    [
      "changed actor",
      { changedRun: { triggering_actor: { id: 7 } } },
      /owner workflow run/,
    ],
    ["rerun", { changedRun: { run_attempt: 2 } }, /owner workflow run/],
    ["stale digest", { declineToEcho: true }, /exact lease digest/],
    [
      "another run in the log",
      { echoChanges: { runId: "4321" } },
      /exact lease digest, run and target tuple/,
    ],
    [
      "stale log base",
      { echoChanges: { base: "7".repeat(40) } },
      /exact lease digest, run and target tuple/,
    ],
    [
      "stale log head",
      { echoChanges: { head: "7".repeat(40) } },
      /exact lease digest, run and target tuple/,
    ],
    [
      "stale log merge preview",
      { echoChanges: { merge: "7".repeat(40) } },
      /exact lease digest, run and target tuple/,
    ],
    [
      "duplicate exact log",
      { extraEcho: {} },
      /exact lease digest, run and target tuple/,
    ],
    [
      "valid log alongside a conflicting tuple",
      { extraEcho: { head: "7".repeat(40) } },
      /exact lease digest, run and target tuple/,
    ],
  ]) {
    await t.test(label, async () => {
      const { state, start } = fixture(cfg);
      await assert.rejects(start(), pattern);
      assert.equal(state.dispatched, 1);
      assert.equal(state.deleted, 1);
      assert.equal(state.revoked, true);
    });
  }
});

test("cleanup revokes this token and does not delete a secret with changed ownership metadata", async () => {
  const { state, start } = fixture({ replaceOnDispatch: true });
  await assert.rejects(start(), /metadata changed/);
  assert.equal(state.deleted, 0);
  assert.equal(state.revoked, true);
  assert.equal(state.marker.phase, "cleanup-ownership-unconfirmed");
  assert.equal(state.marker.observation, "present");
  assert.equal(state.marker.revocationConfirmed, true);
});

test("uncertain upload authenticates readback, revokes the token and retains the lock without deleting or dispatching", async (t) => {
  for (const [label, options, phase, observation] of [
    [
      "write not seen yet",
      { failUpload: true },
      "upload-unconfirmed",
      "absent",
    ],
    [
      "write committed, lost response",
      { loseUploadAcknowledgement: true },
      "upload-unconfirmed",
      "present",
    ],
    [
      "unavailable authorized read",
      { loseUploadAcknowledgement: true, failReadback: true },
      "upload-unconfirmed",
      "unavailable",
    ],
    [
      "acknowledged but missing readback",
      { ignoreUpload: true },
      "upload-ownership-unconfirmed",
      "absent",
    ],
  ])
    await t.test(label, async () => {
      const { state, start } = fixture(options);
      await assert.rejects(start(), /did not confirm upload and ownership/);
      assert.equal(state.postUploadObservations, 1);
      assert.equal(state.dispatched, 0);
      assert.equal(state.deleted, 0);
      assert.equal(state.revoked, true);
      assert.equal(state.locked, true);
      assert.equal(state.marker.phase, phase);
      assert.equal(state.marker.observation, observation);
      assert.equal(state.marker.revocationConfirmed, true);
      assert.equal(JSON.stringify(state.marker).includes(token), false);
      await assert.rejects(start(), /issuer lock already held/);
    });
});

test("uncertain delete is read back once and never retried, even when the secret is already absent", async (t) => {
  for (const [options, observed] of [
    [{ loseDeleteAcknowledgement: true }, "absent"],
    [{ acknowledgeDeleteWithoutRemoval: true }, "present"],
  ])
    await t.test(observed, async () => {
      const { state, start } = fixture(options);
      await assert.rejects(start(), /did not confirm deletion and readback/);
      assert.equal(state.deleted, 1);
      assert.equal(state.postUploadObservations, 3);
      assert.equal(state.revoked, true);
      assert.equal(state.locked, true);
      assert.equal(state.marker.phase, "cleanup-unconfirmed");
      assert.equal(state.marker.observation, observed);
    });
});

test("unconfirmed revocation retains the protected lock after a possible upload, even with verified secret removal", async () => {
  const { state, operations, start } = fixture({ revokeUnconfirmed: true });
  await assert.rejects(start(), /token revocation is unconfirmed/);
  assert.equal(state.secret, null);
  assert.equal(state.deleted, 1);
  assert.equal(state.revoked, false);
  assert.equal(operations.filter((value) => value === "revoke").length, 1);
  assert.equal(state.marker.phase, "token-revocation-unconfirmed");
  assert.equal(state.marker.secretRemoved, true);
  assert.equal(state.marker.revocationConfirmed, false);
});

test("the protected filesystem lock survives unresolved status and blocks a second invocation", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "farfold-lease-lock-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const lockPath = join(directory, "cloud-publisher-lease.lock");
  const start = (use) => withCloudLeaseLock(directory, process.geteuid(), use);
  await start(({ hold, release }) => {
    hold({ phase: "provisional" });
    release();
  });
  assert.throws(() => lstatSync(lockPath), { code: "ENOENT" });
  await assert.rejects(
    start(({ hold }) => {
      hold({ phase: "upload-unconfirmed", revocationConfirmed: true });
      throw Error("protected state unknown");
    }),
    /protected state unknown/,
  );
  assert.deepEqual(JSON.parse(readFileSync(lockPath, "utf8")), {
    phase: "upload-unconfirmed",
    revocationConfirmed: true,
  });
  assert.equal(lstatSync(lockPath).mode & 0o777, 0o600);
  await assert.rejects(
    start(() => assert.fail("must not retry")),
    /unresolved prior cleanup/,
  );
});

function issuanceFixture(scope) {
  const calls = [];
  const installation = 4545;
  const full = { checks: "write", contents: "write", metadata: "read" };
  const credentialDependencies = {
    mint: async () => ({ jwt: "fixture-jwt", installationId: installation }),
    raw: async (auth, route) => {
      assert.equal(auth, token);
      assert.equal(route, "/installation/repositories?per_page=2");
      calls.push("revoke-readback");
      return new Response(null, { status: 401 });
    },
  };
  const fetcher = async (url, opts) => {
    const path = new URL(url).pathname;
    const auth = opts.headers.authorization;
    calls.push(path);
    if (path === "/app" || path.endsWith("/installation")) {
      assert.equal(auth, "Bearer fixture-jwt");
      return new Response(
        JSON.stringify(
          path === "/app"
            ? { id: 5913751, owner: { login: "KPGH-FJ" }, permissions: full }
            : {
                id: installation,
                app_id: 5913751,
                account: { login: "KPGH-FJ" },
                repository_selection: "selected",
                suspended_at: null,
                permissions: full,
              },
        ),
      );
    }
    if (path.endsWith("/access_tokens")) {
      assert.equal(auth, "Bearer fixture-jwt");
      assert.deepEqual(JSON.parse(opts.body), {
        repository_ids: [id],
        permissions: { checks: "write", contents: "read" },
      });
      return new Response(
        JSON.stringify({
          token,
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          permissions: scope,
        }),
        { status: 201 },
      );
    }
    assert.equal(auth, "Bearer " + token);
    if (path === "/installation/repositories")
      return new Response(
        JSON.stringify({
          total_count: 1,
          repositories: [{ id, full_name: repo }],
        }),
      );
    assert.equal(path, "/installation/token");
    return new Response(null, { status: 204 });
  };
  return {
    calls,
    start: (use) =>
      withValidatedCloudCredential(use, { fetcher, credentialDependencies }),
  };
}

test("the protected adapter hands over the identical token only after actual App response scope and membership check", async () => {
  const { calls, start } = issuanceFixture(permissions);
  const result = await start((record) => {
    assert.equal(record.token, token);
    assert.deepEqual(record.permissions, permissions);
    assert.ok(calls.includes("/installation/repositories"));
    return "success";
  });
  assert.equal(result, "success");
  assert.deepEqual(calls.slice(-2), ["/installation/token", "revoke-readback"]);
});

test("a returned merge-capable token is revoked without being passed to the secret writer", async () => {
  const { calls, start } = issuanceFixture({
    ...permissions,
    contents: "write",
  });
  await assert.rejects(
    start(() => assert.fail("writer must not see broader credential")),
    /Unexpected publisher permissions/,
  );
  assert.deepEqual(calls.slice(-2), ["/installation/token", "revoke-readback"]);
});
