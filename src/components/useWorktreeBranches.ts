import { useEffect, useRef, useState } from "react";
import { worktrees } from "../runtime/worktrees";
import type { WorktreeRef } from "../runtime/worktree_types";
import { worktreeFailureMessage } from "../runtime/worktree_strings";

type Page = {
  version?: string;
  refs: readonly WorktreeRef[];
  cursor?: string | null;
};
const empty: Page = { refs: [] };

/** The component is keyed by its inspection. The operation receipt invalidates earlier pages. */
export function useWorktreeBranches(
  inspectionId: string,
  version: string | undefined,
  active: boolean,
  existing: boolean,
  current: () => boolean,
) {
  const [cache, setCache] = useState<Page>(empty);
  const [progress, setProgress] = useState({ reading: false, error: "" });
  const page = cache.version === version ? cache : empty;
  const flight = useRef<object | null>(null);
  const latest = useRef({
    inspectionId,
    version,
    active,
    existing,
    current,
    page,
  });
  latest.current = { inspectionId, version, active, existing, current, page };
  async function load() {
    const source = latest.current;
    const { cursor, refs } = source.page;
    if (
      !source.active ||
      !source.current() ||
      flight.current ||
      cursor === null ||
      refs.length >= 1000
    )
      return;
    const request = {};
    flight.current = request;
    const owns = () =>
      flight.current === request &&
      latest.current.active &&
      latest.current.current() &&
      latest.current.version === source.version &&
      latest.current.inspectionId === source.inspectionId &&
      latest.current.existing === source.existing;
    setProgress({ reading: true, error: "" });
    try {
      const result = await worktrees.refs(source.inspectionId, cursor);
      if (!owns()) return;
      const seen = new Set(refs.map((row) => row.ref));
      const added = result.refs.filter((row) => {
        if (seen.has(row.ref)) return false;
        seen.add(row.ref);
        return true;
      });
      setCache({
        version: source.version,
        refs: [...refs, ...added].slice(0, 1000),
        cursor: result.nextCursor === cursor ? null : result.nextCursor,
      });
      setProgress({ reading: false, error: "" });
    } catch (error) {
      if (owns())
        setProgress({ reading: false, error: worktreeFailureMessage(error) });
    } finally {
      if (flight.current === request) flight.current = null;
    }
  }
  useEffect(() => {
    // Forgetting the last operation can return version to undefined. Retire its old rows for good.
    setCache((previous) =>
      previous.version === version ? previous : { ...empty, version },
    );
    setProgress({ reading: false, error: "" });
    let here = true;
    if (active && existing && latest.current.page.cursor === undefined)
      queueMicrotask(() => {
        if (here) void load();
      });
    return () => {
      here = false;
      flight.current = null;
    };
  }, [inspectionId, version, active, existing]);
  return { ...page, ...progress, load };
}
