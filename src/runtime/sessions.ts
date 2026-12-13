import type { ReviewedQueueUpdate } from "./recovered_attachments";
import {
  applySessionEvent,
  flushSessionMetadata,
} from "./session_event_projection";
import { acceptedSessionIndex } from "./accepted_session_index";
import { SessionDeliveryObserver } from "./session_delivery_observer";
import { OwnedSessionChannel, SessionChannels } from "./session_channels";
import { openDeliveryConsumer } from "./session_open_delivery";
import { openingInquiries } from "./opening_inquiries";
import { drainPrompt } from "./session_prompt_dispatch";
import { sendConversationText } from "./conversation_text_send";
import { pauseQueueForExit, persistedQueue } from "./prompt_admission";
import {
  retirePromptSubmission,
  type PromptRequestOwner,
} from "./prompt_admission";
import { canReceiveConnectionTail } from "./connection_close";
import { ProcessEndedChannel } from "./session_process_ended";
import {
  createSessionIndexReader,
  type IndexRow,
} from "./session_index_refresh";
import { requestSessionDeletion, SessionDeletions } from "./session_deletion";
import type { SessionDeletionInput } from "./session_deletion";
import {
  draftGroup,
  sessionOpeningKey,
  type OpenInput,
} from "./session_open_input";
export type { OpenInput } from "./session_open_input";
import * as Auth from "./authentication";
import {
  discardEmptyDraft,
  retirePreparationRead,
} from "./session_draft_cleanup";
import { SessionDraftRoutes } from "./session_draft_routes";
import { captureDraftConfiguration, type ConfigCheck } from "./config_check";
import {
  ConfigurationRecheck,
  recheckConfiguration,
  hasConfigurationRecheckRecovery,
} from "./session_config_recheck";
import { SessionConfiguration } from "./session_configuration";
import { SessionToolChangeGuards } from "./session_tool_change_guards";
import { readSessionIdentity } from "./session_identity";
import { forgetSessionIdentity } from "./session_identity_types";
import type {
  WorkspaceAccessDecision,
  WorkspaceAccessScope,
  WorkspaceAccessResult,
} from "./workspace_access_types";
import { configChangeBusy } from "./protected_config";
import { hasOwnedAsyncTasks, type AsyncTask } from "./async_tasks";
import { stopAsyncTask } from "./async_task_actions";
import { hasActiveCompaction } from "./compaction_activity";
import { hasActiveFork } from "./session_fork_activity";
import { SessionForks } from "./session_fork";
import type { HistoryForkPoint } from "./history_fork_point";
import { threadNeedsAttention } from "./thread_attention";
import { unfinishedStoppedToolCallIds } from "./stopped_tool_results";
import { failedWorkTarget, WorkConnectionClosures } from "./stopped_work_close";
import { Channel, invoke } from "@tauri-apps/api/core";
import { checkDesktopNotifications } from "./desktop_notifications";
import { paneCards } from "./artifacts";
import { canSelectArtifact } from "./artifact_view";
import type { PaneCard } from "./artifacts";
import { STRINGS } from "./strings";
import { conversationKey } from "./conversation_key";
import { InteractionActions } from "./interaction_actions";
import {
  captureSubmissionStop,
  recordStopIntent,
  StopConfirmation,
} from "./stop_confirmation";
import { composerDrafts, draftQueues, draftPersistence } from "./drafts";
import { removeUncertainInput } from "./uncertain_prompt";
import { archiveActivity } from "./archive_activity";
import {
  archiveBlockReason,
  archiveIndexRow,
  observedArchiveEnding,
} from "./archive_admission";
import { LIBRARY } from "./library_strings";
import {
  SessionOpenReplay,
  applyFailedHistoryEvent,
} from "./session_open_replay";
import { historyReads } from "./session_history_admission";
import {
  isHistoryReadFailure,
  historyFailureKey,
  recoveryTarget,
  recoveryOpenOwnership,
  retainRecoveryFailure,
  recoveryDraftInput,
  closeRecoveryRoute,
  needsCanonicalRecovery,
  canonicalRecoveryOpen,
  acknowledgeHistoricalOutcomeNotice,
  canAcknowledgeHistoricalOutcome,
  restoreQueue,
} from "./session_recovery";
import {
  canContinueQueue,
  canDrain,
  canReleaseEmptyQueuePause,
  captureQueueContinuation,
  historyBlocksContinuation,
  ownsQueueContinuation,
  editableQueuedBlocks,
  pauseQueue,
  updateReviewedQueueAttachments,
  removeQueued,
  type PromptAdmission,
  type QueueContinuation,
  type QueueSourceDraft,
} from "./queue";
import { configurationPauseRevision } from "./configuration_pause";
export type { PaneCard };
export { paneCards };
import type { OpenResult } from "./session_open_types";
import {
  readConversationAccess,
  ZERO_SEND_STRINGS,
} from "./conversation_access";
export type { OpenResult } from "./session_open_types";

import type {
  PromptBlock,
  ThreadItem,
  ThreadState,
  ThreadsSnapshot,
} from "./session_types";
export * from "./session_types";
export {
  freshThreadState,
  applyElicitation,
  completeElicitation,
  applyUpdate,
  applyTurnEnd,
  applyConnectionLost,
  normalizeConfigOptions,
  replaceConfigOptions,
  modelConfigOption,
  modelValueOf,
  storedModelValue,
  configValueLabel,
  synthesizeModeOption,
} from "./session_projection";
import { freshThreadState, applyConnectionLost } from "./session_projection";
import { ThreadNotifications } from "./thread_notifications";
import { observeBrowserRequests } from "./session_browser_attention";

/** Default auto-archive window when the setting is unset (days). */
export const DEFAULT_AUTO_ARCHIVE_DAYS = 30;

export type SendAdmission = PromptAdmission | { status: "queued" };

function restoreSavedQueue(state: ThreadState): void {
  restoreQueue(state, draftQueues.read(state.key));
}

