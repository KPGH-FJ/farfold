import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readTaskRequirements } from "./read-agent-task.mjs";

describe("task intake from the repository", () => {
  it("exposes currently applicable restrictions by original ID", () => {
    const output = readTaskRequirements(["NEW-24", "--package", "B,C,K"]);
    expect(output).toContain("现行授权与阻断");
    expect(output).toContain("仅恢复本轮获准的 macOS 官方只读范围");
    expect(output).toContain("旧请求不补发");
    expect(output).toContain("须先核独审候选、逐次权限、费用和余量");
    expect(output).toContain("docs/status.md#第-12-周期待配合");
    expect(output).toContain("PRODUCT.md §4、§8");
    expect(output).toContain("已有三次单项许可均已用");
    expect(output).toContain("[现行结论](docs/status.md#arch-08)");
    expect(output).toContain("src-tauri/src/acp_client/permission_guard.rs");
  });

  it.each([
    ["ARCH-04", ["清单刷新失败单独显示"]],
    ["ARCH-06", ["安装选择已过期", "重核每份已选程序的可卸载状态"]],
    ["ARCH-09", ["保留较新的账号和关闭状态"]],
  ])("exposes all supplemental checks for %s", (id, facts) => {
    const output = readTaskRequirements([id]);
    for (const fact of facts) expect(output).toContain(fact);
    expect(output).toContain("补验记录（要求参考；按记录注明的覆盖范围）");
    expect(output).toContain(
      "docs/agent-access-requirements.md#原始条目与专项完成条件",
    );
  });

  it("does not include unrelated supplemental checks or authorization", () => {
    const output = readTaskRequirements(["P01"]);
    expect(output).not.toContain("重核每份已选程序的可卸载状态");
    expect(output).not.toContain("现行授权与阻断");
    expect(output).not.toContain("仅恢复本轮获准的 macOS 官方只读范围");
  });

  it("reads the current scope before historical requirements and shared handoffs", () => {
    const output = readTaskRequirements(["H18", "P47", "H18"], {
      activePulls: [200],
    });
    expect(
      output.startsWith("当前接续（plans/agent-access.md#当前接续）"),
    ).toBe(true);
    expect(output.split("归档与提醒 #200")).toHaveLength(2);
    expect(output).not.toContain("网页授权 #227");
    expect(
      output.split("任务级执行计划：plans/active/windows-desktop.md"),
    ).toHaveLength(2);
    expect(output.split("## H18 ")).toHaveLength(2);
    expect(output).toContain("## 工作包 N：");
    expect(output).toContain("## 工作包 J：");
    expect(output.split("## 工作包 K：")).toHaveLength(2);
  });

  it("shows a shared plan once without losing either original task", () => {
    const pair = readTaskRequirements(["P47", "H18"]);
    expect(pair).toContain("## P47 ");
    expect(pair).toContain("## H18 ");
    const plan = "任务级执行计划：plans/active/windows-desktop.md#当前执行位置";
    expect(pair.split(plan)).toHaveLength(2);
    expect(readTaskRequirements(["H18"])).toContain(plan);
  });

  it("routes retained-program rollback and removal evidence for ARCH-06", () => {
    const output = readTaskRequirements(["ARCH-06"]);
    expect(output).toContain(
      "src/components/ProgramManager.selection.test.tsx",
    );
    expect(output).toContain("--locked installations::");
    expect(output).toContain("docs/status.md#h04");
  });

  it("discovers the documented P01 scenario and verification entry points", () => {
    const output = readTaskRequirements(["P01"]);
    expect(output).toContain("docs/specs/request-control.md#ac-request-05");
    expect(output).toContain("docs/specs/request-control.md#ac-request-06");
    expect(output).toContain("plans/active/P01.md#当前执行位置");
    expect(output).toContain("src/runtime/drafts.ts");
    expect(output).toContain("src/runtime/draft_storage.ts");
    expect(output).toContain("src/components/DraftStartup.tsx");
    expect(output).toContain("src-tauri/src/draft_exit.rs");
    expect(output).toContain("src/runtime/drafts.test.ts");
  });

  it("keeps navigation available without a dedicated source route", () => {
    const output = readTaskRequirements(["ARCH-30"]);
    expect(output).toContain(
      "docs/specs/conversation-continuity.md#ac-continuity-01",
    );
    expect(output).toContain("docs/architecture.md#源码入口与职责");
    expect(output).toContain(
      "corepack pnpm acceptance:index --requirement <ID>",
    );
  });

  it("prints current scope and original completion for an affected requirement", () => {
    const output = readTaskRequirements(["H15", "P41"]);
    expect(output).toContain("现行适用性：安全与数据保护 · 暂缓扩展。");
    expect(output).toContain("保留既有材料、恢复兼容、拒绝与原件保护");
    expect(output).toContain("原专项完成条件（保留原文）");
    expect(output).toContain("L2 官方能力 · 调整口径。");
    expect(output).toContain("查 S1–S8 历史证据");
  });

  it.each([
    [["P999"], "未知任务ID"],
    [["NEW-24"], "--package"],
    [["AC-REQUEST-06"], "验收场景编号"],
  ])("explains how to correct an invalid query %s", (args, error) => {
    expect(() => readTaskRequirements(args)).toThrow(error);
  });
});

