# Farfold 当前状态

本轮先看[内测判断](#内测判断)和[下一步](../plans/agent-access.md#当前接续)。下列实机记录分别保留当时的版本及环境。

## 当前结论

12/16 同轮对照见[两端的实测与待验](#内测判断)。P49 的[Windows 中文附件任务](evidence/2026-12-14-windows-desktop/README.md#中文附件与查找对照)在三轮冷开之后完成，第四轮尚未重启核对。

2026-12-16 在 Windows 11 普通账户复验 `d3dbd865c`。[官方目录刷新、OpenCode 原对话续问及普通快捷方式冷开](evidence/2026-12-14-windows-desktop/README.md#安装版目录刷新与接续)通过。独立下载经代理取得完整的 OpenCode 归档并核对摘要，内置安装仍待复验。代理只用于一次启动。原结果未知项保持不动，目录打开和通知仍待普通用户完整登录。

2026-12-15 优先续接 [Windows 第 9 周期](../plans/active/windows-desktop.md#当前执行位置)。[Windows 11 客户端](evidence/2026-12-14-windows-desktop/README.md#windows-11-客户端) `a9afd27f4` 首装启动、中文编辑、冷开恢复草稿、选目录和添加附件通过。`f40822e7d` 修复[初始窗口](#p46)溢出。[同机安装](evidence/2026-12-14-windows-desktop/README.md#同机复验) `9c3b3a34a` 后[超时核查后继续创建、工作树归档与冷开恢复](#h18)通过，准备仍慢。同包[普通账户首次安装](evidence/2026-12-14-windows-desktop/README.md#普通账户首次安装)及中文草稿冷开通过。非提权进程仍无法读取[通知设置](#p47)，待普通用户完整登录后复验。[OpenCode 2.5.1](evidence/2026-12-14-windows-desktop/README.md#opencode-准备) 内置下载中断，同版官方包安装后本机接入显示程序可用。[OpenCode 首次任务认证失败](evidence/2026-12-14-windows-desktop/README.md#opencode-首次任务)，原请求结果未知，保留且不重发。原服务模型目录复查成功。[独立样本](evidence/2026-12-14-windows-desktop/README.md#opencode-独立样本)已验真实读写、应用重启续问和对话归档恢复。`d3dbd865c` [同机复验](evidence/2026-12-14-windows-desktop/README.md#工作位置文案同机复验)重装后原稿、历史和结果文件保留，Windows 菜单及提示已修正。[打开目录](#h18)和[通知](#p47)仍失败，待普通账户完整登录复验。

2026-12-13（北京时间）只读核对远端主线、GitHub 作业和本机正式应用身份。下列结果各限当时提交、二进制和样本。接手时先看[唯一活动计划](../plans/agent-access.md)，再从[任务当前结论](#按任务维护的最新结论)或 `corepack pnpm docs:task <原ID>` 查原条件、适用证据和缺口。

### 内测判断

**2026-12-16 暂不发包。** 当前处于范围确认阶段。[ARCH-34 与 AC-INFRA-03](evidence/2026-12-16-alpha/README.md) 12 月 16 日新增隐藏要求。旧版按原设计可展开。新实现通过受控分项，尚缺两端同一候选的安装观察和真实首块时间。尚未选定同一内测包、首批平台及完整组合清单。以下按[内测交付条件](../PRODUCT.md#当前内测交付条件)判断。上方 Windows 结果来自 [#200](https://github.com/KPGH-FJ/farfold/pull/200) 的不同候选，不能作为主线或内测包已通过的依据。下文 P46、P47、H18 等 12 月 14–15 日的 Windows 改动及测试对应[该分支源码](https://github.com/KPGH-FJ/farfold/tree/d3dbd865cbb70c2f8829c7abbe25a4e72e200c82)，#202 同步该专项的记录和同轮安排。普通账户使用辅助登录，完整交互登录下的表现及故障原因未定。

**建议先复验的范围。** macOS arm64 先沿 OpenCode 和 Pi 各自原有设置做跨 Harness 实测，另核 GitHub Copilot 能否与 OpenCode 复用同一已选 API。Pi 只能沿用已有配置，不能拿来证明托管 API 复用。Copilot 先核[登记与握手条件](architecture.md#接入认证和服务配置)。Windows x64 单独续验 OpenCode，另一接法待定。以上均为候选，尚无本轮确认推荐的组合。

| 用户结果             | 已核实的范围                                                                                                                                                                    | 仍需解决或验证                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 安装、接入、真实首答 | Windows 11 普通账户有安装和草稿回读记录。OpenCode 2.5.1 官方包接入后的[独立样本](evidence/2026-12-14-windows-desktop/README.md#opencode-独立样本)沿已选服务完成读写和重启续问。 | 内置下载曾中断。另一次首次请求认证失败，结果未知，禁止重发。列出至少两个不同 Harness 的具体推荐接法，分别核对复用、实答、续问及失效恢复。 |
| 看懂回复、使用成果   | `7d73a5877` 按新要求失败。`1c1c98d18` 五类样本在普通会话、查找及导出共 15 项通过，答复和原事件保留。                                                                            | 复核同候选安装版、文件打开、HTML 交互和修改后刷新。                                                                                       |
| 双任务及日常稳定     | 受控回归模拟认证失败、两项工作在途和第三项等待时取消。既有[分项结果](#现行产品验收)限各自环境。                                                                                 | 用同一候选核两项真实工作重叠、审批、精确停止、冷开续做及资源回落。跨 Agent 与同一 Agent 多会话分别记录。                                  |
| 平台与交付           | Windows `d3dbd865c` 两处菜单与错误文案通过，[目录打开](#h18)及[通知](#p47)仍失败。                                                                                              | 分平台补齐交付回执、独立试用、随包说明与恢复指引。                                                                                        |

**分端实测与接续。** [同一场景的版本对照](evidence/2026-12-16-alpha/README.md)由 Codex 维护。共用呈现改动要求两端实机，工程通过、安装、用户操作和批准分开判断。

- macOS arm64 0.1.8 本地组合 `e788b4135`。同一历史 9 个思考入口降至 0，原 5 条答复仍在。新中文附件任务仅一次派发，答复正确，冷开 6 条答复且零重发。查找、复制与普通导出见[实机记录](evidence/2026-12-16-alpha/README.md#双端观察)。Mac 拼音选词、新轮思考事件类型未证。组合结果不归给单独 PR。
- Windows 11 x64 `d3dbd865c` 普通账户辅助登录。原包查找会打开思考，已加载正文搜索和正常回复复制通过。[中文附件样本](evidence/2026-12-14-windows-desktop/README.md#中文附件与查找对照)拼音选词、切回、发送和答复通过。完整登录、分段耗时、内置下载恢复及新呈现包仍待验。

**怎样读这些结论。** 已通过的分项限原版本和样本，例如 #198 的两份长稿。旧版在新要求下失败，原验收保持。实测过的 Windows 窗口溢出属于已修复缺陷。外部能力限制如所测 OpenCode 未回放整轮中断回执。证据不足如已有同 Agent 双流记录却缺少联合操作观察。新候选跨 Harness 在途重叠尚未验证。已批准后置的签名、公证与公开分发另循原决定。下方场景索引中的 01 仅覆盖隔离冷启，不能证明已可独立安装。各类结果不合并计算失败率。

下一批在此更新候选身份、平台与推荐组合，按[交付判断](development-delivery.md#邀请内测的交付判断)引用各场景原件并说明影响。原生体验差距、四任务、更多接法和长时指标单独跟踪。未测、第三方限制、已知缺陷及已批准后置分别记录。

### 已有主线和安装证据

2026-12-16 核到主线 `077230256` 已含 [#201](https://github.com/KPGH-FJ/farfold/pull/201) 的 Windows 工程工具修正。[#198](https://github.com/KPGH-FJ/farfold/pull/198) 候选 `37f4872bc` 与合入 `de66f88ee` 同树。正式 macOS 0.1.7 已复验两份长稿的编辑行及落点、经列表和相邻按钮键盘回焦、DOCX 换版后取消及明确重新确认。音频、发送时来源失效、首发服务变化、真实提问和停止中的连接仍待实测。

2026-12-14 复核 #197 已合入 `8351cc0ba`，[主线工程检查通过](https://github.com/KPGH-FJ/farfold/actions/runs/49113451682)。独立复核后已补[隐藏与重显编辑框和提问校验](evidence/2026-12-12-draft-recovery/README.md#qd-44-隐藏与重显编辑框和提问校验)，仅受控回归。安装版后续结果见 [正式长稿切回与键盘重新聚焦](evidence/2026-12-12-draft-recovery/README.md#qd-45-正式长稿切回与键盘重新聚焦)。

### 正式应用与最近功能基线

- 2026-12-13 正式 Mac arm64 0.1.7 已更新至 [#197](https://github.com/KPGH-FJ/farfold/pull/197) 的 `1b12343dc`。[正式附件切回与长稿基线](evidence/2026-12-12-draft-recovery/README.md#qd-43-正式附件切回与长稿基线)已核。切回仍能查看附件失败原因，取消预览保留提示，确认保存后解除。两份长稿切回后编辑行均不可见，直接输入落点均正确。原两条连接零新增发送。

- 2026-12-13 正式 Mac arm64 0.1.7 已更新至 [#196](https://github.com/KPGH-FJ/farfold/pull/196) 的 `89a5d69b7`，主程序 SHA-256 `88f1bc2bf5a51b960091f44bc0d5d3e6010a729434ddcaa2ab24298380204c98`。[正式思考深度焦点与主线](evidence/2026-12-12-draft-switch/README.md#ds-30-正式思考深度焦点与主线)已核，合入 `99db10271`，主线五项检查通过。原两条对话零新增发送。

- 2026-12-13 正式 Mac arm64 0.1.7 已更新至 [#195](https://github.com/KPGH-FJ/farfold/pull/195) 的 `3bfdf55e1`，主程序 SHA-256 `7ec77e2d064342d24483bba3205d60a2e0718fedacc0182ab412aa5cc4ae468b`。[正式切回原选择](evidence/2026-12-12-draft-recovery/README.md#qd-24-正式切回原选择)已核文件、模板、命令和取消状态。两条原对话零新增发送。已合入 [`c29ac8c3f`](https://github.com/KPGH-FJ/farfold/actions/runs/49077922488)，合入树与预览一致，主线五项检查通过。

- 2026-12-13 正式 Mac arm64 0.1.7 已更新至 [#194](https://github.com/KPGH-FJ/farfold/pull/194) 的 `7fcf834d9`，主程序 SHA-256 `0904847b64255ffb965a0a83ffede8095dfa32a707c542a753de9c5e9b29c3bd`。[正式更新与未知筛选](evidence/2026-12-12-draft-switch/README.md#ds-27-正式更新与未知筛选)已核存储、原未知提示及两个原对话。[正式菜单与切回](evidence/2026-12-12-draft-recovery/README.md#qd-21-正式菜单与切回)已核末项与收起，切回时文件查找会关闭。受控复现和修复见[切回后按回车](evidence/2026-12-12-draft-recovery/README.md#qd-22-切回后按回车)。

- 2026-12-13 正式 Mac arm64 0.1.7 已更新至 [#193](https://github.com/KPGH-FJ/farfold/pull/193) 的 `4c483863c`，主程序 SHA-256 `40f7c6ce98c310f76fe84663090de1f79f6cf8967f22fd58027bb9a2c5d74830`。[同稿确认保存及移除](evidence/2026-12-12-draft-switch/README.md#ds-20-正式文档确认与移除)后不再残留旧错误。[取消选目录后主动首发](evidence/2026-12-12-draft-switch/README.md#ds-21-正式取消目录与首发)沿原选择实发一次，原对话没有重发。
- 2026-12-13 正式 Mac arm64 0.1.7 已更新至 [#192](https://github.com/KPGH-FJ/farfold/pull/192) 的 `f3ea97167`，主程序 SHA-256 `04a6d7efb82809479e9c65ed1a070297684eae678aa389add36440c7ce4825a7`。[原稿重开和新连接](evidence/2026-12-12-draft-switch/README.md#ds-15-正式重开与新连接归属)已核。真实工具直接读取自有样本，未收到审批请求。
- 2026-12-12 正式 Mac arm64 0.1.7 曾更新至 [#191](https://github.com/KPGH-FJ/farfold/pull/191) 的 `5e1571814`，主程序 SHA-256 `1aa0fe1a17172e5a2f8257258d5a5e6b31ca6c5253887215862ddf85702dbc86`。[正式版重开和移除附件](evidence/2026-12-12-draft-recovery/README.md#qd-07-正式版重开和移除附件)、[两条带附件待发重启后继续](evidence/2026-12-12-draft-recovery/README.md#qd-08-两条带附件待发重启后继续)均完成分项实测。
- 此前正式版对应 [#189](https://github.com/KPGH-FJ/farfold/pull/189) 的 `61e63ca48`，主程序 SHA-256 `431f0b219b4e76df217b38f5f0ce5d20f12a3ee07a5ccec42ee9321e4cb05edb`。[选目录后改稿](evidence/2026-12-12-draft-switch/README.md#ds-10-选目录后准备刚完成时改稿)受控误发 10/10 降至 0/10。[正式首发及冷开](evidence/2026-12-12-draft-switch/README.md#ds-11-正式首发与冷开)与[双待发重启及手动继续](evidence/2026-12-12-draft-recovery/README.md#qd-04-停止后重启与手动继续)各核一次。前一候选 [#188](https://github.com/KPGH-FJ/farfold/pull/188) 的 `8e986fb37` 见[入队、冷开与装机](evidence/2026-12-12-draft-recovery/README.md)。两批已由 #189 一并合入 `5b053d500`，见[同树正式复验](evidence/2026-12-12-draft-switch/README.md#ds-12-同步主线后复验)。此前 [#187](https://github.com/KPGH-FJ/farfold/pull/187) 已合入 `432c32ded`，[主线通过](https://github.com/KPGH-FJ/farfold/actions/runs/48964297761)，见[原正式复验](evidence/2026-12-12-draft-switch/README.md#ds-09-同候选正式复验与合入)。独立暖切未合入。
- 此前核对本机唯一正式应用 `/Applications/Farfold.app`，`ai.farfold.desktop`、macOS arm64、0.1.7、ad-hoc 签名。CDHash `e333ba82a3dabeb2a69a13c5727a13c1ad8436cb`，主程序 SHA-256 `cd63ddddbbab7424eea6bfa018ecb0f5f2e19d033fef645cf47b8c7beb2fbe3f`，对应 [#184 正式读位对照](evidence/2026-12-12-conversation-reading-position/README.md#最终装机与接续)的 `cd83411b5`，源码树 `ecbc50aaab950023843361d4491876d0ff31764b`。先前 `623dca820` 也是 0.1.7，按各项安装身份区分。
- OpenCode 2.2.7 / Xiaomi MiMo v2.6 Flash / Build 在 11 月 18 日 macOS arm64 0.1.7 正式版（源码 `6ca11aa5a`）上实测暂停待发、冷开零发送和手动继续实答。 [历史真实续发](evidence/2026-11-18-cycle12-opencode-paused-queue/README.md)
- OpenCode 2.4.3 / Big Pickle 在源码 `623dca820` 的 0.1.7 正式版上实测两条待发暂停时零发，手动继续一次后逐条接纳、出队并各实答一次。Pi 1.7.0 / pi-acp 0.0.35 在同一 Farfold 安装上沿原 OpenRouter / Ultra / Medium 与工作目录冷开同一对话，续问前官方记录字节保持，显式续问一次实答。 [#42 结案原件入口](https://github.com/KPGH-FJ/farfold/pull/42) · [#170 规格及夹具的合入](https://github.com/KPGH-FJ/farfold/pull/170)
- OpenCode 2.4.3 / Xiaomi / mimo-v2.6-flash 在源码 `623dca820` 的 0.1.7 正式版上实测草稿准备、附件及冷恢复，协议诊断读回零模型发送。正式路径按同一安装、接入版本及账号服务条件取证。 [#176 草稿准备与冷恢复](evidence/2026-12-11-p01-formal-prepared/README.md#正式安装操作)
- 2026-12-12 在同一正式 Farfold 0.1.7（源码 `623dca820`）上，使用独立自有目录及 OpenCode 2.4.3 / Xiaomi / mimo-v2.6-flash / Build 实际发送一次。出站 ACP、官方更新、原生一问一答及成功终态、界面正文与完成状态均归同一会话。正常退出和重启后读回同一原生会话、原配置与结果。点击至读到发送反馈约 201 ms，派发至首条回复正文 ACP 块约 2,597 ms，至界面完整标记可读约 2,648 ms，点击至界面完成约 7,682 ms。界面测点含自动化驱动和轮询，厂商 HTTP 接纳时点及首像素时间缺测。该次覆盖发收及冷开窄例，现行场景的异常、权限及并发等条件分别核验。
- 同日同一正式安装，Pi 1.7.0 / pi-acp 0.0.35 沿既有 OpenRouter / Ultra（Free）/ Medium 验证原对话可发现、原正文可读和同 ID 冷开。冷开至点击前的原生记录摘要保持，官方连接读到加载请求和零发送。显式续问一次后，原会话新增一问一答并完成，回复正确引用自有样本的原上下文。既有官方凭据来源未更换，厂商未返回可复核的账号标识。该结果归这次安装和已核配置，Pi 路径的其余正式基础场景另验。
- 同日同一正式安装，OpenCode 在两条独立的自有对话和工作位置执行不同任务。观察到两个前台进程同时运行。切换前后的未发文字分别读回，所见正文及原生请求按会话归属。只停止 A 后，A 原进程已退出，原生结果为中断，界面显示停止。B 进程仍在并随后交付预期结果，原生结果为成功，界面显示完成。审批、阅读位置及本轮人工制造未知请求的回归仍缺实测。

### 远端主线工程检查

- 2026-12-13 [#194](https://github.com/KPGH-FJ/farfold/pull/194) 已合入 `83bf84a32`，树与受测预览 `f165eb2b7`、正式候选 `7fcf834d9` 一致。[主线推送](https://github.com/KPGH-FJ/farfold/actions/runs/49072297347)通过。

- 2026-12-13 [#193](https://github.com/KPGH-FJ/farfold/pull/193) 已合入 `04538edbf`。与正式候选 `4c483863c` 同树，[主线推送](https://github.com/KPGH-FJ/farfold/actions/runs/49068095386)五项及汇总通过，Windows 按范围跳过。本机七项及[预览检查](https://github.com/KPGH-FJ/farfold/actions/runs/49051504642)通过。预览 `ba8931ec4` 与正式候选同树。另有[失效待发与归档保护](evidence/2026-12-12-draft-recovery/README.md#qd-09-移除未派发附件后的归档保护)仅在本地，未并入该提交。
- 2026-12-13 [#192](https://github.com/KPGH-FJ/farfold/pull/192) 合入 `ce81f47c1`。文件树与受测预览 `46e5f1b6e`、正式候选 `f3ea97167` 一致。[主线推送检查](https://github.com/KPGH-FJ/farfold/actions/runs/49050875221)五项及汇总通过，Windows 按范围跳过。[#193](https://github.com/KPGH-FJ/farfold/pull/193) 先前草稿的[文字确认与并发停止](evidence/2026-12-12-draft-switch/README.md#ds-19-首发整合与并发停止)使用模拟桌面接口。同步主线后的交付按最新候选另核。
- 2026-12-13 [#191](https://github.com/KPGH-FJ/farfold/pull/191) 和所含 [#190](https://github.com/KPGH-FJ/farfold/pull/190) 合入 `55a384bc6`，源码树与受测预览 `482e0fbf3` 和正式候选 `5e1571814` 一致。[主线推送检查](https://github.com/KPGH-FJ/farfold/actions/runs/49030605078)通过。Windows 作业按适用范围跳过。

- 2026-12-12 [#187](https://github.com/KPGH-FJ/farfold/pull/187) 合入 `432c32ded`，[主线推送检查](https://github.com/KPGH-FJ/farfold/actions/runs/48964297761)通过。同日 [#185](https://github.com/KPGH-FJ/farfold/pull/185) 合入 `53efd74ae`，[主线推送检查](https://github.com/KPGH-FJ/farfold/actions/runs/48940808577)通过。
- 此前核对远端 `main` 为 [#184](https://github.com/KPGH-FJ/farfold/pull/184) 合入提交 `3d2ef2984465ca005537f24cd3b070d4ce2f54b2`，与装机源码同树。[预览](https://github.com/KPGH-FJ/farfold/actions/runs/48926372272)及[主线推送](https://github.com/KPGH-FJ/farfold/actions/runs/48928878251)通过，Windows 作业按范围跳过。
- [#178](https://github.com/KPGH-FJ/farfold/pull/178) 的 `1e53de70c` 于北京时间 2026-12-11 13:36 合入 `51dafc0de`。当时源码树 `4edb6d13d5337e49db286676878135a355cbce1d` 与合并预览 `1bb1f6bc` 一致；该预览双亲为 `2546cc06` 和 `1e53de70c`。[该次主线交付](https://github.com/KPGH-FJ/farfold/actions/runs/48721995593)通过，受影响工程作业跳过。 [#178 预览作业](https://github.com/KPGH-FJ/farfold/actions/runs/48721389394)
- [P01](#p01) 记录 #176 至 #178 的正式和隔离观察、证明范围及缺口。此前交付原件见[历史批次记录](#历史批次记录)，包括已另行修复并复验的 [P11 历史点失败](#p11)。同候选检查、独立复核和合入后读回按[研发交付](development-delivery.md)；本地非候选材料和私有原件各自留存。

### 第 12 周期现状

历史 S1–S8 及在途 Windows 记录保留作为原件导航；现行结果见[产品验收](#现行产品验收)。

- [首发 21 家](agent-first-release.md#当前保留的-21-项)均已从正式应用正常入口完成 S1–S2 [首轮停点扫查](evidence/2026-11-20-cycle12-s1-s2-sweep/README.md#首轮逐家停点)，从各家实际停点[续验](evidence/2026-11-21-cycle12-s1-s2-restore/README.md)。[逐家台账](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json)的 168 格均有状态，包含部分通过、失败、受阻和未测。19 家各有实际首答记录，适用版本与服务见各自原件。该历史口径下完成整家八项为 0/21。
- [P01 草稿与附件](#p01)、[ARCH-08 权限](#arch-08)和[逐家待配合](#第-12-周期待配合)是接手入口。Gemini CLI、Antigravity 实际登录和旁白实听暂缓。Claude 的部分登录及服务交接、Codex NEW-24 的受影响真实发送按各自条件处理。
- Windows x64 [#179](https://github.com/KPGH-FJ/farfold/pull/179) 已合入 `ea6ac7df1`，即 #184 最终基线。
- 早于当前候选的 `5db9977b` 在 [Windows 专项作业](https://github.com/KPGH-FJ/farfold/actions/runs/48742303791)通过前端、Rust、安装包及聚合；`9cf91d702` 的[未签名包构建、受控安装卸载与合成数据](https://github.com/KPGH-FJ/farfold/actions/runs/48733165767)通过、未启动 Farfold 或 Agent。早期 `51dafc0de` [工程前端及 Rust 失败](https://github.com/KPGH-FJ/farfold/actions/runs/48723521693)、[打包输入摘要不符](https://github.com/KPGH-FJ/farfold/actions/runs/48724421144)和 `000eb3fab` [15 个 Rust 失败](https://github.com/KPGH-FJ/farfold/actions/runs/48729303091)仍属各自候选。实际 x64 启停有旧版现场记录，通知失败，真实使用、迁移和正式桌面链仍有缺口，见 [H18](#h18)。按[当前计划](../plans/agent-access.md)续验，公开交付待用户认可能力。

### 目录改名、重连与待发保护

`e6dbe3db0` 的[保存期间文件失效](evidence/2026-12-12-draft-recovery/README.md#qd-06-待发保存期间文件失效)已用原生文件检查和临时 SQLite 复验。两次误调模拟发送均获拦截，九组恢复后按序接纳。随后在 `5e1571814` 完成[两条带附件待发重启后继续](evidence/2026-12-12-draft-recovery/README.md#qd-08-两条带附件待发重启后继续)，未核外部程序取用正文。

| 层级               | 已核结论与原件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 当前源码           | [#167](https://github.com/KPGH-FJ/farfold/pull/167) 和 [#168](https://github.com/KPGH-FJ/farfold/pull/168) 通过同一[实际合入](https://github.com/KPGH-FJ/farfold/commit/4022d7e9131f6e44a5e23c52ac7d41d05cfbea1e)进入当前基线。已打开对话的重连先固定原工作位置。原位置被改名且旧名只是指向新位置时，有未发工作或未知结果就保留原身份、原草稿、附件引用与应重核的附件、按序暂停的待发、旧结果未知及最后可信正文。等待期间新写的草稿也留在原页面。提示恢复原位置后显式重读，不能迁移到新位置、创建替代对话、重放旧请求或自动发送待发。无本地未发工作等保护条件的普通别名对照仍可读取。 |
| 受控界面及后端     | #167 使用 macOS Chrome、真实目录改名/旧名链接与临时 SQLite，覆盖原草稿、两条待发、结果未知、无新索引、零模型发送及复原目录后读回。#168 从实际可见入口等待受控重连后新输入，对照旧候选编辑框变空，修后原稿留在原页，恢复原名后同页重读；还覆盖首条已接纳但未重读历史的受控状态。此组合没有发送模型请求；实际失效附件及文件权限变化仍按原要求核验。见两份 PR 的验证正文与[前端回归](../src/runtime/sessions.history-queue-recovery.test.ts)、[后端原目录检查](../src-tauri/src/acp_client/session_index.rs)。                                                                           |
| 正式版与真实 Agent | 当前安装含合入源码。上面的 OpenCode 逐条队列、Pi 冷开续答和既有 [真实断线、原 ID 与待发分项](evidence/2026-11-19-cycle12-disconnect-pair-queue/README.md)各自有效。未找到正式版在真实 Agent 上把改名、重连期间继续写、附件变化及旧结果未知放在同一自有样本的回执。这一组合是待复验；有真实失败再定位产品缺陷。                                                                                                                                                                                                                                                                        |
| 原条件与场景       | [完整重读 AC-CONTINUITY-01](specs/conversation-continuity.md#ac-continuity-01)、[待发 AC-REQUEST-02](specs/request-control.md#ac-request-02)、[未知或不完整恢复 AC-REQUEST-04](specs/request-control.md#ac-request-04)。从各场景反查原要求、当前记录和源码。                                                                                                                                                                                                                                                                                                                          |

## 现行产品验收

2026-12-11 初始口径。每行记录其对象的实际覆盖，正式可用还要核对每条路径。旧 168 格、19 家历史首答与其中的未通过和限制保持原结论。新测试首次在本表取得通过时用当次证据日期；既有证据只作为基线引用。 [现行产品契约](../PRODUCT.md#3-当前接入完成标准) · [十组复验场景](specs/infra-journeys.md)

行状态限所列对象及原件标注的候选、条件和分项，不代表普通任务的失败率。原因栏分别说明已核结果、已知问题或外部限制、未测或待复验范围；缺测不计失败，分项已核不提升为整项通过。以下对既有证据的整理不计新增通过。

### 共用基础设施

2026-12-13 本地 `e84521195` 已核[无需填写的确认](evidence/2026-12-12-draft-recovery/README.md#qd-42-无需填写的确认)。独审发现字段校验误拦了省略字段列表的普通确认，离线切换后可主动提交从 0/3 恢复到 3/3，4 种无效结构仍被拦截。正式实测待核。

2026-12-13 本地 `ce1cdaa8b` 已核[提问格式与键盘回复](evidence/2026-12-12-draft-recovery/README.md#qd-41-提问格式与键盘回复)。5 个错误格式均由可交变为禁止提交，改正后 5/5 准确。校验中及错误显示后按键，两个中间版本分别复现的 6 次和 4 次拒绝在末版均降至零。仅模拟接口，正式应用与真实 Agent 待验。

2026-12-13 本地 `a632859ae` 已核[切回后核对提问答案](evidence/2026-12-12-draft-recovery/README.md#qd-40-切回后核对提问答案)。模拟表单越界及精度样本 11/11、无法正确表示的提问 12/12 从可误交变为全部拦截。明确选择空值后正确回复从 0/4 到 4/4。未完成的数字仅保留无效状态。正式应用和真实提问待验。

2026-12-13 本地 `549c10507` 已核[避免屏外按键回复提问](evidence/2026-12-12-draft-recovery/README.md#qd-39-避免屏外按键回复提问)。离线表单、链接各 9 次屏外误回复均降至零，屏外模拟打开从 3 次降至零。可见时各 6/6 回复准确。未打开网址或调用外部服务。

2026-12-13 本地 `ee698c10d` 已核[混排长稿换行与双向选区](evidence/2026-12-12-draft-recovery/README.md#qd-38-混排长稿换行与双向选区)。受控缩窄窗口后，编辑行完整可见从 6/8 到 8/8，正反选区两端从 2/6 到 6/6。仅离线前端。

2026-12-13 本地 `9a7de7675` 已核[审批出现时保留正在编辑的行](evidence/2026-12-12-draft-recovery/README.md#qd-37-审批出现时保留正在编辑的行)。待发下收到审批，中间编辑及向上移一行的 6 组同条件可见从 0/6 到 6/6。末版 44 组均只派发原请求和待发，未发文字保留。仅离线前端与模拟接口。

2026-12-13 本地 `ce21e6b9a` 已核[缩小窗口后继续在末尾输入](evidence/2026-12-12-draft-recovery/README.md#qd-36-缩小窗口后继续在末尾输入)。离线前端直接缩窄后末行可见从 0/4 到 4/4，带一条待发的 6 组对照从 1/6 到 6/6。主动上翻未被拉回底部。未验正式应用。

2026-12-13 本地 `e9d38e0dc` 已核[未选目录时重新确认来源](evidence/2026-12-12-draft-recovery/README.md#qd-34-未选目录时重新确认来源)。文档和音频重确认后，提前丢失原因与保存后残留各由 8 组降到 0 组。另 2 组原页保存成功保持。未选择目录，未派发。仅受控前端。

2026-12-13 本地 `5e16d575c` 已核[重新确认后保存未完成又发送](evidence/2026-12-12-draft-recovery/README.md#qd-32-重新确认后保存未完成又发送)。已建立对话中，文档或音频重确认后反复拒写并再次发送，8 组切回时可见原因从 0/8 到 8/8，均无派发。首次发送见上项。仅离线完整前端，未验正式应用。

2026-12-13 本地 `4efb98307` 续核[看到末尾时仍在编辑上方](evidence/2026-12-12-draft-recovery/README.md#qd-33-看到末尾时仍在编辑上方)。长稿切走后缩窄导致编辑行不可见的两组都已恢复，原位缩放见后续对照。仅离线完整前端，未验正式应用。

2026-12-13 本地 `3e7ea5678` 已核[长草稿的编辑视野](evidence/2026-12-12-draft-recovery/README.md#qd-31-长草稿的编辑视野)。离线完整前端侧栏切回时原可见编辑行从 0/8 到 8/8，「所有对话」从 0/2 到 2/2。该版前台缩窄时末行偏移另见后续对照。[正式附件切回与长稿基线](evidence/2026-12-12-draft-recovery/README.md#qd-43-正式附件切回与长稿基线)另核修复前的 0/2，正式修复对照见 [正式长稿切回与键盘重新聚焦](evidence/2026-12-12-draft-recovery/README.md#qd-45-正式长稿切回与键盘重新聚焦)。

2026-12-13 本地至 `c346a1cb5` 已核[重新准备与首发前的服务核对](evidence/2026-12-12-draft-recovery/README.md#qd-30-重新准备与首发前的服务核对)。受控前端切回立即重试从 0/2 恢复至 2/2，旧查询误关新连接从 4/4 降至 0/4。原请求已交接时不重复派发，当前服务失效仍阻止发送。未验证正式应用或真实服务接纳。

2026-12-13 本地 `f3b0a2742` 已核[停止后切回正在关闭的连接](evidence/2026-12-12-draft-recovery/README.md#qd-29-停止后切回正在关闭的连接)。受控前端关闭失败提示从 0/5 恢复至 5/5，进行中从 0/3 恢复至 3/3，切走未复用确认。仅覆盖显式确认关闭后的反馈，未在正式应用关闭真实工作。

2026-12-13 本地 `9496f5a52` 复验[已确认文档和音频的来源提示](evidence/2026-12-12-draft-recovery/README.md#qd-28-已确认文档和音频的来源提示)。两类附件各三种时序，切回后原因可见从 0/6 恢复至 6/6，另一稿无串入。受控保存、失败重试与保存中切换均通过。此项未进入 #197。后续 #198 正式应用覆盖 DOCX 换版切回和重新确认，音频和发送时来源失效待验。

2026-12-13 本地 `b3fd7fe0f` 的[附件检查逆序与待发编辑](evidence/2026-12-12-draft-recovery/README.md#qd-27-附件检查逆序与待发编辑)已核。受控前端旧成功引起的提前派发和待发替换分别从 1 次降为 0 次，切回可见失败原因从 0/3 恢复至 3/3。正式旧版复现提示丢失，`1b12343dc` 的[正式附件切回与长稿基线](evidence/2026-12-12-draft-recovery/README.md#qd-43-正式附件切回与长稿基线)已核切换、取消与保存，未在真实服务制造误发。

2026-12-13 本地 `04f139755` 的[同一张卡上的多种授权范围](evidence/2026-12-12-draft-switch/README.md#ds-28-同一张卡上的多种授权范围)已核，五组有歧义的快捷键回复由五次降为零，逐项点击均按原选择回复一次。[思考深度的键盘焦点](evidence/2026-12-12-draft-switch/README.md#ds-29-思考深度的键盘焦点)已核明暗两种主题。修复效果限受控前端。

2026-12-13 本地 `ea3318a62` 已核[切回原稿时的未发送原因](evidence/2026-12-12-draft-recovery/README.md#qd-26-切回原稿时的未发送原因)。原稿在检查完成前或完成后返回，六组提示由零组恢复至六组，另一条对话无串入。限受控前端。正式旧版的键盘观察已从现场回执补存四张图和七段读回。

2026-12-13 本地 `9f9a55428` 已核[发送后改选模型或思考深度](evidence/2026-12-12-draft-recovery/README.md#qd-25-发送后改选模型或思考深度)。模拟桌面接口中，旧点击按新设置派发由 8 次降至 0 次。六组保留原稿，两组保留一条暂停待发。四组正常对照和三组跨对话编辑均通过。实际改选及发送未测。

2026-12-13 本地 `dc5b3ec92` 已核[切回后按回车](evidence/2026-12-12-draft-recovery/README.md#qd-22-切回后按回车)。回车误发未完成文件引用由一次降至零，命令从错误首项恢复至原末项。重新扫描、选择失效、附件更新和解除上一条待发送标记有组件回归。[首发目标写入与取消选择](evidence/2026-12-12-draft-recovery/README.md#qd-23-首发目标写入与取消选择)的两项回归已通过。正式版已核[正式切回原选择](evidence/2026-12-12-draft-recovery/README.md#qd-24-正式切回原选择)，回车仅做受控复验。

2026-12-13 本地 `51d825327` 和 `1130b0112` 已核[待发和审批同时出现](evidence/2026-12-12-draft-recovery/README.md#qd-19-待发和审批同时出现)及[命令和文件候选定位](evidence/2026-12-12-draft-recovery/README.md#qd-20-命令和文件候选定位)。离线查看后审批双按钮可用 7/15 → 15/15，候选行完整命中 14/60 → 60/60。已随 [#194](https://github.com/KPGH-FJ/farfold/pull/194) 合入。[正式菜单与切回](evidence/2026-12-12-draft-recovery/README.md#qd-21-正式菜单与切回)另有实机分项，系统缩放未验。

2026-12-13 本地 `9f3993159` 已核[展开待发时停止回复](evidence/2026-12-12-draft-recovery/README.md#qd-18-展开待发时停止回复)。最小窗口双展开时直接点停 0/2 → 2/2，另核短窗鼠标与键盘。此前 `a3ad46362` 已补当前连接操作优先。均为受控前端，正式安装和外部实际终止另验。

2026-12-13 本地 `f4b5fb46d` 已核[重启后的未知结果](evidence/2026-12-12-draft-switch/README.md#ds-26-重启后的未知结果)。未打开时可定位 0/8 → 8/8，19 条对照无误报。`2ceef79d8` 已核[保存待发时的编辑与移除](evidence/2026-12-12-draft-recovery/README.md#qd-17-保存待发时的编辑与移除)，保存时错误开放操作 8/8 → 0/8。均为受控前端。[正式更新与未知筛选](evidence/2026-12-12-draft-switch/README.md#ds-27-正式更新与未知筛选)另核真实未知样本。

2026-12-13 正式版 `4c483863c` 两次[停止后重开两条原对话](evidence/2026-12-12-draft-switch/README.md#ds-25-停止后重开两条原对话)，两轮正文均保留，未重发。**OpenCode 的历史中缺少原停止提示。** 当前官方回放不能据此确认整轮中断。未知工作、草稿和待发记录摘要保持。

2026-12-13 本地 `cd57b826a` 已核[发送期间重新确认权限](evidence/2026-12-12-draft-recovery/README.md#qd-16-发送期间重新确认权限)。保存时改选或重选相同权限，误发由三次降至零。三组切回后明确继续各发一次。仅受控前端，未变更正式权限或安装。

2026-12-13 本地整合 `063e54b32` 已核[只解除点击时的暂停](evidence/2026-12-12-draft-recovery/README.md#qd-15-只解除点击时的暂停)。附件核对时同一位置再次暂停，误发由一条降至零。主输入、编辑后追加和手动继续共 16 组、审批快捷键九组及恢复提示均复验。此处和下文的整合前对照均未替换 #193 安装版。

2026-12-13 在 `4c483863c` 完成一次[正式审批拒绝与切回](evidence/2026-12-12-draft-switch/README.md#ds-23-正式审批拒绝与切回)。切回后只拒绝原请求一次，原工具的结果在客户端仍未知。随后在本地 `fc2198bb3` 核[加入待发期间上一轮结束](evidence/2026-12-12-draft-recovery/README.md#qd-14-加入待发期间上一轮结束)，受控等待保存时主输入框误发由 4/4 降至 0/4，编辑后追加由 3/3 降至 0/3。此修复尚未安装。

2026-12-13 独立于 #193 的本地增量。`ada488472` 在「已知悉」、清空待发、切回后说明[暂停发送的原因](evidence/2026-12-12-draft-recovery/README.md#qd-13-收起提示后的发送原因)，两类未知工作 0/6 → 6/6，继续保持零派发。`9ea1318c1` 复验[屏外审批与快捷键](evidence/2026-12-12-draft-switch/README.md#ds-22-屏外审批与快捷键)，离线浏览器误回从 5/5 降至 0/5，聚焦按钮三种误批全部拦住。正式应用和真实审批另核。

[切回审批倒计时](evidence/2026-12-12-draft-switch/README.md#ds-13-切回原审批时的撤销倒计时)在 `f52f2d4dc` 完成受控复验。切回显示 5 秒的错误从 3/3 降至 0/3，撤销和停止均未提交。另核[两条对话的同编号审批](evidence/2026-12-12-draft-switch/README.md#ds-14-两条对话的同编号审批)五组，分别复验正文和输入。[正式观察](evidence/2026-12-12-draft-switch/README.md#ds-15-正式重开与新连接归属)未触发审批，真实批准、拒绝及撤销仍待验。

[首发核对期间切回](evidence/2026-12-12-draft-switch/README.md#ds-16-附件校验和服务复核时切回)在 `940b0cc84` 完成受控复验。旧稿误发和旧目录框重现均从 2/2 降至 0/2。服务复核期间也验证了交接前取消、交接后继续。另在 `5de7747fd` 核对[移除附件和确认文字后的提示](evidence/2026-12-12-draft-switch/README.md#ds-17-移除附件后的发送错误)，移除失败项后过期提示从 4/4 降到 0/4。完整应用前端用模拟桌面接口复验切换和移除附件，NEW-20 的[整合复验](evidence/2026-12-12-draft-switch/README.md#ds-19-首发整合与并发停止)已补完整前端。另在本地 `bd286d6ed` 核对[冷启首发与切回后重试](evidence/2026-12-12-draft-switch/README.md#ds-18-首次读取位置清单和切回后重试)，按钮与回车两次冷启均首次派发一次，切回后仅主动重试生效。以上首发和提示增量未安装。

| ID          | 对象                                                         | 结果   | 原因                                                                                                                                                     | 证据                                                                                                                                                                           |
| ----------- | ------------------------------------------------------------ | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC-INFRA-01 | macOS 原生隔离候选新库冷启动至窗口可操作、首次实际输入并读回 | 通过   | —                                                                                                                                                        | [desktop](evidence/2026-12-11-infra-baseline/summary.json)                                                                                                                     |
| AC-INFRA-02 | 新稿、Agent 准备及取消                                       | 待补证 | 缺少验证条件，已核 #193 取消选目录后原稿保留、重新准备零发送；准备中取消与异常分支未测                                                                   | [installed](evidence/2026-12-12-draft-switch/README.md#ds-21-正式取消目录与首发)                                                                                               |
| AC-INFRA-03 | 首发、真实派发及回答呈现                                     | 待补证 | 缺少验证条件，旧版因新要求尚未实现失败。新版五类受控通过，Mac 组合实测部分通过，待补同候选双端。#193 首发一次及原生结果有效，首块时刻缺测                | [controlled](evidence/2026-12-16-alpha/README.md)、[real-agent](evidence/2026-12-12-draft-switch/README.md#ds-21-正式取消目录与首发)                                           |
| AC-INFRA-04 | 切换原对话、未发输入及阅读位置                               | 待补证 | 缺少验证条件，已核 #187 切回编辑及 QD-45 侧栏长稿，原键盘回焦失败在 [#198](https://github.com/KPGH-FJ/farfold/pull/198) 正式复测通过。双流长历史联合待验 | [installed](evidence/2026-12-12-draft-switch/README.md#ds-09-同候选正式复验与合入)、[installed](evidence/2026-12-12-draft-recovery/README.md#qd-45-正式长稿切回与键盘重新聚焦) |
| AC-INFRA-05 | 实际并发及跨请求隔离                                         | 待补证 | 缺少验证条件，已核 #193 同家双流及正文归属；并发键入、待回应与断线隔离及跨 Agent 并发未测                                                                | [real-agent](evidence/2026-12-12-draft-switch/README.md#ds-24-正式双对话与单侧停止)                                                                                            |
| AC-INFRA-06 | 审批、提问定位及实际结果                                     | 待补证 | 缺少验证条件，已核 #193 单请求拒绝与切回，步骤结果仍未知；实际批准及多请求对照未测                                                                       | [real-agent](evidence/2026-12-12-draft-switch/README.md#ds-23-正式审批拒绝与切回)                                                                                              |
| AC-INFRA-07 | 按目标停止及实际确认                                         | 待补证 | 缺少验证条件，已核 #193 只停止 A、B 继续完成；后台工具停止和未知结果分支未测                                                                             | [real-agent](evidence/2026-12-12-draft-switch/README.md#ds-24-正式双对话与单侧停止)                                                                                            |
| AC-INFRA-08 | 重启、草稿、原会话和未知结果                                 | 待补证 | 外部能力缺失，已核 #193 冷开两条原对话正文且零发送；OpenCode 2.4.3 未回放整轮中断回执，停止提示缺失；附件与未知组合待验                                  | [installed](evidence/2026-12-12-draft-switch/README.md#ds-25-停止后重开两条原对话)                                                                                             |
| AC-INFRA-09 | 从实际成果定位、打开、核验及导出                             | 待补证 | 缺少验证条件，旧正式版已有返工和另存分项；现候选同一用户流及文件反例待复验                                                                               | [installed](evidence/2026-11-12-cycle5-closure/README.md)                                                                                                                      |
| AC-INFRA-10 | 长历史、并行与长时资源观测                                   | 待补证 | 缺少验证条件，已核隔离候选冷启、纯稿和主进程短时读数；长负载、完整进程资源及同机同行待验                                                                 | [desktop](evidence/2026-12-11-infra-baseline/summary.json)                                                                                                                     |

### 接入路径

| ID                   | 对象                                                     | 结果   | 原因                                                                                   | 证据                                                                                               |
| -------------------- | -------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| opencode/acp         | OpenCode 普通 ACP，正式 2.4.3 / Xiaomi / mimo-v2.6-flash | 待补证 | 缺少验证条件，已核同配置零发送准备与冷恢复，真实续发和 Big Pickle 待发各限原版本与服务 | [installed](evidence/2026-12-11-p01-formal-prepared/README.md)                                     |
| pi-acp/acp           | Pi 普通 ACP，正式 OpenRouter / Ultra / Medium 的已核样本 | 待补证 | 缺少验证条件，原配置同 ID 冷开且显式续答有证，适用基础场景尚未对齐                     | [real-agent](evidence/2026-11-17-cycle12-pi-history-scope/README.md#pi-本机任务双前台停止和冷续答) |
| codex-acp/app-server | Codex 官方 App Server，已批准独立目录的新对话接法        | 后置   | 已批准后置，受影响新真实发送暂停；新建与同 ID 冷开官方权限零发送已有分项               | [installed](evidence/2026-11-22-cycle12-codex-daily-storage/README.md)                             |
| goose/acp            | Goose 普通 ACP 的已核会话工具接法                        | 待补证 | 缺少验证条件，旧会话工具已有实际调用，现候选基础使用另验                               | [real-agent](evidence/2026-11-12-current-session-mcp/saved-editor-summary.json)                    |
| claude-acp/acp       | Claude 官方终端来源的 ACP 接法                           | 受阻   | 缺少验证条件，订阅或 Console 实际登录由用户完成，托管 Messages 交接另核                | [installed](evidence/2026-11-22-cycle12-official-return/README.md)                                 |
| gemini/acp           | Gemini CLI 普通 ACP                                      | 后置   | 已批准后置，实际登录与授权暂停                                                         | —                                                                                                  |
| antigravity-acp/acp  | Antigravity 普通 ACP                                     | 后置   | 已批准后置，实际登录与授权暂停                                                         | —                                                                                                  |

剩余目录条目继续可查各自历史实答、负例和条件。OpenCode 2.4.3 和 Pi 1.7.0 的 12 月 10 日窄例见上方[正式应用基线](#正式应用与最近功能基线)。[21 家及能力范围](agent-first-release.md#当前保留的-21-项)

### 已承诺官方能力

| ID                                       | 对象                                    | 结果   | 原因                                                                     | 证据                                                                                               |
| ---------------------------------------- | --------------------------------------- | ------ | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| pi-acp/acp/original-session              | Pi 支持原对话冷开及显式续答的已测路径   | 待补证 | 缺少验证条件，旧正式样本通过，现候选及同一官方版本待复核                 | [real-agent](evidence/2026-11-17-cycle12-pi-history-scope/README.md#pi-本机任务双前台停止和冷续答) |
| goose/acp/session-http-mcp               | Goose 当前会话的无凭据 HTTP MCP         | 待补证 | 缺少验证条件，旧正式候选实际添加、调用、撤回和冷开范围有证，现候选待复核 | [real-agent](evidence/2026-11-12-current-session-mcp/saved-editor-summary.json)                    |
| codex-acp/app-server/permission-readback | Codex App Server 原账号、实际权限与恢复 | 待补证 | 缺少验证条件，当前仅沿正式新建和同 ID 冷开零发送验证                     | [installed](evidence/2026-11-22-cycle12-codex-daily-storage/README.md)                             |

### 差异化能力

| ID                   | 对象                         | 结果   | 原因                                                                  | 证据                                               |
| -------------------- | ---------------------------- | ------ | --------------------------------------------------------------------- | -------------------------------------------------- |
| shared-browser       | 共用公开网页的授权读取及撤回 | 待补证 | 缺少验证条件，历史按 Agent 有真实窄例，现候选精确页面与实际撤回待复核 | [real-agent](evidence/2026-11-13-cycle7/README.md) |
| lifemodel-collection | LifeModel 真实采集和注入     | 后置   | 已批准后置，依产品契约的授权和范围决定                                | —                                                  |

## 历史批次记录

以下批次各限当时源码、安装与范围。未解决项以当前结论与对应原任务为准。

### 近期合入与安装原件

- 12 月 11 日 13:22（北京时间），`KPGH-FJ` 批准 `be608b86a` 后，`flynvn` 通过 [#177](https://github.com/KPGH-FJ/farfold/pull/177) 合入 `2546cc06`。合入树与受测合并预览 `3e9cba7a` 一致。[主线交付检查](https://github.com/KPGH-FJ/farfold/actions/runs/48720231197)通过，macOS 和 Windows 产品工程作业按范围跳过。合入点上 P01、ARCH-27、151 条原条件和采证工具 8 项回归重新核对通过。
- 12 月 11 日 13:01（北京时间），`KPGH-FJ` 批准 `aa91e812e` 后，`flynvn` 通过 [#176](https://github.com/KPGH-FJ/farfold/pull/176) 合入 `193e9c0e`。合入树与受测合并预览 `422a20e7` 一致。[主线交付检查](https://github.com/KPGH-FJ/farfold/actions/runs/48717571223)通过，按范围跳过 macOS 和 Windows 产品工程作业。合入点上读回 P01、ARCH-27 和 151 条原条件，正式采证工具的 8 项进程识别回归通过。
- 12 月 11 日 11:53（北京时间），`KPGH-FJ` 批准 `f97ff252` 后，`flynvn` 通过 [#174](https://github.com/KPGH-FJ/farfold/pull/174) 将 Harness 四项能力合入 `8c75d079`。合入树与实际受测合并预览 `ac7382b4` 一致，11:54 的[主线交付检查](https://github.com/KPGH-FJ/farfold/actions/runs/48709140193)通过。本次工程范围为研发工具、规则和证据，macOS 与 Windows 产品工程作业按范围跳过。实际 P01 桌面分项及未覆盖场景见[当前任务结论](#p01)。
- #147 的合并预览 `ed69631d` 与合入提交 `623dca82` 的源码树相同。预览 Rust 通过，合入后 macOS Rust 套件 3,102 过、1 败、10 忽略。历史点测试应返回 `point_unavailable`，实际返回 `unavailable`。后续主线 `c9e47be1` 与 `871d9f66` 的交付检查通过，均跳过 Rust 工程作业。历史失败保留，源码修复和复验范围见 [P11](#p11)。[PR 预览](https://github.com/KPGH-FJ/farfold/actions/runs/48541253424) · [合入后失败](https://github.com/KPGH-FJ/farfold/actions/runs/48546694129) · [交付工具检查](https://github.com/KPGH-FJ/farfold/actions/runs/48697326709)
- #173 已获 `KPGH-FJ` 对实际候选的批准并合入 `33dd5e08f`。合并预览和合入后的 macOS Rust 检查均通过。主线库测试 3,103 项通过、零失败，另外 10 项集成测试通过，原失败的历史点用例通过。 [#173](https://github.com/KPGH-FJ/farfold/pull/173) · [主线实际作业](https://github.com/KPGH-FJ/farfold/actions/runs/48703526614)
- Windows 专属交付分类已由 #171 合入。随后查实 `file_access.rs` 下的 Windows 生产模块可在两平台编译测试，也需要 Windows 证据。此次补其精确模块、共享测试及 Windows 专用测试夹具的选择。 [#171](https://github.com/KPGH-FJ/farfold/pull/171) · [分类回归](../scripts/delivery-scope.test.mjs)
- 11 月 22 日的 0.1.7 验收在当时的二进制 `934758e1…` 上观察；11 月 24 日另一 0.1.7 的 `058a8025…` 来自既有本地候选，精确源码树在该记录中未知。这两批及其后同版本候选的结果按各自摘要留存。[11 月 22 日实测](evidence/2026-11-22-cycle12-codex-daily-storage/README.md) · [11 月 24 日安装身份](evidence/2026-11-24-development-delivery/README.md)

2026-11-15 首发范围更新：Kimi CLI Legacy（`kimi`）因厂商停止维护，从源码首发目录、安装入口及整家验收范围移出。当批正式候选实装目录为 28 家，按原八项验收。已有登记、程序、配置、历史与旧证据保留。[首发名单](agent-first-release.md) · [本批实装](evidence/2026-11-15-cycle7-acceptance/README.md)

2026-11-15 首发范围续调：按用户授权从源码首发目录移出 Nova。官方现行 1.1.65 的 V1 权限分支仍不兼容；用户保存后结束原设置终端，正式 1.1.49 仍显示需要登录。本机正式入口已核 27 项且 Nova 退出目录；原 28 家验收和已有登记、程序、配置、历史保留。[范围](agent-first-release.md) · [核验](evidence/2026-11-15-cycle12-continuation/README.md)

2026-11-16 首发范围续调：按用户决定保留 Qoder CLI，将 Qwen Code 移出源码首发目录、新接入入口和整家验收。当时首发 26 家，保留 Qwen Code 已有登记、程序、配置、凭据、对话和历史证据。[范围](agent-first-release.md) · [逐家验收](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json)

2026-11-15 存储恢复：精确清理 8,697 个旧单链接编译对象，删除窗口内可用空间增加约 18.00 GiB。源码、Git、正式应用及证据核对保持，复核时约 19.23 GiB 可用。清理后已恢复第7周期开发验证。[维护记录](maintenance/2026-11-15-storage-cleanup.md)

2026-11-15 官方替代核验及后续结果：Amp、fast-agent、Pi 保留首发候选，三家八项仍逐项验收。

- **Amp**：厂商 CLI、SDK 和公开接口有原线程查询、读回及续接路径。第 12 周期已通过厂商 CLI 登录和 MiMo 实测，显式模型续答及未映射的厂商旧线程带入仍待，见下文。所核 SDK 的取消信号只到本地 CLI 进程，原任务实际停止和可传入 Farfold 的审批仍待证。厂商已撤下真分支，按 P11／ARCH-33 保留该官方缺口。[核验原件](evidence/2026-11-15-official-alternatives/amp.md)
- **fast-agent**：同安装 0.10.1 的官方终端委托在受控样本中已证 Farfold 可精确终止自己持有的命令并保留另一会话。用户已批准按产品契约 §11 逐次审批官方工具终端。本机正式版限定已登记的 macOS fast-agent 对话启用。实际审批列出程序、参数、工作目录；一次批准后运行，按钮停止实测 Shell 与子进程退出，同版正式复验两条任务同时运行：A 被停止，B 保持实际执行并自然完成；A 退出冷开同原对象后准确续答。工具实时终态仍未知。 [组合实测](evidence/2026-11-15-cycle12-continuation/README.md) · [审批实测](evidence/2026-11-15-cycle12-fast-approved/README.md)。Agent 自管、持久及外部工作仍需可控制原任务的官方入口。旧正式停止失败保留。[第 12 周期续验](evidence/2026-11-15-cycle12-followup/README.md) · [核验原件](evidence/2026-11-15-official-alternatives/fast-agent.md)
- **Pi**：官方 1.5.2 SDK 受控验证双会话的 MCP 访问、拒绝、撤回后失效、冷开原 ID 和隔离停止；现选 0.87.1 与目录适配器 0.0.34 的缺口仍在。Farfold 可研究原生官方接法，先用原对象核版本身份、权限、回收及许可范围。[核验原件](evidence/2026-11-15-official-alternatives/pi.md)

2026-11-13 批次记录。**当时正式版对应 9f08c7cfd，第 6、7 周期的完整原条件仍未全部通过。** 本批新增按已知标识带入历史，修复常用指令和历史读取的键盘焦点、网页保护输入拒绝说明，均有正式分项；Goose真实旧正文已读取并明确加入。OpenCode小米MiMo待确认通知出现一次、点击回原对话，实际声音被macOS的displayShared抑制。用户暂缓旁白，具体依赖及未覆盖条件分列。原 151 条与当时逐家八项的证据保留。[唯一计划](../plans/agent-access.md) · [本批证据](evidence/2026-11-13-cycle67-closure/README.md)。当时第5周期两种正式在途取消仍未验，原专项收口依据保持。

**11月13日历史恢复修复已完成正式复验。** 用户批准的同安装官方 fast-agent 只读导出接回普通冷开；原正文、工具、截图及模型选择保持。双浏览器受控、独立复核及七项工程通过（2,589输入稳定；前端10,770项，Rust2,764过/11忽略）。e32此前旁白实听仅确认导航标签，准确结果句仍未确认；Goose此前旧工具名4次无效调用保留，后续新名称的单次许可和通知正例不倒填旧失败。临时提醒与旁白偏好已恢复。[分层证据](evidence/2026-11-13-cycle7/history-supplement-summary.json)。

2026-11-16 首发范围续调：用户决定将 DimCode 移出首发、新接入和整家验收。当批正式版目录与新对话选择器已核为 25 家，保留已有程序、登记、配置与历史。[范围](agent-first-release.md) · [实装](evidence/2026-11-16-cycle12-service-diagnosis/results.json)

2026-11-16 首发范围续调：按用户决定将 Factory Droid 与 Poolside 移出首发目录、新接入入口和整家验收。当时正式版探索目录与新对话选择器已复验，首发剩 23 家。两家的程序、登记、配置、凭据、历史和旧证据保留。[范围](agent-first-release.md) · [当前验收表](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json) · [正式复验](evidence/2026-11-16-cycle12-retire-poolside-factory/README.md)

2026-11-16 首发范围续调：按用户决定将 Kimchi 移出首发目录、新接入入口和第 12 周期整家验收，正式版探索目录显示 22 家，新对话选择器搜索 Kimchi 无匹配。已有程序、登记、配置、凭据、历史和旧证据保留。[范围](agent-first-release.md) · [当前验收表](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json) · [正式复验](evidence/2026-11-16-cycle12-retire-kimchi/README.md)

2026-11-17 首发范围续调：当前已选的本地 Onde 模型找不到，且未发现可用且已选的兼容服务。依用户授权将 siGit Code 移出首发目录、新接入入口和第 12 周期整家验收，正式版已复验 21 家。探索和新对话入口搜索均无匹配，已有程序、登记、配置、凭据、历史和旧证据保留。[范围与依据](evidence/2026-11-17-cycle12-retire-sigit/README.md) · [正式复验](evidence/2026-11-17-cycle12-models-and-sigit/README.md#正式安装与-21-家目录)

### 11 月 22 日验收基线与近期受控分项

12 月 9 日源码候选修复了回复中代码块的复制反馈。Chrome 158 在独立页面拒绝剪贴板写入时，原代码保留，界面提示复制失败并可重试；受控成功写入逐字核对该代码块内容。连续两次点击时，旧回执和旧计时器不会提前清除最新成功提示。实测未改系统剪贴板，未发送 Agent 请求。

12 月 9 日源码候选修复了模型搜索框误把输入法确认键当成选项确认的情况。Chrome 158 通过受控输入法组合与边界按键复验，普通对话「模型与来源」中完成中文查询只保留搜索，组合期间的退出和方向键也保留候选框及当前高亮，下一次普通回车才出现待确认选项。已保存的原模型保持，未发起配置保存或请求。未实测 macOS 物理输入法或 WebKit。

12 月 9 日源码候选修正对话 Markdown 导出结果。Chrome 158 普通对话菜单与同基线 Rust 文件操作实测，从自有目录别名保存后，成功页显示真实发布位置；随后把别名改到独立文件，成功页的路径仍找到原导出。缺失、错类或不完整的桥接回执均显示保存未确认，未自动重写。选择器受控，未发起 Agent 请求。

| 范围              | 当时核对结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 第 12 周期基线    | 首发 21 家，168 项均有明确状态，整家 0/21。2026-11-20 从正常入口按同一 S1–S2 流程走完首轮，之后按停点修复和复验。本轮 19 家已收真实首答。Codex 旧版 1.13.1 曾实答且零工具，实际工作区可写。旧正式入口受诊断锁干扰的超时已复验恢复，168 毫秒完成原程序检查。新版独立连接有原账号、实际只读、原模型与 Responses 握手证据。经新授权的单条短测已在官方独立入口准确实答，原厂 CLI 断网也能同进程核对已存登录、实际只读与 6 Astra / Ultra。正式版模型准备页用官方 CLI 0.171.0 零发送核到原本机账号、OpenAI、6 Astra / Ultra、实际只读与工具网络关闭。本轮另从正式新对话接通官方 App Server，新建和同原 ID 冷开的实际权限零发送验证已通过。正式发送仍待。 [新对话复验](evidence/2026-11-22-cycle12-codex-daily-storage/README.md) · [模型准备回执](evidence/2026-11-22-cycle12-codex-formal-setup/README.md)[Codex 续验](evidence/2026-11-22-cycle12-codex-startup-and-route/README.md) · [CLI 断网回执](evidence/2026-11-22-cycle12-codex-cli-readiness/README.md#同一官方连接的实际回执)。其余两家实际授权暂缓。Devin 沿现有免费账号临时选 Flash Medium 后已实答。OpenCode 和 Copilot 已分别复用同一已存 Chat Completions、Messages 及 Responses 服务，整套仍开放。[当前续验](evidence/2026-11-21-cycle12-s1-s2-restore/README.md) 先前正式应用 `72e971df5` 的既有分项保持。fast-agent 首次带入 CLI 对话及原工具回读已验，本机命令退出、双任务隔离和原工具中断回放有证。CodeBuddy 原目录 Hy4 / On 实答、切换、双前台实停、同会话冷续答有证。OpenCode、Goose、Claude 断线冷开保留两条待发，各有明确继续后按序实答的样本。Goose 较早续发遇网络错误，保留原 C；新断线样本的独立子进程自然结束，回收及终态仍待。OpenCode 认证取消回原草稿及焦点已验。Grok 双审批及只启动最终目录已验。S1 普通取消返回已验 19 家，18 家恢复目录后可发送，零模型请求。Amp 双前台实停及冷开有证。Copilot 双前台实停为 A 1.0.114、B 1.0.112，工具终态待官方。Dirac 正式入口可各自读取两个目录的规则。MiniMax 原目录 0.7.7 双后台实停有证；冷续答结束约慢 600 秒。 |
| 当批正式应用      | `/Applications/Farfold.app`，`ai.farfold.desktop`，0.1.7，macOS arm64。CDHash `d8394351fa4d844f7d977428d7ea41222a2cb357`，可执行文件 SHA-256 `934758e1b7ec280ba85bc729053d417ec2f28cafdca1158e98ce62a640d3a4d8`。首发目录 21 家。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Mac 工程与安装    | 2026-11-22 当批正式版的 Codex 新建与同 ID 冷开零发送复验已通过。前端 11,121 项、Rust 2,878 项、Clippy 与 arm64 打包通过。恢复共用设置忙保护原顺序后，从当前安装版再次核对同 ID 冷开。[正式复验](evidence/2026-11-22-cycle12-codex-daily-storage/README.md)。此前正式版的 Codex 零发送准备已复验，类型、格式、104 条受影响前端和锁定 arm64 打包通过。 [准备页安装证据](evidence/2026-11-22-cycle12-codex-formal-setup/README.md)。此前 Goose 统一 API 的正式版通过首答、冷开续答和 401 提示。前端 11,108 项、类型、Rust Goose 9 项、Clippy、arm64 打包和安装校验通过。停机窗口 264,507 项数据元信息与六份关键摘要保持。[Goose 正式复验](evidence/2026-11-22-cycle12-sdk-and-goose-isolation/README.md#goose-正常入口首答冷续答与-401)。上一批 API 服务直达编辑及保存保护有正式分项、Rust 2,853 个单元与 10 个集成、最终相关回归和 Clippy。[上一批复验](evidence/2026-11-22-cycle12-service-edit/README.md#正式版复验与保存保护)。此前官方页面返回复查有正式证据。[返回复查](evidence/2026-11-22-cycle12-official-return/README.md#官方说明返回)。2026-11-21 Codex 权限分组批次 Rust 2,851 个单元与 10 个集成、Clippy 及格式通过。[前一批工程](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#codex-单次首答与实际权限)。此前接入方式、网关保护和 Pi 原设置恢复的检查保留。[工程与正式复验](evidence/2026-11-20-cycle12-s1-s2-sweep/repair-retest.md#最新正式版复验) · [此前另存验收](evidence/2026-11-20-cycle12-destination-shift/README.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 当前开发环境      | macOS 27.0（26A425），Node 22.22.3、锁定 pnpm 9.15.0、Rust/Cargo 1.96.0、Xcode Command Line Tools 可识别。[环境恢复证据](evidence/2026-11-04-development-environment-restoration/README.md)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 11 月早期 Windows | 当时完整 CI 成功为固定源码 `2e23056cc` 的 [41931045918](https://github.com/KPGH-FJ/farfold/actions/runs/41931045918)，含未签名 NSIS 构建。后续固定 `5598138f2` 定向原生 30 项、前端 20 项通过。安装修复版 `5b9f1449a` 的 [41984263036](https://github.com/KPGH-FJ/farfold/actions/runs/41984263036) 因付款或支出额度未获运行机器；该候选的安装、卸载及桌面流程未执行。后续独立证据见 [H18](#h18)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

2026-12-09 macOS 候选包记录器已能拦下缺少 Qoder 历史读取文件的包。第 24 轮本机包仅有资源目录，先前检查接受，新增检查在同一实物上报出缺件。第 26 轮本机包核到锁定 SDK 1.0.61、三个直接依赖的清单和 243,119 字节公开入口均与同次暂存一致。该次核验未读取用户的 Qoder 历史。

第 24 轮包声明最低支持 macOS 10.13，但主程序需要 11.0，新增检查拒绝该包。第 26 轮成品的两处版本均为 11.0。第 29 轮成品的 3,502 个 Qoder 配套文件与同次暂存逐字节相同。隔离副本删除一个实际导入的配套文件后，新增检查拒绝该包。上述证据对应各自原候选，当前合入候选的 macOS arm64 打包待验。[系统版本核验](https://github.com/KPGH-FJ/farfold/pull/164) · [配套文件核验](https://github.com/KPGH-FJ/farfold/pull/166)

**管理程序中拒绝卸载时保留原连接。** 确认后发现目标已是当前程序、登记已失效或位置已变化时，先解释原因，仍可沿原连接对话。受控原生命令在真实临时 SQLite 和安装目录中逐项复验，三个拒绝后原子进程继续回应。正在工作的情况仍保留，闲置旧版本仍可正常卸载，原接入和当前程序保留。正式环境待验。 [卸载入口](../src-tauri/src/installations.rs)

**11月11日空间清理。** 精确删除34,160条可重建编译文件路径，22条硬链接未闭合路径保留；删除窗口内可用空间增加约30.92GiB。未选中工程文件、源码、Git、正式应用、证据和备份强校验前后相同，应用数据/日志元数据相同。[清理记录](maintenance/2026-11-11-storage-recovery/README.md)。619份安装清单另经全量字节与必要属性核合，607份透明压缩减少25.80GiB分配空间，其余12份保留；原路径与引用不变。19:27复核时约60.40GiB可用。后续编译会重新占用部分空间，不把当时可用量当持续保证。

**第5周期补验与出口。** 原2,531个工程输入中，仅文件复制模块增加`cfg(test)`测试入口，其余输入逐项SHA相同；正式程序SHA未变。真实后台IO一次通过，取消后完整恢复；受影响模块24项通过/1手动用例常态忽略，Rust格式通过。真实WebKit/React/Worker单次18项通过；双路独审通过。已有完整工程与正式证据按未变输入复用，本次零模型请求、零正式启动，无需重新打包安装。[收口记录](evidence/2026-11-12-cycle5-closure/summary.json)。

**第6周期现按原阶段范围收口，第7周期可执行交付已补齐一批，完整条目仍保留具体余项。** Goose共用网页许可、同请求PNG、撤回和取消的既有正式分项保持。OpenCode此前沿已有Big Pickle/build选择只发一次公开页请求，184秒内未出现回复、工具或审批，正常停止后无可展示结果；精确原生记录已有用户消息，不能归为发送前丢失。后续从同一精确SID原日志查得build/title均报告免费额度已用尽，早于取消；没有HTTP状态证据，当前额度未重探；本次原ACP错误包缺失，无法判断传递，不重试或换模型。fast-agent/Mistral新macOS连接已完成无秘密多连接及正常ACP入口接线，独审和完整工程通过并安装。两家零发送正式阶段各自就绪及正常退出；fast-agent随后单次真实网页截图经两层单次许可完成，未留下持续页面授权。Mistral随后经用户明确追加的一次请求也完成网页调用，冷开可恢复正文及工具步骤；初次PNG未作为图片展示，后续16ee已修并正式零发送复验图片及原字节ZIP。两家正例不证明其他停止/恢复组合或整家通过。Pi缺官方路由、Codex受NEW-24限制；该时点 Mistral 的原单次及追加单次均已用，第 12 周期已获后续实测授权。搜索/整理/导出正式结果及本轮五家只读调查见[本批记录](evidence/2026-11-13-cycle7/README.md)，原完整要求保持。

**11月13日编译空间恢复。** 精确清理5,862个超过一小时的单链接Mach-O编译对象，仅位于`src-tauri/target/debug/deps`；实测可用空间约2.37→14.38GiB。源码、应用、数据与备份不在删除清单；四个明确保护文件摘要前后相同，未声称全量数据重验。[本批清理记录](evidence/2026-11-13-cycle7/storage-summary.json)。

12 月 9 日源码候选修正两个准备状态读取交错时，旧连接覆盖已核实新账号或重新显示已关闭连接的问题。浏览器使用正式状态读取及卡片逻辑、受控桌面回报核对换号和关闭两种顺序；过期失败也随旧读取丢弃，当前读取失败可见并可刷新。正式应用与真实账号待复验。

12 月 9 日源码候选修正连接已经成功、随后清单读取失败时错误报告连接失败的问题。普通连接和重新连接保留本次握手结果，独立提示清单读取问题。程序管理页也保留已确认的程序选择，再次读取清单不会重复连接或切换。受控浏览器复核了连接、切换与清单失败后的刷新；未连接真实 Agent。

12 月 9 日复核 Windows 两轮完整工程原始日志，均只在更新包慢速下载的测试服务端收到连接重置。源码候选已让本机模拟服务读完整份 HTTP 请求头后回复，原有持续进展和停滞的超时判据保持。本机三种回环情形通过，Windows 候选定向复验及公开更新渠道的实际安装仍待核。

## 第6、7周期出口与具体余项（2026-11-15复核）

用户于11月13日明确暂缓旁白部分，继续其他第6、7周期开发；旁白实听与准确结果播报保留未验证，不作为本轮推进阻塞。键盘、焦点、主题和窗口布局继续。

**第 7 周期按既定阶段范围收口。** 第 7 周期五家按各自证据或具体依赖留档，完整条目中的其余组合、自然满 30 天样本和逐家首发验收继续按原条件跟踪。

**第 8 周期按既定阶段范围收口。** 在正式版核实 1,000 条历史的正常打开和完整搜索、双 Agent 实际并发任务及工作目录边界。从同一对话分别核实在途 Wi-Fi 关闭恢复、等待提问时真实整机休眠唤醒及原轮完成。安全回收沿用既有明确原件和本批保护复验。五家按具体样本或官方依赖留档。[第 8 周期回执](evidence/2026-11-15-cycle8-observation/README.md) · [五家待验条件](evidence/2026-11-15-cycle8-intake/README.md)

**第 9 周期在 11 月 15 日暂停，12 月 14 日[恢复](../plans/active/windows-desktop.md#当前执行位置)。** 11 月 15 日用户要求第 10–12 周期的 macOS 能力完成后再续 Windows。当时已核历史 Windows 原件及本机定向回归，无该轮 Windows 实机结果。新的 [Windows CI 43690997618](https://github.com/KPGH-FJ/farfold/actions/runs/43690997618) 因付款或支出额度未获运行机器，零步骤。第 9 周期工作区的 Windows 目标交叉 Clippy 出现平台条件和测试代码警告，退码 101，当时未修。该轮 Windows 安装、升级、卸载、路径与凭据、终端进程、网页与通知待实机验证。[H18](#h18) · [P49 桌面证据](evidence/2026-11-15-cycle9-desktop/README.md) · [唯一计划](../plans/agent-access.md)

**第 10 周期按既定阶段范围收口。** DimCode、Autohand、Antigravity、MiniMax、siGit 均从正常入口查历史和已有设置。MiniMax 找到原自测标题，其余本次范围返回空。Antigravity 和 Autohand 需要登录，DimCode 会话打开返回内部错误，MiniMax 原模型不一致而保留，siGit 仅确认模型选项能读取。按标识读取的认证交接已修并更新正式版，明确认证返回的同动作只在受控回归验证。本批五家的实际续答、工具审批及整家八项仍未通过。[逐家结果](evidence/2026-11-15-cycle10-macos/README.md)

**第 11 周期按既定阶段范围收口。** Cursor、Gemini、Grok Build、Kimchi、Nova 均走正式版历史与账号入口，当时 28 家均已纳入分批验收。Cursor 新自测成功，冷开同一原对话读取原正文并准确续答，原标识和配置一致。Gemini、Grok、Nova 需认证，Gemini 当前未提供列表且旧版历史读取有上游修复，Nova 权限待官方兼容。Kimchi 新测试返回内部错误，一次停止未获确认。其原目录连接超时的同动作已在新版复验准确提示，历史文件保持。本批整家八项和真实审批仍未通过。[逐家结果](evidence/2026-11-15-cycle11-macos/README.md)

**macOS 第 12 周期的历史缺口。** 原 28 家的 224 格已逐家对照并列缺口；调整前 21 家的 168 格记录中整家 0/21。前序正常入口 28 家逐个点验，12 个无索引退役条目退出选择，Nova、Qwen Code、DimCode、Factory Droid、Poolside、Kimchi 和 siGit Code 后续移出首发，原登记保留。Cursor 文件交付与单次批准有正例。旧 2026.09.28 实测停止失败；升级 2026.11.13 后，已从正常入口停掉前台 Shell 及其子进程，工具终态仍未知。正常退出并冷开同一原对话后，沿用 Auto 明确续答通过，无自动重发。受监视的后台 Shell 仍缺官方精确停止入口。双前台隔离最新复验见下。Copilot 与 Pi 找到并预览原正文，原配置未确认而保留只读。Dirac 0.5.21 早期样本冷开原正文及配置，0.6.0 已停止样本的正文缺失见下；Qwen Code 移出前的单次无正文后停止已确认，Poolside 新请求曾报告内部错误，Devin 旧样本曾读取失败，Cline 旧版曾初始化早退。依赖涉及账号、原历史、官方能力与实测负结果。Windows 与公开交付仍按既有顺序。[续验](evidence/2026-11-15-cycle12-followup/README.md) · [本轮细节](evidence/2026-11-15-cycle12-macos/README.md) · [28 家八项](evidence/2026-11-15-cycle12-macos/acceptance-matrix.md)

**11 月 17 日历史和停止续验。** Dirac 原免费模型准确续答，Kilo 免费 Ultra 普通新建实答并冷开原正文。Grok 两条前台命令并行时只停 A，A Shell 及子进程退出，B 原任务完成，冷开 A 后手动续答通过。MiniMax 已移交后台的命令仍继续运行，S7 保留失败。CodeBuddy 原模型与当前选项不同，保留原选择且零发送。已修正常搜索优先级和发现、预览、带入时的目录冲突。[本批证据](evidence/2026-11-17-cycle12-history-and-stop/README.md)

**11 月 17 日文件交付与首发复验。** Grok 以原服务及 Grok 4.7 / Low 实际读写，一次批准后成品从本轮产物打开。MiniMax 小米 MiMo 新草稿原先因保留的配置通知卡在发送前。新版保存退出冷开保留同一草稿，实际切换和读回已选 MiMo 后只手动发送一次，成品从本轮产物打开。两份磁盘成品逐字节核合且原件未改。MiniMax 本次未触发审批，两家的其他权限、双任务及停止继续按原条件验证。模型无替代选项时的只读显示已改并通过受控回归。[实测记录](evidence/2026-11-17-cycle12-file-validation/README.md)

**第 12 周期四家并行控制续验。** CodeBuddy、Kilo、Devin 双前台真实停止、原草稿冷开和续答有证。Dirac 新版解决短前台命令的子进程残留，原历史正文缺口已定位。MiniMax、Copilot 与 Pi 的独立候选、依赖及实际验收条件见本轮证据。当前应用源码与上批一致。[最新正式回执](evidence/2026-11-17-cycle12-four-agent-control/README.md)

**2026-11-20 第 12 周期正常入口补验。** Devin 连接意外退出后原独立 Shell 继续约 158 秒并自然结束，Farfold 保留原结果未知；同原 ID 热重连和冷开保留草稿、两条待发，一次明确继续后按序各答一次。原任务自动收回或精确查询、结束等待官方。Cursor 单次拒绝有正式回执，冷开仅保留通用工具结束。Copilot 原件、成品与两次打开有可复核证据。Claude 默认范围和原目录均命中同一已加入对话，零发送。 [正式回执](evidence/2026-11-20-cycle12-native-entry/README.md)

**Copilot 按工作文件夹查找已验两处原目录。** 两处各找到对应的已加入自建对话，另一自建目录查无记录。默认首页显示 19 条，两条自有样本各出现一次，没有「加载更多」。未打开原停止样本 A。实际翻页等官方列表返回有效下一页游标后复验。 [首组目录](evidence/2026-11-20-cycle12-copilot-directory-discovery/README.md) · [另一原目录和首页](evidence/2026-11-20-cycle12-copilot-additional-directory-pagination/README.md)

12 月 9 日源码候选改善长对话中文件清单的打开时间。Chrome 158 中，在一万条旧消息后查看同轮的一千二百个文件位置，生成清单只需核对一次所属轮次。两组次序交错的测量中，内容栏同步挂载的中位数由约 88 毫秒降至 3–5 毫秒；一千条消息和一百个文件的位置由约 4 毫秒降至 3 毫秒。合成场景只读取内存中的报告，未核对磁盘存在、未派发模型。

**Claude 与 Copilot 的同名成品各自另存已验。** 从两个原对话分别进入同名 `result.txt` 的交付入口。Claude 首次取消选择器时未写盘，随后两份成品各自另存，副本逐字节相等、原件和修改时间保持。两条原对话只读取历史。其他取消时机和失败组合按 P14。 [正式回执](evidence/2026-11-20-cycle12-same-name-delivery-copy/README.md)

**Claude 与 Copilot 的同名目标覆盖取消已验。** 两条原对话各自打开 `result.txt`，向各自预置的同名目标另存，在系统替换确认中取消后返回原预览。两份原成品及两份目标的字节、身份和修改时间保持，未新增保存记录。 [正式回执](evidence/2026-11-20-cycle12-same-name-overwrite-cancel/README.md)

12 月 9 日源码候选改善文件交付退路。普通文件预览在系统无法直接打开已核实格式时，保留「在文件夹中显示」和「完整文件另存为…」。Chrome 158 与本机 Rust 文件核实及复制代码联验，两个临时目录内的同名文件内容不同，实际另存副本与手选原件逐字节一致，同名文件保持。原件随后确实被改写时，仍撤下先前核实的操作并显示重新打开入口。系统选择器和定位请求为受控响应，未实际启动 Finder 或默认应用。

12 月 9 日源码候选改善了文件列表返回位置。Chrome 158 中，103 个不同路径的同名文件分为三组；从第三组打开所选文件并返回，列表回到同组，键盘焦点回到此前所选的文件。在预览期间切换到另一段含相同路径的 106 项对话，显示该对话第一组，未自动打开文件。使用自建对话与真实临时文件，未派发模型或启动正式应用。

**Claude 与 Copilot 的同名目标确认替换已验。** 正式 `87ac54ec2` 分别对自建同名目标点一次系统「替换」。Farfold 两次均显示「此次保存未完成。目标文件已存在，未覆盖它。」原件及既有目标的字节、身份和修改时间保持，未留临时文件，未显示保存成功。 [正式回执](evidence/2026-11-20-cycle12-replace-conflict/README.md)

12 月 9 日源码候选修正工具步骤的文件卡在文字解码失败后撤下完整另存的问题。Chrome 158 使用该卡手选另一目录的 12 字节非 UTF-8 文件。真实 Rust 核对全部字节后返回无法作文字显示，候选保留文件位置和完整另存，可将同一文件逐字节复制到指定位置。Agent 提供的文本片段和本机文件仍各自显示。同名文件保持，随后原件发生变化时旧另存入口撤下。本轮使用受控选择器及本机真实文件，未启动正式应用。

12 月 9 日源码候选复验了文件管理器未能显示位置时的两条退路。普通文件卡片和文件预览都保留已核实文件，可重试定位或另存完整文件。Chrome 158 接入本机 Rust 身份检查及复制，受控模拟系统定位失败，两个入口另存副本都与手选原件逐字节一致。同名的另一份文件保持。改写原件后，两处均撤下此前核实的另存操作。未启动 Finder 或正式应用。

**Claude 与 Copilot 的已保存副本均可从保存记录定位。** 从「文件保存」分别点击对应记录的「显示副本位置」，访达依次只选中各自的 71 字节及 45 字节副本。两份原件及副本的字节、文件身份与修改时间保持，零模型发送。 [正式回执](evidence/2026-11-20-cycle12-saved-copy-finder-reveal/README.md)

**Claude 与 Copilot 的已保存副本均能直接打开。** 从「文件保存」分别点两份准确记录的「打开副本」，文本编辑器实际打开对应完整路径及原有两行内容。原件和副本四份文件的内容、身份及修改时间保持。 [正式回执](evidence/2026-11-20-cycle12-saved-copy-open/README.md)

**11 月 20 日大文件另存记录（当前范围见 [P22](#p22)）。** 从两条原对话各打开一份自有 256 MiB 文件，以本机只读回环源给写入留出时窗，目标仍是本机独立 APFS 目录。目标已有实际部分字节后各点一次取消。分别在写入 59,244,544 和 62,390,272 字节后结束，界面只报已取消，目标和临时文件均不留，原件字节、身份及修改时间保持。首轮全本地的 Claude 复制约 205 毫秒即完成，保留该次观测。 [正式回执](evidence/2026-11-20-cycle12-large-copy-cancel/README.md#两个原对话的正式界面在途取消)

**Claude 与 Copilot 的写入途中目标位置变化已验。** 旧版已保护文件和清理临时文件，但误报原文件变化。修正版 `72e971df5` 从两条原对话重验，两个测试累计各写入 1 MiB 后交换各自的一对自建目标目录。界面均准确显示「目标位置已变化，请重新选择」，没有成功提示。原件和既有目标的字节、身份、修改时间保持，未发布副本，临时文件均清除。 [正式回执](evidence/2026-11-20-cycle12-destination-shift/README.md)

**Claude 与 Copilot 从不可写位置恢复另存已验。** 系统选择器分别交回实际选址，Farfold 的保存记录均以 0 字节结束，显示「无法写入目标位置」。两份原件和两个不可写目录内的预置文件保持，未发布副本、无临时残留。各明确改到正常目录再保存一次，71 字节及 45 字节副本与原件逐字节一致，均从对应记录实际打开。 [正式回执](evidence/2026-11-20-cycle12-unwritable-save-recovery/README.md)

**Claude 与 Copilot 副本的等长内容变化均已实测拒绝打开。** 各自在独立目录保存的 71 字节及 45 字节副本，分别只改首字节，文件路径、身份、大小和修改时间保持。从各自原保存记录点「打开副本」，Farfold 提示副本或保存位置变化，文本编辑器均未打开被修改的副本。原件和恢复副本保持。 [Claude 正式回执](evidence/2026-11-20-cycle12-saved-copy-integrity/README.md) · [Copilot 正式回执](evidence/2026-11-20-cycle12-copilot-saved-copy-integrity/README.md)

**Claude 与 Copilot 移走副本后拒绝打开和定位已验。** 各将独立副本同盘移到另一目录，原保存路径缺少该文件，移走的副本和原件保持。各从原记录点一次「打开副本」和「显示副本位置」，均显示「无法读取副本，请检查保存位置和访问权限」。文本编辑保持原对照文稿，访达停留在原先的对照目录并只选中原对照项。另处同名文件和旧目录邻近文件保持。 [正式回执](evidence/2026-11-20-cycle12-moved-saved-copy/README.md)

**Claude 与 Copilot 的同名同内容替代文件均被拒绝。** 两条原保存路径各放入名称、字节、大小、权限及修改时间一致的新文件，文件身份与原副本不同。分别从原记录打开及定位，四次均提示「副本或保存位置已变化」，文本编辑维持原文稿，访达保持对照目录和唯一选中项。原副本与替代文件均保留。 [正式回执](evidence/2026-11-20-cycle12-saved-copy-same-content-replacement/README.md)

**Claude 与 Copilot 放回原副本后打开及定位均恢复。** 各以原文件身份放回同一路径，再从同一保存记录打开及定位。文本编辑实际打开各自完整的 71 字节及 45 字节副本，访达各只选中准确的同一文件。原成品和另置替代文件保持。 [正式回执](evidence/2026-11-20-cycle12-saved-copy-restored/README.md)

**第 12 周期的 21 家缺口已按八项逐家盘点。** 接续时的 168 个状态与余项已单独保留，持续实测见现行验收。Gemini CLI、Antigravity、指定原会话及各项官方依赖依现行安排续接。 [接续前盘点](evidence/2026-11-20-cycle12-gap-review/README.md)

**Mistral Vibe 的在途断线恢复实测失败。** 正式 `72e971df5` 保住两条待发、原设置和独立草稿，原 Shell 与子进程在连接丢失后继续并自然结束。热重连及冷开各只发一次原对话读取，均触发官方 2.25.8 在原轮重新推理并提议新工具，原脚本只执行一次，待发未发送。两次读取均未完成，继续发送仍待验。 [正式回执及官方复验条件](evidence/2026-11-20-cycle12-mistral-queue-recovery/README.md)

**Amp 的实际设置终端取消与 Kilo 的原目录查找已验。** Amp 从未发草稿真实启动设置终端并在未输入时取消，回到同一文字、目录、模型和焦点。Kilo 正常入口在原目录找到准确的已加入记录，独立空目录无记录，未加载原正文或再次加入。 [正式回执](evidence/2026-11-20-cycle12-amp-kilo-entry-followup/README.md)

**Goose 同一工作目录双任务实停通过。** 正式 `72e971df5` 两条正常对话均使用已保存的免费 Super VL / Off，四个原工具进程确实重叠。只点停 A，A 的 Shell 和子进程实际结束、未出成品；B 原进程继续，交付准确的 29 字节成品并显示已完成。厂商本机记录有 A 原工具明确中断，Farfold 原步骤仍显示未知。同一目标文件的并发修改仍未验。 [正式回执](evidence/2026-11-20-cycle12-goose-same-folder-stop/README.md)

**CodeBuddy 原目录断线后两条待发恢复已验。** 正式 `72e971df5` 以原 Hy4 / On 启动自有命令。受控中断该连接后，原命令和子进程退出，结果保持未知。热重连及正常退出冷开均保持原对话、两条待发、设置和独立草稿。冷开只点一次继续，B、C 依序各发一次并实际完成，原命令未重跑，独立草稿仍在。 [正式回执](evidence/2026-11-20-cycle12-codebuddy-disconnect-queue/README.md)

**Cursor 冷开显示原拒绝需官方回放补足。** 同一自有样本的厂商原记录有原工具 ID 和明确拒绝原因。登记版本 2026.11.13 的回放另分配工具 ID，并报为 `completed`。待官方保留原工具及拒绝终态，或支持按原会话、目录和工具精确只读回查。 [只读复核](evidence/2026-11-20-cycle12-cursor-denial-replay/README.md#同一工具的原记录与回放)

**Mistral Vibe 同页撤回后重新授权与取消已验。** 09:14 在独立同配置短测收到原服务回复。重开原对话后允许读取，再停止共享，只发一条。Vibe 查找并调用原网页工具，单次批准后 Farfold 再次询问同页读取许可。点取消，原工具只收到取消文字，没有交付新网页正文。此前的 503 和未知提示保留。 [正式回执](evidence/2026-11-20-cycle12-mistral-regrant-cancel/README.md)

**第 12 周期精确交付续验。** Kilo 复制副本再编辑、Dirac 逐次批准确定性命令，原件保持，成品逐字节准确且都能从 Farfold 打开。Kilo 成品有对话链接，Dirac 手动打开。两家的原完整写入参数均已在各自工具调用中缺 LF，未把正例倒填到原失败。 [本轮正式回执](evidence/2026-11-17-cycle12-approval-and-lf/README.md#kilo-与-dirac-的换行)

**11 月 18 日中断后证据对齐。** 21 家 168 格中，156 格已有明确记录，含入口、分项、失败和受阻，仍有 12 格无明确状态，整家 0/21。补齐七家本轮原始证据定位。Codex 目标已清除，昨晚 20:27 启动的 Dirac SDK 验证当时无结果，今天重跑成功。原八项及对应逐家表记录该轮历史口径。[对齐记录](evidence/2026-11-18-cycle12-goal-reconciliation/README.md)

**Grok Build 的双对话审批隔离已验。** 1.0.46 沿用原 Grok 4.7 / Low，两张卡同时等待。仅拒绝 A，B 的原审批仍在；只批准 B 后准确写出 28 字节并从本轮产物打开，A 无成品、原件保持。此前切换新目录时，已被换掉的旧准备仍启动并拖延。本次正式复验两次切换，原历史初始化按时退出，随后只启动最终目录，零模型发送。原历史初始化本次超时原因仍未知。 [正式回执](evidence/2026-11-19-cycle12-grok-approval-isolation/README.md)

**Grok 原历史启动超时有同版对照。** 正常冷开原产物对话，约 60 秒仍未完成握手，界面准确显示原因未知，未发历史读取。随后独立目录的原 B 握手约 5.2 秒并读回同一会话与原回复，两条均零模型发送。官方日志把超时范围缩到读取启动设置之后、首个握手之前。同一个原目录此前也曾成功，根因仍未知。 [启动与历史对照](evidence/2026-11-19-cycle12-grok-startup-control/README.md)

同一正式版的 Grok 原交付对话随后只点一次重连，11.787 秒握手成功并读回原正文及历史步骤，零模型发送。成功日志记录设置完成到阻塞 HTTP 客户端事件之间约 8.7 秒，之后模型目录请求耗时 2.976 秒。此前超时均未完成模型目录，无法把未记录区间归因于模型请求。仍是间歇故障，复现时按同一原进程采样追查。 [单次重连回执](evidence/2026-11-19-cycle12-grok-startup-control/README.md#原交付对话单次重连)

同版随后从搜索以新进程打开同一原对话，2.696 秒完成握手，原正文和两个工具步骤读回，零发送。本次未达到 18 秒采样门槛，未取得超时现场。原日志中阻塞 HTTP 客户端事件早于设置读取完成，确认阶段日志可交错。 [条件复验](evidence/2026-11-19-cycle12-grok-startup-control/README.md#等待时采样的条件复验)

**Grok 官方 1.0.90 原历史单次通过。** 从 Farfold 更新官方登记，原 1.0.46 安装保留。正常搜索打开同一原对话，122 毫秒握手、269 毫秒读回，原正文、回复和两个工具步骤可见；更新检查与本次读取均零模型发送。成品、输入和用量原件保持，厂商历史文件则在读取前后由 22,261 变为 23,994 字节，具体改动见下段。此次未超时，旧版的间歇故障仍保留。 [版本对照回执](evidence/2026-11-19-cycle12-grok-startup-control/README.md#官方-1090-同一原历史对照)

**Grok B 完整快照及原历史差异已核。** 1.0.90 只从正常入口打开独立 B，2.138 秒握手、297 毫秒读回，零模型请求。B 九条历史、系统提示及工具记录逐字节保持；字段变化仅在提示上下文、摘要及一条空后台任务更新。使用 B 的旧系统行与原交付对话当前第 2–12 行在内存重建，完整摘要与原交付对话改写前一致，证明那次历史文件仅首条系统提示的 `content` 变化。旧提示无记忆段、新有，符合公开恢复实现；当次发行版的具体分支仍待厂商回执。原交付对话本轮未开，12 个原文件完整核对未变。 [两份完整快照对照](evidence/2026-11-19-cycle12-grok-startup-control/README.md#b-前后完整快照与原历史重建)

**fast-agent 停止后重开的工具修复已正式复验。** 原 Grok 确认空闲后保存退出并更新。正式 `d0b4628eb` 从搜索重开同一停止 A，独立步骤显示「有步骤未成功」，技术详情有原命令、工具 ID 和厂商中断文字。原请求未确认提示保持，零模型发送及任务重跑。原两份历史及脚本保持，fast-agent 只更新最后访问时间。原 Grok 未重开，12 份原历史保持。 [正式复验](evidence/2026-11-19-cycle12-fast-terminal-exit/README.md#更新后重开同一停止样本)

**fast-agent 已验首次带入 CLI 原对话及原工具回读。** 官方 CLI 沿用原配置在独立目录发一条用户消息。Farfold 从原目录找到、预览、首次带入，原索引 0→0→1，复查无法重复加入。初次打开合并工具前后的两段回复并漏显步骤。正式 `06d85a899` 重开同一条，原说明、同工具及结果、最终回复按序呈现。Farfold 全程零模型发送，原 Grok 未开。正式 `87ac54ec2` 从官方导出显示原服务及模型。厂商原记录的 High 已核，原 ID 的官方禁网状态诊断也报告 High。原连接确实声明 `/model`，选择后只填输入框，发送仍暂停。官方账号状态能读当前 Codex CLI 登录，原记录没有可比账号，实际使用的账号来源未确认，零续答。 [首次带入与正式修复](evidence/2026-11-19-cycle12-fast-cli-import/README.md) · [先前查找对照](evidence/2026-11-19-cycle12-fast-history-discovery/README.md)

**三家正式断线与两条待发。** OpenCode、Goose、Claude 各自的原连接骤断后，热重连保留原对话和两条待发。正常保存退出再冷开，三家零自动发送。OpenCode、Claude 各点一次继续后，同原 ID 的 B、C 按序各实答一次。Goose 只发送 B，厂商报连不上 OpenRouter，原 C 暂停；后用正常入口只关闭这条自有连接，原内容保留。 [本批正式回执](evidence/2026-11-19-cycle12-disconnect-pair-queue/README.md)

**Goose 原服务及断线后的双待发复验。** 原 OpenRouter 免费 Super VL / Off 已实答。第一组连接始终在，Shell 超时后常规队列按顺序发送。第二组仅结束自有连接以模拟意外断开，独立进程组原 Shell 和 sleep 继续到自然结束。正常保存退出再开原对话，原配置和两条待发保留，零自动发送。一次继续后 B、C 按序各实答一次，原 A 仍提示结果未确认。较早失败的原 C 保持暂停。独立进程组回收、原工具终态与后台停止继续跟踪。 [复验原件](evidence/2026-11-20-cycle12-goose-queue-recheck/README.md#冷开同一原会话并明确续发)

**Goose 断线后原命令回收已查清范围。** Goose 把原 Shell 启动在独立组，原 Goose 进程意外退出时无法运行自己的清理。Farfold 现有回收只覆盖原连接进程组。已核官方目录 1.60.1 保留相同的 Shell 进程组实现。等官方在这类进程退出后精确回收并保留原终态，或提供按原会话及原工具查找、停止和核对终态的入口。 [只读核对](evidence/2026-11-20-cycle12-goose-orphan-recovery/README.md#现有入口的边界)

**待发图片、Cline 断线和 OpenCode 同目录双前台。** OpenCode 与 Claude 各在两条待发里的第一条附 PNG，实际断线、热重连和正常退出再开后按原顺序保留。各点一次继续，两条都在原对话按序各发送一次，厂商记录的 PNG 和原件逐字节一致。Cline 实际断线后同原对话热重连及冷开，唯一待发和带 PNG 的独立草稿均保留，零重发。厂商共享进程继续到自然完成；Farfold 保留结果未知。OpenCode 在同一目录同时运行两条前台任务，只点停 A，A 的工具与子进程退出，B 继续并写出字节准确的独立成品，共享原件保持。 [待发图片](evidence/2026-11-19-cycle12-queued-image-recovery/README.md) · [Cline 断线](evidence/2026-11-19-cycle12-cline-disconnect/README.md) · [同目录双前台](evidence/2026-11-19-cycle12-same-folder-stop/README.md)

**Cline 单条待发明确继续已验。** 打开上述原对话，只点一次「继续发送」。同原 ID 只发一条 B 并实答，待发清空，原命令未重跑。独立草稿原文字、附件记录和 167 字节 PNG 均保持，原结果未知提示保持。 [正式回执](evidence/2026-11-19-cycle12-cline-queued-continue/README.md)

**Cline 两条待发恢复通过，图片实际交付失败。** 新自建对话真实断线，热重连、保存退出再打开同一原 ID，首条附的 137 字节 PNG 和第二条纯文本按原序保存。只点一次「继续发送」，B、C 各发一次并实答，原命令未重跑。Farfold 首条传出帧大小与原图片块吻合；Cline 3.0.74 声明支持图片，却在调用工作进程前只提取文本，原历史的 B 只有文字。等官方入口实际传递该图片块后，用同一验收方式复验模型输入。 [正式回执与厂商源码](evidence/2026-11-19-cycle12-cline-queued-image-recovery/README.md)

**Claude 后台实际停止已验，OpenCode 原生后台失败留证。** 主回复结束后，从 Claude 独立任务点停止，同一 Bash 的 Shell 与子进程退出，超过原结束时间无成品。 同一任务的官方止态写入原历史后，冷开准确显示已停止；较早读取只返回启动步骤。OpenCode 普通停止只结束原回复，原生后台 Shell 同 ID 继续并自然写出成品。等官方能按该 Shell ID 精确停止。Goose 当前普通登记未启用可独立停止的计划任务，保持后台缺项。 [本批正式回执](evidence/2026-11-19-cycle12-official-background-stop/README.md)

**Cline 正式成品直达、拒绝和提交前撤销已验。** 3.0.74 沿原免费模型和 Act，助手正文的相对文件链接一键打开实际同一成品，冷开再次打开，字节保持。单次写入拒绝，以及点延迟批准后五秒内撤销再拒绝，均准确显示且未写入目标。自动成品位置与持久规则撤回仍待官方；原写入参数和磁盘都少最后一个换行。 [本批回执](evidence/2026-11-19-cycle12-cline-delivery-permission/README.md)

**第 12 周期前一批文件交付复验。** CodeBuddy 成品 78 字节准确并从「本轮产物」打开。Kilo 已写出并打开，但原写入参数与成品均缺末尾 LF。Dirac 两次待批准内容也缺末尾 LF，拒绝后原件保持且无成品。Mistral 共用审批输入补显示通过受控工程，正式卡仍缺命令详情。[本批证据](evidence/2026-11-17-cycle12-stop-delivery-approval/README.md)

**第 12 周期八项续查。** 22 家 176 格的既有证据已逐项复核。正式版修复 Qoder 新对话设置校验后的入口，核实并采用用户已配置的 MiMo / Default，原未发草稿保持，实际成品可从本轮产物打开。Cline 从原免费模型单次审批读写，成品可手动打开，缺官方结构化文件回执。Autohand 双任务点停只结束 A 的 Shell，子进程当时仍活跃，B 实际完成，停止项保留失败。Amp 原厂商 CLI 此前未保存账号，独立密钥终端曾失败。Amp 和 MiniMax 随后均有小米服务实答，见下文。Claude 可从选定的官方账号来源准备。Gemini CLI 与 Antigravity 暂缓。[正式证据](evidence/2026-11-16-cycle12-eight-check/README.md)

**Amp 官方账号登录。** 正式版账号选择新增独立厂商程序入口，两种方式同时可见。用户第一次启动被旧密钥文件检查误拦截。修复正式安装并复验，实际启动原厂商登录终端，原旧文件保留。当时厂商账号、原线程和实答须等待登录。随后 Amp 登录及 MiniMax 小米新对话已有正式实测，见下文。[正式记录](evidence/2026-11-16-cycle12-amp-native/README.md)

**Amp 初次账号复验与 MiniMax 小米实测。** 当批同登记 Amp 官方 CLI 已登录，普通及含归档旧线程列表为空；既有 Farfold 请求实际返回 `auth_required`，当批未确认账号与原线程的关联。MiniMax Code 0.2.7 独立新对话实际采用已配置的小米 MiMo，原回复及来源冷开同一对象保持，零自动重发。原 M2.7 对话已能找回正文，原账号和服务额度仍待核。首条消息暂不可发送时的误提示已改，定向回归通过。[正式证据](evidence/2026-11-16-cycle12-account-retest/README.md)

**Amp 小米新对话实测。** 正式 Farfold 选用目录组件 0.13.0 和用户安装的官方 CLI。按用户许可备份旧组件密钥后，已登录 Amp 账号能读取 MiMo。重新确认模型设置后，Farfold 在独立新对话显式选择 `mimo-v2.6-flash`，发送一条并完成。官方同线程用量明细确认 `xiaomi/mimo-v2.6-flash` 的 1 次助手推理和 Amp 自行触发的 2 次标题推理均走用户的小米 Custom URL。该次覆盖新对话的模型和实际路由。原自建线程的后续冷开和续答见下文，未映射的厂商旧线程带入及整家验收仍待。[正式实测](evidence/2026-11-16-cycle12-account-retest/README.md#amp-小米单次正式实测)

**Amp 小米原对话冷开并续答通过，显式 MiMo 等待官方。** 正式 Farfold 搜索重开同一原线程并恢复正文。按用户许可临时选 `Default`，沿用 Amp 保存在原线程的 MiMo，发送一次依赖上文的续问并准确复述标记。同一原线程官方记录核到新增一次助手推理走原小米连接，之后恢复显式 MiMo 和 `Auto`。显式续答等新版组件正确沿用已核原模型，或等可调用的旧线程模型设置接口。[正式复验与原失败](evidence/2026-11-16-cycle12-account-retest/README.md#amp-原对话冷开和续答) · [等待与复验条件](evidence/2026-11-16-cycle12-eight-check/README.md#等待官方的复验条件)

2026-12-09 在服务编辑器分别测试单模型、读取模型列表期间，从准备页为同一服务换了密钥。返回后仍保留未保存的名称，旧密钥的成功提示和候选模型均已撤下。修改别的服务、或表单单独输入密钥时，原结果仍可查看。离线浏览器覆盖这六种情况；正式应用和真实服务未测。[编辑界面](../src/components/CredentialSettings.tsx) · [回归测试](../src/components/CredentialSettings.diagnostic-source.test.tsx)

**接入账号与 API 续查。** OpenCode 选新保存的小米 `Chat Completions` 与 `mimo-v2.6-flash` 实答，并冷开同一原对话读回回复与来源，模型名称显示缺陷已在正式版修正。Autohand 0.9.11 与 Grok Build 1.0.46 分别沿原 `fantail` 与 `grok-4.7 / low` 冷开、读到原正文并准确续答。Claude 使用另存的小米 `Messages` 独立 API 测试成功，普通对话在 0.81.2 无正文，升级 0.107.0 后返回 `auth_required`。两版的合成控制均发现官方适配程序发出占位 Bearer，需确认原生 Claude 的已有设置路径或官方适配程序修复。Gemini CLI 和 Antigravity 按用户要求暂缓。[正式复验与官方限制](evidence/2026-11-15-cycle12-pre-send/README.md)

**Cursor 双前台隔离通过。** 两条 Cursor 2026.11.13 对话沿用 Auto，同时在各自目录执行命令。点停止后 A 的 Shell 和子进程退出，B 继续并正常完成。A 的工具步骤仍显示结果未知，受监视的后台 Shell 仍缺官方精确停止。首次尝试中，Cline 内部错误保留了一个名额，第二条 Cursor 排队超时，未发出且草稿保留。正式退出结束 Cline 的归属进程组后，双前台复测成功。当时需退出整个应用才能回收。[双任务回执](evidence/2026-11-15-cycle12-followup/cursor-foreground-pair-2026-11-16.json)

**出错连接可单独回收。** 当次请求收到匹配的协议错误且连接只有该请求时，用户可检查并确认关闭。正式版用本机夹具实测，A 的进程组退出，B 保持同一进程继续，C 解除排队并完成。A 的原消息和草稿保留，旧请求结果未知、没有重发。[正式回执](evidence/2026-11-16-cycle12-failed-connection/installed-recovery.json)

**Cline 重新认证与旧对话原设置。** Cline 3.0.74 已恢复官方登录入口，用原账号重登后沿原服务临时选 Sonnet 5.5，实际收到预期回复，默认模型保持。[Cline 实测](evidence/2026-11-16-cycle12-cline-auth/results.json) 正式版新增「恢复原对话设置」。Pi 用旧 Farfold 备份核对并保存原 OpenRouter 模型和 Medium，在同一原对话准确续答一轮，重启后原配置和新回复保持。MiniMax 已冷开原文并预览 M2.7，原请求报余额不足，用户无法确认当时是否登录，原账号待核，零保存、零发送。[原设置实测](evidence/2026-11-16-cycle12-original-config/README.md)

**Claude Code 的小米原生配置已验首答及冷开续答。** 从 Farfold 新对话沿用已有设置完成首答。正常退出后，从搜索打开同一原 ID 并读回原问答，只发一条续问，正确复述上一轮标记。原生回执及小米同 Key 用量核实两次都使用 `mimo-v2.6-flash`。厂商独立历史默认发现、订阅和 Console 流程、其他模型切换仍待。[正式回执](evidence/2026-11-18-cycle12-claude-mimo/README.md)

**Claude 双前台实停已复验。** 两条独立前台任务分别单次批准，同用 `mimo-v2.6-flash`。从 Farfold 只点停 A，A 原 Shell 与 sleep 退出且未写完成文件，B 原进程继续并按原标记交付。同一 A 工具返回失败终态，实际退出通过进程观察独立确认。被停止 A 正常退出后从搜索冷开同一原对话，按原 MiMo 单次准确续答，原命令未重跑。后续从正式版实测另一条前台请求停止及单条待发、草稿和附件冷开，确切见下。后台仍待。[正式证据](evidence/2026-11-18-cycle12-claude-pair-stop/README.md) · [待发与附件](evidence/2026-11-19-cycle12-claude-paused-queue/README.md)

**Claude 托管 API 暂停。** 官方适配器 0.107.0 把服务认证头放进 SDK 设置，SDK 0.3.323 将设置带进子进程参数。Farfold 在建立托管连接前拒绝该路径，保存的服务及「沿用已有设置」入口保留。官方私密交付仍待验证。[核对依据](evidence/2026-11-16-cycle12-original-config/README.md#claude-环境核对)

**移出 DimCode 前的 26 家账号和 API 盘点。** 正式版「探索 Agent」与新对话选择器核对 Qoder 保留、Qwen Code 移出，两家已有登记和对话索引保持。当批 MiniMax 的独立 M2.7 请求因余额或额度不足终止，旧 M2.7 的原账号和服务仍需核对。Claude 当前可用官方订阅或 Console 登录入口，托管 API 暂停。Gemini CLI 和 Antigravity 的登录继续暂缓。其余逐家按现有实答、待排障或待官方条件核对。[实装与盘点](evidence/2026-11-16-cycle12-qwen-exit/README.md)

**Factory、Kimchi 与 Poolside 移出前的服务复验。** Factory 现有登录通过官方诊断，后台与连接校验报告当前账号未关联组织，Farfold 和同版 CLI 的 GPT-6 Sol / High 各一次均 401。Poolside 的原托管模型版本停用，厂商已关闭原推理服务。Kimchi 原托管模型提供方额度耗尽，正式版设置测试和普通对话显示了具体原因。已核实官方第三方 API 和本地模型入口。三家均已依用户决定移出首发。[官方接法核对](evidence/2026-11-16-cycle12-retire-poolside-factory/README.md#kimchi) MiniMax 0.2.7 的第三方提供方入口在该批查明，后续小米新对话实答见上文。[第 12 周期实测](evidence/2026-11-16-cycle12-service-diagnosis/README.md)

**Autohand 文件交付实测。** 正常新对话沿用 `fantail`，按一次审批整理合成纪要并另存。可从 Farfold 的本轮产物打开新文件，原稿散列一致，负责人和日期保留。[文件交付回执](evidence/2026-11-15-cycle12-continuation/autohand-file-delivery-2026-11-16.json)

**发送前超时续查。** Qoder CLI 0.2.14 的旧正式失败卡在 `initialize`，同期 macOS 对归属于 Farfold 的 Git 子进程发起桌面文件夹访问提示，未记录答复。Devin 3000.11.3 的两次正式失败均在 `session/new` 等 120 秒，两个启动曾相隔约 2 秒，具体触发条件仍未知。固定非桌面目录后两家旧版均可从正式入口握手并创建对话，后续经官方更新至 Qoder 1.1.89、Devin 3000.12.57。新版已读可选配置，Qoder 当前仅报默认 Auto，Devin 当前仅报 SWE-2 Flash Medium，原模型保护保留。当时尚待用可用模型实答。[协议、厂商日志及实际界面](evidence/2026-11-15-cycle12-pre-send/README.md)

12 月 9 日源码候选修复了等待发送已取消后又误报结果未知的问题。原请求已收到送出前取消的确认时，随后丢失发送应答仍保留取消结果、原输入及暂停的待发。Chrome 158 在普通对话页面验证同一编号的确认能保留该结果，其他编号维持未知；受控回归另核停止通知及断连。未发送真实 Agent 请求。

**2026-11-16 两家设置短测。** 经用户批准各发送一次。Devin 3000.12.57 用 `SWE-2 Flash Medium` 准确实答并结束。Qoder 1.1.89 的 `auto` 请求成功送到官方程序，随后返回 `main model "auto" is unavailable`。该错误由官方程序解析禁用模型时本地抛出，当前未确认它把 Auto 标为禁用的原因。两家 Farfold 的原保存选择一致。该批 Devin 尚未冷开续答，Qoder 尚未找到可用模型，后续实测见下文。[单次测试回执](evidence/2026-11-15-cycle12-pre-send/approved-setup-smokes-2026-11-16.json)

**2026-11-16 原对话与官方模型目录。** Devin 同一测试对话重启后可开，原模型、正文均读回，依赖原上下文的一次续问准确完成，按原目录的官方列表命中该原对象。Goose 的 `FF_C8_B_20261115` 同样完成列表查找、原对话冷开和一次准确续答。Qoder 同一登录的官方 `--list-models` 报无可用模型。厂商返回的模型目录有 16 条，Qoder 按厂商 `enable` 字段判定可用性，失败时 Auto 已被标为禁用。厂商禁用的上游条件仍未知，官方 Custom 路径待用户账号与密钥条件。[原对话](evidence/2026-11-15-cycle12-pre-send/history-continuations-2026-11-16.json) · [Qoder 诊断](evidence/2026-11-15-cycle12-pre-send/qoder-model-availability-2026-11-16.json)

**Qoder 历史和 Cline 短测。** Qoder CLI 1.1.89 沿用官方 Custom 配置的小米 `mimo-v2.6-flash`，按原目录从 Farfold 对话库命中同一原对话，打开原文并准确续答。Auto 旧失败保留。Cline 3.0.74 修复了旧版签名导致的启动失败。此次沿用已有设置，以 `Claude Sonnet 5.5` 只发了一条，程序约 3 秒返回 `internal_error`，没有文本，当时未取得具体原因。原账号登录及后续实答见上文。Farfold 保存的原选择未变。当前 Cline 声明按已知标识读取，未声明历史列表。[正式复验](evidence/2026-11-15-cycle12-pre-send/qoder-history-cline-smoke-2026-11-16.json) · [Cline 启动证据](evidence/2026-11-15-cycle12-pre-send/cline-startup-diagnosis-2026-11-16.json)

**Qoder 双前台隔离及停止后冷续答通过。** 用户批准后单独关闭占用全局发送名额的 OpenCode 报错连接。正式版中两条 Qoder 1.1.89 对话沿用同一 MiMo，各自在独立目录运行。只点 A 的停止，A 的 Shell 和子进程实际退出，B 的同一进程继续并自然完成。正常保存退出后从侧栏冷开同一 A，只发一条依赖旧上下文的续问，沿用已有小米 MiMo 和 Default 准确回答。原标识保留且唯一，零新建、零自动重发、零工具重跑。A 的已停止工具步骤当时仍显示结果未知。11 月 18 日核得厂商原回执已精确记录 A 工具中断、B 工具正常结束，A 的 Farfold 实时回执缺口保持。[原回执补证](evidence/2026-11-18-cycle12-qoder-stop-receipt/README.md) · [隔离实测](evidence/2026-11-16-cycle12-eight-check/README.md#qoder-停止及发送名额) · [续答实测](evidence/2026-11-16-cycle12-eight-check/README.md#qoder-停止后冷开续答)

**Copilot 原 Auto 续答已复验，失败反馈已有官方只读候选。** 用户确认原 GitHub 账号。正式版从原目录找到、读回并加入同一原 ID，恢复已有服务和 Auto。首次续问约 20.7 秒出现官方选模网络错误，错误作为正文返回，协议未将该轮报告为失败，Farfold 显示「已完成」。后续从正常入口在同一原对话只发一次，约 18.1 秒正确回传原标记，原配置与唯一索引保持。首次网络失败的具体地址、状态或底层异常未知。11/22 同版 1.0.114 隔离受控样本在原会话仍打开时从官方只读入口读回精确关联的 401，ACP 仍只报正常结束且未暴露对应原消息 ID。续验中两个 ACP 连接可同时写同一会话，标准标识未回传，不能按事件增量猜归属。独立官方 SDK 发送已受控核原消息 ID，正式迁接及全流程开放。受控 401 不回填原 Auto 失败。[关联、并发与 SDK 回执](evidence/2026-11-22-cycle12-api-compatibility/README.md#copilot-请求归属)。[只读回执](evidence/2026-11-22-cycle12-service-edit/README.md#copilot-厂商失败反馈)。[最新复验](evidence/2026-11-16-cycle12-eight-check/README.md#copilot-auto-同条件复验) · [等待与复验条件](evidence/2026-11-16-cycle12-eight-check/README.md#等待官方的复验条件)

**Devin 普通新建的旧设置恢复已修并正式实测。** 从新对话「检查模型设置」同时核对原 `swe-2-high`、`high` 与当前 `SWE-2 Flash Medium`、未提供推理选项，明确采用后保留原目录和草稿。使用原已有服务准确实答一次，全局默认设置原样保留。此前沿原测试对话确认的设置完成文件交付，原稿散列不变，成品可从「本轮产物」打开。实际工具审批及其他工作路径继续按原条件核。[正式新建](evidence/2026-11-16-cycle12-eight-check/README.md#devin-普通新建的旧设置恢复) · [正式文件回执](evidence/2026-11-15-cycle12-pre-send/README.md#2026-11-16-devin-文件交付)

**CodeBuddy 2.184.0 原对话预览无正文。** 从正式版选用目录新版，程序检查通过，旧 2.160.0 安装仍在。从正常「带入已有对话」沿用第 7 周期同一原目录及标识，只读一次。协议 `session/load` 在 78.743 秒返回，未见助手正文回放。界面显示「Agent 没有返回可展示的正文，本次未加入」，零模型请求。新版从超时变为收到回包，原正文仍待验证。[第 7 周期原样本](evidence/2026-11-13-cycle67-closure/summary.json)

**Cline 只读历史列表等待可准确识别原目录和冲突的官方入口。** 隔离实测确认，官方脚本的模糊目录匹配可以再做精确比较，但同一 ID 的冲突在返回前已被合并。正常 ACP 只声明按已知 ID 加载，CLI/SDK 常规列表可能改写失联状态，完整列表暂不接入。此前用两份真实自有清单的只读正例保留。[目录与冲突复现](evidence/2026-11-16-cycle12-eight-check/README.md#cline-原目录与重复-id)

**Cline 双前台实际停止及原对话冷续答通过。** 正式 Farfold 沿用已保存的免费 Nemotron，两条任务在各自目录同时运行。从 A 按停止，A 的 Shell 和子进程实际退出，B 保持原进程并正常完成。首轮 B 因夹具超过默认 30 秒而超时，用较短夹具复验通过。正常退出后从侧栏重开同一 A，沿原设置一条上下文续问准确回答，零新建和工具重跑。[正式隔离与续答复验](evidence/2026-11-16-cycle12-eight-check/README.md#cline-双前台实际停止)

2026-11-20 Cline 正式同目录双前台。两个独立纯文字任务各单次批准，确有四个并行 PID。仅点停 A 后 A 原 Shell 和子进程退出且无成品，B 的两条原 PID 仍在并自然完成，26 字节成品与 31 字节共享原件核合。厂商 A 原工具报告取消。共享文件同时改写与图片仍按原条件。 [同目录回执](evidence/2026-11-20-cycle12-cline-shared-folder/README.md)

**Pi 与 siGit 的官方路径续查。** Pi 目录最新仍为 `pi-acp 0.0.34`，将网页工具转给 Pi 的实现尚在上游 PR。siGit 当前 1.5.11 裸 stdio 登记无自动加载，原选中的 1.93 GB GGUF 在默认和共享缓存均缺，当前无可确认的已配置兼容服务。[Pi 上游 PR](https://github.com/svkozak/pi-acp/pull/164) · [siGit 启动方式](https://github.com/getsigit/sigit/blob/v1.5.11/src/main.rs#L4282-L4298)

第 6 周期按原阶段范围收口，网页许可、撤回、标签切换及同请求截图已有正式分项，新增五家逐家记录了接入正例或具体阻碍。第 7 周期已交付搜索、整理、导出、按标识带入及本批发现的焦点与栏宽缺陷修复。真实审批、提问和中断各有单次有声与正确点击证据，纯图片触发未读也有单独正式证据。五家历史样本条件和其他原条目按下表继续保留。

| 范围             | 当前事实与具体剩余条件                                                                                                                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 第6接入依赖      | fast-agent 冷开工具和图片已修。其委托给 Farfold 的前台命令已有正式停止正例，旧自管命令失败保留，工具终态和自管工作仍待验。Pi 缺官方网页工具路由，Codex 受 NEW-24 限制。                                                |
| 第7本波五家      | 当批新共用入口已实装。CodeBuddy 和 Devin 各有原对象读取失败，Dirac 缺原目录，Factory 旧请求结果未知，Cline 当批缺可读自有样本。第 12 周期 Devin 已有新样本冷续答，Cline 已知 ID 及列表限制见上文，Factory 已移出首发。 |
| 第7通知          | 新正式版 OpenCode 网页审批、颜色提问、在途骤断各实际显示一次并播放声音。用户现场确认三类均听到，点击均返回对应审批、提问卡或自建中断对话。三项提醒恢复原关闭；原共享静音证据保留。                                     |
| 第7键盘与显示    | 900×620、150% 的内容栏和搜索焦点已有正式正例。新正式版在 1920×994、150% 修复并实测栏宽切换对话和冷开恢复。受控保存失败有回退和提示。其余主题和支持尺寸按原条件；旁白暂缓。                                             |
| 其他完整条目条件 | 实删获准自有 OpenCode 对话及复查、仅有未知结果的冷态保护已有正式正例。新正式版确认目标图片独立触发未读、冷开保持、打开只清目标。自然满 30 天的候选仍为 0，该时点 Mistral 仍缺继续实测的额度与相应样本。                |

[搜索与历史原件](evidence/2026-11-13-cycle67-closure/README.md) · [正式图片及栏宽](evidence/2026-11-15-cycle7-final-validation/README.md) · [真实提醒实听](evidence/2026-11-15-cycle7-p47-hearing/README.md)

**选择程序前核实路径。** 从本地选择程序或点选已登记版本时，路径或登记已失效会直接返回，保留原先打开的连接。有活动工作时仍会拒绝切换，连接空闲后可重新选择。已在受控命令路径覆盖三种选择和缺登记，另在临时 SQLite 中拒绝最后的清单写入，原程序、设置及原对话标识和选择保持。正式升级与原对话续答按对应分项另验。 [程序选择](../src-tauri/src/installations.rs) · [原对话回滚](../src-tauri/src/meta_store.rs)

## 按任务维护的最新结论

2026-12-09 首次打开时若 Agent 清单读取失败，手动重试期间显示正在读取，重复点击只调用一次。再次失败保留原提示与重试入口，服务恢复后可打开新对话。生产前端在系统 Chrome 用连续失败和随后成功的受控目录复验，正式版待测。[启动入口回归](../src/components/AgentListStartupError.test.tsx)

2026-12-09 首次发送仍在等待时，从点击取消起最多观察 30 秒。回执缺失显示未确认并保持待发暂停。迟到回执只作用于原请求，确认取消后保留原输入。受控回归核对只发送一次原请求、只取消原目标和拒绝无关终态；正式版待复验。[受控回归](../src/runtime/sessions.prompt-admission.test.ts)

在这次观察超时后，用户可再次停止。已经取得原请求编号时，再次点击只向原连接的该次请求发送停止。较早尝试的普通应答不会改变新尝试；同一请求的确切取消或正常结束仍按实际结果显示。断连先于重试派发时撤回该动作。受控测试覆盖两种应答顺序、无编号和断连，正式应用及实际 Agent 留待复验。

2026-12-09 新建对话首次发送时，补选工作文件夹只继续当时提交的文字和附件。等待期间即使换成同名、同大小的另一件附件，新内容也保留在草稿，需用户重新点击发送。受控测试从正常新建对话验证替换后零自动提交、明确点击可继续。正式版待复验。[新建对话回归](../src/components/EmptyState.send-intent.test.tsx)

目录改名和重连等待的合入、受控回归及正式待复验范围见[当前结论](#目录改名重连与待发保护)。

<!-- task-current: H08 -->

### H08

2026-12-13 [缩小窗口后继续在末尾输入](evidence/2026-12-12-draft-recovery/README.md#qd-36-缩小窗口后继续在末尾输入)另核两条各 300 轮历史下的模拟双流输入、单侧停止和另一侧审批。仅为功能回归，不改变独立暖切实验的性能结论。

2026-12-13 本地 `e9d38e0dc` 已核[并发输出期间继续编辑长稿](evidence/2026-12-12-draft-recovery/README.md#qd-35-并发输出期间继续编辑长稿)。离线模拟双流的三次连续键入各 8 个字符，期间两条连接各收到 19 次文字增量。原编辑行切回可见从 0/6 到 6/6。另核后台审批和单侧停止的模拟归属。尚无同版实机或资源结论。

2026-12-13 [正式双对话与单侧停止](evidence/2026-12-12-draft-switch/README.md#ds-24-正式双对话与单侧停止)在安装版 `4c483863c` 核实同家两条正文流，事件区间重叠 531 毫秒，只取消 A，B 完成。两轮内容与原生核合。并发期间键入和长时资源另验。

12 月 9 日源码候选修正后台对话更新触发当前对话重新查找的问题。Chrome 158 的独立环境中，前台对话有 1,000 条合成消息、8,000 处命中，后台对话接收两条不同的待确认请求。候选保留两条后台请求，每次前台新增文字选区从 8,000 个降至 0，当前命中保持。前台实际追加一条含关键词的消息后，查找更新为 8,001 处。样本使用受控事件，未测正式应用的输入延迟。

2026-11-15 同日上一正式版实际 OpenCode 和 Goose 并行，同工作目录各执行 360 行有序输出，两个真实 shell 同时取样，正式界面核对各自结果，原 Agent 记录的行序和结束标记核合。至少一个命令运行时，主进程 RSS 64,752–68,720 KiB、描述符 46–50；应用进程树 14–17 个。切换和草稿输入有同批正式结果。精确实时输出逐条呈现顺序及全系统资源仍按覆盖范围记录。[正式证据](evidence/2026-11-15-cycle8-observation/README.md)

12 月 9 日在 Chrome 158 的实际对话页测试了 64 项已结束工具输出。内容栏收起后继续送入 12 个文字片段，旧版为复制而重复序列化 4735 万个字符，排版也重复分行约 4734 万个字符。候选在这组操作中两项均为零。原有 64 个输出卡仍在，重新打开按当前筛选复制的文本与源数据逐字相同。样本和接口回执受控，未发送模型请求。

<!-- /task-current -->

<!-- task-current: H09 -->

### H09

2026-12-12 [#184](https://github.com/KPGH-FJ/farfold/pull/184) 已合入 `3d2ef2984`。Mac 正式版 `cd83411b5` 上 1,000 条历史上翻 850 点，侧栏和「所有对话」返回绝对偏移分别 0 和 1 点，各 5 次，工具折叠各 1 次同样保持。#183 的 850 点跳回原件保留。长思考内部切换在 #184 浏览器回放 4/4 跳底，正式版也已复现。`59d130a42` 浏览器 4/4 保持原摘要。[#185 交付摘要](https://github.com/KPGH-FJ/farfold/pull/185)已核正式装机和后台流。[切回直接编辑](evidence/2026-12-12-draft-switch/README.md)另测插入点与选区。300 轮暖切 `a04f8ea07` 是独立本地实验，单独对照，未合入。 [原件与核验方法](evidence/2026-12-12-conversation-reading-position/README.md#最终装机与接续)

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

2026-11-15 所选正式 OpenCode 和 Goose 用同一 Git base，看到了相同 `shared.txt` 的实际更新。独立 linked 工作树同名文件原位字节保持，可从工作树「选择已有文件夹」选定其实体路径。工作位置及工作树说明已补共享文件说明并在当前正式版复验。[实机原件](evidence/2026-11-15-cycle8-observation/README.md) · [既有正式创建与范围](evidence/2026-11-15-cycle8-worktree/README.md)

<!-- /task-current -->

**11月15日 Goose 新版补验。** 正常程序入口已更新到官方 1.59.1。旧装 1.52 和原会话、消息 ID 保留。点 Farfold 停止后，真实 shell 与 sleep 子进程约 0.25 秒内退出。旧版子进程继续的正式反例保留。新版未收到该工具的实时终态，界面仍明确未确认。新增只含未知结果的冷态归档及删除拦截正式样本。OpenCode 后台 PNG 在第一条持久化可读助手文字前已出现未读，冷开保持、打开原图清除，实时首帧文字顺序仍待独立证据。[本轮原件](evidence/2026-11-15-cycle7-goose-retest/README.md)

**11月15日第7周期正式复验。** OpenCode 从正常搜索打开原对话、确认原模型并实际续答。归档恢复、Markdown 写盘、冷开未发草稿保护通过。经用户现场授权，唯一自有对象已永久删除，Farfold 与 OpenCode 同 ID 后查为零。用户确认测试提醒实际显示和响铃。并行实测 OpenCode 命令实际停止，Goose 另一命令继续并完成。Goose 1.52 自身点停的子进程反例留档，新版补验见上。正式版随后验证在途骤断横幅单次显示、点击回原对话及精确 900×620 的内容栏与搜索焦点。提醒偏好已恢复。[搜索、停止及整理](evidence/2026-11-15-cycle7-acceptance/README.md) · [骤断及最小窗](evidence/2026-11-15-cycle7-p47-p46/README.md)

以下条目只在这里维护结论；要求参考保留链接，`docs:task`直接读取对应内容。未归并条目仍明确标为参考进度，逐批核原件后迁入。原条件不变，完整历史见原始证据及[迁移前进度](maintenance/2026-11-11-task-current-source/previous-progress.json)。

<!-- task-current: ARCH-01 -->

### ARCH-01

2026-11-17 正式版在「探索 Agent」显示官方目录已更新及获取时间，手动点「重新发现」后实际出现刷新失败和使用上次目录的提示，22 家仍可见，显示原获取时间。无已保存目录时的提示和本机发现保留已有 Rust 与前端受控回归，未从正式数据清空缓存复验。完整项保持开放。[正式摘要](evidence/2026-11-17-baseline-alignment/summary.json) · [目录实现](../src-tauri/src/agent_catalog.rs) · [界面回归](../src/components/AgentHub.test.tsx)

移出 Kimchi 后，已有正式版探索目录 22 家、新对话搜索 Kimchi 无匹配，原登记与三条对话索引保留。[原正式复验](evidence/2026-11-16-cycle12-retire-kimchi/README.md)

2026-11-17 按用户授权从源码目录及新接入入口移出 siGit Code，当前范围 21 家。定向用例覆盖范围过滤、旧登记和缓存保护。正式探索与新对话选择器均不再提供 siGit，旧登记已读回复核。[正式观察](evidence/2026-11-17-cycle12-models-and-sigit/README.md#正式安装与-21-家目录)

<!-- /task-current -->

**当前 API 接入补验。** 可选 4 家，3 家有真实首答。Goose 1.59.1 的普通入口用小米 Chat Completions 实答，同一原 ID 冷开零自动发送，手动续答仍走 `mimo-v2.6-flash`。本机转发隔离旧请求头、固定已选模型并拒绝重定向。独立无效密钥样本报 401，界面准确提示认证失败并暂停发送。用户更换独立测试密钥后，在原 401 对话 `20261122_7` 手动重试一次，准确实答，厂商用量仍为 MiMo；换密钥前、重开后和成功后再冷开均零自动发送。[原对话恢复](evidence/2026-11-22-cycle12-goose-recovery-and-codex-readonly/README.md#goose-原失败对话恢复)。原停止确认仍待。Goose 原设置保持。备选 Copilot SDK 已通过受控历史、审批和实际子进程停止，原工具终态及断线后的原待批仍有缺口。现有 Copilot ACP 三种 API 格式的正式结果单列。 [本批正式及受控证据](evidence/2026-11-22-cycle12-sdk-and-goose-isolation/README.md) · [兼容提示前批](evidence/2026-11-22-cycle12-api-compatibility/README.md)

Kilo 7.8.1 受控同进程用全量 `/config/providers` 读出合成自定义服务的最终字面地址，高优先级覆盖错源时两端零发送，地址一致时所选端实际返回且另端零请求。定向接口找不到当场可用的自定义提供方；全量读取与一次发送没有安全绑定，统一 API 保持待验。 [官方源码与受控回执](evidence/2026-11-22-cycle12-codex-kilo-service-route/README.md#kilo-同一进程的最终地址)

<!-- task-current: ARCH-08 -->

### ARCH-08

2026-12-09 从 Agent 的准备页保存登录密钥后，返回已经打开过的 API 配置页可见新项目。离线浏览器样本中，保存前列表为空，保存一项后返回显示一项。另已核对保留未保存表单、搜索和列表读取失败后的重试。凭据存储使用受控替身，正式应用与实际登录待验证。 [列表刷新](../src/components/CredentialSettings.tsx) · [受控回归](../src/components/CredentialSettings.lifecycle.test.tsx)

2026-11-22 从 Amp 官方 CLI 登录说明返回，正式版在 Farfold 窗口最小化并恢复后自动重新检查连接。未点手动检查、未发送，原草稿与目录保持。晚到的注册结果只可更新发起时的接入方式，已有受控测试。新登录、账号身份与其他浏览器返回方式仍待相应实测。 [正式返回复查](evidence/2026-11-22-cycle12-official-return/README.md#官方说明返回)

2026-11-22 Claude 0.107.0 从同一独立草稿分别启动官方 Claude Subscription 与 Anthropic Console，实际等待后分别取消。原草稿、目录、MiMo Haiku 和发送入口恢复，零模型请求。两种实际登录成功、账号身份与权益仍待。本批用户确认两种登录暂时都不方便，独立继续其他路径。 [两条正式取消](evidence/2026-11-22-cycle12-official-return/README.md#claude-官方终端取消)

2026-11-22 Codex 原登记的初始化超时发生在上一轮诊断持有安装标识共享锁期间，原厂旧版启动需要先取独占锁。诊断退出后，从同一正式入口检查程序，168 毫秒握手通过。原登录能显示，6 Astra / Ultra 可暂选，放弃后保留原设置。全程零模型发送。 [正式恢复](evidence/2026-11-22-cycle12-codex-startup-and-route/README.md#farfold-原入口恢复)

新版官方独立入口已在同一连接核到用户确认的原账号、实际只读、工具网络关闭及原模型；另有 ACP 2.9.0 原账号推送和官方 Responses WebSocket 握手 HTTP 101，独立 HTTP 连通检查失败。上次获准的单次文本已用，未收到实答，厂商是否收到请求和实际用量未知，原错误详情未留存。已修诊断以免重占安装标识锁，并保留可核的错误分类。此阶段零模型发送。 [同连接、路由与诊断](evidence/2026-11-22-cycle12-codex-startup-and-route/README.md#新版账号只读与路由)

2026-11-22 用户另行批准一次预热和纯文字短测。官方 0.171.0 在独立临时对话中核对原 ChatGPT 账号、实际只读、工具网络关闭、原 OpenAI 服务及 6 Astra / Ultra，再保持官方连接至一次准确实答和完成回执。零工具和旧对话访问，原安装与设置保持。Farfold 正常入口内的实际只读与实答组合仍待，统一 Responses 服务另列。官方 ACP 2.9.0 已收到实际设置事件但未交给客户端，当前无法从同一正常连接读取完整权限。 [新授权短测](evidence/2026-11-22-cycle12-codex-startup-and-route/README.md#用户批准的新短测) · [官方回执缺口](evidence/2026-11-22-cycle12-codex-startup-and-route/README.md#正常入口还缺的官方回执)

2026-11-22 Codex CLI 0.171.0 在独立目录从已用本机配置启动一次。进程回环及外网均阻断。同连接官方回执读到原登录和所选工作区、OpenAI 默认提供方，以及临时对话的实际只读、工具网络关闭、用户审批、6 Astra / Ultra。零模型发送、零在线预热、零旧对话访问。当前 Farfold 的官方 CLI 通道用于专用资料读取，正常对话仍经 ACP；现有接口不能把独立回执归给正常连接。官方 ACP 2.9.0 断网对照完成握手，空对话返回通用错误且没有权限回执。正式接法需官方 ACP 透传实际对话设置，或由官方 App Server 完整接管一个新的正常对话；此批未做正式接线。 [断网回执](evidence/2026-11-22-cycle12-codex-cli-readiness/README.md#同一官方连接的实际回执) · [接法边界](evidence/2026-11-22-cycle12-codex-cli-readiness/README.md#farfold-正常入口的接法边界)

2026-11-22 新源码在共用模型准备页接入「检查实际权限」。当前程序和选项匹配才显示；切换后不使用旧回执。复用受控进程运行官方 CLI，临时对话关闭并结束才返回。实际 0.171.0 在独立测试用同一启动与协议代码通过原本机账号、工作区、OpenAI 6 Astra / Ultra、只读、工具网络关闭及用户审批；真实断网负控通过，零模型发送和在线预热。已从正式 Farfold「检查已保存的模型」入口复验该组合，普通会话仍显示未连接。原可执行程序已恢复。官方独立断网的日常对话试验已验证同原 ID 冷开可回读实际只读、工具网络和审批。初次冷开缺 Ultra，重申原等级后同连接回执及再次重开均确认 Ultra。这是无账号合成服务的早期接口证据。下文另有正式新对话及冷开结果。 [正式回执](evidence/2026-11-22-cycle12-codex-formal-setup/README.md) · [准备页新增检查](evidence/2026-11-22-cycle12-codex-preparation-check/README.md)

2026-11-22 经用户授权，Codex 新对话使用独立官方目录，用户完成同账号同工作区登录。正式 0.171.0 从新对话正常入口零发送新建，退出后从最近按原 ID 冷开。每次均由同一次官方连接核对原账号、OpenAI 6 Astra / Ultra、文件只读、工具网络关闭和用户审批。原 Codex 与 Copilot ACP 对话及索引保留。实际首答、停止、冷开续答与统一 Responses 走原要求另验。 [正式复验](evidence/2026-11-22-cycle12-codex-daily-storage/README.md)

2026-11-21 Codex 1.13.1 从正式版独立草稿沿既有设置单次实答，厂商实际模型 6 Astra／Ultra，零工具。其「Ask for approval」回执为工作区可写、网络关闭和用户审批，本次严格只读条件未通过。已使用本次唯一授权。Farfold 已补新版分组选项识别并通过受控测试，实际权限和其他受影响实测仍按原条件。 [单次短测](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#codex-单次首答与实际权限)

2026-11-21 Cursor 独立草稿的一次打开晚于 120 秒，保留原未知状态，因此未发账号认证。正常保存重开后，由独立账号管理完成一次正式认证并读回 Auto。已细分超时后重新检查账号的提示，原保护保持。实际账号身份仍未提供。 [正式恢复与源码验证](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#cursor-打开超时后的账号恢复)

2026-12-09 移除接入并选择退出账号时，首次等待结束后仍保留接入。原退出请求随后确认才继续移除；退出结果未确认时保留登记，移除本身若需重试也不重复已确认的退出。真实浏览器配合受控账号回执、相关前端检查通过；未退出真实账号或移除正式登记。

**移除接入时保留原退出选择。** 勾选同时退出账号后，若原准备连接、工作目录或退出能力已变化，用户可取消勾选再移除。确认前界面尚未收到替换状态时，实际退出仍核对原准备连接。受控 Chromium 的五条操作、同一目录两个临时进程的四种退出归属均已复验；重新明确选择才向替代进程退出。真实账号和正式应用待验。 [移除确认](../src/components/AgentRemoveDialog.tsx) · [退出命令](../src-tauri/src/auth.rs) · [进程选择](../src-tauri/src/acp_client/manager.rs)

12 月 9 日源码候选补上账号管理里的退出与切换。两种操作都沿用户确认时的原登录连接执行。同目录连接已经更换时，旧确认作废，重新核对当前账号后可以再选；界面还未收到更换消息时，退出请求仍带原连接。系统浏览器配合受控账号回执复验，真实账号和正式安装版待验。

2026-11-21 Grok Build 1.0.90 与 fast-agent 0.10.1 分别用已有设置从独立新对话准确实答。厂商各确认原所选模型，保护中的两个原对话未打开。本轮累计 18 家。新增 fast-agent 官方登录终端已启动、取消、退出，并重读原设置恢复草稿。Mistral Vibe、Pi、Qoder、Kilo 在各自终端启动后取消并回草稿。Autohand 终端自行结束，重新读取后恢复原 Fantail 和草稿。账号身份、首次授权与其他来源仍按原条件。 [首答](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#grok-build-与-fast-agent-首答) · [返回恢复](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#官方终端返回及恢复)。OpenCode 和 Copilot 两条草稿分别取消换源后保留原 Atria 和未发内容。本机合成服务实际触发不可达、超时与取消，源地址变化保护原密钥。 [失败与取消](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#换源取消与服务测试失败恢复)

2026-11-21 OpenCode 与 Copilot 已复用同一份既有小米 Messages 实答，另从冷开读回同原服务与 MiMo，零自动发送。Goose 恢复原免费 Nemotron 与 Off 后冷开原草稿，仅手动发送一次，OpenRouter 原会话记录核合。Cline 官方授权复用已从接入页继续到原免费模型实答，首次浏览器授权仍待。Kilo 合成通过但未能确认管理覆盖后的实际地址；Dirac 合成密钥会被官方程序持久化，两项统一 API 仍开放。后续用新存 Atria Responses 从 OpenCode、Copilot 各实答一次。两条服务身份相同，厂商分别确认模型和 Responses 的实际接法。Amp 核过外部官方登录指引和设置复查，并在最新正式版一键恢复原 MiMo，回原草稿，零模型发送。Atria 两条原对话冷开也保持同服务及模型，零自动发送。Gemini CLI、Antigravity 实际授权继续暂缓。[本批续验](evidence/2026-11-21-cycle12-s1-s2-restore/README.md) Devin 沿用户确认的现有免费账号，从原默认不可用的草稿明确采用 SWE-2 Flash Medium 后仅发一次并实答，厂商模型吻合。本次仅用于独立草稿，原模型和思考档仍不可用，独立扣费明细未核。 [Devin 分项](evidence/2026-11-21-cycle12-s1-s2-restore/README.md#devin-免费账号可用模型首答)

2026-11-20 逐家核对 21 家当前程序和账号与服务入口，按各家首个停点修复并复验。首轮 9 家、续验新增 Kilo、Dirac、Cline、Autohand、Copilot 5 家真实首答，合计 14 家。Copilot 与 OpenCode 分别选用同一项已存 Xiaomi Chat Completions 服务实答，服务 ID、指纹、模型一致。Copilot 另在正式版用已存 Xiaomi Messages 实答，Responses 有程序合成回执，缺真实已存服务。Goose 1.59.1 接通官方设置终端，取消回原草稿并可就地复查，发现默认模型不同会保留原选择、继续保护发送。Gemini CLI、Antigravity 实际授权继续暂缓，其他适用的账号、服务和恢复分支仍开放。 [本批续验](evidence/2026-11-20-cycle12-s1-s2-followup/README.md) · [官方接法](evidence/2026-11-20-cycle12-s1-s2-sweep/official-inventory.md)

2026-11-20 正式 `72e971df5` 从 Amp 独立未发草稿启动实际 API Key Setup。未输入即取消，暂时返回并放弃后直接回原草稿。精确文字、目录、原 MiMo、发送按钮及「模型与来源」焦点保持，零模型发送。厂商网页登录取消及实际换号仍按原项核。 [正式回执](evidence/2026-11-20-cycle12-amp-kilo-entry-followup/README.md#amp-从草稿取消实际设置终端)

2026-11-20 正式 `72e971df5`。Copilot 从独立未发文字进入账号准备，启动已登记的官方登录终端后不输入即取消，经「暂时返回」并放弃后直接回原草稿。文字、工作目录、Auto 和「模型与来源」焦点保持，发送按钮可用。Cline 从未发输入进入官方账号准备，启动前放弃，回到原输入及焦点，原目录和现有模型保持。该 Cline 样本复用了同一个未发新对话输入框，未启动登录终端。此次无模型发送。 [正式回执](evidence/2026-11-20-cycle12-draft-discovery-followup/README.md)

2026-11-20 Cline 3.0.74 当前 `Sign in with Cline` 的官方声明未提供登录终端，安装包说明对应账号 OAuth。实际授权后的取消、原草稿返回和账号保持仍待；已验证的取消仅覆盖授权前及另一个模型服务终端。 [入口只读核对](evidence/2026-11-20-cycle12-draft-discovery-followup/README.md#cline-在启动账号授权前取消)

2026-11-19 正式 OpenCode 从草稿内的模型入口实开官方设置终端，取消并放弃后直接回原草稿，目录、模型和焦点恢复，零发送。另从目录管理实开并取消 Copilot 官方登录、Cline 模型服务和 Amp 密钥设置终端，分别回各自原管理按钮。四条均止于取消，其他登录、换号与服务切换依原条件。[正式回执](evidence/2026-11-19-cycle12-draft-auth-return/README.md)

2026-11-18 Claude 正式新对话沿用 Claude Code 自己配置的小米 Messages 收到首答，原生模型回执与小米同 Key 用量核合。原订阅和 Console 官方认证取消及托管安全交付仍待。[单次正式实测](evidence/2026-11-18-cycle12-claude-mimo/README.md)

2026-11-18 S1 零发送续验。18 家逐一取消模型与来源、原生目录选择后，原文字和路径保留。修复工作目录恢复后旧错误卡住的问题，Cursor 在新版正式入口恢复同一路径并点「重试」后可发送，另核实冷开后确认并保留中文草稿和自有测试附件。目录恢复后 18 家的发送入口逐家可用，CodeBuddy、Devin 和 Pi 需要先明确采用只用于本草稿的现用设置，取消均保留文字与路径。Claude 另有普通取消及附件保留证据，应用仍提示托管 API 暂不可用，原订阅或 Console 登录、实答和认证取消仍待。当批分类保持原判，后续 Claude 单次首答见上文。[正式回执](evidence/2026-11-18-cycle12-s1-preparation/README.md)

2026-12-09 API 短测试的源码核对服务返回的完成状态。三种接口中，服务明确拒绝、暂停、失败或未完成时，返回的部分文字不再显示为测试成功。十一种受控回执、四种正常完成以及省略终态字段的兼容回复经本地定向检查；本批未向真实服务发送请求，正式界面待验。

2026-11-18 补录。Goose 自有会话冷开后以选定的 OpenRouter 免费 Ultra 实答，官方账单仅该条成本为 0，随后恢复 Super VL / Off。Copilot 1.0.112 已有账号的新版自有 Auto 实答和冷续答可核。其他换号、服务失效和账单条件仍开放。 [证据对齐](evidence/2026-11-18-cycle12-goal-reconciliation/README.md)

2026-11-19 从管理设置核 Pi 所选程序 0.87.1；程序检查通过，已有和现用设置不一致时保留原选择。账号页「暂时返回」回到原列表及 Pi 管理按钮，零发送。续查确认厂商启动文字单独读取 PATH 的 0.80.5，实际登记调用 0.87.1。终端启动后的认证取消等原条件仍待。 [正式回执及源码对照](evidence/2026-11-19-cycle12-pi-preparation/README.md)

2026-11-17 Pi 新草稿实际回报免费 Ultra 具备 Medium，截图及配置确认复核通过。原发送暂停来自同一新草稿的文本启动说明，修复后原配置允许正常发送，后台和权限仍按原项核。启动说明版本来自另一 PATH 程序，实际会话使用现选 Pi 0.87.1。[实测](evidence/2026-11-17-cycle12-pi-history-scope/README.md)

2026-11-17 Copilot 1.0.112 正常更新后，已有设置能读取 Auto；正式版原账号的单次续答超窗。其终端登录方法经实际握手核实，修复并安装后「Log in with Copilot CLI」可选，可见「启动设置终端」。已取消本次临时选择，该次未核实际登录、取消后续和实答，新版实答见本项开头。[正式回执](evidence/2026-11-17-cycle12-copilot-pi-vibe/README.md)

2026-11-16。macOS 正式版中，Cline 3.0.74 走官方入口恢复原账号，沿原服务用 Sonnet 5.5 实答。Autohand 0.9.11 和 Grok Build 1.0.46 沿原配置完成冷续答。Amp 新增独立官方登录终端，已用用户授权的账号和所选 MiMo 从 Farfold 实答，官方使用记录核同一小米连接。旧适配器密钥与厂商登录仍是两条方式，先前 `auth_required` 按原请求留证。[Cline 原账号](evidence/2026-11-16-cycle12-cline-auth/results.json) · [Autohand 与 Grok](evidence/2026-11-15-cycle12-pre-send/README.md) · [Amp 登录入口](evidence/2026-11-16-cycle12-amp-native/README.md) · [Amp 实答与用量](evidence/2026-11-16-cycle12-account-retest/README.md#amp-小米单次正式实测)

Gemini CLI 与 Antigravity 按用户要求暂缓。Nova 已移出首发，当时的认证要求仍保留。各已核官方方式的失败、拒绝、取消、换号及方法级密钥边界仍按逐家证据验收。[第 10 周期](evidence/2026-11-15-cycle10-macos/README.md) · [第 11 周期](evidence/2026-11-15-cycle11-macos/README.md) · [当前验收表](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json)

**新对话页账号变更。** 收到当前 Agent 的账号变化后，原模型读取和原打开操作立即失效。受控检查覆盖只读核对和可写工作两种打开方式：旧账号回来的同型号、同强度结果不能带走新草稿；新账号重新打开仍可使用相同选择。此项未进行真实登录或发送。[普通新对话入口](../src/components/useNewConversationCheck.tsx) · [交接受控回归](../src/components/useNewConversationCheck.test.tsx)

<!-- /task-current -->

<!-- task-current: ARCH-44 -->

### ARCH-44

2026-11-20 正式 Goose 1.59.1 同目录 A、B 实际并行。只点停 A，A 原 Shell 和 sleep 都退出，B 原工具继续并准确交付。厂商本机同一工具有中断回执，Farfold 原步骤仍未知，等待可归属的官方接口回传。该结果覆盖用户主动停止，意外断线后的回收条件另见下。 [主动停止实测](evidence/2026-11-20-cycle12-goose-same-folder-stop/README.md)

2026-11-20 Mistral Vibe 正式在途断线后，Agent 自开的原 Shell 和 sleep 脱离连接并自然结束。两次读取同一未结束原轮分别触发厂商推理及新工具提议，未批准，本机原脚本未重跑。等原工作可精确回收、原工具终态可查，或有不恢复旧轮的原历史入口。已验证的主动停止正例适用原有样本。 [官方边界及正式回执](evidence/2026-11-20-cycle12-mistral-queue-recovery/README.md#官方入口与复验条件)

2026-11-20 Goose 普通 Shell 由 Agent 自行启动，当前登记 1.59.1 与官方目录 1.60.1 的独立工具组管理代码相同。原 Goose 进程意外退出后，重连取消只能作用于新进程的活动工作，历史读取只能交付已保存记录。普通 Shell 未交由客户端终端启动，现有回收范围和计划任务独立接口均不能认领该原工具。等官方精确回收并提供原终态，或提供按原会话及原工具查找、停止和核对终态的入口。到位后只断 A，核原 Shell 和子进程实际退出、B 继续以及同一原步骤反馈。 [原进程范围和官方入口](evidence/2026-11-20-cycle12-goose-orphan-recovery/README.md)

2026-11-20 Cursor 同一真实拒绝样本只读复核。厂商原件保留同一工具标识和明确拒绝原因，当前登记 2026.11.13 回放会重新分配标识、报告 `completed`，Shell 回放输出省略拒绝原因。所核官方 CLI、SDK 和 Hooks 缺该原工具的事后只读查询。等官方完整保留原工具 ID、拒绝原因及终态，或提供按原会话、原工作目录和原工具 ID 核对的只读接口，再冷开同一拒绝样本验准确显示。 [原记录与回放](evidence/2026-11-20-cycle12-cursor-denial-replay/README.md#同一工具的原记录与回放) · [所核官方入口](evidence/2026-11-20-cycle12-cursor-denial-replay/README.md#已核官方入口)

2026-11-20 Devin 的独立前台工具组在原连接意外退出后仍运行，实际自然结束；原正常点停正例保持。热重连、冷开保留未知，明确继续仅发 B、C。精确回查和结束脱离连接的原任务等待官方，附件和其他工作按原条件。Cursor 单次拒绝有证，冷回放未返原拒绝回执。 [Devin 与 Cursor 原件](evidence/2026-11-20-cycle12-native-entry/README.md)

2026-11-19 更新正式版 `d0b4628eb` 后，fast-agent 从正常搜索重开同一停止 A。独立步骤准确显示原工具的失败与中断文字，原任务零重发、零重跑，原历史及脚本保持，无本次命令退出回执。原实时步骤终态未知的证据保持，Agent 自管工作的实际停止仍按官方能力核验。 [正式复验](evidence/2026-11-19-cycle12-fast-terminal-exit/README.md#更新后重开同一停止样本)

2026-11-18 CodeBuddy 从 Farfold 独立测试入口用官方 `--model hy4std`，同一短问的厂商原记录确认实际 Hy4 / On。随后两条前台任务均使用同配置，只点停 A，A 原 Shell 和 sleep 退出，B 同组进程继续并交付。冷开同一原 A 保留 Hy4 / On 和中止原文，零重跑。原官方目录入口未替换，仍需正式选模复验。 [Hy4 正式复验](evidence/2026-11-18-cycle12-codebuddy-hy4-official-launch/README.md)

2026-11-18 CodeBuddy A 实际前台 Shell 与子进程退出，B 完成交付。原 A 实时工具详情为 cancelled，正常退出冷开仍为 Interrupted by user，原任务未重跑。上述样本实际使用 Hy4 Flash Free。Kilo 在新正式样本中确认原 Shell 与 sleep 均退出、冷开同一原对象未重跑。实时和冷开原 Bash 都显示勾号及「步骤已结束」，只有技术详情保留用户中止原文，准确反馈实测失败。 [CodeBuddy 正式复验](evidence/2026-11-18-cycle12-codebuddy-stop-display/README.md) · [Kilo 界面实测](evidence/2026-11-18-cycle12-kilo-stop-display/README.md)

2026-11-18 CodeBuddy 2.184.0 原记录复核，早期样本同请求和工具的 A 厂商回执为用户中止，B 原工具正常结束并有准确标记。早期 Farfold 实时及冷开诊断仅有事件类别，后来用上段新样本验证呈现。[早期原回执](evidence/2026-11-18-cycle12-codebuddy-stop-receipt/README.md)

2026-11-18 Cursor A 官方入口续核。现用 2026.11.13 加载会写会话元数据，回放重新生成工具 ID 并统报 completed。A 进程退出仍有正式证据，原工具终态需官方确切回执或可核归属的只读入口。[官方入口核对](evidence/2026-11-18-cycle12-cursor-stop-receipt/README.md#a-原工具终态的官方入口核对)

2026-11-18 复验已停止的 Claude A 正常退出后重开，原工具步骤保留，原 ID 按保存的 MiMo 续答；无自动重跑或重发。同批只读补核 Cursor 的 B 退出码 0，A 工具终态仍未知。 [Claude 冷开](evidence/2026-11-18-cycle12-claude-pair-stop/README.md#被停止的-a-冷开续答) · [Cursor 回执](evidence/2026-11-18-cycle12-cursor-stop-receipt/README.md)

2026-11-18 正式 Claude 同一 MiMo 配置、两个独立目录均单次批准原 Bash。只在 A 点停止，A Shell 与子进程退出，B 按原标记交付。Autohand 旧样本只读核得 B 的原工具成功及 A 终态仍缺，原实际子进程停止失败保持。 [Claude 实停](evidence/2026-11-18-cycle12-claude-pair-stop/README.md) · [Autohand 回执](evidence/2026-11-18-cycle12-autohand-stop-receipt/README.md)

2026-11-18 只读补查 Qoder 1.1.89 原停止样本，厂商记录按原请求及工具精确核得 A 中断、B 完成。A 实时连接未收到工具终态，两份旧加载日志只记事件类型，无法确认冷开时该工具状态。[原回执补证](evidence/2026-11-18-cycle12-qoder-stop-receipt/README.md)

2026-11-18 官方只读事件回查可读取自有会话副本。Copilot A 1.0.114 有原 Bash 启动、用户停止以及独立进程退出，整份事件无同工具 ID 的结束回执。B 1.0.112 同工具 ID 有成功对照。正式 Farfold 零发送冷开 A 继续显示步骤结果未知。等官方为原工具 ID 提供结束事件。 [正式证据及剩余条件](evidence/2026-11-18-cycle12-copilot-grok/README.md#copilot-工具回执)

2026-11-18 正式安装 `addd85cf7`。Dirac 0.6.0 从文字输入旁共用权限入口分别在两个自建工作目录读取各自审批规则，原文件逐字节保持，切换无串结果，Copilot 对照无入口。Dirac 旧对话可被官方载入到另一个已存目录，正式读取限目录可核的新开对话。撤回只有受控 SDK 正例，正式写入需要官方作用域和变更保证。 [本轮回执](evidence/2026-11-18-cycle12-dirac-copilot/README.md#dirac-正式入口读取)

2026-11-18 继续。正式 Copilot 两条新 Auto 前台命令同时运行，经原生记录核对 A 为 1.0.114、B 为 1.0.112，独立采样跟踪各 Shell 和子进程。在 Farfold 只点停 A，A 原进程提前退出且未写结果，B 原进程继续并自然交付。A 工具终态仍未知。Dirac 0.6.0 官方 SDK 在隔离目录的两条扩展方法已实测，读取和单条合成规则移除有证。 [本轮回执](evidence/2026-11-18-cycle12-dirac-copilot/README.md)

2026-11-18 补录。Copilot 较早未确认停止的样本走正式检查并关闭，厂商原对象关闭记录匹配，原任务结果未知。另有新版两条真实前台命令重叠，A 记录 user_abort、B 自然完成，A 的子进程退出快照与工具终态仍待核。Autohand 的另一条原对话续问超窗且一次停止无终态，原子进程残留失败保持。MiniMax 同批 B 后台完成、A 未观察到工具，原后台停止失败保持。Dirac 撤回单条审批规则有受控官方接口结果，SDK 和正式入口仍待。 [证据对齐](evidence/2026-11-18-cycle12-goal-reconciliation/README.md)

2026-11-17 Farfold 补上支持官方关闭和重开的未确认停止恢复入口，按原连接和请求核对关闭，保留未知结果与草稿。双路受控证明仅原对话关闭、已有终态顺序和已持本机进程检查。该条 Copilot 1.0.112 新建用 Auto 已真实完成，未进入关闭分支。另一实际关闭样本见本项开头。[验收记录](evidence/2026-11-17-cycle12-amp-stop-official-routes/README.md#停止未确认时的官方关闭)

2026-11-17 Amp 同程序两条 MiMo 前台任务并发，点击停止仅结束 A 的原 Shell 和子进程，B 保持并交付。A 工具终态仍未知，冷开保留原对话、原模型和未发草稿。MiniMax 0.7.7 独立禁网可启动，但原登记仍 0.2.7，后台停止负例保持。Pi 0.0.34 的官方扩展确认可以回传允许或拒绝，受控扩展请求未回终态，正式审批、网页仍待。[回执](evidence/2026-11-17-cycle12-amp-stop-official-routes/README.md)

2026-11-17 Pi 已在正式版用原 OpenRouter 免费 Ultra / Medium 分别运行两个自有目录的前台脚本。只点 A 停止，A Shell 与子进程退出，B 保持并写出独立成品。正常退出后原 A 正文、配置与草稿保持，手动续答成功。Pi 本机工具未发 Farfold 审批请求，后台和外部工具的停止仍待。[实测](evidence/2026-11-17-cycle12-pi-history-scope/README.md#pi-本机任务双前台停止和冷续答)

2026-11-17 Mistral Vibe 正式卡片显示准确命令，点一次拒绝，原脚本未执行。Copilot 1.0.112 原账号已有设置的 Auto 续答超窗，取消未获确认，冷开原对话提示未确认且未自动重发。两家分别保留审批正例和实际停止缺口。[续验](evidence/2026-11-17-cycle12-copilot-pi-vibe/README.md)

2026-11-19 Goose 1.59.1 原 OpenRouter 免费模型，A 前台 Shell 和子进程实停，原工具状态未知。重启同原 ID 后 B 仍暂停，约 22 秒零自动发送，点一次继续才实际发送并正常完成，原 A 警示保持。 [正式回执](evidence/2026-11-19-cycle12-goose-paused-queue/README.md)

2026-11-19 MiniMax 从原目录更新 0.7.7。两条已转后台的 MiMo 任务同时运行，只停 A 后 A 的两个原进程退出，B 继续并交付。冷开 A 同原 ID 实答，厂商约 600 秒后才发出结束回执，原工具终态仍未知。 [正式回执](evidence/2026-11-19-cycle12-minimax-077/README.md)

2026-11-19 fast-agent 从正式入口先批准 Agent 的第一层请求，再拒绝 Farfold 的原命令执行。原工具收到拒绝，未执行或生成结果，界面不给本机退出回执，原轮正常答复。 [正式回执](evidence/2026-11-19-cycle12-fast-delegated-denial/README.md)

2026-11-19 fast-agent 从搜索重开同一原拒绝记录，原正文、失败步骤、终端请求取消文字及精准回复仍可见。厂商四条原记录与脚本未变，零新发、权限和终端请求，未显示本机退出回执。 [冷开回执](evidence/2026-11-19-cycle12-fast-delegated-denial/README.md#同一拒绝记录从搜索重开)

2026-11-19 正式 `2a4ee8627` 只停止 fast-agent 的 A 后，独立回执显示 Farfold 执行的 1 条命令已退出，原 Shell 和子进程确实退出。B 原进程继续并成功交付，A 原 Agent 工具终态保持未知。 [正式回执](evidence/2026-11-19-cycle12-fast-terminal-exit/README.md)

2026-11-19 正式 CodeBuddy、Qoder 与 Claude 各在自建目录拒绝一个准确的 Bash 命令，均未执行。Qoder 和 Claude 同工具拒绝后原轮正常答复。CodeBuddy 拒绝已送达，原轮结束，缺该原工具的协议终态，界面保留未知。 [正式回执](evidence/2026-11-19-cycle12-approval-denial/README.md)

2026-11-19 Claude 从正常搜索冷开同一条已拒绝的 Bash 对话，原步骤在摘要显示「有步骤未成功」，详情保留厂商明确的用户拒绝原因。原用户正文和回复读回，零新建、发送或审批，脚本未执行。 [正式回执](evidence/2026-11-19-cycle12-approval-denial/README.md#claude-单次拒绝冷回读)

2026-11-19 冷开 Qoder 同一条拒绝样本，原命令、步骤未成功及原回复可见，脚本未运行，零新建、发送和取消。官方历史保存明确拒绝原因，本机登记 1.1.89 的回放映射仅保留失败，Farfold 详情显示「工具错误」。明确区分拒绝与其他工具失败待官方回放提供原因。 [正式回执](evidence/2026-11-19-cycle12-approval-denial/README.md)

2026-11-19 CodeBuddy 正常冷开同一原已拒绝对话，原用户正文和一步历史保留，仍显示「步骤结果未知」，零新建、发送及审批，原脚本未执行。厂商原诊断为用户拒绝，冷回放将同一工具标为通用中断，原拒绝原因仍待官方准确报告。 [正式回执](evidence/2026-11-19-cycle12-approval-denial/README.md#codebuddy-单次拒绝冷回读)

2026-11-18 OpenCode 2.2.7 的正式 Xiaomi MiMo / Build 在前台命令执行期间入队 B。只点停止后 A 原 Shell 和子进程退出，B 保持暂停。冷开同一原对话约 24.5 秒零自动发送；点击一次继续后 B 实答，队列清空。 [正式回执](evidence/2026-11-18-cycle12-opencode-paused-queue/README.md)

2026-11-18 CodeBuddy 正式 `6ca11aa5a` 从原目录以实际 Hy4 / On 在独立工作目录并行，各批准一次原命令。只停 A 后 A 原 Shell 和子进程退出、原工具中止，B 原进程独立交付。 [正式回执](evidence/2026-11-18-cycle12-codebuddy-registry-stop/README.md)

2026-11-17 Kilo、CodeBuddy、Devin 正式双前台只点 A 停止，原 Shell 和子进程退出，B 继续并交付。三家冷开原 A 保留草稿与原配置并续答。Dirac 0.5.21 遗留 sleep，按官方入口升级 0.6.0 用同样长度的新双任务复验，A 原 Shell 和 sleep 均停，B 继续；此版长任务未验。[正式回执](evidence/2026-11-17-cycle12-four-agent-control/README.md)

2026-11-17 Mistral 正式诊断确认审批请求无输入，紧邻同一标识工具报告 `in_progress` 与有输入无输出。新版卡片显示「该步骤报告的输入」和完整命令，单次批准后运行完成。MiniMax 用 MiMo 实际早停前台，官方报告 `managed_foreground` / `canceled`，真实 Shell 和子进程退出且无完成标记；重开原 ID 续答。该 Agent 的后台停止仍失败。[正式回执](evidence/2026-11-17-cycle12-approval-and-lf/README.md)

2026-11-17 在两个 Agent 各自的双前台任务中，仅点停 A。OpenCode 与 Goose 的 A 原 Shell 和子进程退出，B 保持并交付。两家冷开读回原配置和未发草稿及附件，手动续答成功。Goose 未确认实时工具终态。Mistral 当批共用补显示通过受控检查，正式试验卡当时仍缺命令。后续修复见本项开头。[本批正式回执](evidence/2026-11-17-cycle12-stop-delivery-approval/README.md)

fast-agent 0.10.1 的官方终端委托已经在 macOS 正式版限定启用。用户从 Farfold 逐次批准实际程序、参数和工作目录。两条不同目录的前台命令同时运行时，点击停止使 A 的 Shell 和子进程退出，B 继续并自然完成。A 冷开同一原对话后的手动续答通过，工具实时终态仍未知。Agent 自管及外部工作继续按各自官方入口核验。[受控原件](evidence/2026-11-15-official-alternatives/fast-agent.md) · [正式审批](evidence/2026-11-15-cycle12-fast-approved/README.md) · [正式隔离与续答](evidence/2026-11-15-cycle12-continuation/README.md#fast-agent-双任务与停止后续答)

Cursor 2026.11.13 的工具由其官方程序自行管理。新版正式版中前台 Shell 及子进程确实停止，两条同时执行时另一条独立完成。A 的工具终态仍未知，被监视的后台 Shell 仍缺可验证的官方精确停止入口。旧版实际停止失败保留。[旧失败](evidence/2026-11-15-cycle12-macos/README.md) · [新版单任务](evidence/2026-11-15-cycle12-followup/README.md#cursor-20261113-前台命令停止通过) · [双任务](evidence/2026-11-15-cycle12-followup/cursor-foreground-pair-2026-11-16.json)

原 29 家调查中的回调能力与失败样本继续留档。当前首发中 Antigravity、Devin 的具体回调路由及 Grok 发行与源码映射仍缺证。CodeBuddy 官方能力门控以及 Kilo、OpenCode 所选源码的受控反例保留，Mistral 内建工具和 Qoder 所选默认终端路径已有源码依据。Nova 的 V1 权限差异及 DimCode、Factory Droid、Poolside 的缺口属于已移出对象的历史证据。真实协商、权限及失败取消须逐家核验，独立沙箱事项仍开放。[Nova 前序结果](evidence/2026-11-15-cycle11-macos/README.md) · [首发现行范围](agent-first-release.md)

<!-- /task-current -->

<!-- task-current: ARCH-32 -->

### ARCH-32

2026-11-15 补正式样本。Goose 1.59.1 自有任务只保存未知结果，待发、草稿和文件意见均为 0。冷启动不打开正文，归档和删除入口均明确阻挡，原会话及索引保留。[本轮原件](evidence/2026-11-15-cycle7-goose-retest/README.md)

2026-11-15 前一批正式版冷开后，未打开的有草稿对象阻挡归档、删除。清除自有测试草稿后经用户现场授权实际删除同一测试对话，按原 ID 独立后查 Farfold 和 OpenCode 所检记录均无残留，其他 13 条本地索引保留。[受控原件](evidence/2026-11-15-official-alternatives/README.md) · [正式原件](evidence/2026-11-15-cycle7-acceptance/README.md)

975f 已安装关闭后继续核查官方删除的流程。本机仅验证一条自有对象到确认屏，实际官方删除、独立残留重查及最终闭态数据保护仍待验。原成功、不支持、未确认结果口径保持。[正式分项](evidence/2026-11-13-cycle7-final/README.md)
<!-- /task-current -->

<!-- task-current: P34 -->

### P34

2026-11-15 补正式冷态反例。无草稿、待发和文件意见的独立仅未知对象，在「所有对话」的删除入口禁用并明确告知结果未确认。原 ID 仍在。[本轮原件](evidence/2026-11-15-cycle7-goose-retest/README.md)

2026-11-15 受控复验：仅持久化未知、已有审批、提问及关闭期间新活动有保护。正式候选冷开时，有草稿的未打开对话阻挡删除。用户明确授权后删除唯一自有 OpenCode 测试对话，14→13，正常搜索无匹配，独立按原 ID 核 Farfold 与 OpenCode 已查记录为零。其他 Agent、批量及仅未知等分支仍按原条件验。[受控原件](evidence/2026-11-15-official-alternatives/README.md) · [正式原件](evidence/2026-11-15-cycle7-acceptance/README.md)

975f 正式操作仅到一条对象的官方删除确认屏，未执行删除。待适用对象获准后，按原条件核实际回执、独立官方重查和数据保护。保留旧受控原件。[正式分项](evidence/2026-11-13-cycle7-final/README.md) · [前版进度](evidence/2026-11-13-cycle7-final/previous-progress.json)
<!-- /task-current -->

<!-- task-current: P37 -->

### P37

2026-12-13 本地 `05820d5d1` 核[结束记录保存后才报告后台工作](evidence/2026-12-12-draft-recovery/README.md#qd-11-结束记录保存后才报告后台工作)。两组结果未知时第 8 天误归档从 2/2 降到 0/2，五组正常对照仍按期归档。保留待发重开后，核对附件不会解除未知状态。另接入[原生临时库](evidence/2026-12-12-draft-recovery/README.md#qd-12-迟到活动与临时数据库重开)重开，16 组同属活动对照符合预期。外部活动和接纳仍为模拟，正式存储与实际退出待核。

2026-12-13 本地 `77005b4de` [移除未派发附件后的归档保护](evidence/2026-12-12-draft-recovery/README.md#qd-09-移除未派发附件后的归档保护)。保存期间文件失效且已确认没有派发时，移除后仍可保留同一对话原有的结束事实。若从中断快照重开，结果未知的同一对话不再因旧结束记录达到自动归档条件。已补[完整前端重开对照](evidence/2026-12-12-draft-recovery/README.md#qd-10-重开后放弃重试与自动归档)。放弃不确定项后第 8 天误归档请求从 1/1 降至 0/1，普通暂停后移除的对照仍按期归档。桌面接口、时钟及索引受控，未改正式归档。

2026-11-15 补正式冷态反例。仅保存未知的 Goose 原对象在打开前阻挡归档，确认无草稿、队列和文件意见，原归档状态不变。30 天当前候选为 0，既有 1 天正式正例及受控时间、活动边界继续有效。[本轮原件](evidence/2026-11-15-cycle7-goose-retest/README.md)

2026-11-15 前一批受控复验：冷态自动和手动归档覆盖仅结果未知的对话。正式版自有已结束对象手动归档、搜索定位并恢复，14→13→14。冷开有未发草稿的未打开对象受保护。[受控原件](evidence/2026-11-15-official-alternatives/README.md) · [正式原件](evidence/2026-11-15-cycle7-acceptance/README.md)

975f 正式验到两条自然满 1 天的对话实际自动归档，13→11+2，正常退出冷恢复保持，恢复二者回 13 并复位 30 天。0 天被拒绝，未改时间或历史。原终态、置顶、活动、未发及未知保护按原条件核验。[正式分项](evidence/2026-11-13-cycle7-final/README.md)
<!-- /task-current -->

<!-- task-current: P42 -->

### P42

2026-12-13 `f4b5fb46d` 和 `a3ad46362` 已核[重启后的未知结果](evidence/2026-12-12-draft-switch/README.md#ds-26-重启后的未知结果)。离线 9 组，三组同名原对话均定位正确。[正式更新与未知筛选](evidence/2026-12-12-draft-switch/README.md#ds-27-正式更新与未知筛选)另核上版只见标题的自有样本，现有标记并可筛选。选定暖对话的键盘入场、返回原行和草稿保持已有正式分项。975f 新增一条后台文字加 PNG 的正式未读结果。其他任务/状态筛选、全局键盘定位与让用户返回实际原请求的组合按原条件核验。[旧操作](evidence/2026-11-03-conversation-controls/control-formal-summary.json) · [正式增量](evidence/2026-11-13-cycle7-final/README.md)
<!-- /task-current -->

<!-- task-current: P09 -->

### P09

2026-12-13 `3bfdf55e1` 的[正式切回原选择](evidence/2026-12-12-draft-recovery/README.md#qd-24-正式切回原选择)已核。第二条命令与末项模板切回后保持，未执行命令。

2026-12-13 [正式菜单与切回](evidence/2026-12-12-draft-recovery/README.md#qd-21-正式菜单与切回)已核正式键盘选项可见与取消留稿。[切回后按回车](evidence/2026-12-12-draft-recovery/README.md#qd-22-切回后按回车)及[首发目标写入与取消选择](evidence/2026-12-12-draft-recovery/README.md#qd-23-首发目标写入与取消选择)已核同一选择重新定位、取消和失效保护，限受控场景。命令执行另验。

2026-11-13：原模板实测及11月3日Goose /status仅填入、原文附件保持的分项保留，命令实际发送仍未验。本批修复新建/编辑/放弃/删除取消/失败回执焦点；5cc正式纯键盘新建及编辑到名称、放弃回对应入口、删除确认默认取消、取消回删除、Escape回输入菜单通过，未保存或删除既有模板。保存失败和旧回执另有受控双浏览器红绿，不替代正式失败。 [本批实现、正式结果及限制](evidence/2026-11-13-cycle67-closure/README.md)；[迁移前进度与原证据](evidence/2026-11-13-cycle67-closure/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: P33 -->

### P33

12 月 9 日源码候选在「带入已有对话」新增本机按标识查找。选择 Agent 后可直接定位已加入的原对话并核对原文件夹。重复标识、原文件夹缺失及打开前身份变化会阻止打开。未命中时保留所填标识并提示原文件夹的查找入口。组件回归覆盖未选目录、无匹配、跨 Agent 同标识、重复及再次核对。此候选尚无正式应用实测。 [入口回归](../src/components/ImportConversations.tool-media.test.tsx) · [操作回归](../src/components/KnownHistoryImport.lifetime.test.tsx)

12 月 9 日源码候选修正普通历史列表及加入事务处理同一 Agent 同一标识的多个已存目录。旧候选在双目录回归中将第二个目录的打开动作和加入回执都交给了第一条。修复后使用厂商给出的原位置核对已存记录，无法唯一定位时阻止打开和加入。保留单一旧记录遇到厂商改报目录的行为。已用隔离 SQLite、项目 Rust 方法和前端入口分别核对，正式应用及真实厂商正文与续答待验。 [列表回归](../src/components/ImportConversations.saved-details.test.tsx) · [双目录与事务回归](../src-tauri/src/acp_client/session_discovery.rs)

2026-11-20 CodeBuddy 正式原目录 2.184.0，按原 Hy4 / On 同一原对话热重连和冷开，两次均未自动派发。两条待发顺序、原选择及独立草稿保持。冷开只点一次继续，两条依序每条一次并实际完成，原工作未重跑，保留原工具结果未知。 [正式复验](evidence/2026-11-20-cycle12-codebuddy-disconnect-queue/README.md)

12 月 9 日源码候选在历史查找期间支持 Escape、窗口右上角关闭和点击遮罩。隔离 Chrome 中三种方式均能返回原入口，改开另一个 Agent 后，迟到的原列表不会显示在新来源，原查询次数保持一次。保留底部关闭及进行中的操作提示。本项使用真实 React 对话框与受控列表，尚待正式应用验证。 [对话框回归](../src/components/ImportConversations.tool-media.test.tsx)

2026-11-20 正式 `72e971df5` 从「带入已有对话」指定 Kilo 原样本目录，官方和本机目录一致，准确显示原记录已加入且不能重复加入。独立空目录对照无记录。两次只查列表，未尝试加载原正文或加入。 [正式目录查找](evidence/2026-11-20-cycle12-amp-kilo-entry-followup/README.md#kilo-按工作目录找到已加入的原会话)

2026-11-20 Mistral Vibe 正式从原对话热重连及正常退出冷开，原设置、两条待发次序和独立草稿均保持。两次 `session/load` 未读完且触发厂商续跑原轮，Farfold 未派发续问，用户继续待发尚未验。该中断样本等待官方安全读取及恢复。 [正式回执](evidence/2026-11-20-cycle12-mistral-queue-recovery/README.md)

12 月 9 日源码候选修正「带入已有对话」选择来源时的筛选。旧候选在界面只显示 B 时，点击「查找对话」会向被筛走的 A 读取列表。现由用户点选可见的 B 或清除筛选回到 A，再执行查找。隔离 Chrome 的普通对话框核对了原选择被隐藏、零匹配、清除筛选和明确选择 B；没有请求隐藏来源。正式应用及实际厂商列表待验。 [来源切换回归](../src/components/ImportConversations.scope.test.tsx)

2026-11-20 正式 `72e971df5` 从「带入已有对话」按 Cursor 自有样本原文件夹查到准确的已加入对话，官方与本地原目录相符，不能重复加入。另一个自有空目录未找到对话。本次未加载历史正文、未加入、零模型发送。 [正式目录对照](evidence/2026-11-20-cycle12-draft-discovery-followup/README.md)

12 月 9 日源码候选修正历史分页的空结果提示。首批为空或筛选尚未命中、Agent 仍提供下一页时，界面说明已加载范围并保留「加载更多」。没有后续页时才给出最终空结果。组件回归核对用户主动翻页、第二页出现目标、保留关键词以及最后一页的提示。此候选待正式应用验证。 [分页回归](../src/components/ImportConversations.saved-details.test.tsx)

2026-11-20 正式 `87ac54ec2` 另验 GitHub Copilot 已完成的 B 原目录。原 B 准确显示已加入，官方和本地位置一致。默认首页显示 19 条，B 和原成品测试各出现一次，无「加载更多」。两次各一条官方列表请求，零加载正文、加入或发送，原 B 索引及 22 行官方历史保持。原停止 A 未打开、未操作。共用列表的受控翻页检查另有证据，Copilot 实际翻页仍待有效下一页游标。 [官方列表与翻页条件](evidence/2026-11-20-cycle12-copilot-additional-directory-pagination/README.md)

2026-11-20 正式 `87ac54ec2` 从「带入已有对话」选 GitHub Copilot，在另一个自建目录查不到会话，在原目录准确找到同一已加入对话。Agent 返回位置与本地索引一致，复选框与加入禁用。两次各一条官方列表查询，零历史加载、新建或发送，原索引及 34 行原记录摘要保持。更多目录、分页和十月原样本新版续答仍待。 [目录对照回执](evidence/2026-11-20-cycle12-copilot-directory-discovery/README.md)

2026-11-20 Goose 同一断线样本只读复核。两条待发续发的正式结果保持。旧工具在独立组，登记 1.59.1 和目录 1.60.1 均未找到重连后按原会话及原工具核对终态的入口。界面继续保留结果未知。官方具备精确回收及终态核对后，补验同一原步骤的反馈和冷开。 [官方入口核对](evidence/2026-11-20-cycle12-goose-orphan-recovery/README.md#现有入口的边界)

2026-11-20 正式 Goose 1.59.1 原配置。受控结束运行中的自有连接后，独立进程组的原 Shell 和 sleep 继续至自然结束。同一原会话热重连及保存退出后冷开都保留两条待发，零自动发送。点一次继续，B、C 按序各成功实答一次，原 A 未重发，结果仍显示未知。较早 OpenRouter 连接失败的原 C 保持。当前路径还需精确回收原独立进程组及取得原工具终态。 [正式复验](evidence/2026-11-20-cycle12-goose-queue-recheck/README.md#冷开同一原会话并明确续发)

2026-11-20 Claude 正式「带入已有对话」官方默认范围及原目录分别查到同一已加入的原 ID 和目录。原目录返回一项，加入禁用，零发送与再加入。其他未加入来源及分页继续核。 [正式回执](evidence/2026-11-20-cycle12-native-entry/README.md#claude-默认范围和原目录)

2026-11-19 fast-agent 首次带入样本续查。同一当前连接发布 `/model`，菜单只填输入框，原模型未确认时无法执行。独立官方账号状态显示可读到 Codex CLI 登录，历史和轨迹无可比对的账号标识，当前连接的有效模型设置与账号仍未确认。零诊断派发、零续答，原工具未重跑。 [现场与账号回执](evidence/2026-11-19-cycle12-fast-cli-import/README.md#同连接模型命令和原账号核对)

2026-11-20 按用户要求暂缓上述 fast-agent 原样本发送。续验前缺两项：同一 Farfold 连接的官方只读回执须明确实际服务 `codexresponses`、模型 `gpt-5.6-sol` 及思考档 High；原历史账号归属与当前连接实际凭据或计费来源须能核合到同一原账号、原服务。两项齐备且允许恢复后，只发一条续问，核原 ID、旧上下文及原工具不重跑。[逐家清单](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json)

2026-11-19 fast-agent 原 CLI 样本的厂商记录确认 `codexresponses / gpt-5.6-sol / High`。载入回执只报告角色，即使原模型恢复有警告也可成功。正式 `87ac54ec2` 新增只读显示历史服务和模型，从搜索重开再点一次「重新检查」，均未确认当前设置，保持暂停，零模型发送。原 ID、工具步骤和原历史核合。 [原设置正式续查](evidence/2026-11-19-cycle12-fast-cli-import/README.md#原模型无法确认的原因及正式续查)

2026-11-19 fast-agent 0.10.1 用原 `codexplan` 在独立目录经官方 CLI 发送一条用户消息，留下实际成功工具。Farfold 按原目录查找并预览，首次加入同原 ID，重新查找到已加入且不能重复。已修复回放合并两段助手回复造成的漏显，正式 `06d85a899` 从搜索重开同一条，原工具 ID、命令、结果及原回复顺序核合。Farfold 零模型发送。该样本原配置确认、续答、多页等仍按原条件待验。 [正式实测](evidence/2026-11-19-cycle12-fast-cli-import/README.md)

2026-11-19 fast-agent 0.10.1 正式从「带入已有对话」进行默认范围及原目录查找。默认只查得已移出的旧纯文字样本。指定原 B 的文件夹后，准确显示已加入，打开已有对话读回同原成功工具与退出码。缺符合条件的未加入工具样本，首次带入与首次带入后原工具回读待验。两次列表、一次历史读取，零模型发送。 [正式回执](evidence/2026-11-19-cycle12-fast-history-discovery/README.md)

2026-11-19 Grok 1.0.90 只重开独立 B，完整前后快照核合九条历史逐字节一致。借 B 的旧系统行在内存恢复原交付对话升级前的完整字节，与旧摘要完全一致。原交付对话那次历史文件仅首条系统提示 `content` 变化，后 11 条原正文与工具记录保持。原交付对话此次未开、原文件未改，B 零模型发送。 [完整对照](evidence/2026-11-19-cycle12-grok-startup-control/README.md#b-前后完整快照与原历史重建)

2026-11-19 fast-agent 0.10.1 正式更新后，从搜索重开同一停止 A，独立工具步骤恢复准确中断文字和原 ID。只读取原历史，零重发及重跑。两份原消息和工具历史保持，厂商会话文件只更新访问时间。此前漏显的证据保留。 [正式复验](evidence/2026-11-19-cycle12-fast-terminal-exit/README.md#更新后重开同一停止样本)

2026-11-19 官方 Grok 1.0.90 同原 ID、同原目录单次打开。122 毫秒握手，269 毫秒读回原正文、回复及工具步骤，零新建、发送和取消。本次未复现握手超时；厂商历史文件字节在读取前后发生变化。 [版本对照回执](evidence/2026-11-19-cycle12-grok-startup-control/README.md#官方-1090-同一原历史对照)

2026-11-19 Cline 两条待发在真实断线、热重连及冷开同一原对象后仍保留原顺序和首条 PNG。一次继续后各发一次，原任务未重跑。Cline 3.0.74 官方入口只交付首条文字，图片交付等待官方。 [正式回执](evidence/2026-11-19-cycle12-cline-queued-image-recovery/README.md)

2026-11-19 同一 Cline 原样本在冷开后只点一次继续，唯一待发原文只发一次并实答，原工作未重跑；原带图草稿保留，原结果未知提示保持。 [正式回执](evidence/2026-11-19-cycle12-cline-queued-continue/README.md)

2026-11-19 Cline 从正常入口在途断线、热重连及冷开同一原对话，原待发和带图片草稿保持，零自动重发。厂商共享进程在断线后自然完成，界面保留结果未知。 [正式回执](evidence/2026-11-19-cycle12-cline-disconnect/README.md)

2026-11-19 Grok 的原产物对话本次在握手前超时，无历史请求。独立目录的原 B 实际读回正文，零模型发送；两条各自保留原证据。 [正式对照](evidence/2026-11-19-cycle12-grok-startup-control/README.md)

2026-11-19 同一 Grok 原产物对话随后单次重连，11.787 秒握手成功并读回原正文和原步骤，零新建、零发送。原目录同版时通时不通，启动根因仍待采样复核。 [重连回执](evidence/2026-11-19-cycle12-grok-startup-control/README.md#原交付对话单次重连)

2026-11-19 正式 OpenCode、Goose、Claude 意外断线后各自热重连和冷开同一原 ID，原设置和两条待发保留，零自动发送。明确续发时 OpenCode 与 Claude 两条都实答；Goose B 遇服务连接错误，原 C 保留。 [正式回执](evidence/2026-11-19-cycle12-disconnect-pair-queue/README.md)

2026-11-18 Grok Build 真正冷开同一文件对话，正常搜索命中，模型推理档保持，零新建、零发送。Cline 精确目录列表、Dirac 完整正文、Amp 未映射旧线程仍有明确官方条件。 [正式证据及剩余条件](evidence/2026-11-18-cycle12-copilot-grok/README.md#等待官方的条件)

2026-11-18 Dirac 原历史跟进。官方 0.6.1 仍在已有事件时提前结束回放，缺用户正文的停止样本等待官方补全或提供精确原对话和原目录的只读正文入口。CLI 历史列表和按任务恢复均不满足该条件。 [本轮核对](evidence/2026-11-18-cycle12-dirac-copilot/README.md#dirac-原历史正文)

2026-11-18 继续。Cline 3.0.74 官方 history --json 未把目录传入实际列表，打开或查询还可能修改失联任务状态。官方历史脚本仍先合并重复标识。保留已知 ID 正式读取，等待能够精确按原目录列出冲突且只读的入口。 [本轮回执](evidence/2026-11-18-cycle12-dirac-copilot/README.md)

2026-11-18 补录。Copilot 1.0.112 新版自有文件对话、Grok Build 1.0.46 自有文件对话均以同一原 ID 冷开并手动续答，分别沿 Auto、grok-4.7 / low。Copilot 较早的十月样本仍未取得续答；Autohand 本次原 ID 可冷开，手动续答超窗。 [证据对齐](evidence/2026-11-18-cycle12-goal-reconciliation/README.md)

2026-11-17 Copilot 1.0.112 冷开原正文成功，当前提示无法确认已保存选择，零发送。新建 Auto 单独实答通过；此条旧对象在接下来的复验中读出 Auto，续答仍未完成。[续验](evidence/2026-11-17-cycle12-amp-stop-official-routes/README.md#停止未确认时的官方关闭)

2026-11-17 Amp 停止后正常退出并冷开同一原对象，正文、显式 MiMo / Auto 及未发草稿保持。界面保留未知状态，无自动发送。显式模型的同线程续答仍待官方调整。[正式回执](evidence/2026-11-17-cycle12-amp-stop-official-routes/README.md)

2026-11-17 Goose 与 Qoder 指定对方目录各为空，选原目录各准确命中，往返切换不串结果。Qoder 默认回包的 28 条无原位置，新版说明缺位置并保留有效行和游标，正式原目录照常可查。Cline 无列表，以已知 ID 提示已有记录，从搜索冷开核原文；Pi 原 A 同 ID 冷开并续答。Qoder 和 Cline 的默认列表缺口继续。[本批回执](evidence/2026-11-17-cycle12-pi-history-scope/README.md)

2026-11-17 Copilot 1.0.112 从正常搜索打开同一原 ID、读回正文和现有 Auto。只发一次续问，超过五分钟无回、停止无确认；保存退出再开，正确提示此前请求结果未确认，零自动重发。旧版原样本续答正例保持。[正式回执](evidence/2026-11-17-cycle12-copilot-pi-vibe/README.md)

2026-11-19 Goose 同原 ID 冷开，原待发、模型选择和此前结果未知提示保留。零自动发送；点继续一次完成 B，未重发 A。 [正式回执](evidence/2026-11-19-cycle12-goose-paused-queue/README.md)

2026-11-18 OpenCode 停止后同原 ID 冷开保留原正文、已保存的小米 MiMo / Build 及单条待发。冷开零新建、零自动发送，明确继续一次有效。 [正式回执](evidence/2026-11-18-cycle12-opencode-paused-queue/README.md)

2026-11-19 Claude 原 MiMo 工作停止后，冷开同一已保存对话保留 1 条暂停待发、未发草稿及 1 个附件。仅明确继续后同会话发送待发内容一次，原草稿和附件保持、原命令未重跑。该条件限单条待发，其他组合按原项。[正式回执](evidence/2026-11-19-cycle12-claude-paused-queue/README.md)

2026-11-18 CodeBuddy 原目录 Hy4 / On 自有 A 停止后正常退出，冷开同原 ID 显示原 Bash 中止，零自动发送或重跑。手动续问一次准确复述原标记，厂商记录继续使用标准 Hy4 / On。 [正式回执](evidence/2026-11-18-cycle12-codebuddy-registry-stop/README.md#冷开同一原-a并明确续问)

2026-11-17 Kilo、CodeBuddy、Devin 停止后的原 ID 可冷开、续答，草稿和模型保留。Dirac 0.6.0 的两个已停止原 ID 都收到成功加载和工具历史，但没有用户/助手正文，Farfold 保留读取失败。完成的新版 B 有助手正文可读，原用户提示仍缺。[正式回执](evidence/2026-11-17-cycle12-four-agent-control/README.md)

2026-11-17 Kilo 文件样本冷开同一原 ID，正文及免费 Ultra / None 保持，手动一次续问准确回答。MiniMax 实际早停的原 MiMo 对话冷开后保持原目录、配置及原状态，未自动重发，手动续答准确。两次无新建。[最新正式回执](evidence/2026-11-17-cycle12-four-agent-control/README.md)

2026-11-17 OpenCode 与 Goose 重开各自已停止的同一原 ID，目录、原正文、配置及未发草稿和附件保持。两家各一次手动续问，均准确返回原上下文标记，记录无新建和无自动重发。[本批原件](evidence/2026-11-17-cycle12-stop-delivery-approval/README.md#opencode-与-goose-同家双任务)

2026-11-17 正式版更新后，MiniMax 继续同一小米 MiMo 测试对话，Mistral 停止后继续同一 Medium 3.5 / High 测试对话。两次均从侧栏冷开、核原正文和设置，各手动一次上下文续问并准确返回原标记，零新建。旧 M2.7 用户确认无额度。[原 ID 和回执](evidence/2026-11-17-cycle12-models-and-sigit/README.md)

2026-11-17 修复同页及跨页的同标识不同目录。收到冲突时不会把原勾选带到另一文件夹，预览与加入前还会核对原目录。目录相同仅更新标题仍可正常选择，已知原 ID 仍可指定原目录读取。Rust 和前端受控回归已验，冲突条件未在真实外部名单注入。Dirac 与 Grok 原对象续答及 Kilo 原正文冷开正式分项通过。Cline 仍需官方在去重前提供原目录与冲突。[本批证据](evidence/2026-11-17-cycle12-history-and-stop/README.md)

2026-11-16：Pi 从正常入口带入并重开原对话，当前 OpenRouter 凭据可访问原生成记录。从旧 Farfold 备份恢复 Nemotron 3 Ultra 免费版和 Medium 后，单次续答准确命中原上下文，重启后原设置和新回复保持，冷开零发送。MiniMax 已按原目录和标识带入并重开，读回原文，并预览当前报告的 M2.7。原失败为余额不足，旧记录没有账号或计费来源，用户也不确定曾否登录，原账号待核，零保存、零发送。[本轮正式实测](evidence/2026-11-16-cycle12-original-config/results.json)

2026-11-16：Devin 与 Goose 各一条自建原对话均命中原目录官方列表，正常入口冷开同一原标识，读回原文与所选设置，并准确续答原上下文。未产生重复对话，范围限本次样本，分页与其他历史待验。Qoder 同一小米样本按原测试目录从官方列表查到，打开已有对话并用原上下文准确续答。分页和首次带入其他外部历史待验。[Devin、Goose](evidence/2026-11-15-cycle12-pre-send/history-continuations-2026-11-16.json) · [Qoder](evidence/2026-11-15-cycle12-pre-send/qoder-history-cline-smoke-2026-11-16.json)

2026-11-15 继续验收：Autohand、Grok Build 从正式侧栏打开同一原对话并准确续答，按原目录查询均定位同一原对象，分页仍待。OpenCode 的新小米来源同一原对话冷开读回原正文，未补发。Qoder 与 Devin 已从正式入口取得新会话，原模型当前未提供，旧历史仍须分别核。fast-agent 原对话正式冷开及续答保持。Nova 已退出当前首发目录，旧历史保留。[先前正式结果](evidence/2026-11-15-cycle12-continuation/README.md) · [本轮正式回执](evidence/2026-11-15-cycle12-pre-send/README.md)

2026-11-15 第12周期：新版正常带入入口逐个点选 28 家，无索引的退役登记退出列表，已有索引历史和自定义、本机发现保持。临时预览释放失败不会重复自动尝试。Devin 自有原对象仍读取失败，Cline 连接检查提前结束；Dirac 新自测已冷开正文。续验 Copilot 与 Pi 原目录均找到并读取自建对话正文，原配置未确认，未续发。用户扩大原会话样本授权后，MiniMax 已找到现存目录原正文，原配置未核而保留只读；Qoder 与 siGit 的默认列表均为空。[第 12 周期续验](evidence/2026-11-15-cycle12-followup/README.md) · [第 12 周期](evidence/2026-11-15-cycle12-macos/README.md)

2026-11-15 第11周期：新版明确呈现 Kimchi 原目录连接超时，未发列表或正文请求。Cursor 自建旧对话已从正常入口冷开并同原对象续答；首次默认列表条目归属仍未确认。逐家权限、分页和其他历史样本仍待。[第 11 周期](evidence/2026-11-15-cycle11-macos/README.md)

2026-11-15：按标识读取遇到当前请求的明确认证要求时可进入原 Agent、原目录的准备流程。未知和迟到结果不触发；正反受控回归通过，已装正式版并核表单。MiniMax 正式列表找到旧自测标题，原目录缺失；五家正文及原对话续答仍待各自条件。[第 10 周期](evidence/2026-11-15-cycle10-macos/README.md)

2026-11-13：新增共用按已知标识读取：仅当前官方连接声明可读取时显示，明确原目录+标识，完整真实预览后才允许加入。9f正式Goose一次读取旧正文/工具，明确加入后12→13、正常打开保持；旧模型及思考设置未知时只读暂停发送，零新增用户发送、未改模型配置。CodeBuddy约120秒、Devin快速读取失败，未加入空记录、未重试，不能把握手或空列表当正文成功。逐家分页、其他预览及实际继续仍开放。 [本批实现、正式结果及限制](evidence/2026-11-13-cycle67-closure/README.md)；[迁移前进度与原证据](evidence/2026-11-13-cycle67-closure/previous-progress.json)。

2026-12-09 受控冷开同一原对话，旧结果未知且还保留两条等待发送的消息时，统一设置入口拒绝改模型及推理，原选项和待发顺序保持。已知结果、同样暂停待发的对照仍可改选，只有历史提醒且无待发也沿原规则处理。两组均未发送消息。本候选尚待正式应用复验。[配置回归](../src/runtime/sessions.config-surfaces.test.ts) · [产品配置保护要求](../PRODUCT.md)

12 月 9 日历史查找只读取当前 Agent 的已存对话标识和工作目录。隔离 SQLite 中同一家和其他 Agent 的旧设置无法解码时，正常和未加入的原历史仍能返回，已加入身份准确，原坏值保留，直接读坏行继续拒绝。重复目录按原规则判定。待正式应用及真实 Agent 复验。 [历史查找回归](../src-tauri/src/acp_client/session_discovery.rs)

12 月 9 日 Pi 和 GitHub Copilot 的旧对话打开前只查同一 Agent、同一对话标识在其他文件夹的原设置。受控 SQLite 与生产守卫均验证，无关坏值不再拦住本次，已知原对话属于另一位置仍拒绝，相关坏值仍拒绝，原数据保留。正式原账号复验待补。 [原历史范围](../src-tauri/src/meta_store/history_association.rs)

<!-- /task-current -->

<!-- task-current: ARCH-31 -->

### ARCH-31

2026-11-19 官方 Qoder 1.1.92 发布代码的默认列表仍从历史第一条记录取原目录，已核自建样本首条缺字段。保留本机 1.1.89 的正式复验结论，等待能准确报告原目录的发行。 [发布代码复核](evidence/2026-11-19-cycle12-official-route-recheck/README.md)

2026-11-18 Claude 停止后的自有 A 再从正常搜索命中原 ID。冷开恢复原指令和历史步骤，原设置下只续答一次，正确复述原标记及命令，原任务未重跑。[正式实测](evidence/2026-11-18-cycle12-claude-pair-stop/README.md#被停止的-a-冷开续答)

2026-11-18 Claude 从正式 Farfold 自有历史索引按标题查找，正常退出后重开同一原 ID，读回原问答，按原小米配置准确续答。厂商独立历史默认发现和分页仍待。[正式冷开续答](evidence/2026-11-18-cycle12-claude-mimo/README.md#正常退出后查找重开与续答)

2026-11-16：Devin 与 Goose 分别按自建样本的准确原目录完成正常带入入口查找，显示同一原对象已加入，未再次加入。正常冷开与依赖原上下文的续答均有正式记录。分页和其他样本仍待验。[原目录和原标识回执](evidence/2026-11-15-cycle12-pre-send/history-continuations-2026-11-16.json)

2026-11-15 第12周期：带入入口范围按目录统一，已存退役历史仍可用，正常新建资格保持。Devin 同原对象的当前厂商存储明确返回找不到，新版能开新对话。Cline 未到列表。Dirac 同原ID从正常入口冷开正文及选项通过，原对象续答仍未验。Autohand 与 Grok Build 原会话冷开及续答已有正式正例，原目录官方列表定位同一原对象，分页仍待。[第 12 周期](evidence/2026-11-15-cycle12-macos/README.md) · [本轮正式回执](evidence/2026-11-15-cycle12-pre-send/README.md)

2026-11-15 第11周期：四家列表有实际返回，Gemini 现安装未提供列表。真实连接超时在新版按同动作复验；远端列表普通错误不能套用本机连接或认证结果。Cursor 自建对话同原标识冷开并续答，范围限该版本、原配置和样本。[第 11 周期](evidence/2026-11-15-cycle11-macos/README.md)

2026-11-15：五家正式查找均收到列表结果。MiniMax 显示原自测标题，其余范围为空；新版 MiniMax 列表和按标识表单通过烟测。同批按标识读取的认证交接已修，真实认证拒绝接回准备的复验仍待原样本。分页、正文、实际续答各按原条件保留。[第 10 周期](evidence/2026-11-15-cycle10-macos/README.md)

2026-11-15：OpenCode 正常搜索命中已有原对话，核原 ID 和保存配置，实际续答正确引用该对话原内容。来源限 Farfold 已有对象。[正式原件](evidence/2026-11-15-cycle7-acceptance/README.md)

2026-11-13：本批官方发现返回可读取能力，与是否有列表独立；共用已知标识入口复用原完整回放、身份/配置保护及明确加入，不伪造发现条目或另建历史账本。9f正式Goose原目录+标识读取、预览、加入及再次打开有正例；原配置未知保持只读。CodeBuddy/Devin具体失败保留。生命周期旧回执、释放与卸载迟到读取独审已修，受控与正式分列；原分页、全范围及继续发送未扩大通过。 [本批实现、正式结果及限制](evidence/2026-11-13-cycle67-closure/README.md)；[迁移前进度与原证据](evidence/2026-11-13-cycle67-closure/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: P38 -->

### P38

2026-12-13 [正式双对话与单侧停止](evidence/2026-12-12-draft-switch/README.md#ds-24-正式双对话与单侧停止)的第二次观察中，后台 B 的新文字使该对话出现「新回复」，打开后清除。未测此样本重启或系统提醒。

2026-11-15 新正式版 OpenCode / Xiaomi MiMo v2.6 Flash 单张后台 PNG 正式分项通过。唯一请求到首条助手文字的协议序号连续。工具图片 13:53:28.994 到达，13:53:28.998 首次观察到目标未读，首条助手文字在约 11.57 秒后。全局未读 1→2，正常退出冷开保持 2，打开并载入原对话后只清目标，界面实际打开原图。范围为此 PNG 路径，其他媒体和 Agent 仍按各自证据。[新版正式原件](evidence/2026-11-15-cycle7-final-validation/README.md)

2026-11-15 正式 OpenCode 的后台合成 PNG 在首次观察到该对话未读时已有原生媒体记录，当时持久化的可读助手文字为 0。后续有独立文字。全局 1→2，正常退出冷开仍 2，打开目标并载入后回 1，可展开该次图片。复核原协议日志只记录更新方法，原 Agent 的可查记录也没有该轮实时事件类型。下一次独立取证需在同一时间轴区分媒体与文字更新，再核对未读出现时点。纯媒体严格触发仍待证。[本轮原件](evidence/2026-11-15-cycle7-goose-retest/README.md)

2026-11-15 核现有正式样本。975f 的后台文字＋PNG、冷开保持及打开清除已有组合正例。独立由纯媒体触发未读取证仍待。[混合媒体正式原件](evidence/2026-11-13-cycle7-final/README.md)

2026-11-13：既有正式Goose文本后台只标正确对话、打开清除及冷开保持分项继续有效。本次生产事件与历史路径8项、异步切页媒体2例，以及真实WebKit/Chrome各16项通过，覆盖PNG/WAV正确归属、可读打开清除、历史静默、重复终态仅提交一次完成提醒；未复现新产品缺陷。图片实际解码，音频只核控件和不自动播放。仍缺真实Agent后台媒体样本与相应正式冷恢复；受控通知提交不代表系统送达、点击或响铃。[本批分层记录](evidence/2026-11-13-cycle7/interaction-followup.json)；[迁移前进度及原证据链接](evidence/2026-11-13-cycle7/interaction-previous-progress.json)。

<!-- /task-current -->

<!-- task-current: P43 -->

### P43

2026-11-19 正式版切换不再使用的等待中草稿时，撤回尚未获准启动的旧准备。Grok 从同一历史再开、切换两个新目录，原历史初始化退出后只启动最终目录，正文、原模型与发送状态保持，零自动发送。原历史本次超时原因仍未知。[正式复验](evidence/2026-11-19-cycle12-grok-approval-isolation/README.md#旧准备撤回的正式复验)

2026-11-19 正式版修复从草稿进入 Agent 准备后放弃却回到探索页的问题。OpenCode 实际取消官方终端后直接回同一草稿，原文字、目录、选择和可用发送按钮保持；目录管理仍回原列表。零模型请求。[正式回执](evidence/2026-11-19-cycle12-draft-auth-return/README.md)

2026-11-17 正式版 MiniMax 未发文件任务在确认切换 MiMo 后因保留配置通知而无法发送。源码只在同一个从未发送的草稿严格确认配置后，允许识别为配置通知的原始条目不阻塞首条。未知工作、旧历史、待发内容及其他归属权限保护保留。正式新版本冷开保留草稿与同一目录，再从 M2.7 切回 MiMo，有两条原始配置通知且发送可用。一次明确手动发送，成功另存及打开成品。[正式复验](evidence/2026-11-17-cycle12-file-validation/README.md)

以前的准备归属、首发并发、旧回调与正式首发前开关本地网页分项保留。Goose 正式新对话手选原服务模型、确认和明确首发通过。其余布局、焦点及首发组合待验。[Goose 首发实测](evidence/2026-11-07-stage1-formal-acceptance/fresh-model-first-send.json)

12 月 9 日源码候选修复了新建对话模型搜索把输入法确认键和方向键当作模型选择操作的问题。Chrome 158 的受控组合输入与 229 按键复验中，完成中文查询和输入法下方向键均保持原草稿模型与当前搜索项，随后主动按普通回车才选择一次。覆盖生产选择界面与受控草稿回调，未派发模型请求，未实测物理输入法或 WebKit。

<!-- /task-current -->

<!-- task-current: P44 -->

### P44

2026-12-13 `89a5d69b7` 的[正式思考深度焦点与主线](evidence/2026-12-12-draft-switch/README.md#ds-30-正式思考深度焦点与主线)已核。两条原对话下移后均有焦点框，未改选，Esc 回入口。仅本次浅色窗口。

2026-12-13 本地 `04f139755` 的[同一张卡上的多种授权范围](evidence/2026-12-12-draft-switch/README.md#ds-28-同一张卡上的多种授权范围)已核三类动作、原序与逆序对照及唯一动作。[思考深度的键盘焦点](evidence/2026-12-12-draft-switch/README.md#ds-29-思考深度的键盘焦点)在移动时保持原勾选。修复效果限受控前端。

2026-12-13 [屏外审批与快捷键](evidence/2026-12-12-draft-switch/README.md#ds-22-屏外审批与快捷键)已在离线 Chrome 验证。窗口失焦、卡片间往返都不会重新启用旧按键。

[编辑位置及双卡快捷键](evidence/2026-12-12-draft-switch/README.md)已做界面回归，卡片不可操作、失效或组合键跨对话时不改投邻卡。双流错序审批和精确停止有受控分项，真实组合另验。2026-11-19 正式 `42ffe103e` 在 OpenCode 的真实认证取消并放弃后，焦点回原草稿「模型与来源」，一次 Tab 到「更多设置」。Goose 的搜索筛选及原管理按钮焦点另有正式对照，其他入口、缩放和焦点组合仍按原项。[正式回执](evidence/2026-11-19-cycle12-draft-auth-return/README.md)

12 月 9 日源码候选修复了新建对话模型列表显示已选模型、回车却应用屏幕外第一项的问题。在 Chrome 158 用 120 项清单复验，直接打开和清空搜索都从可见的原模型 095 开始；向下选择 096，搜索 117 只选择匹配项，无结果时回车不改草稿。覆盖生产选择界面和受控草稿回调，未派发模型请求。

2026-11-15 正式版在150%实测导出弹窗 Shift+Tab 到保存、Tab 回关闭、Escape 回原对话操作。后续同一正式版精确 900×620 的内容栏与搜索焦点见 P46。未覆盖控件仍按原条件。[导出原件](evidence/2026-11-15-cycle7-acceptance/README.md)

2026-11-13：正式ee4c发现“数据与隐私”中键盘展开清除范围、取消后均丢焦点到文档；未执行清除。现已补明确动作后的焦点交接：展开到未勾选范围确认、取消回入口，若新增工作禁用入口则回同弹窗关闭。真实WebKit红例两项转绿，WebKit/Chrome各9项、独立WebKit9项、永久回归及关联26项通过；修复已随29ed实装，同一键盘动作正式复验：展开后聚焦未勾选范围、取消回原入口、Escape回外层“查看说明”。没有勾选或执行清除。原导出双向回绕、工作树/全局查找回焦点保持，本次正式快捷键弹窗双向回绕与Escape回入口另通过。其他嵌套/忙态及窄屏路径保持未齐。[本批分层记录](evidence/2026-11-13-cycle7/interaction-followup.json)；[原进度](evidence/2026-11-13-cycle7/interaction-previous-progress.json)。

12 月 9 日在 macOS 27 的系统 WebKit 复核新对话的 Agent 与模型搜索。AppKit 提交中文后，补发键码 229 的退出键曾触发浏览器的取消事件，选框随即关闭。当前源码候选在两处均保留搜索和原有选择，随后普通退出键可关闭。文字由非前台 WebKit 的系统文本输入接口送入，尾键由测试程序派发；未操作物理输入法、正式应用或真实 Agent。

2026-11-13本批：5cc正式新增常用指令新建/编辑/放弃/删除取消焦点正例；历史读取 busy 原生禁用按钮导致焦点丢失已在正式CodeBuddy重现，9f修复后正式Devin失败、Goose成功均保持读取按钮。双浏览器各10项覆盖忙态重复触发仅一次、主动移开和关闭迟到不抢焦点；正式长等待修复后的组合未重演。 [本批实现、正式结果及限制](evidence/2026-11-13-cycle67-closure/README.md)。

<!-- /task-current -->

<!-- task-current: P46 -->

### P46

2026-12-15 Windows 11 安装版 `a9afd27f4` 在 1200×674 工作区的[普通窗口](evidence/2026-12-14-windows-desktop/README.md#初始窗口)首启和冷开均看不到设置，最大化可见。`f40822e7d` 已改为 Windows 创建主窗时按工作区收缩并居中，启动配置测试通过，同机重新安装首启和冷开均可直接操作设置，目录选择器取消后原位置不变。`9c3b3a34a` [同机重开](evidence/2026-12-14-windows-desktop/README.md#同机复验)仍可用。其他缩放另验。

2026-12-13 本地 `1130b0112` 已核。[待发和审批同时出现](evidence/2026-12-12-draft-recovery/README.md#qd-19-待发和审批同时出现)已核小窗正文可滚动阅读，[命令和文件候选定位](evidence/2026-12-12-draft-recovery/README.md#qd-20-命令和文件候选定位)已核新建页顶栏。仅受控前端。

2026-12-13 `9f3993159` 已核[展开待发时停止回复](evidence/2026-12-12-draft-recovery/README.md#qd-18-展开待发时停止回复)。最小窗口双展开可直接点停，另在两个短窗可完整命中停止和用量。仅离线前端，正式应用与系统缩放另验。

2026-11-15 原正式版拖宽 510→570 后切换对话，重新打开退回 510。已补共用栏宽保存，指针松开或键盘调整后保存，取消不写入，保存失败恢复上次确认并提示。新正式版在 1920×994、150% 拖到 570，切换对话和正常退出冷开后分别核为 570。受控保存失败和重试通过，正式未注入存储拒写，快速连续调整后立即退出单列未测。最小窗口焦点和主题见下方各原件。[本批正式与受控原件](evidence/2026-11-15-cycle7-final-validation/README.md)

2026-11-15 同日上一正式版实测精确 900×620，应用缩放 150%。内容栏用 Escape 或点击收起均回原入口，Cmd+K 搜索后按 Escape 回打开前的按钮。旧正式同尺寸的长草稿和两附件证据保持。新正式版在宽窗切到深色、跟随当前系统浅色并恢复纸白。生产主题钩子另经 WebKit 和 Chromium 的系统外观模拟验证动态跟随；Mac 全局外观未调整，未覆盖尺寸组合仍按原条件。[最小窗](evidence/2026-11-15-cycle7-p47-p46/README.md) · [新版主题](evidence/2026-11-15-cycle7-final-validation/README.md) · [动态跟随受控回执](evidence/2026-11-15-cycle7-p47-hearing/README.md#系统主题变化补验)

2026-11-13：正式ee4c在1280×820切深色并实际显示，正常保存退出、进程结束后重开仍选深色；跟随系统当时呈浅色，随后恢复原纸白。原900×620长草稿与两附件所选路径保持。新增角部拖动未改变尺寸，不能算最小尺寸复验；系统主题切换、系统显示缩放、其余支持尺寸与正式主题保存失败仍开放。主题保存失败焦点修复的受控结果与已实装边界见P45。[本批分层记录](evidence/2026-11-13-cycle7/interaction-followup.json)；[原进度](evidence/2026-11-13-cycle7/interaction-previous-progress.json)。

2026-11-13后续：本批所选系统缩放的正式结果见P45；纸白和提醒偏好保持，未新增系统主题切换或主题保存失败实测。 [本批证据](evidence/2026-11-13-cycle67-closure/summary.json)。

<!-- /task-current -->

<!-- task-current: P12 -->

### P12

12 月 9 日源码候选修正「查找当前对话」的键盘操作。Chrome 158 打开普通对话页的 1,000 条合成消息，Tab 聚焦「上一处」后按 Enter 从首条回到末条，再在「下一处」按 Enter 回到首条；两处命中均进入正文视口。「取消」可用 Enter 关闭，焦点回到查找入口。输入框的 Enter 与 Shift+Enter 以及按钮的空格和 Escape 已复测。本批为浏览器和受控数据验证。

2026-11-13：24e92正式Goose冷读原自有历史，所选中文短语1/1准确定位；WorldWideWeb两处可用Enter切换并展开对应工具内容，Escape恢复临时展开及入口焦点。零新发送；前序真实流式、70处回绕及中文emoji分项保留。仅本样本已加载正文，完整语料、更多对象和压力仍开放。 [本轮证据](evidence/2026-11-13-cycle7/README.md)；[此前进度与原链接](evidence/2026-11-13-cycle7/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: P31 -->

### P31

2026-12-13 [正式附件切回与长稿基线](evidence/2026-12-12-draft-recovery/README.md#qd-43-正式附件切回与长稿基线)记录侧栏返回两条原对话，输入仍落在原行，编辑行均移出视野。仅为正式修复前基线。

切换读位见 [H09](#h09) 与 [#184 最终装机](evidence/2026-12-12-conversation-reading-position/README.md#最终装机与接续)。普通历史与上方工具折叠已有正式分项。[本轮长思考切换](evidence/2026-12-12-conversation-reading-position/README.md#长思考内容切换)含交付接续入口。[切回直接编辑](evidence/2026-12-12-draft-switch/README.md)补测双稿和编辑位置。正式后台续答前后原光标 10 次采样保持，其中 3 次完整落在正文更新区间，流中选区未联合验证。

2026-11-17 精确标题按优先级排在较新模糊结果之前，同级仍按更新时间比较。新安装版搜索「连接测试 · Dirac」默认选中并按 Enter 打开原对话。查询字段、模糊匹配和原选择保护有回归，完整组合筛选原条件继续。[本批证据](evidence/2026-11-17-cycle12-history-and-stop/README.md)

P31/P32 全局搜索允许滚动浏览当前结果，其他对话进展不会把列表拉回原选项。第 24 轮源码用 Chrome 158 验证，180 条对话信息结果在后台审批事件后从 980 像素跳回 130，80 条已加载正文结果从 920 跳回 190。候选分别保持 980 和 920，改变查询和键盘选择仍能显示对应选项。仅使用自有合成结果，未派发模型。

2026-11-13：正式24e92收藏0→1→0、收藏页未发内容筛选与清除、返回原对话通过并还原。前序正式标题/Agent/未分组组合、改名、移动、归档及恢复已验，不再笼统标成整理写入待验。其他组合及失败路径仍开放；未发内容保护保持。前序直接依据：[第九批](evidence/2026-11-10-stage2-ninth-batch/README.md)、[第十一批](evidence/2026-11-10-stage2-eleventh-batch/README.md)。 [本轮证据](evidence/2026-11-13-cycle7/README.md)；[此前进度与原链接](evidence/2026-11-13-cycle7/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: P32 -->

### P32

2026-11-13：正式24e92已加载正文明确2已加载/8未加载/0未确认；所选中文短语1结果，Enter回到同一原消息并可见高亮。此前所选未加载官方历史、附件文字及多来源定位分项保留；本轮没有读取这8条未加载历史。Goose本条工具PNG冷读可保留，不能据此改判此前其他文本回放丢附件样本。完整历史、全部来源及正式压力仍开放。 [本轮证据](evidence/2026-11-13-cycle7/README.md)；[此前进度与原链接](evidence/2026-11-13-cycle7/previous-progress.json)。

P31/P32 全局搜索对话时，输入法尾部的 Escape 现在保留当前搜索窗口和输入。macOS 非前台 WebKit 在对话信息、已加载正文两个范围中接收系统标记与提交的中文，再受控派发 229。旧版均触发浏览器真实取消并关闭，候选保留原文字，下一次普通 Escape 可正常关闭。该样本未覆盖物理输入法按键或正式应用。

e32正式零发送读取同一Mistral自有历史：2段文字、1段命中、0处未检索；命中片段与标记可见，正常关闭读取并退出。页面明确来源未确认，不据正文声称服务已恢复。只读媒体接线和带入工具显示已修；搜索仍只查用户/助手文字，已加入样本不用于冒认正式带入图片预览。[实现与正式边界](evidence/2026-11-13-cycle7/preview-media-summary.json)。

<!-- /task-current -->

<!-- task-current: P35 -->

### P35

12 月 9 日源码候选修复了「复制对话文字」改写已显示代码的问题。Chrome 158 从普通对话菜单复制一段多行字符串，原代码的行尾空格、制表符、仅含空白的行与连续空行均按可见内容保留。受控检查另核按原空白显示的输出、隐藏内容和操作控件。复制由测试剪贴板接收，未读取系统剪贴板或发送 Agent 请求。

2026-11-15 正式 OpenCode 原对话导出经选择器实际保存 Markdown，独立核 2,531 字节及原测试标记和正文。所选 ZIP、格式及其余分支沿各自原证据。[本批原件](evidence/2026-11-15-cycle7-acceptance/README.md)

2026-11-13：24e92修复窗口关闭或切快照后迟到选择器/附件核查继续派发保存；真实React/WebKit红绿、独审及完整工程通过。正式Goose原生选择器取消后明确另存4,687字节Markdown；ZIP96,736字节，仅含明确选择的90,330字节PNG，与原调用截图逐字一致且CRC/清单核合。另两项分别未选择及来源不支持，默认排除工具详情/思考/未发内容。选中项跨详情开关保持；不冒充可恢复Agent会话。旧1GiB在途取消、写满失败、变更拒绝分项保留，其他历史字节、格式、平台及完整原条件仍开放。 [本轮证据](evidence/2026-11-13-cycle7/README.md)；[此前进度与原链接](evidence/2026-11-13-cycle7/previous-progress.json)。

16ee正式零发送冷开Mistral历史后，默认不包含工具详情，明确选中唯一图片导出ZIP106,080字节；103,113字节图片与同一次原工具截图逐字一致，CRC及清单核合，1打包/0省略。图片以通用二进制成员保存，清单保留声明image/png；不冒称完整可恢复会话或归档格式认证。[导出及保留证据](evidence/2026-11-13-cycle7/mistral-media-summary.json)。

<!-- /task-current -->

<!-- task-current: P47 -->

### P47

2026-12-15 Windows 11 安装版 `a9afd27f4` 从开始菜单启动后[读取许可失败](evidence/2026-12-14-windows-desktop/README.md#客户端测试提醒)，同会话独立查询返回 `0x80070490`。该次进程已提权。`9c3b3a34a` 从[测试终端和 Windows 搜索启动](evidence/2026-12-14-windows-desktop/README.md#同机复验)后均读取失败，通知中心无对应条目。未送达，点击受阻。

同包[普通账户首次安装及快捷方式冷开](evidence/2026-12-14-windows-desktop/README.md#普通账户首次安装)均确认进程未提权，两次测试仍读取失败。该用户快捷方式目标与应用标识正确，`Get-StartApps` 未列出 Farfold，独立读取仍返回 `0x80070490`。仅在原桌面加载该用户配置。`d3dbd865c` [同机复验](evidence/2026-12-14-windows-desktop/README.md#工作位置文案同机复验)重新安装自动启动后，静音测试仍读取失败，未送达。待普通用户完整登录桌面核开始菜单索引、应用注册及许可，再验送达、声音、去重和点击定位。

2026-12-14 基线 `de66f88ee` 的 Windows [测试提醒](../src-tauri/src/desktop_notifications/test_notification.rs)将系统读取错误合并提示，提交后的失败回调只记入诊断。共用[提醒设置](../src/runtime/desktop_notifications.ts)读成功后再刷新失败，受控用例中仍可调用保存。本批已区分启动、读取、准备、明确失败和结果未知，刷新失败后需重读成功才可写入。测试提醒只接收该次失败，未进入系统提交的超时测试不能迟发。Mac 上[前端测试](../src/runtime/notification_test.test.ts)、[偏好回归](../src/runtime/desktop_notifications.test.ts)与 51 项通知后端测试通过，含受控回调。

`b0dc3d23c` 的[普通提醒](../src/runtime/desktop_notifications.ts)在同一连接连续 256 次明确读取失败后，第 257 次新请求未调用提交。本轮仅对 Windows 派发前的启动、读取设置、找不到项目和准备失败四类明确回执释放名额。未确认的提交仍可按原标识撤回，不自动重发。[受控回归](../src/runtime/desktop_notifications.test.ts)覆盖恢复、撤回与失败先后顺序及迟到回执，[事件通道测试](../src/runtime/desktop_notifications.channel.test.ts)覆盖请求过期和新请求。新提醒提交后，旧请求撤回的迟到结果不会覆盖最近的提示。Mac 上通知与用词相关的 231 项通过，系统调用使用模拟回执。未验证新代码在安装版上的实际送达。

`bfbef7cfe` 的[安装版通知测试](https://github.com/KPGH-FJ/farfold/actions/runs/49216079423)在托管 Windows Server 20348 由开始菜单快捷方式启动。设置页单击测试后提示找不到项目，同一会话独立读取系统通知设置返回 `0x80070490`，未送达。该次前端任务另有工程脚本测试失败。新包 `e9b599ee6` [复测及同会话对照](evidence/2026-12-14-windows-desktop/README.md#测试提醒)仍未送达，已核到开始菜单标识。该轮未定位此前用户现场失败原因，未核 Windows 客户端送达、声音和点击定位。

2026-11-15 新正式 0.1.7 / OpenCode MiMo v2.6 Flash。网页审批、颜色提问、在途骤断三类各实际显示一次并播放声音，用户逐项确认听到了，点开均回对应位置。提问和中断有本次同 ID 系统点击回执；审批用本次用户定位及此前对应正式回执。中断新自建对话显示「连接中断，结果未知」。临时开启的提醒和声音已复原，独立持久化核三项全关。[本次正式实听原件](evidence/2026-11-15-cycle7-p47-hearing/README.md)

2026-11-15 同日上一正式版，选定的自建 OpenCode MiMo v2.6 Flash 请求在运行中骤断，连接未返回结束结果，横幅只显示一次且正确点击定位，声音关闭。较早的正常结束试验在断开前已收到「已停止」回执，用户未看到横幅。先前的无模型测试提醒另有实听正例。[两种结束结果](evidence/2026-11-15-cycle7-p47-p46/README.md) · [测试提醒实听](evidence/2026-11-15-cycle7-acceptance/README.md#提醒显示与余项)

2026-11-13正式ee4c：同一Goose/OpenRouter/Nemotron 3 Ultra免费模型/off/auto，用当前工具报告确认的新网页工具名只发一次请求，出现真实网页读取许可；应用在后台时，用户明确确认“看到了 Farfold 的待确认通知”。这证明一次需要回应通知实际显示；未验证声音、点击定位、去重及其他提问/中断类型。原件核实只有1次新工具名调用，同一调用返回等待确认超时错误；原39条消息编号、角色及正文核同，不把迟到的取消操作算成功。临时偏好已恢复全关，3条待发文件意见保留，公开页关闭后正常退出。[本次分层结果](evidence/2026-11-13-cycle7/history-supplement-summary.json)。

原e32一次请求因历史旧工具名被Goose连续拒绝4次，未进入网页许可；本次21项报告有4个新网页工具名，但不能倒填旧失败时的名单。此前系统菜单栏自动化长时间挂起也保留为工具阻断，均不直接归为Farfold通知失败。[前序记录](evidence/2026-11-13-cycle7/README.md)。

2026-11-13本批：29ed正式OpenCode / Xiaomi MiMo V2.6 Flash一次公开页请求的待确认通知，用户确认“没有声音，点击后回到了opencode对话，通知出现了一次”；获准后原请求正常结束。系统同一通知一次提交/显示/点击且hasSound=true，因displayShared静音。临时偏好全关恢复，页面关闭撤权；5cc零发送冷开保留此次标记/答复。此条显示、点击和单次出现通过，实际响铃及其他提问/中断类型仍未齐。 [本批实现、正式结果及限制](evidence/2026-11-13-cycle67-closure/README.md)。

2026-11-13后续：9f后续同一MiMo/Build单次question产生真实颜色表单，用户确认通知一次且点击回颜色卡；选择蓝色并提交一次，回答“你选择的颜色是：蓝色。”后正常结束。系统同通知一次显示/点击核合，声音主动关闭，偏好全关恢复。提问正例现已补齐；中断需真实活动请求意外失败条件，当前无安全确定生产者，不拿主动停止/旧失败冒认。 [本批证据](evidence/2026-11-13-cycle67-closure/summary.json)。

<!-- /task-current -->

<!-- task-current: P23 -->

### P23

2026-11-13：原公开页加载、地址/文字快照、标签切换与关闭分项保持。正式ab540的Goose经单次许可取得W3C页的标题、地址、可见文字、位置及截图，原调用与返回已核合；取消读取不返回页面内容。仅本样本，其他来源、失败及保护原条件仍开放。 [本批正式摘要](evidence/2026-11-12-cycle6/formal-summary.json)；[此前进度与原链接](evidence/2026-11-12-cycle6/previous-browser-progress.json)。

<!-- /task-current -->

<!-- task-current: P25 -->

### P25

2026-11-20 正式 87ac54ec2。独立同配置短测确认原 Mistral Medium 3.5 / High 服务实答。原自有对话从同一 W3C 页主动撤回，只发一条。核对 Vibe 网页工具后点「Allow once」，Farfold 弹出新许可。点一次取消，同一工具只收到「用户取消了本次网页读取」，零新网页正文与图片。原轮正常结束，页面仍未允许读取。 [原许可及取消回执](evidence/2026-11-20-cycle12-mistral-regrant-cancel/README.md#原对话撤回后重新询问与取消)

2026-11-20 正式 87ac54ec2。原成功记录确认 `search_tool_functions` 查找与 `run_typescript` 调用是 Vibe 2.25.8 已发现网页工具的使用方式。08:58 同一原对话、原服务及保存的 Medium 3.5 / High，只发一条允许查找和一次调用的请求。厂商首次模型调用返回 503，零工具及许可，页面保持未允许读取。09:01 从正常入口只关闭该自有连接，原消息及未知提示保留。当时尚未验到撤回后的新许可。 [原失败回执](evidence/2026-11-20-cycle12-mistral-programmatic-page/README.md)

2026-11-20 07:00 同一自有对话停止共享后保持未允许读取。该请求禁止其他工具，只收到预设文字；本次无 503，零网页调用及许可。Vibe 发现相同四项网页工具，模型首轮列表未直接列出 `read_page_snapshot`，后续复核确认它由函数查找及调用入口提供。 [当次回执](evidence/2026-11-20-cycle12-mistral-revoke-recheck/README.md)

2026-11-19 正式 Mistral Vibe 在原自有对话允许读取公开页，单次工具确实读回标题。停止共享后恢复未允许。随后一次请求在调用工具前遇厂商 503，未复现重新请求许可；单独关闭该自有连接后保留原历史。 [正式回执](evidence/2026-11-19-cycle12-mistral-page-revoke/README.md)

2026-11-18 补录。Mistral Vibe 正式沿原服务发一次公开页请求。Agent 层单次批准启动工具，Farfold 网页许可卡取消。原工具只收到取消文本，无截图、无页面正文，无第二次网页工具请求。记住后撤回及待审批断线继续核。 [证据对齐](evidence/2026-11-18-cycle12-goal-reconciliation/README.md)

2026-11-13：正式ab540沿已有Goose选择验证：连接工具不授予读取；一次截图许可结束后回到未允许读取；主动撤回后新文字读取必须重新确认，取消返回原调用错误且无页面内容。标签切换/关闭不恢复旧许可，正常退出移除临时工具、待处理0。此前超时保留；受控传输17项与正式结果分列，其他场景及Agent仍开放。 [本批正式摘要](evidence/2026-11-12-cycle6/formal-summary.json)；[此前进度与原链接](evidence/2026-11-12-cycle6/previous-browser-progress.json)。 a5a5正式OpenCode另验连接不自动授权、明确许可后状态改变及退出后新空对话不继承；零模型/网页工具调用，不是同一历史恢复。[OpenCode分层摘要](evidence/2026-11-12-cycle6/opencode-summary.json)。

本轮cce3的fast-agent及Mistral各一次真实网页请求均经两层单次批准，结束后页面回到未授权。16ee正式零发送重开Mistral同一历史、重新打开同一公开页后，读取许可入口就绪且仍未授权。未新增其他撤回/取消组合。[新增正式范围](evidence/2026-11-13-cycle7/mistral-media-summary.json) · [fast样本](evidence/2026-11-13-cycle7/fast-page-summary.json)。

<!-- /task-current -->

<!-- task-current: P27 -->

### P27

OpenCode 2.2.7 / 小米MiMo已取得一次正式截图及Farfold重开显示正例；新原生记录/PNG字节哈希未核，图像理解及其他原组合不扩认。最新选择、动作和证据统一见[P28](#p28)。

2026-11-13：同请求截图回传已有正式正例。ab540所选Goose的一次observe_page(screenshot=true)经明确许可，原callId收到文字与image/png；原件90,330字节、509×518，已打开核对W3C当前可见页、来源和元信息一致。首次确认超时未交付，独立第二次成功；未自动重试。此结果不证明模型图像理解，保护输入、其他来源/Agent/平台及未覆盖原组合仍开放。 [本批正式摘要](evidence/2026-11-12-cycle6/formal-summary.json)；[此前进度与原链接](evidence/2026-11-12-cycle6/previous-browser-progress.json)。

本轮cce3另取得fast-agent同调用90,330字节PNG与Mistral103,113字节PNG的正式返回。Mistral初始显示失败已由16ee修复，正式零发送冷开显式展开可见原W3C图片，ZIP图片逐字一致；fast当时冷开工具/图片仍缺失，最新修复见下段。模型理解、保护输入及未覆盖场景保持未验。[Mistral修复复验](evidence/2026-11-13-cycle7/mistral-media-summary.json) · [fast分层结果](evidence/2026-11-13-cycle7/fast-page-summary.json)。

ee4c已将官方导出接回fast冷开工具/图片。原同一历史正式零发送恢复正文→1工具步骤→回答；显式展开可见原W3C截图，原90,330字节PNG及工具/正文/配置核同，旧冷开缺失已解决。其他原条件与旧bash停止失败保持。[正式范围](evidence/2026-11-13-cycle7/history-supplement-summary.json)。

<!-- /task-current -->

<!-- task-current: P28 -->

### P28

2026-11-18 共用签名网页助手的本机工程测试通过。两个真实助手使用相同编号仍各读各自受控页面，并分别确认撤回后拒绝。Pi 0.0.34 转发与扩展终态仍待，未覆盖 Pi 正式网页或审批。[前置测试](evidence/2026-11-18-cycle12-copilot-grok/README.md#pi-网页传输前置复核)

2026-11-17 隔离 Pi 验证确认 SDK 1.5.2 可用内存会话保留原字节，直接 `open` 会写回特定旧格式或空副本。官方 MCP stdio 可以使用直接子进程，只在网页助手上关闭继承环境，合成调用和进程清退通过。已发布 pi-acp 仍待转发，正式会话 SDK 接线、签名助手和页面授权回包待实现与实测。[本轮核验](evidence/2026-11-17-cycle12-history-and-stop/README.md#pi-sdk-零请求核验)

2026-11-17 续核：当前本机目录仍为 `pi-acp 0.0.34`，已选 Pi `0.87.1`。SDK 1.5.2 接法未进入正式版。只读预览需要以有界方式读取选定历史后调用官方解析及内存接口，`SessionManager.open` 对特定旧格式会写回。网页接线须复用原会话进程身份、直接子进程及撤回检查。[本轮路径与限制](evidence/2026-11-17-cycle12-file-validation/README.md#pi-sdk-路径续查)

2026-11-15 接入复核：目录的 `pi-acp` 0.0.34 读取但不向 Pi 传递会话 MCP 设置。厂商 SDK 1.5.2 受控验到独立会话内的 stdio 工具、拒绝、撤回断开及旧版合成历史同 ID 恢复。全运行启动可能补写默认思考档，只读预览应走官方 SessionManager。Farfold 新版接线、实际页面权限和图片回包待实装复验。该批调查的首发范围为当时的 28 家，其后的目录范围为 21 家，现行适用条件见[产品验收](#现行产品验收)。[Pi 核验原件](evidence/2026-11-15-official-alternatives/pi.md)

2026-11-13后续：用户手动更新OpenCode并添加小米服务后，本次实际握手为2.2.7。原对话已确认保存xiaomi/MiMo-V2.6-Flash，单次observe_page(screenshot=true)经一次许可返回正确W3C标题/网址及可见PNG，随后恢复未授权；正常退出Farfold后零发送重开，工具、答复和显式展开图片仍可见。原索引/草稿与新模型保存已独立核合；新版本实际原生存储未定位，MiMo原始记录/PNG字节哈希仍未核，不把旧数据库缺marker判为失败。未验证图像理解及其他原组合。[本次分层证据](evidence/2026-11-13-cycle7/history-supplement-summary.json)。

此前2026-11-13：Goose共用网页接入已有正式单次截图、撤回后重新确认、取消与退出恢复原7工具。OpenCode接入及无模型准备/恢复分项保持；后续沿已有Big Pickle/build的一次真实公开页请求，184秒内无回复/工具/审批，正常停止后原生用户消息存在、助手无正文和工具。后续同SID原日志已查到build/title的免费额度已用尽错误，早于取消；当前额度未重探；本次原ACP错误包缺失，无法判断传递，不擅自换模型。

cce3已正式安装fast-agent/Mistral无秘密多连接接入，避免将可用授权放入官方日志或持久化配置，并支持发现后重建连接。独审、受影响检查及完整工程通过；两家正式空对话均就绪、页面未自动授权并正常退出。fast-agent保留原codexplan选择，随后一次真实observe_page(screenshot=true)经Agent单次批准及Farfold截图许可，返回文字/PNG及正确标题、网址，结束后页面恢复未授权。一次零发送冷开只读回用户正文和最终答复，工具步骤/PNG未呈现；原历史及PNG字节保持，当时官方回放遗漏独立工具结果；后续ee4c通过用户批准的只读出口补齐并正式零发送复验，见下段。Mistral后来获用户明确追加一次公开页请求，已按原medium-3.5/High完成：两次官方工具发现、一次网页观察、正确网址/标题及103,113字节PNG；正常退出后正文、三工具步骤冷读回，同页重开未授权且连接就绪。初次PNG只按JSON/文字呈现；16ee补入通用附件，正式零发送冷开在工具技术详情内展开图片可见W3C页，并导出106,080字节ZIP，其103,113字节图片与原件逐字相同。原8条上下文消息、9条呈现历史及模型/High均保持；16ee当时尚未覆盖带入/搜索预览。追加预算现已用完，不再发送。该批旧 Bash 停止失败保留。第 12 周期已确认 fast-agent 委托前台终端可停止，旧自管工作和工具终态仍按各自证据判断，见 [ARCH-44](#arch-44)。

同包官方fast-agent只读导出已单次成功，精确原对话/工具ID及90,330字节PNG核合，三个原历史文件字节和元数据不变；当时确认存在可用补充出口；ee4c现已接回普通冷开，并正式验证原工具及截图，原正文/工具/PNG/配置保持。该格式转换工具文字且带系统字段，不作为无损原始历史或完整恢复证明。[实际出口验证](evidence/2026-11-13-cycle7/fast-export-summary.json)。

Pi官方未桥接MCP；Codex受NEW-24暂停；OpenCode两次免费服务失败保留，当前小米MiMo网页与重开显示正例见本项开头；fast工具/图片冷回放已正式修复，Mistral正式未加入历史的图片预览及其余恢复/停止仍待验证；e32只读媒体接线和带入工具显示已实装，分层验证见[本批摘要](evidence/2026-11-13-cycle7/preview-media-summary.json)。最新fast正式补充恢复、OpenCode错误核查见[本批记录](evidence/2026-11-13-cycle7/history-supplement-summary.json)。五家调查仅覆盖当批范围。当前仍跟踪支持路径的实际工具使用、正文冷回与权限撤回，按[现行产品验收](#现行产品验收)收证。[本轮分层证据](evidence/2026-11-13-cycle7/README.md)；[共用正式摘要](evidence/2026-11-12-cycle6/formal-summary.json)；[OpenCode此前分层](evidence/2026-11-12-cycle6/opencode-summary.json)；[此前进度](evidence/2026-11-12-cycle6/previous-browser-progress.json)。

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

<!-- task-current: P39 -->

### P39

2026-11-11核。共用清单分项已实装。Codex所选官方技能清单可区分项目与额外目录，范围变化使旧报告过期；Goose正式全部工具17项、developer范围5项，切换范围不自动读取，旧报告保留原范围。扩展配置报告返回7项，官方未给的来源与连接状态保持未知。第十一批回执后焦点丢失已由f92d19505修复并正式复验，保持「重新读取」、Tab双向回绕及Escape归还；e1762610b正式复验仍保持并提供动态结果提示。仍缺其他Agent、清单完整性及其余正式长等待/失败/取消组合；具体结果句读屏见P45，配置采用与连接调用见P41。 [Codex技能范围](evidence/2026-11-03-conversation-controls/control-formal-summary.json) · [清单与范围](evidence/2026-11-10-stage2-tenth-batch/README.md) · [焦点修复](evidence/2026-11-10-stage2-twelfth-batch/README.md) · [当前提示与读屏边界](evidence/2026-11-11-stage2-fifteenth-batch/README.md)。

2026-11-12补正式分项。c68所选Codex自有项目技能在审阅后位置失效，确认被明确拒绝且未发配置修改；恢复原字节后重新查询仍启用，重新审阅后关闭，再查仍启用。699b所选Goose外部变化报告可完整审阅本样本8项保存设置，接纳后明确重开读取18项活动工具，撤回自有项后刷新为17项。只证明各自样本，未把配置报告等同实际工具采用；长等待/在途取消、其他来源与清单完整性仍开放。[技能分项](evidence/2026-11-12-cycle4/skill-recovery-summary.json) · [本轮正式分项](evidence/2026-11-12-cycle4/formal-summary.json)。
<!-- /task-current -->

<!-- task-current: P41 -->

### P41

2026-11-12核。**Goose当前对话无凭据HTTP工具的添加、保存后正常发送、一次真实调用、撤回及冷开已通过正式窄例；初始化失败、迟到结果及带待核记录冷启动的恢复也已分项验证。P41整体仍开放。** Codex正式停用项添加/核查/移除、确认前取消与原配置恢复的既有证据保留。[Codex配置与取消](evidence/2026-11-10-stage2-fourteenth-batch/README.md) · [Goose实际调用与失败恢复](evidence/2026-11-12-current-session-mcp/saved-editor-summary.json) · [迟到结果与冷启动恢复](evidence/2026-11-12-current-session-mcp/recovery-summary.json)。

共用当前对话管理已实装：准确清单和短期管理编号支持审阅添加、精确撤回；写入前保存本条待核摘要。未知结果阻止本条发送/加载/分支及相关配置、账号来源变更，关闭面板或超时不视为取消。原进程结束后，在加载历史前显式读取保存配置；二次核对与明确确认后才清除本条保护，再由用户重开，不自动发消息或重放修改。空对话首次保存后仍停准备页的缺陷已由8f80修复，原输入转入同一对话且可发送。恢复指引已由f537修正并安装。完整工程、受控界面与独审的版本范围见[实现及原始失败](evidence/2026-11-12-current-session-mcp/README.md)。

正式8f80自有20261112_1在原Ultra免费模型/off下只发送一次只读指令，端点收到一次准确工具/空参数调用并返回界面可见校验正文。撤回后保存及活动报告均缺席；冷重开同一历史，仍运行的端点没有新增连接。初始化失败后显式核查原设置未变、确认并重连，历史与未发送草稿保持。正式f537又验证初始化延迟超过界面等待期限后，显式检查收到同一操作成功；另一次在待核时正常退出，冷开保留准确待核标识并阻止加载/发送，没有联系端点；明确核查确认后原历史和草稿恢复。两次延迟试验零模型请求、零工具调用；原消息行及非自有对话行、服务配置和模型选择保持，最终待核为零。[本轮原件摘要](evidence/2026-11-12-current-session-mcp/recovery-summary.json)。

空对话补验：仅保存过工具、从未发送消息的自有20261111_7在f537误报读取失败；跨对话待核清除前后均复现。c68通过官方精确零消息核验并识别用量元数据，完整读取边界、旧内容及配置保护保持；新增读取队列只处理当时有限前缀。正式两次冷开均正常，输入后发送可用但未发送，原文件意见及新自有草稿保留；原20261112_1消息和失败草稿亦读回。上下文显示0/1,000,000 tokens，累计值及费用仍明确未知。本轮零新增请求，原消息、其他对话行及配置选择保持，最终待核零。关联ARCH-35仅新增此上下文呈现分项。[修复及正式证据](evidence/2026-11-12-current-session-mcp/empty-history-summary.json)。

2026-11-12最终699b补验：原修改结果未知并正常退出后，独立官方接口只为精确自有对话添加一项以形成外部变化；该步骤是夹具准备，不记作产品恢复。正式界面保留待核，完整展示本样本8项保存设置，明确接纳后仍要求重开、不自动发送；重开后活动清单18项，精确撤回该项并刷新为17项。后续同一父对话正式历史点分支成功，父子冷读回、原消息及六条未发文件意见保留；最终闭库核对待核为零，父子分支和冷开期间仍存活的撤回端点没有新增连接。接纳当前设置不等于原未知修改成功。本轮零模型请求、零工具执行；一次夹具拒绝的POST未保存方法，不能断言零工具调用尝试。清单过长遮住操作按钮的真实失败也已修复，最终正式入口可完成操作。[本轮正式原件](evidence/2026-11-12-cycle4/formal-summary.json) · [修复与边界](evidence/2026-11-12-cycle4/README.md)。

**剩余开发：** Goose当前对话添加入口仅支持无凭据HTTP；程序型、凭据HTTP及更广设置的安全审阅接纳、其他Agent管理接线仍待实现或核实，不归为仅缺账号。**剩余验证：** 官方修改回执丢失、其他失败/在途取消、更多Agent和平台未覆盖。已接纳只限完整可展示的内置/平台项与无凭据HTTP公开固定路径；私密地址、未知字段等仍保留待核。旧官方进程[生命周期分项](evidence/2026-11-11-mcp-lifecycle/README.md#官方mcp生命周期判别)保留，与本轮正式界面证据分列。

空mcpServers仍不是撤回；官方增删先改活动状态再保存，单独成功回执或清单不足以确认，list/load也无原子保证。只处理实际受影响对话，不新增全部历史门槛。[原源码边界](evidence/2026-11-11-reviewed-reliability/mcp-restoration.md)。

<!-- /task-current -->

<!-- task-current: P45 -->

### P45

2026-12-15 Windows 11 安装版 `a9afd27f4` 用[微软拼音](evidence/2026-12-14-windows-desktop/README.md#windows-11-客户端)选词、退格和移动光标插入中文通过。[普通窗口设置已复验](#p46)。`9c3b3a34a` 拼音确认上屏、退格复原、冷开逐字核对通过。[新普通账户](evidence/2026-12-14-windows-desktop/README.md#普通账户首次安装)也通过中文编辑和快捷方式冷开恢复。仅覆盖此次编辑与窗口操作，完整键盘路径、系统缩放与读屏另验。

2026-12-13 `89a5d69b7` 的[正式思考深度焦点与主线](evidence/2026-12-12-draft-switch/README.md#ds-30-正式思考深度焦点与主线)已核。两条原对话下移后均有焦点框，未改选，Esc 回入口。仅本次浅色窗口。

2026-12-13 本地 `04f139755` 的[思考深度的键盘焦点](evidence/2026-12-12-draft-switch/README.md#ds-29-思考深度的键盘焦点)已核原版现场问题及两种主题的受控修复。[同一张卡上的多种授权范围](evidence/2026-12-12-draft-switch/README.md#ds-28-同一张卡上的多种授权范围)已核快捷键和分别点击。修复效果限受控前端。

2026-12-13 `3bfdf55e1` 的[正式切回原选择](evidence/2026-12-12-draft-recovery/README.md#qd-24-正式切回原选择)已核。键盘选中文件、模板和命令，往返后保持。Esc 收起后再次切回未重开。

2026-12-13 [正式菜单与切回](evidence/2026-12-12-draft-recovery/README.md#qd-21-正式菜单与切回)已核正式键盘选项和取消。[切回后按回车](evidence/2026-12-12-draft-recovery/README.md#qd-22-切回后按回车)已核受控回车及反向选区保持。

2026-12-13 本地 `1130b0112` 已核。[待发和审批同时出现](evidence/2026-12-12-draft-recovery/README.md#qd-19-待发和审批同时出现)的五档键盘复验均能在定位后拒绝，滚出后均未误答。[命令和文件候选定位](evidence/2026-12-12-draft-recovery/README.md#qd-20-命令和文件候选定位)另核首尾。实际读屏与正式缩放未验。

2026-12-13 `9f3993159` 已核[展开待发时停止回复](evidence/2026-12-12-draft-recovery/README.md#qd-18-展开待发时停止回复)。五种视窗逐条读到末尾并准确停止。仅离线前端，正式应用与系统缩放另验。

2026-12-13 [屏外审批与快捷键](evidence/2026-12-12-draft-switch/README.md#ds-22-屏外审批与快捷键)已核可见按钮的回车和空格，滚出视口后无回复。限合成审批，未覆盖旁白或正式应用。

2026-11-15 同日上一正式版在 900×620、应用缩放 150% 下补验内容栏和全局搜索键盘操作及焦点返回，结果见 P46。旁白依用户决定暂缓，其余关键路径仍按原条件取证。[最小窗正式原件](evidence/2026-11-15-cycle7-p47-p46/README.md)

2026-11-13用户最新指令：旁白部分先不做。实际读屏和准确结果播报暂缓，不记作通过、不阻塞本轮其他开发；下列原证据与缺项保留，键盘、焦点、主题和支持尺寸继续。

2026-11-11核。所选搜索、导出、工作树、准备页和预览路径已有正式键盘分项。工具报告回执后焦点丢失已修，正式验证保持「重新读取」、Tab双向回绕和Escape回原入口。网页关闭后焦点接续剩余或新空白标签已修并正式验证；1280×820内容栏键盘调宽及恢复已验。e1762610b正式版的报告动态状态已实装并暴露给辅助功能树。用户撤回首次听到确认；后续正常旁白复测有语音活动且用户听到内容，具体结果句仍未确认。仍缺动态结果播报、真实长等待核查、其他关键路径读屏、系统缩放及完整支持尺寸验收，本项开放。 [搜索键盘](evidence/2026-11-10-stage2-tenth-batch/README.md) · [导出与工作树](evidence/2026-11-03-conversation-controls/control-formal-summary.json) · [准备页回焦](evidence/2026-11-05-reliability-stage/formal-summary.md) · [报告焦点](evidence/2026-11-10-stage2-twelfth-batch/README.md) · [网页焦点及调宽](evidence/2026-11-10-stage2-fourteenth-batch/README.md) · [动态状态与旁白更正](evidence/2026-11-11-stage2-fifteenth-batch/README.md)。

2026-11-12新增当前对话工具恢复入口的受控键盘分项：WebKit实测确认等待超时后焦点跳离；修复后用同一Option+Tab/Enter步骤，焦点留在「检查确认结果」。非当前对话仍禁用；双浏览器合成回归通过。尚未替代正式安装、真实等待或实际读屏验收。[本批证据](evidence/2026-11-12-current-session-mcp/README.md)。
2026-11-13补：24e92正式查找Enter切换/Escape恢复焦点、CmdK与Enter跳回匹配、Markdown对话框Tab/Shift+Tab回绕和Enter调用保存选择器已有窄例。cce3随后系统窗口“缩放”实际变为1920×994，首页输入与导航可见；角部缩小及再次缩放未在当次观察恢复原尺寸。此为窗口放大，不是系统显示缩放；最小尺寸、其他关键界面及实际读屏仍未验。[本轮证据](evidence/2026-11-13-cycle7/README.md)。

16ee随后正常启动的实际窗口为1280×820，图片展开及导出可操作；这是新一次窗口观察，不补认前次缩放按钮已恢复，也不替代最小尺寸/系统缩放和读屏。[正式观察](evidence/2026-11-13-cycle7/mistral-media-summary.json)。

e32正式所选历史读取可Tab聚焦执行并Enter启动；匹配文字弹窗Tab回绕，另用键盘从命中按钮Enter打开、Escape关闭后焦点回到原命中按钮。首次AX指针打开后的document焦点不算此键盘正例。实际1280×820，拖角未改变尺寸；精确读屏与支持尺寸仍未齐。[本轮观察](evidence/2026-11-13-cycle7/preview-media-summary.json)。

2026-11-13续补：主题保存失败导致键盘焦点丢失已修并实装ee4c；同一WebKit红例转绿，Chrome亦通过，两者各15项，正式未注入保存失败，不扩大此验证范围。正式e32工具报告17项/7项可见，键盘读取后焦点及Escape回入口保持；第二次旁白实听反馈为窗口、范围和按钮标签，准确结果句仍未通过，原因待查。旁白和欢迎偏好已恢复。[本批分层记录](evidence/2026-11-13-cycle7/history-supplement-summary.json)。

2026-11-13续补29ed：隐私确认展开/取消焦点修复已正式复验，外层Escape回原入口；此前ee4c快捷键弹窗双向Tab回绕与Escape回入口亦通过。旁白继续按用户指令暂缓，系统缩放、最小尺寸和其余原路径不扩认。[本批证据](evidence/2026-11-13-cycle7/interaction-followup.json)。

2026-11-13本批：5cc常用指令纯键盘流程及9f历史读取成功/失败的焦点保持已正式通过，详见P44。双浏览器完整样式900×620浅/深主题为受控观察；实际本次1280×820。系统显示缩放和完整支持尺寸仍未实际覆盖；旁白继续暂缓。 [本批实现、正式结果及限制](evidence/2026-11-13-cycle67-closure/README.md)。

2026-11-13后续：9f进一步通过系统显示设置从1920×1080改1280×720并恢复，正式截图1280×634下首页、历史带入弹窗与提醒设置关键动作可见可达。系统缩放已获此窄正例；不是任意DPI、大字号及精确900×620全部路径通过。原生菜单无半屏入口，侧边拖动无变化后停止；旁白未启用。 [本批证据](evidence/2026-11-13-cycle67-closure/summary.json)。

<!-- /task-current -->

<!-- task-current: P48 -->

### P48

2026-11-15：用户授权临时开声音，实际点击测试提醒，用户看到且听到。原偏好恢复关闭。证据范围为本机本次正式无模型测试提醒，真实意外中断及各类型原条件仍待证。[正式原件](evidence/2026-11-15-cycle7-acceptance/README.md)

2026-11-11核。完成提醒的后台系统接收、偏好关闭不提交、实际显示和真实点击定位已有正式分项；第十一批还验证应用完全退出后点击系统提醒，冷启动回到发出提醒的精确对话，未自动发送。应用请求了默认声音，但系统将该次提醒静音，实际响铃正例仍未验。其他提醒类型、系统拒绝和过时撤回等原条件继续开放。[显示及点击](evidence/2026-11-10-notification-and-selected-search/README.md) · [冷启动点击与静音证据](evidence/2026-11-10-stage2-eleventh-batch/README.md)。
2026-11-13核：既有完成提醒显示/点击及冷开证据原件哈希仍核合；本次只新增P47待确认通知显示，未新增完成提醒或实际响铃证据，临时偏好已恢复。实际响铃和其他原条件不变。[本轮证据](evidence/2026-11-13-cycle7/README.md)。

2026-11-13本批：本批P47新增待确认通知的显示/点击/一次出现及系统displayShared静音证据；不把它改记成成功完成通知或响铃正例。原完成提醒分项继续有效，实际声音仍缺条件。 [本批实现、正式结果及限制](evidence/2026-11-13-cycle67-closure/README.md)。

2026-12-09 某条旧对话的设置无法读取时，其他原对话仍显示在侧栏，运行中的桌面提醒仍能定位到相应对话。该条旧对话保留标题及原记录，无法核实的设置不会用于建立连接。隔离 SQLite 实测原先提醒找不到正常目标，候选返回正常目标并保留原数据；正式系统通知送达仍待复验。[本地定位回归](../src-tauri/src/desktop_notifications/tests.rs)
<!-- /task-current -->

<!-- task-current: P01 -->

### P01

2026-12-14 正式 Mac 0.1.7 候选 `5d5b8784e`，[正式长稿切回与键盘重新聚焦](evidence/2026-12-12-draft-recovery/README.md#qd-45-正式长稿切回与键盘重新聚焦)核原编辑行可见 2/2、落点正确 2/2。经列表返回或移到相邻按钮后，用键盘聚焦均误回首行。后续 [#198](https://github.com/KPGH-FJ/farfold/pull/198) 的 `37f4872bc` 正式复测两条键盘路径均回到原编辑处，手动上翻位置保持。2026-12-13 [长草稿的编辑视野](evidence/2026-12-12-draft-recovery/README.md#qd-31-长草稿的编辑视野)核合成冷开原对话的末行可见从 0/2 到 2/2，新稿 Tab 进入后追加保持。未核正式退出重开或实际存储。

2026-12-13 [重新准备与首发前的服务核对](evidence/2026-12-12-draft-recovery/README.md#qd-30-重新准备与首发前的服务核对)核对新稿及相邻对话在切换后仍可编辑，旧核对失效未清除独立草稿。范围为运行中的受控前端，未复测重启。

[入队拒写与冷开编辑](evidence/2026-12-12-draft-recovery/README.md)见本批分项。原对话两条文字待发[重启后保持暂停](evidence/2026-12-12-draft-recovery/README.md#qd-04-停止后重启与手动继续)，一次主动继续后依次各实答一次，输入框另一稿不变。[带附件待发六组受控恢复](evidence/2026-12-12-draft-recovery/README.md#qd-05-带附件的待发恢复)未见越序。[保存期间文件失效](evidence/2026-12-12-draft-recovery/README.md#qd-06-待发保存期间文件失效)补原生存储联测。[正式版重开和移除附件](evidence/2026-12-12-draft-recovery/README.md#qd-07-正式版重开和移除附件)和[两条带附件待发重启后继续](evidence/2026-12-12-draft-recovery/README.md#qd-08-两条带附件待发重启后继续)见 `5e1571814`，保留未覆盖的存储故障与多链接组合。[先写稿再选位置](evidence/2026-12-12-draft-switch/README.md)补受控首发、等待时的配置保护和拒绝后的双稿找回。**仍开放。** [AC-REQUEST-05](specs/request-control.md#ac-request-05) 覆盖未准备的新对话纯文字，[AC-REQUEST-06](specs/request-control.md#ac-request-06) 覆盖已准备的原服务、模型、位置与附件。[P01 活动计划](../plans/active/P01.md#当前执行位置)记录步骤和接续条件。

- **此前正式版的正常保存和附件。** 2026-12-11 macOS arm64 0.1.7（`623dca82`）用原 OpenCode 2.4.3 / Xiaomi / mimo-v2.6-flash 验证准备稿在设置往返、正常保存退出及冷开后可读可编辑。显式核对原模型后发送入口可用。自有文本附件缺失或读权限撤去时指明文件，保留草稿和引用，恢复原件或权限后显式核对成功。[#176 正式回执](evidence/2026-12-11-p01-formal-prepared/README.md#正式安装操作)
- **同一正式版的同路径换版。** PNG 替换后提示内容不同；DOCX 替换后可看此前已确认的文字，并提示重新读取和确认。各自恢复原文件后再次核对通过。两个批次正式对话数保持 446，未操作发送，#176 准备连接另有零模型请求的协议读回。[#177 附件回执](evidence/2026-12-11-p01-followup/README.md#正式版附件内容变化)
- **旧正式版的保存失败。** 2026-11-07 的 `ed50985a` 在 SQLite 写锁下提示未保存、界面保留新稿、数据库保留旧快照；解除后可保存并冷读。另一个自有样本显式重试后正常退出并冷开读回，点击和锁超时释放的精确先后未证。该样本无 Agent 和真实发送，证明范围限当时正式版本的写锁。[旧正式回执](evidence/2026-11-07-stage1-formal-acceptance/storage-failure-installed.json)
- **隔离 macOS 桌面。** `33dd5e08f` 的纯文字新稿通过设置往返、正常退出和冷开，发送禁用且无对话。后续 `c5e27d925` 候选在实际落盘后中断可冷开读回；#178 续验用同二进制、与 `2546cc06` 一致的应用构建输入，实际写锁导致保存失败并阻止正常退出，界面留新稿、库留原快照。解除锁后显式重试、退出并冷开，读回新稿。另一轮在 `MetaStore` 等待 SQLite 写锁时中断，冷开只读回上一份快照，可继续编辑保存。该轮无新对话、发送禁用，中断发生于写锁等待阶段，提交阶段未验。[普通草稿](evidence/2026-12-11-harness-engineering/README.md#p01-新对话草稿冷恢复) · [落盘后中断](evidence/2026-12-11-p01-followup/README.md#隔离桌面异常退出) · [#178 隔离桌面回执](evidence/2026-12-11-p01-interrupted-save/README.md#真实隔离桌面的保存与退出)
- **隔离存储及受控跨层。** `03d8eb719` 的 16 组定向回归共 191 例，另有临时 SQLite 忙锁、写满及只读。与 `193e9c0e` 存储源码一致的 6 项 Rust 及 2 项跨层复验，分别证明写满保留旧稿、实际提交后模拟丢回执保留待保存状态及落盘新稿，可显式重试。#178 另以独立库受控只读验证两条原待发按原序保持暂停、保留原附件引用。解除只读后显式重试只更新独立的新对话草稿，发送调用为零。[临时库与定向回归](evidence/2026-12-11-p01-formal-prepared/README.md#存储验证) · [容量与回执](evidence/2026-12-11-p01-followup/README.md#生产存储路径的隔离验证) · [受控只读与待发](evidence/2026-12-11-p01-interrupted-save/README.md#受控的暂停待发与新草稿)
- **待验。** 需要可核实正式版身份的隔离资料及可逆条件，才能补正式容量耗尽、只读、设备 I/O 故障、实际保存回执中断及异常退出后的待发恢复组合。SQLite 提交阶段中断需可定位到提交过程的隔离观测。其他附件类型、正式待发附件转移、重核及带附件的继续发送仍待验。实际请求须匹配具体 Agent、服务、模型和现行授权。[接续条件](evidence/2026-12-11-p01-interrupted-save/README.md#接续条件)

2026-12-09 受控回归复现恢复保留草稿时，原草稿在保存等待期间已不存在，页面仍撤下当前已准备的输入和工作入口。现只在实际恢复发生后切换准备状态；原稿已切换后的保存失败重试也保留已准备界面。同一原目录、准备连接和未发送文字均保持，零发送，正式应用待复验。[草稿恢复回归](../src/components/EmptyState.startup-intent.test.tsx)

2026-12-09 已准备的新对话遇到 Agent 列表刷新失败时，保留原编辑器、草稿和连接。首次读取失败仍可重试。系统 Chrome 在正常起始页受控复验同一工作目录、模型、输入焦点及继续编辑，零发送。正式应用待复验。 [起始页回归](../src/App.prepared-draft-retirement.test.tsx)

五类未知字段覆盖已修。2026-11-07 保存期间停止且保留原稿的样本仍限当时安装及具体操作。[原实测](evidence/2026-11-07-stage1-formal-acceptance/README.md)

2026-11-11修复已随92e052a67安装。普通草稿保存、导航、冷开及保存失败的既有正式分项保留；审查另复现合法音频/文档草稿被备份恢复预览拒绝，非普通重启丢稿。本批恢复与正常读取共用格式解析，严格未知字段及发送前重新核对保持；生产序列化和prompt builder回归、关联25文件466项通过；真实WebKit/Chrome受控恢复预览与取消各83项检查包含此路径，未写生产库。正式备份恢复、真实外部附件重核及其他原条件仍待验证。[本批范围](evidence/2026-11-11-reviewed-reliability/README.md)；[原进度与历史证据](maintenance/2026-11-11-task-current-source/previous-progress.json)。

2026-12-09 受控回归复现新对话离开再回来时，前一工作文件夹选择器的迟到回执覆盖原位置。选择器已沿发起时的草稿归属核对。原目录和文字在回归中保持，未打开 Agent 对话。正式应用待复验。[选择器测试](../src/components/EmptyState.selection.test.tsx)

<!-- /task-current -->

<!-- task-current: H02 -->

### H02

2026-12-09 保存恢复副本期间保留原工作，等待 SQLite 或目标磁盘时仍可检查资料状态。已经开始退出后，不创建新的部分副本。本机用实际 SQLite 备份和临时文件核对活动互斥、读取原草稿和原文件保护，正式应用待复验。[恢复入口](../src-tauri/src/storage_recovery.rs)

2026-12-09 启动后的资料恢复页只凭明确的副本类型及实际文件位置确认保存。缺失或异常回执显示未确认，提示检查所选位置；不会自动重试。生产前端在 Chrome 158 从资料不可用页受控复验有效及异常副本回执，6 项原反例和相关回归通过。正式换装和真实磁盘故障未复验。[恢复页回归](../src/components/StorageRecovery.test.tsx)

2026-12-09 启动时本机资料状态缺失或回执不完整，会显示恢复页和重检入口，保留已知问题。后续需要明确就绪回执才打开正常工作区。系统 Chrome 从生产启动入口复验首次和重检缺回执、仍能重试并恢复，未操作正式版或实际资料。[启动恢复回归](../src/components/StorageRecovery.test.tsx)

2026-12-09 从旧版本读入工作设置时，只检查该功能实际需要的旧条目。无关旧设置无法解码时，已有的暂停照常保留；损坏的是旧工作设置时仍停止并等核对。源和隔离 SQLite 两项通过，保留旧值，无真实请求。正式版待复验。[工作设置回归](../src-tauri/src/work_policy.rs)

2026-11-11修复已随92e052a67安装。合法音频/文档备份中的未发送内容不再被过期字段清单拒绝；未知未来字段仍阻止整组恢复，不从元数据获得新的文件读取许可。生产格式及真实WebKit/Chrome受控预览/选择/取消回归通过；正式恢复入口、完整IPC、整库损坏/中断及系统故障原条件仍开放。此前版本99拒绝覆盖等原分项保留。[本批范围](evidence/2026-11-11-reviewed-reliability/README.md)；[原进度](maintenance/2026-11-11-task-current-source/previous-progress.json)。

2026-12-09 启动和刷新 Agent 列表时，只读取所需的登记。草稿继续照原入口读取，不再经列表重复传输；与列表无关的异常旧设置保留原值，其他入口仍照各自要求检查。隔离 SQLite 中 4 MiB 合成草稿的列表回执从 4,194,511 B 减到 166 B。受控数据读取与正式接口类型检查通过，整机启动耗时及正式版待测。[目录读取](../src-tauri/src/ui_transport.rs)

<!-- /task-current -->

<!-- task-current: H18 -->

### H18

2026-12-15 Windows 11 安装版 `a9afd27f4` 通过[系统选择器选工作目录并添加文本附件](evidence/2026-12-14-windows-desktop/README.md#windows-11-客户端)，原稿保留。冷开后附件核对及文件移位再放回后重试通过。`9c3b3a34a` 核对附件成功。普通用户[另验真实对话冷开和续问](evidence/2026-12-14-windows-desktop/README.md#opencode-独立样本)，原工作位置和文件预览保留。

同机[工作树准备超时](evidence/2026-12-14-windows-desktop/README.md#工作树准备超时)两次，主动核查后只可取消，实际未创建。已补同一窗口明确核查后的单次继续创建与取消后重选检查，保持未确认时禁止执行。`9c3b3a34a` [沿原步骤复验](evidence/2026-12-14-windows-desktop/README.md#同机复验)，准备仍超时，重新核查并确认继续后仅创建一个工作树。归档、退出重启、核查和原位恢复通过。原仓库干净，分支和提交不变，已修改、未跟踪、被忽略文件在保留位置和恢复后均与归档前 SHA-256 一致，未更改草稿。仅使用当前终端及子进程可见的便携 Git，普通启动发现 Git、工作树关联真实对话的归档与接续未验。

同包普通用户的独立目录已验单条对话归档、恢复及原内容。两处菜单[打开工作位置失败](evidence/2026-12-14-windows-desktop/README.md#从对话打开工作位置)。系统对照随账户和登录方式而异，待普通用户完整登录。`d3dbd865c` [同机复验](evidence/2026-12-14-windows-desktop/README.md#工作位置文案同机复验)列表与对话页均已显示文件资源管理器，历史与文件预览保留。两处仍无法打开目录，未更改路径或权限。

2026-12-14 基线 `de66f88ee` 的[归档位置匹配](../src/runtime/archived_work_location.ts)只识别以斜杠开头的路径。用 Windows 盘符路径及子目录复现未识别归档或恢复副本的情况，影响草稿准备与原对话重连提示。本批支持普通和扩展盘符，保留路径分段和目录大小写。归档冲突时阻止草稿准备和发送。文件夹选择器可能去掉扩展前缀，新建和恢复已按系统预期传入所选父目录，恢复目标按原回执严格核对。Mac 上[草稿](../src/components/EmptyState.archived-draft.test.tsx)、[新建](../src/runtime/worktrees.test.ts)和[恢复](../src/runtime/worktree_recover.test.ts)受控前端分项通过。

托管 Windows Server 20348 上，`bfbef7cfe` 的[未签名安装与受控卸载](https://github.com/KPGH-FJ/farfold/actions/runs/49214531983)保留两项合成数据。[通过系统选择器新建](https://github.com/KPGH-FJ/farfold/actions/runs/49217348441)含中文和空格的工作树，起点、分支和文件一致。[归档复测](https://github.com/KPGH-FJ/farfold/actions/runs/49218505430)停在无法核实工作树。前端拒绝了原生核验返回的材料类型，已按[后端原有两种归档类型](../src-tauri/src/worktrees/recycle_types.rs)修正[解析](../src/runtime/worktree_recycle_types.ts)，保留未知类型拒绝和草稿核验。对应受控用例从失败转为通过。

`e9b599ee6` [新安装包](evidence/2026-12-14-windows-desktop/README.md#创建归档恢复)在同次启动及归档后正常退出再重启两种情况下，均通过新建、归档、核对位置与恢复。已修改、未跟踪、被忽略文件的摘要、分支和提交一致。另在重启核对后用同名文件夹占用原位置，恢复被拒绝。移走冲突目录并重新检查后恢复通过，两份同名文件分别保持原内容。该轮未覆盖真实对话和 Windows 客户端。P49、H13、H14、H15 同批核对，系统通知见 [P47](#p47)。[本批验证与实机条件](../plans/active/windows-desktop.md#步骤与依赖)

2026-12-11 读回固定源码的 Windows x64 作业，各次结果适用当次提交。

| 运行与提交                                                                              | 检查结果                                 | 验证范围                                                                                         |
| --------------------------------------------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [48199702844](https://github.com/KPGH-FJ/farfold/actions/runs/48199702844) · `8ffcb8e6` | 前端、Rust、未签名 NSIS 构建和汇总成功。 | 显式安装生命周期步骤跳过，未执行实际启动或桌面使用。                                             |
| [48203798608](https://github.com/KPGH-FJ/farfold/actions/runs/48203798608) · `9f81e80b` | 显式安装包绑定及受控安装生命周期成功。   | 受控运行时拒绝变更、安装卸载与合成数据保留。未启动 Farfold 或 Agent；前端、Rust 与汇总作业跳过。 |
| [48214214278](https://github.com/KPGH-FJ/farfold/actions/runs/48214214278) · `bc1c4561` | 前端和 Rust 失败，安装器跳过，汇总失败。 | 前端有证据摘要失配和 Unix API 错误，Rust 有缺失导入和参数不符。                                  |

- `51dafc0de` 的[完整 Windows 检查](https://github.com/KPGH-FJ/farfold/actions/runs/48723521693)实际重现了 10 项证据摘要失败和 4 条 Rust Clippy 诊断，Clippy 另报 4 条诊断。前端类型检查通过，Rust 测试和完整流程的安装包构建未执行。
- 同提交的[受控打包](https://github.com/KPGH-FJ/farfold/actions/runs/48724421144)生成了 NSIS 文件。打包工具把本次检出的 `Cargo.toml` 从 CRLF 改成 LF，构建前后摘要校验拒绝上传。该轮未运行安装卸载，也未留下可下载的新安装包。
- `000eb3fab` 的[完整工程复验](https://github.com/KPGH-FJ/farfold/actions/runs/48729303091)通过 Windows 前端类型检查、11,825 项测试、生产构建和 Rust 严格 Clippy。Rust 测试实际运行，2,943 项通过、15 项失败、76 项忽略。失败包括 10 项测试输入或断言的平台差异、1 项终端用例的 Unix 命令和 4 项工作树恢复超时。因此完整工程汇总没有通过。
- `9cf91d702` 的[受控打包、安装及卸载](https://github.com/KPGH-FJ/farfold/actions/runs/48733165767)通过。打包输入摘要稳定，NSIS 预处理自然退出 0，未签名 x64 安装包上传并与回执核合。安装后核合主程序摘要，卸载保留预设合成数据，未启动 Farfold 或 Agent。此前夹具失败的[原件](https://github.com/KPGH-FJ/farfold/actions/runs/48730436105)保留。工程候选之间仅有受控验证脚本和状态文档变化，真实 Windows 桌面复验仍暂缓。候选与证据见 [#179](https://github.com/KPGH-FJ/farfold/pull/179)。
- 基于主线 `38918f71` 的候选 `079c2053f` [Windows x64 完整检查和打包](https://github.com/KPGH-FJ/farfold/actions/runs/48750144832)全绿。前端 11,850 项通过、51 项跳过，Rust 2,958 项通过、0 失败、76 项忽略。逐项核对上轮 15 项及改用项目 ZIP 库读回的 8 项诊断测试，全部实际通过。完整流程生成并上传 [0.1.7 x64 未签名 NSIS 安装包](https://github.com/KPGH-FJ/farfold/actions/runs/48750144832/artifacts/16510464244)。Windows 实机复验按用户要求暂缓。

第 9 周期用户曾在自己的 x64 电脑确认启动与退出，报告通知不可用，随后暂缓现场复验。该现场二进制精确摘要未在此记录核清。另有 `0c152d6c` 的[完整工程](https://github.com/KPGH-FJ/farfold/actions/runs/48001563002)，以及 `3e0dcf63` 的[受控合成 0.1.6 升级](https://github.com/KPGH-FJ/farfold/actions/runs/48003258964)。旧真实安装包及用户数据迁移未由后者验证。正式桌面链和实际使用按平台顺序续验。生产更新、签名、正式安装行为与合成升级各自留证。

2026-11-11补Windows消息本地路径解析与点击链的受控修复，支持明确驱动路径和file URI，UNC/设备/网络目标不激活。另补普通/安全env及所选服务的Windows同名键覆盖算法检查；关联检查在Mac通过，不算Windows桌面实测。当时完整Windows CI为固定2e23056cc的41931045918；5598138f2原生30项/前端20项仍限原输入；安装修复5b9f1449a的41984263036因付款或额度未分配runner，该候选的安装卸载及完整平台验收未执行。[本批范围](evidence/2026-11-11-reviewed-reliability/README.md) · [既有平台原件](evidence/2026-11-05-management-install/README.md)；[原进度](maintenance/2026-11-11-task-current-source/previous-progress.json)。

12 月 9 日更新设置的候选复用下载地址和签名公钥的解析。无主机、含片段的地址或无法解码的公钥会显示“当前版本的发布配置无效”，停止在本地。正常配置和未配置状态继续区分。用本地 Rust 回执及 Chrome 158 的更新窗口核对五种状态，未连接发布端、下载或安装更新。

2026-11-15 用户将 Windows 实机后置。第 9 周期复核固定 Windows 原件，并在 Mac 上完成安装脚本受控检查和路径、凭据、终端相关定向检查。新的定向 CI 未获运行机器；Mac 上以 `x86_64-pc-windows-gnullvm` 对当前工作区的严格 Clippy 退出 101。日志记录 Windows 正式代码中未使用的 Mac 网页共享入口及关联写法，还有测试声明位置和枚举命名警告。续接先核当前源码与候选，仅复测仍受影响的项。[CI 原件](https://github.com/KPGH-FJ/farfold/actions/runs/43690997618) · [交叉检查与安装脚本回执](evidence/2026-11-15-cycle9-desktop/installer-and-cross-clippy.md)。

H18 正式更新安装重查沿用首次检查的地址与签名公钥。macOS arm64 使用锁定的 Tauri 更新模块和仓库空插件设置时，旧入口在联网前即返回未设置地址。候选在本机 HTTPS 接收方重读签名发布样本，核对有效期、版本、平台和原候选，另用同一公钥只读下载并验过 254 字节的测试材料。正式渠道、系统安装、重启和 Windows 安装仍待相应条件。

2026-12-09 发布工具可用末尾的 `windows` 为 x86_64 安装包签出 Windows 专用更新元数据，原调用仍默认 macOS。使用项目锁定的 Tauri CLI 生成一次性测试签名并由生产 Rust 验证器读回，原 Windows 请求被签为 macOS 后拒绝，修后 Windows 通过，跨平台或改动文件仍拒绝。生产签名、发布渠道和正式 Windows 更新待验。[签名工具](../scripts/sign-update-metadata.mjs)

H18 更新窗口首次读取状态失败后可关闭，也可原处刷新重试。第 24 轮源码的 Chrome 对照中，旧版在只读请求明确失败后仍锁住窗口。候选可用关闭按钮、Escape 或点击窗口外返回；状态仍在读取、已知检查进行中，以及安装回执和状态均未知时继续保护当前操作。回环测试未执行真实检查更新或安装。

<!-- /task-current -->

<!-- task-current: ARCH-03 -->

### ARCH-03

2026-11-11明确普通/安全env输入已随92e052a67安装。普通值仍按原值保存，不宣称系统凭据保护，不按名称自动迁移；安全值只进系统凭据，登记/pending只保留引用与非秘密归属。跨区重复、保留标记和非法值拒绝；失败发布/清理可恢复，缺失安全引用阻止启动而非沿用继承账号。定向与完整工程检查通过；Mac自有合成值的真实系统凭据登记、读取、移除另以1项显式测试通过，临时SQLite只存标记。正式1280×820界面已验遮蔽、跨区重复/保留值错误、三项滚动、Tab/Shift+Tab、暂存重开及放弃清空；程序留空，未登记真实Agent。正式成功添加/后端失败、原编辑/初始化完整条件仍待验。[本批范围](evidence/2026-11-11-reviewed-reliability/README.md)。

<!-- /task-current -->

<!-- task-current: H04 -->

### H04

12 月 9 日源码候选修正「移除接入」附带卸载时误删仍在使用的配套程序。当前启动命令、参数或已保存环境变量仍指向所选目录时，先保留原程序、接入和连接。浏览程序清单仅核对普通路径；明确卸载时才能核对受保护的值。临时 SQLite、真实临时文件及受控凭据对照覆盖两个卸载入口、读取失败、正常删除与仅移除接入。正式安装版待复验。

2026-11-11补新安全env的删除与重置归属：先清准确凭据再删登记；失败保留引用/待清理记录供重试；普通env不触发孤儿凭据清理。卸载保留被普通/安全目录或PATH片段使用的程序，读不到安全值时保持程序；单独卸载与清数据互斥。临时目录/SQLite及假凭据的正反例通过，Mac真实系统凭据的自有单项移除已另验；正式完整重置、中断恢复及整项仍开放，未执行生产清库。[本批范围](evidence/2026-11-11-reviewed-reliability/README.md)。

**移除时保留已改为当前选择的程序。** 用户勾选旧程序后，若它已成为当前程序、已从清单移除或已不允许卸载，确认会保留接入和程序。若另选了退出账号，先核对最新程序清单。受控 Chromium 验证了清单变化、读取失败及原选择仍有效五种情况。真实临时 SQLite 与安装目录中，重新选中的文件、两份清单及原接入均保留，明确选中的闲置版本仍可卸载。正式安装与真实账号未操作。 [移除确认](../src/components/AgentRemoveDialog.tsx) · [程序清单](../src-tauri/src/installations.rs) · [移除命令](../src-tauri/src/agent_install.rs)

<!-- /task-current -->

<!-- task-current: P18 -->

### P18

12 月 8 日源码候选修正手选文件从检查到打开之间的位置和版本交接。若这段时间目标已更换，内容栏提示重新选择。组件回归核到常规 Markdown、工作簿和 HTML 各自的查看入口，使用替换目标及同路径版本变化反例；原位刷新和大文字按片查看沿原规则。此项安装版实测待补。 [选择器交接](../src/components/ArtifactPane.file-picker.test.tsx) · [文件打开回归](../src/components/OpenedFileView.selection.test.tsx)

2026-11-20 Copilot 沿原 Auto 真实写入并从「本轮产物」打开 45 字节成品。冷开同一原对话后从原回复再次打开，零发送。原件、末尾换行和厂商同工具批准记录均可复核。 [正式回执与文件](evidence/2026-11-20-cycle12-native-entry/README.md#copilot-成品与冷开)

2026-11-18 Claude 以原小米 MiMo 从正式入口单次批准官方 Write，独立目录的两行成品共 71 字节，末尾换行准确。正常退出后冷开同一原对话，点原 Write 工具行直接打开同一文件，字节、摘要和磁盘身份保持。原 Bash 回放直达仍需官方文件位置。[正式复验](evidence/2026-11-18-cycle12-claude-write/README.md)

2026-11-18 Claude B 的原 Bash 记录只有命令和输出，无成品精确位置。沿原 MiMo 只用一次官方 Read 读取同一文件，冷开从 Read 历史步骤直接打开原 31 字节成品，摘要和修改时间保持。Bash 原步骤的直接入口仍需官方成品位置。[正式复验](evidence/2026-11-18-cycle12-claude-pair-stop/README.md#b-通过官方-read-冷开直达同一成品)

2026-12-08 文件与输出入口的源码候选将该轮总数标为文件与输出的合计。仅有命令或日志输出、没有文件位置和文件差异时，内容栏显示「从工作文件夹选择文件…」，沿原目录打开单文件选择器。组件检查覆盖仅有输出、正式文件差异和选择归属；本次没有新增安装版或真实 Agent 回执。 [内容栏回归](../src/components/ArtifactPane.tool-activity.test.tsx)

12 月 9 日源码候选修复了文本快照保存目标冲突时撤下无关原件预览的问题。Chrome 158 的生产工具卡与同基线 Rust 文件操作使用自有样本复验，已有目标及原文件保持原样，可继续查看已核实文字，并另选位置导出工具当时返回的文本。随后替换原文件再读取时，旧版内容和操作按文件身份核验结果撤下。文件选择器由测试控制，未发起 Agent 请求。

2026-11-18 Claude B 冷开恢复 Bash 步骤与 stdout 标记。「文件与输出」报告 0 个位置，手动在原目录选择成品后已从 Farfold 预览，原 31 字节摘要一致。直接关联原工具仍待适用的结构化文件位置。[冷开回执](evidence/2026-11-18-cycle12-claude-pair-stop/README.md#b-冷开取回结果)

2026-11-18 Grok Build 沿已选 Grok 4.7／Low 一次手动新建任务，一次写入批准。本轮产物可打开 106 字节成品。正常保存退出，再从搜索冷开同一原对话，从原工具步骤打开同一个文件，原件和成品摘要核合，冷开无新建或发送。冷开未见「本轮产物」入口，其他工作、权限和恢复条件继续验。 [正式证据及剩余条件](evidence/2026-11-18-cycle12-copilot-grok/README.md#grok-build-成品冷开)

2026-11-18 补录。Copilot 新版正式样本的原生读取及写入均成功，Farfold 有同请求单次批准。昨晚现场见打开 45 字节成品及原件保持，临时文件已失。同一 Grok 文件对话一次冷续答有原生回执，文件成品本体沿上一批已归档的 54 字节证据。 [证据对齐](evidence/2026-11-18-cycle12-goal-reconciliation/README.md)

2026-11-17 CodeBuddy 与 Kilo 各冷开自有对话并实际打开历史交付的 `result.txt`，在两家之间往返核对来源与原文。两份成品分别 78、73 字节，末尾一个 LF，与原交付摘要一致，均可见完整另存入口。零发送、零审批和零写入，另存动作及原差异验收保持分开。[正式回执](evidence/2026-11-17-cycle12-copilot-pi-vibe/README.md#两家同名文件冷开取回)

2026-11-15 第12周期：Cursor 自有 TXT 样本实际整理并另存，152 字节逐字节准确、原件保持，能从本轮产物打开。仅覆盖本样本的结果交付，余下多文件、差异及失败条件依原项。[第 12 周期](evidence/2026-11-15-cycle12-macos/README.md)

2026-11-11核。**一次编辑多个片段已有正式正例，完整P18仍开放。** macOS正式97479b185的Mistral Vibe沿用已有服务、Mistral Medium 3.5及High，一条请求、一次编辑返回第3和18行两片段，正式面板逐片打开；494字节改后文件完整核合，除两处标记外其余字节保持。前序OpenCode实时输出与零输出入口、Goose容量呈现及失败/成功编辑、当前文件核验仍限各自样本。[多片段原件](evidence/2026-11-10-stage2-live-mistral/summary.json) · [前序编辑分项](evidence/2026-11-02-p18-edit-diff-formal/failed-edit-diff-and-source-summary.json) · [完整历史及原链接](maintenance/2026-11-11-task-current-source/previous-progress.json)。

2026-11-12交叉补证。699b正式DOCX返工的一次用户/ACP发送留下6组实际shell请求与成功回执，均有退出码0和空stderr；修改前后XML输出及工具计算的文件SHA与磁盘核合。首条命令列出自有工作目录，其余显式文件操作针对所选DOCX。本次未打开细粒度差异面板，不新增工具差异UI覆盖；7条带官方用量的回复不称一次模型调用。Office主链见[P22](#p22)及[本轮原件](evidence/2026-11-12-cycle5/formal-summary.json)。

仍缺合格的现有未知工具回放对象、拒绝与进行中差异窗口，以及其他来源、状态、Agent和系统的未覆盖组合；旧N/O样本的原工具终态和归属未齐，旧输出样本未证的原始字节、退出码/LF等不由新Mistral或DOCX正例补齐。原Mistral/Poolside恢复及Kilo原目录缺失等具体限制沿原证据，不重发旧请求或造替代对象，不提升整项或整家验收。[原对象及剩余条件](evidence/2026-11-02-p18-edit-diff-formal/conditions-and-preservation-summary.json) · [旧输出范围](evidence/2026-11-02-p18-capacity-formal/p18-capacity-summary.json)。

2026-11-12补范围核对。新自有返工停止发生在思考阶段，没有新增持久编辑工具记录，不追加进行中差异或拒绝覆盖。官方同会话直接恢复已返回四种模式，后端加载/更新/序列化受控回归也保留四项。原8c13菜单只露出auto而键盘可到approve；95a5将共用子菜单移出父层滚动区域后，正式四选项可见，键盘/两层Escape/外部关闭通过，选择仍须确认。一次实际approve请求显示精确path/before/after，拒绝一次后工具报告未成功、Agent回复未修改，65字节原稿SHA保持；已恢复原auto/free/off。该样本提供完整输入，不冒称返回丰富差异或进入写入期。 再次冷开仍显示工具未成功和未修改，三条未发送意见及版本保留，270条消息与其他62条会话记录保持，零自动重发。[本批原件](evidence/2026-11-12-cycle5-completion/summary.json)。

<!-- /task-current -->

<!-- task-current: P16 -->

### P16

2026-12-09 打包使用同一份 PDF 解析文件，每次预览或引用仍各创建自己的解析任务。受控 Chrome 用实际打包文件并行读回同一绿页像素和三页原文，损坏与加密样本维持拒绝。两套组合构建中的 PDF JavaScript 共减少 1,238,554 字节。正式应用待复验。[预览入口](../src/workers/pdf_render.worker.ts)

2026-11-12核。**所选Office/PDF/图片的应用内预览和失败保留已有正式分项，P16完整条件仍开放。** 699b正式打开自有最小DOCX并提出段落意见；Agent改写后明确重读显示新日期。1244字节成品独立核合：只改变指定日期，标题加粗、斜体、表格、负责人及页设置结构保持，另外两个ZIP成员逐字节相同；不把最小文档扩大为完整Office排版保真。[本轮正式证据](evidence/2026-11-12-cycle5/formal-summary.json)。

原正式坏首工作表→第二表42、坏的原选中表保留旧表→明确另选77，以及密码PDF、截断DOCX、坏PNG/PPTX重读失败保留旧画面、有效新版本才采用的分项保持。PPTX仍为部分预览，更多格式、复杂排版、超限和实际在途取消/超时组合未齐。[工作表首次失败](evidence/2026-11-08-live-status-workbook/README.md) · [工作表换版](evidence/2026-11-10-workbook-and-unread/README.md) · [PDF](evidence/2026-11-10-pdf-and-exit/README.md) · [DOCX](evidence/2026-11-10-document-tabs-delivery/README.md) · [坏图复验](evidence/2026-11-10-verified-delivery/README.md) · [PPTX反馈](evidence/2026-11-10-stage2-tenth-batch/README.md)。

本轮另复现文件选择器卸载后，原生选择或读取的迟到结果仍能继续读取/打开；4ef6改为卸载时同步失效，受控真实WebKit正反例、独审和完整工程检查通过并已安装。正式4ef6冷开后，原生文件选择取消保留同一对话及意见，再次选择同一DOCX显示新日期。受控卸载竞态与正式取消/重选分列，不冒称已在正式应用制造该精确时序。[修复范围](evidence/2026-11-12-cycle5/README.md)。

2026-11-12新增8c13正式分项。PPTX普通组合及平移/非均匀缩放的文字、形状和图片可预览；DOCX主题色采用正确HSL明度及底纹前景/背景，正式样本与作者依据核对。未支持格式和字体差异提示保留，不扩大为完整Office保真。两份合法工作表均在首次可操作观察前完成，本轮没有实际派发读取取消，仍未验。[本批原件](evidence/2026-11-12-cycle5-completion/summary.json)。

2026-11-12补取消执行层：在真实WebKit和生产React/Worker中，既有合法工作表解析已收到目录后经可见按钮取消，Worker退役且无完成结果；意见保持，明确重选小表恢复内容，再选同一大表完成80,008单元格。文件捕获与持久化回执受控，不追加正式应用或OS读取取消成功。[分层证据](evidence/2026-11-12-cycle5-closure/summary.json)。

2026-12-09 工作簿文本核对仅在需要时加载，首屏继续读取已保存的选择和提醒。锁定前端生产构建的入口脚本少 58,039 字节。真实 Chrome 从实际读表动作才加载核对代码与 Worker，读回表格原文和数值 `25.00%`；原读取先占原有读取位置，加载核对代码期间取消会结束原 Worker，下一次读取仍可完成。210 项相关工程测试通过，正式应用首屏耗时待测。[工作簿加载](../src/runtime/xlsx_preview.ts)
<!-- /task-current -->

<!-- task-current: P20 -->

### P20

2026-11-12核。699b正式自有DOCX被Agent改写后，仍打开的旧预览自动提示「文件已变化。当前内容和意见保持不变」，尚未手动读取时已留证；明确重读后才显示新日期。此前工作簿同路径42→43的自动提示、保留原选中表和分开旧意见仍有效。这里的自动发现不等于静默采用新版。[本轮DOCX](evidence/2026-11-12-cycle5/formal-summary.json) · [原工作簿](evidence/2026-11-09-usage-workbook-refresh/README.md)。

失败保留的正式分项包括坏选中工作表、需密码PDF、截断DOCX和坏PNG；有效版本才更新，旧意见保持原摘要。其他格式自动发现、阅读位置、删除/重命名、实际在途取消和更多失败组合仍待；完整P20开放，不以一次明确重读替代自动发现证明。[工作表换版](evidence/2026-11-10-workbook-and-unread/README.md) · [PDF](evidence/2026-11-10-pdf-and-exit/README.md) · [DOCX](evidence/2026-11-10-document-tabs-delivery/README.md) · [坏图复验](evidence/2026-11-10-verified-delivery/README.md)。

2026-11-12本批两份工作表的选择读取自然完成，未取得在途取消结果。其正常内容与意见保留已有正式观察，不替代取消或所有格式刷新证明。[本批原件](evidence/2026-11-12-cycle5-completion/summary.json)。

2026-11-12补重新读取退出路径：真实生产prepare Worker运行后，夹具父层active=false驱动清理；重新展开保留同版本和意见并完成。返回/收起出口已存在，没有为取证修改生产行为；父壳和捕获回执是夹具，正式在途取消组合保持未验。[范围](evidence/2026-11-12-cycle5-closure/summary.json)。
<!-- /task-current -->

<!-- task-current: P21 -->

### P21

2026-11-12核。文字、Office和所选视觉区域的版本意见已有正式分项。本轮699b自有DOCX以原1239字节版本提出段落意见，只有明确发送才交给Goose；实际改后1244字节内容重读后另留一条新版本意见，未加入或发送。原发送意见与新未发送意见分属各自SHA，不把文件变化改写成旧意见对应新版。4ef6正式冷读回核到原用户消息仍带原SHA、未发一条意见仍带改后SHA与原正文；未新增发送。[本轮正式证据](evidence/2026-11-12-cycle5/formal-summary.json)。

此前跨导航、所选工作簿意见冷读回、原首发前意见找回、PDF/DOCX/PNG失败保留，以及同名另存失败后原稿/意见保留的正式分项继续有效；不同格式的范围、恢复和迟到结果不能相互替代。完整P21仍开放；更多格式/区域、读取/写入及返工其他阶段取消、其他Agent及恢复组合未齐。[意见找回](evidence/2026-11-09-presend-visibility/README.md) · [PDF版本意见](evidence/2026-11-10-pdf-and-exit/README.md) · [DOCX保留](evidence/2026-11-10-document-tabs-delivery/README.md) · [同名失败及另存](evidence/2026-11-12-current-session-mcp/formal-followup-summary.json) · [完整旧进度](maintenance/2026-11-11-task-current-source/previous-progress.json)。

2026-11-12正式8c13冷读回核到原两条未发送意见及对应SHA，新增富文本工作表意见保持版本。真实返工停止后的关闭态核对确认原65字节文件保持，已发送意见留在用户消息，另三条未发送意见已保存；随后再次正常冷开，原用户消息及三条意见均真实读回，输入框空闲、零新增发送；正常退出后全部265条原生消息保持。取消发生于思考阶段，文件写入期取消仍未验。[本批原件](evidence/2026-11-12-cycle5-completion/summary.json)。

2026-11-12补真实组件/Worker取消与重新选择，8个观察点的意见路径、版本身份和正文逐字相同；取消页保留意见，表内容需明确重选后恢复。该段持久化受控，不增加正式冷恢复覆盖；既有正式版本意见证据保持。[范围](evidence/2026-11-12-cycle5-closure/summary.json)。
<!-- /task-current -->

<!-- task-current: P22 -->

### P22

**写入和读取分别核。** 11 月 20 日正式 `87ac54ec2` 在 Claude 和 Copilot 两个原对话各另存一份自有 256 MiB 文件，实际写入 59,244,544 和 62,390,272 字节后取消。终态为取消，目标和临时文件清除，原件字节、身份与修改时间保持。此前 11 月 12 日「正式写入期间取消未取得」已由这一窄例覆盖。工作表在途取消仍只核到真实 WebKit/React/Worker 解析和受控回执；未找到正式窗口的同类 **工作表** 回执，其他格式的读取取消不替代它。实际 Agent 返工、其他取消时点和并发组合继续按各自原条件判断。[正式写入两个样本](evidence/2026-11-20-cycle12-large-copy-cancel/README.md#两个原对话的正式界面在途取消) · [工作表受控解析](evidence/2026-11-12-cycle5-closure/README.md)

2026-11-11核。**正常文字返工与实际另存已有正式窄例，完整P22仍开放。** macOS正式c876的Mistral样本完成版本意见、一次返工和43字节源文件/另存副本逐字节核验；三个观察窗口与227.613秒全程分开，不作180秒内完成或性能承诺。Goose正式91dadecc的既有OpenRouter/Nemotron 3 Ultra免费模型、off样本完成60→59字节返工，发送意见与原消息保留原SHA，新稿可读；随后b40256367正式另存59字节副本并核合，这是跨批串联，未新增正文请求。本次只读核合原记录及当前改后源文件；Goose原另存记录未列副本路径，本次未重读副本，原已观察成功保留。[Mistral完整正常样本](evidence/2026-10-24-agent-acceptance/p22-formal-c876-versioned-rework-summary.json) · [Goose返工](evidence/2026-11-09-presend-visibility/real-reply-and-restore.json) · [Goose另存](evidence/2026-11-10-document-tabs-delivery/summary.json)。

选址前取消保留原稿和意见、选址中源变化拒绝且无残留、重读后78字节另存已有独立正式分项；同目标不同来源/版本忙态仅受控。读取/写入及返工其他阶段取消、其余失败、正式并发、其他格式及其他未覆盖组合仍待，不能把这些分项拼成全部旅程通过；旧失败、时间与来源限制保留，不提升整项或整家验收。[选址前取消](evidence/2026-10-24-agent-acceptance/p21-formal-c876-version-retention-cancel-summary.json) · [源变化拒绝与恢复](evidence/2026-11-09-delivery-feedback-browser/README.md) · [并发边界](evidence/2026-11-10-workbook-and-unread/README.md) · [完整历史](maintenance/2026-11-11-task-current-source/previous-progress.json)。

2026-11-12正式f44的原失败保留：沿既有Goose返工产物的自有副本另存，同名失败后源与既有目标字节不变，未发送意见仍可读；重读后新59字节副本与源SHA核合。当时成功界面仅给长路径，缺少直接打开副本入口；元数据变化还会影响版本判断，受控扩展属性反例已复现，具体是谁改变正式样本元数据仍未知。稳定内容版本及副本打开/定位随后实现，正式复验见下；不把这次文件操作当作新的Agent返工。[原失败与修复](evidence/2026-11-12-current-session-mcp/README.md)。

2026-11-12正式728d4补验：同名目标明确报告已存在，原59字节源、31字节目标和未发送意见保持。仅为自有源增加扩展属性，确认ctime改变而内容、文件身份及mtime不变；界面不重读即另存59字节副本成功。打开副本后文本编辑显示准确目标和正文，显示位置后访达选中准确副本。仅此文件交付技术样本通过，不宣称真人用时或完整P22；界面工具长时间等待不计作应用性能。[实测分项](evidence/2026-11-12-current-session-mcp/formal-followup-summary.json)。

2026-11-12正式699b新增Office实际返工链：新自有DOCX在应用内预览并提出原版本段落意见，沿既有Goose/OpenRouter/Nemotron 3 Ultra免费模型、off仅发送一次。6组实际shell工具回执成功，7条带官方用量的回复累计输入49,034、输出1,400；这是一次用户/ACP发送，不是一次模型调用。首条shell列出自有工作目录，其余显式文件操作针对该DOCX。Agent结束后旧预览自动提示变化；明确重读显示新日期，独立核合仅指定文本改变、其他结构及ZIP成员保持。实际另存副本与源逐字节相同，文本编辑打开准确目标并显示新日期。[本轮成品与工具证据](evidence/2026-11-12-cycle5/formal-summary.json)。

只替换自有已保存副本后，「打开副本」明确拒绝继续；源文件、新版本未发送意见保留。重新另存新目标后1244字节及SHA与源相同，访达实际选中准确最终副本。替换同时改变字节和文件身份，不冒称单独同身份内容变化；随后「显示位置」仅延续原警告，不计第二个独立拒绝证明。4ef6正式冷读回确认原历史、完成回复、未发一条新版本意见及off选择保留；再次选择文件仍见新日期，零新增发送。正常退出后所有原消息行、对话编号及保存选择与本轮退出基线相等，待核为零，源/最终副本SHA不变，负例副本仍保留。本轮新增这个DOCX交付样本，原稿保留指失败/取消不损坏原稿，不否认获准成功返工已改变源文件；其他 Office 格式、当批尚缺的取消时点、并发和完整 P22 仍开放，后续写入分项见本项开头。[正式分项与限制](evidence/2026-11-12-cycle5/README.md)。

2026-11-12补实际写入失败：256MiB源向独立64MiB测试卷写至65,470,464字节后失败，目标/临时文件均无残留，源与未发送意见保持；改用正常目标后268,435,456字节副本与源SHA一致。新正式8c13中另一次HFS目标以及旧版本一次本地保存都在取消生效前完成，不能计取消成功。一次新自有65字节版本意见返工在思考期间停止，界面已停止，原文件SHA不变；没有新增持久编辑调用，不能冒称写入已开始。原用户消息和三条未发送意见保持。前序正式批未取得正式界面写入期间取消成功；完整P22仍未整体验收。[本批原件](evidence/2026-11-12-cycle5-completion/summary.json)。

2026-11-12补真实后台文件写入取消：生产FileCopyJobs启动真实线程，公开状态见256MiB中的65,536字节已写，单次取消后真实终态Cancelled，目标/临时文件无残留，源SHA及版本保持；新操作完整写入成功，迟取消保持Completed。此为后台管理层/真实OS分层验证，不是正式UI/IPC时序成功。结合已有真实Agent返工、磁盘交付、失败/拒绝与恢复，按原专项及共同风险条件收口第5周期；不把两种正式未验组合增加为全周期硬门槛，也不宣布完整P22或全部Agent通过。[出口依据与原件](evidence/2026-11-12-cycle5-closure/README.md)。
<!-- /task-current -->

<!-- task-current: P11 -->

### P11

2026-12-11 修复了再次取得历史点复制结果时的回执顺序。旧实现交付回执时，这次查询仍持有原对话的临时打开预留。本机用真实消息处理器与受控协议程序，在回执唤醒瞬间确定性观察到预留未释放。修复后先释放本次预留，再交付原操作结果。同一历史点读回同一子对话，改选历史点仍精确拒绝，官方复制调用仅一次。macOS 的 42 项复制定向回归通过。完整工程检查、合入后检查和正式应用仍按实际证据记录。[修复代码](../src-tauri/src/acp_client/pump/fork.rs) · [确定性回归](../src-tauri/src/acp_client/session_fork/point_wire_tests.rs)

2026-11-12核。**699b正式版已取得所选Goose指定历史节点完整上下文分支的窄正例，P11整体仍开放。** 从自有20261109_3选择明确消息节点，官方分支得到20261112_2，保留切点前完整3条原记录（含1条用户不可见、Agent可见上下文），界面显示2条可见消息；原对话21条记录及六条未发文件意见保持。正常退出后，正式冷开分支仍只显示该前缀，原对话后续历史和意见亦读回。所选服务、Ultra免费模型/off未更换，父子保存选择核合，本样本13个工作文件哈希保持；分支不回滚工作文件。[正式分项](evidence/2026-11-12-cycle4/formal-summary.json)。

本批真实失败驱动修正：官方message_count统计用户可见条目，不能当完整记录数；官方加载可能只重排已启用扩展集合，现仅该完整集合按含重复数的无序集合比较，内层顺序、其他配置与完整历史仍严格核合。原/子前缀在加载前后复核，已创建但核验失败的真实子记录保留，不重发分支。9a旧失败及审查漏项、后续修复和正式成功分列。[修正原件](evidence/2026-11-12-cycle4/README.md)。

其他Agent历史点能力识别/选择/请求接线、未覆盖失败取消及并发组合仍开放。Goose同秒不可分辨切点、末节点或整理后缺失Agent可见上下文的前缀继续拒绝，不自行补摘要或改历史。原当前复制和Codex/Claude/Mistral接口研究不算这些路径的实际通过；当时 Mistral 的单次实测已结束。现可按第 12 周期授权续验，历史点待补条件保持。[原进度与证据](maintenance/2026-11-11-task-current-source/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: P40 -->

### P40

2026-11-12核。所选Codex官方技能停用、启用、清除偏好与只读核查的既有正式分项保留。c68本轮新增自有项目技能的审阅后位置失效：一次明确确认在配置写入前被拒，原配置字节保持；恢复技能原字节后查询仍启用，再次审阅后直接关闭，后查仍启用。零模型请求，不把确认前关闭称为在途取消或实际采用。[本轮失败/取消分项](evidence/2026-11-12-cycle4/skill-recovery-summary.json) · [既有启停/清除](evidence/2026-11-07-cycle4-management/skill-preference-clear-installed.json)。

完整发现、安装和其他来源的统一管理仍有开发缺口；Mistral管理入口及真实会话归属未落实，Goose来源枚举可能刷新到期Git插件，不能直接接成无副作用只读查询。旧Mistral一次声明/采用窄正例保持，不扩为当前Codex采用或完整管理；当前实际采用、长等待/在途取消和其他Agent仍待。NEW-24受影响发送继续暂停，Mistral 已获第 12 周期继续实测授权，其他缺账号路径逐项保留。[完整原进度与旧正反例](maintenance/2026-11-11-task-current-source/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: ARCH-35 -->

### ARCH-35

2026-11-12核。官方上下文容量、单条消息用量和累计输入/输出已接共用呈现，原详情保留；累计输入/输出分别采用官方报告，不相加冒充总值，不按字符估算、不改预算或猜费用币种。新完整报告替代旧累计提示，标准上下文更新不误擦；零与缺失分开。c68空对话0/1,000,000的正式分项保留；本轮所选Goose原对话正式显示累计输入49,537、输出1,369，累计总值明确「尚未提供」，正常退出冷开后仍如此。费用0 USD只来自官方明确单位报告，不从无单位累计字段推断。[正式分项](evidence/2026-11-12-cycle4/formal-summary.json)。

本批受影响测试、完整工程与独审通过；其他Agent、更多字段变化/缺失组合和费用完整追溯仍未全验，不宣称节省token或模型能力改善。[实现与检查](evidence/2026-11-12-cycle4/README.md) · [原进度](maintenance/2026-11-11-task-current-source/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: ARCH-36 -->

### ARCH-36

2026-11-12核。共用官方整理活动呈现、准入保护及已声明命令入口保持；本轮按四条相关官方路径复核，没有查实新的共用代码缺陷。Goose旧正式091的compact及同对话代号续接窄正例保留，当前所核手动路径返回普通文字，缺少可辨识的专用开始/终态生产者，不能以文案、用量下降或普通请求结束补造整理终态。[官方接口与实际边界](evidence/2026-11-12-cycle4/compaction-boundary.json)。

Mistral官方通过带身份的工具活动回报整理，现有共用跟踪可承接；旧实际证据仅覆盖当时所测路径，Mistral 已获第 12 周期继续实测授权。Codex/Claude所核官方版本有专用活动，Codex受NEW-24暂停发送，Claude当前可用账号/模型尚未确认。完整开始/成功/失败/取消、结果及上下文变化仍开放，条件未变不重跑Goose文字样本；不自建摘要或改写Agent历史。[原进度与旧实测](maintenance/2026-11-11-task-current-source/previous-progress.json)。

<!-- /task-current -->

<!-- task-current: NEW-29 -->

### NEW-29

2026-11-12核。共用整理/工具活动按实际连接与标识保护发送、配置、共享维护和生命周期；历史回放、终结重放及未知活动的受控保护保持，本批稳定输入完整工程通过。本轮官方接口复核未发现应新增的共用保护缺陷，也未新增真实整理请求；不能将MCP待核恢复或历史分支正例当成整理活动全项通过。[本轮边界](evidence/2026-11-12-cycle4/compaction-boundary.json)。

旧Mistral两项窄正例、另一次未完整观测的忙态配置及后续附证分别保留；旧Goosecompact/续接只有命令与结果证据，未捕获专用活动正文。完整实际活动、失败取消、断线/迟到、请求结束后仍活动及后台共享保护仍待；Goose所核路径缺专用身份/终态，Mistral 已获第 12 周期继续实测授权，Codex 受影响的发送暂停，Claude 普通对话仍待可用认证来源。继续保留原输入和暂停队列，不自动重发，不为收口降低原条件。[完整原进度](maintenance/2026-11-11-task-current-source/previous-progress.json)。

<!-- /task-current -->

## 当前分项与阶段收口证据

**普通退出时的活动确认。** 受控退出入口覆盖原本空闲、保存期间才出现登录、正在处理的对话或结果未知的原对话。三种情况都先显示当前具体事项，用户可以留在应用，或确认保存并退出。正式桌面退出与重开尚待现场复验。[退出入口](../src/components/DraftStartup.tsx) · [退出回归](../src/components/DraftStartup.test.tsx)

**第5周期已按原条件收口。** 8c13/95a5的正式功能及返工/交付证据，加上本次真实后台部分写入取消和真实Worker取消，已按原风险条件分层核对；当批两种正式窗口在途取消尚未取得正例，后续大文件写入取消见 [P22](#p22)。第6周期仍未完整通过，当前分项及接续见本页顶部。前序699b/4ef6 DOCX返工与选择器证据保留。[当前证据](evidence/2026-11-12-cycle5-completion/README.md) · [前批原件](evidence/2026-11-12-cycle5/README.md)。

**第2阶段证据已接入正常查询。** `acceptance:index`读取Mistral两处修改、Goose返工与另存两条既有资料，以及本批Goose无模型MCP生命周期，可按Agent、S5及P18/P22/P41筛选。公开证据摘要随查询核合，原成功事实与局限保留，不制造标准回执或增加整家通过数。P18/P22另已归并为状态页的唯一当前结论。定向检查、实际查询和独立复核通过；该资料归并批仅改变研发工具与文档；后续正式应用版本见页首。[本批分项](evidence/2026-11-11-mcp-lifecycle/README.md)。

**审查后可靠性批已安装。** 源码92e052a67及本批独立复核、完整工程、真实合成系统凭据、受控浏览器与正式界面范围见[本批记录](evidence/2026-11-11-reviewed-reliability/README.md)。本轮未发真实Agent请求；正式整库/备份恢复、Windows桌面及29家八项继续开放。安装清单从生成时直接gzip，重复.app候选已精确移除。

**第十五批已安装。** 受控Mac WKWebView复现旧安全策略拦截兼容音频，新策略用同一段WAV播放到结束，已核对正式程序包含该策略。Goose正式返回7项扩展配置，辅助功能树提供单独的结果提示，焦点保持「重新读取」，Escape返回原对话入口，零新模型请求。另核Mistral Vibe官方历史点分支，仅得静态证据。同一正式版重读复验中，用户撤回先前确认并更正为未听到。旁白主进程在重读前已正常退出，重读时运行的是旁白快速入门，旁白开关已恢复关闭。随后复测「全部工具」，正常旁白在读取前后运行，辅助功能树出现17项，用户听到旁白内容，具体结果播报仍待确认。该批未验真实Agent音频；最新Goose工具WAV播放及冷恢复见[第5周期分项](evidence/2026-11-12-cycle5-completion/README.md)。[第十五批证据](evidence/2026-11-11-stage2-fifteenth-batch/README.md)。

**第十四批已安装。** 本地A/B两标签正式实测，Home、End移动焦点，回车切页。关闭B后焦点直接落到A，关闭最后一页落到新空白标签，Tab都可继续。另补1280×820内容栏键盘调宽、还原和退出回焦，及Codex停用HTTP配置审阅前取消。取消后确认入口失效，原配置逐字节一致。系统缩放、动态读屏及在途配置写入取消仍待验。[第十四批证据](evidence/2026-11-10-stage2-fourteenth-batch/README.md)。

**第十三批已安装。** Mistral原历史只读预览显示当前模型Mistral Medium 3.5与High，原选择未确认时继续阻止发送。缺原推理项时零配置写入受控通过。正式Codex停用本机HTTP项完成添加、显式核查及移除，原配置逐字节恢复。没有新模型请求或连接测试项。当批未发测试消息。后续Mistral多片段正例见下，MCP连接、调用及采用仍待条件。[第十三批证据](evidence/2026-11-10-stage2-thirteenth-batch/README.md)。

**第十二批已安装。** 第十一批发现的报告回执后焦点丢失已修。正式版用键盘选范围和读取7项Goose扩展配置，回执后保留「重新读取」焦点，Tab双向回绕及Escape还原入口通过。真实长等待核查、旁白动态朗读和系统缩放仍开放。[第十二批证据](evidence/2026-11-10-stage2-twelfth-batch/README.md)。

**P18 Mistral正式多片段样本通过。** 第十三批正式版以新自有对话和现有服务发送一条Mistral Medium 3.5、High合成请求。一次官方编辑返回第3和18行两块差异，同一工具记录的两个片段均在正式界面打开。磁盘文件完整核对符合预期，仅两处标记改变。旧历史仍按原只读结论，其他P18缺项保持。[正式实测](evidence/2026-11-10-stage2-live-mistral/README.md)。

**第十一批已安装。** 正式Goose回报7项扩展配置，来源与连接状态未知。当批配置报告回执后键盘焦点丢失，Escape恢复原入口，后续修复见第十二批。另补实际公开网页读取及公开/本地标签隔离、跨对话搜索两处定位、归档与恢复，以及应用完全退出后实际点击通知定位原对话。macOS日志确认本次通知被静音，实际响铃仍待证。第7周期五家新增正式读回为0，保留各自具体原因。[第十一批证据](evidence/2026-11-10-stage2-eleventh-batch/README.md)。

**第十批已安装。** 正式Goose全部工具17项，developer范围5项，原报告归属可见。原坏PPTX现提示结构无法读取，旧画面和意见保留。正式键盘搜索通过，用户见到旁白的列表朗读，原偏好恢复。第6周期五家已查，四家正式读回原自有正文，OpenCode原目录查找失败，零发送和导入。完整项仍开放。[第十批证据](evidence/2026-11-10-stage2-tenth-batch/README.md)。

**第九批已安装。** 正式Goose返回17项工具，关闭后原对话保留。音频错误焦点和关闭标签被旧回执复活均有受控反例及修复。前版正式补PPTX保旧与合法换版、对话整理和所选当前附件ZIP。新版正式冷开时Goose只回放附件纯文本，正文可查，附件候选为空。零重发。[第九批证据](evidence/2026-11-10-stage2-ninth-batch/README.md)。

**第八批正式验收。** 39fcd882a实测Goose后台完成提醒在macOS通知中心出现，真实点击回到原对话，诊断核对系统接受及点击回调，原偏好恢复。所选未加载历史检索官方返回8段，2段匹配，打开原回复；获准的合成文本附件1/1命中1处并跳回原附件。Claude原保存选择仍不一致，多片段正式样本未取得。Mistral旧PDF原目录列表为空，Goose现有附件落盘仅保留文本，正式冷恢复未测。[第八批证据](evidence/2026-11-10-notification-and-selected-search/README.md)。

**第七批搜索、文件差异与通知跳转已收口。** 正式Goose已有对话中，已加载正文查得13处匹配并跳回原回复。自有 `p21-revision.txt` 来源定位到原步骤及同路径拟写入差异，零新正文请求。旧搜索片段和回执退役、多差异片段独立选择及替换后失效、旧通知读取或跳转失败仍消费随后点击均经受控验证。当批实际送达和点击未测，后续第八批见上。[第七批证据](evidence/2026-11-10-search-diff-notification-navigation/README.md)。

**第六批已完成并停在审阅点。** 正式Codex旧MCP清单自然到期后拦住添加，手动重核读取方式并查到同范围新报告后，旧过期提示消失，添加入口恢复，配置文件逐字节不变。迟到更新不重建已移除对话、保留旧写入结果/未知及原生通知队列保留最后一次点击均为受控验证。未执行真实删除、系统通知送达与点击。[第六批证据](evidence/2026-11-10-inventory-and-notifications/README.md)。

**同一坏图与大文本交付已正式复验。** `c3a0a0a15` 拒绝前批曾画黑的同一坏PNG，保留红图和意见，合法蓝图才采用。已有真实Goose成果卡选1,048,577字节文字，实际进入分段、翻到第二段，并完整另存逐字节核合；零新增正文。删除本地原子回滚、活动隔离和不同Agent回执只经受控检查。截图失败诊断为本机离线，正式仅已审Codex且受影响新发送仍暂停。[证据](evidence/2026-11-10-verified-delivery/README.md)。

**图片换版实测发现坏流例外；过期清单已复验。** `fc5a0cfca` 等新图实际加载和解码才换版，正式红图到合法蓝图可见且旧意见保持；特定坏PNG被本机WebKit当作成功显示黑块，该批负例未通过，后来版本的同字节复验见上。Codex旧MCP清单自然到期后，停用添加审阅明确结束；手动重核读取方式并查询后新清单及添加入口恢复，旧拒绝提示仍可见，配置文件未变。归档取消与选择标签的精确竞态仅受控。当前Mistral包有对话入口、无已确认的管理入口和会话。[证据](evidence/2026-11-10-image-and-inventory/README.md)。

**DOCX、标签关闭及Goose另存已正式分项。** `b40256367` 实际换入截断文档后重读，保留原文和意见；换成有效第二版才采用，历史意见仍带原摘要。两个自有本地标签只关闭选中的第二个，余页自动选中；附属读失败、挂起的精确竞态是受控。此前Goose实际返工的59字节文件本批另存并逐字节核合，零新增正文请求。音频兼容焦点仅受控，正式消息播放、完整P13/P16/P20/P22/P30仍开放。[证据](evidence/2026-11-10-document-tabs-delivery/README.md)。

**Goose只读技能清单有官方副作用。** 1.52.0 该查询可能触发已装Git插件自动更新，排除其他登记项目也不关闭此行为；未接成只读入口，未对正式配置运行。[官方源码边界](evidence/2026-11-10-document-tabs-delivery/README.md#技能清单接口边界)。

**PDF 换版和退出原因已正式分项。** `da2b73fec` 在自有两页PDF的第2页实测：换成需密码的文件重读，旧画面和原页意见保持；换成有效单页文件后才切到第1页，旧意见仍按原摘要和2/2页独立保留。旧工作位置恢复结果未确认时，正式界面显示具体退出原因；选择留在应用，原未知记录未改。另有同标签较晚旧回执的受控回归。完整P16/P20/P30及其他退出场景保持开放。[证据](evidence/2026-11-10-pdf-and-exit/README.md)。

**Goose HTTP MCP 已证官方隔离连接与调用。** 官方1.52.0在隔离数据下以固定回执核清初始化、工具清单和精确关闭；模拟模型另触发一次经明确临时授权的只读调用。未接入正式对话、未使用真实模型服务，未改正式配置。官方程序保存会话MCP信息，历史预览、重开及分支可能重新激活；安全接线未完成。[边界](evidence/2026-11-10-pdf-and-exit/README.md#第4周期-goose-http-mcp-技术证据)。

**工作簿保留与未读冷恢复已正式实测。** 697089225重读损坏的新选中表时保留旧表42和意见，明确选新版本另一表后才显示77，旧意见原摘要保持。Goose后台A真实回复首次冷开仍未读，打开正文后第二次冷开保持已读，B和其他对话无新增未读。Goose工具报告冷读显示7项扩展加载成功，清单另读。另存同目标冲突已明确忙碌，正式在途写入另验。[分项原件](evidence/2026-11-10-workbook-and-unread/README.md)。

**退出检查来源已缩小。** 新版实际确认来自原生检查；正式库和两份备份中的同一工作位置恢复记录已结束、结果未知且未核对。该记录会在全局活动检查之前要求确认。保留原未知，按原保护正常保存退出；进一步区分的正式提示与原记录对照已在上方记录。

**首发前意见找回已正式分项。** 91dadecc 在新对话保留区提供原对话失联时的原意见查看和复制。索引确认后才判断失联。旧版自有空稿实际留下意见并离开准备状态，新版冷开找回同一路径、原摘要和正文，切换返回仍可见。该次正文发送为零。同版再测仍在的准备对话，跨导航后明确将一条文件意见加入原输入框一次，原稿、原路径和SHA保持；旧意见仍独立，重选同目录会新建对话。另补一条Goose实际文字文件返工，明确发送保留旧SHA，落盘新内容逐字节核合，重读展示新版本。[本批证据](evidence/2026-11-09-presend-visibility/README.md)。

**元数据筛选与未读归属已补。** 旧正式版完成标题、Goose 和未分组组合、空结果、清除和返回。91dadecc 修后台保留页首次可读时误清当前页登记，旧事件及清理按原归属核对，受控28项通过。同版两条真实Goose文本请求重叠9.465秒；B可见时只标后台A，打开A读到原回复后清除，保存记录核合，原本地网页标签仍在。该批未测冷恢复，后续正式分项见上。精确可读片段先后、媒体及完整P31/P38仍开放。该批普通退出出现通用未确认提示，已取消。[范围与证据](evidence/2026-11-09-presend-visibility/README.md)。

**macOS27截图入口已取得合成像素。** 生产原生桥返回600×420 PNG，按声明sRGB逐通道匹配。初次取色夹具误差和修正回执均保留。早期公开样本触发页面结构保护，已定位拒绝分类。第十一批另获W3C公开页生产桥像素和正式标签实测；原Agent请求回传与受影响Codex权限条件仍待补。[范围与证据](evidence/2026-11-09-presend-visibility/README.md)。

**文件意见与另存失败恢复已推进。** f4593d607 修报告片段32位摘要冲突，以来源、范围和准确正文核版本，旧稿不迁移；另存明确未派写的忙态给失败终态并只释放本次退出许可。完整七项通过，前端742文件10,070项、Rust2,478项及7项既有忽略；独审后更新唯一应用，206,275项数据保持。正式自有文件在选址中A→B，旧另存0/61字节且无残留；重读B另存78字节逐字节相同，旧A意见及原SHA仍在。上批工作簿旧意见也在冷开后读回，零正文发送。该批未验真实Agent返工、正式并发忙和写入中取消；同时定位了首发前准备对话的孤立意见缺口。[本批证据](evidence/2026-11-09-delivery-feedback-browser/README.md)。

**网页撤回与本机前置已补。** 原页隐式失效时，一次性截图按原请求进入停止并等待确认；受控原响应离开发送队列但交付未确认的反例已修，定向209项通过。当前macOS27.0的真实WebKit离屏样本能检查封闭内容并拒绝其中的敏感控件；该批未取像素；后续隔离窗口生产桥取得公开页像素，正式标签与文字读取已验，沿原Agent请求的截图交付仍待。[范围与证据](evidence/2026-11-09-delivery-feedback-browser/README.md)。

**消息用量与保留工作表刷新已补正式分项。** 5785c5c2d 将官方单条用量接入共用面板，空值、零、费用来源与未知币种分开，不累计或解锁整理；新捕获先核原选表再解析，完整成功才换旧预览。工程七项完成，前端742文件10,066项、Rust2,475项及7项既有忽略，定向19项通过；两个旧读取模拟补承接参数后原断言及全量通过。一次更新206,275项数据保持。正式Goose历史报告实际显示输入5,501/输出71及缓存、耗时；自有工作簿坏首表保持，同路径第二表42→43时自动提示变更，明确读取保留第二表，旧意见仍带原SHA且未加入发送。仅初始化及原对话读取，零新增正文。完整ARCH-35、P20/P21及整理/历史分支保持开放；不计跨重启面板恢复。[本批结果](evidence/2026-11-09-usage-workbook-refresh/README.md)。

**开发空间恢复完成。** 只移除新清单内17,243个可重建编译对象/增量文件和26个空目录；两次删除窗口实测可用空间净增约35.98GiB，独审时可用约39.87GiB。源码、未提交工作、Git、正式应用、数据/配置、工具、证据及备份保留，强保护前后及日志独审通过。首次因无法写记录在删除前停止，应急8项与后续新清单分别留证，完成日志不可重跑。[清理记录](maintenance/2026-11-07-storage-recovery/README.md)。

**第4周期正式采用与恢复仍缺。** Goose既有会话的扩展清单可回退全局默认，官方增删会把活动集合写回。早期隔离预检曾遇SQLite14及未分类请求，后续已取得官方隔离初始化、工具清单、授权只读调用与精确关闭证据；该调用使用模拟模型。正式对话启用/采用、真实服务调用及历史预览/重开/分支的安全恢复仍待补。Codex技能实际采用仍受相应发送权限限制。[后续结果与原失败](evidence/2026-11-10-pdf-and-exit/README.md#第4周期-goose-http-mcp-技术证据)。

**第4周期实际配置闭环已补一项。** 正式091内Codex官方来源真实添加停用本地MCP、显式核查并移除；独立四时点对照确认其他配置未变、完整原文件恢复。类型检查、关联3文件32项及Rust离线依赖读取通过；无产品源码变更，未重跑完整七项或重装。启用、连接、调用、当前对话采用及完整P39/P41仍开放；继续核技能管理与官方整理，不重启已知会另建连接集而缺退出屏障的旧探针。[正式分项](evidence/2026-11-07-cycle4-management/README.md)。

**官方整理命令与原对话续接已补真实样本。** 正式091内Goose使用已选Ultra免费/off，新合成短对话经官方声明的compact实际完成，原对话准确答回代号；三次正文请求、0取消及0工具，保存模型核合。当前Agent保存结构保留用户原文并替换Agent可见上下文，与官方实现一致；未采整理前物理快照或typed活动正文，ARCH-36/NEW-29全条件仍开放。当时指定历史节点分支尚未接线；后续所选Goose正式分项见[P11最新结论](#p11)。官方时间截断仍有精度限制，不能用当前复制替代不可辨认节点。[分支缺口](evidence/2026-11-07-cycle4-management/p11-current-gap.json)。[实测](evidence/2026-11-07-cycle4-management/goose-compact-installed.json)。

**技能偏好清除已实装并正式验证。** 92e178423补准确路径偏好的清除与核查，重复/未知规则拒写；无偏好明确无需清除。完整七项通过（前端730文件9,891项，Rust2,442项及7项既有忽略），独审后正常退出更新唯一应用，206,275项数据记录相同，原Goose对话冷读保持。正式Codex自有技能完成无偏好不派发、停用、启用、清除和只读核查；独立四时点核合，除明确保留的空技能设置表外，其他配置值及顺序保持，技能文件不删。该批未验实际采用/调用、其他Agent或安装版失败取消组合；后续失效拒写/确认前取消见[P40最新结论](#p40)，完整项仍开放。[正式分项](evidence/2026-11-07-cycle4-management/skill-preference-clear-installed.json)。

**当前对话工具报告已实装。** a9d18cf7a新增显式读取、原请求状态检查和同连接重开保留，报告完整性/调用权限未知如实展示。完整七项通过：前端734文件9,927项、Rust2,456项及7项既有忽略。正式Goose原对话返回17项，关闭重开无新请求，三摘要原10条消息及模型/配置一致；未把清单计为完整MCP连接、采用或调用。正式发现长列表底部按钮不可见，6de9仅修窗口布局，新格式/生产包通过、其余2,336输入复用；正式1280×820展开长说明后按钮可见且关闭成功。两次安装各206,275项数据保持，重复应用精确移除。[正式分项](evidence/2026-11-07-cycle4-management/session-tools-report-installed.json)。

**11月7–8日第4周期接口核查（当时边界）。** Goose手动整理不转出带身份的完整活动，自动通知需自定义接线，且不是可用终态；共用临时提示和单条消息用量呈现已接线，不以文案或用量下降解锁。Codex历史点扩展保留整轮，但普通分支声明/成功回包不能确认切点采用，现有选择及请求接线仍缺，未启用或实测历史分支。P39/P40/P41、ARCH-36/NEW-29及P11完整条件保持开放，缺口分别归因，不再对不变条件反复探测。[接口与实现边界](evidence/2026-11-07-cycle4-management/README.md#整理活动与历史分支查明的接口边界)。

**临时提示接线与首次坏表恢复已交付。** bb098补已核官方状态的共用临时显示，原通知保留，回放/旧归属不落历史，不改变工作与权限保护；完整七项通过，前端736文件9,975项、Rust2,467项及7项既有忽略。880b补首次单表失败或取消后的同捕获目录重选；旧UI两项和解析一项真红已转绿，新前端四项及739文件10,007项通过，844项未变后端输入复用。一次更新唯一应用，206,275项安装记录保持；正式自有XLSX首表准确失败而选择器保留，改选第二表实际读出42和标记，原文件不变，零新增正文请求。原对话/免费模型/off可见。真实状态提示显示仍未取样，当批观察到message_usage仍以未知消息保留，11月9日已补专门呈现；完整生命周期及P16保持开放。[本批正式结果](evidence/2026-11-08-live-status-workbook/README.md)。

**本机故障测试条件已具备。** 用户明确当前 Farfold 内容均为开发数据，并确认清理 Farfold 对话、草稿、附件引用及待发内容，保留 Agent 程序、登录凭据、模型服务配置、源码与证据。安装版保存失败及保存期间停止改用当前 Mac 账号验证，不再等待独立账号。清理不调用会同时删程序及密钥的完整重置，也不删除外部 Agent 自己的历史；执行结果另记，授权本身不算测试通过。

**本机清理及正式存储故障分项已完成。** 关闭态事务清空168条Farfold对话索引、原草稿/附件引用/待发，40条Agent及50项其他设置逐字保持，3个分组定义保留；冷开显示0条对话。随后安装版真实SQLite写锁使保存明确失败：界面保最新稿、库保原稿；显式重试后新稿落盘，正常退出冷开仍可见。另在Copilot真实待审批期间阻住第二次保存，685毫秒内点击停止，旧请求实际取消；原草稿和旧工具未知保留、待发0项，协议仍仅1次正文请求。重新打开同一对话仍显示未确认及原稿，无自动重发。范围限SQLite忙错误，不冒称物理满盘或所有故障通过。[清理](evidence/2026-11-07-stage1-formal-acceptance/current-account-cleanup.json) · [保存失败与重试](evidence/2026-11-07-stage1-formal-acceptance/storage-failure-installed.json) · [保存期间停止](evidence/2026-11-07-stage1-formal-acceptance/stop-during-save-installed.json)

**两稿与待发完整闭环已验。** 两稿找回遇真实拒写时均保留，解锁后明确重试同一份，不增加重复副本；更新后冷开原文和设置核合。待发编辑遇拒写保留编辑文及原两项，明确保存只更新第一项；冷开仍是两条暂停，一次“继续”后按原顺序各发一次并得到准确回复，原工具结果保持，无新增工具，队列归空。[两稿](evidence/2026-11-07-stage1-formal-acceptance/retained-drafts-failure-installed.json) · [待发](evidence/2026-11-07-stage1-formal-acceptance/queue-edit-failure-installed.json)

**本批两项实际修复已正式通过。** 809bb88d5修新对话严格确认后残留空配置暂停，完成完整七项及正式首发；091fac1c7修确认回执先到、旧状态尚未消费的合法竞争，等同一现有通道交付后再执行原严格核对。受影响268项、前端724文件9,864项及格式/类型/生产包通过，Rust三项复用809未变化输入回执，独审通过。正式新A手选Ultra确认及首发成功；B11保留旧11条历史切到Ultra，真实限定命令完成，随后冷开仍是16条及Ultra/off。旧失败具体交付时序未直接记录，不把这条修复说成所有历史长等待的原因。[首发](evidence/2026-11-07-stage1-formal-acceptance/fresh-model-first-send.json) · [交付修复](evidence/2026-11-07-stage1-formal-acceptance/configuration-delivery-engineering.json) · [实际模型](evidence/2026-11-07-stage1-formal-acceptance/goose-second-model-installed.json)

**Goose指定关闭与冷恢复已补齐。** A仅一项未批准的工具请求，停止确认后只关闭A；原70字节草稿及旧结果未知保持，B在关闭后6.514秒沿原进程和连接准确完成，零取消。两端会话关闭及本机路由/工具许可释放由实际界面、协议成功时序与已审代码支持；私有聚合计数未直接量测，不宣称全部资源即时退出。后台程序按30分钟空闲策略保留，不将82秒仍在误判泄漏；后续正常退出时两旧进程组、管道及真实清理回执均收口。冷开两条共0正文、0取消、0设置请求，A原稿与未知、B全部16条历史及模型均保持。[指定关闭](evidence/2026-11-07-stage1-formal-acceptance/goose-close-installed.json)

**收口边界。** 首波整家八项仍0/3，29家全量与其他认证、永久审批等剩余组合不因本阶段收口变成通过。Kilo跨版本桌面授权、Windows runner付款/额度、旧长等待未查明的系统原因及原N/O、P18、NEW-24限制继续逐项记录；仅在相应条件可用、出现新原件或相关输入变化时重评。不再等待独立Mac账号，不新增30分钟缓存退出或每个读取时点的正式实测门槛。

**本轮开发数据已清理。** 初次清168条旧索引后，本轮新5条验收对话及其草稿、附件引用、待发也按同一明确授权清空，正式冷开0条、空输入。40条Agent及50项其他设置逐字保持，3个分组定义保留；外部Agent历史、程序、登录、服务配置、源码及证据不删。验收中的原稿和未知已先留原件及完整性通过的独立回滚库，最后的主动清理与保稿验收分开。[最终清理](evidence/2026-11-07-stage1-formal-acceptance/final-test-cleanup.json) · [最新正式复验](evidence/2026-11-07-stage1-formal-acceptance/configuration-delivery-installed.json)

较早ed50985a1只补确认失败分类，不放宽原门槛；前端724文件9,828项、Rust2,428项及7项既有忽略、其余工程检查通过。正常退出后更新唯一正式应用，206,275项关闭态数据保持。随后仅一次Goose同设置新建准备成功：原免费模型/off可见，输入合成稿后发送按钮可用，原生新对话20261107_3仍0条消息。本次没有复现前两次确认失败，不宣称已查明或修复其原因。[本批正式结果](evidence/2026-11-07-stage1-formal-acceptance/confirmation-boundary-installed.json)

较早d352批次：旧版三条自有测试连接逐条正常结束，真实结束回执、三个未知落盘及原草稿/待发保护通过，旧版随后正常保存退出。该候选经独审更新正式应用，关闭态206,275项前后相同、备份完整性通过；冷开原P02草稿、保留1份及原位置可见。当时刚进入集中正式验收，阶段尚未收口；后续结果以上文091为准。[退出原件](evidence/2026-11-07-stage1-formal-acceptance/old-exit.json) · [当时安装](evidence/2026-11-07-stage1-formal-acceptance/install.json)

首波整家八项 0/3 与当时阶段进度分列；当时依技能/MCP、资料交付和全名单的顺序推进。

Goose实验SQLite打开失败、Kilo实验临时子进程判定属于夹具调查，无法解释原正式长等待。

**第1阶段正式分项。** 三个旧未知在新版冷读均显示未确认且未自动重发。Copilot 1.0.107正式只关闭A，旧工具仍未知、A原稿保存且再次冷恢复；B限定命令在关闭前后持续运行，原连接正常完成且零取消。会话关闭和后台程序仍在分别记录，未直接读取进程内资源计数。超限PNG即使文件名为.txt仍保图片类型，发送被挡、正常退出冷开后核对仍拒绝，原附件标识和位置保持；已移除专用测试附件。[指定关闭](evidence/2026-11-07-stage1-formal-acceptance/copilot-close-installed.json) · [图片正式复验](evidence/2026-11-07-stage1-formal-acceptance/oversize-image-installed.json)

**第1阶段收口时的失败及缺项。** Goose用相同设置新开对话，官方新建及模型设置已成功，但Farfold最终确认失败，零新正文请求；2ce原因分类已正式复现一次，展开为“确认请求未成功完成”，排除本次前端忙碌/归属/回读比较等分支，调用参数/后端确切拒绝条件继续调查；此分类不能独自证明实际后端已拒绝。Kilo官方默认列表成功，打开已加入的旧自测记录时，原临时目录在系统中已不存在（errno 2），应用拒绝并保留原记录；未新建替代目录，不将此归为桌面授权失败。Kilo真实待授权终端的实际管理器组合已过，正式图形、账号授权及远端撤回另验。[目录分项](evidence/2026-11-07-stage1-formal-acceptance/kilo-original-directory-absent.json) · [终端组合](evidence/2026-11-07-stage1-formal-acceptance/kilo-pending-close-native.json)

**程序安装和选择的提交阶段。** 下载和程序检查阶段可请求取消。进入保存、正在取消或收到完成阶段后，准备页和程序管理页撤下取消。重新安装从本次准备开始，上一项迟到的进度不影响新操作。普通安装、从路径选择和从登记中选择均已用受控浏览器复验，未执行正式安装。 [安装与重试](../src/runtime/agents.install-options.test.ts) · [页面回归](../src/components/ProgramManager.selection.test.tsx)

**升级前核当前安装选择。** 用户查看后，目录在相同版本下更改了启动声明、选定值已不再可用或原条目已经撤下时，点击安装会保留原连接和设置。受控操作中，三种拒绝均未进入安装准备，原进程继续回应。有效选择仍可继续，原工作运行时仍拒绝切换，Grok 官方稳定版检查按原顺序生效。未运行线上升级。 [安装入口](../src-tauri/src/agent_install.rs) · [参数核验](../src-tauri/src/acp_client/installation_parameters.rs)

## 能力与验证范围

**API 设置中的模型测试。** 已保存服务的测试、编辑原服务时沿用已存密钥的模型读取与测试，都会带上用户查看时的服务修订。临时资料库和模拟凭据库验证：在相同模型下轮换密钥或替换地址后，旧选择不会读取替换后的密钥；显式输入新密钥的草稿直接使用输入，不读取原密钥。本批没有请求真实服务。[凭据读取](../src-tauri/src/credentials/diagnostics.rs) · [受控回归](../src-tauri/src/credentials/tests/diagnostic_revision_tests.rs)

逐项要求、原成功/失败/未测及配置见[151项参考](agent-access-requirements.md)。第1阶段按共用实现及当时可执行范围收口。第4周期已有交付分项，第5周期按原专项与风险覆盖收口，第6周期关键接入补强已实装，fast-agent/Mistral各有一次正式网页结果；fast-agent 的历史工具和图片已修并正式复验，已委托命令的实际停止正例与自管工作、工具终态余项见 [ARCH-44](#arch-44)，第7周期搜索/整理/导出已补正式分项；各P项/Agent及未覆盖组合仍保持原结论。第3阶段已有Windows定向和长期运行的前置分项，第4阶段原逐家缺项按历史原件保留，当前接续见[现行产品验收](#现行产品验收)。公开交付待用户认可能力。

**普通服务编辑的并发保存。** 受控操作从服务列表编辑原草稿，再从 Agent 准备入口给同一服务改名并新增模型。原草稿返回保存时会保留用户输入并显示变化，从列表重新打开可见刚确认的模型和名称。本批验证限设置页面和既有保存条件，未操作真实服务配置。[服务编辑](../src/components/CredentialSettings.tsx) · [双入口回归](../src/components/CredentialSettings.lifecycle.test.tsx)

| 范围                            | 已实现或已验证                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 仍未完成或未验证                                                                                                                                     |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 首发接入与历史 S3               | [29家证据及缺项台账](evidence/2026-11-06-cycle-01/agent-conditions.json)有6家所选历史组合的窄证，配置、历史、审批、停止及未知保护另有分项。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 第 12 周期整家 0/21 为[历史结果](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json)；当前范围见[现行验收](#现行产品验收)。             |
| NEW-24 / P08权限                | 已补作用时点说明及已识别命令的发送保护。官方连接已有零发送的文件范围、工具网络、审批与冷恢复分项。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 同一官方连接的普通发送、实际工作中的文件与网络权限及恢复仍待实测。受影响的新真实发送继续暂停。                                                       |
| P01草稿与P12查找                | [P01 草稿与存储结论](#p01)。P12既有70处、01/64及回绕所选分项保留。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | P01 的剩余分项见[当前结论](#p01)。P12全语料、其他对象及压力路径仍开放。                                                                              |
| P11 / ARCH-33上下文复制         | 完整当前复制保留；699b正式从所选Goose历史节点得到完整3条原记录/2条可见消息的新分支，父子冷读回及原意见保留见[唯一当前结论](#p11)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 其他Agent历史点接线、回退/检查点恢复、不可辨认切点及未覆盖失败/取消组合仍开放；不把当前复制算指定节点完成。                                          |
| P13 / ARCH-49媒体与资源         | 共用显式展开、字节/实例预算、隐藏退役、传输/消费及选定图片/音频格式保护已实装；短AAC/FLAC显式兼容播放已实装。第十五批修复兼容音频的媒体策略拦截，受控WKWebView播放结束。 本批已补真实Goose工具WAV播放至结束及冷恢复，见[原件](evidence/2026-11-12-cycle5-completion/summary.json)。16ee另修Mistral结构化PNG，正式零发送冷开可展开图片并导出相同字节；fast实时PNG及ee4c普通冷开工具/图片均已有正式正例，见[当前P27](#p27)。[最新图片证据](evidence/2026-11-13-cycle7/mistral-media-summary.json)。e32另补只读媒体及带入工具显示，受控双浏览器验证通过，正式只读文字搜索通过，未加入图片预览仍待正式样本。[本批边界](evidence/2026-11-13-cycle7/preview-media-summary.json)。 | 其他Agent真实返回消息、未覆盖动画/播放、未覆盖格式/轨道/布局、实际解码/传输内存、多Agent长期负载仍开放；旧极短音频播放失败保留。                     |
| P16 / P20 / P21 / P22资料与返工 | Office/PDF有限预览、版本意见、工作簿失败重选及文字返工已有分项；699b新增最小DOCX实际返工、自动变化提示、重读、另存打开及外改副本拒绝/新副本恢复定位。各项见[P16](#p16)、[P20](#p20)、[P21](#p21)、[P22](#p22)。                                                                                                                                                                                                                                                                                                                                                                                                                                                             | PPTX仍为部分预览；更多Office保真、其他格式/区域、实际在途取消和并发组合未齐，音频真实来源另见P13；不提升整项。                                       |
| P18工具/差异与任务来源          | [唯一当前结论](#p18)。实际差异、工具失败、审批拒绝与冷恢复分别按原件范围记录。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 原未知对象、失败与未覆盖组合见P18；完整项开放。                                                                                                      |
| P27 / P30网页                   | 多标签及逐页记住公开网址已有正式分项，撤回有受控回归。macOS生产桥已在隔离窗口取得W3C公开页600×420像素；正式应用已验公开页文字读取、公开/本地标签切换及精确关闭。[第十一批分项](evidence/2026-11-10-stage2-eleventh-batch/README.md)。                                                                                                                                                                                                                                                                                                                                                                                                                                       | Goose同请求截图及撤回已有本批窄例，最新范围见P25/P27/P30；敏感场景及其他Agent仍待，Codex新发送沿NEW-24暂停。                                         |
| P31 / P38整理与未读             | 元数据组合筛选及单一「新回复」筛选有正式分项。Goose并发文本中仅后台A有未读，打开正文后清除并落盘。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Goose文本两次冷开已有正式窄例；后台完成通知实际送达和点击已补，其他提醒、媒体及整理组合仍待。                                                        |
| P32搜索                         | 已加载正文、所选未加载官方历史及附件文字分层搜索已实现，d503所选官方历史/PDF分项保留。ef788与343所选已加载查询64均为1匹配/1来源，尾64完整可见；R2所选实际独立复核通过。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 旧36底缘裁切记录保留；正式压力、完整来源范围/冷恢复仍未齐；不证明历史字节、全部正文或Agent消费，不是持久全文索引，完整P32开放。                      |
| P35导出                         | 前序分项保留；a96实际1 GiB在途取消、双版本逐字节和文件变更拒绝，485独立测试卷写满终态失败无残留。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 其他历史字节、附件完整归档、快速选择提示正式复现及Windows待验；旧失败保留，完整P35开放。                                                             |
| P39 清单与报告                  | 所选Codex技能、Goose工具/扩展报告、范围与焦点有正式分项；本轮失效拒写后重新查询及额外工具变化报告见[唯一当前结论](#p39)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 其他Agent、完整性、长等待与在途取消组合仍未齐；准确结果句读屏见P45。                                                                                 |
| P40 技能管理                    | 所选Codex正式启停/清除偏好保留；本轮准确对象失效拒写、恢复后查询及确认前取消通过，见[唯一当前结论](#p40)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 发现/安装和其他来源管理仍有开发缺口；当前实际采用、在途取消及其他Agent验证仍开放。                                                                   |
| P41 MCP管理                     | 正式真实调用、迟到/冷启动恢复与699b外部变化审阅接纳、重开和撤回按[唯一当前结论](#p41)分项记录。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 程序型/凭据HTTP及更广配置接纳等开发、回执丢失/在途取消等实测仍待；其他Agent不随代表样本通过。                                                        |
| P45 键盘与读屏                  | 所选搜索、导出、工作树、准备页和预览路径有正式键盘分项。报告回执后焦点及网页关闭后焦点已修并正式验证，1280×820内容栏调宽和恢复已验。e1762610b动态提示已进入辅助功能树。[搜索键盘](evidence/2026-11-10-stage2-tenth-batch/README.md) · [导出与工作树](evidence/2026-11-03-conversation-controls/control-formal-summary.json) · [准备页](evidence/2026-11-05-reliability-stage/formal-summary.md) · [报告焦点](evidence/2026-11-10-stage2-twelfth-batch/README.md) · [网页焦点与调宽](evidence/2026-11-10-stage2-fourteenth-batch/README.md) · [旁白更正与复测](evidence/2026-11-11-stage2-fifteenth-batch/README.md)。                                                       | 用户撤回首次听到确认；后续正常旁白有语音活动且用户听到内容，具体结果句仍未确认。动态播报、真实长等待、其他关键路径读屏、系统缩放及完整支持尺寸仍缺。 |
| NEW-29 / P48及日常维护          | 共用整理活动保护与官方接口边界见[NEW-29](#new-29)；后台/冷启动完成提醒已实际点击，归档及恢复分项保留。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 完整整理生命周期与保护实测、实际响铃及其他提醒组合仍未齐；具体接口/账号/授权限制单列。                                                               |
| H13–H17并行工作位置             | 创建、接入、归档、删除、独立恢复与原缺陷复验已有正式分项。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 共享文件/配置/依赖/端口影响、完整恢复及未知收尾仍须保护；不承诺文件系统沙箱或自动合并。                                                              |
| L / N长期使用及Windows          | 共用代码、平台适配、Windows固定版本CI和原生定向样本已有证据。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 长历史、多任务、休眠/断网和Windows完整用户环境仍待；当前安装任务受付款或额度限制。                                                                   |

**删除密钥前核实原选择。** 受控配置库和内存凭据库验证，显示删除确认以后再轮换密钥、改名或更换供应方，旧确认均不会清除新密钥或设置。重新核对当前项目可删除，原删除过程遇到凭据库失败仍可重试。未动用真实密钥或正式应用。[删除处理](../src-tauri/src/credentials/deletion.rs) · [受控回归](../src-tauri/src/credentials/tests/deletion_revision_tests.rs)

## 未解决问题与执行边界

- **第2阶段剩余开发与验证。** 所选Goose历史点已有正式窄例；其他Agent节点接线、程序型/凭据MCP及更广设置接纳、技能发现/安装/来源管理仍有产品开发工作，不能统称只差实测。回执丢失、在途取消和完整整理活动仍待按对应接口验证。一次编辑多片段已有正式Mistral正例，其他P18原条件保持。已有真实Goose工具WAV播放/冷恢复分项，其他媒体及Agent仍按P13保留缺项。Goose及fast-agent已取得同一工具调用的正式PNG回传；Mistral真实调用取得PNG，显示缺陷已修并正式冷开/导出核合；fast-agent冷开工具/图片已通过官方只读补充修复并正式复验。其他Agent接通及更广许可条件仍待。Goose工具报告重读保留辅助功能树和焦点结果，动态读屏按用户指令暂缓；所选系统缩放已有本批正式窄例，完整范围仍待。前序屏幕共享静音属于旧失败。随后网页审批、提问和连接中断各有一次正式响铃及点击定位，其他通知组合继续按 P47 核验。第 6–7 周期已按阶段范围收口，各条目余项依原条件跟踪。[现场听音](evidence/2026-11-15-cycle7-p47-hearing/README.md)

- **第5周期出口及未覆盖组合。** 已按原专项和共同风险条件收口，保留既有真实音频、Office、返工、交付、后台写入及线程取消证据。第 12 周期已在正式界面补验两份 256 MiB 文件的写入中取消，范围见回执。工作表读取中取消及其他 Agent、格式和平台缺项按原条件跟踪。 [收口依据](evidence/2026-11-12-cycle5-closure/README.md) · [正式写入取消](evidence/2026-11-20-cycle12-large-copy-cancel/README.md#两个原对话的正式界面在途取消)

- **更新下载无响应。** 用户确认安装后，更新复查、连接和连续收不到数据各有 30 秒期限。持续收到内容的慢速下载可继续，签名验证和安装仍等待实际结果。本机回环验证了无首包、部分数据后停顿及持续慢速三种情况。公开更新渠道和正式替换未执行。

- **本轮具体外部条件。** NEW-24受影响的Codex等新发送继续暂停；Mistral 已获后续真实验收授权，前台停止和冷续答分项有证。Claude 独立测试已获小米 Messages 实答，旧官方组件的托管对话在凭据交接时失败。官方 0.109.1 的受控双实例模型列表已核凭据隔离，真实 Messages 仍未到达，托管选择保持关闭。[新版受控回执](evidence/2026-11-22-cycle12-official-return/README.md#claude-官方-messages-凭据交接)。所核Goose手动整理路径缺专用活动身份/终态；不通过重复文字样本或自建摘要补足。Windows额度、Kilo跨版本授权及未知系统原因按原项保留，只阻塞对应路径。[本批证据](evidence/2026-11-17-cycle12-models-and-sigit/README.md)

- **H05 诊断复核。** 2026-12-09 应用版本相同的候选可在诊断预览中通过系统平台及当前可读应用文件的摘要区分。受控回归将导出 ZIP 的摘要与同一程序文件独立比较，并核对私有路径与原内容排除。沿用用户预览和本地保存，正式应用待复验。[诊断测试](../src-tauri/src/diagnostics.rs)

- **本机开发环境**：11/4在macOS27.0、Apple M6、16GiB机器上按锁文件恢复依赖及编译缓存，环境恢复当次完整七项均自然0：前端704文件9450项、Rust2335通过/6既有忽略。8ac6dcb09批次七项为721文件9,639前端项、Rust2,403通过/7忽略，当前工程见页首。额外arm64开发程序构建及Vite页面/入口HTTP200通过并关闭。2260份所列源码与锁文件、Windows冻结候选、六份原始清理回执和正式程序摘要保持；该环境恢复步骤未替换正式应用、启动真实Agent或执行Windows；后续安装与Windows实测另记在本页开头。[恢复与检查证据](evidence/2026-11-04-development-environment-restoration/README.md)。这不改写安装版或Windows的原验证范围；11/3首次依赖缺失原因仍未知，11/4迁移清理另有明确记录。
- **认证与服务续验。** Autohand 和 Grok Build 沿原服务已有实答及冷续答。Amp 官方账号与 MiMo 已实测，显式模型续答及未映射旧线程带入依赖官方。MiniMax 小米服务已实答，旧 M2.7 仍待原账号和原服务额度。Gemini CLI 与 Antigravity 按用户要求暂缓，Nova 和 DimCode 已移出首发。旧认证负例按原对象保留。[认证最新结论](#arch-08) · [旧配置读取](evidence/2026-10-24-agent-acceptance/existing-config-results-summary.json) · [Amp 旧未知请求](evidence/2026-10-24-agent-acceptance/amp-formal-c876-ack-summary.json)
- **旧失败与未知**：siGit、Droid、MiniMax、Kimchi/Amp等未知，以及Kimi/Goose回答、Kilo文件缺LF、Qoder冷开失败等原记录保持；新安装、进程存活或正常退出都不补终态。已核错误只按证据归因，额度文字、握手超时、默认OpenCode初始化及历史自动重开请求者仍有未知。
- **官方契约与版本。** 当前首发中 Antigravity 和 Devin 的具体回调路由仍缺证，Grok 1.0.46 发行与公开源码映射未齐。Nova、DimCode、Factory Droid 和 Poolside 的原调查随历史保留。已实测的 fast-agent 委托终端与 Cursor 前台停止分别见 [ARCH-44](#arch-44)。
- **Windows验证边界**：最新固定2e完整CI41931045918已取得2391/0/75、前端9506/3跳过、NSIS构建与聚合成功；原17失败名同轮17/17通过。固定b714新增MCP/队列范围另有18后端与15前端定向通过，均非Windows实际安装或用户流程。原69完整2389/2/75及更早72/26/17失败材料保留为历史，不能反称其当时成功，也不继续作当前待修数量；随后559定向41980895597原生30/前端20通过；5b9安装解析修复运行41984263036未获runner，用户选择先推进独立工作。844及后续批次按各自范围完成本机验证；本批未重派Windows安装任务。固定候选及原生复验的版本、失败与后续通过见[归档中的Windows记录](archive/2026-11-09-progress-alignment/status-history.md#windows-创建eof-与恢复包定向核验)。
- **安装更新前的活动核对。** 更新界面在保存草稿前后各核一次当前活动。受控回归覆盖未在当前清单显示的登录、保存期间开始的登录及保存期间结果转为未知的原对话，均保留候选且不请求安装。空闲时可请求安装，已安装等待重启的候选仍可重试。正式程序替换及重启尚待实测。[安装入口](../src/components/UpdateDialog.tsx) · [受控回归](../src/components/UpdateDialog.test.tsx)
- **发现的本机程序与正常退出。** 用户从准备页连接已发现的程序时，Farfold 在版本检查和保存登记全部结束前等待，开始更新、清除或安静退出后也会拒绝新登记。受控原生命令使用临时可执行程序和 SQLite 复验：关闭请求观察者后，原检查完成才允许继续；没有调用模型。正式应用待复验。
- **数据与更新**：保留历史、草稿、附件、未知请求、证据与备份；每次更新重新核活动工作、正常退出和新基线。206的P35/P40分项、ef788首次失败/正例与343 R2安装/实际观察分开。关闭态清单不延伸到启动后，正常退出不补停止。原冻结回执中的要求文件属于检查当时输入，后续进度文档另核，不称最终文档重跑七项；不以新快照覆盖旧数据。
- **更新包复核。** 2026-12-09 已有更新入口在下载前重新核对用户刚确认的同一更新包及签名有效期。受控对照中同版本换包、更新说明变化或原签名过期均要求重新检查，过往可重启与失败保护继续通过。验证限本机工程回归，未连接公开更新渠道或实际安装。[更新实现和测试](../src-tauri/src/managed_update.rs)
- **现行范围。** [首发目录 21 家](agent-first-release.md#当前保留的-21-项)按接入路径验证正式可用范围，151 条原始条件和历次 S1–S8 记录保留。既有六旅程和另一台 Mac 验收门槛维持撤销。签名、公证、公开分发/更新渠道仍后置；LifeModel 真实采集/注入及编辑器等边界见产品契约。

2026-12-09 现有安装路径在改变应用前检查文件保存及对话导出。已有的文件和导出准备、仍在写入或结果未确认都保持原状态，等待核对。安装已完成等待重启时仍拒绝新文件保存，同时允许退出接手自己的保存检查。受控 macOS 工程测试覆盖文件与导出预约、未知结果和原文件；正式更新未执行。[安装及文件检查](../src-tauri/src/managed_update.rs)

**程序管理的取消操作。** 官方程序检查和新对话接法选择在等待期间显示进度，真正的程序安装仍可取消。迟到的普通安装取消保留独立依赖安装，依赖安装仍可从自己的入口取消。已用受控浏览器操作和生产任务状态逻辑复验，正式安装及各安装阶段的清理另验。 [页面回归](../src/components/ProgramManager.selection.test.tsx) · [安装任务回归](../src-tauri/src/install_job.rs)

## 第 12 周期待配合

Autohand 前台子进程及工具终态、Copilot、Cursor 与 Kilo 工具终态、Claude 原 Bash 成品位置、Dirac 正文和撤回、Cline 精确目录列表及结构化产物与持久规则、OpenCode 精确后台停止、Pi 网页工具和回执、Qoder 默认历史位置与实时工具终态、MiniMax 冷续答结束延迟，以及 Amp 显式模型及未映射线程均列有[官方复验条件](evidence/2026-11-18-cycle12-copilot-grok/README.md#等待官方的条件)。CodeBuddy 的原目录验收及余项见下。 Autohand 0.9.12 的发布源码已核。仍缺原工具的明确中止回执及正式子进程回收。[新版复核](evidence/2026-11-22-cycle12-official-return/README.md#autohand-停止回执)

2026-11-17 用户允许 CodeBuddy 在独立样本采用 Hy4 / On、MiniMax 用小米 MiMo 首答及原配置续答，并授权继续 Mistral Vibe 实测。MiniMax 与 Mistral 已有实答。旧 MiniMax M2.7 无额度，保留旧会话原配置，恢复额度后再验。siGit 已按用户决定移出首发。

- **CodeBuddy**。正式 `6ca11aa5a` 修复原目录同值选模漏发设置。本机 2.184.0 原目录实答 Hy4 / On，同原对话切到免费 Flash，再切回后冷开续答实际仍走 Hy4 / On。冷开续问的正文先返回，厂商周期总结使整轮又等约 130 秒才结束。原目录两条标准 Hy4 / On 前台同时运行时只停 A，A Shell 及子进程退出，B 按原请求完成。冷开 A 保留原步骤中止状态，零自动执行；手动续答仍走 Hy4 / On。旧 `hy4-preview-f / High`、后台及其他原条件继续。 [双任务与冷续答](evidence/2026-11-18-cycle12-codebuddy-registry-stop/README.md) · [原目录正式实测](evidence/2026-11-18-cycle12-codebuddy-registry-model/README.md) · [独立入口对照](evidence/2026-11-18-cycle12-codebuddy-hy4-official-launch/README.md)
- **Kilo**。当前正式 7.8.1 实时与冷开都未在原步骤摘要显示中止。现行目录 7.8.27 的工具映射仍把同类完成记录映射为 `completed`。等同一工具的可归属失败或中止信号，再复验两种界面呈现。 [正式实测](evidence/2026-11-18-cycle12-kilo-stop-display/README.md)

- **Mistral Vibe**。原运行命令在连接丢失后继续，重开未结束对话会触发厂商再次推理。受影响样本保留草稿、待发和未知结果。等官方无副作用的原历史读取、或可先结束原工作再安全重连的入口，以及可核对的原工具终态。 [正式证据及复验条件](evidence/2026-11-20-cycle12-mistral-queue-recovery/README.md#官方入口与复验条件)
- **Codex**。旧正式 1.13.1 可启动并有工作区可写的既有实答。新版官方 0.171.0 的独立只读实答和正式模型准备页零发送检查均有证。正常新建的 App Server 对话已零发送实证同原 ID 的实际文件范围、工具网络、审批和冷恢复。NEW-24 仍需该接法的普通发送、实际工作中的权限与恢复。已有三次单项许可均已用，包括 11 月 21 日旧正式入口、随后未收到实答的一次尝试及 11 月 22 日官方独立短测。失败尝试的厂商接纳和用量未知。未扩大单次授权，新的受影响真实发送继续暂停。 [现行结论](#arch-08) · [2.9.0 源码核对](evidence/2026-11-22-cycle12-official-return/README.md#codex-官方只读预设复核) · [官方接口复核](evidence/2026-11-19-cycle12-official-route-recheck/README.md#codex-的-new-24-发送保护)
- **Claude Code**。Farfold 独立小米 Messages 测试已有实答。官方 0.109.1 的跟进只证明分开的合成凭据分别用于模型列表。实际 Messages 交接与服务隔离未验，统一 API 保持关闭。Claude 订阅与 Console 的正式终端启动、取消和回原草稿已验。两种真实登录及来源仍待用户在对应官方入口完成。 [正式复验](evidence/2026-11-22-cycle12-official-return/README.md#claude-官方终端取消)
- **Gemini CLI 与 Antigravity**。保持暂缓，后续恢复该验收时由用户本人完成官方登录。

[C12 逐家验收表](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json) · [本批断线与待发](evidence/2026-11-19-cycle12-disconnect-pair-queue/README.md) · [后台停止和冷回读](evidence/2026-11-19-cycle12-official-background-stop/README.md)

**H05 重复导出。** 原诊断 ZIP 移出后，在有效预览内重试会恢复同一已审阅内容。原位置已有其他文件时会要求重新准备预览，并保留替换件。本机临时目录读取 ZIP 原说明及比对同大小替换件，正式应用待复验。[诊断测试](../src-tauri/src/diagnostics.rs)

2026-12-09 设置诊断从允许显示的项目读取，草稿等私有记录不扫描。遇到无关旧设置无法读取时，仍可预览及导出诊断。隔离 SQLite 复现原失败，候选实际写 ZIP 并读回两项允许的设置，原草稿及坏值保留。对话诊断直接限于总数和归档数，旧模型配置无法解码仍可导出准确计数。Agent 摘要只读来源、是否有命令及连接回执有效性。隔离 SQLite 旧启动参数及环境不能读取时，实际 ZIP 仍包含准确摘要，原行保持；正式应用待测。[诊断导出回归](../src-tauri/src/diagnostics.rs)

**程序配置变更与多条连接。** 同一 Agent 的任一连接仍有工作、登录操作、未确认的打开结果或未归属消息时，整次变更返回，其他已打开的连接仍可继续。受控双进程样本四种阻塞均保留两边的后续回应，全部空闲时才结束本次选中的两条连接。其他 Agent 和候选检查连接在五个样本内均保留，真实 Agent 的组合按原范围另验。 [连接释放](../src-tauri/src/acp_client/connection_control.rs) · [并行工作回归](../src-tauri/src/acp_client/lifecycle.rs)

## 历史、原件与维护

本次移出的历史进展与旧基线表已逐字保存在[2026-11-09对齐归档](archive/2026-11-09-progress-alignment/INDEX.md)。上次整理前155510字节状态原件及5082字节计划原件逐字保存在[2026-10-30对齐归档](archive/2026-10-30-progress-alignment/INDEX.md)，摘要与保护核对见[当次回执](evidence/2026-10-30-progress-alignment/verification.json)。累计日志、各次安装、原失败和超窗完整保留，快照无调度权；旧相对链接按原位置解析。

更早入口见[2026-10-20快照](archive/2026-10-20-before-next-resource-stage/INDEX.md)、[2026-10-17归档](archive/2026-10-17-documentation-alignment/INDEX.md)及[证据目录](evidence/README.md)。当前任务要求按ID读取，执行安排只在[活动计划](../plans/agent-access.md)；参考和交接不另设队列。
