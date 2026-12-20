import { FileFeedbackEditor } from "./FileFeedbackEditor";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  slots: [] as { value?: unknown; deps?: unknown[]; cleanup?: () => void }[],
  cursor: 0,
  effects: [] as (() => void)[],
  inspectLink: vi.fn(),
  checkRevision: vi.fn(),
  readText: vi.fn(),
  readBlock: vi.fn(),
  readVisual: vi.fn(),
  open: vi.fn(),
  reveal: vi.fn(),
  copy: vi.fn(),
  save: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: h.save }));
vi.mock("../runtime/file_delivery", () => ({
  fileDelivery: {
    inspectLink: h.inspectLink,
    checkRevision: h.checkRevision,
    readText: h.readText,
    readVisual: h.readVisual,
    open: h.open,
    reveal: h.reveal,
    copy: h.copy,
  },
}));
vi.mock("../runtime/text_block_preview", async (original) => ({
  ...(await original<typeof import("../runtime/text_block_preview")>()),
  readTextBlock: h.readBlock,
}));
vi.mock("./TextBlockPreview", () => ({
  TextBlockPreview: ({ initial }: { initial: { text: string } }) => (
    <div>{initial.text}</div>
  ),
}));
vi.mock("./VisualFilePreview", () => ({
  VisualFilePreview: ({
    preview,
  }: {
    preview: { file: { version: string } };
  }) => <div data-visual-version={preview.file.version} />,
}));
vi.mock("./WorkbookFilePreview", () => ({
  WorkbookFilePreview: ({
    file,
    active,
  }: {
    file: { version: string };
    active: boolean;
  }) => <div data-workbook-version={file.version} data-active={active} />,
}));
vi.mock("./DocxFilePreview", () => ({
  DocxFilePreview: ({
    file,
    active,
  }: {
    file: { version: string };
    active: boolean;
  }) => (
    <div data-document-version={file.version} data-document-active={active} />
  ),
}));
vi.mock("react", async (original) => {
  const effect = (callback: () => void | (() => void), deps: unknown[]) => {
    const index = h.cursor++;
    const slot = h.slots[index];
    if (!slot || deps.some((value, i) => !Object.is(value, slot.deps?.[i])))
      h.effects.push(() => {
        slot?.cleanup?.();
        h.slots[index].cleanup = callback() || undefined;
      });
    h.slots[index] = { deps, cleanup: slot?.cleanup };
  };
  return {
    ...(await original<typeof import("react")>()),
    useState: (initial: unknown) => {
      const slot = (h.slots[h.cursor++] ??= {
        value:
          typeof initial === "function"
            ? (initial as () => unknown)()
            : initial,
      });
      return [
        slot.value,
        (next: unknown) => {
          slot.value =
            typeof next === "function"
              ? (next as (v: unknown) => unknown)(slot.value)
              : next;
        },
      ];
    },
    useRef: (initial: unknown) =>
      (h.slots[h.cursor++] ??= { value: { current: initial } }).value,
    useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
    useEffect: effect,
    useLayoutEffect: effect,
  };
});

import { OpenedFileView, type OpenedFileViewProps } from "./OpenedFileView";
import { FILE_OPEN_STRINGS as S } from "../runtime/file_open_strings";
import { FILE_DELIVERY_STRINGS as D } from "../runtime/file_delivery_strings";
import { TEXT_BLOCK_STRINGS as T } from "../runtime/text_block_strings";
import { fileCopyJobs } from "../runtime/file_copy_jobs";
import { FILE_COPY_STRINGS as C } from "../runtime/file_copy_strings";
import { VISUAL_PREVIEW_STRINGS as V } from "../runtime/visual_preview";
import type { PdfPreviewCandidate } from "./VisualFilePreview";
import type { ImagePreviewCandidate } from "./visual_file_replacement";
import { MAX_IMAGE_BYTES } from "../runtime/image_bytes";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { composerDrafts, fileFeedbackDrafts } from "../runtime/drafts";
import { FileFeedbackDrafts } from "./FileFeedbackDrafts";
import type { PreviewContentStatus } from "../runtime/preview_capture";

