import type { ReactNode } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { fileDelivery, type VerifiedFile } from "../runtime/file_delivery";
import { revealFileInFolder } from "../runtime/reveal_file_in_folder";
import { fileBasename } from "../runtime/file_paths";
import { FILE_COPY_STRINGS as C } from "../runtime/file_copy_strings";
import { copyStartFailureCode } from "../runtime/file_copy_types";
import { fileCopyJobs } from "../runtime/file_copy_jobs";
import { FILE_OPEN_STRINGS as S } from "../runtime/file_open_strings";
import { TEXT_BLOCK_STRINGS as T } from "../runtime/text_block_strings";

type PreviewControl = { disabled: boolean; onClick: () => void };

type OpenedFileHeaderProps = {
  path: string;
  file?: VerifiedFile;
  phase: "loading" | "ready" | "failed" | "paused";
  pending?: boolean;
  note?: string;
  disabled: boolean;
  headerActions?: ReactNode;
  onBack?: () => void;
  openHtml?: () => void;
  refresh?: PreviewControl;
  feedback?: PreviewControl & { open: boolean };
  act: (
    action: (
      file: VerifiedFile,
      valid: () => boolean,
    ) => Promise<string | null>,
  ) => Promise<void>;
  actOnLocation?: (reveal: boolean) => Promise<void>;
  retry?: PreviewControl;
};

export function renderOpenedFileHeader({
  path,
  file,
  phase,
  pending,
  note,
  disabled,
  headerActions,
  onBack,
  openHtml,
  refresh,
  feedback,
  act,
  actOnLocation,
  retry,
}: OpenedFileHeaderProps) {
  return (
    <>
      <div className="a-head">
        <span className="a-title artifact-file-name" title={path}>
          {file?.name || fileBasename(path)}
        </span>
        <div className="ac-actions">
          {onBack && (
            <button type="button" className="btn btn-text" onClick={onBack}>
              {S.back}
            </button>
          )}
          {headerActions}
        </div>
      </div>
      <div className="artifact-provenance">
        <details>
          <summary>{S.location}</summary>
          <p style={{ overflowWrap: "anywhere" }}>
            {file?.resolvedPath ?? path}
          </p>
        </details>
        <div className="ac-actions" style={{ flexWrap: "wrap" }}>
          {file && (
            <>
              {openHtml && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={disabled}
                  onClick={openHtml}
                >
                  {S.openHtml}
                </button>
              )}
              {refresh && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={refresh.disabled}
                  onClick={refresh.onClick}
                >
                  {S.refresh}
                </button>
              )}
              {feedback && (
                <button
                  type="button"
                  className="btn btn-text"
                  disabled={feedback.disabled}
                  aria-expanded={feedback.open}
                  onClick={feedback.onClick}
                >
                  {S.feedback}
                </button>
              )}
              <button
                type="button"
                className="btn btn-text"
                disabled={disabled}
                onClick={() =>
                  void act(async (value) => {
                    await fileDelivery.open(value);
                    return S.opened;
                  })
                }
              >
                {S.open}
              </button>
              <button
                type="button"
                className="btn btn-text"
                disabled={disabled}
                onClick={() =>
                  void act(async (value) => {
                    return (await revealFileInFolder(value)) ?? S.revealed;
                  })
                }
              >
                {S.reveal}
              </button>
              <button
                type="button"
                className="btn btn-text"
                disabled={disabled}
                onClick={() =>
                  void act(async (value, valid) => {
                    const destination = await save({
                      title: T.saveTitle,
                      defaultPath: value.name,
                    });
                    if (!valid() || !destination) return null;
                    try {
                      await fileCopyJobs.begin(value, destination);
                    } catch (error) {
                      return C.failures[
                        copyStartFailureCode(error) ?? "unavailable"
                      ];
                    }
                    return null;
                  })
                }
              >
                {T.save}
              </button>
            </>
          )}
          {actOnLocation && (
            <>
              <button
                type="button"
                className="btn btn-text"
                disabled={disabled}
                onClick={() => void actOnLocation(false)}
              >
                {T.openLocation}
              </button>
              <button
                type="button"
                className="btn btn-text"
                disabled={disabled}
                onClick={() => void actOnLocation(true)}
              >
                {T.revealLocation}
              </button>
            </>
          )}
          {retry && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={retry.disabled}
              onClick={retry.onClick}
            >
              {S.retry}
            </button>
          )}
        </div>
        {(phase !== "ready" || note || pending) && (
          <p role="status">
            {phase === "loading"
              ? S.loading
              : pending
                ? S.pending
                : phase === "paused"
                  ? S.paused
                  : note}
          </p>
        )}
      </div>
      {actOnLocation && (
        <p className="artifact-provenance">{T.locationScope}</p>
      )}
    </>
  );
}
