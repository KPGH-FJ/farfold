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
import { FILE_OPEN_STRINGS as S } from "../runtime/file_open_strings";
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
