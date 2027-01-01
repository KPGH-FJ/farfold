import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  alphaGoalIds,
  parseTaskReference,
  referenceRole,
  taskReferencePath,
  taskStatusPath,
  resolveTaskProgress,
} from "./agent-task-reference.mjs";
import {
  markdownContentLines,
  markdownSection,
  readTaskScenarios,
} from "./task-scenarios.mjs";
import { loadCurrentAcceptance, parseG1AgentIds } from "./acceptance-index.mjs";
import { taskRoutes } from "./task-intake.mjs";
import { readTaskContext } from "./task-delivery-context.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const baselinePath =
  "docs/archive/2026-10-17-documentation-alignment/plan-conditions.json";
const baselineSha256 =
  "a5c231d101131af806b95ba174be1a7f6a360ae650912623b963a40159472b7e";
const docsIndexPath = "docs/README.md";
const entrypoints = [
  "AGENTS.md",
  "PRODUCT.md",
  "README.md",
  "INTERNAL-USE.md",
  ".github/pull_request_template.md",
  docsIndexPath,
  "docs/status.md",
  "docs/architecture.md",
  "docs/development-delivery.md",
  "docs/agent-first-release.md",
  "docs/maintenance/spec-and-execution.md",
  "docs/maintenance/task-context.md",
  "docs/maintenance/worktree-desktop.md",
  "docs/maintenance/harness-evaluation.md",
  "docs/archive/README.md",
  "docs/archive/2026-10-17-documentation-alignment/INDEX.md",
  "plans/agent-access.md",
  taskReferencePath,
  ".design/README.md",
  ".design/2026-09-26-agent-access-redesign/workbench/README.md",
];

// Original titles and completion conditions stay fixed. Progress and current
// applicability are tracked separately in the same reference.
export function verifyPlan(tasks, baseline) {
  assert.equal(Object.keys(baseline.rows).length, baseline.originalCount);
  assert.equal(
    tasks.size,
    baseline.originalCount + alphaGoalIds.length,
    "expected the original tasks and all four alpha goals",
  );
  for (const id of alphaGoalIds) {
    const goal = tasks.get(id);
    assert.ok(goal?.title && goal.completion, "missing alpha goal: " + id);
  }
  for (const [id, condition] of Object.entries(baseline.rows)) {
    const row = tasks.get(id);
    assert.ok(row, `original ID missing: ${id}`);
    assert.deepEqual(
      { title: row.title, completion: row.completion },
      condition,
      `original condition changed: ${id}`,
    );
  }
  return {
    originalConditions: baseline.originalCount,
    currentRows: tasks.size,
  };
}

