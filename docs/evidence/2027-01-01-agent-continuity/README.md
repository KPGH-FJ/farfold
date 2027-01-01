# 已有 Agent 接入与工作延续

2027-01-01 · 第二阶段缺口复核。以主线 `ff392b7f7`、[在研 #256](https://github.com/KPGH-FJ/farfold/pull/256) 的 `27b43ac1c` 和当日[官方目录](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json)为准。本次核源码、受控反例及已有回执，未新增安装或真实请求。

**首发要求每个平台的七家 Agent 各有一种用户能自行取得、手动选择并完成真实任务的接法。** 沿用[共用场景](../../specs/infra-journeys.md#ac-alpha-02)和[原放行条件](../../development-delivery.md#首版阻断条件)。已开放、已承诺或受本次变更影响的入口都须验。误发、串号、误报成功或失控执行会阻断所有受影响路径。任一家缺合格路径，该端不能放行。外部历史按接法验，普通追问和重启续做仍须保留。

## 八项缺口

| 用户动作     | 首发必须开发                                                                                                                                 | 沿用已有实现，只补实测                                                                                                                                                                |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ① 发现程序   | 首次接入发现多份 Codex 时，让用户选定程序并复核路径。确需另装时补原因、归属、位置、预计空间和可清理范围，装后可查实际占用。                  | [本机扫描](../../../src-tauri/src/agent_discovery.rs)已覆盖 OpenCode 和 Codex 底层程序。核所选安装、只补缺失组件、取消返回及零重复下载。                                              |
| ② 建立连接   | 下载前说明已知的不兼容，保留旧选择。MiniMax 和 Copilot 只补首发实际依赖的接法，见下表。                                                      | [已有登记](../../../src/runtime/agents.ts)按需连接。核程序、组件及实际运行版本，验证空闲重连和并行隔离，不接管原窗口。                                                                |
| ③ 沿用账号   | 无独立开发。身份变化后的历史保护并入④。                                                                                                      | [有效登录](../../status.md#arch-08)免重复准备，失效或取消可回原稿。分验账号、服务和付费来源，跨家复用并入 [G3](../../status.md#new-32)。                                              |
| ④ 带入对话   | 账号、凭据或程序变化时废弃旧列表、勾选、分页和预览，拒绝迟到结果。提交前复核原标识与目录。补 Cursor 预览和 MiniMax 限制提示。                | 用户主动[查找、预览、加入](../../../src-tauri/src/acp_client/session_discovery.rs)。用原 Agent 创建且从未加入的获准样本核首次带入、重复查找不产生副本、换号后须重查。按标识读取单列。 |
| ⑤ 继续原工作 | 无独立开发。复用[恢复](../../../src/runtime/session_recovery.ts)与[配置漂移保护](../../../src/runtime/saved_configuration_restore.test.ts)。 | 分验已有工作重开与外部原号续答。核账号、服务、目录、模型、权限和依赖前文的真实回答。正文不全只展示可信范围，身份或配置不明不续发。                                                    |
| ⑥ 更新版本   | 外部程序沿原方式更新。另装受管版本并改选须单独说明和确认，复用①的安装说明。                                                                  | 核普通重连时 Farfold 未发起升级。另验厂商自更新或缓存切换后重连、受管更新失败保留原选择。                                                                                             |
| ⑦ 识别能力   | 无独立开发。复用[会话配置](../../../src/runtime/session_configuration.ts)，版本准入归②。                                                     | 核版本变化后的选项刷新和实际生效。模型消失或权限变化时保留原稿、阻止误发。已开放的[工具和技能](../../specs/conversation-continuity.md#ac-tools-01)另验。                              |
| ⑧ 异常与移除 | 仅移除接入后，主动重加时可重验并选回保留的受管程序，须重新授权。                                                                             | 核[移除保护](../../status.md#h04)。运行、待审批或结果未知时禁止破坏性变更，停止后无迟写，未知不重发。空闲移除撤销授权，保留程序、配置及历史，再次发现不自动接入。                     |

**可后置。** 其余五家的自动扫描按需扩展。先核官方启动方式与安全条件，若确认能复用却被迫另装，该接法须先修复。后台全量同步、跨 Agent 迁移、自动升级中心及尚未承诺的新交互不计首发。保留已有接法与安全限制。

### 改动依据

- **程序与安装。** [多份 Codex 的既有测试](../../../src-tauri/src/agent_catalog/local_scan_tests.rs#L135)断言首次接入不返回备选。[程序管理](../../../src/components/ProgramManager.tsx#L454)在移除接入后禁选保留的程序，[切换接口](../../../src-tauri/src/installations.rs#L653)也要求先添加。[更新按钮](../../../src/components/ProgramManager.tsx#L652)可走[另装流程](../../../src/runtime/agents.ts#L1294)。[下载量](../../../src-tauri/src/install_job.rs#L225)不能代替安装占用，须区分[共享 Node](https://github.com/KPGH-FJ/farfold/blob/27b43ac1cec8d956e86b9fd6eaa83c59f98694d9/src-tauri/src/node_runtime.rs#L359) 和本次新增文件。
- **身份与历史。** [换号处理](../../../src/components/ImportConversations.tsx#L345)撤销预览，旧列表仍可[发起加入](../../../src/components/ImportConversations.tsx#L737)。模拟换号、换凭据或换程序后，旧勾选仍可进入新身份下的预览和提交接口。未证实真实跨账号读取或写入。[Copilot 旧样本](../2026-11-06-phase1-copilot-list/README.md)此前已加入，后续[索引从零变一](../2026-11-16-cycle12-eight-check/README.md)也不能证明首次带入。
- **版本与能力。** [同一 Copilot 登记](../2026-11-18-cycle12-copilot-grok/README.md)曾先后运行 1.0.112、1.0.114。[厂商缓存](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference#pinning-the-cli-version)可改变实际运行版本。分别核安装版本、进程实报和能力变化，复用[版本切换](../../status.md#之前的版本与实测)与 [Goose 更新](../2026-11-15-cycle7-goose-retest/README.md)的适用分项。

## 七家已有证据的边界

[在研候选的复核原件](https://github.com/KPGH-FJ/farfold/blob/27b43ac1cec8d956e86b9fd6eaa83c59f98694d9/docs/evidence/2026-12-31-alpha/README.md#首发七家实证)记录的是 **macOS 旧包 `c29f8d778` 手选 6/7**，其中三家沿用有效分项。下表的版本限制来自源码与目录对照，未对新版执行安装测试。现版外部对话从首次加入到原号续答仍缺完整证据，详见[旧样本来源](../2026-11-15-cycle12-continuation/acceptance-roster.json)。

| Agent              | Mac 旧包已核范围                         | 目录版本      | 首发处理及证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | ---------------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code        | 0.113.0，自配 Messages                   | 0.120.1       | 补验拟发版本及原服务。[原目录命中已加入项](../2026-11-20-cycle12-native-entry/README.md)，订阅和首次带入另核。                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Codex              | 0.172.0，App Server 受限只读             | 适配器 2.18.0 | 补①多份选择。[独立目录](../2026-11-22-cycle12-codex-daily-storage/README.md)续答不能代证默认目录历史或 ACP 接法。保留 NEW-24 限制。                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| GitHub Copilot CLI | 运行实报 1.0.129，SDK 指定服务文字路径   | 1.0.129       | [程序核验](../../../src-tauri/src/acp_client/recipes.rs#L37)仅接受 1.0.89 和 Mac ARM 的 1.0.112。[测试](https://github.com/KPGH-FJ/farfold/blob/27b43ac1cec8d956e86b9fd6eaa83c59f98694d9/src-tauri/src/auth/copilot_tests.rs#L602)用 1.0.112 模拟安装，握手可报 1.0.129。若沿用 [Mac ARM SDK](../../../src-tauri/src/acp_client/copilot_sdk/launch.rs#L49)，须补 1.0.129 新装包的校验与适配。Windows 另核普通接法。[普通 ACP](../2026-11-20-cycle12-copilot-additional-directory-pagination/README.md) 与 [SDK 历史](../../../src/runtime/r5_program_strings.ts#L15)分开。 |
| OpenCode           | 2.2.7，指定服务、原号续答                | 2.7.0         | 补验已有安装免重复下载及新版。区分普通直连与[指定服务的原生程序限制](https://github.com/KPGH-FJ/farfold/blob/27b43ac1cec8d956e86b9fd6eaa83c59f98694d9/src-tauri/src/acp_client/service_config/opencode.rs#L18)。[已收录对话续问](../2026-11-15-cycle7-acceptance/README.md)未覆盖首次带入。                                                                                                                                                                                                                                                                                |
| Cursor CLI         | 2026.11.13，拒绝命令重开误报成功，未计入 | 2026.12.29    | [正式重开保护](https://github.com/KPGH-FJ/farfold/blob/27b43ac1cec8d956e86b9fd6eaa83c59f98694d9/src-tauri/src/acp_client/live_status.rs#L242)已在候选。模拟[预览](../../../src/components/HistoryPreviewBody.tsx#L53)仍显示成功。用[原拒绝记录](../2026-11-18-cycle12-cursor-stop-receipt/README.md)核正式重开，同类回放核列表和按标识预览。均须显示结果未知，不重新执行或写入。                                                                                                                                                                                           |
| MiniMax Code       | 0.8.1，禁工具文字路径                    | 0.9.4         | [候选保护](https://github.com/KPGH-FJ/farfold/blob/27b43ac1cec8d956e86b9fd6eaa83c59f98694d9/src-tauri/src/acp_client/session_config/minimax.rs#L11)拒绝新装版本。先确认实际禁工具和安全停止，再接通可取得的版本。无禁工具记录的旧会话禁止加载，[原账号也有缺证](../2026-11-16-cycle12-original-config/README.md)。[错误处理](../../../src/runtime/known_history_import.ts#L131)在模拟中只提示重试，应说明限制并引导新建文字对话。                                                                                                                                          |
| Goose              | 1.59.1，指定服务                         | 1.64.0        | [新版服务分支](https://github.com/KPGH-FJ/farfold/blob/27b43ac1cec8d956e86b9fd6eaa83c59f98694d9/src-tauri/src/acp_client/service_config/goose.rs#L39)已有，补验版本、来源和实际服务。[旧样本已加入](../2026-11-15-cycle12-pre-send/README.md)，首次带入另核。                                                                                                                                                                                                                                                                                                              |

**Windows** 同批只核了临时机安装、卸载和数据保留。[OpenCode 旧工作记录](../2026-12-14-windows-desktop/README.md)含未决请求，不能重发。拟发包普通桌面七家均待核，两端独立用户首次安装仍缺证。

## 额外工作量

以[在研分工](https://github.com/KPGH-FJ/farfold/blob/27b43ac1cec8d956e86b9fd6eaa83c59f98694d9/plans/active/alpha-integration.md#首版收尾清单)为基线。扣除工作台的草稿与待发保护、资源授权与路由、已有停止与正式重开修复，以及原定 G1–G4 验收。按复用现有接入层与界面估算，含定向回归。跨项、跨端的同一改动只计一次，本次文档修订不计入。

| 额外开发       |     人日 | 计算范围                                                           |
| -------------- | -------: | ------------------------------------------------------------------ |
| 程序选择与复用 |  1.5–2.5 | ①⑥⑧ 共用选择、重验和改选确认                                       |
| 另装说明与占用 |      1–2 | ①②⑥ 共用安装前说明、兼容提示、共享依赖和占用核对                   |
| 历史身份保护   |    1–1.5 | ③④ 清除过期选择，提交前复核                                        |
| 历史状态与限制 |    0.5–1 | ④⑤ 共用预览，补 Cursor 与 MiniMax 结果提示                         |
| 新装兼容       | 每家 1–2 | ② 只计 MiniMax 和 Copilot 各一条现有接法的小改，不预建 Windows SDK |

**前四项合计 4–7 人日。** 如两家都需补新装适配，开发共 **6–11 人日**。仅一家需要适配为 **5–9 人日**，两家均能沿用合格接法则只计前四项。替代路径须同平台实证，原入口仍需防误用，不得放宽保护。

**额外实测预留 1–2 人日。** 每端利用原验收各补两组观察，分别核程序选择到移除重加、历史带入到原号续答。两端共四组，每组按新增 2–4 小时、每天 8 小时估算。两家均需适配时，开发与补验合计 **7–13 人日**。这是工作量估计，未计等待授权、设备、样本和厂商支持的时间。若新版无法安全禁工具、Windows 无合格接法或必须新增接口，单列阻断并重估。

按 [NEW-30、NEW-31](../../agent-access-requirements.md#本版内测目标) 的[共用场景](../../specs/infra-journeys.md#ac-alpha-02)补验。进展和证据沿用[状态页](../../status.md#现行产品验收)，版本变化后先核原件。
