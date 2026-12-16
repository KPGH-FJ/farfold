# 项目文档与目录

文档描述事实的层级与产品要求分开：产品契约规定应有行为，源码及对应验证说明实际行为；计划负责安排差距，历史只用于追溯。

| 入口                                                                | 用途                                             |
| ------------------------------------------------------------------- | ------------------------------------------------ |
| [PRODUCT.md](../PRODUCT.md)                                         | 唯一产品契约；不随缺陷下调承诺                   |
| [AGENTS.md](../AGENTS.md)                                           | 仓库工作规则                                     |
| [architecture.md](architecture.md)                                  | 当前源码结构、数据和调用路径                     |
| [研发交付](development-delivery.md)                                 | 受影响检查、正式应用回执、独审和 PR 放行         |
| [工作树桌面验证](maintenance/worktree-desktop.md)                   | macOS 独立候选、自动操作、反馈与取证             |
| [规格与执行计划](maintenance/spec-and-execution.md)                 | 三类研发路径、任务级执行位置与验收场景           |
| [任务上下文与恢复](maintenance/task-context.md)                     | 按原编号接手、读回权限与补验证据、可选 CodeGraph |
| [研发效能评测](maintenance/harness-evaluation.md)                   | 八项指标、现有日报、基线与对照方法               |
| [status.md](status.md)                                              | 能力、验证范围、已知问题的当前基线               |
| [活动计划](../plans/agent-access.md)                                | 唯一短执行入口；安排顺序、依赖和本批出口         |
| [任务要求参考](agent-access-requirements.md)                        | 151条原始任务、工作包条件和进度；无调度权        |
| [首批 Agent 名单](agent-first-release.md)                           | 探索目录范围、用户调整与历史边界                 |
| [INTERNAL-USE.md](../INTERNAL-USE.md)                               | 当前内部使用说明                                 |
| [设计说明](../.design/README.md)                                    | 唯一当前原型、运行方式与模拟边界                 |
| [evidence/](evidence/README.md)                                     | 带边界说明的原始验证材料                         |
| [archive/](archive/README.md)                                       | 冻结的旧计划、研究、交付说明、截图和设计探索     |
| [入口拆分记录](maintenance/2026-10-17-plan-entrypoint-split.json)   | 本批短计划、要求迁移和读取工具校验               |
| [上批整理记录](maintenance/2026-10-17-documentation-alignment.json) | 原文归档、旧入口校正与保护校验                   |