class ThreadsStore {
  constructor() {
    observeBrowserRequests(
      (key) => this.thread(key),
      (key) => this.emit(key, true),
    );
  }
  private threads = new Map<string, ThreadState>();
  private indexRows: IndexRow[] = [];
  private indexReader = createSessionIndexReader(
    () => invoke<IndexRow[]>("session_index_list"),
    () => this.indexRows,
    (rows) => {
      this.indexRows = rows;
    },
  );
  private autoArchiveDays = 0;
  private archiveRevision = 0;
  private archiveWrite: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  private notifications = new ThreadNotifications();
  subscribeThread = (key: string, fn: () => void) =>
    this.notifications.subscribe(key, fn);
  threadVersion = (key: string) => this.notifications.version(key);
  private snapshot: ThreadsSnapshot = {
    version: 0,
    threads: this.threads,
    index: this.indexRows,
    indexReady: this.indexReader.ready(),
    autoArchiveDays: this.autoArchiveDays,
  };
  /** channel kept alive per thread key. */
  private channels = new SessionChannels();
  private permissionRevisions = new Map<string, number>();
  private forks = new SessionForks({
    thread: (key) => this.thread(key),
    rows: () => this.indexRows,
    install: (state, channel, permissionChanges) => {
      this.threads.set(state.key, state);
      this.channels.set(state.key, channel);
      this.recordPermissionChanges(state.key, permissionChanges);
      flushSessionMetadata(state, () => {
        void this.refreshIndex();
      });
    },
    ownsChannel: (key, channel) => this.channels.get(key) === channel,
    apply: (key, event, live) => this.applyChannelEvent(key, event, live),
    emit: (key) => this.emit(key),
    refreshIndex: () => this.refreshIndex(),
  });
  forkCurrent(key: string, historyPoint?: HistoryForkPoint) {
    return this.deletions.has(key)
      ? Promise.resolve(undefined)
      : this.forks.start(key, historyPoint);
  }
  prepareNewFork(key: string, operationId: string): boolean {
    return !this.deletions.has(key) && this.forks.prepareNew(key, operationId);
  }
  private deletions = new SessionDeletions();
  private openings = new Map<string, Promise<ThreadState>>();
  private drafts = new Map<string, string>();
  private draftRoutes = new SessionDraftRoutes(
    this.threads,
    (s) => this.forgetDraft(s),
    () => this.emit(undefined, true),
  );
  changeDraftRoute = this.draftRoutes.change;
  private interactions = new InteractionActions(
    (key) => this.thread(key),
    (key) => this.emit(key),
  );
  private configurations = new SessionConfiguration({
    thread: (key) => this.thread(key),
    emit: () => this.emit(),
    finish: (thread) => this.finishArchiveActivity(thread),
    permissionRevision: (key) => this.permissionRevisions.get(key) ?? 0,
  });
  readonly toolChanges = new SessionToolChangeGuards({
    current: (key) => this.thread(key),
    emit: (key) => this.emit(key, true),
    saved: (state) => {
      this.unlinkDraft(state);
      void this.refreshIndex(true);
    },
  });
  private recordedEndings = new WeakSet<ThreadItem>();
  decidePermission = (
    key: string,
    requestId: string,
    optionId: string,
    label: string,
    allow: boolean | null,
    remember = false,
  ): void =>
    this.interactions.decide(key, requestId, optionId, label, allow, remember);
  undoPermissionDecision = (key: string, requestId: string): void =>
    this.interactions.undo(key, requestId);

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = (): ThreadsSnapshot => this.snapshot;

  // The running state stays live. A cold start cannot infer a result for
  // owned work interrupted before its exact terminal receipt was observed.
  private hasUnfinishedOwnedWork(state: ThreadState): boolean {
    if (!state.connectionId || !canReceiveConnectionTail(state)) return false;
    // Background work may start after the foreground turn has ended.
    if (hasOwnedAsyncTasks(state) || hasActiveCompaction(state)) return true;
    if (
      !state.historyUnavailable &&
      state.running &&
      this.promptOwners.get(state)?.isOffered()
    )
      return true;
    return (
      state.activeToolCallIds.length > 0 &&
      (!state.historyUnavailable ||
        state.historyUnavailable.toolActivityConnectionId ===
          state.connectionId)
    );
  }

  private emit(key?: string, preserveQueues = false): void {
    checkDesktopNotifications();
    for (const state of preserveQueues
      ? []
      : key
        ? [this.thread(key)]
        : this.threads.values()) {
      if (!state) continue;
      const { blocks, uncertainIndex } = persistedQueue(state);
      draftQueues.write(
        state.key,
        blocks,
        uncertainIndex,
        Boolean(
          state.historicalOutcomeUnknown ||
          state.connectionOutcomeUnknown ||
          state.stopUnconfirmed ||
          this.hasUnfinishedOwnedWork(state) ||
          unfinishedStoppedToolCallIds(state).size > 0,
        ),
      );
    }
    this.notifications.flush(key);
    this.snapshot = {
      version: this.snapshot.version + 1,
      threads: this.threads,
      index: this.indexRows,
      indexReady: this.indexReader.ready(),
      autoArchiveDays: this.autoArchiveDays,
    };
    for (const fn of this.listeners) fn();
  }

  thread(key: string): ThreadState | undefined {
    return this.threads.get(key);
  }

  private finishArchiveActivity(s: ThreadState): void {
    checkDesktopNotifications(s);
    if (this.thread(s.key) !== s) return;
    const end = observedArchiveEnding(s, this.recordedEndings);
    if (!end) return;
    this.recordedEndings.add(end);
    void archiveActivity
      .finish(s.key)
      .catch(() => this.recordedEndings.delete(end));
  }

  private restoreQueue(state: ThreadState): void {
    restoreQueue(state, draftQueues.read(state.key));
  }

  needsAttention(s: ThreadState): boolean {
    return threadNeedsAttention(s);
  }

  /** Dismiss only the historical notice on this exact currently shown view. */
  acknowledgeHistoricalOutcome(state: ThreadState): void {
    if (
      this.thread(state.key) !== state ||
      !canAcknowledgeHistoricalOutcome(state)
    )
      return;
    acknowledgeHistoricalOutcomeNotice(state);
    this.emit(state.key, state.historicalOutcomeUnknown);
  }

  setAutoArchiveDays(days: number): Promise<void> {
    const write = this.archiveWrite.then(async () => {
      await invoke("settings_set", { key: "autoArchiveDays", value: days });
      this.archiveRevision++;
      this.autoArchiveDays = days;
      this.emit();
    });
    this.archiveWrite = write.catch(() => undefined);
    return write;
  }

