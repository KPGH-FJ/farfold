import { useLayoutEffect, useRef, type RefObject } from "react";
import { FileTextIcon, CaretDownIcon } from "@phosphor-icons/react";
import { fileBasename } from "../runtime/file_paths";

export type FileSwitchIntent = { path: string; opener: HTMLElement };
function displayPath(path: string, folder: string) {
  const windows = /^[a-z]:[\\/]/i.test(folder) || folder.startsWith("\\\\");
  const normal = (value: string) =>
    windows ? value.replaceAll("\\", "/") : value;
  const base = normal(folder).replace(/\/+$/u, "") + "/";
  return normal(path).startsWith(base)
    ? normal(path).slice(base.length)
    : normal(path);
}
export function readingChoices<Entry extends { path: string }>(
  current: string | null,
  folder: string,
  entries: readonly Entry[],
) {
  const choices = new Map<string, Entry | undefined>();
  for (const entry of entries)
    choices.set(displayPath(entry.path, folder), entry);
  const here = current === null ? null : displayPath(current, folder);
  if (here !== null && !choices.has(here)) choices.set(here, undefined);
  const names = new Map<string, number>();
  for (const path of choices.keys()) {
    const name = fileBasename(path);
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  return [...choices].map(([path, entry]) => ({
    path,
    entry,
    current: path === here,
    label: names.get(fileBasename(path)) === 1 ? fileBasename(path) : path,
  }));
}

export function ReadingFileSwitch<Entry extends { path: string }>({
  current,
  folder,
  entries,
  intent,
  choose,
}: {
  current: string;
  folder: string;
  entries: readonly Entry[];
  intent: RefObject<FileSwitchIntent | null>;
  choose: (entry: Entry) => boolean;
}) {
  const choices = readingChoices(current, folder, entries),
    here = choices.find((entry) => entry.current)!;
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const request = intent.current,
      root = nav.current;
    if (!root || request?.path !== here.path) return;
    intent.current = null;
    const doc = root.ownerDocument;
    if (
      !(
        doc.activeElement === doc.body || doc.activeElement === request.opener
      ) ||
      doc.querySelector("dialog[open],[aria-modal=true]")
    )
      return;
    const target = Array.from(
      root.querySelectorAll<HTMLElement>("button[aria-current],select"),
    ).find((el) => el.getClientRects().length);
    target?.focus({ preventScroll: true });
  }, [here.path, intent]);
  if (choices.length === 1)
    return (
      <span className="reading-file-single" title={current}>
        <FileTextIcon size={15} aria-hidden="true" />
        <span>{here.label}</span>
      </span>
    );
  const switchTo = (path: string, opener: HTMLElement) => {
    const dest = choices.find((c) => c.path === path);
    if (!dest?.entry || dest.current) return;
    const handoff = { path, opener };
    intent.current = handoff;
    if (!choose(dest.entry)) intent.current = null;
    else
      opener.ownerDocument.defaultView?.requestAnimationFrame(() => {
        if (intent.current === handoff) intent.current = null;
      });
  };
  return (
    <nav
      ref={nav}
      className={
        "reading-file-strip" + (choices.length > 3 ? " use-picker" : "")
      }
      aria-label="切换文件"
    >
      {choices.length <= 3 && (
        <div
          className="reading-file-shortlist"
          onKeyDown={(event) => {
            if (
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey ||
              event.nativeEvent.isComposing
            )
              return;
            const i = choices.indexOf(here);
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? choices.length - 1
                  : event.key === "ArrowLeft"
                    ? Math.max(0, i - 1)
                    : event.key === "ArrowRight"
                      ? Math.min(choices.length - 1, i + 1)
                      : null;
            if (next !== null) {
              event.preventDefault();
              switchTo(choices[next].path, event.target as HTMLElement);
            }
          }}
        >
          {choices.map((choice) => (
            <button
              type="button"
              key={choice.path}
              title={choice.path}
              aria-current={choice.current ? "page" : undefined}
              tabIndex={choice.current ? 0 : -1}
              onClick={(e) => switchTo(choice.path, e.currentTarget)}
            >
              <FileTextIcon size={14} aria-hidden="true" />
              <span dir="auto">{choice.label}</span>
            </button>
          ))}
        </div>
      )}
      <label className="reading-file-choice">
        <FileTextIcon size={14} aria-hidden="true" />
        <select
          aria-label="切换文件"
          value={here.path}
          onChange={(e) => switchTo(e.target.value, e.currentTarget)}
        >
          {choices.map((choice) => (
            <option key={choice.path} value={choice.path}>
              {choice.label}
            </option>
          ))}
        </select>
        <CaretDownIcon size={12} aria-hidden="true" />
      </label>
    </nav>
  );
}
