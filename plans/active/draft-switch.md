# 保护首发意图和待发输入

<!-- execution-plan: P03, P04, ARCH-25 -->

## 目标与规格

按[首发条件](../../docs/specs/infra-journeys.md#ac-infra-03)核对先写文字、再选工作位置、准备完成后立即改稿。沿[全局计划](../agent-access.md#当前接续)的[待发交接](../../docs/specs/request-control.md#ac-request-02)，核同一对话移交期间换稿、切走再回、暂停重开与手动继续。冷开首键沿 [P01](P01.md#当前执行位置)。

## 当前执行位置

2026-12-16 续接 [#198](https://github.com/KPGH-FJ/farfold/pull/198) 合入后的主线。正式 macOS 分项已核两份长稿原编辑行、键盘重新聚焦后的输入落点和 DOCX 换版取消与重新确认。下一步沿[现行结果](../../docs/status.md#内测判断)复验音频、发送时来源失效、首发服务变化、真实提问和停止期间关闭连接。保护未知工作。下列记录保留各自当时的验证位置。

2026-12-14 以 #197 同树基线续验。复核发现中转列表隐藏编辑框时可能丢失上翻位置，提问中也存在未表示的组合约束和拒绝快捷键误触。已补[编辑位置与提问回归](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-44-隐藏与重显编辑框和提问校验)。执行者沿现有 Git 工作树保管受限观察，完成工程检查、独审与正式对照后再交接，合入复验后按交付规则回收。

[#188](https://github.com/KPGH-FJ/farfold/pull/188) 的 `8e986fb37` 与 [#189](https://github.com/KPGH-FJ/farfold/pull/189) 的 `61e63ca48` 均已[合入并复验](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-12-同步主线后复验)。原提交已完成[正式首发](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-11-正式首发与冷开)和[两条待发的重启与继续](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-04-停止后重启与手动继续)。[附件六组](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-05-带附件的待发恢复)完成受控复验。[保存期间失效](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-06-待发保存期间文件失效)在 `e6dbe3db0` 完成九组原生联测。`5e1571814` 的[正式恢复](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-08-两条带附件待发重启后继续)已完成。[#191](https://github.com/KPGH-FJ/farfold/pull/191) 已合入 `55a384bc6`，[主线检查](https://github.com/KPGH-FJ/farfold/actions/runs/49030605078)通过。保留原结果未知的工作。另在独立增量 `f52f2d4dc` 完成[切回审批倒计时](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-13-切回原审批时的撤销倒计时)受控复验。[同编号并发审批](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-14-两条对话的同编号审批)五组受控复验通过。

[#192](https://github.com/KPGH-FJ/farfold/pull/192) 的 `f3ea97167` 已完成[工程与正式观察](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-15-正式重开与新连接归属)，[合入并复验](https://github.com/KPGH-FJ/farfold/actions/runs/49050875221)至 `ce81f47c1`。读取没有触发权限申请，真实审批与停止仅沿原授权和实际可用样本继续，不代选持久许可。

当前独立增量 `940b0cc84` 修复[首发核对时切回](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-16-附件校验和服务复核时切回)。同批 `5de7747fd` 核[移除原附件和加入文字](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-17-移除附件后的发送错误)后的发送提示。本地 `bd286d6ed` 补[首次清单与主动重试](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-18-首次读取位置清单和切回后重试)。三项整合至 [#193](https://github.com/KPGH-FJ/farfold/pull/193)。初稿 `b4d7c74c3` 已核[同稿文字确认和并发停止](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-19-首发整合与并发停止)，限完整前端与模拟桌面接口。同步主线后，`4c483863c` 已核本机七项、当前预览、[正式文档确认](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-20-正式文档确认与移除)和[取消选目录后主动首发](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-21-正式取消目录与首发)。同一版本已获所有者批准，合入 `04538edbf`，[主线检查](https://github.com/KPGH-FJ/farfold/actions/runs/49068095386)通过。

另在本地 `77005b4de` 续核 P03、ARCH-27、P37 的[待发失效与结束状态](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-09-移除未派发附件后的归档保护)。该修复不在 #192 或 #193。已核[离线重开与归档请求](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-10-重开后放弃重试与自动归档)。`05820d5d1` 已核[迟到活动与待发重开](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-11-结束记录保存后才报告后台工作)。同源码[临时库重开](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-12-迟到活动与临时数据库重开)与本地受影响检查已核。本地 `ada488472` 续核[暂停发送的原因](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-13-收起提示后的发送原因)，`9ea1318c1` 续核[屏外审批与快捷键](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-22-屏外审批与快捷键)。两项均已完成离线复核，独立于 #193。在 #193 安装版另核[正式审批拒绝与切回](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-23-正式审批拒绝与切回)，保留步骤终态未知的原样本。独立增量 `fc2198bb3` 已核[加入待发期间上一轮结束](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-14-加入待发期间上一轮结束)。当前整合 `063e54b32` 沿 `54541f2dc` 接续，已核[只解除点击时的暂停](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-15-只解除点击时的暂停)。追加 `cd57b826a` 已核[发送期间重新确认权限](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-16-发送期间重新确认权限)的离线对照、切回和手动继续。保留上列本地对照，交付只沿整合分支。#193 安装版已核 [正式双对话与单侧停止](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-24-正式双对话与单侧停止)。原两条对话均有终态，保留正文和未确认的其他工作。已两次[停止后重开两条原对话](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-25-停止后重开两条原对话)，两轮文字保留。OpenCode 缺历史停止提示，待官方回放提供能对应原轮的终态再验。已在独立本地分支复验 `f4b5fb46d` 的[重启后的未知结果](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-26-重启后的未知结果)及 `2ceef79d8` 的[保存待发时的编辑与移除](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-17-保存待发时的编辑与移除)。`a3ad46362` 复验当前连接提示优先，`9f3993159` 已核[展开待发时停止回复](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-18-展开待发时停止回复)及前项移除。

此前从 #193 主线接续，`66251e70c` 与 `1130b0112` 同树。已在本地整合版核对[待发和审批同时出现](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-19-待发和审批同时出现)和[命令和文件候选定位](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-20-命令和文件候选定位)。[#194](https://github.com/KPGH-FJ/farfold/pull/194) 已完成本机七项、预览、独审、[正式更新与未知筛选](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-27-正式更新与未知筛选)和[正式菜单与切回](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-21-正式菜单与切回)，合入 `83bf84a32`，主线通过。保留旧停止提示缺口、原队列、各项未知及独立实验。

此前从 `83bf84a32` 续接 P03、P04，关联 P05、P09。[切回后按回车](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-22-切回后按回车)在原基线与 #194 各复现一次误发，`dc5b3ec92` 已完成受控修复对照，含[首发目标写入与取消选择](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-23-首发目标写入与取消选择)。[#195](https://github.com/KPGH-FJ/farfold/pull/195) 的 `3bfdf55e1` 已核工程、预览、独审和[正式切回原选择](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-24-正式切回原选择)，已合入 [`c29ac8c3f`](https://github.com/KPGH-FJ/farfold/actions/runs/49077922488)，主线五项检查通过。

此前在独立工作树沿原候选接续 P03、P04 和 ARCH-25，关联 ARCH-26。`9f9a55428` 已核[发送后改选模型或思考深度](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-25-发送后改选模型或思考深度)，同批 `04f139755` 补核[同一张卡上的多种授权范围](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-28-同一张卡上的多种授权范围)和[思考深度的键盘焦点](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-29-思考深度的键盘焦点)。`ea3318a62` 补核[切回原稿时的未发送原因](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-26-切回原稿时的未发送原因)。同批 [#196](https://github.com/KPGH-FJ/farfold/pull/196) 的 `89a5d69b7` 已完成独审、[正式思考深度焦点与主线](../../docs/evidence/2026-12-12-draft-switch/README.md#ds-30-正式思考深度焦点与主线)复验，合入 `99db10271`。

[#197](https://github.com/KPGH-FJ/farfold/pull/197) 冻结 `1b12343dc`，沿 P03、P04、ARCH-25 和 ARCH-26 核[附件检查逆序与待发编辑](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-27-附件检查逆序与待发编辑)。同头稳定七项、预览五项、[正式附件切回与长稿基线](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-43-正式附件切回与长稿基线)及独审已核。已合入 `8351cc0ba`，[主线检查通过](https://github.com/KPGH-FJ/farfold/actions/runs/49113451682)。原设置、暂停与未知工作保持。

独立增量 `9496f5a52` 续核 NEW-20、NEW-28 与 P08 的[已确认文档和音频的来源提示](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-28-已确认文档和音频的来源提示)。受控对照和定向测试通过，不混入 #197。沿 #197 同树基线检查稳定批，正式核两种来源失败、切回和重新确认。复用已有工作树与依赖，执行者保管候选和本机原件，公开仅汇总。交付后核主线和资源归属。

同一后续分支 `f3b0a2742` 已核[停止后切回正在关闭的连接](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-29-停止后切回正在关闭的连接)，关联 ARCH-28、ARCH-45。仅用明确自有、符合关闭条件的样本，保留上次结果未知的对话及暂停队列，无样本单列。

`458314f03`、`d6b6f1d3c` 和 `c346a1cb5` 对照[重新准备与首发前的服务核对](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-30-重新准备与首发前的服务核对)，核目标记录前后、旧查询与目录归档。前三项至 `70e3eff67` 已核受影响检查和独立复核。

`3e7ea5678` 续核[长草稿的编辑视野](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-31-长草稿的编辑视野)。原可见行及手动翻阅位置已核受控前端。正式修复前 0/2 可见，落点 2/2 正确，沿同两份长稿复验。原对话冷启动沿 [P01](P01.md#当前执行位置)。补核 `4efb98307` 的[看到末尾时仍在编辑上方](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-33-看到末尾时仍在编辑上方)。`ce21e6b9a` 已核[缩小窗口后继续在末尾输入](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-36-缩小窗口后继续在末尾输入)。`9a7de7675` 已核[审批出现时保留正在编辑的行](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-37-审批出现时保留正在编辑的行)。`ee698c10d` 补核[混排长稿换行与双向选区](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-38-混排长稿换行与双向选区)。前台和切回两种路径待在正式实窗复验，含有一条待发的最小窗口。

`5e16d575c` 已核[重新确认后保存未完成又发送](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-32-重新确认后保存未完成又发送)。`e9d38e0dc` 补验[未选目录时重新确认来源](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-34-未选目录时重新确认来源)和[并发输出期间继续编辑长稿](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-35-并发输出期间继续编辑长稿)，关联 ARCH-45、H08。`549c10507` 已核 ARCH-42 的[避免屏外按键回复提问](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-39-避免屏外按键回复提问)，实机沿授权及自有样本分别验证。

`a632859ae` 已核 ARCH-42 的[切回后核对提问答案](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-40-切回后核对提问答案)。`ce1cdaa8b` 续核[提问格式与键盘回复](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-41-提问格式与键盘回复)，`e84521195` 补核[无需填写的确认](../../docs/evidence/2026-12-12-draft-recovery/README.md#qd-42-无需填写的确认)，保留正式打开、切换后按键、拒绝和实际提问回执。后续增量待稳定批工程检查、独审与相同操作的适用实机验证，保留 #197 单独交付。

## 步骤与依赖

1. 用 `corepack pnpm docs:task ARCH-25 P03 P04` 核原条件。先运行 `corepack pnpm test src/components/EmptyState.send-intent.test.tsx src/components/Composer.send-ownership.test.tsx`，按 DS-10 复查改稿、配置变化和主动重试。运行 `corepack pnpm test src/components/Composer.queue-refusal.test.tsx src/components/Composer.stop.test.tsx`。按同一时点核写入成功与失败、暂停原因、顺序、未知状态及恢复，独立新稿和原稿分别核对。
2. 本批单独核对准备完成到实际消费之间的原稿、连接及确认配置。沿用已有等待时间。保留正式待发和未知原请求，不向正式存储注入故障。
3. 两条带附件待发重启后，先核文件是否仍可读，核对前不派发。沿原请求逐条核接纳顺序与独立草稿。缺少自有样本或原授权时只保留该分项缺口。受限回执已另存并比对，工作树仍有在用材料，由执行者在下次接手时复核。

## 进展、证据与决定

原准备请求只传递计数，下一次渲染可能发送新稿。现将请求与原稿、目标和设置一起核对，撤销请求不触发发送。拒写时先移除第一稿会丢稿。只在原稿仍由编辑框持有时移除该待发。成功交接时仅按本次移交识别撤销，不凭文字相等清除新稿。

## 收口

交付按[独立复核和合入](../../docs/development-delivery.md#独立复核和合入)。未完成的原条件和实测限制保留。
