import { guardApprovalKey } from "./approval_visibility";
import { usesMacShortcuts } from "../runtime/platform_shortcuts";
import { permissionShortcutOption } from "../runtime/permission_shortcuts";
import { selectablePermissionOption } from "../runtime/permission_options";
import {
  compareLines,
  comparisonFor,
  type LineComparison,
} from "../runtime/line_diff";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { DiffComparisonNote } from "./DiffComparisonNote";
import { presentedToolKind } from "../runtime/tool_file_input";
/**
 * Transcript item renderers (F 稿 steps/approval/diff/settled/raw).
 * User-facing vocabulary only — see PRODUCT.md §5.
 */
import { useMemo, useState, type MouseEventHandler } from "react";
import { CopyIcon } from "@phosphor-icons/react";
import { useClipboardFeedback } from "./useClipboardFeedback";
import {
  MessageAttachments,
  MessageFileLink,
  MessageResultLink,
  type OpenMessageFile,
} from "./MessageContent";
import { TRANSCRIPT_SEARCH as S } from "../runtime/transcript_search_strings";
import { STRINGS } from "../runtime/strings";
import { THREAD_VIEW_STRINGS as T } from "../runtime/thread_view_strings";
import { ReportedDetails } from "./ReportedDetails";
import { SearchDisclosure, useSearchExpansion } from "./transcript-search";
import { MessageMediaVisibility } from "./message-media-visibility";
import type {
  PermissionOption,
  PlanEntry,
  TerminalCommandPermission,
  ThreadItem,
  ToolCallView,
  ToolContent,
} from "../runtime/sessions";

export function itemBlocks(items: ThreadItem[]): ThreadItem[][] {
  const blocks: ThreadItem[][] = [];
  for (const item of items) {
    const previous = blocks.at(-1);
    if (item.kind === "tool" && previous?.[0]?.kind === "tool") {
      previous.push(item);
    } else {
      blocks.push([item]);
    }
  }
  return blocks;
}

export function timeLabel(millis: number): string {
  if (!millis) return STRINGS.thread.historyMessage;
  const d = new Date(millis);
  return (
    String(d.getHours()).padStart(2, "0") +
    ":" +
    String(d.getMinutes()).padStart(2, "0")
  );
}

export function MessageCopyButton({ text }: { text: string }) {
  const { copy, status } = useClipboardFeedback(text);
  return (
    <span className="message-copy" data-copy-exclude>
      <button
        type="button"
        aria-label={T.copyMessage}
        title={T.copyMessage}
        onClick={() => void copy()}
      >
        <CopyIcon size={13} aria-hidden="true" />
      </button>
      {status && (
        <span role="status">
          {status === "copied" ? T.copied : T.copyFailed}
        </span>
      )}
    </span>
  );
}

/* ── 步骤流 ── */

function kindLabel(kind: string): string {
  return Object.hasOwn(T.toolKinds, kind)
    ? T.toolKinds[kind as keyof typeof T.toolKinds]
    : kind
      ? T.unknownToolKind(kind)
      : T.toolKinds.other;
}

/** Completion describes the step's state, not a verified side effect. */
function toolSummary(kind: string): string {
  const category = Object.hasOwn(T.toolKinds, kind)
    ? T.toolKinds[kind as keyof typeof T.toolKinds]
    : T.toolKinds.other;
  return `${category} · ${T.toolEnded}`;
}

function durationLabel(call: ToolCallView): string | null {
  if (call.status !== "completed" && call.status !== "failed") return null;
  if (call.startedAt <= 0 || call.endedAt === undefined)
    return STRINGS.thread.toolDurationUnknown;
  const end = call.endedAt;
  const secs = Math.max(0, (end - call.startedAt) / 1000);
  if (secs < 0.5) return "<1s";
  if (secs < 60) return `${secs.toFixed(1)}s`;
  const rounded = Math.round(secs);
  return `${Math.floor(rounded / 60)}m ${rounded % 60}s`;
}

