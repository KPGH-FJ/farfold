import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
const decisionPattern =
  /^(?:PRODUCT\.md|(?:docs|plans)\/[A-Za-z0-9._/-]+\.md)(?:#[\p{L}\p{N}_-]+)?$/u;
const digest = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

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

function parseScenarios(text, spec, scenarios) {
  let fence;
  const visible = text
    .split("\n")
    .map((line) => {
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
      if (marker) {
        fence = marker[1];
        return "";
      }
      return line;
    })
    .join("\n");
  const title = /^# (.+)$/m.exec(visible)?.[1];
  assert.ok(title, `spec title missing: ${spec.path}`);
  const ids = [];
  const headings = [...visible.matchAll(/^### (AC-[^\n]+)$/gm)];
  assert.ok(headings.length, `spec has no acceptance scenarios: ${spec.path}`);
  for (const [, id] of headings) {
    assert.ok(
      scenarioIdPattern.test(id) && id.length <= 31,
      `invalid scenario ID: ${id}`,
    );
    assert.ok(!scenarios.has(id), `duplicate scenario ID: ${id}`);
    const body = visible.split(`\n### ${id}\n`)[1]?.split(/\n#{1,3} /)[0] ?? "";
    const conditions = [...body.matchAll(/^条件：([^\n]+)$/gm)];
    assert.equal(conditions.length, 1, `expected one condition in ${id}`);
    const condition = conditions[0][1].trim();
    assert.ok(
      condition && condition.length <= 8192,
      `invalid condition in ${id}`,
    );
    ids.push(id);
    scenarios.set(id, {
      id,
      title,
      condition,
      source: `${spec.path}#${id.toLowerCase()}`,
      specId: spec.id,
    });
  }
  return { title, scenarioIds: ids, sha256: digest(text) };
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
  const text = readText(specIndexPath);
  if (text === undefined)
    return { reference, specs, scenarios, routes, standards: new Map() };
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
    entryKeys(spec, ["id", "path", "packages", "standards"], ["plan"], "spec");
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
    const source = readText(spec.path);
    assert.ok(source, `missing spec: ${spec.path}`);
    specs.set(spec.id, {
      ...spec,
      ...parseScenarios(source.replaceAll("\r\n", "\n"), spec, scenarios),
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
    assert.ok(
      typeof decision === "string" &&
        decisionPattern.test(decision) &&
        !decision.includes("..") &&
        readText(decision.split("#")[0]),
      `missing decision source for ${legacyId}`,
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
  return { reference, specs, scenarios, routes, standards };
}

export function findBlockingRequirement(effective, id) {
  return [...effective.routes.values()].find(
    ({ legacyId, scenarioIds, status }) =>
      (status === "conflict" || status === "cancelled") &&
      (legacyId === id || scenarioIds.includes(id)),
  );
}

export function resolveEffectiveRequirements(
  effective,
  ids,
  extraPackages = [],
) {
  const { reference, specs, scenarios, routes, standards } = effective;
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
    else if (route)
      for (const current of route.scenarioIds) picked.add(current);
    else legacyIds.push(id);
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
  const sourceDependency = picked.size
    ? {
        id: requirementSourceId,
        kind: "source",
        fingerprint: digest({
          conditions,
          scope: reference.scope,
          specs: currentSpecs.map(({ id, path, sha256 }) => ({
            id,
            path,
            sha256,
          })),
          routes: [...routes.values()]
            .filter(({ scenarioIds }) =>
              scenarioIds.some((id) => picked.has(id)),
            )
            .sort((a, b) => a.legacyId.localeCompare(b.legacyId, "en")),
        }),
      }
    : undefined;
  return { ...selected, packages, conditions, sourceDependency, current };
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
      !dependencies.includes(requirementSourceId),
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
    dependencies.includes(requirementSourceId),
    "current requirement source missing from case",
  );
  assert.deepEqual(
    manifest.dependencies.find(({ id }) => id === requirementSourceId),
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
