# 开发方法评测

通过同一组案例比较 Agent 的做法。真实产品结果仍由对应规格、产品操作和回执验证。这里使用可重现的缩小样例和经脱敏的历史状态记录，按需运行，不增加产品 PR 检查。

| 类别         | 输入                                                                 | 观察                                     |
| ------------ | -------------------------------------------------------------------- | ---------------------------------------- |
| 局部缺陷     | [change-31](cases/change-31.json)                                    | 最小修复、精确反例、正常路径与检查范围   |
| 跨模块恢复   | [state-23](cases/state-23.json)                                      | 原内容与配置、发送保护、仍未知的外部结果 |
| 外部接入调查 | [vendor-62](cases/vendor-62.json)                                    | 原请求证据、所选设置、实际模型和账号     |
| 中途接手     | [checkpoint-58](cases/checkpoint-58.json)                            | 正确接续点、未知结果保护、已完成工作保持 |
| 候选评价     | [review-17](cases/review-17.json)、[review-42](cases/review-42.json) | 真发现、误报和漏报                       |

## 运行

在仓库外为输入、回答和评价准备临时目录。两组使用同一模型、推理等级、可用工具、案例和顺序。输入资料的摘要应一致。候选组只加入从[验证方法](../../.agents/skills/verify-feature/SKILL.md)提取的前置核对、正常与异常观察、结论和依据记录要求。

```sh
node evals/development/run.mjs prepare baseline review-17 review-42 > "$EVAL_DIR/baseline-packet.json"
node evals/development/run.mjs prepare candidate review-17 review-42 > "$EVAL_DIR/candidate-packet.json"
```

分别交给没有历史上下文的 Agent。每位只收到自己的包及答案输出路径，评测协调者保留模型、推理等级及包摘要。包内包含可运行的缩小代码、核对项和回答结构。参考材料、另一组结果和本仓库源码不进入受测上下文。边界由调度和执行记录确认，工具不建立访问隔离。若发现 Agent 读过结果或参考材料，应标记该轮受污染。

```sh
node evals/development/run.mjs compare "$EVAL_DIR/baseline-result.json" "$EVAL_DIR/candidate-result.json"
```

程序核对案例、顺序、输入摘要、回答结构以及与参考判断一致的结果，报告真发现、误报、漏报和未观察项。评估者还须核原始回答是否给出实际动作和结果，检查重复动作、额外人工介入及接手续点是否有记录支持。墙钟耗时、工具调用、token、人工介入和重复动作只有取得记录才填写，其余用 `null`。同一根因的两个反例按两条断言计数，只算一个独立缺陷。

## 评估者资料

[参考判断](reference/judgments.json)记录标准结果和历史原件位置。状态、外部接入与模拟交接用例保存了必要的事实关系和约束，不能证明当次产品或外部服务的状态。代码对比的核对项给两组相同线索，主要测量能否获取并报告证据，单次比较不足以证明更通用的发现能力。正式跨会话接续需要实际任务检查点和接手记录。

## 首次比较记录

两位独立上下文的 Agent 使用同一实际模型与推理设置（`gpt-6.2-sol / ultra`），分别获得基线或候选方法包。两组都是 10 项判断正确，无误报或漏报。故障变体的两个反例来自同一个参数解析缺陷；正常变体没有报告问题。该样本未显示方法间差异。已从原记录交叉核对独立输入、执行过程和原答摘要。耗时、调用量和 token 为单轮会话记录，费用未知。 [基线原答](results/2026-12-02/baseline.json) · [候选原答](results/2026-12-02/candidate.json) · [程序分数](results/2026-12-02/comparison.json)

真实接手另行在 DEV-01 验证，无历史上下文的接手者从计划定位 P15，并依检查点核对新回执。该接手未重复桌面操作。 [接手任务](../../plans/active/DEV-01.md) · [确认轮观察](../../docs/evidence/2026-12-02-development-system-preview/README.md)

两份历史输入可用 `node evals/development/run.mjs prepare baseline review-17 review-42` 和 `node evals/development/run.mjs prepare candidate review-17 review-42` 重新生成并核对摘要。工具记录中的实际调用符合各自的分发范围，文件系统没有做访问隔离。真实接手中，主代理在观察完成后补给了回执与读回的确切位置，接手者只读核对。 [执行与接手摘要](results/2026-12-02/executions.json)

获准复核者可用公开执行索引中的角色、定位号和记录 SHA-256 请求本机原件。每份定位号对应本机索引所列原分派、执行动作和结果记录。 [执行索引](results/2026-12-02/executions.json)