const receipt = {
  root: "/work",
  path: "/work/result.md",
  resolvedPath: "/work/result.md",
  name: "result.md",
  size: 10,
  sha256: "sha-a",
  version: "v1",
};
let props: OpenedFileViewProps;
type Element = ReactElement<Record<string, unknown>>;
function elements(tree: ReactNode): Element[] {
  const found: Element[] = [];
  Children.forEach(tree, (child) => {
    if (isValidElement<Record<string, unknown>>(child))
      found.push(
        child,
        ...elements(
          child.type === FileFeedbackEditor
            ? FileFeedbackEditor(
                child.props as unknown as Parameters<
                  typeof FileFeedbackEditor
                >[0],
              )
            : (child.props.children as ReactNode),
        ),
      );
  });
  return found;
}
function render(next = props) {
  props = next;
  h.cursor = 0;
  const tree = OpenedFileView(next);
  for (const effect of h.effects.splice(0)) effect();
  return { nodes: elements(tree), html: renderToStaticMarkup(tree) };
}
function button(label: string) {
  return render().nodes.find(
    (node) => node.type === "button" && node.props.children === label,
  );
}
function click(label: string) {
  const found = button(label);
  expect(found, label).toBeDefined();
  (found!.props.onClick as () => void)();
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function ready() {
  render();
  await vi.waitFor(() => expect(button(S.open)).toBeDefined());
}
const drain = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  for (const key of ["opened-file-test", "other-file-test"]) {
    for (const entry of Object.values(fileFeedbackDrafts.entries(key)))
      fileFeedbackDrafts.clear(key, entry.path);
    composerDrafts.clear(`session:${key}`);
  }
  h.slots.length = 0;
  h.effects.length = 0;
  h.cursor = 0;
  for (const mock of [
    h.inspectLink,
    h.checkRevision,
    h.readText,
    h.readBlock,
    h.readVisual,
    h.open,
    h.reveal,
    h.copy,
    h.save,
  ])
    mock.mockReset();
  h.inspectLink.mockResolvedValue(receipt);
  h.checkRevision.mockResolvedValue({ kind: "hintUnchanged" });
  h.readText.mockResolvedValue({ file: receipt, text: "# Real disk content" });
  props = {
    threadKey: "opened-file-test",
    path: "result.md",
    workingDirectory: "/work",
    active: true,
    selectionKey: "task-a:1",
    onOpenHtml: vi.fn(),
  };
});

afterEach(() => {
  for (const slot of h.slots) slot.cleanup?.();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(["missing", "redirected", "notFile", "unreadable"])(
  "withdraws the selected Markdown when its revision check reports %s",
  async (code) => {
    vi.useFakeTimers();
    await ready();
    h.checkRevision.mockRejectedValueOnce({ code });
    await vi.advanceTimersByTimeAsync(5000);
    expect(render().html).not.toContain("Real disk content");
    expect(button(S.retry)).toBeDefined();

    h.checkRevision.mockRejectedValueOnce({ code });
    click(S.retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checkRevision).toHaveBeenLastCalledWith(receipt, "content");
    expect(h.inspectLink).toHaveBeenCalledOnce();
    expect(h.readText).toHaveBeenCalledOnce();
  },
);

it("manually rechecks the original Markdown before reading another version", async () => {
  vi.useFakeTimers();
  await ready();
  h.checkRevision.mockRejectedValueOnce({ code: "redirected" });
  click(S.refresh);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.checkRevision).toHaveBeenCalledWith(receipt, "content");
  expect(h.inspectLink).toHaveBeenCalledOnce();
  expect(h.readText).toHaveBeenCalledOnce();
  expect(render().html).not.toContain("Real disk content");
});

it.each([null, "/picked/result.md"])(
  "keeps a withdrawn preview closed after the save dialog returns %s",
  async (destination) => {
    vi.useFakeTimers();
    await ready();
    const check = deferred<unknown>();
    const dialog = deferred<string | null>();
    const copy = vi.spyOn(fileCopyJobs, "begin").mockResolvedValue(undefined);
    h.checkRevision.mockReturnValueOnce(check.promise);
    h.save.mockReturnValueOnce(dialog.promise);
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.checkRevision).toHaveBeenCalledOnce();
    click(T.save);
    expect(render().html).toContain(S.pending);

    check.reject({ code: "missing" });
    await vi.advanceTimersByTimeAsync(0);
    expect(button(S.retry)?.props.disabled).toBe(true);
    dialog.resolve(destination);
    await vi.advanceTimersByTimeAsync(0);

    expect(button(S.retry)?.props.disabled).toBe(false);
    expect(copy).not.toHaveBeenCalled();
    expect(render().html).not.toContain("Real disk content");
    expect(render().html).toContain(S.withdrawn.missing);
  },
);

