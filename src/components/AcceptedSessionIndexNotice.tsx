import { useSyncExternalStore } from "react";
import {
  acceptedSessionIndex,
  SESSION_INDEX_SAVE,
} from "../runtime/accepted_session_index";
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
  return (
    <ErrorNotice message={SESSION_INDEX_SAVE.failed}>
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
