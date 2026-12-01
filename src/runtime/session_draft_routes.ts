import type { OpenInput } from "./session_open_input";
import type { ThreadState } from "./session_types";
import { closeStaleDraft } from "./session_draft_cleanup";
import { STRINGS } from "./strings";

/** Program preferences apply only to a new ordinary draft. */
export class SessionDraftRoutes {
  private revisions = new Map<string, number>();
  private changes = new Map<string, Promise<void>>();
  private owners = new WeakMap<ThreadState, number>();

  constructor(
    private threads: ReadonlyMap<string, ThreadState>,
    private forget: (draft: ThreadState) => void,
    private changed: () => void,
  ) {}

  private revision(agentId: string) {
    return this.revisions.get(agentId) ?? 0;
  }

  opening(input: OpenInput): number | undefined {
    if (
      input.nativeSessionId ||
      input.draftScope ||
      (input.openPurpose && input.openPurpose !== "conversation")
    )
      return undefined;
    return this.revision(input.agentId);
  }

  pending(agentId: string): Promise<void> | undefined {
    return this.changes.get(agentId);
  }

  bind(state: ThreadState, revision: number | undefined) {
    if (revision !== undefined && state.identity === "draft")
      this.owners.set(state, revision);
    if (this.stale(state)) {
      // An old open can finish after the preference has been saved.
      void closeStaleDraft(state, () => {});
      throw new Error(STRINGS.repair.reconnectFailed);
    }
  }

  private stale(state: ThreadState): boolean {
    const owned = this.owners.get(state);
    return (
      state.identity === "draft" &&
      owned !== undefined &&
      owned !== this.revision(state.agentId)
    );
  }

  canUse = (state: ThreadState): boolean => !this.stale(state);

  pendingFor = (state: ThreadState): Promise<void> | undefined =>
    state.identity === "draft" && this.owners.has(state)
      ? this.pending(state.agentId)
      : undefined;

  change = (
    agentId: string,
    select: () => Promise<boolean | null | undefined>,
  ): Promise<void> => {
    const change = Promise.resolve(this.pending(agentId)).then(async () => {
      if ((await select()) === false) return;
      this.revisions.set(agentId, this.revision(agentId) + 1);
      for (const draft of this.threads.values())
        if (draft.agentId === agentId && this.stale(draft)) {
          draft.draftRouteChanged = true;
          void closeStaleDraft(draft, () => this.forget(draft));
        }
      this.changed();
    });
    const settled = change.then(
      () => undefined,
      () => undefined,
    );
    this.changes.set(agentId, settled);
    void settled.then(() => {
      if (this.pending(agentId) === settled) this.changes.delete(agentId);
    });
    return change;
  };
}
