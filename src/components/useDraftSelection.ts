import { useLayoutEffect, type RefObject } from "react";
import { composerDrafts, draftTextEdit } from "../runtime/drafts";

type Selection = Pick<
  HTMLTextAreaElement,
  | "selectionStart"
  | "selectionEnd"
  | "selectionDirection"
  | "scrollTop"
  | "scrollHeight"
  | "clientHeight"
  | "clientWidth"
> & { owner: string };

// Typing can reveal the last glyph while leaving part of the padding and
// line spacing below the viewport. Don't extend this to another text row.
function lastLineVisible(area: HTMLTextAreaElement, gap: number) {
  if (gap <= 1) return true;
  const style = area.ownerDocument.defaultView?.getComputedStyle(area);
  if (!style) return false;
  const leading = parseFloat(style.lineHeight) - parseFloat(style.fontSize);
  return gap <= parseFloat(style.paddingBottom) + leading / 2;
}

function restoredTop(
  area: HTMLTextAreaElement,
  saved: Selection,
  // At mount the one-row textarea has not grown to fit the draft yet.
  height = saved.clientHeight,
) {
  const { scrollTop, scrollHeight, clientHeight, clientWidth } = saved;
  if (!scrollHeight || !clientHeight) return scrollTop;
  const gap = scrollHeight - clientHeight - scrollTop;
  const atBottom = scrollTop > 0 && gap <= 1;

  const end =
    saved.selectionDirection === "backward"
      ? saved.selectionStart
      : saved.selectionEnd;
  // The last line may be on screen while the caret is several rows above it.
  if (atBottom && end === area.value.length) return area.scrollHeight;
  if (area.scrollHeight === scrollHeight && height === clientHeight)
    return scrollTop;
  const atEnd = saved.selectionStart === area.textLength;
  if (atEnd && lastLineVisible(area, gap))
    return area.scrollHeight - height - gap;
  if (
    end &&
    clientWidth &&
    area.clientWidth &&
    (clientWidth !== area.clientWidth || (!atEnd && height < clientHeight))
  ) {
    const top = editingLineTop(area, saved, saved, height);
    if (top !== undefined) return top;
  }
  // A user may have deliberately scrolled away from the selection.
  return atBottom
    ? area.scrollHeight
    : (scrollTop / scrollHeight) * area.scrollHeight;
}

type Viewport = Pick<Selection, "scrollTop" | "clientWidth" | "clientHeight">;

// The whole paragraph determines where a wrapped word lands. A prefix
// ending at the caret can still fit on the preceding line.
function editingLineTop(
  area: HTMLTextAreaElement,
  previous: Viewport,
  selection: Pick<Selection, "selectionStart" | "selectionEnd">,
  height: number,
) {
  const { selectionStart: start, selectionEnd: finish } = selection;
  if (!finish || !previous.clientWidth || !previous.clientHeight) return;
  const doc = area.ownerDocument;
  const probe = doc.createElement("div");
  probe.className = area.className;
  probe.style.cssText =
    "position:fixed;visibility:hidden;overflow:hidden;height:0;min-height:0;pointer-events:none;white-space:pre-wrap;overflow-wrap:break-word";
  const next = area.value.indexOf("\n", finish);
  const end = next < 0 ? area.textLength : next;
  probe.textContent =
    area.value.slice(0, end) + (end === start ? "\u200b" : "");
  try {
    area.after(probe);
    const node = probe.firstChild;
    if (!node) return;
    const range = doc.createRange();
    range.setStart(node, start);
    range.setEnd(node, Math.max(start + 1, finish));
    const measure = (width: number) => {
      probe.style.width = width + "px";
      const glyph = range.getBoundingClientRect();
      const origin = probe.getBoundingClientRect().top;
      return { top: glyph.top - origin, bottom: glyph.bottom - origin };
    };
    const { scrollTop, clientHeight, clientWidth } = previous;
    const before = measure(clientWidth);
    if (
      before.bottom <= before.top ||
      before.top < scrollTop - 1 ||
      before.bottom > scrollTop + clientHeight + 1
    )
      return;
    const now =
      clientWidth === area.clientWidth ? before : measure(area.clientWidth);
    // Scroll only a selection that fit in the old frame and still fits.
    if (now.bottom - now.top > height) return;
    return Math.max(
      Math.ceil(now.bottom - height),
      Math.min(Math.floor(now.top), scrollTop + now.top - before.top),
    );
  } finally {
    probe.textContent = "";
    probe.remove();
  }
}

