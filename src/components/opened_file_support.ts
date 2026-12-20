import { pptxFailure } from "../runtime/pptx_strings";
import { workbookFailure } from "../runtime/workbook_strings";
import { documentFailure } from "../runtime/document_strings";
import {
  visualFileKind,
  VISUAL_PREVIEW_STRINGS as V,
} from "../runtime/visual_preview";
import type { ReactNode } from "react";
import type { FileFeedbackLocation } from "./useOpenedFileFeedback";
import type { InlineReadingPositions } from "./reading_preferences";
import type { FileFeedbackDestination } from "../runtime/drafts";
import type { PreviewReadingPositionRef } from "../runtime/preview_reading_position";
import type { TextFeedbackSource } from "../runtime/text_feedback_range";
import type { TextBlockPreview as TextBlock } from "../runtime/text_block_preview";
import type { VisualPreview } from "../runtime/file_delivery";
import type { AttachmentPdfPreviewTarget } from "../runtime/attachment_search_source";
import type {
  DrawnPdfPreview,
  LoadedImagePreview,
  PdfPreviewCandidate,
  ImagePreviewCandidate,
} from "./visual_file_replacement";
import type {
  PreparedOfficePreview,
  WorkbookRefreshRecovery,
} from "../runtime/office_preview_prepare";
import type { VerifiedFile } from "../runtime/file_delivery";
import type { PreviewContentStatus } from "../runtime/preview_capture";
import { FILE_DELIVERY_STRINGS as D } from "../runtime/file_delivery_strings";
import {
  FILE_OPEN_STRINGS as S,
  withdrawnNotice,
} from "../runtime/file_open_strings";
import { TEXT_BLOCK_STRINGS as T } from "../runtime/text_block_strings";
import { textBlockFailure } from "../runtime/text_block_preview";
export function extension(name: string) {
  return name.toLowerCase().split(".").pop() ?? "";
}
export function isHtml(file: VerifiedFile) {
  return /\.html?$/i.test(file.name);
}
export function isWorkbook(file: VerifiedFile) {
  return /\.xlsx$/i.test(file.name);
}
export function isDocument(file: VerifiedFile) {
  return /\.docx$/i.test(file.name);
}
export function isPresentation(file: VerifiedFile) {
  return /\.pptx$/i.test(file.name);
}
export function isOfficePreview(file: VerifiedFile) {
  return isWorkbook(file) || isDocument(file) || isPresentation(file);
}

export function officeReadBusy(
  file: VerifiedFile,
  status: PreviewContentStatus | null,
) {
  return (
    status?.file === file &&
    ((isOfficePreview(file) && Boolean(status.readInFlight)) ||
      (isWorkbook(file) && status.state === "loading"))
  );
}
export function openFailureNotice(error: unknown): string {
  // Only the fixed read-check notices are safe to show. Never expose a raw
  // rejection, file path or OS error through this recovery view.
  const message = error instanceof Error ? error.message : error;
  if (error && typeof error === "object" && "code" in error)
    return error.code === "redirected"
      ? S.revisionNotices.redirected
      : T.failures[textBlockFailure(error)];
  return message === D.checkWaitExpired ||
    message === D.checkBusy ||
    message === D.unsupportedText ||
    message === S.selectedChanged ||
    message === S.revisionNotices.redirected
    ? message
    : S.failed;
}
export interface OpenedFileViewProps {
  feedbackDestination?: FileFeedbackDestination;
  onReviewDraft?: () => void;
  feedbackLocation?: FileFeedbackLocation;
  /** The original conversation owns unsent feedback, including after refresh. */
  threadKey: string;
  /** Exact local file selected by the user; never an inferred artifact body. */
  path: string;
  /** Verified target supplied by the delivery card's large-file handoff. */
  expectedFile?: VerifiedFile;
  selectedFile?: VerifiedFile;
  workingDirectory: string;
  active: boolean;
  /** Changes for an explicit new selection, including the same path in another task. */
  selectionKey?: string;
  /** Caller-owned current-file location, never an opinion or selection. */
  readingPosition?: PreviewReadingPositionRef;
  pdfSearchTarget?: AttachmentPdfPreviewTarget;
  onOpenHtml: (file: VerifiedFile) => void;
  headerActions?: ReactNode;
  fileNavigator?: ReactNode;
  inlinePositions?: InlineReadingPositions;
  onBack?: () => void;
}