**准备内测时**，从[交付条件](../PRODUCT.md#当前内测交付条件)看承诺，从[内测判断](status.md#内测判断)查阻断，再沿[唯一活动计划](../plans/agent-access.md#当前接续)接手。场景开头区分内测底线、持续改善和探索。原编号仍由 `docs:task` 读取，工作与证据按[内测判断方法](development-delivery.md#邀请内测的交付判断)交回。

## 代码与资产

- `src/`：React 应用；`components/` 是统一界面，`runtime/` 是客户端状态与 IPC，不是 Agent 执行器。
- `src-tauri/src/`：Rust 桌面入口、ACP 客户端、安装与认证、元数据及进程管理。
- `scripts/`：更新链路使用的签名工具、文档维护检查和对应测试。
- `assets/`、`src-tauri/icons/`：应用图标源文件与导出资产。
- `.design/2026-09-26-agent-access-redesign/workbench/`：唯一当前原型；旧版本与历史设计报告已按 2026-09-28 授权删除。
- `dist/`、`node_modules/`、`src-tauri/gen/`：生成输出或依赖；不作为实现事实来源。
- `src-tauri/target/`：编译输出与历史本地备份混存，具体保护项见整理记录，禁止整体清空。

新证据改变结论时，已归并条目只更新状态页的对应结论并核对要求参考链接；未归并条目仍同批维护状态页与参考进度；执行顺序或本批出口变化时再更新活动计划。新验收材料放到 `docs/evidence/日期-主题/`，说明提交、应用身份、真实操作及未覆盖项。

状态页只保留当前基线、验证层级和未解决问题；活动计划只保留当前顺序、依赖与本批出口；任务要求参考完整承载151条原始任务、工作包共同条件和对应进度；架构页说明当前代码结构。参考文档不能增加“下一步”队列、重排批次或恢复旧授权，不得演变成第二份计划。累计阶段日志完整移入归档，不继续复制到当前入口。2026-10-17 整理前的原件和解析原链接的方法见[归档索引](archive/2026-10-17-documentation-alignment/INDEX.md)，更早记录保留在各自历史目录。

全局计划选定任务后，复杂任务在 `plans/active/` 维护本任务的执行位置、实现步骤和证据入口。`docs:task` 按原编号找到当前执行位置。接手者用当前提交、实际进程和证据核对手上工作；当前事实仍以 `status.md` 为入口。不同原 ID 可并行接续；同一原 ID 只在一个活动计划声明。任务完成后从活动目录移出，在证据或原 PR 保存需长期保留的决定。旧交接用于追溯，已执行的脚本、回执和冻结输入保持原件。

151条记录的编号、原题和完成条件在单一参考中完整保留。原文中的 29 家和八项标准对应历史范围。现行验收按[产品契约](../PRODUCT.md#3-当前接入完成标准)及[原要求现行适用性](agent-access-requirements.md)执行。当前进度按对应证据更新，不能用整行冻结把旧进度也固化。可执行 `corepack pnpm docs:check` 核对原条件、唯一计划和当前导航；该检查不证明产品功能或真实Agent验收。每次阶段收口更新现有入口，避免再增加一份“当前计划”。

## 按任务读取

### 行为规格

验收时从[十组共用基础设施场景](specs/infra-journeys.md)或对应专项场景核对可操作步骤。找回原对话、完整读回及续问见[AC-CONTINUITY-01](specs/conversation-continuity.md#ac-continuity-01)，重启后的草稿、附件和暂停待发见[AC-REQUEST-02](specs/request-control.md#ac-request-02)，目录改名、断线重连和旧请求结果未知见[AC-REQUEST-04](specs/request-control.md#ac-request-04)，新对话未发纯文本冷恢复见[AC-REQUEST-05](specs/request-control.md#ac-request-05)，已准备原服务的未发草稿和附件重核见[AC-REQUEST-06](specs/request-control.md#ac-request-06)。各场景标明原要求、实现、测试与证据入口。验证结论以对应的状态页区块为准。新增主题时在这里链接规格或其中的场景，`docs:task` 自动发现规格，`docs:check` 核对导航。

`docs:task` 接受原要求编号。调查上述恢复组合时可运行 `corepack pnpm docs:task ARCH-27 P03 ARCH-30` 和 `corepack pnpm docs:task ARCH-25 ARCH-28`。命令输出对应场景路径与锚点，可回到场景操作步骤和状态页证据。场景编号 `AC-*` 直接用文档链接导航。

### 原要求与证据

首次了解产品范围和契约后，日常续接读取[当前状态](status.md)与[短执行计划](../plans/agent-access.md)，再查询本批ID。例如 `corepack pnpm docs:task P39 P41 P45` 读取要求参考中的指定任务、所属包及共用依据。已归并条目的要求参考只保存指向 `docs/status.md` 的链接，命令直接读取该页的 `task-current` 段落；缺段、重复段或参考表仍有第二份正文时会失败。尚未归并的条目标明为参考进度，不自动认定为最新结论。输出中的相对证据链接以要求参考所在的 `docs/` 为起点。NEW条目须显式指定相关包，例如 `corepack pnpm docs:task NEW-24 --package B,C,K`。错误ID或NEW缺少包会失败。

逐家查看可运行 `corepack pnpm acceptance:index --agent goose`，也可加 `--standard S3` 或 `--requirement P41`。该入口读取原第1阶段29家台账并保留出处、原版本及范围；历史余项和当时0/29不冒称今天的全量结论，当前事实仍看状态页。默认另读[第2阶段分项资料](evidence/2026-11-11-mcp-lifecycle/stage2-evidence.json)，包含两条文件样本及一条官方MCP生命周期观察，按明确的Agent、标准和任务关联筛选；原成功事实与局限一并保留，结果固定为未分类，不生成标准回执或通过数。查询时核对公开证据摘要，本机原件核查保留当时记录及边界。显式标准分项、未分配资料与显式传入的回执覆盖分别显示；`not-indexed`表示未收录，不能当作未测或失败。台账自由文字不自动变成成功/失败或整家通过。按任务查询复用状态页已归并结论，未归并参考进度仍保留来源标记。

如果按原 ID 查询时没有结构化覆盖（例如 `coverage` 为空或编号列在 `unmappedRequirementIds`），从 `docs:task` 输出的场景、状态和直接证据继续核查。目录改名与重连这组分项先看[行为规格](#行为规格)。

维护当前进度时用最新结论、直接证据和剩余缺口替换失效说法。旧失败与当时未测范围留在原始证据中追溯；共用修复须核对所有关联任务，例如工具报告焦点同时涉及P39与P45。提交前运行本批实际任务命令，核对输出与状态页及证据是否一致。结构检查通过后仍需这项内容核对。本次来源排查和新会话读取记录见[入口维护记录](maintenance/2026-11-11-task-entrypoints.md)。

涉及关联任务或共用机制时补齐相关范围。契约、安全约束、源码和证据发生变化，或出现失败、冲突和疑点时，仍须按受影响范围重新读取并验证；不能为减少重复而省略必要调查或降低完成条件。具体代码入口按[架构说明](architecture.md)定位，原始证据按状态或对应进度链接查阅。

## 核对交付结果

在 PR 的 Checks 核对当前合并预览的 `Farfold delivery check` 与实际执行的工程作业。按[研发交付](development-delivery.md)复核独立审查和适用实机证据，再由 `KPGH-FJ` 批准。合入以 GitHub 的 PR 和远端主线实际结果为准。

PR 显示已合入后，可在[远端分支列表](https://github.com/KPGH-FJ/farfold/branches)核对本仓库的远端源分支是否已自动删除。
