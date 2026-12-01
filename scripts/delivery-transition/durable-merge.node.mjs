import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import {
  repository,
  repositoryId,
  requestFreshMerge,
  withCheckWriter,
} from "./delivery-app-transport.mjs";
import { sendOrRecoverMerge } from "./durable-merge.mjs";

const base = "a".repeat(40);
const head = "b".repeat(40);
const preview = "c".repeat(40);
const tree = "d".repeat(40);
const mergeCommit = "e".repeat(40);
const uuid = "5b266ac4-d4b2-483a-9d39-f3ef264ac3cb";
const apiPath = "pulls/22/merge-async";
const appId = 5913751;
const target = Object.freeze({
  repository: "KPGH-FJ/farfold",
  repositoryId: 239,
  pr: 22,
  baseRef: "main",
  base,
  head,
  preview,
  tree,
  appId,
  appSlug: "farfold-final-delivery-publisher",
  checks: [
    { id: 10, appId, sha: head, name: "Farfold transition review" },
    { id: 11, appId, sha: preview, name: "Farfold transition review" },
  ],
});
const requestId = "1B:2C:3D:AA20";
const pending = (extra = {}) => ({
  status: "pending",
  details: {
    uuid,
    expected_head_sha: head,
    merge_method: "merge",
    merge_action: "direct_merge",
    bypass_rules: true,
    ...extra,
  },
});
const response = (status, body, correlation = requestId) => ({
  status,
  headers: {
    get: (name) => (name === "x-github-request-id" ? correlation : null),
  },
  json: async () => body,
});

test("a protected merge makes one fresh TLS request and preserves its response receipt", async (t) => {
  const url = new URL(
    "https://api.github.com/repos/" + repository + "/" + apiPath,
  );
  const body = JSON.stringify({ sha: head, note: "单次" });
  const signal = AbortSignal.timeout(1000);
  const opts = {
    method: "PUT",
    signal,
    headers: {
      authorization: "Bearer fixture-token",
      "content-type": "application/json",
    },
    body,
  };
  for (const kind of [
    "accepted",
    "body-disconnected",
    "transport-disconnected",
    "redirect",
  ]) {
    await t.test(kind, async () => {
      const calls = [];
      const request = requestFreshMerge(
        url,
        opts,
        (seenUrl, options, onResponse) => {
          assert.equal(seenUrl.href, url.href);
          assert.equal(options.agent, false);
          assert.equal(options.rejectUnauthorized, true);
          assert.equal(options.signal, signal);
          assert.equal(options.method, "PUT");
          assert.equal(
            options.headers["content-length"],
            "" + Buffer.byteLength(body),
          );
          assert.equal(options.headers.authorization, "Bearer fixture-token");
          const client = new EventEmitter();
          client.reusedSocket = false;
          client.end = (payload) => {
            calls.push(payload);
            queueMicrotask(() => {
              if (kind === "transport-disconnected") {
                client.emit(
                  "error",
                  Object.assign(new Error("fixture"), { code: "ECONNRESET" }),
                );
                return;
              }
              const incoming = Readable.from(
                (async function* () {
                  if (kind === "body-disconnected")
                    throw Error("fixture response interrupted");
                  yield Buffer.from(JSON.stringify(pending()));
                })(),
              );
              incoming.statusCode = kind === "redirect" ? 307 : 202;
              incoming.headers = {
                "x-github-request-id": requestId,
                location: "https://example.invalid",
              };
              onResponse(incoming);
            });
          };
          return client;
        },
      );
      if (kind === "transport-disconnected") {
        await assert.rejects(request, { code: "ECONNRESET" });
      } else {
        const accepted = await request;
        assert.equal(accepted.reusedSocket, false);
        assert.equal(accepted.headers.get("x-github-request-id"), requestId);
        if (kind === "redirect") {
          assert.equal(accepted.status, 307);
          await accepted.body.cancel();
        } else {
          assert.equal(accepted.status, 202);
          if (kind === "accepted")
            assert.deepEqual(await accepted.json(), pending());
          else
            await assert.rejects(
              accepted.json(),
              /fixture response interrupted/,
            );
        }
      }
      assert.deepEqual(calls, [body]);
    });
  }
  assert.throws(
    () =>
      requestFreshMerge(new URL("https://example.invalid/" + apiPath), opts),
    /Expected a scoped GitHub merge request/,
  );
});

