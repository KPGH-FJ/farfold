import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repository = "KPGH-FJ/farfold";
const sha = /^[a-f0-9]{40}$/;
const publicEndpoint =
  /^(?:pulls\/[1-9]\d*|git\/ref\/heads\/main|git\/commits\/[a-f0-9]{40}|compare\/[a-f0-9]{40}\.\.\.[a-f0-9]{40})$/;
const jsonMediaType = "application/vnd.github+json";
const diffMediaType = "application/vnd.github.v3.diff";
const systemPath = "/usr/bin:/bin";
const limits = {
  filesExclusive: 100,
  comparison: 512 * 1024,
  patch: 240 * 1024,
};
const localDiffBuffer = 64 * 1024 * 1024;

export function reviewTarget(pull, main, preview, candidate) {
  const base = main.object?.sha;
  const head = pull.head?.sha;
  const merge = pull.merge_commit_sha;
  const tree = candidate?.tree?.sha;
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
      candidate?.sha === head &&
      sha.test(tree ?? "") &&
      Number.isSafeInteger(pull.changed_files) &&
      pull.changed_files > 0,
    "Could not confirm the candidate and changed-file count.",
  );
  assert.deepEqual(
    preview.parents?.map(({ sha }) => sha),
    [base, head],
    "The current preview does not belong to this base and head.",
  );
  assert.equal(
    preview.tree?.sha,
    tree,
    "The current preview and candidate source trees differ.",
  );
  return {
    pr: pull.number,
    base,
    head,
    merge,
    tree,
    files: pull.changed_files,
  };
}

const opaqueBinary = /^Binary files .+ differ$/m;
const indexLine = /^index ([a-f0-9]{4,40})\.\.([a-f0-9]{4,40})(\s\d+)?$/;
const patchBlocks = (patch) => patch.split(/(?=^diff --git )/m);
const blockHeader = (block) => block.slice(0, block.indexOf("\n"));

function matchesOpaqueBlock(remote, canonical) {
  const remoteLines = remote.split("\n");
  const canonicalLines = canonical.split("\n");
  return (
    remoteLines.length === canonicalLines.length &&
    remoteLines.every((line, index) => {
      const expectedLine = canonicalLines[index];
      if (line === expectedLine) return true;
      const actual = indexLine.exec(line);
      const expected = indexLine.exec(expectedLine);
      return (
        actual &&
        expected &&
        expected[1].startsWith(actual[1]) &&
        expected[2].startsWith(actual[2]) &&
        actual[3] === expected[3]
      );
    })
  );
}

function completeBinaryDiff(target, patch, run) {
  // Latin-1 provides a byte-for-byte round trip for the supplied text hunks.
  const raw = patch.toString("latin1");
  if (!opaqueBinary.test(raw)) return patch;
  let headTree;
  try {
    headTree = run(["rev-parse", "--verify", `${target.head}^{tree}`])
      .toString("utf8")
      .trim();
  } catch {
    throw new Error(
      `The pinned candidate ${target.head} is unavailable locally. Fetch it and retry the binary diff check.`,
    );
  }
  assert.equal(
    headTree,
    target.tree,
    "The local candidate tree differs from the GitHub candidate tree.",
  );
  const options = [
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--full-index",
    "--src-prefix=a/",
    "--dst-prefix=b/",
  ];
  const localDiff = (extra) => {
    let bytes;
    try {
      bytes = run([...options, ...extra, target.base, target.head, "--"]);
    } catch (error) {
      if (error.code !== "ENOBUFS") throw error;
      throw new Error(
        "The local binary diff exceeded the 64 MiB verification buffer. Split the candidate or use the authorized segmented review.",
      );
    }
    return new Map(
      patchBlocks(bytes.toString("latin1")).map((block) => [
        blockHeader(block),
        block,
      ]),
    );
  };
  const localOpaque = localDiff([]);
  const localBinary = localDiff(["--binary"]);
  const completed = patchBlocks(raw).map((block) => {
    if (!opaqueBinary.test(block)) return block;
    const header = blockHeader(block);
    const opaque = localOpaque.get(header);
    const binary = localBinary.get(header);
    assert.ok(
      opaque &&
        opaqueBinary.test(opaque) &&
        matchesOpaqueBlock(block, opaque) &&
        binary &&
        /^GIT binary patch$/m.test(binary),
      "A GitHub opaque binary diff does not match the exact local binary change.",
    );
    return binary;
  });
  return Buffer.from(completed.join(""), "latin1");
}

