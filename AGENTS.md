# Farfold 研发接手入口

**以本次用户目标和边界为先。** 咨询、只读、只要方案时按范围回答就停，不领任务。研发先读[唯一活动计划的当前接续](plans/agent-access.md#当前接续)，再核[当前结论](docs/status.md#当前结论)。分清主线、候选和实装。历史、工具和计划不增加授权，批准仅限对应候选。

**独立云端检出先看[本地与云端协作](docs/maintenance/task-context.md#本地与云端协作)。** 只接本次明确委托，核对完整提交。查不到本机游标不代表空闲。只读冷接手按指定快照核查，禁止登记、领任务或接管其他工作。

原库执行者在开工、恢复、换项和交付前从[已核主线入口](docs/maintenance/task-context.md#跨树入口)运行 `node "$entry/scripts/read-agent-task.mjs" --flow brief --live`。按[会话协作](docs/maintenance/task-context.md#会话协作)查原编号、实际差异和已有处置。获准的新工作在自己的树用 `--flow enter --live` 登记，已有工作先查原主责。按需自动接替协调，不让用户指定主 Agent。离线、旧入口、归属不明或未关联项只查证，不据此派工。

**已恢复邀请内测 G1–G4 的研发、工程验证与研发分工。** 按[活动计划](plans/agent-access.md#当前可做)、[执行与接回规则](docs/maintenance/spec-and-execution.md#任务级执行计划结构)和[验收范围](docs/development-delivery.md#首版阻断条件)推进。限获准的源码、测试、文档、本地提交、隔离验证和独审。云端仅限可公开源码及合成样本。正式安装更新、真实调用、账号与费用、历史暂停项、公开送审、合入、发包及邀请仍须另核授权。旧许可、PR、到期提示或查询结果均不增加权限。

## 按问题查原件

- 产品面向谁、承诺什么、哪些明确后置，读唯一产品契约 [PRODUCT.md](PRODUCT.md) 和[目录](docs/agent-first-release.md#当前保留的-21-项)。目录登记、正式可用和内测推荐分别核实。实现偏差写入状态页，契约变更交负责人决定。
- 按[四项内测目标](PRODUCT.md#当前内测交付条件)选用户结果，先核[任务边界和停点](docs/maintenance/spec-and-execution.md#从目标到单项交付)。按[用户场景](docs/README.md#行为规格)找原编号，用 `corepack pnpm docs:task ARCH-34` 或 `corepack pnpm docs:task H18 P47` 核现行适用性、原条件、工作包和证据。NEW 需按场景[显式选包](docs/agent-access-requirements.md#开发中新发现的问题)。只读复核须加 `--read-only`，换项和在途等待用[跨树入口](docs/maintenance/task-context.md#跨树入口)。不从旧进度恢复任务。
- [源码和测试](docs/architecture.md#源码入口与职责)说明实现。[设计原型](.design/README.md)仅作体验参考。[交付规则](docs/development-delivery.md)区分工程、受控、安装版与真实任务。按证据覆盖范围判断成败、缺证、未测和受阻。
- 首先核本地分支、工作树、未提交变更、远端 main 和同任务 PR。对照候选提交、平台及原件，尤其是 [Windows 第四轮冷开](docs/status.md#p49)和 [ARCH-34](docs/status.md#arch-34)。输入变化、冲突、失败或存疑时按影响补核。

## 当前有效的授权与限制

**只有[活动计划](plans/agent-access.md#当前接续)和负责人明确允许相应操作时，才适用下列实测和更新权限。** 产品范围、重大架构替换、新数据用途、付费来源、敏感访问扩大、对外邀请与发包由负责人决定。原整组六条旅程门槛已撤销。无需为每项再找另一台电脑重复安装，仍须按[工程检查](docs/development-delivery.md#工程检查)核受影响平台。

### 真实 Agent 与指定例外

**恢复后可按整项约定实测范围。** 主责先合并[已有证据和缺口](docs/development-delivery.md#合并取证)，一次列清拟用平台与安装包、安装或更新次数、Agent 和接法、账号与服务、模型与推理、任务与数据、允许的操作、请求次数和费用或额度上限、有效期与停点。只在负责人明确批准的范围和余量内执行。多端、多会话共用的额度由主责统一核减，交回只记受限引用。换版先核是否仍在授权内。未含的操作、敏感访问、新账号和新增费用另核。单次限制和下列暂停项须明确解除，不随整项授权自动恢复。

**只暂停受影响操作。** 来源或权限漂移、限额将超或无法证明符合限制时先停。结果不明保留原请求和可能已用的额度，查原件，不重发。其他获准工作可独立进行。每个拟发平台都要按[首发名单](PRODUCT.md#g1-首发名单)核 G1 指定 7 家（7/7），其余 14 家保留目录，不补位。任一指定身份缺合格路径仍阻断该平台内测。G2–G4 和共用安全要求不变。以上规则本身不授予任何实测权限。

- 有界实测只沿明确选择的 Agent、账号、服务、模型、推理及原对话。禁止静默切换或使用未经授权的付费服务。登录、新账号、密钥和二次验证由用户本人处理。无额度、席位、样本或环境时暂停该路径。已派发但结果未知时保护原工作，不补发。
- Gemini CLI 与 Antigravity 的登录和授权、旁白实听与准确播报暂缓，保留原要求。Claude 订阅、Console 与托管 Messages 分开核[依赖及权限](docs/status.md#第-12-周期待配合)。
- CodeBuddy 的独立测试草稿限 Hy4 / On。MiniMax 可用已有小米 MiMo 新建及同配置续答。Mistral Vibe 沿已选服务和模型。OpenCode 可用已配置的小米 MiMo v2.6 Flash。
- fast-agent 的已核 ACP 工具终端按[契约 §11](PRODUCT.md#11-共享网页与真实文件交付2026-10-03-新授权)逐命令审批，显示实际程序、逐项参数和工作目录。指定原对话先核原 Agent、位置与服务，只能用同一已选安装的 `fast-agent export <原对话ID> --agent <原角色> --format codex --output <临时文件>` 补只读历史。读完清理本次临时文件，不改原记录、不记正文账本、不借此发送。[原 CLI 带入样本仍暂停发送](docs/status.md#p33)。公开网页许可及撤回同见 §11。
- Codex 新对话获准按[契约 §8](PRODUCT.md#8-架构边界开发者约束)用官方 App Server 和独立 Codex 目录。同一账号和工作区，保留原目录、历史与系统 HOME。零发送核查限已有正式准备页只读回执、正常新建与按原 ID 冷开时同一官方连接的文件范围、工具网络和审批，逐连接核账号、服务、模型与推理。
- **NEW-24 仅恢复本轮获准范围**。三次历史单项许可均已用，失败尝试的厂商接纳与用量未知，旧请求不补发。本轮新请求仅限主责在已独审的冻结正式候选按[受限批准](plans/active/alpha-integration.md#当前执行位置)执行，须逐次核同一官方连接的实际权限与恢复条件。运行 `corepack pnpm docs:task NEW-24 --package B,C,K` 核[原件](docs/status.md#arch-08)与[限制](docs/status.md#能力与验证范围)。

### 应用、数据与候选

- macOS 只保留 `/Applications/Farfold.app`，统一标识 `ai.farfold.desktop`，不建 Dev/Test/QA 应用或应用备份。更新前核无活动工作、正常保存退出与数据保留，更新后只移除明确归属的重复应用产物。仅可逐条正常退出无活动工作且归属明确的自有测试进程。
- 普通 `tauri dev` 可能使用正式数据。隔离验证仅用[工作树桌面入口](docs/maintenance/worktree-desktop.md#隔离与验收范围)，核候选摘要、私有数据、合成样本、进程和窗口，禁止联网与外部 Agent。正式身份核[应用回执](docs/development-delivery.md#正式应用回执)。每个桌面同时仅一组前台操作，用户接管即暂停。测试节点不持审批和合入凭据。
- 禁止伪造回执、手写生产数据或强制结束工作。清理须有当前授权、精确清单与实际归属，不沿用旧清单或按前缀删除。保护源码、未提交工作、Git、正式应用、备份、用户数据、程序、配置、凭据和证据。`src-tauri/target/` 混有历史备份，禁止整体清空。

## 通用接入纪律（对全部 Agent 生效，违反即打回）

1. 普通 ACP 用官方 Rust `agent-client-protocol`，通过 `initialize` 核兼容性。产品契约明定的官方接法按同一官方连接核对能力与身份。只执行 registry 条目或用户显式配置的命令，禁止从项目目录发现启动配置。外部 Agent 不校验程序二进制 SHA、不锁版本（registry 条目自带的下载归档 sha256 除外）、不 `env_clear`、不改 HOME、不代写 Agent 配置。
2. Thread、Composer、审批与 Settings 共用一套实现；界面只由 `agentCapabilities`、`configOptions`、`authMethods` 及接入层已核的官方服务能力驱动，禁止 Agent 专属面板和写死分支。Agent 专属协议、进程和能力解释归 `acp_client`。已批准的 Codex 例外由[接入层](src-tauri/src/acp_client/codex_daily/mod.rs)处理官方连接；[元数据模块](src-tauri/src/meta_store/codex_app_server.rs)限原索引的来源、已确认设置和窄范围发送保护。为其他接法扩权或新增专属存储前，核对契约和明确授权。
3. 按[产品契约 §5](PRODUCT.md#5-术语表ui-用词--工程词)的完整术语表及 UI 禁用词查 `src/runtime/strings.ts`、组件文案和直接展示的后端错误。集中字符串测试随 `corepack pnpm test` 执行，适用的安装版错误路径另验。
4. 按 `authMethods` 认证，`agent` 型调用 `authenticate`，`terminal` 型使用内嵌 PTY。Farfold 托管密钥只存系统凭据库（macOS 钥匙串、Windows 凭据管理器），选择服务时经用户选定的官方环境或认证、配置接口交付。保存 API 不自动分发。规划中的[自动选择](docs/specs/compute-routing.md)只限明确授权的新任务，不能替研发取得账号、发送、数据或费用许可。禁止秘密进入数据库、启动诊断配置、日志或提交。
5. 自有对话索引（`agent_id`、`cwd`、`native_session_id`、标题、置顶、归档）、设置和 LifeModel 数据归 `meta_store`。安装缓存和专用页面数据按契约范围处理。禁止重建请求或事件账本、会话绑定一致性表和 locator/generation 体系。原始协议事件及未知 envelope 原样进入事件总线，UI 只作归一化呈现。
6. 阶段 1–5 的旧三个 adapter、`runtime_registry`、`codex_installation`、`managed_provider`、`interaction_registry`、三个专属 Panel 及其 `runtime/*` 模块和专属测试不得恢复。禁止兼容层、占位及注释墓碑。[历史删除总账](docs/archive/plans/2026-10-06-before-product-development.md)
7. 不新增 `env`、`VITE_*` 或 QA/shadow 开关。测试钩子在测试文件内完成。单片文件最多 1,500 行，超出拆模块。新增依赖须存在至少 7 天，禁止 floating `latest` 或 `>=`。

## 协作和交付

1. 使用本 Git 仓库。隔离已有工作、并行实施或验证指定候选时用独立工作树。先核[已有环境能否复用](docs/development-delivery.md#单项回收)、归属和退出条件，构建产物与备份、证据分放。独审可用只读快照。新检出、增加工作树或切换版本后先核代码和配置归属与权限，逐树执行 `corepack pnpm --silent task:closeout start`，须退出成功且 `ready: true`。仅单树配置下安装钩子并核验，共享设置仅核验。保留已有钩子并串接同一检查。失败时停止提交、推送和自动送审。
2. 主 Agent 负责整合。创建者在现有任务记录写明负责人、基线和资源管理方，私有位置仅记本机。按[执行方式](docs/maintenance/spec-and-execution.md)分工，避免同时写同一文件或争用构建。用完成事件与有界等待，按回执计算耗时。交接保留范围、结果、证据、未决项与恢复条件。按[单项回收](docs/development-delivery.md#单项回收)收尾。
3. 按[目录规则](docs/README.md)更新对应结论和链接。提交前运行相关 `docs:task` 并核对原件，`docs:check` 核结构。适用工程检查、平台操作、独立复核与审批依[研发交付](docs/development-delivery.md)。保留有效行为、安全、数据、旧格式和缺陷回归。退役能力或保护须先明确影响、迁移或回退与等价验证，另核[复杂度控制](docs/architecture.md#复杂度控制)。
4. 按[公开前检查](docs/development-delivery.md#公开前检查与任务收尾)用 `privacy:check` 查暂存对象，外发前核每个引用与全部新增提交，准备 PR 或自动审查前用 `privacy:review` 查候选、标题、正文和删除行，另核制品。只公开必要源码、合成样本和核准结论。原件及恢复映射只留受限端。
5. GitHub 开发使用 `flynvn`，推送和开 PR 前核对真实认证与推送身份。规则变更由 `KPGH-FJ` 按授权执行，最终批准也由其作出。[独立复核和合入](docs/development-delivery.md#独立复核和合入)须核实际预览与主线结果。
