import type {
  LoadedSearchHit,
  LoadedSearchResult,
} from "../runtime/loaded_search";
import { LOADED_SEARCH_STRINGS as S } from "../runtime/loaded_search_strings";
import "./LoadedSearchResults.css";

export function LoadedSearchSummary({
  result,
  busy,
  failed,
  query,
}: {
  result: LoadedSearchResult | null;
  busy: boolean;
  failed: boolean;
  query: string;
}) {
  return (
    <div className="loaded-search-summary">
      <div role="status">
        {busy ? (
          <p>{S.searching}</p>
        ) : failed ? (
          <p>{S.failed}</p>
        ) : result ? (
          <>
            <p className="loaded-search-result">
              {!query.trim()
                ? S.enter
                : result.matches
                  ? S.matches(result.matches)
                  : S.empty}
            </p>
            <p className="loaded-search-coverage">
              {[
                S.coverage(result.loaded),
                result.unloaded > 0 && S.unloaded(result.unloaded),
                result.unavailable > 0 && S.unavailable(result.unavailable),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {result.matches > result.hits.length && <p>{S.limited}</p>}
            {result.skippedFields > 0 && (
              <p>{S.skipped(result.skippedFields)}</p>
            )}
          </>
        ) : null}
      </div>
      <details className="loaded-search-scope">
        <summary>搜索范围说明</summary>
        <p>{S.boundary}</p>
        {!!result?.skippedFields && <p>{S.budget}</p>}
      </details>
    </div>
  );
}
export function LoadedSearchResults({
  hits,
  title,
  onChoose,
  selected,
  onSelect,
  id,
}: {
  hits: readonly LoadedSearchHit[];
  title: (key: string) => string;
  onChoose: (hit: LoadedSearchHit) => void;
  selected?: number;
  onSelect?: (index: number) => void;
  id?: string;
}) {
  return (
    <>
      {hits.map((hit, index) => (
        <button
          key={`${hit.threadKey}:${hit.itemId}:${index}`}
          id={id ? `${id}-${index}` : undefined}
          type="button"
          className="loaded-search-hit"
          role={id ? "option" : undefined}
          aria-selected={id ? selected === index : undefined}
          tabIndex={id ? -1 : undefined}
          onMouseEnter={() => onSelect?.(index)}
          onClick={() => onChoose(hit)}
        >
          <strong>{title(hit.threadKey)}</strong>
          <small>
            {hit.role === "user" ? S.user : S.agent}
            {hit.attachmentIndex !== null ? ` · ${S.attachment}` : ""}
          </small>
          <span>
            {hit.before}
            <mark>{hit.match}</mark>
            {hit.after}
          </span>
        </button>
      ))}
    </>
  );
}
