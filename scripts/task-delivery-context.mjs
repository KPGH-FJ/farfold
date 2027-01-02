import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { posix, resolve } from "node:path";
import { taskStatusPath } from "./agent-task-reference.mjs";
import { markdownContentLines, markdownSection } from "./task-scenarios.mjs";

const executionPlanDir = "plans/active";
const executionPositionHeading = "## 当前执行位置";

// A joint query still prints a shared plan when one sibling loses its link.
// Protect the individual handoffs that carry data or installation limits.
const requiredHandoffs = new Map([
  ["P04", "draft-switch.md"],
  ["P47", "windows-desktop.md"],
  ["ARCH-27", "P01.md"],
]);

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
      ["src/runtime/drafts.ts", "草稿归属与读回"],
      ["src/runtime/draft_storage.ts", "草稿写入与保存回执"],
      ["src/components/DraftStartup.tsx", "退出保存、留在应用与重试"],
      ["src-tauri/src/draft_exit.rs", "原生退出前的保存保护"],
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
    const isDeclaration = (line) => /^\s*<!--\s*execution-plan\b/.test(line);
    const lines = [
      ...markdownContentLines(readFileSync(resolve(root, path), "utf8"), {
        keepComment: isDeclaration,
      }),
    ];
    const markers = lines.filter(isDeclaration);
    if (!markers.length) {
      const isTaskFile = /^(?:ARCH-\d+|NEW-\d+|P\d+|H\d+)\.md$/i.test(
        entry.name,
      );
      const hasPosition = lines.some((line) =>
        /^#{1,6}[ \t]+当前执行位置(?:[ \t]+#+)?[ \t]*$/.test(line),
      );
      assert.ok(
        !isTaskFile && !hasPosition,
        `missing execution-plan declaration in ${path}`,
      );
      continue;
    }
    assert.equal(
      markers.length,
      1,
      `expected one execution-plan declaration in ${path}`,
    );
    const declaration =
      /^<!-- execution-plan: (unnumbered|[A-Z0-9-]+(?:, [A-Z0-9-]+)*) -->$/.exec(
        markers[0].trim(),
      );
    assert.ok(declaration, `invalid execution-plan declaration in ${path}`);
    const ids =
      declaration[1] === "unnumbered" ? [] : declaration[1].split(", ");
    if (!ids.length)
      assert.ok(!/^(?:ARCH-|NEW-|P|H)\d+\.md$/i.test(entry.name));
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
    const position = markdownSection(lines, executionPositionHeading, path)
      .join("\n")
      .trim();
    assert.ok(position, "missing execution position in " + path);
    plans.push({ path, ids, position });
  }
  return plans;
}

export function new24Authorization(statusText) {
  const lines = [
    ...markdownContentLines(statusText, { normalizeHeadings: false }),
  ];
  const dependencies = markdownSection(
    lines,
    "## 第 12 周期待配合",
    taskStatusPath,
  );
  const codexLines = dependencies.flatMap((line, index) =>
    /^\s*[-*+]\s+\*\*Codex\*\*/.test(line) ? [index] : [],
  );
  assert.equal(
    codexLines.length,
    1,
    "missing or duplicate current Codex dependency in " + taskStatusPath,
  );
  const firstLine = dependencies[codexLines[0]];
  const indent = firstLine.search(/\S/);
  const itemLines = [firstLine.trim()];
  let paragraphEnded = false;
  for (const line of dependencies.slice(codexLines[0] + 1)) {
    const trimmed = line.trim();
    if (!trimmed) {
      paragraphEnded = true;
      continue;
    }
    if (
      line.search(/\S/) <= indent &&
      (paragraphEnded || /^(?:[-*+] |\d+[.)] |#{1,6} |[|>])/.test(trimmed))
    )
      break;
    itemLines.push(trimmed);
    paragraphEnded = false;
  }
  const codex = itemLines.join(" ");
  const codexBody = /^[-*+]\s+\*\*Codex\*\*。\s*(.+)$/.exec(codex)?.[1];
  assert.ok(
    codexBody?.split(/\[[^\]]*\]\(/, 1)[0].trim() &&
      /\]\(#arch-08\)/.test(codexBody),
    "invalid current Codex dependency in " + taskStatusPath,
  );
  const coverage = markdownSection(lines, "## 能力与验证范围", taskStatusPath);
  const permission = coverage
    .map((line) => line.trim())
    .filter((line) => /^\|\s*NEW-24\s*\/\s*P08权限/.test(line));
  assert.equal(
    permission.length,
    1,
    `missing or duplicate NEW-24 requirement coverage in ${taskStatusPath}`,
  );
  const cells = permission[0].split("|").map((cell) => cell.trim());
  assert.ok(
    cells.length === 5 &&
      /^NEW-24\s*\/\s*P08权限$/.test(cells[1]) &&
      cells[2] &&
      cells[3] &&
      !cells[4],
    `invalid NEW-24 requirement coverage in ${taskStatusPath}`,
  );
  const qualifyLinks = (line) =>
    line.replace(/\]\((#[^)]+|evidence\/[^)]+)\)/g, (_, link) =>
      link.startsWith("#") ? `](docs/status.md${link})` : `](docs/${link})`,
    );
  return [
    "现行授权与阻断（docs/status.md#能力与验证范围、docs/status.md#第-12-周期待配合）：",
    `- 已有分项：${qualifyLinks(cells[2])}`,
    `- 尚缺条件：${qualifyLinks(cells[3])}`,
    qualifyLinks(codex),
    "- 生效约束：AGENTS.md#当前有效的授权与限制。",
  ];
}

export function readTaskContext(root, knownTasks, selected, statusText) {
  const plans = readExecutionPlans(root, knownTasks);
  const byTask = new Map();
  const expanded = new Set();
  for (const { id } of selected) {
    const route = routes[id];
    const matchingPlans = plans.filter((plan) => plan.ids.includes(id));
    const required = requiredHandoffs.get(id);
    if (required)
      assert.equal(
        matchingPlans[0]?.path,
        posix.join(executionPlanDir, required),
        `${id} 缺少 ${required} 的独立交接，请核对 execution-plan 声明`,
      );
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
      if (expanded.has(plan.path)) continue;
      expanded.add(plan.path);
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
  return {
    byTask,
    positions: new Set(plans.map((plan) => plan.position)),
    unnumberedPlans: new Set(
      plans.filter((plan) => !plan.ids.length).map((plan) => plan.path),
    ),
    planPaths: plans.map((plan) => plan.path),
  };
}

export function renderDeliveryContext() {
  return [
    "",
    "## 开发与验证入口",
    "",
    "从当前状态和场景打开证据原件、对应源码及剩余条件。以 docs/architecture.md#源码入口与职责 定位其他模块。",
    "接续前核对所在工作树、git status、HEAD、候选及适用的应用身份。计划内的候选和证据随输入变化重新核实。",
    "若状态仍写待装机或待复测，按候选提交查对应 PR 正文及合入后的主线结果。用源码树和二进制摘要核对后期原件，将改变结论的结果同步回任务和验收表。",
    "以任务编号查收录证据：corepack pnpm acceptance:index --requirement <ID>。现行验收用 corepack pnpm acceptance:index --axis infrastructure|paths|official|differentiated；查 S1–S8 历史证据可加 --agent <ID> --standard <S1–S8>。",
    "现行权限与开发约束见 AGENTS.md#当前有效的授权与限制。工程检查、正式操作回执、独审及交付见 docs/development-delivery.md。",
    "",
  ].join("\n");
}
