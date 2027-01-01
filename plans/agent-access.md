# Farfold 当前工作计划

## 当前接续

**已恢复 G1–G4 产品研发。[实测](../docs/evidence/2026-12-31-alpha/README.md)与[首版收尾](active/alpha-integration.md#首版收尾清单)。** 按[状态](../docs/status.md#当前结论)、[原要求](../docs/agent-access-requirements.md)、[权限](../AGENTS.md#当前有效的授权与限制)和[首版阻断条件](../docs/development-delivery.md#首版阻断条件)执行。正式安装、真实调用、账号费用、暂停项、公开送审、合入、发包与邀请另核授权。

## 当前可做

- **NEW-30 NEW-31** · 首发 Mac 6/7、Windows 0/7。主责核执行，工作台核交互。[分工与验证](active/alpha-integration.md#当前执行位置)
- **NEW-32** · 已接回算力实现，缺两份可核费用来源。[手选分发](active/alpha-integration.md#交付依赖)
- **NEW-33** · 已接回本地路由与共用执行，实发待验。[组合判断](../docs/specs/compute-routing.md#ac-route-06)

## 开发与补验顺序

1. 从已核主线按[原任务](../docs/maintenance/spec-and-execution.md#从目标到单项交付)查重。主 Agent 先核 G1/G2 的[逐家缺口](../docs/status.md#接入路径)、安全反例和外部条件。按[操作与样本](../AGENTS.md#真实-agent-与指定例外)汇总仍需的授权，共用根因优先，缺条件只挂起受影响路径。
2. 按[分工](active/alpha-integration.md#四个角色)并行做 G3 资源、G4 离线决策和工作台。先通手选分发，自动实发依赖有效组合。按[集成顺序](active/alpha-integration.md#交付依赖)稳定共用执行后集中补验。
3. 核[接入与续做](active/alpha-integration.md#接入与续做)，[按变化复用](../docs/development-delivery.md#变更影响与证据复用)原证。每端须 G1 指定 7/7 且 G2–G4 齐备。提交判断即停，不自动发包或接下一轮。

## 已结历史

- **ARCH-28 ARCH-29 ARCH-30** · [停止回放 #209](https://github.com/KPGH-FJ/farfold/pull/209) 已合入。主 Agent 保管原件，Mac 停止终态和续答限原样本，工具取消不能代证，缺证不补发。
- **P49 H18 P47 P48 H13 H14 H15 P45 P46** · [归档与提醒 #200](https://github.com/KPGH-FJ/farfold/pull/200) 已合入。核[原范围](active/windows-desktop.md#当前执行位置)，主 Agent 保管原件，保护草稿安全及登录环境。
- **ARCH-21** · 历史返工与操作回访按原登记保护，不另约。
- **无编号** · [CI](active/ci-throughput.md#当前执行位置) [#253](https://github.com/KPGH-FJ/farfold/pull/253) 已合入。
- **无编号** · [基线复验](active/development-upgrade.md#当前执行位置) [#246](https://github.com/KPGH-FJ/farfold/pull/246) 已合入。
- **无编号** · [评价复验](active/development-upgrade.md#当前执行位置) [#245](https://github.com/KPGH-FJ/farfold/pull/245) 不重派。
- **P25 P26 P27** · [网页授权 #227](https://github.com/KPGH-FJ/farfold/pull/227) 主 Agent 在两端 0.1.11 核了单次截图与撤回。见[实测范围](../docs/status.md#p25)。
- **ARCH-06 P01** · 程序选择 [#232](https://github.com/KPGH-FJ/farfold/pull/232) 在 0.1.11 已交付两端。独立安装未验，新反例按影响复核。
- **P01 ARCH-27** · [#215](https://github.com/KPGH-FJ/farfold/pull/215) 与 [#237](https://github.com/KPGH-FJ/farfold/pull/237) 已交付。核[原稿](active/P01.md#当前执行位置)、[首发](active/draft-switch.md#当前执行位置)、[旧观察](../docs/status.md#p01)和[历史边界](#到期接回与边界)。单项重试隔离样本语义未变，旧版实装差异仍未归因。

## 到期接回与边界

1. **Windows 原任务。** 十项版隔天续问和十九项修订版 `1d0e976ec` 的两案跨日观察均已交回。原提醒已撤下，不重做。旧版同名附件失败与两条未知结果仍按[当时记录](../docs/status.md#当前结论)判断，另留停止终态等缺口。十项版回访保留原登记，未恢复前不接回。
2. **已交付的首批范围。** [#215](https://github.com/KPGH-FJ/farfold/pull/215) 的十项为 #207、#208、#210–#214、#216–#218，再加 #219–#226 和 #230 共十九项。#210 与 #230 同验，#225 继承 #221，#223 继承 #222。保留 #207 的投递判据。#224 的保存与附件归属已覆盖。#229 的 `93f0a013c` 曾共同验收，直接剥离会失去同名辨认及重选保护。0.1.9 保留该保护。后续 [#229](https://github.com/KPGH-FJ/farfold/pull/229) 的增量已随 [#237](https://github.com/KPGH-FJ/farfold/pull/237) 合入，见[附件验收](../docs/status.md#p01)。冻结版、旧失败和原件保持可追溯。
3. **历史安装。** 0.1.10 的两端更新额度已用尽。旧同名附件和跨日结果沿用[原件](../docs/development-delivery.md#正式应用回执)。新版本按当前授权核更新次数、空闲、数据保留和恢复条件，结果不明即停。未知状态只在隔离样本中构造。
4. 保护未知请求及原件，NEW-24 按本轮许可执行。不得自行安装、发包、邀请、启用后台或合入。
