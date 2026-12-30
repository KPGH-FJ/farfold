import { ThreadApproval } from "./ThreadApproval";
import { firstPromptDisplay } from "../runtime/prompt_admission";
import { WaitingFirstMessage } from "./QueuedMessagePreview";
import { visibleShortcutOptions } from "./approval_visibility";
import { DecisionLine } from "./PermissionDecisionLine";
import { permissionDecision } from "../runtime/permission_options";
import { audioCapability } from "../runtime/audio_input";
import { SearchDisclosure, TranscriptSearchContext } from "./transcript-search";
import { ConfigurationOptionEditor } from "./ConfigurationChangeReview";
import { SessionToolRecovery } from "./SessionToolRecovery";
import { AsyncTasks } from "./AsyncTasks";
import { showToolLocation } from "./showToolLocation";
import { useTranscriptReadingPosition } from "./useTranscriptReadingPosition";
import {
  MessageResendDialog,
  useMessageResendEditor,
} from "./MessageResendDialog";
import { CONVERSATION_REDESIGN as R } from "../runtime/conversation_redesign_strings";
import { ConnectionAccount } from "./ConnectionAccount";
import { ErrorNotice } from "./ErrorNotice";
import { AcceptedSessionIndexNotice } from "./AcceptedSessionIndexNotice";
import { ThreadHistoryNotice } from "./ThreadHistoryNotice";
import { ArchivedWorkLocationNotice } from "./ArchivedWorkLocationNotice";
import {
  ThreadDirectoryRecovery,
  threadReconnectCopy,
} from "./ThreadDirectoryRecovery";
import { ERROR_STRINGS } from "../runtime/error_strings";
import { useWorkPolicy } from "../runtime/work_policy";
import { useDraftFolderRecheck } from "./useDraftWorkLocation";
import { currentWorkLocationGuidance } from "../runtime/archived_work_location";
import { BrowserReadRequest } from "./BrowserReadRequest";
import { BrowserShareControls } from "./BrowserShareControls";
import { useBrowserSharing } from "../runtime/browser_sharing";
import { browserSharingClient } from "../runtime/browser_sharing_service";
import type { BrowserWorkspaceState } from "../runtime/browser_workspace";
import type { RememberedBrowserOwner } from "../runtime/browser_remembered";
import { browserSurfaceGuard } from "../runtime/browser_surface";
/**
 * 会话正文：消息流 + 步骤流 + 审批卡 + 结束行 + 连接横幅 + 消息栏。
 * 渲染数据来自 `runtime/sessions.ts` 的归一化 ThreadState。
 */
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ArrowDownIcon,
  GlobeIcon,
  FileHtmlIcon,
  BookOpenIcon,
  CaretRightIcon,
} from "@phosphor-icons/react";
import { promptCapabilities, type AgentCardModel } from "../runtime/agents";
import { useConnectionHold } from "../runtime/connection_hold";
import { ZERO_SEND_STRINGS as ACCESS } from "../runtime/conversation_access";
import { ConversationAccessNotice } from "./ConversationAccessNotice";
import { AgentLogo } from "./AgentLogo";
import {
  threads,
  modelConfigOption,
  configValueLabel,
  hasActiveTools,
  toolActivityState,
  type Attachment,
  type PermissionOption,
  type ThreadItem,
  type ThreadState,
  type ToolCallView,
} from "../runtime/sessions";
import { unfinishedStoppedToolCallIds } from "../runtime/stopped_tool_results";
import {
  configCheckMessage,
  configurationConfirmationBusy,
  confirmingMissingModel,
} from "../runtime/config_check";
import { streamTailItem } from "../runtime/session_streams";
import { transcriptDiagnostics } from "./TranscriptDiagnostics";
import { CompressionDescription } from "./CompressionDescription";
import { ConfigCheckReview } from "./ConfigCheckReview";
import { useOriginalSessionConfigRecovery } from "./OriginalSessionConfigRecovery";
import { configRecheckBusy } from "../runtime/session_config_recheck";
import {
  canExplainFailedToolQueue,
  canSendConversationText,
} from "../runtime/queue";
import { FailedToolQueueHint } from "./FailedToolQueueHint";
import { StoppedWorkClose } from "./StoppedWorkClose";
import {
  composerDrafts,
  useComposerDraft,
  type SavedFileFeedback,
} from "../runtime/drafts";
import { UserMessageActions } from "./UserMessageActions";
import {
  canInspectToolContent,
  reportedArtifactCounts,
} from "../runtime/reported_artifacts";
import { useContentOwner } from "./useContentOwner";
import { settledRoundResults } from "../runtime/round_result";
import { SettledLine } from "./SettledLine";
import { historyForkableItems } from "../runtime/history_fork_point";
import { COMPACTION } from "../runtime/compaction_strings";
import {
  hasActiveCompaction,
  compactionUncertain,
} from "../runtime/compaction_activity";
import { CompactionCard } from "./CompactionCard";
import { FileFeedbackDrafts } from "./FileFeedbackDrafts";
import { UserMessageContent } from "./UserMessageContent";
import { permissionShortcut } from "../runtime/permission_shortcuts";
import { usesMacShortcuts } from "../runtime/platform_shortcuts";
import { STRINGS } from "../runtime/strings";
import {
  pendingPreparationRead,
  usePreparationChanges,
} from "../runtime/agent_preparation";
import { PREPARATION_ACTION_STRINGS as C } from "../runtime/preparation_action_strings";
import { ArtifactPane, type OpenedFileRequest } from "./ArtifactPane";
import type { AttachmentSearchRequest } from "./AttachmentSearchJump";
import { attachmentSearchSourceCurrent } from "../runtime/attachment_search_source";
import { useFileFeedbackDestination } from "./useFileFeedbackDestination";
import { Composer } from "./Composer";
import { WorkspacePopover } from "./WorkspacePopover";
import { REDESIGN } from "../runtime/redesign_strings";
import { SlidersHorizontalIcon } from "@phosphor-icons/react";
import { SessionOptionsList, sessionOptions } from "./SessionOptionsMenu";
import { ReasoningControl } from "./ReasoningControl";
import { useAuthenticationActivity } from "../runtime/authentication";
import { PermissionControl } from "./PermissionControl";
import { useThreadServiceLabel } from "./useThreadServiceLabel";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { THREAD_VIEW_STRINGS as T } from "../runtime/thread_view_strings";
import { ElicitationCard } from "./ElicitationCard";
import { MessageAttachments, MessageContent } from "./MessageContent";
import {
  itemBlocks,
  MessageCopyButton,
  PlanBlock,
  ToolOutcomeChips,
  ToolStep,
  timeLabel,
} from "./thread-items";

