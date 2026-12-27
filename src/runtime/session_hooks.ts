import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { subscribeAuthenticationChanges } from "./authentication";
import { threads } from "./sessions";
import type { ThreadState, ThreadsSnapshot } from "./sessions";

/**
 * React bindings for the conversation store. Extracted from `sessions.ts`
 * to keep that file within the per-file size limit; everything is
 * re-exported from `./sessions`, so existing imports keep working.
 */
export function useThreadsSnapshot(): ThreadsSnapshot {
  return useSyncExternalStore(
    threads.subscribe,
    threads.getSnapshot,
    threads.getSnapshot,
  );
}

/** Only updates to listed Agents invalidate their new-chat capabilities. */
export function useDraftRouteRevisions(agentIds: readonly string[]): string {
  return useDraftRouteStatus(agentIds).revision;
}

export function useDraftRouteStatus(agentIds: readonly string[]) {
  const ids = useRef(agentIds);
  const latest = useRef(0);
  ids.current = agentIds;
  const [program, refresh] = useState(0);
  useEffect(
    () =>
      subscribeAuthenticationChanges((id) => {
        if (ids.current.includes(id)) refresh(++latest.current);
      }),
    [],
  );
  const read = () => agentIds.map(threads.draftRouteRevision).join(",");
  const routes = useSyncExternalStore(threads.subscribe, read, read);
  return {
    revision: `${program}:${routes}`,
    // A delayed preparation may resume before the next React render.
    current: () => latest.current === program && read() === routes,
  };
}

export function useThread(key: string | null | undefined): ThreadState | null {
  const subscribe = useCallback(
    (fn: () => void) => (key ? threads.subscribeThread(key, fn) : () => {}),
    [key],
  );
  const getVersion = useCallback(
    () => (key ? threads.threadVersion(key) : 0),
    [key],
  );
  useSyncExternalStore(subscribe, getVersion, getVersion);
  return key ? (threads.thread(key) ?? null) : null;
}
