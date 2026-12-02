import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildAcceptanceIndex,
  loadAcceptanceAuthorities,
  queryAcceptanceIndex,
} from "./acceptance-index.mjs";
import { resolveEffectiveRequirements } from "./effective-requirements.mjs";
import { selectInstalledConditions } from "./record-installed-case.mjs";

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

function observation(caseId, requirementId, coveredCondition, sourceSha256) {
  return {
    caseId,
    agentId: authorities.agents[0],
    standardIds: [],
    requirementIds: [requirementId],
    level: "installed",
    coveredConditions: [coveredCondition],
    result: "passed",
    acceptanceVerified: false,
    ...(sourceSha256 ? { requirementSourceSha256: sourceSha256 } : {}),
  };
}

describe("effective requirement observations", () => {
  it("binds an installed case to the same stable condition via either human entry", () => {
    const select = (id) =>
      selectInstalledConditions(
        { conditions: [{ id, excerpt: currentCondition.excerpt }] },
        effective,
      );
    const current = select(currentId);
    expect(select("P15")).toEqual(current);
    expect(current).toEqual({
      coveredConditions: [currentCondition],
      requirementIds: [currentId],
      sourceDependency: {
        id: "effective-requirements",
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
        observation(
          "current",
          currentId,
          currentCondition,
          sourceDependency.fingerprint,
        ),
        observation("unbound", currentId, currentCondition),
        observation("drifted", currentId, currentCondition, "e".repeat(64)),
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
      "requirement-source-changed",
    ]);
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
      sourceDependency.fingerprint,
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
          sourceDependency.fingerprint,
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
      selected.sourceDependency.fingerprint,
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
        sourceDependency.fingerprint,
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
      expect(index.coverage).toEqual([]);
      expect(index.historicalCoverage).toEqual([
        { reason: `requirement-${status}`, observation: item },
      ]);
    },
  );
});
