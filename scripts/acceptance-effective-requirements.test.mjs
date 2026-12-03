import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildAcceptanceIndex,
  loadAcceptanceAuthorities,
  queryAcceptanceIndex,
  validateCoverage,
} from "./acceptance-index.mjs";
import {
  loadEffectiveRequirements,
  resolveEffectiveRequirements,
  specIndexPath,
} from "./effective-requirements.mjs";
import { selectInstalledConditions } from "./record-installed-case.mjs";
import { assertReceiptCoversTask } from "./verify-feature.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const authorities = loadAcceptanceAuthorities(root);
const effective = authorities.effectiveRequirements;
const currentId = "AC-PREVIEW-01";
const legacy = authorities.requirements.find(({ id }) => id === "P15");
const scenario = effective.scenarios.get(currentId);
const legacyCondition = {
  conditionId: legacy.conditionId,
  condition: legacy.completion,
  excerpt: legacy.completion.slice(0, 12),
};
const currentCondition = {
  conditionId: `requirement:${currentId}`,
  condition: scenario.condition,
  excerpt: scenario.condition.slice(0, 12),
};

function observation(caseId, requirementId, coveredCondition, source) {
  return {
    caseId,
    agentId: authorities.agents[0],
    standardIds: [],
    requirementIds: [requirementId],
    level: "installed",
    coveredConditions: [coveredCondition],
    result: "passed",
    acceptanceVerified: false,
    ...(source ? { requirementSourceSha256: source.fingerprint } : {}),
    ...(source?.id ? { requirementSourceId: source.id } : {}),
  };
}

