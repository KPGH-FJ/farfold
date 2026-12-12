import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { worktrees } from "../runtime/worktrees";
import { worktreeFailureMessage } from "../runtime/worktree_strings";
import {
  inspectWorktreePreparation,
  validateWorktreePreparation,
} from "../runtime/worktree_preparation";
import {
  preparationRequestText,
  validPreparationRequest,
  validPreparationPort,
  type PreparationRequest,
} from "../runtime/worktree_preparation_request";
import {
  preparationSubdirectoryIssue,
  type PreparationInspection,
} from "../runtime/worktree_preparation_types";
import {
  WORKTREE_PREPARATION_STRINGS as S,
  preparationFailureMessage,
} from "../runtime/worktree_preparation_strings";
import type {
  PreparationAppendResult,
  PreparationDraftTarget,
} from "../runtime/draft_preparation";
import { WorkspaceDialog } from "./WorkspaceDialog";
import "./WorktreePreparationDialog.css";

type Review = Readonly<{
  text: string;
  inspection: PreparationInspection | null;
}>;
function focusReceiptAction(button: HTMLButtonElement | null) {
  button?.focus({ preventScroll: true });
}

export function WorktreePreparationDialog({
  target,
  onClose,
  returnFocusRef,
}: {
  target: PreparationDraftTarget;
  onClose: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
}) {
  const [request, setRequest] = useState<PreparationRequest>({
    task: "",
    projectRelativePath: "",
    service: false,
    port: "",
  });
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<
    PreparationAppendResult | "save-stale" | null
  >(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const fieldsId = useId();
  const taskInput = useRef<HTMLTextAreaElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const live = useRef(true);
  const working = useRef(false);
  const current = useRef({ target, request, review });
  current.current = { target, request, review };
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      queueMicrotask(() => {
        if (!live.current) target.retire();
      });
    };
  }, [target]);
  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);
  const owns = () => live.current && current.current.target === target;
  const close = () => {
    live.current = false;
    target.retire();
    onClose();
  };
  const change = (next: PreparationRequest) => {
    if (working.current || result) return;
    setRequest(next);
    setReview(null);
    setError(null);
  };
  const preview = async (inspect: boolean) => {
    if (working.current || !owns() || !target.isCurrent()) {
      if (owns()) setError(S.stale);
      return;
    }
    const requested = current.current.request;
    if (!validPreparationRequest(requested)) {
      setError(S.invalid);
      return;
    }
    working.current = true;
    setBusy(true);
    setError(null);
    setReview(null);
    try {
      let inspection: PreparationInspection | null = null;
      if (inspect) {
        await worktrees.load();
        if (!owns() || !target.isCurrent()) return;
        const state = worktrees.snapshot();
        if (!state.ready || state.loading || state.error)
          throw { code: "unavailable" };
        const matches = state.locations.filter(
          (location) => location.path === target.cwd,
        );
        if (
          matches.length !== 1 ||
          state.archives.some((archive) => archive.originalPath === target.cwd)
        ) {
          setError(S.notRegistered);
          return;
        }
        const location = await worktrees.check(matches[0]).catch((reason) => {
          if (owns()) setError(worktreeFailureMessage(reason));
          return null;
        });
        if (!location) return;
        if (!owns() || !target.isCurrent()) return;
        inspection = await inspectWorktreePreparation(
          location,
          requested.projectRelativePath,
        );
      }
      if (
        !owns() ||
        !target.isCurrent() ||
        current.current.request !== requested
      )
        return;
      setReview({
        inspection,
        text: preparationRequestText(target.cwd, requested, inspection),
      });
    } catch (reason) {
      if (owns()) setError(preparationFailureMessage(reason));
    } finally {
      working.current = false;
      if (owns()) setBusy(false);
    }
  };
  const add = async () => {
    const shown = current.current.review;
    if (working.current || !shown || !owns() || !target.isCurrent()) {
      if (owns()) setError(S.stale);
      return;
    }
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const outcome = await target.appendOnce(shown.text, async () => {
        if (!owns() || current.current.review !== shown)
          throw new Error(S.stale);
        if (shown.inspection)
          await validateWorktreePreparation(shown.inspection);
        if (!owns() || current.current.review !== shown)
          throw new Error(S.stale);
      });
      if (owns()) setResult(outcome);
    } catch (reason) {
      if (owns())
        setError(
          reason instanceof Error &&
            (reason.message === S.saveBeforeFailed ||
              reason.message === S.stale)
            ? reason.message
            : preparationFailureMessage(reason),
        );
    } finally {
      working.current = false;
      if (owns()) setBusy(false);
    }
  };
  const save = async () => {
    if (working.current || !owns()) return;
    working.current = true;
    setBusy(true);
    const saved = await target.retrySave();
    working.current = false;
    if (owns()) {
      setBusy(false);
      if (saved === "saved") setResult("added-saved");
      else if (saved === "stale") setResult("save-stale");
    }
  };
  const valid = target.isCurrent();
  const pathIssue = preparationSubdirectoryIssue(request.projectRelativePath);
  const portInvalid = request.service && !validPreparationPort(request.port);
  const problems = [
    pathIssue && S.subdirectory,
    portInvalid && S.portField,
  ].filter(Boolean);
  const optionsSummary = problems.length
    ? S.needsCorrection(problems.join("、"))
    : [
        request.projectRelativePath,
        request.service &&
          (request.port ? S.portValue(request.port) : S.localService),
      ]
        .filter(Boolean)
        .join(" · ");
  return (
    <WorkspaceDialog
      title={S.title}
      onClose={close}
      returnFocusRef={returnFocusRef}
    >
      <div
        className="worktree-preparation workspace-dialog-body"
        aria-busy={busy || undefined}
      >
        <div className="worktree-preparation-path">
          <span>{S.path}</span>
          <code>{target.cwd}</code>
        </div>
        <section
          className="worktree-preparation-fields"
          hidden={!!review || !!result}
        >
          <label>
            {S.task}
            <textarea
              ref={taskInput}
              value={request.task}
              maxLength={4000}
              placeholder={S.taskPlaceholder}
              disabled={busy || !!result || !valid}
              onChange={(event) =>
                change({ ...request, task: event.target.value })
              }
            />
          </label>
          <details
            className="worktree-preparation-options"
            open={optionsOpen}
            onToggle={(event) => setOptionsOpen(event.currentTarget.open)}
          >
            <summary>
              {S.options}
              {!optionsOpen && optionsSummary && (
                <small
                  className={
                    problems.length ? "worktree-field-error" : undefined
                  }
                >
                  {optionsSummary}
                </small>
              )}
            </summary>
            <div className="worktree-preparation-fields">
              <label>
                {S.relativePath}
                <input
                  value={request.projectRelativePath}
                  aria-invalid={pathIssue ? true : undefined}
                  aria-describedby={pathIssue ? `${fieldsId}-path` : undefined}
                  maxLength={1024}
                  disabled={busy || !!result || !valid}
                  onChange={(event) =>
                    change({
                      ...request,
                      projectRelativePath: event.target.value,
                    })
                  }
                />
                {pathIssue && (
                  <span
                    className="worktree-field-error"
                    id={`${fieldsId}-path`}
                  >
                    {S.subdirectoryIssues[pathIssue]}
                  </span>
                )}
              </label>
              <label className="worktree-preparation-check">
                <input
                  type="checkbox"
                  checked={request.service}
                  disabled={busy || !!result || !valid}
                  onChange={(event) =>
                    change({
                      ...request,
                      service: event.target.checked,
                      port: "",
                    })
                  }
                />
                {S.service}
              </label>
              {request.service && (
                <label>
                  {S.port}
                  <input
                    inputMode="numeric"
                    value={request.port}
                    aria-invalid={portInvalid || undefined}
                    aria-describedby={`${fieldsId}-port`}
                    maxLength={5}
                    disabled={busy || !!result || !valid}
                    onChange={(event) =>
                      change({ ...request, port: event.target.value })
                    }
                  />
                  <span
                    id={`${fieldsId}-port`}
                    className={portInvalid ? "worktree-field-error" : undefined}
                  >
                    {portInvalid ? S.portInvalid : S.portNote}
                  </span>
                </label>
              )}
            </div>
          </details>
        </section>
        {!review && !result && (
          <details className="worktree-preparation-boundary">
            <summary>{S.boundary}</summary>
            <p>{S.readBoundary}</p>
            <p>{S.isolation}</p>
          </details>
        )}
        {busy && (
          <p role="status">
            {result === "added-unsaved"
              ? S.saving
              : review
                ? S.validating
                : S.checking}
          </p>
        )}
        {!valid && !result && <p role="status">{S.stale}</p>}
        {error && <p role="alert">{error}</p>}
        {review && !result && (
          <>
            <section className="worktree-preparation-summary">
              <h3 ref={reviewHeading} tabIndex={-1}>
                {S.previewTask}
              </h3>
              <p>{request.task.trim()}</p>
              <small>
                {review.inspection
                  ? review.inspection.coverage.complete
                    ? S.complete
                    : S.incomplete
                  : S.noInspection}
              </small>
            </section>
            {review.inspection && (
              <details className="worktree-preparation-boundary">
                <summary>{S.facts}</summary>
                <p>
                  {review.inspection.git.kind === "main"
                    ? S.gitMain
                    : S.gitLinked}{" "}
                  {S.otherTrees(review.inspection.git.otherWorktreeCount)}
                </p>
                <ul>
                  {review.inspection.facts.map((fact) => (
                    <li key={fact.name}>
                      {fact.name} — {S.kinds[fact.nodeKind]}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <details className="worktree-preparation-boundary">
              <summary>{S.viewRequest}</summary>
              <textarea
                aria-label={S.review}
                className="worktree-preparation-request"
                readOnly
                value={review.text}
              />
            </details>
            <p>{S.reviewNote}</p>
          </>
        )}
        {result && (
          <p role="status">
            {result === "added-saved"
              ? S.added
              : result === "added-unsaved"
                ? S.unsaved
                : result === "save-stale"
                  ? S.saveStale
                  : S.stale}
          </p>
        )}
      </div>
      <footer>
        {!result && !review ? (
          <div className="worktree-preparation-actions">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy || !valid || !validPreparationRequest(request)}
              onClick={() => void preview(false)}
            >
              {S.manual}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !valid || !validPreparationRequest(request)}
              onClick={() => void preview(true)}
            >
              {S.inspect}
            </button>
          </div>
        ) : (
          <button
            type="button"
            ref={
              result && result !== "added-unsaved"
                ? focusReceiptAction
                : undefined
            }
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => {
              if (result) return close();
              setReview(null);
              setError(null);
              taskInput.current?.ownerDocument.defaultView?.requestAnimationFrame(
                () => taskInput.current?.focus({ preventScroll: true }),
              );
            }}
          >
            {result ? S.close : S.backToEdit}
          </button>
        )}
        {result === "added-unsaved" ? (
          <button
            type="button"
            ref={focusReceiptAction}
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void save()}
          >
            {S.retrySave}
          </button>
        ) : (
          !result &&
          review && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !review || !valid}
              onClick={() => void add()}
            >
              {S.add}
            </button>
          )
        )}
      </footer>
    </WorkspaceDialog>
  );
}
