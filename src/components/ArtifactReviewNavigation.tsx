import type { ReportReview } from "../runtime/artifact_review";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import "./ArtifactReviewNavigation.css";

// A destination is only eligible while its exact navigation node is mounted.
const navigationOwners = new WeakMap<HTMLElement, ReportReview["slot"]>();
async function followStep(
  button: HTMLButtonElement,
  direction: -1 | 1,
  review: ReportReview,
) {
  const doc = button.ownerDocument,
    win = doc.defaultView,
    pane = button.closest(".artifact-pane");
  if (!win || !pane || doc.activeElement !== button) {
    await review.step(direction);
    return;
  }
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    release();
  };
  const moved = (event: Event) => {
    if (event.target === button) return;
    // Browsers can move focus to body when a focused button becomes disabled or unmounts.
    if (
      event.type === "focusin" &&
      event.target === doc.body &&
      (button.disabled || !button.isConnected)
    )
      return;
    cancel();
  };
  function release() {
    doc.removeEventListener("focusin", moved, true);
    doc.removeEventListener("pointerdown", moved, true);
    doc.removeEventListener("visibilitychange", cancel);
    win?.removeEventListener("blur", cancel);
  }
  const stillFollowing = () =>
    !cancelled &&
    !doc.hidden &&
    pane.isConnected &&
    (doc.activeElement === button ||
      (doc.activeElement === doc.body &&
        (button.disabled || !button.isConnected)));
  doc.addEventListener("focusin", moved, true);
  doc.addEventListener("pointerdown", moved, true);
  doc.addEventListener("visibilitychange", cancel);
  win.addEventListener("blur", cancel);
  let scheduled = false;
  try {
    const destination = await review.step(direction);
    if (!destination || !stillFollowing()) return;
    // Check once after commit. A later visit must never inherit a focus request.
    win.requestAnimationFrame(() => {
      release();
      const nav = pane.querySelector<HTMLElement>(
        ".artifact-review-navigation",
      );
      if (
        !stillFollowing() ||
        !nav ||
        navigationOwners.get(nav) !== destination
      )
        return;
      const next =
        nav.querySelector<HTMLButtonElement>(
          direction > 0
            ? '[data-step="next"]:enabled'
            : '[data-step="previous"]:enabled',
        ) ?? nav.querySelector<HTMLSelectElement>("select:enabled");
      next?.focus({ preventScroll: true });
    });
    scheduled = true;
  } finally {
    if (!scheduled) release();
  }
}
export function ArtifactReviewNavigation({
  review,
  fragment,
  active,
}: {
  review: ReportReview;
  fragment: boolean;
  active: boolean;
}) {
  const { slot, at, visit } = review;
  const disabled = !active || visit.finding;
  return (
    <nav
      className="artifact-review-navigation"
      ref={(node) => {
        if (node) navigationOwners.set(node, slot);
      }}
      aria-label="改动审阅"
    >
      <label>
        改动{" "}
        <select
          aria-label="选择当前文件的改动"
          value={at}
          disabled={disabled}
          onChange={(event) => review.go(Number(event.target.value))}
        >
          {slot.hunks.map((hunk, index) => (
            <option key={index} value={index}>
              {index + 1} / {slot.hunks.length} ·{" "}
              {hunk.side === "before" ? W.fileBefore : W.fileAfter}
              {fragment ? W.fragmentLine(hunk.line) : W.lineLabel(hunk.line)}
              {slot.seen.has(index) ? " · 已阅" : ""}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        data-step="previous"
        aria-label="上一处改动"
        disabled={disabled || !review.canBack}
        onClick={(event) => followStep(event.currentTarget, -1, review)}
      >
        上一处
      </button>
      <button
        type="button"
        data-step="next"
        aria-label="下一处改动"
        disabled={disabled || !review.canNext}
        onClick={(event) => followStep(event.currentTarget, 1, review)}
      >
        下一处
      </button>
      <button
        type="button"
        aria-pressed={slot.seen.has(at)}
        disabled={disabled}
        onClick={review.mark}
      >
        {slot.seen.has(at) ? "已阅" : "标为已阅"}
      </button>
      <button
        type="button"
        aria-pressed={slot.whole}
        disabled={disabled}
        onClick={review.toggleWhole}
      >
        {slot.whole ? "回到此处" : "整份差异"}
      </button>
      {(visit.finding || visit.notice) && (
        <span role="status">
          {visit.finding ? "正在查找改动…" : visit.notice}
        </span>
      )}
    </nav>
  );
}