function diffStats(content: ToolContent[]) {
  const results = content
    .filter((c) => c.type === "diff")
    .map((c) => comparisonFor(c));
  if (!results.length) return null;
  return {
    exact: results.every((r) => r.stats !== null),
    adds: results.reduce((sum, r) => sum + (r.stats?.adds ?? 0), 0),
    dels: results.reduce((sum, r) => sum + (r.stats?.removes ?? 0), 0),
    endings: results.reduce((sum, r) => sum + r.endingChanges.length, 0),
  };
}

function hasDetail(call: ToolCallView): boolean {
  return (
    call.content.length > 0 ||
    call.locations.length > 0 ||
    call.rawInput != null ||
    call.rawOutput !== undefined ||
    Boolean(call.reportedDetails && Object.keys(call.reportedDetails).length)
  );
}

function stepGlyph(status: string): { cls: string; ch: string } {
  switch (status) {
    case "completed":
      return { cls: "ok", ch: "✓" };
    case "failed":
      return { cls: "fail", ch: "✗" };
    case "in_progress":
      return { cls: "run", ch: "⟳" };
    default:
      return { cls: "wait", ch: "○" };
  }
}

const DIFF_LINE_CAP = 40;

export function DiffView({
  path,
  oldText,
  newText,
  comparison,
  status,
  onOpenFile,
}: {
  path: string;
  oldText: string | null;
  newText: string;
  comparison?: LineComparison;
  status?: string;
  onOpenFile?: OpenMessageFile;
}) {
  const expansion = useSearchExpansion();
  const result = useMemo(
    () => comparison ?? compareLines(oldText, newText),
    [comparison, oldText, newText],
  );
  const raw = result.precision === "unavailable";
  const clipped = result.rows.length > DIFF_LINE_CAP;
  const previewRows = 32;
  const shown = result.rows.slice(
    0,
    !clipped || expansion.materialized ? undefined : previewRows,
  );
  return (
    <div className="diff" ref={expansion.ref}>
      <div className="h">
        <span data-find-block>
          <MessageFileLink path={path} onOpenFile={onOpenFile}>
            {path}
          </MessageFileLink>
        </span>
        <span>{W.diffFragment}</span>
      </div>
      <DiffComparisonNote result={result} fragment />
      {raw
        ? expansion.materialized && (
            <div hidden={!expansion.open}>
              {oldText !== null ? (
                <>
                  <span>{W.fileBefore}</span>
                  <pre data-find-block>{oldText}</pre>
                </>
              ) : (
                <p>{W.missingOriginal}</p>
              )}
              <span>{W.fileAfter}</span>
              <pre data-find-block>{newText}</pre>
            </div>
          )
        : shown.map((row, index) => (
            <div
              key={index}
              className={
                result.precision !== "aligned"
                  ? "ctx"
                  : row.kind === "remove"
                    ? "del"
                    : row.kind === "add"
                      ? "add"
                      : "ctx"
              }
              hidden={clipped && !expansion.open && index >= previewRows}
            >
              {result.precision === "replacement" &&
                row.kind !== "same" &&
                row.kind !== shown[index - 1]?.kind && (
                  <div className="diff-side">
                    {row.kind === "remove" ? W.fileBefore : W.fileAfter}
                  </div>
                )}
              {result.precision !== "aligned"
                ? "  "
                : row.kind === "remove"
                  ? "− "
                  : row.kind === "add"
                    ? "+ "
                    : "  "}
              <span data-find-block>{row.text}</span>
            </div>
          ))}
      {(clipped || raw) && (
        <div className="more">
          <button
            type="button"
            className="step-toggle"
            aria-expanded={expansion.open}
            onClick={expansion.toggle}
          >
            {expansion.open
              ? S.collapseDiff
              : raw
                ? W.diffShowRaw
                : S.expandDiff(result.rows.length - previewRows)}
          </button>
        </div>
      )}
      {status && status !== "completed" && (
        <p className="diff-status">
          {status === "failed"
            ? W.fileFailed
            : status === "pending" || status === "in_progress"
              ? W.filePending
              : W.fileUnknown}
        </p>
      )}
      <details className="diff-provenance">
        <summary>{W.diffDetails}</summary>
        <p>{W.fileReported}</p>
        <p>{W.fragmentNote}</p>
      </details>
    </div>
  );
}

