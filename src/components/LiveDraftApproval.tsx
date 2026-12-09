import { useLayoutEffect, useRef } from "react";
import { LIBRARY } from "../runtime/library_strings";
import { permissionDecision } from "../runtime/permission_options";
import { liveDraftApprovals } from "../runtime/live_draft_approvals";
import type { PendingPermission, ThreadState } from "../runtime/session_types";
import { threads } from "../runtime/sessions";
import { ThreadApproval } from "./ThreadApproval";

export function LiveDraftApproval({
  thread,
  agentName,
  active,
}: {
  thread: ThreadState;
  agentName: string;
  active: boolean;
}) {
  const activeView = useRef(active);
  useLayoutEffect(() => {
    activeView.current = active;
    return () => {
      activeView.current = false;
    };
  }, [active]);
  const connectionId = thread.connectionId;
  function owns(permission: PendingPermission) {
    return (
      activeView.current &&
      thread.connectionId === connectionId &&
      !thread.stopping &&
      !thread.stopUnconfirmed &&
      liveDraftApprovals(threads.getSnapshot()).includes(thread) &&
      thread.pendingPermissions.includes(permission)
    );
  }
  return (
    <details className="library-live-approval">
      <summary className="library-row">
        <span className="library-row-open">
          <span>
            <strong>{thread.title?.trim() || agentName}</strong>
            <small>
              {thread.title?.trim() ? agentName + " · " : ""}
              {thread.cwd}
            </small>
          </span>
          <span className="library-status need">
            {LIBRARY.reviewDraftApproval}
          </span>
        </span>
      </summary>
      <div className="workspace-requests">
        {thread.pendingPermissions.map((permission) => (
          <ThreadApproval
            key={permission.requestId}
            showShortcuts={false}
            thread={thread}
            permission={permission}
            onPick={(option) => {
              if (
                !owns(permission) ||
                permission.status !== "pending" ||
                permission.decision ||
                !permission.options.includes(option)
              )
                return;
              const choice = permissionDecision(option);
              threads.decidePermission(
                thread.key,
                permission.requestId,
                option.optionId,
                choice.label,
                choice.allow,
                choice.undoable,
              );
            }}
            onUndo={() => {
              if (owns(permission))
                threads.undoPermissionDecision(
                  thread.key,
                  permission.requestId,
                );
            }}
          />
        ))}
      </div>
    </details>
  );
}
