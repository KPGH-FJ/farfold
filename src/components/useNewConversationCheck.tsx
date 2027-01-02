import { useEffect, useRef, useState } from "react";
import type { AgentCardModel } from "../runtime/agents";
import { preparationProgram } from "../runtime/agent_preparation";
import { subscribeAuthenticationChanges } from "../runtime/authentication";
import { composerDrafts, type ConversationChoice } from "../runtime/drafts";
import {
  officialReadOnlyTarget,
  savedOfficialReadOnlyTarget,
  type OfficialReadOnlyTarget,
} from "../runtime/official_readonly_check";
import {
  readConversationAccess,
  ZERO_SEND_STRINGS as S,
} from "../runtime/conversation_access";
import type {
  OfficialReadOnlyCheck,
  PreparationInfo,
} from "../runtime/preparation";
import type { ConfigOptionView, ThreadState } from "../runtime/session_types";
import { threads } from "../runtime/sessions";
import { newDraftIntent } from "../runtime/task_intent";
import { setupStorage } from "../runtime/setup_storage";
import { agentOpenError, workDirectoryError } from "../runtime/ui_error";
import { useConnectionPreparation } from "./useConnectionPreparation";

function hasPreparationInfo(
  info: PreparationInfo | undefined,
): info is PreparationInfo {
  if (!Array.isArray(info?.dependencies) || !Array.isArray(info.links))
    return false;
  const check = info.officialConversationCheck;
  return (
    check === undefined ||
    (typeof check?.id === "string" &&
      typeof check.modelOptionId === "string" &&
      typeof check.reasoningOptionId === "string" &&
      (check.readOnlyWork === true ||
        check.workspaceWrite === true ||
        check.zeroSend === true))
  );
}

const openPurpose = {
  check: "codex-official-check",
  readOnly: "codex-official-readonly-work",
  work: "codex-official-work",
} as const;
type Opening = keyof typeof openPurpose;

function supports(check: OfficialReadOnlyCheck, kind: Opening) {
  switch (kind) {
    case "check":
      return check.zeroSend === true;
    case "readOnly":
      return check.readOnlyWork === true;
    case "work":
      return check.workspaceWrite === true;
  }
}

function offers(option: ConfigOptionView | undefined, value: string) {
  return (
    option?.type === "select" &&
    Array.isArray(option.options) &&
    option.options.some((item) => item.value === value)
  );
}

function matchesOpening(
  kind: Opening,
  thread: ThreadState,
  check: OfficialReadOnlyCheck,
  target: OfficialReadOnlyTarget,
) {
  if (
    !supports(check, kind) ||
    thread.identity !== "established" ||
    thread.resumed ||
    thread.agentId !== target.agentId ||
    thread.cwd !== target.cwd ||
    thread.service != null ||
    thread.openError ||
    thread.sourceError ||
    thread.connectionLost ||
    thread.reconnecting
  )
    return false;
  const writable = thread.workspaceWriteVerified === true;
  const readOnly = thread.readOnlyWorkVerified === true;
  if (kind === "check") {
    const receipt = readConversationAccess(thread.conversationAccess)?.receipt;
    return (
      !writable &&
      !readOnly &&
      receipt?.model === target.model &&
      receipt.effort === target.reasoningEffort
    );
  }
  if (
    !thread.connectionId ||
    thread.conversationAccess != null ||
    readOnly !== (kind === "readOnly") ||
    writable !== (kind === "work") ||
    !Array.isArray(thread.configOptions) ||
    thread.configCheck?.status !== "ready" ||
    thread.configuring ||
    thread.configError ||
    thread.modelDrift
  )
    return false;
  const verified = officialReadOnlyTarget(
    thread.agentId,
    thread.cwd,
    check,
    thread.configOptions,
  );
  return (
    verified?.model === target.model &&
    verified.reasoningEffort === target.reasoningEffort
  );
}

