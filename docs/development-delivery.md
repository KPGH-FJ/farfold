# Farfold 研发交付

## 接手任务

从[唯一活动计划](../plans/agent-access.md)选定本批结果，在[当前状态](status.md)确认已通过范围、已知问题和依赖。用原 ID 读取具体条件和证据链接。例如第 12 周期 Codex：

```sh
corepack pnpm docs:task P01 ARCH-08 NEW-24 --package B,C,K
corepack pnpm acceptance:index --agent codex-acp --requirement NEW-24
```

当前 Codex 路径的源码入口随任务输出。其他路径按[架构说明](architecture.md)定位。打开链接核对原件。索引中的历史记录和未收录状态分别以当时材料、当前状态及正式回执解释。接手前查看 `git status`、当前提交和正式版本，核对已有工作归属。只交付本批路径。

## 工程检查

小增量按实现影响执行对应检查。对已提交且干净的候选，可直接生成工程回执。输出使用工作区外或已忽略的路径，文件名须尚未占用。

```sh
node scripts/delivery-check.mjs affected /tmp/farfold-affected.json <base-SHA>
node scripts/delivery-check.mjs stable /tmp/farfold-stable.json
```

`affected` 校验差异、变更文件格式和任务文档，执行配套工具测试。前端或原生代码有变化时运行相应套件。`stable` 运行 [AGENTS.md](../AGENTS.md) 约定的七项，适用于稳定功能批，记录提交、执行平台、每项退出状态与耗时。工作区有其他批次时直接运行本批受影响检查，通过 PR 的干净环境校验提交。等待适用平台、设备或外部条件时记录范围。

交付按实际合并预览相对基线的路径判断适用范围。影响 macOS 产品的源码、打包输入和 `public/` 静态资源要求七项稳定检查及 macOS 安装回执。经模块声明确认的 Windows 专属实现要求匹配的 Windows 工程结果及 Windows 安装回执。纯测试修改保留适用工程检查和独立复核。例如 `worktrees/tests.rs` 由 `cfg(test)` 声明，两平台要跑相应工程检查，无需重装 macOS。共用和混合修改按各路径的实际影响合并要求。新旧文件名都参与重命名影响判断。

Windows 工程检查先构建进程测试夹具，再运行精确选择的工作树用例。前置检查已有失败时，工作流保存具体失败和定向测试结果，本次直接拒绝。清除前置失败后，仍须完整 Windows 套件通过才能交付。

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

产品变更在干净的候选提交上运行 macOS arm64 构建记录命令。它将实际打包的可执行文件摘要、源码提交与源码树写入构建报告；按仓库安装约定替换唯一正式应用，再采集安装摘要。构建报告与安装回执的二进制摘要须一致，源码树须与 GitHub 候选一致。来源未核实的旧试点可以保留其原观察结论。

`ui.json` 只包含 `startedAt`、`finishedAt` 和相同字段名的 `observations`，时间取实际读回窗口的 ISO UTC 毫秒值。原始观察私有保存，公开摘要只保留范围与结果。此工具记录 Agent 从界面读回的观察，并校验运行前后的输入身份；独审仍需查原始观察和因果边界。Codex 当前分项示例见[正式版试点](evidence/2026-11-24-development-delivery/README.md)。

### 何时补验

- PR 的基线或候选提交变化时，重新核对变更对原意见和检查的影响，独审结论明确绑定新基线与新候选。PR 检查使用实际合并预览。
- 打开 PR 并冻结候选后，新执行的回执使用 `mode: "fresh"`，复用既有回执使用 `mode: "reuse"`。超过已声明的 `reviewBy` 时补验。新回执可以省略复用期限。
- 复用时从实际环境重新采集输入和适用依赖摘要，将其写进本次复验记录。字段为 `base`、`head`、`receiptSha256`、`capturedAt`、`currentInputs`、`currentDependencies`、`missingEvidence`、`concerns`。`currentDependencies` 逐项写 `dependencyId` 和当前 `fingerprint`。通过 `corepack pnpm acceptance:revalidate <receipt.json> <changes.json>` 单独查询时，将依赖列表传入 `changes` 字段。
- 放行工具重算每案复验结论。`revalidate` 要求补验。`reuse-candidate` 还须由本次独立复核绑定原回执和复验记录摘要。原失败、结果未知、证据不可复核或新的不确定性继续留证。

## PR 责任与接续