  async readAutoArchiveDays(): Promise<number> {
    await this.archiveWrite;
    const revision = this.archiveRevision;
    const days = await invoke<unknown>("settings_get", {
      key: "autoArchiveDays",
    });
    if (revision !== this.archiveRevision) return this.autoArchiveDays;
    return typeof days === "number" && Number.isFinite(days) && days >= 0
      ? Math.floor(days)
      : DEFAULT_AUTO_ARCHIVE_DAYS;
  }

  async refreshIndex(preserveQueues = false): Promise<void> {
    const archiveRevision = this.archiveRevision;
    try {
      await this.indexReader.refresh();
    } catch {
      // Keep the last known index; a failed read must not blank the sidebar.
    }
    // Metadata refresh stays local. Agent history is queried only through
    // the explicit discovery flow, never as a side effect of rename/pin/archive.
    try {
      const days = await this.readAutoArchiveDays();
      if (archiveRevision === this.archiveRevision) {
        this.autoArchiveDays = days;
      }
    } catch {
      // A failed read cannot replace a confirmed setting with an invented default.
    }
    this.emit(undefined, preserveQueues);
  }

  private recordPermissionChanges(key: string, count = 1): void {
    if (count > 0)
      this.permissionRevisions.set(
        key,
        (this.permissionRevisions.get(key) ?? 0) + count,
      );
  }

