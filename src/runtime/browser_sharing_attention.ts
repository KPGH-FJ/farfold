/** Volatile browser attention. Neither page contents nor the choice leave the controller. */
export class BrowserSharingAttention {
  private readonly entries = new Map<
    string,
    { owner: object; requestId: string; responded?: boolean }
  >();
  private readonly listeners = new Set<(taskKey: string) => void>();

  subscribe = (listener: (taskKey: string) => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  pendingRequestId = (taskKey: string): string | null =>
    this.entries.get(taskKey)?.requestId ?? null;

  needsReminder(taskKey: string, requestId: string): boolean {
    const entry = this.entries.get(taskKey);
    return entry?.requestId === requestId && !entry.responded;
  }

  // The user acted. Keep the send guard until the service confirms the outcome.
  responded(owner: object, taskKey: string, requestId: string) {
    const entry = this.entries.get(taskKey);
    if (
      entry?.owner !== owner ||
      entry.requestId !== requestId ||
      entry.responded
    )
      return;
    entry.responded = true;
    this.changed(taskKey);
  }

  /** Controller-owned publishing; an old cleanup cannot remove a newer owner. */
  update(owner: object, taskKey: string, requestId: string | null) {
    if (!taskKey) return;
    if (!requestId) {
      this.release(owner, taskKey);
      return;
    }
    const previous = this.entries.get(taskKey);
    if (previous?.owner === owner && previous.requestId === requestId) return;
    this.entries.set(taskKey, { owner, requestId });
    if (previous?.requestId !== requestId) this.changed(taskKey);
  }
  release(owner: object, taskKey: string) {
    if (this.entries.get(taskKey)?.owner !== owner) return;
    this.entries.delete(taskKey);
    this.changed(taskKey);
  }
  private changed(taskKey: string) {
    this.listeners.forEach((listener) => listener(taskKey));
  }
}

export const browserSharingAttention = new BrowserSharingAttention();
