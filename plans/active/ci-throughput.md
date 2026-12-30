# 持续集成的等待与重复工作

<!-- execution-plan: unnumbered -->

## 当前执行位置

**历史交接，当前不执行。** #252、#253 已合入，未测收益不外推。下文限原版本、原委托和当时权限。恢复依据只查[全局计划](../agent-access.md#当前接续)。

## 原交接记录

首批 [#252](https://github.com/KPGH-FJ/farfold/pull/252) 已合入 `e8a5ebd43`，[主线工程](https://github.com/KPGH-FJ/farfold/actions/runs/52102661748)通过。CI-Reliability 由本批主 Agent 在独立工作树负责实现及证据管理。产品交付优先，保留在途分支、原主责、主线保护、实装验收和独审。只在资源有余量时执行本批对照，不重启其他任务。

1. 核 [Mac 未分配与检出](../../docs/development-delivery.md#工程检查)，区分无运行机、已执行后取消、真实失败和未知。仅在同一轮有完整有效结果时才考虑一次替代。回放历史取消及负例，隔离验证真实调度。无可靠路径时保留失败，避免下一次又空耗 Windows。
2. 在[手动对照](../../.github/workflows/windows-launch-prerequisites.yml)选 `DeliveryComparison`，同版本、同次尝试核完整命令与两组。独立列举所有用例及忽略项，逐项对实际结果，保留编译、四项定向、父进程隔离、并发与超时。缺失、重复、跨次、失败或不一致均阻断。同一实现至少三组新对照，典型提速不低于 20%，同时核两组机器合计增量、排队及完整交付成本。增量超过 20% 或不稳定时先调查。未证明等价与收益时保留单机全套。手动对照不充当交付回执。
3. 按[效能观察](../../docs/maintenance/harness-evaluation.md#交付等待)复核重复执行、主线同步、测试等待及退化。先查原件和既有处置，再以负例及相同条件验证。主线变化按影响复验，保留已核记录和回退方式。候选交不同上下文独审，完成工程和适用验收后再送批。

本批 [#253](https://github.com/KPGH-FJ/farfold/pull/253) 的候选保留正式 Windows 单机全套。双组仍限手动对照。Mac 缺机时只调整双端重跑顺序，任何替代探针、旧作业或不明结果均不能抵验收。按实际预览核工程回执，独立审查及主线结果分开查证。复跑入口为 `corepack pnpm test scripts/windows-ci-comparison.test.mjs scripts/delivery-runner.test.mjs scripts/delivery-attempt.test.mjs scripts/delivery-timing.test.mjs scripts/task-flow.test.mjs`。

## 本批对照

- [第一次 Mac 探针](https://github.com/KPGH-FJ/farfold/actions/runs/52144288359)等 901 秒未获机器，作业接口为 `cancelled`、执行步骤为空、调度器传入 `abandoned`，旧判断漏接。新试验同时核调度状态、机器和步骤、原失败注释及同次身份。只有明确从未执行才允许尝试一次替代，未知或真实失败都不能通过。
- `a0ba45bf8` 的[第一组](https://github.com/KPGH-FJ/farfold/actions/runs/52112769027)和[第二组](https://github.com/KPGH-FJ/farfold/actions/runs/52122261440)各 2993 项通过、76 项忽略，逐项一致。等待分别缩短约 24% 和 28%，但机器合计多 33% 和 25%。[第三组](https://github.com/KPGH-FJ/farfold/actions/runs/52131039486)完整组退出成功，汇总 3069 项却只识别到 3068 行，校验拒绝。整版不采纳。
- Rust 1.96 并发打印的独立样本在十轮中都打断过结果行。改用 [集中输出](https://doc.rust-lang.org/rustc/tests/index.html#--show-output) 后十轮全齐。原运行没有保留缺行的原文，不能断定同因。新对照和双组都只改外层输出时机，核每个程序的结果行、成功名单、清单及忽略项。四项定向和隔离子进程保持原命令。真实子进程夹具重现过捕获后把子成绩误算进父套件，现只剥离可归属到成功父用例的诊断段，缺行、混入外层或子结果失败均拒绝。
- [第二次 Mac 探针](https://github.com/KPGH-FJ/farfold/actions/runs/52147021599)获机成功，读取分配记录失败，事后可读，原因未定。[第三次](https://github.com/KPGH-FJ/farfold/actions/runs/52149306216)在同一次尝试内确认首台未分配，备用成功执行主机探针，核对作业也成功，GitHub 仍将整轮判失败。保留完整重跑，不以备用探针补足交付。只有上轮确认缺机的双端重跑才考虑等 Mac 获机后再启动 Windows，缺少可信信息时仍完整并行。
- [第二版第一组](https://github.com/KPGH-FJ/farfold/actions/runs/52151984676)将格式和全目标 Clippy 移到维护组，两组临时机关闭增量编译。完整组和维护组各自通过，其余组的测试命令失败。未留失败用例原文，不能判断具体原因。维护组生成完整清单用了 93 秒，前两次分别约 28 秒和 24 秒，机器和编译条件均有变化。此版未达标。
- 第三版保留分工，恢复默认增量编译。只在分组的临时机子进程设置 [`CARGO_PROFILE_DEV_DEBUG=limited`](https://doc.rust-lang.org/cargo/reference/profiles.html#debug)，保留行号、调试断言和溢出检查，省去调试文件中的类型与变量信息。完整组、开发和安装构建设置不变。隔离样本核对清单、忽略、断言、溢出、故意的测试及 Clippy 失败。命令失败只报告受限类别，完整且唯一的失败可给出同提交的用例序号。
- 对照取双组最早开工至最晚结束，机器用量按两组分别累加。完整组扣除专用于对照的两次清单和两次热编译，双组计入清单。分别看三轮相对变化中位数、绝对耗时中位数和累计机器用量。完整组和双组都集中输出，不能当成相对旧版逐行输出的精确收益。硬件差异及排队另核，不能当成整轮或每月实省。
- `af11aced1` 三次对照（[一](https://github.com/KPGH-FJ/farfold/actions/runs/52163101002)、[二](https://github.com/KPGH-FJ/farfold/actions/runs/52170620977)、[三](https://github.com/KPGH-FJ/farfold/actions/runs/52181672611)）均为 2993 项通过、76 项忽略，摘要一致。等待缩短中位数 26.7%，机器合计增量中位数 26.6%，三次累计多 25.5%，超过 20% 目标。
- [#200](https://github.com/KPGH-FJ/farfold/pull/200) 合入后在 `b83bbda6a` 重新取三组。[第一组](https://github.com/KPGH-FJ/farfold/actions/runs/52191303217)完整组和非维护组分别报告不同的 Rust 失败编号 2904、2163。仅对应该检出，缺少原断言，原因未定。[第二组](https://github.com/KPGH-FJ/farfold/actions/runs/52199372072)均为 3042 项通过、76 项忽略，完整组约 2265 秒，双组 1663 秒，合计机器时间多 36.6%。[第三组](https://github.com/KPGH-FJ/farfold/actions/runs/52207314851)清单和第二组一致，完整组约 2720 秒，双组 1569 秒，机器时间少 1.6%。保留失败记录，不按成功子集决定切换。上述手动探针与各版对照合计约 17.2 机器小时，含失败，不含未分配、正式交付及上批试验。
- 回放 887 条既有记录，已确认缺机的同轮 Windows 时间在 13 次运行中合计 44712 秒。首轮仍并行，不能将其都算成节省。[连续两轮缺机样本](https://github.com/KPGH-FJ/farfold/actions/runs/52103710908)按原件回放，第二次会阻止 Windows 再次空跑，第三次有分配则放行完整检查。实际排队或查询失败仍可能增加等待，按后续 `scheduling` 和原件核实。
- 工作树测试共用初始模板，每例独立复制。模拟接口逐例准备响应。采用单机候选的交付校验和数据结构，仅对照这两处准备方式。每组本机单进程三轮，两套测试 147 项的名称与状态一致，耗时中位数从 81.76 秒变为 69.83 秒。仅代表这两套测试。
- 回退按实际合入时的主线父核净差异。分批时逆序还原协调和夹具、正式工作流和读取工具、手动对照。首批以 `02cf726bb..b83bbda6a` 核净差异，主线是该同步提交的第二父，按第一父撤销会误撤 #200。独立索引已逐批还原文件树，未在主线回退。
- 回退到旧工作流时，删除 Windows 入口可能被旧规则判为仅工具。保留同一候选的 Windows 全套要求，漏选须按[工程检查](../../docs/development-delivery.md#工程检查)修正规则、补验四项定向和整套。保留原回执与对应的已审读取版本。

## 复核依据

- [首批工具检查](https://github.com/KPGH-FJ/farfold/actions/runs/52060782130)只覆盖首批变更。隔离工程故意引入测试失败，改前改后均未签发成功回执。修复后两次运行的九步全过且回执相同。用 `corepack pnpm test scripts/delivery-prerequisites.test.mjs scripts/delivery-scope.test.mjs scripts/delivery-timing.test.mjs scripts/windows-ci-comparison.test.mjs` 复查负例。
- 同步回放的 185 次中，135 次涉及上游产品或工程输入，37 次有额外处理，7 次涉及交付规则，其余 6 次只提示核协调需要。不把任何一类直接算作节省。887 次交付运行中 864 次可计量，23 次保留未知。双平台 68 次可比成功的总等待中位、P90 分别为 3546、7024 秒，末轮中位为 3365 秒。样本按截至 2026-12-27 03:26 UTC 的前 30 天取。
- [初次 Windows 对照](https://github.com/KPGH-FJ/farfold/actions/runs/52058950149)的非维护组命令成功但结果核对失败，整组不采信。独立 Rust 样本复现了单项子进程重复计数。[第二轮](https://github.com/KPGH-FJ/farfold/actions/runs/52067027865)按原版本分开核对，9 项子进程另计，两边均为 2987 项通过、76 项忽略，摘要一致。首次命令完整组 2990.533 秒，并行较慢组 1791.311 秒，两组累计多 86.643 秒。运行机性能不同，不推算正式交付收益。
- 同步 [#250](https://github.com/KPGH-FJ/farfold/pull/250) 后，[隔离终端](../../src-tauri/src/platform_tests/windows_conpty.rs)已在父测试内核对单项结果。外层不再接受嵌套摘要。根据第二轮两组相差近九分钟，将四项恢复测试移入较快组。核实新分组和新输出后再评估，不继承旧结果。
- Vitest 沿用图标的依赖预构建方式处理两项 Markdown 依赖，保留隔离、真实渲染与超时。本机三个进程，前端测试冷启动按原、新、新、原执行，分别为 82.159、79.311、81.476、81.828 秒。每轮 825 文件、12485 项，名称和状态摘要一致。不外推 GitHub 收益。
- 未分配 Mac 时，追加、改名或跨次沿用作业均不能补足本轮原件。前端构建按时间复用可能漏掉等长类型错误。保留既有构建、交付和审批标准。

交接沿[活动入口](../agent-access.md#当前可做)查本批主责。合入、主线复验与实际节省时间分别核实。
