import assert from "node:assert/strict";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
} from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { request as requestHttps } from "node:https";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

export const repository = "KPGH-FJ/farfold";
export const repositoryId = 1348426218;
export const appId = 5913751;
export const custody =
  "/usr/local/libexec/farfold-delivery-review/.publisher-pr15-custody";
const apiOrigin = "https://api.github.com";
const repoPath = "/repos/" + repository;
const timeout = 25_000;
const allowedCodes = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
  "CERT_HAS_EXPIRED",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

async function readRootFile(path, max, secret = false) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const before = await file.stat();
    assert.ok(
      before.isFile() &&
        before.uid === 0 &&
        before.nlink === 1 &&
        !(before.mode & (secret ? 0o077 : 0o022)) &&
        before.size > 0 &&
        before.size <= max,
      "Unexpected protected publisher file",
    );
    const bytes = await file.readFile();
    const after = await file.stat();
    assert.ok(
      bytes.length === before.size && after.ctimeMs === before.ctimeMs,
      "Protected publisher file changed during the read",
    );
    return bytes;
  } finally {
    await file.close();
  }
}

async function appJwt() {
  assert.equal(
    process.geteuid(),
    0,
    "Publisher uses the existing protected local custody",
  );
  const receipt = JSON.parse(
    await readRootFile(
      "/usr/local/libexec/farfold-delivery-review/pr15-publisher-custody.json",
      4096,
    ),
  );
  const pem = await readRootFile(custody + "/publisher.pem", 16 * 1024, true);
  try {
    const key = createPrivateKey(pem);
    const fingerprint = createHash("sha256")
      .update(createPublicKey(key).export({ type: "spki", format: "der" }))
      .digest("base64");
    assert.ok(
      receipt.appId === appId &&
        receipt.rootOnly === true &&
        receipt.installationGithubReadConfirmed === true &&
        Number.isSafeInteger(receipt.installationId) &&
        receipt.installationId > 0 &&
        key.asymmetricKeyType === "rsa" &&
        fingerprint === receipt.newFingerprint,
      "Publisher custody does not match its enrollment",
    );
    const now = Math.floor(Date.now() / 1000);
    const encode = (row) =>
      Buffer.from(JSON.stringify(row)).toString("base64url");
    const claims =
      encode({ alg: "RS256", typ: "JWT" }) +
      "." +
      encode({ iat: now - 60, exp: now + 300, iss: appId });
    return {
      jwt:
        claims +
        "." +
        sign("RSA-SHA256", Buffer.from(claims), key).toString("base64url"),
      installationId: receipt.installationId,
    };
  } finally {
    pem.fill(0);
  }
}

export function requestFreshMerge(
  url,
  { method, signal, headers, body },
  connect = requestHttps,
) {
  assert.ok(
    url.origin === apiOrigin &&
      method === "PUT" &&
      url.search === "" &&
      /^\/repos\/KPGH-FJ\/farfold\/pulls\/[1-9][0-9]*\/merge-async$/.test(
        url.pathname,
      ) &&
      typeof body === "string",
    "Expected a scoped GitHub merge request",
  );
  return new Promise((resolve, reject) => {
    const request = connect(
      url,
      {
        method,
        agent: false,
        rejectUnauthorized: true,
        signal,
        headers: {
          ...headers,
          connection: "close",
          "accept-encoding": "identity",
          "cache-control": "no-store",
          "content-length": String(Buffer.byteLength(body)),
        },
      },
      (response) => {
        const stream = Readable.toWeb(response);
        resolve({
          status: response.statusCode,
          headers: new Headers(response.headers),
          body: stream,
          json: () => new Response(stream).json(),
          reusedSocket: request.reusedSocket,
        });
      },
    );
    request.once("error", reject);
    request.end(body);
  });
}

