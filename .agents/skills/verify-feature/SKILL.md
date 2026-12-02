---
name: verify-feature
description: 依据 Farfold 的有效行为要求验证指定候选，运行适用工程检查、实际操作并读回产品结果，在功能增量或重要节点获得独立判断。
---

# 验证功能

从当前任务、候选、行为编号和上一轮发现开始。用 `corepack pnpm docs:task DEV-01` 一类的查询核对有效要求，按实际改动挑选工程检查和场景。操作前记录前置条件、动作、预期与候选身份。简单修复可以由实现者直接跑适用检查。影响真实功能的增量或重要节点按既有规则独立复核。 [研发交付](../../../docs/development-delivery.md) · [当前状态](../../../docs/status.md)

任务入口、文档一致性和选定工程测试可合并运行，例如 `node scripts/verify-feature.mjs DEV-01 --test scripts/effective-requirements.test.mjs`。加 `--receipt` 和实际回执路径可机械核对该任务适用的观察。按输出的 `failed` 修复，按 `blocked` 恢复运行条件，按 `insufficient` 补观察或当前条件。真实操作和独立判断见下文。

1. 在实际候选上从正常产品入口执行任务适用的操作和读回，包含与改动相关的正常路径和异常或恢复路径。先确认自有样本和授权。macOS 正式观察使用 `node scripts/observe-installed-app.mjs` 核环境，用 `record-installed-case.mjs` 的 `begin` 和 `finish` 把真实界面观察与安装身份关联，再用 `corepack pnpm acceptance:check` 核回执。命令参数和输入结构以现有交付说明为准。 [正式应用回执](../../../docs/development-delivery.md#正式应用回执)
2. 操作后记录时间、实际结果、原始观察和必要判断。分别标注通过、不符合预期、未观察、环境阻断。只有读回明确支持相反结果才记失败。未知外部结果继续保持原样本停发。记录器核输入和观察回执的归属，实际操作与独立判断各自留证。 [工作约定](../../../AGENTS.md)
3. 有独立复核时，交给不同上下文的验证者核对有效规格、候选、原始材料和已知负例。复验从已知发现与本次变化开始。候选、适用来源或关键环境变化后，按影响重新确认依据。 [复验与独审规则](../../../docs/development-delivery.md#何时补验)

交回行为编号、候选、环境、预期、动作、实际结果和原始证据的位置。失败给出可复现发现，未观察给出缺少的观察，环境阻断给出恢复条件。受控测试、工程检查和真实使用按各自覆盖范围回写。 [文档与证据职责](../../../docs/README.md)
