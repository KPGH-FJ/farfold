# Farfold 研发交付

## 接手任务

从[全局优先级](../plans/agent-access.md)进入具体任务，在[当前状态](status.md)确认已通过范围、已知问题和依赖。用任务编号、验收编号或原 ID 读取适用条件和证据链接。例如第 12 周期 Codex：

```sh
corepack pnpm docs:task P01 ARCH-08 NEW-24 --package B,C,K
corepack pnpm acceptance:index --agent codex-acp --requirement NEW-24
```

使用全局计划链接的任务计划接续复杂工作。普通小缺陷直接从适用条件和实际入口着手。阶段交接写明当前候选、覆盖过的场景、原件定位、未知和下一步。当前 Codex 路径的源码入口随任务输出。其他路径按[架构说明](architecture.md)定位。打开链接核对原件。索引中的历史记录和未收录状态分别以当时材料、当前状态及正式回执解释。接手前查看 `git status`、当前提交和正式版本，核对已有工作归属。只交付本批路径。

## 规格来源与候选

规格的公共规范、目标行为、异常与恢复共同适用于该规格内的场景。单个场景专有条件写入该场景。适用外部产品契约与决定由[规格目录](specs/index.md)登记。用 `docs:task` 读回来源摘要。安装记录、覆盖索引和固定候选的交付核验通过同一规则重算。状态、普通导航和执行历史放在行为正文之外。

准备实测时先固定适用要求和本批交付范围，核对工作区及交付候选两处来源摘要。另读安装身份与相关实现，检查对目标路径有意义的构建输入。可以沿用已装版本时保留该安装的明确身份。来源或相关实现发生变化后按影响复验。工件完成、局部观察和正式交付各有独立判据。

## 工程检查

小增量按实现影响执行对应检查。对已提交且干净的候选，可直接生成工程回执。输出使用工作区外或已忽略的路径，文件名须尚未占用。

```sh
node scripts/delivery-check.mjs affected /tmp/farfold-affected.json <base-SHA>
node scripts/delivery-check.mjs stable /tmp/farfold-stable.json
```

`affected` 校验差异、变更文件格式和任务文档，执行配套工具测试。前端或原生代码有变化时运行相应套件。`stable` 运行 [AGENTS.md](../AGENTS.md) 约定的七项，适用于稳定功能批，记录提交、执行平台、每项退出状态与耗时。工作区有其他批次时直接运行本批受影响检查，通过 PR 的干净环境校验提交。等待适用平台、设备或外部条件时记录范围。

交付按实际合并预览相对基线的路径判断适用范围。影响 macOS 产品的源码、打包输入和 `public/` 静态资源要求七项稳定检查及 macOS 安装回执。经模块声明确认的 Windows 专属实现要求匹配的 Windows 工程结果及 Windows 安装回执。纯测试修改保留适用工程检查和独立复核。例如 `worktrees/tests.rs` 由 `cfg(test)` 声明，两平台要跑相应工程检查，无需重装 macOS。共用和混合修改按各路径的实际影响合并要求。新旧文件名都参与重命名影响判断。

Windows 工程检查先构建进程测试夹具，再运行精确选择的工作树用例。前置检查已有失败时，工作流保存具体失败和定向测试结果，本次直接拒绝。清除前置失败后，仍须完整 Windows 套件通过才能交付。

### 本地跨进程验证

复杂任务按计划选择适用检查和已有安装回执。启动保存当前候选及等待条件。关掉启动终端后，可以从同一工作区的另一个进程执行检查。等待进程收到完成事件时恢复该尝试。

```sh
node scripts/development-run.mjs start DEV-01 --test scripts/effective-requirements.test.mjs
node scripts/development-run.mjs status <run-id>
node scripts/development-run.mjs watch <run-id>
node scripts/development-run.mjs check <run-id>
```

把启动输出中的 `runId` 用作后续参数。在两个终端分别执行 `watch` 与 `check`。可在启动时通过 `--receipt` 加入已有回执的路径。运行记录存于本机 `output/development-runs/<run-id>/`。完成事件绑定尝试、执行者、候选及实际结果。`watch` 等待至多 30 秒，原事件到达后也可用 `resume` 单次读回；重复恢复返回同一结果。结果未知时保留运行目录，先核对执行者和原始报告。候选变化时重新选择适用检查和回执。已有安装回执的适用条件和原件会被重核；安装来源与待发布候选的关联在现行交付流程核对。

候选摘要覆盖 Git 提交、工作区差异和所有可纳入 Git 的未跟踪输入，包括根目录配置与 `public/` 资源。默认排除 `output/`、AOCI 本机文件和 Git 忽略的缓存。回执及其原件由 `--receipt` 绑定。检查确实读取默认排除的仓库内文件时，用一个或多个 `--input <仓库相对路径>` 显式绑定。恢复时会重核这些输入，已结算的原记录继续归属其当时候选。