/** `rawOutput` rendered in a step's detail: the string itself, an
 *  object's `output` field, or the whole value serialized. */
function rawOutputText(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (raw && typeof raw === "object") {
    const output = (raw as { output?: unknown }).output;
    if (typeof output === "string") return output;
  }
  return safeStringify(raw);
}

function ToolInput({
  input,
  showMissing = false,
}: {
  input: unknown;
  showMissing?: boolean;
}) {
  if (input === undefined || input === null)
    return showMissing ? (
      <p className="ap-sub">{STRINGS.thread.permissionInputMissing}</p>
    ) : null;
  const fields =
    input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : null;
  const command = typeof fields?.command === "string" ? fields.command : null;
  const cwd = typeof fields?.cwd === "string" ? fields.cwd : null;
  return (
    <div className="tool-input">
      {command !== null && (
        <>
          <div className="step-locs">{STRINGS.thread.inputCommand}</div>
          <pre className="step-text" data-find-block>
            {command}
          </pre>
        </>
      )}
      {cwd !== null && (
        <>
          <div className="step-locs">{STRINGS.thread.inputCwd}</div>
          <pre className="step-text" data-find-block>
            {cwd}
          </pre>
        </>
      )}
      <SearchDisclosure
        className="raw-block"
        renderBody={() => <pre data-find-block>{safeStringify(input)}</pre>}
      >
        <summary>{STRINGS.thread.fullInput}</summary>
      </SearchDisclosure>
    </div>
  );
}

function ToolDetail({
  call,
  activity,
  onOpenFile,
}: {
  call: ToolCallView;
  activity?: "active" | "finished" | "unknown";
  onOpenFile?: OpenMessageFile;
}) {
  const rawOutput =
    call.rawOutput === undefined ? "" : rawOutputText(call.rawOutput);
  return (
    <div className="step-detail">
      <div className="step-locs">
        {kindLabel(presentedToolKind(call))}
        {call.title || call.name ? (
          <>
            {" "}
            · <span data-find-block>{call.title || call.name}</span>
          </>
        ) : (
          ""
        )}
      </div>
      <ToolInput input={call.rawInput} />
      {call.locations.length > 0 && (
        <div className="step-locs">
          {call.locations.map((location, index) => (
            <span key={index} data-find-block>
              {index > 0 && "  "}
              <MessageFileLink path={location.path} onOpenFile={onOpenFile}>
                {location.path}
                {location.line ? `:${location.line}` : ""}
              </MessageFileLink>
            </span>
          ))}
        </div>
      )}
      {call.content.map((c, i) => {
        if (c.type === "diff") {
          return (
            <DiffView
              key={i}
              path={c.path}
              oldText={c.oldText}
              newText={c.newText}
              comparison={comparisonFor(c)}
              status={activity === "unknown" ? "unknown" : call.status}
              onOpenFile={onOpenFile}
            />
          );
        }
        if (c.type === "text") {
          return (
            <pre key={i} className="step-text" data-find-block>
              {c.text}
            </pre>
          );
        }
        if (c.type === "link") {
          return (
            <pre key={i} className="step-text" data-find-block>
              <MessageResultLink href={c.uri} onOpenFile={onOpenFile}>
                {c.name}
              </MessageResultLink>
              {"\n" + c.uri}
            </pre>
          );
        }
        if (c.type === "attachment") {
          return (
            <MessageAttachments
              key={i}
              attachments={[c.attachment]}
              onOpenFile={onOpenFile}
            />
          );
        }
        return (
          <pre key={i} className="step-text" data-find-block>
            {safeStringify(c.type === "raw" ? c.value : c)}
          </pre>
        );
      })}
      {rawOutput.length > 0 && (
        <pre className="step-text" data-find-block>
          {rawOutput}
        </pre>
      )}
      <ReportedDetails details={call.reportedDetails} />
    </div>
  );
}

