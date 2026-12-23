// Image/project fixtures isolate audio classification; audio input tests cover the real IPC boundary.
vi.mock("./audio_input", async (original) => ({
  ...(await original<typeof import("./audio_input")>()),
  selectedAudioCandidate: vi.fn().mockResolvedValue(null),
}));
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
import {
  addClipboardImages,
  addPickedAttachments,
} from "./composer_attachment_import";
import { composerDrafts } from "./drafts";
import {
  attachmentPromptBlocks,
  prepareDraftAttachments,
} from "./draft_attachments";
import { IMAGE_INPUT_STRINGS } from "./draft_images";
import { FILE_DELIVERY_STRINGS } from "./file_delivery_strings";
import { IMAGE_BYTES_STRINGS } from "./image_bytes";
import {
  PNG_IMAGE_TEST_DATA,
  TestImageDecoder,
} from "./image_fixtures.test-support";

const key = "new";
beforeEach(() => {
  composerDrafts.update(key, () => ({ text: "keep my text", attachments: [] }));
  vi.stubGlobal("Image", TestImageDecoder);
});
afterEach(() => {
  composerDrafts.clear(key);
  composerDrafts.clear("session:other");
  vi.unstubAllGlobals();
  h.invoke.mockReset();
});

it("imports a recognized image through the ordinary file entry and preserves its URI on ACP content", async () => {
  h.invoke.mockResolvedValue({
    mimeType: "image/png",
    data: PNG_IMAGE_TEST_DATA,
  });
  const report = vi.fn();
  await addPickedAttachments(key, ["/chosen/actually-image.txt"], true, report);
  const draft = composerDrafts.read(key);
  expect(draft.text).toBe("keep my text");
  expect(draft.attachments[0]).toMatchObject({
    kind: "image",
    name: "actually-image.txt",
    uri: "file:///chosen/actually-image.txt",
    data: PNG_IMAGE_TEST_DATA,
    mimeType: "image/png",
    loading: false,
  });
  expect(
    attachmentPromptBlocks(draft.text, draft.attachments, true)[1],
  ).toMatchObject({
    type: "image",
    uri: draft.attachments[0].uri,
    data: PNG_IMAGE_TEST_DATA,
  });
  expect(report).not.toHaveBeenCalled();
});

it("keeps capability-disabled images as file links without requesting bitmap data or text embedding", async () => {
  h.invoke
    .mockResolvedValueOnce({ mimeType: "image/png", data: null })
    .mockResolvedValueOnce(null);
  const report = vi.fn();
  await addPickedAttachments(key, ["/chosen.png"], false, report);
  const draft = composerDrafts.read(key);
  expect(draft.attachments[0]).toMatchObject({
    kind: "file",
    uri: "file:///chosen.png",
    mimeType: "image/png",
    loading: false,
  });
  const prepared = await prepareDraftAttachments(draft.attachments, true);
  expect(h.invoke.mock.calls).toEqual([
    ["draft_attachment_image", { uri: "file:///chosen.png", read: false }],
    ["draft_attachment_check", { uri: "file:///chosen.png", embed: false }],
  ]);
  expect(attachmentPromptBlocks(draft.text, prepared, true)[1]).toEqual({
    type: "resource_link",
    name: "chosen.png",
    uri: "file:///chosen.png",
    mimeType: "image/png",
  });
  expect(report).toHaveBeenCalledExactlyOnceWith(IMAGE_INPUT_STRINGS.linkOnly);
});

it("retains invalid bounded image data and its selected source while reporting a fixed failure", async () => {
  h.invoke.mockResolvedValue({ mimeType: "image/png", data: "AAAA" });
  const report = vi.fn();
  await addPickedAttachments(key, ["/chosen.png"], true, report);
  expect(composerDrafts.read(key)).toMatchObject({
    text: "keep my text",
    attachments: [
      {
        kind: "image",
        uri: "file:///chosen.png",
        data: "AAAA",
        loading: false,
      },
    ],
  });
  expect(report).toHaveBeenCalledExactlyOnceWith(
    IMAGE_BYTES_STRINGS.invalid,
    composerDrafts.read(key).attachments[0]!.id,
  );
});

