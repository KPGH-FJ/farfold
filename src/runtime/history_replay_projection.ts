import { finishHistoryPrefix } from "./history_replay";
import {
  hasReadableMessages,
  sameOfficialAttachment,
} from "./message_attachments";
import {
  pushRaw,
  retainObservedReplies,
  wasObservedMessage,
} from "./session_projection";
import {
  historyProjectionFailure,
  requireReadableProjectedHistory,
} from "./session_recovery";
import type { OpenResult } from "./session_open_types";
import type { ThreadItem, ThreadState } from "./session_types";
import { isProgramStatusNotification } from "./program_status";
import { isMessageUsageNotification } from "./message_usage";
import { STRINGS } from "./strings";
import {
  applyHistoryToolSupplement,
  boundedHistoryToolSupplement,
  isOwnedHistoryToolSupplement,
} from "./history_tool_supplement";

export type HistoryProjectionPhase = "history" | "following";
type ProjectionOutcome = "consumed" | "discarded";

type MessageItem = Extract<ThreadItem, { kind: "user" | "agent" }>;
type ReadMessage = Pick<MessageItem, "kind" | "messageId" | "text"> & {
  attachments: NonNullable<MessageItem["attachments"]>;
};

function isReadMessage(item: ThreadItem): item is MessageItem {
  return (
    (item.kind === "user" || item.kind === "agent") && wasObservedMessage(item)
  );
}
type Project = (
  state: ThreadState,
  event: unknown,
  phase: HistoryProjectionPhase,
) => void;

/** One private view, projected as delivery arrives and transferred on success.
 * The caller supplies the existing reducer and an already known session owner;
 * this object neither guesses a child identity nor retains a raw replay list.
 * A final loaded view can still be large: this removes duplicate staging, not
 * the product's complete history, and is not an RSS limit. */
export class HistoryReplayProjection {
  private owned: ThreadState | undefined;
  private marked = false;
  private readable = false;
  private replyOnly = false;
  private historyMessages: ReadMessage[] = [];
  private hasHistoryContent = false;
  private failed = false;
  private failure: unknown;
  private supplemented = false;
  private supplementData: unknown;

  constructor(
    state: ThreadState,
    private readonly token: string,
    private readonly apply: Project,
    private readonly current: () => boolean = () => true,
  ) {
    this.owned = state;
  }

  /** Metadata can be merged into this same owner before publication. A caller
   * must not insert it into the live map until its original open is accepted. */
  get state(): ThreadState | undefined {
    return this.owned;
  }

  get complete(): boolean {
    return this.marked;
  }

  get readablePrefix(): boolean {
    return this.readable;
  }

  get replyOnlyPrefix(): boolean {
    return this.replyOnly;
  }

  includesPreviouslyReadMessages(items: readonly ThreadItem[]): boolean {
    const expected = items
      .filter(isReadMessage)
      .filter((item) => hasReadableMessages([item]));
    if (!expected.length) return true;
    let matched = 0;
    for (const candidate of this.historyMessages) {
      let textOffset = 0;
      let attachmentOffset = 0;
      while (matched < expected.length) {
        const previous = expected[matched];
        if (
          candidate.kind !== previous.kind ||
          (previous.messageId && candidate.messageId !== previous.messageId)
        )
          break;
        // Match displayed rows in order across replay fragments.
        const textStart = candidate.text.indexOf(previous.text, textOffset);
        if (textStart < 0) break;
        let nextAttachment = attachmentOffset;
        for (const attachment of previous.attachments ?? []) {
          const position = candidate.attachments.findIndex(
            (item, index) =>
              index >= nextAttachment &&
              sameOfficialAttachment(attachment, item),
          );
          if (position < 0) {
            nextAttachment = -1;
            break;
          }
          nextAttachment = position + 1;
        }
        if (nextAttachment < 0) break;
        textOffset = textStart + previous.text.length;
        attachmentOffset = nextAttachment;
        matched++;
      }
      if (matched === expected.length) return true;
    }
    return false;
  }

  get phase(): HistoryProjectionPhase {
    return this.marked ? "following" : "history";
  }

  /** Only the cold-open owner calls this; preview/search retain their scope. */
  supplement(event: unknown): boolean {
    const state = this.owned;
    if (
      !state ||
      !this.current() ||
      this.marked ||
      this.failed ||
      this.supplemented
    )
      return false;
    if (!isOwnedHistoryToolSupplement(state, event, this.token)) return false;
    // One bounded local result is consumed at the original prefix barrier, so
    // intervening official updates participate in exact text/tool matching.
    this.supplementData = boundedHistoryToolSupplement(event);
    this.supplemented = true;
    return true;
  }

