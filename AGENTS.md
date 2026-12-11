# Farfold 研发接手入口

## 从这里接手

本仓库是 Farfold 唯一可写检出。动手前核对本地分支、工作区、远端 `main` 和同任务 PR，保护现有改动与证据。独立复核可使用只读候选快照。

| 要做的事                      | 读哪个入口                                                                                                                                                                                                                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 初次接手、确定产品边界        | 先读本页与 [PRODUCT.md](PRODUCT.md)。它是唯一产品契约。续接时补读受影响的页面规则、术语及验收条款。                                                                                                                                           |
| 确定下一步和验收出口          | 读[唯一活动计划](plans/agent-access.md)和[当前状态](docs/status.md#当前结论)。计划安排先后，状态页记录实际源码、安装、通过、失败、未知与依赖。                                                                                                |
| 按原要求读完成条件            | 运行 `corepack pnpm docs:task <原ID>`，核对专项条件、所属包和全局条件。NEW 还需传入相关包，例如 `corepack pnpm docs:task NEW-24 --package B,C,K`。优先从输出沿链接找状态与证据。尚未归并的参考进度仍须和实际原件互核。                        |
| 从用户场景找实现与验证        | 对话、恢复、停止等先查[场景规格](docs/README.md#行为规格)，反查原 ID，再沿[源码架构](docs/architecture.md#源码入口与职责)定位实际实现及测试。涉及界面改动时补读[唯一原型说明](.design/2026-09-26-agent-access-redesign/workbench/README.md)。 |
| 准备复核、PR 或检查已合入结果 | 按[研发交付](docs/development-delivery.md)选择检查，核对现行 GitHub 规则、同候选证据和合入后的主线结果。                                                                                                                                      |

具体任务优先读受影响的条款、原件、源码和测试。首次接手无需重读 151 项历史进度。输入、版本、配置、环境或证据改变时做必要复核。结构检查及证据索引命中只说明各自覆盖范围。

## 当前有效的授权与限制

- 首发为[当前 21 家](docs/agent-first-release.md#当前保留的-21-项)，各按原八项。151 条原编号、原题、完成条件及 X/Z 边界保持。第 12 周期先完成 macOS 能力，Windows 第 9 周期后续接。签名、公证、公开分发与更新渠道待用户认可能力后开展。旧整组六条旅程门槛已撤销。
- 可沿明确选定的 Agent、账号、服务、模型和推理做条件具备的有界实测。用户自行处理登录、秘密和新账号。不得静默换来源、模型或使用未授权的付费服务。Gemini CLI、Antigravity 实际授权及旁白实听暂缓，余项继续。NEW-24 受影响发送的具体边界以[当前结论](docs/status.md#arch-08)为准，历史单次许可不会续期。
- CodeBuddy 的独立测试草稿获准使用 Hy4 / On，MiniMax 获准沿已有小米 MiMo 做新对话及同配置续答，Mistral Vibe 沿已选服务和模型继续有界验收，OpenCode 获准使用已配置的小米 MiMo v2.6 Flash。原会话来源及原配置按实际分项保护。
- fast-agent 的已核官方工具终端按 [PRODUCT.md §11](PRODUCT.md#11-共享网页与真实文件交付2026-10-03-新授权) 逐命令审批，显示实际程序、参数和目录。获准使用同安装官方 export 为指定原对话补充只读历史，原记录保持。Codex 新对话获准经官方 App Server 使用独立 Codex 目录，同账号、同工作区，原目录保持。实际发送按现行授权核对。
- 更新唯一正式应用前核实无活动工作、正常保存退出和数据保留。清理只按有效授权、具体清单及精确归属执行。旧批清理登记和证据不能用作新的删除批准。保护源码、现有工作、数据、外部 Agent 配置、凭据和证据。
- 界面可借鉴已批准的通用工作台交互，继续使用 Farfold 的共用实现。公开网页读取确认、许可撤回、账号与数据边界按产品契约执行。

## Product Boundary

- Farfold is an independent product: one desktop UI for multiple external Agents. It is not an
  editor, not an Agent itself, and must not embed any Agent's own UI. Mature visual and interaction patterns may inform Farfold's own common UI.
- Each Agent owns its Agent loop, auth, provider/model integration, tools, permissions, history,
  compaction, steering, abort, resume, skills, and native config. Never implement a second Agent
  loop in Farfold; never fork or patch an upstream Agent or adapter.
- Farfold connects through official surfaces only: ACP (preferred), official SDK/CLI. It launches
  the process, sends requests, renders events, and persists only Farfold-owned metadata.
- A Session keeps one Agent, one native session, and its service source. Model and reasoning
  choices may change between completed requests when the Agent actually exposes them. Busy or
  uncertain work blocks changes; only confirmed and saved configuration becomes the next
  request and restore baseline. Historical messages are retained.
- LifeModel belongs to the user and Farfold, not to any Agent. Content may enter canonical
  LifeModel only through source evidence, an atomic Proposal, and explicit user approval.

## 通用接入纪律（对全部 Agent 生效，违反即打回）

1. Agent = `{id, command, args, env}`。普通 ACP 接入以 `initialize` 握手核兼容性。PRODUCT.md 明定的官方接法按同一官方连接核能力与身份。**不得**校验二进制
   SHA、不得 pin 版本（registry 条目自带的下载归档 sha256 除外）、不得 `env_clear`、
   不得为 Agent 创建私有 HOME 或替它写配置文件。
2. 一套 UI：Thread/Composer/审批/Settings 只有一份实现；Agent 差异只能由
   `agentCapabilities`、`configOptions`、`authMethods` 及接入层验证过的官方服务配置能力驱动显隐。**禁止**新建 Agent 专属
   Panel 或按 Agent 写死 UI 分支。Agent 专属协议、进程和能力解释留在 `acp_client`。PRODUCT.md §8 批准的 Codex App Server 例外中，[接入层](src-tauri/src/acp_client/codex_daily/mod.rs)负责官方连接，[元数据模块](src-tauri/src/meta_store/codex_app_server.rs)只保存原索引对应的来源、已确认设置与窄范围发送保护。Codex 官方目录、账号凭据、历史和系统 HOME 各归其主。新增专属存储或其他官方接法前须核对契约与明确授权。
3. UI 用词以 `PRODUCT.md` §5 术语表为准；**禁用词**（Runtime、Host、ACP、原生、绑定、代次、
   投影、占用、Working Copy、Session、Turn、构建、引用、对账、沉降、上游、sidecar、adapter）
   不得出现在任何用户可见字符串。提交前
   检查 `src/runtime/strings.ts`、组件文案及直接展示的后端错误；内部标识符与注释不是 UI 文案。
   `corepack pnpm test` 包含集中字符串检查，但不能替代安装版错误路径检查。
4. 认证走协议 `authMethods`：`agent` 型调 `authenticate`，`terminal` 型用内嵌 PTY。
   Farfold 托管凭据存 Keychain，永不入库/日志；通过用户选定服务的官方环境或认证/配置接口交付。禁止将秘密放入会被外部启动诊断记录的配置对象。保存 API 不自动分发凭据，选择服务才授权本次使用；不得替 Agent 写用户配置文件。
5. Farfold 存储仅限 meta_store：会话索引（agent_id、cwd、native_session_id、标题、置顶、
   归档）、settings、LifeModel 数据。**禁止**重建 Turn/事件账本、会话绑定一致性表、
   locator/generation 体系。
6. 旧代码（阶段 1–5 的三个 adapter、runtime_registry、codex_installation、managed_provider、
   interaction_registry、三个 Panel 及其 runtime/* 模块）一律**彻底删除**，不留兼容层、
   fail-closed 占位或注释墓碑；删代码时一并删其专属测试。历史删除总账见 docs/archive/plans/2026-10-06-before-product-development.md。
7. 不新增 `env`/`VITE_*` 开关，不新增 QA/shadow 环境变量；测试钩子在测试文件内完成。
8. 单片文件 ≤1.5k 行；超出即拆模块。新增依赖须存在 ≥7 天，禁止 floating `latest`/`>=`。
9. 当前出口 = PRODUCT.md §3 的首批八项高标准；不漏、不多、不空、布局与行为一致是共用呈现要求，不是完整接入证明。先核官方配置与共用机制，补强后对齐当前首发名单并自行复核UI/UX；真实逐家测试按当前授权和具体可用条件执行。代表与模拟结果仅证明实际覆盖路径，不冒称认证或全项通过。完成记录简记变更、提交、证据、未解决项和下一步。
10. 计划与契约冲突时以 `PRODUCT.md` 为准；实现发现契约错误时先报告用户，不擅自改契约。

## Development Rules

- 沿唯一活动计划推进 macOS arm64 共用能力和 Windows 修复，平台顺序以计划当前接续为准；每次具体展开一组依赖闭合的用户结果，写明原条件、必要输入和剩余部分，不另建任务卡、审批或第二队列。旧阶段编号不作为续接指令。
- 在已授权范围内连续调查、实现、验证和修复；小提交、单项通过和进度简报是检查点，不自动停止。缺条件仅阻塞对应项，输入未变不重复探测；到较大阶段集中审阅。
- 小增量执行受影响检查，高风险官方接口、平台与性能假设及已知失败组合前移核验；功能批稳定后集中完整工程检查、独立复核和相应平台验证。确需更新且条件具备时更新唯一正式应用并实测该批；纯文档、测试及Windows专属变化不机械触发Mac重装，失败或相关变化仍按影响补测。
- 逐家证据与资源观察随受影响能力补入，当前首发名单各八项仍逐项留证；不因每次改动机械横扫全名单或重跑无关长期负载。原条件和必要验证不减。
- 主代理统一整合，独立调查、不同模块和复核按明确边界委派；避免共享文件冲突、重复调查与构建争用。完整检查前核齐输入，复用已核工具和仍适用证据；耗时与返工从已有回执汇总，不先宣称节省比例。
- 保留 Agent 原生事件与未知 envelope：协议事件原样进事件总线，UI 只做归一化投影。
- 使用官方 `agent-client-protocol` Rust crate；仅执行 registry 条目或用户显式配置的命令；
  不从项目目录读取 Agent 启动配置。
- GitHub 开发用 `flynvn`，推送和建 PR 前核对实际认证身份。规则变更由 `KPGH-FJ` 按用户授权执行。按[研发交付](docs/development-delivery.md#独立复核和合入)核对当前工程、独立审查和适用实机证据，由 `KPGH-FJ` 最终批准。满足生效门槛后按 GitHub 原生方式合入。
- Keep one active Markdown plan（`plans/agent-access.md`）。
- 研发阶段本机只保留 `/Applications/Farfold.app`，开发与打包统一标识 `ai.farfold.desktop`；不另建 Dev/Test/QA 应用或应用备份，更新直接替换这一份。安装验证后移除重复 `.app` 产物；源码与验收证据保留。
- 文档对齐不等于功能修复或安装验收；契约与实现冲突写入 `docs/status.md`，不改低产品要求。
- 新证据改变结论时，已归并条目只更新状态页中的唯一结论并核对所有受影响任务链接；未归并条目仍同批更新状态页及参考进度，写清最新结论、证据和剩余缺口；已修问题从当前待修项移出，原失败保留在原始证据中。执行顺序变化时再改唯一计划。提交前实际运行本批 `docs:task` 并对照状态页；`docs:check` 只做结构与原条件核对。
- 目录规则见 `docs/README.md`。旧证据归档；清理只操作明确属于本项目的具体路径，禁止按名称前缀扫删。
- `src-tauri/target/` 混有历史数据备份，不能整体清空；不要删除正式应用、Agent 配置或用户历史。
- Never log or commit provider credentials or API keys.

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

## 用户决定原文与历史适用范围

以下日期段保留决定原文及当时的执行条件。当前顺序看[活动计划](plans/agent-access.md)，已有实测与具体限制看[状态页](docs/status.md)。仅沿仍生效的范围执行，已替代的家数、阶段顺序、一次性清理、发送和分支授权只用于追溯。

2026-11-17 用户允许 CodeBuddy 在独立测试草稿用 `Hy4 / On`，并确认旧 MiniMax M2.7 无额度，使用已有小米 MiMo 做新对话及同配置续答。用户授权继续 Mistral Vibe 实际验收，沿用已选服务和模型，覆盖旧的两次请求次数限制。Claude 托管 Messages 的认证交接限制继续记录。

2026-11-17 用户授权在没有可用模型时移出 siGit Code（`sigit`）。在当前登记核不到原本地 Onde 模型或可用且已选的兼容服务，移出首发目录、新接入入口与整家验收，按剩余21家八项续验。保留已有登记、程序、配置、凭据、原对话及证据。

2026-11-16 用户决定将 Kimchi（`kimchi`）移出首发目录、新接入入口与整家验收。保留已有登记、程序、配置、凭据、原对话及证据。当时剩余22家。

2026-11-16 用户决定将 Factory Droid（`factory-droid`）与 Poolside（`poolside`）移出首发目录、新接入入口与整家验收。保留已有登记、程序、配置、凭据、原对话及证据。当时剩余23家。

2026-11-16 用户决定将 DimCode（`dimcode`）移出首发目录、新接入入口与整家验收。保留已有登记、程序、配置、原对话与证据。当时剩余25家，第12周期并行排查 Factory Droid、Kimchi、Poolside。MiniMax 由用户先核额度，Gemini CLI 和 Antigravity 暂缓。

2026-11-16 用户决定保留 Qoder CLI，将 Qwen Code（`qwen-code`）移出首发目录、新接入入口与整家验收。保留已有 Qwen Code 登记、程序、配置、凭据、原对话和证据。首发 26 家仍各按八项验收。

2026-11-15 本批用户暂缓 Gemini CLI 与 Antigravity 登录，继续使用各家保存的设置和 API，对无可复验历史的接入先从正常入口创建自有样本。Nova 原设置终端已由用户保存后退出，现登记仍要求登录，官方最新 V1 审批接口不兼容，依用户授权移出首发。已有登记、程序、配置、凭据和历史保留。

2026-11-15 用户批准 fast-agent 通过官方 ACP 工具终端执行用户逐次批准的命令。审批显示实际程序、逐项参数和工作目录；依 PRODUCT.md §11 实现原请求归属和实际停止。用户同时允许使用现有原对话作为验收样本，核实对应 Agent、原位置和既有服务配置。继续使用原来的会话来源，登录与秘密由用户本人处理。

2026-11-13 用户明确旁白部分先不做，继续推进第6、7周期。旁白实听与准确播报验证暂缓，不再阻塞本轮其他工作；键盘、焦点、主题、窗口布局及其余原任务继续。暂缓不记作通过，也不删除原要求。

2026-11-13 用户在确认 OpenCode 原请求遇到免费用量限制后，明确允许改用其他免费模型。当前按其官方可选列表选择并保存，再做有界实测；本次更新 OpenCode 的原 Big Pickle 选择限制，不扩为付费、换账号或其他 Agent 的模型变更授权。 随后用户自行更新 OpenCode 并配置小米服务，明确允许用 MiMo v2.6 Flash 测试；本次 OpenCode 以该新选择为准，其他 Agent 的模型选择不变。

2026-11-13 用户明确允许将当前同安装的官方 `fast-agent export <原对话ID> --agent <原角色> --format codex --output <临时文件>` 作为 fast-agent 的只读历史补充入口。该入口与已选登记及安装对应，不发送模型请求、不修改原历史，读取结束后清理本次临时文件；不授权任意相邻程序、其他账号或模型、原历史改写及新增正文账本。原 ACP 回放与历史所有权保持，补充失败不得冒充完整恢复。

2026-11-15 用户将 Windows 后置到 macOS 能力全部完成之后。当前先推进第10–12周期的 macOS 验收，再恢复第9周期及相关 Windows 回归。保留 Windows 的验收要求与现有证据。
2026-11-15 用户要求直接剔除明确存在长期接入限制的对象。官方确认 Kimi CLI Legacy（`kimi`）停止维护，移出首发目录及本轮整家验收。保留已有程序、登记、历史、凭据及旧证据；新版 `kimi-code` 保持待独立审核。首发按当前28家逐项核验八项；151条原始要求及历史29家记录保留。
2026-11-11 用户批准先按新盘点清理，再按评审安排推进开发。只清理精确列出的可重建编译文件；历史清单仅在原路径和字节核合的条件下无损压缩，源码、Git、正式应用、数据、程序、配置、登录、备份和证据保留。清理保护复核后先修已查实的凭据、草稿恢复和Windows路径缺陷，统一当前结论入口，再续唯一计划第4–7周期；29家八项及151条原条件、具体实测限制保持。

2026-11-07 第1阶段按当前可执行条件收口后，用户授权先清理爆满空间，再继续后续开发。本次仅移除新清单内可重建编译对象/缓存，源码、未提交工作、Git、数据、程序、配置、登录、备份及证据保留。清理和保护复核完成后，恢复唯一计划第2阶段第4周期；此授权解除“停在第1阶段汇报点”，缺条件项及29家八项/151条原条件保持，不重启已知有副作用或条件未变的旧探针。

2026-11-07 用户明确当前 Farfold 内容均为可清理的开发数据，并确认清理对话、草稿、附件引用及待发内容，保留 Agent 程序、登录凭据、模型服务配置、工程源码和开发证据。允许直接使用当前 Mac 账号完成安装版保存失败与保存期间停止测试，无需另建测试账号。清理仅限 Farfold 持有的数据，不删除外部 Agent 自己的历史或工程文件；此授权覆盖本次开发数据的旧保留限制，不扩大其他数据、凭据或公开分发范围。

2026-11-07 用户评审推进方式后批准“统一后执行”，恢复第1阶段。冻结当前共用功能候选，先核旧正式版自有测试连接安全结束与未知落盘，正常退出并保护数据后更新唯一正式应用，再集中正式验收；有实际失败才补实现。第1阶段按唯一计划第1–3周期原条件收口，首波整家八项0/3与阶段进度分列，不提前引入后续阶段门槛。准确归属且无活动工作的自有测试进程可逐条正常结束，不把“全部自然退出”新增为前提；禁止强制结束用户工作、伪造结束回执或手写生产数据。调查先列假设、判别证据和停止条件，单一疑点约45分钟无新增信息即单独记录；系统、官方程序、产品及夹具问题分别归因。复用输入未变且可核原件的检查，变化或疑点按影响补测；一次稳定功能批统一工程检查、独立复核与实际验证。该约定不减少29家八项及151条原完成条件。

2026-11-04 用户批准更新唯一短计划和工作约定并恢复持续开发。共用能力主线从P01剩余条件推进，Windows修复线先验证冻结候选；两线共用当前代码基线，无依赖冲突时并行，共用改动统一核关联回归。29家八项、151条原完成条件、数据保护与既有真实验证边界保持；此前整体暂停已解除，NEW-24等具体限制仍按状态逐项保留。

2026-10-15 用户重申首次向用户交付仍覆盖全部 29 家，八项标准和全部原始计划条目保持。用户赞成开发时执行受影响检查、依赖闭合的一批功能稳定后统一完成完整工程检查、正式安装与该批实际验证；不要求每个小增量重复安装。相关输入或环境变化、失败和疑点仍须必要复核，未经覆盖的路径保持未验证。缩为 2–3 家首发的建议已被用户拒绝；其他提效建议不记作新的用户范围决定。

2026-10-09 当前阶段已转为能力建设：以面向市场用户和一线多 Agent 桌面工作台水准为目标。唯一活动计划 `plans/agent-access.md` 统领执行顺序；单一要求参考 `docs/agent-access-requirements.md` 完整承载全域审查的 122 个原始编号（112 个非范围待定条目 + 10 个范围待定条目；112 中含 3 个明确后置/契约排除条目）及 NEW-01–29，共151条。合并实现不删原项、不混淆已实现与已验证，参考文档无调度权。原型 07 已落地；签名、公证、公开分发及更新渠道待用户认可能力达标后再做。旧执行说明归档，只读历史不能恢复旧实测授权、已撤销门槛或旧阶段顺序；其余产品、数据、账号与唯一正式应用边界保持。

2026-10-04 用户进一步批准采用 ChatGPT/Codex 桌面端的通用视觉与交互模式，并确认最新共享网页评审稿接入正式界面。本轮统一灰白工作台、紧凑工具栏、圆角输入区和内嵌浏览器内容栏；仍为 Farfold 自有的一套多 Agent UI，不嵌入第三方产品页面，不硬编码模型或演示回答。网页读取确认继续原工具请求；内容栏收起隐藏真实页面并保留许可，关闭或换页撤回。批准限当前公开页只读范围，真实 Agent、账号、模型和正式安装仍按明确条件另验。此授权更新下文较早的“共享交互待评审”和不借鉴 Agent UI 的表述。

2026-10-17 用户要求持续推进，到较大阶段再集中审阅。小增量提交、测试通过和进度简报都是阶段内检查点，不自动结束开发。阶段出口沿唯一短计划，不新增验收门槛；只有需要用户决定或缺少必要条件的部分暂停，其他独立工作继续。保护数据、真实验证边界及29家八项标准不变。

2026-10-17 用户授权将唯一计划收为短执行入口，151条要求与进度移至单一参考 `docs/agent-access-requirements.md`。本次只改变存放位置和读取策略，产品契约、29家八项标准、原编号、原题、完成条件与必要验证不变。当前事实集中在 `docs/status.md`，执行安排只在 `plans/agent-access.md`；参考、任务交接和旧检查脚本都不另成队列或恢复旧授权。进度按新证据更新，不随历史整行冻结。`corepack pnpm docs:check` 核对原条件、唯一计划与导航，不替代产品验收。

2026-10-09 用户授权按唯一活动计划持续开发，并明确期间不会使用 Farfold、配合开发。本授权涵盖必要的验证、使用已有明确选择的服务/模型进行有界真实测试，以及核实无活动工作、正常退出和数据保留后更新唯一正式应用；覆盖下文旧“逐家真实测试待用户”和替换前重复索取笼统确认的要求。缺少真实账号、密钥、具体系统条件时逐项交接，不阻塞独立工作。不得代填未知凭据、静默换号、删除用户历史或扩大浏览器敏感操作范围；签名、公证和公开分发仍后置。阶段提交是持续开发的检查点，不是整项完成或停止点。

2026-10-06 用户已授权按活动计划持续完成接入补强、日常基础、资料成果、浏览器、搜索维护，再开发 Windows。新增交互由开发方自查自纠，不再等待原 D 用户评审；逐家真实账号/模型测试暂缓。完成可验收部分即提交，关键阶段独立复核；记录简短且可追溯。储存压力下可先核归属再清理可再生成文件。该授权覆盖下文旧 macOS-only 与待用户 UI 评审要求，其他产品、数据和凭据边界保持。

2026-10-04 用户确认继续开发，并授权到可验证关键节点提交推送；当前接入已评审的内嵌公开网页打开、读取、关闭与切页收回。提交只选本轮依赖闭合增量，既有未提交工作保留；用户已确认推送里程碑分支、暂不更新远端main，并知悉该分支包含此前117个本地历史提交。不因此启动真实账号/模型、替换正式应用或恢复已撤销的验收门槛。

2026-10-07 用户要求将当前里程碑分支合并到 main，本次允许更新远端 main，覆盖此前暂不更新 main 的限制。此次同步开发基线，未解决问题与实测边界仍以 docs/status.md 为准。

2026-10-07 用户进一步缩减首批 Agent 范围为 29 项，移除对象与当前名单见 docs/agent-first-release.md；相关专属实现、资产与当前开发要求一并清理，八项接入标准保持。历史证据与用户数据不因目录变更删除。

2026-10-03 16:11 UTC 用户曾授权共享网页阶段0与独立文件交付底座；该阶段原文已归档，当前执行范围与顺序以活动计划为准。新增交互按2026-10-06授权由开发方自查自纠，不再等待旧评审步骤；29项八项接入标准保持。首次读取相关入口后，仅重读与当前变更有关的段落；历史计划、历史验收和已完成的模型切换不作为反复阅读或重新执行的要求。用户已撤销整组六条旅程验收门槛，不移到“最终验收”或其他阶段自动恢复；未来只有用户新的明确指令才可增加。当前不要求另一台电脑或另一 Mac 的安装验证。

本轮原型仍为体验参考，不代表真实能力；先补通用设施、再对齐配置并自查交互。真实测试按2026-10-09授权随可验收增量执行，缺少的具体条件单列。