export function ThreadView({
  thread,
  active,
  agents,
  onGoSettings,
  onOpened,
  onRecover,
  onStartInAnotherDirectory,
  onNew,
  onNewFromMessage,
  onForkFromMessage,
  header,
  artifactReturnFocusRef,
  contentMode,
  onContentModeChange,
  onBrowserStateChange,
  onBrowserOwnersChange,
  draftComposerRef,
  preparedComposerIsCurrent,
  rememberedBrowserOwner,
  conversationSaved,
  attachmentSearchRequest,
}: {
  attachmentSearchRequest?: AttachmentSearchRequest | null;
  rememberedBrowserOwner?: RememberedBrowserOwner | null;
  conversationSaved?: boolean;
  draftComposerRef?: React.Ref<HTMLDivElement>;
  preparedComposerIsCurrent?: (() => boolean) | null;
  onBrowserOwnersChange?: (taskKey: string, ownsPages: boolean) => void;
  onBrowserStateChange?: (
    taskKey: string,
    page: BrowserWorkspaceState | null,
  ) => void;
  contentMode?: "files" | "browser";
  onContentModeChange?: (mode: "files" | "browser") => void;
  header?: ReactNode;
  artifactReturnFocusRef?: RefObject<HTMLElement | null>;
  thread: ThreadState;
  active: boolean;
  agents: AgentCardModel[];
  onGoSettings: () => void;
  onOpened: (key: string) => void;
  onRecover?: (key: string) => Promise<void>;
  onStartInAnotherDirectory?: (cwd: string, isCurrent: () => boolean) => void;
  onNew?: () => void;
  onForkFromMessage?: (item: ThreadItem) => void;
  /** W3-6：从一条用户消息开新对话（宿主负责同上下文预填与草稿冲突）。 */
  onNewFromMessage?: (item: {
    text: string;
    attachments: Attachment[];
  }) => void;
}) {
  const [fileRequest, setFileRequest] = useState<OpenedFileRequest | null>(
    null,
  );
  const fileRequestId = useRef(0);
  const locateFeedbackRef = useRef<
    ((entry: SavedFileFeedback, opener: HTMLElement) => Promise<boolean>) | null
  >(null);
  const focusFeedbackDraftRef = useRef<(() => void) | null>(null);

  const searchRequest = useRef(attachmentSearchRequest);
  searchRequest.current = attachmentSearchRequest;
  const [browserPage, setBrowserPage] = useState<BrowserWorkspaceState | null>(
    null,
  );
  useEffect(() => {
    onBrowserStateChange?.(thread.key, browserPage);
  }, [thread.key, browserPage, onBrowserStateChange]);
  const sharing = useBrowserSharing(
    thread.nativeSessionId
      ? {
          taskKey: thread.key,
          target: {
            agentId: thread.agentId,
            cwd: thread.cwd,
            nativeSessionId: thread.nativeSessionId,
          },
        }
      : null,
    browserPage?.taskKey === thread.key &&
      (!browserPage.localFileName || !!browserPage.previewMode)
      ? browserPage
      : null,
    active,
    browserSharingClient,
    thread.connectionLost,
    conversationSaved,
  );
  const browserErrorInPage =
    active &&
    thread.artifactPaneOpen &&
    contentMode === "browser" &&
    browserPage?.taskKey === thread.key &&
    browserPage?.phase === "ready" &&
    (!browserPage.localFileName || Boolean(browserPage.previewMode));
  const viewBrowser = () => {
    onContentModeChange?.("browser");
    threads.openArtifactPane(thread.key);
  };
  const localArtifactReturnFocus = useRef<HTMLElement | null>(null);
  useConnectionHold(
    active && !thread.connectionLost && !thread.conversationAccess
      ? {
          agentId: thread.agentId,
          cwd: thread.cwd,
          serviceContext: thread.serviceContext,
          connectionId: thread.connectionId,
        }
      : null,
  );
  usePreparationChanges();
  useAuthenticationActivity(thread.agentId);
  const draftInput = useComposerDraft(`session:${thread.key}`);
  const queueInput = useComposerDraft(`queue-edit:${thread.key}`);
  const readRequired = pendingPreparationRead(thread);
  const draftReadRequired = thread.identity === "draft" && readRequired;
  const readOnly = thread.readOnlyWorkVerified === true;
  const writable = thread.workspaceWriteVerified === true;
  const workAccess = readOnly || writable;
  const mixedAccess =
    workAccess &&
    (readOnly === writable || !!thread.service || !!thread.conversationAccess);
  const artifactReturnFocus =
    artifactReturnFocusRef ?? localArtifactReturnFocus;
  const ownsContent = useContentOwner(thread, active);
  const originalSettings = useOriginalSessionConfigRecovery(
    thread,
    active && !readRequired,
  );
  const feedbackDestination = useFileFeedbackDestination(
    thread,
    active,
    draftComposerRef ? "new" : `session:${thread.key}`,
    preparedComposerIsCurrent,
  );
  const openArtifacts = (roundId: string, opener: HTMLElement) => {
    if (!ownsContent()) return;
    browserSurfaceGuard.runLatest(() => {
      if (!ownsContent()) return;
      onContentModeChange?.("files");
      if (!ownsContent()) return;
      artifactReturnFocus.current = opener;
      threads.openArtifactPane(thread.key, roundId);
    });
  };
  const openFile = useMemo(
    () => (path: string, opener: HTMLElement) => {
      if (!ownsContent()) return;
      const taskKey = thread.key;
      const request = attachmentSearchRequest;
      const matchesSearch = () =>
        !!request &&
        searchRequest.current === request &&
        request.source.threadKey === thread.key &&
        request.source.path === path &&
        opener.closest<HTMLElement>("[data-loaded-message]")?.dataset
          .loadedMessage === request.source.itemId &&
        opener.closest<HTMLElement>("[data-loaded-attachment]")?.dataset
          .loadedAttachment === String(request.source.attachmentIndex) &&
        attachmentSearchSourceCurrent(
          request.source,
          threads.getSnapshot().threads,
          undefined,
          threads.getSnapshot().index,
        );
      const pdfPreview = matchesSearch() ? request?.pdfPreview : undefined;
      browserSurfaceGuard.runLatest(() => {
        if (
          !ownsContent() ||
          !mounted.current ||
          !activeRef.current ||
          recoveryKey.current !== taskKey
        )
          return;
        artifactReturnFocus.current = opener;
        onContentModeChange?.("files");
        if (!ownsContent()) return;
        setFileRequest({
          taskKey,
          cwd: thread.cwd,
          path,
          selection: ++fileRequestId.current,
          pdfSearchTarget:
            pdfPreview && matchesSearch()
              ? {
                  ...pdfPreview,
                  // Hand off to this explicit content owner, not the retired search UI.
                  current: () =>
                    ownsContent() &&
                    searchRequest.current === request &&
                    attachmentSearchSourceCurrent(
                      request!.source,
                      threads.getSnapshot().threads,
                      undefined,
                      threads.getSnapshot().index,
                    ),
                }
              : undefined,
        });
        threads.openArtifactPane(taskKey);
      });
    },
    [
      ownsContent,
      thread,
      attachmentSearchRequest,
      artifactReturnFocus,
      onContentModeChange,
    ],
  );
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const requestsRef = useRef<HTMLDivElement | null>(null);
  const viewRequests = () => {
    if (!activeRef.current) return;
    // Restore this target after native hide and the existing inert cleanup.
    artifactReturnFocus.current = requestsRef.current;
    threads.closeArtifactPane(thread.key);
    requestsRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
    requestsRef.current?.focus({ preventScroll: true });
  };
  const activeRef = useRef(active);
  activeRef.current = active;
  const recoveryKey = useRef(thread.key);
  recoveryKey.current = thread.key;
  const recoveryRequest = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      recoveryRequest.current++;
    };
  }, []);
  const [reconnecting, setReconnecting] = useState(false);
  const recoveryBusy = reconnecting || thread.reconnecting;
  const recover = () => {
    if (
      !activeRef.current ||
      reconnecting ||
      thread.reconnecting ||
      creating ||
      (!thread.historyUnavailable &&
        currentWorkLocationGuidance(thread.cwd)?.kind === "archive")
    )
      return;
    const key = thread.key;
    const request = ++recoveryRequest.current;
    setReconnecting(true);
    const operation = onRecover
      ? onRecover(key)
      : threads.reconnect(key).then((state) => {
          if (
            state &&
            state.key !== key &&
            mounted.current &&
            activeRef.current &&
            recoveryKey.current === key &&
            recoveryRequest.current === request
          )
            onOpened(state.key);
        });
    void operation
      .catch(() => undefined)
      .finally(() => {
        if (mounted.current && recoveryRequest.current === request)
          setReconnecting(false);
      });
  };
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const resend = useMessageResendEditor(thread.key);
  const prepareResend = (item: { text: string; attachments: Attachment[] }) => {
    if (activeRef.current) resend.prepare(item);
  };
  const newFromMessage = (item: {
    text: string;
    attachments: Attachment[];
  }) => {
    if (!activeRef.current) return;
    onNewFromMessage?.(item);
  };
  const sourceLabel = useThreadServiceLabel(thread);
  const agent = useMemo(
    () => agents.find((a) => a.id === thread.agentId) ?? null,
    [agents, thread.agentId],
  );
  const imageOk = promptCapabilities(agent).image;
  const embedContext = promptCapabilities(agent).embeddedContext;

  // 底部跟滚：新条目/流式内容增长时保持在底部（用户上翻则停）。
  const { follow, showLatest, onScroll, returnToLatest } =
    useTranscriptReadingPosition(scrollRef, thread, active);
  const lastItem = streamTailItem(thread.items);
  const lastCompletion = thread.items
    .slice()
    .reverse()
    .find((item) => item.kind === "settled");
  const roundResults = settledRoundResults(thread);
  const streamTail =
    lastItem && lastItem.kind !== "thought" && "text" in lastItem
      ? `${lastItem.text.length}:${"attachments" in lastItem ? (lastItem.attachments?.length ?? 0) : 0}`
      : lastItem?.kind === "tool"
        ? lastItem.call.status
        : "";
  useEffect(() => {
    const el = scrollRef.current;
    if (active && el && follow.current) el.scrollTop = el.scrollHeight;
  }, [
    active,
    thread.items.length,
    streamTail,
    thread.pendingPermissions,
    thread.pendingElicitations,
    sharing.pendingRequest?.requestId,
  ]);

  const [focusedPermission, setFocusedPermission] = useState<string | null>(
    null,
  );
  const decidePermissionOption = (
    requestId: string,
    option: PermissionOption,
  ) => {
    if (!activeRef.current || thread.stopping || thread.stopUnconfirmed) return;
    const decision = permissionDecision(option);
    threads.decidePermission(
      thread.key,
      requestId,
      option.optionId,
      decision.label,
      decision.allow,
      decision.undoable,
    );
  };

  // Focus stays with the original card even while it cannot reply.
  const shortcutTarget =
    thread.pendingPermissions.find((p) => p.requestId === focusedPermission) ??
    thread.pendingPermissions.find(
      (p) => !p.decision && p.status === "pending",
    );
  const shortcutCard = useRef<HTMLDivElement>(null);
  const heldPermission = useRef<{
    permission: ThreadState["pendingPermissions"][number];
    options: Set<PermissionOption>;
  } | null>(null);
  useEffect(() => {
    const permission = shortcutTarget;
    if (!active || heldPermission.current?.permission !== permission)
      heldPermission.current = null;
    if (!active || !permission) return;
    const primary = usesMacShortcuts() ? "Meta" : "Control";
    const disarm = () => {
      heldPermission.current = null;
    };
    const onRelease = (e: KeyboardEvent) => {
      if (e.key === primary) disarm();
    };
    const onKey = (e: KeyboardEvent) => {
      const eligible =
        thread.pendingPermissions.includes(permission) &&
        !permission.decision &&
        permission.status === "pending" &&
        !thread.stopping &&
        !thread.stopUnconfirmed &&
        !scrollRef.current?.closest("[inert]");
      if (e.key === primary) {
        if (!e.repeat)
          heldPermission.current = eligible
            ? {
                permission,
                options: visibleShortcutOptions(
                  shortcutCard.current,
                  permission,
                ),
              }
            : null;
        return;
      }
      const held = heldPermission.current;
      if (!eligible || held?.permission !== permission) return;
      const option = permissionShortcut(
        e,
        activeRef.current,
        permission.options,
      );
      if (
        option &&
        held.options.has(option) &&
        visibleShortcutOptions(shortcutCard.current, permission).has(option)
      ) {
        e.preventDefault();
        decidePermissionOption(permission.requestId, option);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onRelease);
    window.addEventListener("blur", disarm);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onRelease);
      window.removeEventListener("blur", disarm);
    };
  }, [
    active,
    thread.pendingPermissions,
    thread.key,
    thread.stopping,
    thread.stopUnconfirmed,
    shortcutTarget,
  ]);

  const permissions = thread.pendingPermissions;
  const waiting = draftComposerRef ? firstPromptDisplay(thread) : undefined;
  const blocks = itemBlocks(thread.items);
  const forkableItems = onForkFromMessage && historyForkableItems(thread);
  const stoppedToolCalls = unfinishedStoppedToolCallIds(thread);
  const terminalStop = thread.ownedTerminalStop;
  const liveTerminalExitCount =
    terminalStop &&
    terminalStop.connectionId === thread.connectionId &&
    !terminalStop.settledId
      ? terminalStop.terminalIds.size
      : 0;
  const stepActivity = (call: ToolCallView) =>
    call.historyOutcome
      ? "finished"
      : toolActivityState(thread, call, stoppedToolCalls);
  const artifactCounts = reportedArtifactCounts(thread);
  const preparedDraft = Boolean(
    draftComposerRef && thread.identity === "draft",
  );
  const modelOption = modelConfigOption(thread.configOptions);
  const draftChoices = thread.identity === "draft" && !thread.resumed;
  const choicesUnchecked =
    thread.modelDrift ||
    (thread.configCheck
      ? thread.configCheck.status !== "ready"
      : !draftChoices);
  const serviceModel = thread.service?.model;
  const serviceModelValue = thread.serviceModelValue;
  // The service's display name belongs to this exact wire choice. Keep the
  // original configuration and all values used for selection and saving.
  const displayedModelOption = useMemo(() => {
    if (!modelOption || !serviceModel || !serviceModelValue) return modelOption;
    return {
      ...modelOption,
      options: modelOption.options.map((choice) =>
        choice.value === serviceModelValue
          ? { ...choice, name: serviceModel }
          : choice,
      ),
    };
  }, [modelOption, serviceModel, serviceModelValue]);
  const currentServiceModelLabel =
    serviceModel &&
    serviceModelValue &&
    modelOption?.currentValue === serviceModelValue
      ? serviceModel
      : undefined;
  const modelLabel =
    modelOption && !(choicesUnchecked && modelOption.currentValue == null)
      ? (currentServiceModelLabel ?? configValueLabel(modelOption))
      : choicesUnchecked
        ? STRINGS.repair.unknownModel
        : STRINGS.switcher.defaultModel;
  const pendingCount =
    permissions.length +
    thread.pendingElicitations.length +
    (sharing.pendingRequest ? 1 : 0);
  const workDirectory =
    !draftComposerRef && thread.identity === "established" ? thread.cwd : null;
  const work = useWorkPolicy(workDirectory, thread.connectionId);
  const folderCheck = useDraftFolderRecheck(workDirectory, work);
  const openingDirectoryError =
    thread.openError === ERROR_STRINGS.workDirectoryUnavailable;
  const directoryRecovery =
    !!workDirectory &&
    (openingDirectoryError ||
      work.error === ERROR_STRINGS.workDirectoryUnavailable ||
      folderCheck.rechecking);
  const historyBlocked = thread.unrecoverable || thread.historyUnavailable;
  const recoveryNotice =
    !historyBlocked &&
    Boolean(thread.openError || thread.connectionLost || thread.sourceError);
  let accessNotice;
  if (mixedAccess) accessNotice = ACCESS.workAccessConflict;
  else if (thread.conversationAccess)
    accessNotice = thread.submitting
      ? ACCESS.shortTextSending
      : canSendConversationText(thread)
        ? ACCESS.shortTextReady
        : ACCESS.sendingUnavailable;
  else if (draftReadRequired) accessNotice = C.readRequired;
  else if (
    workAccess &&
    workDirectory &&
    thread.connectionId &&
    !recoveryBusy &&
    !recoveryNotice &&
    !historyBlocked &&
    !choicesUnchecked &&
    !thread.configuring &&
    !thread.configError
  )
    accessNotice = readOnly
      ? ACCESS.readOnlyWorkConfirmed
      : ACCESS.workConfirmed;

  const recoveryDetails = (
    <>
      {thread.sourceError && <span>{STRINGS.service.reconnect}</span>}
      {thread.connectionOutcomeUnknown && (
        <span>{STRINGS.thread.connectionLost}</span>
      )}
    </>
  );

  return (
    <div
      className="thread-body conversation-workspace"
      data-prepared-draft={preparedDraft || undefined}
      ref={bodyRef}
    >
      <div className="thread-main">
        {header}
        <div className="transcript" ref={scrollRef} onScroll={onScroll}>
          <div className="col">
            {thread.sessionToolRecoveryRequired && (
              <SessionToolRecovery thread={thread} active={active} />
            )}
            {active && thread.stopUnconfirmed && (
              <StoppedWorkClose
                thread={thread}
                ownsView={ownsContent}
                unconfirmed
              />
            )}
            <AcceptedSessionIndexNotice sessionKey={thread.key} />
            <ThreadHistoryNotice
              thread={thread}
              reading={recoveryBusy || creating}
              onRetry={recover}
            />
            {thread.openError && !recoveryNotice && (
              <ErrorNotice
                className="banner error-notice"
                title={
                  recoveryBusy
                    ? thread.historyUnavailable
                      ? STRINGS.repair.readingHistory
                      : STRINGS.thread.reconnecting
                    : thread.unrecoverable
                      ? STRINGS.thread.unrecoverable
                      : thread.historyUnavailable
                        ? STRINGS.repair.historyFailed
                        : STRINGS.thread.openFailed
                }
                message={recoveryBusy ? undefined : thread.openError}
              >
                {recoveryDetails}
                <span className="b-act">
                  {thread.historyUnavailable ? (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={recoveryBusy || creating}
                      onClick={recover}
                    >
                      {recoveryBusy
                        ? STRINGS.repair.readingHistory
                        : STRINGS.repair.retryHistory}
                    </button>
                  ) : thread.unrecoverable ? (
                    <span className="b-note">
                      {STRINGS.thread.unrecoverableHint}
                    </span>
                  ) : null}
                </span>
              </ErrorNotice>
            )}
            {(thread.modelDrift || thread.configError || historyBlocked) && (
              <div className="banner config-guard" role="status">
                {thread.configError && (
                  <span className="config-guard-message">
                    {STRINGS.repair.recheckConfigFailed}
                  </span>
                )}
                {thread.modelDrift && (
                  <span className="config-guard-message">
                    {configCheckMessage(
                      thread.configCheck,
                      thread.configOptions,
                    )}
                  </span>
                )}
                {thread.modelDrift && (
                  <ConfigCheckReview
                    check={thread.configCheck}
                    options={thread.configOptions}
                  />
                )}
                {originalSettings.action}
                {thread.modelDrift &&
                  (thread.configCheck?.status === "confirmation_required" ||
                    thread.configCheck?.status === "record_failed") && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={configurationConfirmationBusy(thread)}
                      onClick={() => void threads.confirmConfig(thread.key)}
                    >
                      {thread.configuring
                        ? STRINGS.repair.confirmingConfig
                        : thread.configCheck.status === "record_failed"
                          ? STRINGS.repair.retryConfigRecord
                          : confirmingMissingModel(thread.configCheck)
                            ? STRINGS.repair.confirmCurrentModel
                            : STRINGS.repair.confirmConfig}
                    </button>
                  )}
                {(thread.modelDrift || thread.configError) &&
                  !historyBlocked && (
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={configRecheckBusy(thread)}
                      onClick={() =>
                        void threads
                          .recheckConfig(thread.key)
                          .catch(() => undefined)
                      }
                    >
                      {thread.reconnecting
                        ? STRINGS.repair.recheckingConfig
                        : STRINGS.repair.recheckConfig}
                    </button>
                  )}
                {(thread.modelDrift || historyBlocked) && (
                  <>
                    <span className="config-guard-message">
                      {readRequired
                        ? C.readRequired
                        : STRINGS.repair.newDraftHint}
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={creating || recoveryBusy}
                      onClick={() => {
                        if (creating || reconnecting || thread.reconnecting)
                          return;
                        if (pendingPreparationRead(thread)) {
                          onGoSettings();
                          return;
                        }
                        const key = thread.key;
                        const request = ++recoveryRequest.current;
                        const ownsAction = () =>
                          mounted.current &&
                          recoveryKey.current === key &&
                          recoveryRequest.current === request;
                        setCreating(true);
                        setCreateError(null);
                        void threads
                          .newAfterRecoveryFailure(key)
                          .then((draft) => {
                            if (ownsAction() && activeRef.current)
                              onOpened(draft.key);
                          })
                          .catch(() => {
                            if (ownsAction() && activeRef.current)
                              setCreateError(STRINGS.repair.newDraftFailed);
                          })
                          .finally(() => {
                            if (ownsAction()) setCreating(false);
                          });
                      }}
                    >
                      {creating
                        ? STRINGS.repair.newDraftBusy
                        : STRINGS.repair.newDraft}
                    </button>
                    {createError && <span role="alert">{createError}</span>}
                  </>
                )}
              </div>
            )}
            {originalSettings.dialog}
            {!thread.running && hasActiveCompaction(thread) && (
              <div className="banner" role="status">
                {compactionUncertain(thread)
                  ? COMPACTION.unknown
                  : COMPACTION.inProgress}
              </div>
            )}
            {!thread.running && hasActiveTools(thread) && (
              <div className="banner" role="status">
                {lastCompletion?.status === "stopped"
                  ? STRINGS.thread.toolsAfterStop
                  : STRINGS.thread.toolsAfterReply}
                {active && lastCompletion?.status === "stopped" && (
                  <StoppedWorkClose thread={thread} ownsView={ownsContent} />
                )}
                {active &&
                  lastCompletion?.status === "failed" &&
                  !draftReadRequired &&
                  !draftInput.sendPending &&
                  !draftInput.pendingConversation &&
                  !queueInput.queueEdit &&
                  canExplainFailedToolQueue(thread) && (
                    <FailedToolQueueHint thread={thread} />
                  )}
              </div>
            )}
            <AsyncTasks
              thread={thread}
              active={active}
              onShowTool={(tool) => {
                if (ownsContent()) showToolLocation(scrollRef.current, tool.id);
              }}
            />
            {blocks.map((block) => {
              const first = block[0]!;
              if (first.kind === "tool") {
                return (
                  <SearchDisclosure key={first.id} className="workspace-steps">
                    <summary>
                      <BookOpenIcon size={15} aria-hidden="true" />
                      <span>{T.process}</span>
                      <small>{T.stepCount(block.length)}</small>
                      {block.some(
                        (item) =>
                          item.kind === "tool" &&
                          stepActivity(item.call) === "active" &&
                          item.call.status === "in_progress",
                      ) && (
                        <span className="workspace-step-running">
                          {W.stepsRunning}
                        </span>
                      )}
                      {block.some(
                        (item) =>
                          item.kind === "tool" &&
                          stepActivity(item.call) === "active" &&
                          item.call.status === "pending",
                      ) && (
                        <span className="workspace-step-running">
                          {W.stepsPending}
                        </span>
                      )}
                      {block.some(
                        (item) =>
                          item.kind === "tool" &&
                          stepActivity(item.call) === "unknown",
                      ) && <span>{STRINGS.thread.toolResultUnknown}</span>}
                      <ToolOutcomeChips items={block} activity={stepActivity} />
                      <CaretRightIcon
                        className="workspace-step-caret"
                        size={13}
                        aria-hidden="true"
                      />
                    </summary>
                    <div className="steps">
                      {block.map(
                        (item) =>
                          item.kind === "tool" && (
                            <ToolStep
                              key={item.id}
                              call={item.call}
                              transcriptItemId={item.id}
                              onOpenFile={openFile}
                              activity={stepActivity(item.call)}
                              onOpenArtifacts={
                                canInspectToolContent(
                                  item.call,
                                  artifactCounts.get(item.id),
                                )
                                  ? (event) =>
                                      openArtifacts(
                                        item.id,
                                        event.currentTarget,
                                      )
                                  : undefined
                              }
                            />
                          ),
                      )}
                    </div>
                  </SearchDisclosure>
                );
              }
              switch (first.kind) {
                case "user":
                  if (first === waiting?.item)
                    return (
                      <WaitingFirstMessage key={first.id} prompt={waiting} />
                    );
                  return (
                    <div
                      key={first.id}
                      data-loaded-message={first.id}
                      data-delivery-pending={first.deliveryPending}
                      tabIndex={-1}
                      className="workspace-message-user"
                    >
                      <div className="who">
                        {STRINGS.thread.you} · {timeLabel(first.time)}
                        {first.text && <MessageCopyButton text={first.text} />}
                        {(first.text || first.attachments.length > 0) && (
                          <UserMessageActions
                            text={first.text}
                            onForkFromMessage={
                              onForkFromMessage && forkableItems?.has(first)
                                ? () => onForkFromMessage(first)
                                : undefined
                            }
                            disabled={!active}
                            onEditResend={() => prepareResend(first)}
                            onNewFromMessage={
                              onNewFromMessage
                                ? () => newFromMessage(first)
                                : undefined
                            }
                          />
                        )}
                      </div>
                      <UserMessageContent
                        text={first.text}
                        historical={first.time === 0}
                      />
                      <MessageAttachments
                        attachments={first.attachments}
                        onOpenFile={openFile}
                      />
                    </div>
                  );
                case "agent":
                  return (
                    <div
                      key={first.id}
                      data-loaded-message={first.id}
                      tabIndex={-1}
                      className="workspace-message-agent"
                    >
                      <div className="who">
                        {agent && <AgentLogo card={agent} />}
                        {agent?.name ?? thread.agentId} ·{" "}
                        {timeLabel(first.time)}
                        {first.text && <MessageCopyButton text={first.text} />}
                        {(onNewFromMessage || onForkFromMessage) &&
                          (first.text ||
                            (first.attachments?.length ?? 0) > 0) && (
                            <UserMessageActions
                              text={first.text}
                              onForkFromMessage={
                                onForkFromMessage && forkableItems?.has(first)
                                  ? () => onForkFromMessage(first)
                                  : undefined
                              }
                              disabled={!active}
                              onNewFromMessage={
                                onNewFromMessage
                                  ? () =>
                                      newFromMessage({
                                        text: first.text,
                                        attachments: first.attachments ?? [],
                                      })
                                  : undefined
                              }
                            />
                          )}
                      </div>
                      <div className="assistant">
                        <MessageContent
                          source={first}
                          text={first.text}
                          attachments={first.attachments}
                          contentOrder={first.contentOrder}
                          onOpenFile={openFile}
                        />
                        <CompressionDescription
                          details={first.reportedDetails}
                        />
                        {thread.running && first.streaming && (
                          <span className="caret" />
                        )}
                      </div>
                    </div>
                  );
                case "thought":
                  return null;
                case "plan":
                  return (
                    <div key={first.id}>
                      <PlanBlock entries={first.entries} />
                    </div>
                  );
                case "compaction":
                  return (
                    <div key={first.id}>
                      <CompactionCard item={first} onOpenFile={openFile} />
                    </div>
                  );
                case "decision":
                  return (
                    <DecisionLine
                      key={first.id}
                      decision={{ ...first, undoable: false }}
                      onUndo={() => {}}
                    />
                  );
                case "settled":
                  return (
                    <SettledLine
                      key={first.id}
                      item={first}
                      result={roundResults.get(first.id)}
                      artifactCount={
                        artifactCounts.get(first.id) ?? first.artifactCount
                      }
                      onOpenArtifacts={(event) =>
                        openArtifacts(first.id, event.currentTarget)
                      }
                    />
                  );
                case "notice":
                  return (
                    <div key={first.id} className="auth-note" role="status">
                      {first.message}
                    </div>
                  );
                default:
                  return null;
              }
            })}
            {liveTerminalExitCount > 0 && (
              <div className="settled" role="status">
                {STRINGS.thread.ownedTerminalExit(liveTerminalExitCount)}
              </div>
            )}
            {!preparedDraft &&
              transcriptDiagnostics(thread.items, thread.reportedDetails)}
            <div
              ref={requestsRef}
              className="workspace-requests"
              tabIndex={-1}
              onFocus={(event) => {
                if (event.target === event.currentTarget)
                  event.currentTarget.scrollIntoView({
                    block: "end",
                    behavior: "smooth",
                  });
              }}
            >
              <BrowserReadRequest
                sharing={sharing}
                onViewPage={viewBrowser}
                errorShownInPage={browserErrorInPage}
              />
              {permissions.map((permission) => (
                <div
                  key={permission.requestId}
                  ref={permission === shortcutTarget ? shortcutCard : undefined}
                  className={
                    permission === shortcutTarget
                      ? undefined
                      : "approval-no-shortcuts"
                  }
                  tabIndex={0}
                  onFocus={() => setFocusedPermission(permission.requestId)}
                  onClick={() => setFocusedPermission(permission.requestId)}
                >
                  <ThreadApproval
                    thread={thread}
                    permission={permission}
                    onPick={(option) =>
                      decidePermissionOption(permission.requestId, option)
                    }
                    onUndo={() =>
                      threads.undoPermissionDecision(
                        thread.key,
                        permission.requestId,
                      )
                    }
                  />
                </div>
              ))}
              {thread.pendingElicitations.map((request) => (
                <ElicitationCard
                  disabled={thread.stopping}
                  acceptanceDisabled={thread.stopUnconfirmed}
                  statusLabel={
                    thread.stopping
                      ? R.stopWaiting
                      : thread.stopUnconfirmed
                        ? R.stopUnknown
                        : undefined
                  }
                  key={request.requestId}
                  request={request}
                  agentName={agent?.name ?? thread.agentId}
                  onChange={(name, value) =>
                    threads.setElicitationValue(
                      thread.key,
                      request.requestId,
                      name,
                      value,
                    )
                  }
                  onRespond={(action, values) =>
                    void threads.respondElicitation(
                      thread.key,
                      request.requestId,
                      action,
                      values,
                    )
                  }
                />
              ))}
            </div>
          </div>
        </div>
        {pendingCount > 0 && (
          <div className="workspace-request-alert" role="status">
            <span>
              {thread.stopping
                ? R.stopWaiting
                : thread.stopUnconfirmed
                  ? R.stopUnknown
                  : W.requestPending(pendingCount)}
            </span>
            <button type="button" onClick={viewRequests}>
              {W.viewRequests}
            </button>
          </div>
        )}
        <div className="composer-wrap">
          {active && (
            <StoppedWorkClose thread={thread} ownsView={ownsContent} failed />
          )}
          {thread.conversationAccess && !mixedAccess && (
            <ConversationAccessNotice access={thread.conversationAccess} />
          )}
          {active && showLatest && (
            <button
              type="button"
              className="workspace-latest"
              onClick={returnToLatest}
            >
              <ArrowDownIcon size={14} aria-hidden="true" />
              {T.latest}
            </button>
          )}
          <FileFeedbackDrafts
            key={thread.key}
            threadKey={thread.key}
            feedbackDestination={feedbackDestination}
            onLocate={async (entry, opener) =>
              (await locateFeedbackRef.current?.(entry, opener)) ?? false
            }
            onAdded={() => focusFeedbackDraftRef.current?.()}
          />
          {recoveryNotice &&
            !(
              directoryRecovery &&
              (openingDirectoryError || !thread.openError)
            ) && (
              <ArchivedWorkLocationNotice
                cwd={thread.cwd}
                active={active}
                archiveDetails={recoveryDetails}
                className="banner error-notice"
                role="status"
                {...threadReconnectCopy(thread, recoveryBusy)}
              >
                {recoveryDetails}
                <span className="b-act">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={recoveryBusy || creating}
                    onClick={recover}
                  >
                    {recoveryBusy
                      ? STRINGS.thread.reconnecting
                      : STRINGS.thread.reconnect}
                  </button>
                </span>
              </ArchivedWorkLocationNotice>
            )}
          {directoryRecovery && (
            <ThreadDirectoryRecovery
              thread={thread}
              active={active}
              rechecking={recoveryBusy || folderCheck.rechecking}
              disabled={creating}
              details={recoveryDetails}
              onRecheck={openingDirectoryError ? recover : folderCheck.recheck}
              onStart={onStartInAnotherDirectory}
            />
          )}
          {active && resend.saved && !resend.open && (
            <div className="auth-note">
              <button
                type="button"
                className="btn btn-text"
                onClick={resend.resume}
              >
                {R.resendResume}
              </button>
            </div>
          )}
          {draftComposerRef ? (
            <div className="prepared-composer-host" ref={draftComposerRef} />
          ) : (
            <Composer
              consentAgents={agents}
              contextChips={
                browserPage?.taskKey === thread.key &&
                browserPage.phase === "ready" ? (
                  <button
                    type="button"
                    className="desktop-page-chip"
                    title={browserPage.url}
                    onClick={viewBrowser}
                  >
                    {browserPage.localFileName ? (
                      <FileHtmlIcon size={14} aria-hidden="true" />
                    ) : (
                      <GlobeIcon size={14} aria-hidden="true" />
                    )}
                    {browserPage.localFileName ?? W.currentWebpage}
                  </button>
                ) : null
              }
              thread={thread}
              active={active}
              editableWhenDisabled
              autofocus={active}
              draftKey={`session:${thread.key}`}
              workPolicy={workDirectory ? work : undefined}
              locationOwnsDirectoryError={directoryRecovery}
              imageEnabled={imageOk}
              audioEnabled={audioCapability(agent?.handshake)}
              embedContext={embedContext}
              onGoSettings={onGoSettings}
              suppressThreadOpenError={
                recoveryNotice || Boolean(thread.openError)
              }
              disabled={draftReadRequired || mixedAccess}
              note={accessNotice}
              prepareAction={draftReadRequired ? onGoSettings : undefined}
              onSend={
                thread.identity === "draft"
                  ? async (blocks, submitted, resumePause) => {
                      // Composer calls after attachments and draft persistence settle.
                      if (
                        thread.connectionLost ||
                        threads.thread(thread.key) !== thread
                      )
                        return false;
                      if (
                        thread.identity === "draft" &&
                        pendingPreparationRead(thread)
                      )
                        throw new Error(C.readRequired);
                      await threads.send(thread.key, blocks, {
                        key: `session:${thread.key}`,
                        value: submitted,
                        ...(resumePause && { resumePause }),
                      });
                    }
                  : undefined
              }
              controls={
                <>
                  <WorkspacePopover
                    title={W.modelChoice}
                    disabled={!active}
                    label={
                      <>
                        {agent && <AgentLogo card={agent} />}
                        <span>{agent?.name ?? thread.agentId}</span>
                        <span className="workspace-identity-model">
                          {modelLabel}
                          {thread.identity === "established" &&
                            thread.service &&
                            !thread.uncertainPrompt &&
                            !thread.connectionOutcomeUnknown &&
                            " · " + sourceLabel}
                        </span>
                      </>
                    }
                  >
                    {(close) => (
                      <>
                        {!draftReadRequired &&
                        !choicesUnchecked &&
                        modelOption ? (
                          <ConfigurationOptionEditor
                            key={modelOption.id}
                            thread={thread}
                            option={displayedModelOption ?? modelOption}
                            label={STRINGS.switcher.modelLabel}
                            readOnlyLabel={currentServiceModelLabel}
                            onSaved={close}
                          />
                        ) : (
                          <dl className="workspace-identity">
                            <dt>
                              {choicesUnchecked
                                ? W.returnedModel
                                : STRINGS.switcher.modelLabel}
                            </dt>
                            <dd>{modelLabel}</dd>
                          </dl>
                        )}
                        {choicesUnchecked && (
                          <p className="workspace-control-note" role="status">
                            {configCheckMessage(
                              thread.configCheck,
                              thread.configOptions,
                            ) ?? W.settingsUnchecked}
                          </p>
                        )}
                        <details
                          className="conversation-model-source"
                          onToggle={(event) => {
                            if (event.currentTarget.open)
                              event.currentTarget.scrollIntoView({
                                block: "nearest",
                              });
                          }}
                        >
                          <summary>
                            来源与账号
                            {thread.connectionId &&
                              !thread.conversationAccess &&
                              active &&
                              !thread.connectionLost &&
                              thread.sessionIdentityRead?.phase === "error" && (
                                <small>账号读取失败</small>
                              )}
                          </summary>
                          <dl className="workspace-identity">
                            <dt>Agent</dt>
                            <dd>{agent?.name ?? thread.agentId}</dd>
                            <dt>服务来源</dt>
                            <dd>
                              {thread.service ? sourceLabel : W.existingSource}
                              {thread.service &&
                                thread.serviceBinding?.source &&
                                !thread.uncertainPrompt &&
                                !thread.connectionOutcomeUnknown &&
                                " · " + thread.serviceBinding.source}
                            </dd>
                          </dl>
                          {thread.connectionId &&
                            !thread.conversationAccess && (
                              <ConnectionAccount
                                thread={thread}
                                agentId={thread.agentId}
                                cwd={thread.cwd}
                                connectionId={thread.connectionId}
                                source={thread.service?.id}
                                active={active && !thread.connectionLost}
                              />
                            )}
                          {onNew && (
                            <button
                              type="button"
                              className="btn btn-ghost"
                              onClick={onNew}
                            >
                              {W.newWithOtherSettings}
                            </button>
                          )}
                        </details>
                      </>
                    )}
                  </WorkspacePopover>
                  {!draftReadRequired && (
                    <ReasoningControl thread={thread} inactive={!active} />
                  )}
                  {!draftReadRequired &&
                    sessionOptions(thread, true).length > 0 && (
                      <WorkspacePopover
                        title={REDESIGN.moreSettings}
                        label={<SlidersHorizontalIcon size={15} />}
                        iconOnly
                        disabled={!active}
                      >
                        <SessionOptionsList thread={thread} composer />
                      </WorkspacePopover>
                    )}
                  {!draftReadRequired && (
                    <PermissionControl thread={thread} inactive={!active} />
                  )}
                </>
              }
            />
          )}
        </div>
      </div>
      {active && resend.open && (
        <MessageResendDialog
          consentAgents={agents}
          thread={thread}
          imageEnabled={imageOk}
          audioEnabled={audioCapability(agent?.handshake)}
          embedContext={embedContext}
          continued={resend.continued}
          onClose={resend.close}
          onGoSettings={onGoSettings}
        />
      )}
      <TranscriptSearchContext.Provider value={false}>
        <ArtifactPane
          thread={thread}
          feedbackDestination={feedbackDestination}
          locateFeedbackRef={locateFeedbackRef}
          focusFeedbackDraftRef={focusFeedbackDraftRef}
          rememberedBrowserOwner={rememberedBrowserOwner}
          active={active}
          open={thread.artifactPaneOpen}
          contentMode={contentMode}
          onContentModeChange={onContentModeChange}
          onBrowserStateChange={setBrowserPage}
          onBrowserOwnersChange={(owns) =>
            onBrowserOwnersChange?.(thread.key, owns)
          }
          fileRequest={fileRequest}
          browserToolbar={
            <BrowserShareControls
              sharing={sharing}
              page={browserPage}
              onViewRequest={viewRequests}
              showGenericError={browserErrorInPage}
            />
          }
          returnFocusRef={artifactReturnFocus}
        />
      </TranscriptSearchContext.Provider>
    </div>
  );
}
