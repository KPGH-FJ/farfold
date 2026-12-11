# P01 正式版准备稿、附件及存储边界

## 正式安装操作

2026-12-11，北京时间 12:06:20 至 12:32:25。唯一正式安装 `/Applications/Farfold.app` 为 0.1.7，macOS arm64，源码 `623dca8205a48934708d5eb477e7a1bfce857118`，与[状态页安装原件](../../status.md#当前结论)核合。使用原生窗口、系统文件选择器及辅助功能树，按 [AC-REQUEST-06](../../specs/request-control.md#ac-request-06) 操作。独立核对读回原件、退出进程、二进制摘要及回执范围。

| 时间        | 自主操作                                                                                                                       | 实际读回                                                                                                                                                                         |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 12:16       | 用自有目录和文字，准备 OpenCode 2.4.3 及原已存 Xiaomi / mimo-v2.6-flash，打开设置再返回。                                      | 原文字、目录和原服务选项保留，发送入口可用。                                                                                                                                     |
| 12:18–12:20 | 保存并退出，核对 PID 63697 结束，冷开 PID 65020。                                                                              | 原文字、目录和具体服务、模型保持。冷开提示检查模型设置，打开选择器确认原选项后发送入口恢复可用。                                                                                 |
| 12:22–12:29 | 添加自有本地文本文件，保存退出 PID 65020。将该文件临时改名后冷开 PID 65501，明确核对，选择稍后处理，再恢复同一文件并重新核对。 | 正文和附件引用读回。文件缺失时提示「无法读取“p01-proof.txt”，请取消勾选或重新选择附件。」稍后处理保留两者。恢复原文件并比对 SHA-256 后，界面提示「附件已核对，已保留你的选择。」 |
| 12:31–12:32 | 再次正常退出，PID 66279 冷开。核对自有文件、当前用户及应用进程归属后，临时撤去文件读取权限，再恢复 `0644`。                    | 核对时文件明确不可读，恢复原权限且摘要保持后再次核对成功。冷开前后的原文字、附件和对话数保持。                                                                                   |

对话数始终为 446。未操作发送。限定时段的四份协议诊断共 69 行可解析记录，匹配四个 `initialize` 和四个 `session/new`，零出站 `session/prompt`。准备连接产生的协议事件与模型请求分别记录。已有工作位置未知结果此前已收口为可安全退出，退出前按原有保护核对，原标记字节保持。最后一轮保留自有草稿及已恢复权限的附件。

正式回执使用 `record-installed-case.mjs` 封存四次同进程读回。进程切换由正常退出的原生窗口以及相邻正式进程读回交叉确认。权限负例另有操作中的不可读断言，独立复核检查恢复后的文件为同一用户的普通文件。首次采证发现随应用交付的浏览器辅助程序与主应用共享可执行文件，导致程序数量误报。采证入口现在以实际启动模式区分两个辅助入口，核对真正应用的 PID 和 inode，无法确认时拒绝出回执。8 项定向测试及实际正式进程复检通过。

## 存储验证

当前主线 `03d8eb719` 的 16 组定向回归共 191 例通过，覆盖附件格式和归属、草稿保存回执、待发和未知状态的保护。两组可从仓库根分别复跑。

```sh
corepack pnpm test src/runtime/draft_storage.failure.test.ts src/runtime/draft_storage.recovery.test.ts src/runtime/draft_attachments.test.ts src/runtime/draft_attachment_delivery.test.ts src/runtime/docx_draft_integration.test.ts src/runtime/pdf_draft_integration.test.ts src/runtime/xlsx_draft_integration.test.ts src/runtime/composer_attachment_import.ownership.test.ts src/runtime/sessions.history-queue-recovery.test.ts src/runtime/new_conversation.sqlite.test.ts src/runtime/storage_restore.current-drafts.test.ts
corepack pnpm test src/runtime/attachment_review.test.ts src/runtime/docx_attachment_review.test.ts src/components/Composer.attachments.test.tsx src/runtime/draft_storage.receipt.test.ts src/runtime/draft_preservation.overlap.test.ts
```

- [实际 SQLite 忙锁用例](../../../src/runtime/new_conversation.sqlite.test.ts)使用独立 WAL 库，获得错误码 5。失败后冷读原快照与相邻草稿，未知操作保持，明确重试只更新自有记录。
- 另在系统临时目录中的 `0700` WAL 库实测 SQLite 3.51.3 写满和只读，分别取得错误码 13 和 8。写满后用新只读连接冷读，原值和相邻记录保持。只读写入失败后，同一连接再次读回两条原记录。恢复可写后，显式重试只改目标行，重新冷读匹配。临时库已移除。安装资料目录未用于故障注入。
- [同源码相关 Rust 回归](https://github.com/KPGH-FJ/farfold/actions/runs/48703526614)覆盖容量不足、只读回执及附件再次核对。[旧正式保存失败回执](../2026-11-07-stage1-formal-acceptance/storage-failure-installed.json)保留该样本的已验证范围。本次未重现正式数据的实际容量耗尽、只读或故障后的未知落盘。

## 覆盖范围与证据

正式应用证据适用于自有未发文字和一个本地文本附件的正常冷开、文件缺失及读权限变化。突发退出、其他附件类型、暂停待发及真实模型请求仍按原条件追踪。未增加 S1–S8 整项验收通过数，P01 保持开放。[P01 当前状态](../../status.md#p01) · [研发日报](https://chatgpt.com/space/page_13808ef153d481919c3370054a5bcf85)

公开仓库只保留[脱敏回执摘要](summary.json)。完整窗口树和封存回执留在本机专用的受限证据目录，可能含正式版侧栏信息。摘要包含对应原件压缩包的校验值。
