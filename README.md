# Farfold

Farfold 是面向个人用户的多 Agent 桌面工作台。用同一套界面写作、编程、阅读、切换任务、处理审批和查看成果。Agent 通过官方接口负责推理、执行、认证、模型和历史。Farfold 负责交互、任务归属与恢复。

**接手先读[唯一活动计划](plans/agent-access.md#当前接续)和[工作约定](AGENTS.md)**。在[当前结论](docs/status.md#当前结论)核对主线、候选和试用版本，再判断哪些操作获准。以下是导航和环境说明。

- [产品契约](PRODUCT.md)规定每个拟开放平台的四项内测目标，包括指定 7 家逐家通过（7/7）、共用工作台、[算力聚合与分发](docs/specs/compute-resources.md)和[智能路由](docs/specs/compute-routing.md)。这些是交付要求，已恢复这四项的研发和工程验证。[目录中的 21 家](docs/agent-first-release.md#当前保留的-21-项)需逐路径区别已登记、已验证可用与推荐。
- [内部使用说明](INTERNAL-USE.md)介绍操作与数据位置。[源码架构](docs/architecture.md)说明共用层、原生模块和数据流。
- [按场景查要求与证据](docs/README.md#按任务读取)，例如 `corepack pnpm docs:task ARCH-34 --read-only`。[研发交付](docs/development-delivery.md)说明工程检查、实机、独立复核和审批。

## 版本与环境

从 [package.json](package.json)、[Rust 包](src-tauri/Cargo.toml)和 [Tauri 配置](src-tauri/tauri.conf.json)核对当前候选版本。macOS Apple Silicon 的内部应用与 [Windows 当前用户安装程序](src-tauri/tauri.windows.conf.json)分开核验。版本号相同也须核构建提交与实际运行程序。未开放公开下载与自动更新。

项目使用 Node、Corepack 和锁定的 pnpm 9.15.0。按[工作树接手步骤](AGENTS.md#协作和交付)核验后，以 `corepack pnpm install --frozen-lockfile` 安装锁定依赖。`corepack pnpm docs:check` 只核文档结构。原生开发另需 Rust，Mac 需 Xcode Command Line Tools，Windows 需 MSVC、Windows SDK 和 WebView2。

获准桌面验证后按[隔离手册](docs/maintenance/worktree-desktop.md)操作。普通开发模式与正式应用标识相同，可能使用正式数据。前端构建不会生成安装回执。内部打包、替换及验收见[正式应用回执](docs/development-delivery.md#正式应用回执)。
