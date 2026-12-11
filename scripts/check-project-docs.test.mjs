import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { verifyLinks } from "./check-project-docs.mjs";
import { readTaskScenarios, taskSpecPaths } from "./task-scenarios.mjs";
import { readExecutionPlans } from "./task-delivery-context.mjs";

describe("document scenario navigation", () => {
  const [continuity, requests] = taskSpecPaths;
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
    expect(readTaskScenarios(root, originalTasks)).toEqual(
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
    expect(readTaskScenarios(root, originalTasks).get("P03")).toEqual([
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
      "# Legacy plan\r\n\r\n```\r\n<!-- execution-plan: P01 -->\r\n```",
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

  it("requires a substantive execution position outside examples", () => {
    writePlan(
      plan.replace(
        "Restore the draft in a worktree.",
        "```\r\nonly an example\r\n```",
      ),
    );
    expect(() => readExecutionPlans(root, tasks)).toThrow(
      "missing execution position",
    );
  });
});
