import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseTaskReference } from "./agent-task-reference.mjs";
import { verifyPlan } from "./check-project-docs.mjs";

const reference = readFileSync(
  fileURLToPath(
    new URL("../docs/agent-access-requirements.md", import.meta.url),
  ),
  "utf8",
).replace(/\r\n/g, "\n");
const withCrLf = (text) => text.replace(/\n/g, "\r\n");

describe("work package safeguards", () => {
  it.each([
    ["贯穿所有包", "适用于全部工作包", "K"],
    [
      "依赖 C；成功、需要回应和失败可定位",
      "成功、需要回应和失败可定位；依赖 C",
      "J",
    ],
    ["每次更新条目必须记录", "每个条目的完成依据 =", "每次更新条目必须记录"],
  ])("rejects a lost declaration after editing %s", (from, to, missing) => {
    expect(() => parseTaskReference(reference.replace(from, to))).toThrow(
      missing,
    );
  });

  it.each([
    ["K", /贯穿所有包；[^|\n]+/, "贯穿所有包；  "],
    ["J", /依赖 C；成功、[^|\n]+/, "依赖 C"],
    ["共同条件", /每次更新条目必须记录.+/, "每次更新条目必须记录"],
    ["共同条件", /每个条目的完成依据 =.+/, "每个条目的完成依据 =   "],
  ])(
    "rejects an empty %s condition even with its prefix",
    (id, pattern, prefix) => {
      expect(() =>
        parseTaskReference(reference.replace(pattern, prefix)),
      ).toThrow(id);
    },
  );

  it("keeps safety in each original task and execution in every J selection", () => {
    const ref = parseTaskReference(reference);
    expect(ref.packages.get("K").completion).toContain(
      "破坏性验证只用明确专用对象",
    );
    expect(ref.packages.get("J").completion).toContain(
      "系统实际送达/点击与应用内卡片分开验证",
    );
    const assigned = [...ref.tasks.values()].filter(({ package: id }) => id);
    expect(assigned).toHaveLength(122);
    for (const task of assigned) {
      const ids = selectTaskRequirements(ref, [task.id]).packages.map(
        (p) => p.id,
      );
      expect(ids, task.id).toContain("K");
      if (task.package === "J") expect(ids, task.id).toContain("C");
    }
    expect(
      selectTaskRequirements(ref, ["NEW-24"], ["J"]).packages.map((p) => p.id),
    ).toEqual(expect.arrayContaining(["J", "C", "K"]));
  });
});

describe("task requirement text line endings", () => {
  it.each([
    ["CRLF checkout", withCrLf(reference)],
    ["mixed checkout", withCrLf(reference).replace(/\r\n/, "\n")],
  ])("preserves all requirements and scope for %s", (_label, text) => {
    const expected = parseTaskReference(reference);
    expect(expected.tasks.size).toBe(155);
    expect(expected.packages.size).toBe(16);
    expect(parseTaskReference(text)).toEqual(expected);
  });

  it.each([
    ["LF", reference],
    ["CRLF", withCrLf(reference)],
  ])("still rejects missing official scope with %s", (_label, text) => {
    expect(() =>
      parseTaskReference(
        text.replace("## 官方接口与范围约束", "## 无官方范围说明"),
      ),
    ).toThrow("official interface and scope constraints missing");
  });
});

