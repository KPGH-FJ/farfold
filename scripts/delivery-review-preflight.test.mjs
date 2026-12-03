import { expect, it } from "vitest";
import {
  reviewIntakeSize,
  reviewTarget,
} from "./delivery-review-preflight.mjs";

const repo = { full_name: "KPGH-FJ/farfold" };
const base = "a".repeat(40);
const head = "b".repeat(40);
const merge = "c".repeat(40);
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
const preview = {
  sha: merge,
  commit: { tree: { sha: "d".repeat(40) } },
  parents: [{ sha: base }, { sha: head }],
};
const comparison = Buffer.from(
  JSON.stringify({
    base_commit: { sha: base },
    merge_base_commit: { sha: base },
    files: [{ filename: "docs/specs/file-preview.md" }],
  }),
);
const diff = "diff --git a/example b/example\n";

it("measures bytes for the exact ready PR and preserves the strict patch boundary", () => {
  const target = reviewTarget(pull, main, preview);
  const small = Buffer.from(diff + " ".repeat(240 * 1024 - diff.length - 1));
  expect(reviewIntakeSize(target, comparison, small)).toMatchObject({
    result: "within-intake-limits",
  });
  expect(
    reviewIntakeSize(
      target,
      comparison,
      Buffer.concat([small, Buffer.from("中")]),
    ),
  ).toMatchObject({
    result: "ordinary-intake-too-large",
    exceeds: ["patch"],
  });
  const tooLarge = Buffer.concat([
    comparison,
    Buffer.alloc(512 * 1024 + 1 - comparison.length, " "),
  ]);
  expect(reviewIntakeSize(target, tooLarge, small).exceeds).toEqual([
    "comparison",
  ]);
});

it("routes a complete 100-path candidate away from ordinary intake", () => {
  const target = reviewTarget({ ...pull, changed_files: 100 }, main, preview);
  const files = Array.from({ length: target.files }, (_, index) => ({
    filename: `docs/example-${index}.md`,
  }));
  const patch = files.map(
    ({ filename }) => `diff --git a/${filename} b/${filename}\n`,
  );
  const listed = JSON.parse(comparison.toString("utf8"));
  expect(
    reviewIntakeSize(
      target,
      Buffer.from(JSON.stringify({ ...listed, files })),
      Buffer.from(patch.join("")),
    ),
  ).toMatchObject({ result: "ordinary-intake-too-large", exceeds: ["files"] });
});

it("blocks a stale preview, a foreign source and incomplete diff material", () => {
  expect(() =>
    reviewTarget(pull, main, {
      ...preview,
      parents: [{ sha: base }, { sha: "e".repeat(40) }],
    }),
  ).toThrow(/preview/);
  expect(() =>
    reviewTarget(
      { ...pull, head: { sha: head, repo: { full_name: "other/farfold" } } },
      main,
      preview,
    ),
  ).toThrow(/ready, mergeable Farfold/);
  const target = reviewTarget(pull, main, preview);
  expect(() =>
    reviewIntakeSize({ ...target, files: 2 }, comparison, Buffer.from(diff)),
  ).toThrow(/exact comparison and diff/);
  expect(() =>
    reviewIntakeSize(target, comparison, Buffer.from(diff + diff)),
  ).toThrow(/exact comparison and diff/);
});
