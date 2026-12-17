# Windows 工作位置与系统提醒

<!-- execution-plan: P49, H18, P47, P48, H13, H14, H15, P45, P46 -->

## 当前执行位置

按[本轮顺序](../agent-access.md#当前接续)接续 [#200](https://github.com/KPGH-FJ/farfold/pull/200)。先核含 #202 的实际预览、安装身份及普通用户完整登录。在会话 B 工作时，核会话 A 的思考隐藏和唯一审批提醒，点击回 A 拒绝后 B 仍能继续，冷开无重复派发或提醒。按[Windows 场景](../../docs/specs/infra-journeys.md#ac-windows-01)和[分版证据](../../docs/evidence/README.md#本轮分候选实测)判断补验。初版身份采集失败，后用 [#202 的观察器](https://github.com/KPGH-FJ/farfold/blob/58497cfa4b1a363336588ad375c5bfb90b0279d7/scripts/observe-installed-app.mjs)单独核进程，产品没有混装。

- [系统提醒](../../docs/status.md#p47)分开查实时横幅与通知中心。旧包曾出现历史点击未定位，后续版本按原 PR 分列。复验时核条目保留、激活、定位参数及原会话。退出后无条目就保留未验。另验审批、提问和意外中断、首次缺设置项、[真实完成](../../docs/status.md#p48)、声音、去重、未派发撤回和迟到结果。Mac 须在系统未抑制展示时观察。
- [工作树](../../docs/status.md#h18)按[原操作、目标与分支](https://github.com/KPGH-FJ/farfold/blob/0546029e5f586e20b2a2aaf8872b79410e578f21/plans/active/windows-desktop.md#步骤与依赖)核普通创建和准备超时。重查确认未启动后才允许显式继续一次。取消、原窗口失效或结果不明时不重复创建。记录首次反馈、准备结果、恢复操作及时点。成功后继续原稿，取消保留原稿及附件。归档和恢复一起核三类文件、同名冲突、冷开及关联对话。Mac 因无法核清未发送内容而禁用确认，保留旧稿，在能核清归属的自有样本上补正常路径。
- [小屏](../../docs/status.md#p46)核首开、底部设置和重开，Mac 核启动与窗口。列表及对话页分别核菜单文字、资源管理器窗口和目标目录。辅助登录下两处打开失败，普通用户完整登录的结果按实际包分列。
- [第四轮冷开](../../docs/status.md#p49)已核正文和路径，独立附件对象仍缺证。保留首次认证失败的未知请求，禁止重发。呈现另查 [ARCH-34](../../docs/status.md#arch-34)。
