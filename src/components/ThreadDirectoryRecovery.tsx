import { useRef, useState, type ReactNode } from "react";
import { browserSurfaceGuard } from "../runtime/browser_surface";
import { chooseDirectory } from "../runtime/dialogs";
import { draftPersistence } from "../runtime/drafts";
import type { ThreadState } from "../runtime/session_types";
import { STRINGS } from "../runtime/strings";
import { THREAD_VIEW_STRINGS as T } from "../runtime/thread_view_strings";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { ArchivedWorkLocationNotice } from "./ArchivedWorkLocationNotice";
import { useContentOwner } from "./useContentOwner";
import "./ThreadDirectoryRecovery.css";

export function threadReconnectCopy(thread: ThreadState, busy: boolean) {
  const outcomeNeedsAttention =
    thread.connectionOutcomeUnknown || thread.sourceError;
  if (busy) return { title: STRINGS.thread.reconnecting };
  if (
    thread.openError &&
    !(thread.sourceError && thread.openError === STRINGS.service.reconnect)
  )
    return { title: STRINGS.thread.openFailed, message: thread.openError };
  if (outcomeNeedsAttention) return { title: STRINGS.thread.needYou };
  return {
    message:
      thread.connectionCloseReason === "idle"
        ? STRINGS.thread.connectionStandby
        : thread.connectionCloseReason === "user"
          ? STRINGS.thread.connectionDisconnected
          : STRINGS.thread.connectionIdle,
  };
}

export function ThreadDirectoryRecovery({
  thread,
  active,
  rechecking,
  disabled,
  details,
  onRecheck,
  onStart,
}: {
  thread: ThreadState;
  active: boolean;
  rechecking: boolean;
  disabled: boolean;
  details: ReactNode;
  onRecheck: () => void;
  onStart?: (cwd: string, isCurrent: () => boolean) => void;
}) {
  const ownsView = useContentOwner(thread, active);
  const opening = useRef(false);
  const directoryIntent = useRef(0);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canUseDirectoryActions = () =>
    ownsView() &&
    !browserSurfaceGuard.hasPendingNavigation &&
    !draftPersistence.snapshot().interactionLocked;
  const choose = async () => {
    if (
      !onStart ||
      disabled ||
      rechecking ||
      opening.current ||
      !canUseDirectoryActions()
    )
      return;
    const attempt = ++directoryIntent.current;
    const interrupted = draftPersistence.captureInteractionInterruption();
    const isCurrent = () =>
      directoryIntent.current === attempt &&
      canUseDirectoryActions() &&
      !interrupted();
    opening.current = true;
    setPicking(true);
    setError(null);
    try {
      const path = await chooseDirectory();
      if (path && isCurrent()) {
        if (path === thread.cwd) setError(T.chooseDifferentDirectory);
        else onStart(path, isCurrent);
      }
    } catch {
      if (isCurrent()) setError(STRINGS.repair.directoryFailed);
    } finally {
      opening.current = false;
      setPicking(false);
    }
  };
  const blocked = !active || disabled || rechecking || picking;
  return (
    <ArchivedWorkLocationNotice
      cwd={thread.cwd}
      active={active}
      archiveDetails={details}
      className="banner error-notice thread-directory-recovery"
      role="status"
      message={W.folderUnavailable}
    >
      <bdi className="thread-directory-path">{thread.cwd}</bdi>
      {details}
      <div className="thread-directory-actions">
        <button
          type="button"
          className="btn btn-ghost"
          disabled={blocked}
          onClick={() => {
            if (!blocked && canUseDirectoryActions()) {
              directoryIntent.current++;
              setError(null);
              onRecheck();
            }
          }}
        >
          {rechecking
            ? T.checkingOriginalDirectory
            : T.recheckOriginalDirectory}
        </button>
        {onStart && (
          <button
            type="button"
            className="btn btn-text"
            disabled={blocked}
            onClick={() => void choose()}
          >
            {T.startInAnotherDirectory}
          </button>
        )}
      </div>
      {error && (
        <p className="ac-error" role="alert">
          {error}
        </p>
      )}
    </ArchivedWorkLocationNotice>
  );
}