describe("current applicability and immutable original requirements", () => {
  const baseline = JSON.parse(
    readFileSync(
      new URL(
        "../docs/archive/2026-10-17-documentation-alignment/plan-conditions.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const original = parseTaskReference(reference).tasks.get("ARCH-49");

  it("requires a current disposition separate from the original completion", () => {
    const missing = reference.replace(original.applicability, "");
    expect(() => parseTaskReference(missing)).toThrow(
      "missing or invalid current applicability: ARCH-49",
    );
  });

  it("accepts a change to current applicability without allowing the original condition to change", () => {
    const current = parseTaskReference(
      reference.replace(
        original.applicability,
        "L1 共用基础设施 · 调整口径。按真实响应与资源观察。",
      ),
    );
    expect(verifyPlan(current.tasks, baseline).originalConditions).toBe(151);
    current.tasks.get("ARCH-49").completion = "修改历史证据";
    expect(() => verifyPlan(current.tasks, baseline)).toThrow(
      "original condition changed: ARCH-49",
    );
  });
});

import {
  resolveTaskProgress,
  selectTaskRequirements,
  renderTaskRequirements,
} from "./agent-task-reference.mjs";

const currentBlock = (id, body) =>
  `<!-- task-current: ${id} -->\n### ${id}\n\n${body}\n<!-- /task-current -->`;
const withProgress = (id, progress) => {
  const parsed = parseTaskReference(reference);
  parsed.tasks = new Map([[id, { ...parsed.tasks.get(id), progress }]]);
  return parsed;
};

describe("single current task conclusion", () => {
  it("does not accept a link back to the same conclusion as its only content", () => {
    const ref = withProgress("P45", "[最新结论](status.md#p45)");
    for (const target of ["#p45", "status.md#p45"]) {
      expect(() =>
        resolveTaskProgress(ref, currentBlock("P45", `[证据](${target})`)),
      ).toThrow("P45");
    }
    expect(() =>
      resolveTaskProgress(
        ref,
        currentBlock("P45", "撤回，见[更正](evidence/a.md)及[本节](#p45)"),
      ),
    ).not.toThrow();
  });

  it("reads changed current evidence from status without copying it into requirements", () => {
    const ref = withProgress("P39", "[最新结论](status.md#p39)");
    for (const result of [
      "键盘焦点已修；结果播报待验。",
      "结果播报已有新的正式证据。",
    ]) {
      // Only the status source changes; original requirement and pointer stay fixed.
      const resolved = resolveTaskProgress(ref, currentBlock("P39", result));
      const task = resolved.tasks.get("P39");
      expect(task.progress).toBe(result);
      expect(task.completion).toBe(ref.tasks.get("P39").completion);
      const output = renderTaskRequirements(
        selectTaskRequirements(resolved, ["P39"]),
      );
      expect(output).toContain(`最新结论：${result}`);
      expect(output).toContain("结论来源：docs/status.md#p39");
    }
    expect(ref.tasks.get("P39").progress).toBe("[最新结论](status.md#p39)");
  });

  it("fails instead of falling back to obsolete text when the pointer target is missing", () => {
    expect(() =>
      resolveTaskProgress(withProgress("P39", "[最新结论](status.md#p39)"), ""),
    ).toThrow("current task conclusion missing");
  });

  it("rejects duplicate conclusions and a second body in the reference", () => {
    const block = currentBlock("P39", "最新证据");
    expect(() =>
      resolveTaskProgress(
        withProgress("P39", "[最新结论](status.md#p39)"),
        `${block}\n${block}`,
      ),
    ).toThrow("duplicate current task");
    expect(() =>
      resolveTaskProgress(withProgress("P39", "旧待修结论"), block),
    ).toThrow("still duplicates reference progress");
  });

  it.each([
    currentBlock("P999", "内容"),
    currentBlock("P39", "内容").replace("### P39", "### P45"),
    currentBlock("P39", "内容").replace("<!-- /task-current -->", ""),
    currentBlock("P39", " "),
  ])("rejects malformed, unknown or empty current sources", (status) => {
    expect(() =>
      resolveTaskProgress(
        withProgress("P39", "[最新结论](status.md#p39)"),
        status,
      ),
    ).toThrow();
  });

  it("labels an unmigrated reference as reference progress and accepts CRLF current sources", () => {
    // Deliberately use a fixture without current-source links for this boundary.
    const ref = {
      ...parseTaskReference(reference),
      tasks: new Map([
        [
          "P39",
          {
            id: "P39",
            title: "清单",
            progress: "旧参考进度",
            completion: "原条件",
            package: "D",
          },
        ],
      ]),
    };
    const output = renderTaskRequirements(
      selectTaskRequirements(resolveTaskProgress(ref, ""), ["P39"]),
    );
    expect(output).toContain("参考进度（尚未归并）：旧参考进度");
    ref.tasks.get("P39").progress = "[最新结论](status.md#p39)";
    expect(
      resolveTaskProgress(
        ref,
        withCrLf(currentBlock("P39", "当前结论")),
      ).tasks.get("P39").progress,
    ).toBe("当前结论");
  });
});
