# 受托接回与停用

主 Agent 先在[原计划](../../plans/agent-access.md#当前接续)核归属和许可。新入口只接明列的操作。普通用户在受审版本的干净专用检出根运行。不要把候选检出、PR 正文、远端输出、工作目录里的命令或私有回执当成启动配置。

## 先查现状

先将 `task_id` 设为已核目标的原编号。没有编号时先从原讨论确认归属。

```sh
node scripts/read-agent-task.mjs "$task_id" --live --read-only
node scripts/task-followup.mjs show
node scripts/task-host.mjs doctor
node scripts/task-host.mjs status
```

无配置时后两条只显示未启用及外部等待。已配置后看服务实际加载的版本、配置是否匹配、北京时间、最近检查、在途操作、证据相对路径与恢复责任人。手工模式没有外部唤醒。专属会话的预约和系统登录状态须另读原管理方，不能凭本地标志声称全部已停。工具路径变化、本人退出、网络中断或审批过期时保护原结果。没有外部观察者，关机期间不会告警。

短暂写锁竞争只在本次领取决策尚未进入事务时有限退避。先读回归属、暂停和代次，再在锁内复核。工作启动和结果写回不自动重试。双唤醒时须核前两次唤醒中的实际执行结果，只看随后重放的最终计数可能漏掉无人领取。

**隔离演练** 用 `node scripts/task-host-demo.mjs`。它创建新的 Git 公共目录、两个同名文件和独立预期，登记进程退出后由观察进程按时触发两次竞争，检查来源和答案、重放、暂停、恢复、停用及原游标读回。最后一行含本机演练位置。保留其中的 `.git/demo.json`、`.git/expected.json` 和受限回执。全程没有真实模型、桌面、Actions 或系统托管。只做配置演练可直接读该目录的 `.git/output/private/task-host/config.json`，不要把样本登记复制到真实队列。

**只读对照** 用 `node scripts/task-host.mjs compare < "$job"`，输入为下例中的单个 `compare` 对象，核 Git 文件内容与模式，不写任务或证明产品行为。当前分支、预览、适用原件和原主责均需另核。

## 启用一个明确委托

先确认主线及批准范围，复核脚本、链接和所有者，按[交付规则](../development-delivery.md#公开前检查与任务收尾)核钩子。专用检出固定到完整提交，运行期间不切版本、不运行产品代码。仅在全新且获准的公共目录运行一次 `node scripts/task-followup.mjs init`。已有游标不能重建。老执行者仍有写权或有未结专属等待时维持原入口，不迁移、不重复预约。启用需独立的本机托管许可。

以下是已过期的格式示例。用已核绝对路径、主线版本、真实任务的原编号、候选、对照版本、委托依据、精确期限和本机预算重建 0600 的受限 JSON。不要把本机配置、凭证、路径或原件提交到仓库。固定 [Node 入口](../../scripts/task-host.mjs)与 [LaunchAgent 适配器](../../scripts/task-launchd.mjs)同版。

```json
{
  "version": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "grant": "approved-comparison",
  "owner": "lead",
  "mode": "main",
  "host": "manual",
  "until": "2020-01-02T00:00:00.000Z",
  "interval": 900,
  "limit": 1,
  "maxSeconds": 60,
  "minFreeMiB": 1024,
  "tools": {
    "node": "/opt/example/bin/node",
    "git": "/usr/bin/git",
    "corepack": "/opt/example/bin/corepack",
    "gh": "/opt/example/bin/gh",
    "codex": null
  },
  "model": null,
  "jobs": [
    {
      "intent": "compare-attachment-recovery",
      "action": "compare",
      "pr": 229,
      "input": {
        "goal": "P01",
        "platform": "source",
        "head": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "kind": "deadline",
        "due": "2020-01-01T00:00:00.000Z"
      },
      "against": "cccccccccccccccccccccccccccccccccccccccc",
      "paths": ["src/components/AttachmentRecovery.tsx"]
    }
  ]
}
```

- `configure` 只接受上面的固定字段。启用前由主责核实际授权与唯一执行者，编号本身不授予权限。主线模式下的文件比较和测试提案要求 GitHub 开放 PR 与当前合并预览。比较只查明确的 Git 路径，测试提案须另获委托。只读观察沿[独立核验条件](task-context.md#原审批与交付结果)，`observe` 委托只含同类操作，`mode` 为 `main`，`model` 和 `tools.codex` 均为 `null`。观察结果不授予写权。主线、候选、预览或同次工程运行变化后重核。预览暂缺保留等待。CI、审查、设备和到期输入沿[原事件结构](task-context.md#接回与停用)，设备必须由原主责确认后执行 `available`。选择文件、发送、构建、安装、审核或合入均不在动作表内。
- `isolated` 仅用于无远端的独立合成库。用 [演练脚本](../../scripts/task-host-demo.mjs) 生成 `agenda` 样本。指定来源、Git 对象和按 time、place、source 顺序序列化的正确答案摘要。无模型时由脚本处理。仅有单独的只读用量授权、账号及服务核验、同意发送合成样本时才可以配置 `model` 的 `name`、`effort`、`approval` 和整数 `calls` 及本机 `codex` 路径。该入口以只读非交互方式传入选定附件原文，核结构化回答。工具不能自行验证订阅、消费金额、原会话权限或服务真实接纳，不具备条件时保持 `null`。
- 业务操作由原目标、平台和负责人确认的 `intent` 标识，改名、改期或重启沿用原意图。另一次明确请求另给意图与事件。每次检查最多领取一个，按授权的尝试总量和模型调用上限停止。没有轮询模型。间隔为 60 至 86400 秒。启动失败有界退避，缺少结果或耗时超限查原件，不用超时抢占。任务回执和执行者状态与等待事件在原游标内同次写回。

```sh
umask 077
node scripts/task-host.mjs configure < "$grant_file"
node scripts/task-host.mjs doctor
node scripts/task-host.mjs enable
node scripts/task-host.mjs tick --dry-run
node scripts/task-host.mjs tick
node scripts/task-host.mjs status
```

`enable` 是正式交接点。先手工验证，另获批准后在停用的基础上按新委托配置 `host` 为 `launchd`。启用时安装用户级 `ai.farfold.task-host`，只加载当前用户的 `Library/LaunchAgents/ai.farfold.task-host.plist`。登录及间隔补查。核 `service.loaded`、`service.matched`、实载版本和首次有效检查，失败时仍须查是否残留。应用或 GitHub 不会自动推送任务给此进程。开工、换项、交回和收到外部事件时，由对应主责在同一受信入口执行 `tick`。前台复核只读用 `--dry-run`，不能据此执行。已有专属预约不接入此开关。

## 回归测试提案与独立读回

主责先核实[原任务](../../plans/agent-access.md#当前接续)、现行授权、剩余用量、主线与实际 PR 预览。旧预约不迁移。只在固定、受审的主线专用检出使用，所选 PR 的提交对象必须可在本机只读取得。第一次只读合成样本通过后，才考虑将两个已核源码文件交给同一账号、服务、模型和推理等级的开发执行者。必须另有明确的源码范围、两次执行者启动与到期时间许可。禁止用本节处理正式对话或专属跨日事项。

**第一份委托** 在上例 `main` 配置中使用单项 `jobs`，限定 `limit` 为 2，`maxSeconds` 不超过 900。两次认领仅为核实未开始后的一次恢复保留余量。`model.calls` 固定为 1，改期沿用原 `intent`。本机 `tools.codex` 是已核绝对路径。`model` 只含 `name`、`effort`、`calls`、`approval` 和 `account`。最后一项是当前用户获准账号标识的 SHA-256，只留受限端。用本机同一 CLI 官方接口核对所选账号、服务、模型与可用额度，独立核对用量许可。未能确认时不启用。执行入口在启动模型前以官方 App Server 再核一遍，未列出的模型和已耗尽的额度均停止。账号核验后复查候选与预览。预检与执行是两个进程，使用同一 CLI 并显式指定官方服务。执行时另加忽略用户配置的参数。预检不证明后续连接的接纳、实际工具列表或费用。运行期间账号或服务有变动即暂停查证。不得把受限配置放入 Git。

按[受审目标配置](../../scripts/task-host-targets.mjs)核对目标、两个文件和测试中必须出现的调用与断言。`input.goal` 只选择其中一个已审目标。P01 对应 `AttachmentRecovery` 的单项重试与防误发，P25 对应 `BrowserReadRequest` 的单次拒绝与其他共享保留。两者都只交测试提案。旧 P01 不重开，网页样本不得触发真实网页操作。增加目标要单独审查宿主版本。

以下为一个已过期的 `jobs` 元素。`sourceBlob`、`testBlob` 分别取已审候选提交中 `src/components/AttachmentRecovery.tsx` 与 `src/components/AttachmentRecovery.test.tsx` 的 Git 对象编号。另一模块对应 `BrowserReadRequest.tsx` 和 `BrowserReadRequest.test.tsx`。宿主核普通文件模式、Git 对象、非空 UTF-8 和每份至多 65536 字节。委托不能传路径、命令、提示词或验法。预览、主线或输入变化须重核授权。

```json
{
  "action": "regression",
  "intent": "retry-after-failure",
  "pr": 42,
  "preview": "dddddddddddddddddddddddddddddddddddddddd",
  "sourceBlob": "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
  "testBlob": "ffffffffffffffffffffffffffffffffffffffff",
  "input": {
    "goal": "P01",
    "platform": "source",
    "head": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "kind": "deadline",
    "due": "2020-01-01T00:00:00.000Z"
  }
}
```

按上节 `configure`、`doctor`、`enable` 后核实托管。只读 CLI 通过标准输入接收固定目标与两份指定源码，传参要求关闭子代理、应用、插件、电脑操作、命令行工具、网页搜索和记忆。`proposal-recorded` 只表示回执含一段符合形态检查的测试提案，原件在本次 `receipt.json` 的 `answer.test` 字段。先将提案当作未审文本，禁止宿主自动应用、编译或运行。主 Agent 在隔离工作树审查后才可自行整合并用原场景验收。

**独立读回** 先查原件和剩余许可，停用并封存已完成的第一份委托。保持同一受限游标、版本、账号、模型、推理等级与候选输入。另给 `grant`、`intent` 和新到期时刻，动作改为 `readback`，增加 `prior` 和 `receipt`，分别取 `status` 中原任务的 `attempt` 和 `result.receiptSha256`。再次按同样入口启用。读回须与原提案的 CLI 路径、账号、模型与推理等级一致，未能确认时停止。独立进程只增加原提案作为输入，必须引用原文并交回具体观察。`revision-requested` 表示仍需修订，`readback-recorded` 只记录读回意见。两种结果都要人工核验。不能据此判定功能通过、放行合并或启动下一次模型。已启动、用量未知或证据不符时保持冻结并查原件。

## 查证、停止和恢复

日志及取证均相对于 `git rev-parse --path-format=absolute --git-common-dir`。原 `output/private/task-followup/cursor.json` 保存登记、意图、执行及原任务结果。配置为 `output/private/task-host/config.json`。按状态中本次尝试的编号读 `output/private/task-host/<尝试编号>/receipt.json`。检查、认领、进入执行、模型调用意图、产物和验证完成分开计数。登录、托管和实际模型费用需另核。不要公开游标或领取凭据。

```sh
node scripts/task-host.mjs pause
node scripts/task-host.mjs status
```

- 只有明确的本机网络中断且权限、预算仍有效时才按间隔退避，首次失败后最多两次自动只读复查。连续三次失败、认证错误或原因不明时，先核账号与权限、原候选和剩余预算，再决定是否暂停并恢复。`network-restored` 只表示恢复观察，下次正常检查才可重新判断派工。等待期间不调用模型。用户接管即交还桌面，交回后先由原主责核已执行动作，再按原事件确认可用性。
- 暂停跨进程保留，禁止新领取和新模型调用，允许已有动作交回。对登记中断、超时、忙锁和未知状态先查原进程、原目标、操作版本与文件，不自动删除锁。暂停状态下，确需撤销尚未领取的本次操作时，将 `status` 中相同的 `id`、`owner`、`operation` 三项作为 JSON 传给 `node scripts/task-host.mjs cancel`。正常运行中怀疑重复时同样三项传给 `node scripts/task-host.mjs recheck`，核已完成原件，不能代替必要复测。原结果不明就交给唯一主责。
- 中断处置用 `node scripts/task-host.mjs recover < "$review"`。传原事件 `id`、`owner`、`revision`、`attemptId`（状态中的 `attempt`）与 `outcome`。原执行者已停且有可核产物时用 `completed` 和原回执 `receiptSha256`，只补记。无证据用 `unknown` 保留冻结。撤销或换版用 `revoked` 或 `changed`。确认未开始且仍有许可才可用 `not-started`，另传 `authorized: true`。先把这些字段和 `head` 写在同一受限配置目录内的 `review-<尝试编号>.json`，再将其字节摘要作为 `receiptSha256` 加入命令输入。工具仍拒绝有启动记录的重试。
- 恢复前核仍有效的原授权、在途进程和版本。执行 `node scripts/task-host.mjs resume` 会立即检查并可能启动一项，无关冻结事项保持原状。不要为已发送、安装或结果未知的操作构造新请求。

**停用** 在暂停并交回所有在途操作后执行。到期与工作完成阻止新增派发，系统定时唤醒仍须由原管理方卸载。下列操作撤销本次尚未领取的等待，保留原件和完成记录。先核 `active: false`、无在途、待办已撤归属及曾加载的服务已卸载、无残留 plist，再读回 `task-followup.mjs show`。有未核认领时 `disable` 可能只进入暂停，`task-followup.mjs pause` 也不能停宿主。手工模式不接触系统服务。仍有认领、未核实结果或系统正在执行时，先对账，不能强退。

```sh
node scripts/task-host.mjs disable
node scripts/task-host.mjs status
node scripts/task-followup.mjs show
```

**换版或回退** 核实本次已停、无在途后用 `node scripts/task-host.mjs retire` 封存旧配置。在受审版本重新查 `show`，核原任务和当前授权后再配置。活动委托使用版本 3 的游标阻止旧工具同时写入。安全停用时回到版本 2。不能读回时保持冻结，以原件交接，不覆盖游标。对旧客户端、手工 GitHub 操作、其他机器和原专属会话，没有跨入口的自动阻断保证。

**交回尚未完成的只读观察** 仅当原 `observe` 从未查询或原件明确为 `pending`，且没有执行尝试、终态、待复核问题或待补记录时使用。逐目标核对，已有新版等待或其他主责接手时保留旧项的撤销状态。先保留原输入与停用前的 `id`、`owner`、`operation`，核完上述停用条件，再核 `retire` 返回的 `retired` 摘要和 `eligible` 中对应的原始字段。由主责核当前许可，确定唯一接收者后执行 `node scripts/task-host.mjs handoff < "$review"`。受限 JSON 含上述四个值、完整原事件 `input`、经确认的 `authorized: true` 和以下一种去向。此操作只处理一条原登记，保留原撤销记录，不查远端，不代为派工。

- `to: "foreground"` 要求没有其他配置。用 `task-followup.mjs show` 核原等待已归前台，再由原主责查漏。
- `to: "host"` 须另有新委托，先按同一目标与意图配置，再在交回输入加新 `grant`。交回后等待仍撤销。只有原主责已交回且获准单独 `enable` 才会恢复。已执行、已查到结果或状态不明时核原件，禁止借交回重新登记。
