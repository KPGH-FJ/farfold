# Farfold 当前工作计划

## 当前接续

自主开发进行中。优先处理 #207 的交付阻断，先核 OpenCode、Pi 和共用体验。#200 并行收尾，Mac 受阻项单独挂起。沿用账号、真实请求、数据保护、独审与交付限制。就绪情况只作阶段汇报，暂缓邀请时继续修复可控缺口。每项完成或遇阻后，直接执行下一项有依据的工作。仅当负责人要求暂停、本轮产品范围已达标且交付完成，或范围内余项均确实受阻且没有可独立推进的动作时结束。不得自行邀请或发包。

2026-12-18 主 Agent 从已含 [#202](../docs/status.md#arch-34) 的主线 `c8460c544` 接续，负责本批工作树、共用代码及入口整合。[#207](https://github.com/KPGH-FJ/farfold/pull/207) 是未合入候选。复用已核的[首发与切换](active/draft-switch.md#当前执行位置)、[草稿恢复](active/P01.md#当前执行位置)及[成果预览](../docs/specs/request-control.md#ac-material-04)分项，定位工程失败时保留各次结果。新任务从最新主线独立开展，先核与在途候选的依赖。先保护数据、权限与任务归属，再处理流程阻断和可复现的额外操作。对照[原要求及现行适用性](../docs/agent-access-requirements.md)，按[用户场景](../docs/specs/infra-journeys.md)留修前反例、同条件复测与相邻回归。NEW-24 受限发送仍暂停，未知结果不重发。

[#200](active/windows-desktop.md#当前执行位置) 的独立 Mac 用户归档恢复及系统未抑制时提醒的展示、声音和点击待环境恢复。原工作树与证据由原管理方保管。按该分支的实际预览复核，整合时保留这里的安排与最新结论。基线变化后按影响补验跨对话审批、提醒定位与冷开。各候选按受影响平台核实安装与真实操作，缺证保留草稿。独审、送批及有效批准与合入授权按[研发交付](../docs/development-delivery.md#独立复核和合入)执行，合入后复验主线。

## 内测准备判断

负责人已选 [#207](https://github.com/KPGH-FJ/farfold/pull/207)、[#208](https://github.com/KPGH-FJ/farfold/pull/208)、[#210](https://github.com/KPGH-FJ/farfold/pull/210)、[#211](https://github.com/KPGH-FJ/farfold/pull/211)、[#212](https://github.com/KPGH-FJ/farfold/pull/212)、[#213](https://github.com/KPGH-FJ/farfold/pull/213)、[#214](https://github.com/KPGH-FJ/farfold/pull/214)、[#216](https://github.com/KPGH-FJ/farfold/pull/216)、[#217](https://github.com/KPGH-FJ/farfold/pull/217)、[#218](https://github.com/KPGH-FJ/farfold/pull/218) 组成 [#215 验收候选](https://github.com/KPGH-FJ/farfold/pull/215)。Mac 和 Windows 分别验，先核 OpenCode，Pi 作对照。#200、#209 分开交付。主 Agent 负责本组合的工作树与证据。各原草稿、旧版回执及本组合的适用范围分别核对。稳定后按[内测条件](../PRODUCT.md#当前内测交付条件)核独立安装、双任务、审批、精确停止、成果修改和隔天续做。分平台交回通过项、阻断、恢复条件和未测项。缺少独立用户时保留缺口。

Windows 前版 `0183f1e0f` 的[分项观察](../docs/status.md#内测判断)仅供定位。先核三项修复和十项组合各自同一次双端运行、独立复核与正常保存退出。按负责人单次范围核安装，未确认时保留原版。由负责人在 Pi 自行配置服务。隔天续做沿用更新后版本、原对话和原设置，同日重开另记。