`cancel <run-id>` 记录本地取消。已开始的只读检查保留其运行记录，能确认结束后再结算取消。停用 runner 时可直接执行同样的 `node scripts/verify-feature.mjs DEV-01 --test scripts/effective-requirements.test.mjs`，按任务要求处理结果。该流程完成的是本地验证步骤，独立验证、实机补证和适用交付授权仍沿各自入口。

## 正式应用回执

只选已授权、归属明确的样本。先定义要观察的实际行为。Agent 用正常界面操作，在操作后读回结果。正式安装或 Agent 版本无法核对时先保留缺口。昼夜时间由工具记录 UTC，操作说明可用当地时间。

在 macOS 正式 Farfold 运行时，以下入口从实际安装读取版本、可执行文件摘要、签名身份、进程和平台。可选的 Codex 对话摘要须来自已核实的自有样本。它仅定位一条官方记录，并输出版本和证据摘要。

```sh
node scripts/record-delivery-build.mjs /tmp/farfold-build.json
node scripts/observe-installed-app.mjs [owned-Codex-thread-SHA256]
node scripts/record-installed-case.mjs begin output/owned-run /path/to/case.json
# 通过真实界面操作并读回。将观察时间和已核对的布尔值写入 ui.json。
node scripts/record-installed-case.mjs finish output/owned-run /path/to/ui.json
corepack pnpm acceptance:check output/owned-run/receipt.json
```

案例用 `agentId`、`caseId`、`binarySha256`、`productCommit`、`conditions` 和 `observations`。`conditions` 的元素形如 `{ "id": "P01", "excerpt": "不自动发送" }`，其正文从原条件读取。`observations` 是命名布尔值，例如 `{ "send-disabled": true }`。`threadSha256` 可选。未指定时，从实际 Agent 取 `observedAgentVersion` 并填入案例。`productCommit` 填安装候选的来源，无法核清时如实标记。计划复用时显式设 `reviewBy`。

已迁移条件可使用 `{ "id": "AC-PREVIEW-01", "excerpt": "读取或渲染失败清除旧成功状态并给退路" }`。原 ID 仍可用于选择匹配条件。记录器通过现有 v1 的 `source` 依赖封存当前来源摘要；观察间条件变动时保留原始读回，按新条件重新采集。当次交付核查从受审合并文件树重算当前条件，同时校验新采与复用的适用性。旧回执仍可按当时原条件审计。

产品变更在干净的候选提交上运行 macOS arm64 构建记录命令。它将实际打包的可执行文件摘要、源码提交与源码树写入构建报告；按仓库安装约定替换唯一正式应用，再采集安装摘要。构建报告与安装回执的二进制摘要须一致，源码树须与 GitHub 候选一致。来源未核实的旧试点可以保留其原观察结论。

`ui.json` 只包含 `startedAt`、`finishedAt` 和相同字段名的 `observations`，时间取实际读回窗口的 ISO UTC 毫秒值。原始观察私有保存，公开摘要只保留范围与结果。此工具记录 Agent 从界面读回的观察，并校验运行前后的输入身份；独审仍需查原始观察和因果边界。Codex 当前分项示例见[正式版试点](evidence/2026-11-24-development-delivery/README.md)。

### 何时补验

- PR 的基线或候选提交变化时，重新核对变更对原意见和检查的影响，独审结论明确绑定新基线与新候选。PR 检查使用实际合并预览。
- 打开 PR 并冻结候选后，新执行的回执使用 `mode: "fresh"`，复用既有回执使用 `mode: "reuse"`。超过已声明的 `reviewBy` 时补验。新回执可以省略复用期限。
- 复用时从实际环境重新采集输入和适用依赖摘要，将其写进本次复验记录。字段为 `base`、`head`、`receiptSha256`、`capturedAt`、`currentInputs`、`currentDependencies`、`missingEvidence`、`concerns`。`currentDependencies` 逐项写 `dependencyId` 和当前 `fingerprint`。通过 `corepack pnpm acceptance:revalidate <receipt.json> <changes.json>` 单独查询时，将依赖列表传入 `changes` 字段。
- 放行工具重算每案复验结论。`revalidate` 要求补验。`reuse-candidate` 还须由本次独立复核绑定原回执和复验记录摘要。原失败、结果未知、证据不可复核或新的不确定性继续留证。

## PR 接续

实现任务的执行者负责准备候选、找回 PR、进入审查、跟踪检查、处理发现、补齐证据和衔接受保护交付。提交前核工作区、当前主线和本批路径归属。只编入本任务改动。复杂任务计划保留 PR 链接、已核候选、阻断和下一动作，检查状态从 GitHub 读取。 [PR 正文模板](../.github/pull_request_template.md)

