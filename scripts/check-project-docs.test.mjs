import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  verifyLinks,
  verifyScenarioNavigation,
} from "./check-project-docs.mjs";
import { readTaskScenarios } from "./task-scenarios.mjs";
import { readTaskRequirements } from "./read-agent-task.mjs";
import {
  parseTaskReference,
  taskReferencePath,
} from "./agent-task-reference.mjs";
import {
  new24Authorization,
  readExecutionPlans,
  readTaskContext,
} from "./task-delivery-context.mjs";

describe("individual execution handoffs", () => {
  const project = fileURLToPath(new URL("../", import.meta.url));
  const { tasks } = parseTaskReference(
    readFileSync(join(project, taskReferencePath), "utf8"),
  );
  const plans = readExecutionPlans(project, tasks);
  const advisory = { stale: true };

  it("retains the retraction for the original P45 listening sample", () => {
    const dir = "evidence/2026-11-11-stage2-fifteenth-batch";
    const sample = JSON.parse(
      readFileSync(join(project, "docs", dir, "summary.json"), "utf8"),
    );
    expect(sample.formalToolReportVoiceOverFollowup.correction).toMatchObject({
      initialUserConfirmationWithdrawn: true,
      actualVoiceOverSpeechVerified: false,
    });
    const output = readTaskRequirements(["P45"], advisory);
    expect(output).toContain(`(${dir}/README.md)`);
    expect(output).toMatch(/撤回.{0,8}确认/);
  });

  it("reads each declared plan separately and only once in a joint query", () => {
    const packages = ["--package", "A,B,C,F,G,J,K"];
    for (const { path, ids } of plans) {
      if (!ids.length) continue;
      const pointer = `任务级执行计划：${path}#当前执行位置`;
      for (const query of [...ids.map((id) => [id]), ids]) {
        const args = query.some((id) => id.startsWith("NEW-"))
          ? [...query, ...packages]
          : query;
        expect(
          readTaskRequirements(args, advisory).split(pointer),
          query.join(),
        ).toHaveLength(2);
      }
    }
  });

  it.each([
    ["P04", "draft-switch", "仅合成回放时单列覆盖，未知外部结果继续保护"],
    ["P47", "windows-desktop", "先核实际预览、安装身份及普通用户完整登录"],
    ["ARCH-27", "P01", "禁止对正式资料注入故障"],
  ])("protects %s when its sibling still has a plan", (id, name, limit) => {
    expect(readTaskRequirements([id], advisory)).toContain(limit);
    const root = mkdtempSync(join(tmpdir(), "farfold-handoff-"));
    try {
      const path = `plans/active/${name}.md`;
      const original = readFileSync(join(project, path), "utf8");
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), original.replace(`, ${id}`, ""));
      expect(() => readTaskContext(root, tasks, [tasks.get(id)], "")).toThrow(
        new RegExp(`${id}.*${name}`),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("document scenario navigation", () => {
  const continuity = "docs/specs/conversation-continuity.md";
  const requests = "docs/specs/request-control.md";
  const originalTasks = new Map([
    ["ARCH-30", {}],
    ["P03", {}],
  ]);
  let root;

  function write(path, content) {
    const destination = join(root, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, content);
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "farfold-doc-scenarios-"));
    write(continuity, "## AC-CONTINUITY-01\n\n原要求编号：`ARCH-30`。\n");
    write(requests, "## AC-REQUEST-02\n\n原要求编号：`P03`、`ARCH-30`。\n");
  });

  afterEach(() => rmSync(root, { force: true, recursive: true }));

  it("uses the scenario's original IDs for the task-to-scene lookup", () => {
    expect(readTaskScenarios(root, originalTasks).byTask).toEqual(
      new Map([
        [
          "ARCH-30",
          [`${continuity}#ac-continuity-01`, `${requests}#ac-request-02`],
        ],
        ["P03", [`${requests}#ac-request-02`]],
      ]),
    );
    expect(
      verifyLinks("[场景](request-control.md#ac-request-02)", continuity, root),
    ).toEqual({ links: 1, anchors: 1 });
  });

  it("finds a third specification and checks the existing navigation", () => {
    const third = "docs/specs/new/topic.md";
    const index = [
      "### 行为规格",
      "[对话](specs/conversation-continuity.md#ac-continuity-01)",
      "[请求](specs/request-control.md#ac-request-02)",
    ].join("\n");
    const thirdLink = "[新增场景](specs/new/topic.md#ac-extra-01)";
    write(third, "## AC-EXTRA-01\n原要求编号：`P03`。\n");

    const { byTask, paths } = readTaskScenarios(root, originalTasks);
    expect(paths).toContain(third);
    expect(byTask.get("P03")).toContain(`${third}#ac-extra-01`);
    expect(() => verifyScenarioNavigation(index, paths)).toThrow(
      `missing specification link in docs/README.md#行为规格: ${third}`,
    );
    const fencedLink = [index, "```", thirdLink, "```"].join("\n");
    expect(() => verifyScenarioNavigation(fencedLink, paths)).toThrow(third);
    const commentedLink = [index, "<!--", thirdLink, "-->"].join("\n");
    expect(() => verifyScenarioNavigation(commentedLink, paths)).toThrow(third);
    for (const displayedText of [
      "`" + thirdLink + "`",
      "`` show this example\n" + thirdLink + "\n ``",
      "!" + thirdLink,
    ]) {
      expect(() =>
        verifyScenarioNavigation(index + "\n" + displayedText, paths),
      ).toThrow(third);
    }
    expect(() =>
      verifyScenarioNavigation(`${index}\n${thirdLink}`, paths),
    ).not.toThrow();
    write(third, "## AC-EXTRA-01\n原要求编号：`P999`。\n");
    expect(() => readTaskScenarios(root, originalTasks)).toThrow(
      `unknown original task for AC-EXTRA-01 in ${third}`,
    );
  });

  it("rejects a scene link after its anchor disappears", () => {
    write(requests, "## AC-REQUEST-04\n\n原要求编号：`P03`。\n");
    expect(() =>
      verifyLinks("[场景](request-control.md#ac-request-02)", continuity, root),
    ).toThrow("missing heading");
  });

  it.each([
    ["````", "```"],
    ["~~~~", "~~~"],
  ])("ignores sample mappings and links inside %s fences", (fence, inner) => {
    const fixture = [
      `${fence}markdown`,
      inner,
      "## AC-REQUEST-99",
      "原要求编号：`P03`。",
      "[示例](missing.md)",
      inner,
      fence,
      "## AC-REQUEST-02",
      "原要求编号：`P03`。",
    ].join("\n");
    write(requests, fixture);
    expect(readTaskScenarios(root, originalTasks).byTask.get("P03")).toEqual([
      `${requests}#ac-request-02`,
    ]);
    expect(verifyLinks(fixture, requests, root)).toEqual({
      links: 0,
      anchors: 0,
    });
    expect(() =>
      verifyLinks("[示例](request-control.md#ac-request-99)", continuity, root),
    ).toThrow("missing heading");
  });

  it("ignores commented historical mappings and their unavailable anchors", () => {
    const fixture = [
      "<!--",
      "```markdown",
      "## AC-REQUEST-99",
      "原要求编号：`P03`。",
      "[示例](missing.md)",
      "-->",
      "  ## AC-REQUEST-02 ##",
      "原要求编号：`P03`。",
    ].join("\n");
    write(requests, fixture);
    expect(readTaskScenarios(root, originalTasks).byTask.get("P03")).toEqual([
      requests + "#ac-request-02",
    ]);
    expect(verifyLinks(fixture, requests, root)).toEqual({
      links: 0,
      anchors: 0,
    });
    expect(() =>
      verifyLinks("[示例](request-control.md#ac-request-99)", continuity, root),
    ).toThrow("missing heading");
  });

  it.each([
    ["原要求编号：`P999`。", "unknown original task"],
    ["原要求编号：`P03`、`P03`。", "duplicate original task"],
    ["原要求说明取消。", "expected one original-ID list"],
  ])("rejects an invalid mapping %s", (declaration, error) => {
    write(requests, `## AC-REQUEST-02\n\n${declaration}\n`);
    expect(() => readTaskScenarios(root, originalTasks)).toThrow(error);
  });
});

describe("task-level execution plan discovery", () => {
  const path = "plans/active/sample.md";
  const tasks = new Map([
    ["P01", {}],
    ["ARCH-09", {}],
  ]);
  const plan = [
    "<!-- execution-plan: P01, ARCH-09 -->",
    "# Example",
    "",
    "## 当前执行位置",
    "",
    "Restore the draft in a worktree.",
    "",
    "## 后续",
    "",
    "Check the next stage.",
  ].join("\r\n");
  let root;

  function writePlan(content) {
    const destination = join(root, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, content);
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "farfold-task-plans-"));
  });

  afterEach(() => rmSync(root, { force: true, recursive: true }));

  it("finds a scoped plan and reads only its current position", () => {
    expect(readExecutionPlans(root, tasks)).toEqual([]);
    writePlan(plan);
    writeFileSync(
      join(root, "plans/active/DEV-01.md"),
      "# Legacy plan\r\n\r\n```\r\n<!-- execution-plan: P01 -->\r\n## 当前执行位置\r\n```",
    );
    mkdirSync(join(root, "plans/archive"));
    writeFileSync(join(root, "plans/archive/P01.md"), plan);
    expect(readExecutionPlans(root, tasks)).toEqual([
      {
        path,
        ids: ["P01", "ARCH-09"],
        position: "Restore the draft in a worktree.",
      },
    ]);
  });

  it.each([
    ["P01.md", "# Active task P01"],
    ["named-batch.md", "# Active batch\n\n## 当前执行位置\n\nPending."],
    ["indented.md", "# Active batch\n\n  ## 当前执行位置 ##\n\nPending."],
  ])("reports the path of a missing plan declaration in %s", (name, text) => {
    const directory = join(root, "plans/active");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, name), text);
    expect(() => readExecutionPlans(root, tasks)).toThrow(
      `missing execution-plan declaration in plans/active/${name}`,
    );
  });

  it("allows different current plans to run in parallel", () => {
    writePlan(plan.replace("P01, ARCH-09", "P01"));
    writeFileSync(
      join(root, "plans/active/second.md"),
      plan.replace("P01, ARCH-09", "ARCH-09"),
    );
    expect(readExecutionPlans(root, tasks).map(({ ids }) => ids)).toEqual([
      ["P01"],
      ["ARCH-09"],
    ]);
  });

  it("recognizes an indented position and ignores declarations in a comment example", () => {
    writePlan(
      "<!-- example\n<!-- execution-plan: P999 -->\n\n" +
        plan.replace("## 当前执行位置", "  ## 当前执行位置 ##"),
    );
    expect(readExecutionPlans(root, tasks)).toEqual([
      {
        path,
        ids: ["P01", "ARCH-09"],
        position: "Restore the draft in a worktree.",
      },
    ]);
  });

  it("rejects repeated live declarations", () => {
    writePlan(`<!-- execution-plan: P01 -->\n${plan}`);
    expect(() => readExecutionPlans(root, tasks)).toThrow(
      "one execution-plan declaration",
    );
  });

  it("rejects more than one live execution position for the same task", () => {
    writePlan(plan);
    writeFileSync(join(root, "plans/active/other.md"), plan);
    expect(() => readExecutionPlans(root, tasks)).toThrow(
      "task P01 has multiple execution plans",
    );
  });

  it.each([
    ["P01, P01", "duplicate original ID"],
    ["P999", "unknown task P999"],
    ["P01,ARCH-09", "invalid execution-plan declaration"],
  ])("rejects invalid original IDs %s", (ids, message) => {
    writePlan(plan.replace("P01, ARCH-09", ids));
    expect(() => readExecutionPlans(root, tasks)).toThrow(message);
  });

  it.each([
    "```\r\nonly an example\r\n```",
    "<!-- write the position here -->",
  ])(
    "requires a substantive execution position outside examples (%s)",
    (placeholder) => {
      writePlan(plan.replace("Restore the draft in a worktree.", placeholder));
      expect(() => readExecutionPlans(root, tasks)).toThrow(
        "missing execution position",
      );
    },
  );
});