function followCaretOnResize(
  area: HTMLTextAreaElement,
  owner: string,
  saved?: Selection,
  restoreTail = false,
) {
  if (typeof ResizeObserver === "undefined") return;
  let width = saved?.clientWidth ?? area.clientWidth;
  let height = saved?.clientHeight ?? area.clientHeight;
  let top = saved?.scrollTop ?? area.scrollTop;
  let total = saved?.scrollHeight ?? area.scrollHeight;
  let edit = draftTextEdit(composerDrafts.read(owner));
  let hidden = !area.clientWidth || !area.clientHeight;
  const lastVisible = (): Selection | undefined => {
    if (!width || !height || edit !== draftTextEdit(composerDrafts.read(owner)))
      return;
    const { selectionStart, selectionEnd, selectionDirection } = area;
    return {
      owner,
      selectionStart,
      selectionEnd,
      selectionDirection,
      scrollTop: top,
      scrollHeight: total,
      clientWidth: width,
      clientHeight: height,
    };
  };
  const remember = () => {
    // Scroll anchoring can fire before the resize callback.
    if (!hidden && area.clientWidth === width && area.clientHeight === height) {
      top = area.scrollTop;
      total = area.scrollHeight;
      edit = draftTextEdit(composerDrafts.read(owner));
    }
  };
  const observer = new ResizeObserver(() => {
    const nextWidth = area.clientWidth;
    const nextHeight = area.clientHeight;
    // The library hides the old route before a later navigation unmounts it.
    // A portal may also have no layout yet when a cold draft first mounts.
    if (!nextWidth || !nextHeight) {
      hidden = true;
      return;
    }
    const follow =
      (nextWidth !== width || nextHeight < height) &&
      area.ownerDocument.activeElement === area &&
      (nextWidth !== width || area.selectionStart === area.selectionEnd);
    if (hidden) {
      hidden = false;
      const previous = lastVisible();
      if (previous)
        area.scrollTop = restoredTop(
          area,
          previous,
          follow ? Math.min(height, nextHeight) : height,
        );
      else if (
        restoreTail &&
        edit === draftTextEdit(composerDrafts.read(owner)) &&
        area.selectionStart === area.textLength &&
        !area.scrollTop
      )
        area.scrollTop = area.scrollHeight;
    } else if (follow) {
      if (area.selectionStart === area.textLength) {
        const gap = Math.max(0, total - height - top);
        if (
          (nextWidth < width || nextHeight < height) &&
          lastLineVisible(area, gap)
        )
          area.scrollTop = area.scrollHeight - area.clientHeight - gap;
      } else if (area.scrollHeight > nextHeight) {
        const target = editingLineTop(
          area,
          { clientWidth: width, clientHeight: height, scrollTop: top },
          area,
          nextHeight,
        );
        if (target !== undefined && Math.abs(area.scrollTop - target) >= 1)
          area.scrollTop = target;
      }
    }
    restoreTail = false;
    width = nextWidth;
    height = nextHeight;
    remember();
  });
  observer.observe(area);
  area.addEventListener("scroll", remember);
  area.addEventListener("blur", remember);
  return () => {
    observer.disconnect();
    area.removeEventListener("scroll", remember);
    area.removeEventListener("blur", remember);
    return lastVisible();
  };
}