  push(event: unknown): ProjectionOutcome {
    const state = this.owned;
    if (!state || !this.current()) return "discarded";
    // Temporary live receipts never enter even an already-failed raw replay.
    if (isProgramStatusNotification(event)) return "consumed";
    if (this.failed) {
      if (isMessageUsageNotification(event)) return "consumed";
      pushRaw(state, event);
      return "consumed";
    }
    try {
      this.apply(state, event, this.phase);
      return "consumed";
    } catch (error) {
      // Keep the first actual local conversion failure for the original open.
      // Continue receiving raw bytes so the same queue's completion/control
      // receipts can arrive. This private view can never pass requireReadable;
      // consumed means raw ownership, not a successful history projection.
      this.failed = true;
      this.failure = error;
      pushRaw(state, event);
      return "consumed";
    }
  }

  /** The entrypoint validates the control's exact shape and ownership first.
   * A repeated marker cannot admit following text or zero its observed time. */
  mark(token: string, trackMessagePrefix = false): boolean {
    const state = this.owned;
    if (!state || !this.current() || token !== this.token) return false;
    if (!this.marked) {
      if (!this.failed && this.supplementData !== undefined) {
        const original = state.items;
        applyHistoryToolSupplement(state, this.supplementData, this.token);
        // The supplement can split observed text into new display rows.
        if (
          original !== state.items &&
          original.every(
            (item) => item.kind !== "agent" || wasObservedMessage(item),
          )
        )
          retainObservedReplies(state.items);
      }
      this.supplementData = undefined;
      const hasReadableUser = hasReadableMessages(state.items, "user");
      this.readable =
        hasReadableUser || hasReadableMessages(state.items, "agent");
      this.replyOnly = this.readable && !hasReadableUser;
      this.hasHistoryContent = Boolean(
        state.items.length ||
        state.pendingPermissions.length ||
        state.pendingElicitations.length,
      );
      finishHistoryPrefix(state);
      if (trackMessagePrefix) {
        // Following chunks can mutate the displayed row.
        let previous: ReadMessage | undefined;
        for (const item of state.items) {
          if (
            (item.kind === "user" || item.kind === "agent") &&
            previous?.kind !== item.kind
          )
            previous = undefined;
          if (!isReadMessage(item)) continue;
          const { kind, messageId, text, attachments = [] } = item;
          if (previous && previous.messageId === messageId) {
            previous.text += text;
            previous.attachments = [...previous.attachments, ...attachments];
          } else {
            previous = { kind, messageId, text, attachments };
            this.historyMessages.push(previous);
          }
        }
      }
      this.marked = true;
    }
    return true;
  }

  /** A preview may expose a complete empty snapshot without adopting it.
   * Missing markers/loss retain their original precedence over conversion. */
  requireComplete(agentId: string, result: OpenResult, lost: boolean): void {
    this.requireOwner();
    requireReadableProjectedHistory(agentId, result, this.marked, true, lost);
    if (this.failed) {
      if (this.failure instanceof TypeError)
        throw historyProjectionFailure(agentId, result, this.failure);
      throw this.failure;
    }
  }

  /** Read only the actually projected state and the original marker facts.
   * Caller-owned loss remains independent of a conversion exception. */
  requireReadable(
    agentId: string,
    result: OpenResult,
    lost: boolean,
    allowConfirmedEmpty = false,
  ): void {
    this.requireComplete(agentId, result, lost);
    const confirmedEmpty = result.historyEmptyConfirmed === true;
    if (confirmedEmpty && this.hasHistoryContent)
      throw historyProjectionFailure(
        agentId,
        result,
        new TypeError(
          "Confirmed empty history conflicts with replayed content",
        ),
      );
    requireReadableProjectedHistory(
      agentId,
      result,
      this.marked,
      // Only the owning open can allow the current backend fact. It must not
      // replace previous content; preview/import rules stay intact. Following
      // live events remain independent of the completed historical prefix.
      this.readable || (allowConfirmedEmpty && confirmedEmpty),
      false,
    );
  }

  /** Transfer the exact object; never recreate or copy its items. Completeness
   * and metadata acceptance belong to the entrypoint's existing contract. */
  take(): ThreadState {
    const state = this.requireOwner();
    if (this.failed) throw this.failure;
    this.clear();
    return state;
  }

  clear(): void {
    this.owned = undefined;
    this.historyMessages = [];
    this.supplementData = undefined;
    this.failure = undefined;
    this.failed = false;
  }

  private requireOwner(): ThreadState {
    if (!this.owned || !this.current())
      throw new Error(STRINGS.repair.reconnectFailed);
    return this.owned;
  }
}
