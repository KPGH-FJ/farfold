import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import {
  decodeAuthorizedRequest,
  requestName,
} from "./publish-cloud-lease.mjs";
import { appId, repository, repositoryId } from "./delivery-app-transport.mjs";

export const programFiles = [
  "cloud-publisher-preflight.mjs",
  "launch-cloud-root.sh",
  "cloud-publisher-scope-proof.mjs",
  "cloud-publisher-issuer.mjs",
  "publish-cloud-lease.mjs",
  "delivery-app-transport.mjs",
];
const ownerId = 244309353;
const envName = "farfold-final-publisher";
const envPath = "environments/" + envName;
const leaseName = "FARFOLD_FINAL_PUBLISHER_LEASE";
const keyName = "FARFOLD_FINAL_PUBLISHER_PRIVATE_KEY";
const sourcePath = "scripts/delivery-transition/";
const controlMarker = ".github/farfold-cloud-publisher-scope-control.md";
const controlDigest =
  "9f2d85630349b144947fb5c39deea08d25f7cd4063e77df76e0473e7cf917c1f";
const ghSHA =
  "2216d48b34858d5b4b13daad2c9e9c46f8c8952476646e1fb367e864074608e8";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

function complete(page, field) {
  assert.ok(
    Array.isArray(page?.[field]) &&
      page.total_count === page[field].length &&
      page.total_count < 100,
    "The GitHub " + field + " listing is incomplete.",
  );
  return page[field];
}

export function verifyCloudPublicationPreflight({
  user,
  read,
  file,
  target,
  mode,
}) {
  assert.ok(
    user.id === ownerId && user.login === "KPGH-FJ",
    "The protected issuer requires the enrolled repository owner.",
  );
  const repo = read("");
  assert.ok(
    repo.id === repositoryId &&
      repo.full_name === repository &&
      repo.default_branch === "main" &&
      repo.permissions?.admin === true,
    "Authenticated Farfold main administration is unavailable.",
  );
  const pull = read("pulls/" + target.pr);
  const ref = read("git/ref/heads/main");
  assert.ok(
    pull.number === target.pr &&
      pull.state === "open" &&
      pull.draft === false &&
      pull.merged === false &&
      pull.head?.repo?.id === repositoryId &&
      pull.base?.repo?.id === repositoryId &&
      pull.base.ref === "main" &&
      pull.base.sha === target.base &&
      pull.head.sha === target.head &&
      pull.merge_commit_sha === target.merge &&
      ref.ref === "refs/heads/main" &&
      ref.object?.sha === target.base,
    "The selected PR, candidate, preview or protected main has changed.",
  );
  const preview = read("git/commits/" + target.merge);
  assert.equal(preview.sha, target.merge);
  assert.deepEqual(
    preview.parents?.map(({ sha }) => sha),
    [target.base, target.head],
    "The selected GitHub preview has different parents.",
  );

  const environment = read(envPath);
  assert.ok(
    environment.name === envName && Number.isSafeInteger(environment.id),
  );
  assert.deepEqual(environment.deployment_branch_policy, {
    protected_branches: false,
    custom_branch_policies: true,
  });
  assert.deepEqual(
    environment.protection_rules?.map(({ type }) => type),
    ["branch_policy"],
  );
  const branches = complete(
    read(envPath + "/deployment-branch-policies?per_page=100"),
    "branch_policies",
  );
  assert.ok(
    branches.length === 1 &&
      branches[0].type === "branch" &&
      branches[0].name === "main",
    "The publisher Environment is not limited to Branch main.",
  );
  const variable = read(envPath + "/variables/FARFOLD_FINAL_PUBLISHER_APP_ID");
  assert.ok(
    variable.name === "FARFOLD_FINAL_PUBLISHER_APP_ID" &&
      variable.value === String(appId),
    "The publisher Environment App identity changed.",
  );
  for (const path of ["actions/secrets", envPath + "/secrets"]) {
    const secrets = complete(read(path + "?per_page=100"), "secrets");
    assert.ok(
      !secrets.some(({ name }) => name === leaseName || name === keyName),
      "An existing publisher lease or a long-lived key is present. No credential will be overwritten.",
    );
  }

  const source = read("git/commits/" + target.base);
  assert.ok(
    source.sha === target.base && /^[a-f0-9]{40}$/.test(source.tree?.sha ?? ""),
    "Could not resolve the protected main tree.",
  );
  const files = [
    ".github/workflows/delivery-final.yml",
    ...programFiles.map((name) => sourcePath + name),
  ];
  const hashes = {};
  for (const path of files) {
    const record = read("contents/" + path + "?ref=" + target.base);
    const bytes = Buffer.from(record.content ?? "", "base64");
    assert.ok(
      record.type === "file" &&
        record.path === path &&
        record.encoding === "base64" &&
        bytes.length > 0 &&
        bytes.length < 64 * 1024 &&
        createHash("sha1")
          .update("blob " + bytes.length + "\0")
          .update(bytes)
          .digest("hex") === record.sha,
      "The protected main file could not be read exactly: " + path,
    );
    if (path === files[0]) {
      assert.ok(
        /^\s+lease_digest:\s*$/m.test(bytes.toString("utf8")) &&
          bytes.includes(Buffer.from("environment: " + envName)),
        "The protected main does not have the exact lease consumer.",
      );
    } else {
      const staged = file(path.slice(sourcePath.length));
      assert.ok(
        staged.equals(bytes),
        "The staged publisher file differs from protected main: " + path,
      );
    }
    hashes[path] = digest(bytes);
  }
  const current = read("git/ref/heads/main");
  assert.ok(
    current.ref === "refs/heads/main" && current.object?.sha === target.base,
    "Protected main changed during preflight.",
  );
  let scopeReference;
  if (mode === "--scope-test") {
    const changed = read("pulls/" + target.pr + "/files?per_page=100");
    const marker = read("contents/" + controlMarker + "?ref=" + target.head);
    assert.ok(
      pull.changed_files === 1 &&
        Array.isArray(changed) &&
        changed.length === 1 &&
        changed[0].filename === controlMarker &&
        changed[0].status === "added" &&
        changed[0].sha === marker.sha &&
        marker.type === "file" &&
        marker.path === controlMarker &&
        marker.encoding === "base64" &&
        digest(Buffer.from(marker.content ?? "", "base64")) === controlDigest,
      "Scope testing requires the exact one-file authorized control PR.",
    );
    const observed = read(
      "pulls/30/merge-async/13422ca9-6a35-4f9d-a430-37f8f05e32e3",
      "2026-03-10",
    );
    assert.ok(
      observed.status === "merged" &&
        observed.details?.sha === "da9f8083e91736ca7e2c1e1abee28e0aea47cf00",
      "The #30 authorization comparator is no longer available. A new approved read-only comparator is required.",
    );
    scopeReference = {
      pr: 30,
      status: observed.status,
      mergeCommit: observed.details.sha,
    };
  }
  return {
    event: "farfold-cloud-publisher-preflight-current",
    repository,
    repositoryId,
    appId,
    target,
    environmentId: environment.id,
    hashes,
    ...(scopeReference ? { scopeReference } : {}),
  };
}

