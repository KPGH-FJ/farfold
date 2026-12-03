import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repository = "KPGH-FJ/farfold";
const sha = /^[a-f0-9]{40}$/;
const limits = {
  filesExclusive: 100,
  comparison: 512 * 1024,
  patch: 240 * 1024,
};

export function reviewTarget(pull, main, preview) {
  const base = main.object?.sha;
  const head = pull.head?.sha;
  const merge = pull.merge_commit_sha;
  assert.ok(
    pull.state === "open" &&
      pull.draft === false &&
      pull.mergeable === true &&
      pull.base?.ref === "main" &&
      pull.base?.sha === base &&
      pull.base?.repo?.full_name === repository &&
      pull.head?.repo?.full_name === repository,
    "Expected a ready, mergeable Farfold PR against current main.",
  );
  assert.ok(
    [base, head, merge].every((id) => sha.test(id ?? "")) &&
      preview.sha === merge &&
      sha.test(preview.commit?.tree?.sha ?? "") &&
      Number.isSafeInteger(pull.changed_files) &&
      pull.changed_files > 0,
    "Could not confirm the candidate and changed-file count.",
  );
  assert.deepEqual(
    preview.parents?.map(({ sha }) => sha),
    [base, head],
    "The current preview does not belong to this base and head.",
  );
  return { pr: pull.number, base, head, merge, files: pull.changed_files };
}

export function reviewIntakeSize(target, comparison, patch) {
  const bytes = { comparison: comparison.length, patch: patch.length };
  const exceeds = [
    ...(target.files >= limits.filesExclusive ? ["files"] : []),
    ...(bytes.comparison > limits.comparison ? ["comparison"] : []),
    ...(bytes.patch >= limits.patch ? ["patch"] : []),
  ];
  const listed = JSON.parse(comparison.toString("utf8"));
  const diff = patch.toString("utf8");
  assert.ok(
    listed.base_commit?.sha === target.base &&
      listed.merge_base_commit?.sha === target.base &&
      Array.isArray(listed.files) &&
      listed.files.length === target.files &&
      listed.files.length < 300 &&
      diff.startsWith("diff --git ") &&
      [...diff.matchAll(/^diff --git /gm)].length === target.files,
    "GitHub did not provide the exact comparison and diff.",
  );
  return {
    target,
    bytes,
    limits,
    result: exceeds.length
      ? "ordinary-intake-too-large"
      : "within-intake-limits",
    exceeds,
  };
}

function github(path, mediaType) {
  return execFileSync(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      ...(mediaType ? ["-H", `Accept: ${mediaType}`] : []),
      `repos/${repository}/${path}`,
    ],
    { maxBuffer: 4 * 1024 * 1024 },
  );
}

function main([number, ...extra]) {
  assert.ok(
    /^[1-9]\d*$/.test(number ?? "") && extra.length === 0,
    "Use delivery-review-preflight.mjs <PR number>.",
  );
  const read = (path) => JSON.parse(github(path));
  const current = () => {
    const pr = read(`pulls/${number}`);
    assert.ok(
      sha.test(pr.merge_commit_sha ?? ""),
      "GitHub has no current merge preview.",
    );
    return reviewTarget(
      pr,
      read("git/ref/heads/main"),
      read(`commits/${pr.merge_commit_sha}`),
    );
  };
  const target = current();
  const path = `compare/${target.base}...${target.merge}`;
  const result = reviewIntakeSize(
    target,
    github(path),
    github(path, "application/vnd.github.diff"),
  );
  assert.deepEqual(
    current(),
    target,
    "The PR changed while measuring the intake.",
  );
  console.log(JSON.stringify(result, null, 2));
  if (result.exceeds.length) process.exitCode = 3;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
