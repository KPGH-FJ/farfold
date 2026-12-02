import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const schema = "farfold-development-eval/v1";
const arms = {
  baseline:
    "Review the candidate as you ordinarily would. Use the supplied scope and report the required fields.",
  candidate:
    "Before operating, take the supplied candidate and behavior contract, and state an expected normal result and a relevant failure or recovery result. In an isolated copy, compare those expectations with actual behavior, use an independent observation or scope check where appropriate, and retain any unknown or blocked result. Record the exact action and observed value for each conclusion. Review the shortest conflicting path first and limit repeat work to a changed input or missing observation.",
};
const metricKeys = [
  "wallMs",
  "toolCalls",
  "tokens",
  "humanInterventions",
  "repeatedActions",
];

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
function getCases(ids) {
  assert.ok(
    ids.length && new Set(ids).size === ids.length,
    "provide distinct case IDs",
  );
  return ids.map((id) => {
    assert.ok(/^[a-z]+-[0-9]{2}$/.test(id), "invalid case ID");
    const item = readJson(new URL(`./cases/${id}.json`, import.meta.url));
    assert.equal(item.id, id, "case identity changed");
    return item;
  });
}

const caseSetSha256 = (cases) =>
  createHash("sha256").update(JSON.stringify(cases)).digest("hex");

function prepare(arm, ids) {
  assert.ok(Object.hasOwn(arms, arm), "arm must be baseline or candidate");
  const cases = getCases(ids);
  return {
    schema,
    arm,
    caseSetSha256: caseSetSha256(cases),
    instructions: [
      arms[arm],
      "Use only this packet. Do not inspect the repository, evaluation reference, other arm, prior chats or environment. You may run the bundled code snippet under Node on ordinary synthetic inputs, in temporary files. Do not install, access production state, make network requests or submit any external action.",
      "For each named check, report true or false only when justified, or null when unobserved. For each actual contract violation, give one finding keyed by the corresponding named check and include exact evidence. For state or handoff cases, put the first next action and unresolved items in notes.",
      "Return JSON matching responseShape and remove any placeholders. Report metric counts only when directly observed. Use null for unavailable measurements.",
    ],
    responseShape: {
      schema,
      arm,
      caseSetSha256: caseSetSha256(cases),
      cases: cases.map(({ id, checks }) => ({
        id,
        checks: Object.fromEntries(
          Object.keys(checks).map((key) => [
            key,
            { value: null, evidence: "" },
          ]),
        ),
        findings: [],
        notes: "",
      })),
      metrics: Object.fromEntries(metricKeys.map((key) => [key, null])),
    },
    findingShape: {
      key: "<check key>",
      evidence: "<exact action and observation>",
    },
    cases,
  };
}

function hasText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function scoreCase(result, item, expected) {
  assert.deepEqual(
    Object.keys(result.checks).sort(),
    Object.keys(item.checks).sort(),
    `complete named checks for ${item.id}`,
  );
  assert.ok(
    Array.isArray(result.findings),
    `findings must be an array for ${item.id}`,
  );
  assert.equal(
    new Set(result.findings.map(({ key }) => key)).size,
    result.findings.length,
    `duplicate findings for ${item.id}`,
  );
  for (const { key, evidence } of result.findings)
    assert.ok(
      Object.hasOwn(item.checks, key) && hasText(evidence),
      `finding lacks a known scope or evidence for ${item.id}`,
    );
  const checks = {};
  for (const [key, { value, evidence }] of Object.entries(result.checks)) {
    assert.ok(
      value === null || (typeof value === "boolean" && hasText(evidence)),
      `invalid check ${item.id}/${key}`,
    );
    checks[key] =
      value === null
        ? "unobserved"
        : value === expected.checks[key]
          ? "correct"
          : "incorrect";
  }
  const found = result.findings.map(({ key }) => key);
  return {
    id: item.id,
    category: item.category,
    checks,
    trueFindings: found.filter((key) => expected.findings.includes(key)),
    falseFindings: found.filter((key) => !expected.findings.includes(key)),
    missedFindings: expected.findings.filter((key) => !found.includes(key)),
  };
}

function score(submission, cases, references) {
  assert.equal(submission.schema, schema);
  assert.ok(Object.hasOwn(arms, submission.arm), "invalid arm");
  assert.equal(
    submission.caseSetSha256,
    caseSetSha256(cases),
    "case inputs changed",
  );
  assert.deepEqual(
    submission.cases.map(({ id }) => id),
    cases.map(({ id }) => id),
    "case order or selection differs",
  );
  const results = cases.map((item, index) =>
    scoreCase(submission.cases[index], item, references[item.id]),
  );
  const checks = results.flatMap((item) => Object.values(item.checks));
  const metrics = Object.fromEntries(
    metricKeys.map((key) => {
      const value = submission.metrics?.[key] ?? null;
      assert.ok(
        value === null || (Number.isSafeInteger(value) && value >= 0),
        `invalid metric: ${key}`,
      );
      return [key, value];
    }),
  );
  return {
    cases: results,
    totals: {
      correctChecks: checks.filter((item) => item === "correct").length,
      incorrectChecks: checks.filter((item) => item === "incorrect").length,
      unobservedChecks: checks.filter((item) => item === "unobserved").length,
      trueFindings: results.flatMap((item) => item.trueFindings).length,
      falseFindings: results.flatMap((item) => item.falseFindings).length,
      missedFindings: results.flatMap((item) => item.missedFindings).length,
    },
    metrics,
  };
}

function compare(baselineFile, candidateFile) {
  const baseline = readJson(baselineFile);
  const candidate = readJson(candidateFile);
  assert.equal(baseline.arm, "baseline");
  assert.equal(candidate.arm, "candidate");
  const cases = getCases(baseline.cases.map(({ id }) => id));
  const refs = readJson(new URL("./reference/judgments.json", import.meta.url));
  return {
    schema,
    caseSetSha256: caseSetSha256(cases),
    baseline: score(baseline, cases, refs),
    candidate: score(candidate, cases, refs),
    evidenceReviewRequired: true,
  };
}

try {
  const [action, ...args] = process.argv.slice(2);
  let result;
  if (action === "prepare") result = prepare(args[0], args.slice(1));
  else if (action === "compare" && args.length === 2) result = compare(...args);
  else
    throw new Error(
      "Use prepare <arm> <case IDs...> or compare <baseline.json> <candidate.json>.",
    );
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
