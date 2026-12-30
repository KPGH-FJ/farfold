import { draftManualControls } from "./draftManualControls";
import { useAutomaticDraft } from "./useAutomaticDraft";
import { newDraftIntent } from "../runtime/task_intent";
import { captureDraftConfiguration } from "../runtime/config_check";
import { browserSurfaceGuard } from "../runtime/browser_surface";
import { audioCapability } from "../runtime/audio_input";
import {
  captureConfigurationOwner,
  configurationRestoreIntent,
  mirroredConfigurationChoice,
  restoreSavedConfiguration,
} from "../runtime/saved_configuration_restore";
/** 开始页：仅本次明确选择或首发准备草稿，恢复的选择不会自动打开。 */
import { needsDraftReview, useDraftNavigation } from "./useRetainedDrafts";
import { PreservedDrafts } from "./PreservedDrafts";
import type { EmptyStateProps } from "./EmptyStateProps";
import { NewConversationLocationBar } from "./NewConversationLocationBar";
import { NewConversationExamples } from "./NewConversationExamples";
import { useDraftPreparation } from "./useDraftPreparation";
import { useDraftApiSource, useDraftServiceCheck } from "./useDraftApiSource";
import {
  captureCheckedConversationOpen,
  draftLocationGuard,
  usePreparedComposerOwner,
  usePreparedComposerPortal,
  useSavedPreparedConversation,
} from "./usePreparedComposerOwner";
import {
  useDraftLocationFeedback,
  useDraftFolderRecheck,
  useDraftWorkLocation,
} from "./useDraftWorkLocation";
import { usePreparedSend, type DraftSendIntent } from "./useDraftSendIntent";
import {
  DraftArchiveBlockedError,
  useDraftArchiveGuard,
} from "./useDraftArchiveGuard";
import { REDESIGN as R } from "../runtime/redesign_strings";
import { NEW_CONVERSATION_PICKER_STRINGS } from "../runtime/new_conversation_picker_strings";
import { selectedDraftConfiguration } from "../runtime/session_open_input";
import { createPortal } from "react-dom";
import { chooseDirectory } from "../runtime/dialogs";
import {
  configurationApplyNotice,
  configurationPreparationNotice,
  confirmationFeedback,
  isConfigurationRestoreNotice,
} from "../runtime/configuration_restore_feedback";
import { useEffect, useRef, useState } from "react";
import type { ServiceChoice } from "./ServicePicker";
import {
  NewConversationAgentDialog,
  NewConversationAgentSuggestions,
  NewConversationModelDialog,
  newConversationPreparationError,
  type NewConversationModelChoice,
} from "./NewConversationPickers";
import { Composer } from "./Composer";
import { useNewConversationCheck } from "./useNewConversationCheck";
import { ExistingSettingsRecheck } from "./ExistingSettingsRecheck";
import { promptCapabilities, type AgentCardModel } from "../runtime/agents";
import {
  isAgentPresentable,
  isAgentReadyForConversation,
} from "../runtime/agent_directory";
import { useConversationAgentReadiness } from "../runtime/agent_readiness";
import {
  allowAutomaticConnection,
  isAutomaticConnectionAllowed,
  useAutomaticConnectionAllowed,
} from "../runtime/connection_intent";
import { useConnectionHold } from "../runtime/connection_hold";
import { ACCESS_STRINGS as A } from "../runtime/access_strings";
import { currentModelImageInputBlock } from "../runtime/session_projection";
import {
  modelConfigOption,
  threads,
  useThread,
  type PromptBlock,
} from "../runtime/sessions";
import { useWorkPolicy } from "../runtime/work_policy";
import { STRINGS } from "../runtime/strings";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import {
  composerDrafts,
  draftPersistence,
  newConversationChoice,
  useComposerDraft,
  type ComposerDraft,
} from "../runtime/drafts";
import { sendPreparedDraft } from "./sendPreparedDraft";
import { recoverPendingConversation } from "../runtime/pending_conversation";
import { setupStorage, useSetupStorage } from "../runtime/setup_storage";
import {
  pendingPreparationRead,
  usePreparationChanges,
} from "../runtime/agent_preparation";
import { PREPARATION_ACTION_STRINGS as C } from "../runtime/preparation_action_strings";
import {
  authenticationRequired,
  currentAuthenticationRequired,
  authenticationActivity,
  useAuthentication,
} from "../runtime/authentication";
import { authActive } from "../runtime/auth_activity";
import { newDraftRepairRequest } from "../runtime/agent_repair";
import { ERROR_STRINGS } from "../runtime/error_strings";

