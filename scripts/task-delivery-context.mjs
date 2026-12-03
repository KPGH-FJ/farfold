// Legacy source hints remain available while each function moves into its spec.
const sourcePaths = {
  "ARCH-08": [
    "src/components/AgentAuthSection.tsx",
    "src-tauri/src/acp_client/codex_daily/",
  ],
  P01: [
    "src/components/Composer.tsx",
    "src/components/ThreadView.tsx",
    "src/runtime/drafts.ts",
  ],
  "NEW-24": [
    "src-tauri/src/acp_client/codex_daily/",
    "src-tauri/src/acp_client/permission_effect.rs",
    "src-tauri/src/acp_client/permission_guard.rs",
    "src/runtime/conversation_access.ts",
    "src/components/PromptAdmissionStatus.tsx",
  ],
};

export function renderDeliveryContext(tasks, specs = []) {
  const paths = tasks.flatMap(({ id }) =>
    (sourcePaths[id] ?? []).map((path) => `- ${id} → ${path}`),
  );
  const specPaths = [...new Set(specs.map(({ path }) => path))].map(
    (path) => `- 规格中的源码和观察入口：${path}`,
  );
  const planPaths = [
    ...new Set(specs.map(({ plan }) => plan).filter(Boolean)),
  ].map((plan) => `- 执行计划与接续：${plan}`);
  return [
    "",
    "## 开发与验证入口",
    "",
    ...paths,
    ...specPaths,
    ...planPaths,
    ...(paths.length || specPaths.length ? [""] : []),
    ...(specPaths.length ? ["适用方法见 AGENTS.md 的仓库 Skills。", ""] : []),
    "按当前状态链接复核证据原件与未解决条件。工作区会随开发变化，请核对 git status、HEAD 与正式应用身份。",
    "以任务编号查收录证据：corepack pnpm acceptance:index --requirement <ID>；逐家续验可加 --agent <ID> --standard <S1–S8>。",
    "工程检查、正式操作回执、独审及交付见 docs/development-delivery.md。",
    "",
  ].join("\n");
}
