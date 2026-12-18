import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { FileArtifact } from "../runtime/artifact_view";
import {
  fileDelivery,
  type OpenFilePreview,
  type TextPreview,
  type VerifiedFile,
} from "../runtime/file_delivery";
import { revealFileInFolder } from "../runtime/reveal_file_in_folder";
import { FILE_COPY_STRINGS as C } from "../runtime/file_copy_strings";
import { copyStartFailureCode } from "../runtime/file_copy_types";
import { fileCopyJobs } from "../runtime/file_copy_jobs";
import { FileCopyJobsStatus } from "./FileCopyJobsStatus";
import { TEXT_BLOCK_STRINGS as T } from "../runtime/text_block_strings";
import { FILE_DELIVERY_STRINGS as S } from "../runtime/file_delivery_strings";
import {
  MAX_INLINE_TEXT_BYTES,
  supportsTextFilePreview,
} from "../runtime/text_block_preview";
import {
  isAbsoluteFilePath,
  relativeVerifiedFilePath,
} from "../runtime/file_paths";

export interface FileDeliveryActionsProps {
  card: FileArtifact;
  toolsOpen?: boolean;
  workingDirectory: string;
  active?: boolean;
  /** Changes with the original thread, reported revision, path and status. */
  identity: string;
  onOpenHtml?: (file: VerifiedFile) => void;
  onOpenFile?: OpenFilePreview;
}

/** Arguments to write/edit tools are not evidence of a reported output file. */
export function reportedArtifactPath(card: FileArtifact): string | null {
  return card.source === "diff" &&
    card.status === "completed" &&
    card.path.trim()
    ? card.path
    : null;
}

/** The keyed scope also invalidates a dialog that finishes after switching files. */
export function FileDeliveryActions(props: FileDeliveryActionsProps) {
  return <FileDeliveryControls key={props.identity} {...props} />;
}

