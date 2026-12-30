import type { Credential, ServiceSelection } from "./credentials";
import { STRINGS } from "./strings";
export { transcriptMarkdown } from "./conversation_export";

/**
 * W3-9 对话管理：导出与“相同设置再开一段”的纯数据助手。
 * 只读取对话索引里已保存的选择与已加载的消息投影，不产生新的写入。
 */

export type StoredServiceRecord =
  | { kind: "existing" }
  | { kind: "piSdk" }
  | {
      kind: "configured";
      binding?: { revision: string; source?: string };
      identity?: { id?: string; model?: string; fingerprint?: string };
    };

/** Missing historical source data must not silently become today's defaults. */
export function historicalSelectionNeedsReview(
  value: unknown,
  credentials?: readonly Credential[],
): boolean {
  if (!value || typeof value !== "object") return true;
  const record = value as {
    _farfoldConfig?: unknown;
    choices?: unknown;
    _farfoldService?: StoredServiceRecord;
  };
  if (record._farfoldConfig !== 2 || !Array.isArray(record.choices))
    return true;
  const source = record._farfoldService;
  if (source?.kind === "existing" || source?.kind === "piSdk") return false;
  const incomplete =
    source?.kind !== "configured" ||
    !source.identity?.id ||
    !source.identity?.model ||
    !source.identity?.fingerprint;
  return (
    incomplete ||
    (credentials !== undefined &&
      !storedConversationSelection(value, credentials).service?.revision)
  );
}

/** Only the user's still-current non-secret service choice may prepare a new conversation. */
export function serviceSelectionIsCurrent(
  selection: ServiceSelection & { revision: string },
  credentials: readonly Credential[],
): boolean {
  return (
    !!selection.revision &&
    credentials.some(
      (item) =>
        item.id === selection.id &&
        item.revision === selection.revision &&
        item.complete &&
        !item.deleting &&
        item.models.includes(selection.model),
    )
  );
}

/** Read `configOptions` recorded on an index row into the draft-selection
 *  shape (`initialSelection`/`PreparedSelection`) used by the new-conversation
 *  flow. Unknown or older record shapes degrade to empty config rather than
 *  inventing values. */
export function storedConversationSelection(
  configOptions: unknown,
  credentials: readonly Credential[],
): {
  service: (ServiceSelection & { revision: string }) | null;
  config: Record<string, unknown>;
} {
  const config: Record<string, unknown> = {};
  let service: (ServiceSelection & { revision: string }) | null = null;
  if (!configOptions || typeof configOptions !== "object")
    return { service, config };
  const record = configOptions as {
    _farfoldConfig?: unknown;
    choices?: unknown;
    _farfoldService?: StoredServiceRecord;
  };
  if (record._farfoldConfig === 2 && Array.isArray(record.choices)) {
    for (const choice of record.choices) {
      if (
        choice &&
        typeof choice === "object" &&
        typeof (choice as { id?: unknown }).id === "string" &&
        typeof (choice as { value?: unknown }).value === "string"
      )
        config[(choice as { id: string }).id] = (
          choice as { value: string }
        ).value;
    }
  }
  const source = record._farfoldService;
  if (
    source?.kind === "configured" &&
    typeof source.identity?.id === "string" &&
    typeof source.identity.model === "string"
  ) {
    // A matching address and model cannot establish the original payer.
    // Reopening with the original binding can independently verify a rotation.
    const current = credentials.find((item) => item.id === source.identity!.id);
    const sameSource =
      typeof source.identity.fingerprint === "string" &&
      !!source.identity.fingerprint &&
      current?.fingerprint === source.identity.fingerprint &&
      (source.binding === undefined
        ? current.rotated === false
        : !!source.binding?.revision &&
          source.binding.revision === current.revision) &&
      current.complete &&
      !current.deleting &&
      current.models.includes(source.identity.model);
    service = {
      id: source.identity.id,
      model: source.identity.model,
      revision: sameSource ? current.revision : "",
    };
  }
  return { service, config };
}

const UNSAFE_FILENAME = /[\\/:*?"<>|\u0000-\u001f]/g;

/** Default file name for a Markdown export; keeps the title readable. */
export function exportFileName(title: string): string {
  const base = title.replace(UNSAFE_FILENAME, " ").replace(/\s+/g, " ").trim();
  return `${base.slice(0, 60) || STRINGS.sessions.untitled}.md`;
}
