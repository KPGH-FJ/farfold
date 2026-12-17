# ARCH-34 版本与呈现证据

按 [AC-INFRA-03](../../specs/infra-journeys.md#ac-infra-03) 复核 2026-12-16 的[候选记录](https://github.com/KPGH-FJ/farfold/blob/6c2d1f5defcf227e57ef68661b36d8e4c11b4b89/docs/evidence/2026-12-16-alpha/README.md)与 [#202 正文](https://github.com/KPGH-FJ/farfold/pull/202)。本页为版本索引，原始观察留在受限环境。System 整理未重跑产品测试。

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

新呈现仍缺同候选两端实测。复验需用确实收到可识别思考的样本核对原回答、工具和各呈现出口，分开记录发送、首块可见与重启后的结果。结论见 [ARCH-34](../../status.md#arch-34)。

## 通知中的思考事件

交接版 `efbf3fa8f` 的五类输入、三个出口均通过。另用保留字段触发的 `session/update` 通知作合成对照，实时及失败历史两案均在查找展开的技术详情露出思考。修复 `5feeed6df` 后，额外构造顶层普通回答带通知形扩展，复现失败回放误隐藏普通诊断。现在优先认顶层更新，只有包装通知按其协议位置识别思考。保留事件、回答中的“思考”、其他方法和普通诊断。六文件 118 项及原 15 项对照通过，类型检查通过。此处没有安装版实时首块、完整退出重开或另一端实测结论。

## 普通账户首发

2026-12-17，Windows 11 x64 普通账户。安装版 `59b287fe0` 和 [Mac 原始计时](../README.md#本轮分候选实测)同树。后续 `58497cfa4` 与受测提交只差文档、观察器和测试。[工程检查](https://github.com/KPGH-FJ/farfold/actions/runs/49961567212)通过，不能将旧包回执改记为新预览验收。

- 原观察器无法查询进程归属。初修又因提升状态读取长度不符而失败。修正后核对同一普通用户、同一会话、程序全路径、唯一主窗口和前后进程一致。相关 155 项通过。正式首发一例通过，原有手测另列。
- 通过内置入口保留旧稿，沿原选择新建对话。首发一次，协议请求至首文本 3.455 秒。点击后 1.195 秒尚未见正文，6.898 秒内读到答复。原生记录有非空思考，界面未见原始思考。恢复原稿后正文、附件、待发和原选择均一致。冷开原对话一次，未重发。
- 原对话五次续答均有非空思考记录。一例协议请求至首文本 1.856 秒，点击后 8.982 秒内已见完整答复。实时采样与冷开未见原始思考。工具、技术详情、会话查找、复制末答和默认 Markdown 导出均在原对话核对。跨对话先只加载一条，补验两条后，两个查询各只命中一条正常答复，包含“思考”的普通回答仍可查。切回仍见原段，有纵向偏移。
- 首次停止前任务已完成，另一次收到取消回执，冷开未回放停止标记。只读样本直接完成，单独请求内置待办未产生工具调用。未触发真实计划、审批或拒绝。不能据此扩大权限或重发结果未知的请求。
