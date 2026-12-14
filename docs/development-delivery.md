# Farfold 研发交付

## 接手任务

从[唯一活动计划](../plans/agent-access.md)选定本批结果，在[当前状态](status.md)确认已通过范围、已知问题和依赖。用原 ID 读取具体条件和证据链接。例如第 12 周期 Codex：

```sh
corepack pnpm docs:task P01 ARCH-08 NEW-24 --package B,C,K
corepack pnpm acceptance:index --agent codex-acp --requirement NEW-24
```

当前 Codex 路径的源码入口随任务输出。其他路径按[架构说明](architecture.md)定位。打开链接核对原件。索引中的历史记录和未收录状态分别以当时材料、当前状态及正式回执解释。接手前查看 `git status`、当前提交和正式版本，核对已有工作归属。只交付本批路径。

按[三类研发路径](maintenance/spec-and-execution.md#选择研发路径)决定记录深度。复杂任务的 PR 关联当前规格、任务级执行记录及场景证据。重新核对候选或完成交付时，在执行记录写接续位置，在状态页更新证据改变的产品结论。只有全局执行顺序或出口改变时才调整活动计划。

在现有任务证据摘要中汇入可归属的[效能观察](maintenance/harness-evaluation.md)，由同一日报生成命令复算。正式验收、局部分项和工程检查仍各按实际范围留证。审批等待与用户实际协助时间分别记录。

## 产品验收口径

按 [产品契约 §3](../PRODUCT.md#3-当前接入完成标准)和[场景规格](README.md#行为规格)定验收。每份回执绑定候选、原任务、观察条件、覆盖范围与原件。按实际结果记录通过、失败、未测或阻塞，并区分 Farfold 缺陷、外部能力缺失、外部实现偏差、缺少验证条件和已批准后置。

| 验收对象             | 证据和可宣称范围                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 共用基础设施         | 复用已有场景规格、受控用例、隔离桌面和正式操作证据。按高频场景记录实际用户动作和可核的结果，覆盖启动、新建、发送、切换、并发、审批、停止、恢复、成果及长期使用。                                                   |
| 正式可用的接入路径   | 用正式应用正常入口验证该接法的实际基础能力。标记 Agent、安装版本、平台、账号与服务条件。共用机制可复用适用证据，厂商服务、权限、协议和生命周期差异需该路径实际验证。从[目录](agent-first-release.md)查已确认范围。 |
| 已承诺的官方条件能力 | 核同安装声明与真实可见结果。找列表、读正文、续接原会话及重新接回在途任务分别读回。声明和实测不一致时保留两份原件。                                                                                                 |
| 差异化功能           | 按该功能的规格、授权和真实依赖验收，已有能力继续跑适用回归。                                                                                                                                                       |

`acceptance:index` 定位证据及其口径，`acceptance:check` 核回执，`acceptance:revalidate` 结合当前输入及依赖判断旧证据是否可进入复核。实际结果须读回原件，待复验和缺少证据均保持原状态。原 S1–S8 和 168 格保留在历史口径。现有局部证据可作为新基线的已知范围，由复核确认实际覆盖。重新分类的历史成果不计为当天新增通过。

```sh
corepack pnpm acceptance:index --axis infrastructure
corepack pnpm acceptance:index --axis official --agent codex-acp
corepack pnpm acceptance:index --standard S7
```

新增回执可填写 `productScope: { axis, id }`，将观察关联到单个现行对象。原任务 ID 及完成条件仍按实际覆盖填写，原 S1–S8 回执沿历史口径读取。

ACP 优先使用脱敏的官方协议记录回放标准、未声明和声明不符的能力，以及不同会话的事件和权限。断线、重复、迟到、结果未知等难稳定出现的分支可用合成夹具。记录协议及 Agent 来源、覆盖、脱敏方式和当时的输入顺序。回放结果计在受控证据，真实厂商操作沿原授权另验。保留数据、凭据、权限、恢复兼容性、任务归属及已知缺陷的现有有效回归。

### 性能和投入基线

先从真实应用取基线。固定候选、设备、系统、窗口及负载，分别记录启动至可操作、首屏、输入、切换、审批、停止与完整应用的进程资源和回落。发送按本地反馈、IPC 与外部派发、模型首内容、界面可见和任务终态取时间，量不到的边界保留缺测。资源记录 CPU、RSS 和进程归属，系统托管的渲染进程未能可靠归属时注明。

负载按代表性选择。并行任务可选 1、2、4 条，留存对话可选 1、8、20 条，历史可选短历史、150 轮或 1,000 条消息。持续运行可选短时及 30–60 分钟。按高频风险选择组合和样本量。基线稳定后，再做同机同行及优化前后对照，并由稳定数据提出具体阈值。保留 `sessions.performance.test.ts` 等状态层测量，读数只覆盖各自的测试环境。

日报先读共用场景、正式可用路径、已承诺官方能力和高频操作性能变化，再汇入每项交付可归属的时间、Token、返工与人工介入。对应数据未采集或无法归属时保留未知。

## 公开前检查与任务收尾

公开资料限于源码、工程说明、合成样例和审查过的结论。只给出测试对象和版本、方法、统计、真实结果、未覆盖项与匿名证据编号。受限索引在本机按编号关联原件、角色、原始摘要和公开副本摘要。不得以公开替代件核销旧摘要，真实原件缺失时保留验收缺口。合成样本明确标注来源。

**每棵树都要验证。** 在已审查的仓库根目录执行下列入口。新克隆、增加工作树、切换分支、移动检出或更新检查程序后都要重新验证。用 `git config --show-origin --show-scope --get-all core.hooksPath` 和 `git rev-parse --git-path hooks` 在本机查看生效来源。配置存在不等于三个钩子都能运行。

```sh
corepack pnpm --silent task:closeout start
```

先确认本树可由当前任务管理并审查入口。显式的 `start` 是首次使用步骤。先核对主检出目录或链接检出的双向登记。仅当未见锁或未结束的 Git 操作、公共配置文件直接且唯一启用单树配置、有效来源一致时，它才复用 `privacy:install` 和 `privacy:status` 的已提交检查器，有锁、操作进行中或配置为共享、继承、来源不明确时只做状态核验。自动入口必须同时核对成功退出和 JSON 中的 `ready: true`，此时任务刚开始，收尾决定仍为 `retain`。错误、缺失或旧检出不支持该命令时停止外发。原生创建工作树可能复制配置，不能据此跳过首次使用检查。没有该入口的旧版由管理方单独核准处理，禁止借用另一棵树放行。

安装器在 Git 公共目录的 `farfold-public-hooks-v2` 下保存三个固定入口，在 `versions` 下按已提交的程序对象分别保存核验副本。每次按当前工作树 HEAD 选取程序并比对内容，不从其他树加载，也不覆盖旧版。三个 Git 入口都直接调用检查函数，只有成功退出且明确返回通过才继续。启用 `extensions.worktreeConfig` 时只设置当前工作树的 `core.hooksPath`。默认共享配置下会设置本仓库的共享钩子，先确认同库工作树都适用。共享设置需要变更时，先由仓库管理方完成影响评估并取得授权，另行运行 `corepack pnpm --silent privacy:install && corepack pnpm --silent privacy:status`，逐树复验。安装不改全局配置，不代开工作树配置扩展。Git 可能把既有配置复制给新树，安装器仅迁移能验证同库登记、路径、入口和程序内容的旧项目配置。找不到旧来源、配置文件是链接、存在多重配置或外部钩子时保留现场并停止。

安装前先审查检出的任务入口、检查程序和三个可执行的钩子模板。任务入口核对已提交程序的对象标识，要求检查明确返回成功。安装和交付时核 HEAD、暂存区和实际文件。修改检查程序时，先按旧版规则完整暂存和提交，仍由已安装的旧程序检查。新提交须重新安装并验证后才可推送或送审。每个待推送的分支或标签目标都须携带当前已核验的版本。分开处理不同版本。只有受信任的本机检出和 Git 配置适用此流程。

**任务必须按检查结果执行。** 人工、Agent 和自动 PR 流程都要检查退出状态。安装或核验失败、来源不明、入口不可执行、当前树或已安装程序缺失或不一致时，停止提交、推送和送审。先在本机恢复经核准的版本并复验。禁止忽略安装错误、跳过钩子或只跑远端范围检查。以下各步分别执行，带有示意变量的命令须先核实当前分支、目标和内容。

1. 按任务范围暂存，运行 `corepack pnpm --silent privacy:check && git commit`。Git 分别检查暂存对象和提交说明。
2. 用完整基线、当前 HEAD 和本机受限的拟公开标题及正文文件运行 `corepack pnpm --silent privacy:review "$base_sha" "$head_sha" "$draft_file"`。通过后才可执行 `corepack pnpm --silent privacy:status && git push origin "HEAD:refs/heads/$branch"`。推送钩子检查每个目标引用、首次外发的全部提交、改名前后内容、删除行和注释标签。恢复分支保留在本机。二进制、归档、链接和超过 4 MiB 的单文件先在受限端复核，只交付可核的公开替代件。
3. 将同一条 `privacy:review` 与创建、更新 PR 或启动自动审查的动作通过 `&&` 串接，失败时不得执行后续动作。核对拟公开评论、失败输出及制品。送批前的 `delivery-pr.mjs --owner-request` 另核本地钩子、当前标题、正文和候选范围。Actions 使用独立的 `range` 检查，不能阻止此前的公开推送。网页、直接 API、其他机器、未安装的检出及绕过钩子的操作均不受本机钩子自动保护。Git 自身可能在错误中打印目标地址，原始命令输出留在本机。
4. 旧材料整改只在受限端处理。独立保存原件、前后关系和索引，逐项核对可恢复。若删除差异仍会公开原文，停止公开交付。替换当前副本不会清除历史、缓存、旧克隆或制品。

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

用实际合并预览与其基线之间的差异确定交付范围。重命名同时考虑新旧路径；混合改动合并各路径的要求。先核对源码模块声明、平台编译条件与 [Actions 实际作业](../.github/workflows/delivery.yml)，有分歧时记录缺跑的检查和受影响场景，补齐相应证据后再送审。

| 改动                         | 工程检查                                                                                            | 正式应用与实际验证                                                        | 独立复核与时点                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 普通文档                     | `affected` 覆盖差异、适用格式、文档结构和工具测试；执行受影响的文档命令并核对输出                   | 无产品行为变化时无需重装                                                  | 送最终批准前复核指引、命令和原件                                     |
| 文档和任务读取工具           | 按工具变更执行 `affected`、正反例和实际任务读回；核对工作流的工具作业及所选平台作业                 | 如差异只影响研发工具，无需重装                                            | 送最终批准前独立复核解析、旧输入兼容性和原件                         |
| 开发中的小增量               | 当次执行受影响检查；已知失败组合、权限、数据及高风险接口提前专项验证                                | 同一稳定功能批可合并安排适用平台实测                                      | 提交和草稿 PR 可记录进度；功能批送最终批准前核对候选、独审与适用实测 |
| 稳定功能批                   | macOS 产品范围执行 `stable` 七项；适用 Windows 范围核对其完整工程结果                               | 对应平台的正式应用回执，按场景覆盖原要求；有真实 Agent 条件的另核实际结果 | 冻结候选后核对工程、独审和适用回执，齐备后送最终批准                 |
| 平台专属改动                 | 核对模块声明并运行对应平台作业；Windows 专属按 `affected-windows`                                   | 对应平台产品路径需要该平台实机证据；共用变更再核其余受影响平台            | 送最终批准前核对平台选择及证据来源                                   |
| 纯测试改动                   | 真正执行受影响的测试及工程检查；例如 `worktrees/tests.rs` 由 `cfg(test)` 声明，两平台跑相应工程检查 | 仅测试变化无需重装                                                        | 送最终批准前核对用例实际运行及原门槛                                 |
| 检查工具、研发要求或交付规则 | 跑针对性正反例，核对工作流和适用工程作业；规则变更还须读回生效规则                                  | 依与产品行为或安装输入的实际关系确定                                      | 送最终批准前独立核对有效要求与保护；规则变更另需既有授权             |

对已提交且干净的候选，可直接生成工程回执。`base_commit` 取本次实际基线的完整 SHA。输出使用工作区外或已忽略的路径，文件名须尚未占用。

```sh
node scripts/delivery-check.mjs affected /tmp/farfold-affected.json "$base_commit"
node scripts/delivery-check.mjs stable /tmp/farfold-stable.json
```

`affected` 校验差异及其路径规则选中的格式和任务文档，执行配套工具测试。根目录的 `AGENTS.md`、`PRODUCT.md`、`README.md` 和 `INTERNAL-USE.md` 属于文档结构覆盖，当前不在 `affected` 的格式路径里。改到这些文件时可用 `corepack pnpm exec prettier --check AGENTS.md PRODUCT.md README.md INTERNAL-USE.md` 核对格式。前端或原生代码有变化时运行相应套件。`stable` 运行 [AGENTS.md](../AGENTS.md) 约定的七项，适用于稳定功能批，记录提交、执行平台、每项退出状态与耗时。工作区有其他批次时直接运行本批受影响检查，通过 PR 的干净环境校验提交。等待适用平台、设备或外部条件时记录范围。

Windows x64 上使用 `node scripts/delivery-check.mjs affected-windows <未占用的回执路径> <基线完整SHA>`。工程检查先构建进程测试夹具，再运行精确选择的工作树用例。前置检查已有失败时，本次拒绝并记录失败与已跑的定向结果。清除前置失败后，仍须完整 Windows 套件通过才能交付。Windows 工程、安装程序生命周期与正式应用操作分别记录。

macOS 和 Windows 桌面应用直接链接 Rust 库。打包生成桌面程序与平台所需资源，应用专用 Rust 库只输出桌面链接所需的形式。

## 工作树桌面验证

在 macOS arm64 上可从待测 Git 工作树构建无包候选，从正常产品入口验证适用的自有离线场景。用真实窗口的辅助功能读回、截图、退出结果和现有应用日志形成证据。在证据里写原任务、场景、源码与二进制身份、实际应用与数据边界。隔离候选禁止外部 Agent 进程及网络。需要正式安装及真实第三方 Agent 的场景沿现有正式入口取回执。需要协议交互的受控测试使用适用的独立环境及夹具。 [运行及隔离说明](maintenance/worktree-desktop.md) · [P01 实例](evidence/2026-12-11-harness-engineering/README.md#p01-新对话草稿冷恢复)

## 正式应用回执

开始观察时，记录器将产品契约、所选要求的完成条件与适用性、共同规则、所有工作包的条件和关联场景文件的摘要纳入本案依赖。为覆盖跨包依赖与没有固定工作包的 NEW 条目，任一工作包条件变动都需复核。复用时在当前候选按原案例的编号顺序运行 `node scripts/record-installed-case.mjs basis P01 NEW-24`（编号仅作示例），独立重算 `acceptance-basis`，纳入 `currentDependencies`。此命令只读取依据。结束时先保留前后观察与界面读回，再按同一要求复核。依据改变或缺失时不签封，保留原观察并按新依据另开一次。单独更新要求表的进度不影响复核。旧版已签封回执沿原版本验证，尚未签封且缺少依据摘要的观察不能补造摘要。

只选已授权、归属明确的样本。先定义要观察的实际行为。Agent 用正常界面操作，在操作后读回结果。正式安装或 Agent 版本无法核对时先保留缺口。昼夜时间由工具记录 UTC，操作说明可用当地时间。

在 macOS 正式 Farfold 运行时，以下入口从实际安装读取版本、可执行文件摘要、签名身份、进程和平台。可选的 Codex 对话摘要须来自已核实的自有样本。它仅定位一条官方记录，并输出版本和证据摘要。

```sh
node scripts/record-delivery-build.mjs /tmp/farfold-build.json
node scripts/observe-installed-app.mjs [owned-Codex-thread-SHA256]
node scripts/record-installed-case.mjs begin output/private/owned-run /path/to/case.json
# 通过真实界面操作并读回。将观察时间和已核对的布尔值写入 ui.json。
node scripts/record-installed-case.mjs finish output/private/owned-run /path/to/ui.json
corepack pnpm acceptance:check output/private/owned-run/receipt.json
```

案例用 `agentId`、`caseId`、`binarySha256`、`productCommit`、`conditions` 和 `observations`。`conditions` 的元素形如 `{ "id": "P01", "excerpt": "不自动发送" }`，其正文从原条件读取。`observations` 是命名布尔值，例如 `{ "send-disabled": true }`。`threadSha256` 可选。未指定时，从实际 Agent 取 `observedAgentVersion` 并填入案例。`productCommit` 填安装候选的来源，无法核清时如实标记。计划复用时显式设 `reviewBy`。

产品变更在干净的候选提交上运行 macOS arm64 构建记录命令。构建记录核对应用实际启动的可执行文件、arm64 架构、显示版本、构建版本及随包发布清单。报告包含可执行文件和发布清单的摘要、显示版本、源码提交与源码树。按仓库安装约定替换唯一正式应用，再采集安装摘要。构建报告与安装回执的二进制摘要须一致，源码树须与 GitHub 候选一致。来源未核实的旧试点可以保留其原观察结论。

GitHub Actions 的 [macOS arm64 package verification](../.github/workflows/macos-package.yml) 可以按指定分支运行同一打包命令，检查精确检出的提交、应用标识和本地签名，只保留构建报告。它提供托管 macOS 的打包证据。正式安装、原数据保护与用户操作继续取实际设备回执。

`ui.json` 只包含 `startedAt`、`finishedAt` 和相同字段名的 `observations`，时间取实际读回窗口的 ISO UTC 毫秒值。原始观察私有保存，公开摘要只保留范围与结果。此工具记录 Agent 从界面读回的观察，并校验运行前后的输入身份；独审仍需查原始观察和因果边界。Codex 当前分项示例见[正式版试点](evidence/2026-11-24-development-delivery/README.md)。

### 何时补验

- 候选代码变更时按影响补检查和审查。基线变更时重新评估实际合并预览，确认工程结果、独立审查及实机证据是否仍适用。
- 工程因环境问题重试时重新核对本次运行。审查输入和结论仍适用时可复用原审查，在 PR 写明依据。更新 PR 正文中的验收摘要通常不改变工程输入。新提交后按 GitHub 显示核对旧批准是否失效。
- 二进制、适用实机条件或证据变化时重新评估对应场景。审查撤回、证据到期或出现新不确定性时补齐所需结果。
- 打开 PR 并冻结候选后，新执行的回执使用 `mode: "fresh"`，复用既有回执使用 `mode: "reuse"`。超过已声明的 `reviewBy` 时补验。新回执可以省略复用期限。
- 复用时从实际环境重新采集输入和适用依赖摘要，将其写进本次复验记录。字段为 `base`、`head`、`receiptSha256`、`capturedAt`、`currentInputs`、`currentDependencies`、`missingEvidence`、`concerns`。`currentDependencies` 逐项写 `dependencyId` 和当前 `fingerprint`。通过 `corepack pnpm acceptance:revalidate <receipt.json> <changes.json>` 单独查询时，将依赖列表传入 `changes` 字段。
- 本地交付资料校验重算每案复验结论。`revalidate` 要求补验。`reuse-candidate` 还须由本次独立复核绑定原回执和复验记录摘要。原失败、结果未知、证据不可复核或新的不确定性继续留证。

## PR 责任与接续

日常 GitHub 开发使用有 Write 权限的 `flynvn`。开始前在开发环境运行 `gh api user --jq .login`，并用 `git remote get-url --push origin`、`git config --get-all credential.https://github.com.helper` 核对实际 HTTPS 推送路由，或核对 SSH 身份。Git 提交作者只说明提交元数据。缺少开发凭据时集中交接所需登录或配置，保护账号凭据及原工作。仓库管理、规则变更和最终批准由 `KPGH-FJ` 完成，管理员操作沿明确授权执行。

先用 `gh pr list --head <branch> --state open` 查找本分支已有 PR，用 `gh pr view` 核对仓库、作者、目标分支和候选。继续使用同一任务和候选的现有 PR。已有 PR 由最终审批者创建时，保留原候选、分支和证据，由 `flynvn` 接续可独立批准的 PR，并互相记录出处。需要新 PR 时用 `gh pr create --draft`。按下列时点核对可执行的交付动作。

| 时点         | 责任与条件                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 提交或开草稿 | 开发者执行当前增量受影响检查，记录已跑结果、已知失败、证据和待补项。草稿可以保留待补验证。                                                 |
| 转 Ready     | 开发者整理一个可独立审查的候选和 PR 摘要，标明适用检查、实机安排与缺口。保留模板首行“请暂缓批准”。Ready 可能同时触发自动审查和所有者通知。 |
| 送最终批准   | 开发者完成[送批前检查](#送批前检查)，在 PR 正文更新首行，请 `KPGH-FJ` 最终核验并批准当前候选。                                             |
| 合入及读回   | 有合入权限者在 GitHub 读到当前批准和必需检查通过后按原生流程合入。交付负责人读回实际提交、远端 `main` 包含关系与该 SHA 的推送作业。        |

按 [PR 模板](../.github/pull_request_template.md)保留一份当前交付摘要，写明任务、实际变化、候选、工程和独立审查结果、适用实机及剩余项。摘要更新在 PR 正文完成，原件按原范围保留。仓库当前状态只在证据改变结论时更新。

## 独立复核和合入

**GitHub 自动强制。** 用 `gh api repos/KPGH-FJ/farfold/rules/branches/main` 读回[当前生效的主线规则](https://github.com/KPGH-FJ/farfold/rules?ref=main)。主线要求通过 PR、一份批准且含 [Code Owner](../.github/CODEOWNERS) `KPGH-FJ` 的批准，以及 GitHub Actions 发出的严格 `Farfold delivery check`。更新候选后核对旧批准的撤销与当前状态。工作流验证实际合并预览的两个父提交，汇总对应范围的工程结果。规则变更经用户授权，并在验证替代门槛后退役原限制。

**送最终审批前人工核验。** 令 `pr_number` 为当前 PR 编号。读回当前基线、候选和 GitHub 合并预览，并核对预览的两个父提交依次为基线和候选。

```sh
gh pr view "$pr_number" --json baseRefOid,headRefOid,potentialMergeCommit,reviewDecision
preview_commit=$(gh pr view "$pr_number" --json potentialMergeCommit --jq '.potentialMergeCommit.oid // empty')
test -n "$preview_commit" &&
  gh api "repos/KPGH-FJ/farfold/git/commits/$preview_commit" \
    --jq '{sha,tree:.tree.sha,parents:[.parents[].sha]}'
gh pr checks "$pr_number"
```

读实际运行的摘要和 `delivery-checks-<attempt>` 回执，确认摘要中的 `base`、`head`、`tested` 及回执中的 `base`、`head` 对应本次基线、候选与受测预览。Windows 改动另核对 Windows 工程作业、`delivery-windows-<attempt>` 回执及专项结果。回执有保留期限，供复核使用时保存原件所在位置。

### 送批前检查

转 Ready 前在 PR 正文首行保留“请暂缓批准”，使用自拟正文时也要写。GitHub 会按 CODEOWNERS 请求审查，开发者无法用本地脚本延后这一通知。[#184](https://github.com/KPGH-FJ/farfold/pull/184) 转 Ready 和请求所有者审查同在北京时间 12:02:29。[批准](https://github.com/KPGH-FJ/farfold/pull/184#pullrequestreview-6310486288)发生在 12:04:24，[自动代码和安全审查](https://github.com/KPGH-FJ/farfold/pull/184#issuecomment-7643987285)分别到 12:05:03 和 12:05:57 才完成。两项进度在机器人评论里，工程检查通过时可能仍在运行。

1. **先查原件。** 独立复核核对当前差异、适用要求和发现处理。适用实机由独立复核在受限环境核对原条件、操作结果、安装身份与构建来源。核对稳定七项等适用工程回执。自动审查已启动时，等本次代码和安全审查都结束，逐项核实并处理发现。输入和结论仍适用时说明复用依据。需补充时可用 `@codex review`。
2. **发起前即时读回。** 从本次独审和实际受测预览记录取三个完整 SHA，在已核实的仓库根目录执行下方命令。它只读核对当前 PR、预览双亲、交付作业及其工程回执、Codex 机器人对当前候选的两项状态，再复查审查与候选有无变化。它不会请求或代办批准。

   ```sh
   node scripts/delivery-pr.mjs --owner-request "$pr_number" "$base_commit" "$head_commit" "$preview_commit"
   ```

3. **核实后一次送批。** 命令返回 `manual-verification-required` 时，对照输出与上述原件。自动审查发现字段为 `null` 时仍须人工确认。公开摘要只列必要范围、结果和可查位置。已核齐后才将 PR 首行改为“请 KPGH-FJ 批准”并写明候选和送批时间，再向所有者汇总一次。任何输入变化，恢复暂缓提示并按影响补验。合入前读回批准的候选和时间。若批准早于自动审查结束，如实记录并让所有者在结果齐备后确认。

脚本报错、状态不明或仍有未处理发现时先保持暂缓，沿原件查明原因。若官方确认本次未启动自动审查或评论格式改变，人工核对当前预览、工程回执及实际启动的审查和处理结果，在 PR 写明依据。仅凭评论尚未出现不能判作未启动。主线自动强制范围见上文。

应用同一流程时，导航改动可在指引、真实命令与原件独审后送批。文档连同任务解析工具改动还须验证正反例、读取原条件与权限边界、核对当前工具作业。产品行为改动则把小增量的受影响检查纳入同一候选链，待批次依赖闭合后集中运行适用工程检查（稳定 macOS 功能批七项）及适用平台实机，再附同候选的独立复核送批。#167 和 #168 的公开材料给出了受控环境、工程检查与审批，两份正文均仍列正式安装和真实 Agent 待验。两项都随 `4022d7e91` 进入主线。公开材料不足以核实审批前是否另查了受限实机原件。产品改动的合入时点沿用当前要求，调整须由所有者明确裁决。 [#167](https://github.com/KPGH-FJ/farfold/pull/167) · [#168](https://github.com/KPGH-FJ/farfold/pull/168) · [实际合入](https://github.com/KPGH-FJ/farfold/commit/4022d7e9131f6e44a5e23c52ac7d41d05cfbea1e)

### 可选本地交付资料校验

在已核对的受保护主线快照运行本地校验可复查提交、当前预览、工程报告和私有回执。将 `trusted_main_checkout` 设为该快照所在目录，`delivery_record` 设为记录的绝对路径。此入口的 `local-evidence-verified` 仅说明本地资料校验通过。送批前检查和人工复核仍按上面的流程完成。

```sh
(cd "$trusted_main_checkout" && node scripts/delivery-pr.mjs "$pr_number" "$delivery_record")
```

以下纯文档记录使用测试 SHA 和虚构审查人，只用于验证字段。实际交付填写完整基线和候选 SHA，并如实记录独立审查。

```json
{
  "base": "1111111111111111111111111111111111111111",
  "head": "2222222222222222222222222222222222222222",
  "review": {
    "base": "1111111111111111111111111111111111111111",
    "head": "2222222222222222222222222222222222222222",
    "reviewer": "fixture-reviewer",
    "verdict": "approved",
    "summary": "测试夹具中的独立审查字段。"
  },
  "stable": {
    "required": false,
    "reason": "只修订 Markdown 导航，适用受影响检查。"
  },
  "installed": {
    "required": false,
    "reason": "只修订 Markdown 导航，无产品或安装输入变化。",
    "receipts": []
  }
}
```

`stable.required` 跟随 macOS 产品范围；适用时提供 `stable.report` 与 `stable.sha256`，回执须是候选 `head` 在 macOS arm64 上通过的七项结果。`installed.required` 跟随任一平台的产品范围；为各适用平台列出 `{ path, sha256, productCommit, binarySha256, requirementIds, mode, build }`，`build` 为构建记录的 `{ path, sha256 }`。安装回执须与候选 `head` 或 `tested` 预览的构建相符，构建的源码树须与受测合并预览相同，回执须覆盖所列原要求。`fresh` 回执要在本次 PR 创建后准备。`reuse` 另附 `revalidation: { path, sha256 }`，并在 `review.revalidations` 逐项绑定 `receiptSha256` 与 `revalidationSha256`，按上面的[补验规则](#何时补验)复核复用范围和期限。

### 合入及主线读回

GitHub 读回当前候选的批准和必需工程检查后，按已有权限使用原生合入。已启用且实测适用时可用 Auto-merge。令 `pr_number` 为本次 PR 编号。先从 GitHub 读回已合入提交，再核对当前远端包含关系和该提交的 `push` 运行。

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

比较结果 `identical` 或 `ahead` 且 `behind_by: 0` 表明远端 `main` 包含该提交。按实测范围逐个读回作业（`gh run view <run-id> --json headSha,event,status,conclusion,jobs,url`）；其他适用工作流也按同一提交核对。

- **通过。** 保存 `push` 运行链接及适用作业结果，更新当前状态，并按[单项回收](#单项回收)完成本机收尾或登记保留原因、接手人与复查时间。
- **失败。** 记录失败作业、输入和日志，调查并按影响补验或修复；重跑须分别记录尝试，保留原失败。
- **排队或运行中。** 按运行号继续核对，阶段结果保持待定。
- **取消。** 保留本次未完成结论。若后续主线运行覆盖相同范围，核对其实际基线、提交与作业后另报结果。
- **未触发或无法核实。** 查询成功但结果为空时，核对事件、工作流触发条件和 GitHub 状态；查询失败或记录不可读时保留错误。两种情况分别说明缺失原因和下一项检查。

PR 预览与主线 `push` 是两次运行。历史交付以当次回执和规则解释，保留原件和对应 Git 提交。 [过渡修复](https://github.com/KPGH-FJ/farfold/pull/39) · [历史规则切换](https://github.com/KPGH-FJ/farfold/pull/38) · [历史正式合入](https://github.com/KPGH-FJ/farfold/pull/40)

2026-11-24，仓库所有者在原研发交付会话中明确授权把该 GitHub 仓库设为公开，原会话保留执行及无登录访问核验。该授权范围为仓库可见性。

## 交付耗时和返工

保留开工、可验收、独审、合入时间，区分实际检查与外部等待。独审首次结果和返修轮数来自实际审查回执。记录需要用户补充、配合点击或排障的次数与时间。工程回执记录检查耗时与起止磁盘余量，Actions 回执记录检查运行时间。缺少 Token、付费、资源峰值或人工分钟的实测时记未知。多次同类任务完成后再比较交付质量和用时。