先按实际候选分支查同一仓库、同一目标分支的 PR。找到打开的 PR 就复用。发现已合入或已关闭的记录，先读结果，再判断是否需要新的候选。涉及同名分支时核对头仓库和完整提交。没有适用 PR 时，推送当前任务分支，再用准备好的正文创建草稿。下例中的 `$branch`、`$body`、`$pr` 和 `$title` 使用本批实际值。PR 正文用独立文件编辑。

```sh
gh pr list --repo KPGH-FJ/farfold --head "$branch" --base main --state all --json number,url,state,isDraft,headRefOid,headRepository,headRepositoryOwner
gh pr view "$pr" --repo KPGH-FJ/farfold --json url,state,isDraft,baseRefOid,headRefOid,potentialMergeCommit,mergeStateStatus,reviewDecision
gh pr create --repo KPGH-FJ/farfold --base main --head "$branch" --draft --title "$title" --body-file "$body"
gh pr ready "$pr" --repo KPGH-FJ/farfold
gh pr checks "$pr" --repo KPGH-FJ/farfold --watch --interval 20
```

准备好任务、适用要求、差异、验证及余项后，将同一草稿转为正式审查。用已确认的 PR 编号或 URL 更新正文。工程检查和独立代码审查的完成各自核对。现有 Codex GitHub App 审查需要补充时，可在对应候选请求 `@codex review`。审查发现修复后按影响更新候选、适用验证和审查；提交或状态未知时查原 PR、工作流或原请求，再决定恢复动作。

## 独立复核和合入

### 候选和证据

工程工作流核对合并预览的两个父提交，按实际范围产生 `Farfold delivery check`。记录当前 base、head、合并预览、工程运行编号与尝试，并从受保护主线读取终检程序。Codex App 代码审查须对应当前候选，完成时间晚于当前预览和工程运行启动。终检核对 App、机器人、最后编辑、审查完整性及实际发现。候选须包含当前基线，候选与合并预览的源码树须相同。私有实机或治理证据由独立执行者读取原件，核对要求、构建、安装、操作、回执和适用复验，记录实际执行编号、证据限制和结论。

从仓库根目录使用已核对的脚本核验现有 PR 及本地记录。受保护交付时选择当前主线版本和配套依赖。PR 创建、更新和进度读取走 GitHub CLI，发布与合入走受保护入口。

```sh
node scripts/delivery-pr.mjs <PR-number> /path/to/delivery-record.json
```

同一检出有其他开发改动时，从已核对的主线提交提取配套脚本，仍从仓库根目录执行。下面的 `$pr` 是 PR 编号，`$record` 是本地交付记录的绝对路径。

```sh
verified_main=$(gh api repos/KPGH-FJ/farfold/git/ref/heads/main --jq '.object.sha')
git fetch --no-write-fetch-head --no-tags origin "$verified_main"
trusted_scripts=$(mktemp -d)
git archive "$verified_main" scripts | tar -x -C "$trusted_scripts"
node "$trusted_scripts/scripts/delivery-pr.mjs" "$pr" "$record"
```

本地交付记录顶层为 `base`、`head`、`review`、`stable`、`installed`。`review` 包含同样的 `base`、`head`、独立审查人、结论和摘要；接受既有回执时还须填 `review.revalidations`，逐项绑定 `receiptSha256` 与 `revalidationSha256`。适用的七项回执提供 `stable.report` 与 `stable.sha256`。安装回执项使用 `{ path, sha256, productCommit, binarySha256, requirementIds, mode, build }`，`build` 为构建记录的 `{ path, sha256 }`。复用额外提供 `revalidation: { path, sha256 }`。无适用证据时使用空列表。适用平台的构建报告和安装回执须对应受审候选源码树及已验证二进制。Windows 工程测试、安装程序生命周期和正式应用实际操作分别留证。

### 私有证据签名

适用实机或治理复核时，受信保管方用隔离的 Ed25519 密钥签署最小公开摘要。GitHub Actions 持有 `FARFOLD_PRIVATE_EVIDENCE_PUBLIC_KEY` 公钥。签名涵盖真实执行编号、记录摘要、原件交接编号、PR、版本、工程运行及尝试、适用回执和规则影响。治理变更须给出保留原验收要求的实际依据。签发前读取原件并核对本地验证结果。签名协议由 `scripts/delivery-private-attestation.mjs` 定义。原件、会话正文、账号、机器路径和密钥留在受限环境。

仓库所有者创建一条占位评论，首行为 `<!-- farfold-private-delivery:v1 -->`。签发方取 GitHub 返回的评论数字 ID，写入 `claim.witnessId`，按 `privateAttestationBytes(claim, 2)` 签署。所有者编辑一次，保留首行，填入 V2 签名 JSON。终检读回两个 GitHub 接口的正文、作者和编辑记录。需要补交时撤回旧评论，创建新评论并重新签署新编号。共用桌面账号可以只读复核；独立密钥的持有和使用沿独立受保护签发环境。

