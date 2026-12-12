import type { RefObject } from "react";
import { IMPORT_STRINGS as S } from "../runtime/import_strings";

export function renderHistoryImportFooter({
  busy,
  choosing,
  hasAgent,
  selected,
  hiddenSelected,
  canClear,
  retry,
  open,
  next,
  onStart,
  onClear,
  onClose,
}: {
  busy: boolean;
  choosing: boolean;
  hasAgent: boolean;
  selected: number;
  hiddenSelected: number;
  canClear: boolean;
  retry: boolean;
  open?: () => void;
  next: RefObject<HTMLButtonElement | null>;
  onStart: () => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const canOpen = Boolean(open);
  return (
    <footer>
      <span className="history-close-hint">
        {busy
          ? S.closeHint
          : choosing
            ? S.keepHint
            : canOpen
              ? S.joinedHint
              : `${S.selected(selected)}${hiddenSelected ? S.selectedHidden(hiddenSelected) : ""}`}
      </span>
      {canClear && (
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={onClear}
        >
          {S.clearSelection}
        </button>
      )}
      <button type="button" className="btn btn-ghost" onClick={onClose}>
        {S.cancel}
      </button>
      <button
        type="button"
        ref={next}
        className="btn btn-primary"
        disabled={busy || (!canOpen && (!hasAgent || (!choosing && !selected)))}
        onClick={open ?? onStart}
      >
        {busy
          ? S.working
          : canOpen
            ? S.open
            : choosing
              ? S.search
              : retry
                ? S.retrySelected
                : S.add}
      </button>
    </footer>
  );
}
