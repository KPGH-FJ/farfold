# Farfold 研发交付

## 接手任务

先查[唯一活动计划](../plans/agent-access.md)、[授权和暂停条件](../AGENTS.md#当前有效的授权与限制)及[版本现状](status.md#当前结论)。下列操作只适用于已获准的阶段和对象。核实本地变更、远端基线、候选及已有 PR 归属，按[任务类型](maintenance/spec-and-execution.md#选择研发路径)选记录深度。复杂任务链接规格、执行位置与证据。

- 开始工作先核[公开前检查与任务收尾](#公开前检查与任务收尾)。准备候选看[工程检查](#工程检查)和[正式应用回执](#正式应用回执)。
- 开 PR 看[责任与接续](#pr-责任与接续)。独立审查、送批与主线读回按[独立复核和合入](#独立复核和合入)处理。只处理本批差异。

## 产品验收口径

按[契约 §3](../PRODUCT.md#3-当前接入完成标准)和[场景规格](README.md#行为规格)，逐项记录原要求、源码及构建、平台、安装与服务条件、用户操作、观察结果、覆盖边界和证据。区分通过、失败、未测、待补证、受阻和已批准后置。失败须有可复核的反例，说明实现缺陷、外部协议偏差或新要求尚未实现。缺验证条件、外部能力缺失和已有观察待补原件分别说明。保留旧要求下的结果。

```sh
corepack pnpm docs:task NEW-24 --package B,C,K
corepack pnpm acceptance:index --axis infrastructure
corepack pnpm acceptance:index --axis official --agent codex-acp
corepack pnpm acceptance:index --standard S7
```

`acceptance:index` 定位证据，`acceptance:check` 核回执，`acceptance:revalidate` 判断复用条件。新增回执可用 `productScope: { axis, id }` 关联单个现行对象，原编号与完成条件仍按实际覆盖填写。S1–S8 和 168 格只解释当时范围。索引命中、重新分类均不算新增通过。

共用机制按相同适用范围复用。协议回放优先使用脱敏官方记录，断线、重复、迟到等异常可用合成夹具，记来源、脱敏、输入顺序与覆盖。工程、回放、隔离桌面、正式安装和真实 Agent 分别取证。每条正式路径核真实服务、权限、协议及生命周期，承诺的条件能力核同安装声明和实际结果，差异化功能依自身规格及授权验收。保留数据、凭据、权限、恢复兼容性、任务归属和已知缺陷回归。

### 邀请内测的交付判断

按[内测条件](../PRODUCT.md#当前内测交付条件)逐个平台、候选和推荐组合判断。让未参与开发的人按随包说明从安装走到[双任务、使用成果和重启继续](specs/infra-journeys.md)。记录首次受阻、求助、重复准备和耗时。按每节底线核对必需项与实际触发的条件项。真实派发、并行、审批与停止须有真实任务证据。持续改善与探索单列，若发现影响承诺范围的严重故障或共用风险，暂停所有受影响路径。

交回版本、平台、组合、通过和缺口、限制与最短复验步骤，核对安装包来源、安装和恢复说明、反馈接收人与停止发放办法。缩小范围须经负责人决定并复验剩余承诺。合入、日期届满或单端通过均不授权发包。获准试用后只收集用户同意提供的必要反馈，排除原对话、凭据和私人路径。按影响、频率和恢复成本处理，修复后回到原任务复验。

### 性能和投入基线

在实际桌面固定候选、设备、系统、窗口和负载。测启动至可操作、首屏、输入、切换、审批和停止。发送要分别取本地反馈、IPC、外部派发、模型首内容、界面可见与终态时间。记录主进程、渲染进程、预览及外部 Agent 的 CPU、RSS 与空闲回落，归属不明或量不到的分段记为未知。远程桌面传输另计。

并行可选 1、2、4 条，留存对话可选 1、8、20 条，历史可选短历史、150 轮或 1,000 条消息，负载可选短时及 30–60 分钟。按风险选样本，同机对照，给出样本量、中位数、慢样本和失败次数，少量样本列原读数。稳定后再提阈值。`sessions.performance.test.ts` 读数只代表状态层。若评估 Tauri 升级，固定其他变量，分开测依赖、调度与前端优化，核查兼容性和适用安全修复。

## 公开前检查与任务收尾

公开资料限于源码、工程说明、合成样例和审查过的结论。只给出测试对象和版本、方法、统计、真实结果、未覆盖项与匿名证据编号。受限索引在本机按编号关联原件、角色、原始摘要和公开副本摘要。不得以公开替代件核销旧摘要，真实原件缺失时保留验收缺口。合成样本明确标注来源。

**先核复用。** 新建前在拟复用树用 `corepack pnpm --silent task:closeout reuse "$base_commit"` 对比已核主线和当前提交。结果为保留，退出 2。`revision` 只反映提交相同、源码树相同、不同或未知。`adminDetails` 区分共享锁、维护日志、取回记录及本地配置，均不豁免。核实原主责、在途任务、未提交工作、依赖、构建空间和交回条件后，才可复用空闲环境。新构建的可重建产物与备份、证据分放。仅取证时可用 `git fetch --no-auto-maintenance --no-write-fetch-head` 取明确对象，避免额外管理文件。不得清除旧锁或沿用旧清单。

**每棵树都要验证。** 新克隆、增加工作树、切换分支、移动检出或更新检查程序后，先审查归属、权限、Git 配置、任务入口、检查器和三个钩子模板。仅在可信仓库根目录执行。

```sh
git config --show-origin --show-scope --get-all core.hooksPath
git rev-parse --git-path hooks
corepack pnpm --silent task:closeout start
```

`start` 核主检出或链接工作树的双向登记。未发现锁和未结束操作、公共配置直接且唯一启用单树配置并与生效来源一致时，安装并核验当前树的钩子。其他情况只查状态。必须同时成功退出且返回 `ready: true`。开始时 `decision: retain`，不代表可以回收。原生新树复制了配置仍须验证。入口缺失、来源不明、安装或检查失败时停止提交、推送和送审。请管理方核实或恢复后逐树复验，禁止绕过钩子、借另一树放行或仅跑远端检查。

安装器在 Git 公共目录 `farfold-public-hooks-v2` 保存三个固定入口，`versions` 按程序对象保留核验副本。按本树 HEAD 选取并比对，不覆盖旧版。核对 HEAD、暂存区和实际文件，修改检查程序时仍以旧版核暂存对象及提交，新版重新安装并验证后才能推送或送审。待推送分支和标签须携带当前核验版本，不同版本分开处理。

启用 `extensions.worktreeConfig` 时只设置本树的 `core.hooksPath`。共享设置变更须由管理方评估同库影响并获授权，单独执行 `corepack pnpm --silent privacy:install && corepack pnpm --silent privacy:status`，再逐树复验。安装不改全局配置，不代开工作树配置扩展。只迁移路径、入口、内容与同库登记均可核验的旧项目配置。来源缺失、配置链接、多重配置或外部钩子均保留并停止。

**公开检查逐步执行。** 只有在动作已获授权时使用，核对实际目标、完整基线和 HEAD。每一步均须检查成功退出。

1. 只暂存本批路径，执行 `corepack pnpm --silent privacy:check && git commit`。钩子另核暂存对象与提交说明。
2. 已有 PR 推送前，按[工程范围](#工程检查)核本次增量和整支影响。把拟公开标题与正文写入本机受限的 `draft_file`，执行 `corepack pnpm --silent privacy:review "$base_sha" "$head_sha" "$draft_file"`。通过后才可执行 `corepack pnpm --silent privacy:status && git push origin "HEAD:refs/heads/$branch"`。逐个核推送引用、全部新提交、重命名前后、删除行和注释标签。恢复分支留在本机。二进制、归档、链接和超过 4 MiB 的单文件先在受限端复核，只交付可核的公开替代件。
3. 创建、更新 PR 或启动自动审查前，把同一条 `privacy:review` 与实际动作通过 `&&` 串接。另核拟公开评论、失败输出及制品。Git 错误可能含目标地址，原始输出留在本机。Actions 的 `range` 检查发生在推送后。本机钩子不覆盖网页、直接 API、其他机器或未安装的检出。
4. 旧材料整改仅在受限端进行。独立保存原件、前后关系和索引并验证可恢复。若删除差异仍公开原文，停止公开交付。更换当前副本不能清除历史、缓存、旧克隆或制品。

**已有钩子。** 不覆盖已有入口。由钩子管理方核准并完成串接。外部管理器可以保留原有独立检查，项目仅认可可逐字节核验的组合入口。用 `corepack pnpm --silent privacy:prepare-chain` 在 Git 公共目录准备 `farfold-public-hooks-v2`，不改配置。使用默认 Git 钩子目录时，管理方可在隔离库先验证以下组合，再按原授权配置。

- 使用准备好的 `versions` 和三个同版启动文件，更新时保留原版本并补入核准的新版本。三个启动文件分别对应 `pre-commit`、`commit-msg`、`pre-push`。在同目录的 `farfold-chain` 中逐行列出需串接的钩子名。每个名称都要有对应的可执行 `<名称>.local`，由它调用既有检查。未知程序不自动迁移。用 `privacy:status` 核生效目录、内容、执行权限和清单。
- 项目检查通过后才执行后续检查，任一检查失败即停止。两个推送检查收到相同的完整原始输入。后续程序如再分发，须将同一份完整输入分别交给各检查。先用合成本地裸库验证正常推送、各检查分别拒绝和多引用输入。无法确认兼容时保留原有设置并停止交付。

**任务开始。** 在原任务记录注明负责人、任务、基线、管理方与预期退出条件。本机另记临时根、初始工作树数和磁盘余量。新的正式观察和签封写入本机受限目录 `output/private/<run>`，运行名只用英文字母、数字、下划线与短横线。拒绝不安全的现有目录与链接。旧回执仍按原路径验真。隔离桌面继续遵守原私有根规则。长期原件与恢复记录须先移交到独立于工作树和临时根的受限位置，验证恢复后再退出。合成实验与缓存用本次专属临时位置，保留既有工程输入。

**合入复验后。** 责任人复核身份、并行会话、持有进程、锁、忽略项、旁侧原件、未推送提交、历史引用及恢复方式。只有已查实空闲和证据交接时，才以实际主线运行以下只读检查。可选的两个引用分别关联原任务和责任人，使用本机受限记录分配的 16 至 64 位小写十六进制编号，不填姓名或路径。

```sh
corepack pnpm --silent task:closeout "$merged_main_sha" git verified --idle --handed-off \
  --task-ref="$task_ref" --owner-ref="$owner_ref"
```

- 保存 JSON 到原受限任务记录。开始和收尾各记录可用字节、时间、基线、当前提交、负责人和资源归属，另记临时根、初末工作树数和期间最低余量。记录移交的原件及恢复索引、接收方和独立恢复结果。`idle` 和 `handedOff` 来自责任人确认，脚本无法自行证明。
- 状态按文件计数。已忽略的常见依赖、编译产物与缓存只列为 `generatedCandidates`。正式证据、数据库、备份等疑似受保护内容优先列为 `evidence`，跟踪文件变动列为 `work`，其余未确认项列为 `unknown`。重命名只计一次。主记录与独立的工作树内引用、额外管理文件或未结束操作存在疑点时保留。未合入、未保护的提交另列原因。仅对将交复核的空闲树额外核实磁盘条目数量、嵌套仓库及第二次状态。并发观察无法冻结现场，仍需在实际退出前停写并另核。路径分类仅帮助复核，文件、稀疏或隐藏项、锁、读取失败均保留。目录名、忽略规则和表面空闲都不能证明可以删除。先对具体清单核依赖、可重建性、独占空间和授权，保全并验证独有工作与原件后复查。
- 自动调用方须等待异步 `assessCloseout`，或先核 CLI 成功退出并解析完整 JSON，再以独立取得的当前 `baseline`、`head`、`checkoutId(cwd)` 及本次引用调用 `canReview(result, { baseline, head, checkoutId, taskRef, ownerRef })`。目录身份由登记位置和文件系统标识共同计算，同提交的不同工作树不能共用回执。仅匹配且 `decision` 为 `review`、无原因和待处理项时交人工复核。`retain`、缺失、解析失败、现场变化或非零退出一律保留。禁止单凭退出码处理，包括 `start` 成功和旧版成功返回保留决定的情况。
- `task:closeout` 的检查结果中 `removedBytes` 固定为 0。获准后按[单项回收](#单项回收)处理。回填批准范围、实际处理与跳过项、操作前后余量、独占字节、恢复依据和接手人。并发写入时卷净差不能用作清单释放量。

**取消、失败或中断。** 写明实际失败、最小复现、受保护原件、在用项和接续条件。运行收尾检查时用 `interrupted` 代替 `verified`，未核事实不传对应选项。接手时先读回当前状态，不重放删除、真实请求或归档操作。

### 单项回收

先查实际可用空间、构建峰值和在用资源。20、10、5 GiB 暂分别提示检查余量、减少并行构建、优先安全释放空间，结合实际峰值判断。空间不足时继续轻量检查。区分使用中、待复验、可重建产物和受保护原件。只有授权、归属和闲置情况均核清的精确清单可处理，远端有 PR 不构成本地删除或外移许可。

[主线读回](#合入及主线读回)通过后，原责任人逐项处理。Codex 托管工作树走其原生回收和恢复入口。自动入口排除整个 `.codex/worktrees` 路径。在该处由普通 Git 自建的工作树也须单独核实管理方，在明确授权后人工办理。计划使用单项自动回收的普通 Git 工作树建在托管区外。普通 Git 的单次自动执行只适用于已合入的具名附属工作树。主检出、独立 HEAD、管理方未知、Windows 上无法按本入口验证私有权限的目录均需保留另核。无法退出的每项在原受限记录写明原因、接手人及复查时间。

1. 在所有工作树之外准备本机专用目录，权限 0700，文件 0600，均归当前用户所有。逐项核对项目、授权、会话和持有进程，暂停写入。核实主线检查、原件移交和独立恢复，令上述 `merged_main_sha` 为复验时最新主线，另记 PR 实际合入提交。在目标树执行上方只读命令，填写任务和负责人引用，将完整成功输出保存在专用目录的 `review.json`。需要清理依赖、缓存、未跟踪项、额外配置、遗留提交消息或 `FETCH_HEAD` 时先交接，另核精确范围和授权后处理，再重新检查。
2. 同目录的 `plan.json` 限下表字段，来自本次已核实记录。操作前复核受信任的仓库及 origin 地址、实际权限、原生托管标记与唯一的分支占用者。清单和回执只保存在本机。

| 字段                                | 内容                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `taskRef`、`ownerRef`、`handoffRef` | 与任务、负责人、原件交接和独立恢复记录对应的本机引用，各为 16 至 64 位小写十六进制                                  |
| `manager`、`worktree`、`branch`     | `git`、目标的实际绝对目录、本地分支名（不含 `refs/heads/`）                                                         |
| `head`、`merge`、`baseline`         | 分支提交、PR 合入提交、已复验的当前主线，均用完整小写 SHA。合入提交须位于主线第一父链上，第二个父提交须是原分支提交 |
| `tracking`                          | 同名 origin 跟踪引用已不存在时填 JSON `null`，存在时必须与 `head` 相同                                              |
| `mainVerified`、`recoveryVerified`  | 责任人按原件确认主线通过、交接与恢复已验证后才可分别填布尔值 `true`。脚本无法代替人工验收、授权或进程占用核实       |

3. 到已同步 `main` 的主检出运行预览。脚本通过 `git ls-remote` 只读核对 origin 主线和原远端分支已消失。核对成功退出、`decision` 等于 `preview`、清单与实际目录完全一致后，按已获授权核准这次输出的 `digest`。未授权或仍有写入时停在预览。

```sh
corepack pnpm --silent task:closeout:finish "$private_dir"
```

4. 仅对上述单项及对应摘要执行下列命令。回执须在 15 分钟内。脚本以独占方式创建 `finish.claim`，复核目录身份、分支、主线、锁、文件状态、跟踪文件实际字节及拟移除的历史两端。历史提交须仍由主线、标签或归档引用保护。通过后用 Git 正常退出这一棵树，再按预期 SHA 事务移除该本地分支和清单内过期跟踪引用。不强制退出、不清空缓存、不修改远端分支和仓库配置。

```sh
corepack pnpm --silent task:closeout:finish "$private_dir" --apply="$approved_digest"
```

5. 成功退出且返回 `finished` 后读回工作树和引用，保存结果。目录退出与引用事务分两步完成。中断、非零退出、`retain` 或部分完成时，保留现场，按 `treeRemoved`、`branchRemoved`、`trackingRemoved` 及实际 Git 状态逐项核实，勿重用已领取的清单或强制删除。已退出目录而引用仍在时单独记录和复核剩余引用。

## 工程检查

PR 以实时主线、当前候选和实际预览为准。工作流从远端同时核三个引用和检出提交的有序双亲，按第一父提交计算完整差异并执行公开检查，汇总前再核三个引用。事件或 PR 的原基线不同仍保留原值。只有范围作业中同一运行、尝试、实际检出与远端核对结果对应，实时读取前后也未变化，才可按已核主线接续。送审和合入前仍核受测树、必需作业、同次制品、独审和实际验收。旧失败不追认。

在途跟原运行。主线、候选或预览变化时重算范围。仅元数据错位且已独立核实的，按实际结果继续。缺少可信检出或作业时查原件，随有效更新取得新事件。工程失败按具体步骤修复。离线或无可用事件时只挂起依赖项，先做独立任务。

步骤 05 失败时，脚本和全量测试都可报告首个可识别的受测文件序号 `tool-suite`。在实际受测检出用 `git ls-tree -r --name-only HEAD -- scripts src | grep -E '^(scripts/.*[.]test[.]mjs|src/.*[.]test[.]tsx?)$' | cat -n` 核对。脚本单测仅取前段 scripts，原序号不变。全量测试追加 src。仅当[公开输出测试](../scripts/delivery-public.test.mjs)中的固定编号和文件相符时，另核 `tool-case` 的 PUB01 至 PUB20 及超时、断言失败或未知分类。文件序号不证明具体用例或原因。

只解析失败摘要，不公开路径、用例名、断言或原始错误。诊断流超过 16 MiB 或读取不完整时放弃摘要，保留测试退出结果。无可识别文件、序号超出 1 至 999、记录冲突或缺受测提交时保留未知。旧运行缺少序号，不能用后续成功倒推。

先用 `node scripts/delivery-pr.mjs --diagnose <PR>` 按运行和尝试核事件、实际检出与当前预览双亲。旧事件只查新记录，在途沿原运行跟进。主线运行用 `--diagnose-run <运行号> <尝试号>`。重试前在受限位置保全该次作业、注释、可得日志与制品原件，记下制品编号和摘要。诊断摘取固定阶段、退出类别与可核对的编号。09 是 Rust 测试，11 至 14 是 Windows 指定用例。无具体用例证据时不归因。取消且注释明确未分配运行机才按运行机问题处理。诊断的 `selected` 定位运行和尝试，`next` 只给一次下一动作。按各次 `coverage` 分清预期跳过、缺跑、意外作业和失败。不通过开关 PR、空提交或刷新旧事件取证。诊断会列出读取前后的 PR 基线、主线、事件及预览差异。已结束运行的失败阶段单独保留。首个作业取消时，即使查明未分配运行机，仍须标明检出未核。诊断不代替同次工程回执，不公开原日志、路径或正文。

同一次运行仍在进行时，范围作业通过并核实检出后，诊断的 `cancelled` 可以列出已经取消的平台作业。未分配运行机还须核运行机编号为 0、步骤为空及明确注释。线索不足时保留未知。继续跟进原运行，不能提前认定覆盖、重跑或送批。读取期间候选或预览变化时丢弃旧提示。

完整 Rust 测试第 09 步退出 101 时，只有单次完整结果、唯一失败和对应检出里的唯一常规测试函数都相符，才附带数字 `rust-case`。诊断再核对运行、范围、实际检出和编号才返回 `rustCase`。在有同一检出提交的受限本机，用 [trackedRustCases](../scripts/delivery-check.mjs) 的该提交结果按编号从 1 起查找。编号只对该次检出有意义，不能跨提交比较，也不说明失败原因。多项失败、未识别、截断、歧义或旧记录缺号时保留阶段信息，不据此重试或补推名称。公开日志不写用例名、路径及失败正文。Windows 终端隔离测试仍核子进程的单例结果和两路输出。父测试只转交子进程的错误流，避免第二份测试汇总干扰整组判定。

**Windows 工程检查与重试。** 改动 [Windows 执行入口](../scripts/delivery-windows.ps1)时也运行完整的单机 Windows 工程检查，保留格式、全目标 Clippy、进程夹具、四项定向测试和整套测试。单改入口无需安装产品。混有产品变更时叠加原要求。

- 按受测预览区分原工作流和新增调度的工作流。旧工具不识别仅改 Windows 入口时新增的检查要求。若因此无法核对，在安全切换点用与预览相容的已审工具重读同轮原件，不拼接成绩或仅因工具过旧重跑。
- 首轮仍并行。双平台重试且紧邻上轮已确认 Mac 未分配时，[调度检查](../scripts/delivery-runner.mjs)等本轮 Mac 真正执行后再启动 Windows。最多等 31 次，每次 30 秒，另计查询时间。明确再次未分配则整轮失败，不再启动这轮 Windows。读数不全、查询失败或等待到限仍按普通方式执行。等待可能延后有效重试，按实际耗时复核。
- 任何调度结果都不抵测试。范围、适用平台、重试调度和汇总须来自本轮。禁止用仅重跑失败作业拼接证据。确需重试时由原主责核实版本、原件、权限和查重后完整重跑。手动 `DeliveryScheduling` 只核主机分配，`DeliveryComparison` 只对照开销和覆盖，两者均不能送批。

已有 PR 先在准备好的本机提交运行 `node scripts/delivery-check.mjs scope "$main_sha" "$previous_pr_head_sha"`。两项均取刚核实的远端完整提交。分别看 `increment` 的本次变化和 `branch` 从共同祖先到当前提交的影响。仅自动同步公共文档且无交付、冲突处理或保全需要时，停止批量推送。独立文档、历史不明和人工处理逐项核实。提示不阻断命令，不改变预览检查或主线要求。

**按实际影响判断。** 单提交与父提交比较，PR 用实际基线与合并预览比较。重命名算新旧路径，混合改动取并集。可先在 Mac 实现，Windows 同轮独立复现。共用逻辑回共用层修，平台接口在对应平台修，涉及两层时分开定位。无需另找一台电脑重复安装，不免除受影响平台的验证。

- [范围脚本](../scripts/delivery-scope.mjs)按路径分类。[交付工作流](../.github/workflows/delivery.yml)只用 `frontend`、`macNative`、`windowsNative` 选工程作业。`macProduct`、`windowsProduct` 用于[可选本地资料校验](#可选本地交付资料校验)，不会自动执行安装或用户操作。
- 人工核对编译条件、实际调用、打包输入及用户影响。小增量先验相关路径，前移已知失败组合和高风险接口。稳定功能批集中核适用工程检查、同候选独审及各受影响平台的实机原件，真实 Agent 场景另查授权与结果。缺一端证据时记录缺口，不能把另一端通过扩成整批通过。
- 拟发平台分别按[内测交付判断](#邀请内测的交付判断)认定。共用风险可能同时阻断多端。同一 PR 缺适用证据就暂缓送批。是否拆分交付或调整要求交负责人决定。

### 四种差异的实算

下表对照整合前的 `65d793933` 与本树的[范围脚本](../scripts/delivery-scope.mjs)。“安装”指本地校验要求的安装版证据。四类都跑通用检查。路径分类不证明工程或实机通过。

| 输入                                                                                                                      | 整合前额外工程 / 安装 | 本树额外工程 / 安装 | 独立复核要点                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------- | ---------------------------------------------------------------------------------------------------- |
| [窗口修复](https://github.com/KPGH-FJ/farfold/commit/f40822e7de71b6ef0a30479fe89ba91ddaa4bc98)单改 `src-tauri/src/lib.rs` | Mac 原生 / Mac        | 双端原生 / 双端     | 该例的共用启动函数含 `cfg!(windows)`。核普通用户 Windows 小屏首启、冷开及 Mac 启动回归。             |
| 共用前端行为，如单改 `src/components/ThreadView.tsx`                                                                      | 前端 / Mac            | 前端 / 双端         | 无原生作业，仍须在两端验证呈现、查找等实际操作。                                                     |
| 单改 `public/brand/wordmark.svg`                                                                                          | 前端 / Mac            | 前端 / Mac          | [侧栏](../src/components/Sidebar.tsx)实际引用两张横版图。查资源用途，影响 Windows 时补该端安装验证。 |
| 只改 `docs/README.md`                                                                                                     | 无 / 无               | 无 / 无             | 核格式、文档结构、工具测试、实际命令和引用，无需重装。                                               |

**静态资源待决定。** [#202 原分类器](https://github.com/KPGH-FJ/farfold/blob/6c2d1f5defcf227e57ef68661b36d8e4c11b4b89/scripts/delivery-scope.mjs)单改字标也要求双端安装原件。是否固定为双端交付条件仍待决定。仅改 `public/` 或 `assets/` 下[分类器](../scripts/delivery-scope.mjs)列出的静态图片时保留前端工程和 Mac 安装要求。若影响 Windows，人工补验该端。共用前端脚本仍需双端安装验证。

**如何补漏。** 记录候选、原因、平台和场景，按实际影响补验。已确认的工程漏选在同一候选修正规则并补回归，核对实际作业。若 `windowsNative: false` 导致 `affected-windows` 拒跑，按[原生命令清单](../scripts/delivery-check.mjs)在同候选 Windows x64 逐项执行 `requiredWindowsAffectedCommands` 的命令，核实四项精确用例和完整套件，另取适用安装实测，注明手工补验。不要添加无关文件触发作业。安装场景可在[本地资料](#可选本地交付资料校验)补选。单例和整批分开看，旧 [#200 整批](https://github.com/KPGH-FJ/farfold/actions/runs/49722861011)另含通知等 Windows 文件，实际运行了 Windows 作业。旧 [#202 整批](https://github.com/KPGH-FJ/farfold/actions/runs/49723985354)该作业跳过。

### 工程命令与回执

[回答呈现](specs/infra-journeys.md#ac-infra-03)受影响时可运行 `node scripts/check-alpha-presentation.mjs` 对照五类输入的普通会话、查找与 Markdown 导出，另核混合事件、回放和复制。静态标记不能证明实机操作。

在干净且已提交的候选上，把 `base_commit` 设为实际基线完整 SHA，输出变量指向工作区外或已忽略的未占用路径。范围命令只比较提交，工作中未提交的增量直接执行受影响检查。

```sh
node scripts/delivery-check.mjs scope "$base_commit"
node scripts/delivery-check.mjs affected "$affected_receipt" "$base_commit"
# 稳定 macOS 产品批次
node scripts/delivery-check.mjs stable "$stable_receipt"
```

- `affected` 核差异、选中路径的格式和 `docs:check`。无前端改动时运行 `corepack pnpm test scripts`，有前端时改跑类型检查、完整测试和前端构建。选中 Mac 原生时再跑 Rust 三项。根目录文档另用 `corepack pnpm exec prettier --check AGENTS.md PRODUCT.md README.md INTERNAL-USE.md`。任务解析和交付工具改动另验真实入口、正反例、旧输入兼容及权限边界。纯测试要确认相关用例确实执行，单改测试无需重装。
- `stable` 记录候选、实际平台、耗时和退出状态。稳定 Mac 产品批交 Mac arm64 回执。[七项命令](../scripts/delivery-check.mjs)包括 pnpm 的 `format:check`、`typecheck`、`test`、`build` 和 Cargo 的格式、Clippy、测试。PR 的受影响作业不能代替这份回执。
- 选中 Windows 原生时在 Windows x64 执行 `node scripts/delivery-check.mjs affected-windows "$windows_receipt" "$base_commit"`。核差异、格式、全目标 Clippy、进程夹具构建、四个指定工作树用例各实跑一项及完整 Rust 套件。前置失败时完整套件延后，保留失败和定向结果，修复后完整重验。

## 工作树桌面验证

macOS arm64 以[工作树桌面手册](maintenance/worktree-desktop.md)运行无包候选，只用本轮私有数据和合成样本，禁用外部 Agent 与网络。记录任务、源码与二进制、窗口和数据边界，留存辅助功能读回、截图、日志及退出结果。[P01 示例](evidence/2026-12-11-harness-engineering/README.md#p01-新对话草稿冷恢复)仅证明对应离线场景。协议夹具用独立环境，真实厂商交互另查授权。

## 正式应用回执

每个平台分别核源码提交与源码树、平台与版本、构建和安装的程序摘要、实际进程、用户入口及结果。只用已授权且归属明确的样本。先核已有干净环境和共享屏幕对提醒的抑制，不清空现用配置。系统权限、通知和外部服务分别在适用环境验证。候选构建须与受测合并预览同树。旧试用组合只证明自身的实际覆盖。重启前后分案并关联原样本，不能把旧包、打包作业和不同源码组合拼成一份同版实测。

**macOS arm64。** 在干净的候选提交上运行首行，它会实际打包。构建报告核架构、显示及构建版本、发布清单、Qoder 资源和本地签名。替换唯一正式应用前，先核候选源码、工程检查、应用身份、架构、签名、归档与独立复核均通过，按[应用保护要求](../AGENTS.md#应用数据与候选)确认没有活动工作、正常保存退出和数据保留。安装中断或失败时保留现场，不自动重试、还原或启动。更新成功后，在实际进程中执行后续步骤。变量指向本机受限的构建输出和案例文件，`output/private/owned-run` 需换为本次新目录。

```sh
node scripts/record-delivery-build.mjs "$build_receipt"
node scripts/observe-installed-app.mjs
node scripts/record-installed-case.mjs begin output/private/owned-run "$case_file"
# 在真实界面操作，读回结果后写入 ui_file
node scripts/record-installed-case.mjs finish output/private/owned-run "$ui_file"
corepack pnpm acceptance:check output/private/owned-run/receipt.json
```

- 案例填 `agentId`、`caseId`、`binarySha256`、`productCommit`、`conditions`、`observations`。条件如 `{ "id": "P01", "excerpt": "不自动发送" }`，片段须来自原条件。预期观察如 `{ "send-disabled": true }`。计划复用时设 `reviewBy`。来源无法核清时如实标注，不能认作候选验收。
- 由实际程序取 `observedAgentVersion`。可选的 `threadSha256` 只用于已核实的自有 Codex 记录，也可作为 `observe-installed-app.mjs` 的单一参数，从该记录读版本和摘要。界面文件只含 `startedAt`、`finishedAt`（UTC ISO 毫秒）和同名布尔值 `observations`。核实际观察窗口及操作因果，脚本只比对输入与所填结果。见[正式版试点](evidence/2026-11-24-development-delivery/README.md)。
- `begin` 将产品契约、所选原要求及适用性、共同规则、全部工作包条件和相关场景文件纳入 `acceptance-basis`。仅进度变化不影响依据。`finish` 保存实际观察并复核。输入或依据变动时保留旧观察，另开新案。旧签封按原版本核验，不补造缺失摘要。
- [macOS 打包工作流](../.github/workflows/macos-package.yml)支持手动运行，也会因指定打包路径的 PR 变更触发。仅保留构建报告，不含用户安装及操作。

**Windows x64。** [Windows 验证](../.github/workflows/windows.yml)需手动选择。`Full` 包含工程与未签名安装包构建。`InstallLifecycle` 独立生成指定安装包、验证按用户安装和卸载后数据保留，全程不启动应用。正式操作另核普通用户完整登录、非提升权限、同包安装登记、包内与实际运行的主程序、真实窗口、场景和可观察结果。菜单用词、系统实际打开目标目录、系统实际送达通知分别判定。

**手动构建前查重。** 主责在同仓已审、干净的 Mac 工具检出根目录运行[Windows 构建入口](../scripts/windows-build.mjs)。先核目标完整提交、远端分支、授权次数和范围。`scope` 必填，按上述两种意图选 `Full` 或 `InstallLifecycle`。当前工作流只构建 Windows x64。

```sh
node scripts/windows-build.mjs check "$head" "$branch" "$scope"
```

- `check` 不派发。只有输出 `available` 且已获本次许可时，才单独执行 `node scripts/windows-build.mjs dispatch "$head" "$branch" "$scope"`。请勿将查重和触发写成连续命令，`follow` 和 `reuse` 也会正常退出。
- `follow` 或 `dispatched` 沿返回的运行号及尝试号跟进。`reuse` 已核该提交、工作流版本、对应作业和制品。安装生命周期另核原始回执，不能替代下方正式构建记录、安装、启动、工程必检或复验。
- `unknown` 或命令出错时停止新增派发，只用原参数 `check` 追查。丢失触发回复时，先由主责核实唯一原运行，再执行 `node scripts/windows-build.mjs bind "$head" "$branch" "$scope" "$run_id/1"`。只核登记当秒至随后五分钟内创建的同分支、同操作者候选。时钟存疑、重跑、范围未明或多义时保留原登记，不能按时间猜测。
- 仅当原进程已交回、主责独立核实尚未派发、负责人明确批准核销这一笔，且 `check` 给出对应的 `pendingClaim` 时，才可用 `node scripts/windows-build.mjs void "$head" "$branch" "$scope" "$pendingClaim" "$reviewSha256"`。原主责按授权原件提供 Git 公共目录下的私有 `output/private/windows-build/review-<pendingClaim>.json`，含 `claim`、`head`、`branch`、`scope`、`"outcome":"not-sent"`、`"authorized":true`，传入这份原件的 SHA-256。人工核对授权来源，不能用命令代替批准。核销与发送前登记争用同一个不可覆盖的位置。核销成功会保留原登记并阻止原进程再派发，本次操作不触发构建。旧登记、已有发送标记、远端有新增运行或证据不明均不核销。等待时长不作为证据。后续派发须另核次数与授权。
- `needs-review` 先查失败、过期或移除原因及留存原件。只有确认不能复用且获准新建后，才可执行 `node scripts/windows-build.mjs replace "$head" "$branch" "$scope" "$run_id/$attempt"`。运行号与尝试号均取原运行。
- 触发前独占登记在 Git 公共目录的 `output/private/windows-build/`。不得删登记重试。网页按钮、直接调用 gh 或 API、其他克隆、重新运行均可绕过本机互斥。操作期间不要移动分支或从别处并发触发，原运行、身份或登记不明就停止派发并查证。

在与该作业相同的干净提交上执行首行。`lifecycle_dir` 指向本次 `InstallLifecycle` 原件解压后含 `build-selection.json` 的目录，`installer` 为同次未签名安装包的本地绝对路径，`build_receipt` 指向新回执。核对构建输入、版本、安装包和 NSIS 包内主程序摘要。人工核实作业、尝试号和两份制品来源，脚本仅凭文件无法确认同次来源。

```powershell
node scripts/record-delivery-build.mjs "$build_receipt" --windows "$lifecycle_dir" "$installer"
node scripts/observe-installed-app.mjs "$installer"
```

第二行在已获准的普通用户桌面安装并正常启动后执行。[观察器](../scripts/observe-installed-app.mjs)核当前用户安装登记、桌面进程和唯一带可见主窗口的 Farfold 进程。完整登录须另核，辅助登录、受控测试或脚本通过均不能证明普通用户实机通过。

Windows 案例按上方通用字段填完整 `productCommit`、实际 `observedAgentVersion`，另填 `installerPath` 和构建回执中的 `installerSha256`、`binarySha256`、`bundleVersion`，不传 `threadSha256`。在本机受限新目录沿用上方 `begin`、`finish` 和 `acceptance:check`，保留同一进程、安装包的前后观察及界面原件供独审。平台、版本、程序或实际结果无法核清时保留缺口。

安装前先核同一原包能否在每个案例开始和结束时按原位置读取，清理期限冲突时先取得明确决定。将实装程序、安装登记和清单原始字节分别同构建原件核对。观察器核清单版本与每次读取的稳定性，另留跨次摘要。进程重开必须另起一案，日期变化本身不能证明重开。按本次许可清理，旧案不补签。[演练](../scripts/installed-case-preflight.test.mjs)只用合成样本。

### 何时补验

**组合交付。** 原 PR 逐项核基线、候选、依赖和实际覆盖。继承的改动只计一次。隔离预检与分支通过各自留证。组合须独审实际合并预览，双端必跑时在同一预览同一次运行核两端，并补适用安装与真实操作。主线变化后重算预览，按影响核交叉场景。批准仅限受审候选。获准合入且主线复验后，逐项核实已覆盖的原 PR 并按权限整理，保留未覆盖工作。

**复用。** 先核版本、平台、接入方式、配置、原样本和原件。一次操作可证明多个有实际读回的结论。无变化、无新增风险或目标时不重复安装或发起真实请求。索引命中不能判通过，正式复用仍按 `acceptance:check`、下列复验及独审执行。必跑工程和实机要求不变。

- 候选、基线、合并预览、二进制、环境、原件、审查或适用条件改变时按影响补验。失败、过期、撤回、未知和新疑点分别记录。工程重跑核对实际运行，复用独审说明输入未变的依据，新提交后核 GitHub 批准状态。
- [本地资料校验](#可选本地交付资料校验)中，PR 创建后新准备的签封用 `mode: "fresh"`，可省复用期限。复用用 `mode: "reuse"`，超过 `reviewBy` 时补验。按原案例编号顺序运行只读的 `node scripts/record-installed-case.mjs basis P01 NEW-24`（示例），重算 `acceptance-basis`。其他依赖和输入从实际环境重新采集。
- 复验记录填 `base`、`head`、`receiptSha256`、`capturedAt`、`currentInputs`、`currentDependencies`、`missingEvidence` 和 `concerns`。每个依赖填 `dependencyId` 与 `fingerprint`。用 `corepack pnpm acceptance:revalidate <receipt.json> <changes.json>` 单查时依赖列表放在 `changes`。`revalidate` 需补验，`reuse-candidate` 还须本次独审绑定原回执与复验记录摘要。

## PR 责任与接续

开发使用有 Write 权限的 `flynvn`。用 `gh api user --jq .login`、`git remote get-url --push origin`、`git config --get-all credential.https://github.com.helper` 核 HTTPS 身份与路由，或核实际 SSH 身份。提交作者不能证明推送身份。缺凭据时由用户处理登录。管理与规则变更由 `KPGH-FJ` 依明确授权执行。

1. 先用 `gh pr list --head <branch> --state open` 与 `gh pr view` 核仓库、作者、目标及候选。同一任务继续原 PR。若最终审批者是作者，保留原分支和证据，由 `flynvn` 接续可独立批准的 PR，互记出处。
2. 新建用 `gh pr create --draft`。按[模板](../.github/pull_request_template.md)汇总本批指引、实际结果、证据入口与待补项。草稿可记录缺口。转 Ready 前整理可独立审查的候选，正文首行保留“请暂缓批准”。Ready 可能同时触发所有者通知与自动审查。通知不代表审查结束。
3. [送批前检查](#送批前检查)完成后再请 `KPGH-FJ` 最终核验批准。有合入权限且获准操作后按[主线读回](#合入及主线读回)处理。

## 独立复核和合入

**GitHub 自动强制。** 用 `gh api repos/KPGH-FJ/farfold/rules/branches/main` 复核[生效规则](https://github.com/KPGH-FJ/farfold/rules?ref=main)。2026-12-16 读回规则集 `27971261` 要求通过 PR、至少一份批准且须 [Code Owner](../.github/CODEOWNERS) `KPGH-FJ` 批准、严格的 GitHub Actions `Farfold delivery check`。新提交撤销旧批准。主线禁止删除和非快进。规则变更需授权，先验证替代保护。

[交付工作流](../.github/workflows/delivery.yml)核发布范围，PR 核合并预览双亲，主线推送核推送前后提交。主线各次推送与 PR 事件独立保留。Mac 自动包只合并同 PR 同预览的重复排队，手动任务按运行独立。按[工程范围](#工程检查)汇总应跑和应跳过的作业。独立复核、稳定七项、安装原件和自动审查发现的处理由人核实。可选资料校验与单独打包工作流均未列为主线必需检查。

**送最终审批前人工核验。** 令 `pr_number` 为当前 PR 编号。读回当前基线、候选和 GitHub 合并预览，并核对预览的两个父提交依次为基线和候选。

```sh
gh pr view "$pr_number" --json baseRefOid,headRefOid,potentialMergeCommit,reviewDecision
preview_commit=$(gh pr view "$pr_number" --json potentialMergeCommit --jq '.potentialMergeCommit.oid // empty')
test -n "$preview_commit" &&
  gh api "repos/KPGH-FJ/farfold/git/commits/$preview_commit" \
    --jq '{sha,tree:.tree.sha,parents:[.parents[].sha]}'
gh pr checks "$pr_number"
```

读实际运行摘要的 `base`、`head`、`tested`，分别对应基线、PR 分支和受测预览。`delivery-pr.mjs` 按基线到预览的差异重算范围，核 `delivery-checks-<attempt>`。若 `windowsNative` 为真，另查该次 `Windows affected engineering checks` 作业成功并核 `delivery-windows-<attempt>`。两份回执的 `base`、`head` 须对应基线和受测预览，逐项核命令与退出状态，Windows 另核 `win32-x64` 及四个精确用例各通过一项、无失败或忽略。

按运行号和尝试号人工核对本次实际作业、上传记录与回执原件。脚本按名称下载及比对内容，不能单独证明原件来自同一次尝试。工程制品保留 14 天，及时保留原件及位置。

### 送批前检查

1. **独立复核同一候选。** 审查人核对差异、原要求、发现及处理。纯导航看指引、命令和原件。任务工具看正反例、权限和工具作业。产品批需查看[工程检查](#工程检查)和受限端各适用平台的安装身份、构建来源与操作结果。已启动的代码与安全审查都须完成，核机器人评论及实际发现。工程通过不表示二者已结束。
2. **即时读回。** 仅用于已 Ready 的 PR。用独审和受测预览的完整 SHA 执行下列命令。脚本只读访问 GitHub，必要时在本机取得预览对象和作业回执。核对本地钩子、当前标题正文与公开范围、PR 与预览双亲、机器人两项状态、交付汇总及适用工程回执，最后复查候选与审查状态。脚本不会代办批准。

   ```sh
   node scripts/delivery-pr.mjs --owner-request "$pr_number" "$base_commit" "$head_commit" "$preview_commit"
   ```

3. **人工确认。** 使用本地交付资料时，将记录路径作为上条命令的最后一个参数。入口会先核同一候选和补验行为，未带记录的命令不验证行为覆盖。返回 `manual-verification-required` 后逐项核上述原件，发现字段为 `null` 仍要查原审查。齐备后把首行改为“请 KPGH-FJ 批准”，写候选和送批时间，一次汇总。变更时恢复暂缓并按影响补验。合入前读回批准的候选与时间，若早于审查完成，须请所有者在结果齐备后确认。

脚本报错、状态不明或有未处理发现时保持暂缓。若官方确认未启动自动审查或评论格式改变，人工核当前预览、回执及实际启动的审查与处理结果，在 PR 写明依据。评论尚未出现不能当成未启动。

### 可选本地交付资料校验

在已核对的受保护主线快照运行本地校验可复查提交、当前预览、工程报告和私有回执。将 `trusted_main_checkout` 设为该快照所在目录，`delivery_record` 设为记录的绝对路径。此入口的 `local-evidence-verified` 仅说明本地资料校验通过。送批前检查和人工复核仍按上面的流程完成。

```sh
(cd "$trusted_main_checkout" && node scripts/delivery-pr.mjs "$pr_number" "$delivery_record")
```

按[本地记录校验器](../scripts/delivery-evidence.mjs)填写。核对字段与摘要不会自动证明审查人独立或场景覆盖完整。

- `base` 和 `head` 用完整 SHA。`review` 填同一基线和候选、`reviewer`、`summary` 及真实 `verdict`，校验只接受 `approved`。
- `stable.required` 跟随路径判定的 `macProduct`，`installed.required` 跟随含补选的 `product`，各写 `reason`。纯文档无补选时二者为假且 `installed.receipts` 为空数组。稳定验证适用时交 `stable.report` 与 `stable.sha256`，核 Mac arm64 在候选 `head` 上的七项结果。
- 从规格、改动和独审逐平台列出候选必验行为。补验原稿恢复时，给 `review.additionalInstalled` 增加 `{"platform":"windows-x64","caseId":"draft","reason":"共用草稿恢复受影响","observationIds":["restore"]}`。同次必验行为写在同一项，须由该平台、该候选适用的同案同份签封全部证明。允许分次时分项。另一平台或仅有 `ui` 的回执不证明恢复。
- 只有整案签封本身已足够、没有额外指定观察时，才用 `{"platform":"windows-x64","caseId":"draft","reason":"核整案","wholeCase":true}`。两种表达二选一。仅有平台、案例、原因的旧补验项待独审核清范围，按序号和平台补明要求，不从文字猜测行为。保留旧原件，复用仍有效部分，只补缺项。补选不改变工程作业和原有 `stable` 要求。
- 各适用平台的 `installed.receipts` 填 `{ path, sha256, productCommit, binarySha256, requirementIds, mode, build }`，`build` 为构建记录的 `{ path, sha256 }`。安装须来自 `head` 或受测预览，构建源码树须等于预览树，回执须覆盖所列原要求。`reuse` 另附 `revalidation: { path, sha256 }`，并在 `review.revalidations` 逐项绑定 `receiptSha256` 与 `revalidationSha256`。见[补验](#何时补验)。

### 合入及主线读回

GitHub 读回当前候选的批准和必需工程检查后，按已有权限使用原生合入。2026-12-16 读回仓库 Auto-merge 未启用。令 `pr_number` 为本次 PR 编号。先从 GitHub 读回已合入提交，再核对当前远端包含关系和该提交的 `push` 运行。

```sh
merged_commit=$(gh pr view "$pr_number" --repo KPGH-FJ/farfold \
  --json state,mergeCommit --jq 'select(.state == "MERGED") | .mergeCommit.oid')
test -n "$merged_commit" &&
  gh api "repos/KPGH-FJ/farfold/compare/$merged_commit...main" \
    --jq '{status,ahead_by,behind_by}' &&
  gh api --method GET repos/KPGH-FJ/farfold/actions/workflows/delivery.yml/runs \
    -f branch=main -f event=push -f head_sha="$merged_commit" \
    --jq '[.workflow_runs[] | {id,head_sha,status,conclusion,html_url}]'
```

比较结果 `identical` 或 `ahead` 且 `behind_by: 0` 表明远端 `main` 包含该提交。按实测范围逐个读回作业（`gh run view <run-id> --json headSha,event,status,conclusion,jobs,url`）。其他适用工作流也按同一提交核对。

- **通过。** 保存 `push` 运行链接及适用作业结果，更新当前状态，并按[单项回收](#单项回收)完成本机收尾或登记保留原因、接手人与复查时间。
- **失败。** 记录失败作业、输入和日志，调查并按影响补验或修复。重跑须分别记录尝试，保留原失败。
- **排队或运行中。** 按运行号继续核对，阶段结果保持待定。
- **取消。** 保留本次未完成结论。若后续主线运行覆盖相同范围，核对其实际基线、提交与作业后另报结果。
- **未触发或无法核实。** 查询成功但结果为空时，核对事件、工作流触发条件和 GitHub 状态。查询失败或记录不可读时保留错误。两种情况分别说明缺失原因和下一项检查。

PR 预览与主线 `push` 是两次运行。仓库公开可见的授权只涉及仓库可见性，不能推定任何原件或制品可外发。

## 交付耗时和返工

在本批已有证据摘要中记录开工、可验收、独审与合入时间。按[效能观察](maintenance/harness-evaluation.md)从回执计算检查耗时、独审首次结果和返修轮数。区分外部等待、审批、实际协助和排障。Token、付费、磁盘余量、资源峰值及人工分钟缺实测时记未知，按同类任务比较。沿用原记录核独立目标是否可用、发现至交付时间、需要催促的次数和仍有独立工作时的空闲时长。能核实再记在途积压、重复验收和复发。
