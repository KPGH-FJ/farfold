import { useLayoutEffect, useRef, useState } from "react";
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
  useLayoutEffect(() => {
    const owner = { alive: true };
    lifetime.current = owner;
    return () => {
      owner.alive = false;
      reader.retire();
    };
  }, [reader]);
  const interest = () => {
    const owner = lifetime.current;
    return () => owner.alive && current();
  };
  const preview = reader.preview;
  const localOnly = !canReadOfficial || !cwd;
  return (
    <div>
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
        <p>
          {S.knownFolder}：{cwd ?? S.knownFolderMissing}
        </p>
      )}
      <div className="history-search">
        {canReadOfficial && (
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
                  setExisting(null);
                  setNotice(null);
                  setCwd(next);
                }
              });
            }}
          >
            {S.chooseLocation}
          </button>
        )}
        <button
          type="button"
          className="btn btn-ghost"
          // Native disabling drops the initiating keyboard focus in WebKit.
          // Retain this anchor while busy; the action remains guarded below.
          disabled={!id.trim()}
          aria-disabled={busy || undefined}
          style={busy ? { opacity: 0.55, cursor: "default" } : undefined}
          onMouseDown={(event) => {
            if (busy) event.preventDefault();
          }}
          onClick={() => {
            if (busy) return;
            const interested = interest();
            if (!interested()) return;
            if (localOnly) {
              try {
                const saved = findSaved(id.trim());
                setExisting(saved ?? null);
                setNotice(
                  saved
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
              const saved = await read(id.trim(), cwd, interested);
              if (saved && interested()) setExisting(saved);
            });
          }}
        >
          {localOnly ? S.savedLookup : S.knownRead}
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {reader.state.error && <p role="alert">{reader.state.error}</p>}
      {reader.state.saved?.nativeSessionId === id.trim() && (
        <p role="status">{S.knownAdded}</p>
      )}
      {existing && (
        <div>
          <p role="status">{S.knownAlreadyAdded}</p>
          {existing.cwd !== cwd && (
            <p>
              {S.savedLocation}：{existing.cwd}
            </p>
          )}
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => void openExisting(existing, interest())}
          >
            {S.open}
          </button>
        </div>
      )}
      {preview && (
        <div className="history-preview">
          <h3>{S.preview}</h3>
          {renderHistoryPreviewBody(preview)}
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
        </div>
      )}
    </div>
  );
}
