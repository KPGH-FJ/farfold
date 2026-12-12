import { useState } from "react";
import {
  fileFeedbackDrafts,
  useFileFeedbackEntries,
  type FileFeedbackDestination,
  type FileFeedbackDraftEntry,
  type SavedFileFeedback,
} from "../runtime/drafts";
import {
  FEEDBACK_STRINGS as S,
  fileFeedbackText,
} from "../runtime/feedback_strings";

function renderEntries(
  entries: FileFeedbackDraftEntry[],
  setMessage: (value: string) => void,
  add?: (threadKey: string, key: string, entry: SavedFileFeedback) => boolean,
  locate?: (entry: SavedFileFeedback, opener: HTMLElement) => Promise<boolean>,
) {
  return entries.map(([threadKey, key, entry], index) => (
    <section key={JSON.stringify([threadKey, key])}>
      <strong>
        {entry.path} ·{" "}
        {entry.contentId?.startsWith("disk:")
          ? "本地文件"
          : entry.contentId?.startsWith("reported-")
            ? "Agent 报告"
            : S.version(index)}
        {entry.selection &&
          ` · ${entry.selection.side === "before" ? "修改前" : "修改后"}第 ${entry.selection.line} 行`}
        {entry.anchor?.kind === "text-range" &&
          ` · 第 ${entry.anchor.startLine} 行`}
      </strong>
      <pre>{fileFeedbackText(entry)}</pre>
      <div className="ac-actions">
        {locate && entry.contentId && (
          <button
            type="button"
            className="btn btn-text"
            onClick={async (event) => {
              if (fileFeedbackDrafts.entries(threadKey)[key] !== entry) return;
              if (!(await locate(entry, event.currentTarget)))
                setMessage(
                  "当前无法打开这份内容的原版本。意见已保留，可复制或加入输入框。",
                );
            }}
          >
            {entry.contentId.startsWith("disk:") &&
            entry.anchor?.kind !== "text-range"
              ? "打开原文件"
              : "回到意见位置"}
          </button>
        )}
        {add && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              const current = fileFeedbackDrafts.entries(threadKey)[key];
              if (current && add(threadKey, key, current)) setMessage(S.added);
            }}
          >
            {S.add}
          </button>
        )}
        <button
          type="button"
          className="btn btn-text"
          onClick={async () => {
            if (fileFeedbackDrafts.entries(threadKey)[key] !== entry) return;
            try {
              await navigator.clipboard.writeText(fileFeedbackText(entry));
              setMessage(S.copied);
            } catch {
              setMessage(S.copyFailed);
            }
          }}
        >
          {S.copy}
        </button>
      </div>
    </section>
  ));
}

/** Opinions stay with their saved owner when there is no reachable input. */
export function UnavailableOwnerFileFeedback({
  entries,
}: {
  entries: FileFeedbackDraftEntry[];
}) {
  const [message, setMessage] = useState<string | null>(null);
  if (!entries.length) return null;
  return (
    <details className="file-feedback-drafts">
      <summary>{S.unavailableOwner(entries.length)}</summary>
      <p>{S.unavailableOwnerHint}</p>
      {renderEntries(entries, setMessage)}
      {message && <p role="status">{message}</p>}
    </details>
  );
}

/** Unsent user feedback remains reachable even if the Agent cannot replay its artifact. */
export function FileFeedbackDrafts({
  threadKey,
  path,
  excludeContentId,
  feedbackDestination,
  onLocate,
  onAdded,
}: {
  onLocate?: (
    entry: SavedFileFeedback,
    opener: HTMLElement,
  ) => Promise<boolean>;
  onAdded?: () => void;
  feedbackDestination?: FileFeedbackDestination;
  threadKey: string;
  path?: string;
  excludeContentId?: string;
}) {
  const saved = useFileFeedbackEntries(threadKey);
  const [message, setMessage] = useState<string | null>(null);
  const entries = Object.entries(saved)
    .filter(
      ([, entry]) =>
        entry.text.trim() &&
        (!path || entry.path === path) &&
        (excludeContentId === undefined ||
          entry.contentId !== excludeContentId),
    )
    .map<FileFeedbackDraftEntry>(([key, entry]) => [threadKey, key, entry]);
  if (!entries.length) return message ? <p role="status">{message}</p> : null;
  return (
    <details className="file-feedback-drafts">
      <summary>{path ? S.previous : S.saved(entries.length)}</summary>
      <p>{S.retained}</p>
      {renderEntries(
        entries,
        setMessage,
        (owner, key, entry) => {
          const added = fileFeedbackDrafts.take(
            owner,
            key,
            fileFeedbackText(entry),
            feedbackDestination,
          );
          if (added) onAdded?.();
          return added;
        },
        onLocate,
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
