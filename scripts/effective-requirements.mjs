import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import {
  parseTaskReference,
  selectTaskPackages,
  selectTaskRequirements,
  taskReferencePath,
} from "./agent-task-reference.mjs";

export const specIndexPath = "docs/specs/index.md";
export const requirementSourceId = "effective-requirements";
export const historicalRequirementsPath =
  "docs/archive/2026-10-17-documentation-alignment/plan-conditions.json";

const specIdPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const scenarioIdPattern = /^AC-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
const planPathPattern = /^plans\/(active|completed)\/DEV-[0-9]+\.md$/;
const sharedSpecHeadings = new Set(["公共规范", "目标行为", "异常与恢复"]);
const decisionPattern =
  /^(?:PRODUCT\.md|(?:docs|plans)\/[A-Za-z0-9._/-]+\.md)(?:#[\p{L}\p{N}_-]+)?$/u;
const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function isRequirementSourceId(id) {
  return (
    id === requirementSourceId ||
    (typeof id === "string" && /^effective-requirements:[a-f0-9]{64}$/.test(id))
  );
}

function uniqueList(items, label, valid, allowEmpty = false) {
  assert.ok(
    Array.isArray(items) &&
      (allowEmpty || items.length > 0) &&
      items.every(valid) &&
      new Set(items).size === items.length,
    `invalid or duplicate ${label}`,
  );
}

function entryKeys(entry, required, optional, label) {
  assert.ok(entry && typeof entry === "object" && !Array.isArray(entry));
  assert.ok(
    required.every((key) => Object.hasOwn(entry, key)),
    `missing ${label} field`,
  );
  assert.ok(
    Object.keys(entry).every(
      (key) => required.includes(key) || optional.includes(key),
    ),
    `unknown ${label} field`,
  );
}

export function parseProductStandards(text) {
  const section = /^## 3\. [^\n]+\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(
    text,
  )?.[1];
  assert.ok(section, "PRODUCT section 3 missing");
  const standards = [...section.matchAll(/^(\d+)\. (.+)$/gm)].map(
    ([, number, condition]) => ({ id: `S${number}`, condition }),
  );
  assert.deepEqual(
    standards.map(({ id }) => id),
    Array.from({ length: 8 }, (_, i) => `S${i + 1}`),
    "expected the original eight PRODUCT standards in order",
  );
  return standards;
}

function markdownOutline(text) {
  const lines = text.replaceAll("\r\n", "\n").split("\n");
  const headings = [];
  const anchors = new Set();
  const counts = new Map();
  let fence;
  let inComment = false;
  const visible = lines.map((line, index) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        marker &&
        marker[1][0] === fence[0] &&
        marker[1].length >= fence.length &&
        !marker[2].trim()
      )
        fence = undefined;
      return "";
    }
    if (marker && !inComment) {
      fence = marker[1];
      return "";
    }
    let visibleLine = line;
    let start = inComment ? 0 : line.indexOf("<!--");
    while (start !== -1) {
      const end = line.indexOf("-->", start + (inComment ? 0 : 4));
      inComment = end === -1;
      if (inComment) {
        visibleLine = visibleLine.slice(0, start);
        break;
      }
      const next = end + 3;
      visibleLine =
        visibleLine.slice(0, start) +
        " ".repeat(next - start) +
        line.slice(next);
      start = line.indexOf("<!--", next);
    }
    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(visibleLine);
    if (heading) {
      const label = heading[2];
      const base = label
        .replace(/<[^>]*>/g, "")
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}_\-\s]/gu, "")
        .trim()
        .replace(/\s/g, "-");
      let count = counts.get(base) ?? 0;
      let anchor = count ? `${base}-${count}` : base;
      while (anchors.has(anchor)) {
        count++;
        anchor = `${base}-${count}`;
      }
      counts.set(base, count + 1);
      anchors.add(anchor);
      headings.push({ index, level: heading[1].length, label, anchor });
    }
    return visibleLine;
  });
  return { lines, visible, headings };
}

function sectionEnd(outline, heading) {
  return (
    outline.headings.find(
      ({ index, level }) => index > heading.index && level <= heading.level,
    )?.index ?? outline.lines.length
  );
}

function sectionText(outline, heading) {
  return outline.lines
    .slice(heading.index, sectionEnd(outline, heading))
    .join("\n")
    .trim();
}

