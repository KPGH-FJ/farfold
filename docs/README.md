# 项目文档与目录

文档描述事实的层级与产品要求分开：产品契约规定应有行为，源码及对应验证说明实际行为；计划负责安排差距，历史只用于追溯。

| 入口                                                                              | 用途                                         |
| --------------------------------------------------------------------------------- | -------------------------------------------- |
| [PRODUCT.md](../PRODUCT.md)                                                       | 产品范围、共用约束与跨功能要求               |
| [AGENTS.md](../AGENTS.md)                                                         | 仓库工作规则                                 |
| [architecture.md](architecture.md)                                                | 当前源码结构、数据和调用路径                 |
| [研发交付](development-delivery.md)                                               | 受影响检查、正式应用回执、独审和 PR 放行     |
| [status.md](status.md)                                                            | 能力、验证范围、已知问题的当前基线           |
| [全局优先级](../plans/agent-access.md)                                            | 跨任务顺序、依赖和复杂任务入口               |
| [功能规格](specs/index.md)                                                        | 当前行为、验收场景、历史 ID 路由             |
| [任务要求参考](agent-access-requirements.md)                                      | 原编号、未迁移条件及仍适用的工作包共同条件   |
| [首批 Agent 名单](agent-first-release.md)                                         | 探索目录范围、用户调整与历史边界             |
| [当前逐家验收表](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json) | 各接法的正式分项、证据、未覆盖条件及复验依据 |
| [INTERNAL-USE.md](../INTERNAL-USE.md)                                             | 当前内部使用说明                             |
| [设计说明](../.design/README.md)                                                  | 唯一当前原型、运行方式与模拟边界             |
| [evidence/](evidence/README.md)                                                   | 带边界说明的原始验证材料                     |
| [archive/](archive/README.md)                                                     | 冻结的旧计划、研究、交付说明、截图和设计探索 |
| [历史入口拆分记录](maintenance/2026-10-17-plan-entrypoint-split.json)             | 2026-10-17 的入口拆分、迁移与当时校验        |
| [历史文档整理记录](maintenance/2026-10-17-documentation-alignment.json)           | 原文归档、旧入口校正与当时保护校验           |
| [11 月 28 日工作区整理](archive/README.md)                                        | 分支与未提交工作盘点、缓存清理回执           |

## 代码与资产

