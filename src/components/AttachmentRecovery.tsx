import { useEffect, useId, useRef, useState } from "react";
import { composerDrafts, useComposerDraft } from "../runtime/drafts";
import {
  attachmentReviewCount,
  captureAttachmentReview,
  confirmAttachmentReview,
  removeReviewedAttachment,
  type AttachmentReview,
  type AttachmentReviewEntry,
} from "../runtime/attachment_review";
import { ATTACHMENT_REVIEW as S } from "../runtime/attachment_review_strings";
import type { ThreadState } from "../runtime/session_types";
import { configurationPauseRevision } from "../runtime/configuration_pause";
import { queuedMessageKey } from "./QueuedMessagePreview";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { AudioInputDetails } from "./AudioInputDetails";
import { DocumentTextDetails } from "./DocumentTextDetails";
import { DOCUMENT_INPUT_STRINGS as D } from "../runtime/document_input_strings";
import "../attachment-review.css";

function afterRemoval(selected: ReadonlySet<string>, removed: string) {
  const [removedKind, removedIndex, removedBlock] = removed.split(":");
  const next = new Set<string>();
  for (const id of selected) {
    if (id === removed) continue;
    const [kind, index, block] = id.split(":");
    if (
      kind === removedKind &&
      kind === "draft" &&
      Number(index) > Number(removedIndex)
    )
      next.add(`draft:${Number(index) - 1}`);
    else if (
      kind === removedKind &&
      kind === "queue" &&
      index === removedIndex &&
      Number(block) > Number(removedBlock)
    )
      next.add(`queue:${index}:${Number(block) - 1}`);
    else next.add(id);
  }
  return next;
}

function sameReviewSource(previous: AttachmentReview, next: AttachmentReview) {
  return (
    previous.draftKey === next.draftKey &&
    previous.draft === next.draft &&
    previous.generation === next.generation &&
    previous.thread === next.thread &&
    previous.queue.length === next.queue.length &&
    previous.queue.every(
      (blocks, index) =>
        blocks === next.queue[index] &&
        previous.queueContents[index] === next.queueContents[index],
    )
  );
}

