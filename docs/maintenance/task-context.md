# 任务上下文与独立接手续验

从当前工作树运行 `corepack pnpm docs:task <原编号>`。NEW 编号按适用原工作包传参，例如 `corepack pnpm docs:task NEW-24 --package B,C,K`。同一次可查询多个原编号，相关共同条件只显示一遍。

| 要查的内容                             | 权威原件与读取入口                                                                                                                                                                                                                                                                      |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 适用产品规则、原题、专项和共同完成条件 | [产品契约](../../PRODUCT.md)及[原要求](../agent-access-requirements.md)。场景反向映射来自当前 Spec 中的原编号。                                                                                                                                                                         |
| 当前事实、参考进度、证据和适用权限     | 归并条目读取[状态页](../status.md)，未归并条目按参考进度显示。源码补验照原文列出，保留正式版待复验条件。NEW-24 另读状态页中的[能力范围](../status.md#能力与验证范围)和[Codex 当前依赖](../status.md#第-12-周期待配合)，权限适用范围见[工作约定](../../AGENTS.md#当前有效的授权与限制)。 |
| 工作顺序与任务内接续                   | [全局活动计划](../../plans/agent-access.md)安排优先级。任务级计划从带声明的 `plans/active/*.md` 读回当前执行位置和原件路径。                                                                                                                                                            |
| 源码、验证及交付                       | 有定向入口的任务显示源码职责及测试命令。其余可从对应场景、状态证据和[源码架构](../architecture.md#源码入口与职责)定位。由 [acceptance:index](../../scripts/acceptance-index.mjs) 查询现有证据索引，按[研发交付](../development-delivery.md)复核原件和验证层级。                         |

跨会话接续时先检查 `git status --short --branch` 和 `git rev-parse HEAD`。打开结果中的当前计划、行为场景及最新证据，再判断需要续做、重跑或等待的部分。阶段交接更新已有任务级计划中的当前执行位置，写明候选、已验证范围、阻断和下一步。挂起计划的链接和记录供重新核对实际依据。历史原件继续留在原处。

独立接手试验给新会话工作树、原编号、必要工作包和只读任务。每次读回目标、产品要求、当前事实和缺项、源码或调用点、验证方式及安全的下一步，由另一上下文按原件核对。按同一字段记录通过、未覆盖或失败。基线与升级可用同一组真实任务，保持模型、候选与工具权限一致。代表项分别为 P01 的任务级恢复、ARCH-06 的程序生命周期保护、NEW-24 的官方接口及授权调查。

## CodeGraph 本机核验

2026-12-11 实测现有 CodeGraph v1.6.7（上游标签提交 `1dd70eb2`）。本机 Codex 的工作区配置通过 `codegraph serve --mcp --no-telemetry` 接入。CLI 在日常检出报告索引已同步，含 2,643 个文件、46,096 个节点及 196,961 条边，包括 TypeScript、TSX 和 Rust。MCP 的 `codegraph_callers` 按文件限定 `useComposerDraft`，返回 16 个调用中首 5 个，包括 `EmptyState` 与 `ThreadView`。同一索引的 `codegraph_explore` 给出 `EmptyState → Composer` 的渲染关系及 `EmptyState → useComposerDraft` 的调用关系。对本次隔离工作树请求同一关系，工具准确报告无索引。该工作树的任务入口及源码读取使用 Git、`rg` 和现有脚本。

已索引的同源工作树可选用 CodeGraph 定位调用，再核对实际候选和测试结果。查询时传入明确的工作树路径。依据索引位置及是否同步判断可用范围。依赖关系输出用于导航，运行结果按实际验证回执判断。 [CodeGraph v1.6.7](https://github.com/colbymchenry/codegraph/tree/v1.6.7) · [MCP 查询实现](https://github.com/colbymchenry/codegraph/blob/v1.6.7/src/mcp/tools.ts#L3587) · [MCP 工作区与索引发现实现](https://github.com/colbymchenry/codegraph/blob/v1.6.7/src/mcp/engine.ts#L400)

OpenAI 的分层导航通过现有 AGENTS、任务查询和狭窄状态原文实现。Anthropic 的新会话按提交和进度恢复方式通过已有全局计划、任务级执行位置及验收原件实现。Farfold 继续由原始要求库、状态页与 Evidence 各自保存其事实。 [OpenAI Harness Engineering](https://openai.com/index/harness-engineering/) · [Anthropic 长程 Agent 实践](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) · [Anthropic 接续示例](https://github.com/anthropics/claude-quickstarts/blob/main/autonomous-coding/prompts/coding_prompt.md)
