import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  programFiles,
  verifyCloudPublicationPreflight,
} from "./cloud-publisher-preflight.mjs";
import { verifyHostedChecks } from "./cloud-publisher-issuer.mjs";
import { proveCheckLeaseCannotReadMergeOperation } from "./cloud-publisher-scope-proof.mjs";

const id = 1348426218;
const repo = "KPGH-FJ/farfold";
const identity = { id: 244309353, login: "KPGH-FJ" };
const environment = "environments/farfold-final-publisher";
const app = 5913751;
const target = {
  pr: 199,
  base: "b".repeat(40),
  head: "c".repeat(40),
  merge: "e".repeat(40),
};
const merged = "da9f8083e91736ca7e2c1e1abee28e0aea47cf00";
const operation = "13422ca9-6a35-4f9d-a430-37f8f05e32e3";
const operationRoute = "pulls/30/merge-async/" + operation;
const scopeMarker = ".github/farfold-cloud-publisher-scope-control.md";
const marker = Buffer.from(
  "# Hosted publisher permission control\n\nThis deliberately incomplete, non-merging PR exercises the hosted final-delivery check. It has no independent private evidence. The expected result is a denied delivery with two check results from the dedicated App.\n",
);
const sha1 = (bytes) =>
  createHash("sha1")
    .update("blob " + bytes.length + "\0")
    .update(bytes)
    .digest("hex");
const blob = (path, bytes) => ({
  path,
  type: "file",
  encoding: "base64",
  content: bytes.toString("base64"),
  sha: sha1(bytes),
});

function preflightFixture({
  foreignSource,
  tag = false,
  occupied = false,
  modifiedMarker = false,
  refChanged = false,
  wrongPreview = false,
} = {}) {
  const local = Object.fromEntries(
    programFiles.map((name) => [name, Buffer.from(name + "\n")]),
  );
  const files = {
    ".github/workflows/delivery-final.yml": Buffer.from(
      "    lease_digest:\n    environment: farfold-final-publisher\n",
    ),
    ...Object.fromEntries(
      programFiles.map((name) => [
        "scripts/delivery-transition/" + name,
        local[name],
      ]),
    ),
  };
  if (foreignSource)
    files["scripts/delivery-transition/" + foreignSource] = Buffer.from(
      "different reviewed file",
    );
  const baseRefRoute = "git/ref/heads/main";
  const routes = new Map([
    [
      "",
      {
        id,
        full_name: repo,
        default_branch: "main",
        permissions: { admin: true },
      },
    ],
    [baseRefRoute, { ref: "refs/heads/main", object: { sha: target.base } }],
    [
      "pulls/" + target.pr,
      {
        number: target.pr,
        state: "open",
        draft: false,
        merged: false,
        merge_commit_sha: target.merge,
        changed_files: 1,
        base: { repo: { id }, ref: "main", sha: target.base },
        head: { repo: { id }, sha: target.head },
      },
    ],
    [
      "git/commits/" + target.merge,
      {
        sha: target.merge,
        parents: [target.base, wrongPreview ? target.base : target.head].map(
          (sha) => ({ sha }),
        ),
      },
    ],
    [
      environment,
      {
        name: "farfold-final-publisher",
        id: 188,
        protection_rules: [{ type: "branch_policy" }],
        deployment_branch_policy: {
          protected_branches: false,
          custom_branch_policies: true,
        },
      },
    ],
    [
      environment + "/deployment-branch-policies?per_page=100",
      {
        total_count: 1,
        branch_policies: [{ type: tag ? "tag" : "branch", name: "main" }],
      },
    ],
    [
      environment + "/variables/FARFOLD_FINAL_PUBLISHER_APP_ID",
      { name: "FARFOLD_FINAL_PUBLISHER_APP_ID", value: String(app) },
    ],
    ["actions/secrets?per_page=100", { total_count: 0, secrets: [] }],
    [
      environment + "/secrets?per_page=100",
      occupied
        ? {
            total_count: 1,
            secrets: [{ name: "FARFOLD_FINAL_PUBLISHER_LEASE" }],
          }
        : { total_count: 0, secrets: [] },
    ],
    [
      "git/commits/" + target.base,
      { sha: target.base, tree: { sha: "f".repeat(40) } },
    ],
    [
      "pulls/" + target.pr + "/files?per_page=100",
      [{ filename: scopeMarker, status: "added", sha: sha1(marker) }],
    ],
    [
      "contents/" + scopeMarker + "?ref=" + target.head,
      blob(scopeMarker, modifiedMarker ? Buffer.from("unapproved") : marker),
    ],
    [operationRoute, { status: "merged", details: { sha: merged } }],
  ]);
  for (const [path, bytes] of Object.entries(files))
    routes.set("contents/" + path + "?ref=" + target.base, blob(path, bytes));
  const calls = [];
  return {
    calls,
    start: (mode = "--run") =>
      verifyCloudPublicationPreflight({
        target,
        user: identity,
        mode,
        file: (path) => local[path],
        read: (route, version) => {
          if (route === operationRoute) assert.equal(version, "2026-03-10");
          const previous = calls.includes(route);
          calls.push(route);
          assert.ok(routes.has(route), route);
          if (refChanged && previous && route === baseRefRoute)
            return { ref: "refs/heads/main", object: { sha: target.head } };
          return routes.get(route);
        },
      }),
  };
}

