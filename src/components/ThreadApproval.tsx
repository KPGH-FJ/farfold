import type {
  PendingPermission,
  PermissionOption,
  ThreadState,
} from "../runtime/session_types";
import { CONVERSATION_REDESIGN as R } from "../runtime/conversation_redesign_strings";
import { DecisionLine } from "./PermissionDecisionLine";
import { ApprovalCard } from "./thread-items";

export function ThreadApproval({
  thread,
  permission,
  onPick,
  onUndo,
  showShortcuts,
}: {
  thread: ThreadState;
  permission: PendingPermission;
  onPick: (option: PermissionOption) => void;
  onUndo: () => void;
  showShortcuts?: boolean;
}) {
  return (
    <>
      {permission.error && (
        <div role="alert" className="auth-note">
          {permission.error}
        </div>
      )}
      {permission.decision ? (
        <DecisionLine
          decision={permission.decision}
          submitting={
            permission.status === "submitting" ||
            (permission.status === "pending" && !permission.decision.undoable)
          }
          onUndo={onUndo}
        />
      ) : (
        <ApprovalCard
          showShortcuts={showShortcuts}
          disabled={thread.stopping || thread.stopUnconfirmed}
          statusLabel={
            thread.stopping
              ? R.stopWaiting
              : thread.stopUnconfirmed
                ? R.stopUnknown
                : undefined
          }
          title={permission.title}
          kind={permission.kind}
          locations={permission.locations}
          rawInput={permission.toolCallSnapshot?.rawInput}
          reportedToolInput={permission.reportedToolInput}
          terminalCommand={permission.terminalCommand}
          options={permission.status === "pending" ? permission.options : []}
          onPick={onPick}
        />
      )}
    </>
  );
}