从[全局优先级](../plans/agent-access.md)和本批要求取得候选范围。执行者先用 `gh pr list --head <branch> --state open` 查找本分支 PR，并用 `gh pr view` 确认仓库、目标分支和候选。已有同一 PR 时继续使用。需要新 PR 时以 `gh pr create --draft` 建立，按 [PR 模板](../.github/pull_request_template.md)给出要求、适用范围、证据和未决项。资料齐备后用 `gh pr ready` 进入正式审查，并用 `gh pr checks <number>` 及实际工作流运行读取结果。

`delivery-pr.mjs` 只校验已有 PR 的交付资料。候选或主线变化时重核工程报告、审查和适用证据。受保护发布检查、授权确认、发送合入及结果读回各自沿当前部署入口执行。

## 独立复核和合入

准备独审请求前，从已核对的受保护 `main` 取得公开只读预检入口。已登记的 Mac 使用同提交的启动器与文件沙箱。沙箱使用独立临时目录及清洁环境，拒绝读取 `/Users`、`/Volumes`、`/Network`、`/private/var/folders`、`/private/var/tmp` 和 `/private/var/root` 下的文件。它也拒绝读取 `/private/tmp` 中本次临时目录以外的文件内容，以及 `/usr/local` 中已登记 Node 可执行文件以外的文件内容。文件写入限本次临时目录和 `/dev/null`。候选只以 Git 对象、补丁和 JSON 进入沙箱，候选代码及测试由独立工程工作流执行。沙箱或其可信输入缺失时，预检停止。

先读回 GitHub 生效的主线保护及 `main` 完整提交号。将该提交设为 `verified_main`，将已核对的本地 Git 对象存储设为 `trusted_main_checkout`，将 PR 号设为 `pr_number`。从当前交互 Shell 直接运行下列命令，先清理环境再启动 Bash。启动前置步骤只从该已核对的提交读取本地启动器和沙箱内容。启动器在沙箱内获取对象、提取同一 `main` 的预检脚本并运行。脚本再次核对实时主线。

```sh
/usr/bin/env -i PATH=/usr/bin:/bin /bin/bash --noprofile --norc -euo pipefail -s -- \
  "$verified_main" "$trusted_main_checkout" "$pr_number" <<'FARFOLD_PREFLIGHT'
verified_main=$1
trusted_main_checkout=$2
pr_number=$3
[[ $verified_main =~ ^[a-f0-9]{40}$ && $trusted_main_checkout == /* && $pr_number =~ ^[1-9][0-9]*$ ]]
umask 077
launcher_dir=$(/usr/bin/mktemp -d /private/tmp/farfold-preflight-launcher.XXXXXXXX)
trap '/bin/rm -rf -- "$launcher_dir"' EXIT
for name in delivery-review-preflight-macos.sh delivery-review-preflight-macos.sb; do
  GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL= \
    /usr/bin/git -C "$trusted_main_checkout" --no-replace-objects \
    cat-file blob "${verified_main}:scripts/$name" > "$launcher_dir/$name"
done
/usr/bin/env -i PATH=/usr/bin:/bin /bin/bash --noprofile --norc \
  "$launcher_dir/delivery-review-preflight-macos.sh" "$verified_main" "$pr_number"
FARFOLD_PREFLIGHT
```

首次引入预检脚本时，受保护 `main` 可能尚无该文件。此时使用已经独立复核并批准的固定受保护入口，锁定该 PR 的基线、候选、合并预览、工程回执和完整补丁。该入口在独立 Git 索引中重建并核对源码树，管理员封存原始补丁，受信复核进程与 GitHub 返回的实际完整补丁逐字节比对。该次验收覆盖首次引入路径。直接从受保护主线提取预检脚本的实测，要等脚本进入该主线后才能执行。缺少可用的受保护入口时暂停送审，等待受信入口部署。

预检以匿名 HTTPS GET 读取 `KPGH-FJ/farfold`，在不继承认证或代理环境的子进程中执行。主线、候选、合并预览及共同源码树须匹配。容量适用时，以本地精确基线重建 GitHub 补丁的完整源码树，核对实际变更路径与比较清单，同时计量远端补丁、补齐后的实际补丁和比较 JSON。若 GitHub 只返回二进制变更标记，先核对标记与对象身份，再补齐载荷用于重建和计量。现有普通受信入口收到的仍是远端补丁，此类变更须走能够交付完整材料的入口，即使补齐后低于容量上限。缺少本地对象时取得脚本指定的提交。`bytesLowerBound` 标记截断响应的字节下界。退出 3 时按依赖拆分或使用已获准的完整复核方式。退出 1 时处理读取额度、取证或候选问题。受信入口继续独立核对最终输入及判定。

