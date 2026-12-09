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

普通文档改动按适用范围做文档检查和独立审查。账号、权限、用户数据及历史恢复等高风险变更按实际风险增加专项验证。修改工程检查、研发要求或主线保护时，独立核对其对原有效要求的影响。

Windows 工程检查先构建进程测试夹具，再运行精确选择的工作树用例。前置检查已有失败时，工作流保存具体失败和定向测试结果，本次直接拒绝。清除前置失败后，仍须完整 Windows 套件通过才能交付。

macOS 和 Windows 桌面应用直接链接 Rust 库。打包生成桌面程序与平台所需资源，应用专用 Rust 库只输出桌面链接所需的形式。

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

日常 GitHub 开发使用有 Write 权限的 `flynvn`。开始前在开发环境运行 `gh api user --jq .login`，并核对推送所用的 HTTPS 凭据或 SSH 身份。Git 提交作者只说明提交元数据。缺少开发凭据时集中交接所需登录或配置，保护账号凭据及原工作。仓库管理、规则变更和最终批准由 `KPGH-FJ` 完成，管理员操作沿明确授权执行。

先用 `gh pr list --head <branch> --state open` 查找本分支已有 PR，用 `gh pr view` 核对仓库、作者、目标分支和候选。继续使用同一任务和候选的现有 PR。已有 PR 由最终审批者创建时，保留原候选、分支和证据，由 `flynvn` 接续可独立批准的 PR，并互相记录出处。需要新 PR 时用 `gh pr create --draft`，资料齐备后用 `gh pr ready`。

按 [PR 模板](../.github/pull_request_template.md)保留一份当前交付摘要，写明任务、实际变化、候选、工程和独立审查结果、适用实机及剩余项。摘要更新在 PR 正文完成，原件按原范围保留。仓库当前状态只在证据改变结论时更新。

## 独立复核和合入

GitHub 原生审批流程以[当前生效的主线规则](https://github.com/KPGH-FJ/farfold/rules?ref=main)为准。启用前由用户授权变更规则，验证替代门槛后再退役原限制。日常主线要求通过 PR、`KPGH-FJ` 的 Code Owner 批准、GitHub Actions 发出的严格 `Farfold delivery check`。更新候选后核对 GitHub 的批准状态；开发账户需要遵守主线保护。工作流验证实际合并预览的两个父提交，汇总对应范围的工程结果。

送给最终审批前，核对同一 PR 当前基线、候选和实际测试预览。用 `gh pr checks <number>` 和工程运行查看实际执行的适用作业、结论及回执。Windows 改动另核对实际运行的 Windows 工程作业、回执和专项测试结果。

独立代码审查核对当前差异、适用要求、发现与处理。PR 转为 Ready 后，如果 Codex GitHub App 已为当前候选启动自动审查，等待该次审查完成，核对实际审查对象、结论及发现的处理，再送最终批准和合入。审查输入和结论仍适用时沿用该次结果。需要补充审查时可使用 `@codex review`。适用实机原件由独立复核在受限环境核对，公开摘要只给出必要范围、结果和可查位置。涉及规则与 CI 的变更还要核对保护是否有效。独立审查与实机证据齐全后，再由用户核对摘要并批准。

在另行核对过的受保护主线快照中可运行本地交付资料校验。快照指向 `trusted_main_checkout`，使用交付记录的绝对路径。

```sh
(cd "$trusted_main_checkout" && node scripts/delivery-pr.mjs "$pr_number" "$delivery_record")
```

本地交付记录顶层为 `base`、`head`、`review`、`stable`、`installed`。`review` 包含同样的 `base`、`head`、独立审查人、结论和摘要；接受既有回执时还须填 `review.revalidations`，逐项绑定 `receiptSha256` 与 `revalidationSha256`。适用的七项回执提供 `stable.report` 与 `stable.sha256`。安装回执项使用 `{ path, sha256, productCommit, binarySha256, requirementIds, mode, build }`，`build` 为构建记录的 `{ path, sha256 }`。复用额外提供 `revalidation: { path, sha256 }`。无适用证据时使用空列表。

独立复核通过受限入口读回原件、操作结果、安装和构建来源、原条件及复验记录。安装记录对应实际候选源码树与已核对的二进制。Windows 工程、安装程序生命周期和正式应用操作各按实际覆盖范围记录。代码审查与实机证据由批准者核对，GitHub 强制执行的是配置的审查批准与工程门槛。

GitHub 读回当前候选的批准和必需工程检查后，按已有权限使用原生合入。已启用且实测适用时可使用 Auto-merge。合入后读回 PR 的实际合入状态和提交号，核对远端 `main` 包含本次合入，再更新研发状态。历史交付以当次回执和规则解释，保留原件和对应 Git 提交。 [过渡修复](https://github.com/KPGH-FJ/farfold/pull/39) · [历史规则切换](https://github.com/KPGH-FJ/farfold/pull/38) · [历史正式合入](https://github.com/KPGH-FJ/farfold/pull/40)

2026-11-24，仓库所有者在原研发交付会话中明确授权把该 GitHub 仓库设为公开，原会话保留执行及无登录访问核验。该授权范围为仓库可见性。

## 交付耗时和返工

保留开工、可验收、独审、合入时间，区分实际检查与外部等待。独审首次结果和返修轮数来自实际审查回执。记录需要用户补充、配合点击或排障的次数与时间。工程回执记录检查耗时与起止磁盘余量，Actions 回执记录检查运行时间。缺少 Token、付费、资源峰值或人工分钟的实测时记未知。多次同类任务完成后再比较交付质量和用时。
