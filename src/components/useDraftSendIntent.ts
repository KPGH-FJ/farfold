import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { captureDraftConfiguration } from "../runtime/config_check";
import { draftPersistence, type ComposerDraft } from "../runtime/drafts";
import type { PromptBlock } from "../runtime/sessions";
import type { ThreadState } from "../runtime/session_types";
type DraftInput = Pick<ComposerDraft, "text" | "attachments">;

function sameDraftInput(first: DraftInput, second: DraftInput): boolean {
  // The composer replaces its attachment array when content changes. An
  // unrelated save flag may replace the draft while retaining its input.
  return first.text === second.text && first.attachments === second.attachments;
}

export interface DraftSendIntent {
  from: string;
  to: string | null;
  selection?: string;
  input: DraftInput;
  prepareAfterSave?: boolean;
  interrupted: () => boolean;
}

interface DraftSendView {
  pending: MutableRefObject<DraftSendIntent | null>;
  pair: string;
  cwd: string | null;
  selection?: string;
  policyReady?: boolean;
  automatic?: boolean;
  active: boolean;
  ready: boolean;
  prepared?: Pick<ThreadState, "connectionId"> | null;
  configurationCheckRequired?: boolean;
  error: boolean;
  draft: ComposerDraft;
  requireCurrent: () => void;
  retireLocation: () => void;
  prepare: () => void;
  send: (
    blocks: PromptBlock[],
    submitted: ComposerDraft,
  ) => Promise<void | false>;
  pickProject: (onPick: (selection: string) => boolean) => Promise<boolean>;
  requestSend: () => void;
  onWait?: () => void;
  folderCancelled: (value: boolean) => void;
}

// Preparation and Composer consume the request in separate renders. Only the
// exact draft and connection that became ready may receive that request.
export function usePreparedSend(
  view: Omit<DraftSendView, "requestSend" | "prepared"> & {
    prepared: ThreadState | null;
  },
) {
  const { draft, prepared, pair, selection } = view;
  const connectionId = prepared?.connectionId;
  const waiting = view.pending.current;
  const configurationCurrent =
    view.ready && waiting
      ? prepared
        ? captureDraftConfiguration(prepared)
        : view.automatic
          ? () => true
          : undefined
      : undefined;
  const [request, setRequest] = useState<{
    id: number;
    draft: ComposerDraft;
    prepared: ThreadState | null;
    configurationCurrent: () => boolean;
    interrupted: () => boolean;
    connectionId: typeof connectionId;
    pair: string;
    selection?: string;
  } | null>(null);
  const current =
    request &&
    view.active &&
    view.ready &&
    !view.error &&
    request.draft === draft &&
    request.prepared === prepared &&
    request.connectionId === connectionId &&
    request.pair === pair &&
    request.selection === selection &&
    !request.interrupted() &&
    request.configurationCurrent();
  useEffect(() => {
    if (request && !current) setRequest(null);
  }, [request, current]);
  const [, refresh] = useState(0);
  const sendOrPickFolder = useDraftSendIntent({
    ...view,
    onWait: () => refresh((value) => value + 1),
    requestSend: () => {
      if (
        (!prepared && !view.automatic) ||
        !waiting ||
        waiting.interrupted() ||
        !configurationCurrent?.()
      )
        return;
      setRequest((previous) => ({
        id: (previous?.id ?? 0) + 1,
        draft,
        prepared,
        connectionId,
        pair,
        selection,
        configurationCurrent,
        interrupted: waiting.interrupted,
      }));
    },
  });
  // This is still an editor-only intent. An older button cannot withdraw a
  // newer request, or cancel once ownership has moved to the executor.
  const preparing =
    !!waiting &&
    view.pending.current === waiting &&
    !draft.sendPending &&
    !!view.cwd &&
    !view.ready &&
    waiting.selection === selection &&
    (waiting.to === null || waiting.to === pair) &&
    sameDraftInput(waiting.input, draft);
  const withdraw = () => {
    if (!preparing || view.pending.current !== waiting) return false;
    view.pending.current = null;
    refresh((value) => value + 1);
    return true;
  };
  return {
    sendOrPickFolder,
    sendRequest: current ? request.id : 0,
    preparing,
    withdraw,
  };
}

