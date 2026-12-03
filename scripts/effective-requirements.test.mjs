import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  assertCurrentRequirementCoverage,
  historicalRequirementsPath,
  loadEffectiveRequirements,
  resolveEffectiveRequirements,
  specIndexPath,
} from "./effective-requirements.mjs";
import { verifyHistoricalRequirements } from "./check-project-docs.mjs";
import { readTaskRequirements } from "./read-agent-task.mjs";

const rootUrl = new URL("..", import.meta.url);
const root = fileURLToPath(rootUrl);
const specPath = "docs/specs/file-preview.md";
const scenario = "AC-PREVIEW-01";
const read = (path) => readFileSync(new URL(path, rootUrl), "utf8");
const registry = JSON.parse(
  read(specIndexPath).split("```json\n")[1].split("\n```")[0],
);
const history = JSON.parse(read(historicalRequirementsPath));

function withRegistry(update, overrides = {}) {
  const value = structuredClone(registry);
  update(value);
  return loadEffectiveRequirements(root, {
    readText(path) {
      if (path === specIndexPath)
        return ["```json", JSON.stringify(value), "```"].join("\n");
      if (Object.hasOwn(overrides, path)) return overrides[path];
      return read(path);
    },
  });
}

describe("current feature requirements", () => {
  it("resolves a historical alias, a scenario and the active plan to the same source", () => {
    const effective = loadEffectiveRequirements(root);
    const fromAlias = resolveEffectiveRequirements(effective, ["P15"]);
    expect(fromAlias).toEqual(
      resolveEffectiveRequirements(effective, [scenario]),
    );
    expect(fromAlias).toEqual(
      resolveEffectiveRequirements(effective, ["DEV-01"]),
    );
    expect(fromAlias.conditions).toContainEqual({
      conditionId: `requirement:${scenario}`,
      condition: history.rows.P15.completion,
      source: `${specPath}#ac-preview-01`,
    });
    expect(fromAlias.packages.map(({ id }) => id)).toEqual([
      "G",
      "K",
      "F",
      "C",
    ]);
    for (const id of ["P15", scenario, "DEV-01"])
      expect(readTaskRequirements([id])).toContain(
        fromAlias.sourceDependency.fingerprint,
      );
    const legacy = resolveEffectiveRequirements(effective, ["P39"]);
    expect(legacy.sourceDependency).toBeUndefined();
    expect(legacy.tasks[0].completion).toBe(history.rows.P39.completion);
  });

  it("keeps a standalone current scenario independent of a legacy ID", () => {
    const effective = withRegistry(({ routes }) => routes.splice(0));
    const selected = resolveEffectiveRequirements(effective, [scenario]);
    const current = selected.conditions.find(({ conditionId }) =>
      conditionId.startsWith("requirement:"),
    );
    expect(selected.sourceDependency?.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(current.conditionId).toBe(`requirement:${scenario}`);
    expect(resolveEffectiveRequirements(effective, ["P15"]).tasks[0].id).toBe(
      "P15",
    );
    expect(() =>
      assertCurrentRequirementCoverage(
        effective,
        {
          requirementIds: [scenario],
          coveredConditions: [current],
          dependencies: [selected.sourceDependency.id],
        },
        { dependencies: [selected.sourceDependency] },
      ),
    ).not.toThrow();
  });

  it("binds applicable PRODUCT clauses without binding navigation or status", () => {
    const effective = loadEffectiveRequirements(root);
    const original = resolveEffectiveRequirements(effective, [scenario]);
    const product = read("PRODUCT.md");
    const editedProduct = product.replace(
      "首片支持资源内嵌的单文件HTML/CSS/JavaScript",
      "首片支持资源内嵌的单文件HTML/CSS，禁止 JavaScript",
    );
    expect(editedProduct).not.toBe(product);
    const changed = withRegistry(() => {}, { "PRODUCT.md": editedProduct });
    const replacement = resolveEffectiveRequirements(changed, [scenario]);
    expect(replacement.sourceDependency.id).toBe(original.sourceDependency.id);
    expect(replacement.sourceDependency.fingerprint).not.toBe(
      original.sourceDependency.fingerprint,
    );
    const scope = {
      requirementIds: [scenario],
      coveredConditions: original.conditions.filter(
        ({ conditionId }) => conditionId === `requirement:${scenario}`,
      ),
      dependencies: [original.sourceDependency.id],
    };
    expect(() =>
      assertCurrentRequirementCoverage(changed, scope, {
        dependencies: [original.sourceDependency],
      }),
    ).toThrow("current requirement source changed");

    const originalSpec = read(specPath);
    const navigationEdit = originalSpec.replace(
      "## 实现与依据",
      "## 实现与依据\n\n查看已收录的当前进度。",
    );
    expect(navigationEdit).not.toBe(originalSpec);
    const unrelated = withRegistry(() => {}, {
      "PRODUCT.md": product.replace("跨任务顺序见", "当前跨任务顺序见"),
      [specPath]: navigationEdit,
      "docs/status.md": "# Changed status page\n",
    });
    expect(
      resolveEffectiveRequirements(unrelated, [scenario]).sourceDependency,
    ).toEqual(original.sourceDependency);
  });

  it.each(["公共规范", "目标行为", "异常与恢复"])(
    "binds applicable %s to all scenarios and invalidates old coverage",
    (heading) => {
      const other = "AC-PREVIEW-02";
      const source = [
        "# 文件预览",
        "",
        `## ${heading}`,
        "",
        "使用当前选中文件。",
        "",
        "## 验收场景",
        "",
        `### ${scenario}`,
        "",
        "条件：显示已选文件。",
        "",
        `### ${other}`,
        "",
        "条件：重新读取已选文件。",
        "",
        "## 当前事实和定位",
        "",
        "查看状态。",
      ].join("\n");
      const original = withRegistry(() => {}, { [specPath]: source });
      const changed = withRegistry(() => {}, {
        [specPath]: source.replace(
          "使用当前选中文件。",
          "每次预览前必须先获得用户的明确确认。",
        ),
      });
      const navigationChanged = withRegistry(() => {}, {
        [specPath]: source.replace("查看状态。", "查看本轮进度。"),
      });
      for (const id of [scenario, other]) {
        const before = resolveEffectiveRequirements(original, [id]);
        const after = resolveEffectiveRequirements(changed, [id]);
        expect(after.sourceDependency.id).toBe(before.sourceDependency.id);
        expect(after.sourceDependency.fingerprint).not.toBe(
          before.sourceDependency.fingerprint,
        );
        const coverage = {
          requirementIds: [id],
          coveredConditions: before.conditions.filter(
            ({ conditionId }) => conditionId === `requirement:${id}`,
          ),
          dependencies: [before.sourceDependency.id],
        };
        expect(() =>
          assertCurrentRequirementCoverage(changed, coverage, {
            dependencies: [before.sourceDependency],
          }),
        ).toThrow("current requirement source changed");
        expect(
          resolveEffectiveRequirements(navigationChanged, [id])
            .sourceDependency,
        ).toEqual(before.sourceDependency);
      }
    },
  );

  it("reads and binds the cited decision fragment by its heading", () => {
    const path = "docs/approved-decision.md";
    const useDecision = ({ routes }) => {
      routes[0].decision = `${path}#approved-scope`;
    };
    const text =
      "# Decision\n\n## Approved scope\n\nOne approved rule.\n\n## Navigation\n\nSee plans.\n";
    const resolveDecision = (source) =>
      resolveEffectiveRequirements(
        withRegistry(useDecision, { [path]: source }),
        [scenario],
      ).sourceDependency;
    const original = resolveDecision(text);
    expect(
      resolveDecision(text.replace("See plans.", "See the task.")),
    ).toEqual(original);
    const amended = resolveDecision(
      text.replace("One approved rule.", "Amended rule."),
    );
    expect(amended.id).toBe(original.id);
    expect(amended.fingerprint).not.toBe(original.fingerprint);
    expect(() =>
      resolveDecision(text.replace("## Approved scope", "## Moved")),
    ).toThrow("missing decision source");
  });

  it("keeps distinct scenario ranges stable across an isolated requirement edit", () => {
    const other = "AC-PREVIEW-02";
    const spec = read(specPath).replace(
      "## 实现与依据",
      `### ${other}\n\n条件：刷新后显示核实的最新版本。\n\n## 实现与依据`,
    );
    const effective = withRegistry(() => {}, { [specPath]: spec });
    const first = resolveEffectiveRequirements(effective, [scenario]);
    const second = resolveEffectiveRequirements(effective, [other]);
    expect(first.sourceDependency.id).not.toBe(second.sourceDependency.id);
    expect(
      resolveEffectiveRequirements(effective, [other, scenario])
        .sourceDependency,
    ).toEqual(
      resolveEffectiveRequirements(effective, [scenario, other])
        .sourceDependency,
    );
    const edited = withRegistry(() => {}, {
      [specPath]: spec.replace(
        "刷新后显示核实的最新版本。",
        "刷新后核对时间和内容。",
      ),
    });
    expect(
      resolveEffectiveRequirements(edited, [scenario]).sourceDependency,
    ).toEqual(first.sourceDependency);
    const changed = resolveEffectiveRequirements(edited, [
      other,
    ]).sourceDependency;
    expect(changed.id).toBe(second.sourceDependency.id);
    expect(changed.fingerprint).not.toBe(second.sourceDependency.fingerprint);
    expect(() =>
      assertCurrentRequirementCoverage(
        effective,
        {
          requirementIds: [scenario],
          coveredConditions: first.conditions.filter(
            ({ conditionId }) => conditionId === `requirement:${scenario}`,
          ),
          dependencies: [second.sourceDependency.id],
        },
        { dependencies: [second.sourceDependency] },
      ),
    ).toThrow("current requirement source changed");
  });

  it("resolves a task plan to the exact union of its feature scenarios", () => {
    const otherSpec = "docs/specs/refresh-control.md";
    const otherScenario = "AC-REFRESH-01";
    const effective = withRegistry(
      ({ specs }) => {
        specs.push({
          id: "refresh-control",
          path: otherSpec,
          plan: "plans/active/DEV-01.md",
          packages: [],
          standards: [],
        });
      },
      {
        [otherSpec]: `# Refresh\n\n## 公共规范\n\nUse the selected version.\n\n## 验收场景\n\n### ${otherScenario}\n\n条件：See latest.`,
      },
    );
    const union = resolveEffectiveRequirements(effective, ["DEV-01"]);
    expect(union).toEqual(
      resolveEffectiveRequirements(effective, [scenario, otherScenario]),
    );
    expect(union.sharedRules.map(({ path }) => path)).toContain(
      `${otherSpec}#公共规范`,
    );
    expect(
      resolveEffectiveRequirements(effective, ["P15"]).current.map(
        ({ id }) => id,
      ),
    ).toEqual([scenario]);
  });

  it("requires a distinct named remainder for a partial migration", () => {
    const spec = read(specPath).replace(
      "## 实现与依据",
      "### AC-PREVIEW-02\n\n条件：刷新后显示核实的最新版本。\n\n## 实现与依据",
    );
    const effective = withRegistry(
      ({ routes }) => {
        routes[0].status = "partial";
        routes[0].remaining = ["AC-PREVIEW-02"];
      },
      { [specPath]: spec },
    );
    expect(
      resolveEffectiveRequirements(effective, ["P15"]).current.map(
        ({ id }) => id,
      ),
    ).toEqual([scenario, "AC-PREVIEW-02"]);
    expect(() =>
      withRegistry(({ routes }) => {
        routes[0].status = "partial";
      }),
    ).toThrow("remaining legacy scenario");
  });

  it.each([
    [
      "# 规格\n\n<!--\n### AC-PREVIEW-01\n\n条件：示例。\n-->\n",
      "spec has no acceptance scenarios",
    ],
    [
      "# 规格\n\n### AC-PREVIEW-01\n\n<!--\n条件：示例。\n-->\n",
      "expected one condition in AC-PREVIEW-01",
    ],
  ])("ignores headings and conditions in HTML comments", (source, message) => {
    expect(() => withRegistry(() => {}, { [specPath]: source })).toThrow(
      message,
    );
  });

  it("rejects noncanonical decision paths before reading source", () => {
    expect(() =>
      withRegistry(({ routes }) => {
        routes[0].decision = "docs//status.md";
      }),
    ).toThrow("noncanonical source path");
  });

  it("rejects duplicate, missing, conflicted and unverifiable routes", () => {
    expect(() => withRegistry(({ routes }) => routes.push(routes[0]))).toThrow(
      "duplicate legacy route",
    );
    expect(() =>
      withRegistry(({ routes }) => {
        routes[0].scenarios = ["AC-MISSING-01"];
      }),
    ).toThrow("route scenario");
    expect(() =>
      withRegistry(({ routes }) => {
        routes[0].legacyId = "P999";
      }),
    ).toThrow("unknown original requirement");
    expect(() => withRegistry(() => {}, { [specPath]: undefined })).toThrow(
      "missing spec",
    );
    expect(() =>
      withRegistry(() => {}, {
        [specPath]:
          "# 规格\n\n```markdown\n### AC-PREVIEW-01\n\n条件：示例。\n```\n",
      }),
    ).toThrow("spec has no acceptance scenarios");
    expect(() =>
      withRegistry(
        ({ routes }) => {
          routes[0].decision = "docs/decision-not-found.md";
        },
        { "docs/decision-not-found.md": undefined },
      ),
    ).toThrow("missing decision source");
    const conflict = withRegistry(({ routes }) => {
      routes[0].status = "conflict";
    });
    expect(() => resolveEffectiveRequirements(conflict, ["P15"])).toThrow(
      "存在冲突",
    );
    expect(() => resolveEffectiveRequirements(conflict, [scenario])).toThrow(
      "存在冲突",
    );
    expect(resolveEffectiveRequirements(conflict, ["P39"]).tasks[0].id).toBe(
      "P39",
    );
  });

  it("preserves original records when a current condition is revised separately", () => {
    const effective = withRegistry(
      ({ routes }) => {
        routes[0].status = "revised";
      },
      {
        [specPath]: read(specPath).replace(
          history.rows.P15.completion,
          "已批准的测试条件。",
        ),
      },
    );
    expect(
      verifyHistoricalRequirements(effective.reference, history),
    ).toMatchObject({ originalConditions: 151 });
    expect(
      resolveEffectiveRequirements(effective, ["P15"]).current[0].condition,
    ).toBe("已批准的测试条件。");
    expect(effective.reference.tasks.get("P15").completion).toBe(
      history.rows.P15.completion,
    );
  });
});
