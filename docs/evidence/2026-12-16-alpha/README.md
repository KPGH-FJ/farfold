# ARCH-34 版本与呈现证据

按 [AC-INFRA-03](../../specs/infra-journeys.md#ac-infra-03) 复核 2026-12-16 的[候选记录](https://github.com/KPGH-FJ/farfold/blob/6c2d1f5defcf227e57ef68661b36d8e4c11b4b89/docs/evidence/2026-12-16-alpha/README.md)与 [#202 正文](https://github.com/KPGH-FJ/farfold/pull/202)。本页为版本索引，原始观察留在受限环境。System 整理未重跑产品测试。

## 合入与实测范围

[#202 的分项记录](https://github.com/KPGH-FJ/farfold/pull/202)对应候选 `22f9589d7`，与合入提交 `c8460c544` 同树。Mac arm64 和 Windows x64 的首发、续答、冷开及查找等观察未见可识别的原始思考，普通答复保留。两端各有拒绝审批，Mac 另有计划更新。参见 [ARCH-34](../../status.md#arch-34) 的版本与未覆盖项。

## 12 月 16 日五类对照

[原始对照](https://github.com/KPGH-FJ/farfold/blob/6c2d1f5defcf227e57ef68661b36d8e4c11b4b89/docs/evidence/2026-12-16-alpha/README.md)中的 Linux x64 旧组件样本（树 `57caa22b0`）退出 1。普通会话和查找都露出思考，普通导出未见，正常答复均在。原平台选择对照亦保留在该提交，工具接续见 [#204](https://github.com/KPGH-FJ/farfold/pull/204)，当前按[交付范围](../../development-delivery.md#四种差异的实算)核对两端安装证据。

[旧组件](https://github.com/KPGH-FJ/farfold/blob/7d73a5877889d9203cf6e92bfd5d5bf863515f82/src/components/ThreadView.tsx#L1028)与主线 `077230256` 的产品代码相同，原设计允许展开思考。现行隐藏要求下，旧版失败，原因是新要求尚未实现。Mac arm64 受控对照对每类 `agent_thought_chunk` 使用独有标记，随后送入不同的正常答复。单元格依次为普通会话、查找模式、普通 Markdown 导出是否含原始思考标记。

| 输入       | 旧版 `7d73a5877` | 新呈现 `1c1c98d18` |
| ---------- | ---------------- | ------------------ |
| 文本       | 有、有、无       | 无、无、无         |
| 内嵌资源   | 初始无、有、无   | 无、无、无         |
| 块元数据   | 初始无、有、无   | 无、无、无         |
| 事件扩展   | 初始无、有、无   | 无、无、无         |
| 资源链接名 | 初始无、有、无   | 无、无、无         |

[候选检查脚本](https://github.com/KPGH-FJ/farfold/blob/6c2d1f5defcf227e57ef68661b36d8e4c11b4b89/scripts/check-alpha-presentation.mjs)改前退出 1，改后退出 0，正常答复与原事件均保留。「初始无」只查静态标记，不能证明手动展开后仍无。另有[诊断与回放回归](https://github.com/KPGH-FJ/farfold/blob/870cbd14151814cb2127b922a25c8d16d5e2fcf7/src/components/ThreadView.thoughts.test.tsx)、[流式回答复制回归](https://github.com/KPGH-FJ/farfold/blob/870cbd14151814cb2127b922a25c8d16d5e2fcf7/src/components/ThreadView.reading.test.tsx#L671)及[认证失败、双任务与取消等待的合成用例](https://github.com/KPGH-FJ/farfold/blob/6c2d1f5defcf227e57ef68661b36d8e4c11b4b89/src/runtime/sessions.alpha-workflows.test.ts)。脚本与用例均属于产品候选。

[本候选检查脚本](../../../scripts/check-alpha-presentation.mjs)在每个普通答复中保留“思考”一词。[组件回归](../../../src/components/ThreadView.thoughts.test.tsx)另对照计划、工具更新、审批、中止、未定工具结果与另一会话。受控事件覆盖范围与安装观察分列。

## 双端观察

- **#202 的包。** `6c2d1f5de` 所在预览 `864dc2037` 的[工程检查](https://github.com/KPGH-FJ/farfold/actions/runs/49723985354)通过，Windows 原生作业跳过。[macOS arm64 打包](https://github.com/KPGH-FJ/farfold/actions/runs/49723985355)通过，版本 0.1.7。下述两端操作都没有使用这个包。
- **Mac 本机组合。** 0.1.8 `e788b4135`，树 `41c710c62`，程序摘要前缀 `14be44ca587f`。在试用线 `cc2c79232` 上加入 [`1c1c98d18` 的呈现改动](https://github.com/KPGH-FJ/farfold/commit/1c1c98d18b8673355ef668eefc392ea94eba82d4)及检查。两提交相对各自父提交的 `src/` 稳定补丁标识均为 `ac62f664d2ecb05631053f9aa2fa7801ae61c1a1`，整树不同。
- **Mac 历史与新任务。** 自有 OpenCode 历史的 9 个可展开思考块变为 0，原 5 条回答与工具仍在。OpenCode 2.4.3 以原配置发送中文稿及合成数字附件，约 0.61 秒内见进行中和停止，7.12 秒内观察到 738 和已完成。协议一次派发，4.042 秒至助手文本事件，4.126 秒至返回。冷开加载到返回约 0.68 秒，读回 6 条答复，零重发。界面观察上界和协议间隔均不能确定首块可见时点。
- **Mac 两次查找。** 固定提交记录首轮仅 1 个会话已加载。[PR 正文](https://github.com/KPGH-FJ/farfold/pull/202)另报冻结后补验 2 个已加载会话，指定旧思考片段零命中，普通结果能定位，整段复制与普通导出保留首尾且未匹配该片段，来回切换保持阅读位置，工具与技术详情可展开。新一轮是否收到思考未核实，拼音仅产生拉丁字母，中文稿改用粘贴。
- **Windows 11 x64。** [#200 原包](../2026-12-14-windows-desktop/README.md#中文附件与查找对照) `d3dbd865c` 仍可展开思考。第四轮未冷开，未安装 #202 新呈现。

以上观察未覆盖同候选两端实测。复验需用确实收到可识别思考的样本核对原回答、工具和各呈现出口，分开记录发送、首块可见与重启后的结果。结论见 [ARCH-34](../../status.md#arch-34)。

## 通知中的思考事件

交接版 `efbf3fa8f` 的五类输入、三个出口均通过。另用保留字段触发的 `session/update` 通知作合成对照，实时及失败历史两案均在查找展开的技术详情露出思考。修复 `5feeed6df` 后，额外构造顶层普通回答带通知形扩展，复现失败回放误隐藏普通诊断。现在优先认顶层更新，只有包装通知按其协议位置识别思考。保留事件、回答中的“思考”、其他方法和普通诊断。六文件 118 项及原 15 项对照通过，类型检查通过。此处没有安装版实时首块、完整退出重开或另一端实测结论。

## Mac 原始计时

**[#202 回答呈现](https://github.com/KPGH-FJ/farfold/pull/202)。** `59b287fe0`，[预览工程](https://github.com/KPGH-FJ/farfold/actions/runs/49826806112)通过，Windows 原生工程按范围跳过。[Windows 安装作业](https://github.com/KPGH-FJ/farfold/actions/runs/49826859375)与 Mac 0.1.7 同源码树。修复包装通知中的思考泄露，保留顶层普通诊断，[五类对照和混合事件](https://github.com/KPGH-FJ/farfold/blob/59b287fe0a8328be65d47ab1682d2928e0f6207e/docs/evidence/2026-12-16-alpha/README.md#通知中的思考事件)分别通过 15 项和 118 项。

- Mac 使用 OpenCode 2.4.3 和原选模型。两次独立首发各派发一次，原生记录各有两段非空思考。第一例协议首文本 5.832 秒，9.983 秒内看到完整回答。第二例协议首文本 5.876 秒，界面 5.932 秒尚未观测到正文，6.001 秒首次读到回答，6.078 秒截图可读完整答案。均从点击发送计时，未将协议到达当作可见。协议摘要不能逐段确认实时事件类型。
- 同一条新样本和一条旧历史在另一份保留旧呈现的安装版分别有 2、10 个思考入口，受测版均为 0。普通回答中的“思考”、读取步骤和技术详情保留。会话内查找与两个已加载对话的搜索均能定位普通结果，指定思考片段无命中。复制末条结果一致，旧历史的普通 Markdown 未命中该片段或十段完整思考。切回仍见原段，步骤折叠。完全退出后加载三条原记录，未重发。
- 在途停止有取消回执，邻近对话未受影响，冷开未再显示停止标记。两项计划与审批样本未达到预期，未观察到计划事件或审批请求。该版缺真实审批和拒绝证据。

## 普通账户首发

2026-12-17，Windows 11 x64 普通账户。安装版 `59b287fe0` 和 [Mac 原始计时](#mac-原始计时)同树。后续 `58497cfa4` 与受测提交只差文档、观察器和测试。[工程检查](https://github.com/KPGH-FJ/farfold/actions/runs/49961567212)通过，不能将旧包回执改记为新预览验收。

- 原观察器无法查询进程归属。初修又因提升状态读取长度不符而失败。修正后核对同一普通用户、同一会话、程序全路径、唯一主窗口和前后进程一致。相关 155 项通过。正式首发一例通过，原有手测另列。
- 通过内置入口保留旧稿，沿原选择新建对话。首发一次，协议请求至首文本 3.455 秒。点击后 1.195 秒尚未见正文，6.898 秒内读到答复。原生记录有非空思考，界面未见原始思考。恢复原稿后正文、附件、待发和原选择均一致。冷开原对话一次，未重发。
- 原对话五次续答均有非空思考记录。一例协议请求至首文本 1.856 秒，点击后 1.269 秒仍只见问题，8.982 秒内已见完整答复。实时采样与冷开未见原始思考，协议摘要不能逐段确认思考类型。工具、技术详情、会话查找、复制末答和默认 Markdown 导出均在原对话核对。跨对话先只加载一条，补验两条后，两个查询各只命中一条正常答复，包含“思考”的普通回答仍可查。切回仍见原段，有纵向偏移。
- 首次停止前任务已完成，另一次收到取消回执，冷开未回放停止标记。只读样本直接完成，单独请求内置待办未产生工具调用。未触发真实计划、审批或拒绝。不能据此扩大权限或重发结果未知的请求。

## 历史、审批与续答

2026-12-17，[#202](https://github.com/KPGH-FJ/farfold/pull/202) 受测版 `33de3653a`。[工程预览](https://github.com/KPGH-FJ/farfold/actions/runs/49972711720) `197510a06` 与受测提交同树，产品逻辑与 `59b287fe0` 一致，观察器、文档及测试有变。[Windows 安装作业](https://github.com/KPGH-FJ/farfold/actions/runs/49972762293)的程序摘要与前版不同。

- Mac 的 OpenCode 原对话冷开一次，零重发。历史中 8 段原始思考未显示，5 项工具、3 条回答保留，技术详情抽验正常。
- Mac 独立 CodeBuddy 样本沿 Hy4 / On 派发一次，命令审批仅见于原对话。切回拒绝一次，厂商记录拒绝与取消，未见预期输出或文件变化，未做系统执行跟踪。界面显示已拒绝、已停止。审批后至响应未观察到标准工具更新，步骤保留结果未知，未重发。未观察到真实计划，计划用例未通过。
- Windows 11 普通用户冷开后可找到包含“思考”的普通答复。原配置续答一次，协议请求至首文本 1.346 秒，点击后 4.768 秒内见完整答复。原生记录有非空思考，所见页面未显示原始思考。没有采到中间帧，首段可见时点未知。原稿和选择不变。未核真实计划及审批拒绝。

## 终端扩展与审批保护

受控输入在思考更新的 `_meta` 中附带与已有工具和终端匹配的输出。修正前，[通知转发回归](../../../src-tauri/src/acp_client/pump/media_forwarding_tests.rs)读到第二份带正文的工具输出。仅在会话中隐藏思考不能保护工具详情。修正后，原始事件照常转发，两个终端扩展只派生匹配所需的标识和隐藏标记。实时与历史均核对原件、顺序、[命令卡及带工具详情的导出](../../../src/runtime/artifacts.reported-output.test.ts)。既有输出保留，未收到可展示输出时也不虚构空结果。匹配的标记仍会[撤掉过期审批输入和可撤销的记住选择](../../../src/runtime/sessions.thought-approval.test.ts)，其他终端或工具不能撤掉它。该反例来自合成事件，尚未在安装版观察到。

审批选择与[工具状态](https://agentclientprotocol.com/protocol/v1/tool-calls)分开判断。原拒绝样本在拒绝后到结束前没有标准工具更新，保留未知。按 [ACP 计划](https://agentclientprotocol.com/protocol/v1/agent-plan)核结构化更新。受测 OpenCode 的 [2.4.3](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/acp/translate.ts) 和 [2.5.1](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/cli/src/acp/translate.ts) 实时映射中未见标准清单更新。CodeBuddy 样本仅有命令调用，未产生待办工具事件。保留真实计划缺口。