export type OpenedFileOperation = {
  identity: string;
  kind?: "refresh" | "file-action";
  revoked?: boolean;
  valid?: () => boolean;
  parser?: AbortController;
  previewTarget?: VerifiedFile;
  fileAction?: { file: VerifiedFile; revoked: boolean };
};

export type OpenedView = {
  identity: string;
  phase: "loading" | "ready" | "failed" | "paused";
  file?: VerifiedFile;
  withdrawnFile?: VerifiedFile;
  text?: string;
  textSource?: TextFeedbackSource | null;
  block?: TextBlock;
  visual?: VisualPreview;
  drawnPdf?: DrawnPdfPreview;
  pdfCandidate?: PdfPreviewCandidate;
  loadedImage?: LoadedImagePreview;
  imageCandidate?: ImagePreviewCandidate;
  pdfSearchTarget?: AttachmentPdfPreviewTarget;
  office?: PreparedOfficePreview;
  workbookRecovery?: WorkbookRefreshRecovery;
  note?: string;
  actionNote?: string;
  pending?: boolean;
  textCheckPaused?: boolean;
};

export function awaitingTextReceipt(view: OpenedView) {
  return view.phase === "loading" || view.phase === "paused"
    ? view.withdrawnFile
    : undefined;
}

/** The inline native read returns fixed messages rather than revision codes. */
export function inlineReadFailureCode(message: unknown) {
  switch (message) {
    case "文件位置无效，请重新选择":
    case "文件不在当前工作文件夹中":
      return "redirected";
    case "此位置不是普通文件":
      return "notFile";
    case "文件或位置已变化，请重新检查":
      return "changing";
    case "文件已无法读取，请检查位置和访问权限":
      return "unreadable";
    case "无法完成文件操作，请重试":
      return "unavailable";
  }
}

// A failed file action or hidden retry can leave only a withdrawn receipt.
export function previewRevisionTarget(view: OpenedView) {
  const file = view.file ?? view.withdrawnFile;
  return file &&
    (isOfficePreview(file) || visualFileKind(file.name) || isHtml(file))
    ? file
    : undefined;
}

export function loadingPreview(
  identity: string,
  withdrawnFile?: VerifiedFile,
): OpenedView {
  return { identity, phase: "loading", withdrawnFile };
}

export function openFailureDetails(error: unknown, inlineRead: boolean) {
  const failureMessage = error instanceof Error ? error.message : error;
  const code =
    error && typeof error === "object" && "code" in error
      ? error.code
      : inlineRead
        ? inlineReadFailureCode(failureMessage)
        : undefined;
  return { code, failureMessage };
}

export function busyPreview(view: OpenedView): OpenedView {
  return { ...view, pending: false, textCheckPaused: true, note: D.checkBusy };
}

export function previewWithdrawal(
  code: unknown,
  message: unknown,
  verified: boolean,
) {
  if (verified) {
    const readCode =
      code === "changed"
        ? "changing"
        : (code ?? inlineReadFailureCode(message));
    return withdrawnNotice(readCode);
  }
  // A redirect rejects the new path before reading. It cannot establish
  // that the original file is still accessible.
  if (code === "pending" || message === D.checkWaitExpired)
    return D.checkWaitExpired;
  if (code === "tooLarge") return V.limit;
  return withdrawnNotice(code) ?? S.withdrawn.unavailable;
}

export function retainedPreviewNotice(
  error: unknown,
  file: VerifiedFile,
  automatic: boolean,
) {
  const message = error instanceof Error ? error.message : error;
  const detail = isDocument(file)
    ? documentFailure(error)
    : isPresentation(file)
      ? pptxFailure(error)
      : isWorkbook(file)
        ? workbookFailure(error)
        : typeof message === "string" &&
            Object.values(V).includes(message as never)
          ? message
          : undefined;
  // The monitor already announces failure for an automatic replacement.
  return automatic
    ? detail
    : [S.revisionNotices.refreshFailed, detail].filter(Boolean).join(" ");
}
