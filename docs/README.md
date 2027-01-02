# 项目文档与目录

[唯一活动计划](../plans/agent-access.md#当前接续)定义当前允许的工作、顺序与停止条件。[AGENTS.md](../AGENTS.md)约束权限和协作。[当前结论](status.md#当前结论)说明主线、候选、安装和实际结果。三者用途不同，证据与专项交接不另派工。

| 问题           | 从这里查                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 产品要交付什么 | [唯一产品契约](../PRODUCT.md)、[目录与正式可用范围](agent-first-release.md)、[内部使用](../INTERNAL-USE.md)                           |
| 源码在哪里     | [模块职责和数据流](architecture.md)、[原型与模拟边界](../.design/README.md)                                                           |
| 怎么实施与恢复 | [执行方式](maintenance/spec-and-execution.md)、[按编号接手](maintenance/task-context.md)、[隔离桌面](maintenance/worktree-desktop.md) |
| 怎样验收和交付 | [研发交付](development-delivery.md)、[验收证据](evidence/README.md)、[研发效能评测](maintenance/harness-evaluation.md)                |

## 按任务读取

### 行为规格

- [G1 逐家可用与 G2 工作台](specs/infra-journeys.md#ac-alpha-01)按每个拟发平台核[首发 7 家](../PRODUCT.md#g1-首发名单)的真实路径与共用体验。[产品架构](architecture.md#算力与路由的接入边界)说明模块和调用边界。[G3 资源与分发](specs/compute-resources.md)、[G4 智能路由](specs/compute-routing.md)、[五处工作台交互](specs/infra-journeys.md#ac-workbench-01)规定目标行为及正反例。核[单项停点](maintenance/spec-and-execution.md#从目标到单项交付)与[跨版本复用](development-delivery.md#变更影响与证据复用)。
- [四个开发角色与交付依赖](../plans/active/alpha-integration.md#当前执行位置)关联 NEW-30 到 NEW-33。按[任务与执行接口](architecture.md#任务与执行接口)确认谁持有哪项事实。先[按模块补验](development-delivery.md#按模块补验)，再对照[合并取证](development-delivery.md#合并取证)安排已授权实测。分工不授予开工权限。
- [共用基础设施](specs/infra-journeys.md)包括启动、首发、呈现、并发、审批、停止、恢复、交付和长期使用。[Windows](specs/infra-journeys.md#ac-windows-01)、[桌面交互](specs/infra-journeys.md#ac-desktop-01)和[范围决定](specs/infra-journeys.md#ac-scope-01)另核适用条件。
- [请求与资料](specs/request-control.md)覆盖[暂停待发](specs/request-control.md#ac-request-02)、[目录变化与重连](specs/request-control.md#ac-request-04)、[草稿冷开](specs/request-control.md#ac-request-05)、[原服务和附件](specs/request-control.md#ac-request-06)、文件、网页与工作树。
- [对话与接入](specs/conversation-continuity.md)覆盖原对话、账号权限、官方能力、查找、整理与工具。场景里的 AC 编号用于跳转，查询命令使用场景列出的原 ID。

### 原要求与证据

先看查询开头的现行范围、查证入口、限制和停点。对照[首版阻断条件](development-delivery.md#首版阻断条件)判断本次触发的动作，再查[原题、专项和工作包](agent-access-requirements.md)。查询不授予操作权限，也不会自动核定哪些旧证据仍有效。仅在研发获准、实际换项时去掉 `--read-only`，从[已核入口](maintenance/task-context.md#跨树入口)接回本机等待并处理提示。

```sh
corepack pnpm docs:task NEW-30 --package A,B,C,K --read-only
corepack pnpm docs:task NEW-31 --package C,F,G,J,K --read-only
corepack pnpm docs:task NEW-32 --package A,B,C,K --read-only
corepack pnpm docs:task NEW-33 --package A,B,C,F,G,K --read-only
corepack pnpm acceptance:index --axis paths --agent opencode
corepack pnpm docs:task ARCH-34 --read-only
corepack pnpm docs:task H18 P47 --read-only
corepack pnpm docs:task NEW-24 --package B,C,K --read-only
corepack pnpm acceptance:index --axis infrastructure
```

NEW 没有固定所属包。按[实际场景](agent-access-requirements.md#开发中新发现的问题)提供 `--package`，工具补声明的依赖和普遍条件。合查多个编号只展开一次共同专项。原题里的旧结论以当时输入为限。已归并的最新结论来自状态页 `task-current` 区块，未归并的参考进度须再核原件。

用 `corepack pnpm acceptance:index --axis paths --g1` 查首发 7 家的路径与历史线索。省略 `--g1` 查完整 21 家目录。`historical` 是逐家原表的定位信息，`pointer` 指向该 JSON 中的原行，按 `standards.S1` 至 `S8` 的 `observed`、`remaining` 与 `sources` 核旧样本和反例。它不替代同次输出的 `paths` 现行入口，也不产生本包通过结论。

[现行验收](status.md#现行产品验收)按 `infrastructure`、`paths`、`official`、`differentiated` 四类查。历史资料用 `corepack pnpm acceptance:index --agent goose --standard S3` 或 `--requirement P41` 查。旧 29 家台账、21 家的 168 格和[第二阶段分项](evidence/2026-11-11-mcp-lifecycle/stage2-evidence.json)各有原范围。未收录、未分类和空覆盖均不能推断失败、未测或通过。回到场景、状态和[原件](evidence/README.md)核版本、平台和操作。

## 维护入口

- 可用 `corepack pnpm docs:check --impact <旧提交> <新提交>` 比较两个本地提交（取 9 至 40 位十六进制）。按 `specs` 核变化场景，`tasks` 合并两版直接关联的编号。共用说明变化时查整份文件。`directEvidenceLinks` 只定位已归并结论对变动证据文件的直接引用。跨场景影响、更正和证据能否复用须另核，空列表也不能免验。此查询不运行常规检查。
- 已归并的结论只改状态页对应区块，要求表留 `[最新结论](status.md#原编号小写)`。未归并的条目同批更新参考进度与相关状态。共用事实变化时同批核对关联编号，尽量引用同一出处。
- 写结论前回查原要求、证据及更正。交接摘要只用于定位。写清成立的结果、版本、平台、关键反例、缺口、限制与原件入口。撤回和失败依据须可追溯，已修问题移出待办。判断和适用范围未变时，过程只留在按日期与主题存放的 `docs/evidence/` 或原交付记录，注明操作和覆盖范围。
- [专项执行位置](maintenance/spec-and-execution.md#任务级执行计划结构)记录恢复条件。任务结束就从全局计划的[当前可做](../plans/agent-access.md#当前可做)移出。仍被原编号查询或证据引用的计划留在原路径，首段标明历史。目录位置和[归档](archive/README.md)均不授予执行权。
- `corepack pnpm docs:check` 核原条件、计划和导航。按实际编号单独核查询结果、证据与源码，合查会合并共用计划。工程、安装和实测结论分别复核。PR 审查、批准与合入结果按[交付规则](development-delivery.md#独立复核和合入)核实。
