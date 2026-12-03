import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  referenceRole,
  taskReferencePath,
  taskStatusPath,
  resolveTaskProgress,
} from "./agent-task-reference.mjs";
import {
  historicalRequirementsPath,
  loadEffectiveRequirements,
  specIndexPath,
} from "./effective-requirements.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const baselineSha256 =
  "a5c231d101131af806b95ba174be1a7f6a360ae650912623b963a40159472b7e";
const entrypoints = [
  "AGENTS.md",
  "PRODUCT.md",
  "README.md",
  "INTERNAL-USE.md",
  "docs/README.md",
  "docs/status.md",
  "docs/architecture.md",
  "docs/development-delivery.md",
  "docs/archive/README.md",
  "docs/archive/2026-10-17-documentation-alignment/INDEX.md",
  "evals/development/README.md",
  "plans/agent-access.md",
  taskReferencePath,
  ".design/README.md",
  ".design/2026-09-26-agent-access-redesign/workbench/README.md",
];

// The table retains the original transcription. Current spec clauses are
// validated through the registry, independently of the frozen archive.
export function verifyHistoricalRequirements(reference, baseline) {
  assert.equal(Object.keys(baseline.rows).length, baseline.originalCount);
  for (const [id, condition] of Object.entries(baseline.rows)) {
    const row = reference.tasks.get(id);
    assert.deepEqual(
      row && { title: row.title, completion: row.completion },
      condition,
      `original condition changed: ${id}`,
    );
  }
  assert.equal(
    reference.tasks.size,
    baseline.originalCount,
    "unexpected legacy row",
  );
  return {
    originalConditions: baseline.originalCount,
    currentRows: reference.tasks.size,
  };
}

function headingIds(text) {
  const ids = new Set();
  const counts = new Map();
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    const match = !fenced && /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) continue;
    const base = match[1]
      .replace(/<[^>]*>/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_\-\s]/gu, "")
      .trim()
      .replace(/\s/g, "-");
    let count = counts.get(base) ?? 0;
    let id = count ? `${base}-${count}` : base;
    while (ids.has(id)) {
      count++;
      id = `${base}-${count}`;
    }
    counts.set(base, count + 1);
    ids.add(id);
  }
  return ids;
}

export function verifyLinks(text, file) {
  let links = 0;
  let anchors = 0;
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    for (const match of line.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
      const target = match[1].replace(/^<|>$/g, "");
      if (/^[a-z][a-z\d+.-]*:/i.test(target)) continue;
      const [rawPath, rawAnchor] = target.split("#", 2);
      const path = decodeURIComponent(rawPath);
      const destination = path
        ? resolve(dirname(resolve(root, file)), path)
        : resolve(root, file);
      assert.ok(
        existsSync(destination),
        `missing local link in ${file}: ${path}`,
      );
      if (rawAnchor && destination.endsWith(".md")) {
        assert.ok(
          headingIds(readFileSync(destination, "utf8")).has(
            decodeURIComponent(rawAnchor),
          ),
          `missing heading in ${file}: ${target}`,
        );
        anchors++;
      }
      links++;
    }
  }
  return { links, anchors };
}

export function verifyExecutionEntrypoint(planText) {
  const activePlanBytes = Buffer.byteLength(planText);
  const activePlanLines = planText.trimEnd().split(/\r?\n/).length;
  assert.ok(
    activePlanBytes <= 5120,
    "keep the execution entrypoint within 5 KiB",
  );
  assert.ok(
    activePlanLines <= 60,
    "keep the execution entrypoint within 60 lines",
  );
  assert.ok(
    !/^\|\s*(?:ARCH-\d+|NEW-\d+|P\d+|H\d+)\s*\|/m.test(planText),
    "task detail tables belong in the requirements reference",
  );
  assert.ok(
    planText.includes(taskReferencePath),
    "requirements reference link missing",
  );
  return { activePlanBytes, activePlanLines };
}

