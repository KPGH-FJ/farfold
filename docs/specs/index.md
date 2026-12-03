# 当前功能规格

- [本地文字、Markdown 和 HTML 预览](file-preview.md) · [DEV-01](../../plans/active/DEV-01.md)
- [Agent 准备、账号和服务](agent-preparation.md) · [同一对话的历史、配置和继续](conversation-continuity.md) · [发送、停止和恢复](request-control.md) · [DEV-02](../../plans/active/DEV-02.md)

从[全局优先级](../../plans/agent-access.md)进入活动任务。从[要求参考](../agent-access-requirements.md)查未迁移编号和原条件，从[历史条件原件](../archive/2026-10-17-documentation-alignment/plan-conditions.json)查迁移前文字。当前状态和原件入口写在各规格末尾。

登记由任务、观察、覆盖和交付入口共同读取。旧编号只登记一次。完整迁移通过 `scenarios` 指定当前条件。部分迁移另用 `remaining` 指出仍须满足的条件段落。修订、取消和冲突须引用决定，阻断只沿相关条件传播。ARCH-29 原以 29 家为范围，当前按产品契约首发范围执行，原编号和当时观察继续可查。

同一规格的「公共规范」「目标行为」「异常与恢复」适用于该规格的所有场景。个别条件写进其验收场景。通过 `contractSources` 登记适用的产品契约段落，登记的决定与契约均绑定正文。导航、执行计划、动态进展和历史观察按各自入口读取。

```json
{
  "specs": [
    {
      "id": "file-preview",
      "path": "docs/specs/file-preview.md",
      "plan": "plans/active/DEV-01.md",
      "packages": ["G"],
      "standards": ["S5"],
      "contractSources": [
        "PRODUCT.md#11-共享网页与真实文件交付2026-10-03-新授权"
      ]
    },
    {
      "id": "agent-preparation",
      "packages": ["A"],
      "standards": ["S1", "S2"],
      "contractSources": [
        "PRODUCT.md#首发范围与八项标准",
        "PRODUCT.md#7-能力呈现原则",
        "PRODUCT.md#8-架构边界开发者约束",
        "PRODUCT.md#10-agent-与-api-配置2026-09-23-设计认可并授权实施"
      ],
      "path": "docs/specs/agent-preparation.md",
      "plan": "plans/active/DEV-02.md"
    },
    {
      "id": "conversation-continuity",
      "packages": ["B"],
      "standards": ["S3", "S4"],
      "contractSources": [
        "PRODUCT.md#首发范围与八项标准",
        "PRODUCT.md#7-能力呈现原则",
        "PRODUCT.md#8-架构边界开发者约束",
        "docs/specs/agent-preparation.md#公共规范",
        "docs/specs/agent-preparation.md#目标行为",
        "docs/specs/request-control.md#公共规范",
        "docs/specs/request-control.md#目标行为"
      ],
      "path": "docs/specs/conversation-continuity.md",
      "plan": "plans/active/DEV-02.md"
    },
    {
      "id": "request-control",
      "packages": ["C"],
      "standards": ["S6", "S7"],
      "contractSources": [
        "PRODUCT.md#首发范围与八项标准",
        "PRODUCT.md#7-能力呈现原则",
        "PRODUCT.md#8-架构边界开发者约束"
      ],
      "path": "docs/specs/request-control.md",
      "plan": "plans/active/DEV-02.md"
    }
  ],
  "routes": [
    {
      "legacyId": "P15",
      "status": "complete",
      "scenarios": ["AC-PREVIEW-01"],
      "decision": "PRODUCT.md#11-共享网页与真实文件交付2026-10-03-新授权"
    },
    {
      "legacyId": "ARCH-08",
      "status": "complete",
      "scenarios": ["AC-PREP-01"],
      "decision": "PRODUCT.md#10-agent-与-api-配置2026-09-23-设计认可并授权实施"
    },
    {
      "legacyId": "ARCH-09",
      "status": "complete",
      "scenarios": ["AC-PREP-02"],
      "decision": "PRODUCT.md#10-agent-与-api-配置2026-09-23-设计认可并授权实施"
    },
    {
      "legacyId": "ARCH-11",
      "status": "complete",
      "scenarios": ["AC-PREP-02"],
      "decision": "PRODUCT.md#10-agent-与-api-配置2026-09-23-设计认可并授权实施"
    },
    {
      "legacyId": "ARCH-10",
      "status": "complete",
      "scenarios": ["AC-PREP-03"],
      "decision": "PRODUCT.md#10-agent-与-api-配置2026-09-23-设计认可并授权实施"
    },
    {
      "legacyId": "ARCH-14",
      "status": "complete",
      "scenarios": ["AC-PREP-04"],
      "decision": "PRODUCT.md#10-agent-与-api-配置2026-09-23-设计认可并授权实施"
    },
    {
      "legacyId": "ARCH-16",
      "status": "complete",
      "scenarios": ["AC-PREP-04"],
      "decision": "PRODUCT.md#10-agent-与-api-配置2026-09-23-设计认可并授权实施"
    },
    {
      "legacyId": "ARCH-24",
      "status": "complete",
      "scenarios": ["AC-CONTINUITY-01"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-31",
      "status": "complete",
      "scenarios": ["AC-CONTINUITY-01"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "P33",
      "status": "complete",
      "scenarios": ["AC-CONTINUITY-01"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-19",
      "status": "complete",
      "scenarios": ["AC-CONTINUITY-02"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-20",
      "status": "complete",
      "scenarios": ["AC-CONTINUITY-02"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-21",
      "status": "complete",
      "scenarios": ["AC-CONTINUITY-02"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-23",
      "status": "complete",
      "scenarios": ["AC-CONTINUITY-03"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-25",
      "status": "complete",
      "scenarios": ["AC-REQUEST-01"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-26",
      "status": "complete",
      "scenarios": ["AC-REQUEST-02"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-27",
      "status": "complete",
      "scenarios": ["AC-REQUEST-02"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "P03",
      "status": "complete",
      "scenarios": ["AC-REQUEST-02"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-28",
      "status": "complete",
      "scenarios": ["AC-REQUEST-03"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-30",
      "status": "complete",
      "scenarios": ["AC-REQUEST-04"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-41",
      "status": "complete",
      "scenarios": ["AC-REQUEST-05"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-45",
      "status": "complete",
      "scenarios": ["AC-REQUEST-05"],
      "decision": "PRODUCT.md#7-能力呈现原则"
    },
    {
      "legacyId": "ARCH-29",
      "status": "revised",
      "scenarios": ["AC-REQUEST-03", "AC-REQUEST-04"],
      "decision": "PRODUCT.md#首发范围与八项标准"
    }
  ]
}
```