test("credential cleanup requires a bounded readback after one withdrawal", async (t) => {
  for (const [statuses, confirmed] of [
    [[401], true],
    [[200, 401], true],
    [[200, 200, 200, 200], false],
    [[403], false],
  ]) {
    await t.test(statuses.join(" then "), async () => {
      const operators = { checks: "write", contents: "write" };
      const checksOnly = { ...operators, contents: "read" };
      const membership = "/installation/repositories?per_page=2";
      let deletes = 0;
      let reads = 0;
      let pauses = 0;
      const operation = withCheckWriter(() => "checked", {
        mint: () => ({ jwt: "test-jwt", installationId: 123 }),
        get: async (credential, route, options) => {
          switch (route) {
            case "/app":
              return {
                id: appId,
                owner: { login: "KPGH-FJ" },
                permissions: operators,
              };
            case "/repos/" + repository + "/installation":
              return {
                id: 123,
                app_id: appId,
                account: { login: "KPGH-FJ" },
                repository_selection: "selected",
                suspended_at: null,
                permissions: operators,
              };
            case "/app/installations/123/access_tokens":
              return {
                token: "fixture-installation-token",
                expires_at: new Date(Date.now() + 10_000).toISOString(),
                permissions: checksOnly,
              };
            case membership:
              return {
                total_count: 1,
                repositories: [{ id: repositoryId, full_name: repository }],
              };
            case "/installation/token":
              assert.deepEqual(options, { method: "DELETE", status: 204 });
              deletes += 1;
              return null;
            default:
              assert.fail("Unexpected mock request: " + route);
          }
        },
        raw: (credential, route) => {
          assert.equal(route, membership);
          assert.equal(credential, "fixture-installation-token");
          assert.equal(deletes, 1);
          return { status: statuses[reads++] };
        },
        wait: () => {
          pauses += 1;
        },
      });
      if (confirmed) assert.equal(await operation, "checked");
      else await assert.rejects(operation, /did not confirm token revocation/);
      assert.equal(deletes, 1);
      assert.equal(reads, statuses.length);
      assert.equal(pauses, statuses.length - 1);
    });
  }
});

function fixture(t) {
  const journalDirectory = mkdtempSync(
    join(tmpdir(), "farfold-native-merge-test-"),
  );
  t.after(() => rmSync(journalDirectory, { recursive: true, force: true }));
  const path = (phase) => join(journalDirectory, `239-22-${phase}.json`);
  const read = (phase) => JSON.parse(readFileSync(path(phase), "utf8"));
  const run = (options) =>
    sendOrRecoverMerge({
      journalDirectory,
      target,
      recheck: () => true,
      delay: async () => {},
      ...options,
    });
  return { journalDirectory, path, read, run };
}

test("settles only the persisted 202 UUID after interruption, without rerunning recheck or PUT", async (t) => {
  const { run, read } = fixture(t);
  const requests = [];
  let releaseDelay;
  const deferred = new Promise((resolve) => {
    releaseDelay = resolve;
  });
  let markDelayEntered;
  const delayEntered = new Promise((resolve) => {
    markDelayEntered = resolve;
  });
  const first = run({
    delay: async () => {
      markDelayEntered();
      await deferred;
    },
    transport: async (request) => {
      requests.push(request);
      assert.deepEqual(request, {
        method: "PUT",
        path: apiPath,
        body: {
          sha: head,
          merge_method: "merge",
          merge_action: "direct_merge",
          bypass_rules: true,
        },
      });
      assert.equal(read("intent").state, "dispatch-intent");
      assert.deepEqual(read("intent").target, target);
      return response(202, pending());
    },
  });
  await delayEntered;
  const accepted = read("dispatch").result;
  assert.equal(accepted.uuid, uuid);
  assert.equal(accepted.diagnostic.requestId, requestId);
  const outcome = await run({
    mode: "recover",
    recheck: () => assert.fail("Recovery performed a fresh send check."),
    transport: async (request) => {
      requests.push(request);
      assert.deepEqual(request, { method: "GET", path: `${apiPath}/${uuid}` });
      return response(200, { status: "merged", details: { sha: mergeCommit } });
    },
  });
  assert.ok(
    outcome.status === "merged" &&
      outcome.uuid === uuid &&
      outcome.mergeCommit === mergeCommit,
  );
  assert.deepEqual(read("terminal").result, outcome);
  // Simulate releasing the interrupted invocation after its receipt was read in a separate invocation.
  // Its injected transport rejects any unexpected GET without a network mutation.
  releaseDelay();
  await first;
  assert.equal(requests.filter(({ method }) => method === "PUT").length, 1);
  assert.deepEqual(
    await run({
      transport: () => assert.fail("Unexpected query after terminal receipt."),
    }),
    outcome,
  );
});