/** A first send waits for the same draft's explicit preparation exactly once. */
export function useDraftSendIntent(view: DraftSendView) {
  const {
    pending,
    pair,
    cwd,
    selection,
    policyReady = true,
    active,
    ready,
    error,
    draft,
    requireCurrent,
    requestSend,
    folderCancelled,
  } = view;
  const latest = useRef(view);
  latest.current = view;
  const connectionId = view.prepared?.connectionId;
  const { text, attachments } = draft;
  if (!active || error || pending.current?.interrupted())
    pending.current = null;
  useEffect(() => {
    const armed = pending.current;
    if (!armed) return;
    if (armed.selection !== selection) {
      pending.current = null;
      return;
    }
    if (armed.to === null) {
      // The first policy read resolves the selected folder's canonical path.
      // Once bound, any further change of that target cancels the send.
      if (!cwd) {
        if (pair !== armed.from) pending.current = null;
      } else if (policyReady) armed.to = pair;
      return;
    }
    if (armed.to !== pair) pending.current = null;
  }, [pending, pair, cwd, selection, policyReady]);
  useEffect(() => {
    if (pending.current && !sameDraftInput(pending.current.input, draft))
      pending.current = null;
  }, [pending, text, attachments]);
  useEffect(() => {
    const armed = pending.current;
    if (!armed?.prepareAfterSave || draft.sendPending || (cwd && !policyReady))
      return;
    armed.prepareAfterSave = false;
    if (active && !error && !ready && armed.to === pair) view.prepare();
  }, [pending, draft, active, error, ready, pair, cwd, policyReady]);
  useEffect(() => {
    folderCancelled(false);
  }, [pair, text, attachments]);
  useEffect(() => {
    const armed = pending.current;
    if (
      !active ||
      !armed?.to ||
      armed.to !== pair ||
      !ready ||
      draft.sendPending ||
      draft.pendingConversation
    )
      return;
    pending.current = null;
    requestSend();
  }, [
    pending,
    active,
    ready,
    pair,
    draft.sendPending,
    draft.pendingConversation,
  ]);

  return async (
    blocks: PromptBlock[],
    submitted: ComposerDraft,
  ): Promise<boolean> => {
    // The original owner must still be current; never forward to a new pair.
    requireCurrent();
    const current = latest.current;
    current.requireCurrent();
    if (
      view.selection !== current.selection ||
      view.ready !== current.ready ||
      view.prepared !== current.prepared ||
      connectionId !== current.prepared?.connectionId
    )
      return false;
    if (
      current.error ||
      !sameDraftInput(submitted, current.draft) ||
      view.configurationCheckRequired ||
      current.configurationCheckRequired
    )
      return false;
    current.retireLocation();
    pending.current = null;
    if (current.cwd && current.ready)
      return (await current.send(blocks, submitted)) !== false;
    const armed: DraftSendIntent = {
      interrupted: draftPersistence.captureInteractionInterruption(),
      from: pair,
      to: current.cwd && current.policyReady !== false ? pair : null,
      selection: current.selection,
      input: { text: submitted.text, attachments: submitted.attachments },
    };
    pending.current = armed;
    current.onWait?.();
    if (current.cwd) {
      // The transient send marker disables ordinary preparation. Starting a
      // timer with that render's eligibility check would invalidate it as
      // soon as the editor releases the marker.
      if (submitted.sendPending || current.policyReady === false)
        armed.prepareAfterSave = true;
      else current.prepare();
      return false;
    }
    // The picker starts preparation on success. Starting it here would
    // invalidate the open picker when the draft revision changes.
    const picked = await current.pickProject((choice) => {
      if (pending.current !== armed || armed.interrupted()) return false;
      armed.selection = choice;
      return true;
    });
    if (!picked && pending.current === armed && armed.to === null) {
      pending.current = null;
      current.folderCancelled(true);
    }
    // Nothing was sent: keep the original input while waiting or after cancel.
    return false;
  };
}