describe("NEW-24 authorization source", () => {
  const codex = "- **Codex**。暂停受影响的真实发送。 [当前结论](#arch-08)";
  const coverage = "| NEW-24 / P08权限 | 零发送观察 | 实际发送未获准 |";
  const status = [
    "## 能力与验证范围",
    coverage,
    "## 第 12 周期待配合",
    codex,
    "## 历史",
    codex,
  ].join("\n");

  it("uses the current authorization, ignoring the historical duplicate", () => {
    expect(new24Authorization(status)).toContain(
      "- **Codex**。暂停受影响的真实发送。 [当前结论](docs/status.md#arch-08)",
    );
  });

  it("keeps a wrapped authorization item and its continuation paragraphs", () => {
    const wrapped = [
      codex,
      "  Earlier approvals have been consumed.",
      "",
      "  ### Current limits",
      "",
      "  Vendor intake is unknown.",
      "- **Another provider**. Separate dependency.",
    ].join("\n");
    const [, , , dependency] = new24Authorization(
      status.replace(codex, wrapped),
    );
    expect(dependency).toContain("Earlier approvals have been consumed.");
    expect(dependency).toContain("Vendor intake is unknown.");
    expect(dependency).not.toContain("Separate dependency.");
  });

  it.each([
    ["## 第 12 周期待配合", "## 已改变的标题", "expected one section"],
    ["## 能力与验证范围", "## 已改变的标题", "expected one section"],
    [codex, "", "missing or duplicate current Codex dependency"],
    [
      codex,
      `${codex}\n  ${codex}`,
      "missing or duplicate current Codex dependency",
    ],
    [codex, "- **Codex**。", "invalid current Codex dependency"],
    [coverage, "", "missing or duplicate NEW-24 requirement coverage"],
    [
      coverage,
      `${coverage}\n${coverage}`,
      "missing or duplicate NEW-24 requirement coverage",
    ],
    [
      coverage,
      "| NEW-24 / P08权限 |  |  |",
      "invalid NEW-24 requirement coverage",
    ],
    [coverage, coverage.slice(0, -1), "invalid NEW-24 requirement coverage"],
    [
      coverage,
      coverage.replace("实际发送未获准", "<!-- 这里还缺现行限制 -->"),
      "invalid NEW-24 requirement coverage",
    ],
    [
      coverage,
      coverage.replace("P08权限", "P08权限损坏"),
      "invalid NEW-24 requirement coverage",
    ],
  ])(
    "reports a malformed authorization source (%s)",
    (original, updated, error) => {
      expect(() =>
        new24Authorization(status.replace(original, updated)),
      ).toThrow(new RegExp(`${error}.* in docs/status\\.md`));
    },
  );
});
