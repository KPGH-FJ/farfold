/**
 * 可搜索模型选择器（替代原生 <select>）：
 * 分组显示（option.group 优先，否则按 name 的 `provider/` 前缀分组），
 * 搜索框过滤 name/value/group，↑↓/Enter/Esc 键盘操作。
 * 表单的选项原位展开。独立菜单定位在触发按钮附近。
 */
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { WorkspacePopoverScope } from "./WorkspacePopoverScope";
import type { ConfigChoice, ConfigOptionView } from "../runtime/sessions";
import { STRINGS } from "../runtime/strings";
import {
  modelChoiceView,
  type ModelChoiceView,
} from "../runtime/model_choice_view";

function groupOf(choice: ConfigChoice): string {
  if (choice.group) return choice.group;
  const idx = choice.name.indexOf("/");
  return idx > 0 ? choice.name.slice(0, idx) : "";
}

export function ModelPicker({
  option,
  disabled,
  className,
  label,
  readOnlyLabel,
  inline = false,
  selectedValue,
  onPick,
}: {
  option: ConfigOptionView | null;
  disabled?: boolean;
  className?: string;
  label?: string;
  readOnlyLabel?: string;
  inline?: boolean;
  selectedValue?: unknown;
  onPick: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hi, setHi] = useState(0);
  const [position, setPosition] = useState<React.CSSProperties>();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const scope = useContext(WorkspacePopoverScope);

  const options = useMemo(
    () => modelChoiceView(["option", option?.id ?? ""], option?.options ?? []),
    [option],
  );
  const current =
    option && typeof option.currentValue === "string"
      ? option.currentValue
      : "";
  const currentName =
    options.find((o) => o.value === current)?.name ??
    (current || STRINGS.switcher.defaultModel);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      o.searchTerms.some((term) => term.toLowerCase().includes(q)),
    );
  }, [options, query]);

  /** 有序（分组内原序）扁平列表 + 组边界，供渲染与键盘导航共用。 */
  const flat = useMemo(() => {
    const out: { choice: ModelChoiceView; group: string; first: boolean }[] =
      [];
    let lastGroup = "";
    for (const choice of filtered) {
      const group = groupOf(choice);
      out.push({ choice, group, first: group !== lastGroup });
      lastGroup = group;
    }
    return out;
  }, [filtered]);

  useLayoutEffect(() => {
    if (open && !inline && panelRef.current && scope)
      return scope.register(panelRef.current);
  }, [open, inline, scope]);

  useEffect(() => {
    if (!open || inline) return;
    const contains = (target: EventTarget | null) =>
      rootRef.current?.contains(target as Node) ||
      panelRef.current?.contains(target as Node);
    const dismissOutside = (event: Event) => {
      if (!contains(event.target)) setOpen(false);
    };
    const dismissOnResize = () => setOpen(false);
    window.addEventListener("mousedown", dismissOutside);
    window.addEventListener("focusin", dismissOutside);
    window.addEventListener("scroll", dismissOutside, true);
    window.addEventListener("resize", dismissOnResize);
    return () => {
      window.removeEventListener("mousedown", dismissOutside);
      window.removeEventListener("focusin", dismissOutside);
      window.removeEventListener("scroll", dismissOutside, true);
      window.removeEventListener("resize", dismissOnResize);
    };
  }, [open, inline]);

  useEffect(() => {
    if (open) inputRef.current?.focus({ preventScroll: true });
  }, [open]);

  if (!option || option.type !== "select" || options.length === 0) {
    return <span className="sw-sel">{readOnlyLabel ?? currentName}</span>;
  }

  const openPanel = () => {
    if (disabled) return;
    const rect = rootRef.current?.getBoundingClientRect();
    if (rect) {
      const width = Math.min(
        Math.max(rect.width, 260),
        340,
        window.innerWidth - 24,
      );
      const above = rect.top - 12;
      const below = window.innerHeight - rect.bottom - 12;
      const placeAbove = below < 360 && above > below;
      const maxHeight = Math.max(0, Math.min(360, placeAbove ? above : below));
      // Keep the pointer target in place when searching changes the list height.
      setPosition({
        top: placeAbove ? rect.top - maxHeight - 4 : rect.bottom + 4,
        left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
        width,
        maxHeight,
      });
    }
    setQuery("");
    setHi(0);
    setOpen(true);
  };

  const pick = (value: string) => {
    if (disabled) return;
    if (!inline) {
      setOpen(false);
      buttonRef.current?.focus({ preventScroll: true });
    }
    onPick(value);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === "Escape" && !inline) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus({ preventScroll: true });
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = Math.min(
        Math.max(hi + (e.key === "ArrowDown" ? 1 : -1), 0),
        flat.length - 1,
      );
      setHi(next);
      listRef.current
        ?.querySelector(`[data-idx="${next}"]`)
        ?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (e.key === "Enter" && flat[hi]) {
      e.preventDefault();
      pick(flat[hi].choice.value);
    }
  };
  const searchLabel =
    option.category === "model" || option.id === "model"
      ? STRINGS.switcher.modelSearch
      : STRINGS.switcher.optionSearch;
  const accessibleLabel = label ?? option.name;

  const selected = selectedValue === undefined ? current : selectedValue;
  const searchable = !inline || options.length > 7;
  const menu = (
    <div
      ref={panelRef}
      className={`mp-panel${inline ? " mp-in-flow" : scope ? " workspace-control-picker" : ""}`}
      style={inline ? undefined : position}
    >
      {searchable && (
        <input
          ref={inputRef}
          className="mp-search"
          role="combobox"
          aria-label={searchLabel}
          aria-autocomplete="list"
          aria-expanded={inline || open}
          aria-controls={listId}
          aria-activedescendant={
            flat[hi] ? `${listId}-option-${hi}` : undefined
          }
          value={query}
          placeholder={searchLabel}
          onChange={(e) => {
            setQuery(e.target.value);
            setHi(0);
          }}
          onKeyDown={onKey}
        />
      )}
      <div
        className="mp-list"
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={accessibleLabel}
      >
        {flat.length === 0 && (
          <div className="mp-empty">{STRINGS.palette.empty}</div>
        )}
        {flat.map((entry, idx) => (
          <div key={entry.choice.key}>
            {entry.first && entry.group && (
              <div className="mp-group">{entry.group}</div>
            )}
            <button
              type="button"
              id={`${listId}-option-${idx}`}
              role="option"
              aria-label={[entry.choice.name, entry.choice.detail]
                .filter(Boolean)
                .join(" · ")}
              aria-selected={entry.choice.value === selected}
              aria-disabled={disabled === true}
              disabled={disabled}
              data-idx={idx}
              data-choice
              data-current={entry.choice.value === current}
              tabIndex={searchable ? -1 : idx === hi ? 0 : -1}
              className={`mp-opt${searchable && idx === hi ? " hi" : ""}${entry.choice.value === selected ? " cur" : ""}`}
              onMouseEnter={() => {
                if (searchable) setHi(idx);
              }}
              onMouseDown={(event) => {
                if (searchable && event.button === 0) event.preventDefault();
              }}
              onKeyDown={(event) => {
                if (
                  searchable ||
                  event.nativeEvent.isComposing ||
                  event.nativeEvent.keyCode === 229
                )
                  return;
                const next =
                  event.key === "ArrowDown"
                    ? Math.min(idx + 1, flat.length - 1)
                    : event.key === "ArrowUp"
                      ? Math.max(idx - 1, 0)
                      : event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? flat.length - 1
                          : null;
                if (next === null) return;
                event.preventDefault();
                setHi(next);
                listRef.current
                  ?.querySelector<HTMLButtonElement>(`[data-idx="${next}"]`)
                  ?.focus();
              }}
              onClick={() => pick(entry.choice.value)}
            >
              <span
                className="mp-name"
                title={[entry.choice.name, entry.choice.detail]
                  .filter(Boolean)
                  .join(" · ")}
              >
                {entry.choice.name}
                {entry.choice.detail && <small> · {entry.choice.detail}</small>}
              </span>
              {entry.choice.value === current &&
                entry.choice.value !== selected && (
                  <small className="setting-current">当前</small>
                )}
              {entry.choice.value === selected && (
                <span className="mp-check">✓</span>
              )}
            </button>
          </div>
        ))}
      </div>
    </div>
  );

  if (inline) return menu;
  return (
    <div className={`mp${className ? ` ${className}` : ""}`} ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="mp-btn"
        disabled={disabled}
        aria-label={`${accessibleLabel}: ${currentName}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => (open ? setOpen(false) : openPanel())}
        title={currentName}
      >
        <span className="mp-label">{currentName}</span>
        <span className="chev">▾</span>
      </button>
      {open && (scope ? createPortal(menu, scope.host) : menu)}
    </div>
  );
}
