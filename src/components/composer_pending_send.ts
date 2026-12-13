import { useSyncExternalStore } from "react";
import { composerDrafts, type ComposerDraft } from "../runtime/drafts";

// Only the current in-memory writer may release this draft's pending flag.
// Ordinary edits retain it; a new send or replaced draft revokes the old writer.
const owners = new Map<string, object>();

export function beginComposerPendingSend(key: string): () => boolean {
  const owner = {};
  const generation = composerDrafts.generation(key);
  owners.set(key, owner);
  composerDrafts.update(key, (draft) => ({ ...draft, sendPending: true }));
  return () => {
    if (owners.get(key) !== owner) return false;
    owners.delete(key);
    if (composerDrafts.generation(key) !== generation) return false;
    const draft = composerDrafts.read(key);
    if (!draft.sendPending || draft.pendingConversation) return false;
    composerDrafts.update(key, (current) => ({
      ...current,
      sendPending: false,
    }));
    return true;
  };
}

// The original editor can unmount during a send. Keep the explanation with
// that exact draft only, without storing the model, payload or a retry.
const settingsChecks = new WeakMap<
  ComposerDraft,
  { context: string; changed: boolean }
>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useSendConfigNotice(input: ComposerDraft, context: string) {
  const read = () => {
    const check = settingsChecks.get(input);
    return check?.context === context && check.changed;
  };
  return useSyncExternalStore(subscribe, read, read);
}
export function beginSendConfigCheck(input: ComposerDraft, context: string) {
  const prior = settingsChecks.get(input);
  const check = { context, changed: false };
  settingsChecks.set(input, check);
  if (prior?.changed) listeners.forEach((notify) => notify());
  return (retained: ComposerDraft) => {
    if (settingsChecks.get(input) !== check) return;
    check.changed = true;
    settingsChecks.set(retained, check);
    listeners.forEach((notify) => notify());
  };
}
