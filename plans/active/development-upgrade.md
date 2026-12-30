# 研发接手与交付

<!-- execution-plan: unnumbered -->

## 当前执行位置

**历史交接，当前不执行。** 此前交付已收尾，工具效果按实际样本核对。下文限原版本、原委托和当时权限。恢复依据只查[全局计划](../agent-access.md#当前接续)。

## 原交接记录

**[会话协作](../../docs/maintenance/task-context.md#会话协作)。** 接续与交付维护者负责实现、验证和独立环境，基线为 #247 合入后的 `bee18923d`。在合成仓库验证了[跨会话交接、工程等待与候选换版](../../scripts/task-flow.test.mjs)及[依赖、互斥与未知结果保护](../../scripts/task-coordination.test.mjs)。正式采用前复核同一候选的工具检查、独审与产品在途情况。已在做的产品保留原主责和现场。先让新工作使用，旧会话只在安全切换点复核。未获另行委托不启用后台。沿[原评价入口](../../docs/maintenance/harness-evaluation.md#触发与复核)观察误领、误拦、人工接回与重复验收，隔离结果不能证明实际提效。环境保留至获准交付和复验。

2026-12-25 核实[评价改动 #245](https://github.com/KPGH-FJ/farfold/pull/245) 已合入 `25c0559f7`，[首次主线检查](https://github.com/KPGH-FJ/farfold/actions/runs/51739307028/attempts/1)与入口复验通过，勿按旧计划重派。主 Agent 沿[当前可做](../agent-access.md#当前可做)处理两项产品和共用工程阻塞，复用已交付改动的隔离环境，保留原分支与原件。换项先核[主线与候选差异](../../docs/maintenance/task-context.md#跨树入口)、原领取和本轮许可。

- **交付。** 0.1.11 分两项复用。[程序重选](../../docs/status.md#当前结论)在 #232 合入 `ae657a28f` 后双端通过，Windows 首次额外目录操作失败。[网页授权](../../docs/status.md#p25)在 #227 合入 `3ed55d7ad` 对应的两端实装已核，Windows 超时与滚动补读单列。均不能证明新用户独立安装。优先补 #209 同源原轮停止终态，工具取消不能代证。
- **工程接回。** 2026-12-25 主 Agent 已接回 [#209](https://github.com/KPGH-FJ/farfold/pull/209) 和 [#200](https://github.com/KPGH-FJ/farfold/pull/200)。三次检查均在基线核对处停止。预览第一父提交为 `25c0559f7`，事件仍报 `1eafb3fd8`。按[工程诊断](../../docs/development-delivery.md#工程检查)核当前检出与同次工程，不重跑原事件。优先核原轮停止，缺证保留未知，不补发。归档、提醒和撤权沿[原执行位置](windows-desktop.md#当前执行位置)单独接回。
- **工程基线与接手。** 2026-12-25 在 `25c0559f7` 上核实[工程基线修复 #246](https://github.com/KPGH-FJ/farfold/pull/246)的[首次预览工程](https://github.com/KPGH-FJ/farfold/actions/runs/51756302173/attempts/1)通过。同日经负责人批准合入 `25b912653`，[主线检查](https://github.com/KPGH-FJ/farfold/actions/runs/51757960821/attempts/1)及入口复验通过。主 Agent 继续本项调度、资源、接手和评价改动，先核在途和审查。两项产品分别同步该主线，受控对照通过。停止核跨轮标识及重开后续答，提醒核等待期间撤权和迟到回执。按实际基线合入情况分别接回原分支，不以局部结论替代受测预览或双端实装，不重发。原用户资料和请求保护不变。
- **执行与资源。** 先核已有环境和原委托。只读观察与独立前台分开核，旧委托不扩权。主 Agent 在各自交付后按[单项回收](../../docs/development-delivery.md#单项回收)交回，缺归属、未合入或有在用证据的环境保留。沿[原评价入口](../../docs/maintenance/harness-evaluation.md#触发与复核)对照独立进展、误领、工程误拦、重复执行和必要验收。未启用正式后台。
- **收益。** [#227 首次](https://github.com/KPGH-FJ/farfold/actions/runs/51705563813/attempts/1)与[第二次](https://github.com/KPGH-FJ/farfold/actions/runs/51705563813/attempts/2) Mac 步骤 05 第 14 组均失败，Windows 只跑一次。两条原记录均登记处置，未确认同因。[#244 主线工具检查](https://github.com/KPGH-FJ/farfold/actions/runs/51714577870/attempts/1)通过，产品工程按范围跳过。旧格式待核、缺少恢复和复用观察三案各自计时，慢速对照只证明合计会超时。主 Agent 下次适用的远端 Mac 全量检查核三案和原门槛，收益待证。
- **首次复发。** [隔离反例与正常对照](../../scripts/task-signals.test.mjs)中，等待、人工救场和重复验收原先到第二个目标才提示。现首个时间顺序可核的同因事件提示一次，保留双目标复核、高风险保护与未决项。拦下的重试[另记](../../scripts/task-host.test.mjs)。主责在生效后首次相关换项或交回时沿[原入口](../../docs/maintenance/harness-evaluation.md#触发与复核)核原件、发现时点、漏报误报、额外操作与是否重派。无自然样本，收益待证。

[#240 至 #243](../../docs/status.md#当前结论)的双进程竞争、暂停优化和[指定观察补验](../../docs/development-delivery.md#可选本地交付资料校验)已复核。[受托运行](../../docs/maintenance/task-host.md)只在独立库演练。双唤醒和程序选择说明的换人仿真不证明正式托管。自然重启、桌面交回和跨会话实际恢复各按原条件核实。正式启用须另获委托。

发现误派、漏验、越权或退化，先停受影响动作，保全原件和独立成果。核清在途与游标归属后按依赖逆序撤回对应改动，不重置共用状态，不让旧版写新游标。正式运行按手册核停用与单方接回。
