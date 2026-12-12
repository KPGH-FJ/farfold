import {
  readerLanguage,
  READER_SYNTAX_LIMIT,
  type ReaderColor,
  type ReaderSpan,
} from "./reader_syntax";

type Task = { start: () => void; stop: () => void };
let current: Task | null = null;
const waiting: Task[] = [];
function next() {
  if (!current && waiting.length) {
    current = waiting.shift()!;
    current.start();
  }
}

// Highlight ranges belong to this exact text node. Never wrap or rewrite selectable source.
export function highlightReader(
  node: HTMLElement,
  languageName: string,
  text: string,
): () => void {
  const language = readerLanguage(languageName),
    doc = node.ownerDocument,
    win = doc.defaultView;
  if (
    !language ||
    !text ||
    text.length > READER_SYNTAX_LIMIT ||
    !win?.CSS?.highlights ||
    !win.Highlight ||
    !win.Worker ||
    waiting.length >= 12 ||
    node.childNodes.length !== 1 ||
    node.firstChild?.nodeType !== 3 ||
    node.textContent !== text
  )
    return () => {};
  const original = node.firstChild,
    registry = win.CSS.highlights;
  const ranges = new Map<ReaderColor, Range[]>();
  let worker: Worker | undefined, timer: number | undefined;
  const stop = () => {
    if (timer !== undefined) win.clearTimeout(timer);
    worker?.terminate();
    worker = undefined;
    if (current === task) {
      current = null;
      next();
    }
  };
  const task: Task = {
    stop,
    start: () => {
      if (!node.isConnected || node.firstChild !== original) {
        stop();
        return;
      }
      try {
        worker = new Worker(
          new URL("./reader_syntax.worker.ts", import.meta.url),
          { type: "module" },
        );
        const own = worker;
        worker.onerror = () => {
          if (worker === own) stop();
        };
        worker.onmessage = (event: MessageEvent<ReaderSpan[]>) => {
          if (worker !== own) return;
          try {
            if (
              node.isConnected &&
              node.firstChild === original &&
              node.textContent === text
            ) {
              for (const [start, end, color] of event.data) {
                const range = doc.createRange();
                range.setStart(original, start);
                range.setEnd(original, end);
                const group = ranges.get(color);
                if (group) group.push(range);
                else ranges.set(color, [range]);
              }
              for (const [color, group] of ranges) {
                const key = "farfold-reader-syntax-" + color;
                const ink = registry.get(key) ?? new win.Highlight();
                group.forEach((r) => ink.add(r));
                registry.set(key, ink);
              }
            }
          } finally {
            stop();
          }
        };
        timer = win.setTimeout(stop, 1200);
        worker.postMessage({ language, text });
      } catch {
        stop();
      }
    },
  };
  waiting.push(task);
  next();
  return () => {
    const index = waiting.indexOf(task);
    if (index >= 0) waiting.splice(index, 1);
    task.stop();
    for (const [color, group] of ranges) {
      const key = "farfold-reader-syntax-" + color;
      const ink = registry.get(key);
      if (!ink) continue;
      group.forEach((r) => ink.delete(r));
      if (!ink.size) registry.delete(key);
    }
  };
}