test("a conflict cannot establish ownership of a previous operation", async (t) => {
  for (const identity of [
    {},
    { app: { id: appId }, actor: { login: target.appSlug + "[bot]" } },
  ]) {
    await t.test(JSON.stringify(identity), async (subtest) => {
      const { run, read } = fixture(subtest);
      const requests = [];
      const outcome = await run({
        transport: ({ method }) => {
          requests.push(method);
          return response(409, pending(identity));
        },
      });
      assert.deepEqual(requests, ["PUT"]);
      assert.equal(outcome.status, "unknown");
      assert.equal(outcome.reason, "conflict-operation-unattributed");
      assert.equal(outcome.uuid, undefined);
      assert.equal(outcome.diagnostic.httpStatus, 409);
      assert.throws(() => read("terminal"), { code: "ENOENT" });
      assert.deepEqual(
        await run({ mode: "recover", transport: () => assert.fail("Retry") }),
        outcome,
      );
    });
  }
});

test("a confirmed 202 can settle as rejected through its saved UUID", async (t) => {
  const { run, read } = fixture(t);
  await run({ pollAttempts: 0, transport: () => response(202, pending()) });
  const calls = [];
  const outcome = await run({
    mode: "recover",
    transport: ({ method, path }) => {
      calls.push({ method, path });
      return response(200, {
        status: "failed",
        details: { message: "Private request detail" },
      });
    },
  });
  assert.deepEqual(calls, [{ method: "GET", path: apiPath + "/" + uuid }]);
  assert.equal(outcome.status, "rejected");
  assert.equal(outcome.reason, "operation-rejected");
  assert.equal(outcome.uuid, uuid);
  assert.equal(outcome.source, "accepted");
  assert.doesNotMatch(
    JSON.stringify(read("terminal")),
    /Private request detail/,
  );
  assert.deepEqual(
    await run({ mode: "recover", transport: () => assert.fail("Retry") }),
    outcome,
  );
});

test("a legacy conflict receipt stays unresolved after restart", async (t) => {
  const { run, path, read } = fixture(t);
  await run({ pollAttempts: 0, transport: () => response(202, pending()) });
  const dispatch = read("dispatch");
  dispatch.result.source = "existing";
  writeFileSync(path("dispatch"), JSON.stringify(dispatch));
  assert.deepEqual(
    await run({ mode: "recover", transport: () => assert.fail("Retry") }),
    { status: "unknown", reason: "conflict-operation-unattributed" },
  );
});

test("mismatched accepted-response metadata is never used to poll", async (t) => {
  for (const details of [
    { expected_head_sha: base },
    { merge_method: "squash" },
    { merge_action: "merge_queue" },
    { app: { id: 4321 } },
    { actor: { login: "somebody-else" } },
    { bypass_rules: false },
    { repository_id: 42 },
  ]) {
    await t.test(JSON.stringify(details), async (subtest) => {
      const { run } = fixture(subtest);
      const calls = [];
      const outcome = await run({
        transport: async ({ method }) => {
          calls.push(method);
          return response(202, pending(details));
        },
      });
      assert.deepEqual(calls, ["PUT"]);
      assert.equal(outcome.status, "unknown");
      assert.equal(outcome.reason, "operation-binding-mismatch");
      assert.equal(outcome.uuid, undefined);
      assert.equal(outcome.diagnostic.httpStatus, 202);
      assert.deepEqual(
        await run({ mode: "recover", transport: () => assert.fail("Retry") }),
        outcome,
      );
    });
  }
});

test("a definitive initial refusal remains distinct from absent or malformed responses", async (t) => {
  const { run, read } = fixture(t);
  const outcome = await run({
    transport: async () =>
      response(403, { credentials: "fake-sensitive-value" }),
  });
  assert.equal(outcome.status, "rejected");
  assert.equal(outcome.reason, "submission-refused");
  assert.equal(outcome.diagnostic.httpStatus, 403);
  assert.equal(outcome.diagnostic.requestId, requestId);
  assert.doesNotMatch(JSON.stringify(read("dispatch")), /fake-sensitive-value/);
  assert.deepEqual(
    await run({ mode: "recover", transport: () => assert.fail("Retry") }),
    outcome,
  );
});