function parseSpec(text, spec, scenarios) {
  const outline = markdownOutline(text);
  const title = outline.headings.find(({ level }) => level === 1)?.label;
  assert.ok(title, `spec title missing: ${spec.path}`);
  const shared = outline.headings.filter(
    ({ level, label }) => level === 2 && sharedSpecHeadings.has(label),
  );
  uniqueList(
    shared.map(({ label }) => label),
    `shared spec heading in ${spec.path}`,
    (label) => sharedSpecHeadings.has(label),
    true,
  );
  const ids = [];
  const scenarioDigests = new Map();
  const headings = outline.headings.filter(
    ({ level, label }) => level === 3 && label.startsWith("AC-"),
  );
  assert.ok(headings.length, `spec has no acceptance scenarios: ${spec.path}`);
  for (const heading of headings) {
    const { label: id } = heading;
    assert.ok(
      !shared.some(
        (section) =>
          section.index < heading.index &&
          heading.index < sectionEnd(outline, section),
      ),
      `acceptance scenario ${id} must be outside shared spec sections`,
    );
    assert.ok(
      scenarioIdPattern.test(id) && id.length <= 31,
      `invalid scenario ID: ${id}`,
    );
    assert.ok(!scenarios.has(id), `duplicate scenario ID: ${id}`);
    const end = sectionEnd(outline, heading);
    const body = outline.visible.slice(heading.index + 1, end).join("\n");
    const conditions = [...body.matchAll(/^条件：([^\n]+)$/gm)];
    assert.equal(conditions.length, 1, `expected one condition in ${id}`);
    const condition = conditions[0][1].trim();
    assert.ok(
      condition && condition.length <= 8192,
      `invalid condition in ${id}`,
    );
    ids.push(id);
    scenarioDigests.set(id, digest(sectionText(outline, heading)));
    scenarios.set(id, {
      id,
      title,
      condition,
      source: `${spec.path}#${id.toLowerCase()}`,
      specId: spec.id,
    });
  }
  return {
    title,
    scenarioIds: ids,
    scenarioDigests,
    sharedRules: shared.map((heading) => ({
      path: `${spec.path}#${heading.anchor}`,
      text: sectionText(outline, heading),
    })),
  };
}

function readSourceFragment(reference, readText, message) {
  assert.ok(
    typeof reference === "string" &&
      decisionPattern.test(reference) &&
      !reference.includes(".."),
    `${message}: ${reference}`,
  );
  const [path, anchor] = reference.split("#");
  assert.equal(
    posix.normalize(path),
    path,
    `noncanonical source path: ${path}`,
  );
  const text = readText(path);
  assert.ok(text, `${message}: ${reference}`);
  if (!anchor) return text.replaceAll("\r\n", "\n").trim();
  const outline = markdownOutline(text);
  const heading = outline.headings.find((item) => item.anchor === anchor);
  assert.ok(heading, `${message}: ${reference}`);
  return sectionText(outline, heading);
}

