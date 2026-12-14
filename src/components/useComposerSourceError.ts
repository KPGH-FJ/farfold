import {
  AudioSourceError,
  resolvedAudioSourceNotice,
  type AudioSourceConfirmation,
  type AudioSourceNotice,
} from "../runtime/audio_source_error";
import { useEffect, useRef, useState } from "react";
import { composerDrafts, type DraftAttachment } from "../runtime/drafts";
import { DraftAttachmentCheckError } from "../runtime/draft_attachments";
import { DraftSaveError } from "../runtime/draft_storage";
import {
  draftTextSaveOwner,
  watchDraftSave,
} from "../runtime/draft_save_notice";
import {
  DocumentSourceError,
  resolvedDocumentSourceNotice,
  type DocumentSourceConfirmation,
  type DocumentSourceNotice,
} from "../runtime/document_source_error";
import { toUiNotice, type UiNotice } from "../runtime/ui_error";
import { STRINGS } from "../runtime/strings";
import { useFileCheckNotice } from "../runtime/draft_file_checks";

type ImageImportNotice = {
  draftKey: string;
  errorContext: string;
  generation: number;
  id: string;
  message: string;
};
type DraftSourceNotice = { generation: number } & (
  | ({ kind: "document" } & DocumentSourceNotice)
  | ({ kind: "audio" } & AudioSourceNotice)
);

/** A notice belongs to its failed input, independently of editable draft text. */
export function useComposerSourceError(
  draftKey: string,
  errorContext: string,
  attachments: readonly DraftAttachment[],
) {
  const fileNotice = useFileCheckNotice(draftKey, errorContext, attachments);
  const [sendError, updateError] = useState<UiNotice | null>(null);
  const [imageImportNotices, setImageImportNotices] = useState<
    ImageImportNotice[]
  >([]);
  const generation = composerDrafts.generation(draftKey);
  const source = useRef<DraftSourceNotice | null>(null);
  const save = useRef<ReturnType<typeof watchDraftSave> | null>(null);
  const context = useRef({ draftKey, errorContext });
  context.current = { draftKey, errorContext };
  const setSendError = (notice: UiNotice | null) => {
    save.current?.retire();
    save.current = null;
    source.current = null;
    updateError(notice);
  };
  useEffect(() => {
    setSendError(null);
    setImageImportNotices([]);
    return () => {
      save.current?.retire();
      save.current = null;
    };
  }, [draftKey, errorContext]);
  const failedSource = source.current;
  const sourceRetired =
    failedSource !== null &&
    (failedSource.draftKey !== draftKey ||
      failedSource.errorContext !== errorContext ||
      failedSource.generation !== generation ||
      !attachments.some(({ id }) => id === failedSource.error.attachmentId));
  useEffect(() => {
    if (sourceRetired && failedSource === source.current) setSendError(null);
  }, [failedSource, sourceRetired]);
  return {
    sendError: sourceRetired ? null : (sendError ?? fileNotice),
    setSendError,
    imageImportMessage: imageImportNotices.find(
      (notice) =>
        notice.draftKey === draftKey &&
        notice.errorContext === errorContext &&
        notice.generation === generation &&
        attachments.some(
          (attachment) =>
            attachment.id === notice.id &&
            (attachment.kind === "image" ||
              attachment.imageClassificationFailed),
        ),
    )?.message,
    reportImport(message: string, failedImageId?: string) {
      const current = context.current;
      if (
        current.draftKey !== draftKey ||
        current.errorContext !== errorContext ||
        composerDrafts.generation(draftKey) !== generation
      )
        return;
      if (failedImageId === undefined) {
        setSendError({ message });
        return;
      }
      const live = new Set(
        composerDrafts.read(draftKey).attachments.map(({ id }) => id),
      );
      if (!live.has(failedImageId)) return;
      setImageImportNotices((previous) => [
        { draftKey, errorContext, generation, id: failedImageId, message },
        ...previous.filter(
          (notice) => notice.id !== failedImageId && live.has(notice.id),
        ),
      ]);
    },
    setSendFailure(error: unknown) {
      save.current?.retire();
      save.current = null;
      const owner = { draftKey, errorContext, generation };
      if (error instanceof AudioSourceError)
        source.current = { ...owner, kind: "audio", error };
      else if (error instanceof DocumentSourceError)
        source.current = { ...owner, kind: "document", error };
      else if (
        error instanceof DraftAttachmentCheckError &&
        error.attachmentId
      ) {
        const attachment = attachments.find(
          (item) => item.id === error.attachmentId,
        );
        source.current = attachment
          ? {
              ...owner,
              kind: "document",
              error: {
                attachment,
                attachmentId: attachment.id,
                previous: undefined,
              },
            }
          : null;
      } else source.current = null;
      updateError(toUiNotice(error, STRINGS.repair.sendFailed));
      if (error instanceof DraftSaveError) {
        const notice = watchDraftSave(
          error.revision,
          draftTextSaveOwner(
            draftKey,
            () =>
              context.current.draftKey === draftKey &&
              context.current.errorContext === errorContext,
          ),
          () => {
            if (save.current === notice) setSendError(null);
          },
        );
        save.current = notice;
        notice.check();
      }
    },
    audioSaved(confirmation: AudioSourceConfirmation) {
      const current = context.current;
      if (
        resolvedAudioSourceNotice(
          source.current?.kind === "audio" ? source.current : null,
          current.draftKey,
          current.errorContext,
          confirmation,
          composerDrafts.read(current.draftKey),
        )
      )
        setSendError(null);
    },
    documentSaved(confirmation: DocumentSourceConfirmation) {
      const current = context.current;
      if (
        resolvedDocumentSourceNotice(
          source.current?.kind === "document" ? source.current : null,
          current.draftKey,
          current.errorContext,
          confirmation,
          composerDrafts.read(current.draftKey),
        )
      )
        setSendError(null);
    },
  };
}