  private applyChannelEvent(
    key: string,
    event: unknown,
    live = true,
    activityConnectionId?: string,
  ): void {
    const state = this.threads.get(key);
    if (!state) return;
    applySessionEvent(
      state,
      event,
      live,
      {
        owns: () => this.thread(key) === state,
        promptOwner: () => this.promptOwners.get(state),
        configurationChanging: () => this.configurations.changing(state),
        configurationOptionsReceived: () =>
          this.configurations.receiveOptions(state),
        receiveConfigCheck: (check) =>
          this.configurations.receiveCheck(state, check),
        finishActivity: () => this.finishArchiveActivity(state),
        permissionChanged: () => this.recordPermissionChanges(key),
        clearStop: () => this.stopConfirmation.clear(key),
        closeChannel: () => {
          this.channels.delete(key);
        },
        emit: () => this.emit(key),
        drain: () => {
          void this.drainQueue(key);
        },
        refresh: () => {
          void this.refreshIndex();
        },
        schedule: () => this.notifications.schedule(key),
      },
      activityConnectionId,
    );
    this.configurations.observe(state);
  }
  /** Concurrent opens for the same target share one close/load request. */
  open(input: OpenInput): Promise<ThreadState> {
    if (needsCanonicalRecovery(input, this.threads))
      return canonicalRecoveryOpen(
        input,
        this.threads,
        (canonical) => this.openTarget(canonical),
        this.markOpenFailed.bind(this),
      );
    return this.openTarget(input);
  }
  private openTarget(
    input: OpenInput,
    recheck?: ConfigurationRecheck,
  ): Promise<ThreadState> {
    const draftRevision = this.draftRoutes.opening(input);
    const changing =
      draftRevision === undefined
        ? undefined
        : this.draftRoutes.pending(input.agentId);
    if (changing) return changing.then(() => this.openTarget(input, recheck));
    let retryState: ThreadState | undefined;
    if (input.nativeSessionId) {
      const key = conversationKey(
        input.agentId,
        input.cwd,
        input.nativeSessionId,
      );
      if (this.deletions.has(key))
        return Promise.reject(new Error(LIBRARY.deleteReasons.unconfirmed));
      const existing = this.threads.get(key);
      const afterExit = ProcessEndedChannel.deferOpen(
        existing,
        input,
        () => this.thread(key),
        () => this.openTarget(input, recheck),
      );
      if (afterExit) return afterExit;
      if (existing && hasActiveFork(existing))
        return Promise.reject(new Error(STRINGS.repair.reconnectFailed));
      if (
        existing &&
        !recheck &&
        !(input.retryHistory && existing.historyReplyOnly) &&
        !existing.openError &&
        !existing.connectionLost
      ) {
        return Promise.resolve(existing);
      }
      if (existing) {
        retryState = existing;
        existing.reconnecting = true;
        this.emit();
      }
    } else if (!input.fresh) {
      const draftKey = this.drafts.get(draftGroup(input));
      const draft = draftKey ? this.threads.get(draftKey) : undefined;
      if (
        draft &&
        draft.identity === "draft" &&
        this.draftRoutes.canUse(draft) &&
        !draft.openError &&
        !draft.connectionLost
      ) {
        return Promise.resolve(draft);
      }
    }
    const openingKey = JSON.stringify([
      sessionOpeningKey(input),
      draftRevision ?? null,
    ]);
    const pending = this.openings.get(openingKey);
    if (pending) {
      historyReads.join(openingKey, input);
      const withdrawal = openingInquiries.join(
        openingKey,
        input.inquiryCurrent,
        input.inquirySignal,
      );
      if (withdrawal)
        return pending.catch(async (error: unknown) => {
          // A new still-current caller can start after the old wait is proven
          // unoffered. A lost or late cancellation never retries an Agent open.
          if (
            (await withdrawal) &&
            !input.inquirySignal?.aborted &&
            (input.inquiryCurrent?.() ?? true)
          )
            return this.openTarget(input, recheck);
          throw error;
        });
      return pending;
    }
    const inquiry = openingInquiries.begin(openingKey, input);
    let authentication: ReturnType<typeof Auth.captureProgramAuthentication>;
    const replay = new SessionOpenReplay(
      input,
      (key) => this.threads.get(key),
      restoreSavedQueue,
      undefined,
      () => !retryState || this.thread(retryState.key) === retryState,
    );
    const draftWaitChannel =
      input.cancelWaitingDraft &&
      input.inquirySignal &&
      input.nativeSessionId === undefined &&
      input.draftScope === undefined
        ? inquiry.watchWaitingDraft(replay.token)
        : undefined;
    let resumeDelivery: (() => void) | undefined;
    const delivery = new SessionDeliveryObserver(input.agentId, replay.token);
    const channel = new OwnedSessionChannel(delivery);
    let deliveryBound = false;
    const admission = historyReads.begin(openingKey, input, replay.token);
    let opened: OpenResult | undefined;
    let routePrepared = false;
    let abandonRecheck: (() => void) | undefined;
    let receivingReplay = true;
    let bindFailedReplay: ((state: ThreadState) => void) | undefined;
    const promise = (async (): Promise<ThreadState> => {
      let openPurpose =
        input.openPurpose ?? (input.draftScope ? "preparation" : undefined);
      if (recheck) await recheck.detach();
      else if (
        retryState?.historyUnavailable ||
        retryState?.historyReplyOnly ||
        retryState?.sourceError
      )
        openPurpose = (await closeRecoveryRoute(retryState)) ?? openPurpose;
      if (retryState && this.thread(retryState.key) !== retryState)
        throw new Error(STRINGS.repair.reconnectFailed);
      routePrepared = true;
      if (retryState) {
        retirePromptSubmission(retryState);
        this.promptOwners.get(retryState)?.end();
        this.channels.delete(retryState.key);
      }
      const openToken = replay.token;
      let boundKey: string | null = null;
      const processEndedChannel = new ProcessEndedChannel(
        (key) => this.thread(key),
        (key, event) => this.applyChannelEvent(key, event),
        {
          settle: () => delivery.settleBeforeProcessExit(),
          owns: (key) => this.channels.get(key) === channel,
          changed: (key) => this.emit(key),
        },
      );
      let historyFailed = false;
      let failedLive = false;
      let failedConnectionId: string | undefined;
      const applyFailedLive = (state: ThreadState, event: unknown) =>
        applyFailedHistoryEvent(
          state,
          event,
          (value) =>
            this.applyChannelEvent(
              state.key,
              value,
              true,
              failedLive ? failedConnectionId : undefined,
            ),
          () => this.emit(state.key),
        );
      let recheckObserver = recheck;
      if (recheck)
        abandonRecheck = () => {
          channel.dispose();
          recheckObserver = undefined;
        };
      channel.onmessage = openDeliveryConsumer(delivery, {
        key: () => boundKey,
        owns: (key) => this.channels.get(key) === channel,
        thread: (key) => this.thread(key),
        inquiry: (event) => inquiry.receive(event),
        recheck: (event) => recheckObserver?.observe(event),
        marker: (event) => {
          if (!replay.receiveMarker(event)) return false;
          resumeDelivery ??= delivery.pause();
          return true;
        },
        historyFailed: () => historyFailed,
        failedLive: () => failedLive,
        applyFailed: applyFailedLive,
        apply: (key, event) => this.applyChannelEvent(key, event),
        receiving: () => receivingReplay,
        project: (event) => {
          admission?.observeRaw();
          return replay.push(event);
        },
      });
      const replacing = Auth.pendingProgramAuthenticationChange(input.agentId);
      if (replacing) await replacing;
      authentication = Auth.captureProgramAuthentication(input.agentId);
      admission?.dispatch();
      const { draftConfigOptions } = input;
      const result = await invoke<OpenResult>("session_open", {
        processEndedChannel,
        agentId: input.agentId,
        cwd: input.cwd,
        nativeSessionId: input.nativeSessionId ?? null,
        ...recoveryOpenOwnership(input, retryState),
        configOptions: input.configOptions ?? null,
        ...(draftConfigOptions && { draftConfigOptions }),
        ...(openPurpose && { openPurpose }),
        service: input.service
          ? {
              ...input.service,
              revision:
                input.serviceRevision ??
                (input.service as { revision?: string }).revision,
            }
          : null,
        openToken,
        ...(draftWaitChannel && { draftWaitChannel }),
        admissionChannel: admission?.channel ?? new Channel<unknown>(),
        channel,
      });
      opened = result;
      const access = readConversationAccess(result.conversationAccess);
      if (
        (input.openPurpose === "codex-official-check" && !access?.receipt) ||
        (retryState?.conversationAccess && !access)
      )
        throw new Error(ZERO_SEND_STRINGS.openFailed);
      if (
        (input.openPurpose === "codex-official-work" ||
          retryState?.workspaceWriteVerified) &&
        (result.workspaceWriteVerified !== true ||
          result.conversationAccess != null ||
          result.service != null)
      )
        throw new Error(ZERO_SEND_STRINGS.openWorkFailed);
      recheck?.validateResult(result);
      // The hidden state receives the prefix once; its marker is acknowledged
      // before pull pauses. The command can return without any further body.
      await replay.waitForReady(result.resumed);
      const key = conversationKey(
        input.agentId,
        result.cwd,
        result.nativeSessionId,
      );
      await this.indexReader.refresh().catch(() => undefined);
      const routeChange =
        draftRevision === undefined
          ? undefined
          : this.draftRoutes.pending(input.agentId);
      if (routeChange) await routeChange;
      recheck?.validateResult(result);
      let state: ThreadState;
      try {
        state = replay.accept(
          result,
          this.indexRows.find((row) => row.id === key)?.title,
          this.threads.get(key),
        );
      } catch (error) {
        if (isHistoryReadFailure(error)) {
          historyFailed = true;
          const id = result.connectionId;
          failedConnectionId =
            typeof id === "string" &&
            id.length > 0 &&
            id.length <= 4096 &&
            !id.includes("\0")
              ? id
              : undefined;
          failedLive =
            replay.acknowledgedPrefix && failedConnectionId !== undefined;
          // Following bodies remain in the same native budgeted queue until
          // this exact old view is installed. No failed-history copy is retained.
          bindFailedReplay = (old) => {
            boundKey = old.key;
            if (failedConnectionId) old.connectionId = failedConnectionId;
            this.channels.set(boundKey, channel);
            deliveryBound = true;
            Auth.bindProgramAuthentication(old, authentication);
            processEndedChannel.bind(old);
          };
        } else channel.dispose();
        throw error;
      }
      this.draftRoutes.bind(state, draftRevision);
      Auth.bindProgramAuthentication(state, authentication);
      if (!access)
        authentication.observe(input.cwd, undefined, state.serviceContext);
      const previous = this.threads.get(key);
      if (previous) this.forks.retire(previous);
      this.stopConfirmation.clear(key);
      this.threads.set(key, state);
      this.channels.set(key, channel);
      this.recordPermissionChanges(key, replay.acceptedPermissionChanges);
      if (state.identity === "draft") {
        this.drafts.set(draftGroup(input), key);
      }
      boundKey = key;
      deliveryBound = true;
      inquiry.handoffPermissions(
        state,
        () => this.thread(key) === state && this.channels.get(key) === channel,
        () => this.emit(key),
      );
      processEndedChannel.bind(state);
      recheck?.finish(state, result);
      recheckObserver = undefined;
      flushSessionMetadata(state, () => {
        void this.refreshIndex();
      });
      this.emit();
      void this.refreshIndex();
      return state;
    })()
      .catch((error: unknown) => {
        inquiry.finish(true);
        if (
          (recheck && this.thread(recheck.original.key) !== recheck.original) ||
          (retryState && this.thread(retryState.key) !== retryState)
        ) {
          abandonRecheck?.();
          throw error;
        }
        if (!routePrepared && retryState) {
          retryState.reconnecting = false;
          this.emit();
          throw error;
        }
        const target = recoveryTarget(input, opened);
        const previous = input.nativeSessionId
          ? (this.threads.get(target.key) ??
            this.threads.get(target.originalKey))
          : undefined;
        if (
          (!input.nativeSessionId || previous) &&
          input.openPurpose !== "codex-official-check" &&
          input.openPurpose !== "codex-official-work" &&
          !previous?.conversationAccess
        )
          authentication?.observe(
            target.cwd,
            error,
            previous?.serviceContext ??
              (input.service ? JSON.stringify(input.service) : undefined),
          );
        if (input.nativeSessionId) {
          const key = target.key;
          const old =
            previous ??
            freshThreadState(
              key,
              input.agentId,
              target.cwd,
              input.nativeSessionId,
            );
          if (!previous) restoreSavedQueue(old);
          if (old.key !== key) {
            const revision = this.removeThread(old.key);
            if (revision)
              this.permissionRevisions.set(
                key,
                Math.max(revision, this.permissionRevisions.get(key) ?? 0),
              );
            this.channels.delete(old.key);
            old.key = key;
            old.cwd = target.cwd;
          }
          retainRecoveryFailure(old, error, recheck ? undefined : opened);
          this.threads.set(key, old);
          bindFailedReplay?.(old);
          this.emit();
        }
        throw error;
      })
      .finally(() => {
        receivingReplay = false;
        delivery.discardBuffered();
        if (!deliveryBound) channel.dispose();
        replay.clear();
        resumeDelivery?.();
        resumeDelivery = undefined;
        historyReads.finish(openingKey, admission);
        inquiry.finish();
        this.openings.delete(openingKey);
      });
    this.openings.set(openingKey, promise);
    return promise;
  }
  /** Explicit recovery exit: a separate empty draft, never a resumed prompt. */
  async newAfterRecoveryFailure(key: string): Promise<ThreadState> {
    return this.open(recoveryDraftInput(this.thread(key)));
  }
  /** Preserve failed state; restart-resume failures render as 无法恢复. */
  markOpenFailed(
    key: string,
    agentId: string,
    cwd: string,
    nativeSessionId: string,
    error: string,
    unrecoverable = false,
    preserveQueues = false,
  ): ThreadState {
    const state =
      this.threads.get(key) ??
      freshThreadState(key, agentId, cwd, nativeSessionId);
    if (!this.threads.has(key)) restoreSavedQueue(state);
    state.identity = "established";
    state.openError = error;
    state.unrecoverable = unrecoverable;
    this.threads.set(key, state);
    this.emit(undefined, preserveQueues);
    return state;
  }

