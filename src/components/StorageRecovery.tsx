import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { STRINGS } from "../runtime/strings";
import {
  storageFailureMessage,
  storageExportFailure,
  storageExportReceipt,
  storageIssueMessage,
  type StorageExportReceipt,
  type StorageRecoveryStatus,
} from "../runtime/storage_recovery";
import "./StorageRecovery.css";
import { StorageRestore } from "./StorageRestore";
import type { RestoreKey } from "../runtime/storage_restore";
import { StorageDatabaseRestore } from "./StorageDatabaseRestore";
import type { DatabaseStatus } from "../runtime/storage_database_restore";

const S = STRINGS.storageRecovery;

/** This page has no data reset action and does not mount editable surfaces. */
export function StorageRecovery({
  message,
  onRetry,
  restoreKeys = [],
  databaseRecovery = false,
  databaseStatus,
}: {
  message: string;
  onRetry: () => Promise<void>;
  restoreKeys?: readonly RestoreKey[];
  databaseRecovery?: boolean;
  databaseStatus?: DatabaseStatus | null;
}) {
  const [busy, setBusy] = useState<"retry" | "export" | "reveal" | null>(null);
  const actionPending = useRef(false);
  const [reviewingItems, setReviewingItems] = useState(false);
  const [reviewingDatabase, setReviewingDatabase] = useState(false);
  const restoring = reviewingItems || reviewingDatabase;
  const replacementPending =
    databaseStatus != null && databaseStatus.phase !== "released";
  const [partialPath, setPartialPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<StorageExportReceipt | null>(null);
  const run = async (action: "retry" | "export" | "reveal") => {
    if (
      actionPending.current ||
      restoring ||
      (action === "retry" && replacementPending)
    )
      return;
    actionPending.current = true;
    setBusy(action);
    setError(null);
    try {
      if (action === "retry") await onRetry();
      else if (action === "reveal") await invoke("storage_recovery_reveal");
      else {
        setReceipt(null);
        setPartialPath(null);
        const directory = await open({
          directory: true,
          multiple: false,
          title: S.chooseFolder,
        });
        if (typeof directory !== "string") return;
        const saved = storageExportReceipt(
          await invoke<unknown>("storage_recovery_export", { directory }),
        );
        if (saved) setReceipt(saved);
        else setError(S.exportUnconfirmed);
      }
    } catch (reason) {
      if (action === "export") {
        const failure = storageExportFailure(reason);
        setError(failure.message);
        setPartialPath(failure.partialPath);
      } else
        setError(
          storageFailureMessage(
            reason,
            action === "reveal" ? S.revealFailed : S.issues.unknown,
          ),
        );
    } finally {
      actionPending.current = false;
      setBusy(null);
    }
  };
  return (
    <main className="storage-recovery" aria-busy={busy !== null}>
      <section
        className="storage-recovery-card"
        aria-labelledby="storage-recovery-title"
      >
        <h1 id="storage-recovery-title">{S.title}</h1>
        <p role="alert">{message}</p>
        <p className="storage-recovery-note">{S.preserved}</p>
        <div className="storage-recovery-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null || restoring || replacementPending}
            onClick={() => void run("retry")}
          >
            {busy === "retry" ? S.checking : S.retry}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy !== null || restoring}
            onClick={() => void run("export")}
          >
            {busy === "export" ? S.exporting : S.export}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy !== null || restoring}
            onClick={() => void run("reveal")}
          >
            {S.reveal}
          </button>
        </div>
        <p className="storage-restore-boundary">{S.privacy}</p>
        {(restoreKeys.length > 0 || databaseRecovery) && (
          <div className="storage-recovery-options">
            {restoreKeys.length > 0 && (
              <StorageRestore
                keys={restoreKeys}
                disabled={
                  busy !== null || reviewingDatabase || replacementPending
                }
                onBlockChange={setReviewingItems}
              />
            )}
            {databaseRecovery && (
              <StorageDatabaseRestore
                initialStatus={databaseStatus}
                disabled={busy !== null || reviewingItems}
                onBlockChange={setReviewingDatabase}
              />
            )}
          </div>
        )}
        {receipt && (
          <div className="storage-recovery-receipt" role="status">
            <p>
              {receipt.kind === "snapshot" ? S.snapshotSaved : S.filesSaved}
            </p>
            <code>{receipt.path}</code>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {partialPath && (
          <div className="storage-recovery-receipt" role="status">
            <p>{S.partialSaved}</p>
            <code>{partialPath}</code>
          </div>
        )}
      </section>
    </main>
  );
}

async function readRecoveryStatus(
  command: "storage_recovery_status" | "storage_recovery_retry",
): Promise<StorageRecoveryStatus> {
  const status = await invoke<StorageRecoveryStatus | null>(command);
  if (
    !status ||
    typeof status.ready !== "boolean" ||
    typeof status.dataDirectory !== "string"
  )
    throw new Error(S.issues.unknown);
  return status;
}

export function StorageStartup({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<StorageRecoveryStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void readRecoveryStatus("storage_recovery_status").then(
      (value) => {
        if (active) setStatus(value);
      },
      () => {
        if (active) setError(S.issues.unknown);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  if (status?.ready === true) return children;
  if (!status && !error)
    return (
      <main className="storage-recovery">
        <p role="status">{S.loading}</p>
      </main>
    );
  return (
    <StorageRecovery
      message={error ?? storageIssueMessage(status?.issue?.kind ?? "unknown")}
      databaseRecovery={status?.databaseReplacementAvailable === true}
      databaseStatus={status?.databaseReplacement}
      onRetry={async () => {
        const next = await readRecoveryStatus("storage_recovery_retry");
        setStatus(next);
        setError(null);
      }}
    />
  );
}
