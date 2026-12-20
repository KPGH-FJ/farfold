import { guardRepeatedActivation } from "./button_activation";
import { AUDIO_INPUT } from "../runtime/audio_input";
import { primaryShortcutHeld } from "../runtime/platform_shortcuts";
import { useProjectFiles } from "./useProjectFiles";
import { ProjectFileScanNotice } from "./ProjectFileScanNotice";
import { useComposerFileDrop } from "./useComposerFileDrop";
import { FILE_DROP_STRINGS } from "../runtime/composer_file_drop";
import { DocumentComposerAttachments } from "./DocumentComposerAttachments";
import { useComposerSourceError } from "./useComposerSourceError";
import { useComposerSend, type ComposerSend } from "./useComposerSend";
import { ThreadUsage } from "./ThreadUsage";
import {
  ComposerTemplateActions,
  isCurrentTemplateText,
} from "./ComposerTemplateActions";
import { PromptTemplatesDialog } from "./PromptTemplatesDialog";
import { usePromptTemplates } from "../runtime/prompt_templates";
import { CONVERSATION_REDESIGN as R } from "../runtime/conversation_redesign_strings";
import { localResourcePath as uriToSelectedPath } from "../runtime/file_delivery";
import { projectFileUri } from "../runtime/file_paths";
import { useBrowserSurfaceBarrier } from "../runtime/browser_surface";
import { COMPOSER_CONTROLS as C } from "../runtime/composer_strings";
import { REDESIGN } from "../runtime/redesign_strings";
import { SENDING_STRINGS as SEND } from "../runtime/sending_strings";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { WorkspaceAccessControl } from "./WorkspaceAccessControl";
import { DangerConfirmDialog } from "./DangerConfirm";
import { WorkspaceActionMenu } from "./WorkspaceActionMenu";
import { QueuedMessagePreview, queuedMessageKey } from "./QueuedMessagePreview";
import { firstVisibleQueueIndex } from "../runtime/prompt_admission";
import { QueueEditCopyAction } from "./QueueEditCopyAction";
import {
  closeQueueEditor,
  queueEditorKey,
  queueEditorTarget,
  startQueueEditor,
} from "../runtime/queue_edit";
import { configCheckMessage } from "../runtime/config_check";
import { toUiNotice, uiError, type UiNotice } from "../runtime/ui_error";
import { ErrorNotice } from "./ErrorNotice";
import {
  ComposerWorkNotice,
  composerPermissionNote,
  composerHistoricalRequestNote,
} from "./ComposerWorkNotice";
import { traceAfterPaint } from "../runtime/performance-trace";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useSuggestionMenu } from "./useSuggestionMenu";
import { useDraftSuggestions, withMention } from "./useDraftSuggestions";
import { useDraftSelection } from "./useDraftSelection";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpIcon,
  CommandIcon,
  FileTextIcon,
  PaperclipIcon,
  PlusIcon,
} from "@phosphor-icons/react";
import {
  commandInputHint,
  filterComposerActions,
  filterFiles,
  mentionAnchor,
  mentionQuery,
  slashQuery,
} from "../runtime/commands";
import {
  basename,
  threads,
  type PromptBlock,
  type ThreadState,
} from "../runtime/sessions";
import { useWorkPolicy } from "../runtime/work_policy";
import { STRINGS } from "../runtime/strings";
import { hasPendingRequests } from "../runtime/session_types";
import type { ImageInputBlock } from "../runtime/session_types";
import { currentModelImageInputBlock } from "../runtime/session_projection";
import { validConversationText } from "../runtime/conversation_access";
import {
  canReleaseEmptyQueuePause,
  canSendConversationText,
  captureQueueContinuation,
  historyBlocksContinuation,
} from "../runtime/queue";
import { failedWorkTarget } from "../runtime/stopped_work_close";
import { hasActiveCompaction } from "../runtime/compaction_activity";
import { LIBRARY } from "../runtime/library_strings";
import { abandonPendingConversation } from "../runtime/pending_conversation";
import {
  composerDrafts,
  useComposerDraft,
  type DraftAttachment,
  type PendingConversation,
} from "../runtime/drafts";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import {
  addClipboardImages,
  addPickedAttachments,
  composerAttachmentNotices,
} from "../runtime/composer_attachment_import";
import { IMAGE_INPUT_STRINGS } from "../runtime/draft_images";
import { AttachmentRecovery } from "./AttachmentRecovery";
import { ERROR_STRINGS } from "../runtime/error_strings";
import {
  draftPersistence,
  DRAFT_STRINGS,
  useDraftSaveStatus,
} from "../runtime/draft_storage";
export function Composer({
  thread,
  imageEnabled,
  imageInputBlocked = currentModelImageInputBlock(thread),
  audioEnabled,
  embedContext = false,
  onGoSettings,
  onSend,
  onRecoverPending,
  autofocus = true,
  active = true,
  disabled: disabledProp = false,
  note,
  noteAction = false,
  suppressThreadOpenError = false,
  locationOwnsDirectoryError = false,
  fit = false,
  draftKey,
  errorContextKey,
  controls,
  attachmentControls,
  editableWhenDisabled = false,
  prepareAction,
  prepareActionLabel,
  onRequireFolder,
  sendRequest,
  firstSendInterrupted,
  placeholder,
  workContext,
  workLocation,
  workPolicy,
  caption,
  contextChips,
  queueEditing = false,
  sendActionLabel,
}: {
  thread: ThreadState | null;
  imageEnabled: boolean;
  /** Override only when this editor uses a separately verified owner. */
  imageInputBlocked?: ImageInputBlock | null;
  audioEnabled?: boolean;
  /** `promptCapabilities.embeddedContext` — `@` picks embed file text. */
  embedContext?: boolean;
  onGoSettings: () => void;
  /** The parent's send action, if it differs from sending into `thread`. */
  onSend?: ComposerSend;
  onRecoverPending?: (target: PendingConversation) => Promise<void>;
  autofocus?: boolean;
  active?: boolean;
  disabled?: boolean;
  /** Extra note shown above the box (start-page errors/hints). */
  note?: string | UiNotice | null;
  /** Whether the note gets a「去设置」link (errors — not selection hints). */
  noteAction?: boolean;
  /** The parent already presents this thread's failed-open reason and action. */
  suppressThreadOpenError?: boolean;
  locationOwnsDirectoryError?: boolean;
  fit?: boolean;
  draftKey?: string;
  /** User-selected context, independent from a replacement prepared thread. */
  errorContextKey?: string;
  controls?: ReactNode;
  attachmentControls?: ReactNode;
  editableWhenDisabled?: boolean;
  prepareAction?: () => void;
  prepareActionLabel?: string;
  /** Invoked when a file action needs a working folder that is not set. */
  onRequireFolder?: () => void | Promise<unknown>;
  /** One-shot send trigger: each new value runs the send path once when
   *  `canSend`; requests that arrive while it cannot send are dropped. */
  sendRequest?: number;
  firstSendInterrupted?: boolean;
  placeholder?: string;
  workContext?: { agentId: string; cwd: string };
  workLocation?: string | null;
  workPolicy?: ReturnType<typeof useWorkPolicy>;
  caption?: ReactNode;
  contextChips?: ReactNode;
  queueEditing?: boolean;
  sendActionLabel?: string;
}) {
  const storageKey = draftKey ?? (thread ? `session:${thread.key}` : "new");
  const errorContext = errorContextKey ?? storageKey;
  const input = useComposerDraft(storageKey);
  const editingKey = queueEditorKey(thread?.key ?? "");
  const editingDraft = useComposerDraft(editingKey);
  const [queueEditOpen, setQueueEditOpen] = useState(!!editingDraft.queueEdit);
  const draftSave = useDraftSaveStatus();
  const { text, attachments: chips } = input;
  const setText = (value: string | ((text: string) => string), at = -1) => {
    composerDrafts.update(storageKey, (draft) =>
      withMention(
        storageKey,
        {
          ...draft,
          text: typeof value === "function" ? value(draft.text) : value,
        },
        at,
      ),
    );
  };
  const setChips = (
    value:
      DraftAttachment[] | ((items: DraftAttachment[]) => DraftAttachment[]),
  ) => {
    composerDrafts.update(storageKey, (draft) => ({
      ...draft,
      attachments:
        typeof value === "function" ? value(draft.attachments) : value,
    }));
  };
  const textOnly = Boolean(thread?.conversationAccess);
  const [focus, setFocus] = useState(false);
  const [showPlus, setPlusOpen] = useState(false);
  const plusOpen = showPlus && !textOnly;
  const plusAnchor = useRef<HTMLButtonElement>(null);
  const plusOwner = useRef<string | null>(null);
  plusOwner.current = active && plusOpen ? storageKey : null;
  const [commandQuery, setCommandQuery] = useState("");
  const [shortcutScope, setShortcutScope] = useState<string | null>(null);
  const [templateManager, setTemplateManager] = useState(false);
  const templates = usePromptTemplates();
  const shortcutAnchor = useRef<HTMLButtonElement>(null);
  const shortcutOwner = useRef<string | null>(null);
  const shortcutOpen = !textOnly && active && shortcutScope === storageKey;
  shortcutOwner.current = shortcutOpen ? storageKey : null;
  const {
    sendError,
    setSendError,
    setSendFailure,
    documentSaved,
    audioSaved,
    imageImportMessage,
    reportImport,
  } = useComposerSourceError(storageKey, errorContext, chips);
  const [recoveringPending, setRecoveringPending] = useState(false);
  const [queueCopyReceipt, setQueueCopyReceipt] = useState<string | null>(null);
  const [abandonPending, setAbandonPending] =
    useState<PendingConversation | null>(null);
  const [uncertainReview, setUncertainReview] = useState<{
    key: string;
    blocks: PromptBlock[];
  } | null>(null);
  const [uncertainError, setUncertainError] = useState<string | null>(null);
  const suggestions = useDraftSuggestions(storageKey, input, errorContext);
  const { mentionAt, dismissed: suggestionsDismissed } = suggestions;
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  useDraftSelection(storageKey, areaRef);
  const busy = useRef(false);
  const liveKey = useRef(storageKey);
  liveKey.current = storageKey;
  const liveErrorContext = useRef(errorContext);
  liveErrorContext.current = errorContext;
  useEffect(() => {
    setPlusOpen(false);
    setShortcutScope(null);
    setCommandQuery("");
    setUncertainReview(null);
    setUncertainError(null);
    if (!composerDrafts.read(storageKey).sendPending) busy.current = false;
    setQueueEditOpen(Boolean(composerDrafts.read(editingKey).queueEdit));
  }, [storageKey, thread?.key]);
  useEffect(() => {
    if (!active) {
      setPlusOpen(false);
      setShortcutScope(null);
      setUncertainReview(null);
    }
  }, [active]);
  useEffect(() => {
    const el = areaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
    }
  }, [text, storageKey]);
  const workCwd = thread?.cwd ?? workContext?.cwd ?? null;
  const workAgentId = thread?.agentId ?? workContext?.agentId ?? null;
  const openedConnectionId =
    thread?.identity === "established" &&
    !thread.reconnecting &&
    !thread.connectionLost &&
    !thread.historyUnavailable &&
    thread.openError === null
      ? thread.connectionId
      : undefined;
  const ownWork = useWorkPolicy(
    workPolicy ? null : workCwd,
    openedConnectionId,
  );
  const work = workPolicy ?? ownWork;
  const running = thread?.running ?? false;
  const stopPending = Boolean(
    thread?.stopping ||
    thread?.stopUnconfirmed ||
    thread?.connectionOutcomeUnknown,
  );
  const showStop =
    !textOnly &&
    !queueEditing &&
    (running || stopPending) &&
    !(thread && failedWorkTarget(thread));
  const stopLabel = thread?.stopping
    ? STRINGS.repair.stopping
    : thread?.stopUnconfirmed
      ? STRINGS.repair.retryStop
      : STRINGS.composer.stopTitle;
  const queued = thread?.queued ?? [];
  const skip = firstVisibleQueueIndex(thread, storageKey);
  const count = queued.length - skip;
  const continuation = thread && captureQueueContinuation(thread);
  const needsQueue =
    !textOnly &&
    !queueEditing &&
    Boolean(
      running ||
      (thread && hasActiveCompaction(thread)) ||
      (thread && hasPendingRequests(thread)) ||
      (thread?.queuePaused && !canReleaseEmptyQueuePause(thread)) ||
      queued.length,
    );
  const firstSendBlocked =
    needsQueue &&
    storageKey === "new" &&
    !!onSend &&
    thread?.identity === "draft";
  const willQueue = needsQueue && !firstSendBlocked;
  const sendLabel = queueEditing ? C.saveQueued : STRINGS.composer.sendTitle;
  const actionTitle = willQueue ? C.addQueued : sendActionLabel || sendLabel;
  const disabled =
    disabledProp ||
    Boolean(thread?.conversationAccess && !canSendConversationText(thread)) ||
    (thread
      ? historyBlocksContinuation(thread) ||
        thread.openError !== null ||
        thread.reconnecting ||
        thread.configuring ||
        Boolean(thread.configError) ||
        thread.modelDrift ||
        Boolean(
          thread.permissionConfigId && thread.permissionState !== "ready",
        ) ||
        !work.enabled(thread.agentId)
      : false);
  const inputDisabled = disabled && !editableWhenDisabled;
  const dropBox = useRef<HTMLDivElement | null>(null);
  const fileDrop = useComposerFileDrop({
    box: dropBox,
    key: storageKey,
    blocked: () => busy.current,
    enabled:
      !textOnly &&
      active &&
      !inputDisabled &&
      !input.sendPending &&
      !draftSave.interactionLocked,
    add: (owner, paths) => {
      void addPickedAttachments(owner, paths, imageEnabled, reportImport).catch(
        () => {
          if (liveKey.current === owner)
            setSendError({ message: STRINGS.repair.requestFailed });
        },
      );
    },
  });
  const autogrow = () => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };
  const commands = thread?.availableCommands ?? [];
  const commandNeedle = commandQuery.trim().toLocaleLowerCase();
  const searchedCommands = commands.filter((command) =>
    `${command.name} ${command.description ?? ""}`
      .toLocaleLowerCase()
      .includes(commandNeedle),
  );
  const searchedTemplates = C.shortcuts.filter((item) =>
    `${item.label} ${item.text}`.toLocaleLowerCase().includes(commandNeedle),
  );
  const savedTemplates =
    templates.ready && !templates.uncertain ? templates.items : [];
  const searchedSavedTemplates = savedTemplates.filter((item) =>
    `${item.label} ${item.text}`.toLocaleLowerCase().includes(commandNeedle),
  );
  const liveTemplates = useRef<readonly { label: string; text: string }[]>([]);
  liveTemplates.current = [...C.shortcuts, ...savedTemplates];
  const inputHint = commandInputHint(commands, text);
  const liveCommands = useRef(commands);
  liveCommands.current = commands;
  const slashQ = textOnly ? null : slashQuery(text);
  const slashActions =
    slashQ === null
      ? []
      : filterComposerActions(commands, liveTemplates.current, slashQ);
  const slashOpen =
    !shortcutOpen &&
    !suggestionsDismissed &&
    slashQ !== null &&
    (slashActions.length > 0 || suggestions.hasCommandChoice);
  const mentionQ =
    !textOnly && mentionAt >= 0 ? mentionQuery(text, mentionAt) : null;
  const mentionOpen =
    !inputDisabled &&
    !shortcutOpen &&
    !suggestionsDismissed &&
    mentionQ !== null;
  const browserSuggestionsReady = useBrowserSurfaceBarrier(
    active && (slashOpen || mentionOpen),
  );
  const cwd = workCwd;
  const fileScan = useProjectFiles(
    storageKey,
    cwd,
    active && mentionOpen && !inputDisabled,
  );
  const currentFiles = fileScan.state;
  const matchingFiles = mentionOpen
    ? filterFiles(currentFiles?.paths ?? [], mentionQ, 51)
    : [];
  const fileList = matchingFiles.slice(0, 50);
  const pickListLen = slashOpen ? slashActions.length : fileList.length;
  const pickIndex = suggestions.selectedIndex(slashActions, fileList, cwd);
  const menuRef = useSuggestionMenu(
    browserSuggestionsReady ? (slashOpen ? "command" : "file") : null,
    pickIndex,
    pickListLen,
  );
  const filePickerMounted = useRef(true);
  const pickerOwner = {
    key: storageKey,
    cwd,
    active,
    inputDisabled,
    files: currentFiles,
    text,
    mentionAt,
  };
  const filePickerOwner = useRef(pickerOwner);
  filePickerOwner.current = pickerOwner;
  useEffect(() => {
    filePickerMounted.current = true;
    return () => {
      filePickerMounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (active && mentionOpen && !cwd && onRequireFolder)
      suggestions.requestFolder(onRequireFolder);
  }, [active, mentionOpen, cwd, onRequireFolder, input]);
  const pickSlash = (index: number) => {
    const action = slashActions[index];
    if (
      !action ||
      !active ||
      inputDisabled ||
      liveKey.current !== storageKey ||
      composerDrafts.read(storageKey).text !== text ||
      draftPersistence.snapshot().interactionLocked
    )
      return;
    if (action.kind === "template" && !isCurrentTemplateText(action.insert))
      return;
    if (
      action.kind === "command" &&
      !liveCommands.current.some((item) => item.name === action.insert)
    )
      return;
    // The whole input is a single `/token`; a pick replaces it entirely —
    // commands keep their `/name ` form, templates insert their body.
    setText(action.kind === "command" ? `/${action.insert} ` : action.insert);
    areaRef.current?.focus();
    requestAnimationFrame(autogrow);
  };
  const pickFile = (index: number) => {
    const owner = filePickerOwner.current;
    if (
      !filePickerMounted.current ||
      !owner.active ||
      owner.inputDisabled ||
      owner.key !== storageKey ||
      owner.cwd !== cwd ||
      owner.files !== currentFiles ||
      owner.text !== text ||
      owner.mentionAt !== mentionAt ||
      !currentFiles ||
      !mentionOpen
    )
      return;
    const rel = fileList[index];
    if (!rel || !cwd || inputDisabled) return;
    let uri: string;
    try {
      uri = projectFileUri(cwd, rel);
    } catch {
      setSendError({ message: STRINGS.repair.requestFailed });
      return;
    }
    void addPickedAttachments(
      storageKey,
      [uriToSelectedPath(uri)!],
      imageEnabled,
      reportImport,
      { cwd, path: rel, embed: embedContext },
    );
    setText((prev) => prev.slice(0, mentionAt));
    areaRef.current?.focus();
    requestAnimationFrame(autogrow);
  };
  const { imageNotice, audioNotice } = composerAttachmentNotices(
    chips,
    imageEnabled,
    imageInputBlocked,
    audioEnabled,
  );
  const canSend =
    Boolean(text.trim() || chips.length > 0) &&
    (!textOnly || (!chips.length && validConversationText(text.trim()))) &&
    active &&
    !disabled &&
    !firstSendBlocked &&
    !stopPending &&
    !thread?.submitting &&
    !input.sendPending &&
    !input.pendingConversation &&
    !chips.some((chip) => chip.recovered) &&
    !imageNotice &&
    !audioNotice &&
    !chips.some((chip) => chip.loading);
  useEffect(() => {
    if (inputDisabled) setShortcutScope(null);
  }, [inputDisabled]);
  const insertShortcut = (value: string) => {
    if (inputDisabled || shortcutOwner.current !== storageKey) return;
    if (
      draftPersistence.snapshot().interactionLocked ||
      busy.current ||
      !isCurrentTemplateText(value)
    )
      return;
    setText(
      (previous) =>
        `${previous}${previous && !previous.endsWith("\n") ? "\n" : ""}${value}`,
    );
    setShortcutScope(null);
    areaRef.current?.focus();
  };
  const insertCommand = (name: string) => {
    if (inputDisabled || shortcutOwner.current !== storageKey) return;
    if (!liveCommands.current.some((item) => item.name === name)) return;
    setText((previous) => `/${name} ${previous}`);
    setShortcutScope(null);
    areaRef.current?.focus();
  };
  const ownsAddMenu = () => !inputDisabled && plusOwner.current === storageKey;
  const findProjectFile = () => {
    if (!ownsAddMenu()) return;
    if (!cwd) {
      void onRequireFolder?.();
      return;
    }
    const next = `${text}${text && !/\s$/.test(text) ? " " : ""}@`;
    setText(next, next.length - 1);
    setPlusOpen(false);
    areaRef.current?.focus();
  };
  const [sendAttempt, setSendAttempt] = useState(0);
  const { send: doSend, configChanged } = useComposerSend({
    input,
    draftKey: storageKey,
    errorContext,
    thread,
    busy,
    canSend,
    resumePause: !willQueue && continuation?.pause ? continuation : undefined,
    queueEditing,
    embedContext,
    sendRequest,
    acceptSendRequest: active && !textOnly && !firstSendInterrupted,
    isCurrentDraft: () => liveKey.current === storageKey,
    isCurrentSelection: () => liveErrorContext.current === errorContext,
    onBegin: () => {
      // A failed file check can leave the draft and its queue unchanged.
      if (input.attachments.length) setSendAttempt((value) => value + 1);
      setPlusOpen(false);
      if (mentionAt >= 0) suggestions.close();
    },
    onSend,
    onSettled: () => requestAnimationFrame(autogrow),
    setSendError,
    setSendFailure,
  });
  const pickFiles = async () => {
    const generation = composerDrafts.generation(storageKey);
    let picked: string | string[] | null;
    try {
      picked = await openDialog({ multiple: true });
    } catch (error) {
      if (liveKey.current === storageKey)
        setSendError(toUiNotice(error, STRINGS.repair.requestFailed));
      return;
    }
    if (!picked || composerDrafts.generation(storageKey) !== generation) return;
    const paths = Array.isArray(picked) ? picked : [picked];
    try {
      await addPickedAttachments(storageKey, paths, imageEnabled, reportImport);
    } catch {
      if (liveKey.current === storageKey)
        setSendError({ message: STRINGS.repair.requestFailed });
    }
  };
  const onPaste = (e: React.ClipboardEvent) => {
    if (textOnly) return;
    const files = [...e.clipboardData.files].filter((f) =>
      f.type.startsWith("image/"),
    );
    if (files.length === 0 || inputDisabled) return;
    if (!imageEnabled) {
      e.preventDefault();
      setSendError({ message: IMAGE_INPUT_STRINGS.noImageInput });
      return;
    }
    e.preventDefault();
    void addClipboardImages(storageKey, files, reportImport);
  };

  const onChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    traceAfterPaint("input_paint");
    const value = e.target.value;
    const at = textOnly ? -1 : mentionAnchor(value);
    setText(value, at);
    autogrow();
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // WebKit can report 229 on the confirming keydown after compositionend.
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey && primaryShortcutHeld(e))
      return e.preventDefault();
    if (slashOpen || mentionOpen) {
      if (e.key === "Tab" && mentionOpen) {
        if (!e.shiftKey) {
          const button = menuRef.current?.querySelector<HTMLButtonElement>(
            "button:not(:disabled)",
          );
          if (button) {
            e.preventDefault();
            button.focus();
          }
        }
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!pickListLen) return;
        const step = e.key === "ArrowDown" ? 1 : -1;
        const index =
          ((pickIndex < 0 && step < 0 ? 0 : pickIndex) + step + pickListLen) %
          pickListLen;
        if (slashOpen) suggestions.select(slashActions[index]!);
        else if (cwd)
          suggestions.select({ kind: "file", cwd, path: fileList[index]! });
        return;
      }
      if (e.key === "Tab" || e.key === "Enter") {
        e.preventDefault();
        if (e.key === "Enter" && e.repeat) return;
        if (slashOpen) pickSlash(pickIndex);
        else pickFile(pickIndex);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        suggestions.dismiss();
        return;
      }
    }
    if (e.key !== "Enter" || e.shiftKey) return;
    e.preventDefault();
    if (e.repeat) return;
    if (prepareAction && disabled && (text.trim() || chips.length))
      prepareAction();
    else void doSend();
  };
  const noteMessage = typeof note === "string" ? note : (note?.message ?? null);
  const noteDetail = note && typeof note === "object" ? note.detail : undefined;
  const canSendNewDraft = canSend && !willQueue && !queueEditing && !textOnly;
  const historyNote = composerHistoricalRequestNote(thread, canSendNewDraft);
  const firstPaused = firstSendBlocked && (!skip || thread?.queuePaused);
  const notes: [string | null | undefined, boolean, string?][] = [
    [composerPermissionNote(thread), false],
    [imageNotice, false],
    [audioNotice, false],
    [suppressThreadOpenError ? null : thread?.openError, true],
    [thread?.configError, false],
    [sendError?.message, false, sendError?.detail],
    [
      configChanged && !sendError ? STRINGS.repair.sendConfigChanged : null,
      false,
    ],
    [imageImportMessage, false],
    [
      !queueEditing && workAgentId && work.ready && !work.enabled(workAgentId)
        ? STRINGS.repair.workOff
        : null,
      false,
    ],
    [work.error, false],
    [
      thread?.modelDrift
        ? (configCheckMessage(thread.configCheck, thread.configOptions) ??
          STRINGS.repair.modelDrifted)
        : null,
      false,
    ],
    [noteMessage, noteAction, noteDetail],
    [firstPaused && !stopPending ? C.stopSendingPaused : null, false],
    [queued.length ? null : historyNote, false],
  ];
  const [openNote, showAction, openNoteDetail] = notes.find(
    ([text]) =>
      text &&
      !(
        locationOwnsDirectoryError &&
        text === ERROR_STRINGS.workDirectoryUnavailable
      ),
  ) ?? [null, false];
  const uncertainCurrent =
    uncertainReview &&
    thread?.key === uncertainReview.key &&
    thread.uncertainPrompt === uncertainReview.blocks &&
    !thread.submitting &&
    thread.queued.includes(uncertainReview.blocks);
  const abandonUncertain = (keep: boolean) => {
    if (!uncertainReview || !uncertainCurrent) return;
    try {
      threads.abandonUncertainPrompt(
        uncertainReview.key,
        uncertainReview.blocks,
        keep,
      );
      setUncertainReview(null);
      setUncertainError(null);
    } catch (reason) {
      setUncertainError(uiError(reason, STRINGS.repair.uncertainChanged));
    }
  };
  const addContents = (
    <div className="composer-add-list">
      <button
        type="button"
        onClick={() => {
          if (!ownsAddMenu()) return;
          setPlusOpen(false);
          void pickFiles();
        }}
      >
        <PaperclipIcon size={19} />
        <span>
          <strong>{STRINGS.composer.addFile}</strong>
        </span>
      </button>
      {thread?.identity === "established" && (
        <button type="button" onClick={findProjectFile}>
          <FileTextIcon size={19} />
          <span>
            <strong>{C.findProjectFile}</strong>
            <small>{C.findProjectFileHint}</small>
          </span>
        </button>
      )}
      {attachmentControls}
    </div>
  );

  const showPendingReview =
    (input.sendPending || input.pendingConversation) &&
    !busy.current &&
    !composerDrafts.handingOff(storageKey);

  return (
    <div
      className={`composer${fit ? " fit" : ""}`}
      onKeyDown={(event) => {
        // Portal events bubble here too, including events on the menu panel.
        if (shortcutOpen || plusOpen) event.stopPropagation();
      }}
      onKeyDownCapture={(event) => {
        guardRepeatedActivation(event);
        if (
          plusOpen &&
          event.key === "Escape" &&
          event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {draftSave.error && (
        <ErrorNotice message={draftSave.error}>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void draftPersistence.flush().catch(() => undefined)}
          >
            {DRAFT_STRINGS.retry}
          </button>
        </ErrorNotice>
      )}
      {showPendingReview && (
        <div className="auth-note" role="alert">
          <span>{DRAFT_STRINGS.uncertain}</span>
          {input.pendingConversation && onRecoverPending ? (
            <>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={recoveringPending}
                onClick={() => {
                  const target = input.pendingConversation!;
                  setRecoveringPending(true);
                  setSendError(null);
                  void onRecoverPending(target)
                    .catch((error) => {
                      if (liveKey.current === storageKey)
                        setSendError(
                          toUiNotice(error, STRINGS.repair.reconnectFailed),
                        );
                    })
                    .finally(() => setRecoveringPending(false));
                }}
              >
                {recoveringPending
                  ? DRAFT_STRINGS.openingPending
                  : DRAFT_STRINGS.openPending}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={recoveringPending}
                onClick={() => setAbandonPending(input.pendingConversation!)}
              >
                {DRAFT_STRINGS.abandonPending}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                if (
                  composerDrafts.read(storageKey) !== input ||
                  composerDrafts.handingOff(storageKey)
                )
                  return;
                composerDrafts.update(storageKey, (draft) => ({
                  ...draft,
                  sendPending: false,
                }));
              }}
            >
              {DRAFT_STRINGS.reviewed}
            </button>
          )}
        </div>
      )}
      {abandonPending && (
        <DangerConfirmDialog
          title={DRAFT_STRINGS.abandonPending}
          confirmLabel={DRAFT_STRINGS.abandonPending}
          onConfirm={() => {
            abandonPendingConversation(storageKey, abandonPending);
            setAbandonPending(null);
          }}
          cancelLabel={LIBRARY.cancel}
          onCancel={() => setAbandonPending(null)}
        >
          <p>{DRAFT_STRINGS.abandonPendingNote}</p>
        </DangerConfirmDialog>
      )}
      {thread && queueCopyReceipt === thread.key && !queueEditOpen && (
        <p className="auth-note" role="status">
          {C.queueCopyDone}
        </p>
      )}
      {thread && editingDraft.queueEdit && !queueEditOpen && (
        <div className="auth-note">
          <button
            type="button"
            className="btn btn-text"
            onClick={() => setQueueEditOpen(true)}
          >
            {C.resumeQueuedEdit}
          </button>
        </div>
      )}
      {thread && queueEditOpen && editingDraft.queueEdit && (
        <WorkspaceDialog
          title={C.editQueued}
          onClose={() => {
            closeQueueEditor(thread.key);
            setQueueEditOpen(false);
          }}
        >
          <Composer
            thread={null}
            draftKey={editingKey}
            queueEditing
            imageEnabled={imageEnabled}
            imageInputBlocked={imageInputBlocked}
            audioEnabled={audioEnabled}
            embedContext={embedContext}
            onGoSettings={onGoSettings}
            disabled={!queueEditorTarget(editingDraft, queued)}
            editableWhenDisabled
            onSend={async (replacement, submitted) => {
              const current = composerDrafts.read(editingKey);
              if (current.queueEdit !== submitted.queueEdit)
                throw new Error(C.queueEditStale);
              if (current !== submitted) throw new Error(REDESIGN.draftChanged);
              const original = queueEditorTarget(submitted, thread.queued);
              if (!original) throw new Error(C.queueEditStale);
              threads.replaceQueued(thread.key, original, replacement);
              setQueueEditOpen(false);
            }}
          />
          {!queueEditorTarget(editingDraft, queued) && (
            <p role="alert">{C.queueEditStale}</p>
          )}
          <div className="workspace-dialog-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                composerDrafts.clear(editingKey);
                setQueueEditOpen(false);
              }}
            >
              {C.discardQueueEdit}
            </button>
            <QueueEditCopyAction
              threadKey={thread.key}
              originalConfirmed={Boolean(
                queueEditorTarget(editingDraft, queued),
              )}
              onCopied={() => {
                setQueueCopyReceipt(thread.key);
                setQueueEditOpen(false);
                if (areaRef.current)
                  requestAnimationFrame(() => {
                    if (liveKey.current === storageKey)
                      areaRef.current?.focus();
                  });
              }}
            />
          </div>
        </WorkspaceDialog>
      )}
      {count > 0 && (
        <p className="queue-summary">{STRINGS.composer.queued(count)}</p>
      )}
      {count > 0 && (
        <ol className="queue-items">
          {queued.map((blocks, i) => {
            if (i < skip) return null;
            const position = i + 1 - skip;
            const saving = threads.queueSaving(blocks);
            const locked =
              saving ||
              Boolean(editingDraft.queueEdit) ||
              blocks === thread?.uncertainPrompt ||
              (thread?.submitting && i === 0);
            return (
              <li key={queuedMessageKey(blocks)} className="queued">
                <span className="q-tag" aria-label={`待发第 ${position} 条`}>
                  {position}
                </span>
                <QueuedMessagePreview blocks={blocks} />
                {saving && <span role="status">{C.savingQueued}</span>}
                {thread && (
                  <>
                    {blocks === thread.uncertainPrompt && (
                      <button
                        type="button"
                        className="btn btn-text"
                        disabled={thread.submitting}
                        onClick={() => {
                          setUncertainError(null);
                          setUncertainReview({
                            key: thread.key,
                            blocks,
                          });
                        }}
                      >
                        {STRINGS.repair.reviewUncertain}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-text"
                      disabled={locked}
                      onClick={() => {
                        try {
                          const original = threads.beginQueueEdit(
                            thread.key,
                            i,
                            blocks,
                          );
                          startQueueEditor(thread.key, i, original);
                          setQueueCopyReceipt(null);
                          setQueueEditOpen(true);
                        } catch (reason) {
                          setSendError(
                            toUiNotice(reason, STRINGS.repair.requestFailed),
                          );
                        }
                      }}
                    >
                      {C.editQueued}
                    </button>
                    <button
                      type="button"
                      aria-label={W.removeQueued}
                      disabled={locked}
                      className="q-x"
                      onClick={() => threads.dequeue(thread.key, i, blocks)}
                    >
                      ×
                    </button>
                  </>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {active && uncertainReview && thread?.key === uncertainReview.key && (
        <WorkspaceDialog
          title={STRINGS.repair.uncertainTitle}
          onClose={() => setUncertainReview(null)}
        >
          <div className="workspace-dialog-body">
            <p>{STRINGS.repair.uncertainNote}</p>
            <div className="uncertain-prompt-preview">
              {uncertainReview.blocks.map((block, index) =>
                block.type === "text" ? (
                  <pre key={index}>{block.text}</pre>
                ) : (
                  <p key={index}>
                    {block.type === "audio"
                      ? AUDIO_INPUT.title
                      : block.type === "image"
                        ? STRINGS.composer.imageChip
                        : block.type === "resource"
                          ? basename(block.resource.uri)
                          : block.name}
                  </p>
                ),
              )}
            </div>
            {(!uncertainCurrent || uncertainError) && (
              <p role="alert">
                {uncertainError ?? STRINGS.repair.uncertainChanged}
              </p>
            )}
          </div>
          <footer>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!uncertainCurrent}
              onClick={() => abandonUncertain(true)}
            >
              {STRINGS.repair.uncertainKeep}
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={!uncertainCurrent}
              onClick={() => abandonUncertain(false)}
            >
              {STRINGS.repair.uncertainDiscard}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setUncertainReview(null)}
            >
              {LIBRARY.cancel}
            </button>
          </footer>
        </WorkspaceDialog>
      )}
      {count > 0 && (
        <div className="auth-note" style={{ marginTop: -4 }}>
          <span>
            {thread?.uncertainPrompt
              ? STRINGS.repair.uncertain
              : thread?.connectionOutcomeUnknown
                ? STRINGS.repair.executionUnconfirmed
                : thread?.queuePaused === "no_result"
                  ? STRINGS.repair.noResultQueue
                  : thread?.queuePaused
                    ? (historyNote ?? STRINGS.repair.queuePaused)
                    : STRINGS.composer.queuedTail}
          </span>
          {thread?.queuePaused && continuation && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={disabled || !threads.canContinueQueue(thread)}
              onClick={() =>
                void threads.continueQueue(continuation.key, continuation)
              }
            >
              {STRINGS.repair.continueQueue}
            </button>
          )}
        </div>
      )}
      {openNote && (
        <ComposerWorkNotice
          message={openNote}
          detail={openNoteDetail}
          showAction={showAction}
          work={work}
          workAgentId={workAgentId}
          cwd={workCwd ?? workLocation ?? null}
          active={active}
          archiveHandled={suppressThreadOpenError}
          onGoSettings={onGoSettings}
        />
      )}
      {browserSuggestionsReady && slashOpen && (
        <div className="pick-menu" ref={menuRef} role="listbox">
          {pickIndex < 0 && (
            <div className="pm pm-group" role="status">
              {C.pickAgain}
            </div>
          )}
          {slashActions.map((action, i) => (
            <Fragment key={`${action.kind}:${action.label}:${i}`}>
              {(i === 0 || slashActions[i - 1].kind !== action.kind) && (
                <div className="pm pm-group" aria-hidden="true">
                  {action.kind === "command"
                    ? C.agentCommands
                    : C.templatesGroup}
                </div>
              )}
              <div
                role="option"
                aria-selected={i === pickIndex}
                className={`pm${i === pickIndex ? " on" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickSlash(i);
                }}
              >
                <span className="pm-name">{action.label}</span>
                {action.detail && (
                  <span className="pm-desc">{action.detail}</span>
                )}
              </div>
            </Fragment>
          ))}
        </div>
      )}
      {browserSuggestionsReady && mentionOpen && (
        <div className="pick-menu" ref={menuRef}>
          <ProjectFileScanNotice
            state={currentFiles}
            cwd={cwd}
            noMatch={fileList.length === 0}
            matchesLimited={matchingFiles.length > 50}
            onCancel={fileScan.cancel}
            onRetry={() => {
              if (fileScan.retry()) suggestions.resetChoice();
            }}
            onChoose={() => {
              const owner = filePickerOwner.current;
              if (
                filePickerMounted.current &&
                owner.active &&
                !owner.inputDisabled &&
                owner.key === storageKey &&
                owner.cwd === cwd &&
                owner.text === text &&
                owner.mentionAt === mentionAt
              )
                void pickFiles();
            }}
          />
          <div role="listbox" aria-label={C.findProjectFile}>
            {pickIndex < 0 && fileList.length > 0 && (
              <div className="pm pm-group" role="status">
                {C.pickAgain}
              </div>
            )}
            {fileList.map((file, i) => (
              <div
                key={file}
                role="option"
                aria-selected={i === pickIndex}
                className={`pm${i === pickIndex ? " on" : ""}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickFile(i);
                }}
              >
                <span className="pm-name">{basename(file)}</span>
                <span className="pm-desc">{file}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {stopPending && (
        <div
          className="composer-stop-notice"
          role="status"
          aria-label={C.stopStatus}
        >
          <strong>
            {thread?.stopping
              ? C.stopWaiting
              : thread?.stopUnconfirmed
                ? C.stopUnknown
                : C.executionUnknown}
          </strong>
          <p>
            {thread?.stopping
              ? C.stopWaitingNote
              : thread?.stopUnconfirmed
                ? C.stopUnknownNote
                : STRINGS.repair.executionUnconfirmed}
          </p>
        </div>
      )}
      <div
        ref={dropBox}
        className={`composer-box${focus ? " focus" : ""}${fileDrop.over ? " file-drop-over" : ""}`}
      >
        {fileDrop.over && (
          <p className="composer-file-drop" role="status">
            {FILE_DROP_STRINGS.release}
          </p>
        )}
        {active && fileDrop.error && (
          <p className="composer-command-hint" role="status">
            {fileDrop.error}
          </p>
        )}
        {!textOnly && contextChips}
        <DocumentComposerAttachments
          key={storageKey}
          draftKey={storageKey}
          context={JSON.stringify([errorContext, workAgentId, workCwd])}
          enabled={
            active &&
            !inputDisabled &&
            !busy.current &&
            !input.sendPending &&
            !input.pendingConversation
          }
          audioCapability={audioEnabled}
          items={chips}
          onSaved={documentSaved}
          onAudioSaved={audioSaved}
          onRemove={(id) =>
            setChips((previous) => previous.filter((chip) => chip.id !== id))
          }
        />
        <AttachmentRecovery
          draftKey={storageKey}
          sendAttempt={sendAttempt}
          thread={queueEditing ? null : thread}
          embed={embedContext}
          active={active}
        />
        <textarea
          ref={areaRef}
          className="c-input"
          aria-label={W.inputLabel}
          aria-description={inputHint}
          aria-keyshortcuts="Enter Shift+Enter"
          placeholder={
            placeholder ??
            (running
              ? STRINGS.composer.placeholderRunning
              : thread && thread.identity === "draft"
                ? STRINGS.composer.placeholderFirst
                : STRINGS.composer.placeholder)
          }
          rows={1}
          value={text}
          disabled={inputDisabled}
          autoFocus={autofocus}
          onChange={onChange}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
        />
        {inputHint && <p className="composer-command-hint">{inputHint}</p>}
        <div
          className="c-row"
          onKeyDown={(event) => {
            if (event.key === "Escape") setPlusOpen(false);
          }}
        >
          <div className="c-tools">
            {!textOnly && (
              <button
                ref={plusAnchor}
                type="button"
                className="icon-btn"
                title={STRINGS.composer.addTitle}
                aria-label={STRINGS.composer.addTitle}
                aria-expanded={plusOpen}
                aria-haspopup="dialog"
                disabled={inputDisabled}
                onClick={() => {
                  plusAnchor.current?.focus();
                  setPlusOpen((v) => !v);
                }}
              >
                <PlusIcon size={20} />
              </button>
            )}
            {controls}
            {!textOnly && !queueEditing && (
              <WorkspaceAccessControl thread={thread} active={active} />
            )}
            {thread && !textOnly && !queueEditing && (
              <button
                ref={shortcutAnchor}
                type="button"
                className="icon-btn"
                title={C.commandsTitle}
                aria-label={C.commandsTitle}
                aria-haspopup="dialog"
                aria-expanded={shortcutOpen}
                disabled={!active || inputDisabled}
                onClick={() => {
                  setPlusOpen(false);
                  setShortcutScope(shortcutOpen ? null : storageKey);
                }}
              >
                <CommandIcon size={17} />
              </button>
            )}
          </div>
          <div className="c-actions">
            {showStop && thread && (
              <button
                type="button"
                className={`c-stop${thread.stopUnconfirmed ? " c-stop-retry" : ""}`}
                title={stopLabel}
                aria-label={stopLabel}
                disabled={!active || thread.stopping || thread.connectionLost}
                onClick={() => void threads.cancel(thread.key)}
              >
                <i aria-hidden="true" />
                <span>{stopLabel}</span>
              </button>
            )}
            {prepareAction && disabled && !showStop ? (
              <button
                type="button"
                className="c-prepare"
                onClick={prepareAction}
              >
                {prepareActionLabel ?? W.prepareAgent}
              </button>
            ) : (
              <button
                type="button"
                className={`c-send${willQueue ? " c-send-queued" : ""}${canSend ? "" : " empty"}`}
                title={actionTitle}
                aria-label={actionTitle}
                disabled={!canSend}
                onClick={() => void doSend()}
              >
                <ArrowUpIcon size={19} />
                {willQueue && <span>{C.queuedShort}</span>}
              </button>
            )}
          </div>
        </div>
      </div>
      {shortcutOpen && !inputDisabled && (
        <WorkspaceActionMenu
          anchor={shortcutAnchor.current}
          title={C.commandsTitle}
          onClose={() => setShortcutScope(null)}
        >
          <div className="workspace-action-body composer-shortcuts">
            <input
              type="search"
              aria-label={R.commandSearch}
              placeholder={R.commandSearch}
              value={commandQuery}
              onChange={(event) => setCommandQuery(event.target.value)}
            />
            <p className="composer-shortcuts-note">{R.commandNote}</p>
            {commandNeedle &&
              !searchedCommands.length &&
              !searchedTemplates.length &&
              !searchedSavedTemplates.length && (
                <p role="status">{R.commandEmpty}</p>
              )}
            {searchedCommands.length > 0 && (
              <span className="composer-shortcuts-title">
                {C.agentCommands}
              </span>
            )}
            {searchedCommands.map((command) => (
              <button
                key={command.name}
                type="button"
                className="btn btn-ghost"
                onClick={() => insertCommand(command.name)}
              >
                <CommandIcon size={15} />
                <span>/{command.name}</span>
                {command.description && <small>{command.description}</small>}
              </button>
            ))}
            {!commandNeedle && !commands.length && (
              <p role="status" className="composer-shortcuts-empty">
                {C.agentCommandsEmpty}
              </p>
            )}
            <ComposerTemplateActions
              items={searchedSavedTemplates}
              builtins={searchedTemplates}
              error={!!templates.error}
              onInsert={insertShortcut}
              onManage={() => {
                setShortcutScope(null);
                setTemplateManager(true);
              }}
            />
          </div>
        </WorkspaceActionMenu>
      )}
      {active && templateManager && (
        <PromptTemplatesDialog
          returnFocusRef={shortcutAnchor}
          onClose={() => setTemplateManager(false)}
        />
      )}
      {(thread?.identity === "established" ||
        caption ||
        queueEditing ||
        stopPending ||
        running ||
        sendActionLabel) && (
        <div className="composer-footer">
          {thread?.identity === "established" && (
            <ThreadUsage key={thread.key} thread={thread} disabled={!active} />
          )}
          {caption && <span className="composer-caption">{caption}</span>}
          <span className="c-hint">
            {queueEditing
              ? C.queueEditHint
              : stopPending
                ? C.stopSendingPaused
                : running
                  ? STRINGS.composer.hintQueue
                  : sendActionLabel
                    ? R.keyboardAction(sendActionLabel)
                    : null}
          </span>
        </div>
      )}
      {active && plusOpen && (
        <WorkspaceActionMenu
          key="add"
          anchor={plusAnchor.current}
          title={C.addTitle}
          onClose={() => setPlusOpen(false)}
        >
          {addContents}
        </WorkspaceActionMenu>
      )}
    </div>
  );
}
