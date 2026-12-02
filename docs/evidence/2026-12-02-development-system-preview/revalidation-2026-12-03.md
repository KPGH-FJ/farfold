# P15 限域复验记录（2026-12-03）

在 macOS 27.0（26A425）arm64 上用正式 Farfold 0.1.7 和 Qoder 1.1.104 操作。安装候选为 `514f6c3d3dd0c85caaadd76adcbf83d6411871c1`，源码树为 `8bb16284037ebd4887c32d0ff6e460c80f8f179a`。封存前后读回同一正式进程、二进制摘要和签名 CDHash。

- 二进制 SHA-256 为 `492ec4d56a5071f23b25ac52f1beec4909e20c6ccb04b804b17d318aaa10f2dc`。
- 签名 CDHash 为 `4ee4024702364f79e4e90730e250429cc572517c`。
- 2,768 项冻结输入的清单 SHA-256 为 `e696f04708a2b6d839060c2eebaa0a63542a8a66b0cc2db6e194aef63c0f6909`。打包自然退出 0。

## 操作和读回

从「所有对话」进入归属已核对的空闲测试样本。通过系统选择器打开自有正常 Markdown，查看排版后切换原文，再选自有无效 UTF-8 文件。关闭内容栏并回到「所有对话」。两轮都复用 12 月 2 日试点的合成文件字节，期间没有发送消息、更换模型、重启或换装。 [样本生成说明](README.md)

| 场景             | 观察结果                                                           |
| ---------------- | ------------------------------------------------------------------ |
| Markdown 排版    | 完整读取 26 个节点，测试标题出现在标题节点。                       |
| 同文件原文       | 切换后完整读取 31 个节点，包含原始 `#` 和测试标题。                |
| 无效 UTF-8       | 完整读取 21 个节点，界面显示无法作为文字预览的专用提示。           |
| 异常后的两个退路 | 「完整文件另存为…」和「用默认应用打开」均处于启用状态。            |
| 上一文件内容     | 当前无效文件名和提示可见，同一完整内容栏子树中没有读到旧标题标记。 |

[桌面读回摘录](desktop-readback-2026-12-03.public.jsonl)和[导航读回摘录](library-navigation-2026-12-03.public.jsonl)按原动作顺序保留与判断有关的字段。摘录省略进程身份、具体时间和对话标记。文件摘要与原始记录分别列在下表。

## 封存与验证

首次复验取得相同的五项观察。独立复核指出摘录还含未实测的代码、HTML 和渲染失败。保留首次封存，随后在同一候选上重新操作两条路径。窄范围案例 `local-markdown-invalid-utf8-preview` 使用 `AC-PREVIEW-01` 的 `Markdown` 和 `清除旧成功状态并给退路` 两处摘录。有效要求来源 SHA-256 为 `731e81bfed17702b649f70a8daf2aa389c3ff0a66c90d79f5d952454867700a4`。封存开始、结束和回执机械验核成功。限域安装分项通过，实际另存、外部打开、代码、HTML、渲染失败、版本刷新、超限和其他权限条件仍未观察。 [独立复核](independent-review-2026-12-03.md) · [适用规格](../../specs/file-preview.md#ac-preview-01)

| 文件                     | SHA-256                                                            |
| ------------------------ | ------------------------------------------------------------------ |
| 窄范围原始回执           | `bd919f9ebfb4d7cf69a7d9a339caef4519d3f00441394d99f2a5f9fe2b153d2f` |
| 窄范围原始 manifest      | `ba5f533ed54e9b6206716a2a6bbc80a42a780faa2eaac0cc794e6f94e38349cd` |
| 窄范围原始案例           | `05974c6b2c26b306a73a85cfaa4967edc5035317de4dd1e0c01148804afc8d08` |
| 原始桌面读回             | `89bf0333cb587192ec2a2e03ac775c4d2a383014e6b2a9283c0f1e09614f18c6` |
| 公开桌面摘录             | `eb729e1594386d6711d3ec982aaf062a74215248be75787659b7545db776dfaf` |
| 原始导航读回             | `7bea0cb377507e0ab1bb15ba63653986a097e1140f61b40c08daf6cf17fd594a` |
| 公开导航摘录             | `aff99a3b502e4b8c59751f76fe050535db3c07b89aa126c52b51e101625baaa1` |
| 摘录偏宽的首次复验原回执 | `e91732670dc108ce3362aafe979f43e89bffe69672a688df9f585f90dcea44db` |

非公开原件按原封存留在本机。远端当前来源摘要为 `bad7ec895a484dc4f644ab93bf961e20b948c2bc588592a67f453c729e572e98`。它使用远端候选保留的共同条件、引用说明和产品契约。本机封存用于复核当时正式候选观察。若需用作远端候选的交付凭据，应按远端实际条件重新核对和封存。

## 可从远端复现的观察器检查

受控读取错误或截断可让旧遍历规则漏掉存在的标记。新规则要求当前视图和完整读回，覆盖子项读取失败、节点与深度上限、可选字段缺失、异常类型及完整快照有无标记。观察不足会保留诊断并停止布尔封存。 [观察器](../../../scripts/observe-file-preview.swift) · [回归](../../../scripts/observe-file-preview.test.swift)

```sh
swiftc -typecheck scripts/observe-file-preview.swift
test_dir=$(mktemp -d)
swiftc -D FARFOLD_CAPTURE_TEST scripts/observe-file-preview.swift scripts/observe-file-preview.test.swift -o "$test_dir/preview-test"
"$test_dir/preview-test"
```
