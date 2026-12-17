# Windows 工作位置与系统提醒

<!-- execution-plan: P49, H18, P47, H13, H14, H15, P45, P46 -->

## 当前执行位置

**本轮限原草稿验收。** [#200 整合候选](https://github.com/KPGH-FJ/farfold/pull/200)已从交接版 `276f499c1` 接续到 `5d6ade187`。[本轮安装记录](../../docs/evidence/README.md#本轮分候选实测)包含 Mac 分项、Windows 安装作业和普通用户实测。后续 `208463b6b` 的目录、归档恢复与提醒按 [H18](../../docs/status.md#h18) 和 [P47](../../docs/status.md#p47) 接续。按[本轮顺序](../agent-access.md#当前接续)，先核最新主线、同候选安装身份、设备和登录权限。按[Windows 场景](../../docs/specs/infra-journeys.md#ac-windows-01)核对原目录、菜单、通知与原任务。下列旧版实机观察均属 [#200](https://github.com/KPGH-FJ/farfold/pull/200) 的 Windows 11 样本，证据提交 `0546029e5`。与 #202 呈现候选和本地 Mac 试用分开。

- [工作树](../../docs/status.md#h18)在 `9c3b3a34a` 核过工作树创建与恢复，另验普通目录真实任务。准备仍慢。内置下载中断，独立下载成功不覆盖该入口。保留首次认证失败的未知请求，禁止重发。
- `d3dbd865c` 两处菜单用词通过，实际打开目录失败，[通知](../../docs/status.md#p47)读取失败、未送达，点击未验。普通用户完整登录的结果按受测提交分列。
- [P49](../../docs/status.md#p49)旧包只验三轮，后续已核第四轮，附件原始类型未证实。核[原包观察](../../docs/evidence/2026-12-14-windows-desktop/README.md)与[思考隐藏要求](../../docs/status.md#arch-34)，复验时逐端绑定实际包和配置，重查历史、查找、复制、导出与阅读位置。

[提醒提示顺序](https://github.com/KPGH-FJ/farfold/blob/276f499c19413778fa6dd4654dfbab446a9abc58/src/runtime/desktop_notifications.test.ts)仅有受控回归。较早提交的超时不应覆盖新失败，前台跳过也不能掩盖后一次实际提交的超时。普通创建与超时后再次确认的校验范围不同，复验时分别核原操作、目标、分支、归档前后的文件与实际创建次数。共用层另核 Mac 的启动、工作位置、归档恢复与提醒。