治理复核判断本候选差异是否保留适用的现行要求，并给出具体证据和未观察项。可信签发使用这次复核的真实执行记录。引入或替换主线保护时，另外保留受保护发布、同一候选撤回、规则生效及实际合入的部署证据。发布使用可信签发结果，部署观察用于规则变更的判断。若独审发现部署风险，记录受影响的规则与可重判条件，保持原判定直到独立复核重新判断。相同候选及材料没有变化时，接续原记录处理缺项。

在 PR 中给出任务 ID、改动作用、原要求和证据摘要的定位、工程检查及余项。代码审查在独立上下文中核对当前差异、原要求和测试。可提交 `@codex review` 请求现有 Codex GitHub App 复审。在受限环境处理实机原件和规则变更的独立任务，记录实际执行编号、基线与候选完整 SHA、所读材料、发现及修正后结论。

2026-12-05 实读 `main` 要求经 PR 更新，并严格要求 `Farfold delivery check`（GitHub Actions App `15368`）和 `Farfold final delivery`（专用 App `5913751`）。专用 App 的例外仅适用于经 PR 更新 `main` 的独立更新规则。工程工作流验证合并预览的两个父提交，按范围产生 `Farfold delivery check`。最终核验工作流从受保护的 `main` 读取核验代码，在工程工作流之后评估同一基线、候选、合并预览和工程报告。它把同一次判断发布到合并预览和候选提交，候选提交的检查最后通过，供 GitHub 合入规则识别。当前生效的必需检查以 [GitHub 主线规则](https://github.com/KPGH-FJ/farfold/rules?ref=main) 为准。

当前个人仓库的规则只能按检查名称和 GitHub App 身份识别发布者。同一仓库的工作流共用 GitHub Actions App 身份。专用检查由受保护 `main` 上的发布任务使用 `farfold-final-publisher` 环境发布。本机受保护入口保管 App 私钥，向 GitHub 核对令牌只限 Farfold、可写检查且只能读内容，再把同一份令牌与 PR、基线、候选和合并预览加密交给发布环境。派发只传 PR 编号与租约摘要。发布任务核对收到的原始租约、摘要、当前候选和 GitHub 派发来源。核验结束后，本机确认令牌已撤销并清理本次环境秘密。合入凭据由本机独立使用。观察事件显示 `protected-dispatch-required` 时，发布任务仍待受保护入口发起。 [主线终检工作流](https://github.com/KPGH-FJ/farfold/blob/93bb5b8fd162e88d5a96aaf8c7f110151a6f2f3e/.github/workflows/delivery-final.yml) · [主线发布入口模板](https://github.com/KPGH-FJ/farfold/blob/93bb5b8fd162e88d5a96aaf8c7f110151a6f2f3e/scripts/delivery-transition/verify-cloud-publisher.command.in)

2026-12-05 的历史部署记录中，#39 的日志读取修复先进入主线，#38 随后完成同一候选和预览的双处撤回。GitHub 启用严格 final 后退役 `Farfold transition review`，专用 App 随后按正式门槛完成 #38 的普通合入。文档 PR #40 也沿正式门槛合入。更早的 #22 是固定目标的过渡安装，#33 记录缺证据时的拒绝。 [#39 修复](https://github.com/KPGH-FJ/farfold/pull/39) · [#38 撤回](https://github.com/KPGH-FJ/farfold/actions/runs/47476142459/attempts/1) · [#38 合入](https://github.com/KPGH-FJ/farfold/pull/38) · [#40 合入](https://github.com/KPGH-FJ/farfold/pull/40) · [#22 安装](https://github.com/KPGH-FJ/farfold/pull/22) · [#33 拒绝](https://github.com/KPGH-FJ/farfold/pull/33)

本机的受保护合入发送与恢复共用 `scripts/delivery-transition/durable-merge.mjs`，由受保护入口提供精确候选和当前规则复核。正式发送前把目标、两处检查和发送意图写入本机持久记录；GitHub 明确受理本次请求后立即保存对应编号。重启只沿原编号查询。缺少受理编号或收到已有请求的冲突响应时，保留结果未知和实际观察，停止重新发送。[主线持久合入程序](https://github.com/KPGH-FJ/farfold/blob/93bb5b8fd162e88d5a96aaf8c7f110151a6f2f3e/scripts/delivery-transition/durable-merge.mjs)

`Farfold final delivery` 从 GitHub API 核验 Codex App 发布的独立代码审查。原始 App、机器人和最近编辑者身份均要匹配。审查须完成、无报告发现、对应当前候选，并在当前合并预览和工程运行启动后完成。候选须包含当前基线，候选与合并预览的源码树须相同。App 评论格式变化、空结果和旧结果都会拒绝放行。App 审查原始文件的范围是 GitHub 可访问的材料，私有实机原件由独立任务在受限环境复核。

在另行检出并核对过的受保护主线快照中执行交付资料校验。`trusted_main_checkout` 指向该快照，脚本和所加载的仓库依赖来自同一已核对提交。使用交付记录的绝对路径传入数据。交付记录里直接列出的文件路径可用绝对路径，相对路径从快照根目录解析。安装回执内部引用的清单和原件须在受限快照内按原相对路径可读。

```sh
(cd "$trusted_main_checkout" && node scripts/delivery-pr.mjs "$pr_number" "$delivery_record")
```

本地交付记录顶层为 `base`、`head`、`review`、`stable`、`installed`。`review` 包含同样的 `base`、`head`、独立审查人、结论和摘要；接受既有回执时还须填 `review.revalidations`，逐项绑定 `receiptSha256` 与 `revalidationSha256`。适用的七项回执提供 `stable.report` 与 `stable.sha256`。安装回执项使用 `{ path, sha256, productCommit, binarySha256, requirementIds, mode, build }`，`build` 为构建记录的 `{ path, sha256 }`。复用额外提供 `revalidation: { path, sha256 }`。无适用证据时使用空列表。

独立复核任务通过受限交接取得原件，读回行为结果，核对安装与构建来源、原条件、证据完整性及复验报告。适用平台的构建报告和安装回执须对应同一候选源码树及已验证二进制。Windows 工程测试和安装程序生命周期检查分别记录其实际范围，Windows 正式应用操作须有相应原始观察。

适用实机或治理复核时，受信保管方用隔离的 Ed25519 密钥签署独立执行的最小公开摘要，GitHub Actions 只持有 `FARFOLD_PRIVATE_EVIDENCE_PUBLIC_KEY` 公钥。签名涵盖实际审查执行编号、记录摘要、原件交接编号、PR 和版本、工程运行及尝试编号、适用回执和规则影响。署名前查阅原件并核对 `delivery-pr.mjs` 的结果。治理变更须附上规则怎样保留原验收要求的具体依据。签名格式以 `scripts/delivery-private-attestation.mjs` 为准。原件、会话正文、账号信息、机器路径和密钥留在受限环境。每个 PR 保留一条当前摘要。先由仓库所有者创建占位评论，复核方把该评论编号写进 V2 签名，再由所有者编辑一次填入摘要。评论首行用 `<!-- farfold-private-delivery:v1 -->`，其后是 V2 已签名的 JSON。补交须撤回旧摘要，取得绑定新评论编号的签名。当前公钥应由能独立运行复核且能保管私钥的执行环境提供；缺少受信记录时，适用的最终核验会拒绝。

从本机受保护入口为当前 PR 启动一次短期发布并核对对应运行。该环境同一时刻只处理一份租约。工程、App 审查或保管方摘要发生变化时，需要按当前材料重新核验。发布任务只有在短期凭据与该次主线派发、当前 PR、基线、候选和合并预览一致时，才可更新检查。凭据缺失、过期或无法绑定当前候选时，需要重新发放凭据，此时云端任务不能确认旧状态已经撤回。基线推进后更新候选，重新取得对应工程结果和审查。证据到期时补验，再提交对应摘要。GitHub 会缓存上一轮状态，时钟跨过期限本身不会启动工作流。合入前重新运行，按同一候选、合并预览、工程尝试、审查和证据核对两处专用 App 检查，再由受保护入口在取得独立合入授权后提交匹配候选的合入请求并核对主线。确认撤回时，从同一候选和合并预览已有的成功检查出发，读回这两处专用 App 检查均失败，并核对合入请求尚未发送或 GitHub 已拒绝原请求。合入请求在途或结果未知时保留原编号和待确认状态。

2026-11-24，仓库所有者在原研发交付会话中明确授权把该 GitHub 仓库设为公开，原会话保留执行及无登录访问核验。该授权范围为仓库可见性。

## 交付耗时和返工

保留开工、可验收、独审、合入时间，区分实际检查与外部等待。独审首次结果和返修轮数来自实际审查回执。记录需要用户补充、配合点击或排障的次数与时间。工程回执记录检查耗时与起止磁盘余量，Actions 回执记录检查运行时间。缺少 Token、付费、资源峰值或人工分钟的实测时记未知。多次同类任务完成后再比较交付质量和用时。