it.each([
  ["automatic", "文件或位置已变化，请重新检查"],
  ["manual", "文件已无法读取，请检查位置和访问权限"],
  ["hidden", "文件已无法读取，请检查位置和访问权限"],
] as const)(
  "keeps the original receipt after a late native text read failure (%s)",
  async (route, failure) => {
    vi.useFakeTimers();
    await ready();
    const next = { ...receipt, version: "review-v2", sha256: "review-sha2" };
    const read = deferred<{ file: typeof receipt; text: string }>();
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: next });
    h.readText.mockReturnValueOnce(read.promise);
    if (route === "manual") click(S.refresh);
    await vi.advanceTimersByTimeAsync(route === "manual" ? 0 : 5000);
    expect(h.readText).toHaveBeenLastCalledWith(next);
    if (route === "hidden") {
      render();
      render({ ...props, active: false });
      render();
      render({ ...props, active: true });
    }
    read.reject(failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(render().html).not.toContain("Real disk content");
    h.checkRevision.mockRejectedValueOnce({ code: "redirected" });
    click(S.retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checkRevision).toHaveBeenLastCalledWith(receipt, "content");
    expect(h.inspectLink).toHaveBeenCalledOnce();
  },
);

it("waits for another explicit recheck after a manual check returns pending", async () => {
  vi.useFakeTimers();
  await ready();
  const check = deferred<unknown>();
  h.checkRevision.mockReturnValueOnce(check.promise);
  click(S.refresh);
  expect(render().html).toContain(S.loading);
  check.reject({ code: "pending" });
  await vi.advanceTimersByTimeAsync(0);
  expect(render().html).toContain("Real disk content");
  expect(render().html).toContain(S.revisionNotices.pending);
  await vi.advanceTimersByTimeAsync(20000);
  expect(h.checkRevision).toHaveBeenCalledOnce();
  h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: receipt });
  click(S.refresh);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.checkRevision).toHaveBeenCalledTimes(2);
});

it.each([
  ["pending", true],
  ["busy", true],
  ["pending", false],
  ["verified", true],
  ["verified", false],
] as const)(
  "honours revoked access during a newer refresh after hiding inline text (%s, revoked first %s)",
  async (outcome, revokedFirst) => {
    vi.useFakeTimers();
    await ready();
    const next = { ...receipt, version: "review-v2", sha256: "review-sha2" };
    const read = deferred<{ file: typeof receipt; text: string }>();
    const manual = deferred<unknown>();
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: next });
    h.readText.mockReturnValueOnce(read.promise);
    await vi.advanceTimersByTimeAsync(5000);
    render();
    expect(h.readText).toHaveBeenLastCalledWith(next);
    render({ ...props, active: false });
    render();
    render({ ...props, active: true });
    h.checkRevision.mockReturnValueOnce(manual.promise);
    expect(button(S.refresh)?.props.disabled).toBeFalsy();
    click(S.refresh);
    expect(h.checkRevision).toHaveBeenLastCalledWith(receipt, "content");
    expect(render().html).toContain(S.loading);
    const revoke = () => read.reject("文件已无法读取，请检查位置和访问权限");
    const settle = () => {
      if (outcome !== "verified") return manual.reject({ code: outcome });
      const fresh = { ...receipt, version: "review-v3", sha256: "review-sha3" };
      h.readText.mockResolvedValueOnce({
        file: fresh,
        text: "Fresh after review",
      });
      manual.resolve({ kind: "verified", file: fresh });
    };
    if (revokedFirst) revoke();
    else settle();
    await vi.advanceTimersByTimeAsync(0);
    const interim = render().html;
    if (revokedFirst) {
      expect(interim).not.toContain("Real disk content");
      expect(button(S.retry)?.props.disabled).toBe(true);
      for (const label of [T.openLocation, T.revealLocation]) {
        const action = button(label);
        if (action) expect(action.props.disabled).toBe(true);
      }
      settle();
    } else {
      if (outcome === "verified")
        expect(interim).toContain("Fresh after review");
      revoke();
    }
    await vi.advanceTimersByTimeAsync(0);
    const current = render().html;
    expect(current).not.toContain("Real disk content");
    if (outcome === "verified") {
      expect(current).toContain("Fresh after review");
      expect(button(S.open)).toBeDefined();
      return;
    }
    expect(current).toContain(S.withdrawn.unreadable);
    expect(button(S.open)).toBeUndefined();
    expect(button(T.save)).toBeUndefined();
    expect(button(S.feedback)).toBeUndefined();
    expect(button(S.retry)?.props.disabled).toBe(false);
    const fresh = { ...receipt, version: "retry-v4", sha256: "retry-sha4" };
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: fresh });
    h.readText.mockResolvedValueOnce({ file: fresh, text: "Verified retry" });
    click(S.retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checkRevision).toHaveBeenLastCalledWith(receipt, "content");
    expect(h.inspectLink).toHaveBeenCalledOnce();
    expect(render().html).toContain("Verified retry");
  },
);

