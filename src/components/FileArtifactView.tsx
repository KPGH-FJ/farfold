import type { FileFeedbackLocation } from "./useOpenedFileFeedback";
import { fileBasename } from "../runtime/file_paths";
import {
  comparisonFor,
  textLines,
  textLineCount,
  type LineComparison,
} from "../runtime/line_diff";
import { comparisonCopy } from "../runtime/line_diff_presentation";
import { DiffComparisonNote } from "./DiffComparisonNote";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CaretDownIcon,
  ChatCircleTextIcon,
  CheckIcon,
  ColumnsIcon,
  CopyIcon,
  RowsIcon,
  XIcon,
} from "@phosphor-icons/react";
import { ReadingMarkdown as DocumentText } from "./ReadingMarkdown";
import {
  canPreviewHtml,
  filePresentation,
  splitDiffRows,
  staticPreviewDocument,
  STATIC_PREVIEW_SANDBOX,
  type FileArtifact,
  type DiffLine,
} from "../runtime/artifact_view";
import {
  composerDrafts,
  fileFeedbackKey,
  fileFeedbackDrafts,
  useFileFeedbackEntries,
  type FileFeedbackDestination,
} from "../runtime/drafts";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import {
  FEEDBACK_STRINGS as F,
  fileFeedbackText,
} from "../runtime/feedback_strings";
import { FileFeedbackDrafts } from "./FileFeedbackDrafts";
import { ArtifactReviewNavigation } from "./ArtifactReviewNavigation";
import {
  prepareReportReview,
  focusedComparison,
  type ReportReviewSource,
  type ReviewVisit,
} from "../runtime/artifact_review";
import { FileDeliveryActions } from "./FileDeliveryActions";
import type { OpenFilePreview, VerifiedFile } from "../runtime/file_delivery";
import {
  isSelectedLine,
  parseFeedbackSelection,
  selectionInput,
  type FeedbackSelection as Selection,
} from "../runtime/file_feedback";

type Mode =
  | "diff"
  | "after"
  | "before"
  | "compare"
  | "read-after"
  | "read-before"
  | "preview";

/** JSON preserves null and escapes isolated UTF-16 code units before encoding. */
export async function feedbackContentId({
  source,
  scope,
  oldText,
  newText,
  fragmentToolCallId,
  fragmentNumber,
}: Pick<FileArtifact, "source" | "scope" | "oldText" | "newText"> & {
  fragmentToolCallId?: string;
  fragmentNumber?: number;
}) {
  const identity = [source, scope, oldText, newText];
  const isNumberedFragment =
    fragmentNumber !== undefined && fragmentToolCallId !== undefined;
  if (isNumberedFragment)
    identity.push(fragmentToolCallId, String(fragmentNumber));
  const bytes = new TextEncoder().encode(JSON.stringify(identity));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0"));
  return isNumberedFragment
    ? `reported-fragment-sha256-v1:${fragmentNumber}:${hex.join("")}`
    : `reported-sha256-v1:${hex.join("")}`;
}
const PAGE_LINES = 400;

export function NumberedText({
  text,
  side,
  onLine,
  fragment,
  selection,
  locateLine,
}: {
  locateLine?: number;
  text: string;
  side: Selection["side"];
  onLine?: (selection: Selection, extend?: boolean) => void;
  fragment: boolean;
  selection: Selection | null;
}) {
  const [limit, setLimit] = useState(PAGE_LINES);
  const windowStart =
    locateLine && locateLine > limit ? Math.max(0, locateLine - 30) : 0;
  const lines = useMemo(
    () => textLines(text, windowStart + limit),
    [text, limit, windowStart],
  );
  const count = useMemo(() => textLineCount(text), [text]);
  return (
    <>
      <div className="artifact-code">
        {lines
          .slice(windowStart, windowStart + limit)
          .map((line, localIndex) => {
            const index = windowStart + localIndex;
            return (
              <div
                className={`artifact-code-row${isSelectedLine(selection, side, index + 1) ? " selected-line" : ""}`}
                key={index}
              >
                <button
                  type="button"
                  className="artifact-line-number"
                  data-review-line={`${side}:${index + 1}`}
                  disabled={!onLine}
                  aria-label={
                    fragment
                      ? W.fragmentLine(index + 1)
                      : W.lineLabel(index + 1)
                  }
                  title="提意见，按住 Shift 可扩展到这一行"
                  aria-pressed={isSelectedLine(selection, side, index + 1)}
                  onClick={(event) =>
                    onLine?.({ line: index + 1, side }, event?.shiftKey)
                  }
                >
                  {index + 1}
                </button>
                <code>{line.text || " "}</code>
              </div>
            );
          })}
      </div>
      {count > windowStart + limit && (
        <button
          type="button"
          className="artifact-more"
          onClick={() => setLimit(limit + PAGE_LINES)}
        >
          {W.showMore}
        </button>
      )}
    </>
  );
}