test("unknown PUT outcome records only safe diagnostics and never replays", async (t) => {
  const { run, read } = fixture(t);
  const underlying = Object.assign(
    new Error("Authorization: Bearer fake-secret"),
    { code: "UND_ERR_SOCKET" },
  );
  const outcome = await run({
    transport: () => {
      throw new Error("transport failed, fake-secret", { cause: underlying });
    },
  });
  assert.equal(outcome.status, "unknown");
  assert.equal(outcome.reason, "submission-unconfirmed");
  assert.equal(outcome.diagnostic.httpStatus, null);
  assert.equal(outcome.diagnostic.code, "UND_ERR_SOCKET");
  assert.equal(outcome.diagnostic.category, "socket");
  assert.ok(
    outcome.diagnostic.elapsedMs >= 0 &&
      Number.isFinite(Date.parse(outcome.diagnostic.observedAt)),
  );
  assert.doesNotMatch(JSON.stringify(read("dispatch")), /fake-secret/);
  assert.deepEqual(
    await run({
      transport: () => assert.fail("Retry"),
      recheck: () => assert.fail("Recheck"),
    }),
    outcome,
  );
});

test("any 202 body read failure preserves the HTTP correlation without an apparent UUID", async (t) => {
  const { run } = fixture(t);
  const outcome = await run({
    transport: () => ({
      ...response(202),
      async json() {
        throw new Error("fake-secret");
      },
    }),
  });
  assert.ok(outcome.status === "unknown" && !outcome.uuid);
  assert.equal(outcome.diagnostic.category, "unreadable-body");
  assert.equal(outcome.diagnostic.requestId, requestId);
  assert.equal(outcome.diagnostic.httpStatus, 202);
});

test("recheck refusal durably prevents a send and no-intent recovery does not submit", async (t) => {
  const { run, read, journalDirectory } = fixture(t);
  const transport = () => assert.fail("Unexpected HTTP request.");
  const empty = await run({ mode: "recover", transport });
  assert.equal(empty.reason, "missing-original-intent");
  assert.deepEqual(readdirSync(journalDirectory), []);
  const refusal = await run({
    recheck: () => {
      throw Error("untrusted message");
    },
    transport,
  });
  assert.deepEqual(refusal, { status: "not-sent", reason: "recheck-refused" });
  assert.equal(read("intent").state, "recheck-refused");
  assert.deepEqual(await run({ mode: "recover", transport }), refusal);
  assert.deepEqual(await run({ transport }), refusal);
});

test("an exclusive intent protects an in-flight request without attributing a result", async (t) => {
  const { run } = fixture(t);
  let markIssued;
  const issued = new Promise((resolve) => {
    markIssued = resolve;
  });
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  const first = run({
    pollAttempts: 0,
    transport: async () => {
      markIssued();
      await blocked;
      return response(202, pending());
    },
  });
  await issued;
  assert.deepEqual(
    await run({
      transport: () => assert.fail("Another PUT while a sender is in flight."),
    }),
    { status: "unknown", reason: "missing-uuid-receipt" },
  );
  release();
  const observed = await first;
  assert.equal(observed.reason, "uuid-recorded");
  assert.equal(observed.uuid, uuid);
  const different = await run({
    target: { ...target, baseRef: "different-ref" },
    transport: () => assert.fail("Mismatched target"),
  });
  assert.equal(different.reason, "journal-target-mismatch");
});

test("unavailable, pending and mismatched operation GETs stay unresolved", async (t) => {
  const { run } = fixture(t);
  const sent = await run({
    pollAttempts: 0,
    transport: () => response(202, pending()),
  });
  assert.equal(sent.uuid, uuid);
  for (const [expected, reply] of [
    ["operation-unavailable", response(404)],
    ["operation-pending", response(200, pending())],
    [
      "operation-binding-mismatch",
      response(200, { status: "failed", app_id: appId + 1 }),
    ],
  ]) {
    const outcome = await run({
      mode: "recover",
      pollAttempts: 1,
      transport: ({ method }) => {
        assert.equal(method, "GET");
        return reply;
      },
    });
    assert.equal(outcome.status, "unknown");
    assert.equal(outcome.reason, expected);
    assert.equal(outcome.uuid, uuid);
  }
});

test("a symlink at the intent path is an unresolved journal, not permission to send", async (t) => {
  const { run, path } = fixture(t);
  symlinkSync(path("missing"), path("intent"));
  const outcome = await run({
    transport: () => assert.fail("Unexpected HTTP request."),
  });
  assert.equal(outcome.status, "unknown");
  assert.equal(outcome.reason, "journal-or-readback-unavailable");
});
