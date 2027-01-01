import { WorkspaceDialog } from "./WorkspaceDialog";
import { AGENT_REDESIGN as U } from "../runtime/agent_redesign_strings";

export interface ProgramChange {
  scope: string;
  current: string;
  candidate: string;
  update?: boolean;
  component: boolean;
  reattach?: boolean;
  replaceExternal?: boolean;
  apply: () => Promise<unknown>;
}
/** Uses the existing program executor only after the displayed target is confirmed. */
export function ProgramChangeReview({
  change,
  busy,
  valid,
  error,
  onConfirm,
  onClose,
}: {
  change: ProgramChange;
  busy: boolean;
  valid: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <WorkspaceDialog
      title={
        change.replaceExternal
          ? U.installAndSelect
          : change.reattach
            ? U.reattachTitle
            : change.component
              ? change.update
                ? U.updateComponent
                : U.changeComponent
              : change.update
                ? U.updateProgram
                : U.changeProgram
      }
      busy={busy}
      onClose={onClose}
    >
      <div className="workspace-dialog-body agent-program-change">
        <dl className="agent-current-facts">
          {!change.reattach && (
            <div>
              <dt>
                {change.component ? U.currentComponent : U.currentProgram}
              </dt>
              <dd>{change.current}</dd>
            </div>
          )}
          <div>
            <dt>{U.candidateProgram}</dt>
            <dd>{change.candidate}</dd>
          </div>
        </dl>
        <p>
          {change.reattach
            ? U.reattachScope
            : change.replaceExternal
              ? U.externalScope
              : change.component
                ? U.componentScope
                : U.programScope}
        </p>
        <details>
          <summary>{U.evidenceScope}</summary>
          <p>{U.programWorking}</p>
        </details>
        {!busy && !valid && <p role="alert">{U.programChanged}</p>}
        {error && (
          <p role="alert" className="ac-error">
            {error}
          </p>
        )}
      </div>
      <footer>
        <button className="btn btn-ghost" disabled={busy} onClick={onClose}>
          {U.cancel}
        </button>
        <button
          className="btn btn-primary"
          disabled={busy || !valid}
          onClick={onConfirm}
        >
          {change.reattach
            ? U.confirmReattach
            : change.replaceExternal
              ? U.confirmSeparate
              : change.update
                ? U.confirmUpdate
                : U.confirmChange}
        </button>
      </footer>
    </WorkspaceDialog>
  );
}
