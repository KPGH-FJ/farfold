# 2026-12-31 邀请内测候选的证据复核

## 首发七家实证

### 双端正式应用实测

2027-01-02 续核。Mac 仍用 `2689e1860`。Windows 已原位更新至 `c594fa61c`，与合并预览 `b55975a52` 同树。[双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/53230612911/attempts/1)、[Mac 构建](https://github.com/KPGH-FJ/farfold/actions/runs/53230612925/attempts/1)和 [Windows 安装包](https://github.com/KPGH-FJ/farfold/actions/runs/53236422174/attempts/1)已核。以下仅计已观察的手选工作，Mac 7/7、Windows 4/7。两端均缺完整接入、适用的外部历史和独立用户首次使用等证据。

- **Mac。** Goose 1.64.0 先选原服务再选工作目录，首答、停止和原号冷续有证。Cursor 2026.12.29 经本人授权并确认单个工作目录后可用。首次拦稿和另一次自然结束保留。新稿在出字前停止，重开按原海报续答。两家均恢复原程序。未证明新版 Cursor 在流式出字后停止。
- **Windows。** 沿用 OpenCode 2.5.1 的原网页与冷续。Cursor 2026.12.29、Goose 1.64.0 和 GitHub Copilot CLI 1.0.129 均有真实首答、单侧停止与重开原对话改稿。Goose 经临时下载条件准备，不计独立取得。保留 Cursor 另一次服务不可用及 Copilot 一次本机拦稿。
- **跨家并行。** Windows 的 Goose 和 Copilot 同时工作约 82 秒。带附件的第三稿等待后撤回，未派发。单独停止 Copilot 后 Goose 继续完成。重开时撤回稿的附件待核，未见被停稿的部分正文和停止提示。此项不证明两份成果、命令停止或真实审批。
- **Windows 剩余三家。** Codex 0.180.0 普通登录成功，独立登录终端未能启动。原生临时路径包含短名，系统反查和合成文件对照指向同一默认目录。原预检和助手均会拒绝该输入。仅为这两处核对已固定的默认临时目录与系统短名，仍拒绝其他别名和重解析点。尚未验证修正后的实装，不推定唯一原因。Claude Code 缺已确认的服务，MiniMax Code 缺同端隔离下的禁工具与停止证明。

### 两端首次更新

2027-01-02 复核 [#256](https://github.com/KPGH-FJ/farfold/pull/256) 的 `2689e1860`。合并预览 `304e5e8ff` 与候选同树。[双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/53139347746/attempts/1)、[Mac 构建](https://github.com/KPGH-FJ/farfold/actions/runs/53139347767/attempts/1)与 [Windows 安装包](https://github.com/KPGH-FJ/farfold/actions/runs/53144057117/attempts/1)已核。两端均在原桌面更新并启动，保留原工作。独立用户首次安装仍缺证。

- **Mac arm64。** 按累计影响保留七家手选工作分项。本版 OpenCode 2.2.7 新任务和冷开追问有实答。另装的 Claude Code 0.120.1、OpenCode 2.7.0、MiniMax Code 0.9.4 和 GitHub Copilot CLI 1.0.129 均在原服务完成首答、文字停止和原号重开追问。MiniMax 仅计禁工具接法，Copilot 仅计另选的 SDK 文字接法。四家均在界面选回原程序，未逐一重跑原版本。OpenCode 新版未凭文字停止判定命令停止。Cursor 2026.12.29 准备完成，免费权益未核实，未发任务。Goose 1.64.0 下载失败，原选择保留。
- **Windows x64。** OpenCode 2.5.1 选定服务完成单页网页、流式停止及原号冷续修改，冷开未重现停止标记。两段工作实际重叠，等待稿撤回后文字和附件保留，未派发。停止一侧后另一侧仍在更新，随后返回内部错误，结果未知，保留原记录且不补发。未证明两份成果均完成、真实审批或跨家并行。
- **Windows 首次准备。** Claude Code 0.120.1、Cursor 2026.12.29、MiniMax Code 0.9.4、GitHub Copilot CLI 1.0.129 和 Codex 适配器 2.18.0 已完成程序准备。Cursor 未取得运行版回显，Codex 所带官方 CLI 清单为 0.180.0。上述五家均未据此计入真实工作。Copilot 内置登录提示程序不一致，须在同一受管安装核实官方终端命令，保留其他安装和不匹配参数的拒绝。Goose 1.64.0 下载中断，未复试。
- **证据边界。** Mac 四家已复核原回执。Windows 原机有七案工作及安装观察，三案符合预期，其余四案保留本地拦稿、下载中断、未成组及结果未知。另五份准备回执与原机摘要一致，独立复核限回传摘要。两端均缺适用的首次带入、重加授权及独立试用。三组费用归属与自动选择后的唯一真实派发均未成立。保留既有手选与受控结果。

### 接入与历史的受控补验

2027-01-01，按 [#260 的八项缺口](../2027-01-01-agent-continuity/README.md#八项缺口)核对从 `6248e631d` 到 `a2ba39457` 的变化。以下只计开发和受控证据。原有手选工作保留其观察范围，两端均未证明新用户能独立取得七家合格接法。

- **程序。** 多份 Codex 首次选择与重验、另装前的来源和空间说明、安装后占用、保留程序的重加与重新授权已有定向用例。仍须在正式包上核实已有安装免重复下载、改选与取消、更新失败保留原选择、移除后重新接入。
- **历史。** 账号、凭据或程序变化后废弃原选择，迟到结果不得写回。加入前核原连接、标识与目录。Cursor 在预览和重开时保留无法核实的工具结果，MiniMax 明示受限历史。工作台合测 97 个文件、1,507 项通过。仍缺适用接法的首次带入、重复查找、换号后重查和原号续答实证。
- **MiniMax Code 0.9.4。** Mac arm64 官方程序接本机模拟服务。只禁用原工具仍能执行合成算术，保留失败。增加仅该进程的 `acp --no-ptc` 后，受控样本中 26 次工具请求均被拒，文字接收、取消与重开已观察。要求所选版本、启动包和连接报告一致。启动器可以提前应答，不能据此认定首次下载和实际运行成功。0.8.1 及旧工具对话限制保留。
- **GitHub Copilot CLI 1.0.129。** Mac arm64 仅开放另选的官方 SDK 文字程序。验证所选安装及同版本平台包，拒绝错配。官方程序接本机模拟服务，首答、原号冷开追问、另一次停止及再读通过。最后一次重开无派发，历史文件未变。未扩大普通登录或普通 ACP 服务范围。

两家均未用真实账号或外部模型。Mac 新安装和真实服务、Windows 普通桌面及同端安全接法仍缺证。原有实装按下列记录复核，未将模拟工作计入真实组合。

### 已有程序的手选工作

2027-01-01，草稿 [#256](https://github.com/KPGH-FJ/farfold/pull/256) 的 `6248e631d` 和以 `ff392b7f7` 为主线的合并预览 `ef1152c9f` 同树。[双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/53123514136/attempts/1)与[自动 Mac 构建报告](https://github.com/KPGH-FJ/farfold/actions/runs/53123514148/attempts/1)通过。Mac 使用同树、另行核对的本机包。更新、启动和冷开已验，原索引、未发内容、附件和未知结果保留。[Windows 临时机](https://github.com/KPGH-FJ/farfold/actions/runs/53127238109/attempts/1)安装、受控卸载和合成数据保留通过。核过两份制品与主程序，未覆盖普通桌面启动、原位更新和真实任务。

- **Mac 既有程序手选工作 7/7，Windows 0/7。** 原六家的手选工作按累计差异复核沿用。Cursor CLI 2026.11.13 重开下述原拒绝记录一次，结果未知，无自动执行和写入。独立复核通过。仅说明同版本、同配置的正式重开。首次带入前的预览仍须单列。
- **Mac OpenCode 2.2.7。** 原服务与默认思考设置。受限新稿在本机拦住，清空和编辑时旧未发提示仍在，保留该项失败。另起的新稿及原号冷开追问各派发一次，回答按要求只改时间且保留其余事实，已发送对话未误报。前稿仅在编辑框，未覆盖已入队稿的撤回。
- **放行仍受阻。** 按[已有 Agent 接入与工作延续](../../specs/infra-journeys.md#ac-alpha-02)另核程序取得、重新选择、历史身份与首次带入。两端均缺独立首次安装，缺三组费用归属明确的真实组合和自动派发。仅复用已证的工作路径。

### 上一候选与累计依据

2027-01-01，草稿 [#256](https://github.com/KPGH-FJ/farfold/pull/256) 的 `c29f8d778` 与当时的合并预览 `c1e0fc17f` 同树。核过[双端检查](https://github.com/KPGH-FJ/farfold/actions/runs/53087038182/attempts/1)、[Mac 包](https://github.com/KPGH-FJ/farfold/actions/runs/53087038183/attempts/1)及 [Windows 安装生命周期](https://github.com/KPGH-FJ/farfold/actions/runs/53091296778/attempts/1)。Mac 原位更新前后索引、草稿、附件和待发保护一致。Windows 临时机只证安装、卸载和数据保留，普通桌面尚未验证。两个平台均缺独立用户首次安装。

按[指定身份](../../../PRODUCT.md#g1-首发名单)逐平台核算，Mac 有七家任务原件（含失败），六家至少一条手选路径经独立复核成立。Windows 仅 OpenCode 有历史工作原件，旧结果含未知，七家均待实机核验。两端均未放行。

- **Mac 沿用并补核。** `claude-acp` 的 Messages 与 `goose` 1.59.1 的指定服务仍适用，各限[原观察](#首个候选的正式验证)和[停止复核](#第二次实装与原证复核)所述版本与配置。`opencode` 2.2.7 已补保护生效后重开原对话的实际追问，准确说明原请求和拒绝原因，未执行原命令。
- **Mac 本包直接覆盖。** `minimax-code` 0.8.1 只计[禁工具文字接法](#minimax-的文字接法)。通知首答和冷开只改时间通过，另一任务取消后 67 毫秒记录终止，观察 197 秒未见新增工作或文件。旧工具反例仍有效。`github-copilot-cli` 连接实报 1.0.129，限官方 SDK 指定服务的文字接法。首稿擅加规则，重开原对话追问后按要求改期、保留四项事实并删除附加规则。另一轮已开始生成，未显示流式正文，停止后 13 毫秒收到终止回执，观察 291 秒未见后续工作，邻任务不变。原选择已恢复。保留两份未达预期的回执，不外推到内置模型或工具。
- **Mac 官方工作对话。** `codex-acp` 0.172.0 曾在核对身份及保存登录时失败，保留原观察。本人完成登录后，官方 App Server 在原工作区经只读、工具断网与用户审批核对，首答和另一次实际中止有证。重开原对话一次续问，未提示的四项事实均正确。冷开时原文件增长，原回执未签封。另核同一记录三段逐行前缀及只读回执，经独审计入。只计该受限配置。
- **Mac 尚缺一项。** `cursor` 2026.11.13 首次连接要求登录。本人经原程序授权后，手选 Auto 可工作。拒绝命令后无写入，首稿时间有误。另一次文字任务停止后观察逾 102 秒未见后续更新。重开原号无自动发送，原稿可读，停止的正文未见恢复。只补时间后续答正确保留另四项。原命令被拒绝，却在冷开显示绿色勾。[回放统一报完成](../2026-11-18-cycle12-cursor-stop-receipt/README.md#a-原工具终态的官方入口核对)不能证实命令成功，暂不计入。
- **增量复核范围。** 仅对该目录接法的历史命令复用结果未知提示，不推断拒绝、不改原状态。合成对照核同一连接、外来会话、已撤销加载、实时步骤和其他接法。待新实装复核同一拒绝记录无成功标记、无重放及无写入。另有一稿在本地限制检查未发，撤回后旧提示仍留在新答复前。提示现随原待发项展示，核同文不同稿、撤回、替换和继续发送。保留原未发送事实，未增加任务重试。
- **共同条件。** 其他 14 家包括 Qoder，留存原件与限制，不计入首发。手选共用配置仍缺实际付款归属和另一份独立资源，两端真实组合 0/3。未完成真实路由单次派发及原来源续做，受控成功不能代证。

## 原目录的阶段记录

以下保留各次候选当时的 21 家口径与缺项。现行结论及补核范围以上节为准。

以 [#255](https://github.com/KPGH-FJ/farfold/pull/255) `d73548302` 为基线，从 `06647fc59` 逐次复核到 [#256](https://github.com/KPGH-FJ/farfold/pull/256) 的 `02d7fe7aa`。实际合并预览 `43d4171a8` 与候选同树。[双端工程](https://github.com/KPGH-FJ/farfold/actions/runs/52922326723/attempts/1)、[Mac 包](https://github.com/KPGH-FJ/farfold/actions/runs/52922326721/attempts/1)和 [Windows 安装生命周期](https://github.com/KPGH-FJ/farfold/actions/runs/52928767946/attempts/1)通过。按[交付判断](../../development-delivery.md#邀请内测的交付判断)计数。

| 平台        | 有真实工作原件的身份              | 已确认有成功分项的身份          | 仍缺真实观察 | 整条成立 |
| ----------- | --------------------------------- | ------------------------------- | ------------ | -------- |
| macOS arm64 | 19，含失败或未知，另 2 家仅到认证 | 5 家真实交付，另 1 家仅权限核查 | 18           | 3        |
| Windows x64 | 2，OpenCode 有成功，Pi 结果未知   | 0，旧网页分项待核原件           | 21           | 0        |

截至 2027-01-01，首个候选直接覆盖 `claude-acp`。`3baea2ade` 单包未新增直接完整覆盖。经独立复核沿用后，Mac 计入 Claude、Qoder 和 Goose 三家，其余 18 家未成立。Windows 尚无完整路径，21 家均待核。只沿用同一范围的已核观察，旧失败及未知保留。计数不跨端或拼接配置。

## 首个候选的正式验证

下列结论限上述候选。已独立复核 28 份 Mac 正式应用回执，其中 20 份符合预期，8 份未达预期或缺前置条件。按操作计数，每家可有多份。正式应用回执、原始任务结果和未解决状态由主责在受限端保管。Windows 只证临时机安装和卸载保留合成数据，未在真实桌面启动。两端未完成独立用户安装。

- **Mac 已更新。** 同一目标的双稿与附件冷开保留。同家两个任务同时进行时，撤回另一份等待稿，单独停止前台命令，另一任务继续交付。单页网页在应用内可操作并能重载修改。另有跨家重叠，尚未证实跨家占满后再撤回。
- **五家交付。** OpenCode 2.2.7 完成读取、网页交付和冷续分项。Goose 1.59.1 用同份服务配置交付，缺本轮追问和恢复。MiniMax Code 0.8.1 有交付和冷续。Qoder CLI 1.1.104 经批准写入，冷续拒写后交付文字。Claude Agent 0.113.0 经批准写入，内容经磁盘核对。Codex 仅核离线权限，新工作未提交。上述观察不证明实际付款项目或自动派发。
- **Claude 的一条手选路径成立。** 使用既有 MiMo 配置和原模型选择。核首答、单次授权落盘、重启后原对话续答并另交新稿。另一任务前台停止后，原命令及其子进程退出，超过原定工时无迟写，邻对话保留。恢复带附件的新稿后取消准备，文字可编辑、原附件与选择不变，没有发出或新建对话。不外推到其他账号接法。
- **日常负载。** 连续空闲超过 30 分钟，7 条准备连接释放 5 条，两条原对话保留，正常退出后进程均结束。没有证实空闲时全部释放。
- **停止反例。** OpenCode 的后台命令在停止回复后仍继续运行并写入，界面保留未知。前台停止成功不能覆盖此例。未重发。按[安全要求](../../development-delivery.md#官方能力缺失时)暂停受影响的操作。
- **手选误拦。** Qoder 的一份独立新稿因“请用 Bash 工具”被识别为指定执行者，保稿且未送到外部。因而未能观察本次停止或跨家满额撤回。[定向对照](../../../src-tauri/src/compute/routing/tests/limit_tokens.rs)检查工具能力、指定对象与权限边界，须在修复后的候选上核原行为。

## 首个候选后的定向修复

以下是 2027-01-01 的本地工程及隔离结果，尚未用于上述安装。原反例保留。

- **工具指令。** 同一合成输入在修前误拦，修后识别为需要工具。指定执行者、禁止工具、外发限制、费用上限和同名 Agent 仍生效。独审发现同一句的后置选择可能丢失，已补[执行者和计费项目对照](../../../src-tauri/src/compute/routing/tests/limit_tokens.rs)。手选和续做排除不符组合，自动不改投另一家。
- **OpenCode 指定服务。** [执行前检查](../../../src-tauri/src/acp_client/service_config/opencode/foreground.mjs)沿用[官方工具接口](https://github.com/anomalyco/opencode/blob/v2.2.7/packages/plugin/src/promise/adapter.ts#L685-L690)，注册后才为本次本机地址加核对标记。[单连接检查](../../../src-tauri/src/acp_client/service_config/goose_relay/tests/requester.rs)保留原凭据、进程和本轮许可检查。缺标记或旧标记均未送到合成上游，标记不随有效请求转发。
- **Mac 隔离实测。** 原 OpenCode 2.2.7 使用空白目录和仅本机可达的合成服务。预先允许工具时同一后台写入原先落盘，加入保护后在执行前失败且未落盘。普通前台仍可写入。另一前台命令实际开始后取消，连接保持到超过原工时，未出现迟写。缺插件时合成服务收不到有效标记。没有使用真实服务、正式数据或新安装。
- **未覆盖范围。** [新版前台超时可能转入后台](https://github.com/anomalyco/opencode/blob/v2.5.1/packages/core/src/tool/plugin/shell.ts#L680-L701)。[合成事件](../../../scripts/opencode-foreground.test.mjs)核此类调用保守拒绝，不能代证 Windows 实机可用。原有账号接法、其他工具与任意脚本自行创建的外部工作不据此判定安全。后续正式操作见[第二次实装与原证复核](#第二次实装与原证复核)。

## 第二次实装与原证复核

2027-01-01，`3baea2ade` 与实际合并预览 `0be8261be` 同树。[双端检查](https://github.com/KPGH-FJ/farfold/actions/runs/53074849740/attempts/1)、[Mac 包](https://github.com/KPGH-FJ/farfold/actions/runs/53074849817/attempts/1)、[Windows 安装生命周期](https://github.com/KPGH-FJ/farfold/actions/runs/53079145857/attempts/1)通过。Mac 更新前后原索引、草稿、附件引用、工作位置和未知状态一致。Windows 临时机未启动应用。主线后续改动要另核实际预览。

- **Qoder CLI 1.1.104。** 对照修复前的误拦，已批准的前台命令启动后可单独停止。父子进程和原进程组退出，超过原工时无迟写。跨家两项占满时撤回第三份带附件的等待稿，未派发，正文、附件和选择保留。原交付和冷续仍适用。
- **Goose 1.59.1。** 相同服务和原模型选择，按原对话改时，其余要求保留。另一份前台任务停止后进程组结束，超过原工时无写入。工具终态缺失仍显示未知，原任务与待发隔离，重启不重放。按[官方能力缺失时](../../development-delivery.md#官方能力缺失时)经独立复核限此路径接受。程序已还原，不外推到其他版本。
- **OpenCode 2.2.7。** 已在指定服务上确认后台请求在执行前被拒绝，前台命令能工作、能停，超期无写入。重开能读到原历史，明确要求完全禁用工具的追问因该接法不能保证而保稿未发。新保护改变了请求准入，仍缺一次相容的原号续答。
- **MiniMax Code 0.8.1。** 前台命令被程序自行转入后台，回复停止后仍写入并再次推理。暂停旧风险会话的续发，保留原记录。限定文字接法及证据见下节。

## MiniMax 的文字接法

限经核实的官方 0.8.1 启动程序与同连接版本。仅对此子进程设置厂商已有的内部开关 `MAVIS_LOCAL_RUNTIME_DISABLE_TOOLS=1`，不修改账号和配置。该开关未经厂商公开承诺。初始化消息本身不能证明工具关闭。必须同时满足[受控启动条件](../../../src-tauri/src/acp_client/session_config/minimax.rs)和实际版本核对。普通对话只交付文字，不支持命令、文件操作和外部工具。原有模型设置记录同时标明保护范围。不能确认的旧会话不请求加载，不把旧工作改记为已终止。

Mac 隔离环境用官方程序、合成配置和回环模型做八组对照，启用工具时可写出标记。关闭后 48 次合成提示得到文字，42 次强制工具请求未触发目标操作。原程序仍声明搜索和间接调用入口，实测搜索为空、间接调用找不到目标；另有独立的标题请求。另以程序默认缓存查找方式重验，新建和重开共 20 次合成提示有文字回复，18 次强制调用均未操作目标。[共用连接测试](../../../src-tauri/src/acp_client/session_config/minimax_wire_tests.rs)覆盖文字首发、重开、拒绝非文字材料和旧会话保护。未据此认定正式实装、真实付费来源、真实停止、其他版本或 Windows 通过。

## 核过的范围

- [原 21 家、8 大项、168 格](../2026-11-15-cycle12-continuation/acceptance-roster.json)未改。核 180 份不同的仓库内引用文件与对应 Git 对象一致，包括证据索引和规则文件。受限端只定位的文件不据此当作已读原件。查旧细项用 `corepack pnpm acceptance:index --agent opencode --standard S7`，换成对应 ID 即可。
- 对照 39 个可定位的源码基点（含主线和后续修订）至本候选的文件清单和关键补丁。旧版身份不清或只能定位安装摘要的观察保留待核。首轮比对后 Windows 的只读接法增加了 [MXC 和套接字依赖](../../../src-tauri/Cargo.toml)并更新 Rust 锁文件，需实核该端安装与隔离。实际程序、模型、收费及授权要与各原件同条件另核，目录新版不能替代实测版本。
- 每组均涉及新稿、手选、会话准备与队列到原生提交的公共变化。手选和自动共用[准备](../../../src-tauri/src/acp_client/compute_dispatch/preparation.rs)与[提交复核](../../../src-tauri/src/acp_client/pump/prompt.rs)。旧对话也经过服务绑定和恢复。错配可能影响每个身份，两端逐家在一个有效配置上核手选实际目标、首答、同会话追问和可用成果。按实际协议与反例核取消、权限、恢复和隔离。一次任务兼核多个条件，不另加全员回归。
- 先沿用能隔离的历史事实。例如 [#227](https://github.com/KPGH-FJ/farfold/pull/227) 两端 OpenCode 同址换页旧确认失效、截图与文字分开授权。至本候选原生网页许可判定未改，前端另改待回应提示。核实际配置和调用归属后可保留相同页面的授权观察，单独查新提示、请求归属与实际提交。旧版产物的内容校验也保留，不能由此推定本包正常派发。
- 12 月 31 日 03:06（北京时间）查 [ACP 官方目录](https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json) 快照，21 家均列安装入口。按二进制、npx、uvx 分，Mac 为 10、10、1，Windows 为 9、11、1。仅核分发声明。Goose 目录版本 1.64.0，不能拿来替代已核 1.59.1 的指定服务接法。

## macOS 逐家历史与差额

表内版本为[原登记和后续样本](../../status.md#现行产品验收)的定位线索。每行链接指向一份代表记录，各版及不同接法分开使用。共同缺项见上节。

| 精确 ID              | 原程序或接入版本                                                                        | 历史观察含反例                               | 此外优先核对                                              |
| -------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------- |
| `amp-acp`            | [0.13.0 / CLI 0.0.1794816357](../2026-11-17-cycle12-amp-stop-official-routes/README.md) | 停 A、B 写出，原 A 零发送冷开                | 复核工具退出，显式指定模型续答曾失败                      |
| `antigravity-acp`    | [1.2.1](../2026-11-20-cycle12-s1-s2-sweep/README.md)                                    | 止于认证                                     | 保留登录暂停，待用户完成后从首次准备核起                  |
| `autohand`           | [0.9.11](../2026-11-18-cycle12-autohand-stop-receipt/README.md)                         | 已有文件交付，停止后子进程仍在，冷问无答     | 核后台残留、停止终态和原会话恢复                          |
| `claude-acp`         | [0.107.0](../2026-11-18-cycle12-claude-pair-stop/README.md)                             | Claude Code 自配 MiMo 可写和追问             | 现版自配路径已核，托管与订阅分开判断                      |
| `cline`              | [3.0.74](../2026-11-20-cycle12-cline-shared-folder/README.md)                           | 同目录停 A、B 完成并冷取                     | 核授权范围与成果字节，旧样本缺换行                        |
| `codebuddy-code`     | [2.184.0](../2026-11-18-cycle12-codebuddy-registry-stop/README.md)                      | Hy4 / On 有冷续与单侧停止，另有断开未知      | 原模式核原请求终态和拒绝后有无写出                        |
| `codex-acp`          | [ACP 1.13.1 / CLI 0.171.0](../2026-11-22-cycle12-codex-daily-storage/README.md)         | 旧 ACP 实答权限过宽，正式新接法原号冷开零发  | 仅按 NEW-24 检查同连接只读、审批、工具断网和首答至冷续    |
| `cursor`             | [2026.11.13](../2026-11-20-cycle12-native-entry/README.md)                              | 拒绝有证，另有前台冷续及旧进程残留           | 同一版本复核拒绝后果与工具回收                            |
| `devin`              | [3000.12.57](../2026-11-17-cycle12-four-agent-control/README.md)                        | 有双任务与冷续，断开后命令仍执行             | 核断开后的实际副作用和标记                                |
| `dirac`              | [0.6.0](../2026-11-18-cycle12-dirac-copilot/README.md)                                  | 短前台能停，冷开缺正文，0.5.21 有残留        | 核工具退出和可恢复的资料范围                              |
| `fast-agent`         | [0.10.1](../2026-11-19-cycle12-fast-terminal-exit/README.md)                            | 获准的终端退出，另一路完成                   | 按逐条审批核程序、参数及目录，原 CLI 带入样本仍停发       |
| `gemini`             | [0.62.0](../2026-11-20-cycle12-s1-s2-sweep/README.md)                                   | 止于认证                                     | 保留登录暂停，待用户完成后从首次准备核起                  |
| `github-copilot-cli` | [ACP 1.0.114 / 1.0.112，SDK 1.0.129](../2026-11-18-cycle12-copilot-grok/README.md)      | 旧工具终态不明，SDK 另有同文未知和新样本冷续 | 按实际接法核终止与逐轮归属，保留旧未知                    |
| `goose`              | [1.59.1](../2026-11-20-cycle12-goose-queue-recheck/README.md)                           | 免费 Super VL / Off 有实答，断开后仍运行     | 另查 MiMo 原来源，停一条时核实际工具与另一条              |
| `grok-build`         | [1.0.90 / 1.0.46](../2026-11-19-cycle12-grok-approval-isolation/README.md)              | 有首答和双审批，旧版有停续                   | 同一版本复核审批与停止                                    |
| `kilo`               | [7.8.1](../2026-11-18-cycle12-kilo-stop-display/README.md)                              | 前台进程退出，步骤未显示中止，冷开零发       | 核工具是否仍在及交付文件                                  |
| `minimax-code`       | [0.7.7](../2026-11-19-cycle12-minimax-077/README.md)                                    | 停 A、B 写出，冷续结束信号迟到               | 原配置核完成回执和后续请求归属                            |
| `mistral-vibe`       | [2.25.8 / 3.2.0](../2026-11-20-cycle12-mistral-queue-recovery/README.md)                | 断开后有写出，热冷读取均触发推理             | 核实际回收，未知时不得为取证重开，另版计划展示单列        |
| `opencode`           | [2.2.7 / 2.4.3](../2026-11-19-cycle12-official-background-stop/README.md)               | 首答和附件有证，停止后后台仍写出             | 按实际版本核后台终止和冷开标记，不混用 Big Pickle 与 MiMo |
| `pi-acp`             | [0.0.34 + 0.87.1 / 0.0.35 + 1.7.0](../2026-11-17-cycle12-pi-history-scope/README.md)    | 旧版停止和冷续中有额外工具，后者有原号续答   | 核服务与推理、审批及工具范围                              |
| `qoder`              | [1.1.89](../2026-11-18-cycle12-qoder-stop-receipt/README.md)                            | 有续答和拒写，结束回执缺实时状态             | 核停止时点、拒绝后果及原会话                              |

**不能拼接的样本**

- Amp 双任务中的 A 只验证原号冷开。[另一轮续答](../2026-11-16-cycle12-account-retest/README.md#amp-原对话冷开和续答)明确指定 MiMo 时参数被拒，获当次单独许可临时选 `Default` 才在原线程继续使用 MiMo。该许可不延续。
- Claude [原设置的 MiMo 回执](../2026-11-18-cycle12-claude-mimo/README.md)只覆盖自配接法。[托管交接](../2026-11-22-cycle12-official-return/README.md#claude-官方-messages-凭据交接)后来仅在受控环境核了两份独立模型列表，缺实际处理请求与服务隔离的证据。
- Kilo 的[原号续答](../2026-11-17-cycle12-four-agent-control/README.md)与进程退出、步骤未报中止的样本分开。后者冷开时没有发送。

[首答复验](../2026-11-20-cycle12-s1-s2-sweep/repair-retest.md)、[服务和冷开对照](../2026-11-21-cycle12-s1-s2-restore/README.md)、[SDK 与 Goose 隔离](../2026-11-22-cycle12-sdk-and-goose-isolation/README.md)、[原配置 Pi 冷续与 OpenCode 暂停](https://github.com/KPGH-FJ/farfold/pull/42)、[另版模型与计划](https://github.com/KPGH-FJ/farfold/pull/202)分别查。Copilot 的 `1a32fb7f4` 第二轮未知，未补发也未重开。`614381d15` 零发送重开的是另一个 `65cceaa6a` [导览词样本](../../status.md#接入路径)，该样本的首轮停止、后轮正文和续答可见。[Mistral Vibe](../2026-11-20-cycle12-mistral-queue-recovery/README.md) 后续已加[未知结果重开保护](../../../src/runtime/sessions.mistral-cold-outcome.test.ts)，不能代证厂商已停止。

## Windows 差额

- OpenCode 2.5.1 / MiMo 的[原始接入](../2026-12-14-windows-desktop/README.md)、[取消回执及重开后缺少停止标记](../2026-12-16-alpha/README.md#普通账户首发)、[#215](https://github.com/KPGH-FJ/farfold/pull/215) 的网页和邀请函各限原包。首次未知未重试。另有新任务首答、追问、中文附件和成果读回。补核原目标、审批后果、后台停止和冷开提示。
- Pi 0.0.36 / 1.10.0、MiMo 关闭思考。安装失败、连接结束、`cee677c7f` 提交一次未知、`1d0e976ec` 原稿保留分别查[原记录](../../status.md#接入路径)。先查路径修正后的准备与独立新样本，旧请求不补发。
- 其余 19 家未定位到本平台真实答复，按上表 ID 扣除这两家。先核可实际安装的程序与官方接法，再沿共同缺项取证。Mac 专用入口不跨端计数。G3 缺两家能核实共用权益的执行者。G4 缺多组合真实选择，需有多个合格执行组合，不能用同组合的多个来源替代。

## 本轮受控新增观察

- `06647fc59` 的 Mac 七项工程检查通过，前端 14,771 项通过、11 项跳过，Rust 3,344 项通过、11 项忽略。独审发现旧授权暂停、无路径服务恢复、不同语序下的硬限制与跨轮结果归属仍需处理。仅为该源码的检查结果。分支模型沿[目标连接回读](../../../src-tauri/src/acp_client/session_fork_wire_tests.rs)，未用其他服务补全。
- `14b1b03aa` 在[会话与通知测试](../../../src/runtime/desktop_notifications.success-channel.test.ts)复现并修复后台启动结果迟到、点继续误派发、上一轮重复正文误放行。受控重载仅保留空队列的未知状态，另核原会话恢复和未重复发送。未据此认定后台进程已经停止。
- `0bc81f42b` 在[手选及原对话](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer.rs)复现「必须全程在本机处理」误放行，和[模型必须免费、组合限制及引用](../../../src-tauri/src/compute/routing/tests.rs)一同补验。只覆盖受测的中英文表达。
- 复现[旧环境授权](../../../src-tauri/src/api_test/tests/denial/legacy.rs)无模型时未随已存服务的拒绝暂停。现核 401、429 后旧授权不可继续，恢复后旧待发仍失效。另核[服务暂停和恢复](../../../src/components/ComputeSettings.selection.test.tsx)在没有兼容程序、模型不完整或去重后修订不同的情形。恢复只改暂停状态，不替用户授权和提交。
- [费用来源读回](../../../src-tauri/src/compute/source.rs)由用户主动检查指定 OpenRouter 服务，后续扩展到 [Grok](../../../src-tauri/src/compute/source/grok.rs) 的团队和权限。用量、限额或免费标识不能单独证明一次任务的费用上界。未核实 MiMo 的费用主体和 Codex 的订阅超额条件，不据服务名称或旧用量放行零新增费用的操作。
- `5e28dcc2e` 的 Mac 七项工程检查通过，独立冷接手和源码审查发现首版问题。后续已在本地分别修正[组合与来源顺序](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests.rs)、[服务拒绝后的暂停](../../../src-tauri/src/api_test/tests/denial.rs)、[新稿模型及思考选项](../../../src/components/EmptyState.official-model.test.tsx)和[本机与免费限制](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer.rs)。旧版本成功不替代修订后的检查。
- `36a9a045c` [逐家手选](../../../src/components/EmptyState.first-send-return.test.tsx)用已准备的合成配置，核每个身份进入既有发送入口一次。[独立新稿](../../../src/runtime/sessions.draft-intent.test.ts)分别撤回，原稿、队首与后写内容分开保留。
- `53433129c` [本机合成进程](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer/distribution.rs)核 A+X、B+X、A+Y 和原会话回到 X，B 撤权后不取钥。后续补核自动等待期间选择变化、费用与外发限制、断开重连和停止归属。真实付款主体、额度、扣费及三组正式交付仍缺。
- `b1935876e` macOS 工作树隔离版 0.1.11 五次正常启退。纯文字双稿切换并冷读、无配置时手选搜索和返回、自动未授权时取消与回到设置。未建真实对话。该版 Windows x64 只做交叉静态检查。
- Codex 官方接法核发前权限漂移、未发回执、保留原稿及同号空历史。曾复现执行占用未归还。`873d450ed` [本机模拟官方连接](../../../src-tauri/src/acp_client/session/official_reconnect.rs)复验原请求匹配时归还并可恢复。仍需符合[现行专项许可](../../../AGENTS.md#当前有效的授权与限制)及实际费用条件。
- `dc6f80a64` [合成 OpenCode 连接](../../../src-tauri/src/acp_client/active_prompt_background_tests.rs)核后台命令回执在等待容量和保存配置期间迟到，未交出的内容只保留一次，已交出的独立请求不被撤回。[旧回复隔离](../../../src/runtime/desktop_notifications.success-channel.test.ts)另核等待期间的无编号正文和取消后重复编号，不据此自动放行后续内容。未证明工具进程实际退出。
- `a83cc6968` [原生提交对照](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer.rs)先复现「零新增费用」被忽略。修复后另核主题问号后要求不外发、介绍时限本机处理，覆盖选择前与原对话提交。
- [同一程序的双来源](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/origins.rs)用 Apple 芯片 Mac 的合成托管安装、OpenRouter 回执和已确认配置。仅比较同一安装、Responses 接口、带日期的明确模型、生效设置和工作文件夹，两条路径均有独立的近期纯文字答复，主体、租户、权益、数据区域、训练和保留策略相符。付款项目、许可与占用分别核对。交换顺序改变选择，同序或区域不同暂停，撤权后仅余获准项目。未启动真实 SDK 或拿取凭据。没有固定下游厂商的证据，也不计为两个执行组合。
- `36a80ba63` 本地前端 14,822 项通过、11 项跳过，原生一项超时。复现[测试等待顺序](../../../src-tauri/src/acp_client/active_prompt_background_tests.rs)丢掉先到回执，`7cbe1265d` 将两种顺序分开控制并核实同一个已交出任务的结果，原时限未改。[回复归属](../../../src/runtime/desktop_notifications.success-channel.test.ts)核首次排队回执前、进度和正文先后互换及旧消息的后续片段。[原生能力证据](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests.rs)另核以空白开头的消息只在原轮生效。受控环境无法把交出后才首次出现且无标识的正文进一步归因到厂商内部请求。
- [限制表达](../../../src-tauri/src/compute/routing/tests/limit_tokens.rs)复核不带空格的半角句号、在本机处理指定资料、数字零在费用前。保留小数、版本、域名和主题内容对照。[派发检查](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer.rs)核同组约束在选择与提交时的结果。自然语言用例仅覆盖所列样本。对所有任务都适用的费用和材料限制应在「账号与服务」中设置。
- `ed50aaa8e` 在 Mac 七项工程检查通过，前端 14,827 项通过、11 项跳过，Rust 3,370 项通过、11 项忽略。独审另指出新对话和冷开后的首次发送尚无上一轮标记。用[更新通道与进度交错](../../../src/runtime/desktop_notifications.success-channel.test.ts)复现进度先到、接纳先到、收到其他编号时积压正文会误放下一条。后续修复要求同一连接的本轮标记先在更新通道出现。保留原 ID 冷开后的历史，区分标记之前的旧正文与后到的新答复。仅为合成通道，未证明真实厂商的消息先后。
- `6403dc95c` 在 Mac 七项工程检查通过，前端 14,833 项通过、11 项跳过，Rust 3,370 项通过、11 项忽略。复核[三组合成进程](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer/distribution.rs)，其中原对话续做是同进程重连，B 的模型回显无法独自证明自动选择所需的提供方。另用同一数据库重建存储和连接管理器，费用读数缺失或换成获准的另一付款项目时，原对话均未取钥、启动或提交。恢复原项目并确认手选权限后，原 ID 只提交一次续答。费用来源恢复时原文字能力未自动恢复，须在同一工作位置和设置下重新取得有效回答。此处没有重启正式应用或查询真实账户。
- [两种执行者](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer/distribution/team.rs)用合成的 Goose、OpenCode 及同团队 Grok 服务回执，核手选、撤权后由剩余获准组合单侧交出和拒绝重复提交。另用[合成连接](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer/distribution/goose_peer.rs)核组合顺序。Goose 增加 Windows x64 1.64.0 的托管接法。没有 Windows 正式运行或外部扣费证据。
- [OpenCode 指定服务](../../../src-tauri/src/acp_client/service_config/opencode.rs)复核配置冲突与实际模型选择，限制后台任务。[Goose 服务回执](../../../src-tauri/src/acp_client/service_config/goose_relay.rs)核模型不符、额外搜索与取消。MiMo 使用明确模型的回执只能核该次模型信息，无法从中认定同一付款项目。
- 截至 \`e51331dcf\`，[独立登录准备](../../../src-tauri/src/acp_client/codex_daily/transport/login.rs)与官方历史读回使用合成目录及进程。Windows 只读路径仅在 Mac 对 Windows x64 目标做了交叉静态检查。未在云端运行、尝试登录或读真实账号。后续独审核登录重试、限额连续性、交出后关闭自动及回执缺失对队列的影响。

### 指定服务的连接归属

- [OpenCode 官方 ACP](https://github.com/anomalyco/opencode/blob/v2.7.0/packages/cli/src/commands/handlers/acp.ts#L22-L35)启动[独立的同程序服务](https://github.com/anomalyco/opencode/blob/v2.7.0/packages/cli/src/services/standalone.ts#L17-L35)。仅核官方源码。普通命令可以另起进程，临时凭据本身不足以放行。未观察到真实泄密。
- Mac [隔离进程](../../../src-tauri/src/acp_client/service_config/goose_relay/tests/requester.rs)用同一临时凭据向回环测试服务提交。未绑定、无关进程、父进程、同一程序的下级进程和停止后的原进程均被拒绝，测试服务只收到指定子进程的一次有效提交。[启动与重连](../../../src-tauri/src/acp_client/service_connection.rs)核两种接口不交出原密钥。[选定与续做](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer.rs)对合成 ACP 走真实本机连接，保留未选方隔离和原会话归属观察。
- [Mac 进程及套接字读取](../../../src-tauri/native/ModelConnection.m)沿用系统 [libproc](https://github.com/apple-oss-distributions/xnu/blob/main/libsyscall/wrappers/libproc/libproc.h) 机制，系统不承诺接口稳定。Windows 使用[原 Job](../../../src-tauri/src/windows_process/service_peer.rs)和[限定查询](https://learn.microsoft.com/en-us/windows/win32/fwp/wmi/nettcpipprov/msft-nettcpconnection)，仅交叉静态检查。未验证 Windows 实际权限。两端均不能据此证明同一已核进程内任意插件的意图或共享套接字的逐次写入者。无法隔离的环境不得作为实测通过。
- 手选、自动和原会话共用此次改动。仅补核受影响的 OpenCode 指定服务及共用路径，保留旧观察。正式包仍需核实际程序、预期开销、同源首发、取消、冷开续做和服务回执。Messages 不自动迁移，Responses 对工具与复杂历史的限制见[接口边界](../../specs/compute-resources.md#ac-compute-04)。
- 普通 Codex 指定 API 沿[适配器](https://github.com/agentclientprotocol/codex-acp/blob/v2.18.0/src/CodexJsonRpcConnection.ts#L72-L84)的环境交付，另需考虑[终端环境](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/config/src/shell_environment_policy.rs#L122-L156)与[钩子命令](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/hooks/src/engine/command_runner.rs#L529-L547)。旧版在[构建配置](../../../src-tauri/src/acp_client/service_config.rs)和[连接前检查](../../../src-tauri/src/compute/resources/tests.rs)两处仍会放行。修复后两处均拒绝，原设置不变。另核旧 OpenCode Messages 选择无法绕过检查。未使用真实密钥，未观察到实际泄露。
- [三组共用](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer/distribution.rs)改用合成 OpenCode 和 Goose 共享 Chat Completions，OpenCode 另用 Responses。手选、停止授权、原对话续做和[三组依次获选](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer/distribution/team.rs)均走本地测试端点。仅获选一方启动并取得本次临时凭据。仅回显模型名仍不能单独作为服务证明。
- [技能查看与复核](../../../src-tauri/src/acp_client/skill_management/shared_scope_tests.rs)受 Codex 账号互斥影响。不同安装入口的只读查看各自保留原隔离，登录、更换身份和插件写入仍与两边的查看互斥。同一路径与别名的限制保留。仅用隔离的临时目录与管理器，没有操作账号。
- 针对 [OpenCode 取消后可能重启的后台工作](https://github.com/anomalyco/opencode/blob/v2.7.0/packages/cli/src/acp/turn.ts#L451-L473)、[原会话换模型](https://github.com/anomalyco/opencode/blob/v2.7.0/packages/cli/src/acp/sessions.ts#L299-L314)及[脚本入口](https://github.com/anomalyco/opencode/blob/v2.7.0/packages/cli/bin/opencode.cjs#L1-L13)，修前复现旧连接可领下一轮、换到已获准模型仍被拒和脚本显示可选。修后 [Mac 合成进程](../../../src-tauri/src/acp_client/service_config/goose_relay/tests/requester.rs)只允许当轮模型，停止、丢弃和缺回执后原连接不能重新获权。[入口检查](../../../src-tauri/src/acp_client/service_connection.rs)沿用原生格式检查，不能据此认定真实程序已通过。
- [OpenRouter 的动态别名](https://openrouter.ai/docs/guides/routing/routers/jev-router)在手选与请求检查中曾被当作固定模型，回执指向其他模型仍可能被确认。[选项与请求](../../../src-tauri/src/compute/source/tests.rs)和[回执检查](../../../src-tauri/src/acp_client/service_config/goose_relay/tests/mimo.rs)现分别阻止。上述六项修前均失败，修后纳入 Mac 400 项通过的定向检查。未观测到真实扣费或错误派发。
- 在[三组合成任务](../../../src-tauri/src/acp_client/compute_dispatch/preparation/tests/peer/distribution/team.rs)中让会话暂缓处理消息，原先连接已收到有效文字和完成结果，OpenCode 的组合仍会漏记回答。现按[连接接收顺序](../../../src-tauri/src/acp_client/session_routes.rs)核对文字，仅在当前会话成功入队后记入该轮，仍须结果成功且来源匹配。此为本地受控观察，无法据此确定远端失败的具体断言。
