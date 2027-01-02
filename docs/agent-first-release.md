# 首批 Agent 目录范围

## 当前保留的 21 项

下表 21 个目录身份与当前[源码允许名单](../src-tauri/src/acp_client/first_release.rs)逐项一致。其中只有[首发名单](../PRODUCT.md#g1-首发名单)指定的 7 家计入 G1。目录登记本身不证明可用。每条拟正式可用的接入路径按实际工作环境、所选配置和基础操作单独验。

正式可用、已承诺官方条件能力及差异化验收见[现行产品契约](../PRODUCT.md#3-当前接入完成标准)和[现行验收结果](status.md#现行产品验收)。S1–S8 及 168 格原状保留在[逐家历史参考表](evidence/2026-11-15-cycle12-continuation/acceptance-roster.json)。

| Agent / 目录 ID                       |
| ------------------------------------- |
| Amp / `amp-acp`                       |
| Antigravity / `antigravity-acp`       |
| Autohand / `autohand`                 |
| Claude / `claude-acp`                 |
| Cline / `cline`                       |
| CodeBuddy / `codebuddy-code`          |
| Codex / `codex-acp`                   |
| Cursor / `cursor`                     |
| Devin / `devin`                       |
| Dirac / `dirac`                       |
| fast-agent / `fast-agent`             |
| Gemini / `gemini`                     |
| GitHub Copilot / `github-copilot-cli` |
| Goose / `goose`                       |
| Grok Build / `grok-build`             |
| Kilo / `kilo`                         |
| MiniMax / `minimax-code`              |
| Mistral Vibe / `mistral-vibe`         |
| OpenCode / `opencode`                 |
| Pi / `pi-acp`                         |
| Qoder / `qoder`                       |

## 内测时如何选择

2027-01-01 调整首发标准。原 G1 要求目录内 21 家全部通过，现按指定 7 家逐家验收。其余 14 家保留原记录和适用限制，单家缺证不独立阻断 G1，也不能顶替名单中的任何一家。旧版统计保留原范围。复用时按平台、精确 ID 和证据适用性重核，不能直接换分母。

[邀请内测](../PRODUCT.md#当前内测交付条件)按平台、接法、程序版本、账号或服务、实际模型、适用任务和已知限制选择组合。每个拟发平台都要指定的 7 个 ID 各有至少一条可手选的正式可用路径。同一 Harness 换两个模型仍只算一种。可选、暂停、后置或推荐标签不能补齐缺口。手选与可自动使用的组合分开声明。实际名单与缺口查[当前状态](status.md#当前结论)，执行范围查[唯一活动计划](../plans/agent-access.md)。

| 判断     | 依据                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------ |
| 目录登记 | [目录查询](../src-tauri/src/agent_catalog.rs)按精确 ID 过滤。安装、握手或一次回复只证明对应步骤。                        |
| 正式可用 | 每条路径达到[正式接入要求](../PRODUCT.md#正式可用的接入路径)，已承诺的官方能力另核[真实结果](status.md#已承诺官方能力)。 |
| 内测推荐 | 进入本次拟开放范围，适用候选上能从独立准备走到真实成果并再次继续，且满足内测交付条件。                                   |
| 可选使用 | 仅开放实测可用的有限任务，说明限制和未覆盖部分。数据、权限或工作安全缺口不能靠提示放行。                                 |
| 探索     | [自定义接入实验](specs/infra-journeys.md#ac-infra-02)需要单独授权。未审核的目录身份不因名称相近或本机已有程序自动纳入。  |

## 接入路径与专属接法

- 普通 ACP 用同一接入和界面机制。OpenCode、Pi 的已有样本限所测版本与配置，不能合并为一条全程通过记录。查[实际路径及缺口](status.md#接入路径)。
- [Codex App Server](../PRODUCT.md#8-架构边界开发者约束)限指定接法。Codex 本轮只读取证条件、Claude 登录等限制查[现行授权](../AGENTS.md#当前有效的授权与限制)及[回执](status.md#第-12-周期待配合)。新增专属路径须核用户价值、官方能力和授权。

## 实现与再审核

`catalog_list` 过滤可见条目，保留完整缓存。自定义接入与本机发现分开处理。移出目录不会授权清理用户的程序、登记、配置、凭据、历史、原始证据或对应安装。旧登记的日常入口和历史访问按[产品契约](../PRODUCT.md#共用能力入口)处理。恢复或新增目录身份须重新审核。

原 29 项中已移出 `kimi`、`nova`、`qwen-code`、`dimcode`、`factory-droid`、`poolside`、`kimchi`、`sigit`。`qoder` 继续保留，`kimi-code` 与旧版 `kimi` 是不同登记。可追溯[原目录覆盖与失败](evidence/2026-10-01-agent-access-directory-batch7/coverage.md)、[早期清理范围](evidence/2026-10-03-brand-and-input/README.md)、[最后一次移出核对](evidence/2026-11-17-cycle12-retire-sigit/README.md)。旧清理决定不续期。
