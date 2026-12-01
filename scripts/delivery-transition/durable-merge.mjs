import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

const sha = /^[0-9a-f]{40}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId = (value) => Number.isSafeInteger(value) && value > 0;
const supportedRefusals = new Set([400, 401, 403, 404, 422]);
const codes = new Map([
  ["ABORT_ERR", "aborted"],
  ["ETIMEDOUT", "timeout"],
  ["UND_ERR_CONNECT_TIMEOUT", "connect-timeout"],
  ["UND_ERR_HEADERS_TIMEOUT", "headers-timeout"],
  ["UND_ERR_BODY_TIMEOUT", "body-timeout"],
  ["ECONNRESET", "connection-reset"],
  ["UND_ERR_SOCKET", "socket"],
  ["ECONNREFUSED", "connection-refused"],
  ["ENETUNREACH", "network-unreachable"],
  ["ENOTFOUND", "dns"],
  ["EAI_AGAIN", "dns"],
  ["ERR_TLS_CERT_ALTNAME_INVALID", "tls"],
  ["CERT_HAS_EXPIRED", "tls"],
  ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "tls"],
  ["SELF_SIGNED_CERT_IN_CHAIN", "tls"],
]);

function exactTarget(input) {
  assert.ok(
    input && typeof input === "object",
    "A verified merge target is required.",
  );
  const {
    repository,
    repositoryId,
    pr,
    baseRef,
    base,
    head,
    preview,
    tree,
    appId,
    appSlug,
    checks,
  } = input;
  assert.ok(
    /^[\w.-]+\/[\w.-]+$/.test(repository ?? "") &&
      [repositoryId, pr, appId].every(isId) &&
      typeof baseRef === "string" &&
      /^[A-Za-z0-9_./-]{1,200}$/.test(baseRef) &&
      [base, head, preview, tree].every(
        (value) => typeof value === "string" && sha.test(value),
      ) &&
      new Set([base, head, preview]).size === 3 &&
      /^[a-z0-9-]{1,100}$/.test(appSlug ?? "") &&
      appSlug !== "github-actions",
    "Expected a verified repository, PR, base, head, preview, tree and dedicated App.",
  );
  assert.ok(
    Array.isArray(checks) && checks.length >= 2 && checks.length <= 32,
    "An exact check pair is required.",
  );
  const bound = checks
    .map(({ id, sha: hash, appId: checkApp, name }) => {
      assert.ok(
        isId(id) &&
          [head, preview].includes(hash) &&
          isId(checkApp) &&
          typeof name === "string" &&
          /^[A-Za-z0-9 _./:-]{1,120}$/.test(name),
        "Invalid check binding.",
      );
      return Object.freeze({ id, sha: hash, appId: checkApp, name });
    })
    .sort((a, b) => a.id - b.id);
  assert.ok(
    new Set(bound.map(({ id }) => id)).size === bound.length &&
      bound.some(
        (check) =>
          check.sha === head &&
          check.appId === appId &&
          bound.some(
            (peer) =>
              peer.sha === preview &&
              peer.appId === appId &&
              peer.name === check.name,
          ),
      ),
    "The dedicated App's matching checks must bind the head and preview.",
  );
  return Object.freeze({
    repository,
    repositoryId,
    pr,
    baseRef,
    base,
    head,
    preview,
    tree,
    appId,
    appSlug,
    checks: Object.freeze(bound),
  });
}

