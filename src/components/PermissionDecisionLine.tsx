import { useEffect, useState } from "react";
import { permissionUndoMsLeft } from "../runtime/permission_options";
import { STRINGS } from "../runtime/strings";

export function DecisionLine({
  decision,
  onUndo,
  submitting = false,
}: {
  decision: {
    label: string;
    allow: boolean | null;
    undoable: boolean;
    undoUntil?: number;
  };
  onUndo: () => void;
  submitting?: boolean;
}) {
  return (
    <div className="settled">
      <span
        className={
          submitting || decision.undoable
            ? undefined
            : decision.allow === true
              ? "ok"
              : decision.allow === false
                ? "no"
                : undefined
        }
      >
        {!submitting &&
          !decision.undoable &&
          (decision.allow === true
            ? "✓ "
            : decision.allow === false
              ? "✗ "
              : null)}
        {submitting
          ? STRINGS.repair.interactionSubmitting
          : decision.undoable
            ? STRINGS.thread.decisionWaiting
            : decision.label}
      </span>
      {decision.undoable && (
        <button type="button" className="undo" onClick={onUndo}>
          {STRINGS.thread.undo}{" "}
          {decision.undoUntil !== undefined && (
            <SecondsLeft key={decision.undoUntil} until={decision.undoUntil} />
          )}
        </button>
      )}
    </div>
  );
}

function SecondsLeft({ until }: { until: number }) {
  const [ms, setMs] = useState(() => permissionUndoMsLeft(until));
  useEffect(() => {
    let timer: number;
    function update() {
      const remaining = permissionUndoMsLeft(until);
      setMs(remaining);
      if (remaining > 0) {
        // Rejoin the original second boundaries after a remount or delayed tick.
        timer = window.setTimeout(update, remaining % 1000 || 1000);
      }
    }
    update();
    return () => window.clearTimeout(timer);
  }, [until]);
  return STRINGS.thread.secondsLeft(Math.ceil(ms / 1000));
}
