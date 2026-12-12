import { useRef, useState } from "react";

type Row = { name: string | null; description?: string | null };

/** Filter the displayed receipt only. Keep row identity and all action inputs. */
export function useReportFilter(
  owner: object,
  rows: readonly Row[],
  label: string,
  value?: { text: string; setText: (text: string) => void },
) {
  const [filter, setFilter] = useState<{ owner: object; text: string } | null>(
    () => null,
  );
  const input = useRef<HTMLInputElement>(null);
  const text = value?.text ?? (filter?.owner === owner ? filter.text : "");
  const needle = text.trim().normalize("NFKC").toLowerCase();
  const matches = (item: Row) =>
    !needle ||
    [item.name, item.description].some((value) =>
      value?.normalize("NFKC").toLowerCase().includes(needle),
    );
  const set = (next: string) =>
    value ? value.setText(next) : setFilter({ owner, text: next });
  const count = needle ? rows.filter(matches).length : null;
  const controls = rows.length >= 6 && (
    <div className="report-list-filter">
      <input
        type="search"
        ref={input}
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(event) => set(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Escape" &&
            !event.nativeEvent.isComposing &&
            text
          ) {
            event.preventDefault();
            event.stopPropagation();
            set("");
          }
        }}
      />
      {text && (
        <button
          type="button"
          className="btn btn-text"
          onClick={() => {
            set("");
            input.current?.focus();
          }}
        >
          清除筛选
        </button>
      )}
      {count != null && (
        <span role="status">
          {count ? count + " 项匹配" : "没有匹配的项目"}
        </span>
      )}
    </div>
  );
  return { matches, controls };
}
