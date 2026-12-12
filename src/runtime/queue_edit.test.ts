import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
import { composerDrafts, draftPersistence, hasUnsentWork } from "./drafts";
import {
  closeQueueEditor,
  copyQueueEditToDraft,
  queueEditorKey,
  queueEditorTarget,
  startQueueEditor,
} from "./queue_edit";
import type { PromptBlock } from "./session_types";
import { keepPromptAsDraft } from "./uncertain_prompt";

it("edits an independent copy with all attachment kinds and cannot replace a shifted or changed original", async () => {
  await draftPersistence.load();
  const key = "queue-editor-attachments";
  const image = {
    type: "image" as const,
    data: "image-data",
    mimeType: "image/png",
    uri: "file:///tmp/chosen.png",
  };
  const original: PromptBlock[] = [
    { type: "text", text: "question" },
    image,
    {
      type: "resource",
      resource: {
        uri: "file:///tmp/current.txt",
        text: "outdated",
        mimeType: "text/plain",
      },
    },
  ];
  composerDrafts.update(`session:${key}`, () => ({
    text: "keep main input",
    attachments: [],
  }));
  startQueueEditor(key, 1, original);
  const edit = composerDrafts.read(queueEditorKey(key));
  expect(edit.attachments).toHaveLength(2);
  expect(edit.attachments[0].uri).toBe(image.uri);
  expect(
    keepPromptAsDraft({ text: "kept", attachments: [] }, original)
      .attachments[0].uri,
  ).toBe(image.uri);
  expect(edit.attachments[1].content).toBeUndefined();
  expect(composerDrafts.read(`session:${key}`).text).toBe("keep main input");
  expect(queueEditorTarget(edit, [[], original])).toBe(original);
  expect(queueEditorTarget(edit, [original])).toBe(original);
  expect(
    queueEditorTarget(edit, [[], [{ type: "text", text: "changed" }]]),
  ).toBeNull();
  expect(hasUnsentWork(key)).toBe(true);
  const main = composerDrafts.read(`session:${key}`);
  expect(copyQueueEditToDraft(key, edit)).toBe(false);
  expect(composerDrafts.read(`session:${key}`)).toBe(main);
  expect(copyQueueEditToDraft(key, edit, main)).toBe(true);
  expect(composerDrafts.read(`session:${key}`)).toMatchObject({
    text: "keep main input\n\nquestion",
  });
  expect(composerDrafts.read(`session:${key}`).attachments).toHaveLength(2);
  expect(composerDrafts.read(queueEditorKey(key)).queueEdit).toBeUndefined();
  expect(original[0]).toEqual({ type: "text", text: "question" });
});

it("closes an unchanged editor, keeps an actual edit, and releases a reverted editor without changing its queue", () => {
  const key = "reverted-queue-edit";
  const original: PromptBlock[] = [{ type: "text", text: "message" }];
  const editorKey = queueEditorKey(key);
  startQueueEditor(key, 0, original);
  closeQueueEditor(key);
  expect(composerDrafts.read(editorKey).queueEdit).toBeUndefined();
  startQueueEditor(key, 0, original);
  composerDrafts.update(editorKey, (draft) => ({ ...draft, text: "edited" }));
  closeQueueEditor(key);
  expect(composerDrafts.read(editorKey).text).toBe("edited");
  expect(queueEditorTarget(composerDrafts.read(editorKey), [original])).toBe(
    original,
  );
  composerDrafts.update(editorKey, (draft) => ({ ...draft, text: "message" }));
  closeQueueEditor(key);
  expect(composerDrafts.read(editorKey).queueEdit).toBeUndefined();
  expect(original).toEqual([{ type: "text", text: "message" }]);
});

it("requires a fresh explicit confirmation if either draft changes and never updates the queue original", () => {
  const key = "queue-copy-confirmation";
  const editKey = queueEditorKey(key);
  const mainKey = `session:${key}`;
  const original: PromptBlock[] = [{ type: "text", text: "queued" }];
  composerDrafts.update(mainKey, () => ({ text: "main", attachments: [] }));
  startQueueEditor(key, 0, original);
  const earlierMain = composerDrafts.read(mainKey);
  const earlierEdit = composerDrafts.read(editKey);
  composerDrafts.update(mainKey, (draft) => ({ ...draft, text: "new main" }));
  composerDrafts.update(editKey, (draft) => ({
    ...draft,
    text: "edited queue",
  }));
  const main = composerDrafts.read(mainKey);
  const edit = composerDrafts.read(editKey);
  expect(copyQueueEditToDraft(key, edit, earlierMain)).toBe(false);
  expect(copyQueueEditToDraft(key, earlierEdit, main)).toBe(false);
  expect(copyQueueEditToDraft(key, edit, main)).toBe(true);
  expect(copyQueueEditToDraft(key, edit, main)).toBe(false);
  expect(composerDrafts.read(mainKey).text).toBe("new main\n\nedited queue");
  expect(composerDrafts.read(editKey).queueEdit).toBeUndefined();
  expect(original).toEqual([{ type: "text", text: "queued" }]);
});

it("follows the same item when a preceding admission shifts identical queued messages, and never guesses a cold identity", () => {
  const first: PromptBlock[] = [{ type: "text", text: "identical" }];
  const second = structuredClone(first);
  startQueueEditor("queue-duplicate", 1, first);
  const editing = composerDrafts.read(queueEditorKey("queue-duplicate"));
  expect(queueEditorTarget(editing, [first, second])).toBe(first);
  expect(queueEditorTarget(editing, [second])).toBeNull();
  expect(
    queueEditorTarget(structuredClone(editing), [first, second]),
  ).toBeNull();
});
