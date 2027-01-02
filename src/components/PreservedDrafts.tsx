import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AgentCardModel } from "../runtime/agents";
import { CaretRightIcon } from "@phosphor-icons/react";
import {
  composerDrafts,
  draftPersistence,
  type ComposerDraft,
  fileFeedbackDrafts,
  retainedLegacyWork,
} from "../runtime/drafts";
import { useRetainedDrafts, useRetainedLabels } from "./useRetainedDrafts";
import { retainedSend, separateDraft } from "../runtime/parallel_drafts";
import { STRINGS } from "../runtime/strings";
import { REDESIGN as R } from "../runtime/redesign_strings";
import { UnavailableOwnerFileFeedback } from "./FileFeedbackDrafts";
import { RetainedLegacyWork } from "./RetainedLegacyWork";
import "./PreservedDrafts.css";

export function PreservedDrafts({
  active = true,
  agents = [],
  onFocusEditor,
  onNewDraft,
  onRestore,
  availableFeedbackOwners,
}: {
  active?: boolean;
  agents?: AgentCardModel[];
  onFocusEditor?: () => void;
  onNewDraft?: () => void;
  onRestore: (key: string) => Promise<void>;
  availableFeedbackOwners?: ReadonlySet<string>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const controls = useRetainedDrafts(active, !!onNewDraft);
  const { saved, draft: editor } = controls;
  const describe = useRetainedLabels(active && expanded, saved, agents);
  const [busy, setBusy] = useState<string | null>(null);
  const [restored, setRestored] = useState<{
    previous: string | null;
    retained: boolean;
  } | null>(null);
  const [showPrevious, setShowPrevious] = useState(false);
  const pending = useRef(false);
  const history = useRef<HTMLDetailsElement>(null);
  const focused = useRef<{
    control: HTMLElement;
    current: () => boolean;
  } | null>(null);
  useLayoutEffect(() => {
    const owner = focused.current;
    if (!owner || owner.control.isConnected) return;
    focused.current = null;
    const doc = owner.control.ownerDocument;
    if (
      !owner.current() ||
      doc.activeElement !== doc.body ||
      doc.hasFocus?.() === false
    )
      return;
    if (!saved.length) onFocusEditor?.();
    else
      history.current?.querySelector("summary")?.focus({ preventScroll: true });
  }, [saved, active, onFocusEditor]);
  const search = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<{
    key: string;
    draft: ComposerDraft;
    message: string;
  } | null>(null);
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
    if (!showPrevious) return;
    if (expanded && active) (previous.current ?? search.current)?.focus();
    setShowPrevious(false);
  }, [showPrevious, expanded, active]);
  const result = restored && (
    <div className="draft-history-result">
      <span role="status">{R.draftRestored}</span>
      {restored.retained && saved.length > 0 && (
        <button
          type="button"
          className="btn btn-text"
          onClick={() => {
            if (!controls.current() || !history.current) return;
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
  const canSeparate = controls.canSeparate();
  const separate = onNewDraft &&
    (composerDrafts.hasContent("new") ||
      editor.sendPending ||
      editor.pendingConversation ||
      busy === "new") && (
      <>
        <button
          type="button"
          className="btn btn-text draft-separate"
          disabled={busy !== null || !canSeparate}
          title={canSeparate ? R.separateDraftHint : R.separateUnavailable}
          onClick={async () => {
            if (pending.current || !controls.canSeparate()) return;
            const interrupted =
              draftPersistence.captureInteractionInterruption();
            const current = () => controls.current() && !interrupted();
            if (!current()) return;
            pending.current = true;
            setBusy("new");
            setError(null);
            try {
              await separateDraft(editor, onNewDraft, current);
            } catch (reason) {
              if (current())
                setError({
                  key: "new",
                  draft: editor,
                  message:
                    reason instanceof Error &&
                    [R.draftChanged, R.pendingDraft].some(
                      (message) => reason.message === message,
                    )
                      ? reason.message
                      : R.saveFailed,
                });
            } finally {
              pending.current = false;
              setBusy(null);
            }
          }}
        >
          {busy === "new" ? R.preservingDraft : R.separateDraft}
        </button>
        {error?.key === "new" && error.draft === editor && (
          <p role="alert">{error.message}</p>
        )}
      </>
    );
  if (!saved.length)
    return (
      (separate || feedback || result || legacy.length > 0) && (
        <div className="draft-history">
          {separate}
          {result}
          {feedback}
          <RetainedLegacyWork entries={legacy} />
        </div>
      )
    );

  const awaitingEditor = !!(editor.sendPending || editor.pendingConversation);
  async function restore(
    key: string,
    draft: ComposerDraft,
    phase: "unknown" | null,
  ) {
    if (
      pending.current ||
      !controls.current() ||
      awaitingEditor ||
      draftPersistence.snapshot().interactionLocked ||
      editor !== composerDrafts.read("new") ||
      retainedSend(draft) !== phase ||
      !composerDrafts.canRestorePreserved(key, draft)
    )
      return;
    const group = history.current;
    const trigger = group?.ownerDocument.activeElement;
    const initiatedHere = !!trigger && group?.contains(trigger);
    const original = composerDrafts.read("new");
    const hadDraft = composerDrafts.hasContent("new");
    const oldKeys = new Set(composerDrafts.preserved().map(([id]) => id));
    pending.current = true;
    setBusy(key);
    setError(null);
    try {
      await onRestore(key);
      if (!controls.current()) return;
      const restoredDraft = composerDrafts.read("new");
      if (
        restoredDraft === original ||
        restoredDraft.text !== draft.text ||
        restoredDraft.attachments.length !== draft.attachments.length ||
        restoredDraft.attachments.some(
          (attachment, index) => attachment.id !== draft.attachments[index]?.id,
        )
      )
        return;
      const added = hadDraft
        ? composerDrafts.preserved().filter(([id]) => !oldKeys.has(id))
        : [];
      setRestored({
        previous: added.length === 1 ? added[0][0] : null,
        retained: hadDraft,
      });
      if (initiatedHere && group?.open && history.current === group) {
        const active = group.ownerDocument.activeElement;
        if (
          active === trigger ||
          (!trigger.isConnected && active === group.ownerDocument.body)
        ) {
          group.open = false;
          group.querySelector("summary")?.focus({ preventScroll: true });
        }
      }
    } catch (reason) {
      if (!controls.current()) return;
      setError({
        key,
        draft,
        message: reason instanceof Error ? reason.message : R.saveFailed,
      });
    } finally {
      pending.current = false;
      setBusy(null);
    }
  }
  const terms = query
    .normalize("NFKC")
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const visible = terms.length
    ? saved.filter(([, draft]) => {
        const { names, files } = describe(draft);
        const text = [
          draft.text,
          draft.savedChoice?.cwd || R.noFolder,
          names,
          files,
        ]
          .join(" ")
          .normalize("NFKC")
          .toLocaleLowerCase();
        return terms.every((term) => text.includes(term));
      })
    : saved;
  const failureVisible =
    expanded && visible.some(([, draft]) => controls.failed.has(draft));
  const summary =
    controls.failed.size && !failureVisible
      ? [controls.summary, R.withdrawUnconfirmed].join(" · ")
      : controls.summary;
  return (
    <div className="draft-history">
      {separate}
      <details
        className="draft-history-disclosure"
        ref={history}
        onFocusCapture={(event) => {
          focused.current = {
            control: event.target,
            current: controls.current,
          };
        }}
        onBlurCapture={(event) => {
          if (event.relatedTarget) focused.current = null;
        }}
        onToggle={(event) => {
          if (event.target === event.currentTarget)
            setExpanded(event.currentTarget.open);
        }}
      >
        <summary>
          <CaretRightIcon size={12} aria-hidden="true" />
          {R.savedDrafts(saved.length)}
          {summary && <span role="status">{summary}</span>}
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
              {visible.map(([key, draft], index) => {
                const phase = retainedSend(draft);
                const withdrawing = controls.withdrawing.has(draft);
                const { destination, files } = describe(draft);
                const label =
                  draft.text.trim().slice(0, 60) ||
                  (draft.attachments.length
                    ? R.attachmentCount(draft.attachments.length)
                    : "未填写正文的草稿");
                const actionLabel = [label, destination, files]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <li key={key}>
                    <div>
                      {phase && (
                        <span className="retained-number" aria-hidden="true">
                          {index + 1}.
                        </span>
                      )}
                      <strong>{label}</strong>
                      <small>{destination}</small>
                      <small>
                        {draft.savedChoice?.cwd || R.noFolder}
                        {draft.text.trim() && draft.attachments.length > 0
                          ? ` · ${R.attachmentCount(draft.attachments.length)}`
                          : null}
                      </small>
                      {files && <small>{files}</small>}
                      {phase && (
                        <small className="retained-send">
                          {phase === "unknown"
                            ? R.retainedUnknown
                            : STRINGS.compute[phase]}
                        </small>
                      )}
                      {phase === "waiting" && controls.failed.has(draft) && (
                        <p role="alert">{R.withdrawUnconfirmed}</p>
                      )}
                      {error?.key === key && error.draft === draft && (
                        <p role="alert">{error.message}</p>
                      )}
                    </div>
                    {phase === "waiting" && (
                      <button
                        type="button"
                        className="btn btn-text"
                        disabled={!active || controls.locked || withdrawing}
                        aria-label={R.withdrawDraft(index + 1, actionLabel)}
                        onClick={() => controls.withdraw(key, draft)}
                      >
                        {withdrawing
                          ? STRINGS.compute.withdrawing
                          : STRINGS.compute.withdraw}
                      </button>
                    )}
                    {(!phase || phase === "unknown") && (
                      <button
                        type="button"
                        className="btn btn-text"
                        ref={restored?.previous === key ? previous : undefined}
                        aria-label={
                          busy === key
                            ? undefined
                            : R.restoreNamedDraft(actionLabel)
                        }
                        aria-description={
                          phase === "unknown" ? R.retainedUnknown : undefined
                        }
                        title={awaitingEditor ? R.pendingDraft : undefined}
                        disabled={
                          !active ||
                          controls.locked ||
                          awaitingEditor ||
                          busy !== null
                        }
                        onClick={() => restore(key, draft, phase)}
                      >
                        {busy === key ? R.restoringDraft : R.restoreDraft}
                      </button>
                    )}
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
