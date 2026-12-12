import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("../runtime/sessions", () => ({
  useThreadsSnapshot: () => ({ version: 1, threads: new Map(), index: [] }),
}));
vi.mock("../runtime/collections", () => ({
  useCollections: () => ({ groups: [], assignments: {} }),
}));
import { CommandPalette } from "./CommandPalette";
import { LoadedSearchSummary } from "./LoadedSearchResults";
import { LOADED_SEARCH_STRINGS as S } from "../runtime/loaded_search_strings";

it("offers explicit metadata and loaded-body scopes without opening a conversation", () => {
  const onSelect = vi.fn();
  const html = renderToStaticMarkup(
    <CommandPalette agents={[]} onClose={() => {}} onSelect={onSelect} />,
  );
  expect(html).toContain("已加载正文");
  expect(html).toContain("对话资料");
  expect(onSelect).not.toHaveBeenCalled();
});

it("leads with the result, keeps real coverage limitations visible and discloses the static scope separately", () => {
  const result = {
    hits: [],
    conversations: 1,
    loaded: 1,
    unloaded: 0,
    unavailable: 0,
    fields: 2,
    skippedFields: 0,
    matches: 0,
    limited: false,
  };
  const summary = (overrides: Partial<typeof result> = {}) =>
    renderToStaticMarkup(
      <LoadedSearchSummary
        result={{ ...result, ...overrides }}
        query="目标"
        busy={false}
        failed={false}
      />,
    );
  const clean = summary();
  expect(clean.indexOf(S.empty)).toBeLessThan(clean.indexOf(S.coverage(1)));
  expect(clean).not.toContain(S.unloaded(0));
  expect(clean).not.toContain(S.unavailable(0));
  expect(clean).not.toContain(S.budget);
  const limited = summary({
    unavailable: 2,
    unloaded: 3,
    skippedFields: 4,
    matches: 205,
  });
  const [status, details] = limited.split("<details");
  for (const text of [
    S.matches(205),
    S.limited,
    S.unloaded(3),
    S.unavailable(2),
    S.skipped(4),
  ])
    expect(status).toContain(text);
  expect(status).not.toContain(S.boundary);
  expect(details).toContain(S.boundary);
  expect(details).toContain(S.budget);
});
