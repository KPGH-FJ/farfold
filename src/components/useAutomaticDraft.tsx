import { useEffect, useRef, useState } from "react";
import { SparkleIcon } from "@phosphor-icons/react";
import type { AgentCardModel } from "../runtime/agents";
import {
  getComputeResources,
  subscribeComputeChanges,
} from "../runtime/compute";
import {
  composerDrafts,
  draftPersistence,
  type ComposerDraft,
} from "../runtime/drafts";
import type { PromptBlock } from "../runtime/sessions";
import { PROMPT_ADMISSION } from "../runtime/prompt_admission_strings";
import { STRINGS } from "../runtime/strings";
import { ComputeHold, sendAutomaticConversation } from "../runtime/task_intent";
import { useComputeConsent } from "./useComputeConsent";
import { AutomaticScopeDialog } from "./AutomaticScopeDialog";

const S = STRINGS.compute;
type Phase =
  "preparing" | "waiting" | "confirming" | "withdrawing" | "unconfirmed";
type Attempt = {
  controller: AbortController;
  draft: ComposerDraft;
  phase: Phase;
  disabled?: boolean;
};

/** Only explicit changes in this editor select automatic mode. Settings may
 * withdraw that permission but must not opt an existing manual draft in. */
export function useAutomaticDraft({
  active,
  automatic,
  canChoose,
  pair,
  cwd,
  input,
  agents,
  blocked,
  changeMode,
  onStarted,
  onManage,
  edit,
  getEditor,
}: {
  active: boolean;
  automatic: boolean;
  canChoose: boolean;
  pair: string;
  cwd: string | null;
  input: ComposerDraft;
  agents: AgentCardModel[];
  blocked: () => boolean;
  changeMode: (automatic: boolean, prepareManual?: boolean) => void;
  onStarted: (key: string) => void;
  onManage?: () => void;
  edit: () => void;
  getEditor: () => HTMLTextAreaElement | null;
}) {
  const consent = useComputeConsent(agents, {
    get current() {
      return getEditor();
    },
  });
  const resumeEditing = useRef<string | null>(null);
  const manage =
    onManage &&
    (() => {
      resumeEditing.current = pair;
      setReview(false);
      onManage();
    });
  useEffect(() => {
    if (active && resumeEditing.current) {
      if (resumeEditing.current === pair) edit();
      resumeEditing.current = null;
    }
  }, [active, pair]);
  const [review, setReview] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [phase, setPhase] = useState<Phase | null>(null);
  const [hold, setHold] = useState<ComputeHold["action"] | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const attempt = useRef<Attempt | null>(null);
  const mounted = useRef(false);
  const latest = useRef({
    active,
    automatic,
    pair,
    cwd,
    blocked,
    changeMode,
    canChoose,
  });
  latest.current = {
    active,
    automatic,
    pair,
    cwd,
    blocked,
    changeMode,
    canChoose,
  };
  const abort = () => {
    const pending = attempt.current;
    if (
      !pending ||
      pending.phase === "confirming" ||
      pending.controller.signal.aborted
    )
      return;
    consent.cancel();
    pending.phase = "withdrawing";
    if (mounted.current) setPhase("withdrawing");
    pending.controller.abort();
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      abort();
    };
  }, []);
  useEffect(() => {
    if (!automatic) return;
    let ticket = 0;
    const check = () => {
      const reading = ++ticket;
      void getComputeResources()
        .then((value) => {
          if (
            ticket !== reading ||
            value.automatic ||
            !latest.current.automatic
          )
            return;
          if (attempt.current?.phase === "confirming") {
            // A policy change cannot withdraw an already offered request.
            // Follow its receipt before returning the editor to manual mode.
            attempt.current.disabled = true;
            return;
          }
          abort();
          latest.current.changeMode(false);
          setDisabled(true);
        })
        .catch(() => {
          // An unreadable policy cannot grant permission. Submission always
          // requires a fresh check by the execution layer.
          if (ticket === reading && latest.current.automatic) setHold("access");
        });
    };
    const unsubscribe = subscribeComputeChanges(check);
    check();
    return () => {
      ticket++;
      unsubscribe();
    };
  }, [automatic]);
  useEffect(() => {
    if (!active || !canChoose) setReview(false);
    if (!active || !automatic || !cwd || blocked()) abort();
  }, [active, automatic, canChoose, cwd, blocked()]);
  useEffect(() => {
    setHold(null);
    const pending = attempt.current;
    if (
      pending &&
      (input.text !== pending.draft.text ||
        input.attachments !== pending.draft.attachments)
    )
      abort();
  }, [input.text, input.attachments, pair]);
  useEffect(() => () => abort(), [pair]);

  const owns = () =>
    mounted.current &&
    latest.current.active &&
    latest.current.automatic &&
    latest.current.pair === pair;
  const requireCurrent = () => {
    if (!owns() || latest.current.blocked())
      throw new Error(STRINGS.repair.sendFailed);
  };
  const send = async (
    blocks: PromptBlock[],
    draft: ComposerDraft,
  ): Promise<void | false> => {
    requireCurrent();
    if (
      !cwd ||
      attempt.current ||
      composerDrafts.read("new") !== draft ||
      draft.pendingConversation
    )
      return false;
    const owner: Attempt = {
      controller: new AbortController(),
      draft,
      phase: "preparing",
    };
    const signal = owner.controller.signal;
    const interrupted = draftPersistence.captureInteractionInterruption();
    const generation = composerDrafts.generation("new");
    const current = () => {
      const value = composerDrafts.read("new");
      return (
        owns() &&
        latest.current.cwd === cwd &&
        attempt.current === owner &&
        !signal.aborted &&
        !interrupted() &&
        !latest.current.blocked() &&
        composerDrafts.generation("new") === generation &&
        value.text === draft.text &&
        value.attachments === draft.attachments
      );
    };
    let asked = false;
    attempt.current = owner;
    setHold(null);
    setPhase(owner.phase);
    try {
      const key = await sendAutomaticConversation({
        blocks,
        draft,
        cwd,
        signal,
        current,
        confirm: (request, requestSignal) => {
          if (
            asked ||
            request.cwd !== cwd ||
            owner.phase === "confirming" ||
            !current()
          )
            return Promise.resolve(false);
          asked = true;
          return consent.ask(request, requestSignal, draft, current);
        },
        onPhase: (next) => {
          if (
            attempt.current !== owner ||
            !mounted.current ||
            owner.phase === "confirming" ||
            (signal.aborted && next !== "confirming" && next !== "unconfirmed")
          )
            return;
          if (next === "confirming") consent.cancel();
          owner.phase = next;
          setPhase(next);
        },
      });
      if (owns() && attempt.current === owner) onStarted(key);
    } catch (error) {
      if (error instanceof ComputeHold) {
        if (current()) setHold(error.action);
        return false;
      }
      throw error;
    } finally {
      if (attempt.current === owner) {
        consent.cancel();
        attempt.current = null;
        if (mounted.current) {
          setPhase(null);
          if (owner.disabled && latest.current.automatic) {
            latest.current.changeMode(false);
            setDisabled(true);
          }
        }
      }
    }
  };
  const select = (value: boolean) => {
    if (
      !mounted.current ||
      !latest.current.active ||
      !latest.current.canChoose ||
      latest.current.pair !== pair ||
      attempt.current
    )
      return;
    setDisabled(false);
    setHold(null);
    if (value !== automatic) changeMode(value, !value);
  };
  const action =
    hold === "access" && manage
      ? manage
      : hold === "material"
        ? edit
        : () => select(false);
  const label =
    hold === "access" && onManage
      ? S.manage
      : hold === "material"
        ? S.document
        : S.useManual;
  const controls = (
    <>
      <button
        type="button"
        ref={trigger}
        className="new-choice-trigger draft-mode"
        aria-pressed={automatic}
        aria-label={automatic ? S.range : S.useAuto}
        aria-haspopup="dialog"
        disabled={!canChoose || !!phase}
        onClick={() => setReview(true)}
      >
        <SparkleIcon size={15} aria-hidden="true" />
        {S.auto}
      </button>
      {automatic && (
        <button
          type="button"
          className="new-choice-trigger"
          disabled={!canChoose || !!phase}
          onClick={() => select(false)}
        >
          {S.manual}
        </button>
      )}
    </>
  );
  const feedback = (
    <>
      {review && active && canChoose && (
        <AutomaticScopeDialog
          cwd={cwd}
          cards={agents}
          trigger={trigger}
          onClose={() => setReview(false)}
          onSelected={() => select(true)}
          onManage={manage}
        />
      )}
      {consent.dialog}
      {phase ? (
        <div
          className="compute-feedback"
          role={phase === "unconfirmed" ? "alert" : "status"}
        >
          <span>
            {phase === "unconfirmed" ? PROMPT_ADMISSION.unconfirmed : S[phase]}
          </span>
          {(phase === "preparing" || phase === "waiting") && (
            <button type="button" className="btn btn-ghost" onClick={abort}>
              {S.withdraw}
            </button>
          )}
        </div>
      ) : hold && automatic ? (
        <div className="compute-feedback" role="alert">
          <span>
            {S.unsent} · {S.hold[hold]}
          </span>
          <button type="button" className="btn btn-ghost" onClick={action}>
            {label}
          </button>
        </div>
      ) : (
        disabled && (
          <p className="compute-feedback" role="status">
            {S.disabled}
          </p>
        )
      )}
    </>
  );
  return { controls, feedback, send, requireCurrent, busy: !!phase };
}
