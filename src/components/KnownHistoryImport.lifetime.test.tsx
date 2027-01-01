import { expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from "react";
const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as unknown[],
  cleanup: [] as (() => void)[],
  choose: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = h.cursor++;
    if (!(i in h.slots)) h.slots[i] = initial;
    return [h.slots[i], (v: unknown) => (h.slots[i] = v)];
  },
  useRef: (initial: unknown) => {
    const i = h.cursor++;
    return h.slots[i] ?? (h.slots[i] = { current: initial });
  },
  useLayoutEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    if (cleanup) h.cleanup.push(cleanup);
  },
}));
vi.mock("../runtime/dialogs", () => ({ chooseDirectory: h.choose }));
vi.mock("./HistoryPreviewBody", () => ({
  renderHistoryPreviewBody: () => null,
}));
import { KnownHistoryImport } from "./KnownHistoryImport";
import { IMPORT_STRINGS as S } from "../runtime/import_strings";

function deferred() {
  let resolve!: (v?: any) => void;
  const promise = new Promise<any>((r) => (resolve = r));
  return { promise, resolve };
}
function nodes(node: ReactNode): any[] {
  const result: any[] = [];
  Children.forEach(node, (c) => {
    if (isValidElement<any>(c)) {
      result.push(c);
      result.push(
        ...nodes((c as ReactElement<{ children?: ReactNode }>).props.children),
      );
    }
  });
  return result;
}
it("keeps the read focus anchor while busy without allowing another action", async () => {
  h.cursor = 0;
  h.slots = ["owned-id", "/owned"];
  h.cleanup = [];
  const run = vi.fn(),
    read = vi.fn(),
    release = vi.fn();
  const tree = KnownHistoryImport({
    reader: {
      preview: null,
      state: { saved: null, error: null },
      retire: vi.fn(),
    } as any,
    busy: true,
    idDraft: { value: "" },
    canReadOfficial: true,
    findSaved: vi.fn(),
    initialCwd: "/owned",
    current: () => true,
    run,
    read,
    release,
    openExisting: vi.fn(),
    add: vi.fn(),
  });
  const button = nodes(tree).find(
    (n) => n.type === "button" && n.props.children === S.knownRead,
  );
  expect(button.props.disabled).toBe(false);
  expect(button.props["aria-disabled"]).toBe(true);
  const preventDefault = vi.fn();
  button.props.onMouseDown({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  button.props.onClick();
  button.props.onClick();
  expect(run).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  expect(release).not.toHaveBeenCalled();
});
it.each(["read-after-release", "directory-after-modal"])(
  "rejects %s after child layout cleanup before parent passive cleanup",
  async (which) => {
    h.cursor = 0;
    h.slots = ["owned-id", "/owned"];
    h.cleanup = [];
    h.choose.mockReset();
    const wait = deferred(),
      retire = vi.fn(),
      read = vi.fn(async () => {}),
      release = vi.fn(async () => {}),
      jobs: Promise<void>[] = [];
    if (which === "read-after-release")
      release.mockReturnValueOnce(wait.promise);
    else h.choose.mockReturnValueOnce(wait.promise);
    const tree = KnownHistoryImport({
      reader: {
        preview: null,
        state: { saved: null, error: null },
        retire,
        reset: vi.fn(),
      } as any,
      busy: false,
      idDraft: { value: "" },
      canReadOfficial: true,
      findSaved: vi.fn(),
      initialCwd: "/owned",
      current: () => true,
      run: async (action) => {
        const job = action();
        jobs.push(job);
        await job;
      },
      release,
      read,
      openExisting: vi.fn(),
      add: vi.fn(),
    });
    const label =
      which === "read-after-release" ? S.knownRead : S.chooseLocation;
    const button = nodes(tree).find(
      (n) => n.type === "button" && n.props.children === label,
    );
    expect(button).toBeDefined();
    button.props.onClick();
    for (const cleanup of h.cleanup) cleanup(); // Child commit cleanup; parent passive mounted flag is intentionally still true.
    expect(retire).toHaveBeenCalled();
    wait.resolve("/new-owned");
    await Promise.all(jobs);
    expect(read).not.toHaveBeenCalled();
    if (which === "directory-after-modal")
      expect(release).not.toHaveBeenCalled();
  },
);

it.each([false, true])(
  "looks up a saved ID from the visible control without a folder (official read %s)",
  (canReadOfficial) => {
    h.slots = [];
    h.cleanup = [];
    const idDraft = { value: "" };
    const findSaved = vi.fn();
    const run = vi.fn();
    const read = vi.fn();
    const release = vi.fn();
    const openExisting = vi.fn();
    const reader = {
      state: {},
      preview: null,
      retire: vi.fn(),
      reset: vi.fn(),
    } as any;
    const render = () => {
      h.cursor = 0;
      return nodes(
        KnownHistoryImport({
          reader,
          idDraft,
          canReadOfficial,
          findSaved,
          busy: false,
          initialCwd: null,
          current: () => true,
          run,
          release,
          read,
          openExisting,
          add: vi.fn(),
        }),
      );
    };
    const find = () =>
      render().find(
        (n) => n.type === "button" && n.props.children === S.savedLookup,
      );
    expect(find().props.disabled).toBe(true);
    render()
      .find((n) => n.type === "input")
      .props.onChange({ target: { value: "  owned-id  " } });
    find().props.onClick();
    expect(findSaved).toHaveBeenCalledExactlyOnceWith("owned-id");
    expect(
      render().some(
        (n) =>
          n.props.children ===
          (canReadOfficial ? S.savedLookupNeedsFolder : S.savedLookupMiss),
      ),
    ).toBe(true);
    expect(idDraft.value).toBe("  owned-id  ");
    const row = { id: "owned", cwd: "/original", nativeSessionId: "owned-id" };
    findSaved.mockReturnValueOnce(row);
    find().props.onClick();
    expect(
      render().some(
        (n) =>
          Array.isArray(n.props.children) &&
          n.props.children.includes("/original"),
      ),
    ).toBe(true);
    expect(openExisting).not.toHaveBeenCalled();
    render()
      .find((n) => n.type === "button" && n.props.children === S.open)
      .props.onClick();
    expect(openExisting).toHaveBeenCalledExactlyOnceWith(
      row,
      expect.any(Function),
    );
    for (const action of [run, release, read])
      expect(action).not.toHaveBeenCalled();
  },
);

it("does not offer another load for a protected old target until the user changes it", () => {
  h.cursor = 0;
  h.slots = ["typed", "/requested"];
  h.cleanup = [];
  const run = vi.fn();
  const reader = {
    state: { saved: null, error: S.textOnlyHistory },
    preview: null,
    retire: vi.fn(),
    reset: vi.fn(),
  };
  const tree = KnownHistoryImport({
    reader: reader as any,
    busy: false,
    idDraft: { value: "typed" },
    canReadOfficial: true,
    findSaved: vi.fn(),
    initialCwd: "/requested",
    current: () => true,
    run,
    release: vi.fn(),
    read: vi.fn(),
    openExisting: vi.fn(),
    add: vi.fn(),
  });
  const button = nodes(tree).find(
    (n) => n.type === "button" && n.props.children === S.knownRead,
  );
  expect(button.props.disabled).toBe(true);
  button.props.onClick();
  expect(run).not.toHaveBeenCalled();
  expect(
    nodes(tree).some(
      (n) => n.props.role === "alert" && n.props.children === S.textOnlyHistory,
    ),
  ).toBe(true);
});
