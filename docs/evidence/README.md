# 验证材料

[当前结论与版本](../status.md#当前结论) · [产品验收](../status.md#现行产品验收) · [受限条件](../status.md#第-12-周期待配合) · [证据与交付规则](../development-delivery.md)

| 查什么                               | 证据入口与边界                                                                                                                                                                                                                      |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 思考呈现与版本归属                   | [五类对照和双端观察](2026-12-16-alpha/README.md)区分主线、#202 的 0.1.7 打包、Mac 本地 0.1.8 及 Windows 旧呈现。                                                                                                                    |
| Windows 工作树、菜单、通知、OpenCode | [#200 的五次受测版本](2026-12-14-windows-desktop/README.md)分开核托管机、Windows 11、首次安装与同版重装。旧包仅验三轮。[完整登录](2026-12-14-windows-desktop/README.md#普通用户完整登录)另核第四轮。                                |
| 草稿、阅读位置与请求                 | [切换](2026-12-12-draft-switch/README.md) · [恢复及原键盘失败](2026-12-12-draft-recovery/README.md) · [#198 后续复测](https://github.com/KPGH-FJ/farfold/pull/198) · [阅读位置](2026-12-12-conversation-reading-position/README.md) |
| 存储故障与冷开                       | [准备稿正式样本](2026-12-11-p01-formal-prepared/README.md) · [隔离中断](2026-12-11-p01-interrupted-save/README.md) · [冷启动基线](2026-12-11-infra-baseline/summary.json)。隔离验证限合成数据和指定二进制。                         |
| 逐家记录及权限                       | [S1–S8 历史台账](2026-11-15-cycle12-continuation/acceptance-roster.json) · [官方条件](2026-11-22-cycle12-official-return/README.md) · [Codex 新建及冷开零发送](2026-11-22-cycle12-codex-daily-storage/README.md)                    |

按原编号查已收录证据用 `corepack pnpm acceptance:index --requirement <ID>`，另从 [任务结论](../status.md#按任务维护的最新结论)查具体操作记录。索引命中只证明收录范围。日期目录中的计划、权限和“当前”仅描述测试当时。旧页中的文件名和锚点按原提交查找。本机路径及未随仓库保存的日志须回受限端核对，不能凭失效链接判通过。原始回执、凭据及私人数据留在受限位置，只公开核准的脱敏结论。

历史 [OpenCode](acp-handshakes/opencode.json)、[Codex](acp-handshakes/codex.json) 和 [Pi](acp-handshakes/pi.json) 的 initialize 响应只证明当时握手。另有[历史界面截图](../archive/design-qa/)和[共用正式版观察](2026-10-31-common-formal/README.md)，不作为新候选验收。

## 本轮分候选实测

2026-12-16 至 17 日。原工程基线 `4245798c2`。两个产品草稿分开打包、安装和复验。当时各自的预览与受测提交同树，macOS 27.0 arm64 七项本地工程检查通过。Mac 两次安装均为 0.1.7，实际任务沿用 OpenCode 2.4.3、小米 MiMo v2.6 Flash 和原有推理设置。Windows x64 两份未签名安装器分别核过来源、包内程序和按用户安装卸载作业，作业均未启动应用。另在 Windows 11 [完整登录桌面](2026-12-14-windows-desktop/README.md#普通用户完整登录)分包操作，正式观察器查询身份失败。两包均仅有人工观察与原件对照。工程重跑按 PR 当前预览和尝试号查原件。

**[#202 回答呈现](https://github.com/KPGH-FJ/farfold/pull/202)。** `59b287fe0`，[预览工程](https://github.com/KPGH-FJ/farfold/actions/runs/49826806112)通过，Windows 原生工程按范围跳过。[Windows 安装作业](https://github.com/KPGH-FJ/farfold/actions/runs/49826859375)与 Mac 0.1.7 同源码树。修复包装通知中的思考泄露，保留顶层普通诊断，[五类对照和混合事件](https://github.com/KPGH-FJ/farfold/blob/59b287fe0a8328be65d47ab1682d2928e0f6207e/docs/evidence/2026-12-16-alpha/README.md#通知中的思考事件)分别通过 15 项和 118 项。

- Mac 使用 OpenCode 2.4.3 和原选模型。两次独立首发各派发一次，原生记录各有两段非空思考。第一例协议首文本 5.832 秒，9.983 秒内看到完整回答。第二例协议首文本 5.876 秒，界面 5.932 秒尚未观测到正文，6.001 秒首次读到回答，6.078 秒截图可读完整答案。均从点击发送计时，未将协议到达当作可见。协议摘要不能逐段确认实时事件类型。
- 同一条新样本和一条旧历史在另一份保留旧呈现的安装版分别有 2、10 个思考入口，当前呈现均为 0。普通回答中的“思考”、读取步骤和技术详情保留。会话内查找与两个已加载对话的搜索均能定位普通结果，指定思考片段无命中。复制末条结果一致，旧历史的普通 Markdown 未命中该片段或十段完整思考。切回仍见原段，步骤折叠。完全退出后加载三条原记录，未重发。
- 在途停止有取消回执，邻近对话未受影响，冷开未再显示停止标记。两项计划与审批样本未达到预期，所选接入未给出计划事件或审批请求。真实计划、审批和拒绝仍缺证。
- Windows 沿同一原对话续答，未验新建首发。五次请求按时间窗均有原生非空思考记录，实时采样和冷开未见原始思考。一次从协议请求到首文本 1.856 秒，点击后 1.269 秒仍仅见问题，8.982 秒内看到完整回答。实际首段可见时点未知，协议摘要不能逐段确认思考类型。
- 含“思考”的普通答复、工具与技术详情可见。会话内查找、复制末答及默认 Markdown 导出核到正文，导出未匹配完整思考段。跨对话搜索只覆盖一条已加载对话，另一条未加载。切回同一段落有纵向偏移。首次尝试停止前已完成，另一次有取消回执，重开未回放停止标记，未重发。

**[#200 工作位置与提醒](https://github.com/KPGH-FJ/farfold/pull/200)。** `5d6ade187`，[预览工程](https://github.com/KPGH-FJ/farfold/actions/runs/49826890154)首次 Mac 作业因未分配到托管机而取消，[同预览第二次](https://github.com/KPGH-FJ/farfold/actions/runs/49826890154/attempts/2)两端工程通过。[Windows 安装作业](https://github.com/KPGH-FJ/farfold/actions/runs/49826930451)与 Mac 0.1.7 同源码树。修正前台跳过掩盖实际提交结果，[提醒顺序和相关回归](https://github.com/KPGH-FJ/farfold/blob/5d6ade1870265b7d872f058d1ff08a483a25e7c0/docs/evidence/2026-12-14-windows-desktop/README.md#前台跳过与实际提交)通过 596 项。

- Mac 窗口启动、中文未发送草稿与附件冷开、重新核对附件通过，无自动发送。自有仓库创建一次，冷开重查后分支、提交和三类文件摘要保持。归档影响检查及复查均无法核清未发送内容。操作前后均有无法确认归属的旧输入，保留保护和原件。未完成安装版归档和原位恢复。
- Mac 系统许可可读，静音与有声测试提示已提交。真实后台任务完成时系统接受通知提交。未确认横幅、声音、点击和撤回。已恢复原偏好。[旧 Windows 包的失败与第四轮缺证](2026-12-14-windows-desktop/README.md)仍保留，首次认证失败且结果未知的请求不得重发。
- Windows [目录与第四轮冷开](2026-12-14-windows-desktop/README.md#普通用户完整登录)有分项观察。[工作树预检](2026-12-14-windows-desktop/README.md#工作树预检)、[首次静音测试与点击定位](2026-12-14-windows-desktop/README.md#系统对照与应用提醒)失败。修正待新包复验，沿[专项](../../plans/active/windows-desktop.md#当前执行位置)接续。

**原试用组合。** 按 `e788b4135` 重建并恢复 Mac 0.1.8，全包文件与原清单一致。原树复跑有 5 项旧测试仍要求思考块可见。在独立快照仅替换为 [#202 的读位测试](https://github.com/KPGH-FJ/farfold/blob/59b287fe0a8328be65d47ab1682d2928e0f6207e/src/components/ThreadView.reading.test.tsx)，40 项通过。原树失败保留，不作为新候选工程或安装通过的依据。
