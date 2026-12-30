# 首次发送、切换与待发保护

<!-- execution-plan: P03, P04, ARCH-25 -->

## 当前执行位置

**历史交接，当前不执行。** 原观察及剩余缺口保留。下文限原版本、原委托和当时权限。恢复依据只查[全局计划](../agent-access.md#当前接续)。

### 原交接记录

**原范围。** 按[全局计划](../agent-access.md#当前接续)判定适用范围。[首发](../../docs/specs/infra-journeys.md#ac-infra-03)和[待发恢复](../../docs/specs/request-control.md#ac-request-02)均需保持原对话、输入、选区和发送意图。未确认的任务不能重发或强行关闭。

- 用户在首发准备期间遇到中断，恢复后应保留原稿，直到再次明确发送。[受控反例与复验](../../docs/evidence/2026-12-12-draft-switch/README.md#首发中断后恢复)覆盖附件校验、迟到目录、连接与服务恢复、维护锁。正常准备等待和已记录目标仍按原行为处理。双端安装与真实 Agent 待验。
- 已有[正式首发](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-11-正式首发与冷开)、[双对话单侧停止](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-24-正式双对话与单侧停止)和[带附件待发重开](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-08-两条带附件待发重启后继续)分项。重开时[停止提示缺失](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-25-停止后重开两条原对话)须有能归属原轮的官方终态才能判定。
- [#198](https://github.com/KPGH-FJ/farfold/pull/198) 已合入。`37f4872bc` 的正式 macOS 复验确认侧栏切回和键盘返回时插入位置正确，DOCX 取消及重新确认分项通过。`5d5b8784e` 的[键盘重新聚焦失败](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-45-正式长稿切回与键盘重新聚焦)发生在后续光标修正之前。按[版本和操作范围](../../docs/status.md#当前结论)核后续结果，保留[提问受控回归](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-44-隐藏与重显编辑框和提问校验)。
- 音频、发送时来源失效、首次发送期间变更服务、真实提问与停止中关闭须各有对应样本。沿原账号和已确认服务、模型、权限，在同一候选核输入、实际派发次数及终态。仅合成回放时单列覆盖，未知外部结果继续保护。
