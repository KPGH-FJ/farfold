import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
const h = vi.hoisted(() => ({
  cursor: 0,
  commit: undefined as undefined | ((tree: Element[]) => void),
  slots: [] as { value?: unknown; deps?: unknown[]; cleanup?: () => void }[],
  effects: [] as (() => void)[],
  invoke: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useId: () => "attachment-review",
  useState: (initial: unknown) => {
    const slot = (h.slots[h.cursor++] ??= {
      value: typeof initial === "function" ? initial() : initial,
    });
    return [
      slot.value,
      (next: unknown) => {
        slot.value = typeof next === "function" ? next(slot.value) : next;
      },
    ];
  },
  useRef: (current: unknown) =>
    (h.slots[h.cursor++] ??= { value: { current } }).value,
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const slot = (h.slots[h.cursor++] ??= {});
    if (
      !slot.deps ||
      deps.some((value, i) => !Object.is(value, slot.deps?.[i]))
    ) {
      h.effects.push(() => {
        slot.cleanup?.();
        slot.cleanup = effect() || undefined;
      });
      slot.deps = deps;
    }
  },
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
import { AttachmentRecovery } from "./AttachmentRecovery";
import { WorkspaceDialog } from "./WorkspaceDialog";
import {
  composerDrafts,
  draftPersistence,
  draftQueues,
} from "../runtime/drafts";
import { threads } from "../runtime/sessions";
import type { PromptBlock } from "../runtime/session_types";
import { resourceDraftAttachment } from "../runtime/prompt_blocks";
import { normalizeMessageAttachments } from "../runtime/message_attachments";
import { userMessageDraftAttachments } from "../runtime/message_actions";
import { filePathUri } from "../runtime/file_paths";
import { AudioInputError } from "../runtime/audio_input";
import { DocumentInputError } from "../runtime/document_input_types";
import {
  captureAttachmentReview,
  confirmAttachmentReview,
} from "../runtime/attachment_review";
import {
  PNG_IMAGE_TEST_DATA,
  TestImageDecoder,
} from "../runtime/image_fixtures.test-support";
import { audioAttachment } from "../runtime/audio_input.test-support";
import {
  documentAttachment,
  documentBlock,
} from "../runtime/docx_draft.test-support";
import { ATTACHMENT_REVIEW as S } from "../runtime/attachment_review_strings";
import { DOCUMENT_INPUT_STRINGS as D } from "../runtime/document_input_strings";
import { DocumentTextDetails } from "./DocumentTextDetails";
import { renderToStaticMarkup } from "react-dom/server";
type Element = ReactElement<Record<string, unknown>>;
let props: ComponentProps<typeof AttachmentRecovery>;
function nodes(tree: ReactNode): Element[] {
  return Children.toArray(tree).flatMap((child) =>
    isValidElement<Record<string, unknown>>(child)
      ? [child, ...nodes(child.props.children as ReactNode)]
      : [],
  );
}
function render() {
  for (let pass = 0; pass < 5; pass++) {
    h.cursor = 0;
    const tree = nodes(AttachmentRecovery(props));
    h.commit?.(tree);
    if (!h.effects.length) return tree;
    for (const effect of h.effects.splice(0)) effect();
  }
  throw new Error("render loop");
}
function button(label: string) {
  return render().find(
    (node) => node.type === "button" && node.props.children === label,
  )!;
}
function open() {
  (button(S.open).props.onClick as () => void)();
  return render();
}
function confirm() {
  (button(S.confirm).props.onClick as () => void)();
  render();
}
beforeEach(() => {
  h.cursor = 0;
  h.slots = [];
  h.effects = [];
  h.invoke.mockReset().mockResolvedValue("read now");
  vi.spyOn(draftPersistence, "flush").mockResolvedValue();
  props = {
    draftKey: "attachment-review-ui",
    thread: null,
    active: true,
    embed: true,
  };
  composerDrafts.update(props.draftKey, () => ({
    text: "Preserve this body",
    attachments: [
      {
        id: "a",
        name: "a.md",
        kind: "file",
        uri: "file:///p/a.md",
        recovered: true,
      },
      {
        id: "b",
        name: "b.md",
        kind: "file",
        uri: "file:///p/b.md",
        recovered: true,
      },
    ],
  }));
  vi.spyOn(threads, "send");
  vi.spyOn(threads, "continueQueue");
});
afterEach(() => {
  h.commit = undefined;
  h.slots.forEach((slot) => slot.cleanup?.());
  composerDrafts.clear("attachment-review-ui");
  composerDrafts.clear("attachment-review-other");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function expectNoReadOrSend() {
  expect(h.invoke).not.toHaveBeenCalled();
  expect(threads.send).not.toHaveBeenCalled();
  expect(threads.continueQueue).not.toHaveBeenCalled();
}

function restoreQueue(key: string, blocks: PromptBlock[]) {
  draftQueues.write(key, [blocks], null);
  const thread = threads.markOpenFailed(key, "a", "/work", key, "fixture");
  props = { ...props, thread };
  return thread;
}

function reviewRows() {
  return open().filter((node) => node.type === "li");
}

it("distinguishes single recovered files with the same name only inside their own review", () => {
  const keys = [props.draftKey, "attachment-review-other"];
  const paths = ["C:/A one/同名.txt", "C:/B two/同名.txt"];
  const drafts = keys.map((key, index) => {
    composerDrafts.update(key, () => ({
      text: "Keep this draft",
      attachments: [
        {
          id: "saved",
          name: "同名.txt",
          kind: "file",
          recovered: true,
          uri: `file:///${encodeURI(paths[index])}`,
        },
      ],
    }));
    return composerDrafts.read(key);
  });
  for (const [index, draftKey] of keys.entries()) {
    props = { ...props, draftKey };
    expect(render().some((node) => node.type === WorkspaceDialog)).toBe(false);
    const rows = reviewRows();
    expect(rows).toHaveLength(1);
    const html = renderToStaticMarkup(rows[0]);
    expect.soft(html).toContain(paths[index]);
    expect(html).not.toContain(paths[1 - index]);
    expect(html).not.toContain("file://");
    expect(
      nodes(rows[0]).find((node) => node.type === "input")?.props.checked,
    ).toBe(true);
    (button(S.later).props.onClick as () => void)();
    expect(render().some((node) => node.type === WorkspaceDialog)).toBe(false);
  }
  keys.forEach((key, index) =>
    expect(composerDrafts.read(key)).toBe(drafts[index]),
  );
  expectNoReadOrSend();
});

it("keeps the saved local location alongside the right draft, queued link and embedded file", () => {
  const key = "attachment-review-locations";
  composerDrafts.update(props.draftKey, () => ({
    text: "Keep the draft",
    attachments: [
      {
        id: "draft",
        name: "same.txt",
        kind: "file",
        recovered: true,
        uri: "file:///work/draft/same.txt",
      },
    ],
  }));
  const thread = restoreQueue(key, [
    {
      type: "resource_link",
      name: "same.txt",
      uri: "file:///work/link/same.txt",
    },
    {
      type: "resource",
      resource: {
        uri: "file:///work/%23%2520/same.txt",
        mimeType: "text/plain",
        text: "saved",
      },
    },
  ]);
  const queue = structuredClone(thread.queued);
  const rows = reviewRows();
  expect(rows).toHaveLength(3);
  const locations = [
    "/work/draft/same.txt",
    "/work/link/same.txt",
    "/work/#%20/same.txt",
  ];
  rows.forEach((row, index) => {
    const html = renderToStaticMarkup(row);
    expect.soft(html).toContain(locations[index]);
    expect(html).toContain(index === 0 ? S.draft : S.queue(0));
    const children = nodes(row);
    const input = children.find((node) => node.type === "input")!;
    const description = input.props["aria-describedby"];
    expect.soft(description).toBeTruthy();
    expect(children.some((node) => node.props.id === description)).toBe(true);
    expect(
      children.find((node) => node.type === "button")?.props[
        "aria-describedby"
      ],
    ).toBe(description);
  });
  expect(thread.queued).toEqual(queue);
  expectNoReadOrSend();
});

it("does not reveal untrusted locations or URI parameters in the review", () => {
  const key = "attachment-review-unknown";
  const uris = [
    "https://example.invalid/private/file.txt",
    "file://host/private/file.txt",
    "file:////host/private/file.txt",
    "file:private/file.txt",
    "file:///private/file.txt?auth=private",
    "file:///private/file.txt#private",
    "file:///private%FF/file.txt",
    "file:///private%0A/file.txt",
    "file:///private%2Fdir/file.txt",
    "file:///x/../private/file.txt",
    "file:///private%E2%80%AE/file.txt",
  ];
  const remote = {
    type: "resource" as const,
    resource: {
      uri: "https://example.invalid/file.txt?auth=private",
      mimeType: "text/plain",
      text: "saved",
    },
  };
  composerDrafts.update(props.draftKey, () => ({
    text: "Keep",
    attachments: [
      ...uris.map((uri, index) => ({
        id: String(index),
        name: "file.txt",
        kind: "file" as const,
        recovered: true,
        uri,
      })),
      resourceDraftAttachment(remote, { recovered: true }),
    ],
  }));
  restoreQueue(key, [
    remote,
    {
      type: "resource_link",
      name: remote.resource.uri,
      uri: remote.resource.uri,
    },
    { type: "image", data: "private", mimeType: "image/png" },
  ]);
  const rows = reviewRows();
  expect(rows).toHaveLength(uris.length + 4);
  for (const row of rows)
    expect(renderToStaticMarkup(row)).not.toMatch(
      /private|aria-describedby|file:\/\//,
    );
  expectNoReadOrSend();
});

it("keeps URI-derived secrets out of labels after reopening a saved historical message", async () => {
  const account = new URL("https://example.invalid/");
  account.username = "sample";
  const uris = [
    "https://example.invalid/demo.txt?auth=private/",
    "https://example.invalid/demo.txt#private//",
    "https://example.invalid/a?path=/private///",
    account.href,
    filePathUri("C:/work/demo.txt"),
    filePathUri("/work/a?#b.txt"),
  ];
  const message = normalizeMessageAttachments(
    uris.map((uri) => ({
      type: "resource",
      resource: { uri, text: "kept" },
    })),
  );
  const attachments = userMessageDraftAttachments(message);
  expect(attachments).toHaveLength(uris.length);
  vi.resetModules();
  const warm = await import("../runtime/drafts");
  let disk: unknown = null;
  h.invoke.mockImplementation(async (command, args) => {
    if (command === "settings_get") return disk;
    if (command === "settings_set")
      disk = JSON.parse(JSON.stringify(args.value));
  });
  await warm.draftPersistence.load();
  warm.composerDrafts.update("new", () => ({ text: "keep", attachments }));
  await warm.draftPersistence.flush();
  vi.resetModules();
  const cold = await import("../runtime/drafts");
  await cold.draftPersistence.load();
  const restored = cold.composerDrafts.read("new");
  expect(restored.attachments.map((item) => item.uri)).toEqual(uris);
  expect(restored.attachments.every((item) => item.recovered)).toBe(true);
  expect(
    restored.attachments
      .slice(0, 4)
      .every((item) => /private|sample/.test(item.name)),
  ).toBe(true);
  expect(h.invoke.mock.calls.map(([command]) => command)).toEqual([
    "settings_get",
    "settings_set",
    "settings_get",
  ]);
  h.invoke.mockClear();
  composerDrafts.update(props.draftKey, () => restored);
  const rows = reviewRows().map((row) => renderToStaticMarkup(row));
  expect(rows).toHaveLength(uris.length);
  for (const html of rows.slice(0, 4)) {
    expect.soft(html).not.toMatch(/private|sample|example\.invalid/);
    expect.soft(html).toContain(S.removeName(S.file, S.draft));
  }
  expect(rows[4]).toContain("<strong>demo.txt</strong>");
  expect(rows[5]).toContain("<strong>a?#b.txt</strong>");
  expect(rows[5]).toContain("/work/a?#b.txt");
  expectNoReadOrSend();
});

it("never presents a localhost share as a local path or lets bidi controls reorder names", () => {
  const uri = filePathUri(String.raw`\\localhost\private\demo.txt`);
  expect(uri).toBe("file://localhost/private/demo.txt");
  const audio = audioAttachment();
  audio.localAudio!.file.name = "demo\u061c.wav";
  composerDrafts.update(props.draftKey, () => ({
    text: "Keep",
    attachments: [
      { id: "share", name: "demo.txt", kind: "file", recovered: true, uri },
      { ...audio, recovered: true },
      {
        id: "spoof",
        name: "demo\u202etxt.exe",
        kind: "file",
        recovered: true,
        uri: filePathUri("/work/demo\u202etxt.exe"),
      },
    ],
  }));
  restoreQueue("attachment-review-bidi", [
    { type: "resource_link", name: "ab\u2067cd", uri: "file:///work/abcd" },
    {
      type: "resource",
      resource: {
        uri: filePathUri("/work/ab\u200fcd"),
        mimeType: "text/plain",
        text: "saved",
      },
    },
  ]);
  const rows = reviewRows();
  expect(rows).toHaveLength(5);
  for (const row of rows)
    expect
      .soft(renderToStaticMarkup(row))
      .not.toMatch(/private|localhost|\p{Bidi_Control}/u);
  expect(audio.localAudio!.file.name).toBe("demo\u061c.wav");
  expectNoReadOrSend();
});

it("shows file-backed media and documents only with matching saved sources", () => {
  const audio = { ...audioAttachment(), recovered: true };
  composerDrafts.update(props.draftKey, () => ({
    text: "Keep",
    attachments: [
      audio,
      { ...audio, id: "unknown", localAudio: null },
      { ...audio, id: "changed", uri: "file:///other/sample.wav" },
      { ...documentAttachment(true), uri: "file:///other/report.docx" },
    ],
  }));
  restoreQueue("attachment-review-media", [
    documentBlock(),
    { ...documentBlock(), localDocumentText: null },
    {
      type: "image",
      uri: "file:///chosen/photo.png",
      data: "",
      mimeType: "image/png",
    },
  ]);
  const locations = reviewRows().map(
    (row) => nodes(row).find((node) => node.type === "bdi")?.props.children,
  );
  expect(locations).toEqual([
    "/chosen/sample.wav",
    undefined,
    undefined,
    undefined,
    "/owned/report.docx",
    undefined,
    "/chosen/photo.png",
  ]);
  expectNoReadOrSend();
});

it("verifies only checked attachments, keeps unselected attachments pending and never sends", async () => {
  const inputs = open().filter((node) => node.type === "input");
  expect(inputs).toHaveLength(2);
  expect(inputs.every((input) => input.props.checked === true)).toBe(true);
  (inputs[1].props.onChange as (event: unknown) => void)({
    currentTarget: { checked: false },
  });
  render();
  confirm();
  await vi.waitFor(() =>
    expect(composerDrafts.read(props.draftKey).attachments[0].recovered).toBe(
      false,
    ),
  );
  expect(composerDrafts.read(props.draftKey)).toMatchObject({
    text: "Preserve this body",
    attachments: [
      { name: "a.md", recovered: false, content: "read now" },
      { name: "b.md", recovered: true },
    ],
  });
  expect(render().some((node) => node.type === WorkspaceDialog)).toBe(true);
  expect(render().some((node) => node.props.children === S.verified(1))).toBe(
    true,
  );
  expect(button(S.confirm).props.disabled).toBe(true);
  expect(h.invoke).toHaveBeenCalledOnce();
  expect(threads.send).not.toHaveBeenCalled();
  expect(threads.continueQueue).not.toHaveBeenCalled();
});

it("keeps input untouched and exposes the file failure with checkboxes available for another choice", async () => {
  const original = composerDrafts.read(props.draftKey);
  h.invoke.mockRejectedValue(new Error("missing"));
  open();
  confirm();
  await vi.waitFor(() =>
    expect(render().some((node) => node.props.role === "alert")).toBe(true),
  );
  expect(composerDrafts.read(props.draftKey)).toBe(original);
  expect(button(S.confirm).props.disabled).toBe(false);
  expect(
    render().find((node) => node.props.role === "alert")?.props.children,
  ).toContain(` ${S.batchNotUpdated}`);
  expect(
    render()
      .filter((node) => node.type === "input")
      .every((node) => !node.props.disabled),
  ).toBe(true);
});

it.each(["close", "navigate", "hide", "capability"])(
  "discards late validation after %s without modifying either draft",
  async (action) => {
    const original = composerDrafts.read(props.draftKey);
    composerDrafts.update("attachment-review-other", () => ({
      text: "Other draft",
      attachments: [],
    }));
    const other = composerDrafts.read("attachment-review-other");
    let finish!: (value: string) => void;
    h.invoke.mockReturnValue(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    open();
    confirm();
    expect(h.invoke).toHaveBeenCalledOnce();
    if (action === "close") {
      const dialog = render().find((node) => node.type === WorkspaceDialog)!;
      (dialog.props.onClose as () => void)();
    } else if (action === "navigate")
      props = { ...props, draftKey: "attachment-review-other" };
    else if (action === "hide") props = { ...props, active: false };
    else props = { ...props, embed: false };
    render();
    finish("late");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(composerDrafts.read("attachment-review-ui")).toBe(original);
    expect(composerDrafts.read("attachment-review-other")).toBe(other);
    expect(render().some((node) => node.type === WorkspaceDialog)).toBe(false);
    expect(threads.send).not.toHaveBeenCalled();
  },
);

it("shows unknown-sending attachments as locked instead of allowing a confirmation to release their protection", () => {
  composerDrafts.update(props.draftKey, (draft) => ({
    ...draft,
    sendPending: true,
  }));
  const original = composerDrafts.read(props.draftKey);
  const tree = open();
  expect(
    tree
      .filter((node) => node.type === "input")
      .every((node) => node.props.disabled),
  ).toBe(true);
  expect(button(S.confirm).props.disabled).toBe(true);
  expect(composerDrafts.read(props.draftKey)).toBe(original);
  expect(h.invoke).not.toHaveBeenCalled();
});

it("lets recovered full workbook text be inspected with its original range without reading, changing or sending", () => {
  const text = `${"saved cell ".repeat(3000)}<script>complete-hidden-tail</script>`;
  composerDrafts.update(props.draftKey, (draft) => ({
    ...draft,
    attachments: [
      {
        id: "workbook",
        name: "original.xlsx",
        uri: "file:///p/original.xlsx",
        kind: "file",
        recovered: true,
        documentText: {
          text,
          local: {
            schema: 1,
            format: "xlsx",
            source: {
              root: "/p",
              path: "/p/original.xlsx",
              resolvedPath: "/p/original.xlsx",
              name: "original.xlsx",
              size: 100,
              sha256: "a".repeat(64),
              version: "original-version",
            },
            textSha256: "b".repeat(64),
            utf8Bytes: text.length,
            selection: "read-saved-cell-content",
            scope: { mode: "all-saved-cells", sheetIds: ["visible", "hidden"] },
            partial: true,
            partialSelected: true,
            warnings: [{ code: "images", count: 2 }],
          },
        },
      },
    ],
  }));
  const before = composerDrafts.read(props.draftKey);
  const details = open().find((node) => node.type === DocumentTextDetails)!;
  expect(details).toBeDefined();
  const html = renderToStaticMarkup(details);
  expect(html).toContain(D.xlsxAll);
  expect(html).toContain(D.xlsxSheetCount(2));
  expect(html).toContain("&lt;script&gt;complete-hidden-tail&lt;/script&gt;");
  expect(html).toContain("2 份保存的相关内容");
  expect(html).not.toContain("<script>");
  expect(composerDrafts.read(props.draftKey)).toBe(before);
  expect(before.attachments[0].recovered).toBe(true);
  expect(h.invoke).not.toHaveBeenCalled();
  expect(threads.send).not.toHaveBeenCalled();
  expect(threads.continueQueue).not.toHaveBeenCalled();
});

it("requires an explicit single-file removal and preserves the neighbor's selection", () => {
  const initial = composerDrafts.read(props.draftKey);
  open();
  function startRemoval() {
    const trigger = render().find(
      (node) => node.props["aria-label"] === S.removeName("a.md", S.draft),
    )!;
    (trigger.props.onClick as () => void)();
    render();
  }
  startRemoval();
  expect(button(S.confirm).props.disabled).toBe(true);
  expect(composerDrafts.read(props.draftKey)).toBe(initial);
  (button(S.cancel).props.onClick as () => void)();
  expect(composerDrafts.read(props.draftKey)).toBe(initial);
  startRemoval();
  (button(S.confirmRemove).props.onClick as () => void)();
  expect(composerDrafts.read(props.draftKey)).toMatchObject({
    text: initial.text,
    attachments: [initial.attachments[1]],
  });
  expect(
    render().some((node) => node.props.children === S.removed("a.md")),
  ).toBe(true);
  expect(button(S.confirm).props.disabled).toBe(false);
  expect(render().find((node) => node.type === "input")?.props.checked).toBe(
    true,
  );
  expect(h.invoke).not.toHaveBeenCalled();
  expect(threads.send).not.toHaveBeenCalled();
  expect(threads.continueQueue).not.toHaveBeenCalled();
});

it("keeps the unselected attachment after escaping removal and postponing review", () => {
  const initial = composerDrafts.read(props.draftKey);
  const inputs = open().filter((node) => node.type === "input");
  (inputs[1].props.onChange as (event: unknown) => void)({
    currentTarget: { checked: false },
  });
  const removeButton = render().find(
    (node) => node.props["aria-label"] === S.removeName("a.md", S.draft),
  )!;
  (removeButton.props.onClick as () => void)();
  const dialog = render().find((node) => node.type === WorkspaceDialog)!;
  (dialog.props.onClose as () => void)();
  expect(render().some((node) => node.type === WorkspaceDialog)).toBe(true);
  expect(button(S.confirmRemove)).toBeUndefined();
  (button(S.later).props.onClick as () => void)();
  expect(render().some((node) => node.type === WorkspaceDialog)).toBe(false);
  expect(
    open()
      .filter((node) => node.type === "input")
      .map((node) => node.props.checked),
  ).toEqual([true, false]);
  expect(composerDrafts.read(props.draftKey)).toBe(initial);
});

it("refuses a saved removal control when a different draft owns the view", () => {
  open();
  const removeButton = render().find(
    (node) => node.props["aria-label"] === S.removeName("a.md", S.draft),
  )!;
  (removeButton.props.onClick as () => void)();
  const apply = button(S.confirmRemove).props.onClick as () => void;
  const original = composerDrafts.read(props.draftKey);
  props = { ...props, draftKey: "attachment-review-other" };
  render();
  const other = composerDrafts.read(props.draftKey);
  apply();
  expect(composerDrafts.read("attachment-review-ui")).toBe(original);
  expect(composerDrafts.read(props.draftKey)).toBe(other);
});

it("after a complete verification returns a single status for this input and offers no sending action", async () => {
  open();
  confirm();
  await vi.waitFor(() =>
    expect(
      composerDrafts
        .read(props.draftKey)
        .attachments.every((item) => item.recovered === false),
    ).toBe(true),
  );
  const tree = render();
  expect(tree.some((node) => node.type === WorkspaceDialog)).toBe(false);
  expect(
    tree.find((node) => node.props.role === "status")?.props.tabIndex,
  ).toBe(-1);
  expect(
    tree
      .filter((node) => node.props.role === "status")
      .map((node) => node.props.children),
  ).toEqual([S.verified(2)]);
  props = { ...props, draftKey: "attachment-review-other" };
  expect(render().some((node) => node.props.role === "status")).toBe(false);
  expect(threads.send).not.toHaveBeenCalled();
  expect(threads.continueQueue).not.toHaveBeenCalled();
});

function status() {
  return render().find((node) => node.props.role === "status")?.props.children;
}

it.each([
  "immediate failure",
  "delayed failure",
  "replacement",
  "rejection without notice",
])("retires a verified queue receipt after %s", async (event) => {
  const key = "attachment-receipt-" + event;
  draftQueues.write(
    key,
    [
      [
        { type: "text", text: "Preserve the first item" },
        {
          type: "resource_link",
          name: "first.txt",
          uri: "file:///p/first.txt",
        },
      ],
      [{ type: "text", text: "Wait behind the first item" }],
    ],
    null,
  );
  const thread = threads.markOpenFailed(key, "a", "/p", key, "fixture");
  thread.openError = null;
  thread.workEnabled = true;
  props = { ...props, thread };
  open();
  confirm();
  await vi.waitFor(() => expect(status()).toBe(S.verified(3)));
  const original = [...thread.queued];
  const draft = composerDrafts.read(props.draftKey);
  if (event === "rejection without notice") {
    vi.spyOn(draftPersistence, "load").mockResolvedValue();
    h.invoke.mockImplementation(async (name) =>
      name === "session_prompt"
        ? { status: "rejected", reason: "unavailable" }
        : null,
    );
    await threads.continueQueue(key);
    expect(
      h.invoke.mock.calls.filter(([name]) => name === "session_prompt"),
    ).toHaveLength(1);
    expect(thread.items).toEqual([]);
    expect(thread.queued).toEqual(original);
    expect(thread.submitting).toBe(false);
  } else if (event !== "replacement") {
    vi.spyOn(draftPersistence, "load").mockResolvedValue();
    let reject!: (error: unknown) => void;
    h.invoke.mockClear().mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    const retry = threads.continueQueue(key);
    await vi.waitFor(() =>
      expect(h.invoke).toHaveBeenCalledWith("draft_attachment_check", {
        uri: "file:///p/first.txt",
        embed: false,
      }),
    );
    if (event === "delayed failure") {
      expect(thread.submitting).toBe(true);
      expect(status()).toBeUndefined();
    }
    // A fast failure need not render between starting and settling.
    reject({ code: "unreadable" });
    await retry;
    expect(h.invoke).not.toHaveBeenCalledWith(
      "session_prompt",
      expect.anything(),
    );
    expect(thread.items.at(-1)?.kind).toBe("notice");
    expect(thread.queued).toEqual(original);
    expect(thread.submitting).toBe(false);
  } else {
    threads.replaceQueued(key, original[0], [
      {
        type: "resource_link",
        name: "other.txt",
        uri: "file:///p/other.txt",
      },
    ]);
  }
  expect(thread.queuePaused).toBe(
    event === "rejection without notice" ? "unavailable" : "stopped",
  );
  expect(composerDrafts.read(props.draftKey)).toBe(draft);
  expect(status()).toBeUndefined();
  thread.queued = original;
  thread.items = [];
  expect(status()).toBeUndefined();
});

it("does not revive a verification receipt after replacing and restoring attachments", async () => {
  open();
  confirm();
  await vi.waitFor(() => expect(status()).toBe(S.verified(2)));
  const saved = composerDrafts.read(props.draftKey);
  composerDrafts.update(props.draftKey, (draft) => ({
    ...draft,
    attachments: [{ ...draft.attachments[0], uri: "file:///p/other.txt" }],
  }));
  expect(status()).toBeUndefined();
  composerDrafts.update(props.draftKey, () => saved);
  expect(status()).toBeUndefined();
});

it("keeps a new receipt after an earlier send and retires it on the next attempt", async () => {
  props = { ...props, sendAttempt: 1 };
  open();
  confirm();
  await vi.waitFor(() => expect(status()).toBe(S.verified(2)));
  props = { ...props, sendAttempt: 2 };
  expect(status()).toBeUndefined();
  props = { ...props, sendAttempt: 1 };
  expect(status()).toBeUndefined();
});

it("retires a queue-only receipt when clearing the same empty input", async () => {
  composerDrafts.clear(props.draftKey);
  const empty = composerDrafts.read(props.draftKey);
  const key = "attachment-receipt-empty";
  draftQueues.write(
    key,
    [[{ type: "resource_link", name: "only.txt", uri: "file:///p/only.txt" }]],
    null,
  );
  props = {
    ...props,
    thread: threads.markOpenFailed(key, "a", "/p", key, "fixture"),
  };
  open();
  confirm();
  await vi.waitFor(() => expect(status()).toBe(S.verified(1)));
  composerDrafts.clear(props.draftKey);
  expect(composerDrafts.read(props.draftKey)).toBe(empty);
  expect(status()).toBeUndefined();
});

it("distinguishes literal legacy names without assigning decoded locations to ambiguous old links", () => {
  const attachments = [
    ["/青年 组/计 分表.xlsx", "计 分表.xlsx"],
    ["/公开组/收据.txt", "收据.txt"],
    ["/owned/A%20B.txt", "A%20B.txt"],
    ["/owned/A%20B.txt", "A B.txt"],
    ["/private/坏\u202e.txt", "坏\u202e.txt"],
  ].map(([path, name], index) => ({
    id: String(index),
    name,
    uri: "file://" + path,
    kind: "file" as const,
    recovered: true,
  }));
  composerDrafts.update(props.draftKey, () => ({ text: "KEEP", attachments }));
  const rows = reviewRows().map((row) => renderToStaticMarkup(row));
  expect.soft(rows[0]).toContain("/青年 组/计 分表.xlsx");
  expect.soft(rows[1]).toContain("/公开组/收据.txt");
  expect.soft(rows[2]).not.toContain("A B.txt");
  expect.soft(rows[2]).not.toContain("aria-describedby");
  expect.soft(rows[3]).toContain("/owned/A B.txt");
  expect(rows[4]).not.toMatch(/private|\p{Bidi_Control}/u);
  expectNoReadOrSend();
});

it.each(["draft", "queue"])(
  "identifies the unreadable row in either order without changing same-name %s files",
  async (source) => {
    const paths = ["C:/first/同名.txt", "C:/second/同名.txt"];
    const files = paths.map((path, index) => ({
      id: String(index),
      kind: "file" as const,
      name: "同名.txt",
      uri: filePathUri(path),
      deliveryMode: "location" as const,
      recovered: true,
    }));
    composerDrafts.update(props.draftKey, () => ({
      text: "Keep the draft",
      attachments: source === "draft" ? files : [files[0]],
    }));
    const thread =
      source === "queue"
        ? restoreQueue("review-same-name", [
            { type: "text", text: "Keep waiting" },
            { type: "resource_link", name: files[1].name, uri: files[1].uri },
          ])
        : null;
    const draft = composerDrafts.read(props.draftKey);
    const queue = thread?.queued[0];
    const rows = () => render().filter((node) => node.type === "li");
    const checkbox = (index: number) =>
      nodes(rows()[index]).find((node) => node.type === "input")!;
    open();
    for (const failed of [0, 1]) {
      h.invoke.mockClear().mockImplementation(async (_, { uri }) => {
        if (uri === files[failed].uri) throw { code: "unreadable" };
        return null;
      });
      confirm();
      await vi.waitFor(() =>
        expect(render().some((node) => node.props.role === "alert")).toBe(true),
      );
      const alert = render().find((node) => node.props.role === "alert")!;
      const message = renderToStaticMarkup(alert);
      expect(message).toContain(`第 ${failed + 1} 个附件`);
      expect(message).toContain("同名.txt");
      expect(message).not.toContain("C:/");
      expect(alert.props.id).toBeTruthy();
      for (const index of [0, 1]) {
        const html = renderToStaticMarkup(rows()[index]);
        expect(html).toContain(paths[index]);
        expect(html.includes("核对失败")).toBe(index === failed);
        const descriptions = String(
          checkbox(index).props["aria-describedby"],
        ).split(" ");
        expect(descriptions.includes(String(alert.props.id))).toBe(
          index === failed,
        );
        const location = nodes(rows()[index]).find(
          (node) => node.type === "small" && node.props.id,
        );
        expect(descriptions).toContain(location?.props.id);
        expect(
          nodes(rows()[index]).find((node) => node.type === "button")?.props[
            "aria-describedby"
          ],
        ).toBe(checkbox(index).props["aria-describedby"]);
        expect(checkbox(index).props.checked).toBe(true);
      }
      expect(composerDrafts.read(props.draftKey)).toBe(draft);
      expect(thread?.queued[0]).toBe(queue);
      expect(h.invoke).toHaveBeenCalledTimes(failed + 1);
    }
    (checkbox(1).props.onChange as (event: unknown) => void)({
      currentTarget: { checked: false },
    });
    expect(render().some((node) => node.props.role === "alert")).toBe(false);
    expect(renderToStaticMarkup(rows()[1])).not.toContain("核对失败");
    expect(threads.send).not.toHaveBeenCalled();
    expect(threads.continueQueue).not.toHaveBeenCalled();
  },
);

it("uses the visible row number when only one box is checked and its location is hidden", async () => {
  const uri = "file:///private/demo.txt?info=private";
  composerDrafts.update(props.draftKey, (draft) => ({
    ...draft,
    attachments: [
      draft.attachments[0],
      { ...draft.attachments[1], name: uri, uri },
    ],
  }));
  const original = composerDrafts.read(props.draftKey);
  const inputs = open().filter((node) => node.type === "input");
  (inputs[0].props.onChange as (event: unknown) => void)({
    currentTarget: { checked: false },
  });
  h.invoke.mockRejectedValue({ code: "unreadable" });
  confirm();
  await vi.waitFor(() =>
    expect(render().some((node) => node.props.role === "alert")).toBe(true),
  );
  const alert = render().find((node) => node.props.role === "alert")!;
  const row = render().filter((node) => node.type === "li")[1];
  const input = nodes(row).find((node) => node.type === "input")!;
  expect(input.props["aria-describedby"]).toBe(alert.props.id);
  expect(renderToStaticMarkup(alert)).toContain("第 2 个附件");
  expect(renderToStaticMarkup(alert) + renderToStaticMarkup(row)).not.toMatch(
    /private|file:\/\/|info=|分批/,
  );
  expect(composerDrafts.read(props.draftKey)).toBe(original);
  expect(h.invoke).toHaveBeenCalledOnce();
});

it("does not mark a replacement draft when an old attachment check fails", async () => {
  let reject!: (reason: unknown) => void;
  h.invoke.mockReturnValue(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  open();
  confirm();
  composerDrafts.update(props.draftKey, (draft) => ({
    ...draft,
    attachments: draft.attachments.map((file) => ({
      ...file,
      id: file.id + "-again",
    })),
  }));
  const replacement = composerDrafts.read(props.draftKey);
  reject({ code: "unreadable" });
  await vi.waitFor(() =>
    expect(
      render().find((node) => node.props.role === "alert")?.props.children,
    ).toContain(S.changed),
  );
  expect(composerDrafts.read(props.draftKey)).toBe(replacement);
  expect(
    render()
      .filter((node) => node.type === "li")
      .every((row) => !renderToStaticMarkup(row).includes("核对失败")),
  ).toBe(true);
  expect(threads.send).not.toHaveBeenCalled();
});

it.each(
  ["document", "audio", "image"].flatMap((kind) =>
    ["draft", "queue"].map((source) => ({ kind, source })),
  ),
)(
  "preserves the specific $kind failure and its $source row in the full list",
  async ({ kind, source }) => {
    vi.stubGlobal("Image", TestImageDecoder);
    const file =
      kind === "document"
        ? documentAttachment(true)
        : kind === "audio"
          ? { ...audioAttachment(), recovered: true }
          : {
              id: "saved",
              kind: "image" as const,
              name: "saved.png",
              recovered: true,
              uri: "file:///owned/saved.png",
              mimeType: "image/png",
              data: "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8P8/AAj+Av6xMrqrAAAAAElFTkSuQmCC",
            };
    const expected =
      kind === "document"
        ? new DocumentInputError("unreadable")
        : kind === "audio"
          ? new AudioInputError("unreadable")
          : new Error(S.imageChanged);
    composerDrafts.update(props.draftKey, (draft) => ({
      ...draft,
      attachments:
        source === "draft"
          ? [draft.attachments[0], file]
          : [draft.attachments[0]],
    }));
    const thread =
      source === "queue"
        ? restoreQueue("review-queued-" + kind, [
            kind === "document"
              ? documentBlock()
              : {
                  type: kind === "audio" ? "audio" : "image",
                  data: file.data!,
                  mimeType: file.mimeType!,
                  uri: file.uri,
                  ...(file.kind === "audio" && { localAudio: file.localAudio }),
                },
          ])
        : null;
    const snapshot = captureAttachmentReview(props.draftKey, thread);
    h.invoke.mockImplementation(async (cmd) => {
      if (cmd === "draft_attachment_image")
        return { data: PNG_IMAGE_TEST_DATA, mimeType: "image/png" };
      throw { code: "unreadable" };
    });
    const rejection = confirmAttachmentReview(
      snapshot,
      new Set([snapshot.entries[1].id]),
      true,
      () => true,
    );
    await expect(rejection).rejects.toBeInstanceOf(expected.constructor);
    await expect(rejection).rejects.toMatchObject({
      message: expected.message,
      ...("code" in expected ? { code: expected.code } : {}),
    });
    const first = open().find((node) => node.type === "input")!;
    (first.props.onChange as (event: unknown) => void)({
      currentTarget: { checked: false },
    });
    confirm();
    await vi.waitFor(() =>
      expect(render().some((node) => node.props.role === "alert")).toBe(true),
    );
    const alert = render().find((node) => node.props.role === "alert")!;
    const body = renderToStaticMarkup(alert);
    expect(body).toContain(expected.message);
    expect(body).toContain("第 2 个附件");
    const checkboxes = render().filter((node) => node.type === "input");
    expect(String(checkboxes[0].props["aria-describedby"])).not.toContain(
      alert.props.id,
    );
    expect(String(checkboxes[1].props["aria-describedby"])).toContain(
      alert.props.id,
    );
    expect(composerDrafts.read(props.draftKey)).toBe(snapshot.draft);
    expect(thread?.queued[0]).toBe(snapshot.queue[0]);
    expect(threads.send).not.toHaveBeenCalled();
    expect(threads.continueQueue).not.toHaveBeenCalled();
  },
);

it.each(["lost", "confirm", "moved", "other dialog", "disconnected"])(
  "focuses the failed attachment only while the check still owns focus (%s)",
  async (situation) => {
    const original = composerDrafts.read(props.draftKey);
    const body = {};
    const submit = {};
    const doc = {
      body,
      activeElement:
        situation === "lost" ? body : situation === "confirm" ? submit : {},
      querySelectorAll: () =>
        situation === "other dialog" ? [{ contains: () => false }] : [],
    };
    if (situation === "other dialog" || situation === "disconnected")
      doc.activeElement = body;
    const target = {
      isConnected: situation !== "disconnected",
      ownerDocument: doc,
      closest: () => ({}),
      focus: vi.fn(),
      scrollIntoView: vi.fn(),
    };
    h.commit = (tree) => {
      const rows = tree.filter((n) => n.type === "li");
      for (const n of tree) {
        const ref = n.props.ref as { current: unknown } | undefined;
        if (!ref) continue;
        if (n.type === "button" && n.props.children === S.confirm)
          ref.current = submit;
        if (
          n.type === "input" &&
          n.props["aria-describedby"]
            ?.toString()
            .includes("attachment-review-error")
        ) {
          expect(nodes(rows[1]).some((el) => el.props.ref === ref)).toBe(true);
          ref.current = target;
        }
      }
    };
    h.invoke
      .mockResolvedValueOnce("first read")
      .mockRejectedValueOnce({ code: "unreadable" });
    open();
    confirm();
    await vi.waitFor(() =>
      expect(render().some((node) => node.props.role === "alert")).toBe(true),
    );
    await Promise.resolve();
    const rows = render().filter((n) => n.type === "li");
    expect(nodes(rows[1]).some((n) => n.props.role === "alert")).toBe(true);
    expect(nodes(rows[0]).some((n) => n.props.role === "alert")).toBe(false);
    const changes = situation === "lost" || situation === "confirm" ? 1 : 0;
    expect(target.focus).toHaveBeenCalledTimes(changes);
    expect(target.scrollIntoView).toHaveBeenCalledTimes(changes);
    expect(composerDrafts.read(props.draftKey)).toBe(original);
    expect(threads.send).not.toHaveBeenCalled();
    expect(threads.continueQueue).not.toHaveBeenCalled();
  },
);

it("retries only the failed same-name attachment, clears its failure marker and leaves the other pending without sending", async () => {
  const paths = ["C:/first/同名.txt", "C:/second/同名.txt"];
  const files = paths.map((path, index) => ({
    id: String(index),
    kind: "file" as const,
    name: "同名.txt",
    uri: filePathUri(path),
    recovered: true,
  }));
  composerDrafts.update(props.draftKey, () => ({
    text: "Keep the draft",
    attachments: files,
  }));
  const original = composerDrafts.read(props.draftKey);
  const rows = () => render().filter((node) => node.type === "li");
  const checkbox = (row: Element) =>
    nodes(row).find((node) => node.type === "input")!;
  h.invoke
    .mockResolvedValueOnce("first read")
    .mockRejectedValueOnce({ code: "unreadable" });

  open();
  expect(rows().map((row) => checkbox(row).props.checked)).toEqual([
    true,
    true,
  ]);
  confirm();
  await vi.waitFor(() =>
    expect(render().some((node) => node.props.role === "alert")).toBe(true),
  );
  const alert = render().find((node) => node.props.role === "alert")!;
  const failedRows = rows();
  expect(failedRows).toHaveLength(2);
  expect(alert.props.id).toBeTruthy();
  expect(renderToStaticMarkup(alert)).toContain(S.batchNotUpdated);
  failedRows.forEach((row, index) => {
    const html = renderToStaticMarkup(row);
    expect(html).toContain(paths[index]);
    expect(html.includes(S.failedMark)).toBe(index === 1);
    const descriptions = String(checkbox(row).props["aria-describedby"]).split(
      " ",
    );
    expect(descriptions.includes(String(alert.props.id))).toBe(index === 1);
    expect(checkbox(row).props.checked).toBe(true);
    expect(checkbox(row).props.disabled).toBe(false);
  });
  expect(h.invoke.mock.calls.map(([, args]) => args.uri)).toEqual(
    files.map((file) => file.uri),
  );
  expect(composerDrafts.read(props.draftKey)).toBe(original);
  expect(composerDrafts.read(props.draftKey).attachments).toEqual(files);
  expect(threads.send).not.toHaveBeenCalled();
  expect(threads.continueQueue).not.toHaveBeenCalled();

  (checkbox(failedRows[0]).props.onChange as (event: unknown) => void)({
    currentTarget: { checked: false },
  });
  const expectFailureCleared = () => {
    expect(render().some((node) => node.props.role === "alert")).toBe(false);
    for (const row of rows()) {
      const html = renderToStaticMarkup(row);
      expect(html).not.toContain(S.failedMark);
      expect(html).not.toContain(String(alert.props.id));
    }
  };
  expectFailureCleared();
  expect(rows().map((row) => checkbox(row).props.checked)).toEqual([
    false,
    true,
  ]);
  expect(button(S.confirm).props.disabled).toBe(false);
  expect(composerDrafts.read(props.draftKey)).toBe(original);

  h.invoke.mockClear().mockResolvedValue("retried content");
  confirm();
  await vi.waitFor(() => expect(status()).toBe(S.verified(1)));
  expect(h.invoke).toHaveBeenCalledOnce();
  expect(h.invoke.mock.calls[0][1].uri).toBe(files[1].uri);
  const updated = composerDrafts.read(props.draftKey);
  expect(updated.text).toBe(original.text);
  expect(updated.attachments).toHaveLength(2);
  expect(updated.attachments[0]).toEqual(files[0]);
  expect(updated.attachments[1]).toMatchObject({
    ...files[1],
    recovered: false,
    content: "retried content",
  });
  expectFailureCleared();
  const remaining = rows();
  expect(remaining).toHaveLength(1);
  expect(renderToStaticMarkup(remaining[0])).toContain(paths[0]);
  expect(renderToStaticMarkup(remaining[0])).not.toContain(paths[1]);
  expect(checkbox(remaining[0]).props.checked).toBe(false);
  expect(checkbox(remaining[0]).props.disabled).toBe(false);
  expect(button(S.confirm).props.disabled).toBe(true);
  expect(threads.send).not.toHaveBeenCalled();
  expect(threads.continueQueue).not.toHaveBeenCalled();
});