export function localGitReader(repositoryDirectory, execute = execFileSync) {
  return (args, input) =>
    execute("/usr/bin/git", args, {
      cwd: repositoryDirectory,
      env: {
        PATH: systemPath,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: devNull,
        GIT_NO_LAZY_FETCH: "1",
        GIT_TERMINAL_PROMPT: "0",
      },
      input,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      maxBuffer: localDiffBuffer,
      timeout: 30_000,
    });
}

function verifyPatchTree(target, paths, patch, repositoryDirectory) {
  const git = localGitReader(repositoryDirectory);
  const objects = git([
    "rev-parse",
    "--path-format=absolute",
    "--git-path",
    "objects",
  ])
    .toString("utf8")
    .trimEnd();
  const scratch = mkdtempSync(join(tmpdir(), "farfold-review-intake-"));
  const run = (args, input) => git([`--git-dir=${scratch}`, ...args], input);
  try {
    run(["init", "--bare", "--quiet", "--template="]);
    writeFileSync(
      join(scratch, "objects", "info", "alternates"),
      objects + "\n",
    );
    try {
      run(["read-tree", target.base]);
    } catch {
      throw new Error(
        `The pinned baseline ${target.base} is unavailable locally. Fetch it and retry.`,
      );
    }
    const completePatch = completeBinaryDiff(target, patch, run);
    try {
      run(["apply", "--cached", "--whitespace=nowarn", "-"], completePatch);
    } catch {
      throw new Error(
        "The GitHub diff cannot be applied to the pinned baseline.",
      );
    }
    assert.equal(
      run(["write-tree"]).toString("utf8").trim(),
      target.tree,
      "The GitHub diff does not reconstruct the exact candidate tree.",
    );
    const appliedPaths = run([
      "diff",
      "--cached",
      "--name-only",
      "-z",
      "--no-renames",
      target.base,
      "--",
    ])
      .toString("utf8")
      .split("\0")
      .filter(Boolean);
    assert.deepEqual(
      appliedPaths.sort(),
      paths.sort(),
      "The GitHub comparison paths differ from the applied diff paths.",
    );
    return completePatch;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function reviewIntakeSize(
  target,
  comparison,
  patch,
  repositoryDirectory = process.cwd(),
) {
  const bytes = {
    comparison: comparison?.length ?? null,
    patch: patch?.length ?? null,
    completePatch: null,
  };
  const exceeds = [
    ...(target.files >= limits.filesExclusive ? ["files"] : []),
    ...(bytes.comparison > limits.comparison ? ["comparison"] : []),
    ...(bytes.patch >= limits.patch ? ["patch"] : []),
  ];
  if (exceeds.length) {
    return {
      target,
      bytes,
      limits,
      result: "ordinary-intake-too-large",
      exceeds,
    };
  }
  const listed = JSON.parse(comparison.toString("utf8"));
  const diff = patch.toString("utf8");
  assert.ok(
    listed.base_commit?.sha === target.base &&
      listed.merge_base_commit?.sha === target.base &&
      Array.isArray(listed.files) &&
      listed.files.length === target.files &&
      diff.startsWith("diff --git ") &&
      [...diff.matchAll(/^diff --git /gm)].length === target.files,
    "GitHub did not provide the exact comparison and diff.",
  );
  const destinations = new Set();
  const paths = new Set();
  for (const {
    filename,
    previous_filename: previous,
    status,
  } of listed.files) {
    const moved = status === "renamed" || status === "copied";
    assert.ok(
      typeof filename === "string" &&
        filename.length > 0 &&
        !destinations.has(filename) &&
        (!moved ||
          (typeof previous === "string" &&
            previous.length > 0 &&
            previous !== filename)),
      "GitHub did not provide unique and complete comparison paths.",
    );
    destinations.add(filename);
    paths.add(filename);
    if (status === "renamed") paths.add(previous);
  }
  const completePatch = verifyPatchTree(
    target,
    [...paths],
    patch,
    repositoryDirectory,
  );
  bytes.completePatch = completePatch.length;
  if (bytes.completePatch >= limits.patch) exceeds.push("completePatch");
  let result = "within-intake-limits";
  if (exceeds.length) result = "ordinary-intake-too-large";
  // The current ordinary worker reads only the API diff. Local reconstruction
  // proves tree identity but does not deliver that binary material to review.
  else if (opaqueBinary.test(diff))
    result = "ordinary-intake-incomplete-binary";
  return {
    target,
    bytes,
    limits,
    result,
    exceeds,
  };
}

function readMaterial(read, path, mediaType, limit) {
  try {
    return { buffer: read(path, mediaType), truncated: false };
  } catch (error) {
    if (
      error.code !== "ENOBUFS" ||
      !Buffer.isBuffer(error.stdout) ||
      error.stdout.length <= limit
    )
      throw error;
    return { buffer: error.stdout, truncated: true };
  }
}

export function measureReviewMaterial(target, read) {
  if (target.files >= limits.filesExclusive) return reviewIntakeSize(target);
  const path = `compare/${target.base}...${target.merge}`;
  const comparison = readMaterial(read, path, undefined, limits.comparison);
  const patch =
    comparison.buffer.length > limits.comparison
      ? null
      : readMaterial(read, path, diffMediaType, limits.patch);
  const result = reviewIntakeSize(target, comparison.buffer, patch?.buffer);
  const bytesLowerBound = [
    ...(comparison.truncated ? ["comparison"] : []),
    ...(patch?.truncated ? ["patch"] : []),
  ];
  return bytesLowerBound.length ? { ...result, bytesLowerBound } : result;
}

export function readPublicGitHub(
  path,
  mediaType = jsonMediaType,
  execute = execFileSync,
) {
  assert.ok(
    typeof path === "string" &&
      path.trim() === path &&
      publicEndpoint.test(path),
    "Unsupported public GitHub endpoint.",
  );
  assert.ok(
    mediaType === jsonMediaType || mediaType === diffMediaType,
    "Unsupported public GitHub media type.",
  );
  return execute(
    "/usr/bin/curl",
    [
      "--disable",
      "--silent",
      "--show-error",
      "--fail",
      "--proto",
      "=https",
      "--request",
      "GET",
      "--connect-timeout",
      "18",
      "--max-time",
      "30",
      "-H",
      "X-GitHub-Api-Version: 2022-11-28",
      "-H",
      `Accept: ${mediaType}`,
      `https://api.github.com/repos/${repository}/${path}`,
    ],
    {
      env: { PATH: systemPath },
      stdio: ["ignore", "pipe", "pipe"],
      // Retain one byte beyond the accepted comparison limit as overflow proof.
      maxBuffer: limits.comparison + 1,
      timeout: 32_000,
    },
  );
}

function main([number, expectedBase, ...extra]) {
  assert.ok(
    /^[1-9]\d*$/.test(number ?? "") &&
      (expectedBase === undefined || sha.test(expectedBase)) &&
      extra.length === 0,
    "Use delivery-review-preflight.mjs <PR number> [verified main SHA].",
  );
  const read = (path) => JSON.parse(readPublicGitHub(path));
  const current = () => {
    const pr = read(`pulls/${number}`);
    assert.ok(
      sha.test(pr.merge_commit_sha ?? "") && sha.test(pr.head?.sha ?? ""),
      "GitHub has no current candidate or merge preview.",
    );
    const main = read("git/ref/heads/main");
    if (expectedBase !== undefined)
      assert.equal(
        main.object?.sha,
        expectedBase,
        "Protected main moved after the local fetch.",
      );
    return reviewTarget(
      pr,
      main,
      read(`git/commits/${pr.merge_commit_sha}`),
      read(`git/commits/${pr.head.sha}`),
    );
  };
  const target = current();
  const result = measureReviewMaterial(target, readPublicGitHub);
  assert.deepEqual(
    current(),
    target,
    "The PR changed while measuring the intake.",
  );
  console.log(JSON.stringify(result, null, 2));
  if (result.result !== "within-intake-limits") process.exitCode = 3;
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