export function ToolStep({
  call,
  transcriptItemId,
  activity,
  onOpenArtifacts,
  onOpenFile,
}: {
  call: ToolCallView;
  transcriptItemId?: string;
  activity?: "active" | "finished" | "unknown";
  onOpenArtifacts?: MouseEventHandler<HTMLButtonElement>;
  onOpenFile?: OpenMessageFile;
}) {
  const expansion = useSearchExpansion();
  const historicalLabel =
    call.historyOutcome && T.toolOutcome[call.historyOutcome];
  const glyph =
    activity === "unknown" && !historicalLabel
      ? { cls: "wait", ch: "?" }
      : stepGlyph(historicalLabel ? "failed" : call.status);
  const stats = diffStats(call.content);
  const duration = durationLabel(call);
  const loc = call.locations[0]?.path;
  return (
    <div
      ref={expansion.ref}
      data-tool-item={transcriptItemId}
      tabIndex={transcriptItemId ? -1 : undefined}
    >
      <div className="step">
        <span className={`g ${glyph.cls}`}>{glyph.ch}</span>
        <span className="cmd">
          {historicalLabel
            ? `${kindLabel(presentedToolKind(call))} · ${historicalLabel}`
            : call.status === "completed" && activity !== "unknown"
              ? toolSummary(presentedToolKind(call))
              : kindLabel(presentedToolKind(call))}
          {loc && (
            <span className="loc">
              <MessageFileLink path={loc} onOpenFile={onOpenFile}>
                {loc}
              </MessageFileLink>
            </span>
          )}
        </span>
        {hasDetail(call) && (
          <button
            type="button"
            className="step-toggle"
            aria-expanded={expansion.open}
            onClick={expansion.toggle}
          >
            {STRINGS.thread.toolDetail}
          </button>
        )}
        {onOpenArtifacts && (
          <button
            type="button"
            className="step-toggle"
            onClick={onOpenArtifacts}
          >
            {T.viewArtifacts}
          </button>
        )}
        <span className="tail">
          {stats && (
            <>
              {stats.exact ? (
                <span title={W.diffReports}>
                  <span className="add">+{stats.adds}</span>{" "}
                  <span className="del">−{stats.dels}</span>
                </span>
              ) : (
                <span>{W.diffPartial}</span>
              )}
              {stats.endings > 0 && (
                <span> · {W.diffEndings(stats.endings)}</span>
              )}
              {" · "}
            </>
          )}
          {activity === "unknown"
            ? call.resultUnconfirmed === "background"
              ? STRINGS.thread.backgroundPending
              : STRINGS.thread.toolResultUnknown
            : call.status === "in_progress"
              ? "…"
              : (duration ?? "")}
        </span>
      </div>
      {expansion.materialized && (
        <div hidden={!expansion.open}>
          <MessageMediaVisibility visible={expansion.open}>
            <ToolDetail
              call={call}
              activity={activity}
              onOpenFile={onOpenFile}
            />
          </MessageMediaVisibility>
        </div>
      )}
    </div>
  );
}

