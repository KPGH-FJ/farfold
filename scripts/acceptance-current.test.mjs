import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { digest, receiptFixture } from "./acceptance-receipts.fixture.mjs";
import { scopedReceiptFinish } from "./acceptance-receipts.mjs";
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

const installation = (subject, level, extra = "") =>
  source({
    infrastructure: [
      `| AC-INFRA-01 | ${subject} | 通过 | — | ${evidence(level)}${extra} |`,
      ...infraRows.slice(1),
    ],
  });

const scopedDesktop = (id) => ({
  ...desktop,
  scenario: id,
  harnessEvaluation: {
    ...desktop.harnessEvaluation,
    verification: {
      ...desktop.harnessEvaluation.verification,
      productScope: { axis: "infrastructure", id },
    },
  },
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

  it("keeps the cold-start observation separate from installation, safety and deferral", () => {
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
      results: { 通过: 0, 待补证: 2, 未测: 8 },
    });
    expect(current.infrastructure.rows[0].evidence).toEqual([
      { level: "desktop", path: "docs/evidence/infra/summary.json" },
    ]);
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

  it("requires matching desktop scope, and rejects zero sends for dispatch", () => {
    const rows = infraRows.map((row, index) =>
      [0, 2, 3].includes(index)
        ? `| AC-INFRA-0${index + 1} | 场景 | 通过 | — | ${evidence("desktop")} |`
        : row,
    );
    const scoped = scopedDesktop("AC-INFRA-04");
    expect(
      read(source({ infrastructure: rows }), scoped).infrastructure.results,
    ).toMatchObject({ 通过: 1, 待补证: 2 });
    const wrongCandidate = {
      ...scoped,
      candidate: { ...desktop.candidate, binarySha256: "unknown" },
    };
    expect(
      read(source({ infrastructure: rows }), wrongCandidate).infrastructure
        .results.通过,
    ).toBe(0);
  });

  it.each(["仅 macOS 隔离冷启", "本次 Windows 内测包独立用户安装重开"])(
    "does not promote a desktop run by relabelling it %s",
    (subject) => {
      for (const summary of [
        desktop,
        scopedDesktop("AC-INFRA-01"),
        { outcome: "passed" },
      ]) {
        expect(
          read(installation(subject, "desktop"), summary).infrastructure.rows[0]
            .status,
        ).toBe("待补证");
      }
    },
  );

  it("binds each installation to its platform, commit, binary and Windows installer", async () => {
    const root = mkdtempSync(join(tmpdir(), "farfold-install-scope-"));
    try {
      mkdirSync(join(root, "output/run"), { recursive: true });
      const { manifest, receipt } = await receiptFixture(root, "installed");
      const expected = manifest.expectedCases[0];
      const attempt = receipt.attempts[0];
      expected.productScope = { axis: "infrastructure", id: "AC-INFRA-01" };
      expected.standardIds = [];
      expected.requirementIds = ["P01"];
      expected.coveredConditions[0].conditionId = "requirement:P01";
      expected.caseId = attempt.caseId = "cold-reopen";
      expected.requiredObservations[0].kind = attempt.observations[0].kind =
        "installed-reopen";
      manifest.context.productCommit = "b".repeat(40);
      manifest.context.platform = "macos-arm64";
      attempt.context = structuredClone(manifest.context);
      const files = new Map();
      const publish = (name, raw) => {
        const path = `docs/evidence/infra/${name}`;
        files.set(path, raw);
        return {
          path,
          sha256: digest(raw),
          visibility: "public",
          privacyReviewed: true,
        };
      };
      Object.assign(
        attempt.evidence[0],
        publish("readback.txt", "Synthetic installation readback"),
      );
      receipt.manifest = publish("manifest.json", JSON.stringify(manifest));
      publish("summary.json", JSON.stringify(receipt));
      const row = (subject, second = "") =>
        readCurrentAcceptance(
          installation(subject, "installed", second),
          ["agent-a"],
          {
            read: (path) => files.get(path),
            exists: (path) => files.has(path),
            receiptFinish: scopedReceiptFinish,
          },
        ).infrastructure.rows[0];
      const mac = `安装与重开 \`macos-arm64@${"b".repeat(40)}/${"a".repeat(64)}\``;
      const installer = "d".repeat(64);
      const windows = `安装与重开 \`windows-x64@${"b".repeat(40)}/${"c".repeat(64)}/${installer}\``;
      expect(row(mac)).toMatchObject({
        status: "通过",
        evidence: [{ verifiedAt: "2026-10-24T00:02:00.000Z" }],
      });
      for (const other of [
        "本次安装",
        windows,
        mac.replace("macos-arm64", "windows-x64"),
        mac + "、" + windows,
        mac.replace("@b", "@c"),
        mac.replace("/a", "/c"),
      ])
        expect(row(other).status, other).toBe("待补证");
      const both = mac + "、" + windows;
      const extra = "、[installed](evidence/infra/windows.json)";
      publish("windows.json", JSON.stringify(receipt));
      expect(row(both, extra).status).toBe("待补证");
      expect(row(mac + "、" + mac, extra).status).toBe("待补证");
      manifest.runId = receipt.runId = "run-02";
      manifest.context.platform = "windows-x64";
      manifest.context.app.binarySha256 = "c".repeat(64);
      Object.assign(
        attempt.evidence[0],
        publish("windows.txt", "Synthetic Windows readback"),
      );
      manifest.context.app.installedPath = "C:/Programs/Farfold/Farfold.exe";
      attempt.context = structuredClone(manifest.context);
      const publishWindows = () => {
        receipt.manifest = publish(
          "windows-manifest.json",
          JSON.stringify(manifest),
        );
        publish("windows.json", JSON.stringify(receipt));
      };
      const noInstaller = windows.replace("/" + installer, "");
      publishWindows();
      expect(row(noInstaller, extra).status).toBe("待补证");
      for (const inputs of [
        manifest.inputs,
        receipt.inputsAfter,
        attempt.inputsBefore,
        attempt.inputsAfter,
      ])
        inputs.installerSha256 = installer;
      publishWindows();
      expect(row(both, extra).status).toBe("通过");
      expect(row(noInstaller, extra).status).toBe("待补证");
      expect(row(both.replace(installer, "e".repeat(64)), extra).status).toBe(
        "待补证",
      );
      files.set("docs/evidence/infra/readback.txt", "Changed bytes");
      expect(row(windows, extra).status).toBe("通过");
      expect(row(mac).status).toBe("待补证");
      expect(row(both, extra).status).toBe("待补证");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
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
