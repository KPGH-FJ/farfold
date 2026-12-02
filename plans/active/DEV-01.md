# DEV-01 开发体系升级与文件预览试点

## 范围与基线

2026-12-02 用户授权按《Farfold 开发体系升级说明》最终执行版 1.0 推进 M1–M6。产品试点为 P15，现行行为见[文件预览规格](../../docs/specs/file-preview.md#ac-preview-01)。轻任务单独按已知缺陷和适用检查处理。

实际检出为 `codex/final-delivery-dedicated-publisher`，HEAD `d310ceb450a5c9be5caaa2975e0663848bde472a`。接手时 249 个已跟踪路径有未暂存修改，另有既有证据、输出和新增源码。未暂存内容包含 12 月 2 日工作约定、逐家验收更新及其检查，以及在途产品变更。以当前文件为接线基础，保留已有修改、未跟踪材料和唯一正式应用。附件提交仅用于定位。此任务沿用现有交付授权。

## M1 消费者与基线

| 当前入口                                                                                                                                                                      | 已核对的职责和迁移边界                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| [产品契约](../../PRODUCT.md)、[要求参考](../../docs/agent-access-requirements.md)、[冻结历史条件](../../docs/archive/2026-10-17-documentation-alignment/plan-conditions.json) | 契约及共同条件保留。P15 专项条件完整迁入规格，历史 ID、原文字节和当时证据保持可查询。P39 保留旧路径用于兼容验证。                             |
| [任务读取](../../scripts/read-agent-task.mjs)、[原要求解析](../../scripts/agent-task-reference.mjs)、[交付上下文](../../scripts/task-delivery-context.mjs)                    | 共用有效条件，通过执行任务 ID、旧 ID 或规格验收编号查询。当前事实仍来自状态，源码定位来自已登记任务。                                         |
| [文档检查](../../scripts/check-project-docs.mjs)                                                                                                                              | 冻结历史与当前路由分别核查。保留在途的首发名单、S1/S2 和状态互核。                                                                            |
| [安装观察](../../scripts/record-installed-case.mjs)、[原件校验](../../scripts/acceptance-receipts.mjs)、[覆盖索引](../../scripts/acceptance-index.mjs)                        | 复用 v1 回执和现有 source 依赖封存当前条件；历史证据继续按原收录范围解释。观察封装核对应用身份；桌面动作和读回单独取得。                      |
| [证据验证](../../scripts/delivery-evidence.mjs)、[影响分类](../../scripts/delivery-scope.mjs)、[工程入口](../../scripts/delivery-check.mjs)                                   | 新采和复用核对候选的实际条件；规格、计划、Skill、评测按路径作用归类。                                                                         |
| [私有审查协议](../../scripts/delivery-private-attestation.mjs)、[受保护终检](../../.github/workflows/delivery-final.yml)                                                      | 保护已有 v1/v2 签名解释和 `preservesRequirements`。首条迁移保留实际要求，可按现有语义审查。后续若要更改签名声明表达的要求，先走治理兼容部署。 |

改造前 `corepack pnpm docs:check` 通过，151 条原要求、16 个工作包、21×8 格，S1/S2 实证 55/71。用 `node scripts/read-agent-task.mjs P15` 和 `P39` 通过正常入口读取，标准输出 SHA-256 分别为 `659c8eb78f804c5316a78e620a0d4ad6c82818b399a0dd94f81c7fb10ebb2121`、`11af1ca75e4e7244f2e5f0f958d8f623aa4f570afb735cf1c024cead9bc7a07e`。P15 属 G，包含 F、K、C 依赖和共同条件。P15 的原始要求及适用范围保持；此前已授权的 S2 披露调整在产品契约 §10，本试点无需迁移或改写。完整 P15 尚待按所有适用条件复核。

## 工作切片与接续

| 阶段 | 范围与退出依据                                                                                                                    |
| ---- | --------------------------------------------------------------------------------------------------------------------------------- |
| M2   | AC-PREVIEW-01 从旧、新入口解析到同一条件及来源。检查遗漏、重复、未迁移旧 ID、新规格和旧回执解释，安装和交付验证使用相同来源。     |
| M3   | 安装前验证入口复用现有检查。三项方法分别界定适用条件，独立完成一项轻缺陷及快速检查。                                              |
| M4   | 通过正式应用的文件入口，用自有 Markdown 文件与无效 UTF-8 文件观察正常及异常路径。记录当前候选及诊断，独立验证，并将事实回写 P15。 |
| M5   | 从当前计划和证据交接，使用不同上下文接手；用历史问题及正确样本形成可重跑的比较。                                                  |
| M6   | 接入已实走的验证流程并验证跨事件恢复、重复及乱序事件、候选变化、归属不明和人工接续。接管后由 runner 记录运行状态。                |

## 阶段检查点

M2 已接通三条任务查询、安装记录、覆盖索引和本地交付核验。未迁移的 P39 直接输出与改造前 SHA-256 相同。M3 已按仓库实现方法复现并修复验收索引参数解析接受继承属性的问题，通过 `node scripts/verify-feature.mjs DEV-01 --test scripts/effective-requirements.test.mjs --test scripts/acceptance-index.test.mjs`。独立复核发现冲突入口、过期共同条件和按标准筛选三个接线问题，已有定向修正和结果。

M3 的确定步骤另以首轮读回回执、缺少回执和受控缺少 Corepack 三种输入复核，分别得到 `failed` 退出 1、`insufficient` 退出 3 和 `blocked` 退出 2。按接入调查方法核同一 Qoder 样本的目录归属时，确认 Qoder 1.1.104 原记录首个活动标记缺目录，SDK 1.0.61 从同一文件后续记录读回，指定原目录找到同 ID，错误目录未命中。现有产品回执仍有 72 条默认列表缺位置。范围限该版本和原样本的只读取证，未重发。 本机原接入回执为 `qoder-explicit-history-location-2026-12-02.json`，摘要见试点记录。

M4 使用正式候选 fd2bfd99 的任务自有样本并独立复核。确认轮及首次定位失配各有原件，产品行为的边界见[试点记录](../../docs/evidence/2026-12-02-development-system-preview/README.md)和[现行结论](../../docs/status.md#p15)。11 月 3 日的[历史观察](../../docs/evidence/2026-11-03-preview-and-windows/macos-preview-formal.json)继续按当时条件解释。

M5 接手者没有前轮聊天，沿全局入口接续 M4，独立读回试点前后两轮的结果且未重复实机操作。基线、候选方法对同一用例的评分和剩余限制在[评测入口](../../evals/development/README.md#首次比较记录)。

M6 接管此任务的工程验证运行。输入取当前条件、工程测试和确认轮回执；运行、等待、尝试身份和终结结果以 runner 产物为准。接续与人工方式见[本地跨进程验证](../../docs/development-delivery.md#本地跨进程验证)。

分支共享材料附有[本地跨进程恢复的观察摘要](../../docs/evidence/2026-12-02-development-system-preview/runner-summary.json)。