export function ToolOutcomeChips({
  items,
  activity,
}: {
  items: readonly ThreadItem[];
  activity: (call: ToolCallView) => "active" | "finished" | "unknown";
}) {
  let background = false;
  let unknown = false;
  let interrupted = false;
  let rejected = false;
  let failed = false;
  for (const item of items) {
    if (item.kind !== "tool") continue;
    const { call } = item;
    if (call.resultUnconfirmed === "background") background = true;
    else if (activity(call) === "unknown") unknown = true;
    if (call.historyOutcome === "interrupted") interrupted = true;
    else if (call.historyOutcome === "user-rejected") rejected = true;
    else if (call.status === "failed" && activity(call) === "finished")
      failed = true;
  }
  return (
    <>
      {background && <span>{STRINGS.thread.backgroundPending}</span>}
      {unknown && <span>{STRINGS.thread.toolResultUnknown}</span>}
      {interrupted && (
        <span className="workspace-step-failed">{W.stepsInterrupted}</span>
      )}
      {rejected && (
        <span className="workspace-step-failed">{W.stepsUserRejected}</span>
      )}
      {failed && <span className="workspace-step-failed">{W.stepsFailed}</span>}
    </>
  );
}

/* ── 计划 ── */

export function PlanBlock({ entries }: { entries: PlanEntry[] }) {
  return (
    <div className="plan">
      <div className="plan-label">{STRINGS.thread.plan}</div>
      {entries.map((e, i) => {
        const cls =
          e.status === "completed"
            ? "done"
            : e.status === "in_progress"
              ? "active"
              : "";
        const ch =
          e.status === "completed"
            ? "✓"
            : e.status === "in_progress"
              ? "⟳"
              : "○";
        return (
          <div key={i} className={`plan-item ${cls}`}>
            <span className="pg">{ch}</span>
            <span data-find-block>{e.content}</span>
          </div>
        );
      })}
    </div>
  );
}

/* ── 未识别更新（折叠保留） ── */

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

export function RawBlock({
  update,
  label,
}: {
  update: unknown;
  label?: string;
}) {
  return (
    <SearchDisclosure
      className="raw-block"
      renderBody={() => <pre data-find-block>{safeStringify(update)}</pre>}
    >
      <summary>{label ?? STRINGS.thread.rawUpdate}</summary>
    </SearchDisclosure>
  );
}

/* ── 审批卡 ── */

function optionLabel(
  option: PermissionOption,
  isTerminalCommand: boolean,
): string {
  switch (option.kind) {
    case "allow_once":
      return isTerminalCommand
        ? STRINGS.thread.permissionApproveCommandOnce
        : STRINGS.thread.approve;
    case "allow_always":
      return STRINGS.thread.approveRemember;
    case "reject_once":
      return STRINGS.thread.reject;
    case "reject_always":
      return STRINGS.thread.rejectForever;
    default:
      return option.name || option.optionId;
  }
}

function optionClass(option: PermissionOption): string {
  if (option.kind === "allow_once") return "btn btn-primary";
  if (option.kind === "allow_always") return "btn btn-ghost";
  return "btn btn-text";
}

function optionKbd(option: PermissionOption): string | null {
  // Bare Enter/Backspace never decide — every approval needs the modifier.
  const mac = usesMacShortcuts();
  if (option.kind === "allow_once") return mac ? "⌘↵" : "Ctrl+Enter";
  if (option.kind === "allow_always") return mac ? "⌘⌥↵" : "Ctrl+Alt+Enter";
  if (option.kind === "reject_once") return mac ? "⌘⌫" : "Ctrl+Backspace";
  return null;
}

function permissionSubtitle(
  kind: string,
  locations: { path: string }[],
): string {
  const file = locations[0]?.path;
  switch (kind) {
    case "execute":
      return STRINGS.thread.permissionCommand;
    case "edit":
    case "delete":
    case "move":
      return STRINGS.thread.permissionEdit + (file ? ` · ${file}` : "");
    default:
      return file
        ? `${STRINGS.thread.permissionOther} · ${file}`
        : STRINGS.thread.permissionOther;
  }
}