- `src/`：React 应用；`components/` 是统一界面，`runtime/` 是客户端状态与 IPC，不是 Agent 执行器。
- `src-tauri/src/`：Rust 桌面入口、ACP 客户端、安装与认证、元数据及进程管理。
- `scripts/`：任务读取、有效要求、证据与复验、开发运行及研发交付工具和测试。 [研发交付说明](development-delivery.md)
- `.agents/skills/`：仓库内的实现、第三方接入调查与验证方法，由 [AGENTS.md](../AGENTS.md#仓库-skills)选择入口。
- `.github/workflows/`：工程、平台专项与受保护终检工作流。 [生效规则及核对方式](development-delivery.md#独立复核和合入)
- `assets/`、`src-tauri/icons/`：应用图标源文件与导出资产。
- `.design/2026-09-26-agent-access-redesign/workbench/`：唯一当前原型；旧版本与历史设计报告已按 2026-09-28 授权删除。
- `dist/`、`node_modules/`、`src-tauri/gen/`：生成输出或依赖；不作为实现事实来源。
- `src-tauri/target/`：编译输出与历史本地备份混存，具体保护项见整理记录，禁止整体清空。

新证据改变结论时，已归并条目只更新状态页的对应结论并核对要求参考链接；未归并条目仍同批维护状态页与参考进度；执行顺序或本批出口变化时再更新活动计划。新验收材料放到 `docs/evidence/日期-主题/`，说明提交、应用身份、真实操作及未覆盖项。

状态页集中写当前基线、验证范围和未解决问题，带日期的分批记录用于定位原件。复杂任务以稳定编号放在 `plans/active/`，由全局入口链接。达到退出条件后写明结果和证据，将计划移到 `plans/completed/`，同批更新优先级和规格中的任务引用。已移交 runner 的进度使用其运行记录。架构页说明当前代码结构。原件与旧链接的解析方式见[归档索引](archive/2026-10-17-documentation-alignment/INDEX.md)。

任务交接只用于定位当时工作、进程和证据。当前事实以 `status.md` 为入口，执行顺序只由 `plans/agent-access.md` 决定；旧交接可保留一个指向当前状态的重定向，不以文件名、schema版本或“下一步”恢复旧任务。正式结论保留足以复核的原始回执、必要脚本和输入；临时产物、重复副本及已结案历史材料按 [输出与证据留存规则](../AGENTS.md#输出与证据留存)清理、去重或归档，不将整个过程目录自动纳入永久保留。原回执的断言不构成新的产品要求，冻结原件不静默改写，删除或迁移另记结果。

151 条记录的编号、原题和完成条件在单一参考中完整保留。原文中的 29 家对应当时核验范围。现行名单读[源码允许名单](../src-tauri/src/acp_client/first_release.rs)，八项标准读[产品契约 §3](../PRODUCT.md#3-当前接入完成标准)。`corepack pnpm docs:check` 核对原条件、唯一计划、当前导航，也核对逐家表的名单、八项、S1–S2 证据路径和状态页计数。真实使用和正式安装按各自回执核验。

## 按任务读取

首次了解产品范围和契约后，日常续接读取[当前状态](status.md)与[短执行计划](../plans/agent-access.md)，再查询本批ID。例如 `corepack pnpm docs:task P39 P41 P45` 读取要求参考中的指定任务、所属包及共用依据。已归并条目的要求参考只保存指向 `docs/status.md` 的链接，命令直接读取该页的 `task-current` 段落；缺段、重复段或参考表仍有第二份正文时会失败。尚未归并的条目标明为参考进度，不自动认定为最新结论。输出中的相对证据链接以要求参考所在的 `docs/` 为起点。NEW条目须显式指定相关包，例如 `corepack pnpm docs:task NEW-24 --package B,C,K`。错误ID或NEW缺少包会失败。

`corepack pnpm docs:task DEV-01`、`corepack pnpm docs:task AC-PREVIEW-01` 和 `corepack pnpm docs:task P15` 可进入同一条当前预览条件。输出给出要求来源摘要、历史编号、当前事实和任务计划。已迁移条件从规格读取，未迁移条件继续从原参考读取。适用的实现、接入调查和验证方法见[仓库 Skills](../AGENTS.md#仓库-skills)。

第 12 周期逐家现况读[当前逐家验收表](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json)和[状态页 ARCH-08](status.md#arch-08)。查早期证据可运行 `corepack pnpm acceptance:index --agent goose`，也可加 `--standard S3` 或 `--requirement P41`。该命令读取第 1 阶段 29 家台账与[第 2 阶段分项资料](evidence/2026-11-11-mcp-lifecycle/stage2-evidence.json)，保留原出处、版本、范围和当时结论。显式标准分项、未分配资料与显式传入的回执覆盖分别显示。`not-indexed` 表示未收录。按任务查询复用状态页已归并结论，未归并参考进度仍保留来源标记。

维护当前进度时用最新结论、直接证据和剩余缺口替换失效说法。旧失败与当时未测范围留在原始证据中追溯；共用修复须核对所有关联任务，例如工具报告焦点同时涉及P39与P45。提交前运行本批实际任务命令，核对输出与状态页及证据是否一致。结构检查通过后仍需这项内容核对。本次来源排查和新会话读取记录见[入口维护记录](maintenance/2026-11-11-task-entrypoints.md)。

涉及关联任务或共用机制时补齐相关范围。契约、安全约束、源码和证据发生变化，或出现失败、冲突和疑点时，仍须按受影响范围重新读取并验证；不能为减少重复而省略必要调查或降低完成条件。具体代码入口按[架构说明](architecture.md)定位，原始证据按状态或对应进度链接查阅。

## 核对交付结果

在 PR 的 Checks 查看 `Farfold delivery check`，并核对 PR 的 base、head、合并预览和工程运行尝试。终检发布和主线所需检查各按实际 GitHub 结果查验。操作步骤、发布权限与恢复方式集中在[研发交付](development-delivery.md#独立复核和合入)。
