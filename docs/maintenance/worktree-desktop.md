# macOS 工作树桌面验证

在 macOS arm64 的图形会话中，从待测 Git 工作树构建并运行 Farfold。Agent 按验收场景操作真实 Tauri 窗口，用系统辅助功能读取结果，并在同一候选上取原生窗口截图。本入口适用于离线的自有测试资料。

## 构建和运行

在待测工作树中安装项目锁定的前端依赖，并确认构建空间充足。检查项、适用场景和授权仍从 `corepack pnpm docs:task <编号>` 进入。

```sh
node scripts/worktree-desktop.mjs preflight
node scripts/worktree-desktop.mjs build
```

`preflight` 读回系统现有的辅助功能、截屏权限和显示会话状态。缺少必要能力时记录环境阻断。`build` 结束输出本次私有目录。构建前后核对应用源码输入，写入 Git 提交、源码输入摘要、二进制摘要、应用版本、工作树对应的窗口标题和环境。编译产物固定在当前工作树的 `src-tauri/target`，拒绝借链接写入其他工作树。2026-12-11 的桌面试运行使用经协调的既有编译缓存，应用运行仍使用私有目录。随后封闭跨工作树编译目录，已验证目录约束的负例。本机剩余空间不足以完整重编一份全新的发布缓存。