function openJournal(path, target) {
  assert.ok(
    typeof path === "string" && isAbsolute(path),
    "Expected an absolute protected journal directory.",
  );
  const dir = openSync(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const { uid, mode: permissions } = fstatSync(dir);
    assert.ok(
      uid === process.geteuid() && (permissions & 0o077) === 0,
      "Journal directory is not protected.",
    );
  } catch (error) {
    closeSync(dir);
    throw error;
  }
  const file = (name) =>
    join(path, `${target.repositoryId}-${target.pr}-${name}.json`);
  return {
    close() {
      closeSync(dir);
    },
    read(name) {
      let fd;
      try {
        fd = openSync(
          file(name),
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
      try {
        const stat = fstatSync(fd);
        assert.ok(
          stat.isFile() &&
            stat.nlink === 1 &&
            stat.uid === process.geteuid() &&
            (stat.mode & 0o077) === 0 &&
            stat.size > 0 &&
            stat.size <= 65536,
          "Journal file is invalid.",
        );
        return JSON.parse(readFileSync(fd, "utf8"));
      } finally {
        closeSync(fd);
      }
    },
    write(name, value) {
      let fd;
      try {
        fd = openSync(
          file(name),
          constants.O_WRONLY |
            constants.O_CREAT |
            constants.O_EXCL |
            constants.O_NOFOLLOW,
          0o600,
        );
      } catch (error) {
        if (error.code === "EEXIST") return false;
        throw error;
      }
      try {
        writeFileSync(fd, JSON.stringify(value) + "\n", "utf8");
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      fsyncSync(dir);
      return true;
    },
  };
}

function transportCategory(error) {
  for (let depth = 0; error && depth < 4; depth++, error = error.cause) {
    if (codes.has(error.code))
      return { category: codes.get(error.code), code: error.code };
    if (error.name === "TimeoutError") return { category: "timeout" };
    if (error.name === "AbortError") return { category: "aborted" };
  }
  return { category: "transport-error" };
}

async function safeRequest(transport, request) {
  const started = performance.now();
  const diagnostic = (fields) => ({
    method: request.method,
    observedAt: new Date().toISOString(),
    elapsedMs: Math.round(performance.now() - started),
    ...fields,
  });
  let response;
  try {
    response = await transport(request);
  } catch (error) {
    return {
      diagnostic: diagnostic({ httpStatus: null, ...transportCategory(error) }),
    };
  }
  const httpStatus = response?.status;
  if (!Number.isInteger(httpStatus) || httpStatus < 100 || httpStatus > 599)
    return {
      diagnostic: diagnostic({
        httpStatus: null,
        category: "invalid-response",
      }),
    };
  let requestId;
  try {
    const value = response.headers?.get?.("x-github-request-id");
    if (
      typeof value === "string" &&
      /^[0-9a-f]{1,32}(?::[0-9a-f]{1,32}){1,5}$/i.test(value)
    )
      requestId = value;
  } catch {}
  const fields = { httpStatus, ...(requestId ? { requestId } : {}) };
  if (request.method === "PUT" ? httpStatus === 202 : httpStatus === 200) {
    try {
      const data = await response.json();
      return {
        data,
        diagnostic: diagnostic({ ...fields, category: "http-response" }),
      };
    } catch {
      return {
        diagnostic: diagnostic({ ...fields, category: "unreadable-body" }),
      };
    }
  }
  // The refusal class is based on its HTTP status, never on arbitrary response text.
  try {
    Promise.resolve(response.body?.cancel?.()).catch(() => {});
  } catch {}
  return { diagnostic: diagnostic({ ...fields, category: "http-response" }) };
}

function recordedSourceMatches(data, intent, id) {
  const { target, body } = intent;
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  return [data, data.details].every((value) => {
    if (value === undefined) return true;
    if (!value || typeof value !== "object" || Array.isArray(value))
      return false;
    const expected = [
      ["uuid", id],
      ["repository_id", target.repositoryId],
      ["pull_number", target.pr],
      ["base_ref", target.baseRef],
      ["expected_base_sha", target.base],
      ["expected_head_sha", body.sha],
      ["merge_preview_sha", target.preview],
      ["merge_method", body.merge_method],
      ["merge_action", body.merge_action],
      ["bypass_rules", body.bypass_rules],
      ["app_id", target.appId],
    ];
    return (
      expected.every(
        ([key, wanted]) => value[key] === undefined || value[key] === wanted,
      ) &&
      (value.app?.id === undefined || value.app.id === target.appId) &&
      (value.app?.slug === undefined || value.app.slug === target.appSlug) &&
      (value.actor?.login === undefined ||
        value.actor.login === target.appSlug + "[bot]")
    );
  });
}

function matchesPending(data, intent, id) {
  return (
    data?.status === "pending" &&
    typeof id === "string" &&
    uuid.test(id) &&
    data.details?.uuid === id &&
    data.details.expected_head_sha === intent.body.sha &&
    data.details.merge_method === intent.body.merge_method &&
    data.details.merge_action === intent.body.merge_action &&
    recordedSourceMatches(data, intent, id)
  );
}

function result(status, reason, options = {}) {
  return { status, reason, ...options };
}

function resumeDispatch(journal, intent) {
  const dispatch = journal.read("dispatch");
  if (!dispatch) return result("unknown", "missing-uuid-receipt");
  assert.equal(
    dispatch.intentSha256,
    intent.intentSha256,
    "Dispatch receipt belongs to a different intent.",
  );
  assert.ok(dispatch.result && typeof dispatch.result === "object");
  if (dispatch.result.status === "accepted") {
    if (dispatch.result.source === "existing")
      return result("unknown", "conflict-operation-unattributed");
    assert.ok(
      typeof dispatch.result.uuid === "string" &&
        uuid.test(dispatch.result.uuid) &&
        dispatch.result.source === "accepted",
      "The dispatch record does not contain a verified UUID.",
    );
    return dispatch.result;
  }
  assert.ok(
    ["rejected", "unknown"].includes(dispatch.result.status),
    "The dispatch outcome is invalid.",
  );
  return dispatch.result;
}

function storedTerminal(journal, intent, accepted) {
  const terminal = journal.read("terminal");
  if (!terminal) return null;
  assert.ok(
    terminal.intentSha256 === intent.intentSha256 &&
      terminal.result?.uuid === accepted.uuid &&
      terminal.result.source === accepted.source &&
      (terminal.result.status === "rejected" ||
        (terminal.result.status === "merged" &&
          sha.test(terminal.result.mergeCommit ?? ""))),
    "The terminal receipt does not match the original operation.",
  );
  return terminal.result;
}

async function observeOperation({
  journal,
  intent,
  accepted,
  transport,
  path,
  pollAttempts,
  delay,
}) {
  const terminal = storedTerminal(journal, intent, accepted);
  if (terminal) return terminal;
  const { uuid: operationId, source } = accepted;
  const bound = { uuid: operationId, source };
  let diagnostic = accepted.diagnostic;
  let reason = "uuid-recorded";
  for (let index = 0; index < pollAttempts; index++) {
    // Isolation can stop here after the receipt is durable. Production uses the default delay.
    await delay(index === 0 ? 0 : 2000);
    const observed = await safeRequest(transport, {
      method: "GET",
      path: `${path}/${operationId}`,
    });
    diagnostic = observed.diagnostic;
    const { data } = observed;
    reason = "operation-unavailable";
    if (!data) continue;
    if (!recordedSourceMatches(data, intent, operationId)) {
      reason = "operation-binding-mismatch";
      break;
    }
    const outcome =
      data.status === "merged" && sha.test(data.details?.sha ?? "")
        ? result("merged", "operation-merged", {
            ...bound,
            mergeCommit: data.details.sha,
            diagnostic,
          })
        : data.status === "failed"
          ? result("rejected", "operation-rejected", { ...bound, diagnostic })
          : null;
    if (outcome) {
      if (
        journal.write("terminal", {
          intentSha256: intent.intentSha256,
          result: outcome,
        })
      )
        return outcome;
      const current = storedTerminal(journal, intent, accepted);
      if (
        current?.status === outcome.status &&
        current.mergeCommit === outcome.mergeCommit
      )
        return current;
      return result("unknown", "conflicting-terminal-readback", {
        ...bound,
        diagnostic,
      });
    }
    reason = matchesPending(data, intent, operationId)
      ? "operation-pending"
      : "unexpected-operation-state";
    if (reason !== "operation-pending") break;
  }
  return result("unknown", reason, { ...bound, diagnostic });
}

/**
 * The owner supplies one protected directory across invocations, an authenticated
 * transport restricted to this repository/App, and a fresh policy/evidence recheck.
 * A returned merge commit identifies the GitHub operation, not the PR/branch audit.
 */
export async function sendOrRecoverMerge({
  journalDirectory,
  target: input,
  transport,
  recheck,
  mode = "send",
  pollAttempts = 4,
  delay = wait,
}) {
  const target = exactTarget(input);
  assert.ok(
    ["send", "recover"].includes(mode) && typeof transport === "function",
  );
  assert.ok(
    Number.isInteger(pollAttempts) &&
      pollAttempts >= 0 &&
      pollAttempts <= 20 &&
      typeof delay === "function",
  );
  const body = Object.freeze({
    sha: target.head,
    merge_method: "merge",
    merge_action: "direct_merge",
    bypass_rules: true,
  });
  const intentSha256 = createHash("sha256")
    .update(JSON.stringify({ target, body }))
    .digest("hex");
  const path = `pulls/${target.pr}/merge-async`;
  let journal;
  try {
    journal = openJournal(journalDirectory, target);
    // Fail closed if a receipt survives but its intent has been lost.
    let intent = journal.read("intent");
    if (!intent) {
      if (journal.read("dispatch") || journal.read("terminal"))
        return result("unknown", "missing-original-intent");
      if (mode === "recover")
        return result("unknown", "missing-original-intent");
      assert.equal(
        typeof recheck,
        "function",
        "An authenticated pre-send recheck is required.",
      );
      let state = "dispatch-intent";
      try {
        if ((await recheck(target)) === false) state = "recheck-refused";
      } catch {
        state = "recheck-refused";
      }
      intent = {
        schemaVersion: 1,
        state,
        intentSha256,
        target,
        body,
        recordedAt: new Date().toISOString(),
      };
      if (journal.write("intent", intent)) {
        if (state === "recheck-refused") return result("not-sent", state);
        const { data, diagnostic } = await safeRequest(transport, {
          method: "PUT",
          path,
          body,
        });
        const { httpStatus } = diagnostic;
        const id = data?.details?.uuid;
        let dispatch;
        if (httpStatus === 409) {
          // A conflict can refer to an operation created before this send.
          dispatch = result("unknown", "conflict-operation-unattributed", {
            diagnostic,
          });
        } else if (httpStatus === 202 && matchesPending(data, intent, id)) {
          dispatch = {
            status: "accepted",
            uuid: id,
            source: "accepted",
            diagnostic,
          };
        } else if (supportedRefusals.has(httpStatus)) {
          dispatch = result("rejected", "submission-refused", { diagnostic });
        } else {
          dispatch = result(
            "unknown",
            data ? "operation-binding-mismatch" : "submission-unconfirmed",
            { diagnostic },
          );
        }
        if (!journal.write("dispatch", { intentSha256, result: dispatch }))
          return result("unknown", "duplicate-dispatch-receipt");
      } else {
        intent = journal.read("intent");
      }
    }
    if (
      intent?.schemaVersion !== 1 ||
      intent.intentSha256 !== intentSha256 ||
      !isDeepStrictEqual(intent.target, target) ||
      !isDeepStrictEqual(intent.body, body)
    )
      return result("unknown", "journal-target-mismatch");
    if (intent.state === "recheck-refused")
      return result("not-sent", intent.state);
    assert.equal(
      intent.state,
      "dispatch-intent",
      "Unexpected original intent state.",
    );
    const accepted = resumeDispatch(journal, intent);
    if (accepted.status !== "accepted") return accepted;
    return await observeOperation({
      journal,
      intent,
      accepted,
      transport,
      path,
      pollAttempts,
      delay,
    });
  } catch {
    // A read, write or permission error never grants a second submission.
    return result("unknown", "journal-or-readback-unavailable");
  } finally {
    journal?.close();
  }
}