function visibleCommandValue(value: string): string {
  return JSON.stringify(value).replace(
    /[\p{Cc}\p{Z}\p{Default_Ignorable_Code_Point}]/gu,
    (character) =>
      character === " "
        ? character
        : `\\u{${character.codePointAt(0)?.toString(16)}}`,
  );
}

function TerminalCommandInput({
  program,
  args,
  cwd,
}: TerminalCommandPermission) {
  return (
    <div className="tool-input">
      <div className="step-locs">{STRINGS.thread.inputProgram}</div>
      <pre className="step-text" data-find-block>
        {visibleCommandValue(program)}
      </pre>
      <div className="step-locs">{STRINGS.thread.inputArguments}</div>
      <pre className="step-text" data-find-block>
        {args.length === 0
          ? STRINGS.thread.inputNoArguments
          : args.map((arg, index) => (
              <code key={index}>
                {visibleCommandValue(arg)}
                {index + 1 < args.length ? "\n" : ""}
              </code>
            ))}
      </pre>
      <div className="step-locs">{STRINGS.thread.inputCwd}</div>
      <pre className="step-text" data-find-block>
        {visibleCommandValue(cwd)}
      </pre>
    </div>
  );
}

export function ApprovalCard({
  title,
  kind,
  locations,
  rawInput,
  reportedToolInput,
  terminalCommand,
  options,
  onPick,
  disabled = false,
  showShortcuts = true,
  statusLabel,
}: {
  title: string;
  statusLabel?: string;
  showShortcuts?: boolean;
  kind: string;
  locations: { path: string }[];
  rawInput?: unknown;
  reportedToolInput?: unknown;
  terminalCommand?: TerminalCommandPermission | null;
  options: PermissionOption[];
  onPick: (option: PermissionOption) => void;
  disabled?: boolean;
}) {
  const isTerminalCommand = terminalCommand !== undefined;
  const ordered = [...options].sort((a, b) => {
    const rank = (k: string) => (k.startsWith("allow") ? 0 : 1);
    return rank(a.kind) - rank(b.kind);
  });
  return (
    <div className="approval">
      <div className="tag">
        <i />
        {statusLabel ?? T.approval}
      </div>
      <div className="ap-title">
        {isTerminalCommand
          ? STRINGS.thread.permissionCommand
          : title || STRINGS.thread.permissionOther}
      </div>
      {terminalCommand ? (
        <TerminalCommandInput {...terminalCommand} />
      ) : isTerminalCommand ? (
        <p className="ap-sub" role="status">
          {STRINGS.thread.permissionCommandDetailsUnavailable}
        </p>
      ) : (
        <>
          <div className="ap-sub">{permissionSubtitle(kind, locations)}</div>
          {rawInput == null && reportedToolInput != null && (
            <div className="ap-sub">
              {STRINGS.thread.permissionInputFromTool}
            </div>
          )}
          <ToolInput input={rawInput ?? reportedToolInput} showMissing />
        </>
      )}
      {options.some(
        (option) => !selectablePermissionOption(options, option),
      ) && <p role="status">{STRINGS.thread.permissionOptionsUnavailable}</p>}
      <div className="ap-actions">
        {ordered.map((option, index) => {
          const kbd =
            showShortcuts &&
            permissionShortcutOption(options, option.kind) === option
              ? optionKbd(option)
              : null;
          const label = optionLabel(option, isTerminalCommand);
          return (
            <button
              key={`${index}:${option.optionId}`}
              type="button"
              className={optionClass(option)}
              disabled={
                disabled || !selectablePermissionOption(options, option)
              }
              data-shortcut-index={kbd ? options.indexOf(option) : undefined}
              onKeyDown={guardApprovalKey}
              onKeyUp={guardApprovalKey}
              onClick={() => onPick(option)}
            >
              <span>{label}</span>
              {!isTerminalCommand && option.name && option.name !== label && (
                <small className="permission-option-detail">
                  {option.name}
                </small>
              )}
              {kbd && <span className="kbd">{kbd}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