it.each([
  ["automatic first", "missing", "pending"],
  ["manual first", "redirected", "busy"],
] as const)(
  "withdraws inline text after identity loss during a concurrent manual refresh (%s)",
  async (order, loss, wait) => {
    vi.useFakeTimers();
    await ready();
    const automatic = deferred<unknown>();
    const manual = deferred<unknown>();
    h.checkRevision
      .mockReturnValueOnce(automatic.promise)
      .mockReturnValueOnce(manual.promise);
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(receipt, "hint");

    click(S.refresh);
    expect(h.checkRevision).toHaveBeenNthCalledWith(2, receipt, "content");
    const loading = render().html;
    expect(loading).toContain(S.loading);
    expect(loading).not.toContain("Real disk content");
    expect(button(S.open)).toBeUndefined();
    expect(button(T.save)).toBeUndefined();

    if (order === "automatic first") {
      automatic.reject({ code: loss });
      await vi.advanceTimersByTimeAsync(0);
      render();
      manual.reject({ code: wait });
    } else {
      manual.reject({ code: wait });
      await vi.advanceTimersByTimeAsync(0);
      expect(render().html).toContain(S.revisionNotices[wait]);
      automatic.reject({ code: loss });
    }
    await vi.advanceTimersByTimeAsync(0);
    const result = render().html;
    expect(result).not.toContain("Real disk content");
    expect(result).toContain(S.withdrawn[loss]);
    expect(button(S.open)).toBeUndefined();
    expect(button(T.save)).toBeUndefined();
    expect(button(S.feedback)).toBeUndefined();
  },
);

it.each(["automatic first", "manual first"])(
  "shows a freshly verified inline version after the old receipt loses access (%s)",
  async (order) => {
    vi.useFakeTimers();
    await ready();
    const automatic = deferred<unknown>();
    const manual = deferred<unknown>();
    const next = { ...receipt, version: "fresh-v2", sha256: "fresh-sha2" };
    h.checkRevision
      .mockReturnValueOnce(automatic.promise)
      .mockReturnValueOnce(manual.promise);
    h.readText.mockResolvedValueOnce({
      file: { ...next },
      text: "Fresh disk content",
    });
    await vi.advanceTimersByTimeAsync(5000);
    click(S.refresh);
    expect(render().html).not.toContain("Real disk content");

    if (order === "automatic first") {
      automatic.reject({ code: "missing" });
      await vi.advanceTimersByTimeAsync(0);
      expect(render().html).not.toContain("Real disk content");
      manual.resolve({ kind: "verified", file: next });
    } else {
      manual.resolve({ kind: "verified", file: next });
      await vi.advanceTimersByTimeAsync(0);
      expect(render().html).toContain("Fresh disk content");
      automatic.reject({ code: "missing" });
    }
    await vi.advanceTimersByTimeAsync(0);
    const result = render().html;
    expect(h.readText).toHaveBeenLastCalledWith(next);
    expect(result).toContain("Fresh disk content");
    expect(result).not.toContain(S.withdrawn.missing);
    expect(result).not.toContain("Real disk content");
    expect(button(S.open)).toBeDefined();
  },
);

it.each(["manual", "automatic", "pagination", "busy pagination"])(
  "preserves the verified scope of large-file text after %s failure",
  async (route) => {
    vi.useFakeTimers();
    const file = { ...receipt, size: 2 * 1024 * 1024 };
    const block = { file, text: "Previous disk fragment" };
    h.inspectLink.mockResolvedValue(file);
    h.readBlock.mockResolvedValue(block);
    await ready();
    const original = render();
    expect(original.html).toContain(block.text);
    const child = original.nodes.find((node) => node.props.initial === block);
    const status = child!.props.onStatus as (
      value: PreviewContentStatus,
    ) => void;
    status({ file, state: "ready" });
    render();

    if (route === "manual") {
      h.checkRevision.mockRejectedValueOnce({ code: "redirected" });
      click(S.refresh);
      await vi.advanceTimersByTimeAsync(0);
    } else if (route === "automatic") {
      h.checkRevision.mockRejectedValueOnce({ code: "redirected" });
      await vi.advanceTimersByTimeAsync(5000);
    } else {
      status({
        file,
        state: "failed",
        code: route === "busy pagination" ? "busy" : "changed",
      });
    }

    if (route === "busy pagination") {
      expect(render().html).toContain(block.text);
      expect(render().html).toContain(S.revisionNotices.refreshFailed);
      return;
    }

    expect(render().html).not.toContain(block.text);
    h.checkRevision.mockRejectedValueOnce({ code: "redirected" });
    click(S.retry);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checkRevision).toHaveBeenLastCalledWith(file, "content");
    expect(h.inspectLink).toHaveBeenCalledOnce();
    expect(h.readBlock).toHaveBeenCalledOnce();
  },
);

