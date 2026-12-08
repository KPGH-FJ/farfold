import { useSyncExternalStore } from "react";
import {
  acceptedSessionIndex,
  SESSION_INDEX_SAVE,
} from "../runtime/accepted_session_index";
import { STRINGS } from "../runtime/strings";
import { threads } from "../runtime/sessions";
import { ErrorNotice } from "./ErrorNotice";

export function AcceptedSessionIndexNotice({
  sessionKey,
}: {
  sessionKey: string;
}) {
  const read = () => acceptedSessionIndex.failed(sessionKey);
  const visible = useSyncExternalStore(
    acceptedSessionIndex.subscribe,
    read,
    read,
  );
  if (!visible) return null;
  return <SaveNotice sessionKey={sessionKey} />;
}

function SaveNotice({
  sessionKey,
  title,
  onShow,
}: {
  sessionKey: string;
  title?: string;
  onShow?: () => void;
}) {
  return (
    <ErrorNotice title={title} message={SESSION_INDEX_SAVE.failed}>
      {onShow && (
        <button type="button" className="btn btn-ghost" onClick={onShow}>
          {SESSION_INDEX_SAVE.showOriginal}
        </button>
      )}
      <button
        type="button"
        className="btn btn-ghost"
        onClick={() =>
          void acceptedSessionIndex.retry(sessionKey).catch(() => undefined)
        }
      >
        {SESSION_INDEX_SAVE.retry}
      </button>
    </ErrorNotice>
  );
}

/** A failed local save is reachable from the library without inventing a saved row. */
export function LibraryIndexSaveNotices({
  onShowLoaded,
}: {
  onShowLoaded?: (key: string, current: () => boolean) => void;
}) {
  const failures = useSyncExternalStore(
    acceptedSessionIndex.subscribe,
    acceptedSessionIndex.failures,
    acceptedSessionIndex.failures,
  );
  return failures.map((target) => {
    const current = () =>
      acceptedSessionIndex.ownsView(target, threads.thread(target.key));
    return (
      <SaveNotice
        key={target.key}
        sessionKey={target.key}
        title={target.title || STRINGS.sessions.newSession}
        onShow={
          onShowLoaded && current()
            ? () => {
                if (current()) onShowLoaded(target.key, current);
              }
            : undefined
        }
      />
    );
  });
}