隔离 `build` 和含前端构建的 `scripts/delivery-check.mjs` 会在编译前检查五个协议夹具，列出缺失路径。稀疏工作树按报错核对同一提交和本地改动，只补缺失的输入。macOS 构建前核对输出卷余量、同卷写入和既有同类构建峰值。低于 20 GiB 时建议错开冷编，低于 10 GiB 时先复核缓存、换页和回执所需空间。两档只作提醒。[#184 的隔离构建](../evidence/2026-12-12-conversation-reading-position/README.md#研发投入与交付)遇到 LLVM 写满，同期系统换页新增 768 MiB。另一次本机稳定检查开始时约余 1.98 GiB，Rust 归档写入失败。阶段前后余量会漏掉峰值，安全冷编最低容量仍未知。

macOS 上，`delivery-check.mjs` 只为 `cargo test` 子进程移除继承的 `GIT_CONFIG_COUNT` 和编号键值，保留其余 Git 保护。客户端重启后先核对原进程、日志和回执，避免重复启动。含 `pending` 的回执保留已完成阶段、耗时与余量，当前阶段结果未知。按同一候选和输入核实可复用的排障证据，交付仍须取得适用的完整回执。

用实际输出替换下例的 `$case_dir`。自动场景自行启动两次应用，每次操作都核对本轮启动返回的唯一编号和 PID。手动验证可在一个终端运行 `start`，另一个终端调用 `ax`。候选由 PID、已载入程序的文件身份及窗口标题共同识别。针对页面切换、点击或录入，每次先读当前 AX 状态，再选择唯一且可见的控件。输入纯文本每次最多 200 个字符。

```sh
# 自动验证 P01 的纯文字草稿原生桌面场景
node scripts/worktree-desktop-p01.mjs "$case_dir"

# 自行操作其他适用场景，第一行在单独终端运行
node scripts/worktree-desktop.mjs start "$case_dir"
node scripts/worktree-desktop.mjs ax "$case_dir" tree
node scripts/worktree-desktop.mjs ax "$case_dir" type AXTextArea 对话内容 'Owned synthetic draft'
node scripts/worktree-desktop.mjs ax "$case_dir" press AXButton 设置
node scripts/worktree-desktop.mjs ax "$case_dir" tree
node scripts/worktree-desktop.mjs ax "$case_dir" capture settings.png
node scripts/worktree-desktop.mjs ax "$case_dir" quit
```

`quit` 用应用菜单的正常退出快捷键。保存完成后看退出码和旧进程结束，再用同一目录 `start` 做冷态复查。关注 `candidate.json`、`process-*.json`、`exit-*.json`、`runtime-*.log`、`home/Library/Logs/Farfold` 及场景 AX 读回。`worktree-desktop-p01.mjs` 另写 `p01-evidence.json`，包含场景、实际动作、逐次进程、证据文件及未覆盖范围。遇到异常按当时 AX、日志和退出记录判断，观察不足时继续补证或记录阻断。归档仅保留任务相关合成样本及必要的可公开摘要，私有原件随既有 Evidence 入口交独立复核。

同一场景可以使用各自空白私有数据库重复采样。回执包含启动到可输入、逐字输入读回、设置往返、保存退出和恢复的单调时钟读数，以及已确认 Farfold 主进程的两次 CPU/RSS 点读数。耗时包含控制脚本和 AX 轮询，主进程读数的适用范围见回执。比较时使用相同脚本、样本和负载，另外记录第三方 Agent、模型和 WebKit 服务的实际读数。 [首批五轮基线](../evidence/2026-12-11-infra-baseline/README.md)

## 隔离与验收范围

| 对象                   | 测试约束与核对方式                                                                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 进程和应用身份         | Tauri 2.11.5 沿用 `ai.farfold.desktop`，以无包可执行文件运行。窗口标题显示工作树标识。启动时读回二进制摘要，操作时核对精确进程及窗口。正常退出有独立退出记录。                                                |
| 数据库、临时文件和日志 | Farfold 进程仅使用本次私有目录内的 `home`、`temp` 和合成工作目录 `fixture`。SQLite 和日常日志位于该次私有 `home`。系统沙盒拒绝其他运行目录及真实用户目录的数据读取，并限制写入位置。                          |
| WebView 存储和端口     | 使用 Tauri 非持久 WebView，前端资源嵌入候选进程。沙盒限制 Farfold 进程的网络和本地监听，禁止连接、创建或删除共享临时目录中的 Unix 套接字。真实网站、系统 WebKit 网络辅助进程与 WebView 持久化另行按场景取证。 |
| 凭据和外部进程         | 仅为 Farfold 指定本次临时主目录。运行环境不继承用户配置或密钥，应用不得衍生子进程，`security` 命令和系统钥匙串服务受限。受控测试不启动外部 Agent。                                                            |
| 正式项目与数据         | 不生成或安装第二份 `.app`。正式 `tauri.conf.json`、Rust/JS 依赖和 capability 配置沿原路径。驱动脚本在应用进程之外调用 macOS AX、Quartz 和窗口截图工具。                                                       |

本入口面向受信任的 Farfold 候选和自有样本，范围限 macOS arm64 图形会话。不同候选的进程和数据可独立，但需要获得前台焦点的键盘操作和截图在同一桌面上错峰。运行沙盒兼容性变化时，先跑下列负例，再做一次真实候选验证。

```sh
corepack pnpm exec vitest run scripts/worktree-desktop.test.mjs
```

负例使用本地合成探针核对自身目录可写、同级候选读取及写入受阻、应用进程无法改写观察材料、回环监听受阻、`security` 命令无法启动。另使用本机合成监听器确认，受控进程从 `/tmp` 路径无法连接、创建或删除私有目录外的 Unix 套接字。工程测试通过、浏览器渲染或 IPC mock、受控真实 Tauri 桌面、唯一正式安装版、真实第三方 Agent 使用分别按实际范围归档。这里的观察进入现有项目 Evidence 和 PR 摘要。需要正式安装版证据的任务继续使用[正式应用回执](../development-delivery.md#正式应用回执)。

## 参考实现与本机验证

| 参考                                                                                                                                                    | 采用方式                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 实际验证与适用范围                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [OpenAI Harness Engineering](https://openai.com/index/harness-engineering/)                                                                             | 每个工作树构建带身份的候选，Agent 从 UI 状态、截图和现有应用日志判断。                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 通过 [P01 桌面场景](../specs/request-control.md#ac-request-05)验证设置往返、应用正常退出和冷恢复。使用原生 AX 和文件日志。                                                                                                                                   |
| [Tauri WebDriver](https://v2.tauri.app/develop/tests/webdriver/)与 [WebdriverIO 插件说明](https://webdriver.io/docs/desktop-testing/tauri/plugin-setup) | 核对 `@wdio/tauri-service` 1.5.1、[嵌入式监听器](https://github.com/webdriverio/desktop-mobile/blob/00272500947b54dd8aab6afa364c4aedc3ae3da5/packages/tauri-plugin-webdriver/src/server/mod.rs)、[测试应用注册逻辑](https://github.com/webdriverio/desktop-mobile/blob/00272500947b54dd8aab6afa364c4aedc3ae3da5/fixtures/e2e-apps/tauri/src-tauri/src/main.rs)和[元素操作端到端测试](https://github.com/webdriverio/desktop-mobile/blob/00272500947b54dd8aab6afa364c4aedc3ae3da5/e2e/test/tauri/element-helpers.embedded.spec.ts)。 | WebdriverIO 的 macOS 嵌入驱动以回环 HTTP 服务驱动 WebView，并可另接 IPC mock 插件。此次要验证原生窗口与应用菜单的真实退出，选用外部 AX。正式配置及发布依赖没有 WDIO 监听器、插件、全局 Tauri API 或测试 capability。正常发布依赖图和已装二进制做过相应核对。 |
| [Anthropic 长程 Agent 实践](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents)                                             | 固定一个可重跑的端到端场景、初始状态和可读的运行回执。                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | P01 入口先确认空白且未发送的画面，逐步取证。使用 Farfold 既有 Spec、状态和 Evidence 链接。                                                                                                                                                                   |
| 本机 Computer Use 和 macOS 系统能力                                                                                                                     | 实际探测 Computer Use 清单及 Swift AX、Quartz 权限。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Computer Use 返回 `-10005`，未能取得原生应用清单。本机 AX、窗口捕获与图形会话均可用，完成了同一 Tauri 候选的操作流程。                                                                                                                                       |
