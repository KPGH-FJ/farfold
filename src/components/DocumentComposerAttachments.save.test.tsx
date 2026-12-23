import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { approvedWorkbook } from "../runtime/xlsx_draft.test-support";
import type { DraftAttachment } from "../runtime/drafts";
import { DOCUMENT_INPUT_STRINGS as S } from "../runtime/document_input_strings";

const h = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as { value?: unknown; deps?: unknown[]; cleanup?: () => void }[],
  effects: [] as (() => void)[],
  invoke: vi.fn(),
  read: vi.fn(),
  confirm: vi.fn(),
  saved: vi.fn(),
  failApproved: false,
  hold: null as null | Promise<void>,
  writes: [] as unknown[],
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState(initial: unknown) {
    const i = h.cursor++;
    const state = h.slots[i] ?? (h.slots[i] = { value: initial });
    return [
      state.value,
      (value: unknown) => {
        state.value = value;
      },
    ];
  },
  useRef(current: unknown) {
    const i = h.cursor++;
    return (h.slots[i] ?? (h.slots[i] = { value: { current } })).value;
  },
  useEffect(setup: () => void | (() => void), deps: unknown[]) {
    const i = h.cursor++,
      old = h.slots[i];
    if (!old || deps.some((value, n) => !Object.is(value, old.deps?.[n]))) {
      const next = (h.slots[i] = { deps, cleanup: old?.cleanup });
      h.effects.push(() => {
        old?.cleanup?.();
        next.cleanup = setup() || undefined;
      });
    }
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
// This narrow UI ownership test controls the conversion boundary. The complete
// App browser receipt separately uses an actual ZIP and the real XLSX Worker.
vi.mock("../runtime/document_input", () => ({
  readDocumentInput: h.read,
  confirmDocumentInput: h.confirm,
}));
type Node = ReactElement<Record<string, unknown>>;
const flatten = (tree: ReactNode): Node[] =>
  Children.toArray(tree).flatMap((child) =>
    isValidElement<Record<string, unknown>>(child)
      ? [child, ...flatten(child.props.children as ReactNode)]
      : [],
  );
const text = (tree: ReactNode): string =>
  Children.toArray(tree)
    .map((child) =>
      isValidElement<{ children: ReactNode }>(child)
        ? text(child.props.children)
        : String(child),
    )
    .join("");
const original: DraftAttachment = {
  id: "file",
  kind: "file",
  name: "report.xlsx",
  uri: "file:///owned/report.xlsx",
};
const approved = approvedWorkbook();
let d: typeof import("../runtime/drafts");
let component: typeof import("./DocumentComposerAttachments").DocumentComposerAttachments;
let context = "original-choice",
  enabled = true;
function render() {
  h.cursor = 0;
  const tree = component({
    draftKey: "new",
    context,
    enabled,
    items: d.composerDrafts.read("new").attachments,
    onRemove: (id) =>
      d.composerDrafts.update("new", (draft) => ({
        ...draft,
        attachments: draft.attachments.filter((item) => item.id !== id),
      })),
    onSaved: h.saved,
  });
  for (const effect of h.effects.splice(0)) effect();
  return flatten(tree);
}
function review() {
  return render().find(
    (node) =>
      typeof node.type === "function" &&
      node.type.name === "DocumentInputReview",
  );
}
function action(
  label: string,
  item = d.composerDrafts.read("new").attachments[0],
) {
  const node = render().find(
    (n) =>
      typeof n.type === "function" && n.type.name === "ComposerAttachments",
  )!;
  const actions = flatten(
    (node.props.action as (item: DraftAttachment) => ReactNode)(item),
  );
  const button = actions.find(
    (n) => n.type === "button" && text(n.props.children as ReactNode) === label,
  )!;
  (button.props.onClick as () => void)();
}
function alerts() {
  return render()
    .filter((node) => node.props.role === "alert")
    .map((node) => text(node.props.children as ReactNode));
}
async function confirmAndFail() {
  action(S.read);
  await vi.waitFor(() => expect(review()?.props.result).toBeTruthy());
  h.failApproved = true;
  (review()!.props.onConfirm as () => void)();
  await vi.waitFor(() => expect(alerts()).toEqual([S.saveFailed]));
  return d.composerDrafts.read("new").attachments[0];
}
beforeEach(async () => {
  vi.resetModules();
  h.cursor = 0;
  h.slots = [];
  h.effects = [];
  h.writes = [];
  h.failApproved = false;
  h.hold = null;
  context = "original-choice";
  enabled = true;
  h.saved.mockReset();
  h.read
    .mockReset()
    .mockResolvedValue({ ...approved, actualTextChars: approved.text.length });
  h.confirm.mockReset().mockResolvedValue(approved);
  h.invoke.mockReset().mockImplementation(async (command, args) => {
    if (command === "settings_get") return null;
    if (command !== "settings_set") throw new Error(`Unexpected ${command}`);
    if (
      h.failApproved &&
      args.value.composers?.new?.attachments?.[0]?.documentText
    )
      throw new Error("controlled disk failure");
    if (h.hold) await h.hold;
    h.writes.push(args.value);
  });
  d = await import("../runtime/drafts");
  component = (await import("./DocumentComposerAttachments"))
    .DocumentComposerAttachments;
  await d.draftPersistence.load();
  d.composerDrafts.update("new", () => ({
    text: "KEEP_BODY",
    attachments: [original],
  }));
  await d.draftPersistence.flush();
  render();
});
afterEach(async () => {
  for (const slot of h.slots) slot.cleanup?.();
  h.failApproved = false;
  h.hold = null;
  await d?.draftPersistence.flush();
});
it("updates only its failed document-save notice after actual retry writes the same complete approved attachment", async () => {
  const applied = await confirmAndFail();
  expect(h.saved).not.toHaveBeenCalled();
  h.failApproved = false;
  await d.draftPersistence.flush();
  expect(alerts()).toEqual([]);
  expect(
    render().some(
      (node) =>
        node.props.role === "status" &&
        text(node.props.children as ReactNode) === S.saved,
    ),
  ).toBe(true);
  expect(h.saved).toHaveBeenCalledExactlyOnceWith({
    draftKey: "new",
    attachment: original,
    applied,
    approved,
  });
  expect(d.composerDrafts.read("new").attachments[0]).toBe(applied);
  expect(h.writes.at(-1)).toMatchObject({
    composers: {
      new: { text: "KEEP_BODY", attachments: [{ documentText: approved }] },
    },
  });
  expect(h.read).toHaveBeenCalledTimes(1);
  expect(h.confirm).toHaveBeenCalledTimes(1);
  expect(h.invoke.mock.calls.every(([name]) => name !== "session_prompt")).toBe(
    true,
  );
});

it("keeps its failure while retry has merely cleared the global error and still awaits the actual write", async () => {
  await confirmAndFail();
  let finish!: () => void;
  h.hold = new Promise<void>((resolve) => {
    finish = resolve;
  });
  h.failApproved = false;
  const retry = d.draftPersistence.flush();
  await vi.waitFor(() =>
    expect(d.draftPersistence.snapshot().saving).toBe(true),
  );
  expect(d.draftPersistence.snapshot().error).toBeNull();
  expect(alerts()).toEqual([S.saveFailed]);
  expect(h.saved).not.toHaveBeenCalled();
  finish();
  await retry;
  expect(alerts()).toEqual([]);
  expect(h.saved).toHaveBeenCalledTimes(1);
});

it("retains the complete memory and the owned hint if retry also fails", async () => {
  const applied = await confirmAndFail();
  await expect(d.draftPersistence.flush()).rejects.toThrow();
  expect(alerts()).toEqual([S.saveFailed]);
  expect(d.composerDrafts.read("new").attachments[0]).toBe(applied);
  expect(h.saved).not.toHaveBeenCalled();
});

it.each([
  "same-id-copy",
  "different-attachment",
  "remove-readd-original",
] as const)(
  "cannot acknowledge a failed save for a retired %s owner",
  async (change) => {
    const applied = await confirmAndFail();
    if (change === "remove-readd-original") {
      d.composerDrafts.update("new", (draft) => ({
        ...draft,
        attachments: [],
      }));
      d.composerDrafts.update("new", (draft) => ({
        ...draft,
        attachments: [applied],
      }));
    } else {
      d.composerDrafts.update("new", (draft) => ({
        ...draft,
        attachments: [
          { ...applied, id: change === "same-id-copy" ? applied.id : "other" },
        ],
      }));
    }
    h.failApproved = false;
    await d.draftPersistence.flush();
    expect(h.saved).not.toHaveBeenCalled();
    expect(alerts()).toEqual([S.saveFailed]);
    expect(render().some((node) => node.props.role === "status")).toBe(false);
  },
);

it("does not revoke or reread a retained attachment when unrelated draft text is saved with its exact owner", async () => {
  const applied = await confirmAndFail();
  d.composerDrafts.update("new", (draft) => ({ ...draft, text: "NEW_BODY" }));
  h.failApproved = false;
  await d.draftPersistence.flush();
  expect(alerts()).toEqual([]);
  expect(h.saved).toHaveBeenCalledTimes(1);
  expect(d.composerDrafts.read("new").attachments[0]).toBe(applied);
  expect(h.read).toHaveBeenCalledTimes(1);
});

it.each([
  "choice-away-back",
  "disabled-away-back",
  "new-choice-ABA",
  "unmount",
] as const)("a late successful write cannot acknowledge %s", async (change) => {
  await confirmAndFail();
  let finish!: () => void;
  h.hold = new Promise<void>((resolve) => {
    finish = resolve;
  });
  h.failApproved = false;
  const retry = d.draftPersistence.flush();
  await vi.waitFor(() =>
    expect(d.draftPersistence.snapshot().saving).toBe(true),
  );
  if (change === "choice-away-back") {
    context = "different-choice";
    render();
    context = "original-choice";
    render();
  } else if (change === "disabled-away-back") {
    enabled = false;
    render();
    enabled = true;
    render();
  } else if (change === "new-choice-ABA") {
    d.newConversationChoice.cwd = "/other-folder";
    d.newConversationChoice.cwd = null;
  } else for (const slot of h.slots) slot.cleanup?.();
  finish();
  await retry;
  expect(h.saved).not.toHaveBeenCalled();
  expect(h.read).toHaveBeenCalledTimes(1);
});

it("a successor read owns its own error after the retired save completes", async () => {
  await confirmAndFail();
  let finish!: () => void;
  h.hold = new Promise<void>((resolve) => {
    finish = resolve;
  });
  h.failApproved = false;
  const retry = d.draftPersistence.flush();
  await vi.waitFor(() =>
    expect(d.draftPersistence.snapshot().saving).toBe(true),
  );
  h.read.mockRejectedValueOnce(new Error("replacement read failure"));
  action(S.reread);
  await vi.waitFor(() => expect(review()?.props.error).toBe(S.failed));
  finish();
  await retry;
  expect(review()?.props.error).toBe(S.failed);
  expect(h.saved).not.toHaveBeenCalled();
  expect(h.invoke.mock.calls.every(([name]) => name !== "session_prompt")).toBe(
    true,
  );
});

it("the same durable retry path preserves DOCX text, source, continuous layout and image-reference metadata", async () => {
  const docx: DraftAttachment = {
    ...original,
    name: "report.docx",
    uri: "file:///owned/report.docx",
  };
  const reviewValue = {
    text: "DOCX_COMPLETE_END",
    actualTextChars: 17,
    local: {
      schema: 1 as const,
      format: "docx" as const,
      selection: "read-visible-text" as const,
      source: {
        root: "/owned",
        path: "/owned/report.docx",
        resolvedPath: "/owned/report.docx",
        name: "report.docx",
        size: 100,
        version: "docx-version",
        sha256: "a".repeat(64),
      },
      textSha256: "b".repeat(64),
      utf8Bytes: 17,
      partial: false,
      partialSelected: false,
      warnings: [{ code: "continuousLayout" as const, count: 1 }],
      imageReferences: 2,
    },
  };
  const docxApproved = { text: reviewValue.text, local: reviewValue.local };
  h.read.mockResolvedValue(reviewValue);
  h.confirm.mockResolvedValue(docxApproved);
  d.composerDrafts.update("new", (draft) => ({
    ...draft,
    attachments: [docx],
  }));
  await d.draftPersistence.flush();
  const applied = await confirmAndFail();
  h.failApproved = false;
  await d.draftPersistence.flush();
  expect(alerts()).toEqual([]);
  expect(h.saved).toHaveBeenCalledExactlyOnceWith({
    draftKey: "new",
    attachment: docx,
    applied,
    approved: docxApproved,
  });
  expect(d.composerDrafts.read("new").attachments[0].documentText).toBe(
    docxApproved,
  );
  expect(h.writes.at(-1)).toMatchObject({
    composers: { new: { attachments: [{ documentText: docxApproved }] } },
  });
});

function undoRemoval() {
  return render().find(
    (node) => node.type === "button" && node.props.children === "撤销移除",
  )?.props.onClick as (() => void) | undefined;
}

function removeChip(id: string) {
  const chips = render().find(
    (node) =>
      typeof node.type === "function" &&
      node.type.name === "ComposerAttachments",
  )!;
  (chips.props.onRemove as (id: string) => void)(id);
}

function removeRecovered(attachment: DraftAttachment) {
  d.composerDrafts.update("new", (draft) => ({
    ...draft,
    attachments: [attachment],
  }));
  removeChip(attachment.id);
  expect(d.composerDrafts.read("new").attachments).toEqual([]);
  const undo = undoRemoval();
  expect(undo).toBeDefined();
  return undo!;
}

it.each(["loading", "ready"])(
  "cannot undo a recovered file removal over its %s re-import",
  async (stage) => {
    const { addPickedAttachments } =
      await import("../runtime/composer_attachment_import");
    const { attachmentPromptBlocks } =
      await import("../runtime/draft_attachments");
    const undo = removeRecovered({
      ...original,
      recovered: true,
      deliveryMode: "location",
    });
    h.invoke.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const report = vi.fn();
    const importing = addPickedAttachments(
      "new",
      ["/owned/report.xlsx"],
      false,
      report,
    );
    if (stage === "ready") await importing;
    const current = d.composerDrafts.read("new");
    expect(current.attachments[0].loading).toBe(stage === "loading");
    expect(current.attachments[0].id).not.toBe(original.id);
    expect.soft(undoRemoval()).toBeUndefined();
    // A click dispatched by the previous render must stay safe too.
    undo();
    expect.soft(d.composerDrafts.read("new")).toBe(current);
    await importing;
    expect(report).not.toHaveBeenCalled();
    await d.draftPersistence.flush();
    const draft = d.composerDrafts.read("new");
    expect(
      attachmentPromptBlocks(draft.text, draft.attachments, false),
    ).toEqual([
      { type: "text", text: "KEEP_BODY" },
      { type: "resource_link", uri: original.uri, name: original.name },
    ]);
    expect(h.writes.at(-1)).toMatchObject({
      composers: { new: { attachments: [{ id: current.attachments[0].id }] } },
    });
  },
);

it.each(["other-folder", "clipboard"])(
  "keeps undo for distinct %s attachments with identical names",
  (kind) => {
    const item: DraftAttachment =
      kind === "clipboard"
        ? { id: "pasted", kind: "image", name: "image.png", recovered: true }
        : { ...original, recovered: true };
    removeRecovered(item);
    const added = {
      ...item,
      recovered: false,
      id: "added",
      uri: item.uri ? "file:///other/report.xlsx" : undefined,
    };
    d.composerDrafts.update("new", (draft) => ({
      ...draft,
      attachments: [added],
    }));
    undoRemoval()!();
    expect(d.composerDrafts.read("new").attachments).toEqual([item, added]);
    expect(undoRemoval()).toBeUndefined();
  },
);

it.each([false, true])(
  "a second removal retires the old undo even when the new attachment is recovered=%s",
  (recovered) => {
    const undo = removeRecovered({ ...original, recovered: true });
    const second = {
      ...original,
      id: "second",
      uri: "file:///other/report.xlsx",
      recovered,
    };
    d.composerDrafts.update("new", (draft) => ({
      ...draft,
      attachments: [second],
    }));
    removeChip(second.id);
    undo();
    expect(d.composerDrafts.read("new").attachments).toEqual([]);
    if (recovered) {
      undoRemoval()!();
      expect(d.composerDrafts.read("new").attachments).toEqual([second]);
    } else expect(undoRemoval()).toBeUndefined();
  },
);

it("retires the undo action when its composer leaves the page", () => {
  const undo = removeRecovered({ ...original, recovered: true });
  for (const slot of h.slots) slot.cleanup?.();
  undo();
  expect(d.composerDrafts.read("new").attachments).toEqual([]);
});

it.each(["confirmed", "cancelled", "other-draft", "added-later"])(
  "keeps chip undo tied to the last removal when attachment review is %s",
  async (mode) => {
    const { captureAttachmentReview, removeReviewedAttachment } =
      await import("../runtime/attachment_review");
    const first = { ...original, recovered: true };
    const second = { ...first, id: "second", uri: "file:///other/report.xlsx" };
    const update = (key: string, attachments: DraftAttachment[]) =>
      d.composerDrafts.update(key, (draft) => ({ ...draft, attachments }));
    update("new", mode === "added-later" ? [first] : [first, second]);
    update("session:other", [second]);
    removeChip(first.id);
    const stale = undoRemoval()!;
    expect(stale).toBeDefined();
    if (mode === "added-later") update("new", [second]);
    const key = mode === "other-draft" ? "session:other" : "new";
    const review = captureAttachmentReview(key, null);
    expect(
      removeReviewedAttachment(
        review,
        review.entries[0].id,
        () => mode !== "cancelled",
      ),
    ).toBe(mode !== "cancelled");
    const retired = mode === "confirmed" || mode === "added-later";
    stale();
    expect(d.composerDrafts.read("new").attachments).toEqual(
      retired ? [] : [first, second],
    );
    expect(undoRemoval()).toBeUndefined();
    expect(d.composerDrafts.read("session:other").attachments).toEqual(
      mode === "other-draft" ? [] : [second],
    );
    await d.draftPersistence.flush();
    expect(h.writes.at(-1)).toMatchObject({
      composers: {
        new: {
          text: "KEEP_BODY",
          attachments: retired ? [] : [{ id: first.id }, { id: second.id }],
        },
      },
    });
  },
);

it.each(["unchanged", "new-file", "same-id"])(
  "preserves a preexisting link and recovered workbook text unless the removed item returns (%s)",
  async (mode) => {
    const { keepPromptAsDraft } = await import("../runtime/uncertain_prompt");
    const { workbookBlock } =
      await import("../runtime/xlsx_draft.test-support");
    const link: DraftAttachment = { ...original, deliveryMode: "location" };
    const draft = keepPromptAsDraft(
      { text: "KEEP_BODY", attachments: [link] },
      [workbookBlock()],
    );
    const saved = draft.attachments[1];
    expect(saved.uri).toBe(link.uri);
    expect(saved.id).not.toBe(link.id);
    expect(saved.documentText).toEqual(approved);
    d.composerDrafts.update("new", () => draft);
    d.composerDrafts.update("session:other", () => draft);
    removeChip(saved.id);
    const undo = undoRemoval();
    expect(undo).toBeDefined();
    if (mode !== "unchanged") {
      const added =
        mode === "same-id" ? saved : { ...link, id: "fresh", loading: true };
      d.composerDrafts.update("new", (current) => ({
        ...current,
        attachments: [link, added],
      }));
      undo!();
      expect(undoRemoval()).toBeUndefined();
      expect(d.composerDrafts.read("new").attachments).toEqual([link, added]);
    } else {
      undo!();
      undo!();
      expect(d.composerDrafts.read("new")).toEqual(draft);
      await d.draftPersistence.flush();
      const snapshot = d.parseDraftSnapshot(h.writes.at(-1))!;
      expect(new Map(snapshot.composers).get("new")).toMatchObject({
        text: draft.text,
        attachments: [
          { id: link.id, deliveryMode: "location" },
          { id: saved.id, deliveryMode: "text", documentText: approved },
        ],
      });
    }
    expect(d.composerDrafts.read("session:other")).toBe(draft);
  },
);

it("retires undo during re-import across drive letter case without rewriting the chosen file", async () => {
  const { addPickedAttachments } =
    await import("../runtime/composer_attachment_import");
  const undo = removeRecovered({
    ...original,
    recovered: true,
    uri: "file:///c:/owned/report.xlsx",
    deliveryMode: "location",
  });
  h.invoke.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
  const importing = addPickedAttachments(
    "new",
    ["C:/owned/report.xlsx"],
    false,
    vi.fn(),
  );
  expect.soft(undoRemoval()).toBeUndefined();
  undo();
  await importing;
  await d.draftPersistence.flush();
  expect(undoRemoval()).toBeUndefined();
  expect(h.writes.at(-1)).toMatchObject({
    composers: {
      new: {
        text: "KEEP_BODY",
        attachments: [{ uri: "file:///C:/owned/report.xlsx" }],
      },
    },
  });
});

it("keeps a preexisting companion when its drive letter is spelled differently", () => {
  const first = {
    ...original,
    recovered: true,
    uri: "file:///C:/owned/report.xlsx",
  };
  const second = {
    ...first,
    id: "companion",
    uri: "file:///c:/owned/report.xlsx",
  };
  d.composerDrafts.update("new", (draft) => ({
    ...draft,
    attachments: [first, second],
  }));
  removeChip(first.id);
  undoRemoval()!();
  expect(d.composerDrafts.read("new").attachments).toEqual([first, second]);
});

it.each(["/owned", "C:/owned"])(
  "never restores the removed legacy spelling after selecting the same workbook in %s",
  async (root) => {
    const { addPickedAttachments } =
      await import("../runtime/composer_attachment_import");
    const { filePathUri } = await import("../runtime/file_paths");
    const selected = root + "/青年组/计分表.xlsx";
    const other = root + "/公开组/计分表.xlsx";
    const legacy = decodeURI(filePathUri(selected));
    const saved = d.parseDraftSnapshot({
      version: 1,
      composers: {
        new: {
          text: "KEEP_BODY",
          attachments: [
            {
              ...original,
              name: "计分表.xlsx",
              uri: legacy,
              deliveryMode: "location",
            },
          ],
        },
      },
      choice: { agentId: null, cwd: null, service: null, config: {} },
      feedback: {},
      queues: {},
    })!;
    const recovered = saved.composers[0][1].attachments[0];
    expect(recovered).toMatchObject({ recovered: true, uri: legacy });
    const undo = removeRecovered(recovered);
    h.invoke.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const pending = addPickedAttachments(
      "new",
      [selected, other],
      false,
      vi.fn(),
    );
    expect.soft(undoRemoval()).toBeUndefined();
    undo();
    await pending;
    await d.draftPersistence.flush();
    const reopened = d.parseDraftSnapshot(h.writes.at(-1))!.composers[0][1];
    expect(reopened.text).toBe("KEEP_BODY");
    expect(reopened.attachments.map((a) => a.uri)).toEqual([
      filePathUri(selected),
      filePathUri(other),
    ]);
  },
);

it.each([
  ["c:\\owned\\same.txt", "C:\\owned\\same.txt", true],
  ["C:\\青年 组\\计分表.xlsx", "C:\\青年 组\\计分表.xlsx", true],
  ["C:/owned/same.txt", "C:\\owned\\same.txt", true],
  ["C:\\owned\\same.txt", "D:\\owned\\same.txt", false],
  ["C:\\owned\\A%20B.txt", "C:\\owned\\A B.txt", false],
] as const)(
  "checks undo after reselecting a raw drive path %s as %s",
  async (raw, picked, same) => {
    const { addPickedAttachments } =
      await import("../runtime/composer_attachment_import");
    const { filePathUri } = await import("../runtime/file_paths");
    // Early pickers concatenated the raw path and split the label only on "/".
    const uri = "file://" + raw;
    const saved = d.parseDraftSnapshot({
      version: 1,
      composers: {
        new: {
          text: "KEEP_BODY",
          attachments: [
            {
              id: "old",
              kind: "file",
              name: raw.split("/").at(-1)!,
              uri,
            },
          ],
        },
      },
      choice: { agentId: null, cwd: null, service: null, config: {} },
      feedback: {},
      queues: {},
    })!;
    const old = saved.composers[0][1].attachments[0];
    expect(old).toMatchObject({ recovered: true, uri });
    const undo = removeRecovered(old);
    h.invoke.mockResolvedValueOnce(null);
    const pending = addPickedAttachments("new", [picked], false, vi.fn());
    expect.soft(Boolean(undoRemoval())).toBe(!same);
    await pending;
    expect.soft(Boolean(undoRemoval())).toBe(!same);
    undo();
    await d.draftPersistence.flush();
    const reopened = d.parseDraftSnapshot(h.writes.at(-1))!.composers[0][1];
    expect(reopened.text).toBe("KEEP_BODY");
    expect(reopened.attachments.map((a) => a.uri)).toEqual(
      same ? [filePathUri(picked)] : [uri, filePathUri(picked)],
    );
  },
);

it.each(["A%20B.txt", "%E4%B8%AD.txt"])(
  "keeps undo when a raw percent name %s and a different picked file share a URI",
  async (name) => {
    const { addPickedAttachments } =
      await import("../runtime/composer_attachment_import");
    const undo = removeRecovered({
      ...original,
      name,
      uri: "file:///owned/" + name,
      recovered: true,
    });
    h.invoke.mockResolvedValueOnce(null);
    const notice = render().find((node) => node.props.role === "status");
    expect(Children.toArray(notice?.props.children as ReactNode)).toContain(
      name,
    );
    const picked = decodeURIComponent(name);
    await addPickedAttachments("new", ["/owned/" + picked], false, vi.fn());
    expect.soft(undoRemoval()).toBeDefined();
    undo();
    await d.draftPersistence.flush();
    const saved = d.parseDraftSnapshot(h.writes.at(-1))!.composers[0][1];
    expect(saved.attachments.map((a) => a.name)).toEqual([name, picked]);
  },
);

it.each([true, false])(
  "uses an old workbook's recorded source only for an exact path match (%s)",
  async (matches) => {
    const { addPickedAttachments } =
      await import("../runtime/composer_attachment_import");
    const { attachmentReviewEntries } =
      await import("../runtime/attachment_review");
    const path = "/owned/A B.xlsx";
    const source = matches ? path : "/other/A B.xlsx";
    const documentText = approvedWorkbook();
    Object.assign(documentText.local!.source, {
      root: matches ? "/owned" : "/other",
      path: source,
      resolvedPath: source,
      name: "A B.xlsx",
    });
    const old = {
      ...original,
      recovered: true,
      name: "A%20B.xlsx",
      uri: "file:///owned/A%20B.xlsx",
      documentText,
    };
    const current = () => d.composerDrafts.read("new");
    d.composerDrafts.update("new", (draft) => ({
      ...draft,
      attachments: [old],
    }));
    const [entry] = attachmentReviewEntries(current(), null);
    expect.soft(entry.savedPath).toBe(matches ? path : undefined);
    if (matches) {
      await addPickedAttachments("new", [path], false, vi.fn());
      expect.soft(current().attachments).toEqual([old]);
    }
    const undo = removeRecovered(old);
    h.invoke.mockResolvedValueOnce(null);
    await addPickedAttachments("new", [path], false, vi.fn());
    expect.soft(Boolean(undoRemoval())).toBe(!matches);
    undo();
    expect(current().attachments.map((a) => a.name)).toEqual(
      matches ? ["A B.xlsx"] : ["A%20B.xlsx", "A B.xlsx"],
    );
  },
);

it("does not read another workbook when the old literal file name is ambiguous", () => {
  const old = {
    ...original,
    name: "A%20B.xlsx",
    uri: "file:///owned/A%20B.xlsx",
    recovered: true,
  };
  d.composerDrafts.update("new", (draft) => ({ ...draft, attachments: [old] }));
  action(S.read);
  expect(h.read).not.toHaveBeenCalled();
  expect(alerts()).toEqual([expect.stringContaining("重新选择")]);
  expect(d.composerDrafts.read("new").attachments).toEqual([old]);
});

it.each([true, false])(
  "only deduplicates a legacy workbook with the same retained source (%s)",
  async (matches) => {
    const { addPickedAttachments } =
      await import("../runtime/composer_attachment_import");
    const documentText = approvedWorkbook();
    const root = matches ? "/甲" : "/乙";
    const name = "汇总.xlsx";
    const path = root + "/" + name;
    Object.assign(documentText.local!.source, {
      root,
      path,
      resolvedPath: path,
      name,
    });
    const old = {
      ...original,
      recovered: true,
      name,
      uri: "file:///甲/汇总.xlsx",
      documentText,
    };
    const current = () => d.composerDrafts.read("new");
    d.composerDrafts.update("new", (draft) => ({
      ...draft,
      attachments: [old],
    }));
    h.invoke.mockResolvedValueOnce(null);
    await addPickedAttachments("new", ["/甲/汇总.xlsx"], false, vi.fn());
    expect(current().attachments).toHaveLength(matches ? 1 : 2);
    expect(current().attachments[0]).toEqual(old);
  },
);
