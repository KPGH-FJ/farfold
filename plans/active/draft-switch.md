# 保护首发意图和待发输入

<!-- execution-plan: P03, P04, ARCH-25 -->

## 目标与规格

按[首发条件](../../docs/specs/infra-journeys.md#ac-infra-03)核对先写文字、再选工作位置、准备完成后立即改稿。沿[全局计划](../agent-access.md#当前接续)的[待发交接](../../docs/specs/request-control.md#ac-request-02)，核同一对话移交期间换稿、切走再回、暂停重开与手动继续。冷开首键沿 [P01](P01.md#当前执行位置)。

## 当前执行位置

[#188](https://github.com/KPGH-FJ/farfold/pull/188) 的 `8e986fb37` 与 [#189](https://github.com/KPGH-FJ/farfold/pull/189) 的 `61e63ca48` 分开冻结。工程、独审和适用实机已核，沿两份 PR 核实所有者批准及实际主线。最新候选已完成[正式首发](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-11-正式首发与冷开)和[两条待发的重启与继续](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-04-停止后重启与手动继续)。合入前按实际基线重核预览。后续仅在具备自有附件和恢复条件时核带附件组合，保留原结果未知的工作。执行者保管候选工作树和受限原件。

## 步骤与依赖

1. 用 `corepack pnpm docs:task ARCH-25 P03 P04` 核原条件。先运行 `corepack pnpm test src/components/EmptyState.send-intent.test.tsx src/components/Composer.send-ownership.test.tsx`，按 DS-10 复查改稿、配置变化和主动重试。运行 `corepack pnpm test src/components/Composer.queue-refusal.test.tsx src/components/Composer.stop.test.tsx`。按同一时点核写入成功与失败、暂停原因、顺序、未知状态及恢复，独立新稿和原稿分别核对。
2. 本批单独核对准备完成到实际消费之间的原稿、连接及确认配置。沿用已有等待时间。保留正式待发和未知原请求，不向正式存储注入故障。
3. 合入后读回主线，复核可回收产物和证据保留，按结果退出。无原授权或安全样本时，保留对应缺口并推进独立场景。

## 进展、证据与决定

原准备请求只传递计数，下一次渲染可能发送新稿。现将请求与原稿、目标和设置一起核对，撤销请求不触发发送。拒写时先移除第一稿会丢稿。只在原稿仍由编辑框持有时移除该待发。成功交接时仅按本次移交识别撤销，不凭文字相等清除新稿。

## 收口

交付按[独立复核和合入](../../docs/development-delivery.md#独立复核和合入)。未完成的原条件和实测限制保留。
