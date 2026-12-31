import { expect, it } from "vitest";
import { STRINGS } from "../runtime/strings";
import { ComputeUsage, usageSummary } from "./ComputeUsage";
import { computePath as path } from "./ComputeSettings.test-fixture";
const S = STRINGS.compute;

it("never sums a shared payer twice or interprets an unverified balance as zero", () => {
  const data = { paths: [path("A", "X"), path("B", "X"), path("A", "Y")] };
  const [first, second, third] = data.paths;
  for (const item of data.paths)
    item.usage = {
      currency: "USD",
      minor: 345,
      remainingMinor: null,
      observedAtMs: 1,
    };
  expect(usageSummary([first, second])).toBe(S.usage + " USD 3.45");
  expect(usageSummary([first, third])).toBe(S.usageDetails);
  second.usage!.observedAtMs++;
  expect(usageSummary([first, second])).toBe(S.usageDetails);
  first.sourceVerified = false;
  expect(usageSummary([first])).toBe(S.usageUnknown);
  expect(JSON.stringify(ComputeUsage({ path: first }))).not.toContain("USD");
  first.sourceVerified = true;
  first.usage!.minor = 0;
  expect(usageSummary([first])).toBe(S.usage + " < USD 0.01");
  first.usage!.currency = "unknown";
  expect(usageSummary([first])).toBe(S.usageUnknown);
});
it("shows reported quota units without conversions and only displays verified reset times", () => {
  const first = path("A", "X");
  first.quota = [
    { unit: "requests", remaining: 12, observedAtMs: 1, resetAtMs: 2 },
  ];
  const display = () => JSON.stringify(ComputeUsage({ path: first }));
  expect(display()).toContain("12 requests");
  expect(display()).toContain(S.resets);
  first.quota[0].remaining = null;
  first.quota[0].resetAtMs = 0;
  expect(display()).toContain(S.resetUnknown);
  expect(display()).not.toContain("0 requests");
  first.sourceVerified = false;
  expect(display()).not.toContain("requests");
});

it("keeps an issuer workspace separate from a verified payer", () => {
  const first = path("A", "X");
  first.billingWorkspace = "Example · a4a15498";
  first.source = null;
  first.sourceVerified = false;
  first.usage = {
    currency: "USD",
    minor: 123,
    remainingMinor: null,
    observedAtMs: 1,
  };
  const display = () => JSON.stringify(ComputeUsage({ path: first }));
  expect(display()).toContain("USD 1.23");
  expect(display()).toContain(S.workspaceOnly);
  expect(
    usageSummary([first, { ...first, billingWorkspace: "Example · bbbbbbbb" }]),
  ).toBe(S.usageDetails);
  first.sourceVerified = true;
  expect(display()).not.toContain("USD");
  first.sourceVerified = false;
  first.billingWorkspace = "hidden\u202e";
  expect(display()).not.toContain("USD");
});

it("reports when a team was checked without inventing usage or a spending limit", () => {
  const now = Date.now();
  const team = {
    ...path("A", "X"),
    source: "Grok · a4a15498",
    sourceObservedAtMs: now - 1000,
    sourceExpiresAtMs: now + 120000,
  };
  const display = () => JSON.stringify(ComputeUsage({ path: team }));
  expect(display()).toContain(S.observed);
  expect(display()).toContain(S.usageUnknown);
  expect(display()).not.toContain("USD");
  team.sourceExpiresAtMs = now;
  expect(display()).not.toContain(S.observed);
});

it("keeps a precise charge separate from team totals and unknown balance", () => {
  const now = Date.now();
  const entry = path("A", "X");
  entry.source = "Grok · a4a15498";
  entry.verification = { provider: "Grok" };
  entry.sourceObservedAtMs = now - 1000;
  entry.sourceExpiresAtMs = now + 120000;
  entry.lastInference = { usdTicks: "37756000", observedAtMs: now };
  const display = () => JSON.stringify(ComputeUsage({ path: entry }));
  expect(display()).toContain("USD 0.0037756");
  expect(display()).toContain(S.individualCharge);
  expect(usageSummary([entry])).toBe(S.usageUnknown);
  entry.lastInference.usdTicks = "18446744073709551615";
  expect(display()).toContain("USD 1844674407.3709551615");
  for (const raw of ["", "-1", "10.5", "00", "18446744073709551616"]) {
    entry.lastInference.usdTicks = raw;
    expect(display()).not.toContain("USD");
  }
  entry.lastInference.usdTicks = "0";
  expect(display()).toContain("USD 0.00");
  entry.sourceExpiresAtMs = now;
  expect(display()).not.toContain("USD");
});
