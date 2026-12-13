import { useSyncExternalStore } from "react";
import { composerDrafts, type DraftAttachment } from "./drafts";
import { AudioSourceError } from "./audio_source_error";
import { DocumentSourceError } from "./document_source_error";
import { DraftAttachmentCheckError } from "./draft_attachments";
import { watchDraftSave } from "./draft_save_notice";
import { draftPersistence } from "./draft_storage";
import { STRINGS } from "./strings";
import { toUiNotice, type UiNotice } from "./ui_error";

// An editor can unmount while files are being read. A retry takes ownership
// of the same chips. A newly added file never inherits a prior path's error.
type FileCheck = {
  key: string;
  context: string;
  generation: number;
  notice: UiNotice | null;
};
const checks = new WeakMap<DraftAttachment, FileCheck>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  listeners.forEach((listener) => listener());
}

export function useFileCheckNotice(
  key: string,
  context: string,
  attachments: readonly DraftAttachment[],
) {
  const read = () => {
    for (const attachment of attachments) {
      const check = checks.get(attachment);
      if (
        check?.notice &&
        check.key === key &&
        check.context === context &&
        check.generation === composerDrafts.generation(key)
      )
        return check.notice;
    }
    return null;
  };
  return useSyncExternalStore(subscribe, read, read);
}

export function beginFileChecks(
  key: string,
  context: string,
  attachments: readonly DraftAttachment[],
) {
  const generation = composerDrafts.generation(key);
  const clear = attachments.some((file) => checks.get(file)?.notice);
  const pending = attachments.map((file) => {
    const check: FileCheck = { key, context, generation, notice: null };
    checks.set(file, check);
    return check;
  });
  if (clear) notify();
  const current = () =>
    attachments.every((file, i) => checks.get(file) === pending[i]);
  function report(error: unknown) {
    let index: number;
    if (
      error instanceof DocumentSourceError ||
      error instanceof AudioSourceError
    ) {
      // Only the exact reviewed content failed. A new chip may reuse its ID.
      index = attachments.indexOf(error.attachment);
    } else if (
      error instanceof DraftAttachmentCheckError &&
      error.attachmentId
    ) {
      index = attachments.findIndex((file) => file.id === error.attachmentId);
    } else return false;
    if (index < 0) return false;
    if (current()) {
      pending[index].notice = toUiNotice(error, STRINGS.repair.sendFailed);
      notify();
    }
    return true;
  }
  return { current, report };
}

// Only a verified selection may carry a notice through preview and approval.
// Applying a new source revokes the old read. Keep its existing explanation
// until that revision is durable, even if the original editor goes away.
export function continueFileCheck(
  previous: DraftAttachment,
  next: DraftAttachment,
) {
  const check = checks.get(previous);
  if (check) checks.set(next, check);
  return next;
}
export function approvedFileCheck(
  key: string,
  original: DraftAttachment,
  applied: DraftAttachment,
) {
  const check = checks.get(original);
  if (
    !check ||
    check.key !== key ||
    check.generation !== composerDrafts.generation(key)
  )
    return;
  checks.delete(original);
  if (!check.notice || checks.get(applied) !== check) return;
  if (
    applied.kind === "audio"
      ? !applied.localAudio || applied.localAudio === original.localAudio
      : !applied.documentText?.local ||
        applied.documentText === original.documentText
  )
    return;
  watchDraftSave(
    draftPersistence.revision(),
    () => {
      const draft = composerDrafts.read(key);
      return (
        composerDrafts.generation(key) === check.generation &&
        !draft.sendPending &&
        !draft.pendingConversation &&
        draft.attachments.some(
          (file) =>
            checks.get(file) === check &&
            file.documentText === applied.documentText &&
            file.localAudio === applied.localAudio &&
            file.data === applied.data,
        )
      );
    },
    () => {
      check.notice = null;
      notify();
    },
  ).check();
}