  /** Materialize an Agent-history row before an index operation. */
  async ensureIndexRow(input: {
    agentId: string;
    cwd: string;
    nativeSessionId: string;
    title?: string | null;
  }): Promise<void> {
    await invoke("session_touch", {
      agentId: input.agentId,
      cwd: input.cwd,
      sessionId: input.nativeSessionId,
      title: input.title ?? null,
      configOptions: null,
    });
    await this.refreshIndex();
  }

  private pendingQueueHandoffs = new WeakSet<PromptBlock[]>();
  queueSaving = (item: PromptBlock[]) => this.pendingQueueHandoffs.has(item);

  /** Submission acknowledgement, not optimistic rendering, consumes a queued message. */
  async send(
    key: string,
    blocks: PromptBlock[],
    sourceDraft?: QueueSourceDraft,
  ): Promise<SendAdmission> {
    const s = this.thread(key);
    if (s?.conversationAccess) {
      if (!sourceDraft) return { status: "rejected", reason: "unavailable" };
      const channel = this.channels.get(key);
      return sendConversationText(
        s,
        blocks,
        sourceDraft,
        () =>
          this.thread(key) === s &&
          this.channels.get(key) === channel &&
          !this.deletions.has(key),
        () => this.emit(key),
        (event) => this.applyChannelEvent(key, event),
      );
    }
    if (
      !s ||
      !blocks.length ||
      !this.draftRoutes.canUse(s) ||
      this.deletions.has(key)
    ) {
      if (sourceDraft) throw new Error(STRINGS.repair.sendFailed);
      return { status: "rejected", reason: "unavailable" };
    }
    const connectionId = s.connectionId;
    const stopped = captureSubmissionStop(s);
    const interactionInterrupted =
      s.identity === "draft" || sourceDraft
        ? draftPersistence.captureInteractionInterruption()
        : undefined;
    const interrupted = () =>
      stopped() ||
      s.connectionLost ||
      s.reconnecting ||
      historyBlocksContinuation(s) ||
      s.connectionId !== connectionId ||
      this.thread(key) !== s ||
      !this.draftRoutes.canUse(s);
    // A permission reply may arrive last. Wait for it without adopting a
    // different model or reasoning choice for this click.
    const selected =
      sourceDraft && captureDraftConfiguration(s, "modelAndEffort");
    if (s.configuring) await this.configurations.requests.get(key);
    if (this.deletions.has(key) || historyBlocksContinuation(s))
      return { status: "rejected", reason: "unavailable" };
    if (s.configError) throw new Error(STRINGS.repair.configFailed);
    if (selected && (s.configuring || !selected()))
      throw new Error(STRINGS.repair.sendConfigChanged);
    if (
      sourceDraft &&
      (interrupted() ||
        interactionInterrupted?.() ||
        (sourceDraft.key !== `session:${key}` &&
          sourceDraft.key !== `resend:${key}`) ||
        composerDrafts.read(sourceDraft.key) !== sourceDraft.value)
    )
      throw new Error(STRINGS.repair.sendFailed);
    if (!this.draftRoutes.canUse(s))
      return { status: "rejected", reason: "unavailable" };
    if (interactionInterrupted?.())
      return { status: "rejected", reason: "unavailable" };
    const pauseRevision = configurationPauseRevision(s);
    const releasePause =
      (!sourceDraft ||
        (sourceDraft.resumePause &&
          ownsQueueContinuation(s, sourceDraft.resumePause))) &&
      canReleaseEmptyQueuePause(s, blocks);
    if (sourceDraft) this.pendingQueueHandoffs.add(blocks);
    else if (releasePause) s.queuePaused = null;
    const releaseDraft = sourceDraft
      ? composerDrafts.holdForQueue(sourceDraft.key, sourceDraft.value)
      : undefined;
    s.queued.push(blocks);
    this.emit();
    if (releaseDraft) {
      const revision = draftPersistence.revision();
      const restoreDraft = async (error: unknown): Promise<never> => {
        // A newer edit owns the composer. Keep the original paused for review.
        if (releaseDraft()) removeQueued(s, blocks);
        else if (!s.queuePaused && s.queued.includes(blocks))
          pauseQueue(s, "failed");
        this.emit(key);
        if (draftPersistence.wasSaved(revision))
          await draftPersistence.flush().catch(() => undefined);
        throw error;
      };
      // No request can drain while the queue is taking ownership of this input.
      try {
        await draftPersistence.flush().catch((error: unknown) => {
          if (!draftPersistence.wasSaved(revision)) throw error;
        });
        if (interrupted()) throw new Error(STRINGS.repair.sendFailed);
      } catch (error) {
        return restoreDraft(error);
      } finally {
        this.pendingQueueHandoffs.delete(blocks);
        this.notifications.schedule(key);
      }
      if (interactionInterrupted?.()) {
        if (!s.queuePaused) {
          pauseQueue(s, "stopped");
          this.emit(key);
        }
        return { status: "queued" };
      }
      if (
        releasePause &&
        selected?.() &&
        s.queued[0] === blocks &&
        configurationPauseRevision(s) === pauseRevision &&
        canReleaseEmptyQueuePause({ ...s, queued: [] }, blocks)
      )
        s.queuePaused = null;
      const result = await this.drainQueue(key);
      if (result.status === "rejected" && !this.draftRoutes.canUse(s))
        return restoreDraft(new Error(STRINGS.repair.sendFailed));
      return result;
    }
    return this.drainQueue(key);
  }

