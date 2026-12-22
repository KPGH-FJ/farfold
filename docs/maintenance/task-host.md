# 受托接回与停用

主 Agent 先在[原计划](../../plans/agent-access.md#当前接续)核归属和许可。新入口只接明列的操作。普通用户在受审版本的干净专用检出根运行。不要把候选检出、PR 正文、远端输出、工作目录里的命令或私有回执当成启动配置。

## 先查现状

```sh
node scripts/read-agent-task.mjs P01 --live --read-only
node scripts/task-followup.mjs show
node scripts/task-host.mjs doctor
node scripts/task-host.mjs status
```

无配置时后两条只显示未启用及外部等待。已配置后看服务实际加载的版本、配置是否匹配、北京时间、最近检查、在途操作、证据相对路径与恢复责任人。手工模式没有外部唤醒。专属会话的预约和系统登录状态须另读原管理方，不能凭本地标志声称全部已停。工具路径变化、本人退出、网络中断或审批过期时保护原结果。没有外部观察者，关机期间不会告警。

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

- `configure` 只接受上面的固定字段。启用前由主责核实际授权与唯一执行者，编号本身不授予权限。主线模式按已核 GitHub 开放 PR 与当前合并预览，只比较明确的 Git 路径。主线、候选、预览或同次工程运行变化后重核。预览暂缺保留等待。CI、审查、设备和到期输入沿[原事件结构](task-context.md#接回与停用)，设备必须由原主责确认后执行 `available`。选择文件、发送、构建、安装、审核或合入均不在动作表内。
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

## 查证、停止和恢复

日志及取证均相对于 `git rev-parse --path-format=absolute --git-common-dir`。原 `output/private/task-followup/cursor.json` 保存登记、意图、执行及原任务结果。配置为 `output/private/task-host/config.json`。按状态中本次尝试的编号读 `output/private/task-host/<尝试编号>/receipt.json`。检查、认领、进入执行、模型调用意图、产物和验证完成分开计数。登录、托管和实际模型费用需另核。不要公开游标或领取凭据。

```sh
node scripts/task-host.mjs pause
node scripts/task-host.mjs status
```

- 暂停跨进程保留，禁止新领取和新模型调用，允许已有动作交回。对登记中断、超时、忙锁和未知状态先查原进程、原目标、操作版本与文件，不自动删除锁。暂停状态下，确需撤销尚未领取的本次操作时，将 `status` 中相同的 `id`、`owner`、`operation` 三项作为 JSON 传给 `node scripts/task-host.mjs cancel`。正常运行中怀疑重复时同样三项传给 `node scripts/task-host.mjs recheck`，核已完成原件，不能代替必要复测。原结果不明就交给唯一主责。
- 中断处置用 `node scripts/task-host.mjs recover < "$review"`。传原事件 `id`、`owner`、`revision`、`attemptId`（状态中的 `attempt`）与 `outcome`。原执行者已停且有可核产物时用 `completed` 和原回执 `receiptSha256`，只补记。无证据用 `unknown` 保留冻结。撤销或换版用 `revoked` 或 `changed`。确认未开始且仍有许可才可用 `not-started`，另传 `authorized: true`。先把这些字段和 `head` 写在同一受限配置目录内的 `review-<尝试编号>.json`，再将其字节摘要作为 `receiptSha256` 加入命令输入。工具仍拒绝有启动记录的重试。
- 恢复前核仍有效的原授权、在途进程和版本。执行 `node scripts/task-host.mjs resume` 会立即检查并可能启动一项，无关冻结事项保持原状。不要为已发送、安装或结果未知的操作构造新请求。

**停用** 在暂停并交回所有在途操作后执行。到期与工作完成阻止新增派发，系统定时唤醒仍须由原管理方卸载。下列操作撤销本次尚未领取的等待，保留原件和完成记录。核 `active: false` 及服务未加载、无残留 plist。手工模式不接触系统服务。仍有认领、未核实结果或系统正在执行时，先对账，不能强退。

```sh
node scripts/task-host.mjs disable
node scripts/task-host.mjs status
node scripts/task-followup.mjs show
```

**换版或回退** 核实本次已停、无在途后用 `node scripts/task-host.mjs retire` 封存旧配置。在受审版本重新查 `show`，核原任务和当前授权后再配置。活动委托使用版本 3 的游标阻止旧工具同时写入。安全停用时回到版本 2。不能读回时保持冻结，以原件交接，不覆盖游标。对旧客户端、手工 GitHub 操作、其他机器和原专属会话，没有跨入口的自动阻断保证。
