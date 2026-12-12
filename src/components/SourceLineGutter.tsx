import { useLayoutEffect, useMemo, useState, type RefObject } from "react";
import type { TextFeedbackSource } from "../runtime/text_feedback_range";

export function sourceLineStarts(text: string) {
  if (!text) return [];
  const starts = [0];
  for (const match of text.matchAll(/\r\n|\r|\n/g)) {
    const next = match.index! + match[0].length;
    if (next < text.length) starts.push(next);
  }
  return starts;
}

type Row = { line: number; top: number; height: number };
// Measure the first glyph in the unchanged source text. A wrapped line keeps one number.
export function SourceLineGutter({
  source,
  textRef,
}: {
  source: TextFeedbackSource;
  textRef: RefObject<HTMLPreElement | null>;
}) {
  const starts = useMemo(() => sourceLineStarts(source.text), [source]);
  const [rows, setRows] = useState<Row[]>([]);
  useLayoutEffect(() => {
    const pre = textRef.current,
      wrapper = pre?.parentElement,
      doc = pre?.ownerDocument,
      win = doc?.defaultView;
    if (!pre || !wrapper || !win || !doc) return;
    let frame = 0;
    const layout = () => {
      frame = 0;
      const node = pre.firstChild,
        box = wrapper.getBoundingClientRect(),
        content = pre.getBoundingClientRect();
      const next: Row[] = [];
      if (
        node?.nodeType === 3 &&
        node.textContent === source.text &&
        box.width &&
        content.height &&
        starts.length
      ) {
        let top = Math.max(0, content.top),
          bottom = Math.min(win.innerHeight, content.bottom);
        for (
          let parent: HTMLElement | null = wrapper;
          parent;
          parent = parent.parentElement
        )
          if (
            /hidden|auto|scroll|clip/.test(
              win.getComputedStyle(parent).overflowY,
            )
          ) {
            const bounds = parent.getBoundingClientRect();
            top = Math.max(top, bounds.top);
            bottom = Math.min(bottom, bounds.bottom);
          }
        if (bottom > top) {
          const range = doc.createRange();
          const position = (i: number) => {
            const start = starts[i],
              length =
                source.text.codePointAt(start)! > 0xffff ||
                source.text.startsWith("\r\n", start)
                  ? 2
                  : 1;
            range.setStart(node, start);
            range.setEnd(node, Math.min(source.text.length, start + length));
            return range.getClientRects()[0];
          };
          let first = 0,
            end = starts.length;
          while (first < end) {
            const middle = (first + end) >>> 1;
            const r = position(middle);
            if (r && r.bottom < top) first = middle + 1;
            else end = middle;
          }
          const scale = box.width / (wrapper.offsetWidth || box.width);
          for (let i = first; i < Math.min(starts.length, first + 512); i++) {
            const r = position(i);
            if (!r?.height) continue;
            if (r.top >= bottom) break;
            if (r.bottom > top)
              next.push({
                line: source.startLine + i,
                top: (r.top - box.top) / scale,
                height: r.height / scale,
              });
          }
        }
      }
      setRows((old) =>
        old.length === next.length &&
        next.every(
          (r, i) =>
            r.line === old[i].line &&
            r.top === old[i].top &&
            r.height === old[i].height,
        )
          ? old
          : next,
      );
    };
    const schedule = () => {
      if (!frame) frame = win.requestAnimationFrame(layout);
    };
    schedule();
    doc.addEventListener("scroll", schedule, true);
    win.addEventListener("resize", schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(wrapper);
    observer.observe(pre);
    return () => {
      if (frame) win.cancelAnimationFrame(frame);
      doc.removeEventListener("scroll", schedule, true);
      win.removeEventListener("resize", schedule);
      observer.disconnect();
    };
  }, [textRef, source, starts]);
  return (
    <div className="reader-source-gutter" aria-hidden="true">
      {rows.map((row) => (
        <span key={row.line} style={{ top: row.top, height: row.height }}>
          {row.line}
        </span>
      ))}
    </div>
  );
}
