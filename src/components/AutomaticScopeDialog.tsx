import { useEffect, useRef, useState, type RefObject } from "react";
import { setComputeAutomatic, type ComputeSnapshot } from "../runtime/compute";
import { composerDrafts } from "../runtime/drafts";
import type { AgentCardModel } from "../runtime/agents";
import { STRINGS } from "../runtime/strings";
import {
  captureConsentDraft,
  computeFolderRules,
  reviewComputePath,
} from "./useComputeConsent";
import { useComputeResources } from "./useComputeResources";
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

// Enabling automatic use changes the path revisions. It must not silently
// change the reviewed owners, terms or folder restrictions.
function reviewedRange(snapshot: ComputeSnapshot, cwd?: string | null) {
  return JSON.stringify([
    computeFolderRules(snapshot, cwd),
    snapshot.paths
      .filter((path) => path.access === "automatic")
      .map(
        ({ pathRevision: _revision, usage: _usage, quota: _quota, ...path }) =>
          path,
      ),
  ]);
}

export function AutomaticScopeDialog({
  cards,
  cwd,
  trigger,
  onClose,
  onManage,
  onSelected,
}: {
  cards: AgentCardModel[];
  cwd?: string | null;
  trigger: RefObject<HTMLElement | null>;
  onClose: () => void;
  onManage?: () => void;
  onSelected?: () => void;
}) {
  const view = useComputeResources(true);
  const writer = useComputeWrite();
  const data = view.data;
  const snapshot = data?.snapshot;
  const folder = computeFolderRules(snapshot, cwd);
  const counts = new Map<string, number>();
  for (const path of snapshot?.paths ?? [])
    counts.set(path.pathId, (counts.get(path.pathId) ?? 0) + 1);
  const paths = (snapshot?.paths ?? [])
    .filter((path) => path.access === "automatic")
    .map((path) => {
      const review = reviewComputePath(
        path,
        data?.services ?? [],
        cards,
        folder,
      );
      return {
        ...review,
        path,
        usable: review.usable && counts.get(path.pathId) === 1,
      };
    });
  const canChoose =
    !!snapshot?.revision.trim() &&
    typeof snapshot.automatic === "boolean" &&
    paths.some((item) => item.usable);

  const [draft] = useState(() => onSelected && captureConsentDraft("new"));
  const active = useRef({ cwd, closed: false });
  if (active.current.cwd !== cwd) active.current = { cwd, closed: false };
  const owner = active.current;
  const valid = () =>
    owner === active.current && !owner.closed && (!draft || draft());
  const close = () => {
    if (owner !== active.current || owner.closed) return;
    owner.closed = true;
    onClose();
  };
  useEffect(() => {
    if (!draft) return;
    const stop = composerDrafts.subscribe(() => {
      if (!valid()) close();
    });
    window.addEventListener("blur", close);
    return () => {
      stop();
      window.removeEventListener("blur", close);
    };
  }, [owner, draft]);
  const confirm = () => {
    if (
      !snapshot ||
      !valid() ||
      !view.current() ||
      !canChoose ||
      writer.busy ||
      writer.failed
    )
      return;
    const done = (value: ComputeSnapshot) => {
      if (value.automatic !== true || !valid()) return;
      close();
      onSelected?.();
    };
    if (snapshot.automatic) done(snapshot);
    else {
      const reviewed = reviewedRange(snapshot, cwd);
      void writer.run(async () => {
        const changed = await setComputeAutomatic({
          revision: snapshot.revision,
          enabled: true,
        });
        if (
          changed.automatic !== true ||
          reviewedRange(changed, cwd) !== reviewed
        )
          throw new Error(S.changed);
        return changed;
      }, done);
    }
  };
  return (
    <WorkspaceDialog
      title={S.range}
      returnFocusRef={trigger}
      onClose={close}
      busy={writer.busy}
    >
      <div className="workspace-dialog-body compute-review">
        <p>{S.rangeHint}</p>
        {cwd != null ? (
          <p>
            {S.once.directory} · {folder ? cwd : S.unknown}
          </p>
        ) : (
          <p>{S.global}</p>
        )}
        {view.failed ? (
          <p role="alert">{S.readFailed}</p>
        ) : !data ? (
          <p role="status">{STRINGS.common.loading}</p>
        ) : paths.length === 0 ? (
          <p role="status">{S.noAccess}</p>
        ) : (
          <ul className="compute-grants">
            {paths.map(
              ({ path, label, destination, source, rules, usable }, index) => {
                return (
                  <li key={path.pathId + "-" + index}>
                    <strong>{label}</strong>
                    <span>
                      {S.destinations} · {destination}
                    </span>
                    <span>
                      {S.costSource} · {source}
                    </span>
                    <span>
                      {S.paid} · {rules ? S.rules[rules.paid] : S.unknown}　
                      {S.external} ·{" "}
                      {rules ? S.rules[rules.external] : S.unknown}
                    </span>
                    <span>
                      {S.priority} · {path.priority ?? S.noPriority}　
                      {S.combinationPriority} ·{" "}
                      {path.combinationPriority ?? S.noPriority}
                    </span>
                    {rules?.paid === "allow" && <span>{S.automaticCost}</span>}
                    {path.paused ? (
                      <span>{S.paused}</span>
                    ) : (
                      !usable && <span>{S.unavailable}</span>
                    )}
                  </li>
                );
              },
            )}
          </ul>
        )}
        {writer.failed && <p role="alert">{S.writeFailed}</p>}
      </div>
      <footer>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={writer.busy}
          onClick={close}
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
            onClick={() => {
              if (!valid() || writer.busy) return;
              owner.closed = true;
              onManage();
            }}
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
