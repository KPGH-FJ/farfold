import { useEffect, useRef, type RefObject } from "react";
import {
  diagnosticsReview,
  useDiagnosticsReview,
  DIAGNOSTIC_STRINGS as S,
} from "../runtime/diagnostics";
import { SETTINGS_REDESIGN as R } from "../runtime/settings_redesign_strings";
import "../settings-library-redesign.css";
import { WorkspaceDialog } from "./WorkspaceDialog";

export function DiagnosticsDialog({
  onClose,
  returnFocusRef,
}: {
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const state = useDiagnosticsReview();
  const busy = state.phase === "loading" || state.phase === "exporting";
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const stageRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const target = state.phase === "edit" ? noteRef.current : stageRef.current;
    target?.focus();
  }, [state.phase]);
  const entries = state.preview?.entries.map((entry) => (
    <details
      key={entry.name}
      className="diagnostics-entry"
      open={entry.name === "user-note.txt"}
    >
      <summary>
        {R.diagnosticCategories[entry.name] ??
          (entry.name.startsWith("logs/")
            ? R.diagnosticLogs
            : R.diagnosticOther)}{" "}
        <small>{entry.name}</small>
      </summary>
      <pre tabIndex={0} aria-label={entry.name}>
        {entry.text}
      </pre>
    </details>
  ));
  return (
    <WorkspaceDialog
      title={S.title}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
    >
      <div className="workspace-dialog-body diagnostics-review">
        {state.phase !== "edit" && (
          <h3 ref={stageRef} tabIndex={-1}>
            {state.phase === "done"
              ? S.done
              : state.phase === "loading"
                ? S.previewing
                : state.phase === "exporting"
                  ? S.exporting
                  : S.previewHeading}
          </h3>
        )}
        {state.phase !== "done" && (
          <p className="settings-operation-scope">
            {S.scope} {S.local}
          </p>
        )}
        {(state.phase === "edit" || state.phase === "loading") && (
          <label>
            <span>{S.note}</span>
            <textarea
              ref={noteRef}
              rows={4}
              value={state.note}
              maxLength={4000}
              disabled={busy}
              placeholder={S.notePlaceholder}
              onChange={(event) =>
                diagnosticsReview.setNote(event.target.value)
              }
            />
            <small>{S.noteHint}</small>
          </label>
        )}
        {state.phase === "done" ? (
          <>
            <p className="diagnostics-path" role="status">
              {state.path}
            </p>
            <details className="diagnostics-contents">
              <summary>{S.contents}</summary>
              {entries}
            </details>
          </>
        ) : (
          state.preview && (
            <>
              <p>{S.review}</p>
              {entries}
            </>
          )
        )}
        {busy && <p role="status">{S.background}</p>}
        {state.error && (
          <p className="ac-error" role="alert">
            {state.error}
          </p>
        )}
      </div>
      <footer>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          {S.close}
        </button>
        {state.phase === "edit" || state.phase === "loading" ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void diagnosticsReview.prepare()}
          >
            {busy ? S.previewing : S.preview}
          </button>
        ) : state.phase === "done" ? (
          <button
            type="button"
            className="btn btn-text"
            onClick={diagnosticsReview.beginNew}
          >
            {S.newExport}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-text"
              disabled={busy}
              onClick={diagnosticsReview.edit}
            >
              {S.edit}
            </button>
            {state.error && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => void diagnosticsReview.prepare()}
              >
                {S.refresh}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void diagnosticsReview.export()}
            >
              {busy ? S.exporting : S.export}
            </button>
          </>
        )}
      </footer>
    </WorkspaceDialog>
  );
}
