# Farfold 源码架构

本页描述本仓库源码。产品要求见[产品契约](../PRODUCT.md)，实际版本和验证见[当前状态](status.md#当前结论)，执行范围见[唯一活动计划](../plans/agent-access.md)。未合入分支的代码、安装版和本地试用组合各有自己的身份。

## 产品边界与调用链

Farfold 用 [React 19](../package.json) 实现共用工作台。[Tauri 入口](../src-tauri/src/lib.rs)初始化应用数据目录、进程监管、接入管理器、存储恢复和命令分发。Rust 端负责连接、权限核对、数据和本地系统调用。依赖的实际解析版本查 [Cargo.lock](../src-tauri/Cargo.lock) 与 [pnpm-lock.yaml](../pnpm-lock.yaml)。当前 Rust 侧为 Tauri 2.11.5、官方 agent-client-protocol 2.2.0。SDK 版本不决定某个外部 Agent 实际支持的能力。

一次普通对话沿以下路径往返。

1. [新稿](../src/components/EmptyState.tsx)或[输入区](../src/components/Composer.tsx)保留用户选择。[前端会话](../src/runtime/sessions.ts)调用 `session_open` 打开或恢复对话。[派发控制](../src/runtime/session_prompt_dispatch.ts)核对队首的内容、归属与设置，经 `session_prompt` 提交。
2. [Tauri 会话命令](../src-tauri/src/acp_client/session_commands.rs)核对登记、工作位置和操作目标。[管理器](../src-tauri/src/acp_client/manager.rs)与[会话模块](../src-tauri/src/acp_client/session.rs)沿已选官方连接处理工作。外部 Agent 负责推理、工具及原始历史，专属协议差异收在接入层。
3. [事件泵](../src-tauri/src/acp_client/pump.rs)转交原始事件及扩展字段。[会话投影](../src/runtime/session_projection.ts)转为界面项，[对话视图](../src/components/ThreadView.tsx)显示结果。审批、取消和恢复均回到原请求及原连接。界面反馈、真实派发、外部接纳和完成分别判定。

| 状态与对象                                    | 权威来源与职责                                                                                                                                                                                        |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原始 Agent 历史、推理、工具执行和真实任务结果 | 原 Agent 或已授权的官方接口持有原始历史与运行事实。终态归属同一 Agent、原会话、工作位置、服务及请求。                                                                                                 |
| 已发的客户端指令、连接和本地进程              | Rust 接入层管理连接、请求路由、本地进程归属、权限与真实回执。超时、断连、迟到或来源不符的事件保留其实际语义。                                                                                         |
| 用户交互与已收到的事件                        | React 处理草稿交互、选择、滚动、折叠和呈现。任务状态由已确认的官方事件和接入层事实投影，前端的显示状态不作为任务终态来源。                                                                            |
| Farfold 自有数据                              | 在契约允许的范围内持久化必要的索引、草稿、附件引用、暂停待发和已确认设置。凭据由系统安全存储管理，版本与真实文件由既有文件及 Git 路径管理。Agent 正文、请求和事件沿原始来源，避免为完整历史再造账本。 |

### 算力与路由的接入边界

下图是[工作台](specs/infra-journeys.md#ac-workbench-01)的目标架构。上文是现有链路。[资源与分发](specs/compute-resources.md)、[自动选择](specs/compute-routing.md)尚未整体实现。编号是职责，02 的两个阶段共用一条路径定义。实线是操作和输入，虚线是已经核实的反馈。

```mermaid
flowchart TB
  subgraph UI["React 工作台"]
    Draft["新对话 · 文字与材料"]
    Setup["Agent 中心 · 账号与服务"]
    Thread["工作对话 · 对话库"]
    Output["文件 · 网页 · 成果"]
  end
  subgraph Local["本机资源与决策"]
    Resource["01 资源、权限与额度"]
    Paths["02A 兼容路径"]
    Evidence["03 组合能力与证据"]
    Select["04 本地选择组合与来源"]
  end
  subgraph Exec["Tauri 与 Rust 接入层"]
    Bind["02B 复核与装配唯一目标"]
    Send["原会话 · 队列 · 提交保护"]
    Events["05 执行与反馈"]
  end
  Setup --> Resource --> Paths --> Select
  Setup --> Paths
  Evidence --> Select
  Draft -->|自动首次发送| Select
  Draft -->|手选| Bind
  Paths --> Bind
  Select -->|一条计划| Bind
  Thread -->|续做只核原绑定| Bind
  Bind --> Send --> Harness["选中的外部 Agent · 模型与工具"]
  Harness --> Events
  Events --> Thread
  Events --> Output
  Events -.->|可核用量和状态| Resource
  Events -.->|可核交付| Evidence
```

#### 输入、输出与所有者

| 何时                              | 输入与处理                                                                                                                                                                                   | 交给下一步的结果                                                                                                 |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 01 接入、编辑、撤权或收到可靠用量 | 沿[设置](../src/runtime/setup_storage.ts)、原厂登录及[服务身份](../src-tauri/src/credentials.rs)读取授权范围。资源、接法、额度和策略见[对象定义](specs/compute-resources.md#ac-compute-01)。 | 权益引用及各自修订。托管秘密留在系统凭据库。                                                                     |
| 02A 程序、服务或能力变化          | 合并官方适配范围、[设备就绪状态](../src/runtime/agent_readiness.ts)和有效证据。按受影响实例与接法更新。                                                                                      | 可供手选的路径及条件、可供自动判断的已核子集。无批量预连。                                                       |
| 03 版本变化或任务结果核实         | 按[能力范围](specs/compute-routing.md#ac-route-02)关联随包事实、实时状态和同条件证据。                                                                                                       | 可用、不可用或未知。仅让依赖变化的事实失效。                                                                     |
| 04 未绑定自动稿首次发送           | 本地纯函数读同一时点的路径、事实、限制和材料描述。只计算一次组合与实际来源。                                                                                                                 | [原流程、暂停、核原请求或待复核计划](specs/compute-routing.md#ac-route-03)。不打开连接、不索取密钥、不联系模型。 |
| 02B 已选定或需恢复                | Rust 用本地权威状态核目标、范围和共享额度。新建或复用一条符合条件的官方连接。续做只核原绑定。                                                                                                | 确认的实际目标与原请求的占用，或未发状态和可用动作。                                                             |
| 05 每次出队、执行和结束           | 核对原意图和当前条件，沿原队列、事件泵与投影处理回执、工具、审批和停止。                                                                                                                     | 接纳、结束、交回成果和可核费用分别归原工作。未确认的结果不得写成成功。                                           |

#### 一次发送如何跨过界面与执行边界

1. **保留草稿。** 现有[新稿](../src/components/EmptyState.tsx)会为已选 Agent 预开 `threads.open`，[输入框](../src/components/Composer.tsx)按当前模型限制图片。手选在已确认程序和工作位置时保留此能力，未选工作位置不预开。自动稿在预开前分流，允许先收集文件、图片和工作位置，先做本地安全与格式检查。材料所需能力随发送意图一起判断。切模式使旧准备结果失效，预开的手选会话不自动转接。已经绑定的专用入口或会话沿原流程。
2. **固定意图。** 每次明确发送关联一份意图引用、原稿修订、附件及内容版本、规范工作位置、模式与显式选择。重入沿同一引用。决策用一个只读快照，覆盖路径及模型设置、授权、计费、额度、能力与规则版本。计划只带意图引用、选中路径引用、所依赖的修订和必要费用边界。正文沿原发送流程，计划不复制正文。暂停只返回所需操作。
3. **先核再开。** 在 `session_open` 及[服务连接](../src-tauri/src/acp_client/service_connection.rs)的 `session_open_route`、`connect_selected_route` 核对原目标。前端传入的计划不能授权。Rust 重读生效配置，在原发送保护下核范围和占用，再按选中接法取凭据、建连、确认服务与模型。若接法在建连时就会外发材料或触发执行，必须把相应检查提前到该动作之前。无法隔离则不开放自动使用。
4. **出队再核。** [前端队首](../src/runtime/session_prompt_dispatch.ts)核草稿归属和材料变化。经 [`session_prompt`](../src-tauri/src/acp_client/session_commands.rs) 到[实际写出前](../src-tauri/src/acp_client/pump/prompt.rs)，在现有 `with_current_service_connection` 等保护旁核相关修订、实际身份、额度占用与取消状态。等待、恢复或异步检查后不得凭旧快照写出。最后一次核对与交给唯一提交者之间不留可并发改选的空档。写出可能发生后只查原请求，不能用新计划重发。
5. **按真实归属回传。** 官方回执关联原连接、原生会话和请求，经[既有投影](../src/runtime/session_projection.ts)更新原对话。用户文件留在工作位置。原始正文、工具和历史归外部 Agent。Farfold 索引保留原来源和确认设置，重开先核该绑定。新稿默认值变化不改历史。

快照、决策、中间比较与本次占用优先在本机内存中处理。恢复沿[已有存储](#持久化归属)和发送保护，无法证明旧占用已解除时按[额度未知](specs/compute-resources.md#ac-compute-03)处理。禁止凭进程重启推断未扣费。首版不建独立调度服务、模型网关、云端能力库、请求账本或第二套执行循环。第三方接法不确定时沿[有界探索](maintenance/spec-and-execution.md#选择研发路径)只核当前缺口。

### 复杂度控制

| 子系统          | 当前投入边界                                                                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows 工作树  | 暂停扩大 NTFS 高保真恢复范围。保留已有恢复材料、读取路径、安全拒绝与数据保护。优先核实际恢复结果，验证范围不明时保留原工作。                    |
| 媒体            | 优先常见媒体的安全打开、现有保护及失败反馈。暂缓非必要的罕见格式自研校验，按实际负载评估成熟组件及系统解码。                                    |
| Office 预览     | 优先打开正确的成果、阅读、审阅和返工定位。对照成熟提取或系统打开方式，按现有格式和原件保护兼容性验证。                                          |
| 专属 Agent 接入 | 标准 ACP 优先。专属接口按实际用户价值、已核官方能力与维护成本选择，隔离在接入层，按具体接法验收。                                               |
| 浏览器          | 维护已有手动浏览、附件预览与已授权的公开页共享，核当前页面、原请求和撤权。暂缓没有明确需求的扩展。                                              |
| 会话与并发      | 用真实桌面基线分段观察启动、首屏、输入、切换、审批和停止，量测 IPC、事件处理、完整应用的进程资源及外部 Agent 时间，再选择传输、呈现和连接优化。 |

文中的固定配额、时限和内部数据结构记录当前实现。产品约束以数据、安全和可观察结果为准。替换机制先核过往数据能按原条件恢复、权限保护有效、同一失败或未知结果仍可正确处理。退役现有数据格式、保护或功能须有明确计划和等价验证。涉及进一步缩减产品范围，按契约交用户决定。

## 源码入口与职责

| 范围             | 主要入口                                                                                                                                                                                                                      | 职责                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| 应用与共用工作台 | [App.tsx](../src/App.tsx)、[ThreadView.tsx](../src/components/ThreadView.tsx)、[Composer.tsx](../src/components/Composer.tsx)                                                                                                 | 组合导航、对话、输入、审批与内容，不按 Agent复制页面 |
| Agent目录和准备  | [agents.ts](../src/runtime/agents.ts)、[first_release.rs](../src-tauri/src/acp_client/first_release.rs)、[agent_catalog.rs](../src-tauri/src/agent_catalog.rs)                                                                | 首发过滤、发现、安装信息和共用准备流程               |
| 连接与会话       | [sessions.ts](../src/runtime/sessions.ts)、[manager.rs](../src-tauri/src/acp_client/manager.rs)、[session.rs](../src-tauri/src/acp_client/session.rs)、[session_commands.rs](../src-tauri/src/acp_client/session_commands.rs) | 官方连接、请求归属、配置、发送及恢复                 |
| 事件与呈现       | [pump.rs](../src-tauri/src/acp_client/pump.rs)、[session_projection.ts](../src/runtime/session_projection.ts)、[session_types.ts](../src/runtime/session_types.ts)                                                            | 转发原始事件，呈现消息、工具、任务及未知状态         |
| 登录与服务       | [auth.rs](../src-tauri/src/auth.rs)、[pty.rs](../src-tauri/src/pty.rs)、[credentials.rs](../src-tauri/src/credentials.rs)、[service_config.rs](../src-tauri/src/acp_client/service_config.rs)                                 | 官方认证、登录终端、系统凭据与已核服务配置           |
| 草稿与退出       | [draft_storage.ts](../src/runtime/draft_storage.ts)、[DraftStartup.tsx](../src/components/DraftStartup.tsx)、[EmptyState.tsx](../src/components/EmptyState.tsx)                                                               | 未发送内容、恢复、首条消息前准备与保存退出           |
| 文件与资料       | [OpenedFileView.tsx](../src/components/OpenedFileView.tsx)、[document_input.ts](../src/runtime/document_input.ts)、[file_access.rs](../src-tauri/src/file_access.rs)                                                          | 明确选择后的文件读取、格式解析、版本与意见           |
| 消息媒体         | [message_attachments.ts](../src/runtime/message_attachments.ts)、[MessageAttachmentMedia.tsx](../src/components/MessageAttachmentMedia.tsx)、[use_message_media_budget.ts](../src/runtime/use_message_media_budget.ts)        | 预览准入、显式展开、共享配额与来源退役               |
| 搜索             | [loaded_search.ts](../src/runtime/loaded_search.ts)、[history_search.ts](../src/runtime/history_search.ts)、[attachment_search.ts](../src/runtime/attachment_search.ts)                                                       | 分开已加载正文、所选官方历史与当前附件文字           |
| 当前上下文复制   | [session_fork.ts](../src/runtime/session_fork.ts)、[session_fork.rs](../src-tauri/src/acp_client/session_fork.rs)                                                                                                             | 官方复制能力、父子归属及未知结果保护                 |
| 网页             | [BrowserWorkspace.tsx](../src/components/BrowserWorkspace.tsx)、[browser_workspace.rs](../src-tauri/src/browser_workspace.rs)、[browser_sharing.rs](../src-tauri/src/browser_sharing.rs)                                      | 多标签、文件预览、页面许可与工具通道                 |
| 技能与MCP        | [AgentExtensionInventory.tsx](../src/components/AgentExtensionInventory.tsx)、[extension_inventory/mod.rs](../src-tauri/src/acp_client/extension_inventory/mod.rs)                                                            | 官方清单与临时范围，修改另行审阅                     |
| 工作位置         | [worktrees.ts](../src/runtime/worktrees.ts)、[worktrees/mod.rs](../src-tauri/src/worktrees/mod.rs)                                                                                                                            | 并行目录准备、归档、删除与独立恢复                   |
| 通知             | [success_notification.ts](../src/runtime/success_notification.ts)、[desktop_notifications.ts](../src/runtime/desktop_notifications.ts)、[desktop_notifications.rs](../src-tauri/src/desktop_notifications.rs)                 | 实际请求结束条件、独立偏好、系统提交与返回定位       |
| 元数据与故障恢复 | [meta_store/schema.rs](../src-tauri/src/meta_store/schema.rs)、[storage_recovery.rs](../src-tauri/src/storage_recovery.rs)、[StorageRecovery.tsx](../src/components/StorageRecovery.tsx)                                      | Farfold 自有记录、存储故障与受限恢复                 |
| 进程与诊断       | [process.rs](../src-tauri/src/acp_client/process.rs)、[supervisor.rs](../src-tauri/src/supervisor.rs)、[diagnostics.rs](../src-tauri/src/diagnostics.rs)                                                                      | 子进程归属、退出确认与白名单诊断                     |

## 接入、认证和服务配置

- **发现与准备。** [目录](../src-tauri/src/agent_catalog.rs)的 `catalog_scan` 更新发现结果和缓存，`catalog_list` 合并已有登记、本机发现与过滤后的官方目录。[准备入口](../src/runtime/agents.ts)优先连接已登记程序，再尝试登记可直接使用的本机程序，最后进入安装。目录 ID 与[可用性](agent-first-release.md)分开。
- **身份与服务。** 普通 ACP 以 `initialize` 确认能力。[认证](../src-tauri/src/auth.rs)按声明使用官方方法或[内嵌终端](../src-tauri/src/pty.rs)。终端进程和管道的[启动归属](../src-tauri/src/pty/startup_owner.rs)一直保留到实际清退。取消、退出、登录成功及真实服务可用分别判断。
- **密钥。** [服务配置](../src-tauri/src/credentials.rs)存非秘密元数据与系统凭据引用。[自定义接入](../src/components/CustomAgentDialog.tsx)区分普通环境变量与安全输入。[自定义登记](../src-tauri/src/meta_store/custom_agent.rs)跟踪未确认的凭据归属。缺失的安全引用不得回退到继承值。[环境合并](../src-tauri/src/shell_env/overrides.rs)在 Windows 覆盖忽略大小写的同名变体，Unix 区分大小写，其余继承变量保留。
- **官方接法。** [服务能力](../src-tauri/src/acp_client/service_config.rs)按来源、接口与连接约束交付给[所选接入](../src-tauri/src/acp_client/service_delivery.rs)。例如 OpenCode 有托管服务路径，Pi 沿用已有设置，Claude 的托管 API 路径受限。[Copilot](../src-tauri/src/acp_client/service_config/copilot.rs)还核 macOS arm64、登记来源及握手版本。Apple 芯片 Mac 上，明确选用已保存文字 API 的 Copilot SDK 新对话由[官方程序单独保存历史](../src-tauri/src/acp_client/copilot_sdk/managed_launch.rs)。重开仅按[原来源的可选标记](../src-tauri/src/acp_client/copilot_sdk/history.rs)选择目录。无标记时仍走原路径，不改系统 HOME，不迁移或复制正文。接口检查成功不证明真实模型请求成功。
- **Codex。** [官方连接检查](../src-tauri/src/acp_client/codex_daily/mod.rs)与[工作对话](../src-tauri/src/acp_client/codex_work/mod.rs)分开。该工作对话接法限 macOS。[元数据](../src-tauri/src/meta_store/codex_app_server.rs)只在原索引保留来源、已确认设置与发送保护。账号和历史仍归官方程序。遵守[授权边界](../PRODUCT.md#8-架构边界开发者约束)与 [NEW-24 发送限制](status.md#第-12-周期待配合)。

## 对话、草稿和请求生命周期

**新稿与恢复。** [草稿存储](../src/runtime/draft_storage.ts)保存未发文字、附件引用、意见和暂停待发，附件发送前重新核对。无目录可写稿，发送需明确位置。[恢复预览](../src/runtime/storage_restore.ts)与[普通读取](../src/runtime/drafts.ts)共用快照解析，恢复预览拒绝未知嵌套字段。附件读取与[异步导入](../src/runtime/composer_attachment_import.ts)按原稿和原对象核对，释放保存等待不能证明文件已读完。见[请求控制](specs/request-control.md)。

**原对话。** [恢复入口](../src/runtime/session_recovery.ts)与[索引](../src-tauri/src/acp_client/session_index.rs)按原位置、对话身份和来源核对。[配置重查](../src/runtime/session_config_recheck.ts)和[模型保护](../src-tauri/src/acp_client/model_guard.rs)以确认并保存的配置为准。旧记录缺配置时仅在原连接读回并明确核对后[补缺项](../src-tauri/src/acp_client/original_config.rs)。来源不明、设置失效或操作未知均保护原材料。见[连续性](specs/conversation-continuity.md)。

**并发与回收。** [冷读取](../src-tauri/src/acp_client/history_admission.rs)与[活动发送](../src-tauri/src/acp_client/active_prompt.rs)使用独立配额。发送初始策略是同时 2 项、等待 8 项、保留请求合计 64 MiB 逻辑字节。取消等待按窗口与请求令牌定位，已派发由[请求归属模块](../src-tauri/src/acp_client/process_prompt_escrow.rs)继续持有许可，直到确认终态或原进程及进程组确已结束。停止和审批不排入发送等待队列。管理器每分钟检查，空闲门槛 30 分钟。[生命周期](../src-tauri/src/acp_client/lifecycle.rs)还核视图、操作与未完工作。后台、释放发送名额、连接关闭和进程退出彼此独立。

**事件与结果。** [通道交付](../src-tauri/src/acp_client/delivery_flow.rs)先通知、再逐项取出确认。[入口限流](../src-tauri/src/acp_client/ingress_permit.rs)按逻辑积压控制，不保证实际内存或界面绘制时间。[工具输出](../src-tauri/src/acp_client/reported_output.rs)从已核扩展附加通用呈现，[成果状态](../src/runtime/artifacts.ts)在内存保留有界尾部。后台任务按可核实的[工具来源](../src/runtime/async_task_location.ts)定位。停止请求、本地进程[结束回执](../src/runtime/session_process_ended.ts)、外部工具和原任务结果分开。macOS 选定的 fast-agent 接法可使用[逐次审批的工具终端](../src-tauri/src/acp_client/pump/tool_terminal/mod.rs)，权限见[契约 §11](../PRODUCT.md#11-共享网页与真实文件交付2026-10-03-新授权)。

**思考内容。** 主线随 #202 合入的呈现逻辑沿 [事件投影](../src/runtime/session_projection.ts) 识别 `agent_thought_chunk`，保留事件、顺序和会话归属。[历史回放](../src/runtime/history_replay_projection.ts)保留原始项。[对话视图](../src/components/ThreadView.tsx)和[技术详情](../src/components/TranscriptDiagnostics.tsx)排除已识别的思考，普通答复提及“思考”仍显示。旧版 `077230256` 可展开思考。按 [AC-INFRA-03](specs/infra-journeys.md#ac-infra-03) 分别核[受控与安装结果](status.md#arch-34)。

## 文件输入、成果和意见

- [文档输入](../src/runtime/document_input.ts)与[消息块](../src/runtime/prompt_blocks.ts)把明确审阅的文档文字转为普通文本，来源和版本留给本地核对。草稿的[图片](../src/runtime/draft_images.ts)与[音频](../src/runtime/audio_input_draft.ts)各有独立的读取和确认过程。
- 工具报告的路径、写入参数和差异不能证明已落盘。[实际读取](../src-tauri/src/file_access.rs)核路径与文件句柄，[另存任务](../src-tauri/src/file_copy_jobs.rs)区分是否已派发。工作位置提供上下文，不能保证文件系统隔离或原子快照。
- [内容栏](../src/components/OpenedFileView.tsx)与[工作线程](../src/workers)处理文字、Markdown、Office 与 PDF 的有限预览。分别核 [DOCX 结构](../src/runtime/docx_parse.ts)、[工作簿目录与所选网格](../src/runtime/xlsx_parse.ts)、[图片与 PDF 绘制](../src/components/VisualFilePreview.tsx)，PPTX 只作部分预览。HTML 沿网页路径显示。
- 意见绑定原对话、路径、版本及可核实的位置。[报告片段意见](../src/components/FileArtifactView.tsx)按报告来源和双侧文本摘要区分，不能充当磁盘文件摘要。刷新失败保留原稿与旧版，失联意见仅供查看和复制。见[返工场景](specs/request-control.md#ac-material-04)。

## 消息图片与音频预览

[消息附件](../src/runtime/message_attachments.ts)与[内容顺序](../src/runtime/message_content_order.ts)保留媒体和正文的位置。用户明确展开、[祖先可见](../src/components/message-media-visibility.tsx)且通过准入才生成播放节点。[共用池](../src/runtime/message_media_budget.ts)按文件逻辑字节限制 4 个实例共 32 MiB，失败或隐藏时撤下本次来源并释放配额，不自动重试或抓取远程地址。DOM 清理不能证明解码内存已释放。

[普通播放](../src/components/MessageAttachmentMedia.tsx)、[macOS 音频兼容重试](../src-tauri/src/audio_preview.rs)和[用系统应用打开本地文件](../src-tauri/src/file_delivery/selected_location.rs)是不同路径。格式头检查、可见内容与实际播放独立验证。见[媒体场景](specs/request-control.md#ac-material-03)。

## 历史、查找、导出与复制

Agent 历史仍归 Agent所有。列表、正文读取与继续对话分别处理；默认查询范围由官方接口实际提供，不猜测全局范围，也不扫描私有历史作后备。Farfold只保存对话索引和必要来源信息，不建事件账本。

| 查找入口     | 实际数据来源                                               | 不覆盖的范围                                   |
| ------------ | ---------------------------------------------------------- | ---------------------------------------------- |
| 对话资料     | 已登记标题、工作位置等元数据                               | 全量历史正文                                   |
| 已加载正文   | 当前内存中多个已加载对话的用户消息、回复及已接收附件文字   | 未加载历史、附件文件、思考、工具详情           |
| 读取所选历史 | 明确选择的尚未加载对话，经已核官方程序/SDK临时读取返回文字 | 未返回或未选历史、完整分支保证、自动恢复或发送 |
| 所选附件内容 | 明确选取的当前本地文字、DOCX、XLSX、PDF、PPTX的可解析文字  | 附件历史版本、OCR、音频、网页及全格式正文      |

当前会话另经[正文查找](../src/components/transcript-search.tsx)匹配渲染内容。跨会话的[已加载查找](../src/runtime/loaded_search.ts)只取用户与答复项，两者范围不同。[官方历史读取](../src-tauri/src/acp_client/history_search)使用独立临时任务。[附件查找](../src/runtime/attachment_search.ts)只查明确选择的当前版本，不补读历史。跳转前重核归属，部分或截断结果不能证明整份文件没有匹配。

Markdown导出仅覆盖当前已加载的可读消息；资料包按实际选取文件打包，不补全 Agent完整历史。导出不是数据恢复备份。

“复制当前对话”调用 Agent官方复制能力，在本次处理时保存完整当前上下文；不是指定历史节点分支。父对话保留、子会话独立，项目文件仍共享；新连接不恢复旧网页等许可，不自动发送。复制已经派发而结果未知时禁止盲目再建。它不同于“用相同设置再开一段”和“从一条消息准备新稿”，后两者不复制完整历史，见 [session_fork_strings.ts](../src/runtime/session_fork_strings.ts)。

[conversation_read_state.ts](../src/runtime/conversation_read_state.ts)按当前可见且可读的对话登记未读归属。后台保留页各自记录未读，过期可见事件和清理按原登记对象核对。

## 网页、标签和许可

[标签命令](../src-tauri/src/browser_workspace/tab_commands.rs)和[页面管理](../src-tauri/src/browser_workspace/page_store.rs)分别跟踪对话、页面及其版本。公开网页使用隔离存储。[本地 HTML](../src-tauri/src/browser_workspace/local_html.rs)与[多文件或本机服务预览](../src-tauri/src/browser_workspace/local_preview.rs)各有来源和网络约束。页面不能调用工作台命令。[记住网页](../src-tauri/src/browser_workspace/remembered_pages.rs)只记录逐页确认的公开地址、对话与顺序，重开不恢复旧许可。

[工具接入](../src-tauri/src/acp_client/browser_offer.rs)选择可用通道，[共享管理](../src-tauri/src/browser_sharing.rs)按页面、对话和请求核许可。收起保留页面，明确关闭、导航、替换或连接结束撤旧许可，迟到结果不能交给新页。具备观察、点击或普通字段输入的实现不授予实际操作权。[截图保护](../src-tauri/src/browser_workspace/screenshot_guard.rs)与文字读取独立，每次截图另行确认，不能检查受保护内容时拒绝。见[适用权限](../PRODUCT.md#11-共享网页与真实文件交付2026-10-03-新授权)和[网页场景](specs/request-control.md#ac-browser-01)。

## 技能与MCP清单、管理

[扩展清单](../src-tauri/src/acp_client/extension_inventory/mod.rs)核程序、工作位置、配置和来源。临时查询不发送对话或附加 Farfold 服务密钥，官方程序仍可能使用原有登录、网络和缓存。[额外技能目录](../src-tauri/src/acp_client/extension_inventory/extra_skill_roots.rs)只用于单次查询，整份报告只读。配置、连接、当前对话采用和实际工具调用分别核实。

- [技能包管理](../src-tauri/src/acp_client/plugin_management/mod.rs)与[界面控制器](../src/runtime/plugin_management_controller.ts)使用短期来源标识、审阅和明确确认。共享配置变动受忙态保护，派发与读回分开记录。
- [对话工具](../src/components/SessionToolsDialog.tsx)经[官方管理路径](../src-tauri/src/acp_client/session_tool_changes.rs)核 Goose 无凭据 HTTP 项。修改前[待核记录](../src-tauri/src/meta_store/mcp_pending.rs)只存必要身份和摘要。超时或关闭面板不解除未知状态，保护原对话与共享来源。[恢复](../src-tauri/src/acp_client/session_tool_recovery.rs)核对原操作结束及官方清单，用户确认后清除对应记录，不能自动重做。见[技能与 MCP 场景](specs/conversation-continuity.md#ac-tools-01)。

## 数据、工作位置和系统生命周期

### 持久化归属

[meta_store/schema.rs](../src-tauri/src/meta_store/schema.rs) 当前保留 agents、sessions、settings、dismissed_sessions 四表。内容是Farfold 自有接入登记、对话索引、设置与相应整理记录；草稿、准备记录、分组、网页清单等放入受限设置结构。Agent 消息、工具事件及完整历史不另建账本。

服务密钥归系统凭据存储，项目成果归用户选定目录，Agent 历史/账号/模型配置归各 Agent。工作位置只是请求及文件操作上下文，不保证不同对话的项目文件、账号、依赖和端口隔离。[lifemodel.rs](../src-tauri/src/lifemodel.rs) 仅保留默认关闭设置与空钩子，没有真实采集或注入。

### 并行工作位置与维护

[工作树管理](../src-tauri/src/worktrees/mod.rs)以 Git 与实际目录为准，分开[创建](../src-tauri/src/worktrees/create.rs)、[归档与还原](../src-tauri/src/worktrees/recycle.rs)、[独立恢复](../src-tauri/src/worktrees/recover.rs)和[删除](../src-tauri/src/worktrees/removal.rs)。检查连接、进程、锁、Git 起点、分支和实际捕获的文件。等待超时不能释放仍在工作的后台许可。仅对明确归属的归档位置，先验证独立恢复材料，再精确确认删除；独立恢复另建目录，不覆盖原位置或改写仓库引用。

[恢复资料](../src-tauri/src/worktrees/recovery_pack.rs)有明确格式与容量约束。Windows 端[保存与核验](../src-tauri/src/worktrees/recovery_material_windows.rs)区分普通与完整安全资料，普通格式不保证完整 SACL，旧完整记录不得降级。Unix 采用非强制 Git 移除，Windows [按原对象句柄移除](../src-tauri/src/worktrees/remove_windows.rs)。范围不明时保留原件。见[工作树场景](specs/request-control.md#ac-workspace-01)。

### 存储故障与恢复

[StorageRecovery.tsx](../src/components/StorageRecovery.tsx) 在进入工作台前检查存储状态；只读、满盘、权限、损坏等由后端结构化原因分类，不解析任意错误文字猜测。可明确重试、查看资料位置或导出；可验证快照与未验证原文件副本分别标记，失败材料保留，不伪造成功副本。

[restore_commands.rs](../src-tauri/src/storage_recovery/restore_commands.rs) 在元数据库可用、但草稿或准备记录读取失败且尚未进入工作台时，允许从有效副本恢复相应项目；[database_commands.rs](../src-tauri/src/storage_recovery/database_commands.rs) 仅在无可编辑元数据库的存储故障壳提供完整Farfold元数据库恢复。预览捕获独立材料，确认前复核当前状态并保留原材料；完整库替换后重启复查，未知时核对原结果，不重复恢复。恢复不替换 Agent 历史、系统凭据或项目，不是全应用数据备份/迁移承诺。

### 进程、通知与诊断

后端持有实际子进程及进程组和管道归属，标准错误持续排空；停止请求、退出码、管道EOF及进程组是否仍在分别处理。归属未确认时保留关闭状态，不按名称杀进程或批量清临时目录。[supervisor.rs](../src-tauri/src/supervisor.rs) 只回收能验证归属的遗留进程，旧不可信记录不用于终止其他进程。

通知有“需要处理”和“完成”两项独立偏好，默认关闭。完成提交从真实发送路径登记请求，只有匹配的正常结束、无未解决审批/工具/任务及失败信号等条件满足才进入系统提交，历史回放或单纯显示回复不触发。失效提醒会在可撤回阶段复核归属。系统接收、实际显示、声音和点击定位分别核证。

前台只为另一对话的新审批放行。[页面挂载](../src/runtime/desktop_notifications.ts)时向主窗口取一次顺序号，页面仍有效才登记。关页沿用原号与随机标识。[原生端](../src-tauri/src/desktop_notifications/approval.rs)只在进程内保留最近一次生效的登记或关闭状态。取号本身不改变当前页，也不占用系统提醒的提交序号。

[诊断](../src-tauri/src/diagnostics.rs)取白名单数据。协议与启动统计仅记录受控类别和字节等信息，不保存正文、密钥或任意标准错误。管道读写统计不证明对端已处理或退出。见[数据与诊断场景](specs/request-control.md#ac-storage-01)。

## 平台边界

共用工作台、会话协议与元数据走上面的入口。系统差异集中在以下位置，适用验证查[工程检查](development-delivery.md#工程检查)。普通开发模式与正式应用可能共用同一标识及数据位置，桌面隔离限[工作树手册](maintenance/worktree-desktop.md)。

| 能力       | macOS                                                                                          | Windows                                                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 入口与安装 | [主配置](../src-tauri/tauri.conf.json) 的 app 目标，[原生退出](../src-tauri/src/macos_quit.rs) | [平台配置](../src-tauri/tauri.windows.conf.json) 覆盖为当前用户 NSIS 安装                                                      |
| 凭据       | [钥匙串](../src-tauri/src/auth.rs)                                                             | [凭据管理器](../src-tauri/src/auth/windows_vault.rs)，按当前用户登录上下文                                                     |
| 进程与终端 | [Unix 进程组](../src-tauri/src/process_platform.rs)和[终端](../src-tauri/src/pty.rs)           | [Windows 进程与 Job](../src-tauri/src/windows_process.rs)、终端及[文件句柄与重解析点](../src-tauri/src/file_access/windows.rs) |
| 网页       | [原生内容视图](../src-tauri/native/BrowserWorkspace.m)                                         | [独立 WebView2](../src-tauri/src/browser_workspace/windows/mod.rs)                                                             |
| 通知       | [系统通知](../src-tauri/native/DesktopNotifications.m)                                         | [Toast](../src-tauri/src/desktop_notifications/windows.rs)，点击回调依赖运行中的应用                                           |

本候选由[启动上下文](../src-tauri/src/lib.rs)在 Windows 配置主窗居中和防溢出，保留 Mac 默认行为。主线 `077230256` 的两端菜单均称“访达”。本候选[工作位置菜单](../src/runtime/library_strings.ts)和[打开错误](../src-tauri/src/file_delivery_commands.rs)按平台命名，打开方式不变。[通知反馈](../src-tauri/src/desktop_notifications/test_notification.rs)按准备、许可和提交结果区分。文案、实际打开、提醒送达及点击分别查[平台证据](status.md#p49)和[验收场景](specs/infra-journeys.md#ac-windows-01)。