  private drainQueue(
    key: string,
    ownsContinuation?: () => boolean,
  ): Promise<SendAdmission> {
    const next = this.thread(key)?.queued[0];
    if (next && this.queueSaving(next))
      return Promise.resolve({ status: "queued" });
    return drainPrompt(key, {
      thread: (key) => this.thread(key),
      emit: (key) => this.emit(key),
      stop: this.stopConfirmation,
      owners: this.promptOwners,
      routeCurrent: this.draftRoutes.canUse,
      pendingRouteChange: this.draftRoutes.pendingFor,
      retireDraft: (state) => this.unlinkDraft(state),
      refreshIndex: () => this.refreshIndex(),
      finishArchive: (state) => this.finishArchiveActivity(state),
      drain: (key) => this.drainQueue(key),
      ownsContinuation,
    });
  }

  canContinueQueue(s: ThreadState): boolean {
    const next = s.queued[0];
    return (
      this.thread(s.key) === s &&
      canContinueQueue(s) &&
      !this.deletions.has(s.key) &&
      this.draftRoutes.canUse(s) &&
      !draftPersistence.snapshot().interactionLocked &&
      !(next && this.queueSaving(next)) &&
      !composerDrafts.read(`queue-edit:${s.key}`).queueEdit
    );
  }

  async continueQueue(
    key: string,
    expected?: QueueContinuation,
  ): Promise<void> {
    const s = this.thread(key);
    if (!s || !this.canContinueQueue(s)) return;
    const target = expected ?? captureQueueContinuation(s);
    if (!ownsQueueContinuation(s, target)) return;
    if (!target.head) {
      pauseQueue(s, null);
      this.emit(key);
      return;
    }
    const interrupted = draftPersistence.captureInteractionInterruption();
    await this.drainQueue(
      key,
      () =>
        this.thread(key) === s &&
        ownsQueueContinuation(s, target) &&
        !this.deletions.has(key) &&
        !interrupted(),
    );
  }

  updateWork(
    cwd: string,
    enabled: Record<string, boolean>,
    locationEnabled?: boolean,
  ): void {
    for (const s of this.threads.values())
      if (s.cwd === cwd) {
        s.workEnabled = locationEnabled ?? enabled[s.agentId] ?? true;
        if (!s.workEnabled) pauseQueue(s, "work_disabled");
      }
    this.emit();
  }

  pauseQueuesForExit(confirmed = false): void {
    for (const s of this.threads.values()) pauseQueueForExit(s, confirmed);
    this.emit();
  }

  beginQueueEdit(
    key: string,
    index: number,
    shown?: PromptBlock[],
  ): PromptBlock[] {
    const s = this.thread(key);
    const blocks =
      s && editableQueuedBlocks(s, index, this.pendingQueueHandoffs, shown);
    if (!s || !blocks) throw new Error(STRINGS.repair.queuedEditBlocked);
    pauseQueue(s, s.uncertainPrompt ? "uncertain" : "stopped");
    this.emit(key);
    return blocks;
  }

