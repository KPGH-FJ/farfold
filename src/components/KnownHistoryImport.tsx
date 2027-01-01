import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { KnownHistoryReader } from "../runtime/known_history_import";
import type { IndexRow } from "../runtime/sessions";
import { IMPORT_STRINGS as S } from "../runtime/import_strings";
import { chooseDirectory } from "../runtime/dialogs";
import { renderHistoryPreviewBody } from "./HistoryPreviewBody";

export function KnownHistoryImport({
  reader,
  idDraft,
  canReadOfficial,
  findSaved,
  busy,
  initialCwd,
  footer,
  current,
  run,
  release,
  read,
  openExisting,
  add,
}: {
  reader: KnownHistoryReader;
  idDraft: { value: string };
  canReadOfficial: boolean;
  findSaved: (id: string) => IndexRow | undefined;
  busy: boolean;
  initialCwd: string | null;
  footer?: HTMLElement | null;
  current: () => boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  release: () => Promise<void>;
  read: (
    id: string,
    cwd: string,
    interested: () => boolean,
  ) => Promise<IndexRow | void>;
  openExisting: (row: IndexRow, interested: () => boolean) => Promise<void>;
  add: () => Promise<void>;
}) {
  const [id, setId] = useState(idDraft.value);
  // Only an explicitly chosen lookup folder is reused, never the app default.
  const [cwd, setCwd] = useState(initialCwd);
  const [existing, setExisting] = useState<IndexRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const lifetime = useRef({ alive: false });
  const primary = useRef<HTMLButtonElement>(null);
  const requestedId = id.trim();
  const preview = reader.preview;
  const joined = reader.state.saved;
  const saved = joined?.nativeSessionId === requestedId ? joined : null;
  const target = existing ?? saved;
  const localOnly = !canReadOfficial || !cwd;
  const blocked = !localOnly && reader.state.error === S.textOnlyHistory;
  useLayoutEffect(() => {
    const owner = { alive: true };
    lifetime.current = owner;
    return () => {
      owner.alive = false;
      reader.retire();
    };
  }, [reader]);
  useLayoutEffect(() => {
    if (target && !busy) primary.current?.focus();
  }, [target, busy, footer]);
  const interest = () => {
    const owner = lifetime.current;
    return () => owner.alive && current();
  };
  const lookup = () => {
    if (busy || !requestedId || blocked) return;
    const interested = interest();
    if (!interested()) return;
    if (localOnly) {
      try {
        const found = findSaved(requestedId);
        setExisting(found ?? null);
        setNotice(
          found
            ? null
            : canReadOfficial
              ? S.savedLookupNeedsFolder
              : S.savedLookupMiss,
        );
      } catch {
        setExisting(null);
        setNotice(S.savedUnavailable);
      }
      return;
    }
    void run(async () => {
      if (!interested()) return;
      setExisting(null);
      setNotice(null);
      await release();
      if (!interested()) return;
      reader.reset();
      const found = await read(requestedId, cwd, interested);
      if (found && interested()) setExisting(found);
    });
  };
  const action = target ? (
    <button
      type="button"
      ref={primary}
      className="btn btn-primary"
      disabled={busy}
      onClick={() => void openExisting(target, interest())}
    >
      {S.open}
    </button>
  ) : preview ? (
    <button
      type="button"
      className="btn btn-primary"
      disabled={busy}
      onClick={() => {
        const interested = interest();
        void run(async () => {
          if (interested()) await add();
        });
      }}
    >
      {S.knownAdd}
    </button>
  ) : (
    <button
      type="button"
      className="btn btn-primary"
      // Keep the initiating keyboard focus while WebKit is waiting for a read.
      disabled={!requestedId || blocked}
      aria-disabled={busy || undefined}
      style={busy ? { opacity: 0.55, cursor: "default" } : undefined}
      onMouseDown={(event) => {
        if (busy) event.preventDefault();
      }}
      onClick={lookup}
    >
      {localOnly ? S.savedLookup : S.knownRead}
    </button>
  );
  return (
    <div className="history-known-fields">
      <p>{canReadOfficial ? S.knownHint : S.savedLookupHint}</p>
      <label className="history-search">
        {S.knownId}
        <input
          aria-label={S.knownId}
          value={id}
          disabled={busy}
          autoComplete="off"
          onChange={(event) => {
            reader.reset();
            setExisting(null);
            setNotice(null);
            idDraft.value = event.target.value;
            setId(event.target.value);
          }}
        />
      </label>
      {canReadOfficial && (
        <div className="history-known-folder">
          <span>
            <strong>{S.knownFolder}</strong>
            <small title={cwd ?? undefined}>
              {cwd ?? S.knownFolderMissing}
            </small>
          </span>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => {
              const interested = interest();
              void run(async () => {
                if (!interested()) return;
                const next = await chooseDirectory(cwd ?? undefined);
                if (!next || !interested()) return;
                await release();
                if (interested()) {
                  reader.reset();
                  setExisting(null);
                  setNotice(null);
                  setCwd(next);
                }
              });
            }}
          >
            {S.chooseLocation}
          </button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {reader.state.error && <p role="alert">{reader.state.error}</p>}
      {saved && <p role="status">{S.knownAdded}</p>}
      {existing && (
        <div>
          <p role="status">{S.knownAlreadyAdded}</p>
          {existing.cwd !== cwd && (
            <p>
              {S.savedLocation}：{existing.cwd}
            </p>
          )}
        </div>
      )}
      {preview && (
        <div className="history-preview">
          <h3>{S.preview}</h3>
          {renderHistoryPreviewBody(preview)}
        </div>
      )}
      {footer ? createPortal(action, footer) : action}
    </div>
  );
}

export function renderHistoryImportModes({
  known,
  busy,
  onChange,
}: {
  known: boolean;
  busy: boolean;
  onChange: (known: boolean) => void;
}) {
  return (
    <div className="history-mode-switch">
      <button
        type="button"
        className="btn btn-ghost"
        aria-pressed={!known}
        disabled={busy}
        onClick={() => known && onChange(false)}
      >
        {S.directoryMode}
      </button>
      <button
        type="button"
        className="btn btn-ghost"
        aria-pressed={known}
        disabled={busy}
        onClick={() => !known && onChange(true)}
      >
        {S.knownTitle}
      </button>
    </div>
  );
}
