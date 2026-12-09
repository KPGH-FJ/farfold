import { useEffect, useRef, useState } from "react";
import type { AgentCardModel } from "../runtime/agents";
import { preparationProgram } from "../runtime/agent_preparation";
import { subscribeAuthenticationChanges } from "../runtime/authentication";
import { savedOfficialReadOnlyTarget } from "../runtime/official_readonly_check";
import { ZERO_SEND_STRINGS as S } from "../runtime/conversation_access";
import type { PreparationInfo } from "../runtime/preparation";
import type { ConfigOptionView } from "../runtime/session_types";
import { threads } from "../runtime/sessions";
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
      typeof check.reasoningOptionId === "string")
  );
}

/** A deliberate open from the ordinary new-conversation page, independent of sending. */
export function useNewConversationCheck({
  agent,
  cwd,
  eligible,
  allowed,
  readModels = false,
  onOpenIntent,
}: {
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
  const latestAuthentication = useRef(0);
  const [authenticationRevision, setAuthenticationRevision] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    return subscribeAuthenticationChanges((changedAgent) => {
      if (agentId !== changedAgent) return;
      // Pending receipts and button callbacks can settle before React renders.
      latestAuthentication.current++;
      setAuthenticationRevision(latestAuthentication.current);
    });
  }, [agentId, enabled]);
  const catalogKey = JSON.stringify([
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
  const [pickedModel, setPickedModel] = useState<{
    scope: typeof catalogScope;
    config: Record<string, unknown>;
  }>();
  const catalog =
    catalogResult?.scope === catalogScope ? catalogResult : undefined;
  const config =
    pickedModel?.scope === catalogScope ? pickedModel.config : savedConfig;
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
  }, [agentId, catalogScope, cwd, discoverModels]);
  const declaredModels = catalog?.options?.filter(
    (option) => option.id === check?.modelOptionId,
  );
  const model = declaredModels?.length === 1 ? declaredModels[0] : undefined;
  const modelOption =
    model?.type === "select" && model.options.length
      ? { ...model, currentValue: config[model.id] }
      : null;
  const target =
    cwd && check
      ? savedOfficialReadOnlyTarget(agentId, cwd, check, config)
      : null;
  const scopeKey = JSON.stringify([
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
  const running = useRef(false);
  const [opening, setOpening] = useState<"check" | "work" | null>(null);
  const [failure, setFailure] = useState<{
    scope: typeof scope;
    message: string;
  }>();
  const current = () =>
    mounted.current &&
    live.current === scope &&
    latestAuthentication.current === authenticationRevision;

  const open = async (kind: "check" | "work") => {
    if (!target || !check || !allowed || running.current || !current()) return;
    const finish = captureIntent.current();
    if (!finish) return;
    running.current = true;
    setOpening(kind);
    setFailure(undefined);
    const message = kind === "work" ? S.openWorkFailed : S.openFailed;
    try {
      const opened = await threads.open({
        agentId: target.agentId,
        cwd: target.cwd,
        configOptions: {
          [check.modelOptionId]: target.model,
          [check.reasoningOptionId]: target.reasoningEffort,
        },
        fresh: true,
        openPurpose:
          kind === "work" ? "codex-official-work" : "codex-official-check",
      });
      const receipt = opened.conversationAccess?.receipt;
      const verified =
        kind === "work"
          ? opened.workspaceWriteVerified === true &&
            !opened.conversationAccess &&
            !opened.service &&
            opened.configCheck?.status === "ready" &&
            opened.configOptions.some(
              (option) =>
                option.id === check.modelOptionId &&
                option.currentValue === target.model,
            ) &&
            opened.configOptions.some(
              (option) =>
                option.id === check.reasoningOptionId &&
                option.currentValue === target.reasoningEffort,
            )
          : receipt?.accountVerified &&
            receipt.model === target.model &&
            receipt.effort === target.reasoningEffort;
      if (!verified) throw new Error(message);
      if (current() && !finish(opened.key, current))
        setFailure({ scope, message });
    } catch (reason) {
      if (current())
        setFailure({
          scope,
          message:
            workDirectoryError(reason) ?? agentOpenError(reason) ?? message,
        });
    } finally {
      running.current = false;
      if (mounted.current) setOpening(null);
    }
  };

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
        !modelOption?.options.some((item) => item.value === value)
      )
        return false;
      const effort =
        config[check.reasoningOptionId] ??
        catalog?.options?.find(
          (option) => option.id === check.reasoningOptionId,
        )?.currentValue;
      const next = {
        [check.modelOptionId]: value,
        [check.reasoningOptionId]: effort,
      };
      if (!savedOfficialReadOnlyTarget(agentId, cwd, check, next)) return false;
      setPickedModel({ scope: catalogScope, config: next });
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
    workAction:
      check && cwd ? (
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
    ) : check && cwd ? (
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
          ? `${S.openLimits} ${S.notReady}`
          : failure?.scope === scope
            ? `${failure.message} ${S.openLimits}`
            : check && cwd
              ? pickedModel?.scope === catalogScope
                ? `${S.openLimits} ${S.modelSelectionPending}`
                : S.openLimits
              : null,
  };
}