test("before the privileged launcher, authenticate all deployed source bytes and the exact main target", () => {
  const normal = preflightFixture();
  assert.equal(
    normal.start().event,
    "farfold-cloud-publisher-preflight-current",
  );
  assert.equal(normal.calls.includes(operationRoute), false);
  const controlled = preflightFixture();
  assert.deepEqual(controlled.start("--scope-test").scopeReference, {
    pr: 30,
    status: "merged",
    mergeCommit: merged,
  });
});

test("preflight fails before credential processing when reviewed bytes, safeguards or target drift", async (t) => {
  for (const [label, change, mode, error] of [
    [
      "source replacement",
      { foreignSource: "launch-cloud-root.sh" },
      "--run",
      /file differs/,
    ],
    ["occupied secret", { occupied: true }, "--run", /will be overwritten/],
    ["tag main instead of branch", { tag: true }, "--run", /Branch main/],
    ["main changed", { refChanged: true }, "--run", /changed during preflight/],
    [
      "altered control marker",
      { modifiedMarker: true },
      "--scope-test",
      /one-file authorized control PR/,
    ],
    [
      "wrong merge parent",
      { wrongPreview: true },
      "--run",
      /different parents/,
    ],
  ])
    await t.test(label, () =>
      assert.throws(() => preflightFixture(change).start(mode), error),
    );
});

const fakeToken = "fixture-checked-secret";
function compareFixture({
  controlStatus = 200,
  checkStatus = 403,
  checkMessage = "Resource not accessible by integration",
  header = "contents=write",
} = {}) {
  const calls = [];
  const dep = {
    merge: async (pr, use) => {
      assert.equal(pr, 30);
      return use(({ method, path }) => {
        assert.equal(method, "GET");
        assert.equal(path, operationRoute);
        calls.push("contents-write GET");
        return new Response(
          JSON.stringify({ status: "merged", details: { sha: merged } }),
          { status: controlStatus },
        );
      });
    },
    fetcher: async (url, options) => {
      assert.equal(
        url,
        "https://api.github.com/repos/" + repo + "/" + operationRoute,
      );
      assert.equal(options.method, "GET");
      assert.equal(options.headers.authorization, "Bearer " + fakeToken);
      calls.push("check-lease GET");
      return new Response(JSON.stringify({ message: checkMessage }), {
        status: checkStatus,
        headers: { "x-accepted-github-permissions": header },
      });
    },
  };
  return {
    calls,
    start: () => proveCheckLeaseCannotReadMergeOperation(fakeToken, dep),
  };
}

test("the exact read-only operation is visible to Contents:write and denied for the cloud check lease", async () => {
  const { calls, start } = compareFixture();
  const proof = await start();
  assert.equal(proof.cloudLeaseReadStatus, 403);
  assert.equal(proof.contentsWriteReadStatus, 200);
  assert.equal(JSON.stringify(proof).includes(fakeToken), false);
  assert.deepEqual(calls, ["contents-write GET", "check-lease GET"]);
});

test("a missing control or a nonspecific rejection is not evidence of reduced permission", async (t) => {
  for (const [configuration, message] of [
    [{ controlStatus: 404 }, /not readable/],
    [{ checkStatus: 404 }, /explicitly deny/],
    [{ checkStatus: 200 }, /explicitly deny/],
    [{ checkMessage: "a rule did not pass" }, /credential permission/],
    [{ header: "checks=write" }, /expected Contents:write/],
  ])
    await t.test(String(Object.values(configuration)[0]), async () =>
      assert.rejects(compareFixture(configuration).start(), message),
    );
});

test("readback requires two exact hosted failure checks, with their App, SHA, tuple and source run", () => {
  const run = 733;
  const map = new Map();
  for (const [index, sha] of [target.head, target.merge].entries()) {
    map.set("commits/" + sha + "/check-suites?per_page=1", {
      total_count: 5,
      check_suites: [{ id: 5 }],
    });
    const id = 100 + index;
    const check = {
      id,
      head_sha: sha,
      app: { id: app },
      name: "Farfold final delivery",
      status: "completed",
      conclusion: "failure",
      external_id: `farfold:1348426218:${target.pr}:${target.base}:${target.head}:${target.merge}`,
      details_url: "https://github.com/" + repo + "/actions/runs/" + run,
    };
    map.set("check-runs/" + id, check);
    map.set(
      "commits/" +
        sha +
        "/check-runs?filter=all&app_id=5913751&check_name=Farfold%20final%20delivery&per_page=100",
      { total_count: 1, check_runs: [check] },
    );
  }
  const read = (route) => map.get(route);
  const receipt = { runId: run, conclusion: "failure" };
  assert.equal(verifyHostedChecks(read, target, receipt).length, 2);
  map.get("check-runs/101").details_url =
    "https://github.com/" + repo + "/actions/runs/old";
  assert.throws(
    () => verifyHostedChecks(read, target, receipt),
    /does not bind/,
  );
});