it("keeps large-file content withdrawn when a concurrent manual refresh remains pending", async () => {
  vi.useFakeTimers();
  const file = { ...receipt, size: 2 * 1024 * 1024 };
  const previous = "Previous disk fragment";
  const automatic = deferred<unknown>();
  const manual = deferred<unknown>();
  h.inspectLink.mockResolvedValue(file);
  h.readBlock.mockResolvedValue({ file: { ...file }, text: previous });
  h.checkRevision
    .mockReturnValueOnce(automatic.promise)
    .mockReturnValueOnce(manual.promise);
  await ready();
  expect(render().html).toContain(previous);
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "hint");

  click(S.refresh);
  expect(h.checkRevision).toHaveBeenNthCalledWith(2, file, "content");
  automatic.reject({ code: "missing" });
  await vi.advanceTimersByTimeAsync(0);
  expect(render().html).toContain(S.withdrawn.missing);
  expect(render().html).not.toContain(previous);

  manual.reject({ code: "pending" });
  await vi.advanceTimersByTimeAsync(0);
  const result = render().html;
  expect(result).toContain(S.withdrawn.missing);
  expect(result).not.toContain(previous);
  expect(button(S.open)).toBeUndefined();
  expect(button(T.save)).toBeUndefined();
  expect(button(S.feedback)).toBeUndefined();
});

it("withdraws the large-file preview if its manual recheck reports removal while hidden", async () => {
  vi.useFakeTimers();
  const file = { ...receipt, size: 2 * 1024 * 1024 };
  const previous = "Previous disk fragment";
  const manual = deferred<unknown>();
  h.inspectLink.mockResolvedValue(file);
  h.readBlock.mockResolvedValue({ file: { ...file }, text: previous });
  h.checkRevision.mockReturnValueOnce(manual.promise);
  await ready();
  expect(render().html).toContain(previous);

  click(S.refresh);
  expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
  render({ ...props, active: false });
  render();
  manual.reject({ code: "missing" });
  await vi.advanceTimersByTimeAsync(0);
  const result = render({ ...props, active: true }).html;
  expect(result).toContain(S.withdrawn.missing);
  expect(result).not.toContain(previous);
  expect(button(S.open)).toBeUndefined();
  expect(button(T.save)).toBeUndefined();
});

// Independent P20 review: exercise the actual parent and monitor during the
// second asynchronous read, after checkRevision has already found a new file.
it.each(["success", "failure", "pending"])(
  "keeps the previous verified snapshot if hidden during automatic reread (%s)",
  async (outcome) => {
    vi.useFakeTimers();
    await ready();
    const next = { ...receipt, version: "review-v2", sha256: "review-sha2" };
    const read = deferred<{ file: typeof receipt; text: string }>();
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: next });
    h.readText.mockReturnValueOnce(read.promise);
    await vi.advanceTimersByTimeAsync(5000);
    render();
    expect(h.readText).toHaveBeenLastCalledWith(next);
    render({ ...props, active: false });
    render();
    render({ ...props, active: true });
    if (outcome === "success")
      read.resolve({ file: next, text: "late version two" });
    else
      read.reject(
        new Error(
          outcome === "pending"
            ? D.checkWaitExpired
            : "controlled old read failure",
        ),
      );
    await vi.advanceTimersByTimeAsync(0);
    const current = render().html;
    expect(current).toContain("Real disk content");
    expect(current).not.toContain("late version two");
    if (outcome === "pending") {
      expect(current).toContain(S.revisionNotices.pending);
      await vi.advanceTimersByTimeAsync(120000);
      expect(h.checkRevision).toHaveBeenCalledOnce();
    }
  },
);