### 一次性配置和治理过渡

从 [GitHub 主线规则](https://github.com/KPGH-FJ/farfold/rules?ref=main)及仓库 API 读回当前规则、检查名称、数字 App ID、严格更新设置和绕过主体。调试或变更规则时同时核对规则明细、作用分支及更新时间。

```sh
gh api repos/KPGH-FJ/farfold/rules/branches/main
gh api 'repos/KPGH-FJ/farfold/rulesets?includes_parents=true'
```

当前主线的云端终检从受保护 `main` 读核验代码，使用 [发布 Environment](https://github.com/KPGH-FJ/farfold/settings/environments)处理本机受保护入口签发的短期租约。App 私钥由本机受保护环境保管。发布令牌限本仓库的检查写入和内容读取，并经加密交给当前 PR、基线、候选、预览对应的发布运行。派发仅传 PR 编号和租约摘要；终检核对具体租约、派发来源与当前候选。收尾读回令牌撤销及本次环境秘密清理结果。合入凭据在受保护本机入口独立使用。普通工程和终检观察事件可显示 `protected-dispatch-required`，表示未执行发布任务。 [现行受保护工作流与部署说明](https://github.com/KPGH-FJ/farfold/blob/3b4cb5b4dfa98ba2443b4360206f6cbea9f1ad65/docs/development-delivery.md#独立复核和合入)

发布前确认当前 Mac 已安装的入口、身份、权限、配置和命令。用本机入口的 `--check` 核实际请求文件及其 SHA-256。仓库里的 `.command.in` 用于部署。真实派发保留 Terminal 的交互及 sudo 边界，准备者交付可审阅的精确请求、入口、目标和只读预检结果，受保护执行者按既有授权操作。每次只处理一个租约。配置、签名、权限或来源缺失时保留阻断。 [本机入口模板](https://github.com/KPGH-FJ/farfold/blob/3b4cb5b4dfa98ba2443b4360206f6cbea9f1ad65/scripts/delivery-transition/verify-cloud-publisher.command.in)

当前阶段的必需项由实读 ruleset 确认。仍要求 `Farfold transition review` 时，`Farfold final delivery` 可以验证普通候选的终检结论，合入仍按现行规则判断。PR #22 是固定目标的安装证明，PR #33 是缺证据拒绝证明。启用正式 final 前须核实普通候选的专用 App 正向发布，以及适用的失效、撤回和拒绝路径。撤回须从相同候选已有成功检查开始，读回候选和预览上已更新的失败，以及合入尚未发送或原请求已明确拒绝。候选、审查、规则或证据变化后，重新确认当前输入。旧绿勾或时间到期仍需主动查验。

按实际授权先加入专用 App 的严格 final，读回生效规则，再移除被替代的 transition 条件。保留 PR、严格工程检查、专用 App 身份限制、更新控制及独立控制分支规则。主线未部署的核验代码和发布方案按候选处理。另一种由云端持令牌并发起合入的方案保留在本机 `d310ceb450a5c9be5caaa2975e0663848bde472a` 的交付说明和代码，接续该方案前重新核对部署与授权。

### 等待、恢复和读回

正常发布后，核对明确的运行和尝试、同一 PR 的 base/head/合并预览，以及候选和预览两处专用 App 的检查 ID、发布者、目标与结果。规则读回确认后，已获准的合入从已部署受保护入口送出，记录确切请求。发送前保留候选、两处检查与发送意图；收到受理编号立即原样保存。恢复沿编号读原请求。缺编号或原请求结果未知时停止重复发送，保留观察并核查 GitHub 的 PR、合并记录和主线。 [主线持久合入程序](https://github.com/KPGH-FJ/farfold/blob/3b4cb5b4dfa98ba2443b4360206f6cbea9f1ad65/scripts/delivery-transition/durable-merge.mjs)

终点以 GitHub 读回实际 `merged`、合并提交、候选与基线的父提交、已验证的源码树及主线引用为准。PR 就绪、工程检查、专用 App 终检、规则生效、合入与正式应用发布分别留证。规则权限或既有授权缺一项时，交回精确目标、已备证据和下一次可执行动作。

2026-11-24，仓库所有者在原研发交付会话中明确授权把该 GitHub 仓库设为公开，原会话保留执行及无登录访问核验。该授权范围为仓库可见性。

## 交付耗时和返工

保留开工、可验收、独审、合入时间，区分实际检查与外部等待。独审首次结果和返修轮数来自实际审查回执。记录需要用户补充、配合点击或排障的次数与时间。工程回执记录检查耗时与起止磁盘余量，Actions 回执记录检查运行时间。缺少 Token、付费、资源峰值或人工分钟的实测时记未知。多次同类任务完成后再比较交付质量和用时。
