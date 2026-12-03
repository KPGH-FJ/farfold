# Farfold AI Coding Entrypoint

本仓库是 Farfold 唯一可写检出。本文只保留现行授权、开发纪律与工具入口；[整理前原文](https://github.com/KPGH-FJ/farfold/blob/a68888820579219c1d208a8ca5e78f66d1f88353/AGENTS.md)仅供追溯，不恢复旧执行顺序、一次性权限或已撤销门槛。

## 现行授权与边界

- 当前首发 21 家，按 `PRODUCT.md` §3 八项及适用要求验收。2026-12-01 用户授权其中 19 家逐家从正式入口核 S1–S8；正式 Agent 实测按家串行，准备和独立调查可并行。Gemini CLI、Antigravity 本轮实测及登录继续暂缓。当前安排和实际缺口分别见全局优先级和状态页。
- 已授权范围内连续调查、实现、验证、修复及必要复验；已有明确选择的服务和模型允许有界真实测试。原样本单次提交，结果未知保持停发并保护原件，不为补证重发。缺账号、密钥、本人登录验证或系统条件只阻塞对应项，继续独立工作。
- 保留用户选择的账号、服务、模型与推理等级，按当前已确认并保存的配置执行；不静默换号、换付费来源或泛化其他 Agent 的模型授权。CodeBuddy 独立测试草稿获准 `Hy4 / On`，OpenCode 和 MiniMax 曾获准使用用户配置的小米 MiMo；Mistral Vibe 沿已选服务和模型继续验收，不恢复旧两次限制。上述历史选择不用于回滚后续已确认配置；各家当前值、额度及 Claude 托管认证交接限制以状态和直接回执核实。
- fast-agent 官方工具终端的命令由用户逐次批准，展示实际程序、逐项参数和工作目录，按 `PRODUCT.md` §11 实现原请求归属与实际停止。只读历史补充仅准同安装的 `fast-agent export <原对话ID> --agent <原角色> --format codex --output <临时文件>`；读后清理临时文件，不发送模型请求、不改原历史、不新增正文账本，失败不冒充完整恢复。
- 公开网页操作仍限既有只读授权；登录、秘密输入及敏感网页操作不因本授权扩大。网页读取继续原工具请求；内容栏收起隐藏页面并保留许可，关闭或换页撤回。
- 正式更新前核活动工作、正常保存退出并保护数据，再替换唯一正式应用；不得强制结束用户工作、伪造结束回执或手写生产数据。已有授权不免除这些保护核查。
- 保护 Agent 程序、账号、凭据、配置、外部历史及当前对话、草稿、附件和待发。移出首发不删除这些内容。旧的一次性开发数据清理、Git 推送或 main 合并授权不扩成永久清空或发布权限；精确范围按当次授权执行。
- macOS 能力完成后再恢复 Windows；签名、公证、公开分发和更新渠道以用户认可能力为前提。旁白实听及准确播报验证暂缓，不记通过，也不阻塞其余工作。交互由开发方自查，不恢复旧待用户 UI 评审。六条旅程验收门槛已撤销，当前不要求第二台电脑或另一 Mac 安装验证；不得自行移到最终验收重新加入。

## 阅读顺序与职责

1. `AGENTS.md`。
2. [PRODUCT.md](PRODUCT.md) 管全局产品边界；[功能规格](docs/specs/index.md) 管已迁移功能的当前行为和场景。发现实际冲突时报告并暂停受影响的行为结论。
3. [当前事实](docs/status.md)记录实测、失败和不足。`plans/agent-access.md` 是唯一[全局优先级入口](plans/agent-access.md)。复杂任务可使用由该入口链接的 `plans/active/<任务>.md`。任务计划不另排全局队列，当前行为以适用 spec 为准。
4. 按本批 ID 运行 `corepack pnpm docs:task DEV-01`，也可使用规格验收编号及旧 ID，例如 `corepack pnpm docs:task P39`。未迁移的 NEW 条目须指定相关包，如 `corepack pnpm docs:task NEW-24 --package B,C,K`。互核状态后查原件。
5. `docs/architecture.md` 及任务相关源码、测试、配置与证据；实际行为以直接源码和验证为准。
6. 涉及交互时读 `.design/2026-09-26-agent-access-redesign/workbench/README.md`；原型只作体验参考，不代表真实接入能力。

输入或环境变化、失败、冲突和疑点出现时，补读相关契约、安全约束与原始证据并执行必要复测。历史目录仅供追溯，不恢复旧授权或门槛。首发调整详见 [当前目录范围](docs/agent-first-release.md)。

## 仓库 Skills

- 行为明确或规格已定的实现使用 [implement-feature](.agents/skills/implement-feature/SKILL.md)。
- 第三方官方行为、权限或恢复边界未知时使用 [investigate-integration](.agents/skills/investigate-integration/SKILL.md)。
- 需核工程结果或实际产品行为时使用 [verify-feature](.agents/skills/verify-feature/SKILL.md)。

## Product Boundary

- Farfold is an independent desktop UI for multiple external Agents, not an editor or an Agent. It must not embed an Agent's own UI; mature visual and interaction patterns may inform Farfold's common UI.
- Each Agent owns its loop, auth, provider/model integration, tools, permissions, history, compaction, steering, abort, resume, skills and native config. Never build a second Agent loop or fork/patch an upstream Agent or adapter.
- Connect through official surfaces: ACP preferred, official SDK/CLI allowed. Farfold launches processes, sends requests, renders events and persists only Farfold-owned metadata.
- One Session keeps one Agent, one native session and its service source. Agent-exposed model/reasoning changes occur between completed requests. Busy or uncertain work blocks changes; only confirmed, saved configuration becomes the next request and restore baseline. Retain historical messages.
- Canonical LifeModel requires source evidence, an atomic Proposal and explicit user approval.

## 通用接入纪律（对全部 Agent 生效，违反即打回）

1. Agent = `{id, command, args, env}`，兼容性以 ACP `initialize` 握手判断。不得校验程序二进制 SHA、pin 版本（registry 下载归档 sha256 除外）、`env_clear`、创建私有 HOME 或替 Agent 写配置文件。
2. Thread/Composer/审批/Settings 只有一套实现。差异仅由 `agentCapabilities`、`configOptions`、`authMethods` 及接入层验证的官方服务配置能力驱动；禁止 Agent 专属 Panel 或 UI 分支，`acp_client` 外不得出现 Agent 专属逻辑。
3. 用户文案遵守 `PRODUCT.md` §5。禁用词：Runtime、Host、ACP、原生、绑定、代次、投影、占用、Working Copy、Session、Turn、构建、引用、对账、沉降、上游、sidecar、adapter；内部标识符和注释除外。提交前检查 `src/runtime/strings.ts`、组件及直接展示的后端错误；集中字符串测试不替代安装版错误路径检查。
4. 认证使用 `authMethods`：`agent` 调 `authenticate`，`terminal` 用内嵌 PTY。托管凭据存 Keychain，不入库、日志或外部启动诊断配置；通过用户所选服务的官方环境或认证/配置接口交付。保存 API 不自动分发凭据，选择服务才授权本次使用。
5. 存储限 meta_store 的会话索引（agent_id、cwd、native_session_id、标题、置顶、归档）、settings、LifeModel 数据；禁止重建 Turn/事件账本、会话绑定一致性表及 locator/generation 体系。
6. 不恢复旧三个 adapter、runtime_registry、codex_installation、managed_provider、interaction_registry、三个 Panel 及专属 runtime 模块，不留兼容层、fail-closed 占位或注释墓碑；删除专属代码时一并删其测试。历史总账见 `docs/archive/plans/2026-10-06-before-product-development.md`。
7. 不新增 `env`/`VITE_*`、QA/shadow 环境变量；测试钩子放测试文件。
8. 单片文件不超过 1.5k 行；超出即拆模块。新增依赖须已存在至少 7 天，禁止 floating `latest`/`>=`。
9. 当前首发各家逐项按八项验收；不漏、不多、不空及布局行为一致是共用呈现要求，不等于完整接入。代表、模拟、配置和工程检查只证明实际覆盖范围，不冒称认证、真实请求或全项通过。

## 开发约定

- 使用适用 Skill 和[研发交付说明](docs/development-delivery.md)接手和验证。小缺陷走定向检查，稳定功能批走适用工程检查、独立复核和平台实测。条件不足只阻塞对应项，阶段交接回写当前计划。
- 主代理整合，独立调查、模块和复核按边界委派，避免共享文件冲突、重复调查和构建争用。等待优先用完成事件、游标及有界长等待；状态未变不反复读完整历史。耗时、返工和资源收益按实际回执报告，不先宣称节省比例。
- Agent 事件及未知 envelope 原样进事件总线，UI 只归一化呈现。ACP 使用官方 `agent-client-protocol` Rust crate；仅执行 registry 或用户显式配置的命令，不从项目目录读取启动配置。
- 本机仅保留 `/Applications/Farfold.app`，标识 `ai.farfold.desktop`；不建 Dev/Test/QA 应用或应用备份。必要更新直接替换，安装验证后清理重复 `.app` 产物。
- 新证据更新唯一当前结论：已归并条目只更新状态页并核受影响链接；未归并条目同批更新状态和参考进度。已修问题移出当前待修项，旧失败按下述规则留证；顺序变化再改计划。提交前实际运行本批 `docs:task` 互核，并做 `docs:check`；文档一致性不等于行为修复或产品验收。
- 按 `docs/README.md` 管理目录；保护未提交工作，不记录或提交 API Key。`src-tauri/target/` 混有历史备份，禁止整体清空；源码、Git、正式应用及 Agent 数据不纳入临时产物清理。

## 输出与证据留存

以下规则适用于 `output/` 及同用途研发产物；按文件或完整数据组的实际用途判断，不将整个日期目录自动视为证据。未跟踪、未直接引用、扩展名或文件大小均不能单独决定删除。

1. **可重建临时产物**：任务结束后清理人工测试载荷、展开的临时工具链、可重新取得的下载包、已被替代的内部安装候选及派生工作副本；先核准确归属、无独有修改、无活动使用者。保留必要生成脚本、来源/版本/摘要与操作结果。指定用于未决故障同包复验的旧二进制保留对应版本。
2. **正式验收及未决问题**：每个结论保留足以复核的一套原始回执、必要脚本、输入和实际成品；未解决问题保留必要前后状态及唯一样本。不要求同目录所有中间尝试连带永久保存，不以摘要替代必要原件，也不靠重发真实请求补证。
3. **已结案历史材料和重复备份**：核清用途后归档、压缩、去重或轮换，不无限累积完整副本。数据库连同 WAL 等必要文件成套核对；处理旧引用并保留可核的查找方式。冻结回执不回写成新事实，删除或迁移另记简短路径、理由、摘要及结果。
4. **用户及结果未知材料**：原对话、凭据、配置、草稿、附件、待发、外部 Agent 历史、未知请求和尚未确认用途的唯一样本继续按明确边界保护；通用清理不扩大用户数据删除权限。任何唯一恢复备份须先确认保护责任已解除。

清理使用精确白名单；目录内链接仅处理链接本身，不跟随到外部，不按名称前缀扫删。留存必要删除回执即可，不为清理再复制整库、整项目或制造大量重复清单。旧批次“本次保留”只记录当时边界，不扩为全部输出永久保留。

## Checks

```sh
corepack pnpm format:check
corepack pnpm typecheck
corepack pnpm test
corepack pnpm build
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --locked -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

<!-- aoci:begin -->

## AOCI 仓库认知

- AOCI 提供仓库级认知；当前会话运行合同以 `aoci_rules` 为准，Plan、Guide、Schema、Spec 和 Validator 规定实时流程及判据。本文件不复制工具手册，也不修改全量交付、认知证明或恢复政策。
- 新 Run 先调用 `aoci_rules`；上下文恢复时按当前合同重取合同及认知。需要建立或刷新时调用 `aoci_overview` 并完整遵守其交付和认证流程。可靠认知复用；容量停止、未决恢复及不可靠状态按工具合同处理，不伪称完整系统认知可靠。
- 索引不能替代任务所需的源码、测试、配置及原始证据。索引语义须由模型理解真实绑定证据后创作，不用路径、AST、规则或模板代写，不伪造语义、Receipt 或 authoring 声明；证据不足不猜写，按当前支持的流程报告。
- 纯只读或无受管理对象变化的任务不维护。受管理对象达到最终稳定状态后调用一次 `aoci_maintain`，按机器签发的完整批次使用 `aoci_update_entry`；维护后再改受管理对象须重新收尾。初始化及专项流程只按实时 Guide，不用维护工具替代建立流程。
- 用户明确的写入限制优先；仅限制业务文件时可收尾维护托管索引和 Baseline，显式禁止索引、元数据、`.aoci` 或任何额外写入时不得擅写。运行审计记录与严格零写入的边界按当前合同说明；不以 Memory 代替当前认知，也不绕过审批、冲突、CAS、安全或 Recovery 条件。

<!-- aoci:end -->
