import type { ThreadItem } from "../runtime/sessions";
import type { ReportedDetails as Fields } from "../runtime/reported_details";
import { ASYNC_TASKS } from "../runtime/async_task_strings";
import { STRINGS } from "../runtime/strings";
import { ReportedDetails } from "./ReportedDetails";
import { SearchDisclosure } from "./transcript-search";
import { RawBlock } from "./thread-items";

export const TRANSCRIPT_DETAILS = "技术详情";

function rawLabel(label?: string) {
  if (label === "notification") return STRINGS.thread.rawNotification;
  if (label === "historicalReplyStopped")
    return STRINGS.thread.historicalReplyStopped;
  if (label === "historicalReplyFailed")
    return STRINGS.thread.historicalReplyFailed;
  if (label === "asyncTaskUpdate") return ASYNC_TASKS.update;
}

export function transcriptDiagnostics(
  items: ThreadItem[],
  details?: Fields,
  group = true,
) {
  const entries = [];
  for (const item of items) {
    if (
      item.kind === "thought" ||
      (item.kind === "raw" && item.label === "agent_thought_chunk")
    )
      continue;
    if (item.kind === "raw") {
      entries.push(
        <RawBlock
          key={item.id + ":raw"}
          update={item.update}
          label={rawLabel(item.label)}
        />,
      );
    }
    if (
      item.kind !== "tool" &&
      "reportedDetails" in item &&
      item.reportedDetails &&
      Object.keys(item.reportedDetails).length
    )
      entries.push(
        <ReportedDetails key={item.id} details={item.reportedDetails} />,
      );
  }
  if (details && Object.keys(details).length)
    entries.push(<ReportedDetails key="thread" details={details} />);
  if (!entries.length) return null;
  if (!group) return entries;
  return (
    <SearchDisclosure className="raw-block transcript-diagnostics">
      <summary>
        {TRANSCRIPT_DETAILS} · {entries.length} 项
      </summary>
      {entries}
    </SearchDisclosure>
  );
}
