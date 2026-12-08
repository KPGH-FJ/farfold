import { invoke } from "@tauri-apps/api/core";
import type { IndexRow, ThreadState } from "./session_types";

export const SESSION_INDEX_SAVE = {
  failed: "消息已发出，尚未确认这段对话已保存到列表。请在关闭应用前重试保存。",
  retry: "重试保存对话",
} as const;

type Target = Pick<
  ThreadState,
  "key" | "agentId" | "cwd" | "nativeSessionId" | "title"
>;
type Entry = {
  target: Target;
  refresh: () => Promise<unknown>;
  failed: boolean;
  saving?: Promise<void>;
};

// Only accepted conversations awaiting their ordinary local index write.
// The original Agent request and its contents are never part of a retry.
const pending = new Map<string, Entry>();
const listeners = new Set<() => void>();
function publish() {
  for (const listener of listeners) listener();
}

async function confirmed(target: Target): Promise<boolean> {
  // The backend may already have indexed an accepted prompt, even if a title
  // update failed. A matching persisted identity makes the conversation reachable.
  type ListedRow = IndexRow & { configurationUnavailable?: true };
  const rows = await invoke<ListedRow[]>("session_index_list");
  return rows.some(
    (row) =>
      !row.configurationUnavailable &&
      row.id === target.key &&
      row.agentId === target.agentId &&
      row.cwd === target.cwd &&
      row.nativeSessionId === target.nativeSessionId,
  );
}
function saveEntry(entry: Entry): Promise<void> {
  if (entry.saving) return entry.saving;
  const { target } = entry;
  const current = () => pending.get(target.key) === entry;
  entry.saving = (async () => {
    try {
      await invoke("session_touch", {
        agentId: target.agentId,
        cwd: target.cwd,
        sessionId: target.nativeSessionId,
        title: target.title,
        configOptions: null,
      });
    } catch {
      if (!current()) return;
      if (!(await confirmed(target).catch(() => false))) {
        if (!current()) return;
        entry.failed = true;
        throw new Error(SESSION_INDEX_SAVE.failed);
      }
    }
    if (current()) {
      pending.delete(target.key);
      void entry.refresh().catch(() => undefined);
    }
  })().finally(() => {
    entry.saving = undefined;
    publish();
  });
  return entry.saving;
}

export const acceptedSessionIndex = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  failed: (key: string) => pending.get(key)?.failed === true,
  hasPending: () => pending.size > 0,
  save(state: Target, refresh: Entry["refresh"]) {
    if (pending.has(state.key)) return;
    const { key, agentId, cwd, nativeSessionId, title } = state;
    const entry: Entry = {
      target: { key, agentId, cwd, nativeSessionId, title },
      refresh,
      failed: false,
    };
    pending.set(key, entry);
    void saveEntry(entry).catch(() => undefined);
  },
  retry(key: string): Promise<void> {
    const entry = pending.get(key);
    return entry ? saveEntry(entry) : Promise.resolve();
  },
  async flush() {
    while (pending.size)
      await Promise.all([...pending.values()].map(saveEntry));
  },
  forget(key: string) {
    if (pending.delete(key)) publish();
  },
};
