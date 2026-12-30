import { describe, expect, it } from "vitest";
import {
  currentAcceptanceHeadings,
  readCurrentAcceptance,
  validProductScope,
} from "./acceptance-current.mjs";

const tableHeader = [
  "| ID | 对象 | 结果 | 原因 | 证据 |",
  "| --- | --- | --- | --- | --- |",
];
const evidence = (level) => `[${level}](evidence/infra/summary.json)`;
const infraRows = Array.from(
  { length: 10 },
  (_, index) =>
    `| AC-INFRA-${String(index + 1).padStart(2, "0")} | 场景 | 未测 | — | — |`,
);
function source(overrides = {}) {
  const rows = {
    infrastructure: infraRows,
    paths: [
      "| agent-a/official-cli | 测试路径 | 受阻 | 外部能力缺失，无法确认停止 | — |",
    ],
    official: [
      `| agent-a/official-cli/settings | 实际已核设置 | 待补证 | 缺少验证条件 | ${evidence("installed")} |`,
    ],
    differentiated: ["| lifemodel | 实际注入 | 后置 | 已批准后置 | — |"],
    ...overrides,
  };
  return [
    "## 现行产品验收",
    ...Object.entries(currentAcceptanceHeadings).flatMap(([axis, title]) => [
      `### ${title}`,
      ...tableHeader,
      ...rows[axis],
      "",
    ]),
  ].join("\r\n");
}

const start = "2026-12-11T09:43:06.307Z";
const end = "2026-12-11T09:43:51.166Z";
const desktop = {
  scenario: "AC-REQUEST-05",
  outcome: "passed",
  candidate: {
    identifier: "ai.farfold.desktop",
    environment: "controlled-macos-tauri-worktree",
    architecture: "arm64",
    version: "0.1.7",
    commit: "a".repeat(40),
    binarySha256: "a".repeat(64),
  },
  samples: [
    {
      outcome: "passed",
      startedAt: start,
      endedAt: end,
      rawReceiptSha256: "b".repeat(64),
      timingsMs: { editorReady: 200, inputObserved: 100 },
    },
  ],
  harnessEvaluation: {
    startedAt: start,
    observedAt: end,
    verification: { at: end, level: "desktop" },
  },
};
const read = (table, summary = desktop) =>
  readCurrentAcceptance(table, ["agent-a"], {
    exists: (path) => path === "docs/evidence/infra/summary.json",
    read: () => JSON.stringify(summary),
  });

