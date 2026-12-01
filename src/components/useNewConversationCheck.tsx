import { useEffect, useRef, useState } from "react";
import type { AgentCardModel } from "../runtime/agents";
import { preparationProgram } from "../runtime/agent_preparation";
import { savedOfficialReadOnlyTarget } from "../runtime/official_readonly_check";
import { ZERO_SEND_STRINGS as S } from "../runtime/conversation_access";
import type { PreparationInfo } from "../runtime/preparation";
import { threads } from "../runtime/sessions";
import { setupStorage } from "../runtime/setup_storage";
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
  onOpenIntent,
}: {
  agent?: AgentCardModel;
  cwd: string | null;
  eligible: boolean;
  allowed: boolean;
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
  const target =
    cwd && selection && !selection.service
      ? savedOfficialReadOnlyTarget(agentId, cwd, check, selection.config)
      : null;
  const scopeKey = JSON.stringify([
    agentId,
    program,
    cwd,
    enabled,
    allowed,
    check,
    target,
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
  const [opening, setOpening] = useState(false);
  const [failedScope, setFailedScope] = useState<typeof scope>();
  const current = () => mounted.current && live.current === scope;

  const open = async () => {
    if (!target || !check || !allowed || running.current || !current()) return;
    const finish = captureIntent.current();
    if (!finish) return;
    running.current = true;
    setOpening(true);
    setFailedScope(undefined);
    try {
      const opened = await threads.open({
        agentId: target.agentId,
        cwd: target.cwd,
        configOptions: {
          [check.modelOptionId]: target.model,
          [check.reasoningOptionId]: target.reasoningEffort,
        },
        fresh: true,
        openPurpose: "codex-official-check",
      });
      const receipt = opened.conversationAccess?.receipt;
      if (
        receipt?.model !== target.model ||
        receipt?.effort !== target.reasoningEffort
      )
        throw new Error(S.openFailed);
      if (current() && !finish(opened.key, current)) setFailedScope(scope);
    } catch {
      if (current()) setFailedScope(scope);
    } finally {
      running.current = false;
      if (mounted.current) setOpening(false);
    }
  };

  return {
    blocksOrdinaryPreparation,
    blocksOrdinary: loading || blocksOrdinaryPreparation,
    allowsOrdinary: async () => {
      if (!current()) return false;
      const result = await resolveInfo();
      return (
        current() &&
        (result.kind === "disabled" ||
          (result.kind === "loaded" &&
            hasPreparationInfo(result.info) &&
            result.info.officialConversationCheck === undefined))
      );
    },
    action: readFailed ? (
      <button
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
        type="button"
        className="btn btn-secondary"
        disabled={!allowed || !target || opening}
        onClick={() => void open()}
      >
        {opening ? S.opening : S.open}
      </button>
    ) : null,
    notice: loading
      ? S.checkingRoute
      : readFailed
        ? S.routeCheckFailed
        : check && cwd && !target
          ? S.notReady
          : failedScope === scope
            ? S.openFailed
            : null,
  };
}