export function FileDeliveryControls({
  card,
  toolsOpen = true,
  workingDirectory,
  active = true,
  onOpenHtml,
  onOpenFile,
}: FileDeliveryActionsProps) {
  const candidate = reportedArtifactPath(card);
  const [selected, setSelected] = useState<string | null>(null);
  const currentSelection = useRef(selected);
  const [file, setVerified] = useState<VerifiedFile | null>(null);
  const currentFile = useRef<VerifiedFile | null>(null);
  const setFile = (next: VerifiedFile | null) => {
    currentFile.current = next;
    setVerified(next);
  };
  const [preview, setPreview] = useState<TextPreview | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const sequence = useRef(0);
  const busy = useRef<number | null>(null);
  const mounted = useRef(true);
  const activeRef = useRef(active);
  activeRef.current = active;
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      sequence.current += 1;
      busy.current = null;
    };
  }, []);
  useEffect(() => {
    // Hide/deactivate does not unmount the retained conversation. Invalidate
    // its pending dialog even if the user returns before that dialog finishes.
    // Keep busy until the original action settles: a submitted backend action
    // has not been cancelled just because this page is no longer active.
    if (!active) sequence.current += 1;
  }, [active]);

  const current = (token: number) =>
    mounted.current &&
    activeRef.current &&
    sequence.current === token &&
    busy.current === token;

  const run = async (
    label: string,
    action: (token: number) => Promise<void>,
  ) => {
    // The ref closes the interval before React publishes the disabled buttons.
    if (busy.current !== null || !mounted.current || !activeRef.current) return;
    const token = ++sequence.current;
    busy.current = token;
    setPending(label);
    setError(null);
    setResult(null);
    try {
      await action(token);
    } catch (cause) {
      if (mounted.current && busy.current === token) {
        // Includes changed/missing files: a previous receipt cannot authorize
        // another open, copy or read after an operation reports failure.
        setFile(null);
        setPreview(null);
        if (current(token)) setError(`${S.failed} ${String(cause)}`);
      }
    } finally {
      if (mounted.current && busy.current === token) {
        busy.current = null;
        setPending(null);
      }
    }
  };

  const ownsSelection = () =>
    currentSelection.current === selected && currentFile.current === file;
  const verify = () => {
    if (!ownsSelection()) return;
    return run(S.checking, async (token) => {
      setFile(null);
      setPreview(null);
      const path = selected ?? candidate;
      if (!path || !workingDirectory.trim()) throw new Error(S.missingRoot);
      const next = selected
        ? await fileDelivery.inspectSelected(path)
        : await fileDelivery.inspect(workingDirectory, path);
      if (current(token)) setFile(next);
    });
  };
  const choose = () =>
    run(S.choosePending, async (token) => {
      const path = await open({
        title: S.chooseTitle,
        multiple: false,
        directory: false,
        defaultPath: workingDirectory,
      });
      // No inspect after cancellation, a changed selection or an unmounted view.
      if (!current(token) || typeof path !== "string") return;
      currentSelection.current = path;
      setSelected(path);
      setFile(null);
      setPreview(null);
      const next = await fileDelivery.inspectSelected(path);
      if (current(token)) setFile(next);
    });

  const actOnFile = (
    action: (value: VerifiedFile) => Promise<string | void>,
    message: string,
  ) => {
    if (!file || currentFile.current !== file) return;
    const value = file;
    return run(S.deliveryPending, async (token) => {
      const outcome = await action(value);
      if (current(token)) setResult(outcome ?? message);
    });
  };

  const copy = () => {
    if (!file || currentFile.current !== file) return;
    const value = file;
    return run(S.deliveryPending, async (token) => {
      const destination = await save({
        title: T.saveTitle,
        defaultPath: value.name,
      });
      if (!current(token) || !destination) return;
      try {
        await fileCopyJobs.begin(value, destination);
      } catch (error) {
        const code = copyStartFailureCode(error);
        if (code !== "busy" && code !== "destinationBusy") throw error;
        if (current(token)) setError(C.failures[code]);
      }
    });
  };

  const exportText = () =>
    run(S.deliveryPending, async (token) => {
      const text = card.newText;
      const destination = await save({
        title: S.snapshotTitle,
        defaultPath: S.snapshotName,
      }).catch(() => {
        if (current(token)) setError(S.snapshotDestinationFailed);
        return null;
      });
      if (!current(token) || !destination) return;
      // A text export checks its destination without reading the verified source.
      const receipt = await fileDelivery
        .exportText(text, destination)
        .catch((cause: unknown) => {
          if (current(token))
            setError(
              typeof cause === "string" && cause.trim()
                ? cause
                : S.snapshotUnconfirmed,
            );
          return null;
        });
      if (receipt && current(token)) setResult(S.exported(receipt.destination));
    });

  const inline = file !== null && file.size <= MAX_INLINE_TEXT_BYTES;
  const panePath =
    !inline &&
    file &&
    supportsTextFilePreview(file.name) &&
    (selected
      ? isAbsoluteFilePath(file.resolvedPath)
        ? file.resolvedPath
        : null
      : candidate && relativeVerifiedFilePath(file.root, file.resolvedPath));
  const read = () => {
    if (!file || currentFile.current !== file) return;
    if (!inline) {
      if (
        panePath &&
        mounted.current &&
        activeRef.current &&
        busy.current === null
      )
        onOpenFile?.(panePath, { expectedFile: file });
      return;
    }
    const value = file;
    return run(S.readPending, async (token) => {
      const next = await fileDelivery
        .readText(value)
        .catch((error: unknown) => {
          // Decoding happens only after the complete file and version are verified.
          if (
            error === S.unsupportedText ||
            (error &&
              typeof error === "object" &&
              "code" in error &&
              error.code === "unsupportedInlineText")
          ) {
            if (current(token)) {
              setPreview(null);
              setError(S.unsupportedText);
            }
            return null;
          }
          throw error;
        });
      if (!next || !current(token)) return;
      // A read receipt must describe the exact version that the user confirmed.
      if (
        next.file.version !== value.version ||
        next.file.resolvedPath !== value.resolvedPath ||
        next.file.sha256 !== value.sha256
      )
        throw new Error(S.failed);
      setPreview(next);
    });
  };

  const htmlFile = file && /\.html?$/i.test(file.name);
  const disabled = !active || pending !== null;
  return (
    <section
      className="artifact-provenance artifact-inline-delivery"
      aria-label={S.label}
    >
      <span hidden={!toolsOpen}>
        {file
          ? S.verified(file.name, file.size)
          : selected
            ? S.selectedCandidate
            : candidate
              ? S.candidate
              : S.noCandidate}
      </span>
      {file && (
        <details hidden={!toolsOpen}>
          <summary>{S.location}</summary>
          <p style={{ overflowWrap: "anywhere" }}>{file.resolvedPath}</p>
          <p>{selected ? S.selectedOrigin : S.reportedOrigin}</p>
        </details>
      )}
      <div
        className="ac-actions file-delivery-actions"
        role="group"
        aria-label="磁盘文件"
        hidden={!toolsOpen}
        style={{ flexWrap: "wrap" }}
      >
        {candidate && !selected && onOpenFile && !file && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={disabled}
            onClick={() => {
              if (
                ownsSelection() &&
                mounted.current &&
                activeRef.current &&
                busy.current === null
              )
                onOpenFile(candidate);
            }}
          >
            {S.open}
          </button>
        )}
        {(candidate || selected) && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={disabled || !workingDirectory.trim()}
            onClick={() => void verify()}
          >
            {file ? S.inspectAgain : S.inspect}
          </button>
        )}
        {file && (
          <>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={disabled}
              onClick={() => {
                if (
                  currentFile.current !== file ||
                  !mounted.current ||
                  !activeRef.current ||
                  busy.current !== null
                )
                  return;
                if (htmlFile && onOpenHtml) onOpenHtml(file);
                else if (onOpenFile)
                  onOpenFile(file.resolvedPath, { selectedFile: file });
                else void actOnFile(fileDelivery.open, S.opened);
              }}
            >
              {htmlFile && onOpenHtml ? S.openHtml : S.open}
            </button>
            <details className="file-delivery-more">
              <summary>更多磁盘文件操作</summary>
              <div className="ac-actions">
                <button
                  type="button"
                  className="btn btn-text"
                  disabled={disabled}
                  onClick={() => void actOnFile(revealFileInFolder, S.revealed)}
                >
                  {S.reveal}
                </button>
                <button
                  type="button"
                  className="btn btn-text"
                  disabled={disabled}
                  onClick={() => void copy()}
                >
                  {T.save}
                </button>
                {(inline || (panePath && onOpenFile)) && (
                  <button
                    type="button"
                    className="btn btn-text"
                    disabled={disabled}
                    onClick={() => void read()}
                  >
                    {S.current}
                  </button>
                )}
              </div>
            </details>
          </>
        )}
        <button
          type="button"
          className="btn btn-text"
          disabled={disabled}
          onClick={() => void choose()}
        >
          {S.choose}
        </button>
      </div>
      <div
        className="ac-actions file-delivery-actions"
        role="group"
        aria-label="Agent 报告"
        hidden={!toolsOpen}
      >
        <button
          type="button"
          className="btn btn-text"
          disabled={disabled}
          title={S.snapshotNote}
          onClick={() => void exportText()}
        >
          {S.snapshot}
        </button>
      </div>
      {pending && <span role="status">{pending}</span>}
      {error && (
        <span role="alert" className="failed">
          {error}
        </span>
      )}
      {result && (
        <span role="status" style={{ overflowWrap: "anywhere" }}>
          {result}
        </span>
      )}
      {file && <FileCopyJobsStatus file={file} active={active} />}
      {preview && (
        <details open>
          <summary>{S.currentTitle}</summary>
          <p>{S.currentNote}</p>
          <pre
            style={{
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              maxHeight: 240,
              overflow: "auto",
              color: "var(--ink)",
              fontSize: 11,
            }}
          >
            {preview.text}
          </pre>
        </details>
      )}
    </section>
  );
}
