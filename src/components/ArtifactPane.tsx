import "./reading-surface.css";
import { InlineReadingPositions } from "./reading_preferences";
import {
  readingChoices,
  ReadingFileSwitch,
  type FileSwitchIntent,
} from "./ReadingFileSwitch";
import { OpenedFileView } from "./OpenedFileView";
import { FilePreviewPicker } from "./FilePreviewPicker";
import { ReportedFilesList } from "./ReportedFilesList";
import { useContentOwner } from "./useContentOwner";
import {
  isReportedArtifactCurrent,
  reportedArtifactFiles,
  type ReportedArtifactFile,
  type ReportedArtifactOrigin,
} from "../runtime/reported_artifacts";
import type { OpenFilePreview, VerifiedFile } from "../runtime/file_delivery";
import type { AttachmentPdfPreviewTarget } from "../runtime/attachment_search_source";
import {
  composerDrafts,
  fileFeedbackDrafts,
  fileFeedbackKey,
  type SavedFileFeedback,
  type FileFeedbackDestination,
} from "../runtime/drafts";
import type { PreviewReadingPositionRef } from "../runtime/preview_reading_position";
import { BrowserWorkspace } from "./BrowserWorkspace";
import {
  browserSurfaceGuard,
  browserWorkspaceClient,
  rememberedBrowserPagesClient,
} from "../runtime/browser_surface";
import type { RememberedBrowserOwner } from "../runtime/browser_remembered";
import { BROWSER_WORKSPACE_STRINGS as B } from "../runtime/browser_workspace_strings";
/**
 * 产物抽屉：右侧可拖宽面板，列出会话产物 ——
 * diff 卡（tool_call diff 内容：旧文本行为删除、新文本行为新增）与
 * 命令卡（execute 调用的输出尾部等宽文本）。数据全部来自 thread
 * items（见 paneCards）。
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";

import type { BrowserWorkspaceState } from "../runtime/browser_workspace";
import {
  ArrowsInSimpleIcon,
  ArrowsOutSimpleIcon,
  CaretDownIcon,
  CopyIcon,
  FileTextIcon,
  TerminalWindowIcon,
  SidebarSimpleIcon,
} from "@phosphor-icons/react";
import {
  artifactFileChoices,
  artifactPaneCards,
  selectedArtifactFile,
} from "../runtime/artifact_view";
import { paneCards } from "../runtime/artifacts";
import { unfinishedStoppedToolCallIds } from "../runtime/stopped_tool_results";
import { FileArtifactView, feedbackContentId } from "./FileArtifactView";
import { threads, type PaneCard, type ThreadState } from "../runtime/sessions";
import { STRINGS } from "../runtime/strings";
import { THREAD_VIEW_STRINGS as T } from "../runtime/thread_view_strings";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { ARTIFACT_OUTPUT as O } from "../runtime/artifact_output_strings";
import {
  artifactPaneWidth,
  clampArtifactWidth,
  MAX_ARTIFACT_WIDTH,
  MIN_ARTIFACT_WIDTH,
} from "../runtime/artifact_pane_width";

/** 命令卡渲染的输出尾部行数。 */
const TERMINAL_LINE_CAP = 200;

function CommandCard({
  card,
}: {
  card: Extract<PaneCard, { kind: "command" | "log" }>;
}) {
  const tail = useMemo(() => {
    const lines = card.output.split("\n");
    const clipped = lines.length > TERMINAL_LINE_CAP;
    return {
      clipped,
      text: clipped ? lines.slice(-TERMINAL_LINE_CAP).join("\n") : card.output,
    };
  }, [card.output]);
  const truncated = tail.clipped || card.outputTruncated;
  const statusLabel = card.historyOutcome
    ? T.toolOutcome[card.historyOutcome]
    : card.status === "failed"
      ? STRINGS.artifacts.failedLog
      : card.status === "pending"
        ? W.stepsPending
        : card.status === "in_progress"
          ? W.stepsRunning
          : card.status !== "completed"
            ? STRINGS.thread.toolResultUnknown
            : card.kind === "log"
              ? STRINGS.artifacts.log
              : null;
  return (
    <div className="a-card">
      <div className="a-card-h">
        <span className="a-path">{card.title}</span>
        {statusLabel && <span className="a-sub">{statusLabel}</span>}
      </div>
      {truncated && (
        <div className="a-note">{STRINGS.artifacts.terminalTruncated}</div>
      )}
      {card.outputIncomplete && <div className="a-note">{O.incomplete}</div>}
      {card.output && <pre className="a-term">{tail.text}</pre>}
    </div>
  );
}

export interface OpenedFileRequest {
  taskKey: string;
  cwd: string;
  path: string;
  expectedFile?: VerifiedFile;
  selectedFile?: VerifiedFile;
  selection: number;
  pdfSearchTarget?: AttachmentPdfPreviewTarget;
}