function headingIds(text) {
  const ids = new Set();
  const counts = new Map();
  for (const line of markdownContentLines(text)) {
    const match = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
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

function* markdownLinkTargets(lines, { includeImages = true } = {}) {
  const content = [...lines].join("\n");
  // Consume escaped characters and code spans before checking for clickable links.
  const token =
    /\\[^\r\n]|(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|!?\[[^\]\r\n]*\]\(([^)\r\n]+)\)/g;
  for (const match of content.matchAll(token)) {
    const target = match[2];
    if (target && (includeImages || !match[0].startsWith("!")))
      yield target.replace(/^<|>$/g, "");
  }
}

export function verifyScenarioNavigation(text, specPaths) {
  const section = markdownSection(
    [...markdownContentLines(text)],
    "### 行为规格",
    docsIndexPath,
  );
  const linkedFiles = new Set();
  for (const target of markdownLinkTargets(section, { includeImages: false })) {
    const path = decodeURIComponent(target.split("#", 1)[0]);
    linkedFiles.add(posix.join(posix.dirname(docsIndexPath), path));
  }
  for (const path of specPaths)
    assert.ok(
      linkedFiles.has(path),
      `missing specification link in ${docsIndexPath}#行为规格: ${path}`,
    );
}

export function verifyLinks(text, file, projectRoot = root) {
  let links = 0;
  let anchors = 0;
  for (const target of markdownLinkTargets(markdownContentLines(text))) {
    if (/^[a-z][a-z\d+.-]*:/i.test(target)) continue;
    const [rawPath, rawAnchor] = target.split("#", 2);
    const path = decodeURIComponent(rawPath);
    const destination = path
      ? resolve(dirname(resolve(projectRoot, file)), path)
      : resolve(projectRoot, file);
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
  const raw = readFileSync(resolve(root, baselinePath));
  assert.equal(createHash("sha256").update(raw).digest("hex"), baselineSha256);
  const plans = readdirSync(resolve(root, "plans")).filter((name) =>
    name.endsWith(".md"),
  );
  assert.deepEqual(plans, ["agent-access.md"], "keep one active Markdown plan");
  const entrypoint = verifyExecutionEntrypoint(
    readFileSync(resolve(root, "plans/agent-access.md"), "utf8"),
  );
  const referenceText = readFileSync(resolve(root, taskReferencePath), "utf8");
  assert.ok(
    referenceText.includes(referenceRole),
    "reference has no scheduling authority",
  );
  const currentReference = parseTaskReference(referenceText);
  const routes = taskRoutes(
    readFileSync(resolve(root, "plans/agent-access.md"), "utf8"),
    currentReference.tasks,
  );
  const plan = verifyPlan(currentReference.tasks, JSON.parse(raw));
  const statusText = readFileSync(resolve(root, taskStatusPath), "utf8");
  const current = loadCurrentAcceptance(root, statusText);
  const agents = new Set(current.paths.rows.map(({ id }) => id.split("/")[0]));
  assert.equal(agents.size, 21, "expected an entry for each catalog Agent");
  const product = readFileSync(resolve(root, "PRODUCT.md"), "utf8");
  const g1 = parseG1AgentIds(product, agents);
  const target = [`${g1.length}/${g1.length}`];
  for (const rule of [
    product.split(/\r?\n/).find((line) => line.startsWith("| G1 · NEW-30 ")),
    currentReference.tasks.get("NEW-30").completion,
  ]) {
    assert.deepEqual(
      rule?.match(/\d+\/\d+/g),
      target,
      "G1 and NEW-30 must require the full roster",
    );
  }
  for (const id of ["compute-distribution", "automatic-routing"])
    assert.ok(
      current.differentiated.rows.some((row) => row.id === id),
      "missing scope: " + id,
    );
  const reference = resolveTaskProgress(currentReference, statusText);
  const { byTask: routedTasks, paths: specPaths } = readTaskScenarios(
    root,
    reference.tasks,
  );
  for (const id of alphaGoalIds)
    assert.ok(
      reference.tasks.get(id).currentConclusion && routedTasks.has(id),
      "missing status or scenario: " + id,
    );
  verifyScenarioNavigation(
    readFileSync(resolve(root, docsIndexPath), "utf8"),
    specPaths,
  );
  const { planPaths, unnumberedPlans } = readTaskContext(
    root,
    reference.tasks,
    reference.tasks.values(),
    statusText,
  );
  for (const { plan } of routes)
    if (plan)
      assert.ok(
        unnumberedPlans.has(plan),
        "无编号入口必须对应已声明的无编号计划",
      );
  let localLinks = 0;
  let localAnchors = 0;
  for (const file of [...entrypoints, ...specPaths, ...planPaths]) {
    const result = verifyLinks(readFileSync(resolve(root, file), "utf8"), file);
    localLinks += result.links;
    localAnchors += result.anchors;
  }
  return {
    ...plan,
    currentApplicability: currentReference.tasks.size,
    catalogAgentsWithEntries: agents.size,
    g1RequiredAgents: g1.length,
    activePlans: plans.length,
    taskExecutionPlans: planPaths.length,
    ...entrypoint,
    taskReference: taskReferencePath,
    workPackages: reference.packages.size,
    tasksWithScenarios: routedTasks.size,
    referenceSchedulingAuthority: false,
    entrypoints: entrypoints.length + specPaths.length,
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
