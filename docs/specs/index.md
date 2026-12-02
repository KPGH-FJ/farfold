# 当前功能规格

[文件预览](file-preview.md) · [任务入口](../../plans/agent-access.md) · [历史条件原件](../archive/2026-10-17-documentation-alignment/plan-conditions.json)

下列登记由任务、观察与交付入口共同读取。未出现的旧 ID 继续从要求参考读取。每条旧路由仅登记一次。完整迁移通过 `scenarios` 指定全部现行条件；部分迁移另用 `remaining` 指定明确保留的条件段落。出现冲突时保留受影响的编号，从旧编号、验收编号或任务入口访问均会阻断该条件。规格没有历史对应时，登记规格即可。通过 `contractSources` 登记适用的产品契约段落。行为修订须给出已批准决定的出处，来源摘要纳入对应段落的实际文字。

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
    }
  ],
  "routes": [
    {
      "legacyId": "P15",
      "status": "complete",
      "scenarios": ["AC-PREVIEW-01"],
      "decision": "PRODUCT.md#11-共享网页与真实文件交付2026-10-03-新授权"
    }
  ]
}
```
