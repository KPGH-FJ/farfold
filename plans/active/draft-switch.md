# 切回原对话时保护正在入队的输入

<!-- execution-plan: P03, P04 -->

## 目标与规格

沿[全局计划](../agent-access.md#当前接续)的[待发交接](../../docs/specs/request-control.md#ac-request-02)，核同一对话移交期间换稿、切走再回、暂停重开与手动继续。冷开首键沿 [P01](P01.md#当前执行位置)。

## 当前执行位置

[上批切换、首发和审批](../../docs/evidence/2026-12-12-draft-switch/README.md)随 [#187](https://github.com/KPGH-FJ/farfold/pull/187) 合入，已退出执行。现从 `432c32ded` 接续，分支 `codex/queue-draft-recovery-20261212`。本批执行者管理工作树、合成样本和本机原件，只公开脱敏结果。[本批结果](../../docs/evidence/2026-12-12-draft-recovery/README.md)含复现、独审发现和受控复验。按同候选 PR 核实冻结后的检查、装机和批准。

## 步骤与依赖

1. 用 `corepack pnpm docs:task P03 P04` 核原条件。运行 `corepack pnpm test src/components/Composer.queue-refusal.test.tsx src/components/Composer.stop.test.tsx`。按同一时点核写入成功与失败、暂停原因、顺序、未知状态及恢复，独立新稿和原稿分别核对。
2. 与冷开编辑共用一次稳定工程检查、独立复核和适用装机。保留正式待发和未知原请求，不向正式存储注入故障。
3. 合入后读回主线，复核可回收产物和证据保留，按结果退出。无原授权或安全样本时，保留对应缺口并推进独立场景。

## 进展、证据与决定

拒写时先移除第一稿会丢稿。只在原稿仍由编辑框持有时移除该待发。成功交接时仅按本次移交识别撤销，不凭文字相等清除新稿。

## 收口

交付按[独立复核和合入](../../docs/development-delivery.md#独立复核和合入)。未完成的原条件和实测限制保留。
