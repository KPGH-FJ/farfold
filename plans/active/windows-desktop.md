# Windows 归档工作位置与系统通知

<!-- execution-plan: P49, H18, P47, H13, H14, H15 -->

## 目标与规格

依[全局计划](../agent-access.md#当前接续)恢复第 9 周期。已归档位置应在[准备或发送前](../../docs/specs/infra-journeys.md#ac-infra-03)提示正确的管理入口，保留原稿和原对话。用户应能判断测试提醒在何处失败，并在设置恢复后主动重试。[通知定位](../../docs/specs/infra-journeys.md#ac-infra-06)及[原专项条件](../../docs/agent-access-requirements.md#n-windows)继续适用。

## 当前执行位置

2026-12-14，Codex 负责普通 Git 附属工作树 `codex/windows-desktop-20261214`，基线 `de66f88ee`。[工作位置](../../docs/status.md#h18)与[通知](../../docs/status.md#p47)的受控回归通过。按同分支 PR 核当前提交、Windows 工程和受控安装，再核交互式客户端。

## 步骤与依赖

1. 用[路径测试](../../src/runtime/archived_work_location.test.ts)和[重连测试](../../src/components/ArchivedWorkLocation.integration.test.tsx)核盘符、扩展路径、子目录与相似目录。区分唯一归档、冲突和恢复副本，不替换原工作位置、不自动发送。保留网络路径及设备路径拒绝。用选择器返回的普通盘符路径、扩展路径和盘根分别[新建](../../src/runtime/worktrees.test.ts)和[恢复](../../src/runtime/worktree_recover.test.ts)，核真实目录和分支、回执以及原有工作保护。
2. 并行核[提醒设置](../../src/runtime/desktop_notifications.test.ts)和[测试回执](../../src/runtime/notification_test.test.ts)。刷新失败后不得用默认值覆盖已保存的选择。区分许可读取失败、系统拒绝及提交结果未知，晚到的失败只更新对应测试，不自动重发。
3. 在交互式 Windows 客户端核安装版身份、工作位置及测试提醒。若失败，按同一用户与会话核开始菜单标识、系统设置查询、提交及回调，区分注册问题、系统限制和应用处理错误。缺客户端或缺必要权限时，保留对应项待验，继续独立检查。

## 进展、证据与决定

受控回归复现了归档漏判、选择器与系统路径拼写不一致、重读失败后误写和失败事件被覆盖。按原输入复验，补充了归档冲突、恢复回执不匹配和失败后重试。未执行真实目录变更。

旧版现场曾能启停，通知失败阶段未知。托管 Windows Server 的独立查询曾在开始菜单发现应用后读取通知设置失败，返回 `0x80070490`。该查询未启动 Farfold，不能据此判定客户端原因。

## 收口

沿[研发交付](../../docs/development-delivery.md#工程检查)分列工程、受控安装与实机证据，更新原任务结论。独立复核后按适用条件送审，合入复验后逐项回收。受限原件和恢复信息留在本机。