export function FileDifference({
  card,
  onLine,
  split = false,
  selection = null,
  comparison,
}: {
  card: FileArtifact;
  onLine?: (selection: Selection, extend?: boolean) => void;
  split?: boolean;
  selection?: Selection | null;
  comparison?: LineComparison;
}) {
  const result = useMemo(
    () => comparison ?? comparisonFor(card),
    [comparison, card.oldText, card.newText],
  );
  const rows = result.rows;
  const rowKind = (row: DiffLine) =>
    result.precision === "aligned" ? row.kind : "uncompared";
  const [limit, setLimit] = useState(PAGE_LINES);
  const paired = useMemo(
    () => (split ? splitDiffRows(rows) : []),
    [rows, split],
  );
  const lineLabel = card.scope === "fragment" ? W.fragmentLine : W.lineLabel;
  const cell = (row: DiffLine | null, side: Selection["side"]) => {
    const line = side === "before" ? row?.oldLine : row?.newLine;
    const selected = isSelectedLine(selection, side, line ?? null);
    return (
      <div
        className={`artifact-split-cell ${row ? rowKind(row) : "gap"}${selected ? " selected-line" : ""}`}
      >
        <button
          type="button"
          className="artifact-line-number"
          data-review-line={line ? `${side}:${line}` : undefined}
          disabled={!line || !onLine}
          aria-pressed={selected}
          aria-label={
            line
              ? `${side === "before" ? W.fileBefore : W.fileAfter} · ${lineLabel(line)}`
              : undefined
          }
          title={line ? "提意见，按住 Shift 可扩展到这一行" : undefined}
          onClick={(event) => line && onLine?.({ line, side }, event?.shiftKey)}
        >
          {line ?? ""}
        </button>
        <code>{row?.text || " "}</code>
      </div>
    );
  };
  return (
    <>
      <DiffComparisonNote
        result={result}
        fragment={card.scope === "fragment"}
      />
      {result.precision === "unavailable" ? (
        <div className="artifact-raw-comparison">
          {card.oldText !== null && (
            <section>
              <h3>{W.fileBefore}</h3>
              <NumberedText
                text={card.oldText}
                side="before"
                onLine={onLine}
                fragment={card.scope === "fragment"}
                selection={selection}
              />
            </section>
          )}
          <section>
            <h3>{W.fileAfter}</h3>
            <NumberedText
              text={card.newText}
              side="after"
              onLine={onLine}
              fragment={card.scope === "fragment"}
              selection={selection}
            />
          </section>
        </div>
      ) : split ? (
        <div className="artifact-split-code">
          <div className="artifact-split-heading">
            <span>
              {card.oldText === null ? W.missingOriginal : W.fileBefore}
            </span>
            <span>{W.fileAfter}</span>
          </div>
          {paired.slice(0, limit).map((row, index) => (
            <div className="artifact-split-row" key={index}>
              {cell(row.before, "before")}
              {cell(row.after, "after")}
            </div>
          ))}
        </div>
      ) : (
        <div className="artifact-code artifact-difference">
          {rows.slice(0, limit).map((row, index) => (
            <div
              className={`artifact-code-row ${rowKind(row)}${isSelectedLine(selection, "before", row.oldLine) || isSelectedLine(selection, "after", row.newLine) ? " selected-line" : ""}`}
              key={index}
            >
              <button
                type="button"
                className="artifact-line-number"
                data-review-line={
                  row.oldLine ? `before:${row.oldLine}` : undefined
                }
                disabled={row.oldLine === null || !onLine}
                aria-label={
                  row.oldLine
                    ? `${W.fileBefore} · ${lineLabel(row.oldLine)}`
                    : undefined
                }
                aria-pressed={
                  row.oldLine === null
                    ? undefined
                    : isSelectedLine(selection, "before", row.oldLine)
                }
                title={
                  row.oldLine ? "提意见，按住 Shift 可扩展到这一行" : undefined
                }
                onClick={(event) =>
                  row.oldLine &&
                  onLine?.(
                    { line: row.oldLine, side: "before" },
                    event?.shiftKey,
                  )
                }
              >
                {row.oldLine ?? ""}
              </button>
              <button
                type="button"
                className="artifact-line-number"
                data-review-line={
                  row.newLine ? `after:${row.newLine}` : undefined
                }
                disabled={row.newLine === null || !onLine}
                aria-label={
                  row.newLine
                    ? `${W.fileAfter} · ${lineLabel(row.newLine)}`
                    : undefined
                }
                aria-pressed={
                  row.newLine === null
                    ? undefined
                    : isSelectedLine(selection, "after", row.newLine)
                }
                title={
                  row.newLine ? "提意见，按住 Shift 可扩展到这一行" : undefined
                }
                onClick={(event) =>
                  row.newLine &&
                  onLine?.(
                    { line: row.newLine, side: "after" },
                    event?.shiftKey,
                  )
                }
              >
                {row.newLine ?? ""}
              </button>
              <span className="artifact-line-sign">
                {result.precision !== "aligned"
                  ? " "
                  : row.kind === "add"
                    ? "+"
                    : row.kind === "remove"
                      ? "−"
                      : " "}
              </span>
              <code>{row.text || " "}</code>
            </div>
          ))}
        </div>
      )}
      {(split ? paired.length : rows.length) > limit && (
        <button
          type="button"
          className="artifact-more"
          onClick={() => setLimit(limit + PAGE_LINES)}
        >
          {W.showMore}
        </button>
      )}
    </>
  );
}