/** A deliberate open from the ordinary new-conversation page, independent of sending. */
export function useNewConversationCheck({
  draftChoice,
  agent,
  cwd,
  eligible,
  allowed,
  readModels = false,
  onOpenIntent,
}: {
  draftChoice: ConversationChoice;
  agent?: AgentCardModel;
  cwd: string | null;
  eligible: boolean;
  allowed: boolean;
  readModels?: boolean;
  onOpenIntent: () => ((key: string, current: () => boolean) => boolean) | null;
}) {
  const program = agent && preparationProgram(agent);
  const agentId = agent?.id ?? "";
  // Selecting a folder does not open a conversation. Check its route before opening.
  const enabled = eligible && !!agent && !!cwd;
  const { info, error, loading, resolveInfo, retry } = useConnectionPreparation(
    agentId,
    program,
    false,
    enabled,
  );
  const ready = hasPreparationInfo(info);
  const check = ready ? info.officialConversationCheck : undefined;
  const readFailed = enabled && !loading && (Boolean(error) || !ready);
  const blocksOrdinaryPreparation = readFailed || Boolean(check);
  const selection = check && setupStorage.confirmedSelection(agentId);
  const savedConfig = selection && !selection.service ? selection.config : {};
  // Only an unconfigured draft can start from the setup defaults. Never fill
  // one half of an existing model/effort pair from another selection.
  const generation = composerDrafts.generation("new");
  const { config: draftConfig, cwd: folder } = draftChoice;
  const hasChoice = Object.keys(draftConfig).length > 0;
  const config = hasChoice ? draftConfig : savedConfig;
  const ownsChoice = () =>
    composerDrafts.generation("new") === generation &&
    draftChoice.agentId === agentId &&
    draftChoice.cwd === folder &&
    !draftChoice.service &&
    !draftChoice.reviewRequired &&
    draftChoice.config === draftConfig;
  const [, refreshChoice] = useState(0);
  const running = useRef<{ scope: object; controller: AbortController } | null>(
    null,
  );
  const latestAuthentication = useRef(0);
  const [authenticationRevision, setAuthenticationRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    return subscribeAuthenticationChanges((changedAgent) => {
      if (agentId !== changedAgent) return;
      // Pending receipts and button callbacks can settle before React renders.
      latestAuthentication.current++;
      running.current?.controller.abort();
      setAuthenticationRevision(latestAuthentication.current);
    });
  }, [agentId, enabled]);
  const catalogKey = JSON.stringify([
    generation,
    agentId,
    program,
    cwd,
    enabled,
    check,
    savedConfig,
    authenticationRevision,
  ]);
  const catalogOwner = useRef({ key: catalogKey });
  if (catalogOwner.current.key !== catalogKey)
    catalogOwner.current = { key: catalogKey };
  const catalogScope = catalogOwner.current;
  const modelReadAllowed = useRef(allowed);
  modelReadAllowed.current = allowed;
  const [catalogResult, setCatalogResult] = useState<{
    scope: typeof catalogScope;
    options: ConfigOptionView[] | null;
  }>();
  const catalog =
    catalogResult?.scope === catalogScope ? catalogResult : undefined;
  const discoverModels = Boolean(
    readModels && check && cwd && allowed && !catalog,
  );
  useEffect(() => {
    if (!discoverModels || !cwd) return;
    const abort = new AbortController();
    const current = () =>
      !abort.signal.aborted &&
      latestAuthentication.current === authenticationRevision &&
      modelReadAllowed.current &&
      ownsChoice() &&
      catalogOwner.current === catalogScope;
    // The setup connection advertises model choices. The official open still
    // verifies the selected model and effort on the same account before handoff.
    void (async () => {
      try {
        const draft = await threads.open({
          agentId,
          cwd,
          inquirySignal: abort.signal,
          inquiryCurrent: current,
          inquiryPermissions: "cancel",
          inquiryElicitation: "cancel",
          fresh: true,
          draftScope: `preparation:model-picker:${crypto.randomUUID()}`,
        });
        try {
          if (!current()) return;
          if (
            draft.identity !== "draft" ||
            draft.agentId !== agentId ||
            draft.cwd !== cwd ||
            draft.service ||
            draft.openError ||
            draft.connectionLost ||
            draft.sourceError ||
            draft.configError ||
            draft.modelDrift ||
            draft.configuring
          )
            throw new Error(S.modelReadFailed);
          setCatalogResult({
            scope: catalogScope,
            options: draft.configOptions,
          });
        } finally {
          await threads.discardDraft(draft.key);
        }
      } catch {
        if (current()) setCatalogResult({ scope: catalogScope, options: null });
      }
    })();
    return () => abort.abort();
  }, [agentId, catalogScope, cwd, discoverModels, draftConfig]);
  const declaredModels = catalog?.options?.filter(
    (option) => option.id === check?.modelOptionId,
  );
  const model = declaredModels?.length === 1 ? declaredModels[0] : undefined;
  const modelOption =
    model?.type === "select" &&
    Array.isArray(model.options) &&
    model.options.length
      ? { ...model, currentValue: config[model.id] }
      : null;
  const efforts = catalog?.options?.filter(
    (option) => option.id === check?.reasoningOptionId,
  );
  const available = (candidate: OfficialReadOnlyTarget) =>
    !catalog ||
    (offers(model, candidate.model) &&
      (!efforts?.length ||
        (efforts.length === 1 &&
          offers(efforts[0], candidate.reasoningEffort))));
  const requested =
    cwd && check && ownsChoice()
      ? savedOfficialReadOnlyTarget(agentId, cwd, check, config)
      : null;
  const target =
    requested && !discoverModels && available(requested) ? requested : null;
  const scopeKey = JSON.stringify([
    generation,
    agentId,
    program,
    cwd,
    enabled,
    allowed,
    check,
    target,
    authenticationRevision,
  ]);
  const live = useRef({ key: scopeKey });
  if (live.current.key !== scopeKey) live.current = { key: scopeKey };
  const scope = live.current;
  const captureIntent = useRef(onOpenIntent);
  captureIntent.current = onOpenIntent;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      const pending = running.current;
      if (pending?.scope === scope) pending.controller.abort();
    },
    [scope],
  );
  const request = useRef(0);
  const [opening, setOpening] = useState<Opening | null>(null);
  const [failure, setFailure] = useState<{
    scope: typeof scope;
    message: string;
  }>();
  const current = () =>
    mounted.current &&
    live.current === scope &&
    (!check || ownsChoice()) &&
    latestAuthentication.current === authenticationRevision;

  const open = async (kind: Opening) => {
    if (
      !target ||
      !check ||
      !enabled ||
      !allowed ||
      running.current ||
      !current() ||
      !supports(check, kind)
    )
      return;
    const controller = new AbortController();
    running.current = { scope, controller };
    const message =
      kind === "work"
        ? S.openWorkFailed
        : kind === "readOnly"
          ? S.openReadOnlyWorkFailed
          : S.openFailed;
    try {
      const finish = captureIntent.current();
      if (!finish || !current()) return;
      const attempt = ++request.current;
      setOpening(kind);
      setFailure(undefined);
      const opened = await threads.open({
        agentId: target.agentId,
        cwd: target.cwd,
        configOptions: {
          [check.modelOptionId]: target.model,
          [check.reasoningOptionId]: target.reasoningEffort,
        },
        // Two retained drafts can choose the same official route. Only
        // withdraw this attempt while it is still waiting for admission.
        fresh: true,
        draftIntent: newDraftIntent(),
        inquirySignal: controller.signal,
        inquiryCurrent: current,
        ...(kind !== "check" && { cancelWaitingDraft: true }),
        openPurpose: openPurpose[kind],
      });
      if (!current()) return;
      const { key, connectionId } = opened;
      // Browser cleanup may defer the actual editor move. Recheck the same
      // account, connection, access and model at that boundary as well.
      const verified = () =>
        current() &&
        request.current === attempt &&
        threads.thread(key) === opened &&
        opened.key === key &&
        opened.connectionId === connectionId &&
        matchesOpening(kind, opened, check, target);
      if (!verified() || !finish(key, verified)) setFailure({ scope, message });
    } catch (reason) {
      if (current())
        setFailure({
          scope,
          message:
            workDirectoryError(reason) ?? agentOpenError(reason) ?? message,
        });
    } finally {
      running.current = null;
      if (mounted.current) setOpening(null);
    }
  };

  const readOnlyAvailable = enabled && check && supports(check, "readOnly");
  const writeAvailable = enabled && check && supports(check, "work");
  const checkAvailable = enabled && check && supports(check, "check");
  const limits = [
    readOnlyAvailable && S.readOnlyWorkLimits,
    writeAvailable && S.writableScope,
    checkAvailable && S.checkScope,
  ]
    .filter(Boolean)
    .join(" ");
  return {
    hasCheck: Boolean(check),
    modelCandidateHint: check ? S.modelCandidateHint : undefined,
    opening: opening !== null,
    modelOption,
    selectedModel: target?.model,
    readingModels: readModels && (loading || discoverModels),
    modelReadError:
      catalog?.options === null ? { message: S.modelReadFailed } : null,
    modelsUnavailable: readFailed
      ? S.routeCheckFailed
      : catalog?.options && !modelOption
        ? S.modelOptionsNotReported
        : undefined,
    retryModels:
      catalog?.options === null
        ? () => {
            if (current()) setCatalogResult(undefined);
          }
        : undefined,
    pickModel: (value: string) => {
      if (
        !current() ||
        !allowed ||
        running.current ||
        !check ||
        !cwd ||
        !offers(modelOption ?? undefined, value)
      )
        return false;
      const effort =
        hasChoice || Object.hasOwn(config, check.reasoningOptionId)
          ? config[check.reasoningOptionId]
          : efforts?.[0]?.currentValue;
      const next = {
        ...draftConfig,
        [check.modelOptionId]: value,
        [check.reasoningOptionId]: effort,
      };
      const selected = savedOfficialReadOnlyTarget(agentId, cwd, check, next);
      if (!selected || !available(selected)) return false;
      // A button still on screen may be invoked before React commits this selection.
      live.current = { key: scopeKey };
      draftChoice.config = next;
      refreshChoice((revision) => revision + 1);
      return true;
    },
    blocksOrdinaryPreparation,
    blocksOrdinary: loading || blocksOrdinaryPreparation,
    allowsOrdinary: async () => {
      if (!current()) return false;
      if (!enabled) return current();
      const result = await resolveInfo();
      return (
        current() &&
        result.kind === "loaded" &&
        hasPreparationInfo(result.info) &&
        result.info.officialConversationCheck === undefined
      );
    },
    readOnlyWorkAction: readOnlyAvailable ? (
      <button
        key="official-readonly-work"
        type="button"
        className="btn btn-secondary"
        aria-description={S.readOnlyWorkLimits}
        disabled={!allowed || !target || opening !== null}
        onClick={() => void open("readOnly")}
      >
        {opening === "readOnly" ? S.openingReadOnlyWork : S.openReadOnlyWork}
      </button>
    ) : null,
    workAction: writeAvailable ? (
      <button
        key="official-work"
        type="button"
        className="btn btn-primary"
        disabled={!allowed || !target || opening !== null}
        onClick={() => void open("work")}
      >
        {opening === "work" ? S.openingWork : S.openWork}
      </button>
    ) : null,
    action: readFailed ? (
      <button
        key="check-route"
        type="button"
        className="btn btn-secondary"
        onClick={() => {
          if (current()) retry();
        }}
      >
        {S.retryRouteCheck}
      </button>
    ) : checkAvailable ? (
      <button
        key="official-check"
        type="button"
        className="btn btn-secondary"
        disabled={!allowed || !target || opening !== null}
        onClick={() => void open("check")}
      >
        {opening === "check" ? S.opening : S.open}
      </button>
    ) : null,
    notice: loading
      ? S.checkingRoute
      : readFailed
        ? S.routeCheckFailed
        : check && cwd && !target
          ? `${limits} ${S.notReady}`
          : failure?.scope === scope
            ? `${failure.message} ${limits}`
            : check && cwd
              ? hasChoice
                ? `${limits} ${S.modelSelectionPending}`
                : limits
              : null,
  };
}
