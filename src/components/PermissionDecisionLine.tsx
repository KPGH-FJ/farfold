import { useEffect, useState } from "react";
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
          {STRINGS.thread.undo} <SecondsLeft decision={decision} />
        </button>
      )}
    </div>
  );
}

function SecondsLeft({ decision }: { decision: { undoUntil?: number } }) {
  const [ms, setMs] = useState(() => remaining(decision));
  useEffect(() => {
    let timer: number;
    function update() {
      const left = remaining(decision);
      setMs(left);
      if (left !== undefined && left > 0) {
        // Rejoin the original second boundaries after a remount or delayed tick.
        timer = window.setTimeout(update, left % 1000 || 1000);
      }
    }
    // A synchronous subscriber can mount before the reply timer is armed.
    if (decision.undoUntil === undefined) timer = window.setTimeout(update, 0);
    else update();
    return () => window.clearTimeout(timer);
  }, [decision]);
  return ms === undefined
    ? null
    : STRINGS.thread.secondsLeft(Math.ceil(ms / 1000));
}

function remaining({ undoUntil }: { undoUntil?: number }) {
  return undoUntil === undefined
    ? undefined
    : Math.max(0, Math.ceil(undoUntil - performance.now()));
}