it("does not publish an automatic reread after window visibility invalidates its owner", async () => {
  vi.useFakeTimers();
  const listeners = new Map<string, () => void>();
  const doc = {
    visibilityState: "visible",
    addEventListener: (name: string, callback: () => void) =>
      listeners.set(name, callback),
    removeEventListener: (name: string) => listeners.delete(name),
  };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", {
    addEventListener: (name: string, callback: () => void) =>
      listeners.set(name, callback),
    removeEventListener: (name: string) => listeners.delete(name),
  });
  {
    await ready();
    const next = { ...receipt, version: "review-v2", sha256: "review-sha2" };
    const read = deferred<{ file: typeof receipt; text: string }>();
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: next });
    h.readText.mockReturnValueOnce(read.promise);
    await vi.advanceTimersByTimeAsync(5000);
    render();
    expect(h.readText).toHaveBeenLastCalledWith(next);
    doc.visibilityState = "hidden";
    expect(listeners.has("visibilitychange")).toBe(true);
    listeners.get("visibilitychange")!();
    read.resolve({ file: next, text: "late version two" });
    await vi.advanceTimersByTimeAsync(0);
    const current = render().html;
    expect(current).toContain("Real disk content");
    expect(current).not.toContain("late version two");
  }
});

it("keeps the pending outcome of an automatic content read distinct from a finished failure", async () => {
  vi.useFakeTimers();
  await ready();
  const next = { ...receipt, version: "review-v2", sha256: "review-sha2" };
  h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: next });
  h.readText.mockRejectedValueOnce(new Error(D.checkWaitExpired));
  await vi.advanceTimersByTimeAsync(5000);
  expect(render().html).toContain("Real disk content");
  expect(render().html).toContain(S.revisionNotices.pending);
  render({ ...props, active: false });
  render({ ...props, active: true });
  await vi.advanceTimersByTimeAsync(120000);
  expect(h.checkRevision).toHaveBeenCalledOnce();
});

it.each([false, true])(
  "retains the visible old PDF page's readiness after failed automatic refresh (navigate=%s)",
  async (navigate) => {
    vi.useFakeTimers();
    const file = {
      ...receipt,
      path: "/work/result.pdf",
      resolvedPath: "/work/result.pdf",
      name: "result.pdf",
      size: 6,
      sha256: "a".repeat(64),
    };
    const visual = { file, mimeType: "application/pdf", data: btoa("%PDF-1") };
    h.inspectLink.mockResolvedValue(file);
    h.readVisual.mockResolvedValue(visual);
    await ready();
    const node = render().nodes.find((item) => item.props.preview)!;
    const report = node.props.onReadiness as (value: unknown) => void;
    report({
      source: visual,
      location: { kind: "pdf", page: 1, pageCount: 3 },
    });
    render();
    expect(button(S.feedback)?.props.disabled).toBe(false);
    const next = { ...file, version: "review-v2", sha256: "b".repeat(64) };
    const read = deferred<typeof visual>();
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: next });
    h.readVisual.mockReturnValueOnce(read.promise);
    await vi.advanceTimersByTimeAsync(5000);
    render();
    if (navigate) {
      report({ source: visual, location: null });
      report({
        source: visual,
        location: { kind: "pdf", page: 2, pageCount: 3 },
      });
      render();
    }
    read.reject(new Error("controlled visual refresh failure"));
    await vi.advanceTimersByTimeAsync(0);
    render();
    expect(button(S.feedback)?.props.disabled).toBe(false);
    click(S.feedback);
    expect(button(`针对当前第 ${navigate ? 2 : 1} 页`)).toBeDefined();
  },
);

