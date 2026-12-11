import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { posix, resolve } from "node:path";
import { markdownContentLines } from "./task-scenarios.mjs";

const executionPlanDir = "plans/active";
const executionPositionHeading = "## 当前执行位置";

// Module and test entry points for the tasks with focused follow-up work.
// Status, acceptance results and applicable permissions stay in their owning docs.
const routes = {
  "ARCH-04": {
    contract: "PRODUCT.md §3、§8、§10",
    source: [
      ["src/components/AgentSetupProgram.tsx", "正常程序连接与重试入口"],
      ["src/runtime/agents.ts", "连接与目录刷新分开结算"],
      ["src-tauri/src/agent_install.rs", "候选程序选择与登记"],
    ],
    tests: [
      "src/components/AgentSetup.program-flow.test.tsx",
      "src/runtime/agents.connection-intent.test.ts",
    ],
  },
  "ARCH-06": {
    contract: "PRODUCT.md §3、§8、§10",
    source: [
      ["src/components/AgentSetupProgram.tsx", "程序选择和安装"],
      ["src/components/AgentRemoveDialog.tsx", "移除确认及逐份安装选择"],
      ["src/components/ProgramManager.tsx", "程序管理中选回保留的旧版本"],
      ["src/runtime/agents.ts", "将明确选择交给安装与移除命令"],
      ["src-tauri/src/agent_install.rs", "安装、选择与移除前重核"],
      ["src-tauri/src/installations.rs", "切换及卸载时的实际程序归属"],
    ],
    tests: [
      "src/components/AgentRemoveDialog.test.tsx",
      "src/components/AgentSetup.program-flow.test.tsx",
      "src/components/ProgramManager.selection.test.tsx",
      "src/runtime/agents.remove.test.ts",
    ],
    rustTest:
      "cargo test --manifest-path src-tauri/Cargo.toml --locked installations::",
    evidence: [
      "docs/status.md#11-月-22-日验收基线与近期受控分项 · 旧版本卸载与临时数据库验证",
      "docs/status.md#h04 · 卸载与程序使用保护",
    ],
  },
  "ARCH-08": {
    contract: "PRODUCT.md §3、§4、§8、§10",
    source: [
      ["src/components/AgentAuthSection.tsx", "账号与连接检查入口"],
      ["src-tauri/src/acp_client/codex_daily/", "Codex 官方连接"],
    ],
    tests: ["src/components/AgentAuthSection.recheck.test.tsx"],
  },
  "ARCH-09": {
    contract: "PRODUCT.md §3、§8、§10",
    source: [
      ["src/components/AgentAuthSection.tsx", "已有账号的重新检查"],
      [
        "src/components/useNewConversationCheck.tsx",
        "原账号回执、准备页与会话打开的归属",
      ],
    ],
    tests: [
      "src/components/AgentAuthSection.recheck.test.tsx",
      "src/components/useNewConversationCheck.test.tsx",
    ],
  },
  P01: {
    contract: "PRODUCT.md §3、§4、§8",
    source: [
      ["src/components/EmptyState.tsx", "新对话的草稿入口"],
      ["src/components/Composer.tsx", "共用输入区"],
      ["src/components/ThreadView.tsx", "已有对话的草稿入口"],
      ["src/runtime/drafts.ts", "草稿归属、持久化与读回"],
    ],
    tests: [
      "src/components/EmptyState.startup-intent.test.tsx",
      "src/components/EmptyState.selection.test.tsx",
      "src/runtime/drafts.test.ts",
    ],
  },
  "NEW-24": {
    contract: "PRODUCT.md §4、§8",
    source: [
      [
        "src/components/useNewConversationCheck.tsx",
        "新会话的实际范围检查入口",
      ],
      [
        "src-tauri/src/acp_client/codex_daily/",
        "官方 App Server 连接及实际权限回执",
      ],
      [
        "src-tauri/src/acp_client/codex_work/",
        "实际工作中的权限配置和事件边界",
      ],
      [
        "src-tauri/src/acp_client/permission_effect.rs",
        "旧官方连接模式的实际权限解释",
      ],
      [
        "src-tauri/src/acp_client/permission_guard.rs",
        "旧官方连接受影响模式的发送保护",
      ],
      ["src/runtime/conversation_access.ts", "会话允许发送的状态"],
      ["src/components/PromptAdmissionStatus.tsx", "发送受限提示"],
    ],
    tests: ["src/components/useNewConversationCheck.test.tsx"],
    rustTest:
      "cargo test --manifest-path src-tauri/Cargo.toml --locked cold_identity_model_and_permissions_fail_closed",
    evidence: [
      "docs/status.md#arch-08 · 早期单次许可、官方连接结果和实际发送余项",
      "src-tauri/src/acp_client/permission_scope_guard_tests.rs · 旧官方连接的定向权限回归",
    ],
  },
};

function sectionBody(lines, heading) {
  const matches = lines.flatMap((line, index) =>
    line.trimEnd() === heading ? [index] : [],
  );
  assert.equal(matches.length, 1, `expected one section: ${heading}`);
  const first = matches[0] + 1;
  const after = lines.findIndex(
    (line, index) => index >= first && /^#{1,2}[ \t]/.test(line),
  );
  return lines.slice(first, after === -1 ? lines.length : after);
}