it.each([
  "unrecognized image probe failure",
  "附件已无法读取，请重新选择或移除",
])(
  "does not infer bitmap type from an ambiguous probe failure or filename (%s)",
  async (failure) => {
    h.invoke.mockRejectedValue(failure);
    const report = vi.fn();
    await addPickedAttachments(key, ["/chosen.png"], true, report);
    const attachment = composerDrafts.read(key).attachments[0]!;
    expect(attachment).toMatchObject({
      kind: "file",
      deliveryMode: "location",
      imageClassificationFailed: true,
      uri: "file:///chosen.png",
      loading: false,
    });
    expect(report).toHaveBeenCalledExactlyOnceWith(
      IMAGE_INPUT_STRINGS.invalid,
      attachment.id,
    );
  },
);

it.each([
  [FILE_DELIVERY_STRINGS.checkWaitExpired, true],
  [FILE_DELIVERY_STRINGS.checkBusy, false],
] as const)(
  "does not send a file location if its image check failed (%s, read: %s)",
  async (failure, read) => {
    h.invoke.mockRejectedValueOnce(failure).mockResolvedValue(null);
    await addPickedAttachments(
      key,
      ["/chosen/possibly-image.txt"],
      read,
      vi.fn(),
    );
    const draft = composerDrafts.read(key);
    expect(draft.text).toBe("keep my text");
    expect(draft.attachments[0]).toMatchObject({
      kind: "file",
      uri: "file:///chosen/possibly-image.txt",
      loading: false,
      imageClassificationFailed: true,
    });
    const message = IMAGE_INPUT_STRINGS.classificationFailed;
    await expect(
      prepareDraftAttachments(draft.attachments, true),
    ).rejects.toThrow(message);
    expect(() =>
      attachmentPromptBlocks(draft.text, draft.attachments, true),
    ).toThrow(message);
    expect(h.invoke).toHaveBeenCalledExactlyOnceWith("draft_attachment_image", {
      uri: "file:///chosen/possibly-image.txt",
      read,
    });
  },
);

it("discards a late read after its draft is cleared without adding it to later input or another conversation", async () => {
  let finish!: (value: unknown) => void;
  h.invoke.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  const report = vi.fn();
  const pending = addPickedAttachments(key, ["/chosen.png"], true, report);
  composerDrafts.clear(key);
  composerDrafts.update(key, () => ({ text: "later input", attachments: [] }));
  composerDrafts.update("session:other", () => ({
    text: "another conversation",
    attachments: [],
  }));
  const later = composerDrafts.read(key),
    other = composerDrafts.read("session:other");
  finish({ mimeType: "image/png", data: PNG_IMAGE_TEST_DATA });
  await pending;
  expect(composerDrafts.read(key)).toBe(later);
  expect(composerDrafts.read("session:other")).toBe(other);
  expect(report).not.toHaveBeenCalled();
});

it("keeps refused clipboard contents as unsent data and never starts the browser decoder for SVG", async () => {
  const image = vi.fn();
  vi.stubGlobal("Image", image);
  const bytes = new TextEncoder().encode(
    "<svg xmlns='http://www.w3.org/2000/svg'/>",
  );
  const file = {
    name: "clipboard.svg",
    type: "image/svg+xml",
    size: bytes.length,
    arrayBuffer: async () => bytes.buffer,
  } as unknown as File;
  const report = vi.fn();
  await addClipboardImages(key, [file], report);
  expect(composerDrafts.read(key)).toMatchObject({
    text: "keep my text",
    attachments: [
      {
        kind: "image",
        name: "clipboard.svg",
        data: btoa(String.fromCharCode(...bytes)),
        loading: false,
      },
    ],
  });
  expect(image).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledExactlyOnceWith(
    IMAGE_BYTES_STRINGS.invalid,
    composerDrafts.read(key).attachments[0]!.id,
  );
  expect(h.invoke).not.toHaveBeenCalled();
});

it("deduplicates repeated chosen paths against both the current draft and this drop", async () => {
  h.invoke.mockResolvedValue(null);
  await addPickedAttachments(key, ["/same.txt"], false, vi.fn());
  await addPickedAttachments(
    key,
    ["/same.txt", "/next.txt", "/next.txt"],
    false,
    vi.fn(),
  );
  expect(composerDrafts.read(key).attachments.map((item) => item.uri)).toEqual([
    "file:///same.txt",
    "file:///next.txt",
  ]);
  expect(h.invoke).toHaveBeenCalledTimes(2);
  expect(composerDrafts.read(key).text).toBe("keep my text");
});