it.each([
  ["automatic", "failure"],
  ["manual", "failure"],
  ["automatic", "success"],
  ["manual", "hidden"],
  ["manual", "abort-after-draw"],
])(
  "keeps the ready PDF until the verified %s refresh finishes drawing (%s)",
  async (trigger, outcome) => {
    vi.useFakeTimers();
    const file = {
      ...receipt,
      path: "/work/result.pdf",
      resolvedPath: "/work/result.pdf",
      name: "result.pdf",
      size: 6,
      sha256: "a".repeat(64),
    };
    const visual = { file, mimeType: "application/pdf", data: btoa("%PDF-1") };
    const next = { ...file, version: "review-v2", sha256: "b".repeat(64) };
    const replacement = { ...visual, file: next };
    h.inspectLink.mockResolvedValueOnce(file);
    h.readVisual.mockResolvedValueOnce(visual);
    await ready();
    const report = render().nodes.find((item) => item.props.preview)!.props
      .onReadiness as (value: unknown) => void;
    report({
      source: visual,
      location: { kind: "pdf", page: 2, pageCount: 3 },
    });
    expect(button(S.feedback)?.props.disabled).toBe(false);
    const contentId = `disk:${JSON.stringify([file.resolvedPath, file.version, file.sha256])}`;
    const opinion = {
      contentId,
      text: "Old exact page opinion",
      selection: null,
      scope: "file" as const,
      anchor: { kind: "pdf-page" as const, page: 2, pageCount: 3 },
    };
    fileFeedbackDrafts.update(props.threadKey, file.resolvedPath, opinion);

    h.readVisual.mockResolvedValueOnce(replacement);
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: next });
    if (trigger === "manual") {
      click(S.refresh);
      expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
      expect(h.inspectLink).toHaveBeenCalledOnce();
    }
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.readVisual.mock.calls).toEqual([[file], [next]]);
    const pending = render();
    const child = pending.nodes.find((item) => item.props.preview)!;
    expect(child.props.preview).toBe(visual);
    expect(pending.html).toContain(S.pending);
    expect(button(S.feedback)?.props.disabled).toBe(true);
    const candidate = child.props.pdfCandidate as PdfPreviewCandidate;
    expect(candidate.preview).toBe(replacement);
    expect(candidate.page).toBe(2);
    if (outcome === "hidden") {
      render({ ...props, active: false });
      expect(candidate.controller.signal.aborted).toBe(true);
      expect(candidate.current()).toBe(false);
    }
    const drawn = {
      element: { width: 40, height: 30 } as HTMLCanvasElement,
      page: 1,
      pageCount: 1,
    };
    candidate.settle(outcome === "failure" ? new Error(V.password) : drawn);
    if (outcome === "abort-after-draw") candidate.controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    if (outcome === "hidden") render({ ...props, active: true });
    const finished = render();
    const displayed = finished.nodes.find((item) => item.props.preview)!;
    expect(displayed.props.preview).toBe(
      outcome === "success" ? replacement : visual,
    );
    expect(displayed.props.pdfCandidate).toBeUndefined();
    expect(finished.html).not.toContain(S.pending);
    expect(
      fileFeedbackDrafts.read(props.threadKey, file.resolvedPath, contentId),
    ).toMatchObject(opinion);
    if (outcome === "success") {
      expect(displayed.props.drawnPdf).toEqual({
        ...drawn,
        preview: replacement,
        surface: candidate.surface,
      });
      expect(button(S.feedback)?.props.disabled).toBe(true);
      report({
        source: visual,
        location: { kind: "pdf", page: 2, pageCount: 3 },
      });
      expect(button(S.feedback)?.props.disabled).toBe(true);
      (displayed.props.onReadiness as (value: unknown) => void)({
        source: replacement,
        location: { kind: "pdf", page: 1, pageCount: 1 },
      });
      click(S.feedback);
      expect(button("针对当前第 1 页")).toBeDefined();
    } else if (outcome === "failure") {
      expect(finished.html).toContain(V.password);
      expect(finished.html).toContain(S.revisionNotices.refreshFailed);
      expect(button(S.feedback)?.props.disabled).toBe(false);
      click(S.feedback);
      expect(button("针对当前第 2 页")).toBeDefined();
      expect(render().html).toContain(opinion.text);
    }
  },
);

