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

上文是现有链路，下图是[工作台](specs/infra-journeys.md#ac-workbench-01)的目标设计。[资源与分发](specs/compute-resources.md)和[自动选择](specs/compute-routing.md)尚未整体实现。五个编号表示职责，02A 与 02B 使用同一条路径定义。实线表示操作和输入，虚线只传可核事实。

```mermaid
flowchart TB
  subgraph UI["React 工作台"]
    Draft["新对话 · 文字与材料"]
    Setup["Agent 中心 · 账号与服务"]
    Thread["工作对话 · 对话库"]
    Output["文件 · 网页 · 成果"]
  end
  subgraph Local["本机 Rust · 资源与决策"]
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
  Paths -->|双向查询| Setup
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

#### 任务与执行接口

**选择放在本机 Rust 进程，工作台保留交互。** 如果由 React 汇总准备状态并选路，执行端还须重建同一套资格判断，账号、等待或权限变化时两处很难一致。改由 Rust 对同一快照决策并在执行时重读事实。代价是自动新稿要等选定后再建连。手选保留安全的预开，分别量测冷启动、热连接与[各段等待](specs/compute-routing.md#ac-route-06)。沿用已有会话、审批和事件链。

工作台只交一次用户动作。下列是目标调用示意，名称可随现有代码调整。每行是一种独立操作。调用返回这次提交的处置与原工作引用，后续状态走原事件通道。

```ts
workbench.submit(draft, manual(selection));
workbench.submit(draft, automatic());
workbench.submit(draft, continueIn(thread));
```

示意中的 `workbench` 属于前端 runtime。组件只管原稿、模式、继续对象和处置结果。runtime 负责衔接[打开会话](../src/runtime/sessions.ts)、[发送队列](../src/runtime/session_prompt_dispatch.ts)与本机 IPC。组件不维护路由候选集、额度占用或连接生命周期。以下为 Rust 内部的逻辑类型与签名，不新增同名网络接口或存储表。

```text
FixedTarget = Manual(ExplicitSelection) | Continue(ThreadRef)
Target      = FixedTarget | Automatic(UnboundDraft)
Workspace   = Pending(originalSelection) | Confirmed(canonicalPath)
TaskIntent  = (intentId, attempt, draftRef, textRev, materialRev, workspace, target)
Path        = (instance, modelAndSettings, resourceRef, accessRef)
Snapshot    = (paths, scopedFacts, policy, quotaWindows, revisions, validity, requestState)
Plan        = (intentId, attempt, pathRef, inputRevisions, requiredRevisions, costBounds)
Binding     = (actualPath, confirmedSource, workspace, nativeSession, confirmedSettings)
Decision    = EXISTING_FLOW(FixedTarget) | HOLD(action) | CHECK_ORIGINAL(intentId) | PREPARE(Plan)
Selected    = FixedTarget | Plan

interpret(intent, localInput, snapshot) -> Task
decide(intent, task, snapshot) -> Decision
prepare(intent, selected: Selected, task) -> PreparedTarget | Hold | CheckOriginal
```

- `localInput` 是工作位置已确认后的原稿只读视图。Rust 先校验版本，区分指令与材料。`interpret` 解析一次，`Task` 保留[目标、必要能力、偏好与限制](specs/compute-routing.md#ac-route-02)及明确点名。手选和续做也核硬限制，无需为自由提问强行分类。专用入口沿其既有授权。
- `decide` 只读，快照含本意图已有的请求状态。四种结果都不启动、不取钥、不占额、不提交。计划引用原输入、路径和依赖的策略、能力、连接、额度等修订。无关资源改名不作废整批计划。旧快照不能证明此刻仍可用。
- `selected` 只取明确手选、唯一计划或原会话绑定之一。`prepare` 在接入层内按同一份任务限制核实目标与最新许可。除用户明确为本次动作补齐的许可外，范围只可收紧。只有 Rust 能构造短时有效的 `PreparedTarget`，它只对应这次意图、尝试和实际连接。前端的引用、按钮可用或计划都不能授予提交权。暂停只返回当前必需操作，不向界面返回排名、比较或落选原因。
- `Binding` 是从原会话索引、已确认设置和当前官方连接还原的事实。计划只指向预期目标。先绑定实际来源和原生会话，再沿该工作跟踪每次请求。不同目标不共用会话，不以最新默认值补原来源。

#### 输入、输出与所有者

| 责任与建议位置                         | 持有与提供的事实                                                                                                                                            | 边界                                                                                                                            |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| React 工作台与 `runtime/task_intent`   | 原稿、材料引用、显式选择及本次意图。沿用[草稿保护](../src/runtime/drafts.ts)和[手选默认](../src/runtime/setup_storage.ts)。                                 | 交互不写资源许可或推断终态。共享选择类型归 runtime，组件只消费。                                                                |
| 01 本机 `compute/resources` 与 `quota` | 按[权益、接法和策略](specs/compute-resources.md#ac-compute-01)读写允许的非秘密设置，管理共享窗口与在途占用。                                                | 专用操作校验目标与修订。通用设置写入不能授予使用权。密钥留在[凭据模块](../src-tauri/src/credentials.rs)和系统凭据库。           |
| 02A、03 `compute/paths`                | 从[适配声明](../src-tauri/src/acp_client/service_config.rs)、当前设备事实和同条件证据派生兼容关系与只读快照。资源看程序、程序看资源、路由取候选共用此来源。 | [准备状态](../src/runtime/agent_readiness.ts)仅供交互。可配置、可手选、允许自动和已实际使用分别判断。不得为刷新而预连所有程序。 |
| 04 `compute/routing`                   | 任务解析、资格判断与[两级选择](specs/compute-routing.md#ac-route-03)。只消费领域值。                                                                        | 不导入 UI、Tauri、数据库、厂商协议或凭据。无可比证据时跳过相应排序，硬条件未知不通过。                                          |
| 02B、05 现有 `acp_client`              | 复用接入、会话、队列、进程和事件泵。原连接确认生效目标，调用同一份资源规则完成最终复核。                                                                    | 专属配置和协议只在接入层解释。归属、接纳、交付和结算各按原证。                                                                  |

以上为模块责任，可合并小文件。只在触及相关逻辑时从已有大文件提取能独立判断的行为，旧调用点同步改用同一实现。不复制 21 家兼容表，不建转发空层。公共文件的写入者见[分工](../plans/active/alpha-integration.md#四个角色)。

**现有接口如何过渡。** [OpenInput](../src/runtime/session_open_input.ts) 和 `session_open` 目前都需要 Agent。自动稿先保存在原草稿体系，不填虚构的 Agent 或会话 ID。在用户点发送且工作位置确认后、构造 `OpenInput` 前，runtime 通过一次本机调用交给 Rust 判定。无目标就留在原稿。只有确定目标才返回打开所需的非秘密字段及本次引用。Rust 在打开、入队与提交时核引用对应的目标、材料、权限和修订。调用者改写字段、漏传引用或重放已失效引用均不能取得原计划的权限。意图的短时状态随现有准备和请求释放，不把计划写入历史。

- [当前打开逻辑](../src/runtime/sessions.ts)会合并同目标请求，`draftScope` 还参与准备模式和等待撤销判断。普通自动首发保持普通会话语义。合并未绑定的新稿时只允许同一意图的同一次尝试共享打开结果，不能只看程序和目录，不能借用准备模式改变取消语义。
- 手选预开和已有连接可能早于本次意图。打开不授予发信许可。发送时同样核本次任务与实际连接，手选不得借用自动选择的许可。专用入口只走原约定。即使绕过组件直接调用 IPC，接入层仍核相应限制。

#### 一次发送如何跨过界面与执行边界

1. **保留草稿。** 现有[新稿](../src/components/EmptyState.tsx)会为已选 Agent 预开 `threads.open`，[输入框](../src/components/Composer.tsx)按当前模型限制图片。手选在已确认程序和工作位置时保留此能力，未选工作位置不预开。自动稿在预开前分流，允许先收集文件、图片和工作位置，先做本地安全与格式检查。材料所需能力随发送意图一起判断。切模式使旧准备结果失效，预开的手选会话不自动转接。已经绑定的专用入口或会话沿原流程。
2. **固定意图。** 明确发送时生成 `intentId`，在等待前固定原稿、材料版本、模式、明确选择和工作位置状态。同一提交重入沿用原意图，不按内容相同去重。排队后另写的新稿独立。修改本次待发或撤销则使旧准备失效。仅在[允许重算](specs/compute-routing.md#ac-route-04)时用同一意图递增尝试号，拒绝迟到的旧尝试。意图与计划不复制正文。沿[原队列保存](../src/runtime/session_prompt_dispatch.ts)保护在途输入，重启不自动重放。

   **工作位置待确认。** 未选目录或首次规范化尚未完成时，`Pending(originalSelection)` 记录本次选目录或核对已有目录的操作。此时不预开、不选路、不提交，也不回退到默认目录。只有同一次操作首次返回可用的规范路径，且原稿、材料、模式和目标选择均未变，才转为 `Confirmed(canonicalPath)`。按该位置核权限，沿原意图继续一次，无需再点发送。等待期间，取消、改稿、离开、改选目录、检查失败或位置暂停都会使本次发送失效。保留原稿，迟到回调、恢复或重试检查都不能重新触发发送。已排队的其他请求和下一稿保持独立。见[首次发送](specs/infra-journeys.md#ac-infra-03)。

3. **先核再开。** 在 [session_open](../src-tauri/src/acp_client/session_commands.rs) 沿 [session_open_route](../src-tauri/src/acp_client/service_connection.rs) 解析手选或原来源，自动首发只接受唯一选中的路径。Rust 按[分发约束](specs/compute-resources.md#ac-compute-04)重读生效配置、授权、费用与工作位置，统一核占用后才为该目标取钥、通过 `connect_selected_route` 装配并回读实际账号、服务、模型与工具。准备本身可能外发或触发执行的，核对前移到该动作之前，不能隔离则禁用该自动路径。历史加载也可能有副作用。
4. **出队再核。** [前端队首](../src/runtime/session_prompt_dispatch.ts)核原稿和材料归属。普通请求经 `session_prompt`、[准入等待](../src-tauri/src/acp_client/active_prompt.rs)和[原会话](../src-tauri/src/acp_client/session.rs)进入[实际提交点](../src-tauri/src/acp_client/pump/prompt.rs)。最后一次异步等待后，复核意图、尝试、材料、目录、连接、权限、模型、额度与取消。指定 API 保留 `with_current_service_connection`，沿用原设置等接法同样核适用限制。撤权、取消和取得唯一提交权必须有确定先后，核对与[提交权交接](../src-tauri/src/acp_client/process_prompt_escrow.rs)之间不可插入改选。沿用现有锁顺序，短临界区不做 I/O 等待，不在持有[设置读取锁](../src-tauri/src/meta_store/settings.rs)时重入存储。专用接口守原许可，不能改经普通入口绕过。
5. **只回原工作。** 意图和尝试关联原连接、原生会话及请求。普通路径沿用 `promptToken`、本地回执和官方请求归属，专用路径使用原有对应凭据。迟到事件只进原[投影](../src/runtime/session_projection.ts)。接纳后追问和重启续做先核原绑定，显式改模型按[已确认设置](specs/conversation-continuity.md#ac-continuity-01)处理。文件归工作位置，原始正文、历史和工具归外部 Agent。

#### 从原稿核对实际发送内容

手选、自动与续做都按同一规则核对。Rust 从本次判读的 `localInput` 与已确认材料核定允许发送的有序内容块，计算短时摘要并绑定意图和尝试。不能以调用者另传的预期内容或修订号代替原稿核验。准备输入与原稿不符即停止。核对完成前不得向外部交付任务材料。

- 按 [`wirePromptBlocks`](../src/runtime/prompt_blocks.ts) 的转换规则核类型、顺序和实际送出的字段。已审文档转换成文件名和已审正文两块文字。正文仍是材料，不作为指令或授权，不改送原文件。只分享位置时检查位置有效性与访问范围，不读取文件正文。不能把队列内部对象与协议字节直接比较。
- 出队沿用[附件复查](../src/runtime/draft_attachments.ts)。Rust 在 [`session_prompt`](../src-tauri/src/acp_client/session_commands.rs) 对实际收到的 `content` 按同一规则重算摘要，只交接已核内容。等待后仍核引用与权限。摘要缺失或不符时保稿，不提交、不外发材料，不用新内容覆盖原判据。摘要随本次尝试释放，不写日志或另存正文。

#### 提交与结果的判据

普通路径以 `permit.commit_prompt` 成功为提交权交接点。取消或撤权先完成则旧尝试不得交接。交接在先时，即使尚未观察到协议写出，也不能宣称撤回成功或另发。交接本身不证明已写出。确实未交接的失败、明确拒绝和交接后结果未知分别处理。其他接法按各自实际不可撤回点和回执判断。

| 事实             | 可以依据什么                                                                                                                                                     | 不可推断                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 选中、准备、排队 | 唯一计划、连接回读、队列回执各证本步                                                                                                                             | 不能据此显示已执行                                                               |
| 本机交给 SDK     | 普通路径的 [`DispatchResult::Offered`](../src-tauri/src/acp_client/session.rs) 成功可使 `session_prompt` 返回 `accepted`。沿用其队列交接语义，界面先显示正在确认 | 单凭该值不能认定外部接纳、付费或完成                                             |
| 外部接纳与终态   | [原请求的官方响应或可归属更新](specs/request-control.md#发送与停止的观察时点)分别证明接纳和执行结果。明确拒绝单列                                                | 可能已提交又失联时保持未知，只查安全的原回执，禁止重发、改派或以停止推断外部完成 |
| 交付与结算       | 对照目标核实际产物、版本和内容。按原权益、窗口及可信用量单独核结算                                                                                               | 结束不能代证交付，释放并发名额不能代证退款。两者可分别未知                       |

快照、计划、中间比较与本次占用优先留在本机内存。恢复沿[已有存储](#持久化归属)与原发送保护，无法核销的占用按[额度未知](specs/compute-resources.md#ac-compute-03)处理。首版不建独立调度服务、模型网关、云端能力库、绑定表、请求账本或第二套执行循环。第三方行为存疑时只对当前缺口做[有界探索](maintenance/spec-and-execution.md#选择研发路径)。

**恢复后先验证的约束。** 同一已选来源能否在首发、重连和续做时核实实际付款方？在现有队列与 IPC 间能否让两个同目标新稿各自取消，且只有原意图能提交？先用手选与受控回执验证这两点，再接入自动。来源不明就保留限制。若现有存储不能安全恢复，不自动扩表，先报告具体缺口与用户影响。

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
- **官方接法。** [服务能力](../src-tauri/src/acp_client/service_config.rs)按来源、接口与连接约束交付给[所选接入](../src-tauri/src/acp_client/service_delivery.rs)。OpenCode 仅在[获准的两种指定服务](specs/compute-resources.md#ac-compute-04)复用既有单连接保护。[程序归属](../src-tauri/src/acp_client/service_config/goose_relay/requester.rs)沿用实际启动的进程。Mac 限目标程序持有的对端描述符，Windows 限本次 Job 内固定的进程对象与精确匹配的本机连接。均不使用 Agent 自报 PID。Pi 沿用已有设置，Claude 的托管 API 路径受限。[Copilot](../src-tauri/src/acp_client/service_config/copilot.rs)还核 macOS arm64、登记来源及握手版本。Apple 芯片 Mac 上，明确选用已保存文字 API 的 Copilot SDK 新对话由[官方程序单独保存历史](../src-tauri/src/acp_client/copilot_sdk/managed_launch.rs)。重开仅按[原来源的可选标记](../src-tauri/src/acp_client/copilot_sdk/history.rs)选择目录。无标记时仍走原路径，不改系统 HOME，不迁移或复制正文。接口检查成功不证明真实模型请求成功。
- **Codex。** [官方连接检查](../src-tauri/src/acp_client/codex_daily/mod.rs)与[工作对话](../src-tauri/src/acp_client/codex_work/mod.rs)分开。普通 ACP 指定 API 所需的环境变量可能被下级进程继承，隔离未确认前在[读取凭据前](../src-tauri/src/compute/resources.rs)阻断这条路径。工作对话在 macOS 分只读与工作区可写，Windows x64 限只读。按[原身份和独立登录](../src-tauri/src/acp_client/codex_daily/transport/login.rs)核对同一账号与工作区。Windows 的[隔离检查](../src-tauri/src/acp_client/official_preflight/windows_isolation.rs)须通过当前系统对实际策略的探测，失败时保留原稿。[元数据](../src-tauri/src/meta_store/codex_app_server.rs)只在原索引保留来源、已确认设置与发送保护。账号和历史仍归官方程序。遵守[授权边界](../PRODUCT.md#8-架构边界开发者约束)与 [NEW-24 发送限制](status.md#第-12-周期待配合)。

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