describe("effective requirement observations", () => {
  it("distinguishes a valid historical alias from unrelated receipt scope", () => {
    const { sourceDependency } = resolveEffectiveRequirements(effective, [
      currentId,
    ]);
    const current = {
      ...observation("current", currentId, currentCondition, sourceDependency),
      dependencies: [sourceDependency.id],
    };
    expect(() =>
      assertReceiptCoversTask(effective, "DEV-01", [], {
        expectedCases: [current],
        dependencies: [sourceDependency],
      }),
    ).not.toThrow();
    const historical = {
      expectedCases: [observation("historical", "P15", legacyCondition)],
    };
    for (const id of ["DEV-01", currentId, "P15"])
      expect(() =>
        assertReceiptCoversTask(effective, id, [], historical),
      ).toThrow(
        "The receipt covers historical requirements P15; current verification requires evidence bound to the effective specification.",
      );
    expect(() =>
      assertReceiptCoversTask(effective, "P39", [], historical),
    ).toThrow("The receipt does not cover the selected task.");
  });

  it("binds an installed case to the same stable condition via either human entry", () => {
    const select = (id) =>
      selectInstalledConditions(
        { conditions: [{ id, excerpt: currentCondition.excerpt }] },
        effective,
      );
    const current = select(currentId);
    expect(select("P15")).toEqual(current);
    expect(select("DEV-01")).toEqual(current);
    expect(current).toEqual({
      coveredConditions: [currentCondition],
      requirementIds: [currentId],
      sourceDependency: {
        id: expect.stringMatching(/^effective-requirements:[a-f0-9]{64}$/),
        kind: "source",
        fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
    });
    const untouched = authorities.requirements.find(({ id }) => id === "P18");
    expect(
      selectInstalledConditions(
        {
          conditions: [
            { id: untouched.id, excerpt: untouched.completion.slice(0, 12) },
          ],
        },
        effective,
      ),
    ).toMatchObject({ requirementIds: ["P18"], sourceDependency: undefined });
  });

  it("preserves old and drifted observations without putting them into current coverage", () => {
    const { sourceDependency } = selectInstalledConditions(
      { conditions: [{ id: currentId, excerpt: currentCondition.excerpt }] },
      effective,
    );
    const index = buildAcceptanceIndex({
      authorities,
      coverage: [
        observation("old", "P15", legacyCondition),
        observation("current", currentId, currentCondition, sourceDependency),
        observation("unbound", currentId, currentCondition),
        observation("old-source", currentId, currentCondition, {
          fingerprint: sourceDependency.fingerprint,
        }),
        observation("drifted", currentId, currentCondition, {
          ...sourceDependency,
          fingerprint: "e".repeat(64),
        }),
      ],
    });
    const query = (requirementId) =>
      queryAcceptanceIndex(index, { requirementId }, { authorities });
    expect(query("P15")).toEqual({
      ...query(currentId),
      selection: { agentId: null, standardId: null, requirementId: "P15" },
    });
    expect(query(currentId).coverage.map(({ caseId }) => caseId)).toEqual([
      "current",
    ]);
    expect(
      query(currentId).historicalCoverage.map(({ reason }) => reason),
    ).toEqual([
      "legacy-requirement-migrated",
      "requirement-source-missing",
      "requirement-source-unbound",
      "requirement-source-changed",
    ]);
  });

  it("expires coverage when only a shared spec rule changes", () => {
    const { sourceDependency } = resolveEffectiveRequirements(effective, [
      currentId,
    ]);
    const item = observation(
      "before-shared-rule-change",
      currentId,
      currentCondition,
      sourceDependency,
    );
    const readText = (file) => readFileSync(resolve(root, file), "utf8");
    const { path } = effective.specs.get(scenario.specId);
    const previous = readText(path);
    const changed = previous.replace(
      "## 公共规范",
      "## 公共规范\n\n每次预览前必须先获得用户的明确确认。",
    );
    expect(changed).not.toBe(previous);
    const changedAuthorities = {
      ...authorities,
      effectiveRequirements: loadEffectiveRequirements(root, {
        readText: (file) => (file === path ? changed : readText(file)),
      }),
    };
    const index = buildAcceptanceIndex({
      authorities: changedAuthorities,
      coverage: [item],
    });
    expect(index.coverage).toEqual([]);
    expect(index.historicalCoverage).toEqual([
      { reason: "requirement-source-changed", observation: item },
    ]);
  });

  it("keeps a single scenario query separate from its broader legacy alias and plan", () => {
    const other = "AC-PREVIEW-02";
    const readText = (file) => readFileSync(resolve(root, file), "utf8");
    const { path } = effective.specs.get(scenario.specId);
    const registry = JSON.parse(
      readText(specIndexPath).match(/^```json\n([\s\S]*?)\n```$/m)[1],
    );
    registry.routes
      .find(({ legacyId }) => legacyId === "P15")
      .scenarios.push(other);
    const modified = loadEffectiveRequirements(root, {
      readText(file) {
        if (file === specIndexPath)
          return `# Specs\n\n\`\`\`json\n${JSON.stringify(registry)}\n\`\`\`\n`;
        if (file === path)
          return readText(file).replace(
            "## 实现与依据",
            `## 验收场景补充\n\n### ${other}\n\n条件：再读已选文件。\n\n## 实现与依据`,
          );
        return readText(file);
      },
    });
    const modifiedAuthorities = {
      ...authorities,
      effectiveRequirements: modified,
    };
    const index = buildAcceptanceIndex({ authorities: modifiedAuthorities });
    const scenariosFor = (requirementId) =>
      queryAcceptanceIndex(
        index,
        { requirementId },
        { authorities: modifiedAuthorities },
      ).currentRequirements.map(({ id }) => id);
    expect(scenariosFor(currentId)).toEqual([currentId]);
    expect(scenariosFor(other)).toEqual([other]);
    expect(scenariosFor("P15")).toEqual([currentId, other]);
    expect(scenariosFor("DEV-01")).toEqual([currentId, other]);
  });

  it("indexes a stable spec condition that has no legacy alias", () => {
    const standalone = {
      ...authorities,
      effectiveRequirements: { ...effective, routes: new Map() },
    };
    const { sourceDependency } = selectInstalledConditions(
      { conditions: [{ id: currentId, excerpt: currentCondition.excerpt }] },
      standalone.effectiveRequirements,
    );
    const item = observation(
      "standalone",
      currentId,
      currentCondition,
      sourceDependency,
    );
    const index = buildAcceptanceIndex({
      authorities: standalone,
      coverage: [item],
    });
    expect(
      queryAcceptanceIndex(
        index,
        { requirementId: currentId },
        { authorities: standalone },
      ),
    ).toMatchObject({
      requirements: [],
      currentRequirements: [{ id: currentId, legacyIds: [] }],
      coverage: [item],
    });
  });

  it("shows a spec under its declared standard without upgrading a requirement-only observation", () => {
    const { sourceDependency } = resolveEffectiveRequirements(effective, [
      currentId,
    ]);
    const index = buildAcceptanceIndex({
      authorities,
      coverage: [
        observation(
          "requirement-only",
          currentId,
          currentCondition,
          sourceDependency,
        ),
      ],
    });
    const query = (standardId) =>
      queryAcceptanceIndex(
        index,
        { requirementId: "P15", standardId },
        { authorities },
      );
    expect(query("S5")).toMatchObject({
      currentRequirements: [{ id: currentId, standardIds: ["S5"] }],
      coverage: [],
    });
    expect(query("S4").currentRequirements).toEqual([]);
  });

  it("preserves historical coverage when a shared condition changes and a package ceases to apply", () => {
    const selected = resolveEffectiveRequirements(effective, [currentId]);
    const item = observation(
      "before-package-change",
      currentId,
      currentCondition,
      selected.sourceDependency,
    );
    for (const conditionId of ["package:F", "package:G"]) {
      const { condition } = selected.conditions.find(
        (item) => item.conditionId === conditionId,
      );
      item.coveredConditions.push({
        conditionId,
        condition,
        excerpt: condition,
      });
    }
    expect(
      buildAcceptanceIndex({ authorities, coverage: [item] }).coverage,
    ).toEqual([item]);
    const completion =
      "A changed shared condition without package dependencies";
    const changedPackages = new Map(effective.reference.packages);
    changedPackages.set("G", { ...changedPackages.get("G"), completion });
    const changed = {
      ...authorities,
      packages: authorities.packages.map((value) =>
        value.id === "G" ? { ...value, completion } : value,
      ),
      conditions: authorities.conditions.map((value) =>
        value.conditionId === "package:G"
          ? { ...value, condition: completion }
          : value,
      ),
      effectiveRequirements: {
        ...effective,
        reference: { ...effective.reference, packages: changedPackages },
      },
    };
    const index = buildAcceptanceIndex({
      authorities: changed,
      coverage: [item],
    });
    expect(index.coverage).toEqual([]);
    expect(index.historicalCoverage).toEqual([
      { reason: "requirement-source-changed", observation: item },
    ]);
  });

  it.each(["conflict", "cancelled"])(
    "keeps %s scenario observations and decisions visible as historical",
    (status) => {
      const { sourceDependency } = resolveEffectiveRequirements(effective, [
        currentId,
      ]);
      const routes = new Map(effective.routes);
      const route = routes.get("P15");
      routes.set("P15", { ...route, status });
      const blockedAuthorities = {
        ...authorities,
        effectiveRequirements: { ...effective, routes },
      };
      const item = observation(
        "before-decision",
        currentId,
        currentCondition,
        sourceDependency,
      );
      const index = buildAcceptanceIndex({
        authorities: blockedAuthorities,
        coverage: [item],
      });
      const query = queryAcceptanceIndex(
        index,
        { requirementId: "P15", standardId: "S5" },
        { authorities: blockedAuthorities },
      );
      expect(query.currentRequirements).toMatchObject([
        { id: currentId, blocked: { status, decision: route.decision } },
      ]);
      expect(query.currentRequirements[0]).not.toHaveProperty(
        "requirementSourceSha256",
      );
      expect(query.currentRequirements[0]).not.toHaveProperty(
        "requirementSourceId",
      );
      expect(index.coverage).toEqual([]);
      expect(index.historicalCoverage).toEqual([
        { reason: `requirement-${status}`, observation: item },
      ]);
    },
  );

  it("lists mixed explicit mappings without treating blocked requirements as executable", () => {
    const conflictId = "AC-SKILLS-01";
    const conflictPath = "docs/specs/skills-control.md";
    const readText = (file) => readFileSync(resolve(root, file), "utf8");
    const registry = JSON.parse(
      readText(specIndexPath).match(/^```json\n([\s\S]*?)\n```$/m)[1],
    );
    registry.specs.push({
      id: "skills-control",
      path: conflictPath,
      packages: ["E"],
      standards: ["S5"],
    });
    const decision = registry.routes[0].decision;
    registry.routes.push(
      {
        legacyId: "P39",
        status: "conflict",
        scenarios: [conflictId],
        decision,
      },
      { legacyId: "P47", status: "cancelled", scenarios: [], decision },
    );
    const mixed = loadEffectiveRequirements(root, {
      readText(file) {
        if (file === specIndexPath)
          return `# Specs\n\n\`\`\`json\n${JSON.stringify(registry)}\n\`\`\`\n`;
        if (file === conflictPath)
          return `# Skills fixture\n\n### ${conflictId}\n\n条件：Read official skill declarations.\n`;
        return readText(file);
      },
    });
    const mixedAuthorities = { ...authorities, effectiveRequirements: mixed };
    const requirementIds = ["P18", "P39", "P47", currentId, conflictId];
    const mapping = {
      links: [
        { standardId: "S5", requirementIds },
        { standardId: "S7", requirementIds: ["P47"] },
      ],
      newPackages: {},
    };
    const priorCondition = mixed.reference.tasks.get("P47").completion;
    const cancelled = {
      ...observation("prior-cancelled", "P47", {
        conditionId: "requirement:P47",
        condition: priorCondition,
        excerpt: priorCondition.slice(0, 8),
      }),
      standardIds: ["S5"],
    };
    const current = {
      ...observation(
        "selected-preview",
        currentId,
        currentCondition,
        resolveEffectiveRequirements(mixed, [currentId]).sourceDependency,
      ),
      standardIds: ["S5"],
    };
    const index = buildAcceptanceIndex({
      authorities: mixedAuthorities,
      mapping,
      coverage: [cancelled, current],
    });
    const query = queryAcceptanceIndex(
      index,
      {
        agentId: current.agentId,
        standardId: "S5",
      },
      { authorities: mixedAuthorities },
    );
    expect(query.cells).toMatchObject([
      {
        requirementIds: expect.arrayContaining(requirementIds),
        packageIds: resolveEffectiveRequirements(mixed, [
          currentId,
          "P18",
        ]).packages.map(({ id }) => id),
        blockedRequirements: [
          { requirementId: "P39", status: "conflict", decision },
          { requirementId: "P47", status: "cancelled", decision },
          { requirementId: conflictId, status: "conflict", decision },
        ],
      },
    ]);
    expect(
      index.cells.find(({ standardId }) => standardId === "S7").packageIds,
    ).toEqual([]);
    expect(query.coverage).toEqual([current]);
    expect(query.historicalCoverage).toEqual([
      { reason: "requirement-cancelled", observation: cancelled },
    ]);
    expect(query.currentRequirements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: conflictId,
          blocked: { status: "conflict", decision },
        }),
      ]),
    );
    expect(() =>
      validateCoverage(cancelled, mixedAuthorities, mapping),
    ).toThrow(/已取消|historical/);
    expect(() =>
      resolveEffectiveRequirements(mixed, [currentId, conflictId]),
    ).toThrow("当前条件存在冲突");
  });
});