it("keeps retired plan paragraphs out of the final live handoff", async () => {
  const { currentPosition } = await import("./read-agent-task.mjs");
  const paragraphs =
    "保留原稿，不得补发。\n\n先执行 #224 并送批 #215。\n\n再派发 [#237](https://github.com/KPGH-FJ/farfold/pull/237)。";
  expect(currentPosition(paragraphs, { activePulls: [237] })).toBe(
    "保留原稿，不得补发。\n\n再派发 [#237](https://github.com/KPGH-FJ/farfold/pull/237)。",
  );
  for (const advisory of [
    { activePulls: [] },
    { stale: true },
    { activePulls: [237], stale: true },
  ]) {
    expect(currentPosition(paragraphs, advisory)).toBe("保留原稿，不得补发。");
    const handoff = readTaskRequirements(["P01", "ARCH-06"], advisory);
    expect(handoff).not.toMatch(
      /先沿 \[#224|沿 \[#224|再派发 \[#237|指定 \[#215/,
    );
    expect(handoff).toContain("AC-REQUEST-06");
    for (const restriction of [
      "不自行邀请、发包或合入",
      "仅用自有样本，不发送",
      "不得据此重派、续期或代替正式产品验证",
    ]) {
      expect(handoff).toContain(restriction);
      expect(readTaskRequirements(["ARCH-27"], advisory)).toContain(
        restriction,
      );
    }
    expect(readTaskRequirements(["P03", "P04", "ARCH-25"], advisory)).toContain(
      "仅合成回放时单列覆盖，未知外部结果继续保护",
    );
  }
});
it("keeps Windows prerequisites when the observer PR is historical", () => {
  for (const activePulls of [[200], []]) {
    const output = readTaskRequirements(["P47"], { activePulls });
    expect(output).not.toContain("接续 [#200]");
    expect(output).toContain("历史交接，当前不执行");
    expect(output).toContain("先核实际预览、安装身份及普通用户完整登录");
    expect(output).toContain("[分版证据]");
  }
});

it("keeps the delivered attachment case out of the remaining work", () => {
  const output = readTaskRequirements(["P01", "ARCH-06"], {
    activePulls: [238, 239],
  });
  expect(output).not.toMatch(
    /主 Agent 沿原 PR 复核两端|两端实装仍待验|再在 \[#237\]/,
  );
  expect(output).toContain("1311243ee");
  expect(output).toContain("不重复安装");
  expect(output).toContain("系统拖入");
});

it("uses the original task and run for separate handoffs without conferring authorization", async () => {
  const { issueLines } = await import("./read-agent-task.mjs");
  const item = {
    taskId: "P01",
    kind: "engineering",
    runId: "same-prefix-1",
    status: "reported",
  };
  const lines = issueLines([
    item,
    { ...item },
    { ...item, runId: "same-prefix-2" },
    { ...item, taskId: "ARCH-06" },
    { ...item, runId: "done", status: "verified" },
  ]);
  expect(lines).toHaveLength(3);
  expect(new Set(lines).size).toBe(3);
  expect(lines.join(" ")).toContain("same-prefix-2");
  expect(lines.join(" ")).not.toMatch(/已授权|done|待接手/);
  expect(issueLines([item, { ...item, kind: "permission" }])).toHaveLength(2);
});

it("查网页授权直达目标、限制与主责，不从已交付的程序选择起步", () => {
  const view = readTaskRequirements(["P25", "P26", "P27"], {
    activePulls: [227],
  });
  expect(view.split("## P25")[0]).toMatch(/网页授权.*#227.*主 Agent.*截图/);
  expect(view).not.toContain("写好带附件的草稿后");
  expect(view).not.toContain("NEW-24 受限发送暂停");
  expect(view).toContain("AGENTS.md#当前有效的授权与限制");
  const closed = readTaskRequirements(["P25"], { activePulls: [] });
  expect(closed).not.toContain("接回 #227");
  expect(closed).toContain("核实");
});

it("同编号已交付的结果不重派，保留新的反例入口", () => {
  const view = readTaskRequirements(["ARCH-06", "P01"], {
    activePulls: [200, 209, 227],
  });
  expect(view.split("## ARCH-06")[0]).toMatch(/0.1.11.*已交付.*新反例/);
  expect(view).not.toMatch(/开放时先核同一预览/);
});

it("先给出本项范围和停点，保留原条件、依赖与证据供核对", () => {
  const view = readTaskRequirements(["P28", "ARCH-29", "P28"]);
  const first = view.split("\n\n")[0];
  expect(first).toContain("已恢复 G1–G4 产品研发");
  expect(first).toMatch(/正式安装、真实调用.*另核授权/);
  expect(first).toMatch(/P28 .*撤回/);
  expect(first).toMatch(/ARCH-29 .*实际停止/);
  expect(first).not.toMatch(/29家|29项|全部接入Agent|NEW-24/);
  expect(first).toContain("docs/status.md#p28");
  expect(first).toContain("累计变化");
  expect(first).toContain("结果未知不补发");
  expect(first).toContain("停点");
  expect(view).toContain("29家逐项核官方临时工具");
  expect(view).toContain("29家逐项记录实际停止");
  expect(view.indexOf("## ARCH-29 ")).toBeLessThan(
    view.indexOf("## 官方接口与范围约束"),
  );
  expect(view).toContain("## 工作包 K");
});

it.each([
  ["P45", "旁白"],
  ["P33", "原 CLI"],
  ["P47", "送达"],
  ["P49", "Windows 实机"],
  ["P29", "首版排除"],
  ["H20", "已批准后置"],
  ["H22", "待范围决定"],
])("在 %s 的当前范围区分限制，不从其他接法带入禁令", (id, scope) => {
  const first = readTaskRequirements([id]).split("\n\n")[0];
  expect(first).toContain(scope);
  expect(first).not.toContain("NEW-24");
  expect(first).toContain("AGENTS.md#当前有效的授权与限制");
});

it("多项查询仍保留 Codex 实测限制，旧单项许可不复活", () => {
  const view = readTaskRequirements(["P45", "NEW-24", "--package", "B,C,K"]);
  expect(view.split("\n\n")[0]).toMatch(/NEW-24 .*Codex.*暂停/);
  expect(view).toContain("已有三次单项许可均已用");
  expect(view).toContain("失败尝试的厂商接纳和用量未知");
  expect(view).toContain("旁白");
});

it("从认证入口能找到 Codex 限制，不把零发送当成正式发送证据", () => {
  const view = readTaskRequirements(["ARCH-08"]);
  expect(view.split("\n\n")[0]).toContain("Codex 受限发送另见 NEW-24");
  expect(view).toContain("三次历史许可均已用");
  expect(view).toContain("新请求仅恢复本轮获准的 macOS 官方只读范围");
});

it("离线查多个目标也留主责、范围和未映射任务，不将旧关联标成在途", () => {
  const first = readTaskRequirements(
    ["P25", "P13", "ARCH-30", "ARCH-21", "P47"],
    {
      activePulls: [],
    },
  ).split("\n\n")[0];
  expect(first).toContain("P13");
  expect(first).toMatch(/历史记录 .*网页授权.*#227.*主 Agent.*截图/);
  expect(first).toMatch(
    /历史记录 .*停止回放.*#209.*已合入.*主 Agent.*终态.*缺证不补发/,
  );
  expect(first).toMatch(
    /历史记录 .*归档与提醒.*#200.*已合入.*主 Agent.*草稿安全/,
  );
  expect(first).not.toMatch(/在途 · .*(?:网页授权|停止回放|归档与提醒)/);
  expect(first).not.toMatch(/在途 · .*七天/);
  expect(first).toContain("不另约");
});

it.each([
  ["NEW-30", "A,B,C,K", "infra-journeys.md#ac-alpha-01"],
  ["NEW-31", "C,F,G,J,K", "infra-journeys.md#ac-alpha-01"],
  ["NEW-32", "A,B,C,K", "compute-resources.md#ac-compute-01"],
  ["NEW-33", "A,B,C,F,G,K", "compute-routing.md#ac-route-06"],
])(
  "shows the current scope and a real status and scenario for %s",
  (id, packages, scenario) => {
    const view = readTaskRequirements([id, "--package", packages], {
      activePulls: [200, 209, 253],
    });
    const first = view.split("\n\n")[0];
    const plan = readFileSync(
      new URL("../plans/agent-access.md", import.meta.url),
      "utf8",
    ).replace(/\r\n/g, "\n");
    const scope = plan.split("## 当前接续\n")[1].trim().split("\n\n")[0];
    expect(scope).toBeTruthy();
    expect(first).toContain(scope);
    expect(first).toContain("首版必需");
    expect(first).toContain("docs/status.md#" + id.toLowerCase());
    expect(first).toContain("停点");
    expect(view).toContain("docs/status.md#" + id.toLowerCase());
    expect(view).toContain("docs/specs/" + scenario);
    if (id === "NEW-30") {
      expect(view).toContain("7/7");
      expect(view).toContain("PRODUCT.md#g1-首发名单");
      expect(view).not.toContain("21/21");
    }
    expect(view).toContain("## 工作包 K");
  },
);
