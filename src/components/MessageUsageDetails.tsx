import type { ReceivedMessageUsage } from "../runtime/message_usage";
import { USAGE_STRINGS as U } from "../runtime/session_usage";

type Metric = { label: string; value: string | null; primary?: boolean };

export function tokenMetric(
  label: string,
  count: number | null | undefined,
  primary = false,
): Metric {
  return {
    label,
    value: count == null ? null : count.toLocaleString("zh-CN"),
    primary,
  };
}

export function UsageMetrics({
  rows,
  unit,
}: {
  rows: Metric[];
  unit?: string;
}) {
  const reported = rows.filter(({ value }) => value != null);
  if (!reported.length) return null;
  return (
    <dl className="usage-metrics">
      {reported.map(({ label, value, primary }, index) => (
        <div key={label} className={primary ? "usage-total" : undefined}>
          <dt>{label}</dt>
          <dd>
            {value}
            {index === 0 && unit && <small> {unit}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function MissingUsageFields({ rows }: { rows: Metric[] }) {
  const missing = rows.filter(({ value }) => value == null);
  return missing.length ? (
    <p>未提供：{missing.map(({ label }) => label).join("、")}</p>
  ) : null;
}

/** The latest delivered message report can also come from older history. */
export function MessageUsageDetails({
  usage,
  standalone,
}: {
  usage: ReceivedMessageUsage;
  standalone: boolean;
}) {
  const received = new Date(usage.receivedAtMs);
  const heading = (
    <span className="usage-report-heading">
      <strong>最近一条消息报告</strong>
      <span>
        收到{" "}
        <time
          dateTime={received.toISOString()}
          title={received.toLocaleString("zh-CN", { hour12: false })}
        >
          {received.toLocaleTimeString("zh-CN", { hour12: false })}
        </time>
      </span>
    </span>
  );
  const tokens = [
    tokenMetric("报告总量", usage.totalTokens, true),
    tokenMetric(U.input, usage.inputTokens),
    tokenMetric(U.output, usage.outputTokens),
    tokenMetric(U.cacheRead, usage.cacheReadTokens),
    tokenMetric(U.cacheWrite, usage.cacheWriteTokens),
  ];
  const duration = (ms: number | null) =>
    ms == null ? null : `${ms.toLocaleString("zh-CN")} ms`;
  const details: Metric[] = [
    { label: "报告耗时", value: duration(usage.elapsedMs) },
    { label: "首个 token 等待", value: duration(usage.timeToFirstTokenMs) },
    {
      label: "报告费用",
      value: usage.cost == null ? null : `${usage.cost}（币种未提供）`,
    },
    {
      label: "费用来源",
      value:
        usage.costSource === "estimated"
          ? "估算"
          : usage.costSource === "provider_reported"
            ? "服务方报告"
            : null,
    },
    {
      label: "来自整理调用",
      value:
        usage.isCompaction == null ? null : usage.isCompaction ? "是" : "否",
    },
  ];
  const body = (
    <div className="usage-report-body">
      <UsageMetrics rows={tokens} unit="tokens" />
      <UsageMetrics rows={details} />
      <p>可能来自重新传来的旧消息。报告未与对话中的具体消息关联。</p>
      <details className="usage-scope">
        <summary>报告口径</summary>
        <MissingUsageFields rows={[...tokens, ...details]} />
        <p>
          单条报告独立展示。耗时由 Agent
          提供，整理标记表示调用类型，实际计费以服务方账单为准。
        </p>
      </details>
    </div>
  );
  return standalone ? (
    <section className="thread-message-usage">
      <h3>{heading}</h3>
      {body}
    </section>
  ) : (
    <details className="thread-message-usage">
      <summary>{heading}</summary>
      {body}
    </details>
  );
}