// Sequential keyboard focus can reset a textarea to offset zero *after*
// focus listeners run. Keep only this Tab's range, never the draft text.
function preserveTabSelection(area: HTMLTextAreaElement, owner: string) {
  const doc = area.ownerDocument;
  let pending: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(timer);
    pending = undefined;
  };
  const finish = () => {
    const restore = pending;
    cancel();
    restore?.();
  };
  const beforeTab = (event: KeyboardEvent) => {
    if (
      event.key !== "Tab" ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.defaultPrevented ||
      doc.activeElement === area ||
      !area.selectionEnd ||
      !area.clientWidth ||
      !area.clientHeight
    )
      return;
    const draft = composerDrafts.read(owner);
    if (area.value !== draft.text) return;
    const edit = draftTextEdit(draft);
    const { selectionStart, selectionEnd, selectionDirection, scrollTop } =
      area;
    cancel();
    pending = () => {
      const current = composerDrafts.read(owner);
      if (
        event.defaultPrevented ||
        doc.activeElement !== area ||
        area.selectionEnd ||
        edit !== draftTextEdit(current) ||
        area.value !== current.text
      )
        return;
      area.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
      area.scrollTop = scrollTop;
    };
    timer = setTimeout(finish, 0);
  };
  // A second key or a paste can arrive before the next event-loop turn.
  doc.addEventListener("keydown", beforeTab);
  doc.addEventListener("pointerdown", cancel, true);
  area.addEventListener("blur", cancel);
  area.addEventListener("keydown", finish, true);
  area.addEventListener("beforeinput", finish);
  area.addEventListener("paste", finish);
  return () => {
    cancel();
    doc.removeEventListener("keydown", beforeTab);
    doc.removeEventListener("pointerdown", cancel, true);
    area.removeEventListener("blur", cancel);
    area.removeEventListener("keydown", finish, true);
    area.removeEventListener("beforeinput", finish);
    area.removeEventListener("paste", finish);
  };
}

// A route can unmount while its draft remains live. Keep only offsets with
// that text edit, never a copy of its text or a reference to the old DOM.
const selections = new WeakMap<object, Selection>();

export function useDraftSelection(
  owner: string,
  ref: RefObject<HTMLTextAreaElement | null>,
) {
  useLayoutEffect(() => {
    const area = ref.current;
    if (!area) return;
    const draft = composerDrafts.read(owner);
    const saved = selections.get(draftTextEdit(draft));
    const restoreTail =
      area.value === draft.text &&
      !saved &&
      composerDrafts.isRestoredInput(draft);
    if (area.value === draft.text) {
      if (saved?.owner === owner) {
        area.setSelectionRange(
          saved.selectionStart,
          saved.selectionEnd,
          saved.selectionDirection,
        );
        area.scrollTop = restoredTop(area, saved);
      } else if (restoreTail) {
        area.setSelectionRange(area.value.length, area.value.length);
        area.scrollTop = area.scrollHeight;
      }
    }
    const stopFollowing = followCaretOnResize(
      area,
      owner,
      saved?.owner === owner && area.value === draft.text ? saved : undefined,
      restoreTail,
    );
    const stopTab = preserveTabSelection(area, owner);
    return () => {
      stopTab();
      const previous = stopFollowing?.();
      // Typing replaces the draft object. Read the final one before detach.
      const current = composerDrafts.read(owner);
      if (!current.text || current.text !== area.value) return;
      if (!area.clientWidth || !area.clientHeight) {
        if (previous) selections.set(draftTextEdit(current), previous);
        return;
      }
      const { selectionStart, selectionEnd, selectionDirection } = area;
      selections.set(draftTextEdit(current), {
        owner,
        selectionStart,
        selectionEnd,
        selectionDirection,
        scrollTop: area.scrollTop,
        scrollHeight: area.scrollHeight,
        clientWidth: area.clientWidth,
        clientHeight: area.clientHeight,
      });
    };
  }, [owner, ref]);
}