  replaceQueued(
    key: string,
    original: PromptBlock[],
    replacement: PromptBlock[],
  ): void {
    const s = this.thread(key);
    const index = s?.queued.indexOf(original) ?? -1;
    if (
      !s ||
      !replacement.length ||
      !editableQueuedBlocks(s, index, this.pendingQueueHandoffs)
    )
      throw new Error(STRINGS.repair.queuedEditBlocked);
    s.queued[index] = structuredClone(replacement);
    pauseQueue(s, s.uncertainPrompt ? "uncertain" : "stopped");
    this.emit(key);
  }

  applyReviewedQueueAttachments(
    state: ThreadState,
    updates: ReviewedQueueUpdate[],
  ): void {
    if (this.thread(state.key) !== state)
      throw new Error(STRINGS.repair.queuedEditBlocked);
    updateReviewedQueueAttachments(state, updates, this.pendingQueueHandoffs);
    this.emit(state.key);
  }

  dequeue(key: string, index: number, shown?: PromptBlock[]): void {
    const s = this.thread(key);
    if (!s || !editableQueuedBlocks(s, index, this.pendingQueueHandoffs, shown))
      return;
    s.queued.splice(index, 1);
    this.emit();
  }

  /** Explicitly abandon only this user-owned retry copy. A hot request's
   * unconfirmed execution remains guarded independently until a real receipt;
   * a successful cold load never invents an outcome for its saved input. */
  abandonUncertainPrompt(
    key: string,
    original: PromptBlock[],
    keep: boolean,
  ): void {
    removeUncertainInput(this.thread(key), original, keep);
    this.emit(key);
  }

  private stopConfirmation = new StopConfirmation();
  private promptOwners = new WeakMap<ThreadState, PromptRequestOwner>();

  async stopTask(key: string, task: AsyncTask): Promise<void> {
    const thread = this.thread(key);
    if (thread)
      await stopAsyncTask(
        thread,
        task,
        () => this.thread(key),
        () => this.emit(),
      );
  }

  async cancel(key: string): Promise<void> {
    const thread = this.thread(key);
    if (thread && (thread.conversationAccess || failedWorkTarget(thread)))
      return;
    if (thread) recordStopIntent(thread);
    const owner = thread && this.promptOwners.get(thread);
    if (owner && !owner.isOffered()) {
      await owner.cancel();
      return;
    }
    const retryUnconfirmed = thread?.stopUnconfirmed === true;
    return this.stopConfirmation.cancel(
      thread,
      () => this.threads.get(key),
      () => this.emit(),
      owner
        ? async () => {
            if ((await owner.cancel(true, retryUnconfirmed)) === "unconfirmed")
              throw new Error("cancelUnconfirmed");
          }
        : undefined,
    );
  }

  /** Round entry points replace their target; the top-level entry keeps its
   * own manual choice. These references last only as long as the projection. */
  openArtifactPane(
    key: string,
    roundId?: string,
    selected: string | null = null,
  ): void {
    const s = this.threads.get(key);
    if (!s) return;
    s.artifactPaneTarget = roundId ? { roundId, selected } : null;
    s.artifactPaneOpen = true;
    this.emit();
  }

  selectArtifact(key: string, selected: string, roundId: string | null): void {
    const s = this.threads.get(key);
    if (!s || (s.artifactPaneTarget?.roundId ?? null) !== roundId) return;
    if (!canSelectArtifact(s, roundId, selected)) return;
    if (s.artifactPaneTarget) s.artifactPaneTarget.selected = selected;
    else s.artifactPaneSelection = selected;
    this.emit();
  }

  closeArtifactPane(key: string): void {
    const s = this.threads.get(key);
    if (!s) return;
    s.artifactPaneOpen = false;
    this.emit();
  }

  /** Answer a pending `elicitation/create` form: `accept` carries the
   *  submitted values, `cancel`/`decline` carry none. */
  respondElicitation(
    key: string,
    requestId: string,
    action: "accept" | "decline" | "cancel",
    values?: Record<string, unknown>,
  ): Promise<void> {
    return this.interactions.respondElicitation(key, requestId, action, values);
  }

  setElicitationValue(
    key: string,
    requestId: string,
    name: string,
    value: unknown,
  ): void {
    const request = this.thread(key)?.pendingElicitations.find(
      (p) => p.requestId === requestId,
    );
    if (!request || request.status !== "pending") return;
    request.values = { ...request.values, [name]: value };
    this.notifications.flush(key);
  }

  async setConfig(
    key: string,
    configId: string,
    value: unknown,
  ): Promise<void> {
    if (this.deletions.has(key))
      throw new Error(LIBRARY.deleteReasons.unconfirmed);
    return this.configurations.set(key, configId, value);
  }

  readIdentity(
    key: string,
    current: () => ThreadState | undefined,
  ): Promise<boolean> {
    const owner = this.thread(key);
    if (!owner) return Promise.resolve(false);
    return readSessionIdentity(
      owner,
      () => (this.thread(key) === owner ? current() : undefined),
      () => this.emit(key, true),
    );
  }

  clearIdentity(key: string, owner: ThreadState): void {
    if (this.thread(key) !== owner || !owner.sessionIdentityRead) return;
    forgetSessionIdentity(owner);
    this.emit(key, true);
  }

  decideWorkspaceAccess(
    key: string,
    decision: WorkspaceAccessDecision,
    expectedScope: WorkspaceAccessScope,
  ): Promise<WorkspaceAccessResult> {
    return this.configurations.decideWorkspaceAccess(
      key,
      decision,
      expectedScope,
    );
  }

  async confirmConfig(key: string): Promise<void> {
    await this.configurations.confirm(key, () => this.refreshIndex());
  }

  confirmOriginalConfig(key: string, reviewId: string): Promise<boolean> {
    return this.configurations.confirm(
      key,
      () => this.refreshIndex(),
      reviewId,
    );
  }

  confirmRestoredConfig(
    key: string,
    savedSelection: Record<string, unknown>,
  ): Promise<void> {
    return this.channels.confirmRestored(key, savedSelection, {
      current: () => this.thread(key),
      emit: () => this.emit(key),
    });
  }

  recheckConfig(
    key: string,
    interest?: Pick<OpenInput, "inquiryCurrent" | "inquirySignal">,
  ): Promise<ThreadState> {
    return recheckConfiguration(
      this.thread(key),
      () => this.thread(key),
      () => this.permissionRevisions.get(key) ?? 0,
      (input, owner) => this.openTarget({ ...input, ...interest }, owner),
      () => this.emit(key),
    );
  }