describe("current product acceptance", () => {
  it.each(["compute-distribution", "automatic-routing"])(
    "requires a real Agent for %s",
    (id) => {
      const table = (level) =>
        source({
          differentiated: [
            `| ${id} | 真实派发 | 通过 | — | ${evidence(level)} |`,
          ],
        });
      const result = (text) =>
        readCurrentAcceptance(text, ["agent-a"], {
          exists: () => true,
          read: () => "{}",
          receiptFinish: () => end,
        }).differentiated.rows[0].status;
      expect(result(table("installed"))).toBe("待补证");
      expect(result(table("real-agent"))).toBe("通过");
    },
  );

  it("counts an unmet new requirement only as an evidenced failure", () => {
    const row = (status, reason, link = evidence("controlled")) => {
      const rows = [...infraRows];
      rows[2] = `| AC-INFRA-03 | 呈现 | ${status} | ${reason} | ${link} |`;
      return source({ infrastructure: rows });
    };
    const detail = "新要求尚未实现，旧版有意展示";
    const failed = read(row("失败", detail)).infrastructure;
    expect(failed.results).toMatchObject({ 失败: 1, 未测: 9 });
    expect(failed.rows[2].reason).toBe("新要求尚未实现");
    expect(() => read(row("失败", detail, "—"))).toThrow(/evidence/);
    for (const status of ["待补证", "受阻", "后置", "通过", "未测"])
      expect(() => read(row(status, detail))).toThrow();
    expect(read(row("通过", "—")).infrastructure.rows[2].status).toBe("待补证");
  });

  it.each([
    ["an HTML comment", "<!--", "-->"],
    ["a fenced example", "```markdown", "```"],
  ])("reads only visible declarations with %s", (_scope, open, close) => {
    const visible = source();
    const concealed = [open, visible, close].join("\n");
    expect(() => read(concealed)).toThrow("section missing");
    expect(read(`${concealed}\n${visible}`)).toEqual(read(visible));
  });

  it("identifies the pending row and explains how to classify a free-form reason", () => {
    const rows = [...infraRows];
    rows[3] = `| AC-INFRA-04 | 阅读位置 | 待补证 | #183 正式版复现读位跳回，候选受控修复；正式复测及真实在途流待补 | ${evidence("controlled")} |`;
    const original = source({ infrastructure: rows });
    expect(() => read(original)).toThrow(/AC-INFRA-04.*待补证.*缺少验证条件/);
    const corrected = original.replace("#183 ", "缺少验证条件，");
    expect(read(corrected).infrastructure.rows[3]).toMatchObject({
      status: "待补证",
      reason: "缺少验证条件",
    });
  });

  it("keeps observed desktop results, missing official safety and authorized deferral separate", () => {
    const input = source({
      infrastructure: [
        `| AC-INFRA-01 | 启动 | 通过 | — | ${evidence("desktop")} |`,
        `| AC-INFRA-02 | 新建 | 待补证 | 缺少验证条件，等待真实准备 | ${evidence("desktop")} |`,
        ...infraRows.slice(2),
      ],
    });
    const current = read(input);
    expect(current.infrastructure).toMatchObject({
      total: 10,
      results: { 通过: 1, 待补证: 1, 未测: 8 },
    });
    expect(current.paths.results).toMatchObject({ 受阻: 1, 通过: 0 });
    expect(current.official.results.待补证).toBe(1);
    expect(current.differentiated.results.后置).toBe(1);
  });

  it.each(["protocol", "desktop", "installed", "real-agent"])(
    "rejects %s labels on zero-send evidence for an Agent path",
    (level) => {
      const current = read(
        source({
          paths: [
            `| agent-a/official-cli | 测试路径 | 通过 | — | ${evidence(level)} |`,
          ],
        }),
      );
      expect(current.paths.results).toMatchObject({ 通过: 0, 待补证: 1 });
      expect(current.paths.rows[0].detail).toContain(
        "没有与层级、对象及候选匹配",
      );
    },
  );

  it("keeps the desktop-filing baseline without counting zero sends as request dispatch", () => {
    const rows = infraRows.map((row, index) =>
      [0, 2].includes(index)
        ? `| AC-INFRA-0${index + 1} | 场景 | 通过 | — | ${evidence("desktop")} |`
        : row,
    );
    expect(
      read(source({ infrastructure: rows })).infrastructure.results,
    ).toMatchObject({ 通过: 1, 待补证: 1 });
    const wrongCandidate = {
      ...desktop,
      candidate: { ...desktop.candidate, binarySha256: "unknown" },
    };
    expect(
      read(source({ infrastructure: rows }), wrongCandidate).infrastructure
        .results.通过,
    ).toBe(0);
  });

  it("rejects missing scenarios, foreign paths, mixed evidence claims and references outside evidence", () => {
    expect(() => read(source({ infrastructure: infraRows.slice(1) }))).toThrow(
      "all ten",
    );
    expect(() => read(source({ paths: [] }))).toThrow(
      "explicitly identified access path",
    );
    expect(() =>
      read(
        source({
          paths: ["| wrong-agent/official-cli | 某路径 | 未测 | — | — |"],
        }),
      ),
    ).toThrow("unknown catalog Agent");
    expect(() =>
      read(
        source().replace(
          "evidence/infra/summary.json",
          "evidence/../src/main.ts",
        ),
      ),
    ).toThrow("stay under docs/evidence");
    expect(() =>
      read(
        source().replace(
          "evidence/infra/summary.json",
          "evidence/infra/missing.json",
        ),
      ),
    ).toThrow("evidence file missing");
    expect(
      validProductScope(
        { axis: "official", id: "wrong-agent/official-cli/settings" },
        "agent-a",
      ),
    ).toBe(false);
  });

  it.each([
    [{ axis: ["paths"], id: "agent-a/official-cli" }, "agent-a"],
    [{ axis: ["official"], id: "agent-a/official-cli/settings" }, "agent-b"],
    [{ axis: "options", id: "agent-a/official-cli/settings" }, "agent-a"],
    [{ axis: "paths", id: ["agent-a/official-cli"] }, "agent-a"],
    [{ axis: "paths", id: "agent-a/official-cli" }, "agent-b"],
  ])("rejects invalid product scope %j", (scope, agent) => {
    expect(validProductScope(scope, agent)).toBe(false);
  });
});
