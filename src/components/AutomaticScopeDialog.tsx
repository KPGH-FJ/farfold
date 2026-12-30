import { useEffect, useRef, useState, type RefObject } from "react";
import { setComputeAutomatic, type ComputeSnapshot } from "../runtime/compute";
import type { AgentCardModel } from "../runtime/agents";
import { STRINGS } from "../runtime/strings";
import {
  serviceOrigin,
  describePath,
  useComputeResources,
} from "./useComputeResources";
import { WorkspaceDialog } from "./WorkspaceDialog";
import "./ComputeSettings.css";

const S = STRINGS.compute;

/** An older dialog must never apply its result to a different editor. */
export function useComputeWrite() {
  const mounted = useRef(false);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = async (
    save: () => Promise<ComputeSnapshot>,
    done: (value: ComputeSnapshot) => void,
  ) => {
    if (!mounted.current || saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const value = await save();
      if (mounted.current) done(value);
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      saving.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return { run, busy, failed, clearError: () => setFailed(false) };
}

export function AutomaticScopeDialog({
  cards,
  trigger,
  onClose,
  onManage,
  onSelected,
}: {
  cards: AgentCardModel[];
  trigger: RefObject<HTMLElement | null>;
  onClose: () => void;
  onManage?: () => void;
  onSelected?: () => void;
}) {
  const view = useComputeResources(true);
  const writer = useComputeWrite();
  const data = view.data;
  const snapshot = data?.snapshot;
  const paths = (data?.snapshot.paths ?? []).filter(
    (path) => path.access === "automatic",
  );
  const canChoose =
    !!data &&
    paths.some((path) => {
      const { agent, service } = describePath(path, data.services, cards);
      return (
        agent &&
        service &&
        (path.available || path.external === "ask") &&
        path.sourceVerified &&
        !path.paused
      );
    });
  const confirm = () => {
    if (
      !snapshot ||
      !view.current() ||
      !canChoose ||
      writer.busy ||
      writer.failed
    )
      return;
    const done = (value: ComputeSnapshot) => {
      if (!value.automatic) return;
      onClose();
      onSelected?.();
    };
    if (snapshot.automatic) done(snapshot);
    else
      void writer.run(
        () =>
          setComputeAutomatic({ revision: snapshot.revision, enabled: true }),
        done,
      );
  };
  return (
    <WorkspaceDialog
      title={S.range}
      returnFocusRef={trigger}
      onClose={onClose}
      busy={writer.busy}
    >
      <div className="workspace-dialog-body compute-review">
        <p>{S.rangeHint}</p>
        {view.failed ? (
          <p role="alert">{S.readFailed}</p>
        ) : !data ? (
          <p role="status">{STRINGS.common.loading}</p>
        ) : paths.length === 0 ? (
          <p role="status">{S.noAccess}</p>
        ) : (
          <ul className="compute-grants">
            {paths.map((path) => {
              const { label, service, agent, source } = describePath(
                path,
                data.services,
                cards,
              );
              return (
                <li key={path.pathId}>
                  <strong>{label}</strong>
                  {service && (
                    <span>
                      {S.destinations} · {serviceOrigin(service)}
                    </span>
                  )}
                  <span>
                    {S.costSource} · {source}
                  </span>
                  <span>
                    {S.paid} · {S.rules[path.paid]}　{S.external} ·{" "}
                    {S.rules[path.external]}
                  </span>
                  <span>
                    {S.priority} · {path.priority ?? S.noPriority}
                  </span>
                  {path.paid === "allow" && <span>{S.automaticCost}</span>}
                  {path.paused ? (
                    <span>{S.paused}</span>
                  ) : (
                    (!agent ||
                      !service ||
                      (!path.available && path.external !== "ask") ||
                      !path.sourceVerified) && <span>{S.unavailable}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {writer.failed && <p role="alert">{S.writeFailed}</p>}
      </div>
      <footer>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={writer.busy}
          onClick={onClose}
        >
          {STRINGS.credentials.cancel}
        </button>
        {view.failed && (
          <button type="button" className="btn btn-ghost" onClick={view.read}>
            {STRINGS.common.retry}
          </button>
        )}
        {onManage && (
          <button
            type="button"
            className={canChoose ? "btn btn-ghost" : "btn btn-primary"}
            disabled={writer.busy}
            onClick={onManage}
          >
            {S.editRange}
          </button>
        )}
        {(canChoose || writer.busy) && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={writer.busy || writer.failed || view.loading}
            onClick={confirm}
          >
            {writer.busy
              ? S.saving
              : !onSelected
                ? S.enable
                : snapshot?.automatic
                  ? S.chooseForDraft
                  : S.enableForDraft}
          </button>
        )}
      </footer>
    </WorkspaceDialog>
  );
}