export function checkProjectDocs() {
  const raw = readFileSync(resolve(root, historicalRequirementsPath));
  assert.equal(createHash("sha256").update(raw).digest("hex"), baselineSha256);
  const plans = readdirSync(resolve(root, "plans")).filter((name) =>
    name.endsWith(".md"),
  );
  assert.deepEqual(plans, ["agent-access.md"], "keep one global priority file");
  const priorities = readFileSync(
    resolve(root, "plans/agent-access.md"),
    "utf8",
  );
  const entrypoint = verifyExecutionEntrypoint(priorities);
  const referenceText = readFileSync(resolve(root, taskReferencePath), "utf8");
  assert.ok(
    referenceText.includes(referenceRole),
    "reference has no scheduling authority",
  );
  const effective = loadEffectiveRequirements(root);
  const plan = verifyHistoricalRequirements(
    effective.reference,
    JSON.parse(raw),
  );
  const taskPlans = new Set();
  const activeTaskPlans = [];
  const completedTaskPlans = [];
  for (const [directory, files] of [
    ["active", activeTaskPlans],
    ["completed", completedTaskPlans],
  ]) {
    const path = `plans/${directory}`;
    if (!existsSync(resolve(root, path))) continue;
    for (const file of readdirSync(resolve(root, path))) {
      if (!file.endsWith(".md")) continue;
      assert.match(
        file,
        /^DEV-\d+\.md$/,
        `invalid task plan filename: ${file}`,
      );
      assert.ok(
        !taskPlans.has(file),
        `active and archived task plan duplicate: ${file}`,
      );
      taskPlans.add(file);
      files.push(`${path}/${file}`);
      if (directory === "active")
        assert.ok(
          priorities.includes(`](active/${file})`),
          `active task plan missing from priorities: ${file}`,
        );
    }
  }
  for (const { path, plan, sharedRules } of effective.specs.values()) {
    assert.ok(
      !plan || [...activeTaskPlans, ...completedTaskPlans].includes(plan),
      `unregistered spec task plan: ${plan}`,
    );
    assert.ok(
      sharedRules.some((rule) => rule.path === `${path}#公共规范`),
      `missing ## 公共规范 in ${path}`,
    );
  }
  for (const { decision } of effective.routes.values())
    verifyLinks(`[决定](${decision})`, "AGENTS.md");
  const workflowDocs = [
    ...entrypoints,
    specIndexPath,
    ...[...effective.specs.values()].map(({ path }) => path),
    ...activeTaskPlans,
    ...completedTaskPlans,
    ...["implement-feature", "investigate-integration", "verify-feature"].map(
      (skill) => `.agents/skills/${skill}/SKILL.md`,
    ),
  ];
  const statusText = readFileSync(resolve(root, taskStatusPath), "utf8");
  const reference = resolveTaskProgress(effective.reference, statusText);
  let localLinks = 0;
  let localAnchors = 0;
  for (const file of workflowDocs) {
    const result = verifyLinks(readFileSync(resolve(root, file), "utf8"), file);
    localLinks += result.links;
    localAnchors += result.anchors;
  }
  return {
    ...plan,
    activePlans: plans.length,
    activeTasks: activeTaskPlans.length,
    completedTasks: completedTaskPlans.length,
    specScenarios: effective.scenarios.size,
    migratedRoutes: effective.routes.size,
    unresolvedRequirementConflicts: [...effective.routes.values()]
      .filter(({ status }) => status === "conflict")
      .map(({ legacyId }) => legacyId),
    ...entrypoint,
    taskReference: taskReferencePath,
    workPackages: reference.packages.size,
    referenceSchedulingAuthority: false,
    entrypoints: workflowDocs.length,
    localLinks,
    localAnchors,
    progressFrozen: false,
    productAcceptanceClaimed: false,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  console.log(JSON.stringify(checkProjectDocs()));
