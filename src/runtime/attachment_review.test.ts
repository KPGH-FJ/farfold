import { afterEach, beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
import {
  composerDrafts,
  draftPersistence,
  draftQueues,
  type DraftAttachment,
} from "./drafts";
import { threads } from "./sessions";
import type { PromptBlock } from "./session_types";
import {
  captureAttachmentReview,
  confirmAttachmentReview,
  removeReviewedAttachment,
} from "./attachment_review";
import {
  queuedAttachmentNeedsReview,
  queuedAttachmentsNeedReview,
} from "./recovered_attachments";
import { canDrain } from "./queue";
import { FILE_DELIVERY_STRINGS } from "./file_delivery_strings";
import { startQueueEditor, queueEditorKey } from "./queue_edit";
import {
  PNG_IMAGE_TEST_DATA,
  TestImageDecoder,
} from "./image_fixtures.test-support";
import { MAX_IMAGE_BYTES } from "./image_bytes";

let serial = 0;
const file = (name = "notes.md", recovered = true): DraftAttachment => ({
  id: name,
  kind: "file",
  name,
  uri: `file:///p/${name}`,
  recovered,
});
const resource = (name: string): PromptBlock => ({
  type: "resource",
  resource: {
    uri: `file:///p/${name}`,
    mimeType: "text/plain",
    text: "old contents",
  },
});
const text = (value: string): PromptBlock => ({ type: "text", text: value });
const image = (
  data = PNG_IMAGE_TEST_DATA,
): Extract<PromptBlock, { type: "image" }> => ({
  type: "image",
  data,
  mimeType: "image/png",
});
const replacementImage =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DA8P8/AAj+Av6xMrqrAAAAAElFTkSuQmCC";
// The same static fixture with a CRC-checked tEXt chunk makes the final
// Base64 group padded, so an older encoder can retain nonzero padding bits.
const paddedImage =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAABHRFWHR4AGFixlUEqQAAAA9JREFUeJxj+M/AwNDwHwAIAAJ/nEVATgAAAABJRU5ErkJggg==";
function seed(queue: PromptBlock[][], uncertainIndex: number | null = null) {
  const key = `review-${++serial}`;
  draftQueues.write(key, queue, uncertainIndex);
  const state = threads.markOpenFailed(key, "generic", "/p", key, "fixture");
  state.openError = null;
  state.workEnabled = true;
  return state;
}
const keepAll = (review: ReturnType<typeof captureAttachmentReview>) =>
  new Set(review.entries.map((entry) => entry.id));
beforeEach(() => {
  vi.stubGlobal("Image", TestImageDecoder);
  h.invoke.mockReset().mockResolvedValue("current contents");
  vi.spyOn(draftPersistence, "flush").mockResolvedValue();
  draftPersistence.lockInteraction(false);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("marks only actual restored attachment queues and blocks both draining and explicit continuation before review", async () => {
  const state = seed([[text("first")], [text("second"), resource("notes.md")]]);
  expect(queuedAttachmentsNeedReview(state.queued[0])).toBe(false);
  expect(queuedAttachmentsNeedReview(state.queued[1])).toBe(true);
  expect(queuedAttachmentsNeedReview([resource("new.md")])).toBe(false);
  expect(canDrain({ ...state, queuePaused: null })).toBe(false);
  await threads.continueQueue(state.key);
  expect(state.queuePaused).toBe("stopped");
  expect(h.invoke).not.toHaveBeenCalled();
});

it("checks kept files before applying draft and queue choices, preserving body, order, other drafts and unknown input", async () => {
  const state = seed([
    [text("first")],
    [image()],
    [text("third"), resource("queue.md")],
  ]);
  const key = `session:${state.key}`;
  const added = file("new.md", false);
  composerDrafts.update(key, () => ({
    text: "  Draft body\n",
    attachments: [file(), file("remove.md"), added],
  }));
  composerDrafts.update("unrelated-review-draft", () => ({
    text: "Other",
    attachments: [file("other.md")],
  }));
  const other = composerDrafts.read("unrelated-review-draft");
  const first = state.queued[0];
  const review = captureAttachmentReview(key, state);
  const kept = new Set(["draft:0", "queue:2:1"]);
  const send = vi.spyOn(threads, "send"),
    resume = vi.spyOn(threads, "continueQueue");
  expect(await confirmAttachmentReview(review, kept, true, () => true)).toBe(
    true,
  );
  expect(composerDrafts.read(key)).toEqual({
    text: "  Draft body\n",
    attachments: [
      {
        ...file(),
        content: "current contents",
        recovered: false,
        loading: false,
      },
      file("remove.md"),
      added,
    ],
  });
  expect(composerDrafts.read("unrelated-review-draft")).toBe(other);
  expect(state.queued[0]).toBe(first);
  expect(state.queued).toEqual([
    [text("first")],
    [image()],
    [
      text("third"),
      {
        type: "resource",
        resource: {
          uri: "file:///p/queue.md",
          mimeType: "text/plain",
          text: "current contents",
        },
      },
    ],
  ]);
  expect(state.queued.map(queuedAttachmentsNeedReview)).toEqual([
    false,
    true,
    false,
  ]);
  expect(state.queuePaused).toBe("stopped");
  expect(canDrain(state)).toBe(false);
  expect(send).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
  expect(h.invoke.mock.calls).toEqual([
    ["draft_attachment_check", { uri: "file:///p/notes.md", embed: true }],
    ["draft_attachment_check", { uri: "file:///p/queue.md", embed: true }],
  ]);
});

it("never publishes a partial confirmation when a later file is unreadable, and allows unchecking that file", async () => {
  const state = seed([[text("queue"), resource("missing.md")]]);
  const key = `session:${state.key}`;
  composerDrafts.update(key, () => ({
    text: "keep body",
    attachments: [file()],
  }));
  const review = captureAttachmentReview(key, state);
  h.invoke.mockImplementation(async (_command, { uri }) => {
    if (uri.endsWith("missing.md")) throw new Error("no longer present");
    return "new text";
  });
  await expect(
    confirmAttachmentReview(review, keepAll(review), true, () => true),
  ).rejects.toThrow("missing.md");
  expect(composerDrafts.read(key)).toBe(review.draft);
  expect(state.queued[0]).toBe(review.queue[0]);
  expect(queuedAttachmentsNeedReview(state.queued[0])).toBe(true);
  h.invoke.mockClear();
  await confirmAttachmentReview(
    review,
    new Set(["draft:0"]),
    false,
    () => true,
  );
  expect(state.queued[0]).toBe(review.queue[0]);
  expect(queuedAttachmentsNeedReview(state.queued[0])).toBe(true);
  expect(h.invoke).toHaveBeenCalledExactlyOnceWith("draft_attachment_check", {
    uri: "file:///p/notes.md",
    embed: false,
  });
});

it.each(["draft", "queue"])(
  "preserves the check-pending result during %s recovery without granting readiness or resending",
  async (source) => {
    const state = seed(
      source === "queue"
        ? [[text("keep queued body"), resource("owned.pptx")]]
        : [],
    );
    const key = `session:${state.key}`;
    composerDrafts.update(key, () => ({
      text: "keep draft body",
      attachments: source === "draft" ? [file("owned.pptx")] : [],
    }));
    const review = captureAttachmentReview(key, state);
    h.invoke.mockRejectedValueOnce({ code: "checkPending" });
    const send = vi.spyOn(threads, "send");
    const resume = vi.spyOn(threads, "continueQueue");
    await expect(
      confirmAttachmentReview(review, keepAll(review), true, () => true),
    ).rejects.toThrow(FILE_DELIVERY_STRINGS.checkWaitExpired);
    expect(composerDrafts.read(key)).toBe(review.draft);
    expect(state.queued).toEqual(review.queue);
    expect(send).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  },
);

it.each(["draft", "queue"] as const)(
  "refuses a valid replacement for a saved %s image and accepts the restored original",
  async (source) => {
    const uri = "file:///p/saved-image.png";
    const state = seed([
      [
        text("keep queued body"),
        source === "queue" ? { ...image(), uri } : resource("other.md"),
      ],
    ]);
    const key = `session:${state.key}`;
    composerDrafts.update(key, () => ({
      text: "keep draft body",
      attachments:
        source === "draft"
          ? [
              {
                ...file("saved-image.png"),
                kind: "image",
                data: PNG_IMAGE_TEST_DATA,
                mimeType: "image/png",
              },
            ]
          : [file()],
    }));
    const review = captureAttachmentReview(key, state);
    let fileData = replacementImage;
    h.invoke.mockImplementation(async (command, args) => {
      if (command === "draft_attachment_check") return "current text";
      expect(command).toBe("draft_attachment_image");
      expect(args).toEqual({ uri, read: true });
      return { data: fileData, mimeType: "image/png" };
    });
    const send = vi.spyOn(threads, "send");
    const resume = vi.spyOn(threads, "continueQueue");

    await expect(
      confirmAttachmentReview(review, keepAll(review), true, () => true),
    ).rejects.toThrow("图片文件与已保存内容不同");
    expect(composerDrafts.read(key)).toBe(review.draft);
    expect(state.queued[0]).toBe(review.queue[0]);
    expect(JSON.stringify(state.queued[0])).toBe(review.queueContents[0]);
    expect(queuedAttachmentsNeedReview(state.queued[0])).toBe(true);

    fileData = PNG_IMAGE_TEST_DATA;
    await expect(
      confirmAttachmentReview(review, keepAll(review), true, () => true),
    ).resolves.toBe(true);
    if (source === "draft")
      expect(composerDrafts.read(key).attachments[0]).toMatchObject({
        data: PNG_IMAGE_TEST_DATA,
        uri,
        recovered: false,
      });
    else expect(state.queued[0][1]).toEqual({ ...image(), uri });
    expect(queuedAttachmentsNeedReview(state.queued[0])).toBe(false);
    expect(state.queuePaused).toBe("stopped");
    expect(send).not.toHaveBeenCalled();
    expect(resume).not.toHaveBeenCalled();
  },
);

it("still recovers legacy file-backed draft and queue images without saved bytes", async () => {
  const uri = "file:///p/legacy-image.png";
  const state = seed([[text("keep queued body"), { ...image(""), uri }]]);
  const key = `session:${state.key}`;
  composerDrafts.update(key, () => ({
    text: "keep draft body",
    attachments: [{ ...file("legacy-image.png"), kind: "image" }],
  }));
  h.invoke.mockResolvedValue({ data: replacementImage, mimeType: "image/png" });
  const review = captureAttachmentReview(key, state);
  await expect(
    confirmAttachmentReview(review, keepAll(review), true, () => true),
  ).resolves.toBe(true);
  expect(composerDrafts.read(key).attachments[0]).toMatchObject({
    data: replacementImage,
    uri,
    recovered: false,
  });
  expect(state.queued[0][1]).toEqual({ ...image(replacementImage), uri });
  expect(h.invoke.mock.calls).toEqual([
    ["draft_attachment_image", { uri, read: true }],
    ["draft_attachment_image", { uri, read: true }],
  ]);
});

it("accepts an older Base64 representation of the same saved draft and queue image bytes", async () => {
  const uri = "file:///p/saved-image.png";
  const saved = paddedImage.replace(/g==$/, "h==");
  expect(saved).not.toBe(paddedImage);
  expect(atob(saved)).toBe(atob(paddedImage));
  const state = seed([[{ ...image(saved), uri }]]);
  const key = `session:${state.key}`;
  composerDrafts.update(key, () => ({
    text: "keep",
    attachments: [{ ...file("saved-image.png"), kind: "image", data: saved }],
  }));
  h.invoke.mockResolvedValue({ data: paddedImage, mimeType: "image/png" });
  const review = captureAttachmentReview(key, state);
  await expect(
    confirmAttachmentReview(review, keepAll(review), true, () => true),
  ).resolves.toBe(true);
  expect(composerDrafts.read(key).attachments[0]).toMatchObject({
    data: paddedImage,
    uri,
    recovered: false,
  });
  expect(state.queued).toEqual([[{ ...image(paddedImage), uri }]]);
});

it.each(["malformed", "overbound"] as const)(
  "keeps a %s saved image unconfirmed despite a valid local file",
  async (kind) => {
    const key = `review-old-image-${kind}`;
    const data =
      kind === "malformed"
        ? `!${paddedImage.slice(1)}`
        : "A".repeat(4 * Math.ceil(MAX_IMAGE_BYTES / 3) + 4);
    composerDrafts.update(key, () => ({
      text: "keep",
      attachments: [{ ...file("saved-image.png"), kind: "image", data }],
    }));
    h.invoke.mockResolvedValue({ data: paddedImage, mimeType: "image/png" });
    const review = captureAttachmentReview(key, null);
    await expect(
      confirmAttachmentReview(review, keepAll(review), true, () => true),
    ).rejects.toThrow("图片文件与已保存内容不同");
    expect(composerDrafts.read(key)).toBe(review.draft);
  },
);

it.each([false, true])(
  "canceling before or during validation leaves all input unchanged: during=%s",
  async (during) => {
    const key = `cancel-${++serial}`;
    composerDrafts.update(key, () => ({ text: "keep", attachments: [file()] }));
    const review = captureAttachmentReview(key, null);
    let current = during;
    let finish!: (value: string) => void;
    h.invoke.mockReturnValue(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    const pending = confirmAttachmentReview(
      review,
      keepAll(review),
      true,
      () => current,
    );
    current = false;
    finish("late contents");
    expect(await pending).toBe(false);
    expect(composerDrafts.read(key)).toBe(review.draft);
    expect(h.invoke).toHaveBeenCalledTimes(during ? 1 : 0);
  },
);

it.each(["draft", "queue", "uncertain", "exit"])(
  "rejects a stale %s after reading without overwriting any newer input",
  async (change) => {
    const state = seed([[text("queue"), resource("queue.md")]]);
    const key = `session:${state.key}`;
    composerDrafts.update(key, () => ({
      text: "before",
      attachments: [file()],
    }));
    const review = captureAttachmentReview(key, state);
    let finish!: (value: string) => void;
    h.invoke.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    const pending = confirmAttachmentReview(
      review,
      keepAll(review),
      true,
      () => true,
    );
    if (change === "draft")
      composerDrafts.update(key, (draft) => ({
        ...draft,
        text: "newer draft",
      }));
    if (change === "queue") state.queued.push([text("new tail")]);
    if (change === "uncertain") state.uncertainPrompt = state.queued[0];
    if (change === "exit") draftPersistence.lockInteraction(true);
    const beforeDraft = composerDrafts.read(key),
      beforeQueue = [...state.queued];
    finish("late contents");
    await expect(pending).rejects.toThrow("内容已变化");
    expect(composerDrafts.read(key)).toBe(beforeDraft);
    beforeQueue.forEach((blocks, index) =>
      expect(state.queued[index]).toBe(blocks),
    );
    expect(queuedAttachmentsNeedReview(state.queued[0])).toBe(true);
  },
);

it("keeps unconfirmed draft and queue attachments locked while allowing independent later queued input to be reviewed", async () => {
  const state = seed(
    [
      [text("unknown"), resource("unknown.md")],
      [text("safe"), image()],
    ],
    0,
  );
  const key = `session:${state.key}`;
  composerDrafts.update(key, () => ({
    text: "pending",
    attachments: [file()],
    sendPending: true,
    pendingConversation: {
      agentId: "generic",
      cwd: "/p",
      nativeSessionId: "unknown",
    },
  }));
  const review = captureAttachmentReview(key, state),
    original = state.uncertainPrompt;
  expect(review.entries.map((entry) => !!entry.locked)).toEqual([
    true,
    true,
    false,
  ]);
  await confirmAttachmentReview(
    review,
    new Set(["queue:1:1"]),
    false,
    () => true,
  );
  expect(composerDrafts.read(key)).toBe(review.draft);
  expect(state.uncertainPrompt).toBe(original);
  expect(state.queued[0]).toBe(original);
  expect(state.queued[1]).toEqual([text("safe"), image()]);
  expect(queuedAttachmentsNeedReview(state.queued[1])).toBe(false);
  expect(state.queuePaused).toBe("uncertain");
  expect(h.invoke).not.toHaveBeenCalled();
});

it("rejects missing stored image contents and preserves its review barrier", async () => {
  const state = seed([[text("question"), image("")]]);
  const review = captureAttachmentReview(`session:${state.key}`, state);
  await expect(
    confirmAttachmentReview(review, keepAll(review), false, () => true),
  ).rejects.toThrow("图片");
  expect(state.queued[0]).toBe(review.queue[0]);
  expect(queuedAttachmentsNeedReview(state.queued[0])).toBe(true);
});

it("carries restored-attachment review into queue editing without labeling ordinary new queue edits as restored", () => {
  const state = seed([[text("restored"), resource("file.md"), image()]]);
  startQueueEditor(state.key, 0, state.queued[0]);
  expect(
    composerDrafts
      .read(queueEditorKey(state.key))
      .attachments.every((item) => item.recovered),
  ).toBe(true);
  const fresh = [text("fresh"), resource("file.md"), image()];
  startQueueEditor("fresh-review-editor", 0, fresh);
  expect(
    composerDrafts
      .read(queueEditorKey("fresh-review-editor"))
      .attachments.some((item) => item.recovered),
  ).toBe(false);
});

it("retains a skipped sibling of a verified attachment-only queued message, with its exact pause and file order", async () => {
  const state = seed([
    [resource("a.md"), resource("b.md")],
    [resource("untouched.md")],
  ]);
  const key = `session:${state.key}`;
  const first = captureAttachmentReview(key, state);
  const untouched = state.queued[1];
  state.queuePaused = "work_disabled";
  expect(
    await confirmAttachmentReview(first, new Set(), true, () => true),
  ).toBe(false);
  expect(state.queued[0]).toBe(first.queue[0]);
  const send = vi.spyOn(threads, "send");
  const resume = vi.spyOn(threads, "continueQueue");
  const dequeue = vi.spyOn(threads, "dequeue");
  await confirmAttachmentReview(
    first,
    new Set(["queue:0:1"]),
    true,
    () => true,
  );
  expect(state.queued[0]).toEqual([
    resource("a.md"),
    {
      type: "resource",
      resource: {
        uri: "file:///p/b.md",
        mimeType: "text/plain",
        text: "current contents",
      },
    },
  ]);
  expect(state.queued[1]).toBe(untouched);
  expect(state.queuePaused).toBe("work_disabled");
  expect(canDrain(state)).toBe(false);
  expect(queuedAttachmentNeedsReview(state.queued[0], 0)).toBe(true);
  expect(queuedAttachmentNeedsReview(state.queued[0], 1)).toBe(false);
  expect(
    captureAttachmentReview(key, state).entries.map(({ id }) => id),
  ).toEqual(["queue:0:0", "queue:1:0"]);
  startQueueEditor(state.key, 0, state.queued[0]);
  expect(
    composerDrafts
      .read(queueEditorKey(state.key))
      .attachments.map((item) => item.recovered),
  ).toEqual([true, false]);
  expect(h.invoke).toHaveBeenCalledExactlyOnceWith("draft_attachment_check", {
    uri: "file:///p/b.md",
    embed: true,
  });
  expect(dequeue).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
});

it("single explicit removal preserves the unknown owner, skips no queue slots and never removes an attachment-only message", async () => {
  const state = seed(
    [
      [resource("unknown.md")],
      [text(" "), resource("alone.md")],
      [resource("a.md"), resource("remove.md"), resource("b.md")],
      [text("keep")],
    ],
    0,
  );
  const key = `session:${state.key}`;
  const review = captureAttachmentReview(key, state);
  const unknown = state.uncertainPrompt;
  const alone = state.queued[1];
  expect(removeReviewedAttachment(review, "queue:0:0", () => true)).toBe(false);
  expect(removeReviewedAttachment(review, "queue:1:1", () => true)).toBe(false);
  expect(removeReviewedAttachment(review, "queue:2:1", () => true)).toBe(true);
  expect(state.uncertainPrompt).toBe(unknown);
  expect(state.queued[0]).toBe(unknown);
  expect(state.queued[1]).toBe(alone);
  expect(state.queued[2]).toEqual([resource("a.md"), resource("b.md")]);
  expect(state.queued[3]).toBe(review.queue[3]);
  expect(state.queuePaused).toBe("uncertain");
  expect(queuedAttachmentNeedsReview(state.queued[2], 1)).toBe(true);
  expect(() =>
    removeReviewedAttachment(review, "queue:2:1", () => true),
  ).toThrow("内容已变化");
  expect(h.invoke).not.toHaveBeenCalled();
});

it("a slow check cannot touch a queued replacement when explicit removal won on the same original", async () => {
  const state = seed([[text("keep"), resource("a.md"), resource("b.md")]]);
  const key = `session:${state.key}`;
  const review = captureAttachmentReview(key, state);
  let resolve!: (value: string) => void;
  h.invoke.mockImplementationOnce(
    () =>
      new Promise<string>((r) => {
        resolve = r;
      }),
  );
  const pending = confirmAttachmentReview(
    review,
    new Set(["queue:0:2"]),
    true,
    () => true,
  );
  expect(
    removeReviewedAttachment(
      captureAttachmentReview(key, state),
      "queue:0:1",
      () => true,
    ),
  ).toBe(true);
  const after = state.queued[0];
  resolve("late file content");
  await expect(pending).rejects.toThrow("内容已变化");
  expect(state.queued[0]).toBe(after);
  expect(after).toEqual([text("keep"), resource("b.md")]);
  expect(queuedAttachmentsNeedReview(after)).toBe(true);
  expect(state.queuePaused).toBe("stopped");
});

it("partial verification never releases the last original-only queue or confirms its unreadable sibling", async () => {
  const state = seed([
    [resource("first.md"), resource("missing.md")],
    [resource("only.md")],
  ]);
  const key = `session:${state.key}`;
  const baseline = captureAttachmentReview(key, state);
  h.invoke.mockImplementation(async (_command, { uri }) => {
    if (uri.endsWith("missing.md")) throw new Error("missing");
    return "ok";
  });
  await expect(
    confirmAttachmentReview(
      baseline,
      new Set(["queue:0:0", "queue:0:1"]),
      true,
      () => true,
    ),
  ).rejects.toThrow("missing.md");
  expect(state.queued[0]).toBe(baseline.queue[0]);
  await confirmAttachmentReview(
    baseline,
    new Set(["queue:0:0"]),
    true,
    () => true,
  );
  const current = captureAttachmentReview(key, state);
  expect(current.entries.map(({ label }) => label)).toEqual([
    "missing.md",
    "only.md",
  ]);
  expect(state.queued[1]).toBe(baseline.queue[1]);
  expect(removeReviewedAttachment(current, "queue:1:0", () => true)).toBe(
    false,
  );
  expect(state.queued[1]).toBe(baseline.queue[1]);
  expect(canDrain({ ...state, queuePaused: null })).toBe(false);
});

it.each(["A%20B.txt", "%E4%B8%AD.txt", "A%20B/card.txt", "A%20B%.txt"])(
  "keeps an ambiguous legacy file %s pending without reading the decoded file",
  async (path) => {
    const key = "new";
    const old = {
      ...file(path),
      name: path.split("/").at(-1)!,
    };
    composerDrafts.update(key, () => ({ text: "keep", attachments: [old] }));
    const review = captureAttachmentReview(key, null);
    const failed = vi.fn();
    await expect(
      confirmAttachmentReview(
        review,
        keepAll(review),
        true,
        () => true,
        failed,
      ),
    ).rejects.toThrow("重新选择");
    expect(failed).toHaveBeenCalledWith(review.entries[0]);
    expect(review.entries[0].savedPath).toBeUndefined();
    expect(composerDrafts.read(key)).toBe(review.draft);
    expect(h.invoke).not.toHaveBeenCalled();
  },
);

it.each([
  ["A%20B.txt", "file:///p/A%2520B.txt"],
  ["A B.txt", "file:///p/A%20B.txt"],
  ["card.txt", "file:///p/A%2520B/card.txt"],
  ["card.txt", "file:///p/A%20B/card.txt"],
])(
  "checks the exact selected file even with percent escapes in %s (%s)",
  async (name, uri) => {
    const key = "new";
    composerDrafts.update(key, () => ({
      text: "keep",
      attachments: [{ ...file(name), uri, deliveryMode: "location" }],
    }));
    const review = captureAttachmentReview(key, null);
    await expect(
      confirmAttachmentReview(review, keepAll(review), true, () => true),
    ).resolves.toBe(true);
    expect(h.invoke).toHaveBeenCalledExactlyOnceWith("draft_attachment_check", {
      uri,
      embed: false,
    });
    expect(composerDrafts.read(key).attachments[0]).toMatchObject({
      name,
      uri,
      recovered: false,
    });
  },
);
