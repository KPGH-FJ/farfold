import { invoke } from "@tauri-apps/api/core";
import { archiveActivity } from "./archive_activity";
import {
  ZERO_SEND_STRINGS as S,
  validConversationText,
} from "./conversation_access";
import { composerDrafts, draftPersistence, type ComposerDraft } from "./drafts";
import { canSendConversationText, type PromptAdmission } from "./queue";
import { applyTurnEnd, nextItemId } from "./session_projection";
import type { PromptBlock, ThreadState } from "./session_types";
import { captureSubmissionStop } from "./stop_confirmation";

interface DraftSource {
  key: string;
  value: ComposerDraft;
}

/** The Composer's explicit action owns this attempt until an official result. */
export async function sendConversationText(
  state: ThreadState,
  blocks: readonly PromptBlock[],
  draft: DraftSource,
  current: () => boolean,
  emit: () => void,
  receiveSourceEvent: (event: unknown) => void,
): Promise<PromptAdmission> {
  const access = state.conversationAccess;
  const permit = access?.shortText?.permit;
  const connectionId = state.connectionId;
  const text = blocks[0]?.type === "text" ? blocks[0].text : undefined;
  const draftMatches = () =>
    draft.key === `session:${state.key}` &&
    composerDrafts.read(draft.key) === draft.value &&
    draft.value.text.trim() === text &&
    !draft.value.attachments.length;
  if (
    !access ||
    !permit ||
    !connectionId ||
    !canSendConversationText(state) ||
    !current() ||
    !draftMatches() ||
    blocks.length !== 1 ||
    !text ||
    !validConversationText(text)
  )
    throw new Error(S.sendingUnavailable);

  state.submitting = true;
  const interrupted = draftPersistence.captureInteractionInterruption();
  const stopped = captureSubmissionStop(state);
  emit();
  let completed = false;
  try {
    try {
      await archiveActivity.begin(state.key);
    } catch {
      throw new Error(S.shortTextRejected);
    }
    if (
      !current() ||
      !draftMatches() ||
      interrupted() ||
      stopped() ||
      state.connectionId !== connectionId ||
      state.connectionLost ||
      state.reconnecting ||
      !state.workEnabled
    )
      throw new Error(S.shortTextRejected);
    const unknown = () => {
      if (
        current() &&
        state.connectionId === connectionId &&
        !state.connectionLost
      ) {
        state.roundItemBase = state.items.length;
        applyTurnEnd(state, {});
      }
      return new Error(S.shortTextUnknown);
    };
    delete access.shortText;
    const result = await invoke<unknown>("session_codex_short_text", {
      agentId: state.agentId,
      cwd: state.cwd,
      sessionId: state.nativeSessionId,
      connectionId,
      permit,
      text,
    }).catch(() => {
      throw unknown();
    });
    if (!result || typeof result !== "object" || !("status" in result))
      throw unknown();
    if (result.status === "rejected") {
      if (
        current() &&
        state.connectionId === connectionId &&
        !state.connectionLost
      ) {
        delete access.receipt;
        state.openError = S.shortTextRecheck;
      }
      throw new Error(S.shortTextRejected);
    }
    if (
      result.status !== "completed" ||
      !("sessionId" in result) ||
      result.sessionId !== state.nativeSessionId ||
      !("turnId" in result) ||
      typeof result.turnId !== "string" ||
      !result.turnId.trim() ||
      !("reply" in result) ||
      typeof result.reply !== "string" ||
      !result.reply.trim()
    )
      throw unknown();
    const sourceEvents = "sourceEvents" in result ? result.sourceEvents : [];
    if (!Array.isArray(sourceEvents)) throw unknown();
    if (
      !current() ||
      state.connectionId !== connectionId ||
      state.connectionLost
    )
      throw new Error(S.shortTextUnknown);
    for (const event of sourceEvents) {
      receiveSourceEvent({
        kind: "notification",
        method: "_farfold/session/native_event",
        params: { sessionId: result.sessionId, event },
      });
    }
    state.items.push({
      kind: "user",
      id: nextItemId(),
      text,
      attachments: [],
      streaming: false,
      time: Date.now(),
    });
    state.roundItemBase = state.items.length;
    state.items.push({
      kind: "agent",
      id: nextItemId(),
      text: result.reply,
      streaming: false,
      time: Date.now(),
    });
    applyTurnEnd(state, { stopReason: "end_turn" });
    completed = true;
    return { status: "accepted" };
  } finally {
    state.submitting = false;
    if (current()) emit();
    if (completed)
      void archiveActivity.finish(state.key).catch(() => undefined);
  }
}