function readFrom(rootDir, file) {
  try {
    return readFileSync(resolve(rootDir, file), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

export function loadEffectiveRequirements(
  rootDir,
  { readText = (file) => readFrom(rootDir, file) } = {},
) {
  const reference = parseTaskReference(readText(taskReferencePath));
  const specs = new Map();
  const scenarios = new Map();
  const routes = new Map();
  const sourceFragments = new Map();
  const text = readText(specIndexPath);
  if (text === undefined)
    return {
      reference,
      specs,
      scenarios,
      routes,
      sourceFragments,
      standards: new Map(),
    };
  const blocks = [
    ...text.replaceAll("\r\n", "\n").matchAll(/^```json\n([\s\S]*?)\n```$/gm),
  ];
  assert.equal(
    blocks.length,
    1,
    "expected one JSON registry in docs/specs/index.md",
  );
  const registry = JSON.parse(blocks[0][1]);
  entryKeys(registry, ["specs", "routes"], [], "spec registry");
  assert.ok(
    Array.isArray(registry.specs) && Array.isArray(registry.routes),
    "invalid spec registry",
  );

  for (const spec of registry.specs) {
    entryKeys(
      spec,
      ["id", "path", "packages", "standards"],
      ["plan", "contractSources"],
      "spec",
    );
    assert.ok(
      specIdPattern.test(spec.id) &&
        spec.path === `docs/specs/${spec.id}.md` &&
        spec.path !== specIndexPath,
      `invalid spec path: ${spec.path}`,
    );
    assert.ok(!specs.has(spec.id), `duplicate spec ID: ${spec.id}`);
    assert.ok(
      spec.plan === undefined || planPathPattern.test(spec.plan),
      `invalid task plan: ${spec.plan}`,
    );
    uniqueList(
      spec.packages,
      "spec package",
      (id) => reference.packages.has(id),
      true,
    );
    uniqueList(
      spec.standards,
      "spec standard",
      (id) => /^S[1-8]$/.test(id),
      true,
    );
    const contractSources = spec.contractSources ?? [];
    uniqueList(
      contractSources,
      "contract source",
      (path) => typeof path === "string",
      true,
    );
    for (const path of contractSources)
      sourceFragments.set(
        path,
        readSourceFragment(
          path,
          readText,
          `missing contract source for ${spec.id}`,
        ),
      );
    const source = readText(spec.path);
    assert.ok(source, `missing spec: ${spec.path}`);
    specs.set(spec.id, {
      ...spec,
      contractSources,
      ...parseSpec(source, spec, scenarios),
    });
  }
  for (const route of registry.routes) {
    entryKeys(
      route,
      ["legacyId", "status", "scenarios", "decision"],
      ["remaining"],
      "legacy route",
    );
    const { legacyId, status, decision, remaining } = route;
    const legacy = reference.tasks.get(legacyId);
    assert.ok(legacy, `unknown original requirement: ${legacyId}`);
    assert.ok(!routes.has(legacyId), `duplicate legacy route: ${legacyId}`);
    assert.ok(
      ["complete", "partial", "revised", "cancelled", "conflict"].includes(
        status,
      ),
      `invalid legacy route status: ${status}`,
    );
    sourceFragments.set(
      decision,
      readSourceFragment(
        decision,
        readText,
        `missing decision source for ${legacyId}`,
      ),
    );
    uniqueList(
      route.scenarios,
      "route scenario",
      (id) => scenarios.has(id),
      status === "cancelled",
    );
    if (status === "partial") {
      uniqueList(
        remaining,
        "remaining legacy scenario",
        (id) => scenarios.has(id) && !route.scenarios.includes(id),
      );
    } else {
      assert.equal(
        remaining,
        undefined,
        `unexpected remaining conditions: ${legacyId}`,
      );
    }
    const scenarioIds = [...route.scenarios, ...(remaining ?? [])].sort();
    assert.ok(
      !legacy.package ||
        !scenarioIds.length ||
        scenarioIds.some((id) =>
          specs.get(scenarios.get(id).specId).packages.includes(legacy.package),
        ),
      `legacy package missing in mapped spec: ${legacyId}`,
    );
    routes.set(legacyId, {
      legacyId,
      status,
      scenarioIds,
      remaining: remaining ?? [],
      decision,
    });
  }
  const standards = new Map(
    (specs.size ? parseProductStandards(readText("PRODUCT.md")) : []).map(
      ({ id, condition }) => [id, condition],
    ),
  );
  return { reference, specs, scenarios, routes, sourceFragments, standards };
}

export function findBlockingRequirement(effective, id) {
  return [...effective.routes.values()].find(
    ({ legacyId, scenarioIds, status }) =>
      (status === "conflict" || status === "cancelled") &&
      (legacyId === id || scenarioIds.includes(id)),
  );
}

export function scenarioIdsForPlan(effective, id) {
  return [...effective.specs.values()]
    .filter(({ plan }) => plan?.endsWith(`/${id}.md`))
    .flatMap(({ scenarioIds }) => scenarioIds);
}

export function resolveEffectiveRequirements(
  effective,
  ids,
  extraPackages = [],
) {
  const { reference, specs, scenarios, routes, sourceFragments, standards } =
    effective;
  assert.ok(ids.length, "请至少指定一个任务ID；不会默认输出全量明细。");
  const picked = new Set();
  const legacyIds = [];
  for (const id of new Set(ids)) {
    const route = routes.get(id);
    const blocking = findBlockingRequirement(effective, id);
    assert.ok(
      blocking?.status !== "conflict",
      `当前条件存在冲突：${id}；决定见 ${blocking?.decision}`,
    );
    assert.ok(
      blocking?.status !== "cancelled",
      `当前条件已取消：${id}；历史决定见 ${blocking?.decision}`,
    );
    if (scenarios.has(id)) picked.add(id);
    else if (route) {
      for (const current of route.scenarioIds) picked.add(current);
    } else if (/^DEV-[0-9]+$/.test(id)) {
      const planned = scenarioIdsForPlan(effective, id);
      assert.ok(planned.length, `未知执行任务：${id}；请核对全局优先级入口。`);
      for (const current of planned) picked.add(current);
    } else legacyIds.push(id);
  }
  for (const id of picked)
    assert.ok(!findBlockingRequirement(effective, id), `当前条件被阻断：${id}`);
  const selected = legacyIds.length
    ? selectTaskRequirements(reference, legacyIds, extraPackages)
    : {
        tasks: [],
        packages: [],
        common: reference.common,
        scope: reference.scope,
      };
  const current = [...picked].sort().map((id) => scenarios.get(id));
  const currentSpecs = [...new Set(current.map(({ specId }) => specId))].map(
    (id) => specs.get(id),
  );
  const packages = picked.size
    ? selectTaskPackages(reference, selected.tasks, [
        ...extraPackages,
        ...currentSpecs.flatMap((spec) => spec.packages),
      ])
    : selected.packages;
  const conditions = [
    ...selected.tasks.map(({ id, completion }) => ({
      conditionId: `requirement:${id}`,
      condition: completion,
      source: taskReferencePath,
    })),
    ...current.map(({ id, condition, source }) => ({
      conditionId: `requirement:${id}`,
      condition,
      source,
    })),
    ...packages.map(({ id, completion }) => ({
      conditionId: `package:${id}`,
      condition: completion,
      source: taskReferencePath,
    })),
    ...reference.common.map((condition, i) => ({
      conditionId: `common:${i + 1}`,
      condition,
      source: taskReferencePath,
    })),
    ...[...new Set(currentSpecs.flatMap((spec) => spec.standards))].map(
      (id) => ({
        conditionId: `standard:${id}`,
        condition: standards.get(id),
        source: "PRODUCT.md",
      }),
    ),
  ].sort((a, b) => a.conditionId.localeCompare(b.conditionId, "en"));
  const activeRoutes = [...routes.values()]
    .filter(({ scenarioIds }) => scenarioIds.some((id) => picked.has(id)))
    .sort((a, b) => a.legacyId.localeCompare(b.legacyId, "en"));
  const scopeSources = [
    ...new Set([
      ...currentSpecs.flatMap(({ contractSources }) => contractSources),
      ...activeRoutes.map(({ decision }) => decision),
    ]),
  ].sort();
  const sharedRules = currentSpecs.flatMap((spec) => spec.sharedRules);
  const rules = new Map([
    ...scopeSources.map((path) => [path, sourceFragments.get(path)]),
    ...sharedRules.map(({ path, text }) => [path, text]),
  ]);
  const sourceDependency = picked.size
    ? {
        id: `${requirementSourceId}:${digest(conditions.map(({ conditionId }) => conditionId))}`,
        kind: "source",
        fingerprint: digest({
          conditions,
          scope: reference.scope,
          scenarios: current.map(({ id, specId }) => ({
            id,
            sha256: specs.get(specId).scenarioDigests.get(id),
          })),
          rules: [...rules.keys()].sort().map((path) => ({
            path,
            text: rules.get(path),
          })),
          routes: activeRoutes,
        }),
      }
    : undefined;
  return {
    ...selected,
    packages,
    conditions,
    sourceDependency,
    current,
    sharedRules,
    scopeSources,
  };
}

export function assertCurrentRequirementCoverage(
  effective,
  expectedCase,
  manifest,
) {
  const {
    requirementIds,
    coveredConditions = [],
    dependencies = [],
  } = expectedCase;
  const requirementSources = dependencies.filter(isRequirementSourceId);
  for (const id of requirementIds) {
    assert.ok(
      !effective.routes.has(id),
      `legacy evidence is historical for ${id}`,
    );
    assert.ok(
      effective.reference.tasks.has(id) || effective.scenarios.has(id),
      `unknown current requirement: ${id}`,
    );
  }
  if (!requirementIds.some((id) => effective.scenarios.has(id))) {
    assert.ok(
      !requirementSources.length,
      "spec source requires a current scenario",
    );
    return;
  }
  const selected = resolveEffectiveRequirements(
    effective,
    requirementIds,
    coveredConditions
      .filter(({ conditionId }) => /^package:/.test(conditionId))
      .map(({ conditionId }) => conditionId.slice("package:".length)),
  );
  assert.ok(
    requirementSources.length,
    "current requirement source missing from case",
  );
  assert.ok(
    !requirementSources.includes(requirementSourceId),
    "legacy requirement source is historical; recapture against the current conditions",
  );
  assert.deepEqual(
    requirementSources,
    [selected.sourceDependency.id],
    "current requirement source changed; recapture against the current conditions",
  );
  assert.deepEqual(
    manifest.dependencies.find(({ id }) => id === selected.sourceDependency.id),
    selected.sourceDependency,
    "current requirement source changed; recapture against the current conditions",
  );
  for (const { conditionId, condition } of coveredConditions) {
    assert.ok(
      selected.conditions.some(
        (item) =>
          item.conditionId === conditionId && item.condition === condition,
      ),
      `covered condition is inapplicable or changed: ${conditionId}`,
    );
  }
  for (const id of requirementIds) {
    const conditionId = `requirement:${id}`;
    const source = selected.conditions.find(
      (item) => item.conditionId === conditionId,
    );
    assert.ok(
      coveredConditions.some(
        (item) =>
          item.conditionId === conditionId &&
          item.condition === source.condition,
      ),
      `current condition is missing or changed: ${id}`,
    );
  }
}