export function AttachmentRecovery({
  draftKey,
  thread,
  embed,
  active,
  sendAttempt = 0,
}: {
  draftKey: string;
  sendAttempt?: number;
  thread: ThreadState | null;
  embed: boolean;
  active: boolean;
}) {
  const draft = useComposerDraft(draftKey);
  const reviewId = useId();
  const locationId = (entry: AttachmentReviewEntry) =>
    entry.savedPath ? `${reviewId}-path-${entry.id}` : undefined;
  const [review, setReview] = useState<AttachmentReview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [removing, setRemoving] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<{
    message: string;
    entryId?: string;
  } | null>(null);
  const reportError = (reason: unknown, entry?: AttachmentReviewEntry) => {
    const message = reason instanceof Error ? reason.message : S.changed;
    const position =
      entry && review && review.entries.length > 1
        ? review.entries.indexOf(entry) + 1
        : 0;
    setError({
      message: position ? S.failedAt(position, message) : message,
      entryId: entry?.id,
    });
  };
  const errorId = `${reviewId}-error`;
  const description = (entry: AttachmentReviewEntry) =>
    [locationId(entry), error?.entryId === entry.id ? errorId : undefined]
      .filter(Boolean)
      .join(" ") || undefined;
  const [lastReceipt, setReceipt] = useState<{
    message: string;
    generation: WeakMap<AttachmentReview["draft"], number>;
    queue: number[];
    lastItem?: string;
    submitting?: boolean;
    pauseRevision?: number;
    sendAttempt: number;
  } | null>(null);
  // A fast failed continuation may only render its final notice. Compare
  // identities, never the retained contents of files or previous drafts.
  const receipt =
    lastReceipt &&
    lastReceipt.sendAttempt === sendAttempt &&
    lastReceipt.generation.get(draft) === composerDrafts.generation(draftKey) &&
    lastReceipt.submitting === thread?.submitting &&
    (!thread ||
      lastReceipt.pauseRevision === configurationPauseRevision(thread)) &&
    lastReceipt.lastItem === thread?.items.at(-1)?.id &&
    lastReceipt.queue.length === (thread?.queued.length ?? 0) &&
    lastReceipt.queue.every(
      (id, i) => thread && id === queuedMessageKey(thread.queued[i]),
    )
      ? lastReceipt.message
      : null;
  useEffect(() => {
    if (lastReceipt && !receipt) setReceipt(null);
  }, [lastReceipt, receipt]);
  const attempt = useRef(0);
  const completion = useRef<HTMLParagraphElement | null>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const failedInput = useRef<HTMLInputElement>(null);
  const failureNotice = useRef<HTMLParagraphElement>(null);
  const deferred = useRef<{
    snapshot: AttachmentReview;
    selected: ReadonlySet<string>;
  } | null>(null);
  const current = useRef({ draftKey, thread, active, review, embed });
  current.current = { draftKey, thread, active, review, embed };
  const close = () => {
    attempt.current++;
    current.current.review = null;
    setChecking(false);
    setRemoving(null);
    setReview(null);
  };
  const closeAndKeepSelection = () => {
    if (owns() && review) deferred.current = { snapshot: review, selected };
    close();
  };
  useEffect(() => {
    close();
    deferred.current = null;
    setReceipt(null);
    return () => {
      attempt.current++;
    };
  }, [active, draftKey, thread, embed]);
  useEffect(() => {
    const ref = error
      ? error.entryId
        ? failedInput
        : failureNotice
      : completion;
    const target = ref.current;
    if (!active || checking || (!error && !receipt) || !target) return;
    queueMicrotask(() => {
      if (ref.current !== target || !target.isConnected) return;
      const doc = target.ownerDocument;
      const dialog = target.closest("dialog");
      const focus = doc.activeElement;
      if (
        (focus === doc.body ||
          focus === dialog ||
          focus === confirmButton.current) &&
        !Array.from(doc.querySelectorAll("dialog[open]")).some(
          (open) => !open.contains(target),
        )
      ) {
        target.focus({ preventScroll: !!error || !review });
        if (error)
          target.scrollIntoView({ block: "center", inline: "nearest" });
      }
    });
  }, [active, checking, review, receipt, error]);
  const count = attachmentReviewCount(draft, thread);
  const show = (
    snapshot: AttachmentReview,
    selection?: ReadonlySet<string>,
  ) => {
    current.current.review = snapshot;
    setReview(snapshot);
    setSelected(
      new Set(
        snapshot.entries
          .filter(
            (entry) => !entry.locked && (!selection || selection.has(entry.id)),
          )
          .map((entry) => entry.id),
      ),
    );
    setRemoving(null);
    setError(null);
  };
  const open = () => {
    setReceipt(null);
    const snapshot = captureAttachmentReview(draftKey, thread);
    const retained = deferred.current;
    deferred.current = null;
    show(
      snapshot,
      retained && sameReviewSource(retained.snapshot, snapshot)
        ? retained.selected
        : undefined,
    );
  };
  const sameSurface = () =>
    current.current.active &&
    current.current.draftKey === draftKey &&
    current.current.thread === thread &&
    current.current.embed === embed;
  const owns = () => sameSurface() && current.current.review === review;
  const refresh = (message: string, remaining: ReadonlySet<string>) => {
    const updated = captureAttachmentReview(draftKey, thread);
    setReceipt({
      message,
      generation: new WeakMap([[updated.draft, updated.generation]]),
      queue: updated.queue.map(queuedMessageKey),
      lastItem: thread?.items.at(-1)?.id,
      submitting: thread?.submitting,
      pauseRevision: thread ? configurationPauseRevision(thread) : undefined,
      sendAttempt,
    });
    if (updated.entries.length) show(updated, remaining);
    else close();
  };
  const confirm = async () => {
    if (!review || checking || removing || !selected.size || !owns()) return;
    const ticket = ++attempt.current;
    let failedEntry: AttachmentReviewEntry | undefined;
    const isCurrent = () => ticket === attempt.current && owns();
    setChecking(true);
    setError(null);
    setReceipt(null);
    try {
      if (
        (await confirmAttachmentReview(
          review,
          selected,
          embed,
          isCurrent,
          (entry) => {
            failedEntry = entry;
          },
        )) &&
        isCurrent()
      ) {
        refresh(S.verified(selected.size), selected);
      }
    } catch (reason) {
      if (isCurrent()) reportError(reason, failedEntry);
    } finally {
      if (ticket === attempt.current) setChecking(false);
    }
  };
  const remove = (entry: AttachmentReviewEntry) => {
    if (!review || checking || removing !== entry.id || !owns()) return;
    try {
      if (removeReviewedAttachment(review, entry.id, owns))
        refresh(S.removed(entry.label), afterRemoval(selected, entry.id));
    } catch (reason) {
      reportError(reason);
      setRemoving(null);
    }
  };
  const failure = error && (
    <p
      role="alert"
      className="ac-error"
      id={errorId}
      ref={failureNotice}
      tabIndex={-1}
    >
      {error.message}
      {selected.size > 1 && ` ${S.batchNotUpdated}`}
    </p>
  );
  const showGroup = review?.entries.some((entry) => entry.group !== S.draft);
  return (
    <>
      {count > 0 ? (
        <section className="attachment-recovery-notice" aria-label={S.title}>
          <span>{S.pending(count)}</span>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={!active}
            onClick={open}
          >
            {S.open}
          </button>
        </section>
      ) : receipt ? (
        <p
          role="status"
          className="attachment-recovery-done"
          tabIndex={-1}
          ref={completion}
        >
          {receipt}
        </p>
      ) : null}
      {active &&
        review &&
        review.draftKey === draftKey &&
        review.thread === thread && (
          <WorkspaceDialog
            title={S.title}
            busy={checking}
            onClose={() => {
              if (removing) {
                setRemoving(null);
                return;
              }
              closeAndKeepSelection();
            }}
            returnFocusWhen={sameSurface}
          >
            <div className="workspace-dialog-body">
              <p>{S.details}</p>
              <ul className="attachment-review-list">
                {review.entries.map((entry) => (
                  <li key={entry.id}>
                    {error?.entryId === entry.id && failure}
                    <div className="attachment-review-row">
                      <label>
                        <input
                          type="checkbox"
                          ref={
                            error?.entryId === entry.id
                              ? failedInput
                              : undefined
                          }
                          aria-label={`${entry.label} ${entry.group}`}
                          aria-describedby={description(entry)}
                          checked={selected.has(entry.id)}
                          disabled={checking || !!entry.locked || !!removing}
                          onChange={(event) => {
                            const checked = event.currentTarget.checked;
                            setError(null);
                            setSelected((previous) => {
                              const next = new Set(previous);
                              if (checked) next.add(entry.id);
                              else next.delete(entry.id);
                              return next;
                            });
                          }}
                        />
                        <span>
                          <strong>{entry.label}</strong>
                          {error?.entryId === entry.id && (
                            <small
                              className="attachment-review-error"
                              aria-hidden="true"
                            >
                              {S.failedMark}
                            </small>
                          )}
                          {showGroup && <small>{entry.group}</small>}
                          {entry.savedPath && (
                            <small id={locationId(entry)}>
                              {S.savedPath}{" "}
                              <bdi dir="ltr">{entry.savedPath}</bdi>
                            </small>
                          )}
                          {entry.locked && <small>{entry.locked}</small>}
                        </span>
                      </label>
                      {!entry.locked && !entry.onlyQueuedContent && (
                        <div className="attachment-review-actions">
                          <button
                            type="button"
                            className="btn btn-ghost"
                            aria-describedby={description(entry)}
                            aria-label={
                              removing === entry.id
                                ? S.cancel
                                : S.removeName(entry.label, entry.group)
                            }
                            disabled={
                              checking ||
                              (removing !== null && removing !== entry.id)
                            }
                            onClick={() => {
                              setRemoving(
                                removing === entry.id ? null : entry.id,
                              );
                              setReceipt(null);
                              setError(null);
                            }}
                          >
                            {removing === entry.id ? S.cancel : S.remove}
                          </button>
                          {removing === entry.id && (
                            <button
                              type="button"
                              className="btn btn-ghost"
                              aria-describedby={description(entry)}
                              onClick={() => remove(entry)}
                            >
                              {S.confirmRemove}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {entry.audio !== undefined && (
                      <AudioInputDetails audio={entry.audio} />
                    )}
                    {entry.documentText && (
                      <details className="attachment-review-document">
                        <summary>{D.view}</summary>
                        <DocumentTextDetails document={entry.documentText} />
                      </details>
                    )}
                  </li>
                ))}
              </ul>
              {!error?.entryId && failure}
              {receipt && (
                <p
                  role="status"
                  className="attachment-recovery-done"
                  tabIndex={-1}
                  ref={completion}
                >
                  {receipt}
                </p>
              )}
            </div>
            <footer>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={closeAndKeepSelection}
              >
                {S.later}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                ref={confirmButton}
                disabled={checking || !!removing || !selected.size}
                onClick={() => void confirm()}
              >
                {checking ? S.checking : S.confirm}
              </button>
            </footer>
          </WorkspaceDialog>
        )}
    </>
  );
}