export function EmptyState({
  agents,
  discovery,
  initialAgentId = null,
  initialAgentRevision = 0,
  initialSelection,
  onGoSettings,
  onManageServices,
  onProjectChange,
  onStarted: start,
  header,
  active = true,
  onPreparedKey,
  onPreparedComposerOwner,
  onPreparedSaved,
  composerTarget,
  onRestoreDraft,
  onNewDraft: replace,
  availableFeedbackOwners,
}: EmptyStateProps) {
  const { onNewDraft, onStarted } = useDraftNavigation(start, replace);
  const [folder, setFolder] = useState(newConversationChoice.cwd);
  const cwd = folder;
  useEffect(() => {
    newConversationChoice.cwd = folder;
  }, [folder]);
  const [selectionNeedsReview, setSelectionNeedsReview] = useState(() =>
    needsDraftReview(newConversationChoice),
  );
  const selectionReviewRef = useRef(selectionNeedsReview);
  selectionReviewRef.current = selectionNeedsReview;
  const work = useWorkPolicy(cwd);
  const folderCheck = useDraftFolderRecheck(folder, work);
  const unavailable = ERROR_STRINGS.workDirectoryUnavailable;
  const requestCwd = cwd ? (work.cwd ?? cwd) : null;
  const preparedForConversation = useConversationAgentReadiness(agents);
  const currentReadiness = useRef(preparedForConversation);
  currentReadiness.current = preparedForConversation;
  useEffect(() => onProjectChange(cwd), [cwd, onProjectChange]);
  const [automatic, setAutomatic] = useState(false);
  const [manualAgent, setAgentId] = useState(newConversationChoice.agentId);
  const agentId = automatic ? null : manualAgent;
  const connectionAllowed = useAutomaticConnectionAllowed(agentId);
  const currentAgents = useRef(agents);
  currentAgents.current = agents;
  const isCurrentCandidate = (id: string | null) =>
    currentAgents.current.some(
      (card) =>
        card.id === id &&
        isAgentReadyForConversation(
          card,
          setupStorage.completed(card.id) &&
            !!setupStorage.confirmedSelection(card.id) &&
            !authActive(authenticationActivity(card.id).getSnapshot()),
        ),
    );
  const currentAgent = agents.find((agent) => agent.id === agentId);
  const candidateSelected = isCurrentCandidate(agentId);
  const hasReadyAgent = agents.some((card) => preparedForConversation(card.id));
  const initialCandidatePresentable = isCurrentCandidate(initialAgentId);
  const [manualService, setService] = useState<ServiceChoice | null>(
    newConversationChoice.service,
  );
  const service = automatic ? null : manualService;
  useEffect(() => {
    newConversationChoice.agentId = manualAgent;
    newConversationChoice.service = manualService;
  }, [manualAgent, manualService]);
  const [draftRevision, setDraftRevision] = useState(0);
  const [draftKey, setDraftKey] = useState<string | null>(null);
  const feedback = useDraftLocationFeedback();
  const { draftError, setDraftError, pickerFailed, setPickerFailed } = feedback;
  const recoverFolder =
    folderCheck.rechecking ||
    work.error === unavailable ||
    draftError?.message === unavailable;
  const [opening, setOpening] = useState(false);
  const [picking, setPicking] = useState(false);
  const [folderCancelled, setFolderCancelled] = useState(false);
  const [choiceDialog, setChoiceDialog] = useState<"agent" | "model" | null>(
    null,
  );
  useEffect(() => {
    if (!active) setChoiceDialog(null);
  }, [active]);
  const draft = useThread(draftKey);
  useConnectionHold(
    active && draft && !draft.connectionLost && !draft.openError
      ? {
          agentId: draft.agentId,
          cwd: draft.cwd,
          serviceContext: draft.serviceContext,
          connectionId: draft.connectionId,
        }
      : null,
  );
  const unsent = useComposerDraft("new");
  const sendPending = !!unsent.sendPending || !!unsent.pendingConversation;
  useSetupStorage();
  usePreparationChanges();
  // The selected folder may alias the canonical request directory.
  const readRequired = () =>
    !!agentId &&
    (pendingPreparationRead({ agentId, cwd, service }) ||
      pendingPreparationRead({ agentId, cwd: requestCwd, service }));
  const explicitReadRequired = readRequired();
  const preparationComplete =
    !!agentId && setupStorage.completed(agentId) && !explicitReadRequired;
  const authentication = useAuthentication();
  const sourceContext =
    draft?.serviceContext ?? (service ? JSON.stringify(service) : undefined);
  const needsAuthentication =
    !!agentId &&
    authenticationRequired(authentication, agentId, requestCwd, sourceContext);
  const draftRepair = () =>
    newDraftRepairRequest(
      draft,
      needsAuthentication,
      sourceContext,
      explicitReadRequired,
      draftError,
    );
  const openRepair = () => onGoSettings(agentId ?? undefined, draftRepair());
  const failedPairRef = useRef<string | null>(null);
  const pendingInquiryAbort = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!active) {
      pendingInquiryAbort.current?.abort();
      setOpening(false);
    }
    return () => pendingInquiryAbort.current?.abort();
  }, [active]);
  const activeRef = useRef(active);
  activeRef.current = active;
  const preparationIntent = useRef<{
    pair: string;
    id?: ReturnType<typeof newDraftIntent>;
  } | null>(null);
  if (!active) preparationIntent.current = null;
  const requestPreparation = (refreshFolder = false) => {
    if (!activeRef.current) return;
    if (refreshFolder) work.retry();
    if (automatic) return;
    if (opening && preparationIntent.current?.pair === pair) return;
    preparationIntent.current = { pair };
    if (
      !draft ||
      draft.draftRouteChanged ||
      draft.connectionLost ||
      draft.openError ||
      draftError
    ) {
      failedPairRef.current = null;
      setDraftError(null);
      setDraftRevision((value) => value + 1);
    }
  };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const pair = JSON.stringify([automatic, agentId, cwd, requestCwd, service]);
  const preparedComposerOwner = usePreparedComposerOwner(pair, active);
  const handedOffKeys = useRef(new Set<string>());
  const sendAfterFolder = useRef<DraftSendIntent | null>(null);
  const apiSource = useDraftApiSource(service, agentId, () => {
    preparationIntent.current = null;
    sendAfterFolder.current = null;
  });
  const archiveGuard = useDraftArchiveGuard(
    requestCwd,
    active,
    sendAfterFolder,
  );
  const archiveBlocked = archiveGuard.blocked;
  const preparationBlocked =
    archiveBlocked || (!automatic && selectionNeedsReview);
  const officialOpen = useNewConversationCheck({
    draftChoice: newConversationChoice,
    agent: currentAgent,
    cwd: requestCwd,
    eligible: active && candidateSelected && !service && preparationComplete,
    readModels: choiceDialog === "model",
    allowed:
      !preparationBlocked &&
      connectionAllowed &&
      !needsAuthentication &&
      !picking &&
      !sendPending &&
      !unsent.attachments.some((item) => item.loading) &&
      !!agentId &&
      work.enabled(agentId),
    onOpenIntent: () =>
      captureCheckedConversationOpen(
        selectionEpoch,
        () =>
          locationAllowed() &&
          !archiveGuard.isBlocked() &&
          !selectionReviewRef.current &&
          !readRequired(),
        onStarted,
      ),
  });
  const currentPair = useRef(pair);
  currentPair.current = pair;
  const selectionEpoch = useRef(0);
  const locationState = useRef({ draft, unsent, picking });
  locationState.current = { draft, unsent, picking };
  const locationAllowed = draftLocationGuard(mounted, activeRef, locationState);
  const { owner: locationOwner, begin: beginWorkLocation } =
    useDraftWorkLocation({
      context: JSON.stringify([
        pair,
        initialAgentRevision,
        draftRevision,
        selectionEpoch.current,
      ]),
      active,
      allowed: locationAllowed,
      onBegin: () => {
        sendAfterFolder.current = null;
      },
      onApply: (path) => {
        sendAfterFolder.current = null;
        setDraftError(null);
        failedPairRef.current = null;
        newConversationChoice.cwd = path;
        setFolder(path);
        requestPreparation(path === cwd && Boolean(work.error));
      },
    });
  const beginPreparation = useDraftPreparation({
    context: JSON.stringify([
      pair,
      initialAgentRevision,
      draftRevision,
      selectionEpoch.current,
      draft?.key ?? null,
    ]),
    active,
    cwd: requestCwd,
    allowed: () =>
      locationAllowed() &&
      !recoverFolder &&
      !archiveGuard.isBlocked() &&
      !selectionReviewRef.current &&
      !locationState.current.draft?.configuring,
    onBegin: () => {
      sendAfterFolder.current = null;
      locationOwner.current.retire();
    },
  });
  const needsPreparation =
    needsAuthentication ||
    !(preparationComplete && currentAgent && candidateSelected);
  const firstSendInterrupted =
    !automatic &&
    (needsPreparation ||
      apiSource.unavailable ||
      !connectionAllowed ||
      selectionNeedsReview ||
      Boolean(draft?.connectionLost || draft?.openError || draft?.sourceError));
  const { requireCurrentService, checkFirstSend, canPrepare } =
    useDraftServiceCheck({
      service,
      pair,
      active: active && !firstSendInterrupted,
      selectionEpoch,
      current: () => mounted.current && currentPair.current === pair,
      review: () => {
        selectionReviewRef.current = true;
        setSelectionNeedsReview(true);
        newConversationChoice.reviewRequired = true;
      },
    });
  const authenticationBlocked = (key = draftKey) => {
    if (!agentId) return true;
    const context =
      (key ? threads.thread(key)?.serviceContext : undefined) ?? sourceContext;
    return (
      currentAuthenticationRequired(agentId, requestCwd, context) ||
      (!!service &&
        currentAuthenticationRequired(
          agentId,
          requestCwd,
          JSON.stringify(service),
        ))
    );
  };
  const requestedAgent = useRef<{ id: string | null; revision: number }>({
    id: null,
    revision: -1,
  });
  useEffect(() => {
    if (
      !initialAgentId ||
      unsent.pendingConversation ||
      !initialCandidatePresentable ||
      (requestedAgent.current.id === initialAgentId &&
        requestedAgent.current.revision === initialAgentRevision)
    )
      return;
    requestedAgent.current = {
      id: initialAgentId,
      revision: initialAgentRevision,
    };
    setAutomatic(false);
    if (activeRef.current) preparationIntent.current = { pair };
    selectionEpoch.current++;
    // Keep the new selection independent of the preceding draft's options.
    setDraftKey(null);
    setFolder(newConversationChoice.cwd);
    if (initialSelection) {
      const review =
        initialSelection.requiresReview === true ||
        Boolean(initialSelection.service && !initialSelection.service.revision);
      selectionReviewRef.current = review;
      setSelectionNeedsReview(review);
      newConversationChoice.reviewRequired = review;
      setAgentId(initialAgentId);
      setService(initialSelection.service);
      newConversationChoice.config = { ...initialSelection.config };
    } else if (manualAgent !== initialAgentId) {
      setAgentId(initialAgentId);
      setService(null);
      newConversationChoice.config = {};
    }
    failedPairRef.current = null;
    setDraftError(null);
    setDraftRevision((value) => value + 1);
  }, [
    initialAgentId,
    initialAgentRevision,
    initialSelection,
    initialCandidatePresentable,
  ]);
  useEffect(() => {
    const intent = preparationIntent.current;
    if (
      !intent ||
      automatic ||
      officialOpen.blocksOrdinaryPreparation ||
      unsent.pendingConversation ||
      !candidateSelected ||
      !connectionAllowed ||
      preparationBlocked
    )
      return setOpening(false);
    if (
      !active ||
      !agentId ||
      !preparationComplete ||
      needsAuthentication ||
      !cwd ||
      !work.ready ||
      !work.enabled(agentId)
    ) {
      setDraftKey(null);
      setOpening(false);
      return;
    }
    if (failedPairRef.current === pair) return setOpening(false);
    if (intent.pair !== pair) intent.id = undefined;
    const draftIntent = (intent.id ??= newDraftIntent());
    let cancelled = false;
    const inquiryAbort = new AbortController();
    pendingInquiryAbort.current = inquiryAbort;
    let openedKey: string | null = null;
    const rejectOpened = () => {
      const unavailable = archiveGuard.isBlocked();
      const current = activeRef.current && preparationIntent.current === intent;
      if (!cancelled && !unavailable && current) return false;
      // Keep an open shared by a newer live effect for the same pair.
      if (
        openedKey &&
        (!mounted.current ||
          currentPair.current !== pair ||
          unavailable ||
          !activeRef.current ||
          !preparationIntent.current)
      ) {
        if (!handedOffKeys.current.has(openedKey))
          void threads.discardDraft(openedKey);
        openedKey = null;
      }
      return true;
    };
    const requestedConfig = { ...newConversationChoice.config };
    const draftConfigOptions = selectedDraftConfiguration(requestedConfig);
    intent.pair = pair;
    setDraftKey(null);
    setOpening(true);
    const allowed = () =>
      activeRef.current &&
      preparationIntent.current === intent &&
      isCurrentCandidate(agentId) &&
      isAutomaticConnectionAllowed(agentId) &&
      !readRequired() &&
      apiSource.current() &&
      !authenticationBlocked();
    const timer = setTimeout(() => {
      if (!allowed()) return setOpening(false);
      setOpening(true);
      feedback.setPreparationError(null);
      // Archiving pauses the open. The current service check still matters
      // until the user leaves or another preparation takes its place.
      const ownsServiceCheck = () =>
        pendingInquiryAbort.current === inquiryAbort &&
        mounted.current &&
        activeRef.current &&
        preparationIntent.current === intent &&
        currentPair.current === pair &&
        apiSource.current();
      const preparing = () => !cancelled && ownsServiceCheck();
      (async () => {
        if (!(await canPrepare(ownsServiceCheck, apiSource.allows)))
          return null;
        if (!(await officialOpen.allowsOrdinary()) || !allowed()) return null;
        archiveGuard.requireAvailable();
        if (!preparing() || selectionReviewRef.current)
          throw new Error(R.selectionReview);
        return threads.open({
          draftIntent,
          inquirySignal: inquiryAbort.signal,
          cancelWaitingDraft: true,
          inquiryCurrent: () => preparing() && !archiveGuard.isBlocked(),
          agentId,
          cwd: requestCwd!,
          ...(draftConfigOptions && { draftConfigOptions }),
          service,
          serviceRevision: service?.revision,
          fresh: handedOffKeys.current.size > 0,
        });
      })()
        .then(async (state) => {
          if (!state) return;
          openedKey = state.key;
          if (rejectOpened()) return;
          if (
            !isCurrentCandidate(agentId) ||
            !isAutomaticConnectionAllowed(agentId)
          )
            return;
          const sameOwner = captureConfigurationOwner(state);
          const restored = await restoreSavedConfiguration(
            state,
            configurationRestoreIntent(state, requestedConfig, service?.model),
            {
              current: () =>
                !rejectOpened() &&
                !cancelled &&
                threads.thread(state.key) === state &&
                sameOwner() &&
                state.agentId === agentId &&
                state.cwd === requestCwd &&
                (service
                  ? state.service?.id === service.id &&
                    state.service.model === service.model
                  : !state.service) &&
                isCurrentCandidate(agentId) &&
                isAutomaticConnectionAllowed(agentId) &&
                !readRequired(),
              validateService: () => requireCurrentService(ownsServiceCheck),
              set: (id, value) => threads.setConfig(state.key, id, value),
              confirm: (selection) =>
                threads.confirmRestoredConfig(state.key, selection),
            },
          );
          if (!restored || rejectOpened()) return;
          preparedComposerOwner.open(state.key, state);
          setDraftKey(state.key);
        })
        .catch((error) => {
          if (preparing() && !(error instanceof DraftArchiveBlockedError)) {
            failedPairRef.current = pair;
            feedback.setPreparationError(configurationPreparationNotice(error));
          }
        })
        .finally(() => {
          if (!cancelled && preparationIntent.current === intent)
            setOpening(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      inquiryAbort.abort();
      clearTimeout(timer);
      if (
        openedKey &&
        isAutomaticConnectionAllowed(agentId) &&
        isCurrentCandidate(agentId) &&
        !handedOffKeys.current.has(openedKey)
      )
        void threads.discardDraft(openedKey);
    };
  }, [
    automatic,
    draftRevision,
    apiSource.route,
    archiveBlocked,
    selectionNeedsReview,
    agentId,
    candidateSelected,
    connectionAllowed,
    preparationComplete,
    needsAuthentication,
    requestCwd,
    service,
    work.ready,
    agentId ? work.enabled(agentId) : false,
    unsent.pendingConversation,
    officialOpen.blocksOrdinaryPreparation,
  ]);
  const modelOption = officialOpen.hasCheck
    ? officialOpen.modelOption
    : draft
      ? modelConfigOption(draft.configOptions)
      : null;
  const applyingModel = useRef<string | null>(null);
  const caps = promptCapabilities(agents.find((a) => a.id === agentId) ?? null);
  const imageOk = caps.image;
  useEffect(() => {
    if (
      !candidateSelected ||
      explicitReadRequired ||
      !draft ||
      draft.agentId !== agentId ||
      draft.cwd !== requestCwd ||
      (service
        ? draft.service?.id !== service.id ||
          draft.service?.model !== service.model
        : Boolean(draft.service)) ||
      draft.configuring ||
      draft.configError ||
      draftError ||
      applyingModel.current === draft.key
    )
      return;
    newConversationChoice.config = mirroredConfigurationChoice(
      draft,
      newConversationChoice.config,
    );
  }, [
    agentId,
    candidateSelected,
    requestCwd,
    service,
    explicitReadRequired,
    draft?.key,
    draft?.configOptions,
    draft?.configCheck,
    draft?.configuring,
    draft?.configError,
    draftError,
  ]);
  const selection = (path: string | null) =>
    JSON.stringify([agentId, service, selectionEpoch.current, path]);
  const pickProject = async (onPick?: (choice: string) => boolean) => {
    if (
      !mounted.current ||
      !activeRef.current ||
      currentPair.current !== pair ||
      picking ||
      unsent.pendingConversation ||
      draft?.submitting ||
      draft?.running
    )
      return false;
    const owner = locationOwner.current;
    const token = owner.begin();
    const generation = composerDrafts.generation("new");
    const interrupted = draftPersistence.captureInteractionInterruption();
    const isCurrent = () =>
      mounted.current &&
      activeRef.current &&
      !interrupted() &&
      composerDrafts.generation("new") === generation &&
      owner.owns(token);
    setPicking(true);
    try {
      const picked = await chooseDirectory(cwd ?? undefined);
      if (!picked && isCurrent()) setPickerFailed(false);
      if (!picked || !isCurrent()) return false;
      if (onPick && !onPick(selection(picked))) return false;
      setDraftError(null);
      failedPairRef.current = null;
      setFolder(picked);
      requestPreparation(
        picked === cwd && (recoverFolder || Boolean(work.error)),
      );
      return true;
    } catch {
      if (isCurrent()) setPickerFailed(true);
      return false;
    } finally {
      if (owner.owns(token)) owner.retire();
      setPicking(false);
    }
  };
  const requireSendSelection = () => {
    if (!mounted.current || !activeRef.current || currentPair.current !== pair)
      throw new Error(STRINGS.repair.sendFailed);
    archiveGuard.requireAvailable();
    if (selectionReviewRef.current) throw new Error(R.selectionReview);
    if (readRequired()) throw new Error(C.readRequired);
    if (
      !agentId ||
      !isAutomaticConnectionAllowed(agentId) ||
      !isCurrentCandidate(agentId) ||
      needsAuthentication ||
      !setupStorage.completed(agentId)
    )
      throw new Error(STRINGS.repair.sendFailed);
  };
  const send = async (blocks: PromptBlock[], submittedDraft: ComposerDraft) => {
    if (officialOpen.blocksOrdinary) return false;
    const interrupted = draftPersistence.captureInteractionInterruption();
    if (interrupted()) throw new Error(STRINGS.repair.sendFailed);
    locationOwner.current.retire();
    requireSendSelection();
    if (service) {
      const unchanged = draft && captureDraftConfiguration(draft);
      if (
        !(await checkFirstSend(composerOwner)) ||
        (composerOwner && !composerOwner())
      )
        return false;
      if (!unchanged?.()) throw new Error(STRINGS.repair.sendFailed);
    }
    if (interrupted()) throw new Error(STRINGS.repair.sendFailed);
    archiveGuard.requireAvailable();
    if (
      !mounted.current ||
      !activeRef.current ||
      currentPair.current !== pair ||
      selectionReviewRef.current
    )
      throw new Error(R.selectionReview);
    if (
      !agentId ||
      !isAutomaticConnectionAllowed(agentId) ||
      !isCurrentCandidate(agentId) ||
      !requestCwd ||
      needsAuthentication ||
      authenticationBlocked() ||
      !setupStorage.completed(agentId)
    )
      throw new Error(STRINGS.repair.sendFailed);
    if (submittedDraft.pendingConversation)
      throw new Error(STRINGS.repair.sendFailed);
    const sentPair = pair;
    const sentIntent = preparationIntent.current;
    const key = draftKey;
    const current = key ? threads.thread(key) : null;
    const sameSource = service
      ? current?.service?.id === service.id &&
        current.service.model === service.model
      : !current?.service;
    if (
      !key ||
      !current ||
      current.identity !== "draft" ||
      current.agentId !== agentId ||
      current.cwd !== requestCwd ||
      !sameSource
    )
      throw new Error(STRINGS.repair.sendFailed);
    const requireTarget = () => {
      if (
        !isCurrentCandidate(agentId) ||
        !isAutomaticConnectionAllowed(agentId) ||
        currentPair.current !== sentPair ||
        authenticationBlocked(key)
      )
        throw new Error(STRINGS.repair.sendFailed);
      if (selectionReviewRef.current) throw new Error(R.selectionReview);
      if (readRequired()) throw new Error(C.readRequired);
    };
    const submitted = await sendPreparedDraft({
      key,
      submittedDraft,
      blocks,
      requireTarget,
      requireAvailable: archiveGuard.requireAvailable,
      checkService: service ? requireCurrentService : undefined,
      interrupted,
      handedOffKeys: handedOffKeys.current,
      abandoned: () => !mounted.current || currentPair.current !== sentPair,
    });
    if (!submitted) return false;
    if (preparationIntent.current === sentIntent)
      preparationIntent.current = null;
    if (mounted.current && currentPair.current === sentPair) {
      setDraftKey(null);
      setDraftRevision((value) => value + 1);
      if (activeRef.current) onStarted(key);
    }
  };
  const pendingLocation = !!cwd && !work.ready && !work.error;
  const agentSendable =
    !officialOpen.blocksOrdinary &&
    !archiveBlocked &&
    candidateSelected &&
    connectionAllowed &&
    preparationComplete &&
    !needsAuthentication &&
    agentId !== null &&
    (work.enabled(agentId) || pendingLocation) &&
    !opening;
  const ready =
    agentSendable &&
    work.ready &&
    cwd !== null &&
    draft !== null &&
    draft.identity === "draft" &&
    !draft.draftRouteChanged &&
    draft.agentId === agentId &&
    draft.cwd === requestCwd &&
    (service
      ? draft.service?.id === service.id &&
        draft.service?.model === service.model
      : !draft.service) &&
    !draft.connectionLost &&
    !draft.sourceError &&
    !draft.openError &&
    !draft.configuring;
  const configurationCheckRequired = Boolean(
    !automatic &&
    !pendingLocation &&
    requestCwd &&
    (!draft || draft.draftRouteChanged) &&
    Object.keys(newConversationChoice.config).length,
  );
  const sendingPaused = Boolean(
    cwd &&
    work.ready &&
    (automatic
      ? work.locationEnabled === false
      : agentId && !work.enabled(agentId)),
  );
  const { editorRoot, editorHome, captureReturnFocus } =
    usePreparedComposerPortal(composerTarget, active);
  const getEditor = () =>
    (editorRoot ?? editorHome.current)?.querySelector<HTMLTextAreaElement>(
      "textarea.c-input",
    ) ?? null;
  const edit = () => getEditor()?.focus({ preventScroll: true });
  const canChoose = active && !sendPending;
  const mode = useAutomaticDraft({
    active,
    automatic,
    pair,
    agents,
    input: unsent,
    cwd: cwd && work.ready ? (work.cwd ?? null) : null,
    edit,
    getEditor,
    canChoose:
      canChoose &&
      !draft?.running &&
      !draft?.submitting &&
      !draft?.configuring &&
      !picking,
    blocked: () => archiveGuard.isBlocked() || !!work.error || sendingPaused,
    changeMode: (next, prepareManual) => {
      preparationIntent.current = prepareManual ? { pair } : null;
      sendAfterFolder.current = null;
      pendingInquiryAbort.current?.abort();
      locationOwner.current.retire();
      selectionEpoch.current++;
      setChoiceDialog(null);
      setDraftKey(null);
      setDraftError(null);
      failedPairRef.current = null;
      setOpening(false);
      setAutomatic(next);
    },
    onStarted,
    onManage: onManageServices,
  });
  const { sendRequest, sendOrPickFolder, preparing, withdraw } =
    usePreparedSend({
      pending: sendAfterFolder,
      pair,
      cwd: requestCwd,
      selection: selection(cwd),
      policyReady: work.ready,
      active,
      automatic,
      ready: automatic
        ? !!cwd && !!work.cwd && work.ready && !sendingPaused && !archiveBlocked
        : ready,
      prepared: draft,
      configurationCheckRequired,
      error:
        firstSendInterrupted ||
        draftError !== null ||
        sendingPaused ||
        Boolean(work.error) ||
        (!automatic && officialOpen.blocksOrdinaryPreparation),
      draft: unsent,
      requireCurrent: automatic ? mode.requireCurrent : requireSendSelection,
      retireLocation: () => locationOwner.current.retire(),
      prepare: requestPreparation,
      send: automatic ? mode.send : send,
      pickProject,
      folderCancelled: setFolderCancelled,
    });
  const presentedDraft = useRef<string | null>(null);
  const workspaceKey =
    (draft?.identity !== "draft" || !draft.draftRouteChanged) &&
    draft?.key === draftKey &&
    (ready ||
      handedOffKeys.current.has(draftKey) ||
      presentedDraft.current === draftKey)
      ? draftKey
      : null;
  const composerOwner = preparedComposerOwner.current(workspaceKey);
  useSavedPreparedConversation(
    draft,
    composerOwner,
    preparedComposerOwner,
    onPreparedSaved,
    (key) => {
      handedOffKeys.current.add(key);
      preparationIntent.current = null;
      setDraftKey(null);
    },
  );
  useEffect(() => {
    presentedDraft.current = workspaceKey;
    onPreparedKey?.(workspaceKey);
    onPreparedComposerOwner?.(composerOwner);
  }, [onPreparedKey, onPreparedComposerOwner, workspaceKey, composerOwner]);
  useEffect(() => () => onPreparedKey?.(null), [onPreparedKey]);
  const modelReadError =
    !archiveBlocked && draftError?.message !== unavailable
      ? newConversationPreparationError(draftError)
      : null;
  const note =
    (pickerFailed ? draftError : null) ??
    (selectionNeedsReview ? R.selectionReview : null) ??
    (needsAuthentication
      ? A[service ? "apiAuthRequired" : "authRequired"]
      : null) ??
    (explicitReadRequired ? C.readPending : null) ??
    apiSource.notice ??
    (!connectionAllowed ? A.disconnectedHint : null) ??
    confirmationFeedback(draftError, draft?.configError) ??
    officialOpen.notice ??
    (draft?.connectionLost ? STRINGS.thread.connectionIdle : null) ??
    (draft?.sourceError ? STRINGS.service.reconnect : null) ??
    (!agentId
      ? null
      : !cwd
        ? agentSendable && folderCancelled
          ? STRINGS.empty.sendNeedsFolder
          : null
        : opening
          ? STRINGS.empty.opening
          : modelReadError);

  const pickAgent = (id: string) => {
    if (
      !activeRef.current ||
      !isCurrentCandidate(id) ||
      !currentReadiness.current(id)
    )
      return;
    locationOwner.current.retire();
    setChoiceDialog(null);
    allowAutomaticConnection(id);
    requestPreparation();
    if (id === agentId) {
      if (!connectionAllowed || draft?.connectionLost || draftError) {
        failedPairRef.current = null;
        setDraftError(null);
        setDraftRevision((value) => value + 1);
      }
      return;
    }
    const selection = setupStorage.confirmedSelection(id);
    if (!setupStorage.completed(id) || !selection) {
      onGoSettings(id);
      return;
    }
    setSelectionNeedsReview(false);
    newConversationChoice.reviewRequired = false;
    setDraftKey(null);
    setService(selection.service);
    setAgentId(id);
    setDraftError(null);
    failedPairRef.current = null;
    newConversationChoice.config = { ...selection.config };
  };
  const prepareFromChoice = (id?: string) => {
    if (!activeRef.current) return;
    const card = currentAgents.current.find((entry) => entry.id === id);
    if (id && (!card || !isAgentPresentable(card))) return;
    const trigger =
      choiceDialog === "model" ? modelChoiceTrigger : agentChoiceTrigger;
    const restoreFocus = captureReturnFocus(trigger.current);
    setChoiceDialog(null);
    const repair =
      choiceDialog === "model" && isConfigurationRestoreNotice(draftError);
    onGoSettings(id, repair ? draftRepair() : undefined, restoreFocus);
  };
  const applyDraftConfig = async (id: string, value: unknown) => {
    const state = draft;
    const request = requestedAgent.current;
    const epoch = selectionEpoch.current;
    const sameOwner = state && captureConfigurationOwner(state);
    const current = () =>
      !!state &&
      mounted.current &&
      activeRef.current &&
      !!agentId &&
      isCurrentCandidate(agentId) &&
      !readRequired() &&
      currentPair.current === pair &&
      selectionEpoch.current === epoch &&
      requestedAgent.current === request &&
      threads.thread(state.key) === state &&
      state.agentId === agentId &&
      state.cwd === requestCwd &&
      sameOwner?.() === true &&
      (service
        ? state.service?.id === service.id &&
          state.service.model === service.model
        : !state.service);
    if (!state || !current()) throw new Error(STRINGS.repair.configFailed);
    const expected = configurationRestoreIntent(
      state,
      { ...newConversationChoice.config, [id]: value },
      service?.model,
    );
    applyingModel.current = state.key;
    try {
      const restored = await restoreSavedConfiguration(state, expected, {
        current,
        validateService: requireCurrentService,
        set: (optionId, optionValue) =>
          threads.setConfig(state.key, optionId, optionValue),
        confirm: (selection) =>
          threads.confirmRestoredConfig(state.key, selection),
      });
      if (!restored || !current()) throw new Error(STRINGS.repair.configFailed);
      newConversationChoice.config = expected;
      setDraftError(null);
    } catch (reason) {
      if (current()) setDraftError(configurationApplyNotice(reason));
      throw reason;
    } finally {
      if (applyingModel.current === state.key) applyingModel.current = null;
    }
  };
  const clearSelectionReview = () => {
    selectionReviewRef.current = false;
    setSelectionNeedsReview(false);
    newConversationChoice.reviewRequired = false;
  };
  const applyModel = async (choice: NewConversationModelChoice) => {
    locationOwner.current.retire();
    if (
      !activeRef.current ||
      currentPair.current !== pair ||
      !agentId ||
      !isCurrentCandidate(agentId)
    )
      throw new Error(STRINGS.repair.configFailed);
    const sameService =
      (!choice.service && !service) ||
      (!!choice.service &&
        !!service &&
        choice.service.id === service.id &&
        choice.service.model === service.model &&
        choice.service.revision === service.revision);
    if (sameService) {
      if (readRequired()) throw new Error(C.readRequired);
      apiSource.retry?.();
      // Explicit source choice releases review; unknown old options stay unapplied.
      if (selectionReviewRef.current) {
        clearSelectionReview();
        requestPreparation();
        setDraftKey(null);
        newConversationChoice.config = {};
        setDraftError(null);
        failedPairRef.current = null;
        return;
      }
      if (service || choice.modelValue === null) return;
      if (officialOpen.hasCheck) {
        if (!officialOpen.pickModel(choice.modelValue))
          throw new Error(STRINGS.repair.configFailed);
        return;
      }
      if (
        !draft ||
        !modelOption ||
        draft.configuring ||
        !modelOption.options.some((item) => item.value === choice.modelValue)
      )
        throw new Error(STRINGS.repair.configFailed);
      const request = requestedAgent.current;
      const epoch = selectionEpoch.current;
      try {
        await applyDraftConfig(modelOption.id, choice.modelValue);
      } catch (reason) {
        if (
          !mounted.current ||
          !activeRef.current ||
          !isCurrentCandidate(agentId) ||
          readRequired() ||
          currentPair.current !== pair ||
          selectionEpoch.current !== epoch ||
          requestedAgent.current !== request
        )
          return;
        throw reason;
      }
      return;
    }
    // Commit the confirmation with the new choice before rendering the new
    // pair. Preparation and sending still verify the latest service revision.
    selectionEpoch.current++;
    clearSelectionReview();
    setDraftKey(null);
    newConversationChoice.config = {};
    setService(choice.service);
    requestPreparation();
    setDraftError(null);
    failedPairRef.current = null;
    setChoiceDialog(null);
  };
  const agentChoiceTrigger = useRef<HTMLButtonElement>(null);
  const modelChoiceTrigger = useRef<HTMLButtonElement>(null);
  const controls = (
    <>
      {mode.controls}
      {!automatic &&
        draftManualControls({
          agentId,
          currentAgent,
          candidateSelected,
          draft,
          service,
          canChoose,
          modelOption,
          selectedModel: officialOpen.selectedModel,
          sourceLabel: apiSource.label,
          opening,
          checking: officialOpen.opening,
          sendingPaused,
          needsPreparation,
          showDiagnostics: !!composerTarget,
          agentChoiceTrigger,
          modelChoiceTrigger,
          openAgent: () => setChoiceDialog("agent"),
          openModel: () => {
            setChoiceDialog("model");
            if (service && failedPairRef.current === pair) return;
            if (!officialOpen.hasCheck) requestPreparation();
          },
          applyDraftConfig,
        })}
    </>
  );
  const editor = (
    <>
      {onRestoreDraft && (
        <PreservedDrafts
          active={active}
          agents={agents}
          onFocusEditor={edit}
          onNewDraft={onNewDraft}
          availableFeedbackOwners={availableFeedbackOwners}
          onRestore={async (key) => {
            preparationIntent.current = null;
            sendAfterFolder.current = null;
            pendingInquiryAbort.current?.abort();
            locationOwner.current.retire();
            selectionEpoch.current++;
            const originalInput = composerDrafts.read("new");
            const originalChoice = JSON.stringify(newConversationChoice);
            if (!(await onRestoreDraft(key)) || !mounted.current) return;
            // Retrying only the previous save does not replace the editor.
            if (
              composerDrafts.read("new") === originalInput &&
              JSON.stringify(newConversationChoice) === originalChoice
            )
              return;
            const restored = newConversationChoice;
            setAutomatic(false);
            setFolder(restored.cwd);
            setAgentId(restored.agentId);
            setService(restored.service);
            const review = needsDraftReview(restored);
            selectionReviewRef.current = review;
            setSelectionNeedsReview(review);
            newConversationChoice.reviewRequired = review;
            setDraftKey(null);
            setDraftError(null);
            failedPairRef.current = null;
            setDraftRevision((value) => value + 1);
          }}
        />
      )}
      {!composerTarget && (
        <h1 className="workspace-start-heading">
          {STRINGS.topbar.newChatTitle}
        </h1>
      )}
      {!hasReadyAgent && !composerTarget && (
        <NewConversationAgentSuggestions
          cards={agents}
          discovery={discovery}
          needsAuth={(id) => authenticationRequired(authentication, id, null)}
          onPrepare={onGoSettings}
        />
      )}
      {archiveGuard.notice}
      {preparing && !picking && (
        <div className="compute-feedback" role="status">
          <span>{STRINGS.compute.preparing}</span>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              if (!withdraw()) return;
              preparationIntent.current = null;
              pendingInquiryAbort.current?.abort();
              setOpening(false);
              setDraftRevision((value) => value + 1);
            }}
          >
            {STRINGS.compute.withdraw}
          </button>
        </div>
      )}
      {mode.feedback}
      <Composer
        consentAgents={automatic ? undefined : agents}
        suppressThreadOpenError={archiveBlocked}
        locationOwnsDirectoryError={recoverFolder}
        thread={draft}
        workPolicy={work}
        workLocation={cwd}
        workContext={
          agentId && requestCwd ? { agentId, cwd: requestCwd } : undefined
        }
        active={active && (!cwd || !picking)}
        draftKey="new"
        errorContextKey={pair}
        imageEnabled={!agentId || imageOk}
        imageInputBlocked={ready ? currentModelImageInputBlock(draft) : null}
        audioEnabled={audioCapability(
          agents.find((a) => a.id === agentId)?.handshake,
        )}
        embedContext={
          automatic
            ? unsent.attachments.every(
                (file) =>
                  file.kind !== "file" ||
                  !!file.deliveryMode ||
                  !!file.documentText,
              )
            : caps.embeddedContext
        }
        onGoSettings={openRepair}
        onSend={sendOrPickFolder}
        sendRequest={sendRequest}
        firstSendInterrupted={firstSendInterrupted}
        onRequireFolder={() => void pickProject()}
        onRecoverPending={async (target) => {
          preparationIntent.current = null;
          locationOwner.current.retire();
          const key = await recoverPendingConversation(target);
          handedOffKeys.current.add(key);
          if (mounted.current && activeRef.current) {
            setDraftKey(null);
            setDraftRevision((value) => value + 1);
            onStarted(key);
          }
        }}
        disabled={
          preparing ||
          (automatic
            ? mode.busy ||
              archiveBlocked ||
              sendingPaused ||
              !!work.error ||
              !!draftError
            : !(
                ready ||
                (agentSendable && (!draft || draft.draftRouteChanged))
              ) ||
              configurationCheckRequired ||
              draftError !== null ||
              needsPreparation ||
              selectionNeedsReview ||
              apiSource.notice !== null)
        }
        editableWhenDisabled
        prepareAction={
          automatic || recoverFolder
            ? undefined
            : (folder || needsAuthentication) && needsPreparation
              ? explicitReadRequired || needsAuthentication
                ? openRepair
                : !candidateSelected
                  ? () => setChoiceDialog("agent")
                  : () => onGoSettings(agentId ?? undefined)
              : configurationCheckRequired && agentSendable && !draftError
                ? () => requestPreparation()
                : undefined
        }
        prepareActionLabel={
          configurationCheckRequired && !needsPreparation
            ? NEW_CONVERSATION_PICKER_STRINGS.checkModelSettings
            : undefined
        }
        placeholder={W.startPlaceholder}
        controls={controls}
        note={
          automatic
            ? (draftError ??
              (folderCancelled
                ? STRINGS.empty.sendNeedsFolder
                : sendingPaused
                  ? STRINGS.repair.workOff
                  : null))
            : note
        }
        noteAction={!automatic && draftError !== null && !pickerFailed}
        autofocus={active}
        fit
      />
      {active &&
        requestCwd &&
        currentAgent &&
        candidateSelected &&
        explicitReadRequired &&
        !needsAuthentication &&
        !service &&
        !archiveBlocked &&
        !selectionNeedsReview &&
        connectionAllowed &&
        work.enabled(currentAgent.id) && (
          <ExistingSettingsRecheck
            key={pair}
            card={currentAgent}
            cwd={requestCwd}
            begin={beginPreparation}
            onChecked={requestPreparation}
            onReview={openRepair}
          />
        )}
      <NewConversationLocationBar
        folder={folder}
        active={active}
        disabled={
          picking ||
          !!unsent.pendingConversation ||
          !!draft?.submitting ||
          !!draft?.running
        }
        preparationDisabled={preparationBlocked || !!draft?.configuring}
        folderRecovery={
          folder && recoverFolder
            ? {
                folder,
                message: W.folderUnavailable,
                rechecking: folderCheck.rechecking,
                onRecheck: () => {
                  if (!locationAllowed()) return;
                  preparationIntent.current = null;
                  sendAfterFolder.current = null;
                  pendingInquiryAbort.current?.abort();
                  locationOwner.current.retire();
                  setOpening(false);
                  if (draftError?.message === unavailable) setDraftError(null);
                  folderCheck.recheck();
                },
              }
            : undefined
        }
        onPick={() => {
          if (!locationAllowed()) return;
          sendAfterFolder.current = null;
          void pickProject();
        }}
        onClear={() => {
          locationOwner.current.retire();
          setFolder(null);
        }}
        beginWorkLocation={beginWorkLocation}
        beginPreparation={beginPreparation}
        openAction={
          <>
            {officialOpen.readOnlyWorkAction}
            {officialOpen.workAction}
            {officialOpen.action}
          </>
        }
      />
      {((draftError &&
        (!recoverFolder || draftError.message !== unavailable)) ||
        draft?.connectionLost ||
        draft?.sourceError ||
        !connectionAllowed) && (
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            if (pickerFailed) return void pickProject();
            if (agentId) allowAutomaticConnection(agentId);
            preparationIntent.current = { pair };
            failedPairRef.current = null;
            setDraftError(null);
            setDraftRevision((value) => value + 1);
          }}
        >
          {STRINGS.service.retry}
        </button>
      )}
      {!composerTarget && !unsent.text && !unsent.attachments.length && (
        <NewConversationExamples focusComposer={edit} />
      )}
      {canChoose && choiceDialog === "agent" && (
        <NewConversationAgentDialog
          returnFocusRef={agentChoiceTrigger}
          cards={agents}
          picked={agentId}
          prepared={preparedForConversation}
          needsAuth={(id) => authenticationRequired(authentication, id, null)}
          onPick={pickAgent}
          onPrepare={prepareFromChoice}
          onClose={() => setChoiceDialog(null)}
        />
      )}
      {canChoose &&
        candidateSelected &&
        choiceDialog === "model" &&
        currentAgent && (
          <NewConversationModelDialog
            returnFocusRef={modelChoiceTrigger}
            key={pair}
            agent={currentAgent}
            value={{
              service,
              modelValue:
                !service && typeof modelOption?.currentValue === "string"
                  ? modelOption.currentValue
                  : null,
            }}
            existingOption={service ? null : modelOption}
            readingModels={
              opening || officialOpen.readingModels || !!draft?.configuring
            }
            readError={officialOpen.modelReadError ?? modelReadError}
            existingModelsUnavailable={officialOpen.modelsUnavailable}
            existingSourceHint={officialOpen.modelCandidateHint}
            onRetryExistingModels={officialOpen.retryModels}
            onApply={applyModel}
            onPrepare={() => prepareFromChoice(agentId ?? undefined)}
            onManageServices={
              onManageServices
                ? () => {
                    setChoiceDialog(null);
                    onManageServices();
                  }
                : undefined
            }
            onClose={() => setChoiceDialog(null)}
          />
        )}
    </>
  );
  return (
    <main className="main workspace-start">
      {header}
      <div className="empty-wrap" ref={editorHome}>
        {!editorRoot && <div className="empty-col">{editor}</div>}
      </div>
      {editorRoot && createPortal(editor, editorRoot)}
    </main>
  );
}