function ghRead(binary, route, version = "2022-11-28") {
  let contents;
  try {
    contents = execFileSync(
      binary,
      [
        "api",
        "--hostname",
        "github.com",
        "--header",
        "X-GitHub-Api-Version: " + version,
        route,
      ],
      {
        encoding: "utf8",
        timeout: 25_000,
        maxBuffer: 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  } catch {
    throw Error(
      "Authenticated GitHub read failed at " + route.split("?")[0] + ".",
    );
  }
  return JSON.parse(contents);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    assert.equal(
      process.argv.length,
      5,
      "Expected the authorized request digest, launch stage and mode.",
    );
    assert.equal(
      process.geteuid(),
      501,
      "Use the existing repository owner to read GitHub preflight.",
    );
    assert.ok(
      ["--check", "--run", "--scope-test"].includes(process.argv[4]),
      "Unexpected publisher launch mode.",
    );
    const stage = dirname(fileURLToPath(import.meta.url));
    assert.equal(stage, process.argv[3]);
    assert.match(
      stage,
      /^\/private\/tmp\/farfold-cloud-publisher\.[A-Za-z0-9]+$|^\/usr\/local\/libexec\/\.farfold-replacement\.[A-Za-z0-9]+$/,
    );
    const binary = stage.startsWith("/usr/local/")
      ? join(stage, "gh")
      : "/Users/tw/.local/bin/gh";
    const tool = lstatSync(binary);
    assert.ok(
      tool.isFile() && digest(readFileSync(binary)) === ghSHA,
      "Unexpected GitHub executable.",
    );
    const target = decodeAuthorizedRequest(
      readFileSync(join(stage, requestName)),
      process.argv[2],
    );
    const result = verifyCloudPublicationPreflight({
      user: ghRead(binary, "user"),
      target,
      mode: process.argv[4],
      read: (path, version) =>
        ghRead(
          binary,
          "repos/" + repository + (path ? "/" + path : ""),
          version,
        ),
      file: (name) => readFileSync(join(stage, name)),
    });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "farfold-cloud-publisher-preflight-stopped",
        message: String(error.message).split("\n")[0].slice(0, 240),
      }),
    );
    process.exitCode = 1;
  }
}
