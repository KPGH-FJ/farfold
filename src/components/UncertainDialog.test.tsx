import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { PromptBlock } from "../runtime/session_types";
import type { DraftAttachment } from "../runtime/drafts";
import { STRINGS } from "../runtime/strings";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
afterEach(() => {
  invoke.mockReset();
  vi.resetModules();
});

const key = "a:/p:a",
  input = "session:" + key;
const link = {
  type: "resource_link",
  name: "note.txt",
  uri: "file:///p/note.txt",
} as const;
const original = { type: "text", text: "Original" } as const;
const file: DraftAttachment = {
  id: "old",
  kind: "file",
  name: link.name,
  uri: link.uri,
  deliveryMode: "location",
};

async function open(
  text: string,
  attachments: DraftAttachment[],
  queued: PromptBlock = link,
) {
  const { DRAFT_STORAGE_KEY } = await import("../runtime/draft_storage");
  let disk: unknown = {
    version: 1,
    choice: { agentId: null, cwd: null, service: null, config: {} },
    feedback: {},
    composers: {
      [input]: { text, attachments },
      "session:a:/p:b": { text: "Other", attachments: [] },
    },
    queues: {
      [key]: {
        blocks: [[original, queued], [{ type: "text", text: "Next" }]],
        uncertainIndex: 0,
        outcomeUnknown: true,
      },
    },
  };
  invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "settings_get" && args.key === DRAFT_STORAGE_KEY)
      return structuredClone(disk);
    if (cmd === "settings_set" && args.key === DRAFT_STORAGE_KEY)
      disk = structuredClone(args.value);
    return cmd === "session_index_list" ? [] : null;
  });
  const { composerDrafts, draftPersistence, parseDraftSnapshot } =
    await import("../runtime/drafts");
  const { threads } = await import("../runtime/sessions");
  const { UncertainDialog } = await import("./UncertainDialog");
  await draftPersistence.load();
  const a = threads.markOpenFailed(key, "a", "/p", "a", "fixture");
  const blocks = a.uncertainPrompt!;
  const draft = composerDrafts.read(input);
  const dialog = renderToStaticMarkup(
    <UncertainDialog
      blocks={blocks}
      threadKey={key}
      current
      uncertainError={null}
      abandonUncertain={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  return {
    a,
    blocks,
    draft,
    dialog,
    composerDrafts,
    keep(skip: PromptBlock[]) {
      threads.abandonUncertainPrompt(
        key,
        blocks,
        skip.length ? { draft, skip } : true,
      );
    },
    async saved() {
      await draftPersistence.flush();
      const saved = new Map(parseDraftSnapshot(disk)!.composers);
      expect(saved.get("session:a:/p:b")?.text).toBe("Other");
      expect(invoke.mock.calls.some(([cmd]) => cmd === "session_prompt")).toBe(
        false,
      );
      return saved.get(input)!;
    },
  };
}

it.each([
  ["removed", "Original", [], [0], "Original", 1],
  ["typed", "Later", [file], [1], "Later\n\nOriginal", 1],
  ["separate text", "Original", [], [], "Original\n\nOriginal", 1],
  ["reselected", "Original", [file], [0], "Original", 2],
  ["both", " Original ", [file], [0, 1], " Original ", 1],
  [
    "added",
    "Original",
    [
      file,
      { ...file, id: "other", name: "other.txt", uri: "file:///p/other.txt" },
    ],
    [0, 1],
    "Original",
    2,
  ],
  ["default", "Original", [file], [], "Original\n\nOriginal", 2],
] as const)(
  "keeps only explicitly chosen copies after reopening (%s)",
  async (_, body, files, pick, expected, count) => {
    const result = await open(body, [...files]);
    const { dialog, blocks, a } = result;
    expect(dialog.includes(STRINGS.repair.uncertainSameText)).toBe(
      body.trim() === "Original",
    );
    expect(dialog.includes(STRINGS.repair.uncertainSameFile)).toBe(
      files.length > 0,
    );
    expect(dialog).not.toContain("checked=");
    result.keep(pick.map((i) => blocks[i]));
    const now = await result.saved();
    expect(now.text).toBe(expected);
    expect(now.attachments).toHaveLength(count);
    expect(now.attachments.every((item) => item.recovered)).toBe(true);
    if (files.length) expect(now.attachments[0].id).toBe("old");
    expect(a.queuePaused).toBeTruthy();
    expect(a.queued).toEqual([[{ type: "text", text: "Next" }]]);
  },
);

it("refuses an obsolete choice after an edit or a replacement with the same text", async () => {
  const r = await open("Original", [file]);
  expect(() => r.keep([{ ...r.blocks[0] }])).toThrow(
    STRINGS.repair.uncertainChanged,
  );
  r.composerDrafts.update(input, (d) => ({ ...d, text: "Later" }));
  r.composerDrafts.update(input, (d) => ({ ...d, text: "Original" }));
  expect(() => r.keep([r.blocks[1]])).toThrow(STRINGS.repair.uncertainChanged);
  expect(r.a.uncertainPrompt).toBe(r.blocks);
  expect(r.a.queued).toHaveLength(2);
  expect((await r.saved()).text).toBe("Original");
});
it("never collapses files by display name, content or an untrusted location", async () => {
  const { optionalCopies } = await import("../runtime/uncertain_prompt");
  const local = { ...file, recovered: true };
  const matches = (files: DraftAttachment[], ...blocks: PromptBlock[]) =>
    optionalCopies({ text: "", attachments: files }, blocks).size;
  expect(matches([local], link)).toBe(1);
  for (const uri of [
    "file:///other/note.txt",
    "file://server/share/note.txt",
    "file:///p/note.txt?other",
    "https://example.test/note.txt",
  ]) {
    expect(matches([{ ...local, uri }], link)).toBe(0);
    if (!uri.startsWith("file:///other"))
      expect(matches([{ ...local, uri }], { ...link, uri })).toBe(0);
  }
  for (const change of [
    { recovered: false },
    { deliveryMode: "text" as const },
    { imageClassificationFailed: true as const },
    { content: "body" },
    { loading: true },
  ])
    expect(matches([{ ...local, ...change }], link)).toBe(0);
  expect(matches([local, local], link)).toBe(0);
  expect(matches([local], link, { ...link })).toBe(0);
  expect(
    matches([local], link, {
      type: "resource",
      resource: { uri: link.uri, text: "body", mimeType: "text/plain" },
    }),
  ).toBe(0);
});

it("preserves unrecognized fields by refusing to combine future inputs", async () => {
  const result = await open("Original", [file]);
  const { optionalCopies } = await import("../runtime/uncertain_prompt");
  for (const block of result.blocks) {
    const future = { ...block, metadata: { revision: 2 } };
    expect.soft(optionalCopies(result.draft, [future]).size).toBe(0);
  }
});

it("never consumes a retry copy while closing or maintaining the draft store", async () => {
  const result = await open("Original", [file]);
  const { draftPersistence } = await import("../runtime/draft_storage");
  const { threads } = await import("../runtime/sessions");
  draftPersistence.lockInteraction(true);
  try {
    expect(() => result.keep([result.blocks[1]])).toThrow(
      STRINGS.repair.uncertainChanged,
    );
    for (const keep of [true, false])
      expect(() =>
        threads.abandonUncertainPrompt(key, result.blocks, keep),
      ).toThrow(STRINGS.repair.uncertainChanged);
    expect(result.a.uncertainPrompt).toBe(result.blocks);
    expect(result.composerDrafts.read(input)).toBe(result.draft);
  } finally {
    draftPersistence.lockInteraction(false);
  }
  result.keep([result.blocks[0], result.blocks[1]]);
  expect((await result.saved()).attachments).toHaveLength(1);
});

it.each([
  ["query", "https://example.test/note.txt?view=hidden-marker/"],
  ["fragment", "https://example.test/note.txt#hidden-marker//"],
  ["link", "https://example.test/note.txt?view=hidden-marker"],
  ["direction", "file:///p/hidden-marker%E2%80%AEtxt.exe"],
  ["local", "file:///p/note.txt"],
] as const)(
  "uses safe file labels through recovery for %s",
  async (kind, uri) => {
    const block: PromptBlock =
      kind === "link" || kind === "direction"
        ? {
            ...link,
            name: kind === "link" ? uri : "hidden-marker\u202Etxt.exe",
            uri,
          }
        : {
            type: "resource",
            resource: { uri, mimeType: "text/plain", text: "body" },
          };
    const r = await open("Later", [], block);
    const { QueuedMessagePreview } = await import("./QueuedMessagePreview");
    const { ComposerAttachments } = await import("./ComposerAttachments");
    const unsafe = /hidden-marker|\u202E|example\.test/;
    expect.soft(r.dialog).not.toMatch(unsafe);
    const queue = renderToStaticMarkup(
      <QueuedMessagePreview blocks={r.blocks} />,
    );
    expect.soft(queue).not.toMatch(unsafe);
    if (kind === "local") expect(r.dialog).toContain("note.txt");
    r.keep([]);
    const saved = await r.saved();
    expect(saved.attachments[0].uri).toBe(uri);
    const chips = renderToStaticMarkup(
      <ComposerAttachments items={saved.attachments} onRemove={vi.fn()} />,
    );
    expect.soft(chips).not.toMatch(unsafe);
    if (kind === "local") expect(chips).toContain("note.txt");
    expect(r.a.queued).toEqual([[{ type: "text", text: "Next" }]]);
    expect(r.a.queuePaused).toBeTruthy();
  },
);

it.each([
  ["file:///c:/owned/note.txt", true, false],
  ["file:///c:/owned/note.txt", true, true],
  ["file:///C:/Owned/note.txt", false, false],
  ["file:///D:/owned/note.txt", false, false],
  ["file:///C:/other/note.txt", false, false],
] as const)(
  "compares only the drive letter case while keeping %s (same %s, combine %s)",
  async (uri, same, combine) => {
    const queued = { ...link, uri: "file:///C:/owned/note.txt" };
    const r = await open("Later", [{ ...file, uri }], queued);
    expect.soft(r.dialog.includes(STRINGS.repair.uncertainSameFile)).toBe(same);
    r.keep(combine ? [r.blocks[1]] : []);
    const saved = await r.saved();
    expect(saved.attachments.map((x) => x.uri)).toEqual(
      combine ? [uri] : [uri, queued.uri],
    );
    expect(r.a.items.at(-1)).toMatchObject({
      message: combine
        ? STRINGS.repair.uncertainSelected
        : same
          ? STRINGS.repair.uncertainOverlap
          : STRINGS.repair.uncertainKept,
    });
    expect(r.a.queued).toEqual([[{ type: "text", text: "Next" }]]);
    expect(r.a.queuePaused).toBeTruthy();
  },
);

it("shows which of two same-name invitations is the unknown request before an explicit decision", async () => {
  const { filePathUri } = await import("../runtime/file_paths");
  const name = "邀请函.txt";
  const east = "/东区/" + name;
  const west = "/西区/" + name;
  const r = await open(
    "会议改期通知，周五 16:00 见。",
    [{ ...file, name, uri: filePathUri(west) }],
    { ...link, name, uri: filePathUri(east) },
  );
  expect(r.dialog).toContain(east);
  expect(r.dialog).toContain(west);
  expect(r.dialog).not.toContain(STRINGS.repair.uncertainSameFile);
  r.keep([]);
  const saved = await r.saved();
  expect(saved.attachments.map((a) => a.uri)).toEqual([
    filePathUri(west),
    filePathUri(east),
  ]);
});

it.each([true, false])(
  "retains separately owned equal text and links unless explicitly combined (combine=%s)",
  async (combine) => {
    const { filePathUri } = await import("../runtime/file_paths");
    const name = "邀请函.txt";
    const path = "/东区/" + name;
    const uri = filePathUri(path);
    const r = await open(
      original.text,
      [{ ...file, id: "independent", name, uri }],
      { ...link, name, uri },
    );
    expect(r.dialog).toContain(STRINGS.repair.uncertainSameText);
    expect(r.dialog).toContain(STRINGS.repair.uncertainSameFile);
    expect(r.dialog).not.toContain("checked=");
    r.keep(combine ? [...r.blocks] : []);
    const saved = await r.saved();
    expect(saved.text).toBe(
      combine ? original.text : [original.text, original.text].join("\n\n"),
    );
    expect(saved.attachments.map((a) => a.uri)).toEqual(
      combine ? [uri] : [uri, uri],
    );
    expect(saved.attachments[0].id).toBe("independent");
    expect(new Set(saved.attachments.map((a) => a.id)).size).toBe(
      combine ? 1 : 2,
    );
    expect(saved.attachments.every((a) => a.recovered)).toBe(true);
    expect(r.a.queued).toEqual([[{ type: "text", text: "Next" }]]);
    expect(r.a.queuePaused).toBeTruthy();
  },
);

it.each([
  "https://example.test/hidden-marker/note.txt",
  "file:///p/note.txt?token=hidden-marker",
  "file:///p/note.txt#hidden-marker",
  "file:///hidden-marker%E2%80%AE/note.txt",
  "file:///hidden-marker/not-the-same.txt",
  "file:///hidden-marker/../p/note.txt",
  "file://hidden-marker/p/note.txt",
])(
  "never reveals an untrusted saved location in the dialog or queue (%s)",
  async (uri) => {
    const r = await open("Later", [{ ...file, uri }], { ...link, uri });
    const { QueuedMessagePreview } = await import("./QueuedMessagePreview");
    const html = renderToStaticMarkup(
      <QueuedMessagePreview blocks={r.blocks} />,
    );
    for (const rendered of [r.dialog, html])
      expect(rendered).not.toMatch(/hidden-marker|\u202E/);
    expect(r.dialog).not.toContain(STRINGS.repair.uncertainSameFile);
    expect(r.a.uncertainPrompt).toBe(r.blocks);
    expect((await r.saved()).attachments[0].uri).toBe(uri);
  },
);
