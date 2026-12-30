import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  composerDrafts,
  draftPersistence,
  type ComposerDraft,
} from "../runtime/drafts";
import {
  canSeparateDraft,
  cancelRetainedSend,
  retainedSend,
} from "../runtime/parallel_drafts";
import { threads } from "../runtime/sessions";
import { STRINGS } from "../runtime/strings";
import { REDESIGN as R } from "../runtime/redesign_strings";
import type { StartedConversationNavigation } from "./usePreparedComposerOwner";

// A receipt may arrive between replacing the editor and React unmounting it.
// Preserve the receipt on its own thread, without navigating the new editor.
export function useDraftNavigation(
  start: StartedConversationNavigation,
  replace?: () => void,
) {
  const replaced = useRef(false);
  const onStarted: StartedConversationNavigation = (...args) => {
    if (!replaced.current) start(...args);
  };
  const onNewDraft =
    replace &&
    (() => {
      if (replaced.current) return;
      replaced.current = true;
      replace();
    });
  return { onNewDraft, onStarted };
}

const interactionLocked = () => draftPersistence.snapshot().interactionLocked;

/** Keep full thread output out of the history subscriber. Only a change to
 * the actions offered on these exact drafts should redraw the rows. */
export function useRetainedDrafts(active: boolean, allowNew: boolean) {
  useSyncExternalStore(
    composerDrafts.subscribe,
    composerDrafts.revision,
    composerDrafts.revision,
  );
  const locked = useSyncExternalStore(
    draftPersistence.subscribe,
    interactionLocked,
    interactionLocked,
  );
  const saved = composerDrafts.preserved();
  const draft = composerDrafts.read("new");
  const canOpen = () =>
    active && allowNew && !locked && canSeparateDraft(draft);
  const requests = saved.filter(([, input]) => input.pendingConversation);
  const actions = () =>
    [canOpen(), ...requests.map(([, input]) => retainedSend(input))].join("|");
  useSyncExternalStore(threads.subscribe, actions, actions);

  const page = useRef({ active, allowNew });
  if (active !== page.current.active || allowNew !== page.current.allowNew)
    page.current = { active, allowNew };
  const origin = page.current;
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const current = () => mounted.current && active && page.current === origin;
  const canSeparate = () =>
    current() && composerDrafts.read("new") === draft && canOpen();

  // Several independent requests can be waiting. Closing the disclosure or
  // filtering the list must not drop an outstanding cancellation.
  const pending = useRef(new Set<ComposerDraft>());
  const [withdrawing, setWithdrawing] = useState(new Set<ComposerDraft>());
  const failed = useRef(new WeakSet<ComposerDraft>());
  async function withdraw(key: string, input: ComposerDraft) {
    if (
      !current() ||
      pending.current.has(input) ||
      !composerDrafts
        .preserved()
        .some(([id, saved]) => id === key && saved === input) ||
      retainedSend(input) !== "waiting" ||
      draftPersistence.snapshot().interactionLocked
    )
      return;
    pending.current.add(input);
    setWithdrawing(new Set(pending.current));
    failed.current.delete(input);
    try {
      await cancelRetainedSend(input);
    } catch {
      if (retainedSend(input) === "waiting") failed.current.add(input);
    } finally {
      pending.current.delete(input);
      if (mounted.current) setWithdrawing(new Set(pending.current));
    }
  }

  const phases = saved.map(([, input]) => retainedSend(input));
  const summary = (["waiting", "withdrawing", "confirming", "unknown"] as const)
    .flatMap((phase) => {
      const count = phases.filter((value) => value === phase).length;
      const label =
        phase === "unknown" ? R.retainedUnknownShort : STRINGS.compute[phase];
      return count ? [R.retainedCount(count, label)] : [];
    })
    .join(" · ");
  return {
    saved,
    draft,
    locked,
    current,
    canSeparate,
    withdraw,
    withdrawing,
    failed: failed.current,
    summary,
  };
}
