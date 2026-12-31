import { expect, it } from "vitest";
import { compare, summary } from "./windows-ci-single.mjs";

const labels = [
  ...Array.from({ length: 8 }, (_, i) => "cold" + i),
  "list",
  "ignored",
  "warm1",
  "warm2",
];
const valid = [
  ...labels.map((k) => "timing=" + k + " ms=10 ok=1"),
  "manifest=" + "a".repeat(64),
  "group=remaining passed=17 ignored=1 digest=" + "b".repeat(64),
  "group=maintenance passed=3 ignored=0 digest=" + "c".repeat(64),
  "stage=complete",
].join("\r\n");

it("compares two independent full results including inventory and ignored cases", () => {
  const original = summary(valid);
  const next = summary(valid.replaceAll("ms=10", "ms=15"));
  expect(compare(original, next)).toEqual([80, 120]);
  for (const row of [
    valid.replace("ignored=1", "ignored=0"),
    valid.replace("passed=17", "passed=18"),
    valid.replace("digest=b", "digest=f"),
    valid.replace("digest=c", "digest=f"),
    valid.replace("manifest=a", "manifest=f"),
  ])
    expect(() => compare(original, summary(row))).toThrow();
});

it("never salvages partial, duplicated or failed samples", () => {
  for (const row of [
    valid.replace("ok=1", "ok=0"),
    valid.replace("cold7", "cold6"),
    valid.replace("list", "unknown"),
    valid.replace("stage=complete", "stage=incomplete"),
    valid.replace("maintenance", "remaining"),
    valid.replace("digest=c", "digest=z"),
    valid + "\n" + valid,
    valid.split("\r\n").slice(1).join("\n"),
  ])
    expect(() => summary(row)).toThrow();
});
