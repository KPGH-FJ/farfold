# DEV-02 第 12 周期接入、续接和请求保护

从[全局优先级](../agent-access.md)接续正式逐家核验发现的共用问题。适用范围和八项见 [PRODUCT](../../PRODUCT.md#3-当前接入完成标准)。Gemini CLI 和 Antigravity 保持暂缓，Windows 待 macOS 能力收口。按既有授权和实际失败范围推进。

| 执行切片               | 现行验收场景                                                                   |
| ---------------------- | ------------------------------------------------------------------------------ |
| 准备、账号与服务       | [AC-PREP-01 至 04](../../docs/specs/agent-preparation.md#验收场景)             |
| 原对话历史、模型与权限 | [AC-CONTINUITY-01 至 03](../../docs/specs/conversation-continuity.md#验收场景) |
| 请求、队列、停止和恢复 | [AC-REQUEST-01 至 05](../../docs/specs/request-control.md#验收场景)            |

用 `corepack pnpm docs:task DEV-02`、`corepack pnpm docs:task P33` 和 `corepack pnpm docs:task AC-CONTINUITY-01` 继续。当前 Qoder 默认历史检查点已完成独立只读核对。能定位已加入的原对话和原内容，当前验收仍须覆盖实际场景，原工具的同现场实时终态证据尚缺。先查原回执，结果未知的原样本保持停发。 [独立接手](../../docs/evidence/2026-12-03-dev-02-handoff.md) · [逐家事实](../../docs/status.md#arch-08)

未知接口沿[调查接入](../../.agents/skills/investigate-integration/SKILL.md)核只读支持，有明确条件的缺陷沿[实现功能](../../.agents/skills/implement-feature/SKILL.md)和[验证功能](../../.agents/skills/verify-feature/SKILL.md)处理。各切片退出时记录现行场景、候选、接法、实际检查和阻断。未迁移原条件仍从[要求参考](../../docs/agent-access-requirements.md)查询。