interface OpenedFileEntry {
  path: string;
  expectedFile?: VerifiedFile;
  selectedFile?: VerifiedFile;
  position: PreviewReadingPositionRef;
}

interface OpenedFiles {
  owner: string;
  selected: (OpenedFileRequest & { scope: string | null }) | null;
  entries: OpenedFileEntry[];
}

// Retain navigation and reading positions only. Every selection rereads the file.
const OPENED_FILES_LIMIT = 24;
const NO_OPENED_FILES: OpenedFileEntry[] = [];

export function ArtifactPane({
  thread,
  active = true,
  open = true,
  contentMode: requestedMode,
  onContentModeChange,
  onBrowserStateChange,
  onBrowserOwnersChange,
  browserToolbar,
  fileRequest,
  returnFocusRef,
  rememberedBrowserOwner = null,
  feedbackDestination,
  locateFeedbackRef,
  focusFeedbackDraftRef,
}: {
  focusFeedbackDraftRef?: RefObject<(() => void) | null>;
  locateFeedbackRef?: RefObject<
    ((entry: SavedFileFeedback, opener: HTMLElement) => Promise<boolean>) | null
  >;
  feedbackDestination?: FileFeedbackDestination;
  rememberedBrowserOwner?: RememberedBrowserOwner | null;
  thread: ThreadState;
  active?: boolean;
  open?: boolean;
  contentMode?: "files" | "browser";
  onContentModeChange?: (mode: "files" | "browser") => void;
  onBrowserStateChange?: (state: BrowserWorkspaceState | null) => void;
  onBrowserOwnersChange?: (ownsPages: boolean) => void;
  browserToolbar?: ReactNode;
  fileRequest?: OpenedFileRequest | null;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const [widthPreference, setWidthPreference] = useState(
    artifactPaneWidth.getSnapshot(),
  );
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const [localMode, setLocalMode] = useState<"files" | "browser">("files");
  const contentMode = requestedMode ?? localMode;
  const [locatedFeedback, setLocatedFeedback] = useState<{
    owner: string;
    entry: SavedFileFeedback;
  } | null>(null);
  const feedbackLocation =
    locatedFeedback?.owner === thread.key
      ? {
          entry: locatedFeedback.entry,
          consume: () =>
            setLocatedFeedback((current) =>
              current === locatedFeedback ? null : current,
            ),
        }
      : undefined;
  const feedbackNavigation = useRef(0);
  const ownsConversation = useContentOwner(thread, active);

  const [nativeVisible, setNativeVisible] = useState(false);
  const filesOwner = JSON.stringify([thread.key, thread.cwd]);
  const [openedFiles, setOpenedFiles] = useState<OpenedFiles | null>(null);
  const ownedFiles = openedFiles?.owner === filesOwner ? openedFiles : null;
  const openedFile = ownedFiles?.selected ?? null;
  const openedEntries = ownedFiles?.entries ?? NO_OPENED_FILES;
  const fileSelection = useRef(0);
  const reportedReturn = useRef<ReportedArtifactFile | null>(null);
  const [htmlRequest, setHtmlRequest] = useState<{
    taskKey: string;
    file: VerifiedFile;
  } | null>(null);
  useEffect(() => {
    if (!active || !open || htmlRequest?.taskKey !== thread.key)
      setHtmlRequest(null);
  }, [active, open, thread.key]);
  const roundId = thread.artifactPaneTarget?.roundId ?? null;
  const reportedScope = JSON.stringify([filesOwner, roundId]);
  const [reportedLocation, setReportedLocation] = useState<{
    scope: string;
    expanded: boolean;
  } | null>(null);
  const displayed = open || nativeVisible;
  const showingBrowser = contentMode === "browser" || nativeVisible;
  useEffect(() => {
    if (!active || !displayed) return;
    const sync = () => setWidthPreference(artifactPaneWidth.getSnapshot());
    const unsubscribe = artifactPaneWidth.subscribe(sync);
    sync();
    void artifactPaneWidth.load();
    return unsubscribe;
  }, [active, displayed]);
  const ownsContent = useContentOwner(
    thread,
    active && open && !showingBrowser,
    roundId,
  );
  // A selected file also owns navigation within the same conversation/scope.
  // Retire synchronously on explicit actions and on incoming request changes;
  // returning to the same file must not revive an earlier dialog or receipt.
  const pickerIdentity = JSON.stringify([
    fileRequest?.taskKey,
    fileRequest?.cwd,
    fileRequest?.path,
    fileRequest?.selection,
    openedFile,
    thread.artifactPaneTarget?.selected ?? thread.artifactPaneSelection,
  ]);
  const pickerOwner = useRef({ identity: pickerIdentity, token: {} });
  if (pickerOwner.current.identity !== pickerIdentity)
    pickerOwner.current = { identity: pickerIdentity, token: {} };
  const pickerToken = pickerOwner.current.token;
  const ownsPicker = () =>
    ownsContent() && pickerOwner.current.token === pickerToken;
  const contentFeedbackDestination = feedbackDestination && {
    ...feedbackDestination,
    isCurrent: () => ownsPicker() && feedbackDestination.isCurrent(),
  };
  const retirePicker = () => {
    pickerOwner.current = { identity: pickerOwner.current.identity, token: {} };
  };
  const showOpenedFile = (request: OpenedFileRequest) => {
    setOpenedFiles((previous) => {
      const entries = previous?.owner === filesOwner ? previous.entries : [];
      const existing = entries.find((entry) => entry.path === request.path);
      const entry: OpenedFileEntry = {
        path: request.path,
        expectedFile: request.expectedFile,
        selectedFile: request.selectedFile,
        position: existing?.position ?? { current: null },
      };
      return {
        owner: filesOwner,
        selected: { ...request, scope: roundId },
        entries: existing
          ? entries.map((item) => (item === existing ? entry : item))
          : [...entries, entry].slice(-OPENED_FILES_LIMIT),
      };
    });
  };
  const showFileList = () => {
    setOpenedFiles((previous) =>
      previous?.owner === filesOwner && previous.selected
        ? { ...previous, selected: null }
        : previous,
    );
  };
  useEffect(() => {
    setOpenedFiles((previous) =>
      previous?.owner === filesOwner ? previous : null,
    );
  }, [filesOwner]);
  useEffect(() => {
    if (roundId !== null) {
      showFileList();
      setLocalMode("files");
      onContentModeChange?.("files");
    }
  }, [thread.key, thread.cwd, roundId]);
  const chooseContent = (mode: "files" | "browser") => {
    if (mode !== contentMode) retirePicker();
    setLocalMode(mode);
    onContentModeChange?.(mode);
  };
  useEffect(() => {
    if (
      !fileRequest ||
      fileRequest.taskKey !== thread.key ||
      fileRequest.cwd !== thread.cwd ||
      !active ||
      !open
    )
      return;
    reportedReturn.current = null;
    showOpenedFile({ ...fileRequest, cwd: thread.cwd });
    chooseContent("files");
  }, [fileRequest, thread.key]);
  const openFile: OpenFilePreview = (path, source) => {
    if (!ownsContent()) return;
    retirePicker();
    reportedReturn.current = null;
    showOpenedFile({
      taskKey: thread.key,
      cwd: thread.cwd,
      path,
      ...source,
      selection: --fileSelection.current,
    });
    chooseContent("files");
  };
  const reopenFile = ({ path, expectedFile, selectedFile }: OpenedFileEntry) =>
    openFile(
      path,
      expectedFile ? { expectedFile } : selectedFile && { selectedFile },
    );
  const locateFeedback = async (
    entry: SavedFileFeedback,
    opener: HTMLElement,
  ) => {
    const request = ++feedbackNavigation.current;
    const navigationToken = pickerOwner.current.token;
    const key = fileFeedbackKey(entry.path, entry.contentId);
    const isCurrent = () =>
      ownsConversation() &&
      feedbackNavigation.current === request &&
      pickerOwner.current.token === navigationToken &&
      fileFeedbackDrafts.entries(thread.key)[key] === entry;
    if (!isCurrent() || !entry.contentId) return false;
    let found:
      | {
          item: Extract<ThreadState["items"][number], { kind: "tool" }>;
          content: unknown;
          key: string;
        }
      | undefined;
    const disk = entry.contentId.startsWith("disk:")
      ? openedEntries.find(
          (file) =>
            file.path === entry.path ||
            file.expectedFile?.resolvedPath === entry.path ||
            file.selectedFile?.resolvedPath === entry.path,
        )
      : undefined;
    if (entry.contentId.startsWith("reported-")) {
      const stopped = unfinishedStoppedToolCallIds(thread);
      for (let i = thread.items.length - 1; i >= 0 && isCurrent(); i--) {
        const item = thread.items[i];
        if (!item || item.kind !== "tool") continue;
        const content = item.call.content;
        const cards = paneCards({ ...thread, items: [item] }, 0, stopped);
        for (const { key, card } of artifactFileChoices(cards, item)) {
          if (card.path !== entry.path || !isCurrent()) continue;
          const id = await feedbackContentId({
            ...card,
            fragmentNumber: card.fragment?.number,
            fragmentToolCallId: card.fragment?.toolCallId,
          }).catch(() => null);
          if (
            id === entry.contentId &&
            thread.items[i] === item &&
            item.call.content === content
          ) {
            found = { item, content, key };
            break;
          }
        }
        if (found) break;
      }
    }
    if (!isCurrent() || (!disk && !found)) return false;
    browserSurfaceGuard.runLatest(() => {
      if (
        !isCurrent() ||
        (found &&
          (found.item.call.content !== found.content ||
            !thread.items.includes(found.item)))
      )
        return;
      if (returnFocusRef) returnFocusRef.current = opener;
      setLocatedFeedback({ owner: thread.key, entry: { ...entry } });
      chooseContent("files");
      if (found) {
        showFileList();
        threads.openArtifactPane(thread.key, found.item.id, found.key);
      } else if (disk) {
        showOpenedFile({
          taskKey: thread.key,
          cwd: thread.cwd,
          path: disk.path,
          expectedFile: disk.expectedFile,
          selectedFile: disk.selectedFile,
          selection: --fileSelection.current,
        });
        threads.openArtifactPane(
          thread.key,
          roundId ?? undefined,
          thread.artifactPaneTarget?.selected,
        );
      }
    });
    return true;
  };
  const currentLookup = useRef(locateFeedback);
  currentLookup.current = locateFeedback;
  useEffect(() => {
    if (!locateFeedbackRef || !active) return;
    const locate: NonNullable<typeof locateFeedbackRef.current> = (...args) =>
      currentLookup.current(...args);
    locateFeedbackRef.current = locate;
    return () => {
      if (locateFeedbackRef.current === locate)
        locateFeedbackRef.current = null;
    };
  }, [locateFeedbackRef, active]);
  const openReportedFile = (entry: ReportedArtifactFile) => {
    if (!ownsContent() || !isReportedArtifactCurrent(thread, roundId, entry))
      return;
    openFile(entry.path);
    reportedReturn.current = entry;
  };
  const openReportedSource = (
    entry: ReportedArtifactFile,
    origin: ReportedArtifactOrigin,
  ) => {
    if (
      !ownsContent() ||
      !entry.origins.includes(origin) ||
      !isReportedArtifactCurrent(thread, roundId, entry)
    )
      return;
    retirePicker();
    threads.openArtifactPane(
      thread.key,
      origin.toolItemId,
      `file:${entry.path}`,
    );
  };
  const fileSwitchIntent = useRef<FileSwitchIntent | null>(null);
  const currentFile = openedFile?.scope === roundId ? openedFile : null;
  const readingPosition = openedEntries.find(
    (entry) => entry.path === currentFile?.path,
  )?.position;
  const openHtml = (file: VerifiedFile) => {
    if (!ownsPicker()) return;
    setHtmlRequest({ taskKey: thread.key, file });
    chooseContent("browser");
  };
  const closeContent = () => {
    retirePicker();
    threads.closeArtifactPane(thread.key);
  };
  const drag = useRef<{
    pointerId: number;
    startX: number;
    startWidth: number;
  } | null>(null);
  useEffect(() => {
    drag.current = null;
    setDragWidth(null);
  }, [thread.key, active, displayed]);
  const paneRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const [expanded, setExpanded] = useState(false);
  const expansion = useRef(expanded);
  expansion.current = expanded;
  const synchronizeOverlay = useRef<(() => void) | null>(null);
  const returnToReviewDraft = () => {
    if (
      !ownsConversation() ||
      !feedbackDestination?.isCurrent() ||
      !composerDrafts.read(feedbackDestination.draftKey).text.trim()
    )
      return;
    const pane = paneRef.current,
      workspace = pane?.closest(".conversation-workspace");
    const main = workspace?.querySelector<HTMLElement>(".thread-main");
    const input = main?.querySelector<HTMLTextAreaElement>("textarea.c-input");
    if (!pane || !workspace || !main || !input || input.disabled) return;
    const doc = input.ownerDocument,
      win = doc.defaultView;
    if (!win || doc.querySelector("dialog[open],[aria-modal=true]")) return;
    const target = input.getBoundingClientRect(),
      bounds = pane.getBoundingClientRect();
    const overlap =
      bounds.left < target.right &&
      bounds.right > target.left &&
      bounds.top < target.bottom &&
      bounds.bottom > target.top;
    const covered =
      main.inert ||
      expanded ||
      (["absolute", "fixed"].includes(win.getComputedStyle(pane).position) &&
        overlap);
    const focus = () => {
      if (
        feedbackDestination.isCurrent() &&
        input.isConnected &&
        workspace.contains(input) &&
        !input.disabled &&
        !input.closest("[inert],[hidden]") &&
        !doc.querySelector("dialog[open],[aria-modal=true]") &&
        input.getClientRects().length
      ) {
        input.focus({ preventScroll: true });
      }
    };
    if (covered) {
      closeContent();
      win.requestAnimationFrame(focus);
    } else focus();
  };

  const currentReviewDraft = useRef(returnToReviewDraft);
  currentReviewDraft.current = returnToReviewDraft;
  useEffect(() => {
    if (!active || !focusFeedbackDraftRef) return;
    const focus = () => currentReviewDraft.current();
    focusFeedbackDraftRef.current = focus;
    return () => {
      if (focusFeedbackDraftRef.current === focus)
        focusFeedbackDraftRef.current = null;
    };
  }, [active, focusFeedbackDraftRef]);

  useEffect(() => {
    if (!active || !displayed) return;
    const pane = paneRef.current;
    if (!pane) return;
    const main = pane
      .closest(".conversation-workspace")
      ?.querySelector<HTMLElement>(".thread-main");
    const media = window.matchMedia("(max-width: 1100px)");
    let previous =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body &&
      document.activeElement !== document.documentElement &&
      !pane.contains(document.activeElement)
        ? document.activeElement
        : null;
    const originalInert = main?.inert ?? false;
    const update = () => {
      if (media.matches || expansion.current) {
        const focused = document.activeElement;
        // At the overlay breakpoint, the covered composer and approval controls
        // must leave both pointer and keyboard navigation until content closes.
        if (focused instanceof HTMLElement && main?.contains(focused))
          previous = focused;
        if (main) main.inert = true;
        if (
          main?.contains(focused) ||
          focused === document.body ||
          focused === document.documentElement
        )
          closeRef.current?.focus({ preventScroll: true });
      } else if (main) main.inert = originalInert;
    };
    synchronizeOverlay.current = update;
    update();
    media.addEventListener("change", update);
    return () => {
      if (synchronizeOverlay.current === update)
        synchronizeOverlay.current = null;
      media.removeEventListener("change", update);
      if (main) main.inert = originalInert;
      const target = returnFocusRef?.current ?? previous;
      const restoreFocus = () => {
        const focused = document.activeElement;
        if (
          (!focused ||
            pane.contains(focused) ||
            focused === document.body ||
            focused === document.documentElement) &&
          target?.isConnected &&
          !pane.contains(target) &&
          !target.closest("[hidden], [inert]") &&
          target.getClientRects().length > 0
        )
          target.focus({ preventScroll: true });
      };
      if (pane.hidden && (media.matches || expansion.current)) {
        // Let WebKit finish hiding the pane and release its covered controls.
        requestAnimationFrame(() => {
          if (pane.hidden && !document.querySelector("dialog[open]"))
            restoreFocus();
        });
      } else restoreFocus();
    };
  }, [thread.key, active, displayed, returnFocusRef]);
  useEffect(() => {
    synchronizeOverlay.current?.();
  }, [expanded]);
  useEffect(() => {
    if (!active || !displayed) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        document.querySelector(
          ".workspace-control-panel, .mp-panel, [aria-modal=true], dialog[open]",
        )
      )
        return;
      if (
        event.key === "Escape" &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement)
      ) {
        closeContent();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [thread.key, active, displayed]);
  const finishDrag = (pointerId: number, clientX?: number) => {
    const current = drag.current;
    if (current?.pointerId !== pointerId) return;
    drag.current = null;
    setDragWidth(null);
    if (clientX !== undefined && active && displayed)
      artifactPaneWidth.resize(current.startWidth + current.startX - clientX);
  };

  const outputScope = JSON.stringify([thread.key, roundId]);
  const [outputFilter, setOutputFilter] = useState({ scope: "", value: "all" });
  const filter =
    outputFilter.scope === outputScope ? outputFilter.value : "all";
  const scope = thread.items.find((item) => item.id === roundId);
  const stepTarget = scope?.kind === "tool";
  const containingRound = stepTarget
    ? thread.items.find(
        (item) =>
          item.kind === "settled" &&
          item.artifactToolItemIds?.includes(roundId!),
      )
    : undefined;
  const scopedCards = artifactPaneCards(thread, roundId);
  const cards = scopedCards ?? [];
  const reportedFiles = reportedArtifactFiles(thread, roundId);
  const files = artifactFileChoices(cards, scope);
  const outputs = cards.filter((card) => card.kind !== "diff");
  const visibleOutputs = outputs.filter(
    (card) =>
      filter === "all" ||
      card.kind === filter ||
      (filter === "failed" && card.failed),
  );
  const outputRows = visibleOutputs.filter((card) => card.output);
  // Preserve feedback for the same output without joining every log on each update.
  const lastSelection = useRef({
    scope: outputScope,
    filter,
    rows: outputRows,
  });
  const prior = lastSelection.current;
  if (
    prior.scope !== outputScope ||
    prior.filter !== filter ||
    prior.rows.length !== outputRows.length ||
    outputRows.some(
      (row, index) =>
        row.title !== prior.rows[index].title ||
        row.output !== prior.rows[index].output,
    )
  ) {
    lastSelection.current = { scope: outputScope, filter, rows: outputRows };
  }
  const copyKey = lastSelection.current;
  const copyRequest = useRef(0);
  const [outputCopy, setOutputCopy] = useState<{
    key: typeof copyKey;
    ok: boolean;
  } | null>(null);
  useEffect(() => {
    setOutputCopy(null);
    return () => {
      copyRequest.current += 1;
    };
  }, [copyKey]);
  const copyOutput = async () => {
    if (!copyKey.rows.length) return;
    const request = ++copyRequest.current;
    const text = copyKey.rows
      .map((card) =>
        card.title ? card.title + "\n" + card.output : card.output,
      )
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      if (request === copyRequest.current)
        setOutputCopy({ key: copyKey, ok: true });
    } catch {
      if (request === copyRequest.current)
        setOutputCopy({ key: copyKey, ok: false });
    }
  };
  const selected = thread.artifactPaneTarget
    ? thread.artifactPaneTarget.selected
    : thread.artifactPaneSelection;
  const choice = selectedArtifactFile(files, selected, stepTarget);
  const file = choice?.card;
  const width =
    dragWidth ??
    (!showingBrowser &&
    (currentFile || file) &&
    !artifactPaneWidth.hasPreference
      ? 680
      : widthPreference.width);
  const readOwner = JSON.stringify([thread.key, thread.cwd, roundId]);
  const inline = useRef<{
    owner: string;
    positions: InlineReadingPositions;
  } | null>(null);
  if (inline.current?.owner !== readOwner)
    inline.current = {
      owner: readOwner,
      positions: new InlineReadingPositions(),
    };

  const missingFile =
    stepTarget && selected !== null && selected !== "output" && !file;
  const value = choice?.key ?? (missingFile ? "" : "output");
  // The selected report owns a keyed reader, so its native picker remounts
  // when switching files. Continue keyboard interaction at the new control.
  const pickerFocus = useRef<{
    thread: ThreadState;
    scope: string | null;
    key: string;
    origin: HTMLSelectElement;
  } | null>(null);
  const fileSelector = (
    <label
      className="artifact-file-picker"
      title={
        file
          ? `${file.path}\n${stepTarget ? W.chooseStepContent : roundId ? W.chooseRoundLatest : W.chooseLatest}`
          : W.outputChoice
      }
    >
      {file ? <FileTextIcon size={14} /> : <TerminalWindowIcon size={14} />}
      <select
        aria-label={W.fileChoice}
        value={value}
        ref={(node) => {
          const intent = pickerFocus.current;
          if (!node || !intent) return;
          pickerFocus.current = null;
          const doc = node.ownerDocument;
          if (
            intent.thread === thread &&
            intent.scope === roundId &&
            intent.key === value &&
            ownsPicker() &&
            (doc.activeElement === intent.origin ||
              doc.activeElement === doc.body) &&
            !doc.querySelector("dialog[open],[aria-modal=true]")
          )
            node.focus({ preventScroll: true });
        }}
        onChange={(event) => {
          if (!ownsPicker()) return;
          const origin = event.currentTarget;
          if (origin && origin.ownerDocument.activeElement === origin)
            pickerFocus.current = {
              thread,
              scope: roundId,
              key: event.target.value,
              origin,
            };
          retirePicker();
          threads.selectArtifact(thread.key, event.target.value, roundId);
        }}
      >
        {missingFile && (
          <option value="" disabled>
            {W.stepFileUnavailable}
          </option>
        )}
        {files.map(({ key, card }) => (
          <option key={key} value={key}>
            {card.path.startsWith(`${thread.cwd}/`)
              ? card.path.slice(thread.cwd.length + 1)
              : card.path}
            {card.fragment && ` · ${W.reportFragment(card.fragment.number)}`}
          </option>
        ))}
        {outputs.length > 0 && <option value="output">{W.outputChoice}</option>}
      </select>
      <CaretDownIcon
        className="artifact-select-caret"
        size={11}
        aria-hidden="true"
      />
    </label>
  );
  const headerActions = (
    <div className="a-actions">
      {contentMode === "files" && !file && !currentFile && (
        <button
          type="button"
          className="a-expand"
          aria-label={W.copyOutput}
          title={W.copyOutput}
          disabled={!copyKey.rows.length}
          onClick={copyOutput}
        >
          <CopyIcon size={17} />
        </button>
      )}
      <button
        type="button"
        className="a-expand"
        aria-label={expanded ? W.restoreContent : W.expandContent}
        title={expanded ? W.restoreContent : W.expandContent}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? (
          <ArrowsInSimpleIcon size={17} />
        ) : (
          <ArrowsOutSimpleIcon size={17} />
        )}
      </button>
      <button
        ref={closeRef}
        type="button"
        className="a-close"
        aria-label={W.hideContent}
        title={W.hideContent}
        onClick={closeContent}
      >
        <SidebarSimpleIcon size={17} />
      </button>
    </div>
  );
  const reportedList =
    scopedCards === null ? null : (
      <ReportedFilesList
        thread={thread}
        scopeId={roundId}
        active={active && open && !showingBrowser}
        returnTo={reportedReturn}
        onOpenFile={openReportedFile}
        onOpenSource={openReportedSource}
      />
    );
  const reportedLocations = reportedFiles?.length ? (
    <details
      className="reading-output-details"
      open={
        reportedLocation?.scope === reportedScope && reportedLocation.expanded
      }
      onToggle={(event) => {
        if (!ownsContent()) return;
        const expanded = event.currentTarget.open;
        setReportedLocation((current) =>
          current?.scope === reportedScope && current.expanded === expanded
            ? current
            : { scope: reportedScope, expanded },
        );
      }}
    >
      <summary>文件位置 · {reportedFiles.length}</summary>
      {reportedList}
    </details>
  ) : (
    reportedList
  );
  const openedList = openedEntries.length > 0 && (
    <section className="opened-file-list" aria-label={W.openedFiles}>
      <h3>{W.openedFiles}</h3>
      <ul>
        {readingChoices(null, thread.cwd, openedEntries).map(
          ({ path, label, entry }) =>
            entry && (
              <li key={path}>
                <button
                  type="button"
                  className="btn btn-text"
                  title={entry.path}
                  onClick={() => reopenFile(entry)}
                >
                  <FileTextIcon size={15} aria-hidden="true" />
                  <span dir="auto">{label}</span>
                </button>
              </li>
            ),
        )}
      </ul>
    </section>
  );
  const roundScope = roundId ? (
    <div className="artifact-round-scope">
      <span>{stepTarget ? W.stepContent : W.roundContent}</span>
      {containingRound && (
        <button
          type="button"
          onClick={() => {
            if (ownsContent())
              threads.openArtifactPane(thread.key, containingRound.id);
          }}
        >
          {W.showRoundContent}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          if (ownsContent()) threads.openArtifactPane(thread.key);
        }}
      >
        {W.allArtifacts}
      </button>
    </div>
  ) : null;

  return (
    <aside
      ref={paneRef}
      data-document-open={!showingBrowser && Boolean(currentFile || file)}
      hidden={!displayed}
      className={`artifact-pane${expanded ? " expanded" : ""}${expanded ? (showingBrowser ? " browser-full" : " reading-focus") : ""}`}
      style={{ width: expanded ? "72%" : width }}
      aria-label={W.contentLabel}
    >
      <div
        className="a-drag"
        role="separator"
        aria-orientation="vertical"
        aria-label={W.resizeContent}
        aria-valuemin={MIN_ARTIFACT_WIDTH}
        aria-valuemax={MAX_ARTIFACT_WIDTH}
        aria-valuenow={width}
        aria-disabled={!widthPreference.ready}
        tabIndex={0}
        onKeyDown={(event) => {
          if (
            widthPreference.ready &&
            !drag.current &&
            (event.key === "ArrowLeft" || event.key === "ArrowRight")
          ) {
            event.preventDefault();
            setExpanded(false);
            artifactPaneWidth.resize(
              width + (event.key === "ArrowLeft" ? 24 : -24),
            );
          }
        }}
        onPointerDown={(event) => {
          if (!widthPreference.ready || event.button !== 0 || drag.current)
            return;
          event.preventDefault();
          setExpanded(false);
          drag.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startWidth: width,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const current = drag.current;
          if (current?.pointerId === event.pointerId)
            setDragWidth(
              clampArtifactWidth(
                current.startWidth + current.startX - event.clientX,
              ),
            );
        }}
        onPointerUp={(event) => finishDrag(event.pointerId, event.clientX)}
        onPointerCancel={(event) => finishDrag(event.pointerId)}
        onLostPointerCapture={(event) => finishDrag(event.pointerId)}
      />
      <div
        className="artifact-content-tabs reading-bar"
        role="group"
        aria-label={W.contentLabel}
      >
        <div className="reading-modes">
          <button
            type="button"
            aria-pressed={contentMode === "files"}
            onClick={() => chooseContent("files")}
          >
            {B.filesTab}
          </button>
          <button
            type="button"
            aria-pressed={contentMode === "browser"}
            onClick={() => chooseContent("browser")}
          >
            {B.title}
          </button>
        </div>
        <div className="artifact-open-action" hidden={showingBrowser}>
          <FilePreviewPicker
            workingDirectory={thread.cwd}
            outputWithoutFiles={
              !currentFile &&
              files.length === 0 &&
              reportedFiles?.length === 0 &&
              outputs.some((card) => card.output.length > 0)
            }
            active={active && open && !showingBrowser}
            isCurrent={ownsPicker}
            onOpenFile={(file) => {
              if (ownsPicker()) openFile(file.path, { selectedFile: file });
            }}
          />
        </div>
        {headerActions}
      </div>
      {widthPreference.error && (
        <div className="workspace-request-alert" role="status">
          {widthPreference.error === "load"
            ? W.contentWidthLoadFailed
            : W.contentWidthSaveFailed}
          {widthPreference.error === "load" && (
            <button type="button" onClick={artifactPaneWidth.load}>
              {STRINGS.common.retry}
            </button>
          )}
        </div>
      )}
      <div className="artifact-browser-body" hidden={!showingBrowser}>
        <BrowserWorkspace
          taskKey={thread.key}
          projectDirectory={thread.cwd}
          active={active}
          client={browserWorkspaceClient}
          rememberedClient={rememberedBrowserPagesClient}
          rememberedOwner={rememberedBrowserOwner}
          visible={active && open && contentMode === "browser"}
          onVisibilityChange={setNativeVisible}
          onStateChange={onBrowserStateChange}
          onOwnersChange={onBrowserOwnersChange}
          toolbar={browserToolbar}
          htmlRequest={htmlRequest?.taskKey === thread.key ? htmlRequest : null}
          onHtmlRequestConsumed={() => setHtmlRequest(null)}
        />
      </div>
      {currentFile && (
        <div className="artifact-opened-file-body" hidden={showingBrowser}>
          <OpenedFileView
            onReviewDraft={returnToReviewDraft}
            feedbackLocation={feedbackLocation}
            feedbackDestination={contentFeedbackDestination}
            key={`${currentFile.taskKey}:${currentFile.selection}`}
            inlinePositions={inline.current.positions}
            fileNavigator={
              <ReadingFileSwitch
                current={currentFile.path}
                folder={thread.cwd}
                entries={[...(reportedFiles ?? []), ...openedEntries]}
                intent={fileSwitchIntent}
                choose={(entry) => {
                  if (!ownsPicker()) return false;
                  if ("position" in entry) reopenFile(entry);
                  else {
                    if (!isReportedArtifactCurrent(thread, roundId, entry))
                      return false;
                    openFile(entry.path);
                  }
                  return true;
                }}
              />
            }
            path={currentFile.path}
            expectedFile={currentFile.expectedFile}
            selectedFile={currentFile.selectedFile}
            threadKey={thread.key}
            workingDirectory={thread.cwd}
            readingPosition={readingPosition}
            pdfSearchTarget={currentFile.pdfSearchTarget}
            active={active && open && !showingBrowser}
            onOpenHtml={openHtml}
            onBack={() => {
              retirePicker();
              showFileList();
            }}
          />
        </div>
      )}
      {!showingBrowser &&
        !currentFile &&
        (file ? (
          <FileArtifactView
            onReviewDraft={returnToReviewDraft}
            feedbackLocation={feedbackLocation}
            reviewSource={
              active && open
                ? {
                    thread,
                    scopeId: roundId,
                    choices: files,
                    selected: value,
                    owner: pickerToken,
                    current: ownsPicker,
                    select: (key) => {
                      if (ownsPicker()) {
                        retirePicker();
                        threads.selectArtifact(thread.key, key, roundId);
                      }
                    },
                  }
                : undefined
            }
            feedbackDestination={contentFeedbackDestination}
            key={`${thread.key}:${roundId ?? "all"}:${value}`}
            card={file}
            threadKey={thread.key}
            workingDirectory={thread.cwd}
            onOpenHtml={openHtml}
            onOpenFile={openFile}
            active={active && open}
            headerSupplement={
              <>
                {roundScope}
                {openedList}
                {reportedLocations}
              </>
            }
            fileSelector={fileSelector}
          />
        ) : (
          <>
            {(cards.length > 0 || !openedEntries.length) && (
              <div className="a-head reading-output-bar">
                {cards.length ? (
                  fileSelector
                ) : (
                  <span className="a-title">
                    {outputs.length ? W.outputChoice : W.content}
                  </span>
                )}
              </div>
            )}
            {outputCopy?.key === copyKey && (
              <p className="a-note" role={outputCopy.ok ? "status" : "alert"}>
                {outputCopy.ok ? W.copied : W.copyFailed}
              </p>
            )}
            {roundScope}
            {openedList}
            {reportedLocations}
            {cards.length > 0 && (
              <div className="artifact-view-toolbar">
                <label className="artifact-output-filter">
                  <select
                    aria-label={O.filter}
                    value={filter}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (["all", "command", "log", "failed"].includes(value))
                        setOutputFilter({ scope: outputScope, value });
                    }}
                  >
                    <option value="all">{O.all}</option>
                    <option value="command">{O.command}</option>
                    <option value="log">{O.log}</option>
                    <option value="failed">{O.failed}</option>
                  </select>
                  <CaretDownIcon size={11} aria-hidden="true" />
                </label>
              </div>
            )}
            <div className="a-list">
              {(scopedCards === null ||
                (cards.length === 0 &&
                  reportedFiles?.length === 0 &&
                  !openedEntries.length)) && (
                <div className="a-empty">
                  {scopedCards === null
                    ? W.roundArtifactsUnavailable
                    : STRINGS.artifacts.empty}
                </div>
              )}
              {missingFile ? (
                <div className="a-empty" role="status">
                  {W.stepFileUnavailable}
                </div>
              ) : (
                cards.length > 0 &&
                visibleOutputs.length === 0 && (
                  <div className="a-empty" role="status">
                    {O.empty}
                  </div>
                )
              )}
              {visibleOutputs.map((card, index) => (
                <CommandCard key={index} card={card} />
              ))}
            </div>
          </>
        ))}
    </aside>
  );
}