it.each([
  ["manual", "failure"],
  ["automatic", "failure"],
  ["automatic", "success"],
  ["manual", "hidden"],
  ["manual", "over limit"],
])(
  "keeps the visible PNG during a verified %s refresh until the replacement actually loads (%s)",
  async (trigger, outcome) => {
    vi.useFakeTimers();
    const original =
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA0PAfAAgAAn+cRUBOAAAAAElFTkSuQmCC";
    // Correct PNG structure and CRCs, but a reserved deflate block in IDAT.
    const invalid =
      "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAB0lEQVR4nAcAAAAATlVPQAAAAABJRU5ErkJggg==";
    const file = {
      ...receipt,
      path: "/work/result.png",
      resolvedPath: "/work/result.png",
      name: "result.png",
      size: Buffer.from(original, "base64").length,
      sha256: "a".repeat(64),
    };
    const old = { file, mimeType: "image/png", data: original };
    h.inspectLink.mockResolvedValueOnce(file);
    h.readVisual.mockResolvedValueOnce(old);
    await ready();
    const report = render().nodes.find((item) => item.props.preview)!.props
      .onReadiness as (value: unknown) => void;
    report({ source: old, location: { kind: "image" } });
    expect(button(S.feedback)?.props.disabled).toBe(false);
    const contentId = `disk:${JSON.stringify([file.resolvedPath, file.version, file.sha256])}`;
    const opinion = {
      contentId,
      text: "Old exact image opinion",
      selection: null,
      scope: "file" as const,
    };
    fileFeedbackDrafts.update(props.threadKey, file.resolvedPath, opinion);

    const nextData = outcome === "failure" ? invalid : original;
    const next = {
      ...file,
      version: "image-v2",
      sha256: "b".repeat(64),
      size:
        outcome === "over limit"
          ? MAX_IMAGE_BYTES + 1
          : Buffer.from(nextData, "base64").length,
    };
    const replacement = { ...old, file: next, data: nextData };
    h.readVisual.mockResolvedValueOnce(replacement);
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: next });
    if (trigger === "manual") {
      click(S.refresh);
      expect(h.checkRevision).toHaveBeenCalledExactlyOnceWith(file, "content");
      expect(h.inspectLink).toHaveBeenCalledOnce();
    }
    await vi.advanceTimersByTimeAsync(5000);
    if (outcome === "over limit") {
      expect(h.readVisual.mock.calls).toEqual([[file]]);
      const kept = render();
      expect(kept.nodes.find((item) => item.props.preview)?.props.preview).toBe(
        old,
      );
      expect(kept.html).toContain(V.limit);
      expect(kept.html).toContain(S.revisionNotices.refreshFailed);
      expect(
        fileFeedbackDrafts.read(props.threadKey, file.resolvedPath, contentId),
      ).toMatchObject(opinion);
      return;
    }
    expect(h.readVisual.mock.calls).toEqual([[file], [next]]);
    const pending = render();
    const child = pending.nodes.find((item) => item.props.preview)!;
    expect(child.props.preview).toBe(old);
    expect(pending.html).toContain(S.pending);
    expect(button(S.feedback)?.props.disabled).toBe(true);
    const candidate = child.props.imageCandidate as ImagePreviewCandidate;
    expect(candidate.preview).toBe(replacement);
    if (outcome === "hidden") {
      render({ ...props, active: false });
      expect(candidate.controller.signal.aborted).toBe(true);
      expect(candidate.current()).toBe(false);
    }
    const loaded = {
      element: { naturalWidth: 2, naturalHeight: 1 } as HTMLImageElement,
      url: `data:image/png;base64,${nextData}`,
    };
    candidate.settle(outcome === "failure" ? new Error(V.failed) : loaded);
    await vi.advanceTimersByTimeAsync(0);
    if (outcome === "hidden") render({ ...props, active: true });
    const settled = render();
    const displayed = settled.nodes.find((item) => item.props.preview)!;
    expect(displayed.props.imageCandidate).toBeUndefined();
    expect(displayed.props.preview).toBe(
      outcome === "success" ? replacement : old,
    );
    expect(settled.html).not.toContain(S.pending);
    expect(
      fileFeedbackDrafts.read(props.threadKey, file.resolvedPath, contentId),
    ).toMatchObject(opinion);
    if (outcome === "failure") {
      expect(settled.html).toContain(V.failed);
      expect(settled.html).toContain(S.revisionNotices.refreshFailed);
      expect(button(S.feedback)?.props.disabled).toBe(false);
      click(S.feedback);
      expect(render().html).toContain(opinion.text);
    } else if (outcome === "success") {
      expect(displayed.props.loadedImage).toEqual({
        ...loaded,
        preview: replacement,
        surface: candidate.surface,
      });
      report({ source: old, location: { kind: "image" } });
      expect(button(S.feedback)?.props.disabled).toBe(true);
      (displayed.props.onReadiness as (value: unknown) => void)({
        source: replacement,
        location: { kind: "image" },
      });
      expect(button(S.feedback)?.props.disabled).toBe(false);
    }
  },
);

it.each(["pending", "busy"] as const)(
  "keeps the %s version warning through a separate file action",
  async (code) => {
    vi.useFakeTimers();
    await ready();
    h.checkRevision.mockRejectedValueOnce({ code });
    click(S.refresh);
    await vi.advanceTimersByTimeAsync(0);
    expect(render().html).toContain(S.revisionNotices[code]);
    const destination = deferred<string>();
    h.save.mockReturnValueOnce(destination.promise);
    const copy = vi
      .spyOn(fileCopyJobs, "begin")
      .mockRejectedValueOnce({ code: "busy" });
    click(T.save);
    const saving = render().html;
    destination.resolve("/picked/result.md");
    await vi.advanceTimersByTimeAsync(0);
    expect(copy).toHaveBeenCalledOnce();
    const result = render().html;
    expect(result).toContain("Real disk content");
    expect(result).toContain(C.failures.busy);
    expect(result).toContain(S.revisionNotices[code]);
    expect(saving).toContain(S.revisionNotices[code]);
    h.checkRevision.mockResolvedValueOnce({ kind: "verified", file: receipt });
    click(S.refresh);
    await vi.advanceTimersByTimeAsync(0);
    expect(render().html).not.toContain(S.revisionNotices[code]);
    expect(render().html).not.toContain(C.failures.busy);
  },
);
