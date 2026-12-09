import { useEffect, useRef, useState } from "react";
import {
  getAgentPreparation,
  type PreparationInfo,
} from "../runtime/preparation";
import { PREPARATION_ACTION_STRINGS } from "../runtime/preparation_action_strings";
import { uiError } from "../runtime/ui_error";

type PreparationResult =
  { kind: "loaded"; info: PreparationInfo } | { kind: "failed"; error: string };
type PreparationScope = { target: string; enabled: boolean; refresh: boolean };

export function useConnectionPreparation(
  agentId: string,
  program: string | undefined,
  declarationsReady: boolean,
  enabled = true,
) {
  const [, renderRetry] = useState(0);
  const [result, setResult] = useState<{
    scope: PreparationScope;
    value: PreparationResult;
  }>();
  const pending = useRef<
    { scope: PreparationScope; value: Promise<PreparationResult> } | undefined
  >(undefined);
  const target = JSON.stringify([agentId, program, declarationsReady]);
  const live = useRef<PreparationScope | undefined>(undefined);
  if (live.current?.target !== target || live.current.enabled !== enabled)
    live.current = { target, enabled, refresh: false };
  const scope = live.current;
  useEffect(() => {
    if (!scope.enabled) return;
    const owner = {
      scope,
      value: getAgentPreparation(agentId, scope.refresh).then<
        PreparationResult,
        PreparationResult
      >(
        (info) => ({ kind: "loaded", info }),
        (reason: unknown) => ({
          kind: "failed",
          error: uiError(reason, PREPARATION_ACTION_STRINGS.loadFailed),
        }),
      ),
    };
    pending.current = owner;
    void owner.value.then((value) => {
      if (live.current === scope && pending.current === owner)
        setResult({ scope, value });
    });
    return () => {
      if (pending.current === owner) pending.current = undefined;
    };
  }, [agentId, scope]);

  const ready = result?.scope === scope ? result.value : undefined;
  return {
    info: ready?.kind === "loaded" ? ready.info : undefined,
    error: ready?.kind === "failed" ? ready.error : undefined,
    loading: enabled && !ready,
    async resolveInfo(): Promise<
      PreparationResult | { kind: "disabled" | "obsolete" }
    > {
      if (live.current !== scope) return { kind: "obsolete" };
      if (!scope.enabled) return { kind: "disabled" };
      const owner = pending.current;
      if (owner?.scope !== scope) return { kind: "obsolete" };
      const value = await owner.value;
      return live.current === scope && pending.current === owner
        ? value
        : { kind: "obsolete" };
    },
    retry: () => {
      if (live.current !== scope || !scope.enabled) return;
      live.current = { ...scope, refresh: true };
      renderRetry((current) => current + 1);
    },
  };
}
