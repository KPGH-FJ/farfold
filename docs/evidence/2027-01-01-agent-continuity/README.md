# 已有 Agent 接入与工作延续

2027-01-01，按[共用场景](../../specs/infra-journeys.md#ac-alpha-02)复核主线 `ff392b7f7`、[草稿 #256](https://github.com/KPGH-FJ/farfold/pull/256) 的 `c29f8d778` 及后续本地候选 `27b43ac1c`。只查源码、测试覆盖和已有记录，未安装、连接或发送。下列缺证均限所核范围。

## 八项缺口

| 用户动作   | 已有依据                                                                                                                                                                        | 首发还缺什么                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 发现程序   | [本机扫描](../../../src-tauri/src/agent_discovery.rs)和[目录](../../../src-tauri/src/agent_catalog.rs)中，OpenCode 可直接登记，Codex 可发现底层程序。其余五家无同类内置扫描项。 | **安装说明有缺口**，见下文。按实际接法核是否重复下载。仅在确认可安全复用却被迫另装时补对应入口。                  |
| 建立连接   | [已有登记直接连接](../../../src/runtime/agents.ts)。[OpenCode 免安装测试](../../../src-tauri/src/agent_install/local_connection_tests.rs)使用临时程序。                         | 在真实已有安装上核所选路径、空闲重连与并行隔离。区分底层程序、接入组件和运行实例。                                |
| 沿用账号   | [原登录、服务和权限](../../status.md#arch-08)按接法核实。                                                                                                                       | 核登录有效时不重复准备、失效能回原稿。已用账号、实际付费来源分别取证，跨家复用沿用 [G3](../../status.md#new-32)。 |
| 带入对话   | [查找、预览、提交](../../../src-tauri/src/acp_client/session_discovery.rs)已有入口。[旧记录](../../status.md#p33)包含已加入样本。                                               | 对开放的外部历史，用从未加入的自有对话核首次预览、加入、去重。只有按标识读取时单列，不能算列表通过。              |
| 继续原工作 | [恢复](../../../src/runtime/session_recovery.ts)与[配置漂移保护](../../../src/runtime/saved_configuration_restore.test.ts)已有实现。                                            | 外部样本另核原标识、目录及可信配置下的真实续答。正文不全只展示已读部分，未决请求不得重发。                        |
| 更新版本   | [Goose 受管更新](../2026-11-15-cycle7-goose-retest/README.md)有旧实测。[版本来源与程序切换](../../status.md#之前的版本与实测)有受控和安装版分项。                               | 分验普通重连不升级、外部独立升级后重连、受管更新失败保留原选择。应用自身更新不代证。                              |
| 识别能力   | [会话配置](../../../src/runtime/session_configuration.ts)读取选项，[技能与 MCP](../../specs/conversation-continuity.md#ac-tools-01)另核。                                       | 对同一接法核版本变化后的选项刷新、实际生效及旧选项失效保护。不能由握手推断新工具可用。                            |
| 异常与移除 | [移除保护](../../status.md#h04)已有受控分项。Cursor 回放问题见下表。                                                                                                            | 复核停止后无迟写、未知不重发。正式环境用自有样本核仅移除接入、保留原程序与配置历史、重新发现不自动接入。          |

**安装说明。** [依赖页](../../../src/components/AgentPrerequisites.tsx)可显示位置，[程序管理](../../../src/components/ProgramManager.tsx)已有路径及卸载确认。核对[首次准备](../../../src/components/AgentSetupProgram.tsx)和[安装清单](../../../src-tauri/src/installations.rs)，未见安装前预计占用和安装后实际占用的完整对照。只在确需另装的入口补齐原因、归属、位置、空间和可清理范围。区分下载量与安装占用。五家能否复用须先核官方启动方式和程序来源，[Goose](../../../src-tauri/src/acp_client/recipes.rs)与[Copilot](../../../src-tauri/src/acp_client/service_config/copilot.rs)已有按来源生效的能力，不能仅凭同名程序替换。

## 七家已有证据的边界

据本地候选 `27b43ac1c` 的 `docs/evidence/2026-12-31-alpha/README.md`「首发七家实证」，以下为 **macOS 旧候选** `c29f8d778` 的手选路径复核。六家成立，其中三家沿用有效分项。右列核对[旧历史证据](../2026-11-15-cycle12-continuation/acceptance-roster.json)的样本来源。未据此认定任何一家的现版外部对话已从首次加入走到续答。

| Agent              | 已核手选范围                         | 原对话及限制                                                                                                                                                    |
| ------------------ | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code        | 沿用自配 Messages 路径               | [按原目录找到已加入项](../2026-11-20-cycle12-native-entry/README.md)。订阅和其他服务另核。                                                                      |
| Codex              | 官方 App Server，限已核只读配置      | [独立目录](../2026-11-22-cycle12-codex-daily-storage/README.md)中原号续问不证明可读默认目录历史。保留 NEW-24 限制。                                             |
| GitHub Copilot CLI | 官方 SDK 指定服务，仅文字            | [旧 ACP 原目录查找](../2026-11-20-cycle12-copilot-additional-directory-pagination/README.md)与 [SDK 独立历史](../../../src/runtime/r5_program_strings.ts)分开。 |
| OpenCode           | 沿用指定服务，补核前台保护后原号续答 | [已收录对话可搜索和续问](../2026-11-15-cycle7-acceptance/README.md)。另核已有程序零重复安装和首次带入。                                                         |
| Cursor CLI         | **未计入**。拒绝命令后重开显示成功   | [旧回放限制](../2026-11-18-cycle12-cursor-stop-receipt/README.md)。本地候选已改为结果未知，待安装版核同一拒绝记录不报成功、不重放、不写入。                     |
| MiniMax Code       | 0.8.1 禁用工具的文字路径             | [旧历史账号无法确认](../2026-11-16-cycle12-original-config/README.md)，新文字样本冷续不解除旧工具风险。                                                         |
| Goose              | 沿用 1.59.1 指定服务                 | [旧样本已加入，读回并续答](../2026-11-15-cycle12-pre-send/README.md)。首次带入另核。                                                                            |

**Windows** 同批仅核临时机安装、卸载及数据保留。七家中仅 OpenCode 定位到[旧版工作记录](../2026-12-14-windows-desktop/README.md)，本包普通桌面七家路径均待核。两端独立用户首次安装仍缺证。

此处不改变[放行条件](../../development-delivery.md#首版阻断条件)。按平台、版本、实际接法和累计变化复核原件，优先排除误报成功、误发和失控执行。未承诺的全量同步、跨 Agent 迁移和自动升级中心不纳入本场景。
