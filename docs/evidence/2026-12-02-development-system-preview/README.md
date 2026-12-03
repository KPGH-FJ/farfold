# 正式版文件预览试点

2026-12-02 23:26，macOS 27.0（26A425）arm64 上的 Farfold 0.1.7。唯一正式应用运行候选 `fd2bfd99385c0573efcd0a541e72b3a87ace3312`，可执行文件 SHA-256 `3b380e288182c05966d5be2e6a1619cdf3ce71b3bb6dcc8553cd1dcc3c04255c`，CDHash `a68b79d5ac85ef54c2ce1d2ffee9abfd215d86a9`。已打开窗口的标题与自有 Qoder 1.1.104 已完成样本核合。 本机样本原件 `qoder-explicit-history-location-2026-12-02.json` 的 SHA-256 为 `46b3d1388a2c67608aface11ef2238d3c0d21b9bf8a87662cd75d470bdd391c2`。

## 实际操作与读回

从该样本的正常内容栏进入「文件与输出」，使用系统选择器分别打开两个自有文件。Swift 通过 macOS 辅助功能检查目标应用、进程、对话和控件，依据界面读回产生布尔观察和紧凑原始记录。选择器输入仅用于这两个文件。既有对话继续停留在原样本，结束时核实内容栏已收起。操作未触发发送、新建对话、重装或退出。 [有效要求](../../specs/file-preview.md#ac-preview-01) · [执行器](../../../scripts/observe-file-preview.swift) · [实际读回摘录](native-readback.jsonl)

| 场景                | 预期                         | 实际                                                                        |
| ------------------- | ---------------------------- | --------------------------------------------------------------------------- |
| UTF-8 Markdown 排版 | 所选文件显示识别标题         | `p15-valid.md` 的 `FF_P15_MARKDOWN_20261202` 出现在标题节点。               |
| 同一文件原文        | 切到原文后读到 Markdown 标记 | 点击「原文」后读到 `# FF_P15_MARKDOWN_20261202`。                           |
| 无效编码            | 显示针对文字预览的失败原因   | `p15-invalid.md` 显示「此文件无法作为文字预览，请另存或使用其他应用打开」。 |
| 失败退路            | 提供启用的后续操作           | 「完整文件另存为…」和「用默认应用打开」均为启用控件，本轮未执行另存或打开。 |
| 旧内容              | 失败后清除上一文件的成功内容 | 失败状态的可访问界面未见上一文件标题标记。                                  |

封存后的 `corepack pnpm acceptance:check` 自然退出 0，一个安装版案例的五项观察均符合记录前的预期。没有前轮聊天的新 Agent 从 DEV-01 检查点接手，执行 `node scripts/verify-feature.mjs DEV-01 --receipt output/2026-12-02-p15-preview-confirmed/receipt.json` 得到退出码 0，独立核对了正式候选、来源摘要和原始界面读回。此次覆盖本地 Markdown 排版、原文及一个无效 UTF-8 文件。纯文字、代码、HTML、版本刷新、其他错误与容量条件仍按原要求分项记录。

## 读回定位修复

首次原生操作选中有效文件后，观察器只查找普通按钮，遗漏了系统以复选框角色呈现的「原文」和「排版」。修正为根据控件可操作能力定位后，实际读到了排版、原文和异常提示。首个封存回执仍失败，原因是把退路标签写成了「另存为…」，与当前界面实际用语不符。该回执重跑验证自然退出 1，保留当时的四项满足与一项观察错误。修正标签后用同一候选和两个自有样本重新执行，两个启用的退路均得到读回。未改动产品源码或预期条件。 [首次封存读回摘录](first-sealed-readback.jsonl)

## 本机复核入口

正式回执和运行原件保留在采集工作区。此次使用的文件可用下列字节重建。执行新一轮时，先确保现有窗口为任务自有的测试对话，在新的目录中创建案例描述，并使用本轮安装身份、候选与实际 Qoder 程序版本。五个布尔观察键为 `rendered-markdown`、`markdown-source`、`invalid-utf8-rejected`、`fallback-offered` 和 `stale-preview-hidden`。本轮使用 AC-PREVIEW-01 的 Markdown 和错误退路条件摘录。 [观察格式](../../development-delivery.md#正式应用回执)

```python
from pathlib import Path

Path("p15-valid.md").write_bytes(b"# FF_P15_MARKDOWN_20261202\n\nOwned Markdown test.\n")
Path("p15-invalid.md").write_bytes(b"# FF_P15_INVALID_20261202\n\x80\xff\n")
```

```sh
node scripts/observe-installed-app.mjs
node scripts/record-installed-case.mjs begin "$RUN_DIR" "$CASE_FILE"
swift scripts/observe-file-preview.swift "$FARFOLD_PID" "$OWNED_THREAD_MARKER" "$FIXTURE_DIR" p15-valid.md p15-invalid.md > "$UI_JSON"
node scripts/record-installed-case.mjs finish "$RUN_DIR" "$UI_JSON"
corepack pnpm acceptance:check "$RUN_DIR/receipt.json"
swiftc -typecheck scripts/observe-file-preview.swift
```

共享读回摘录省略进程号和测试对话定位标记。下表列出本机历史采集原件的摘要。重新采集时以当前任务入口解析的条件为准。 [本地跨进程验证摘要](runner-summary.json)

本机记录封存在原验证工作区的共同要求下。本次提交沿用远端主线的共同要求，核验时解析出的来源摘要为 `0ef77ad57c1e61b820a033a3e234d63ec94eda8b701a422bbd7e9eff24380a43`。本机记录在这里作为历史观察，供核对实际行为。

| 原件                                                   | SHA-256                                                            |
| ------------------------------------------------------ | ------------------------------------------------------------------ |
| `output/2026-12-02-p15-preview-confirmed/receipt.json` | `05517887e0289607396ef5c689b09d31c53c98de7018f6d38cd567a8ccb34c29` |
| `output/2026-12-02-p15-preview-run/receipt.json`       | `d849178bd60fa56f7755e875172e9fa306b01efdaa34c5272784930679684042` |
| `p15-valid.md`                                         | `5c8fd9a4a6cb499efb064aa62c13e7869bf38e0ccd4a551bd41300b05e0b656c` |
| `p15-invalid.md`                                       | `339677d91c20876a965a607c42748aeead619f31949afd02c8a301c292961230` |
| `case.json`                                            | `9e531f52acf02cb36bc46270dc720a137b425bd32b9ab9e54367a948dac5a90a` |
| `observe-file-preview.swift` 执行时内容                | `63829b0846b214954f7450369c7f716c987fb442b42398fbeb575af9d88b9ae8` |
| 生效要求来源                                           | `886389b17e61981992829a66a08823854c91e59e5898b63bba01b144a1a95c77` |

[12 月 3 日整改后的限域复验与独立复核入口](independent-review-2026-12-03.md)。本页保留 12 月 2 日试点当时的结果。

[12 月 3 日同源复验与独立复核](dev01-source-locked-review-2026-12-03.md)。