it("folds only a chosen drive letter and keeps the exact URI of the first choice", async () => {
  h.invoke.mockResolvedValue(null);
  await addPickedAttachments(key, ["c:/Facts/Note.md"], false, vi.fn());
  await addPickedAttachments(
    key,
    [
      "C:/Facts/Note.md",
      "C:/facts/Note.md",
      "c:/facts/Note.md",
      "C:/Facts/note.md",
      "D:/Facts/Note.md",
      "/C:/Facts/Note.md",
      "/c:/Facts/Note.md",
    ],
    false,
    vi.fn(),
  );
  expect(composerDrafts.read(key).attachments.map((a) => a.uri)).toEqual([
    "file:///c:/Facts/Note.md",
    "file:///C:/facts/Note.md",
    "file:///C:/Facts/note.md",
    "file:///D:/Facts/Note.md",
    "file:///C%3A/Facts/Note.md",
    "file:///c%3A/Facts/Note.md",
  ]);
  expect(h.invoke).toHaveBeenCalledTimes(6);
});

it("keeps the original legacy URI when picking it again but adds other names, spellings and locations", async () => {
  const { filePathUri } = await import("./file_paths");
  const path = "C:/青年组/计分表.xlsx";
  const original = {
    id: "saved",
    name: "计分表.xlsx",
    kind: "file" as const,
    recovered: true,
    uri: "file:///c:/青年组/计分表.xlsx",
  };
  composerDrafts.update(key, (draft) => ({
    ...draft,
    attachments: [original],
  }));
  h.invoke.mockResolvedValue(null);
  const extras = [
    "C:/公开组/计分表.xlsx",
    "D:/青年组/计分表.xlsx",
    "C:/青年组/计分表.XLSX",
    "C:/青年组/%E8%AE%A1分表.xlsx",
  ];
  await addPickedAttachments(key, [path, ...extras], false, vi.fn());
  const files = composerDrafts.read(key).attachments;
  expect(files[0]).toEqual(original);
  expect(files.map((a) => a.uri)).toEqual([
    original.uri,
    ...extras.map(filePathUri),
  ]);
  expect(h.invoke).toHaveBeenCalledTimes(extras.length);
});

it.each([
  ["A%20B.txt", "A B.txt"],
  ["%E4%B8%AD.txt", "中.txt"],
  ["A.txt ", "A.txt "],
])(
  "keeps a new pick when the raw legacy spelling %s is ambiguous",
  async (oldName, nextName) => {
    const { filePathUri } = await import("./file_paths");
    const original = {
      id: "old",
      kind: "file" as const,
      name: oldName,
      uri: "file:///资料/" + oldName,
      recovered: true,
    };
    composerDrafts.update(key, (draft) => ({
      ...draft,
      attachments: [original],
    }));
    h.invoke.mockResolvedValue(null);
    const next = "/资料/" + nextName;
    await addPickedAttachments(key, [next], false, vi.fn());
    expect(
      composerDrafts.read(key).attachments.map((file) => file.uri),
    ).toEqual([original.uri, filePathUri(next)]);
    expect(h.invoke).toHaveBeenCalledOnce();
  },
);

it.each(["A%20B.txt", "%E4%B8%AD.txt"])(
  "does not skip a new choice matching a legacy URI with an ambiguous name %s",
  async (name) => {
    const file = {
      id: "legacy",
      kind: "file" as const,
      name,
      uri: "file:///owned/" + name,
      recovered: true,
    };
    composerDrafts.update(key, (draft) => ({ ...draft, attachments: [file] }));
    const picked = decodeURIComponent(name);
    h.invoke.mockResolvedValue(null);
    await addPickedAttachments(key, ["/owned/" + picked], false, vi.fn());
    await addPickedAttachments(key, ["/owned/" + picked], false, vi.fn());
    expect(composerDrafts.read(key).attachments.map((f) => f.name)).toEqual([
      name,
      picked,
    ]);
    expect(h.invoke).toHaveBeenCalledOnce();
  },
);

it("keeps a new choice and the legacy file when only the directory is ambiguous", async () => {
  const old = {
    id: "old",
    kind: "file" as const,
    name: "card.txt",
    uri: "file:///owned/A%20B/card.txt",
    recovered: true,
  };
  composerDrafts.update(key, (draft) => ({ ...draft, attachments: [old] }));
  h.invoke.mockResolvedValue(null);
  await addPickedAttachments(key, ["/owned/A B/card.txt"], false, vi.fn());
  await addPickedAttachments(key, ["/owned/A B/card.txt"], false, vi.fn());
  const files = composerDrafts.read(key).attachments;
  expect(files).toHaveLength(2);
  expect(files[0]).toEqual(old);
  expect(files[1].deliveryMode).toBe("location");
  expect(h.invoke).toHaveBeenCalledOnce();
});
