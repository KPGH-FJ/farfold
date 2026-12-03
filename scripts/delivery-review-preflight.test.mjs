import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  measureReviewMaterial,
  reviewIntakeSize,
  reviewTarget,
} from "./delivery-review-preflight.mjs";

const repo = { full_name: "KPGH-FJ/farfold" };
const base = "a".repeat(40);
const head = "b".repeat(40);
const merge = "c".repeat(40);
const tree = "d".repeat(40);
const pull = {
  state: "open",
  draft: false,
  mergeable: true,
  number: 38,
  base: { ref: "main", sha: base, repo },
  head: { sha: head, repo },
  merge_commit_sha: merge,
  changed_files: 1,
};
const main = { object: { sha: base } };
const candidate = { sha: head, tree: { sha: tree } };
const preview = {
  ...candidate,
  sha: merge,
  parents: [{ sha: base }, { sha: head }],
};
const comparisonFor = (base, files) =>
  Buffer.from(
    JSON.stringify({
      base_commit: { sha: base },
      merge_base_commit: { sha: base },
      files,
    }),
  );
const diff = "diff --git a/example b/example\n";

function withRepository(check, { binary = false, largeBinary = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "farfold-intake-fixture-"));
  const git = (...args) => execFileSync("git", args, { cwd: directory });
  const commit = (message) =>
    git(
      "-c",
      "user.name=Test Author",
      "-c",
      "user.email=intake@example.test",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "-m",
      message,
    );
  const previous = "docs/旧 file.md";
  const filename = "docs/renamed file.md";
  const changed = "docs/changed file.md";
  const binaryPath = "docs/sample bin.dat";
  const added = "docs/added sample.dat";
  const removed = "docs/removed sample.dat";
  try {
    git("init", "--quiet", "--template=");
    mkdirSync(join(directory, "docs"));
    writeFileSync(join(directory, previous), "renamed content\n");
    writeFileSync(join(directory, changed), "initial content\n");
    if (binary)
      writeFileSync(join(directory, binaryPath), Buffer.from([0, 1, 2, 3]));
    if (largeBinary)
      writeFileSync(
        join(directory, removed),
        Buffer.concat([Buffer.from([0]), randomBytes(900_000)]),
      );
    git("add", ".");
    commit("baseline");
    const base = git("rev-parse", "HEAD").toString().trim();
    renameSync(join(directory, previous), join(directory, filename));
    writeFileSync(join(directory, changed), "desired content\n");
    if (binary)
      writeFileSync(join(directory, binaryPath), Buffer.from([0, 1, 2, 4]));
    if (largeBinary) {
      unlinkSync(join(directory, removed));
      writeFileSync(join(directory, added), Buffer.from([0, 1, 2, 4]));
    }
    git("add", "-A");
    commit("candidate");
    const head = git("rev-parse", "HEAD").toString().trim();
    const tree = git("rev-parse", "HEAD^{tree}").toString().trim();
    const patch = git("diff", "--no-ext-diff", "--find-renames", base, "HEAD");
    const files = [
      { filename: changed, status: "modified" },
      { filename, previous_filename: previous, status: "renamed" },
    ];
    if (binary) files.push({ filename: binaryPath, status: "modified" });
    if (largeBinary)
      files.push(
        { filename: added, status: "added" },
        { filename: removed, status: "removed" },
      );
    check({
      target: { base, head, tree, files: files.length },
      patch,
      files,
      directory,
    });
    expect(git("status", "--porcelain=v1").toString()).toBe("");
    expect(git("write-tree").toString().trim()).toBe(tree);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

it("measures bytes for the exact ready PR and preserves the strict patch boundary", () => {
  const target = reviewTarget(pull, main, preview, candidate);
  expect(target).toMatchObject({ head, merge, tree });
  const comparison = comparisonFor(base, [{ filename: "example" }]);
  const atPatchLimit = Buffer.from(diff + " ".repeat(240 * 1024 - diff.length));
  expect(reviewIntakeSize(target, comparison, atPatchLimit)).toMatchObject({
    result: "ordinary-intake-too-large",
    exceeds: ["patch"],
  });
  const tooLarge = Buffer.concat([
    comparison,
    Buffer.alloc(512 * 1024 + 1 - comparison.length, " "),
  ]);
  expect(reviewIntakeSize(target, tooLarge, Buffer.from(diff)).exceeds).toEqual(
    ["comparison"],
  );
});

it("reports byte overflow even if the comparison or patch cannot be read in full", () => {
  const target = reviewTarget(pull, main, preview, candidate);
  const partial = Buffer.alloc(4 * 1024 * 1024, "a");
  expect(reviewIntakeSize(target, partial)).toMatchObject({
    result: "ordinary-intake-too-large",
    bytes: { comparison: partial.length, patch: null },
    exceeds: ["comparison"],
  });
  expect(
    reviewIntakeSize(
      target,
      comparisonFor(base, [{ filename: "example" }]),
      partial,
    ),
  ).toMatchObject({
    result: "ordinary-intake-too-large",
    exceeds: ["patch"],
  });
});

it("reports an overflowing subprocess response as a capacity result with a byte lower bound", () => {
  const target = reviewTarget(pull, main, preview, candidate);
  const readLarge = () =>
    execFileSync(
      process.execPath,
      ["-e", "process.stdout.write(Buffer.alloc(5 * 1024 * 1024, 97))"],
      { maxBuffer: 4 * 1024 * 1024 },
    );
  expect(measureReviewMaterial(target, readLarge)).toMatchObject({
    result: "ordinary-intake-too-large",
    exceeds: ["comparison"],
    bytesLowerBound: ["comparison"],
    bytes: { patch: null },
  });
  expect(
    measureReviewMaterial(target, (_path, mediaType) =>
      mediaType ? readLarge() : comparisonFor(base, [{ filename: "example" }]),
    ),
  ).toMatchObject({
    result: "ordinary-intake-too-large",
    exceeds: ["patch"],
    bytesLowerBound: ["patch"],
  });
});

it("routes a complete 100-path candidate away from ordinary intake", () => {
  const target = reviewTarget(
    { ...pull, changed_files: 100 },
    main,
    preview,
    candidate,
  );
  const files = Array.from({ length: target.files }, (_, index) => ({
    filename: `docs/example-${index}.md`,
  }));
  const patch = files.map(
    ({ filename }) => `diff --git a/${filename} b/${filename}\n`,
  );
  expect(
    reviewIntakeSize(
      target,
      comparisonFor(base, files),
      Buffer.from(patch.join("")),
    ),
  ).toMatchObject({ result: "ordinary-intake-too-large", exceeds: ["files"] });
});

it("reports capacity for a 300-file candidate even when GitHub truncates the comparison", () => {
  const target = reviewTarget(
    { ...pull, changed_files: 300 },
    main,
    preview,
    candidate,
  );
  const paths = Array.from({ length: target.files }, (_, index) => ({
    filename: `docs/limit-${index}.md`,
  }));
  const patch = Buffer.from(
    paths
      .map(({ filename }) => `diff --git a/${filename} b/${filename}\n`)
      .join(""),
  );
  for (const material of [
    comparisonFor(base, paths),
    comparisonFor(base, paths.slice(0, 1)),
    undefined,
  ]) {
    expect(reviewIntakeSize(target, material, patch)).toMatchObject({
      result: "ordinary-intake-too-large",
      exceeds: ["files"],
    });
  }
});

it("blocks a stale preview, a different source tree or a foreign source", () => {
  expect(() =>
    reviewTarget(
      pull,
      main,
      { ...preview, parents: [{ sha: base }, { sha: "e".repeat(40) }] },
      candidate,
    ),
  ).toThrow(/preview/);
  expect(() =>
    reviewTarget(
      pull,
      main,
      { ...preview, tree: { sha: "e".repeat(40) } },
      candidate,
    ),
  ).toThrow(/source trees differ/);
  expect(() =>
    reviewTarget(
      { ...pull, head: { sha: head, repo: { full_name: "other/farfold" } } },
      main,
      preview,
      candidate,
    ),
  ).toThrow(/ready, mergeable Farfold/);
});

it("reconstructs the candidate tree with spaced paths and a quoted rename", () =>
  withRepository(({ target, patch, files, directory }) => {
    const comparison = comparisonFor(target.base, files);
    const atComparisonLimit = Buffer.concat([
      comparison,
      Buffer.alloc(512 * 1024 - comparison.length, " "),
    ]);
    expect(
      reviewIntakeSize(target, atComparisonLimit, patch, directory),
    ).toMatchObject({ result: "within-intake-limits" });
  }));

it("rejects balanced wrong paths and changed patch content", () =>
  withRepository(({ target, patch, files, directory }) => {
    const wrongPaths = [
      { ...files[0], filename: "docs/unlisted.md" },
      files[1],
    ];
    expect(() =>
      reviewIntakeSize(
        target,
        comparisonFor(target.base, wrongPaths),
        patch,
        directory,
      ),
    ).toThrow(/comparison paths differ/);
    const changed = Buffer.from(
      patch.toString("utf8").replace("desired content", "altered content"),
    );
    expect(() =>
      reviewIntakeSize(
        target,
        comparisonFor(target.base, files),
        changed,
        directory,
      ),
    ).toThrow(/exact candidate tree/);
  }));

it("rejects incomplete and duplicate advertised material", () =>
  withRepository(({ target, patch, files, directory }) => {
    const comparison = comparisonFor(target.base, files);
    expect(() =>
      reviewIntakeSize(target, comparison, Buffer.from(diff), directory),
    ).toThrow(/exact comparison and diff/);
    expect(() =>
      reviewIntakeSize(
        target,
        comparisonFor(target.base, [files[0], files[0]]),
        patch,
        directory,
      ),
    ).toThrow(/unique and complete comparison paths/);
  }));

it("reconstructs opaque binary changes without replacing the GitHub text hunks", () =>
  withRepository(
    ({ target, patch, files, directory }) => {
      expect(patch.toString()).toMatch(/^Binary files .+ differ$/m);
      const comparison = comparisonFor(target.base, files);
      expect(
        reviewIntakeSize(target, comparison, patch, directory),
      ).toMatchObject({
        result: "within-intake-limits",
      });
      const changedText = Buffer.from(
        patch.toString().replace("desired content", "altered content"),
      );
      expect(() =>
        reviewIntakeSize(target, comparison, changedText, directory),
      ).toThrow(/exact candidate tree/);
      const changedBinary = Buffer.from(
        patch
          .toString()
          .replace(
            /^Binary files .+ differ$/m,
            "Binary files a/unlisted.dat and b/unlisted.dat differ",
          ),
      );
      expect(() =>
        reviewIntakeSize(target, comparison, changedBinary, directory),
      ).toThrow(/opaque binary diff does not match/);
    },
    { binary: true },
  ));

it("requires the exact local candidate objects for opaque binary material", () =>
  withRepository(
    ({ target, patch, files, directory }) => {
      const comparison = comparisonFor(target.base, files);
      const missing = "f".repeat(40);
      expect(() =>
        reviewIntakeSize(
          { ...target, head: missing },
          comparison,
          patch,
          directory,
        ),
      ).toThrow(`The pinned candidate ${missing} is unavailable locally`);
      expect(() =>
        reviewIntakeSize(
          { ...target, head: target.base },
          comparison,
          patch,
          directory,
        ),
      ).toThrow(/local candidate tree differs/);
    },
    { binary: true },
  ));

it("handles added and removed binary files above Node's default diff buffer", () =>
  withRepository(
    ({ target, patch, files, directory }) => {
      const generated = execFileSync(
        "git",
        ["diff", "--binary", target.base, target.head],
        { cwd: directory, maxBuffer: 4 * 1024 * 1024 },
      );
      expect(generated.length).toBeGreaterThan(1024 * 1024);
      expect(
        reviewIntakeSize(
          target,
          comparisonFor(target.base, files),
          patch,
          directory,
        ),
      ).toMatchObject({ result: "within-intake-limits" });
    },
    { largeBinary: true },
  ));
