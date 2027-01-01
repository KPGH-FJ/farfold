# Farfold 当前状态

## 当前结论

**邀请内测 G1–G4 已进入[候选收尾](../plans/active/alpha-integration.md#首版收尾清单)，两个平台均未放行。** 2027-01-01 同步 [#259](https://github.com/KPGH-FJ/farfold/pull/259) 的首发名单，沿用 [#255](https://github.com/KPGH-FJ/farfold/pull/255) `d73548302`，按[现行验收](development-delivery.md#首版阻断条件)和[活动计划](../plans/agent-access.md#当前接续)分工。沿用 [#254](https://github.com/KPGH-FJ/farfold/pull/254) 的[接口](architecture.md#任务与执行接口)及[集成顺序](../plans/active/alpha-integration.md#当前执行位置)。[原型](specs/infra-journeys.md#ac-workbench-01)仅为模拟。[指定七家实证](evidence/2026-12-31-alpha/README.md#首发七家实证)的既有手选工作为 Mac 7/7、Windows 1/7。[双端正式应用](evidence/2026-12-31-alpha/README.md#双端正式应用实测)仍缺完整接入和外部历史等证据。旧停止反例按原版本和接法保留。安装、真实请求及[历史限制](../AGENTS.md#当前有效的授权与限制)逐项核准。

- [#209](https://github.com/KPGH-FJ/farfold/pull/209) `df8ffb0b0` 和 [#200](https://github.com/KPGH-FJ/farfold/pull/200) `02cf726bb` 均已合入。Mac 停止、恢复和服务选择与 Windows 目录、归档、提醒、服务列表等只覆盖各自样本。展示了服务不代表切换后续答生效，旧未知请求不补发。原任务和安装额度不重开。
- [#250](https://github.com/KPGH-FJ/farfold/pull/250) `ae13dea6c`、[#251](https://github.com/KPGH-FJ/farfold/pull/251) `05f9958cb`、[#252](https://github.com/KPGH-FJ/farfold/pull/252) `e8a5ebd43`、[#253](https://github.com/KPGH-FJ/farfold/pull/253) `7fa66bcca` 已合入。沿用程序版本检查和现有 CI，工程通过和产品实测分别记录。

<!-- task-current: NEW-30 -->

### NEW-30

G1 逐平台核[首发 7 家](../PRODUCT.md#g1-首发名单)，包括 Claude Code、Codex、GitHub Copilot CLI、OpenCode、Cursor CLI、MiniMax Code 和 Goose。每端要求 7/7。[已实测候选](evidence/2026-12-31-alpha/README.md#首发七家实证) `2689e1860` 累计复核的手选工作分项为 Mac 7/7，Windows 1/7。Mac 的 Claude Code、Goose 和 OpenCode 有复核沿用，MiniMax Code 限[工具关闭的文字接法](evidence/2026-12-31-alpha/README.md#minimax-的文字接法)，GitHub Copilot CLI 限官方 SDK 文字接法。Codex 已核官方工作对话首答、停止与冷续。Cursor CLI 被拒绝的命令已在新版重开同一记录复核，结果未知，无重放和写入。[程序选择、历史预览及两款新程序](evidence/2026-12-31-alpha/README.md#接入与历史的受控补验)已有受控证据。两端均已更新启动。Mac 四家新程序已完成真实工作，Windows OpenCode 已交付网页并冷续，另五家完成程序准备。Windows Copilot 内置登录受阻，两端 Goose 新程序未就绪，适用的外部历史首次带入和续答仍待核。[原 21 家观察](evidence/2026-12-31-alpha/README.md)含失败和未知，Qoder 不计入首发。[逐家入口](#接入路径)关联旧样本及缺口。先核平台、接法和[累计变化](development-delivery.md#变更影响与证据复用)，再分开报[真实原证、可沿用、需实测与完整通过](development-delivery.md#邀请内测的交付判断)。优先核旧停止反例。Gemini 与 Antigravity 登录授权暂缓，Codex 仅恢复 [NEW-24 已批范围](#arch-08)，Claude 需分清服务来源。[Codex 官方工作对话接法](architecture.md#接入认证和服务配置)已有 Mac 接法与 Windows x64 只读实现，后者仍缺实机验证。缺授权不试发，历史后置不豁免首发名单内的任何一家。
<!-- /task-current -->

<!-- task-current: NEW-31 -->

### NEW-31

G2 [十个场景](#共用基础设施)有分项证据（含原正式首发、同家双工作和单侧停止），[Mac 旧版双任务](evidence/2026-11-15-cycle8-observation/README.md)有 OpenCode 与 Goose 的实际命令重叠。Mac 跨候选已有同家双任务、单侧前台停止、等待撤回、跨家重叠、网页操作与原对话冷续的证据。空闲后已有部分准备连接释放。跨家满额后带附件等待稿已撤回，正文与附件保留，未派发。两端独立首次安装仍未证。Windows 已核同家任务重叠、单侧停止和排队撤回，另一侧后来结果未知。跨家并行、审批及双成果待核。先沿原要求核差异和反例，再列未覆盖观察。[两端首次使用说明](../INTERNAL-USE.md#邀请内测首次使用)需随包核实，旧开发者实装不能替独立安装。[同目标独立草稿](../src/runtime/sessions.draft-intent.test.ts)和[单次交接](../src/runtime/task_intent.test.ts)已在本地受控环境覆盖。Mac 正式版同目标两份草稿在重启后可分别恢复，附件保留。
<!-- /task-current -->

<!-- task-current: NEW-32 -->

### NEW-32

G3 [资源、聚合和分发](specs/compute-resources.md)已在本地接回[兼容路径](../src-tauri/src/compute/paths.rs)、[权限与额度](../src-tauri/src/compute/resources/tests.rs)以及[原服务绑定](../src-tauri/src/acp_client/compute_dispatch/tests.rs)。[OpenCode 与 Goose 的三组合成进程](../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer/distribution.rs)已核复用、撤权与原对话续做。[全局费用与材料限制](../src-tauri/src/compute/resources/tests.rs)与文件夹、服务和本次要求共同生效。本地核提交前撤回、[两个执行者共用同一来源](../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer/distribution/team.rs)。[普通 Codex 指定 API](specs/compute-resources.md#ac-compute-04)已拦住长期密钥交付，不影响官方工作对话。首个 Mac 候选已有两家共用同一配置完成实答，缺实际付款项目、第二份独立权益与三组真实交付。历史 [OpenCode 使用 MiMo、Goose 使用 OpenRouter](evidence/2026-11-17-cycle12-stop-delivery-approval/README.md)及 [Goose 使用 MiMo](evidence/2026-11-22-cycle12-sdk-and-goose-isolation/README.md)可供查证。后者在原登记 1.59.1 可首答和冷续答，未独立核实外部账单。相同服务名不能证明同一份权益、配置一次、授权复用或费用归属。本候选未核实两个可用付款来源，两端均为 0/3。先核[三组配置身份](development-delivery.md#合并取证)，不限定厂家。
<!-- /task-current -->

<!-- task-current: NEW-33 -->

### NEW-33

G4 [智能路由规格](specs/compute-routing.md)已完成首批固定输入的本地纯决策对照和自动新稿受控交接。原生提交与执行反馈已受控联验，核零、一、多项、等待中换权和未知时不重发。已区分[组合默认与等效来源顺序](../src-tauri/src/acp_client/compute_dispatch/preparation/tests.rs)，旧来源顺序不决定跨组合选择。[来源顺序的受控对照](../src-tauri/src/acp_client/compute_dispatch/preparation/tests/origins.rs)限 Apple 芯片 Mac 上同一托管 Copilot SDK 的 Responses 纯文字路径，分别核 OpenRouter 付款项目和交付条件。尚无两个真实项目的等效交付证据。实际自动路径只纳入在原工作位置有文字回答依据的接法。缺能力或费用依据仍须停发。真实交付依赖 G3 的有效组合与实测授权。手选实答不能代证自动派发。手选稿里“请用 Bash 工具”曾触发本机拦截，保留[工具、执行者和费用条件对照](../src-tauri/src/compute/routing/tests/limit_tokens.rs)，原安装版未发。
<!-- /task-current -->

## 之前的版本与实测

下文的在途、接续和许可按当时日期理解，不能启动工作。2026-12-23 [#236](https://github.com/KPGH-FJ/farfold/pull/236) 已合入主线 `0cc45fd82`，[主线检查](https://github.com/KPGH-FJ/farfold/actions/runs/51103956563)通过。2026-12-22 已核 [#233](https://github.com/KPGH-FJ/farfold/pull/233) 合入主线 `3988fdbde`，[主线检查](https://github.com/KPGH-FJ/farfold/actions/runs/50955635749)通过。此前主线 `fcfb229ca` 已合入 [#231](https://github.com/KPGH-FJ/farfold/pull/231)，[主线工具检查](https://github.com/KPGH-FJ/farfold/actions/runs/50743448131)的三项命令与受测提交已核。此前合入 [#202](#arch-34) 和 [#228](https://github.com/KPGH-FJ/farfold/pull/228)。下列版本分开判断。旧失败和旧草稿的状态只描述当时输入。当前候选以实际 PR、合并预览和[对应证据](evidence/README.md#本轮分候选实测)为准。

- **0.1.11 网页授权。** [#227](https://github.com/KPGH-FJ/farfold/pull/227) 已合入 `3ed55d7ad`。Mac 与 Windows 正式应用均已原位更新，版本号未变。两端程序与[受审预览](https://github.com/KPGH-FJ/farfold/actions/runs/51679654709/attempts/1)和合入提交对应同一源码树。见[网页实测与限制](#p25)。[主线首轮](https://github.com/KPGH-FJ/farfold/actions/runs/51705563813/attempts/1) Windows 通过，Mac 步骤 05 报第 14 组 [交付证据测试](../scripts/delivery-evidence.test.mjs)失败，具体用例与原因未知。[Mac 单独复验](https://github.com/KPGH-FJ/farfold/actions/runs/51705563813/attempts/2)沿原提交保留。
- **程序版本来源。** 安装记录、最近的检查和当前连接报告的版本可能不同。原详情页在断开后仍可能把安装记录标为接入版本，多条连接并存时还可能随返回顺序变化。[显示回归](../src/components/AgentDetails.test.tsx)区分所选程序的记录、同路径检测结果与一致的连接报告。[安装详情](../src/components/ProgramManager.selection.test.tsx)区分本机清单与官方程序检查。同路径检测可能更新清单，不据此认定安装时的版本。切换程序后不沿用旧检查结论或报错，迟到结果和切回原程序分别测试。原程序的检查提示留在原页面。更换确认框不沿用旧错误，提交时无法确认安装参数会说明原因并保留输入。仅核受控界面，未验安装版。
- **0.1.11 程序选择。** [#232](https://github.com/KPGH-FJ/farfold/pull/232) 按[接入回归](specs/conversation-continuity.md#ac-access-01)核接入组件、实际程序和原稿。整合 0.1.10 后，[受控回归](../src/components/ProgramManager.selection.test.tsx)验证目录变化后变回、取消再选同一项时旧确认仍无效，新确认只应用一次。[卸载回归](../src/components/AgentPrerequisites.install.test.tsx)核已选和未选两种状态。确认新装程序已从清单移除后撤下旧提示，可再次安装。取消、失败、移除另一份同版本程序或清单读取失败均不视为已移除。选择和安装接口使用替身。随后 `551b09799` 合入 `ae657a28f`。[预览检查](https://github.com/KPGH-FJ/farfold/actions/runs/51532563063/attempts/1)与[主线检查](https://github.com/KPGH-FJ/farfold/actions/runs/51564558111/attempts/1)均双端通过。Mac 与 Windows 已原位更新至 0.1.11。开发者用带附件原稿核了取消、确认、刷新、冷开与同会话修改操作说明。Mac 更换版本，Windows 重选原程序。Windows 首次写作尝试了未要求的目录操作，未成功。真实首答和成果已核，不能据此证明所有限制均得到遵守。独立用户首次安装未验。
- **工具主线。** [#240](https://github.com/KPGH-FJ/farfold/pull/240) 已合入 `fa485299b`。[主线首轮](https://github.com/KPGH-FJ/farfold/actions/runs/51607635728/attempts/1)和[第二轮](https://github.com/KPGH-FJ/farfold/actions/runs/51607635728/attempts/2)均出现 PUB02 超时。[#241](https://github.com/KPGH-FJ/farfold/pull/241) 已合入 `5d25460c3`，修正计时边界，[主线复验](https://github.com/KPGH-FJ/farfold/actions/runs/51611256531/attempts/1)通过。原运行变慢原因未定。正式后台未启用。此前 [#238 主线检查](https://github.com/KPGH-FJ/farfold/actions/runs/51498561489/attempts/2)和 [#239 主线检查](https://github.com/KPGH-FJ/farfold/actions/runs/51506692997/attempts/1)通过。已从干净主线复核接手入口，未改变两端产品。
- **接续与补验。** [#242](https://github.com/KPGH-FJ/farfold/pull/242) 已合入 `95b8592fb`，[主线工程](https://github.com/KPGH-FJ/farfold/actions/runs/51624276952/attempts/1)通过。已复核跨进程唯一领取、暂停优化时独立开发可继续，以及指定恢复观察缺失会被拦截。未启用正式后台。[网页授权工程](https://github.com/KPGH-FJ/farfold/actions/runs/51625561183/attempts/1)的 Mac 步骤 05 缺失败用例，该次原因仍未知。[#243](https://github.com/KPGH-FJ/farfold/pull/243) 已补全量测试诊断，[主线工程](https://github.com/KPGH-FJ/farfold/actions/runs/51678560306/attempts/1)通过。
- **0.1.10 双端实装。** [#237](https://github.com/KPGH-FJ/farfold/pull/237) 的 `cd680b556` 已合入 `1311243ee`。预览、主线与安装包源码树一致。见[实装范围与未归因差异](#p01)。[首次主线工程](https://github.com/KPGH-FJ/farfold/actions/runs/51478126076/attempts/1) Mac 未获运行机，Windows 通过。保全原件后，[同一主线第二次](https://github.com/KPGH-FJ/farfold/actions/runs/51478126076/attempts/2)双端通过。
- **首批 0.1.9。** [#215](https://github.com/KPGH-FJ/farfold/pull/215) 的 `ae36b277d` 已合入 `dae23771d`，与预览 `a7ce0f56a` 同树。[预览首次](https://github.com/KPGH-FJ/farfold/actions/runs/51255870723/attempts/1) Windows 全量测试失败，原因未明。[同预览第二次](https://github.com/KPGH-FJ/farfold/actions/runs/51255870723/attempts/2)双端通过。[合入后第二次检查](https://github.com/KPGH-FJ/farfold/actions/runs/51281286495/attempts/2)双端通过。隔离样本中模拟上一条结果未知，改期、移除和重选同名邀请函后旧保存晚到，重开仍可编辑，未补发。原本独立的两份相同草稿默认分留，明确选择后才合并。
- **两端 0.1.9 实装。** Mac 原位更新后可刷新程序，选择其他版本再取消，冷开保持原程序、保留稿与未知结果，未确认切换。按原设置有已结束对话转入归档。[Windows 安装生命周期](https://github.com/KPGH-FJ/farfold/actions/runs/51271350955)只核安装。原机另核原稿、两份保留稿的同名附件及不同位置，均保持待核对。换稿后草稿存储摘要有变化，未逐字段归因。再退出冷开，草稿与对话索引摘要稳定。未重新授权读取附件，未实发。后续候选另验。
- **Windows 十九项实装。** [原任务](https://github.com/KPGH-FJ/farfold/pull/215)的 `cee677c7f` 已按[本次打包](https://github.com/KPGH-FJ/farfold/actions/runs/50729832527)更新一次，公开包已移除。普通用户首日一个正式安装案例的完成和校验均通过。原稿可见，两份保留稿分别列出一个附件，未逐份打开。原网页十一点可展开，邀请函十五点可读。前后程序、安装包和进程一致。未重发，未证明整轮停止或十九项全过。
- **十九项版次日复核。** 正常保存退出后重开，原稿、两份保留稿、项目网页操作与重读、邀请函等六项达到预期。核对同名附件时无法辨认各自位置，一项失败，正式复核案例未通过。原始记录保留，两处临时安装包均已移除。
- **Pi 在十九项版的观察。** 接入组件 0.0.36 与程序 1.10.0 已安装，选择后程序检查通过。安装成功仍需另找版本，确认时误把接入组件当作当前程序。负责人已配置服务。手动选回小米 MiMo v2.6 Flash 并关闭思考后，首次请求结果未知，未见网页，未重发。此观察与正式安装案例分开。
- **Windows 十项历史版本。** [#215](https://github.com/KPGH-FJ/farfold/pull/215) 十项组合 `f043b1115`，0.1.7。[同次双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/50572650848)与[安装及卸载保留数据检查](https://github.com/KPGH-FJ/farfold/actions/runs/50582958492)通过。普通用户安装后实测 OpenCode 生成网页和邀请函，网页改到 11 点后可展开。两项追加工作重叠，只停一项后另一项完成。另有等待稿取消和保存退出观察。Pi 在连接检查时退出。实装原件不足以签封正式案例，Pi 同模型对照及独立用户操作待验。
- **Windows 十项版隔天续验。** 普通用户在次日重开后，原稿可见，两份保留稿分别列出自己的工作位置和一个附件。未逐份恢复附件。原网页显示修订后的 11 点，展开可见原地点和说明。另一项的邀请函和已完成答复均可读。沿用原 OpenCode、小米 MiMo v2.6 Flash 和原设置，续问未提供答案，正确返回首轮约定的标记。正常保存退出后三份样本摘要未变。原有结果未知项未重发。
- **停止提示仍有缺口。** 十项版在停止当时显示已停止，跨日重开原轮次只见提问工具未成功。工具取消不能证明整轮终态。未核到该轮的原始停止回执，不能判断由上游还是应用造成。沿用[原判据](specs/infra-journeys.md#ac-infra-08)。
- **Windows 十九项修订版。** [#215](https://github.com/KPGH-FJ/farfold/pull/215) `1d0e976ec` 更新 [#220](https://github.com/KPGH-FJ/farfold/pull/220) 目录与 [#224](https://github.com/KPGH-FJ/farfold/pull/224) 跟进稿保护，带 [#229](https://github.com/KPGH-FJ/farfold/pull/229) `93f0a013c` 同验。[原包](https://github.com/KPGH-FJ/farfold/actions/runs/50982471250)次日正常退出重开，12 月 23 日原操作者核 Pi 4 项、OpenCode 7 项，两案通过。原稿、两份保留稿及顺序、同名附件各自的位置、原对话、网页和邀请函按原样本恢复，两条未知请求未重发。未验附件重新授权、未知终态、完整旅程及后续改动。旧版失辨仍记失败。
- **十九项原工程基线。** 已按[19 项范围](../plans/agent-access.md#到期接回与边界)整合到 #215。主线更新后原预览只覆盖当时组合，当前预览另核。项目网页、Pi 启动、未发稿保护和重复读取等有各自工程证据。在原 18 项隔离副本中模拟 Windows 与 Mac 审批按键，按住主键切换输入框再按回车及重复键，四组均使后一份草稿误入待发。仅叠加 [#230](https://github.com/KPGH-FJ/farfold/pull/230) 的输入框改动后四组均未误入队，组合含 #210 与 #230。[同次工程](https://github.com/KPGH-FJ/farfold/actions/runs/50650770892)第 1 次已核基线 `1eafb3fd8`、候选 `cee677c7f`、预览 `0d00867e7` 及两份原件，Mac 8 条、Windows 9 条命令通过，含 4 项 Windows 指定用例。19 个来源按各自受测基线核对。正式操作、独立用户验收、批准和合入分别判断。不得把原版 Pi 的失败算在新组合，也不得把单支成功算作新版可用。
- **分支证据。** #229 的 `8627ac7e4` 在自建计分表仿真中重选同一文件，保存重开只保留新选的一份，旧版 `4a71dede0` 撤销后有两份。脚本改分后读回人员、公式和合计，另一组同名文件及原件不变。拖放和原生调用用替身。[#232](https://github.com/KPGH-FJ/farfold/pull/232) 的 `ff0526c1a` 核过程序选择与当时的组合共存。后续在同一 Agent 安装中刷新清单，复现下载进度停更和结果提示消失。修订后的[受控回归](../src/components/AgentPrerequisites.install.test.tsx)核了成功、取消、清单失败、切换程序与跨 Agent 迟到回执，未安装真实程序。程序目录名只有空格数量不同时，旧界面会把两条路径显示成一样。[程序选择回归](../src/components/ProgramManager.selection.test.tsx)及隔离浏览器对照已核发现、列表、更换和卸载确认中的空格保留。[移除接入](../src/components/AgentRemoveDialog.test.tsx)时也核了可卸载与保留的程序位置，外部安装不列入。Mac 与 Windows 路径均为合成样本，更换操作使用替身，未执行卸载。#209 的 Copilot 结果不能代验 OpenCode。#200 的归档、提醒分案。以上 #229、#232 的早期记录只说明当时的受控结果，正式交付见[0.1.10 实装](#p01)和[0.1.11 状态](#当前结论)。#209、#200 的在途改动分别核当前预览、稳定检查与适用实机。

**本机查询。** [#205](https://github.com/KPGH-FJ/farfold/pull/205) 合入后，`4245798c2` 的桌面检出误扫五份未跟踪旧规格，ARCH-34 查询在 AC-PREP-01 缺原编号处失败。同提交干净检出正常。保全并校验旧稿后仅移出这五份。两处文档检查、ARCH-34、H18 与 P47、P49、NEW-24（B、C、K）和基础设施索引均通过，除检出位置外输出一致。沿用[现行导航](README.md#行为规格)，将有效条件归入[接入](specs/conversation-continuity.md#ac-access-01)、[整理](specs/conversation-continuity.md#ac-continuity-03)、[工具](specs/conversation-continuity.md#ac-tools-01)及[预览](specs/request-control.md#ac-material-04)。这次查询复验不计作产品实测。

### 正式应用与最近功能基线

| 对象                                                              | 已核事实                                                                                                                                                                                         | 不能据此认定                                                             |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| System 合入前的主线基线 · `077230256`                             | 0.1.7。含 [#198](https://github.com/KPGH-FJ/farfold/pull/198) 的草稿、键盘、提问和审批改动，以及 [#201](https://github.com/KPGH-FJ/farfold/pull/201) 的 Windows 工程工具修正。仍可展开原始思考。 | 未含 #200、#202 或 Mac 试用线的产品改动。                                |
| [#202](https://github.com/KPGH-FJ/farfold/pull/202) · `22f9589d7` | 与合入主线同树。双端首发、续答、历史及审批拒绝分项有证，Mac 另有真实计划。                                                                                                                       | 仅限 [ARCH-34](#arch-34) 所列样本，未覆盖拟推荐组合的完整旅程。          |
| [#200](https://github.com/KPGH-FJ/farfold/pull/200) · `d117b6363` | 与预览 `901db18a5` 同树。[工程通过](https://github.com/KPGH-FJ/farfold/actions/runs/50209627855)。前版 `bba215a84` 已送达后点击并拒绝审批。                                                      | 不证明 [P47](#p47) 检查期间撤回。Mac 正常归档恢复及未抑制提醒仍待验。    |
| Mac 本地试用 · `e788b4135`                                        | 0.1.8 arm64。在 `cc2c79232` 的本地发现与接入改动上叠加新呈现，原历史 9 个思考入口变为 0，回答保留，中文附件任务和冷开有证。[组合与证据](evidence/2026-12-16-alpha/README.md#双端观察)            | 本轮已按原提交还原并核对全包。旧读位断言有失败，组合观察不归入任一草稿。 |

- **主线已合入的 Mac 实测。** [#198](https://github.com/KPGH-FJ/farfold/pull/198) 的 `37f4872bc` 与合入 `de66f88ee` 同树。0.1.7 实测两份长稿、键盘重新聚焦、DOCX 换版取消与明确重确认。旧 [QD-45](evidence/2026-12-12-draft-recovery/README.md#qd-45-正式长稿切回与键盘重新聚焦) 键盘失败已在该候选复验通过。音频、发送时来源拒绝、首发服务变化、真实提问和停止中的连接仍缺相应实测。
- **历史接入分项。** Mac 0.1.7 `623dca820` 的 [OpenCode 2.4.3 / 小米准备与冷恢复](evidence/2026-12-11-p01-formal-prepared/README.md#正式安装操作)、[OpenCode / Big Pickle 暂停待发和 Pi 1.7.0 / OpenRouter 原 ID 续答](https://github.com/KPGH-FJ/farfold/pull/42)分属不同配置。更早的 [OpenCode 2.2.7 / 小米续发](evidence/2026-11-18-cycle12-opencode-paused-queue/README.md)又属另一安装。
- **早期 0.1.8 试用。** 本地提交 `cc2c79232` 的状态记录中，`97de77bed` 镜像程序（摘要前缀 `888e612d1649`）有 OpenCode 首答、读写、停止、冷开与续答，重开未重现停止标记。该镜像缺 Qoder 历史补充组件，未公证，系统默认评估未通过。之后恢复同源完整构建（`7c777ab6f690`）。原始回执仅限本机，不能替代拟交付包的检查。

### 远端主线工程检查

[#202](https://github.com/KPGH-FJ/farfold/pull/202) 已合入 `c8460c544`，与获批头 `22f9589d7` 同树。[主线推送](https://github.com/KPGH-FJ/farfold/actions/runs/50047912297)的工具、受影响工程、Windows 工程及汇总均通过。

[#203](https://github.com/KPGH-FJ/farfold/pull/203) 独立合入 System。`65d793933` 的[主线推送](https://github.com/KPGH-FJ/farfold/actions/runs/49748121189)工具和汇总通过，前端和原生作业按范围跳过。干净主线核过 151 个入口、16 个工作包和独立只读接手。应用源码与 `077230256` 相同。

[#204](https://github.com/KPGH-FJ/farfold/pull/204) 从 #202 独立合入[交付工具](development-delivery.md#四种差异的实算)。`a11835bbd` 的[主线推送](https://github.com/KPGH-FJ/farfold/actions/runs/49755352734)工具与汇总通过，产品作业按范围跳过，应用源码不变。窗口启动、共用前端已补选 Windows。单改字标保留前端工程及 Mac 安装要求，按影响补验 Windows。是否固定要求两端仍待决定。最初两份 Windows 包在普通用户桌面均因进程归属查询失败而未签封，后用 [#202 修正的观察器](https://github.com/KPGH-FJ/farfold/blob/58497cfa4b1a363336588ad375c5bfb90b0279d7/scripts/observe-installed-app.mjs)分开核验。

[#205](https://github.com/KPGH-FJ/farfold/pull/205) 合入后，`4245798c2` 的[主线推送](https://github.com/KPGH-FJ/farfold/actions/runs/49760699599)通过。两份草稿的原预览均以该提交为基线。[#206](https://github.com/KPGH-FJ/farfold/pull/206) 仅合入文档，`afbfb8de4` 的[主线检查](https://github.com/KPGH-FJ/farfold/actions/runs/49925447861)通过。

[#202](https://github.com/KPGH-FJ/farfold/pull/202) 的 `22f9589d7`、预览 `027816b13` 和合入 `c8460c544` 同树。预览四项通过，另核[本次主线推送](https://github.com/KPGH-FJ/farfold/actions/runs/50047912297)的实际结果。

以下两项为上一轮 `a11835bbd` 基线的交接记录，分别对应 #202 的 `efbf3fa8f` 和 #200 的 `276f499c1`。

- [#202 预览](https://github.com/KPGH-FJ/farfold/actions/runs/49755983496) `b83031d49` 前端和工具通过，原生按范围跳过。原 46 个路径中，4 个任务及验收脚本或测试已在 #203，12 个工具和测试由 #204 承接，16 份文档按 System 归并。13 个前端路径和五类脚本仍在草稿。旧版与试用版的[呈现对照](evidence/2026-12-16-alpha/README.md)不替代同候选双端操作。
- [#200 预览](https://github.com/KPGH-FJ/farfold/actions/runs/49757288503) `b368e889c` 需前端及两端原生工程，按链接和 PR 回执核各作业。原 6 份文档按 System 入口与分轮证据归并。32 个产品与测试路径由草稿承接。产品源码与测试相对原头仅改动通知处理及其测试。[Windows 证据](evidence/2026-12-14-windows-desktop/README.md)按安装包分轮，完整登录与 Mac 共用层缺口见[专项](../plans/active/windows-desktop.md#当前执行位置)。

[`077230256` 主线推送](https://github.com/KPGH-FJ/farfold/actions/runs/49234823022)和 [#202 原头合并预览](https://github.com/KPGH-FJ/farfold/actions/runs/49723985354)的工程检查通过，Windows 原生作业均按范围跳过。[#200 原头合并预览](https://github.com/KPGH-FJ/farfold/actions/runs/49722861011)两端工程检查通过。工程作业、打包、安装操作与实际任务分别取证。[交付规则](development-delivery.md)

### 内测判断

**十项实装来源。** [当前验收范围](../plans/agent-access.md#到期接回与边界)另含后续增补。主线 `c8460c544` 上组合 #207 `e92c135af`、#208 `7a3db947f`、#210 `fe9cb2976`、#211 `24b013247`、#212 `b8224d7b1`、#213 `20bb16f11`、#214 `59d55ea04`、#216 `a26df12a4`、#217 `5d51fea6f`、#218 `f39ad9848`。Mac 与 Windows 分别核 OpenCode，Pi 作对照。各草稿的工程结果仍只适用各自预览。原组合 `59dd974f4` 的 #212 `05e70fba1`、#213 `78e91bc49` 分别复现确认取消后退出、附件拒发后断线误锁待发。两处修订在前版组合 `c1983e41e` 同验。该版 #213 `b742e2e85` 仍有同一目录等待期间文件失效的缺口。新组合须独立核对工程及实机结果。单次安装验收不授权邀请或对外发包。按[内测条件](../PRODUCT.md#当前内测交付条件)核实安装与故障恢复、不同接法复用服务和续答、同 Agent 与跨 Agent 并行、排队取消、审批停止、成果交付与次日恢复。历史 OpenCode 与 Copilot 有复用同一已选服务的[分项](#arch-08)，Pi 原配置实答不能证明托管 API 复用。当前仍缺同一候选的全程证据与分平台交付判断。

**Windows 前版分项。** 七项组合 `0183f1e0f` 的[一次安装验证](https://github.com/KPGH-FJ/farfold/actions/runs/50563728594)及普通用户实机观察分开记录。OpenCode 2.5.1 使用小米 MiMo v2.6 Flash 完成单页活动安排和邀请函。修改时间后邀请函未变。两项在途时取消带附件的额外请求，重开后原稿可找回，附件复核通过，未见新增对话。一次并行检查中第二项继续执行但相对路径读取失败。另用无需文件的任务确认只停一项，另一项正确完成。同日重开沿原对话正确续答。未核服务端零误发、真实审批、跨接法并发及隔天续做。

**前版仍有缺口。** 停止当时有提示，重开仅有工具失败。OpenCode 2.5.1 的[历史回放](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/cli/src/acp/replay.ts#L43-L60)未转发整轮停止标记，不能据工具失败补写。另有[应用内网页空白](#p23)、项目入口未打开和 [Pi 准备失败](#接入路径)。十项版中加入的三项仅覆盖 Windows 安装路径、网页窗口层级与 Pi 程序要求。该版实装及未测项见[当前结论](#当前结论)。

[现行验收表](#现行产品验收) · [任务结论](#按任务维护的最新结论) · [权限与待配合](#第-12-周期待配合) · [Windows 证据索引](evidence/2026-12-14-windows-desktop/README.md)

### 首发与成果预览候选

候选 `562bfe555` 与预览 `237b25162` 同树。基线 `c8460c544`。[第 1 次](https://github.com/KPGH-FJ/farfold/actions/runs/50237361549/attempts/1) Mac 工程步骤失败，Windows 9 条命令通过，含 4 个指定用例。[第 2 次](https://github.com/KPGH-FJ/farfold/actions/runs/50237361549/attempts/2) Mac 8 条命令通过，Windows 原生步骤失败。两次汇总均失败，失败命令及原因未知。不得跨次拼接。未验该候选正式安装及真实发送。

后续 #207 `e92c135af` 的[双端工程检查](https://github.com/KPGH-FJ/farfold/actions/runs/50305406402)通过。#208 `7a3db947f` 的[同次双端检查](https://github.com/KPGH-FJ/farfold/actions/runs/50424121819)另计。两项均不追认旧候选或替代本组合检查。

[候选 #207](https://github.com/KPGH-FJ/farfold/pull/207) 已修正[首发中断](evidence/2026-12-12-draft-switch/README.md#首发中断后恢复)后恢复会误发的问题。独立准备期间换模型，旧附件检查返回后也不再沿新选择提交。仅有受控回归，现行主线和拟交付包的结论分开。

[首发被明确拒绝](../src/components/Composer.first-send-retry.test.tsx)后切回，`76e24c986` 移除不受支持的附件仍发不出纯文字。隔离编辑器模拟同一连接明确拒绝，现保留原稿及附件、下一稿和另一对话的文字。移除后再次点击只提交下一稿一次。配置、询问和权限暂停不解除。另核等待时改字又撤回，原稿[已被接纳](../src/runtime/new_conversation.test.ts)后不再留下可重复发送的副本。替换附件、另建同文稿或结果未知均保留。未发真实请求。 另核 `ef1474315` 在记下首发目标前或跨越该时刻改字再撤回时重复留稿。修后两组隔离操作均只模拟发送一次，接纳后不留同一稿件，下一稿与另一对话保留。替换附件、未确认结果与退出保护另有回归。首发先报未知、同一请求的明确投递凭据迟到时，原等待标记也应解除。隔离测试中原稿不再重复留下，后来编辑及独立同文稿仍保留。在接纳前、保存中和返回后分别核对，单独的传输错误和格式不符的结束原因不能代替投递确认。消息片段、错号和未知原因同样不能解除保护。已投递仍可能结果未知，继续保留该状态及暂停。

**文字预览候选。** 在 `c8460c544` 的[受控对照](../src/components/OpenedFileView.selection.test.tsx)中，改选无法解码的文件后，旧文件迟到没有覆盖当前错误。但首次解码、读取、分段或后续文件操作失败后重试会丢失原目标，四例都显示了另一文件。现按原目标复核，改指或无法确认读取权限时撤下，原目标恢复后可重试。[旧版警告](../src/components/OpenedFileView.revision-review.test.tsx)不再被另存结果覆盖，[原文件的定位与另存回调](../src/components/FileDeliveryActions.test.tsx)在改选后失效。均为模拟文件接口。

在 `33e14e2b1` 的[成果卡](../src/components/FileDeliveryActions.test.tsx)上重新核实已改指的链接，报告路径和手选路径都会接受另一文件。读取失败时还会出现不核原目标的打开入口。现保留原目标作为复核限制，撤下正文及打开、另存等操作。同目标更新可用，换目标须明确重选。七项新增组件回归由失败转为通过。

[P14 与 P15](specs/request-control.md#ac-material-04) 另用隔离浏览器操作组件，模拟文件接口。切到无效 UTF-8 的 B 后放回 A 的迟到结果，两版都保留 B 的错误。把 B 改指 C 再点重新读取，旧版显示 C，新版只复核 B 并报告改指。独立 Mac 原生模块使用临时目录和真实符号链接。改指同根超限文件时由原来的大小错误变为目标变化，直接选超限文件仍报大小错误。[共用读取](../src-tauri/src/file_delivery.rs)复用搜索已有的读前检查，读后仍核字节与身份，也影响图像、PDF 与 Office。双端安装、实际打开、定位及另存待验。

### 预览失去读取权限

[#214](https://github.com/KPGH-FJ/farfold/pull/214) 独立候选核[同文件重读](specs/request-control.md#ac-material-04)。自动读取期间收起再打开面板，手动刷新尚未结束时，先收到旧读取权限失效，再收到刷新等待超时或检查繁忙。主线和含 #207 的四项组合均可在受控样本恢复旧正文。修后撤下原版本。面板仍持有操作时，操作结束后才能重试。再次收起会解除旧操作对面板的控制，展开后可主动复核，旧结果不能覆盖新核准的版本。[交叉顺序与重试回归](../src/components/OpenedFileView.revision-review.test.tsx)及模拟文件接口的隔离浏览器只覆盖界面行为。两端正式应用与真实权限变更待补。[#207](https://github.com/KPGH-FJ/farfold/pull/207) 的切换、解码和重试保护另行保留。

### 目录改名、重连与待发保护

**首发等待。** [#215](https://github.com/KPGH-FJ/farfold/pull/215) 的 `f043b1115` 在 Windows [双任务](specs/infra-journeys.md#ac-infra-05)期间，同一条首发在输入框、正文和[待发队列](specs/request-control.md#ac-request-02)重复显示，取消后只有一份草稿。本候选的[受控回归](../src/components/Composer.first-send-retry.test.tsx)核对了等待与取消、改稿后保留原消息且整段复制时跳过该预览、接纳后恢复正文，以及同文的另一条待发。未改变派发和恢复规则，安装版待复验。

**已有对话的发送等待。** [跟进消息回归](../src/components/Composer.first-send-retry.test.tsx)复现同一条消息等待时被重复计入待发，已开始派发时仍显示「将在当前步骤间隙发出」。现仅在连接、当次正文和队首均匹配时从待发计数中略去当前项。后续同文消息可单独移除。派发通知不能证明已接纳，结果未知时仍可核对原项且不会自动重发。只核合成回执和界面，未验双端安装版。

**核对待发及恢复的文件。** [输入框回归](../src/components/UncertainDialog.test.tsx)复现待发预览、结果未知窗口和恢复后的附件条把网址参数或文字方向控制符当作文件名显示。现在共用文件名展示规则，展开时仅显示可以核实的本地位置，原引用和文件内容不改。Windows 文件位置只差盘符大小写时也提示重复，可由用户决定是否只保留一份。路径其他部分大小写不同、同名不同目录或来源不明时不推断相同。隔离验证未调用真实服务，安装版待验。

**请求结果未知时的提示。** Windows [#215](https://github.com/KPGH-FJ/farfold/pull/215) 的 `cee677c7f` 上，Pi 提交一次后同时显示「请求未完成，请检查 Agent 后重试」和结果未知、发送已暂停。能看到关闭连接的入口，未确认服务端执行结果，未重发。沿 [#224](https://github.com/KPGH-FJ/farfold/pull/224) 在 `64f261bfe` 上用[当前请求回执](../src/runtime/sessions.outcomes.test.ts)复现通用失败、服务与认证等重试提示。另在独立分支复现了迟到错误移除待发原件及非字符串结束原因被误认的问题。复用 [#207 的投递判据](https://github.com/KPGH-FJ/farfold/commit/a4f704f3df488f4870400d70d5f71ae66f02b3c6)，仅在原请求取得明确终态时移除待发副本。当前请求结果未知时，这些提示改为先核对对话和文件，避免重复发送。认证、额度和服务等原因仍可见。受控检查覆盖明确终态、关闭连接、暂停待发和原稿保护。该项随 Windows `1d0e976ec` 安装，未在正式版制造失败复核。按 [ARCH-25](specs/request-control.md#ac-request-04) 续验。

**同名邀请函。** 在 [#224](https://github.com/KPGH-FJ/farfold/pull/224) `74cbac317` 的已有对话中，上一请求结果未知时改期、重新选取另一目录的同名邀请函，保存晚到后重开。新时间和附件都在，但核对窗与待发展开只见同名，两份附件时输入框也不能展开。修订后在有可靠本地位置时可分别核对原请求、当前输入及两份附件。受控回归覆盖重开后继续修改、明确选择只留一份和默认保护两份，未发真实请求。双端正式版待验。

**已有对话的跟进稿。** [受控回归](../src/components/Composer.queue-refusal.test.tsx)复现发送结果不明时，在保存完成前选择「保留到输入框并放弃重试」会重复正文与附件，先清空文字再保留还可能丢稿。现按原待发归属恢复一次，保留后写的新稿，附件仍需核对。切回、拒写后重试和迟到回执均未触发补发。在 #215 的 `cee677c7f` 组合和本支旧版，保存期间继续编辑、写完后再保留，可能重复原附件。只增减附件也可能重复原文。独审还复现了在同一次保存期间移除并重新选取同一路径，保存结束时新选择被清空。本支按同一对话、编辑连续性和实际选取的附件区分原稿与后写内容，另起的同文稿和重新选取的文件分别保留。重启后，未改原文与另写同文可能留下完全相同的记录。默认保留两份，检测到相同正文、同一文件地址或相同的无地址附件数据时提示发送前核对。在[原核对窗口](../src/components/UncertainDialog.test.tsx)可对重开后匹配的文字、单个相同的本地文件位置分别选择只留一份。位置相同不证明文件内容或权限相同，附件仍待核对。同名歧义、文件正文与媒体不提供合并选择。勾选后输入变化须重新核对。仅核受控输入框、保存快照、恢复逻辑及隔离浏览器操作，双端实装待验。Windows `1d0e976ec` 已含 #224 `74cbac317` 对应改动，跨日两案未覆盖该保存交叉。

**恢复后的附件。** 移除恢复的附件，再从同一位置重新加入文件，旧的撤销操作曾让草稿保存两份。重新加入的文件开始读取时即撤下旧操作，迟到的点击也核对当前附件。在输入框附件条移除一份文件，随后在核对窗口确认移除同稿另一份恢复附件时，撤下前一次撤销操作。取消确认保留前一次操作。离线界面已核同名异目录、异名、取消及保存后内容。同一位置的文件链接和已确认表格正文在移除前就已共存时，曾误判为重新加入。离线界面逐项核过移除与撤销，恢复原顺序与正文，旁稿不变。同名不同位置的文件、没有文件位置的粘贴图片仍可单独撤销。Windows 路径仅盘符大小写不同时，重新选择、重复拖入的导入处理和撤销按同一位置比较，读写保留原选路径。离线合成路径覆盖目录和文件名大小写不同、其他盘符及原有并存附件。该轮未验系统文件选择器、拖入和双端重开。[输入框回归](../src/components/DocumentComposerAttachments.save.test.tsx)与离线界面样本覆盖重新加入和保存，沿用[文件选择与拖入](specs/request-control.md#ac-material-01)的重复处理规则。该轮未验安装版。系统拖入仍待验。

**核对同名附件。** [#229](https://github.com/KPGH-FJ/farfold/pull/229) 在 `8627ac7e4` 上用两份单附件草稿复现了同名文件无法区分的问题。分支修复后，打开[核对窗口](../src/components/AttachmentRecovery.test.tsx)可见各自保存的本地文件位置。待发消息中的文件链接和内嵌文件也按原条目显示。远程或无法确认的位置不展示，网址参数不再随自动生成的文件名显示。受控检查覆盖 Windows 与 Mac 路径样本、暂缓核对、保持勾选及打开时零读取、零发送。显示原位置不能证明文件仍可读。后续选择与保存重开见 [0.1.10 实装](#p01)，系统拖入未验。

[#167](https://github.com/KPGH-FJ/farfold/pull/167) 和 [#168](https://github.com/KPGH-FJ/farfold/pull/168) 已合入 `4022d7e91`。原目录改名、旧名改为链接时，已有工作或未知结果须保留原身份、草稿、附件和暂停的待发，不能把历史带到另一位置。受控浏览器、真实目录与临时 SQLite 核过等待期间输入、原名恢复和零发送。[前端回归](../src/runtime/sessions.history-queue-recovery.test.ts) · [保存中失效与重开](#p01)

[真实断线和待发](evidence/2026-11-19-cycle12-disconnect-pair-queue/README.md)只覆盖当时样本。未见正式版把目录改名、真实重连中继续编辑、附件变化和旧结果未知放在同一自有样本的回执。[完整重读](specs/conversation-continuity.md#ac-continuity-01) · [待发](specs/request-control.md#ac-request-02) · [未知结果](specs/request-control.md#ac-request-04)

**取消等待的迟到确认。** [#212](https://github.com/KPGH-FJ/farfold/pull/212) 的[容量等待](specs/infra-journeys.md#ac-infra-05)期间取消，若原发送先返回未知，随后同一连接和请求明确确认派发前已取消，旧版仍锁住待发。独立候选在 OpenCode、Pi 两个隔离浏览器样本中都保留了原文、附件引用和独立草稿，恢复「继续发送」，主动点击前没有再次模拟派发。另核[两条工作继续](../src/runtime/sessions.alpha-workflows.test.ts)、[原稿与改稿](../src/runtime/new_conversation.test.ts)及[不同回执、连接与后台工作](../src/runtime/sessions.alpha-workflows.test.ts)。仅请求取消或归属不明时保留未知。与 #207 共用首发逻辑，整合后须再核实际预览。Mac 和 Windows 的安装版、真实容量等待和回执顺序均待验。

**确认取消后退出。** 原发送还在等文件复核，派发前取消已确认，此时保存退出曾把待发误锁为结果未知。[已有对话](../src/runtime/sessions.alpha-workflows.test.ts)保留暂停队列，附件重开仍须核对。[首发](../src/runtime/new_conversation.test.ts)只在确认退出且原输入和目标未变时归还。另核[退出保存中收到确认](../src/components/DraftStartup.test.tsx)、拒写后重试、[断线尾部事件](../src/runtime/sessions.delivery-retirement.test.ts)和回执冲突。只涉及受控回归，不代替双端实机和完整旅程。

[#213](https://github.com/KPGH-FJ/farfold/pull/213) 独立候选在[等待发送](specs/infra-journeys.md#ac-infra-05)取得名额后复核本地位置附件。隔离样本使用实际排队函数和模拟接收端。等候中移走文件、改为指向目录外的链接、仅第二个附件失效，修前均到达接收端，修后均未到达。文件恢复后显式重试可用。前端模拟回执另核原稿、附件、暂停状态和检查提示。[排队保护](../src-tauri/src/acp_client/active_prompt_tests.rs) · [首发](../src/runtime/new_conversation.test.ts) · [待发](../src/runtime/sessions.alpha-workflows.test.ts)。仅检查当时的可用性，未验证同路径替换前后的内容一致性。两端安装版及真实请求仍待核。

**等待同一目录时附件失效。** 取得名额后还可能等待同一目录的工作和配置保存。此时移走附件，先前的检查已经过时。保留等名额后的提前拦截，另在目录和配置等待结束后[复核本地位置](../src-tauri/src/acp_client/pump/prompt.rs)，再核权限、配置和请求归属。用实际排队和目录调度、临时文件、替代的文件检查及模拟接收端，对照先等名额与直接取到名额。两例修前均误交付，修后均零交付。未变、恢复与取消对照也通过。仅验证复核时的位置，不保证此后文件不再变化。两端实机待验。

**附件拒发后断线。** 收到明确拒发后，若补存上轮结束记录时断线，重开曾误把这条待发锁为结果未知。[受控回归](../src/runtime/sessions.queued-file-archive.test.ts)核对正常保存后仍保留暂停队列，附件需核对，用户主动继续前不重发。其他任务和上下文整理的未知状态单独保留。未完成的保存按原快照保护，不能推断上一轮已结束。真实系统断线待验。

## 现行产品验收

**已有 Agent 接入与工作延续。** 2027-01-01 对照主线 `ff392b7f7` 与内测候选。[八项缺口及首发七家依据](evidence/2027-01-01-agent-continuity/README.md)区分安装说明缺项、既有修复和待补实证。能重新打开 Farfold 的对话，不能证明能首次带入外部对话。[共用场景](specs/infra-journeys.md#ac-alpha-02)沿用 G1、G2 及官方能力范围。本次未新增实测。

按[产品契约](../PRODUCT.md#3-当前接入完成标准)分别记录[共用场景](specs/infra-journeys.md)、接入路径、已承诺官方能力与差异化能力。每行限所列对象、原件版本和样本。旧分项可作基线。缺证、受阻、未测和已批准后置各自保留，不能据此计算整项通过率或真实失败率。

### 共用基础设施

[01](specs/infra-journeys.md#ac-infra-01) 的通过只限旧隔离桌面冷启和首次输入，未覆盖本次内测包的普通用户安装。03 的旧版呈现失败与[已合入修正](#arch-34)分列，首发中断保护见[本批回归](../plans/active/draft-switch.md#当前执行位置)。

| ID          | 对象                                                  | 结果   | 原因                                                                                                                                                     | 证据                                                                                                                                                                           |
| ----------- | ----------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-INFRA-01 | 仅 macOS 隔离冷启与输入基线 `c5e27d925`，内测安装待验 | 通过   | —                                                                                                                                                        | [desktop](evidence/2026-12-11-infra-baseline/summary.json)                                                                                                                     |
| AC-INFRA-02 | 新稿、Agent 准备及取消                                | 待补证 | 缺少验证条件，已核 #193 取消选目录后原稿保留、重新准备零发送；准备中取消与异常分支未测                                                                   | [installed](evidence/2026-12-12-draft-switch/README.md#ds-21-正式取消目录与首发)                                                                                               |
| AC-INFRA-03 | 首发、真实派发及回答呈现                              | 待补证 | 缺少验证条件，旧版 `077230256` 呈现由 #202 修正。#193 单次派发仍有效。双端首发有分项，恢复后误发与拟推荐组合待验                                         | [real-agent](evidence/2026-12-16-alpha/README.md#合入与实测范围)、[controlled](evidence/2026-12-12-draft-switch/README.md#首发中断后恢复)                                      |
| AC-INFRA-04 | 切换原对话、未发输入及阅读位置                        | 待补证 | 缺少验证条件，已核 #187 切回编辑及 QD-45 侧栏长稿，原键盘回焦失败在 [#198](https://github.com/KPGH-FJ/farfold/pull/198) 正式复测通过。双流长历史联合待验 | [installed](evidence/2026-12-12-draft-switch/README.md#ds-09-同候选正式复验与合入)、[installed](evidence/2026-12-12-draft-recovery/README.md#qd-45-正式长稿切回与键盘重新聚焦) |
| AC-INFRA-05 | 实际并发及跨请求隔离                                  | 待补证 | 缺少验证条件，已核 #193 同家双流及正文归属；并发键入、待回应与断线隔离及同候选跨 Agent 并发未测                                                          | [real-agent](evidence/2026-12-12-draft-switch/README.md#ds-24-正式双对话与单侧停止)                                                                                            |
| AC-INFRA-06 | 审批、提问定位及实际结果                              | 待补证 | 缺少验证条件，已核 #193 单请求拒绝与切回，步骤结果仍未知；实际批准及多请求对照未测                                                                       | [real-agent](evidence/2026-12-12-draft-switch/README.md#ds-23-正式审批拒绝与切回)                                                                                              |
| AC-INFRA-07 | 按目标停止及实际确认                                  | 待补证 | 缺少验证条件，已核 #193 只停止 A、B 继续完成；后台工具停止和未知结果分支未测                                                                             | [real-agent](evidence/2026-12-12-draft-switch/README.md#ds-24-正式双对话与单侧停止)                                                                                            |
| AC-INFRA-08 | 重启、草稿、原会话和未知结果                          | 待补证 | 外部能力缺失，已核 #193 冷开两条原对话正文且零发送；OpenCode 2.4.3 未回放整轮中断回执，停止提示缺失；附件与未知组合待验                                  | [installed](evidence/2026-12-12-draft-switch/README.md#ds-25-停止后重开两条原对话)                                                                                             |
| AC-INFRA-09 | 从实际成果定位、打开、核验及导出                      | 待补证 | 缺少验证条件，旧正式版已有返工和另存分项；拟交付候选同一用户流及文件反例待复验                                                                           | [installed](evidence/2026-11-12-cycle5-closure/README.md)                                                                                                                      |
| AC-INFRA-10 | 长历史、并行与长时资源观测                            | 待补证 | 缺少验证条件，已核隔离候选冷启、纯稿和主进程短时读数；长负载、完整进程资源及同机同行待验                                                                 | [desktop](evidence/2026-12-11-infra-baseline/summary.json)                                                                                                                     |

**P14、P15 本地文件重读。** 合成样本复现了链接改指后，手动重读可能打开同目录另一文件。当前候选在[文件与输出](../src/components/OpenedFileView.preview-target.test.tsx)重读 Office、图片、PDF 或再次打开 HTML 时，先核原文件位置和实际目标。文件改指或无法确认读取权限时撤下内容，保留原意见和重试入口。换目标须重新选择。核实同一文件后发生可恢复的[解析失败](../src/components/OpenedFileView.docx-feedback.test.tsx)，可明确标出并保留旧版。

[单文件网页重新载入](../src/components/BrowserWorkspace.test.tsx)也先核原目标。改指或失去读取权限时先隐藏再关闭，关闭失败可重试。两处检查已开始但迟迟没有结果时隐藏原内容，切回或遇到繁忙都不会自行恢复。繁忙表示本次检查未开始，只能保留仍有效的可见内容。图片或 PDF 重读时切换页面再重读，若第一次检查撤下原预览，第二次在途检查即使返回繁忙或成功也不能恢复它。用户可手动重试，重新核实同一文件后查看新版。以上限模拟接口，按[原条件](specs/request-control.md#ac-material-04)保留安装版和实际成果复验。

### 接入路径

**21 个精确身份，非通过计数。** `corepack pnpm acceptance:index --axis paths` 定位每家原件，加 `--agent <精确 ID>` 查一家。新增入口从[原逐家记录](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json)定位，表内的 ACP、服务和旧样本仅描述待核路径。逐条先读旧观察、剩余项与后续修正，再按[当前候选](development-delivery.md#变更影响与证据复用)判断。未写平台时不推断跨端有效。用 `--axis paths --g1` 只查首发 7 家。已批准后置只描述特定操作，不改变首发名单。其余 14 家的记录仍按原范围保留。

原表 S7 的四个失败要回看 Autohand 的子进程、Copilot 的工具终态、Mistral Vibe 的回收和 OpenCode 的后台 Shell。[Autohand 后续源码核对](evidence/2026-11-22-cycle12-official-return/README.md#autohand-停止回执)和 [Copilot SDK 观察](evidence/2026-11-22-cycle12-sdk-and-goose-isolation/README.md#copilot-sdk-的历史审批停止与恢复)另列，不能替代原接法实测。前台通过不能抹去后台反例，旧失败也不能直接判当前版本失败。先查同一风险能否从拟开放路径触发。[Mistral Vibe 原中断样本](evidence/2026-11-20-cycle12-mistral-queue-recovery/README.md#两次读取都触发厂商在原轮继续推理)中加载曾触发继续推理，不能把预览或重开当作无副作用的只读查证。

**OpenCode 后台执行。** [原反例](evidence/2026-11-19-cycle12-official-background-stop/README.md)中，停止回复后命令仍写入文件。已对照 2.2.7、2.4.3、2.5.1、2.7.0 的 [Shell 启动回执](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/core/src/tool/plugin/shell.ts#L254-L268)和 [ACP 完成通知](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/acp/tool.ts#L100-L125)。本地候选在[已核连接](../src-tauri/src/acp_client/live_status.rs)报告后台仍运行时，[区分回复结束和命令退出](../src/components/ThreadView.tool_activity.test.tsx)，保留未知、暂停本轮待发并抑制成功通知。仅受控验证。没有同一连接的实际终止证据，不放行受影响操作。

**Windows 准备 Pi。** [#215](https://github.com/KPGH-FJ/farfold/pull/215)（`0183f1e0f`）的普通用户安装版在安装 pi-acp 0.0.36 时失败，尚未进入 Pi 真实任务。用 npm 10.9.3 的同一目录解析函数对照，普通盘符路径解析成功，同一目录的扩展路径引发递归溢出。本批仅在核实同一安装目录后调整传给 npm 的路径写法。见[两条安装入口的回归用例](../src-tauri/src/node_runtime/windows_tests.rs)和[准备与取消](specs/infra-journeys.md#ac-infra-02)。后续已装入，另见表后连接、一次结果未知和原稿恢复的分项，真实续答仍待核对。

| ID                     | 对象                                                     | 结果   | 原因                                                                                   | 证据                                                                                               |
| ---------------------- | -------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| opencode/acp           | OpenCode 普通 ACP，正式 2.4.3 / Xiaomi / mimo-v2.6-flash | 待补证 | 缺少验证条件，已核同配置零发送准备与冷恢复，真实续发和 Big Pickle 待发各限原版本与服务 | [installed](evidence/2026-12-11-p01-formal-prepared/README.md)                                     |
| pi-acp/acp             | Pi 普通 ACP，正式 OpenRouter / Ultra / Medium 的已核样本 | 待补证 | 缺少验证条件，原配置同 ID 冷开且显式续答有证，适用基础场景尚未对齐                     | [real-agent](evidence/2026-11-17-cycle12-pi-history-scope/README.md#pi-本机任务双前台停止和冷续答) |
| codex-acp/app-server   | Codex 官方 App Server，已批准独立目录的新对话接法        | 待补证 | 缺少验证条件，原新建及同 ID 冷开零发送有证，专项获准的实际任务与费用仍待核             | [installed](evidence/2026-11-22-cycle12-codex-daily-storage/README.md)                             |
| goose/acp              | Goose 普通 ACP 的已核会话工具接法                        | 待补证 | 缺少验证条件，旧会话工具已有实际调用，拟交付候选基础使用另验                           | [real-agent](evidence/2026-11-12-current-session-mcp/saved-editor-summary.json)                    |
| claude-acp/acp         | Claude 官方终端来源的 ACP 接法                           | 受阻   | 缺少验证条件，订阅或 Console 实际登录由用户完成，托管 Messages 交接另核                | [installed](evidence/2026-11-22-cycle12-official-return/README.md)                                 |
| gemini/acp             | Gemini CLI 普通 ACP                                      | 后置   | 已批准后置，实际登录与授权暂停                                                         | —                                                                                                  |
| antigravity-acp/acp    | Antigravity 普通 ACP                                     | 后置   | 已批准后置，实际登录与授权暂停                                                         | —                                                                                                  |
| amp-acp/acp            | Amp 既有官方账号与 MiMo                                  | 待补证 | 缺少验证条件，前台停止有分项，复核模型参数、原线程与实发                               | [real-agent](evidence/2026-11-17-cycle12-amp-stop-official-routes/README.md)                       |
| autohand/acp           | Autohand 原 Fantail                                      | 待补证 | 缺少验证条件，旧停止后子进程仍运行，核官方终态与实际退出                               | [real-agent](evidence/2026-11-18-cycle12-autohand-stop-receipt/README.md)                          |
| cline/acp              | Cline 原工作目录                                         | 待补证 | 缺少验证条件，有同目录双任务，核真实隔离与重开                                         | [real-agent](evidence/2026-11-20-cycle12-cline-shared-folder/README.md)                            |
| codebuddy-code/acp     | CodeBuddy 原 Hy4 / On                                    | 待补证 | 缺少验证条件，有原配置停止和恢复，核实际模型与待发归属                                 | [real-agent](evidence/2026-11-20-cycle12-codebuddy-disconnect-queue/README.md)                     |
| cursor/acp             | Cursor CLI 原 Auto                                       | 待补证 | 缺少验证条件，有前台及工具停止观察，核工具终态和授权边界                               | [real-agent](evidence/2026-11-18-cycle12-cursor-stop-receipt/README.md)                            |
| devin/acp              | Devin 原自有会话                                         | 待补证 | 缺少验证条件，有双任务及断线观察，核设置与待发恢复                                     | [real-agent](evidence/2026-11-20-cycle12-native-entry/README.md)                                   |
| dirac/acp              | Dirac 原 Ultra / Medium                                  | 待补证 | 缺少验证条件，有单侧停止，核历史缺用户正文时的恢复边界                                 | [real-agent](evidence/2026-11-17-cycle12-four-agent-control/README.md)                             |
| fast-agent/acp         | fast-agent 已核终端接法                                  | 待补证 | 缺少验证条件，实际命令退出与原工具终态分开，原 CLI 带入样本仍暂停发送                  | [real-agent](evidence/2026-11-19-cycle12-fast-terminal-exit/README.md)                             |
| github-copilot-cli/acp | GitHub Copilot 原 Auto                                   | 待补证 | 缺少验证条件，子进程退出不证明旧工具终态，核原对象与审批回执                           | [real-agent](evidence/2026-11-18-cycle12-copilot-grok/README.md)                                   |
| grok-build/acp         | Grok Build 原服务                                        | 待补证 | 缺少验证条件，旧停止及恢复有样本，核实际文件与工具终态                                 | [real-agent](evidence/2026-11-17-cycle12-history-and-stop/README.md)                               |
| kilo/acp               | Kilo 原官方入口                                          | 待补证 | 缺少验证条件，有双任务和冷开分项，核结果、换行及原始工具状态                           | [real-agent](evidence/2026-11-18-cycle12-kilo-stop-display/README.md)                              |
| minimax-code/acp       | MiniMax Code 原 MiMo                                     | 待补证 | 缺少验证条件，有后台停止与冷续答，核正文后延迟的终态                                   | [real-agent](evidence/2026-11-19-cycle12-minimax-077/README.md)                                    |
| mistral-vibe/acp       | Mistral Vibe 原服务和模型                                | 待补证 | 缺少验证条件，旧中断样本加载可触发推理，不用预览补查                                   | [real-agent](evidence/2026-11-20-cycle12-mistral-queue-recovery/README.md)                         |
| qoder/acp              | Qoder 官方 Custom / MiMo                                 | 待补证 | 缺少验证条件，有原任务停止与冷续答，核工具回执和实际服务                               | [real-agent](evidence/2026-11-18-cycle12-qoder-stop-receipt/README.md)                             |

**Windows 启动 Pi。** [#215](https://github.com/KPGH-FJ/farfold/pull/215) 的 `f043b1115` 已完成 pi-acp 0.0.36 的 npm 安装，随后连接结束。Windows 上用 Node 22.20.0 运行自有模块，普通盘符路径成功，同一文件的扩展路径在解析时失败。原启动修复只对核实为同一本地文件的[新安装脚本](../src-tauri/src/node_runtime/windows_tests.rs)和[配套程序启动器](../src-tauri/src/program_launch/windows_tests.rs)调整传参，保留原选择。后续十九项版 `cee677c7f` 含原启动修复和 [#218](https://github.com/KPGH-FJ/farfold/pull/218) 的版本适配，Windows 已能完成[准备](specs/infra-journeys.md#ac-infra-02)，不能由此推断首答通过。

**Windows 上 Pi 的工作目录。** 十九项版使用 pi-acp 0.0.36、Pi 1.10.0 和小米 MiMo v2.6 Flash，关闭思考。一次真实任务未见目标文件，显示结果未知，未重发。Pi 依据工作目录生成会话目录名，扩展盘符前缀中的问号被保留。Windows 合成样本创建该目录报 `EINVAL`，同一位置用普通盘符拼写可以创建。尚不能确认这是首答未完成的唯一原因，也无法确定上游是否收到请求。

[#220](https://github.com/KPGH-FJ/farfold/pull/220) 后续候选仅在登记组件和本次握手匹配时，为 Pi 的新建、按原对话加载和带目录的分页查询使用[核实为同一目录的普通盘符路径](../src-tauri/src/acp_client/session_config/pi/windows.rs)。本地归属不变，无法核实则停止，不改旧记录。该修正随 [#215](https://github.com/KPGH-FJ/farfold/pull/215) 进入主线。`1d0e976ec` 的跨日样本核了 Pi 原稿、顺序和重开。仍不能据此证明该 Windows 路径的[真实首答](specs/infra-journeys.md#ac-infra-03)、成果和[重开续做](specs/infra-journeys.md#ac-infra-08)。原未知请求不补发。

未列路径可查[逐家历史记录](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json)，不计作通过或失败。OpenCode 与 Pi 见[正式应用基线](#正式应用与最近功能基线)。[21 家及能力范围](agent-first-release.md#当前保留的-21-项)

### 已承诺官方能力

| ID                                       | 对象                                    | 结果   | 原因                                                                         | 证据                                                                                               |
| ---------------------------------------- | --------------------------------------- | ------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| pi-acp/acp/original-session              | Pi 支持原对话冷开及显式续答的已测路径   | 待补证 | 缺少验证条件，旧正式样本通过，拟交付候选及同一官方版本待复核                 | [real-agent](evidence/2026-11-17-cycle12-pi-history-scope/README.md#pi-本机任务双前台停止和冷续答) |
| goose/acp/session-http-mcp               | Goose 当前会话的无凭据 HTTP MCP         | 待补证 | 缺少验证条件，旧正式候选实际添加、调用、撤回和冷开范围有证，拟交付候选待复核 | [real-agent](evidence/2026-11-12-current-session-mcp/saved-editor-summary.json)                    |
| codex-acp/app-server/permission-readback | Codex App Server 原账号、实际权限与恢复 | 待补证 | 缺少验证条件，原正式新建与同 ID 冷开零发送有证，实际任务待核                 | [installed](evidence/2026-11-22-cycle12-codex-daily-storage/README.md)                             |

### 差异化能力

按[资源与分发](specs/compute-resources.md)和[路由规格](specs/compute-routing.md)验实际组合、选择与分发。手选成功及本地模拟不能代证整项。

| ID                   | 对象                          | 结果   | 原因                                                                      | 证据                                               |
| -------------------- | ----------------------------- | ------ | ------------------------------------------------------------------------- | -------------------------------------------------- |
| compute-distribution | G3 资源复用、调度与真实分发   | 未测   | —                                                                         | —                                                  |
| automatic-routing    | G4 新任务自动选择、执行与续做 | 未测   | —                                                                         | —                                                  |
| shared-browser       | 共用公开网页的授权读取及撤回  | 待补证 | 缺少验证条件，历史按 Agent 有真实分项，拟交付候选精确页面与实际撤回待复核 | [real-agent](evidence/2026-11-13-cycle7/README.md) |
| lifemodel-collection | LifeModel 真实采集和注入      | 后置   | 已批准后置，依产品契约的授权和范围决定                                    | —                                                  |

## 能力与验证范围

| 范围             | 已有结果与证据                                                                                                                                                           | 未覆盖或受限                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| NEW-24 / P08权限 | 已补作用时点说明及已识别命令的发送保护。官方连接已有零发送的文件范围、工具网络、审批与冷恢复分项。                                                                       | 同一官方连接的普通发送、实际文件与网络权限及恢复待验。仅恢复本轮获准的 macOS 官方只读范围。 |
| 认证与服务       | [账号、服务与登录](#arch-08)、[卸载保护](#h04)分开记录。                                                                                                                 | 测试成功不能证明真实对话获得所选服务，未确认身份不得换源重试。                              |
| 对话与文件       | [草稿](#p01)、[历史](#p33)、[并发](#h08)、[停止](#arch-44)、[工具](#p18)、[返工](#p22)均有分项。                                                                         | 仍需逐场景核原 ID、位置、配置、文件版本、真实结果与冷开。                                   |
| 平台             | [工作位置](#h18)、[小屏](#p46)、[通知](#p47)、[中文附件](#p49)均有 #200 对照。                                                                                           | 首次身份采集失败。真实升级迁移与部分提醒仍待验。                                            |
| 历史口径         | [29 家原台账](evidence/2026-11-06-cycle-01/agent-conditions.json)和 [21 家 S1–S8](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json)保留失败、未测和限制。 | 168 格有记录、整家 0/21 只属旧口径。正式可用按实际路径判断。                                |

## 第 12 周期待配合

这里保留逐家依赖。执行范围以[唯一计划](../plans/agent-access.md#当前接续)和[现行限制](../AGENTS.md#当前有效的授权与限制)为准，历史一次性许可不可重用。Windows [P49 第四轮已冷开，原附件类型待核](#p49)，首次认证失败请求仍未知，禁止重发。

- **Codex**。旧正式 1.13.1 可启动并有工作区可写的既有实答。所测官方 0.171.0 的独立只读实答和正式模型准备页零发送检查均有证。正常新建的 App Server 对话已零发送实证同原 ID 的实际文件范围、工具网络、审批和冷恢复。NEW-24 仍需该接法的普通发送、实际工作中的权限与恢复。已有三次单项许可均已用，包括 11 月 21 日旧正式入口、随后未收到实答的一次尝试及 11 月 22 日官方独立短测。失败尝试的厂商接纳和用量未知。负责人另批本轮 macOS 官方只读首答、停止与原 ID 冷开续答，须先核独审候选、逐次权限、费用和余量，旧请求不补发。 [现行结论](#arch-08) · [2.9.0 源码核对](evidence/2026-11-22-cycle12-official-return/README.md#codex-官方只读预设复核) · [官方接口复核](evidence/2026-11-19-cycle12-official-route-recheck/README.md#codex-的-new-24-发送保护)
- **Claude Code**。Farfold 独立小米 Messages 测试已有实答。官方 0.109.1 的跟进只证明分开的合成凭据分别用于模型列表。实际 Messages 交接与服务隔离未验，统一 API 保持关闭。Claude 订阅与 Console 的正式终端启动、取消和回原草稿已验。两种真实登录及来源仍待用户在对应官方入口完成。 [正式复验](evidence/2026-11-22-cycle12-official-return/README.md#claude-官方终端取消)
- **Gemini CLI 与 Antigravity**。保持暂缓，后续恢复该验收时由用户本人完成官方登录。
- **fast-agent**。[原 CLI 带入样本](#p33)仍暂停发送。官方只读补充历史与逐命令审批的终端许可不扩大到该样本续问。
- **旁白**。实听和准确播报暂缓，键盘、布局等分项见 [P45](#p45)。
- **Mistral Vibe**。原运行命令在连接丢失后继续，重开未结束对话会触发厂商再次推理。受影响样本保留草稿、待发和未知结果。等官方无副作用的原历史读取、或可先结束原工作再安全重连的入口，以及可核对的原工具终态。 [正式证据及复验条件](evidence/2026-11-20-cycle12-mistral-queue-recovery/README.md#官方入口与复验条件)
- **Kilo**。所测正式 7.8.1 实时与冷开都未在原步骤摘要显示中止。当时目录 7.8.27 的工具映射仍把同类完成记录映射为 `completed`。等同一工具的可归属失败或中止信号，再复验两种界面呈现。 [正式实测](evidence/2026-11-18-cycle12-kilo-stop-display/README.md)
- **CodeBuddy**。正式 `6ca11aa5a` 修复原目录同值选模漏发设置。本机 2.184.0 原目录实答 Hy4 / On，同原对话切到免费 Flash，再切回后冷开续答实际仍走 Hy4 / On。冷开续问的正文先返回，厂商周期总结使整轮又等约 130 秒才结束。原目录两条标准 Hy4 / On 前台同时运行时只停 A，A Shell 及子进程退出，B 按原请求完成。冷开 A 保留原步骤中止状态，零自动执行；手动续答仍走 Hy4 / On。旧 `hy4-preview-f / High`、后台及其他原条件仍未齐。 [双任务与冷续答](evidence/2026-11-18-cycle12-codebuddy-registry-stop/README.md) · [原目录正式实测](evidence/2026-11-18-cycle12-codebuddy-registry-model/README.md) · [独立入口对照](evidence/2026-11-18-cycle12-codebuddy-hy4-official-launch/README.md)

Autohand 前台子进程及工具终态、Copilot、Cursor 与 Kilo 工具终态、Claude 原 Bash 成品位置、Dirac 正文和撤回、Cline 精确目录列表及结构化产物与持久规则、OpenCode 精确后台停止、Pi 网页工具和回执、Qoder 默认历史位置与实时工具终态、MiniMax 冷续答结束延迟，以及 Amp 显式模型及未映射线程均列有[官方复验条件](evidence/2026-11-18-cycle12-copilot-grok/README.md#等待官方的条件)。Autohand 0.9.12 的发布源码已核。仍缺原工具的明确中止回执及正式子进程回收。[新版复核](evidence/2026-11-22-cycle12-official-return/README.md#autohand-停止回执)

## 未解决问题与执行边界

- 恢复与停止须区分界面反馈、实际进程、同一工具的官方终态和未确认的外部结果。[ARCH-44](#arch-44) 与 [P33](#p33) 分开记录主动停止和断线后的副作用。保留原未知工作、草稿、附件、位置和账号，不以退出或新任务成功补签旧终态。
- 部分接法仍有实现缺口，包括[历史点复制](#p11)、[技能来源管理](#p40)、[会话工具管理](#p41)和[整理状态](#arch-36)。[正式 WAV](evidence/2026-11-12-cycle5-completion/summary.json)、[图片回传](#p27)及[只读预览](evidence/2026-11-13-cycle7/preview-media-summary.json)的覆盖不同，解码内存、更多格式、未加入历史图片及多任务长负载证据未齐。
- 登录、配置及移除的等待、迟到回执与原选择保护部分只验了受控环境。[模型测试](../src-tauri/src/credentials/tests/diagnostic_revision_tests.rs) · [并发编辑](../src/components/CredentialSettings.lifecycle.test.tsx) · [删除密钥](../src-tauri/src/credentials/tests/deletion_revision_tests.rs) · [多连接保护](../src-tauri/src/acp_client/lifecycle.rs) · [安装前选择](../src-tauri/src/acp_client/installation_parameters.rs) · [安装取消](../src-tauri/src/install_job.rs)。H05 的诊断预览、导出程序身份、旧配置异常隔离和替换件保护有[诊断导出回归](../src-tauri/src/diagnostics.rs)，正式应用待验。
- 退出、更新和安装的活动核对、文件写入互斥、30 秒无数据超时及原包签名复核有[退出回归](../src/components/DraftStartup.test.tsx) · [前端回归](../src/components/UpdateDialog.test.tsx) · [原生回归](../src-tauri/src/managed_update.rs)。仍缺真实更新替换与恢复，生产签名、公证、公开分发和更新渠道仍后置。

## 按任务维护的最新结论

用 `corepack pnpm docs:task <原ID>` 读[原条件](agent-access-requirements.md)与对应场景。每项按标注的受测平台、版本和样本解释。手动续答、真实删除等既往操作都不产生新的执行许可。当前授权及计划见[页首](#当前结论)。

- 对话与恢复　[ARCH-34](#arch-34) · [P01](#p01) · [P31](#p31) · [P33](#p33) · [ARCH-31](#arch-31) · [P37](#p37) · [P34](#p34) · [ARCH-32](#arch-32) · [P38](#p38) · [P42](#p42) · [P12](#p12) · [P32](#p32) · [P35](#p35) · [P11](#p11) · [P09](#p09)
- 接入与请求　[ARCH-01](#arch-01) · [ARCH-03](#arch-03) · [ARCH-08](#arch-08) · [ARCH-44](#arch-44) · [ARCH-35](#arch-35) · [ARCH-36](#arch-36) · [NEW-29](#new-29) · [H04](#h04) · [P39](#p39) · [P40](#p40) · [P41](#p41)
- 平台与交互　[P49](#p49) · [H18](#h18) · [P47](#p47) · [P48](#p48) · [P46](#p46) · [P45](#p45) · [P44](#p44) · [P43](#p43)
- 稳定性与工作位置　[H02](#h02) · [H08](#h08) · [H09](#h09) · [H10](#h10) · [H12](#h12)
- 资料与网页　[P16](#p16) · [P18](#p18) · [P20](#p20) · [P21](#p21) · [P22](#p22) · [P23](#p23) · [P25](#p25) · [P27](#p27) · [P28](#p28) · [P30](#p30) · [H07](#h07)

<!-- task-current: ARCH-34 -->

### ARCH-34

按[现行呈现要求](../PRODUCT.md#7-能力呈现原则)及 [AC-INFRA-03](specs/infra-journeys.md#ac-infra-03)，保留下层事件，对用户隐藏可识别的原始思考。回答、工具、计划、审批及思考强度选择照常保留。

- **旧主线按新要求失败。** `077230256` 的对话组件仍渲染思考详情。与该产品代码一致的 `7d73a5877` 在[五类对照](evidence/2026-12-16-alpha/README.md#12-月-16-日五类对照)中，查找模式全部暴露原文。旧设计验收不追改。
- **[#202 早期候选](https://github.com/KPGH-FJ/farfold/pull/202)。** `1c1c98d18` 的普通会话、查找与 Markdown 导出 15 项通过，`870cbd141` 补回放和异常用例。`efbf3fa8f` 保留[普通答复对照](https://github.com/KPGH-FJ/farfold/blob/efbf3fa8fad7719e9da7152c39c2054a52ee7faa/scripts/check-alpha-presentation.mjs)与[混合事件回归](https://github.com/KPGH-FJ/farfold/blob/efbf3fa8fad7719e9da7152c39c2054a52ee7faa/src/components/ThreadView.thoughts.test.tsx)。后续[包装通知泄露及普通诊断误隐藏](https://github.com/KPGH-FJ/farfold/blob/59b287fe0a8328be65d47ab1682d2928e0f6207e/docs/evidence/2026-12-16-alpha/README.md#通知中的思考事件)已修正并受控复验。
- **[安装观察](evidence/README.md#本轮分候选实测)。** `59b287fe0` 两端首发与 `33de3653a` 后续操作分开核对。Mac 拒绝后的工具步骤仍未知，保留且不重发。这两个版本缺两端真实计划、Windows 审批拒绝和同候选各出口。
- **[已合入的安装观察](https://github.com/KPGH-FJ/farfold/pull/202)。** `22f9589d7` 与主线 `c8460c544` 同树。按 PR 记录，Mac、Windows 的首发、续答、冷开、查找、复制、导出及拒绝审批均有分项。抽验未显示原始思考，普通答复里的“思考”仍保留。Mac 的 CodeBuddy 拒绝后步骤仍未知，Vibe 原模型不可用的失败保留，另一次授权的真实计划更新有证。Windows 所测 OpenCode 接法无标准计划输出。仅限所测配置与画面，不能外推到 Pi、全部历史或完整旅程。
- **复验边界。** [Mac 0.1.8 本地组合](evidence/2026-12-16-alpha/README.md#双端观察)历史隐藏有证，新一轮是否含思考未知。[Windows 原包](#p49)仍可展开。按同候选两端实际首发与冷开复验可确认含思考的事件，核正文、步骤次序、查找、诊断、复制、导出和首块可见时点。工具中止与拒绝另见 [ARCH-44](#arch-44) 和 [Kilo 原失败](evidence/2026-11-18-cycle12-kilo-stop-display/README.md)。

<!-- /task-current -->

<!-- task-current: P01 -->

### P01

**重开时的停止提示候选。** 主 Agent 从 `c8460c544` 独立修复 [AC-INFRA-08](specs/infra-journeys.md#ac-infra-08)。在 Copilot 官方文本 SDK 的[合成快照](../scripts/copilot-sdk-text-session.test.mjs)中，首轮已确认用户中断，下一轮同文并正常答复。旧加载丢失两个提问标识及停止结果，合成一条提问。现按原会话、当前连接和原提问标识恢复提示。隔离浏览器用实际文本读取、提取的原生校验和[历史投影](../src/runtime/session_history_stop.test.ts)复核，首轮显示停止，第二轮独立显示答复。父节点自指或归属冲突时不显示停止。中断与回复矛盾时保留可归属文字，结果未知，拒绝续接。仅读取内存样本，未验安装版和真实服务。沿用 Pi 原有来源限制，不改变 [OpenCode 缺回执的结论](evidence/2026-12-12-draft-switch/README.md#ds-25-停止后重开两条原对话)。

补核 `1d4989daf` 的归属冲突。隔离重开七组保留原草稿、附件、结果未知的首项及后续待发。修前指向前轮回答、重复编号和循环也可能显示已停止，冲突文字可挂到本轮。修后只有原轮有据的一组显示停止；能归属的正文可读，冲突文字不投到该轮。实时停止另核本次中断到结束之间的模型取消及随后空闲，旧轮回执或冲突标识不能代用。冷开仍按原生历史可提供的证据判断。扩大到 13 组后，四组只有结束标识冲突时也保留归属已核的正文，结果仍未知，不能续接。以上限受控输入、提取校验函数与浏览器，未核正式安装及真实发送。

再核 `e8f232b68`。上面的四组含中断记录。没有中断时，只有结束标识冲突也可能隐藏可独立归属的回复。现对唯一的原轮开始、回复和结束，另核事件顺序、归属链、模型和回复四项标识。只有结束的一项标识冲突且原回复能独立确认时保留只读正文，结果仍未知，不恢复停止标记或放开续接。原有正常结束与中断判断另验。[受控反例](../scripts/copilot-sdk-text-session.test.mjs)包括异主、缺失、乱序、循环、多个回复及工具活动。复查还发现空白标识可能误报停止，普通结束和中断后的正文可能绕过父记录检查。现按[历史归属回归](../scripts/copilot-sdk-history-ownership.test.mjs)核对已提供的标识与事件链。旧格式可选字段允许省略，明确冲突时不恢复错误正文、不确认停止、不自动续接。正式版同来源重开尚待验证。

在 `22e18a4c5` 上续核。Copilot 同文重问时，实时与重开的归属判断曾不一致，跨轮复用标识也可能误认。独审核到用户消息标识跨轮重用、空闲回执明确指向别轮仍会放行。现按同一连接核当轮及有界范围内的历史标识，消息和事件分开判断。明确冲突时保留未知并阻止继续派发，旧格式省略空闲归属不受影响。另用[冷开回放](../src/runtime/session_history_stop.test.ts)核部分答复后工具失败或取消，保留正文和工具结果，不据此显示整轮停止。在 `513c8c0e5` 上另核到，同文提问只要整对轮次与交互编号重复，实时可误认中断并允许续答，重开却无法确认。现于同一有界集合核此组合。反向复核发现，先停止后重用整对编号、停止归属链的事件标识或补成向后引用，也可能在重开前多派发一次。现保留已确认的后轮正文，旧停止归属失去依据时冻结继续派发。跨轮父引用也须追溯，复用其祖先的事件标识同样处理。只覆盖本连接预算内保留的标识，不外推已淘汰项。[连续与恢复连接对照](../scripts/copilot-sdk-history-ownership.test.mjs)中，归属有歧义的中断均保留未知且不再派发，单一编号重复、正常回复和旧格式先到的结束事件仍按原条件处理。Windows 原 OpenCode 任务仍缺同轮终态，未重发。

在 `fabca0f4f` 上补核[冷开后的继续操作](../src/runtime/session_history_stop.test.ts)。前轮已停止，后轮同文且只收到部分正文，工具失败或取消后前轮的停止提示再次迟到。两组受控重开均只在前轮显示停止，保留后轮正文、工具状态、结果未知的首项、后续待发和独立草稿。确认已看提示后尝试继续，未调用发送。仅核共用界面与模拟通道，未取得真实服务的补充回执。

**同一连接的迟到回执。** 在 `4260cc199` 上，Copilot 官方文本通道会因别轮先报空闲而漏读本轮答复或停止。若先前提问引用的缺失记录在后轮才出现，保持连接也可能比重开多放行一次续答。[收包与历史对照](../scripts/copilot-sdk-history-ownership.test.mjs)现核到，归属明确指向别轮时继续等本轮，只有旧回执不确认结果。结束后明确指向本轮的相反终态或混合归属不能放行。原记录的关联在有界范围内发生冲突时，保留可独立核准的新答复，阻止继续发送。仅核合成输入。

**同文跨轮的正文。** 在 `4eebc4e49` 上补核结束早于正文、正文早于原提问、空闲引用其他记录。另有首轮正文迟至次轮提问之后，重开误报首轮停止并丢失两轮正文。修后只用本次快照的原提问标识复核跨轮输出。能确认归属时分轮显示，冲突原轮不报停止，不能据此续答。只核合成快照及通道。该[官方文本入口](../src-tauri/src/acp_client/copilot_sdk/launch.rs)限 Apple 芯片的 Mac。

双端 `4260cc199` 的 OpenCode 旧对话可重读，未把工具取消报成整轮停止。[2.2.7](https://github.com/anomalyco/opencode/blob/v2.2.7/packages/cli/src/acp/replay.ts#L41-L126) 和 [2.5.1](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/cli/src/acp/replay.ts#L41-L126) 的历史映射传递正文和工具结果，未见原轮停止终态。缺少同源终态时不能推断原请求已停。当时仍缺 Copilot 整轮停止、冷开和实际续答的正例。

**准备失败的归属。** 在 `97e0f5ddc` 上，当前连接仅收到准备错误和别轮的空闲信号，也可能提前判定本轮准备失败，漏读后续答复。候选按[原消息和本轮标识](../scripts/copilot-sdk-text-session.test.mjs)核对诊断、发送回执和空闲信号。旧版未标归属的空闲信号仍需相符的诊断和新消息回执。冲突或未收到本轮结论时不自动重发。发送回执迟到时，只有纯文字的会话信息不会遮住此前的空闲信号。被滤掉的空闲信号仍计入[接收上限](../scripts/copilot-sdk-history-ownership.test.mjs)。仅核受控收包和两种先后顺序。

**新对话准备受阻。** 在 `b5406ebca` 的 Mac 安装版，程序检查通过，已选模型和空工具列表均已确认。官方文本通道随后[查询工具清单](../src-tauri/src/acp_client/copilot_sdk/text_worker.mjs)时无法读取工具的关联账号状态。正式任务没有发出。离线用同一登记路径下后来更新的程序和独立空配置复现该错误，禁用内置工具仍受阻。无法据此判断真实账号或模型服务有误。保留原目录、权限及发送前检查。

同一测试还暴露出两个可以独立修复的问题。失败后仅[展开模型列表](../src/components/EmptyState.service-retry.test.tsx)也会再次创建会话，失败的专用连接要等空闲回收。候选保留失败提示，允许主动重试、更换服务或位置，也可从失败的 API [明确切回已有设置](../src/components/NewConversationPickers.test.tsx)重新读取模型，不能自动沿用失败的选择。仅在新建连接明确返回准备失败且[没有活动工作](../src-tauri/src/acp_client/session/close_tests.rs)时请求提前关闭。旧对话与未知请求保持保护。此修订只核受控行为。

**新对话的历史位置。** 2026-12-26 负责人批准仅在 Apple 芯片 Mac，给明确选用上述 SDK 和已保存文字 API 的新对话使用[独立的官方目录](../src-tauri/src/acp_client/copilot_sdk/managed_launch.rs)。原账号配置仍不可读。默认命令行里可能看不到这些新对话。旧记录不迁移，沿用原目录和原权限，原先受阻的记录仍可能打不开。已有[来源](../src-tauri/src/acp_client/copilot_sdk/history.rs)只增一个可选标记，专用历史缺失或标记异常时不另找目录。清除应用数据保留程序的历史文件，但会清除应用的对话索引。

对照中仅换会话目录仍报错，只换成空目录而不允许列出目录名也报错。限制为专用目录本身可列名、下级仅会话历史可读写，官方程序 1.0.129 在断网的合成样本中通过建会话、模型及工具核对。另一个样本由测试生成连续两轮同文记录，官方接口读回，首轮停止、次轮正常答复，按同一编号恢复并关闭。未发消息的空会话未读到历史。以上不证明安装版能完成真实停止或续答。

**同文跨轮实测。** 12 月 26 日，[候选 `1a32fb7f4`](https://github.com/KPGH-FJ/farfold/actions/runs/51934597085) 在 Apple 芯片 Mac 的安装版沿上述独立目录，用登记的 Copilot 1.0.129 与已选 MiMo v2.6 Flash 实际发出两次相同提问。首轮手动停止，界面和原程序该轮的中止终态一致。第二轮有独立标识，约 27 秒后界面报结果未知，保留待发副本并暂停。原记录未见普通答复或新中止。没有补发、冷开或续答，不能据此判定服务是否处理了第二次提问。

原通道在第二轮新增 512 条未细分的通知，与旧上限相符，不能确定每条类型或认定唯一原因。受控样本复现[连续分片](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/streaming-events)挤掉最终答复或停止回执。修订后单次接收允许三类有效分片合计最多 8192 条，其余事件仍限 512 条，保留原顺序、归属、累计 8 MiB 和 45 秒限制。分片本身不能证明成功。[回归](../scripts/copilot-sdk-history-ownership.test.mjs)覆盖同一连接连续两轮、取消、超限和超时。实测还发现服务列表漏列可用于新对话的 Agent，候选改为按[新对话的选择条件](../src/components/CredentialSettings.compatibility.test.tsx)列出支持范围，查询不全时提示。程序切换的安装版结果见下，部分失败仍待核实。

**新对话的服务匹配。** 在 `614381d15` 上复现两类偏差。已选的 Copilot 官方文字接法失效后，普通接法的文字接口仍出现在新对话列表，实际新建会拒绝。现在[核实所选程序](../src-tauri/src/acp_client/service_connection.rs)，失败时不列这两种文字接口。原程序可用的 Messages 地址规则和已有对话来源保留。[合成安装记录](../src-tauri/src/auth/copilot_tests.rs)验证选择失效、恢复和清除，不发请求。

程序路径未变时，在选择完成前打开的 API 列表和[新建模型框](../src/components/NewConversationPickers.test.tsx)会保留旧结果。现随本次选择成功刷新，旧查询迟到不能覆盖。原选或搜索高亮的模型消失时，按回车不切到同名的另一服务，仍可主动重选。以上为受控测试。

**服务选择与准备。** 12 月 27 日，[候选 `ab0ceb9e0`](https://github.com/KPGH-FJ/farfold/actions/runs/52051916411) 在 Apple 芯片 Mac 的安装版切换 Copilot 新对话选项后，API 列表和新对话中的服务及模型对应，搜索同名模型只选中原服务。已还原选项，未发消息。没有实测查询部分失败或键盘确认。

这次实装还发现，打开模型框时，已保存的服务在当前接法下不可用，页面仍尝试创建会话。切到可用接法后还显示旧错误。现[按新对话能力核实服务](../src/components/useDraftApiSource.ts)，保留原稿和原选择，切换后撤回旧准备。受控回归覆盖[能力与授权变化、迟到结果](../src/components/EmptyState.model-error.test.tsx)和[仍有其他请求在等待的打开操作](../src/runtime/sessions.draft-route.test.ts)。另修复多枚长按钮把程序说明挤成竖排的问题。[按钮组](../src/r5-program-access.css)随可用宽度换行。

12 月 27 日，[候选 `91dc430e5`](https://github.com/KPGH-FJ/farfold/actions/runs/52061795051/attempts/1) 的 Apple 芯片 Mac 安装版展开和收起安装详情时，程序说明均为三行。原接法下模型列表说明服务不可用。启用新对话的官方文字接法后，旧提示消失。10 个可用服务与 11 个模型选项逐对相符，5 个同名结果中仅原服务被选中。还原后，服务支持范围和原稿均与操作前一致。没有发送消息。未在正式环境故意造成服务查询失败，也未用键盘改选。

**同文重问与续答。** [候选 `65cceaa6a`](https://github.com/KPGH-FJ/farfold/actions/runs/51947104266/attempts/2) 在同一台 Apple 芯片 Mac 更新后，用原登记程序和服务在全新独立材料中写导览词。首轮手动停止，原记录有该轮的用户中止。相同提问另发一次，约 24 秒后得到含首尾和十二个编号的完整答复。保存退出、重新打开原对话，两个提问仍分开，只有首轮标明停止，后轮正文可读。点击原会话未自动发送。续问未重复提供场所名称，答复含原名，共八个汉字。共三次请求，核实为同一会话和原服务，两份安装回执均通过复核。恢复了新对话临时选项，保留原样本的未知结果和待发副本。此项不补证原失败、Windows 或 OpenCode。

该版本冷开时，正文的停止位置正确，技术详情同时把原停止通知标作未识别。现只在历史回放中，原通知与接下来的已核停止标记、请求和实际打开的会话、连接及原提问对应时，显示“历史停止记录”。[原始通知和回放测试](../src/runtime/session_history_stop.test.ts)覆盖未配对、其他轮次、未知扩展、实时消息和夹入事件。保留原载荷，不据标签改变任务或发送状态。12 月 27 日，[`614381d15` 双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/52030051112/attempts/1)通过后，原 Mac 安装版更新并冷开上次成功的导览对话。仅首轮显示停止，正文首尾、十二个编号和续答可见，技术详情显示历史停止记录，展开可见原中止事件。未发送新请求，未打开结果未知的原样本。

**0.1.10 实装与合入。** [#237](https://github.com/KPGH-FJ/farfold/pull/237) 于 12 月 24 日合入 `1311243ee`，含 [#229](https://github.com/KPGH-FJ/farfold/pull/229) 的全部提交，原头 `c6d1d3e51` 没有待合增量。Mac 与 Windows 使用同一受审源码树 `913e0ee88`。两端均用自有改期稿核到同名附件失败提示和键盘焦点落在正确行。恢复后只重试该项，另一份保持待核。用系统选择器分别选择百分号原件和对应空格文件，撤销后不重复也不丢新选择。冷开后原稿、文件来源、顺序和原待发保留，附件重新待核，能继续编辑。未发送真实任务。

**分端边界。** Mac 另核长清单可回到视口外的失败行。Windows 单项重试时未发总摘要有变化，所核正文、来源、顺序、内部编号和原待发一致，原因未定。末次保存退出与冷开前后总摘要一致。续写后排除测试追加文字与两个附件的字段排列差异，自有稿摘要相同。不能据此解释此前或旧版的摘要变化。

**旧稿文件名与来源。** 在 #215 合入后的 [#237](https://github.com/KPGH-FJ/farfold/pull/237) 预演里，旧稿的 `A%20B.txt` 可能误显为 `A B.txt`。受控核对曾将有歧义的文件标为已核对，文档和录音也会进入模拟读取。目录写法有歧义、保留正文与文件位置不一致时，重新选择可能被跳过。修订后[原稿核对](../src/runtime/attachment_review.test.ts)保留未确认状态，[表格重选](../src/components/DocumentComposerAttachments.save.test.tsx)按已有来源区分。旧稿歧义仅作受控回归，未在正式数据中构造。

**旧 Windows 原稿重选。** 早期文件选择器把盘符路径直接接在 `file://` 后。移除后再选同一文件，撤销曾恢复第二份引用。修订仅在选择和撤销时比对可无损还原的本地盘符路径，保留原稿写法。[合成回归](../src/components/DocumentComposerAttachments.save.test.tsx)核保存后重读、不同盘符及百分号原名，未用用户原稿复现。

**同名附件读失败。** 在 [#229](https://github.com/KPGH-FJ/farfold/pull/229) 的 `c6d1d3e51` 上，分别让两份同名附件中的一份不可读，两次提示相同。[#237](https://github.com/KPGH-FJ/farfold/pull/237) 在[核对清单](../src/components/AttachmentRecovery.test.tsx)内标出失败条目，多项时按完整清单报序号。窄窗长列表按 Home 后，末项失败曾落在视口外。修订后在受控浏览器中直接定位失败项，等待中主动移焦时不抢回，整批超限单独提示。回归只重试失败的同名附件，另一份仍待核对，原文和暂停状态保留，无发送。专用文档、音频错误和图片变化另核。该轮未验原生文件访问和双端实装。后续实装单列，读屏实听仍暂缓。

**恢复后的附件。** 移除恢复的附件，再从同一位置重新加入文件，旧的撤销操作曾让草稿保存两份。重新加入的文件开始读取时即撤下旧操作，迟到的点击也核对当前附件。在输入框附件条移除一份文件，随后在核对窗口确认移除同稿另一份恢复附件时，撤下前一次撤销操作。取消确认保留前一次操作。离线界面已核同名异目录、异名、取消及保存后内容。同一位置的文件链接和已确认表格正文在移除前就已共存时，曾误判为重新加入。离线界面逐项核过移除与撤销，恢复原顺序与正文，旁稿不变。同名不同位置的文件、没有文件位置的粘贴图片仍可单独撤销。Windows 路径仅盘符大小写不同时，重新选择、重复拖入的导入处理和撤销按同一位置比较，读写保留原选路径。离线合成路径覆盖目录和文件名大小写不同、其他盘符及原有并存附件。旧稿中的中文和空格有时按原样保存，重选同一位置再撤销会多出一份。导入和撤销只在原始位置逐字可还原时核对两种写法。原名中的百分号可能是文件名本身，旧稿原名与解码后文件名冲突时，不按同一地址跳过新选择或撤下旧撤销，也不显示推断的位置。仅可还原的旧本地路径在核对窗口显示，继续排除主机、参数和方向控制符。模拟重开后只保留各组一份同名表格，待发消息的比对和原稿写法不变。该轮未验系统文件选择器、拖入和双端重开。[输入框回归](../src/components/DocumentComposerAttachments.save.test.tsx)与离线界面样本覆盖重新加入和保存，沿用[文件选择与拖入](specs/request-control.md#ac-material-01)的重复处理规则。该轮未验安装版。系统拖入仍待验。

**核对同名附件。** [#229](https://github.com/KPGH-FJ/farfold/pull/229) 在 `8627ac7e4` 上用两份单附件草稿复现了同名文件无法区分的问题。分支修复后，打开[核对窗口](../src/components/AttachmentRecovery.test.tsx)可见各自保存的本地文件位置。待发消息中的文件链接和内嵌文件也按原条目显示。远程或无法确认的位置不展示，网址参数不再随自动生成的文件名显示。受控检查覆盖 Windows 与 Mac 路径样本、暂缓核对、保持勾选及打开时零读取、零发送。显示原位置不能证明文件仍可读。后续选择与保存重开见 [0.1.10 实装](#p01)，系统拖入未验。

**已合入。** [#198](https://github.com/KPGH-FJ/farfold/pull/198) `37f4872bc` 修复了 [QD-45](evidence/2026-12-12-draft-recovery/README.md#qd-45-正式长稿切回与键盘重新聚焦) 的键盘重新聚焦错误。Mac 0.1.7 两份长稿编辑行可见且落点正确，经列表或相邻按钮键盘返回仍在第 65 行末。DOCX 换版后取消保留原文，明确重确认才保存新版。音频及发送时来源失效未实测。

**选目录与首发。** [P01 未选位置的草稿](specs/request-control.md#ac-request-05)与[首发重试](specs/infra-journeys.md#ac-infra-03)候选。旧对话选替代目录时切到新稿并尝试发送，延迟返回旧目录。隔离浏览器中，修前新稿用了旧目录并触发一次模拟发送。修后未接收旧目录，正文、选区和附件保留，主动重选后只向新位置模拟发送一次。核对[首次发送](../src/components/EmptyState.directory-owner.test.tsx)和[选取失败与重试](../src/runtime/dialogs.test.ts)。选择框报错后，「重试」重新选目录，不代发。附件检查期间开始更换工作文件夹，旧检查完成也不会向旧目录发送。附件检查中改稿后，原本要再点两次发送，修后主动点一次只发新稿，旧检查迟到不会再发。见[发送归属](../src/components/Composer.send-ownership.test.tsx)。上述派发均为模拟。Mac、Windows 的系统选取窗口时序和安装版效果待验。

**范围。** [AC-REQUEST-05](specs/request-control.md#ac-request-05) · [AC-REQUEST-06](specs/request-control.md#ac-request-06) 分别验未准备和已准备的草稿。[重启后保持暂停](evidence/2026-12-12-draft-recovery/README.md#qd-04-停止后重启与手动继续) · [两条带附件待发重启后继续](evidence/2026-12-12-draft-recovery/README.md#qd-08-两条带附件待发重启后继续)核过主动继续且每条实答一次。附件外部实际读取未证。[带附件待发六组受控恢复](evidence/2026-12-12-draft-recovery/README.md#qd-05-带附件的待发恢复) · [保存期间文件失效](evidence/2026-12-12-draft-recovery/README.md#qd-06-待发保存期间文件失效) · [正式版重开和移除附件](evidence/2026-12-12-draft-recovery/README.md#qd-07-正式版重开和移除附件) · [先写稿再选位置](evidence/2026-12-12-draft-switch/README.md)分属受控或安装样本。

- **0.1.9 已交付。** [#215](https://github.com/KPGH-FJ/farfold/pull/215) 合入 `dae23771d`，[主线同次双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/51281286495/attempts/2)通过。Mac 与 Windows 原位更新并冷开，原稿和未知请求保留。[#224](https://github.com/KPGH-FJ/farfold/pull/224) 的同名来源修复已覆盖，原分支保留。旧版两案跨日已交回，不重复安装或预约。Windows 旧存储摘要差异未归因。
- **0.1.10 工程。** [原草稿的一次关开](https://github.com/KPGH-FJ/farfold/actions/runs/51326528057)没有消除基线错位。修复旧 Windows 路径重选后，[有效预览首次](https://github.com/KPGH-FJ/farfold/actions/runs/51327774533/attempts/1) Mac 未获运行机，Windows 的 Rust 测试步骤 09 退出 101，具体用例未知。保全原件后，[同一预览第二次尝试](https://github.com/KPGH-FJ/farfold/actions/runs/51327774533/attempts/2)双端通过。
- **交付工具。** [#238](https://github.com/KPGH-FJ/farfold/pull/238) 已合入 `6065952e5`。[主线首次](https://github.com/KPGH-FJ/farfold/actions/runs/51498561489/attempts/1) Ubuntu 脚本测试步骤 05 退出 1，具体用例未知。同树预览与本机完整工具检查通过，保全原件后[主线第二次](https://github.com/KPGH-FJ/farfold/actions/runs/51498561489/attempts/2)通过。从主线在隔离样本验证独立只读比对可继续，原任务不重发，活进程及共享资源仍受保护。Windows 构建入口在派发不明、运行身份缺失或复核变化时保持冻结。未核销真实登记，未验证通用无人值守。接手与诊断见 [#239](https://github.com/KPGH-FJ/farfold/pull/239)。工具变更不重复安装。
- **正式安装。** Mac 0.1.7 `623dca820` 核过原服务、位置及草稿正常退出再开，附件缺失、撤权和同路径换版均需重新核对。更早的 `ed50985a` 写锁下界面留新稿、库留旧稿，解锁后可保存冷读，重试与锁释放先后未证。[#176 正式回执](evidence/2026-12-11-p01-formal-prepared/README.md#正式安装操作) · [#177 附件回执](evidence/2026-12-11-p01-followup/README.md#正式版附件内容变化) · [旧正式回执](evidence/2026-11-07-stage1-formal-acceptance/storage-failure-installed.json)
- **隔离桌面。** `c5e27d925` 在落盘后中断可冷开读回。#178 同二进制写锁下保存失败，解除后重试、退出、冷开读回新稿。等锁时中断只读回上次快照。[普通草稿](evidence/2026-12-11-harness-engineering/README.md#p01-新对话草稿冷恢复) · [落盘后中断](evidence/2026-12-11-p01-followup/README.md#隔离桌面异常退出) · [#178 隔离桌面回执](evidence/2026-12-11-p01-interrupted-save/README.md#真实隔离桌面的保存与退出)
- **受控存储。** 临时 SQLite 写满、只读和提交后模拟丢失回执分项有证。原两条待发仍按序暂停，重试只更新独立草稿。[临时库与定向回归](evidence/2026-12-11-p01-formal-prepared/README.md#存储验证) · [容量与回执](evidence/2026-12-11-p01-followup/README.md#生产存储路径的隔离验证) · [受控只读与待发](evidence/2026-12-11-p01-interrupted-save/README.md#受控的暂停待发与新草稿)
- **待补证。** 容量耗尽、只读、设备 I/O、提交阶段中断及实际保存回执丢失、异常退出与待发附件组合仍缺相应证据。仅限可逆的隔离资料，不能向正式资料注入故障。另核准备中取消、迟到目录回执与刷新失败后的原稿保护。[接续条件](evidence/2026-12-11-p01-interrupted-save/README.md#接续条件) · [草稿恢复回归](../src/components/EmptyState.startup-intent.test.tsx) · [起始页回归](../src/App.prepared-draft-retirement.test.tsx) · [选择器测试](../src/components/EmptyState.selection.test.tsx)

<!-- /task-current -->

<!-- task-current: P31 -->

### P31

侧栏切回原稿的[编辑行不可见](evidence/2026-12-12-draft-recovery/README.md#qd-43-正式附件切回与长稿基线)已在 [#198](https://github.com/KPGH-FJ/farfold/pull/198) 的两份原稿复测通过。读位和后台持续更新见 [H09](#h09)。[长思考切换](evidence/2026-12-12-conversation-reading-position/README.md#长思考内容切换)仅为旧呈现下的历史分项，新呈现见 [ARCH-34](#arch-34)。

2026-11-17 精确标题按优先级排在较新模糊结果之前，同级仍按更新时间比较。新安装版搜索「连接测试 · Dirac」默认选中并按 Enter 打开原对话。查询字段、模糊匹配和原选择保护有回归，完整组合筛选原条件继续。[本批证据](evidence/2026-11-17-cycle12-history-and-stop/README.md)

P31/P32 全局搜索允许滚动浏览当前结果，其他对话进展不会把列表拉回原选项。第 24 轮源码用 Chrome 158 验证，180 条对话信息结果在后台审批事件后从 980 像素跳回 130，80 条已加载正文结果从 920 跳回 190。候选分别保持 980 和 920，改变查询和键盘选择仍能显示对应选项。仅使用自有合成结果，未派发模型。

2026-11-13：正式24e92收藏0→1→0、收藏页未发内容筛选与清除、返回原对话通过并还原。前序正式标题/Agent/未分组组合、改名、移动、归档及恢复已验，不再笼统标成整理写入待验。其他组合及失败路径仍开放；未发内容保护保持。前序直接依据：[第九批](evidence/2026-11-10-stage2-ninth-batch/README.md)、[第十一批](evidence/2026-11-10-stage2-eleventh-batch/README.md)。 [本轮证据](evidence/2026-11-13-cycle7/README.md)；[此前进度与原链接](evidence/2026-11-13-cycle7/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: P33 -->

### P33

**fast-agent 0.10.1 原 CLI 样本仍暂停发送。** [首次带入与工具读回](evidence/2026-11-19-cycle12-fast-cli-import/README.md)有证，[历史配置](evidence/2026-11-19-cycle12-fast-cli-import/README.md#原模型无法确认的原因及正式续查)不证明[当前登录来源](evidence/2026-11-19-cycle12-fast-cli-import/README.md#同连接模型命令和原账号核对)。恢复前需同一 Farfold 连接的官方只读回执明确 `codexresponses / gpt-5.6-sol / High`，并能核合原历史账号与当前凭据或计费来源为同一原账号、原服务。两项齐备且获准恢复后仅限一条续问，核原 ID、上下文和工具不重跑。[逐家记录](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json)

**查找和带入。** macOS 原目录有已加入对象的[Kilo](evidence/2026-11-20-cycle12-amp-kilo-entry-followup/README.md#kilo-按工作目录找到已加入的原会话) · [Cursor](evidence/2026-11-20-cycle12-draft-discovery-followup/README.md) · [Copilot](evidence/2026-11-20-cycle12-copilot-additional-directory-pagination/README.md) · [Claude](evidence/2026-11-20-cycle12-native-entry/README.md#claude-默认范围和原目录) · [Devin 与 Goose](evidence/2026-11-15-cycle12-pre-send/history-continuations-2026-11-16.json) · [Qoder](evidence/2026-11-15-cycle12-pre-send/qoder-history-cline-smoke-2026-11-16.json)对照。查到列表不能代替正文、加入及续答。[Dirac 正文不完整](evidence/2026-11-18-cycle12-dirac-copilot/README.md#dirac-原历史正文) · [Cline 冲突与目录缺失](evidence/2026-11-18-cycle12-dirac-copilot/README.md) · [Amp 显式模型限制](evidence/2026-11-17-cycle12-amp-stop-official-routes/README.md) · [Grok 读取前后字节差异](evidence/2026-11-19-cycle12-grok-startup-control/README.md#b-前后完整快照与原历史重建) · [握手超时](evidence/2026-11-19-cycle12-grok-startup-control/README.md) · [随后重连](evidence/2026-11-19-cycle12-grok-startup-control/README.md#原交付对话单次重连)按原样本保留。更多分页、默认目录和未加入来源仍缺证。

**断线与冷开。** [OpenCode、Goose、Claude 双待发](evidence/2026-11-19-cycle12-disconnect-pair-queue/README.md) · [Goose 另组继续](evidence/2026-11-20-cycle12-goose-queue-recheck/README.md#冷开同一原会话并明确续发) · [CodeBuddy 续发](evidence/2026-11-20-cycle12-codebuddy-disconnect-queue/README.md) · [Cline 图片交付失败](evidence/2026-11-19-cycle12-cline-queued-image-recovery/README.md) · [Mistral 恢复有副作用](evidence/2026-11-20-cycle12-mistral-queue-recovery/README.md)。原未知工作不得重跑。暂停的队列只在明确继续后发送，平台任务见 [P49](#p49)。

**受控分项。** [本机按标识查找](../src/components/ImportConversations.tool-media.test.tsx) · [目录冲突](../src-tauri/src/acp_client/session_discovery.rs) · [来源切换](../src/components/ImportConversations.scope.test.tsx) · [空页及翻页](../src/components/ImportConversations.saved-details.test.tsx) · [未知结果配置保护](../src/runtime/sessions.config-surfaces.test.ts) · [损坏数据隔离](../src-tauri/src/acp_client/session_discovery.rs) · [原目录设置](../src-tauri/src/meta_store/history_association.rs)。对应真实厂商列表、正式应用及原账号组合另验。

<!-- /task-current -->

<!-- task-current: ARCH-31 -->

### ARCH-31

历史发现需区分本地索引、官方列表与按 ID 回放。[带入与冷开](#p33)记录原目录和厂商差异。[OpenCode 搜索与续答](evidence/2026-11-15-cycle7-acceptance/README.md) · [Claude 原索引](evidence/2026-11-18-cycle12-claude-mimo/README.md#正常退出后查找重开与续答) · [Devin 与 Goose 原目录](evidence/2026-11-15-cycle12-pre-send/history-continuations-2026-11-16.json) · [Qoder 默认列表缺位置](evidence/2026-11-19-cycle12-official-route-recheck/README.md) · [已知 ID](evidence/2026-11-13-cycle67-closure/README.md)。支持官方读取不代表能完整列举。分页、准确目录、登录交接、其他样本续答与失败保护仍按原条件核对。

<!-- /task-current -->

<!-- task-current: P37 -->

### P37

Mac 正式样本核过[自然满一天的自动归档及冷开](evidence/2026-11-13-cycle7-final/README.md)、[手动归档恢复](evidence/2026-11-15-cycle7-acceptance/README.md)与[仅未知时阻挡归档](evidence/2026-11-15-cycle7-goose-retest/README.md)。置顶、活动、未发和未知保护须随原条件核对。Windows 普通目录的对话归档见 [H18](#h18)。

[结束记录保存后才报告后台工作](evidence/2026-12-12-draft-recovery/README.md#qd-11-结束记录保存后才报告后台工作) · [原生临时库](evidence/2026-12-12-draft-recovery/README.md#qd-12-迟到活动与临时数据库重开) · [移除未派发附件后的归档保护](evidence/2026-12-12-draft-recovery/README.md#qd-09-移除未派发附件后的归档保护) · [完整前端重开对照](evidence/2026-12-12-draft-recovery/README.md#qd-10-重开后放弃重试与自动归档)核过移除未派发附件后保留原结束事实、未知时拒绝误归档等分项。外部活动与接纳使用受控回执，正式存储及实际退出待验。

<!-- /task-current -->

<!-- task-current: P34 -->

### P34

11 月 15 日在 macOS 正式版，只有未知结果的对象[不可删除](evidence/2026-11-15-cycle7-goose-retest/README.md)。另有用户当场授权的单条 OpenCode 自有样本，冷开有草稿时阻止删除，处理该稿并确认后才删除。索引 14→13，按原 ID 复核已查范围无残留。[受控原件](evidence/2026-11-15-official-alternatives/README.md) · [正式原件](evidence/2026-11-15-cycle7-acceptance/README.md)。更早的[确认屏观察](evidence/2026-11-13-cycle7-final/README.md)未实际删除。其他 Agent、批量、异常恢复和完整残留检查仍缺证，原单项许可已用。

<!-- /task-current -->

<!-- task-current: ARCH-32 -->

### ARCH-32

Goose 1.59.1 自有任务仅持久化未知结果，冷开未打开正文即阻止归档和删除，原会话和索引保留。[正式反例](evidence/2026-11-15-cycle7-goose-retest/README.md)。OpenCode 单条删除及独立复查见 [P34](#p34)。未扩大到其他厂商或批量操作，保留成功、不支持与结果未确认的差异。

<!-- /task-current -->

<!-- task-current: P38 -->

### P38

macOS [正式双对话与单侧停止](evidence/2026-12-12-draft-switch/README.md#ds-24-正式双对话与单侧停止) · [PNG 实测](evidence/2026-11-15-cycle7-final-validation/README.md) · [混合媒体实测](evidence/2026-11-13-cycle7-final/README.md) · [前期分层结果](evidence/2026-11-13-cycle7/interaction-followup.json)已核部分新回复显示、冷开保持和打开清除。纯媒体作为唯一触发条件仍需同时间轴区分文字和媒体，不把系统提醒提交视为送达。

<!-- /task-current -->

<!-- task-current: P42 -->

### P42

2026-12-18 [提问与审批](specs/infra-journeys.md#ac-infra-06)候选。隔离浏览器中，校验期间按住回车或空格，焦点移到提交按钮后，修前两者均误交一次。修后仍聚焦，按住不提交，松开再按各确认一次。[表单与链接](../src/components/ElicitationCard.keyboard.test.tsx)和[审批选项](../src/components/ThreadView.shortcuts.test.tsx)另核按住、正常按键和遮挡。另核打开中的审批。`6f4a9e6b5` 在[弹窗](../src/components/WorkspaceDialog.test.tsx)接收之前按住的回车、空格或退出键时可能误取消。修后关闭和取消按钮五组受控操作均待松开重新按键才取消。反过来，主动用回车关闭审批后继续按住，焦点已返回[输入框或操作按钮](../src/components/Composer.ime.test.tsx)。隔离浏览器四组修前分别误发、误发、误停或进入准备，修后均保留草稿，松开再按才触发原动作。另三组核待发移除、已核对与命令选择，修后长按不会触发移除、解除发送保护或改写命令。未核双端安装、真实请求及系统提醒。

2026-12-13 `f4b5fb46d` 和 `a3ad46362` 已核[重启后的未知结果](evidence/2026-12-12-draft-switch/README.md#ds-26-重启后的未知结果)。离线 9 组，三组同名原对话均定位正确。[正式更新与未知筛选](evidence/2026-12-12-draft-switch/README.md#ds-27-正式更新与未知筛选)另核上版只见标题的自有样本，现有标记并可筛选。选定暖对话的键盘入场、返回原行和草稿保持已有正式分项。975f 新增一条后台文字加 PNG 的正式未读结果。其他任务/状态筛选、全局键盘定位与让用户返回实际原请求的组合按原条件核验。[旧操作](evidence/2026-11-03-conversation-controls/control-formal-summary.json) · [正式增量](evidence/2026-11-13-cycle7-final/README.md)

<!-- /task-current -->

<!-- task-current: P12 -->

### P12

[两端查找对照](evidence/2026-12-16-alpha/README.md#双端观察)中，Mac 0.1.8 试用组合未命中旧思考独有片段，普通短语可定位。Windows `d3dbd865c` 会话查找会展开思考。新要求及已合入修正见 [ARCH-34](#arch-34)。

旧 Mac 正式 `24e92` 核过 Goose 历史中文命中、工具内容展开、键盘切换及焦点恢复。12 月 9 日浏览器回归另用 1,000 条合成消息核按钮回绕和取消。[正式回执](evidence/2026-11-13-cycle7/README.md) · [流式与回绕证据](evidence/2026-11-13-cycle7/previous-progress.json)。完整语料、更多对象及正式压力仍待验。

<!-- /task-current -->

<!-- task-current: P32 -->

### P32

**查找待发内容。** 已有对话中的一条跟进还在等待或送达结果不明时，跨对话正文查找曾把它列为用户消息，所选附件列表也会列出它的文件。本项依赖 [#222](https://github.com/KPGH-FJ/farfold/pull/222) 的送达确认。两处均跳过尚未确认的本地消息，保留旧的同文消息和同名附件，收到本轮确认后才纳入查找。当前对话内查找及待发管理不变。[发送与取消](../src/runtime/sessions.alpha-workflows.test.ts) · [正文范围](../src/runtime/loaded_search.test.ts) · [附件范围](../src/runtime/attachment_search.test.ts)。仅核合成样本，双端安装版待验。

[两端对照](evidence/2026-12-16-alpha/README.md#双端观察)记录 Mac 试用线 1 条及 2 条已加载会话的不同观察，Windows 原包仅加载 1 条。两端都不能证明全部历史检索。另见 [ARCH-34](#arch-34)。

Mac `24e92` 区分 2 条已加载与 8 条未加载，所选中文命中定位原消息。[已加载正文](evidence/2026-11-13-cycle7/README.md) · [官方历史与附件](evidence/2026-11-13-cycle7/previous-progress.json) · [Mistral 只读文字](evidence/2026-11-13-cycle7/preview-media-summary.json)。来源未确认时读到正文不能确认服务恢复。输入法尾键有受控 WebKit 回归，物理输入法、所有来源及系统压力未覆盖。

<!-- /task-current -->

<!-- task-current: P35 -->

### P35

本批[受控发送与导出回归](../src/runtime/sessions.alpha-workflows.test.ts)核到首发等待时，原稿和附件位置能进入 Markdown，资料包还会列出该附件。现在导出和[复制整段对话](../src/runtime/readable_transcript.test.ts)均排除尚未确认送达的本地消息，保留同文历史和已确认消息。已显示的正文仍可[在对话内查找](../src/runtime/transcript_find_dom.test.ts)。仅验前端合成样本，未验双端安装版或系统剪贴板。

[呈现与导出对照](evidence/2026-12-16-alpha/README.md)中，#202 的五类合成思考标记均未进入普通 Markdown。Mac 本机组合另验复制与导出未命中指定片段。未与全部历史逐段比对。

旧 Mac 正式分项包括 [OpenCode Markdown 落盘](evidence/2026-11-15-cycle7-acceptance/README.md) · [Goose 选定 PNG 打包](evidence/2026-11-13-cycle7/README.md) · [Mistral 图片与清单核合](evidence/2026-11-13-cycle7/mistral-media-summary.json) · [写满、取消及来源变化](evidence/2026-11-13-cycle7/previous-progress.json)。文件导出不能当作可恢复的 Agent 会话。12 月 9 日浏览器样本只用模拟剪贴板。完整历史字节和跨平台归档仍未验。

<!-- /task-current -->

<!-- task-current: P11 -->

### P11

Mac 正式 `699b` 已在 Goose 自有对话选择明确历史节点，官方分支保留切点前全部 3 条上下文，界面显示其中 2 条，父子对话均可冷开。父对话意见、服务配置和 13 个文件未变化。分支不回滚工作文件。[原件](evidence/2026-11-12-cycle4/formal-summary.json) · [原失败及修正](evidence/2026-11-12-cycle4/README.md)。失败后已产生的子记录保留，不重发。

[#173](https://github.com/KPGH-FJ/farfold/pull/173) 已合入 `33dd5e08f`，受控验证重复读取先释放预留再返回同一子对话，换切点拒绝，官方复制调用仅一次。[修复代码](../src-tauri/src/acp_client/pump/fork.rs) · [确定性回归](../src-tauri/src/acp_client/session_fork/point_wire_tests.rs)。其他 Agent 的历史点接线、失败取消及并发仍不完整。Goose 同秒不可辨切点、末节点及缺失上下文的前缀继续拒绝。

<!-- /task-current -->

<!-- task-current: P09 -->

### P09

2026-12-13 `3bfdf55e1` 的[正式切回原选择](evidence/2026-12-12-draft-recovery/README.md#qd-24-正式切回原选择)已核。第二条命令与末项模板切回后保持，未执行命令。

2026-12-13 [正式菜单与切回](evidence/2026-12-12-draft-recovery/README.md#qd-21-正式菜单与切回)已核正式键盘选项可见与取消留稿。[切回后按回车](evidence/2026-12-12-draft-recovery/README.md#qd-22-切回后按回车)及[首发目标写入与取消选择](evidence/2026-12-12-draft-recovery/README.md#qd-23-首发目标写入与取消选择)已核同一选择重新定位、取消和失效保护，限受控场景。命令执行另验。

2026-11-13：原模板实测及11月3日Goose /status仅填入、原文附件保持的分项保留，命令实际发送仍未验。本批修复新建/编辑/放弃/删除取消/失败回执焦点；5cc正式纯键盘新建及编辑到名称、放弃回对应入口、删除确认默认取消、取消回删除、Escape回输入菜单通过，未保存或删除既有模板。保存失败和旧回执另有受控双浏览器红绿，不替代正式失败。 [本批实现、正式结果及限制](evidence/2026-11-13-cycle67-closure/README.md)；[迁移前进度与原证据](evidence/2026-11-13-cycle67-closure/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: ARCH-01 -->

### ARCH-01

**首次接入候选。** 主 Agent 在 `c8460c544` 单独接续 Mac 试用线的本机发现与接入。独立于 #207 首发和 #200 桌面改动。旧安装观察只保留在原版，整合时核共用新对话入口。

- `23232119b` 的准备页在停止结果未知后再变更设置会卡在停止中，后续对话的停止超时也可能改写原测试。修后不重复取消，未决工作仍阻止新准备。隔离浏览器覆盖无终因、仅报错和仍在等待，另有 54 项准备测试。
- Pi 首装仅对已核接入组件使用原选程序。在[兼容检查](../src-tauri/src/agent_install.rs)前和[事务取得写锁](../src-tauri/src/meta_store.rs)核完原登记后复核路径。原先别名改指时可能检查一个程序、登记另一个。隔离实验中，等待清单、连接、事务写锁或读取原行后改指的四例现在均未写入。33 项通过，保留有效别名及同一路径的正常内容更新。使用临时文件、真实互斥锁及提取代码，模拟探测和数据库，未证实操作系统使用时的原子性、完整编译和实机。
- [首次工作位置](../src/components/AgentSetup.program-flow.test.tsx)。隔离浏览器从全部 Agent 选择 OpenCode，首次位置读取失败后直接连接。`0d294acc9` 模拟连接成功却未读取对应工作设置。修后沿恢复位置读取一次，连接一次。切换位置或暂时离开时，迟到结果不再替原操作连接。未验真实登录、模型和安装版。
- [停止连接测试](../src/runtime/agent_preparation.test.ts)只作用原连接和原轮。隔离浏览器中，`0d294acc9` 测试通过后在同一对话继续，下一轮等待回答时，准备页出现下一轮正文和停止测试按钮。点击或使准备失效都会取消下一轮。现仅显示原测试结果，两条路径都没有发出取消，原测试仍在等回答时可停止。重连、同标识替换及接纳迟到另有受控回归。停止后仅报错误或未确认原因时保留未知。模拟系统接口，未验真实服务。
- 用合成目录和连接接口在隔离浏览器对比。四个选项中原先不见的 OpenCode 现在排首位。两份本机程序选第二份，只调用对应路径一次。仅找到 Pi 底层程序时说明还需组件，目录不可用时直接显示官方说明入口。四次关闭准备后草稿和选区保留。[欢迎页](../src/components/EmptyState.welcome.test.tsx)和[安装选择](../src/runtime/agents.install-options.test.ts)保护原操作，换路径或换版须重选。
- 本机直连先核当前程序和兼容性，确认检查进程退出后再保存。[合成接入回归](../src-tauri/src/agent_install/local_connection_tests.rs)覆盖不兼容、改指与重新选择。Pi 组件安装按[原声明](../src-tauri/src/acp_client/companion.rs)核显式选择和候选。路径对照仅测提取的函数及合成环境。未核新候选的正式安装、真实服务、Pi SDK 或两端完整旅程。

**主线与候选分开。** 历史正式版核过目录更新失败后显示原缓存和时间，移出对象保留登记及历史。[正式摘要](evidence/2026-11-17-baseline-alignment/summary.json) · [原正式复验](evidence/2026-11-16-cycle12-retire-kimchi/README.md) · [正式观察](evidence/2026-11-17-cycle12-models-and-sigit/README.md#正式安装与-21-家目录)。[启动入口回归](../src/components/AgentListStartupError.test.tsx)只覆盖首次清单失败后的受控重试。

**Mac 本地试用线。** `bdc40897e` 隔离空库离线重试及设置往返保留原稿。`97de77bed` 试用版入口刷新目录缓存，已选 OpenCode 保持。另有空库接入层选 2.2.7 并读合成文件实答的记录，非安装版全新下载。恢复联网、首次下载安装、多个程序切换及失败回退仍缺同次验收。本机记录见 `cc2c79232` 的本项，未合入。Windows 目录刷新与内置下载见 [H18](#h18)。

<!-- /task-current -->

<!-- task-current: ARCH-03 -->

### ARCH-03

2026-11-11明确普通/安全env输入已随92e052a67安装。普通值仍按原值保存，不宣称系统凭据保护，不按名称自动迁移；安全值只进系统凭据，登记/pending只保留引用与非秘密归属。跨区重复、保留标记和非法值拒绝；失败发布/清理可恢复，缺失安全引用阻止启动而非沿用继承账号。定向与完整工程检查通过；Mac自有合成值的真实系统凭据登记、读取、移除另以1项显式测试通过，临时SQLite只存标记。正式1280×820界面已验遮蔽、跨区重复/保留值错误、三项滚动、Tab/Shift+Tab、暂存重开及放弃清空；程序留空，未登记真实Agent。正式成功添加/后端失败、原编辑/初始化完整条件仍待验。[本批范围](evidence/2026-11-11-reviewed-reliability/README.md)。

<!-- /task-current -->

<!-- task-current: ARCH-08 -->

### ARCH-08

**Codex 的三次历史许可均已用，新请求仅恢复本轮获准的 macOS 官方只读范围。** 见[活动计划](../plans/active/alpha-integration.md#当前执行位置)。当前零发送核对入口和工作区可写对话都不能证明只读实发。 [现行依赖](#第-12-周期待配合)与 [NEW-24](#能力与验证范围)区分独立入口、准备页、新建与同 ID 冷开。失败尝试的厂商接纳和用量未知，不能补发。

- 11 月 21 日，旧入口 1.13.1 [单次实答](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#codex-单次首答与实际权限)，6 Astra / Ultra，实际工作区可写，严格只读未通过。
- 11 月 22 日，0.171.0 独立临时对话沿原账号、原模型只读实答，工具网络关闭。旧 ACP 2.9.0 没有把完整权限交给客户端。[新授权短测](evidence/2026-11-22-cycle12-codex-startup-and-route/README.md#用户批准的新短测) · [官方回执缺口](evidence/2026-11-22-cycle12-codex-startup-and-route/README.md#正常入口还缺的官方回执) · [同连接、路由与诊断](evidence/2026-11-22-cycle12-codex-startup-and-route/README.md#新版账号只读与路由)
- [准备页检查](evidence/2026-11-22-cycle12-codex-formal-setup/README.md)与[正式 App Server 新建及同 ID 冷开](evidence/2026-11-22-cycle12-codex-daily-storage/README.md)均为零发送。后者沿独立 Codex 目录、原账号和工作区，每次由同一官方连接核到 OpenAI 6 Astra / Ultra、文件只读、工具网络关闭和用户审批。普通发送、在途实际权限、停止、重启续答与统一 Responses 未整体验收。原 ACP 历史及索引保留。

**Pi 独立程序的版本要求。** [#215](https://github.com/KPGH-FJ/farfold/pull/215)（`0183f1e0f`）在 Windows 准备 pi-acp 0.0.36 时先遇到 [npm 安装问题](https://github.com/KPGH-FJ/farfold/pull/216)，未走到独立程序安装。在隔离样本中，原准备规则也未识别此版本的要求。按官方 [0.0.36](https://github.com/svkozak/pi-acp/blob/v0.0.36/README.md#prerequisites) 核 Pi 0.99.0 起，保留 [0.0.34](https://github.com/svkozak/pi-acp/blob/v0.0.34/README.md#prerequisites) 的 Pi 0.81.0 起。两种登记入口与清单不符、未知版本及非官方来源的保护见[安装回归](../src-tauri/src/dependency_install_tests.rs)。版本对照只覆盖准备条件。实际安装、Pi 自有服务配置、真实回复和续接分别待验。

**其他接法的历史分项。** 仅覆盖各自安装与所选配置。

- 11 月 21 日 [OpenCode 与 Copilot](evidence/2026-11-21-cycle12-s1-s2-restore/README.md) 复用小米 Messages 及 Atria Responses 取得实答，原配置冷开零自动发送。[Goose 401 后原对话明确恢复](evidence/2026-11-22-cycle12-goose-recovery-and-codex-readonly/README.md#goose-原失败对话恢复) · [API 兼容性](evidence/2026-11-22-cycle12-sdk-and-goose-isolation/README.md) · [Kilo 服务覆盖条件](evidence/2026-11-22-cycle12-codex-kilo-service-route/README.md#kilo-同一进程的最终地址)。Kilo 未证实际请求地址绑定，Dirac 合成密钥有持久化风险。
- Claude 用户自行配置的[小米 Messages 实答](evidence/2026-11-18-cycle12-claude-mimo/README.md)和[订阅、Console 终端取消](evidence/2026-11-22-cycle12-official-return/README.md#claude-官方终端取消)都有证。托管 Messages 交接失败及后续受控模型列表见[官方跟进](evidence/2026-11-22-cycle12-official-return/README.md#claude-官方-messages-凭据交接)，不能认定两种正式登录或托管交接通过。
- 其余账号预检、登录返回和服务异常见[逐家回执](evidence/2026-11-20-cycle12-s1-s2-followup/README.md) · [Grok 与 fast-agent 首答](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#grok-build-与-fast-agent-首答) · [取消与恢复](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#官方终端返回及恢复) · [换源失败](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#换源取消与服务测试失败恢复) · [Amp](evidence/2026-11-16-cycle12-account-retest/README.md#amp-原对话冷开和续答) · [Cursor](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#cursor-打开超时后的账号恢复) · [Cline](evidence/2026-11-20-cycle12-draft-discovery-followup/README.md#cline-在启动账号授权前取消) · [Devin 独立草稿](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#devin-免费账号可用模型首答)。Gemini CLI 和 Antigravity 实际登录与授权仍暂缓。
- 账号变化使旧模型读取及打开失效，移除前核原连接，服务版本变化后拒绝使用新密钥。[交接受控回归](../src/components/useNewConversationCheck.test.tsx) · [移除确认](../src/components/AgentRemoveDialog.tsx) · [密钥回归](../src-tauri/src/credentials/tests/diagnostic_revision_tests.rs)未覆盖真实换号、退出或计费。

<!-- /task-current -->

<!-- task-current: ARCH-44 -->

### ARCH-44

**停止与工具终态分开判断。** 历史 macOS 对照只证明各自版本、配置与样本。停止须核原请求、命令及子进程确已退出、其他任务不受影响，并另核同一工具的官方结束回执和冷回放。未取得确切回执时保留未知。

- **委托终端。** fast-agent 0.10.1 经两层审批后由 Farfold 逐命令执行。[批准](evidence/2026-11-15-cycle12-fast-approved/README.md) · [拒绝未执行](evidence/2026-11-19-cycle12-fast-delegated-denial/README.md) · [停止 A 且 B 独立完成](evidence/2026-11-19-cycle12-fast-terminal-exit/README.md) · [同 ID 冷回放](evidence/2026-11-19-cycle12-fast-terminal-exit/README.md#更新后重开同一停止样本)。Farfold 命令退出与原 Agent 工具实时终态不同，后者仍未知。其他自管工作和终端接法不在此许可内。
- **前台与后台。** [OpenCode 与 Goose](evidence/2026-11-17-cycle12-stop-delivery-approval/README.md) · [Goose 同目录](evidence/2026-11-20-cycle12-goose-same-folder-stop/README.md) · [Claude](evidence/2026-11-18-cycle12-claude-pair-stop/README.md) · [CodeBuddy](evidence/2026-11-18-cycle12-codebuddy-registry-stop/README.md) · [Kilo 与 Devin](evidence/2026-11-17-cycle12-four-agent-control/README.md) · [Pi](evidence/2026-11-17-cycle12-pi-history-scope/README.md#pi-本机任务双前台停止和冷续答) · [Cursor](evidence/2026-11-15-cycle12-followup/cursor-foreground-pair-2026-11-16.json) · [Mistral Vibe](evidence/2026-11-17-cycle12-approval-and-lf/README.md) · [Cline](evidence/2026-11-20-cycle12-cline-shared-folder/README.md) · [Qoder](evidence/2026-11-16-cycle12-eight-check/README.md#qoder-停止及发送名额)有只停一侧的分项。后台结果另查[Claude 与 OpenCode](evidence/2026-11-19-cycle12-official-background-stop/README.md) · [MiniMax](evidence/2026-11-19-cycle12-minimax-077/README.md) · [原失败](evidence/2026-11-18-cycle12-goal-reconciliation/README.md)。不从前台成功推断后台任务已停。
- **过程与结果不一致。** [Kilo 中止显示失败](evidence/2026-11-18-cycle12-kilo-stop-display/README.md) · [Copilot 工具终态缺失](evidence/2026-11-18-cycle12-copilot-grok/README.md#copilot-工具回执) · [Qoder 实时回执缺失](evidence/2026-11-18-cycle12-qoder-stop-receipt/README.md) · [Cursor 回放重新编号](evidence/2026-11-20-cycle12-cursor-denial-replay/README.md#同一工具的原记录与回放) · [Amp 未知](evidence/2026-11-17-cycle12-amp-stop-official-routes/README.md) · [Dirac 审批规则](evidence/2026-11-18-cycle12-dirac-copilot/README.md#dirac-正式入口读取)。Dirac 仅核过原目录读取，撤回是受控 SDK 结果，正式写入缺作用域和变更保证。
- **拒绝与重开。** [三家 Bash 未执行](evidence/2026-11-19-cycle12-approval-denial/README.md) · [Claude 保留拒绝原因](evidence/2026-11-19-cycle12-approval-denial/README.md#claude-单次拒绝冷回读) · [Qoder 只回放失败](evidence/2026-11-19-cycle12-approval-denial/README.md) · [CodeBuddy 原步骤未知](evidence/2026-11-19-cycle12-approval-denial/README.md#codebuddy-单次拒绝冷回读) · [Grok 双卡隔离](evidence/2026-11-19-cycle12-grok-approval-isolation/README.md)。不把单次拒绝推及其他工具。
- **断线副作用。** [Mistral 重开可再推理](evidence/2026-11-20-cycle12-mistral-queue-recovery/README.md#官方入口与复验条件) · [Goose 独立工具组](evidence/2026-11-20-cycle12-goose-orphan-recovery/README.md) · [Devin 脱离后自然结束](evidence/2026-11-20-cycle12-native-entry/README.md)。未具备安全读取、精确回收及原工具状态的官方条件前，不能靠重开旧工作或重发制造确认。其他待配合事项见[逐家依赖](#第-12-周期待配合)。

<!-- /task-current -->

<!-- task-current: ARCH-35 -->

### ARCH-35

2026-11-12核。官方上下文容量、单条消息用量和累计输入/输出已接共用呈现，原详情保留；累计输入/输出分别采用官方报告，不相加冒充总值，不按字符估算、不改预算或猜费用币种。新完整报告替代旧累计提示，标准上下文更新不误擦；零与缺失分开。c68空对话0/1,000,000的正式分项保留；本轮所选Goose原对话正式显示累计输入49,537、输出1,369，累计总值明确「尚未提供」，正常退出冷开后仍如此。费用0 USD只来自官方明确单位报告，不从无单位累计字段推断。[正式分项](evidence/2026-11-12-cycle4/formal-summary.json)。

本批受影响测试、完整工程与独审通过；其他Agent、更多字段变化/缺失组合和费用完整追溯仍未全验，不宣称节省token或模型能力改善。[实现与检查](evidence/2026-11-12-cycle4/README.md) · [原进度](maintenance/2026-11-11-task-current-source/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: ARCH-36 -->

### ARCH-36

Goose 旧正式 091 的 compact 及同对话代号续接只证明命令与结果。所核手动路径缺可辨识的专用开始和终态，不能由文字、用量或普通请求结束推断整理成功。Mistral 由带身份的工具活动回报，所核 Codex 和 Claude 版本有专用活动。完整开始、成功、失败、取消和上下文变化仍未齐，保留 [NEW-24 权限和登录限制](#第-12-周期待配合)。不自建摘要或改写历史。[官方接口与实际边界](evidence/2026-11-12-cycle4/compaction-boundary.json) · [原进度与旧实测](maintenance/2026-11-11-task-current-source/previous-progress.json)

<!-- /task-current -->

<!-- task-current: NEW-29 -->

### NEW-29

共用层按连接与活动标识保护发送、配置、共享维护和生命周期。回放、重复终态和未知活动的保护有受控分项。Mistral 的两项旧实测不覆盖全部忙态变更，Goose 缺专用终态。完整整理、失败取消、断线与迟到回执、请求结束后仍活动及后台共享保护未验齐。保留原稿与暂停队列，不自动重发。[相关官方条件](#arch-36) · [本轮边界](evidence/2026-11-12-cycle4/compaction-boundary.json) · [完整原进度](maintenance/2026-11-11-task-current-source/previous-progress.json)

<!-- /task-current -->

<!-- task-current: H04 -->

### H04

12 月 9 日源码候选修正「移除接入」附带卸载时误删仍在使用的配套程序。当前启动命令、参数或已保存环境变量仍指向所选目录时，先保留原程序、接入和连接。浏览程序清单仅核对普通路径；明确卸载时才能核对受保护的值。临时 SQLite、真实临时文件及受控凭据对照覆盖两个卸载入口、读取失败、正常删除与仅移除接入。正式安装版待复验。

2026-11-11补新安全env的删除与重置归属：先清准确凭据再删登记；失败保留引用/待清理记录供重试；普通env不触发孤儿凭据清理。卸载保留被普通/安全目录或PATH片段使用的程序，读不到安全值时保持程序；单独卸载与清数据互斥。临时目录/SQLite及假凭据的正反例通过，Mac真实系统凭据的自有单项移除已另验；正式完整重置、中断恢复及整项仍开放，未执行生产清库。[本批范围](evidence/2026-11-11-reviewed-reliability/README.md)。

**移除时保留已改为当前选择的程序。** 用户勾选旧程序后，若它已成为当前程序、已从清单移除或已不允许卸载，确认会保留接入和程序。若另选了退出账号，先核对最新程序清单。受控 Chromium 验证了清单变化、读取失败及原选择仍有效五种情况。真实临时 SQLite 与安装目录中，重新选中的文件、两份清单及原接入均保留，明确选中的闲置版本仍可卸载。正式安装与真实账号未操作。 [移除确认](../src/components/AgentRemoveDialog.tsx) · [程序清单](../src-tauri/src/installations.rs) · [移除命令](../src-tauri/src/agent_install.rs)

<!-- /task-current -->

<!-- task-current: P39 -->

### P39

2026-11-11核。共用清单分项已实装。Codex所选官方技能清单可区分项目与额外目录，范围变化使旧报告过期；Goose正式全部工具17项、developer范围5项，切换范围不自动读取，旧报告保留原范围。扩展配置报告返回7项，官方未给的来源与连接状态保持未知。第十一批回执后焦点丢失已由f92d19505修复并正式复验，保持「重新读取」、Tab双向回绕及Escape归还；e1762610b正式复验仍保持并提供动态结果提示。仍缺其他Agent、清单完整性及其余正式长等待/失败/取消组合；具体结果句读屏见P45，配置采用与连接调用见P41。 [Codex技能范围](evidence/2026-11-03-conversation-controls/control-formal-summary.json) · [清单与范围](evidence/2026-11-10-stage2-tenth-batch/README.md) · [焦点修复](evidence/2026-11-10-stage2-twelfth-batch/README.md) · [当前提示与读屏边界](evidence/2026-11-11-stage2-fifteenth-batch/README.md)。

2026-11-12补正式分项。c68所选Codex自有项目技能在审阅后位置失效，确认被明确拒绝且未发配置修改；恢复原字节后重新查询仍启用，重新审阅后关闭，再查仍启用。699b所选Goose外部变化报告可完整审阅本样本8项保存设置，接纳后明确重开读取18项活动工具，撤回自有项后刷新为17项。只证明各自样本，未把配置报告等同实际工具采用；长等待/在途取消、其他来源与清单完整性仍开放。[技能分项](evidence/2026-11-12-cycle4/skill-recovery-summary.json) · [本轮正式分项](evidence/2026-11-12-cycle4/formal-summary.json)。

<!-- /task-current -->

<!-- task-current: P40 -->

### P40

2026-11-12核。所选Codex官方技能停用、启用、清除偏好与只读核查的既有正式分项保留。c68本轮新增自有项目技能的审阅后位置失效：一次明确确认在配置写入前被拒，原配置字节保持；恢复技能原字节后查询仍启用，再次审阅后直接关闭，后查仍启用。零模型请求，不把确认前关闭称为在途取消或实际采用。[本轮失败/取消分项](evidence/2026-11-12-cycle4/skill-recovery-summary.json) · [既有启停/清除](evidence/2026-11-07-cycle4-management/skill-preference-clear-installed.json)。

完整发现、安装和其他来源的统一管理仍有开发缺口；Mistral管理入口及真实会话归属未落实，Goose来源枚举可能刷新到期Git插件，不能直接接成无副作用只读查询。旧Mistral一次声明/采用窄正例保持，不扩为当前Codex采用或完整管理；当前实际采用、长等待/在途取消和其他Agent仍待。NEW-24 仅恢复本轮获准范围，其他缺账号路径逐项保留。[完整原进度与旧正反例](maintenance/2026-11-11-task-current-source/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: P41 -->

### P41

Goose 当前会话无凭据 HTTP 工具有[Goose实际调用与失败恢复](evidence/2026-11-12-current-session-mcp/saved-editor-summary.json) · [迟到结果与冷启动恢复](evidence/2026-11-12-current-session-mcp/recovery-summary.json) · [空会话读取](evidence/2026-11-12-current-session-mcp/empty-history-summary.json) · [接纳外部变化](evidence/2026-11-12-cycle4/formal-summary.json)。Codex 旧正式版的[停用项配置和取消](evidence/2026-11-10-stage2-fourteenth-batch/README.md)不证明真实调用。[原失败与实现](evidence/2026-11-12-current-session-mcp/README.md)记录未知结果如何阻止该对话加载、发送、分支及相关配置或账号变更。结束原进程后显式核查已保存设置，经二次确认再由用户重开，不自动重放修改，不把接纳当前设置当作原修改成功。

Goose 仅支持无凭据 HTTP 添加，安全接纳限完整可展示的内置或平台项及无凭据 HTTP 公开固定路径。私密地址、未知字段保留待核。程序型和凭据 HTTP、更多设置及 Agent 管理接线有实现缺口。官方修改回执丢失、在途取消等仍未验。[生命周期](evidence/2026-11-11-mcp-lifecycle/README.md#官方mcp生命周期判别)

空mcpServers仍不是撤回；官方增删先改活动状态再保存，单独成功回执或清单不足以确认，list/load也无原子保证。只处理实际受影响对话，不新增全部历史门槛。[原源码边界](evidence/2026-11-11-reviewed-reliability/mcp-restoration.md)。

<!-- /task-current -->

<!-- task-current: P49 -->

### P49

**[普通用户完整登录](https://github.com/KPGH-FJ/farfold/blob/1d29dd1920a0c0311923d2e8570eb9d2249d0c77/docs/evidence/2026-12-14-windows-desktop/README.md#普通用户完整登录)。** #200 的 `5d6ade187`、`208463b6b` 及 #202 的 `59b287fe0` 分别冷开原对话，第四轮中文问题、路径、内容和答复一致，零重发。原生消息文件列表为空，未证实恢复独立附件对象。

**旧版实测。** [#200](https://github.com/KPGH-FJ/farfold/pull/200) Windows 11 x64 安装版 `d3dbd865c`（证据提交 `0546029e5`）仅辅助登录。成功样本已核[三轮历史冷开](evidence/2026-12-14-windows-desktop/README.md#安装版目录刷新与接续)。[第四轮中文附件](evidence/2026-12-14-windows-desktop/README.md#中文附件与查找对照)拼音、切回、预览与回答 738 有证，**第四轮冷开未验**。另一条[首次认证失败](evidence/2026-12-14-windows-desktop/README.md#opencode-首次任务)的请求仍为结果未知，保留且禁止重发。

- 原包会话查找仍能展开思考，已加载正文搜索及回答复制仅限所测样本。未安装 [#202 的呈现修正](#arch-34)。
- [H18](#h18) 菜单已改，实际打开目录失败。[P47](#p47) 通知设置读取失败，未送达，点击受阻。进程退出后点击旧通知未验，当前没有冷启动定位支持。该包仅有辅助登录结果。
- 按 [Windows 场景](specs/infra-journeys.md#ac-windows-01)分端核安装身份、文件与网页、权限、通知、冷开及恢复。历史 [WebView2 受控分项](evidence/2026-11-15-cycle9-desktop/README.md)与[工程检查](evidence/2026-11-05-windows-full/README.md)没有覆盖本包完整桌面操作、UNC 和重解析路径。

<!-- /task-current -->

<!-- task-current: H18 -->

### H18

**原版实测与未覆盖范围。** [#200](https://github.com/KPGH-FJ/farfold/pull/200) 的 `8848c00d5` 在 Mac 和 Windows 同一普通用户分别隔离原库，由正式应用创建空库，完成无关联对话的工作树归档、冷开与原位恢复。原分支、提交及三类文件摘要相符，原库已换回核对。Mac 还核到同名占位拒绝覆盖。原库里的无目录保留稿仍会拦截归档。带关联对话的完整交接待验。

**草稿位置核查。** 无法判定未发送内容的位置时，原归档保护保持不变。先核对新对话的当前草稿。如有保留的草稿，输入列表显示的“尚未选择”也能找到未选工作位置的条目。搜索仍会匹配正文、附件名和路径，需逐项核对。[搜索回归](../src/components/PreservedDrafts.feedback.test.tsx)和[归档拦截](../src/components/WorktreeRecycleReview.test.tsx)仅覆盖受控界面，未改动旧稿。

**H14 归档前的位置被占用。** 工作树清单还没显示时，从旧对话进入，原位置若已被同名目录占用，旧版会在那里尝试读取历史。[真实 Git 与离线程序](../src-tauri/src/acp_client/cold_history_open_tests.rs)复现了占位目录中的初始化和读取。候选在取得读取名额后、连接前核对库内归档记录，读取启动期间防止同一时间移动目录。原路径改为指向另一目录时，[切换到已加载对话前](../src/runtime/sessions.work-directory-error.test.ts)也要核原位置。归档中的原位置和子目录拒绝读取，旁边的同名前缀目录不受影响。清单无法核实时保留内容并说明原因。排队期间归档、恢复后再读同一对话和普通别名已经受控复验。实机带对话的归档、占位与恢复仍待核实。

在 Windows 的 `8848c00d5` 上，两次准备均约 10 秒显示未确认，查明尚未创建后各继续一次，各只生成一棵树。第二次继续后约 65 秒见 Git 登记，约 83 秒见就绪。`575195b34` 合读六个布尔设置。正式版实测准备约 13 秒时已显示未确认。重查证实尚未开始后，继续一次，约 33 秒见登记、50 秒见两份文件、58 至 74 秒之间界面显示完成。原仓、分支、提交和文件相符，冷开时手动重查约 6 秒内确认同一结果。两次采样不同，不从单次时长推算提速比例。

**创建复核后的重复提示。** Windows `575195b34` 已按原操作确认创建完成，再次启动又要求重查，退出仍需确认。候选在[读回记录](../src-tauri/src/worktrees/storage.rs)时只移出已明确复核成功，且原请求、目标、分支、提交和已保存的目录身份与同次清单观察一致的创建待办。再用位置时，只有已复核的结果可随完全相同的核查记录更新。位置下次启动仍待核，不能复用旧编号重新启动。[首次重开与反例](../src-tauri/src/worktrees/manager_tests.rs)保留未关联、仅查位置、取消、旧格式和身份变化保护。[Windows 再次复核](../src-tauri/src/worktrees/create_windows_tests.rs)若原分支不符，需记录为未知。原位置的使用和危险操作仍按各自条件核实。

**准备迟到。** [受控复现](../src/components/WorktreeDialog.observation.test.tsx)中，自动启动期限已过但准备仍能在第 12 秒返回，原流程会取消可恢复的准备。候选要求原窗口先重新核查同一操作，再由用户单独确认。取消、原窗口失效或启动结果未知时，迟到的准备不再开启创建。同一次取消仍在等待时，连点不重复派发。未知后可先查状态，再主动取消。[轮询回归](../src/runtime/worktree_polling.test.ts)区分等待手动核查和已经请求启动。启动前用[新快照核对原身份](../src-tauri/src/worktrees/create.rs)，保留分支、目标、父目录与检出复验。Windows 每次复验[合读九个固定设置](../src-tauri/src/worktrees/git_source_checkout_inputs_windows.rs)，重复、别名和无值项交 Git 单读，确认合读输出超限并安全收尾才逐项重读。[真实 Git 对照](../src-tauri/src/worktrees/checkout_settings.rs)核取值和启动次数。

**Windows 安装版 `d41341e3a`。** [双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/51928495993/attempts/1)通过。准备开始约 44 秒时核实后台已准备好，约 50 秒时界面仍显示结果未确认。未测到后台完成的确切时刻。手动重查后确认继续一次，约 37 秒见两份文件齐全，42 至 49 秒间界面显示完成。只从所选的较早提交创建一棵工作树，未混入后续提交和未跟踪文件。首次重开核查原操作，明确选择后空稿才切换位置。再次重开保留位置，已确认的创建退出待办，使用前仍需核查。正常退出无旧操作拦截。原稿、队列和原材料保留。一次会话准备，未发消息，未覆盖实际任务执行目录。单例不证明稳定提速。

**准备应答丢失。** [原生等待](../src-tauri/src/worktrees/request_wait.rs)到期后后台仍可保存结果。候选在原窗口有限次读取清单，只提示[同一操作和目标的有效准备](../src/runtime/worktree_creation_observation.ts)，不重新准备或启动。手查或刷新得到的新结果优先。同一操作有冲突时撤销继续资格。只有原窗口再次核查后才能单独确认。未保存的失败仍需手查，原窗口关闭后可请求停止。[超时和交错回归](../src/components/WorktreeDialog.observation.test.tsx)已核。

**Windows 安装版 `c0e4e2f63`。** [双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/51946255155/attempts/1)通过。普通用户原位更新。在独立阅读馆材料中，约 14 秒见结果未确认，约 22 秒自动提示准备完成、尚未开始创建。未刷新，约 50 秒时无新分支或目标。手动核对原操作、目标、分支和起点，明确继续一次。约 37 秒见两份材料齐全，44 至 48 秒间界面显示完成。只有一棵新树，来自选定的较早提交，未混入后续提交和未跟踪文件。原草稿位置未自动切换。首次冷开重查确认完成，再次冷开无重复待办，使用前仍需核查位置。三次正常退出，三份回执复核通过。没有发送消息。已核自动提示与显式继续，创建仍慢。未在该版本实测中途停止。

**创建期间请求停止。** [准备和启动复查](../src-tauri/src/worktrees/manager.rs)过去可能继续发起后续 Git 读取，准备尚未退出就标明停止。候选把同一操作的停止请求传给源、分支和检出准备，在 Windows 预留目录后的登记前也核实。收到请求后先显示正在停止，后台退出后再核结果。已留下痕迹时保留目录和未知结果，不清理、不自动重试。已确认停止请求后，[手查](../src/components/WorktreeDialog.observation.test.tsx)和[自动查询](../src/runtime/worktree_polling.test.ts)只观察同一操作，旧停止按钮不能再派发。按[Git 子进程之间的受控测试](../src-tauri/src/worktrees/create_cancellation_tests.rs)分别核平台。下列实装只在准备过程中命中停止，登记前后的竞态和实际运行中停止另核。

**Windows 核对仓库位置。** [同一次观察](../src-tauri/src/worktrees/inspect.rs)中，原先分别启动四次 Git 核实是否为裸仓库、根目录、Git 目录和共用目录。候选用[一条固定查询](../src-tauri/src/worktrees/read_policy.rs)读取这四项，仍逐次核实原目录身份。不同阶段不共用结果，`46eb14fd4` 的配置检查仍分别读取。位置核查也用于冷开、归档、恢复和移除前检查。[对照用例](../src-tauri/src/worktrees/layout_tests.rs)覆盖原查询、空仓库、主树、关联树及不完整的输出。Mac 仍分别读取。减少的是这一步的启动次数。

**Windows 打开仓库时的配置检查。** 上述版本每次打开仓库又分别检查自定义工作目录和裸仓库配置。新修订仅在[打开上下文](../src-tauri/src/worktrees/windows_git.rs)时用[固定参数](../src-tauri/src/worktrees/read_policy.rs)合读这两个配置。普通配置由两次变为一次，重复或别名布尔值仍交 Git 判定。出现自定义工作目录即拒绝。仅在标准输出确认超限时重新分项读取，可能多启动一次。保留取消、目录和程序复核，不跨阶段缓存。合成仓库对照已核，Windows 正式版耗时待验。

**Windows 安装版 `46eb14fd4`。** [双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/52030557864/attempts/1)通过。普通用户在第一份材料准备约 5 秒后请求停止，约 1 秒内见按钮禁用并等待结果，约 9 秒后已见取消。约 115 秒的采样中未见目标或分支文件，退出和再次启动后仍未见目标。第二份材料约 11 秒显示结果未确认，约 19 秒已自动提示准备完成。目标尚未创建。核查原操作并明确继续一次后约 32.5 秒见两份文件齐全，约 47 秒已见完成。只生成一个目标，分支与选定起点相符。首开复核通过，再开没有重复待办，使用前仍核位置。原稿未切换。样本和观察时点不同，未证实整体提速。

**归档与恢复。** 同版原库四份保留稿中有一份未登记工作位置，归档确认如期禁用。在同一用户下隔离原库，正式应用自建空库。无关联对话的新工作树归档、冷开和恢复成功，改动、未跟踪、忽略的文件均在。六个文件、分支和提交复核一致。原库换回时逐件一致，冷开后逻辑摘要仍一致。未实测同名冲突和带关联对话的归档。

**结果未知时的提示。** 上述准备超时时，[面板](../src/components/WorktreeDialog.tsx)在顶部和操作卡重复显示同一句。修订保留顶部警报，只略去与它完全相同的摘要。保留操作标题、其他提示和重新核查入口。[无原检查的对照](../src/components/WorktreeDialog.test.tsx)与[准备迟到](../src/components/WorktreeDialog.observation.test.tsx)已核。

**Windows 安装版 `1ed929e80`。** [双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/52058227703/attempts/1)通过。准备时请求停止后，约 115 秒的采样未发现目标或分支文件。换仓库创建时，约 13 秒见结果未确认，约 18 秒已自动提示准备完成，未开始创建。核查后明确继续一次，约 30 秒两份文件齐全，约 44 秒时已见完成。文件与所选起点一致，未带入当前分支和未跟踪的其他材料。首次冷开复核通过，再开未重复要求确认，原稿位置未切换。样本有限，仍不能判断整体提速。

**取消后重选和等待提示。** 同版未再重复相同原句，但超时警报旁仍有近义长标题。取消后重新选好仓库，约 83 秒后仍要求重选。修订保留完整警报、核查和停止入口，标题只提醒保留位置。仅当上次创建已确定取消或失败、当前草稿未变且重新检查通过，才把原结果标为上次创建并收起旧指引。未改动停止、创建或归档逻辑。[状态切换](../src/components/WorktreeDialog.observation.test.tsx)和[未取得回执](../src/components/WorktreeDialog.test.tsx)已受控核查，修订待实装。

[Windows 场景](specs/infra-journeys.md#ac-windows-01)的修正已随 [#200](https://github.com/KPGH-FJ/farfold/pull/200) 合入，以下限原受测版本。`30fcc37ea` 与 `d3dbd865c` 的产品路径一致，至 `5d6ade187` 仅调整 [P47](#p47) 提示顺序。`a55e6825f` 将 Windows 归档和恢复的只读预检等待延至 60 秒。按[分版记录](evidence/README.md#本轮分候选实测)核对。

- [#200 分版实测](https://github.com/KPGH-FJ/farfold/pull/200)中，`e170d53ea` 在 Windows 保护原稿，另在可核清归属后正常归档、重开和恢复，三类文件摘要不变。另建工作树时检查超时，重查确认未开始。`b5893a817` 仅纠正已确认失败时的提示，仍须复验创建。
- `5d6ade187` 在 Windows 两处菜单均打开目标目录。准备超时后核实未启动，明确继续一次，仅创建一树。归档预检失败，文件未移动。Mac 创建一次、冷开重查成功。
- `208463b6b` 在 Windows 再核两处目录。归档首次被草稿保护拦下，经授权临时选定合成源仓库后归档、冷开及原位恢复成功，三类文件一致，原稿和选择复原。Mac 两版均只核到归档保护，未验正常归档恢复。

**旧版对照**

- [托管机](evidence/2026-12-14-windows-desktop/README.md#创建归档恢复) `e9b599ee6` 已复验归档材料解析修复及恢复冲突保护。Windows 11 [同机复验](evidence/2026-12-14-windows-desktop/README.md#同机复验) `9c3b3a34a` 在准备超时后重新核查并确认一次，创建、归档、冷开和原位恢复通过。仍慢，仅临时 Git 路径。常规启动发现 Git、删除和工作树关联真实对话未验。
- 同包普通用户另验[正常目录的真实读写、续问与对话归档恢复](evidence/2026-12-14-windows-desktop/README.md#opencode-独立样本)。内置下载中断，独立下载与目录刷新不能证明内置安装已恢复。
- `d3dbd865c` [同版重装和菜单](evidence/2026-12-14-windows-desktop/README.md#工作位置文案同机复验)通过。两处显示文件资源管理器，打开目录均被拒绝。原目录和结果文件仍可读。该包仅验辅助登录，根因未定。[通知](#p47)、[第四轮冷开](#p49)分列。
- [#201](https://github.com/KPGH-FJ/farfold/pull/201) 已合入的是工程工具修正。旧 [工程失败](https://github.com/KPGH-FJ/farfold/actions/runs/48723521693) · [打包摘要失配](https://github.com/KPGH-FJ/farfold/actions/runs/48724421144) · [15 项失败](https://github.com/KPGH-FJ/farfold/actions/runs/48729303091) · [修复复验](https://github.com/KPGH-FJ/farfold/actions/runs/48750144832)均按原版本解释。[受控安装卸载](https://github.com/KPGH-FJ/farfold/actions/runs/48733165767) · [合成升级](https://github.com/KPGH-FJ/farfold/actions/runs/48003258964) · [测试签名](../scripts/sign-update-metadata.mjs)不能证明真实升级迁移、交互卸载或公开更新。

<!-- /task-current -->

<!-- task-current: P47 -->

### P47

**快速切换对话。** 在 `ef0d88dd1` 的受控检查中，旧页登记迟到可挤掉新页，另一对话的新审批因此没有提醒。关页后也可能留下旧页登记。现由[主窗口](../src-tauri/src/desktop_notifications/approval.rs)按顺序接收登记，关页先到也不能复活。同一窗口仍须核对原审批和当前对话。[通道测试](../src/runtime/desktop_notifications.channel.test.ts)覆盖旧页没有回执时新页仍可提交一次。此次未验真实横幅。下述 Windows 审批在切页前就已到达，不能归因此处。

**双端真实任务。** `575195b34` 的两端均在原服务完成一次提问、一次审批拒绝。Mac 核到提问及另一对话审批的系统展示和音频回传，未核系统点击。Windows 提问横幅点击回到原问题，声音未单独核清。审批比切往另一对话早约 1.6 秒到达，诊断显示应用按前台跳过，未提交系统，跨对话横幅、声音和点击仍缺证。两端拒绝后原卡关闭，另一对话未发稿保留。重开只加载原对话，未见重复审批。Windows 在原工具输出可见拒绝原因，不能当作整轮停止。两端均未命中系统异步检查期间撤回。

**Windows 先切到另一对话。** 12 月 27 日，[`46eb14fd4` 的双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/52030557864/attempts/1)通过。Windows 安装版沿原 OpenCode 和 MiMo 服务核对两份独立的会务材料。发出一次请求后约 0.6 秒切换，核对结果正确，另一对话未发稿仍在。两次读取都完成，协议记录没有审批请求。普通文件未触发审批，不能据此判断提醒是否遗漏，也未验证横幅、声音、点击或撤回。未补发，应用提醒选项已恢复。

**提醒是否仍能操作。** 在 `8848c00d5` 上复现，重复或无效的审批选项、正在停止的提问也能保留提醒，浏览器读取申请已作答仍可能迟到。候选按[实际可选择项](../src/runtime/desktop_notifications.channel.test.ts)和[同一会话内的浏览器决定](../src/runtime/sessions.browser-attention.test.ts)撤回。停止未确认时仍允许拒绝提问。浏览器结果未到时继续保护原请求，不能据撤回提醒推断已批准。

该版真实提问在 Windows 核到横幅、系统音频回传和点击回原卡片。Mac 能回答，未取得提问提醒。两端另一组查资料任务均未出现审批卡，无法据此判断审批提醒、拒绝或系统队列撤回。首次使用和运行中旧通知点击仍按适用条件复验。Windows 退出后无残留时，点击记未验，不为此重发。冷启动定位未承诺，误操作仍阻断，见[首版阻断条件](development-delivery.md#首版阻断条件)。

**后台审批已决定。** 在 `66138a4a3` 上复现，已提交的后台提醒在用户作出可撤销决定后仍可能等待派发。现在无论前后台，原审批待处理、尚无决定、连接有效且仍有选项时才保留提醒。[通道回归](../src/runtime/desktop_notifications.channel.test.ts)核到同一次提醒撤回，撤销决定后没有重发，迟到结果不覆盖撤回原因。在 `b4f3b8626` 续核，决定后撤销若发生在读取偏好或登记前台页面期间，迟到结果可能让旧提醒再次具备派发条件。现从等待开始沿同一待处理集合保留失效结果。未进入提交的提醒不向系统发撤回指令。受控前后台对照均未调用提交，正常请求只提交一次。等待和已提交尝试共用原有容量上限，满额时保守抑制。系统检查期间的实机时序仍缺证。

**停止期间的审批提醒。** 在 `698a93d8f` 上，停止中或结果尚未确认时，审批卡已禁用，后台仍可能对这条审批发出提醒。[三组受控反例](../src/runtime/desktop_notifications.channel.test.ts)核到读取偏好期间停止、提交后等待结果时停止、停止未确认后才收到审批。修后未提交的失效提醒不再提交，已经提交且仍在等待的只按原序号请求撤回一次。保留审批卡和原恢复路径。另一条对话即使审批编号相同也正常提醒。未验证真实系统队列撤回和横幅。

**同次撤回与提交超时。** 主 Agent 在 #200 接续 `f7f6ce88e`。已明确撤回同一提醒时，迟到的提交超时或无效回执不再覆盖未派发原因。反向顺序只撤下该次的未知提示，保留其他未确认结果和适用的具体失败。仅超时、撤回未知或已开始派发均不能证明撤回。[前端消息通道](../src/runtime/desktop_notifications.channel.test.ts)及[回执顺序](../src/runtime/desktop_notifications.test.ts)使用模拟系统接口。未改系统派发，实机缺证仍保留。

[#200 受测版本](https://github.com/KPGH-FJ/farfold/pull/200)分开核对。Windows 正常退出后无旧条目可点，退出后点击未验，当前不支持冷启动定位。下列旧包缺审批、提问及意外中断提醒的完整实测。

- `bba215a84` 的 Windows 审批提醒已送达，点击定位后拒绝。未观察同一次审批在系统检查期间失效、未派发提醒被撤回且没有重发。后续 `d117b6363` 只改安装回执测试，受控检查和旧包实测均不能补齐该时序的实机证据。

**撤回原因复核。** 主 Agent 在 #200 原分支接续 `d117b6363`。同一次提醒已确认撤回后，迟到的普通抑制回执会覆盖原因，撤回时新偏好也可能盖掉提交时偏好。[审批和提问](../src/runtime/desktop_notifications.channel.test.ts)、[完成](../src/runtime/desktop_notifications.success.test.ts)及[相反回执顺序](../src/runtime/desktop_notifications.test.ts)合计 9 项原先失败。另 4 项复现撤回请求失败时已知提交或抑制又显示为未知、或遗留本次临时警告。修后提醒前端四份测试 137 项通过。同一尝试保留已确认的结果和原偏好，未改系统派发。

[撤回顺序](../src-tauri/src/desktop_notifications/tickets.rs)用受控等待分别核检查前、等待中、返回后派发前和无撤回，派发闭包调用 0、0、0、1 次。仅在同次系统检查已挂起、原提醒从待派发变为已撤回且返回允许时，最近一次提醒诊断的 `backend.reason` 记为 `withdrawn_while_awaiting_settings`。读取失败和权限拒绝保留原原因。此值只说明应用等待结果期间撤回，不能推断系统内部执行时点或用户收到提醒。已派发后系统拒绝也不会变成未派发。实机 `bba215a84` 已送达点击后拒绝，不能证明同一次审批在系统检查期间失效、尚未派发的提醒撤回且未重发。此项仍缺实机证据。Mac 已用同一用户隔离并还原原库，[归档恢复](#h18)与提醒展示、声音和点击按平台及版本分别核对。

[#200 受测版本](https://github.com/KPGH-FJ/farfold/pull/200)分开核对。Windows 正常退出后无旧条目可点，退出后点击未验，当前不支持冷启动定位。旧包缺审批、提问和意外中断样本，后续审批与点击结果按原 PR 分版核对。

- `e170d53ea` 在 Windows 普通用户桌面从通知中心激活并回到正确对话一次。另一次真实完成横幅尝试未定位。聚焦其他对话时新审批横幅一次，点击回原请求后拒绝。未独立截取回调参数。Mac 共享屏幕时系统抑制展示。
- `1d29dd192` 修改迟到结果提示，真实超时和迟到顺序仍未验。双端手动静音进入系统历史。Windows 原偏好关闭时完成提醒跳过，Mac 系统抑制展示。
- `208463b6b` 的 Windows 实时横幅定位成功，通知中心历史点击失败。已有设置项不能验证首次缺项。Mac 完成提醒提交后因共享显示器被静音，未见横幅，点击未验。
- `5d6ade187` 的 Windows 首次静音测试受阻。系统对照建立设置项后，两次真实完成提醒进入通知中心，点击未定位。Mac 核到许可和提交，送达未证。[前台跳过与实际提交](https://github.com/KPGH-FJ/farfold/blob/5d6ade1870265b7d872f058d1ff08a483a25e7c0/docs/evidence/2026-12-14-windows-desktop/README.md#前台跳过与实际提交)仅有受控回归。

**旧 Windows 安装版失败。** [#200 安装包对照](evidence/2026-12-14-windows-desktop/README.md#测试提醒)中，托管 Windows Server 和 Windows 11 都有读取设置失败。普通用户 `9c3b3a34a` 未提权，仍返回 `0x80070490`。重装 `d3dbd865c` 后静音测试仍读取失败，未送达，点击定位受阻。仅辅助登录。候选的[失败分类与重试回归](https://github.com/KPGH-FJ/farfold/blob/0546029e5f586e20b2a2aaf8872b79410e578f21/src/runtime/desktop_notifications.test.ts)只覆盖受控输入。[Windows 场景](specs/infra-journeys.md#ac-windows-01) · [关联历史](#p49)

**前次草稿中的提醒反馈。** `30fcc37ea` 的产品源码与 [#200 原包](#p49)相同。离线复现较早超时覆盖较新明确失败，`97f80ebc8` 首修又在前台跳过时掩盖后一次实际提交的超时。`276f499c1` 按实际提交序号处理，[相关回归](https://github.com/KPGH-FJ/farfold/blob/276f499c19413778fa6dd4654dfbab446a9abc58/src/runtime/desktop_notifications.test.ts)通过。该版实际送达及点击缺证，原认证失败请求结果未知，禁止重发。

**macOS 分项。** 2026-11-15 正式 0.1.7 / OpenCode MiMo v2.6 Flash。网页审批、颜色提问、在途骤断三类各实际显示一次并播放声音，用户逐项确认听到了，点开均回对应位置。提问和中断有本次同 ID 系统点击回执；审批用本次用户定位及此前对应正式回执。中断新自建对话显示「连接中断，结果未知」。临时开启的提醒和声音已复原，独立持久化核三项全关。[本次正式实听原件](evidence/2026-11-15-cycle7-p47-hearing/README.md)

较早的 [Goose 提示超时](evidence/2026-11-13-cycle7/history-supplement-summary.json) · [OpenCode 系统静音](evidence/2026-11-13-cycle67-closure/README.md) · [真实提问点击](evidence/2026-11-13-cycle67-closure/summary.json)仍按各自样本记录。主动停止不算意外中断。完成提醒见 [P48](#p48)。

<!-- /task-current -->

<!-- task-current: P48 -->

### P48

**完成提醒复测。** `575195b34` 在两端各一次真实任务中按提问选择生成会议通知，日期、三段时间、地点和携带物与材料相符。Mac 核到系统展示记录和音频回传，点击仍缺证。Windows 见横幅、有音频回传，横幅消失后从通知中心点击回原对话。两端重开均保留通知正文和未发修改稿，无重复发送。

**结果未确认时的完成提醒。** `8848c00d5` 的两端真实任务中，Windows 核到横幅、系统音频回传与点击回原回复，Mac 有系统展示记录和音频回传，未核到可见横幅及点击。同版[受控回归](../src/runtime/desktop_notifications.success-channel.test.ts)发现工具明确标为结果未确认时，已有答复仍可能触发完成提醒。候选在该轮结束且工具活动结束时停止本轮完成提醒，重复回执及迟到修正仍更新正文，不补发该轮提醒。在 `a870fc19c` 上另核到发送接纳晚于轮次结束时，重复工具结果与未确认标记之间仍会误报。现从同一轮的结束和工具活动均已收尾处判断，迟到接纳不放行，之前已更正的结果和正常新一轮仍可提醒。真实样本未覆盖这类未知结果。

macOS 正式版的 [显示及点击](evidence/2026-11-10-notification-and-selected-search/README.md) · [冷启动点击与静音证据](evidence/2026-11-10-stage2-eleventh-batch/README.md) 已核后台完成提醒及冷启动点击定位。该次系统静音。[另一次测试提醒](evidence/2026-11-15-cycle7-acceptance/README.md)有用户实听，真实审批、提问及中断见 [P47](#p47)，不补认完成提醒响铃。损坏配置时的[本地定位回归](../src-tauri/src/desktop_notifications/tests.rs)仅覆盖隔离 SQLite。Windows 原包未送达。[#200](https://github.com/KPGH-FJ/farfold/pull/200) 的 `208463b6b` 录到提示音，实时横幅和通知中心点击结果见 [P47](#p47)。实际扬声器听感、系统拒绝、重复终态去重与未派发撤回仍待验。

<!-- /task-current -->

<!-- task-current: P46 -->

### P46

[#200 Windows 11 小屏](evidence/2026-12-14-windows-desktop/README.md#windows-11-客户端)在 `a9afd27f4` 复现 1200×674 普通窗口底部不可见，`f40822e7d` 同机重装与冷开均能进入设置。本轮 `5d6ade187` 在相同可用区重装启动后底部设置可见。`208463b6b` 小屏重装与冷开均能操作设置。`1d29dd192` 仅核底部设置可达。其他缩放未验，主线尚未包含修正。

Mac 正式版在 1920×994、应用缩放 150% 下修改栏宽到 570 后，切换及冷开均保持。900×620、150% 的收起和搜索回焦有证，宽窗实测深色、跟随当时浅色系统及恢复纸白。[栏宽回执](evidence/2026-11-15-cycle7-final-validation/README.md) · [最小窗](evidence/2026-11-15-cycle7-p47-p46/README.md) · [新版主题](evidence/2026-11-15-cycle7-final-validation/README.md) · [重启主题](evidence/2026-11-13-cycle7/interaction-followup.json)

[动态跟随受控回执](evidence/2026-11-15-cycle7-p47-hearing/README.md#系统主题变化补验) · [待发和审批同时出现](evidence/2026-12-12-draft-recovery/README.md#qd-19-待发和审批同时出现) · [命令和文件候选定位](evidence/2026-12-12-draft-recovery/README.md#qd-20-命令和文件候选定位) · [展开待发时停止回复](evidence/2026-12-12-draft-recovery/README.md#qd-18-展开待发时停止回复)限受控结果。系统主题动态切换、正式保存失败、快速连续调整后立即退出及其余尺寸待验证。[系统缩放](#p45)

<!-- /task-current -->

<!-- task-current: P45 -->

### P45

旁白实听及准确播报暂缓。[动态状态与旁白更正](evidence/2026-11-11-stage2-fifteenth-batch/README.md)记录用户撤回首次确认，[后续实听](evidence/2026-11-13-cycle7/history-supplement-summary.json)仅确认部分窗口和按钮标签，未确认精确结果句。辅助功能树或语音活动不代替人耳核对。

- Mac 正式键盘分项见 [正式思考深度焦点与主线](evidence/2026-12-12-draft-switch/README.md#ds-30-正式思考深度焦点与主线) · [正式切回原选择](evidence/2026-12-12-draft-recovery/README.md#qd-24-正式切回原选择) · [正式菜单与切回](evidence/2026-12-12-draft-recovery/README.md#qd-21-正式菜单与切回) · [搜索键盘](evidence/2026-11-10-stage2-tenth-batch/README.md) · [导出与工作树](evidence/2026-11-03-conversation-controls/control-formal-summary.json) · [准备页回焦](evidence/2026-11-05-reliability-stage/formal-summary.md) · [网页焦点及调宽](evidence/2026-11-10-stage2-fourteenth-batch/README.md)。另有 [900×620、应用缩放 150%](evidence/2026-11-15-cycle7-p47-p46/README.md) · [系统显示设置切换](evidence/2026-11-13-cycle67-closure/summary.json)，未覆盖任意 DPI 或全部支持尺寸。
- [小窗审批](evidence/2026-12-12-draft-recovery/README.md#qd-19-待发和审批同时出现) · [停止](evidence/2026-12-12-draft-recovery/README.md#qd-18-展开待发时停止回复) · [屏外快捷键](evidence/2026-12-12-draft-switch/README.md#ds-22-屏外审批与快捷键) · [等待超时](evidence/2026-11-12-current-session-mcp/README.md)仅为受控分项。Mac 中文选词未证，Windows 拼音见 [P49](#p49)。

<!-- /task-current -->

<!-- task-current: P44 -->

### P44

**输入框内的审批组合键。** 光标在输入框时，Windows 的 Ctrl+Enter 与 Mac 的 ⌘+Enter（含加按 Alt 或 Option）曾触发发送、加入待发、准备或选择命令。现在由输入框拦下审批组合键，原稿保留，不代替审批。普通回车和输入法确认分别核对。[输入回归](../src/components/Composer.ime.test.tsx)覆盖应用按键处理。松开主键仍按住回车时依赖 [#210](https://github.com/KPGH-FJ/farfold/pull/210) 的重复按键保护，须先纳入该保护再交付。与 #210 和 #215 十项版叠加仅做隔离验证，原实装版未含本项。两端实际键盘、切换对话及审批卡待验。

正式 macOS 已核 [正式思考深度焦点与主线](evidence/2026-12-12-draft-switch/README.md#ds-30-正式思考深度焦点与主线) · [认证取消及搜索返回](evidence/2026-11-19-cycle12-draft-auth-return/README.md) · [导出原件](evidence/2026-11-15-cycle7-acceptance/README.md) · [隐私操作取消与焦点修复](evidence/2026-11-13-cycle7/interaction-followup.json) · [常用指令和历史读取焦点](evidence/2026-11-13-cycle67-closure/README.md)。没有执行数据清除。历史读取成功与失败均能保持焦点，真实长等待未完整复现。

[同一张卡上的多种授权范围](evidence/2026-12-12-draft-switch/README.md#ds-28-同一张卡上的多种授权范围) · [屏外审批与快捷键](evidence/2026-12-12-draft-switch/README.md#ds-22-屏外审批与快捷键) · [编辑位置及双卡快捷键](evidence/2026-12-12-draft-switch/README.md)仅受控验证。移开焦点、切换对话或卡片失效时不得误投邻卡。WebKit 输入法尾键、模型列表回车有模拟样本，真实双流审批、物理输入法、窄屏及嵌套忙态仍缺组合证据。[旁白与缩放](#p45)

<!-- /task-current -->

<!-- task-current: P43 -->

### P43

Mac 正式版核过[旧准备撤回与最终目录](evidence/2026-11-19-cycle12-grok-approval-isolation/README.md#旧准备撤回的正式复验) · [取消认证回原稿](evidence/2026-11-19-cycle12-draft-auth-return/README.md) · [MiniMax 已确认设置恢复](evidence/2026-11-17-cycle12-file-validation/README.md) · [Goose 首发实测](evidence/2026-11-07-stage1-formal-acceptance/fresh-model-first-send.json)。Grok 旧历史偶发超时根因未定。12 月 9 日浏览器受控测试已核组合输入期间的回车与方向键不会改变模型，未覆盖实机输入法。其余布局、焦点和首发组合见 [AC-INFRA-02](specs/infra-journeys.md#ac-infra-02)。

<!-- /task-current -->

<!-- task-current: H02 -->

### H02

受控启动在回执缺失时停留恢复页，须明确就绪才能进工作区。恢复副本保存要求类型与实际文件位置一致，缺回执不自动重试。旧设置按需读取，损坏的相关值仍拒绝。[恢复入口](../src-tauri/src/storage_recovery.rs) · [恢复页回归](../src/components/StorageRecovery.test.tsx) · [启动恢复回归](../src/components/StorageRecovery.test.tsx) · [工作设置回归](../src-tauri/src/work_policy.rs)

[备份格式复验](evidence/2026-11-11-reviewed-reliability/README.md)已核合法音频及文档未发内容可读取，未知字段仍阻止整组恢复，元数据不提供新文件读取许可。[隔离列表测试](../src-tauri/src/ui_transport.rs)只测传输量，整机启动时间、正式恢复、整库损坏、中断及设备故障仍待验。

<!-- /task-current -->

<!-- task-current: H08 -->

### H08

Mac `4c483863c` 的[正式双对话与单侧停止](evidence/2026-12-12-draft-switch/README.md#ds-24-正式双对话与单侧停止)核实同家双流区间重叠 531 毫秒，取消 A 时 B 继续完成。11 月 15 日 OpenCode 和 Goose 同工作目录并行输出各 360 行，[正式证据](evidence/2026-11-15-cycle8-observation/README.md)限该安装与输出样本。两项不证明同一拟交付候选的跨 Agent 全程隔离。

[缩小窗口后继续在末尾输入](evidence/2026-12-12-draft-recovery/README.md#qd-36-缩小窗口后继续在末尾输入) · [并发输出期间继续编辑长稿](evidence/2026-12-12-draft-recovery/README.md#qd-35-并发输出期间继续编辑长稿)在模拟双流中有证。12 月 9 日受控浏览器另测后台更新不触发前台重复查找、工具输出区收起时不重复序列化。并发输入、实际审批与停止的联合操作、真实输出顺序和长时全系统资源仍缺同版证据。

<!-- /task-current -->

<!-- task-current: H09 -->

### H09

2026-12-12 [#184](https://github.com/KPGH-FJ/farfold/pull/184) 已合入 `3d2ef2984`。Mac 正式版 `cd83411b5` 上 1,000 条历史上翻 850 点，侧栏和「所有对话」返回绝对偏移分别 0 和 1 点，各 5 次，工具折叠各 1 次同样保持。#183 的 850 点跳回原件保留。长思考内部切换仅为旧设计下的历史分项，新要求与已合入修正见 [ARCH-34](#arch-34)。在 #184 浏览器回放 4/4 跳底，正式版也已复现。`59d130a42` 浏览器 4/4 保持原摘要。[#185 交付摘要](https://github.com/KPGH-FJ/farfold/pull/185)已核正式装机和后台流。[切回直接编辑](evidence/2026-12-12-draft-switch/README.md)另测插入点与选区。300 轮暖切 `a04f8ea07` 是独立本地实验，单独对照，未合入。 [原件与核验方法](evidence/2026-12-12-conversation-reading-position/README.md#最终装机与接续)

12 月 9 日源码候选修正大量命中时逐次跳转重复登记全部高亮的问题。Chrome 158 的普通对话页加载 1,000 条合成消息，查到 64,000 处；前后各两次新开页面、每次连续跳转六次，单次登记数由 64,001 降至 1，接收按键到登记当前高亮用时从 17.4–18.5 毫秒降至 0.5–0.8 毫秒。另验闭合段中的命中可计数，跳入时自动展开并显示，离开时恢复收起。此处计时仅覆盖本机浏览器的该组密集命中。

2026-12-09 侧栏读取对话清单时，在后台等待资料库，从而让主界面继续处理操作。使用生产查询和隔离 SQLite 保持排序、标识与置顶值。旧路径在持锁样本中阻塞界面事件对照，候选等待资料期间可处理下一事件。正式界面实际延迟仍待测。[对话清单读取](../src-tauri/src/acp_client/session_commands.rs)

2026-11-15 修复历史渲染对每条分支锚重扫整段历史，正式实装。WebKit 受控 3,000 条中首尾和全部检索定位成立，扫描访问 18,012,000→12,000。正式 OpenCode 2.2.7 单独导入 1,000 条合成历史，原库已有会话及消息排序摘要核同。Farfold 从正常入口查找、预览、加入原 ID，搜索计数 1,000/1,000、首尾回绕、跨页草稿保持。原模型选项未能确认，历史按只读打开。正式记录含驱动及截图等待，额外富媒体、实际模式和运行范围按各自证据。[本批实装、样本和计时](evidence/2026-11-15-cycle8-observation/README.md)

<!-- /task-current -->

<!-- task-current: H10 -->

### H10

2026-12-09 macOS 异常退出后，曾归属本应用且仍能验证身份的不同工作组共同进入回收，分别沿用原身份和强制结束保护，无法验证的记录仍保留。两个互相等待的自有工作组均先收到正常结束请求，旧版有一个被强制结束。另三个忽略正常结束的测试组仍如实强制结束并移除记录，样本耗时 6.12→2.06 秒。正式应用冷开待复验。[回收验证](../src-tauri/src/supervisor/macos.rs)

2026-11-15 正式 OpenCode 先在同一自建终端请求中实测在途 Wi-Fi 关闭、失去 en1 IPv4 到恢复，原轮正常完成。再用原对话真实提问卡跨整机休眠 23 秒，用户确认唤醒后卡仍在，提交一次原请求成功返回「蓝色」。两轮各只有一个出站原请求，后一次三个已归属进程保持原 PID 和描述符数。另一次 106 秒整机休眠发生在限时任务结束后。多 Agent 各类在途工作、持续网络中断和其他可用网络路径仍按各自证据。[第 8 周期实机原件](evidence/2026-11-15-cycle8-observation/README.md#休眠与网络变化)

<!-- /task-current -->

<!-- task-current: H12 -->

### H12

2026-11-15 所选正式 OpenCode 和 Goose 用同一 Git base，看到了相同 `shared.txt` 的实际更新。独立 linked 工作树同名文件原位字节保持，可从工作树「选择已有文件夹」选定其实体路径。工作位置及工作树说明已补共享文件说明并在当时正式版复验。[实机原件](evidence/2026-11-15-cycle8-observation/README.md) · [既有正式创建与范围](evidence/2026-11-15-cycle8-worktree/README.md)

<!-- /task-current -->

<!-- task-current: P16 -->

### P16

Mac 正式 `699b` 核过[最小 DOCX 改写与重读](evidence/2026-11-12-cycle5/formal-summary.json)，`8c13` 核过[PPTX 组合、缩放及 DOCX 主题色](evidence/2026-11-12-cycle5-completion/summary.json)，不能推及全部 Office 保真。失败保留分项见 [工作表首次失败](evidence/2026-11-08-live-status-workbook/README.md) · [工作表换版](evidence/2026-11-10-workbook-and-unread/README.md) · [PDF](evidence/2026-11-10-pdf-and-exit/README.md) · [DOCX](evidence/2026-11-10-document-tabs-delivery/README.md) · [坏图复验](evidence/2026-11-10-verified-delivery/README.md) · [PPTX反馈](evidence/2026-11-10-stage2-tenth-batch/README.md)。

[选择器卸载竞态](evidence/2026-11-12-cycle5/README.md) · [工作表解析取消与重选](evidence/2026-11-12-cycle5-closure/summary.json) · [预览入口](../src/workers/pdf_render.worker.ts) · [工作簿加载](../src/runtime/xlsx_preview.ts)有受控分项。正式两份工作表均在观察前完成读取，解析期间的实际取消、其他格式与首屏耗时仍未测。

<!-- /task-current -->

<!-- task-current: P18 -->

### P18

通过的是所选文件或工具路径。[Mistral 一次多片段编辑](evidence/2026-11-10-stage2-live-mistral/summary.json) · [失败与成功编辑](evidence/2026-11-02-p18-edit-diff-formal/failed-edit-diff-and-source-summary.json) · [Copilot 实际写入](evidence/2026-11-20-cycle12-native-entry/README.md#copilot-成品与冷开) · [Claude Write](evidence/2026-11-18-cycle12-claude-write/README.md) · [CodeBuddy 与 Kilo 冷开](evidence/2026-11-17-cycle12-copilot-pi-vibe/README.md#两家同名文件冷开取回) · [Grok 文件](evidence/2026-11-18-cycle12-copilot-grok/README.md#grok-build-成品冷开) · [Cline 拒绝及成品](evidence/2026-11-19-cycle12-cline-delivery-permission/README.md)。Claude Bash 原步骤缺准确成品位置，另从应用手选打开与工具直达分开判断。[Bash 冷开](evidence/2026-11-18-cycle12-claude-pair-stop/README.md#b-冷开取回结果) · [取消后的文件与意见](evidence/2026-11-12-cycle5-completion/summary.json)

[选择器交接](../src/components/ArtifactPane.file-picker.test.tsx) · [内容栏回归](../src/components/ArtifactPane.tool-activity.test.tsx)只覆盖受控入口。DOCX 返工见 [P22](#p22)，不能增加差异界面覆盖。仍缺合格的现有未知工具回放对象、拒绝与进行中差异窗口，以及其他来源、状态、Agent和系统的未覆盖组合；旧N/O样本的原工具终态和归属未齐，旧输出样本未证的原始字节、退出码/LF等不由新Mistral或DOCX正例补齐。原Mistral/Poolside恢复及Kilo原目录缺失等具体限制沿原证据，不重发旧请求或造替代对象，不提升整项或整家验收。[原对象及剩余条件](evidence/2026-11-02-p18-edit-diff-formal/conditions-and-preservation-summary.json) · [旧输出范围](evidence/2026-11-02-p18-capacity-formal/p18-capacity-summary.json)。

<!-- /task-current -->

<!-- task-current: P20 -->

### P20

Mac 正式 `699b` 的[DOCX 返工](evidence/2026-11-12-cycle5/formal-summary.json)在旧预览提示文件已变，明确重读后更新。[原工作簿](evidence/2026-11-09-usage-workbook-refresh/README.md)有版本和所选工作表保护。失败保持旧版本及意见，见[工作表换版](evidence/2026-11-10-workbook-and-unread/README.md) · [PDF](evidence/2026-11-10-pdf-and-exit/README.md) · [DOCX](evidence/2026-11-10-document-tabs-delivery/README.md) · [坏图复验](evidence/2026-11-10-verified-delivery/README.md)。主动重读不能代替自动发现证明。工作表的[正式正常完成](evidence/2026-11-12-cycle5-completion/summary.json)和[受控取消](evidence/2026-11-12-cycle5-closure/summary.json)分别留证，正式在途取消及所有格式的自动发现未齐。

<!-- /task-current -->

<!-- task-current: P21 -->

### P21

Mac 正式 `699b` 的 DOCX 返工只发送原版本对应的意见。重读后新增的未发送意见绑定新版，`4ef6` 冷开后分别核对两个版本及文本。[版本原件](evidence/2026-11-12-cycle5/formal-summary.json) · [意见找回](evidence/2026-11-09-presend-visibility/README.md) · [PDF版本意见](evidence/2026-11-10-pdf-and-exit/README.md) · [DOCX保留](evidence/2026-11-10-document-tabs-delivery/README.md) · [同名失败及另存](evidence/2026-11-12-current-session-mcp/formal-followup-summary.json)

`8c13` 真实返工停止在思考阶段，冷开读回原用户消息及三条未发意见，零新增发送。[正式回执](evidence/2026-11-12-cycle5-completion/summary.json) · [受控工作表取消与重选](evidence/2026-11-12-cycle5-closure/summary.json)。文件改写期间的 Agent 停止仍未证，另存副本写入中取消见 [P22](#p22)。

<!-- /task-current -->

<!-- task-current: P22 -->

### P22

**写入和读取分别核。** 11 月 20 日正式 `87ac54ec2` 在 Claude 和 Copilot 两个原对话各另存一份自有 256 MiB 文件，实际写入 59,244,544 和 62,390,272 字节后取消。终态为取消，目标和临时文件清除，原件字节、身份与修改时间保持。此前 11 月 12 日「正式写入期间取消未取得」已由这一窄例覆盖。工作表在途取消仍只核到真实 WebKit/React/Worker 解析和受控回执；未找到正式窗口的同类 **工作表** 回执，其他格式的读取取消不替代它。实际 Agent 返工、其他取消时点和并发组合继续按各自原条件判断。[正式写入两个样本](evidence/2026-11-20-cycle12-large-copy-cancel/README.md#两个原对话的正式界面在途取消) · [工作表受控解析](evidence/2026-11-12-cycle5-closure/README.md)

- macOS 实际返工和另存见[Mistral完整正常样本](evidence/2026-10-24-agent-acceptance/p22-formal-c876-versioned-rework-summary.json) · [Goose返工](evidence/2026-11-09-presend-visibility/real-reply-and-restore.json) · [Goose另存](evidence/2026-11-10-document-tabs-delivery/summary.json) · [DOCX 成品](evidence/2026-11-12-cycle5/formal-summary.json) · [外改副本拒绝](evidence/2026-11-12-cycle5/README.md)。[原同名失败](evidence/2026-11-12-current-session-mcp/README.md) · [修复后复验](evidence/2026-11-12-current-session-mcp/formal-followup-summary.json) · [写满失败](evidence/2026-11-12-cycle5-completion/summary.json)保留各自反例。
- Claude、Copilot 两份样本另验[同名另存](evidence/2026-11-20-cycle12-same-name-delivery-copy/README.md) · [取消覆盖](evidence/2026-11-20-cycle12-same-name-overwrite-cancel/README.md) · [确认替换](evidence/2026-11-20-cycle12-replace-conflict/README.md) · [定位](evidence/2026-11-20-cycle12-saved-copy-finder-reveal/README.md) · [直接打开](evidence/2026-11-20-cycle12-saved-copy-open/README.md) · [目标变化](evidence/2026-11-20-cycle12-destination-shift/README.md) · [不可写位置恢复](evidence/2026-11-20-cycle12-unwritable-save-recovery/README.md)。[等长变更拒绝](evidence/2026-11-20-cycle12-saved-copy-integrity/README.md) · [另一份变更](evidence/2026-11-20-cycle12-copilot-saved-copy-integrity/README.md) · [移走](evidence/2026-11-20-cycle12-moved-saved-copy/README.md) · [同内容替换](evidence/2026-11-20-cycle12-saved-copy-same-content-replacement/README.md) · [原副本恢复](evidence/2026-11-20-cycle12-saved-copy-restored/README.md)分别核身份和内容。
- [选址前取消](evidence/2026-10-24-agent-acceptance/p21-formal-c876-version-retention-cancel-summary.json) · [选址时源变化](evidence/2026-11-09-delivery-feedback-browser/README.md) · [并发边界](evidence/2026-11-10-workbook-and-unread/README.md) · [后台线程取消](evidence/2026-11-12-cycle5-closure/README.md)不能替代正式工作表读取中取消、其他格式或多任务并发验收。

<!-- /task-current -->

<!-- task-current: P23 -->

### P23

**Windows 内嵌网页。** [#215](https://github.com/KPGH-FJ/farfold/pull/215)（`0183f1e0f`）普通用户安装版使用 OpenCode 2.5.1 修改单文件 HTML 后，外部浏览器刷新可见新时间且能展开详情。应用内预览重开仍空白。预览窗口位于主页面之后，预览区内外的系统命中检查均指向主页面。此结论限该 Windows 样本，不能由截图成功推断页面能用。

本批为每个 Windows 网页分配独立子窗口，只在显示所选页时调整层级。[窗口测试](../src-tauri/src/browser_workspace/windows/host/tests.rs)核对移动、切页、收起和关闭后的命中位置。[原生回归](../src-tauri/src/browser_workspace/windows/production_test_support.rs)检查受控网页显示时的实际区域和内外命中。[内嵌预览](specs/infra-journeys.md#ac-infra-09)仍需核对真实控件、输入焦点和同版安装结果。多文件项目选入口的问题另查。

2026-11-13：原公开页加载、地址/文字快照、标签切换与关闭分项保持。正式ab540的Goose经单次许可取得W3C页的标题、地址、可见文字、位置及截图，原调用与返回已核合；取消读取不返回页面内容。仅本样本，其他来源、失败及保护原条件仍开放。 [本批正式摘要](evidence/2026-11-12-cycle6/formal-summary.json)；[此前进度与原链接](evidence/2026-11-12-cycle6/previous-browser-progress.json)。

**P24 · Windows 项目网页入口。** [#215](https://github.com/KPGH-FJ/farfold/pull/215)（`0183f1e0f`）在工作文件夹内手动选择 HTML 后仍停在新网页，提示入口无法打开。此时还没有显示文件名。[#217](https://github.com/KPGH-FJ/farfold/pull/217) 另查网页加载后的显示。对话目录可带 Windows 扩展路径前缀，文件选择器返回普通盘符路径。两种写法混用时，原目录匹配会拒绝同一文件夹中的入口。现只补充规范目录的普通盘符写法，沿用原目录句柄和资源检查。[回归](../src-tauri/src/browser_workspace/local_preview/directory_tests.rs)覆盖同一入口、子资源、相邻目录与越界。此修复独立于试用组合，待核 Windows 原生结果与安装版选择、刷新及拒绝路径。

<!-- /task-current -->

<!-- task-current: P25 -->

### P25

[网页授权 #227](https://github.com/KPGH-FJ/farfold/pull/227) 在[受控回放](../src/runtime/browser_sharing.test.ts)中复现同址换页后旧确认仍可请求新版本的许可。现按用户确认时的任务、页面和版本核对，原生端仍核版本。失效请求未核清前不再发出手动许可。已有读取许可时取消单次截图只拒绝这次观察，可另用「停止共享」撤回读取。原反例仅证明组件会请求许可，未观察到实际越权。

[对话中的读取请求](../src/components/BrowserReadRequest.test.tsx)和[手动允许读取](../src/components/BrowserShareControls.test.tsx)原来只说明标题、地址和文字。有效许可下可多次读取本页，观察还可返回按钮等控件的辅助功能名称、位置和可用操作。两个入口和可独立申请的截图确认均已补充说明。离线自有页面用 Mac 普通快照脚本读到页面隐藏的文字。另用[观察脚本](../src-tauri/native/browser_observation.js)核到同段屏外文字也随观察返回，下一独立段未返回。分别说明普通读取可能包含隐藏或屏外文字，以及截图范围与随附文字的差异。此处未执行原生截图或对外共享。在合成对话页宽 720、高 496 的短网址样本中，新增说明曾令截图范围首行需上滚。将截图目标与保留提醒放在同一段后四行均可直接看到，原网址及目标顺序不变。长网址和更小可视区域仍可能需要滚动。截图和操作仍逐次确认，单次截图不新增后续读取权限。以上为受控对照，未改变许可或数据范围。

[双端正式应用](https://github.com/KPGH-FJ/farfold/pull/227)使用小米 MiMo v2.6 Flash 和自有离线课表实测。macOS 27.0 arm64 用 OpenCode 2.2.7，Windows x64 用 OpenCode 2.5.1。Windows 系统细分版本未在本次汇总中核对。窄窗可核对许可范围。同址换页后旧确认收起，重新允许后才读到改课。展开工具结果核对了网页视口图、随附文字与控件辅助名称。一次截图后读取仍需单独确认。已共享时取消截图保留文字许可，停止共享后重新询问，拒绝只返回取消。Windows 一次确认超时与后来手动取消分开核对。Mac 直接读到页末提醒，Windows 须滚到页底补读。普通读取不保证整页完整。本次开发自测限读取和截图，未验点击、输入或独立用户。下列实测仍限原版本。

Mac 正式 `87ac54ec2` 同一 Mistral Vibe 对话主动撤回 W3C 页面许可后，新的一次网页请求重新询问。取消只返回取消文字，无新正文或图片，原轮正常结束。[原许可及取消回执](evidence/2026-11-20-cycle12-mistral-regrant-cancel/README.md#原对话撤回后重新询问与取消) · [旧失败](evidence/2026-11-20-cycle12-mistral-programmatic-page/README.md) · [未调用对照](evidence/2026-11-20-cycle12-mistral-revoke-recheck/README.md) · [服务 503](evidence/2026-11-19-cycle12-mistral-page-revoke/README.md)分开判定。

[Goose 正式版](evidence/2026-11-12-cycle6/formal-summary.json)已验连接不授予读取、一次性许可结束、撤回后重新询问及取消、切页或关闭不恢复旧许可。[OpenCode 零调用分项](evidence/2026-11-12-cycle6/opencode-summary.json) · [Mistral 及 fast-agent 单次许可](evidence/2026-11-13-cycle7/mistral-media-summary.json) · [fast-agent 原件](evidence/2026-11-13-cycle7/fast-page-summary.json)。待审批断线、更多页面及其他接法仍缺证。

<!-- /task-current -->

<!-- task-current: P27 -->

### P27

[本次双端操作](#p25)核过单次截图和撤回。图片限网页视口，可能包含被系统任务栏遮住的网页部分。下列实测限各自版本。

Mac 正式样本核过[Goose 同请求截图](evidence/2026-11-12-cycle6/formal-summary.json) · [fast-agent 工具回传](evidence/2026-11-13-cycle7/fast-page-summary.json) · [Mistral 显示失败后修复](evidence/2026-11-13-cycle7/mistral-media-summary.json)。Mistral 的 103,113 字节 PNG 导出核合，fast-agent 的 90,330 字节 PNG 已通过[指定只读补充历史](evidence/2026-11-13-cycle7/history-supplement-summary.json)在冷开时恢复。OpenCode 2.2.7 / 小米截图能重开，原生字节哈希未核。均不能推断模型理解，其他来源、受保护输入、平台及[接入差异](#p28)仍需独立验证。

<!-- /task-current -->

<!-- task-current: P28 -->

### P28

Mac 历史 OpenCode 2.2.7 / 小米 MiMo 的[同一请求截图](evidence/2026-11-13-cycle7/history-supplement-summary.json)、Goose 及 fast-agent、Mistral Vibe 的[网页许可](#p25)和[工具图片](#p27)分项有证。OpenCode 更早免费服务失败保留。[fast-agent 指定只读导出](evidence/2026-11-13-cycle7/fast-export-summary.json)可补原工具及图片，无法证明无损完整恢复。[未加入历史图片预览](evidence/2026-11-13-cycle7/preview-media-summary.json)仍需正式样本。

Pi 的[受控助手隔离](evidence/2026-11-18-cycle12-copilot-grok/README.md#pi-网页传输前置复核) · [旧 SDK 与历史字节](evidence/2026-11-17-cycle12-history-and-stop/README.md#pi-sdk-零请求核验) · [pi-acp 0.0.34 转发缺口](evidence/2026-11-15-official-alternatives/pi.md)仅限当时版本。新版需从实际官方接法核同一会话和进程、页面授权、撤回及冷开回放。Codex 受 [NEW-24](#第-12-周期待配合) 实测范围限制。

<!-- /task-current -->

<!-- task-current: P30 -->

### P30

2026-11-13：983b修复标签A→B→A后迟到HTML选择替换原页面，相关213项、受控WebKit红绿及独审通过，已随ab540安装。正式同网址新标签不继承许可，返回原标签不恢复许可；关闭获准标签后剩余标签仍未共享。迟到原生文件选择器的正式精确时序未重演；既有恢复分项及未覆盖组合保持。 [本批正式摘要](evidence/2026-11-12-cycle6/formal-summary.json)；[此前进度与原链接](evidence/2026-11-12-cycle6/previous-browser-progress.json)。

2026-11-13本批：5cc正式自有网页普通手动文字读取→加入虚构密码字段后明确拒绝→移除后再次手动读取成功。原通用错误已改为准确说明本次未读取，不泄露字段值、不自动重试。未扩大Agent许可；其他来源/迟到选择等未验组合保留。 [本批实现、正式结果及限制](evidence/2026-11-13-cycle67-closure/README.md)。

<!-- /task-current -->

<!-- task-current: H07 -->

### H07

2026-11-13：网页连接命令限主窗口，直接Unix请求核真实Agent进程和连接生命周期，复用页面/版本与逐次许可。受控身份/部分输出/停止检查与正式Goose许可、撤回、同请求截图分开取证；不将其扩为系统级外部工具隔离。跨来源、导航、重开以及其他平台完整原条件仍开放。 [本批正式摘要](evidence/2026-11-12-cycle6/formal-summary.json)；[此前进度与原链接](evidence/2026-11-12-cycle6/previous-browser-progress.json)。

2026-11-13补：未改生产WK页面实现的原生受控验证完成初始、同源导航、跨回环来源、关闭重开四阶段，12次子页面桥尝试均未到达，合成父只读桥2次对照正常，旧页面标识拒绝。只证明该受控隔离路径；未覆盖正式Tauri调用、公开HTTPS策略及新的迟到竞态，不记H07整项通过。[分层记录](evidence/2026-11-13-cycle7/interaction-followup.json)。

2026-11-13本批：29ed及5cc正式自有本地HTML与本机网页内，脚本检查主调用/IPC/桥入口均undefined；同时正常主应用文字读取、受保护字段拒绝和移除恢复有正例。该正式样本补入边界，不替代公开HTTPS来源、完整导航及迟到调用原条件。 [本批实现、正式结果及限制](evidence/2026-11-13-cycle67-closure/README.md)。

<!-- /task-current -->

## 历史批次记录

### 11 月 22 日验收基线与近期受控分项

11 月 22 日的安装身份和账号均限当时版本。12 月 9 日的程序管理检查单独使用临时数据库。

**管理程序中拒绝卸载时保留原连接。** 确认后发现目标已是当前程序、登记已失效或位置已变化时，先解释原因，仍可沿原连接对话。受控原生命令在真实临时 SQLite 和安装目录中逐项复验，三个拒绝后原子进程继续回应。正在工作的情况仍保留，闲置旧版本仍可正常卸载，原接入和当前程序保留。正式环境待验。 [卸载入口](../src-tauri/src/installations.rs)

## 历史、原件与维护

[验证材料](evidence/README.md)保留各次原始失败与后续复验，含[目录首轮停点](evidence/2026-11-20-cycle12-s1-s2-sweep/README.md#首轮逐家停点)和[续验](evidence/2026-11-21-cycle12-s1-s2-restore/README.md)。旧批次与证据按提交及受测环境回查，不能恢复旧授权、阶段或门槛。更新同一任务结论时写明版本、场景、证据及仍未覆盖的条件。
