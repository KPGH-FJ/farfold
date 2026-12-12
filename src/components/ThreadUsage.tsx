import type { ThreadState } from "../runtime/session_types";
import { contextPercent, USAGE_STRINGS as U } from "../runtime/session_usage";
import { getMessageUsage } from "../runtime/message_usage";
import { getSessionCumulativeTokens } from "../runtime/session_usage_notification";
import {
  MessageUsageDetails,
  MissingUsageFields,
  tokenMetric,
  UsageMetrics,
} from "./MessageUsageDetails";
import { WorkspacePopover } from "./WorkspacePopover";
import "../thread-usage.css";

const priorReport = (thread: ThreadState) =>
  Boolean(
    thread.connectionLost ||
    thread.reconnecting ||
    thread.openError ||
    thread.historyUnavailable ||
    thread.sourceError ||
    (thread.connectionId &&
      thread.connectionId === thread.processEndedConnectionId),
  );

export function ThreadUsageDetails({ thread }: { thread: ThreadState }) {
  const usage = thread.usage;
  const cumulative = getSessionCumulativeTokens(thread);
  // A current counter pair supersedes all fields from the earlier report.
  const session = cumulative ? null : thread.sessionTokens;
  const message = getMessageUsage(thread);
  const stats = [
    tokenMetric("总量", session?.totalTokens, true),
    tokenMetric(U.input, cumulative?.inputTokens ?? session?.inputTokens),
    tokenMetric(U.output, cumulative?.outputTokens ?? session?.outputTokens),
    tokenMetric(U.thought, session?.thoughtTokens),
    tokenMetric(U.cacheRead, session?.cachedReadTokens),
    tokenMetric(U.cacheWrite, session?.cachedWriteTokens),
  ];
  const cost = {
    label: "费用",
    value:
      usage?.cost == null
        ? null
        : `${usage.cost.amount} ${usage.cost.currency}`,
  };
  const hasTokens = stats.some(({ value }) => value != null);
  const hasCumulative = hasTokens || cost.value != null;
  const hasContext = usage?.used != null || usage?.size != null;
  const percent = contextPercent(usage);
  const fill =
    usage?.used != null && usage.size != null && usage.size > 0
      ? Math.min(100, (usage.used / usage.size) * 100)
      : null;
  const stale = priorReport(thread);
  return (
    <div className="thread-usage-details">
      {stale && (hasContext || hasCumulative || message) && (
        <p role="status" className="usage-stale">
          {thread.connectionLost ? U.disconnected : U.stale}
        </p>
      )}
      {!hasContext && !hasCumulative && !message && <p>{U.empty}</p>}
      {hasContext && (
        <section className="usage-context">
          <header>
            <h3>{stale ? "上次记录的上下文" : "当前上下文"}</h3>
            {percent && <strong>{percent}</strong>}
          </header>
          {fill != null && (
            <div className="usage-meter" aria-hidden="true">
              <i style={{ width: `${fill}%` }} />
            </div>
          )}
          <p className="usage-capacity">
            <span>
              {usage.used == null
                ? "用量未提供"
                : `已用 ${usage.used.toLocaleString("zh-CN")} tokens`}
            </span>
            <span>
              {usage.size == null
                ? "容量未提供"
                : `容量 ${usage.size.toLocaleString("zh-CN")} tokens`}
            </span>
          </p>
        </section>
      )}
      {hasCumulative && (
        <section className="usage-accumulated">
          <header>
            <h3>对话累计</h3>
            {hasTokens && <small>tokens</small>}
          </header>
          <UsageMetrics rows={stats} />
          <UsageMetrics rows={[cost]} />
          <details className="usage-scope">
            <summary>统计口径</summary>
            <MissingUsageFields rows={[...stats, cost]} />
            <p>累计项沿用 Agent 报告的值。实际计费以服务方账单为准。</p>
          </details>
        </section>
      )}
      {message && (
        <MessageUsageDetails
          usage={message}
          standalone={!hasContext && !hasCumulative}
        />
      )}
      {!hasContext && (hasCumulative || message) && (
        <p className="usage-unreported">
          {hasCumulative ? "上下文尚未提供。" : "上下文与对话累计尚未提供。"}
        </p>
      )}
      {hasContext && !hasCumulative && (
        <p className="usage-unreported">对话累计尚未提供。</p>
      )}
    </div>
  );
}

export function ThreadUsage({
  thread,
  disabled = false,
}: {
  thread: ThreadState;
  disabled?: boolean;
}) {
  const percent = !priorReport(thread) ? contextPercent(thread.usage) : null;
  return (
    <WorkspacePopover
      className="thread-usage-control"
      title={U.title}
      disabled={disabled}
      label={
        <span className="usage-trigger">
          {percent ? "上下文" : U.compact}
          {percent && <span title={`上下文已用 ${percent}`}>{percent}</span>}
        </span>
      }
    >
      <ThreadUsageDetails key={thread.key} thread={thread} />
    </WorkspacePopover>
  );
}