export function readExecutionPlans(root, knownTasks) {
  const dir = resolve(root, executionPlanDir);
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .sort((a, b) => a.name.localeCompare(b.name));
  const plans = [];
  const recordedIds = new Map();
  for (const entry of entries) {
    const path = posix.join(executionPlanDir, entry.name);
    const lines = [
      ...markdownContentLines(readFileSync(resolve(root, path), "utf8")),
    ];
    const markers = lines.filter((line) =>
      /^\s*<!--\s*execution-plan\b/.test(line),
    );
    if (!markers.length) continue;
    assert.equal(
      markers.length,
      1,
      `expected one execution-plan declaration in ${path}`,
    );
    const declaration =
      /^<!-- execution-plan: ([A-Z0-9-]+(?:, [A-Z0-9-]+)*) -->$/.exec(
        markers[0].trim(),
      );
    assert.ok(declaration, `invalid execution-plan declaration in ${path}`);
    const ids = declaration[1].split(", ");
    assert.equal(
      new Set(ids).size,
      ids.length,
      `duplicate original ID in ${path}`,
    );
    for (const id of ids)
      assert.ok(knownTasks.has(id), `unknown task ${id} in ${path}`);
    for (const id of ids) {
      assert.ok(
        !recordedIds.has(id),
        `task ${id} has multiple execution plans: ${recordedIds.get(id)}, ${path}`,
      );
      recordedIds.set(id, path);
    }
    const position = sectionBody(lines, executionPositionHeading)
      .join("\n")
      .trim();
    assert.ok(position, `missing execution position in ${path}`);
    plans.push({ path, ids, position });
  }
  return plans;
}

function new24Authorization(statusText) {
  const lines = [...markdownContentLines(statusText)];
  const dependencies = sectionBody(lines, "## 第 12 周期待配合");
  const codex = dependencies.filter((line) => line.startsWith("- **Codex**。"));
  assert.equal(
    codex.length,
    1,
    "missing or duplicate current Codex dependency",
  );
  const coverage = sectionBody(lines, "## 能力与验证范围");
  const permission = coverage.filter((line) =>
    /^\|\s*NEW-24 \/ P08权限\s*\|/.test(line),
  );
  assert.equal(
    permission.length,
    1,
    "missing or duplicate NEW-24 requirement coverage",
  );
  const cells = permission[0]
    .split("|")
    .slice(2, -1)
    .map((cell) => cell.trim());
  assert.equal(cells.length, 2, "invalid NEW-24 requirement coverage");
  const qualifyLinks = (line) =>
    line.replace(/\]\((#[^)]+|evidence\/[^)]+)\)/g, (_, link) =>
      link.startsWith("#") ? `](docs/status.md${link})` : `](docs/${link})`,
    );
  return [
    "现行授权与阻断（docs/status.md#能力与验证范围、docs/status.md#第-12-周期待配合）：",
    `- 已有分项：${qualifyLinks(cells[0])}`,
    `- 尚缺条件：${qualifyLinks(cells[1])}`,
    ...codex.map(qualifyLinks),
    "- 生效约束：AGENTS.md#当前有效的授权与限制。",
  ];
}

export function readTaskContext(root, knownTasks, selected, statusText) {
  const plans = readExecutionPlans(root, knownTasks);
  const byTask = new Map();
  for (const { id } of selected) {
    const route = routes[id];
    const matchingPlans = plans.filter((plan) => plan.ids.includes(id));
    const navigation = [];
    if (route) {
      for (const path of [
        ...route.source.map(([path]) => path),
        ...route.tests,
      ])
        assert.ok(
          existsSync(resolve(root, path)),
          `missing source or test for ${id}: ${path}`,
        );
      navigation.push(
        `适用产品契约：${route.contract}。`,
        "",
        "源码入口及职责：",
        ...route.source.map(([path, role]) => `- ${path} → ${role}`),
        "",
        `定向工程回归：corepack pnpm exec vitest run ${route.tests.join(" ")}`,
      );
      if (route.rustTest) navigation.push(`Rust 受控回归：${route.rustTest}`);
      if (route.evidence)
        navigation.push(
          "当前状态中的相关证据：",
          ...route.evidence.map((ref) => `- ${ref}`),
        );
    }
    for (const plan of matchingPlans) {
      navigation.push(
        "",
        `任务级执行计划：${plan.path}#当前执行位置（计划内链接相对该文件）`,
        "",
        plan.position,
      );
    }
    byTask.set(id, {
      authorization:
        id === "NEW-24" ? new24Authorization(statusText) : undefined,
      navigation: navigation.length ? navigation : undefined,
    });
  }
  return { byTask, planPaths: plans.map((plan) => plan.path) };
}

export function renderDeliveryContext() {
  return [
    "",
    "## 开发与验证入口",
    "",
    "从当前状态和场景打开证据原件、对应源码及剩余条件。以 docs/architecture.md#源码入口与职责 定位其他模块。",
    "接续前核对所在工作树、git status、HEAD、候选及适用的应用身份。计划内的候选和证据随输入变化重新核实。",
    "以任务编号查收录证据：corepack pnpm acceptance:index --requirement <ID>；逐家续验可加 --agent <ID> --standard <S1–S8>。",
    "现行权限与开发约束见 AGENTS.md#当前有效的授权与限制。工程检查、正式操作回执、独审及交付见 docs/development-delivery.md。",
    "",
  ].join("\n");
}