  async reconnect(
    key: string,
    interest?: Pick<OpenInput, "inquiryCurrent" | "inquirySignal">,
  ): Promise<ThreadState | undefined> {
    const s = this.thread(key);
    if (!s || s.unrecoverable) return;
    try {
      if (!s.historyReplyOnly && hasConfigurationRecheckRecovery(s))
        return await this.recheckConfig(key, interest);
      return await this.open({
        ...interest,
        agentId: s.agentId,
        cwd: s.cwd,
        nativeSessionId: s.nativeSessionId,
        preserveWorkLocation: true,
        ...(s.historyReplyOnly && { retryHistory: true }),
      });
    } catch (error) {
      const failedKey = historyFailureKey(error);
      return failedKey ? this.thread(failedKey) : undefined;
    }
  }

  private removeThread(key: string): number {
    const previous = this.threads.get(key);
    if (previous) this.forks.retire(previous);
    this.threads.delete(key);
    const revision = this.permissionRevisions.get(key) ?? 0;
    this.permissionRevisions.delete(key);
    return revision;
  }

  readonly workConnectionClose = new WorkConnectionClosures(
    (thread) => this.thread(thread.key) === thread,
    (thread) => {
      this.channels.delete(thread.key);
      this.stopConfirmation.clear(thread.key);
      this.emit(thread.key);
    },
    (thread) => this.channels.get(thread.key),
  );

  async close(key: string): Promise<void> {
    if (this.deletions.has(key))
      throw new Error(LIBRARY.deleteReasons.unconfirmed);
    const s = this.threads.get(key);
    if (s && hasActiveFork(s)) throw new Error(STRINGS.repair.archiveBusy);
    this.stopConfirmation.clear(key);
    this.channels.delete(key);
    this.removeThread(key);
    if (s) this.unlinkDraft(s);
    this.emit();
    if (!s) return;
    await invoke("session_close", {
      agentId: s.agentId,
      cwd: s.cwd,
      sessionId: s.nativeSessionId,
    }).catch(() => undefined);
  }

  // ---- index metadata ops ----

  async rename(rowId: string, title: string): Promise<void> {
    const row = await invoke<IndexRow>("session_meta_rename", {
      sessionId: rowId,
      title,
    });
    const s = this.threads.get(rowId);
    if (s) s.title = row.title;
    this.indexRows = this.indexRows.map((existing) =>
      existing.id === row.id ? row : existing,
    );
    this.emit(rowId);
    await this.refreshIndex();
  }

  async setPinned(rowId: string, pinned: boolean): Promise<void> {
    await invoke("session_meta_pin", { sessionId: rowId, pinned });
    await this.refreshIndex();
  }

  /** The UI and mutation share one guard; this reads existing state only. */
  archiveBlockReason(rowId: string) {
    if (this.deletions.has(rowId)) return "unconfirmed";
    return archiveBlockReason(rowId, this.thread(rowId), (state) =>
      this.needsAttention(state),
    );
  }

  async setArchived(rowId: string, archived: boolean): Promise<void> {
    await archiveIndexRow(
      rowId,
      archived,
      this.indexRows.find((row) => row.id === rowId),
      (key) => this.archiveBlockReason(key),
    );
    await this.refreshIndex();
  }

  private unlinkDraft(s: ThreadState) {
    if (s.draftGroup && this.drafts.get(s.draftGroup) === s.key)
      this.drafts.delete(s.draftGroup);
  }
  private forgetDraft(s: ThreadState) {
    if (this.threads.get(s.key) !== s) return false;
    this.removeThread(s.key);
    this.channels.delete(s.key);
    this.unlinkDraft(s);
    this.emit(s.key);
    return true;
  }
  discardDraft(key: string, strict = false): Promise<void> {
    return discardEmptyDraft(
      this.thread(key),
      (s) => this.forgetDraft(s),
      strict,
      (s) => this.unlinkDraft(s),
    );
  }

  async retirePreparationDraft(
    key: string,
    owns: () => boolean,
  ): Promise<void> {
    await retirePreparationRead(this.threads.get(key), owns, (s, retain) => {
      if (retain) applyConnectionLost(s);
      else {
        this.removeThread(key);
      }
      this.channels.delete(key);
      this.unlinkDraft(s);
      this.emit(key);
    });
  }

  async delete(row: SessionDeletionInput) {
    const native = row.nativeSessionId;
    if (!native) throw new Error(LIBRARY.deleteLocalNotRemoved);
    const key =
      row.id ?? row.key ?? conversationKey(row.agentId, row.cwd, native);
    const blocked = this.archiveBlockReason(key);
    if (blocked) throw new Error(LIBRARY.deleteReasons[blocked]);
    return this.deletions.run(
      key,
      async () => {
        this.emit(key);
        await draftPersistence.flush();
        const s = this.threads.get(key);
        const blocked = archiveBlockReason(key, s, (state) =>
          this.needsAttention(state),
        );
        if (blocked) throw new Error(LIBRARY.deleteReasons[blocked]);
        const remote = await requestSessionDeletion(
          { agentId: row.agentId, cwd: row.cwd, nativeSessionId: native },
          s,
          (uncertain) => {
            if (s && this.threads.get(key) === s) {
              if (uncertain) s.connectionOutcomeUnknown = true;
              applyConnectionLost(s);
            }
          },
        );
        acceptedSessionIndex.forget(key);
        if (this.threads.get(key) === s) {
          this.removeThread(key);
          if (s) this.unlinkDraft(s);
          this.channels.delete(key);
        }
        await this.refreshIndex();
        return remote;
      },
      () => this.emit(key),
    );
  }
}
export const threads = new ThreadsStore();
// React bindings live in `session_hooks.ts`; re-exported for existing
// `../runtime/sessions` imports.
export { useThread, useThreadsSnapshot } from "./session_hooks";

// Re-exported for existing `../runtime/sessions` imports; the sidebar
// view-model helpers now live in `runtime/sidebar.ts`.
export { basename, groupSidebarRows, relativeTime, shortPath } from "./sidebar";
export type { SidebarRow } from "./sidebar";
