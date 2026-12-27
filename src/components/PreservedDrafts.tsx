import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CaretRightIcon } from "@phosphor-icons/react";
import {
  composerDrafts,
  fileFeedbackDrafts,
  retainedLegacyWork,
} from "../runtime/drafts";
import { REDESIGN as R } from "../runtime/redesign_strings";
import { UnavailableOwnerFileFeedback } from "./FileFeedbackDrafts";
import { RetainedLegacyWork } from "./RetainedLegacyWork";
import "./PreservedDrafts.css";

export function PreservedDrafts({
  onRestore,
  availableFeedbackOwners,
}: {
  onRestore: (key: string) => Promise<void>;
  availableFeedbackOwners?: ReadonlySet<string>;
}) {
  useSyncExternalStore(
    composerDrafts.subscribe,
    composerDrafts.revision,
    composerDrafts.revision,
  );
  const saved = composerDrafts.preserved();
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [restored, setRestored] = useState<{
    previous: string | null;
    retained: boolean;
  } | null>(null);
  const [showPrevious, setShowPrevious] = useState(false);
  const pending = useRef(false);
  const history = useRef<HTMLDetailsElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(
    null,
  );
  const retained = availableFeedbackOwners
    ? fileFeedbackDrafts.withoutAvailableOwner(availableFeedbackOwners)
    : [];
  const feedback = retained.length ? (
    <UnavailableOwnerFileFeedback entries={retained} />
  ) : null;
  const legacy = availableFeedbackOwners
    ? retainedLegacyWork(availableFeedbackOwners)
    : [];
  useEffect(() => {
    if (!showPrevious || !expanded) return;
    (previous.current ?? search.current)?.focus();
    setShowPrevious(false);
  }, [showPrevious, expanded]);
  const result = restored && (
    <div className="draft-history-result">
      <span role="status">{R.draftRestored}</span>
      {restored.retained && saved.length > 0 && (
        <button
          type="button"
          className="btn btn-text"
          onClick={() => {
            if (!history.current) return;
            history.current.open = true;
            setExpanded(true);
            setQuery("");
            setShowPrevious(true);
          }}
        >
          {restored.previous ? R.viewPreviousDraft : R.viewPreservedDrafts}
        </button>
      )}
    </div>
  );
  if (!saved.length)
    return (
      (feedback || result || legacy.length > 0) && (
        <div className="draft-history">
          {result}
          {feedback}
          <RetainedLegacyWork entries={legacy} />
        </div>
      )
    );

  const terms = query
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const visible = terms.length
    ? saved.filter(([, draft]) => {
        const text = [
          draft.text,
          draft.savedChoice?.cwd || R.noFolder,
          ...draft.attachments.map((attachment) => attachment.name),
        ]
          .join(" ")
          .normalize("NFKC")
          .toLocaleLowerCase();
        return terms.every((term) => text.includes(term));
      })
    : saved;
  return (
    <div className="draft-history">
      <details
        className="draft-history-disclosure"
        ref={history}
        onToggle={(event) => {
          if (event.target === event.currentTarget)
            setExpanded(event.currentTarget.open);
        }}
      >
        <summary>
          <CaretRightIcon size={12} aria-hidden="true" />
          {R.savedDrafts(saved.length)}
        </summary>
        {expanded && (
          <div className="draft-history-content">
            {feedback}
            <input
              ref={search}
              type="search"
              aria-label={R.searchSavedDrafts}
              placeholder={R.searchSavedDrafts}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            <p className="draft-history-note">{R.savedDraftHint}</p>
            {visible.length === 0 && <p role="status">{R.noMatchingDraft}</p>}
            <ul>
              {visible.map(([key, draft]) => {
                const label =
                  draft.text.trim().slice(0, 60) ||
                  (draft.attachments.length
                    ? R.attachmentCount(draft.attachments.length)
                    : "未填写正文的草稿");
                return (
                  <li key={key}>
                    <div>
                      <strong>{label}</strong>
                      <small>
                        {draft.savedChoice?.cwd || R.noFolder}
                        {draft.text.trim() && draft.attachments.length > 0
                          ? ` · ${R.attachmentCount(draft.attachments.length)}`
                          : null}
                      </small>
                      {error?.key === key && (
                        <p role="alert">{error.message}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn btn-text"
                      ref={restored?.previous === key ? previous : undefined}
                      aria-label={
                        busy === key ? undefined : R.restoreNamedDraft(label)
                      }
                      disabled={busy !== null}
                      onClick={async () => {
                        if (
                          pending.current ||
                          !composerDrafts.canRestorePreserved(key, draft)
                        )
                          return;
                        const group = history.current;
                        const trigger = group?.ownerDocument.activeElement;
                        const initiatedHere =
                          !!trigger && group?.contains(trigger);
                        const original = composerDrafts.read("new");
                        const hadDraft = composerDrafts.hasContent("new");
                        const oldKeys = new Set(
                          composerDrafts.preserved().map(([id]) => id),
                        );
                        pending.current = true;
                        setBusy(key);
                        setError(null);
                        try {
                          await onRestore(key);
                          const active = composerDrafts.read("new");
                          if (
                            active === original ||
                            active.text !== draft.text ||
                            active.attachments.length !==
                              draft.attachments.length ||
                            active.attachments.some(
                              (attachment, index) =>
                                attachment.id !== draft.attachments[index]?.id,
                            )
                          )
                            return;
                          const added = hadDraft
                            ? composerDrafts
                                .preserved()
                                .filter(([id]) => !oldKeys.has(id))
                            : [];
                          setRestored({
                            previous: added.length === 1 ? added[0][0] : null,
                            retained: hadDraft,
                          });
                          if (
                            initiatedHere &&
                            group?.open &&
                            history.current === group
                          ) {
                            const active = group.ownerDocument.activeElement;
                            if (
                              active === trigger ||
                              (!trigger.isConnected &&
                                active === group.ownerDocument.body)
                            ) {
                              group.open = false;
                              group
                                .querySelector("summary")
                                ?.focus({ preventScroll: true });
                            }
                          }
                        } catch (reason) {
                          setError({
                            key,
                            message:
                              reason instanceof Error
                                ? reason.message
                                : R.saveFailed,
                          });
                        } finally {
                          pending.current = false;
                          setBusy(null);
                        }
                      }}
                    >
                      {busy === key ? R.restoringDraft : R.restoreDraft}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </details>
      {result}
      <RetainedLegacyWork entries={legacy} />
    </div>
  );
}