async function request(
  auth,
  path,
  { method = "GET", body, fetcher = fetch } = {},
) {
  const url = new URL(path, apiOrigin);
  assert.ok(
    path.startsWith("/") && url.origin === apiOrigin,
    "Unexpected authenticated GitHub route",
  );
  const started = Date.now();
  const signal = AbortSignal.timeout(timeout);
  try {
    const send = method === "PUT" ? requestFreshMerge : fetcher;
    return await send(url, {
      method,
      redirect: "error",
      cache: "no-store",
      signal,
      headers: {
        accept: "application/vnd.github+json",
        authorization: "Bearer " + auth,
        "user-agent": "Farfold-protected-delivery",
        "x-github-api-version": url.pathname.includes("/merge-async")
          ? "2026-03-10"
          : "2022-11-28",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (cause) {
    const code =
      cause?.name === "TimeoutError" || signal.reason?.name === "TimeoutError"
        ? "ETIMEDOUT"
        : (cause?.cause?.code ?? cause?.code);
    const error = new Error("GitHub " + method + " transport failed.");
    error.code = allowedCodes.has(code) ? code : "GITHUB_TRANSPORT";
    error.elapsedMs = Date.now() - started;
    throw error;
  }
}

async function parsed(auth, path, options = {}) {
  const response = await request(auth, path, options);
  const { status = 200 } = options;
  if (response.status !== status) {
    await response.body?.cancel();
    throw new Error(
      "GitHub " +
        (options.method ?? "GET") +
        " replied HTTP " +
        response.status +
        ".",
    );
  }
  if (status === 204 || status === 401) {
    await response.body?.cancel();
    return null;
  }
  return response.json();
}

function checkPermissions(actual, expected) {
  const { metadata, ...permissions } = actual ?? {};
  assert.ok(
    metadata === undefined || metadata === "read",
    "Unexpected publisher metadata permission",
  );
  assert.deepEqual(permissions, expected, "Unexpected publisher permissions");
}

async function withCredential(
  scope,
  use,
  { mint = appJwt, get = parsed, raw = request, wait = sleep } = {},
) {
  const full = { checks: "write", contents: "write" };
  const enrolled = await mint();
  let token;
  try {
    const { jwt, installationId } = enrolled;
    const [app, installation] = await Promise.all([
      get(jwt, "/app"),
      get(jwt, repoPath + "/installation"),
    ]);
    assert.ok(
      app.id === appId &&
        app.owner?.login === "KPGH-FJ" &&
        installation.id === installationId &&
        installation.app_id === appId &&
        installation.account?.login === "KPGH-FJ" &&
        installation.repository_selection === "selected" &&
        installation.suspended_at === null,
      "Unexpected publisher installation",
    );
    checkPermissions(app.permissions, full);
    checkPermissions(installation.permissions, full);
    const issued = await get(
      jwt,
      "/app/installations/" + installationId + "/access_tokens",
      {
        method: "POST",
        status: 201,
        body: { repository_ids: [repositoryId], permissions: scope },
      },
    );
    token = issued.token;
    delete issued.token;
    assert.ok(
      typeof token === "string" && token.length > 20,
      "Missing scoped installation credential",
    );
    checkPermissions(issued.permissions, scope);
    const lifetime = Date.parse(issued.expires_at) - Date.now();
    assert.ok(
      lifetime > 0 && lifetime <= 3_660_000,
      "Unexpected scoped installation expiration",
    );
    const membership = await get(
      token,
      "/installation/repositories?per_page=2",
    );
    assert.ok(
      membership.total_count === 1 &&
        membership.repositories.length === 1 &&
        membership.repositories[0].id === repositoryId &&
        membership.repositories[0].full_name === repository,
      "Unexpected publisher repository access",
    );
    return await use({
      get: (path, options) => get(token, path, options),
      raw: (path, options) => raw(token, path, options),
    });
  } finally {
    delete enrolled.jwt;
    if (typeof token === "string") {
      await get(token, "/installation/token", {
        method: "DELETE",
        status: 204,
      });
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        const checked = await raw(
          token,
          "/installation/repositories?per_page=2",
        );
        await checked.body?.cancel();
        if (checked.status === 401) break;
        assert.ok(
          checked.status === 200 && attempt < 4,
          "GitHub did not confirm token revocation (HTTP " +
            checked.status +
            ").",
        );
        await wait(750);
      }
      token = undefined;
    }
  }
}

export function withCheckWriter(use, injected) {
  return withCredential(
    { checks: "write", contents: "read" },
    ({ get }) =>
      use({
        create: (body) =>
          get(repoPath + "/check-runs", { method: "POST", status: 201, body }),
        update: (id, body) => {
          assert.ok(
            Number.isSafeInteger(id) && id > 0,
            "Invalid publisher check ID",
          );
          return get(repoPath + "/check-runs/" + id, { method: "PATCH", body });
        },
      }),
    injected,
  );
}

export function withMergeTransport(pr, use, injected) {
  assert.ok(Number.isSafeInteger(pr) && pr > 0);
  const endpoint = "pulls/" + pr + "/merge-async";
  const operation = new RegExp(
    "^" + endpoint + "/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$",
    "i",
  );
  return withCredential(
    { contents: "write" },
    ({ raw }) =>
      use(({ method, path, body }) => {
        assert.ok(
          (method === "PUT" && path === endpoint) ||
            (method === "GET" && operation.test(path)),
          "The contents credential is limited to this exact merge endpoint",
        );
        return raw(repoPath + "/" + path, { method, body });
      }),
    injected,
  );
}
