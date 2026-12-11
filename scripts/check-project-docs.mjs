import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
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

// Progress is deliberately not part of an original completion condition.
// Original titles/completions stay fixed; an optional middle progress column may change.
export function verifyPlan(text, baseline) {
  const rows = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!/^\|\s*(?:ARCH-\d+|NEW-\d+|P\d+|H\d+)\s*\|/.test(line)) continue;
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    assert.ok([3, 4].includes(cells.length), "unexpected plan row shape");
    const id = cells[0];
    assert.ok(!rows.has(id), `duplicate plan ID: ${id}`);
    rows.set(id, { title: cells[1], completion: cells.at(-1) });
  }
  assert.equal(Object.keys(baseline.rows).length, baseline.originalCount);
  assert.equal(
    rows.size,
    baseline.originalCount,
    "original task count changed",
  );
  for (const [id, condition] of Object.entries(baseline.rows))
    assert.deepEqual(
      rows.get(id),
      condition,
      `original condition changed: ${id}`,
    );
  return { originalConditions: baseline.originalCount, currentRows: rows.size };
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
  const plan = verifyPlan(referenceText, JSON.parse(raw));
  const statusText = readFileSync(resolve(root, taskStatusPath), "utf8");
  const reference = resolveTaskProgress(
    parseTaskReference(referenceText),
    statusText,
  );
  const { byTask: routedTasks, paths: specPaths } = readTaskScenarios(
    root,
    reference.tasks,
  );
  verifyScenarioNavigation(
    readFileSync(resolve(root, docsIndexPath), "utf8"),
    specPaths,
  );
  const { planPaths } = readTaskContext(
    root,
    reference.tasks,
    reference.tasks.values(),
    statusText,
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
