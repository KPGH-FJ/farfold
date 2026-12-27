# Farfold 当前工作计划

## 当前接续

按用户原话核[原要求](../docs/agent-access-requirements.md)、[现行结论](../docs/status.md#当前结论)和[在途入口](#当前可做)。先核[授权与限制](../AGENTS.md#当前有效的授权与限制)，原任务有主责就先查已做部分。接续与验收修正沿[本轮执行位置](active/development-upgrade.md#当前执行位置)另树验证，不阻塞产品。

## 当前可做

- **ARCH-28 ARCH-29 ARCH-30** · [停止回放 #209](https://github.com/KPGH-FJ/farfold/pull/209) 主 Agent 接回。Mac 独立新样本已核停止终态、同文次轮答复、重开和续答。原未知样本保留，缺证不补发。工具取消不能代证。`614381d15` 已核历史停止详情。核新对话服务匹配、程序切换和查询不全的安装范围。
- **P49 H18 P47 P48 H13 H14 H15 P45 P46** · [归档与提醒 #200](https://github.com/KPGH-FJ/farfold/pull/200) 主 Agent 接回，原管理方保留原件。沿[执行位置](active/windows-desktop.md#当前执行位置)核正常登录、归档恢复、提醒与撤权。先核现有环境和草稿安全。
- **ARCH-21** · 原会话仅沿十项版的原登记复核七天内返工和额外操作。到期先查已处置情况，不另约。
- [到期接回与边界](#到期接回与边界)适用于全部工作。按[跨树入口](../docs/maintenance/task-context.md)核原始委托和剩余额度。信息不足先只读查证，关联不授予执行权。

## 已结历史

- **无编号** · [研发接手与交付](active/development-upgrade.md#当前执行位置) [#246](https://github.com/KPGH-FJ/farfold/pull/246) 工程基线修复于 2026-12-25 合入 `25b912653` 并复验。沿产品任务核实际效果。
- **无编号** · [研发接手与交付](active/development-upgrade.md#当前执行位置) [#245](https://github.com/KPGH-FJ/farfold/pull/245) 评价改动于 2026-12-25 合入 `25c0559f7` 并复验。保留原记录，不重派。

- **P25 P26 P27** · [网页授权 #227](https://github.com/KPGH-FJ/farfold/pull/227) 已合入，主 Agent 已在两端 0.1.11 核实同址换页、单次截图、取消和撤回。见[实测范围](../docs/status.md#p25)。新反例按页面和接入方式补核，不重发原任务。
- **ARCH-06 P01** · 程序选择 [#232](https://github.com/KPGH-FJ/farfold/pull/232) 在 0.1.11 已交付两端并通过主线复验。主 Agent 保管原稿、冷开和同会话修改的分端证据。独立用户首次安装未验。新反例按行为复现，不重派原范围。
- **P01 ARCH-27** · [#215](https://github.com/KPGH-FJ/farfold/pull/215) 已随 0.1.9 交付[十九项整合](#到期接回与边界)，其中包括同名辨认和重选保护。[#229](https://github.com/KPGH-FJ/farfold/pull/229) 剩余增量已随 [#237](https://github.com/KPGH-FJ/farfold/pull/237) 交付。核[原稿证据](../docs/status.md#p01)，不重约旧跨日。

Windows 单项重试的隔离排查已完成。合成样本的正文、附件来源和顺序、待发状态未变。存储字段顺序或默认值可能改变字节摘要。旧版实装缺少对应原件，差异仍未归因。

Mac 与 Windows 已原位更新到 0.1.10，附件恢复和[主线工程](https://github.com/KPGH-FJ/farfold/actions/runs/51478126076/attempts/2)已验。独立只读比对和构建查重 [#238](https://github.com/KPGH-FJ/farfold/pull/238)、接手和诊断 [#239](https://github.com/KPGH-FJ/farfold/pull/239) 已合入并复验。原件按[草稿](active/P01.md#当前执行位置)、[首发](active/draft-switch.md#当前执行位置)和[适用性](../docs/agent-access-requirements.md)核对。

## 到期接回与边界

1. **Windows 原任务。** 十项版隔天续问和十九项修订版 `1d0e976ec` 的两案跨日观察均已交回。原提醒已撤下，不重做。旧版同名附件失败与两条未知结果仍按[当时记录](../docs/status.md#当前结论)判断，另留停止终态等缺口。十项版只沿原登记回访。
2. **已交付的首批范围。** [#215](https://github.com/KPGH-FJ/farfold/pull/215) 的十项为 #207、#208、#210–#214、#216–#218，再加 #219–#226 和 #230 共十九项。#210 与 #230 同验，#225 继承 #221，#223 继承 #222。保留 #207 的投递判据。#224 的保存与附件归属已覆盖。#229 的 `93f0a013c` 曾共同验收，直接剥离会失去同名辨认及重选保护。0.1.9 保留该保护。后续 [#229](https://github.com/KPGH-FJ/farfold/pull/229) 的增量已随 [#237](https://github.com/KPGH-FJ/farfold/pull/237) 合入，见[附件验收](../docs/status.md#p01)。冻结版、旧失败和原件保持可追溯。
3. **历史安装。** 0.1.10 的两端更新额度已用尽。旧同名附件和跨日结果沿用[原件](../docs/development-delivery.md#正式应用回执)。新版本按当前授权核更新次数、空闲、数据保留和恢复条件，结果不明即停。未知状态只在隔离样本中构造。
4. 继续保护未知请求和原件，NEW-24 受限发送保持暂停。不自行安装、发包、邀请、启用后台或合入。
