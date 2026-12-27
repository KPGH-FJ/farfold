# 持续集成的等待与重复工作

<!-- execution-plan: unnumbered -->

## 当前执行位置

负责人委托在保留产品质量和全部验收要求下缩短交付等待。CI-Throughput 主 Agent 从 `b315a27f0` 独立开发并管理本树和受限原件。产品任务优先，沿原主责处理，不接手运行、不改在途分支。与运行机诊断分开，合前核对交叉影响。

- 以[工程检查](../../docs/development-delivery.md#工程检查)为准。仅在已经失败的公开作业延后重步骤。失败必须阻断，不产生成功回执，修复后每项适用命令、平台与证据仍须齐全。
- 按[效能观察](../../docs/maintenance/harness-evaluation.md)复核同类运行的等待、执行和重复耗时。覆盖重试沿用、缺证和在途样本。历史回算与实际收益分开。
- 空闲且获准时在[手动诊断](../../.github/workflows/windows-launch-prerequisites.yml)选 `DeliveryComparison`。同一提交、运行和尝试，对照 Windows 完整命令与两组互补过滤。逐组核通过数、忽略数及用例和结果摘要，漏跑、失败或不一致均不采信。保留四个精确用例、隔离父进程、并发限制及原超时。记录两组结束时间、额外机器时间和同机热构建上限。不得作为交付回执。
- 用隔离样本复现正常和失败路径，核原始运行及预览，独立复核后再送批。候选变化按影响重验。对照不可比、证据不全、资源争用或影响在途开发时停该项。保留现有完整检查与保护，不引入新常驻任务。

## 复核依据

- [首批工具检查](https://github.com/KPGH-FJ/farfold/actions/runs/52060782130)只覆盖首批变更。隔离工程故意引入测试失败，改前改后均未签发成功回执。修复后两次运行的九步全过且回执相同。用 `corepack pnpm test scripts/delivery-prerequisites.test.mjs scripts/delivery-scope.test.mjs scripts/delivery-timing.test.mjs scripts/windows-ci-comparison.test.mjs` 复查负例。
- 同步回放的 185 次中，135 次涉及上游产品或工程输入，37 次有额外处理，7 次涉及交付规则，其余 6 次只提示核协调需要。不把任何一类直接算作节省。887 次交付运行中 864 次可计量，23 次保留未知。双平台 68 次可比成功的总等待中位、P90 分别为 3546、7024 秒，末轮中位为 3365 秒。样本按截至 2026-12-27 03:26 UTC 的前 30 天取。
- [初次 Windows 对照](https://github.com/KPGH-FJ/farfold/actions/runs/52058950149)的非维护组命令成功但结果核对失败，整组不采信。[隔离终端](../../src-tauri/src/platform_tests/windows_conpty.rs)会打印单项子进程摘要。独立 Rust 样本已复现重复计数。只对完整匹配、同时在父套件明确忽略的子进程单独计入摘要，不充当父用例。
- Vitest 沿用图标的依赖预构建方式处理两项 Markdown 依赖，保留隔离、真实渲染与超时。本机三个进程，前端测试冷启动按原、新、新、原执行，分别为 82.159、79.311、81.476、81.828 秒。每轮 825 文件、12485 项，名称和状态摘要一致。不外推 GitHub 收益。
- 未分配 Mac 时，追加、改名或跨次沿用作业均不能补足本轮原件。前端构建按时间复用可能漏掉等长类型错误。保留既有构建、交付和审批标准。

交接沿此处核[活动入口](../agent-access.md#当前可做)及 [PR](https://github.com/KPGH-FJ/farfold/pull/252) 最终候选。合入、主线复验与实际节省时间分别核实。