export function StaticHtmlPreview({ card }: { card: FileArtifact }) {
  const available = canPreviewHtml(card);
  const srcDoc = useMemo(
    () => (available ? staticPreviewDocument(card.newText) : ""),
    [card.newText, available],
  );
  if (!available) return null;
  return (
    <>
      <div className="artifact-preview-note">{W.previewNote}</div>
      <iframe
        title={card.path}
        sandbox={STATIC_PREVIEW_SANDBOX}
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
      />
    </>
  );
}

export function FileArtifactView({
  card,
  threadKey,
  headerActions,
  headerSupplement,
  fileSelector,
  workingDirectory,
  onOpenHtml,
  onOpenFile,
  active = true,
  feedbackDestination,
  reviewSource,
  onReviewDraft,
  feedbackLocation,
}: {
  feedbackLocation?: FileFeedbackLocation;
  reviewSource?: ReportReviewSource;
  onReviewDraft?: () => void;
  feedbackDestination?: FileFeedbackDestination;
  card: FileArtifact;
  threadKey: string;
  headerActions?: ReactNode;
  headerSupplement?: ReactNode;
  fileSelector?: ReactNode;
  workingDirectory?: string;
  onOpenHtml?: (file: VerifiedFile) => void;
  onOpenFile?: OpenFilePreview;
  active?: boolean;
}) {
  const presentation = filePresentation(card);
  const previewAvailable = canPreviewHtml(card);
  const comparison = useMemo(
    () => comparisonFor(card),
    [card.oldText, card.newText],
  );
  const [, invalidateReview] = useState(0);
  const reviewOwner = active ? reviewSource?.owner : undefined;
  const visit = useMemo<ReviewVisit>(() => ({}), [reviewOwner, comparison]);
  const review =
    reviewSource && active
      ? prepareReportReview(reviewSource, comparison, visit, () =>
          invalidateReview((value) => value + 1),
        )
      : null;
  const focusedHunk = review && !review.slot.whole ? review.hunk : null;
  const presented = useMemo(
    () => focusedComparison(comparison, focusedHunk),
    [comparison, focusedHunk],
  );
  const beforeLineCount = useMemo(
    () => textLineCount(card.oldText ?? ""),
    [card.oldText],
  );
  const afterLineCount = useMemo(
    () => textLineCount(card.newText),
    [card.newText],
  );
  const [requestedMode, setMode] = useState<Mode | null>(null);
  const { path, source, scope, oldText, newText } = card;
  const fragmentToolCallId = card.fragment?.toolCallId;
  const fragmentNumber = card.fragment?.number;
  const feedbackOwner = useMemo(
    () => ({
      threadKey,
      path,
      source,
      scope,
      oldText,
      newText,
      active,
      fragmentToolCallId,
      fragmentNumber,
    }),
    [
      threadKey,
      path,
      source,
      scope,
      oldText,
      newText,
      active,
      fragmentToolCallId,
      fragmentNumber,
    ],
  );
  const [pendingLocation, setPendingLocation] = useState<{
    owner: typeof feedbackOwner;
    target: Selection;
  } | null>(null);
  const waiting =
    pendingLocation?.owner === feedbackOwner ? pendingLocation.target : null;
  const focusRequested = useRef(false);
  const latestFeedbackOwner = useRef(feedbackOwner);
  latestFeedbackOwner.current = feedbackOwner;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [identified, setIdentified] = useState<{
    owner: typeof feedbackOwner;
    contentId: string | null;
  } | null>(null);
  useEffect(() => {
    if (!feedbackOwner.active) return;
    let listening = true;
    const receive = (contentId: string | null) => {
      if (listening && latestFeedbackOwner.current === feedbackOwner)
        setIdentified({ owner: feedbackOwner, contentId });
    };
    void feedbackContentId(feedbackOwner).then(receive, () => receive(null));
    return () => {
      listening = false;
    };
  }, [feedbackOwner]);
  const currentIdentity =
    identified?.owner === feedbackOwner ? identified : null;
  const contentId = currentIdentity?.contentId ?? null;
  const canEditFeedback = () =>
    mounted.current &&
    latestFeedbackOwner.current === feedbackOwner &&
    active &&
    feedbackDestination?.isCurrent() !== false;
  const savedEntries = useFileFeedbackEntries(threadKey);
  const feedbackDraft = contentId
    ? savedEntries[fileFeedbackKey(path, contentId)]
    : undefined;
  const feedback = feedbackDraft?.text ?? "";
  const selection = feedbackDraft?.selection ?? null;
  const setSelection = (value: Selection | null) => {
    if (!contentId || !canEditFeedback()) return;
    fileFeedbackDrafts.update(threadKey, path, {
      ...fileFeedbackDrafts.read(threadKey, path, contentId),
      contentId,
      scope,
      selection: value,
      lineInput: undefined,
    });
  };
  const setFeedback = (value: string) => {
    if (!contentId || !canEditFeedback()) return;
    fileFeedbackDrafts.update(threadKey, path, {
      ...fileFeedbackDrafts.read(threadKey, path, contentId),
      contentId,
      scope,
      text: value,
    });
  };
  const [added, setAdded] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [locating, setLocating] = useState<Selection | null>(null);
  const fileContent = useRef<HTMLDivElement>(null);
  const lastLocated = useRef<FileFeedbackLocation["entry"] | null>(null);
  const locateFeedback = feedbackLocation?.entry;
  const [split, setSplit] = useState(false);
  const [copied, setCopied] = useState<"content" | "path" | "failed" | null>(
    null,
  );
  const copyRequest = useRef(0);
  const [previewWidth, setPreviewWidth] = useState("fit");
  const feedbackRef = useRef<HTMLTextAreaElement>(null);
  const options: { mode: Mode; label: string }[] = [];
  if (card.oldText !== null) options.push({ mode: "diff", label: W.fileDiff });
  if (presentation === "markdown") {
    if (card.oldText !== null)
      options.push({ mode: "compare", label: W.documentCompare });
    options.push({ mode: "read-after", label: W.documentAfter });
    if (card.oldText !== null)
      options.push({ mode: "read-before", label: W.documentBefore });
    options.push({ mode: "after", label: W.fileSource });
  } else {
    if (previewAvailable)
      options.push({ mode: "preview", label: W.pagePreview });
    options.push({
      mode: "after",
      label: presentation === "html" ? W.fileSource : W.fileAfter,
    });
    if (card.oldText !== null)
      options.push({ mode: "before", label: W.fileBefore });
  }
  const mode =
    options.find((option) => option.mode === requestedMode)?.mode ??
    options[0].mode;
  useEffect(() => {
    setCopied(null);
    return () => {
      copyRequest.current += 1;
    };
  }, [threadKey, card.path, card.oldText, card.newText, mode]);
  useEffect(() => {
    setFeedbackOpen(
      !!contentId &&
        Boolean(fileFeedbackDrafts.read(threadKey, path, contentId).text),
    );
    setAdded(false);
  }, [threadKey, path, contentId]);
  useEffect(() => {
    if (feedbackOpen && focusRequested.current) {
      focusRequested.current = false;
      feedbackRef.current?.focus();
    }
  }, [feedbackOpen]);
  const returnToSelection = (target: Selection | null) => {
    if (!target) {
      feedbackRef.current?.focus();
      return;
    }
    const hunk =
      review?.slot.hunks.findIndex(({ from, to }) =>
        comparison.rows
          .slice(from, to + 1)
          .some(
            (row) =>
              (target.side === "before" ? row.oldLine : row.newLine) ===
              target.line,
          ),
      ) ?? -1;
    if (review && hunk >= 0) {
      review.go(hunk);
      setMode("diff");
    } else setMode(target.side);
    setLocating({ ...target });
  };
  useEffect(() => {
    if (!locating || !active) return;
    const line = fileContent.current?.querySelector<HTMLElement>(
      `[data-review-line="${locating.side}:${locating.line}"]`,
    );
    line?.scrollIntoView({ block: "center" });
    if (line) line.focus({ preventScroll: true });
    else feedbackRef.current?.focus();
  }, [active, locating]);
  useEffect(() => {
    if (
      !active ||
      !locateFeedback ||
      locateFeedback === lastLocated.current ||
      !contentId ||
      locateFeedback.contentId !== contentId
    )
      return;
    lastLocated.current = locateFeedback;
    setFeedbackOpen(true);
    returnToSelection(locateFeedback.selection);
    feedbackLocation?.consume();
  }, [active, contentId, locateFeedback]);
  const selectLine = (line: Selection, extend = false) => {
    if (!contentId || !canEditFeedback()) return;
    const draft = fileFeedbackDrafts.read(threadKey, path, contentId);
    const previous = draft.selection;
    const value: Selection =
      extend &&
      previous?.side === line.side &&
      previous.line !== line.line &&
      !line.endLine
        ? {
            line: Math.min(previous.line, line.line),
            endLine: Math.max(previous.line, line.line),
            side: line.side,
          }
        : line;
    if (
      draft.text.trim() &&
      // An invalid typed location is awaiting correction; a real line repairs it.
      !(draft.lineInput?.text.trim() && !previous) &&
      (!previous ||
        previous.side !== value.side ||
        previous.line !== value.line ||
        (previous.endLine ?? previous.line) !== (value.endLine ?? value.line))
    ) {
      setPendingLocation({ owner: feedbackOwner, target: value });
    } else {
      setPendingLocation(null);
      setSelection(value);
    }
    focusRequested.current = !feedbackOpen;
    setAdded(false);
    setFeedbackOpen(true);
    feedbackRef.current?.focus();
  };
  const copyingBefore = mode === "before" || mode === "read-before";
  const copyLabel =
    mode === "diff"
      ? W.copyDiff
      : card.scope === "fragment"
        ? W.copyFragment
        : copyingBefore
          ? W.copyOriginal
          : W.copyFile;
  const location = selection
    ? `${selection.side === "before" ? W.fileBefore : W.fileAfter} · ${W.feedbackRange(selectionInput(selection), card.scope === "fragment")}`
    : "";
  const lineSide =
    feedbackDraft?.lineInput?.side ??
    selection?.side ??
    (copyingBefore ? "before" : "after");
  const lineInput = feedbackDraft?.lineInput?.text ?? selectionInput(selection);
  const lineCount = lineSide === "before" ? beforeLineCount : afterLineCount;
  const lineInvalid = Boolean(
    lineInput.trim() && !parseFeedbackSelection(lineInput, lineSide, lineCount),
  );
  const editLineInput = (text: string, side = lineSide) => {
    if (!contentId || !canEditFeedback()) return;
    const count = side === "before" ? beforeLineCount : afterLineCount;
    fileFeedbackDrafts.update(threadKey, path, {
      ...fileFeedbackDrafts.read(threadKey, path, contentId),
      contentId,
      scope,
      selection: parseFeedbackSelection(text, side, count),
      lineInput: { side, text },
    });
    setAdded(false);
  };
  const copy = async (target: "content" | "path") => {
    const request = ++copyRequest.current;
    setCopied(null);
    const text =
      target === "path"
        ? card.path
        : mode === "diff"
          ? comparisonCopy(
              presented,
              card.oldText,
              card.newText,
              card.scope === "fragment",
            )
          : copyingBefore
            ? (card.oldText ?? "")
            : card.newText;
    try {
      await navigator.clipboard.writeText(text);
      if (request === copyRequest.current) setCopied(target);
    } catch {
      if (request === copyRequest.current) setCopied("failed");
    }
  };
  const [toolsOpen, setToolsOpen] = useState(false);
  const feedbackLabel = feedbackOpen ? W.feedbackClose : W.feedbackOpen;
  return (
    <section className="file-artifact-view">
      <div className="a-head reading-result-bar">
        {fileSelector ?? (
          <span className="artifact-file-name" title={card.path}>
            {fileBasename(card.path)}
          </span>
        )}
        {options.length > 1 && (
          <span className="artifact-select">
            <select
              aria-label={W.viewMode}
              value={mode}
              onChange={(event) => {
                setMode(event.target.value as Mode);
                setCopied(null);
              }}
            >
              {options.map((option) => (
                <option key={option.mode} value={option.mode}>
                  {option.label}
                </option>
              ))}
            </select>
            <CaretDownIcon
              className="artifact-select-caret"
              size={11}
              aria-hidden="true"
            />
          </span>
        )}
        <button
          type="button"
          className="reading-tools-toggle"
          aria-expanded={toolsOpen}
          onClick={() => setToolsOpen(!toolsOpen)}
        >
          文件工具
        </button>
        {headerActions}
      </div>
      {headerSupplement}
      <div className="reading-file-tools" hidden={!toolsOpen}>
        <div
          className="artifact-view-toolbar"
          role="group"
          aria-label="文件工具"
        >
          <div className="artifact-view-actions">
            {mode === "diff" && (
              <div className="artifact-diff-modes">
                <button
                  type="button"
                  className={!split ? "selected" : ""}
                  aria-pressed={!split}
                  title={W.unifiedDiff}
                  onClick={() => setSplit(false)}
                >
                  <RowsIcon size={13} />
                  <span>{W.unifiedDiff}</span>
                </button>
                <button
                  type="button"
                  className={split ? "selected" : ""}
                  aria-pressed={split}
                  title={W.splitDiff}
                  onClick={() => setSplit(true)}
                >
                  <ColumnsIcon size={13} />
                  <span>{W.splitDiff}</span>
                </button>
              </div>
            )}
            {mode === "preview" && (
              <span className="artifact-select">
                <select
                  aria-label={W.previewWidth}
                  value={previewWidth}
                  onChange={(event) => setPreviewWidth(event.target.value)}
                >
                  <option value="fit">{W.previewFit}</option>
                  <option value="768">{W.previewTablet}</option>
                  <option value="390">{W.previewPhone}</option>
                </select>
                <CaretDownIcon
                  className="artifact-select-caret"
                  size={11}
                  aria-hidden="true"
                />
              </span>
            )}
            <button
              type="button"
              className="artifact-icon-button"
              title={copied === "path" ? W.copied : W.copyPath}
              aria-label={copied === "path" ? W.copied : W.copyPath}
              onClick={() => copy("path")}
            >
              {copied === "path" ? (
                <CheckIcon size={15} />
              ) : (
                <CopyIcon size={15} />
              )}
              <span>{W.copyPath}</span>
            </button>
            <button
              type="button"
              className="artifact-icon-button"
              title={copied === "content" ? W.copied : copyLabel}
              aria-label={copied === "content" ? W.copied : copyLabel}
              onClick={() => copy("content")}
            >
              {copied === "content" ? (
                <CheckIcon size={15} />
              ) : (
                <CopyIcon size={15} />
              )}
              <span>{copyLabel}</span>
            </button>
            <button
              type="button"
              className="artifact-icon-button"
              title={
                contentId
                  ? feedbackLabel
                  : currentIdentity
                    ? F.reportUnavailable
                    : F.reportChecking
              }
              aria-label={feedbackLabel}
              aria-expanded={feedbackOpen}
              disabled={!contentId}
              onClick={() => {
                if (!contentId || !canEditFeedback()) return;
                focusRequested.current = !feedbackOpen;
                setFeedbackOpen(!feedbackOpen);
                setAdded(false);
              }}
            >
              <ChatCircleTextIcon size={15} />
            </button>
          </div>
        </div>
      </div>
      {mode === "diff" && review && (
        <ArtifactReviewNavigation
          review={review}
          fragment={card.scope === "fragment"}
          active={active && Boolean(reviewSource?.current())}
        />
      )}
      {active && currentIdentity && !contentId && (
        <p role="status">{F.reportUnavailable}</p>
      )}
      {workingDirectory && (
        <FileDeliveryActions
          card={card}
          toolsOpen={toolsOpen}
          workingDirectory={workingDirectory}
          active={active}
          onOpenHtml={onOpenHtml}
          onOpenFile={onOpenFile}
          identity={JSON.stringify([
            threadKey,
            workingDirectory,
            card.path,
            card.source,
            card.status,
            card.time,
            card.oldText,
            card.newText,
          ])}
        />
      )}
      <div
        ref={fileContent}
        className={`artifact-file-content${mode === "preview" ? " preview" : ""}`}
      >
        {mode === "diff" && (
          <FileDifference
            card={card}
            onLine={contentId ? selectLine : undefined}
            split={split}
            selection={selection}
            comparison={presented}
          />
        )}
        {(mode === "after" || mode === "before") && (
          <NumberedText
            key={mode}
            text={mode === "before" ? (card.oldText ?? "") : card.newText}
            locateLine={locating?.side === mode ? locating.line : undefined}
            side={mode}
            onLine={contentId ? selectLine : undefined}
            fragment={card.scope === "fragment"}
            selection={selection}
          />
        )}
        {mode === "compare" && (
          <div className="artifact-document-compare">
            <section>
              <h3>{W.fileBefore}</h3>
              {card.oldText === null ? (
                <p>{W.missingOriginal}</p>
              ) : (
                <DocumentText text={card.oldText} />
              )}
            </section>
            <section>
              <h3>{W.fileAfter}</h3>
              <DocumentText text={card.newText} />
            </section>
          </div>
        )}
        {(mode === "read-after" || mode === "read-before") && (
          <DocumentText
            key={mode}
            outline
            text={mode === "read-before" ? (card.oldText ?? "") : card.newText}
          />
        )}
        {mode === "preview" && (
          <div
            className="artifact-preview-viewport"
            style={{
              width: previewWidth === "fit" ? "100%" : `${previewWidth}px`,
            }}
          >
            <StaticHtmlPreview card={card} />
          </div>
        )}
      </div>
      {contentId && feedbackOpen && (
        <form
          className="artifact-feedback"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canEditFeedback() || !feedback.trim() || lineInvalid) return;
            const key = fileFeedbackKey(path, contentId);
            const current = fileFeedbackDrafts.entries(threadKey)[key];
            if (
              !current?.text.trim() ||
              current !== feedbackDraft ||
              !fileFeedbackDrafts.take(
                threadKey,
                key,
                fileFeedbackText(current),
                feedbackDestination,
              )
            )
              return;
            setPendingLocation(null);
            setAdded(true);
            if (waiting && canEditFeedback()) {
              setSelection(waiting);
              setFeedbackOpen(true);
              feedbackRef.current?.focus();
            } else setFeedbackOpen(false);
          }}
        >
          {waiting && (
            <div className="artifact-review-receipt">
              <span role="status">先将当前意见加入输入框，再写下一条。</span>
              <button
                type="button"
                onClick={() => {
                  setPendingLocation(null);
                  returnToSelection(selection);
                }}
              >
                继续写当前意见
              </button>
            </div>
          )}
          <div className="artifact-feedback-line-input">
            <label>
              <span>{W.feedbackLine}</span>
              <input
                aria-label={W.feedbackLine}
                placeholder={W.feedbackLinePlaceholder}
                value={lineInput}
                aria-invalid={lineInvalid}
                onChange={(event) => editLineInput(event.target.value)}
              />
            </label>
            <select
              aria-label={W.feedbackLineSide}
              value={lineSide}
              onChange={(event) =>
                editLineInput(
                  lineInput,
                  event.target.value as Selection["side"],
                )
              }
            >
              {card.oldText !== null && (
                <option value="before">{W.fileBefore}</option>
              )}
              <option value="after">{W.fileAfter}</option>
            </select>
          </div>
          <p
            className="artifact-feedback-line-hint"
            role={lineInvalid ? "alert" : undefined}
          >
            {lineInvalid
              ? W.feedbackLineInvalid(lineCount)
              : card.scope === "fragment"
                ? W.feedbackFragmentLines
                : W.feedbackFileLines}
          </p>
          {(selection || lineInput) && (
            <div className="artifact-feedback-location">
              <span>{location}</span>
              <button
                type="button"
                aria-label={W.feedbackClearLine}
                onClick={() => setSelection(null)}
              >
                <XIcon size={12} />
              </button>
            </div>
          )}
          <textarea
            ref={feedbackRef}
            aria-label={W.feedbackLabel}
            placeholder={W.feedbackPlaceholder}
            value={feedback}
            onChange={(event) => {
              setFeedback(event.target.value);
              setAdded(false);
            }}
            rows={2}
          />
          <div>
            <button type="submit" disabled={!feedback.trim() || lineInvalid}>
              {W.feedbackAdd}
            </button>
          </div>
        </form>
      )}
      {(added ||
        (onReviewDraft &&
          feedbackDestination &&
          composerDrafts.read(feedbackDestination.draftKey).text.trim())) && (
        <div className="artifact-review-receipt">
          {added && <span role="status">{W.feedbackAdded}</span>}
          {onReviewDraft && (
            <button
              type="button"
              disabled={!canEditFeedback()}
              onClick={onReviewDraft}
            >
              回到对话输入框
            </button>
          )}
        </div>
      )}
      {contentId && (
        <FileFeedbackDrafts
          feedbackDestination={feedbackDestination}
          threadKey={threadKey}
          path={card.path}
          excludeContentId={contentId}
        />
      )}
      <div className="artifact-provenance reader-origin" role="note">
        <span>{card.source === "diff" ? W.fileReported : W.fileInput}</span>
        {card.scope === "fragment" && <span>{W.fragmentNote}</span>}
        {card.status === "failed" ? (
          <span className="failed">{W.fileFailed}</span>
        ) : card.status !== "completed" ? (
          <span>
            {card.status === "pending" || card.status === "in_progress"
              ? W.filePending
              : W.fileUnknown}
          </span>
        ) : null}
        {presentation === "html" && !previewAvailable && (
          <span>{W.incompleteHtml}</span>
        )}
        {copied && (
          <span
            role="status"
            className={copied === "failed" ? "failed" : undefined}
          >
            {copied === "failed" ? W.copyFailed : W.copied}
          </span>
        )}
      </div>
    </section>
  );
}
