# 验证材料

[当前结论与版本](../status.md#当前结论) · [产品验收](../status.md#现行产品验收) · [受限条件](../status.md#第-12-周期待配合) · [证据与交付规则](../development-delivery.md)

| 查什么                               | 证据入口与边界                                                                                                                                                                                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 邀请内测逐家复核                     | [双端原件、累计影响和最小补验](2026-12-31-alpha/README.md)区分历史工作、受控样本与拟发包缺项。                                                                                                                                      |
| 思考呈现与版本归属                   | [五类对照和双端观察](2026-12-16-alpha/README.md)区分主线、#202 的 0.1.7 打包、Mac 本地 0.1.8 及 Windows 旧呈现。                                                                                                                    |
| Windows 工作树、菜单、通知、OpenCode | [安装记录](2026-12-14-windows-desktop/README.md)分开核托管机、Windows 11、首次安装与同版重装。第四轮冷开见 [P49](../status.md#p49)。                                                                                                |
| 草稿、阅读位置与请求                 | [切换](2026-12-12-draft-switch/README.md) · [恢复及原键盘失败](2026-12-12-draft-recovery/README.md) · [#198 后续复测](https://github.com/KPGH-FJ/farfold/pull/198) · [阅读位置](2026-12-12-conversation-reading-position/README.md) |
| 存储故障与冷开                       | [准备稿正式样本](2026-12-11-p01-formal-prepared/README.md) · [隔离中断](2026-12-11-p01-interrupted-save/README.md) · [冷启动基线](2026-12-11-infra-baseline/summary.json)。隔离验证限合成数据和指定二进制。                         |
| 逐家记录及权限                       | [S1–S8 历史台账](2026-11-15-cycle12-continuation/acceptance-roster.json) · [官方条件](2026-11-22-cycle12-official-return/README.md) · [Codex 新建及冷开零发送](2026-11-22-cycle12-codex-daily-storage/README.md)                    |

按原编号查已收录证据用 `corepack pnpm acceptance:index --requirement <ID>`，另从 [任务结论](../status.md#按任务维护的最新结论)查具体操作记录。索引命中只证明收录范围。日期目录中的计划、权限和“当前”仅描述测试当时。旧页中的文件名和锚点按原提交查找。本机路径及未随仓库保存的日志须回受限端核对，不能凭失效链接判通过。原始回执、凭据及私人数据留在受限位置，只公开核准的脱敏结论。

历史 [OpenCode](acp-handshakes/opencode.json)、[Codex](acp-handshakes/codex.json) 和 [Pi](acp-handshakes/pi.json) 的 initialize 响应只证明当时握手。另有[历史界面截图](../archive/design-qa/)和[共用正式版观察](2026-10-31-common-formal/README.md)，不作为新候选验收。

## 本轮分候选实测

2026-12-16 至 17 日。两份 0.1.7 分包安装。初次预览基于 `4245798c2`，后续基于 `afbfb8de4`。Mac arm64 分包稳定检查通过。Windows x64 未签名安装作业只核安装卸载与数据保留。Windows 11 普通用户完整登录后另做实际操作，初次两包均因进程归属查询失败而未签封，后续观察单列。早期版本见下列实测页。冻结后的结果查对应 PR，按预览、作业尝试和受限原件核实覆盖。

- [#202 回答呈现](https://github.com/KPGH-FJ/farfold/pull/202)的 `22f9589d7` 已合入，见 [ARCH-34](../status.md#arch-34)。早期按 `59b287fe0` 的双端首发与 `33de3653a` 的历史、审批和续答分列。查[五类对照与呈现记录](2026-12-16-alpha/README.md)。
- [#200 工作位置与提醒](https://github.com/KPGH-FJ/farfold/pull/200)的后续结果按原 PR 和 [H18](../status.md#h18)、[P47](../status.md#p47) 核对。早期按 `5d6ade187`、`208463b6b` 和 `1d29dd192` 分列。查[安装版记录](2026-12-14-windows-desktop/README.md)及 [Windows 专项](../../plans/active/windows-desktop.md#当前执行位置)。

**原试用组合。** 按 `e788b4135` 重建并恢复 Mac 0.1.8，此次复原后 3,508 项与原清单一致。原树复跑有 5 项旧测试仍要求思考块可见。在独立快照仅替换为 [#202 的读位测试](https://github.com/KPGH-FJ/farfold/blob/59b287fe0a8328be65d47ab1682d2928e0f6207e/src/components/ThreadView.reading.test.tsx)，40 项通过。原树失败保留，不作为新候选工程或安装通过的依据。
