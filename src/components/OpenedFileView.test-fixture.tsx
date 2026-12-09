import { FileFeedbackEditor } from "./FileFeedbackEditor";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, vi } from "vitest";

const h = vi.hoisted(() => ({
  slots: [] as { value?: unknown; deps?: unknown[]; cleanup?: () => void }[],
  cursor: 0,
  effects: [] as (() => void)[],
  invoke: vi.fn(),
  inspectLink: vi.fn(),
  checkRevision: vi.fn(),
  prepareOffice: vi.fn(),
  readText: vi.fn(),
  readVisual: vi.fn(),
  readBlock: vi.fn(),
  open: vi.fn(),
  reveal: vi.fn(),
  openLocation: vi.fn(),
  revealLocation: vi.fn(),
  copy: vi.fn(),
  save: vi.fn(),
}));
vi.mock("../runtime/file_copy_jobs", () => ({
  fileCopyJobs: { begin: h.copy },
}));
vi.mock("./FileCopyJobsStatus", () => ({
  FileCopyJobsStatus: () => <div data-copy-jobs />,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: h.save }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("../runtime/office_preview_prepare", () => ({
  prepareOfficePreview: h.prepareOffice,
}));
vi.mock("../runtime/file_delivery", () => ({
  fileDelivery: {
    inspectLink: h.inspectLink,
    checkRevision: h.checkRevision,
    readText: h.readText,
    readVisual: h.readVisual,
    open: h.open,
    reveal: h.reveal,
    openSelectedLocation: h.openLocation,
    revealSelectedLocation: h.revealLocation,
    copy: h.copy,
  },
}));
vi.mock("../runtime/text_block_preview", async (original) => ({
  ...(await original<typeof import("../runtime/text_block_preview")>()),
  readTextBlock: h.readBlock,
}));
vi.mock("./TextBlockPreview", () => ({
  TextBlockPreview: ({
    initial,
  }: {
    initial: { text: string; file: { version: string } };
  }) => (
    <div data-text-block-version={initial.file.version}>{initial.text}</div>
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
vi.mock("./PptxFilePreview", () => ({
  PptxFilePreview: ({ file }: { file: { version: string } }) => (
    <div data-pptx-version={file.version} />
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
import { composerDrafts, fileFeedbackDrafts } from "../runtime/drafts";

export const receipt = {
  root: "/work",
  path: "/work/result.md",
  resolvedPath: "/work/result.md",
  name: "result.md",
  size: 10,
  sha256: "sha-a",
  version: "v1",
};
export let props: OpenedFileViewProps;
export type Element = ReactElement<Record<string, unknown>>;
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
export function render(next = props) {
  props = next;
  h.cursor = 0;
  const tree = OpenedFileView(next);
  for (const effect of h.effects.splice(0)) effect();
  return { nodes: elements(tree), html: renderToStaticMarkup(tree) };
}
export function button(label: string) {
  return render().nodes.find(
    (node) => node.type === "button" && node.props.children === label,
  );
}
export function click(label: string) {
  const found = button(label);
  expect(found, label).toBeDefined();
  (found!.props.onClick as () => void)();
}
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
export async function ready(next = props) {
  render(next);
  await vi.waitFor(() => expect(button(S.open)).toBeDefined());
}
export const drain = () => new Promise((resolve) => setTimeout(resolve, 0));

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
    h.invoke,
    h.inspectLink,
    h.checkRevision,
    h.prepareOffice,
    h.readText,
    h.readVisual,
    h.readBlock,
    h.open,
    h.reveal,
    h.openLocation,
    h.revealLocation,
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
  vi.useRealTimers();
});

export { h };
