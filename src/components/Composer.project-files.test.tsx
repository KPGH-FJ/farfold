// Image/project fixtures isolate audio classification; audio input tests cover the real IPC boundary.
vi.mock("../runtime/audio_input", async (original) => ({
  ...(await original<typeof import("../runtime/audio_input")>()),
  selectedAudioCandidate: vi.fn().mockResolvedValue(null),
}));
// These existing hook fixtures have no native browser; the barrier has dedicated lifecycle tests.
vi.mock("../runtime/browser_surface", async (original) => ({
  ...(await original<typeof import("../runtime/browser_surface")>()),
  useBrowserSurfaceBarrier: (requested: boolean) => requested,
}));
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";

const hooks = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as { value?: unknown; deps?: unknown[]; cleanup?: () => void }[],
  effects: [] as (() => void)[],
  openDialog: vi.fn(),
  exitListeners: new Map<string, (event: { payload: number }) => void>(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: hooks.openDialog }));
vi.mock("@tauri-apps/api/event", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/event")>()),
  listen: async (
    name: string,
    callback: (event: { payload: number }) => void,
  ) => {
    hooks.exitListeners.set(name, callback);
    return () => hooks.exitListeners.delete(name);
  },
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const slot = (hooks.slots[hooks.cursor++] ??= {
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
    (hooks.slots[hooks.cursor++] ??= { value: { current } }).value,
  useLayoutEffect: () => {},
  useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
    const slot = (hooks.slots[hooks.cursor++] ??= {});
    if (
      !slot.deps ||
      deps.some((value, index) => !Object.is(value, slot.deps?.[index]))
    ) {
      hooks.effects.push(() => {
        slot.cleanup?.();
        slot.cleanup = effect() || undefined;
      });
      slot.deps = deps;
    }
  },
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class {},
}));
vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: () => ({ ready: true, enabled: () => true }),
}));
// Template loading has its own store/shortcut tests. Keep this fixture's IPC
// boundary specific to file discovery and attachment reads.
vi.mock("../runtime/prompt_templates", () => {
  const empty = {
    items: [],
    ready: true,
    saving: false,
    uncertain: false,
    error: null,
    notice: null,
  };
  const snapshot = () => empty;
  return { usePromptTemplates: snapshot, promptTemplates: { snapshot } };
});

import { invoke } from "@tauri-apps/api/core";
import { Composer } from "./Composer";
import {
  finishPendingConversation,
  rememberPendingConversation,
} from "../runtime/pending_conversation";
import { beginComposerPendingSend } from "./composer_pending_send";
import { ProjectFileScanNotice } from "./ProjectFileScanNotice";
import { projectFilesFixture } from "../runtime/project_files.test-support";
import { PROJECT_FILES } from "../runtime/project_files";
import { DocumentComposerAttachments } from "./DocumentComposerAttachments";
import { draftImagePreview } from "../runtime/draft_images";
import { IMAGE_BYTES_STRINGS } from "../runtime/image_bytes";
import { composerDrafts, draftPersistence } from "../runtime/drafts";
import { filePathUri } from "../runtime/file_paths";
import { threads } from "../runtime/sessions";
import { freshThreadState } from "../runtime/session_projection";
import { STRINGS } from "../runtime/strings";
import {
  PNG_IMAGE_TEST_DATA,
  TestImageDecoder,
} from "../runtime/image_fixtures.test-support";

type Element = ReactElement<Record<string, unknown>>;
let props: ComponentProps<typeof Composer>;
function nodes(tree: ReactNode): Element[] {
  return Children.toArray(tree).flatMap((child) =>
    isValidElement<Record<string, unknown>>(child)
      ? [child, ...nodes(child.props.children as ReactNode)]
      : [],
  );
}
function render(component = Composer) {
  for (let pass = 0; pass < 8; pass++) {
    hooks.cursor = 0;
    const tree = nodes(component(props));
    for (const node of tree) {
      const ref = node.props.ref as { current: unknown } | undefined;
      if (ref) ref.current = { focus: vi.fn(), style: {}, scrollHeight: 48 };
    }
    if (!hooks.effects.length) return tree;
    for (const effect of hooks.effects.splice(0)) effect();
  }
  throw new Error("Unexpected render loop");
}
function typeMention(value = "Keep @") {
  const area = render().find((node) => node.type === "textarea")!;
  (area.props.onChange as (event: unknown) => void)({
    target: { value },
  });
  render();
}
async function settle() {
  for (let pass = 0; pass < 4; pass++) await Promise.resolve();
  return render();
}
function options() {
  return render().filter((node) => node.props.role === "option");
}
function scanNotice() {
  return render().find((node) => node.type === ProjectFileScanNotice)!
    .props as ComponentProps<typeof ProjectFileScanNotice>;
}
function scanText() {
  return JSON.stringify(ProjectFileScanNotice(scanNotice()));
}
function pick(option: Element) {
  (option.props.onMouseDown as (event: unknown) => void)({
    preventDefault() {},
  });
  render();
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function openFilePicker(component = Composer) {
  const plus = render(component).find(
    (node) => node.props["aria-label"] === STRINGS.composer.addTitle,
  )!;
  (plus.props.onClick as () => void)();
  const choose = render(component).find(
    (node) =>
      node.type === "button" &&
      nodes(node.props.children as ReactNode).some(
        (child) =>
          child.type === "strong" &&
          child.props.children === STRINGS.composer.addFile,
      ),
  )!;
  (choose.props.onClick as () => void)();
}
function noAgentRequests() {
  expect(threads.open).not.toHaveBeenCalled();
  expect(threads.send).not.toHaveBeenCalled();
  expect(props.onSend).not.toHaveBeenCalled();
  expect(props.onGoSettings).not.toHaveBeenCalled();
  expect(
    vi
      .mocked(invoke)
      .mock.calls.every(
        ([command]) =>
          command === "project_files" ||
          command === "project_files_cancel" ||
          command === "project_file_read",
      ),
  ).toBe(true);
}

beforeEach(() => {
  hooks.cursor = 0;
  hooks.slots = [];
  hooks.effects = [];
  hooks.exitListeners.clear();
  hooks.openDialog.mockReset().mockResolvedValue(null);
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation((_command, args) =>
      Promise.resolve(
        projectFilesFixture((args as { requestId: string }).requestId),
      ),
    );
  vi.spyOn(threads, "open");
  vi.spyOn(threads, "send");
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => callback());
  props = {
    thread: null,
    workContext: { agentId: "selected", cwd: "/selected" },
    draftKey: "project-new-a",
    imageEnabled: false,
    disabled: true,
    editableWhenDisabled: true,
    onGoSettings: vi.fn(),
    onSend: vi.fn(),
  };
  composerDrafts.update("project-new-a", () => ({
    text: "Keep",
    attachments: [
      { id: "kept", kind: "file", name: "keep.txt", uri: "file:///keep.txt" },
    ],
  }));
  composerDrafts.update("project-new-b", () => ({
    text: "Other",
    attachments: [],
  }));
});

it("uses the existing add-file menu to import an image without changing text or contacting an Agent", async () => {
  props.imageEnabled = true;
  vi.stubGlobal("Image", TestImageDecoder);
  hooks.openDialog.mockResolvedValue(["/chosen/图片 space%.txt"]);
  vi.mocked(invoke).mockResolvedValue({
    mimeType: "image/png",
    data: PNG_IMAGE_TEST_DATA,
  });
  openFilePicker();
  await vi.waitFor(() =>
    expect(
      composerDrafts.read("project-new-a").attachments.at(-1),
    ).toMatchObject({
      kind: "image",
      uri: "file:///chosen/%E5%9B%BE%E7%89%87%20space%25.txt",
      data: PNG_IMAGE_TEST_DATA,
      loading: false,
    }),
  );
  expect(hooks.openDialog).toHaveBeenCalledExactlyOnceWith({ multiple: true });
  expect(invoke).toHaveBeenCalledExactlyOnceWith("draft_attachment_image", {
    uri: "file:///chosen/%E5%9B%BE%E7%89%87%20space%25.txt",
    read: true,
  });
  expect(composerDrafts.read("project-new-a").text).toBe("Keep");
  expect(composerDrafts.read("project-new-a").attachments[0]!.id).toBe("kept");
  expect(threads.open).not.toHaveBeenCalled();
  expect(threads.send).not.toHaveBeenCalled();
  expect(props.onSend).not.toHaveBeenCalled();
  const attachmentProps = render().find(
    (node) => node.type === DocumentComposerAttachments,
  )!.props;
  expect(
    (
      attachmentProps.items as import("../runtime/drafts").DraftAttachment[]
    ).map(draftImagePreview),
  ).toContain(`data:image/png;base64,${PNG_IMAGE_TEST_DATA}`);
});

it("delivers a pending native image read only to its original draft after switching drafts", async () => {
  const imageRead = deferred<{ mimeType: string; data: string }>();
  const original = composerDrafts.read("project-new-a");
  const other = composerDrafts.read("project-new-b");
  const uri = "file:///chosen/pending.png";
  props.imageEnabled = true;
  vi.stubGlobal("Image", TestImageDecoder);
  hooks.openDialog.mockResolvedValue(["/chosen/pending.png"]);
  vi.mocked(invoke).mockImplementation((command) =>
    command === "draft_attachment_image"
      ? imageRead.promise
      : Promise.resolve(null),
  );

  openFilePicker();
  try {
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledExactlyOnceWith("draft_attachment_image", {
        uri,
        read: true,
      }),
    );
    const pending = composerDrafts.read("project-new-a").attachments.at(-1);
    expect(pending).toMatchObject({ uri, loading: true });
    expect(pending?.data).toBeUndefined();

    props.draftKey = "project-new-b";
    props.workContext = { agentId: "other", cwd: "/other" };
    const area = render().find((node) => node.type === "textarea")!;
    expect(area.props.value).toBe(other.text);
    expect(composerDrafts.read("project-new-b")).toBe(other);
  } finally {
    imageRead.resolve({ mimeType: "image/png", data: PNG_IMAGE_TEST_DATA });
  }

  await vi.waitFor(() =>
    expect(composerDrafts.read("project-new-a").attachments).toEqual([
      ...original.attachments,
      expect.objectContaining({
        kind: "image",
        uri,
        data: PNG_IMAGE_TEST_DATA,
        loading: false,
      }),
    ]),
  );
  expect(composerDrafts.read("project-new-a").text).toBe(original.text);
  expect(composerDrafts.read("project-new-b")).toBe(other);
  expect(invoke).toHaveBeenCalledExactlyOnceWith("draft_attachment_image", {
    uri,
    read: true,
  });
  expect(threads.open).not.toHaveBeenCalled();
  expect(threads.send).not.toHaveBeenCalled();
  expect(props.onSend).not.toHaveBeenCalled();
});

function tooWidePng() {
  const bytes = Uint8Array.from(atob(PNG_IMAGE_TEST_DATA), (char) =>
    char.charCodeAt(0),
  );
  const view = new DataView(bytes.buffer);
  view.setUint32(16, 9000);
  view.setUint32(29, crc32(bytes.subarray(12, 29)));
  return btoa(String.fromCharCode(...bytes));
}
it.each([
  "AAAA",
  tooWidePng(),
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAACAAAAAQAAAAAAAAAAAGQD6AAAECjlZAAAAAxJREFUeJxj/M8AAgAGCAEBWs8GSAAAABpmY1RMAAAAAQAAAAIAAAABAAAAAAAAAAAAZAPoAACLWw+wAAAAE2ZkQVQAAAACeJxjZGj4z8DAAAAGigGBHdUz0wAAAABJRU5ErkJggg==",
])(
  "retains a refused image without sending it into the thumbnail decoder %#",
  async (data) => {
    props.imageEnabled = true;
    const decoder = vi.fn();
    vi.stubGlobal("Image", decoder);
    hooks.openDialog.mockResolvedValue(["/chosen.png"]);
    vi.mocked(invoke).mockResolvedValue({ mimeType: "image/png", data });
    openFilePicker();
    await vi.waitFor(() =>
      expect(
        composerDrafts.read("project-new-a").attachments.at(-1),
      ).toMatchObject({
        kind: "image",
        data,
        loading: false,
      }),
    );
    expect(render().some((node) => node.type === "img")).toBe(false);
    expect(decoder).not.toHaveBeenCalled();
    expect(props.onSend).not.toHaveBeenCalled();
  },
);

it("clears only the removed image's warning and keeps a valid replacement", async () => {
  props.imageEnabled = true;
  const originalText = composerDrafts.read("project-new-a").text;
  vi.stubGlobal("Image", TestImageDecoder);
  hooks.openDialog.mockResolvedValue(["/chosen.png", "/too-wide.png"]);
  let replacement = false;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    expect(command).toBe("draft_attachment_image");
    return {
      mimeType: "image/png",
      data: (args as { uri: string }).uri.endsWith("/too-wide.png")
        ? tooWidePng()
        : replacement
          ? PNG_IMAGE_TEST_DATA
          : "AAAA",
    };
  });
  const attachments = () => composerDrafts.read("project-new-a").attachments;
  const notes = () => render().map((node) => node.props.message);
  const remove = (name: string) => {
    const item = attachments().find((attachment) => attachment.name === name)!;
    const component = render().find(
      (node) => node.type === DocumentComposerAttachments,
    )!;
    (component.props.onRemove as (id: string) => void)(item.id);
  };

  openFilePicker();
  await vi.waitFor(() =>
    expect(notes()).toContain(IMAGE_BYTES_STRINGS.tooManyPixels),
  );
  remove("too-wide.png");
  expect(notes()).toContain(IMAGE_BYTES_STRINGS.invalid);
  expect(notes()).not.toContain(IMAGE_BYTES_STRINGS.tooManyPixels);
  remove("chosen.png");
  expect(notes()).not.toContain(IMAGE_BYTES_STRINGS.invalid);

  replacement = true;
  hooks.openDialog.mockResolvedValue(["/chosen.png"]);
  openFilePicker();
  await vi.waitFor(() =>
    expect(draftImagePreview(attachments().at(-1)!)).toBe(
      `data:image/png;base64,${PNG_IMAGE_TEST_DATA}`,
    ),
  );
  expect(notes()).not.toContain(IMAGE_BYTES_STRINGS.invalid);
  expect(composerDrafts.read("project-new-a").text).toBe(originalText);
  expect(threads.send).not.toHaveBeenCalled();
  expect(props.onSend).not.toHaveBeenCalled();
});

it("keeps cancellation and a late chooser response from replacing later draft input", async () => {
  const original = composerDrafts.read("project-new-a");
  openFilePicker();
  await settle();
  expect(composerDrafts.read("project-new-a")).toBe(original);
  const choice = deferred<string[] | null>();
  hooks.openDialog.mockReturnValue(choice.promise);
  openFilePicker();
  composerDrafts.clear("project-new-a");
  composerDrafts.update("project-new-a", () => ({
    text: "Later",
    attachments: [],
  }));
  const later = composerDrafts.read("project-new-a");
  choice.resolve(["/chosen.png"]);
  await settle();
  expect(composerDrafts.read("project-new-a")).toBe(later);
  expect(invoke).not.toHaveBeenCalled();
  expect(threads.open).not.toHaveBeenCalled();
  expect(threads.send).not.toHaveBeenCalled();
  expect(props.onSend).not.toHaveBeenCalled();
});
afterEach(() => {
  hooks.slots.forEach((slot) => slot.cleanup?.());
  composerDrafts.clear("project-new-a");
  composerDrafts.clear("project-new-b");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("looks up and adds a file in an editable unconnected draft's selected folder without connecting or sending", async () => {
  const workContext = props.workContext;
  typeMention();
  await settle();
  expect(invoke).toHaveBeenCalledWith("project_files", {
    cwd: "/selected",
    requestId: expect.any(String),
  });
  expect(options()).toHaveLength(1);
  pick(options()[0]!);
  expect(composerDrafts.read("project-new-a").text).toBe("Keep ");
  expect(composerDrafts.read("project-new-a").attachments).toEqual([
    { id: "kept", kind: "file", name: "keep.txt", uri: "file:///keep.txt" },
    expect.objectContaining({
      name: "note.txt",
      uri: "file:///selected/note.txt",
    }),
  ]);
  expect(props.workContext).toBe(workContext);
  noAgentRequests();
});

it("dismisses file suggestions with Escape without deleting typed text or accepting a stale selection", async () => {
  typeMention("Keep @no");
  await settle();
  const before = composerDrafts.read("project-new-a");
  const stale = options()[0]!;
  expect(stale).toBeDefined();
  const area = render().find((node) => node.type === "textarea")!;
  const event = {
    key: "Escape",
    nativeEvent: { isComposing: false, keyCode: 27 },
    preventDefault: vi.fn(),
  };
  (area.props.onKeyDown as (event: unknown) => void)(event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(render().some((node) => node.props.role === "listbox")).toBe(false);
  pick(stale);
  expect(composerDrafts.read("project-new-a")).toBe(before);
  typeMention("Keep @not");
  await settle();
  expect(options()).toHaveLength(1);
  expect(composerDrafts.read("project-new-a").attachments).toBe(
    before.attachments,
  );
  noAgentRequests();
});

it("prefers the established conversation folder to a different selected work context", async () => {
  const thread = freshThreadState(
    "file-established",
    "kept-agent",
    "/original",
    "native",
  );
  thread.identity = "established";
  thread.configOptions = [
    {
      id: "kept-model",
      name: "Model",
      type: "select",
      category: "model",
      currentValue: "original-model",
      options: [{ value: "original-model", name: "Original" }],
    },
  ];
  thread.serviceContext = "original-source";
  props.thread = thread;
  const config = thread.configOptions;
  typeMention();
  await settle();
  pick(options()[0]!);
  expect(invoke).toHaveBeenCalledWith("project_files", {
    cwd: "/original",
    requestId: expect.any(String),
  });
  expect(composerDrafts.read("project-new-a").attachments.at(-1)?.uri).toBe(
    "file:///original/note.txt",
  );
  expect(thread.configOptions).toBe(config);
  expect(thread.serviceContext).toBe("original-source");
  noAgentRequests();
});

it("does not query or attach a project file when no folder is available", async () => {
  props.workContext = undefined;
  typeMention();
  await settle();
  expect(options()).toHaveLength(0);
  expect(invoke).not.toHaveBeenCalled();
  expect(composerDrafts.read("project-new-a").text).toBe("Keep @");
  expect(composerDrafts.read("project-new-a").attachments).toHaveLength(1);
  noAgentRequests();
});

it("hides an old folder's list immediately and rejects its captured selection while the replacement query is pending", async () => {
  const thread = freshThreadState("same-draft", "selected", "/first", "one");
  props.thread = thread;
  typeMention();
  await settle();
  const stale = options()[0]!;
  const next = deferred<{ files: string[] }>();
  vi.mocked(invoke).mockImplementation((_command, args) =>
    next.promise.then((value) =>
      projectFilesFixture(
        (args as { requestId: string }).requestId,
        value.files,
      ),
    ),
  );
  props.thread = { ...thread, cwd: "/second" };
  render();
  expect(options()).toHaveLength(0);
  pick(stale);
  expect(composerDrafts.read("project-new-a").attachments).toHaveLength(1);
  expect(composerDrafts.read("project-new-a").text).toBe("Keep @");
  next.resolve({ files: ["second.txt"] });
  await settle();
  pick(options()[0]!);
  expect(composerDrafts.read("project-new-a").attachments.at(-1)?.uri).toBe(
    "file:///second/second.txt",
  );
  noAgentRequests();
});

it("ignores a late old-folder response after the new folder's files are ready", async () => {
  const first = deferred<{ files: string[] }>();
  const second = deferred<{ files: string[] }>();
  vi.mocked(invoke).mockImplementation((command, args) => {
    if (command === "project_files_cancel")
      return Promise.resolve({ cancelRequested: true });
    const { cwd, requestId } = args as { cwd: string; requestId: string };
    return (cwd === "/second" ? second : first).promise.then((value) =>
      projectFilesFixture(requestId, value.files),
    );
  });
  typeMention();
  props.workContext = { agentId: "selected", cwd: "/second" };
  render();
  second.resolve({ files: ["second.txt"] });
  await settle();
  first.resolve({ files: ["first.txt"] });
  await settle();
  expect(options()).toHaveLength(1);
  pick(options()[0]!);
  expect(composerDrafts.read("project-new-a").attachments.at(-1)?.uri).toBe(
    "file:///second/second.txt",
  );
  noAgentRequests();
});

it.each(["other draft", "inactive", "unmounted"])(
  "rejects a captured file selection after moving to %s",
  async (change) => {
    props.thread = freshThreadState(
      "same-draft",
      "selected",
      "/selected",
      "one",
    );
    typeMention();
    await settle();
    const stale = options()[0]!;
    if (change === "other draft") {
      props.draftKey = "project-new-b";
      render();
    } else if (change === "inactive") {
      props.active = false;
      render();
    } else {
      hooks.slots.forEach((slot) => slot.cleanup?.());
    }
    (stale.props.onMouseDown as (event: unknown) => void)({
      preventDefault() {},
    });
    expect(composerDrafts.read("project-new-a").text).toBe("Keep @");
    expect(composerDrafts.read("project-new-a").attachments).toHaveLength(1);
    expect(composerDrafts.read("project-new-b").text).toBe("Other");
    expect(composerDrafts.read("project-new-b").attachments).toHaveLength(0);
    noAgentRequests();
  },
);

it("rejects an old selection when the draft becomes read-only or its file query changes", async () => {
  typeMention();
  await settle();
  const stale = options()[0]!;
  props.editableWhenDisabled = false;
  render();
  pick(stale);
  expect(composerDrafts.read("project-new-a").attachments).toHaveLength(1);
  props.editableWhenDisabled = true;
  typeMention("Keep @different");
  pick(stale);
  expect(composerDrafts.read("project-new-a").text).toBe("Keep @different");
  expect(composerDrafts.read("project-new-a").attachments).toHaveLength(1);
  noAgentRequests();
});

it("completes an explicitly picked file read only in its original draft after another draft is shown", async () => {
  const read = deferred<string>();
  vi.mocked(invoke).mockImplementation((command, args) =>
    command === "project_file_read"
      ? read.promise
      : Promise.resolve(
          projectFilesFixture((args as { requestId: string }).requestId),
        ),
  );
  props.embedContext = true;
  typeMention();
  await settle();
  pick(options()[0]!);
  await settle();
  expect(invoke).toHaveBeenCalledWith("project_file_read", {
    cwd: "/selected",
    path: "note.txt",
  });
  props.draftKey = "project-new-b";
  props.workContext = { agentId: "other", cwd: "/other" };
  render();
  read.resolve("Fixed selected file text");
  await settle();
  expect(composerDrafts.read("project-new-a").attachments.at(-1)).toEqual(
    expect.objectContaining({
      uri: "file:///selected/note.txt",
      content: "Fixed selected file text",
      loading: false,
    }),
  );
  expect(composerDrafts.read("project-new-b").attachments).toHaveLength(0);
  expect(composerDrafts.read("project-new-b").text).toBe("Other");
  noAgentRequests();
});

it("does not place a late file body into an attachment whose path has been replaced", async () => {
  const read = deferred<string>();
  vi.mocked(invoke).mockImplementation((command, args) =>
    command === "project_file_read"
      ? read.promise
      : Promise.resolve(
          projectFilesFixture((args as { requestId: string }).requestId),
        ),
  );
  props.embedContext = true;
  typeMention();
  await settle();
  pick(options()[0]!);
  const picked = composerDrafts.read("project-new-a").attachments.at(-1)!;
  composerDrafts.update("project-new-a", (draft) => ({
    ...draft,
    attachments: draft.attachments.map((item) =>
      item === picked
        ? { ...item, uri: "file:///replacement.txt", loading: false }
        : item,
    ),
  }));
  read.resolve("Only the originally selected file");
  await settle();
  expect(composerDrafts.read("project-new-a").attachments.at(-1)).toEqual({
    ...picked,
    uri: "file:///replacement.txt",
    loading: false,
  });
  noAgentRequests();
});

it.each([
  ["/selected", "file:///selected/report%23%25.md"],
  ["C:\\work folder", "file:///C:/work%20folder/report%23%25.md"],
])(
  "encodes a picked project attachment in %s and retains existing unsent work",
  async (cwd, uri) => {
    props.workContext = { agentId: "selected", cwd };
    vi.mocked(invoke).mockImplementation((_command, args) =>
      Promise.resolve(
        projectFilesFixture((args as { requestId: string }).requestId, [
          "report#%.md",
        ]),
      ),
    );
    typeMention();
    await settle();
    pick(options()[0]!);
    const saved = composerDrafts.read("project-new-a");
    expect(saved.attachments.at(-1)).toEqual(
      expect.objectContaining({ uri, name: "report#%.md" }),
    );
    expect(saved.attachments[0]!.uri).toBe("file:///keep.txt");
    expect(saved.text).toContain("Keep");
    noAgentRequests();
  },
);

it("asks for a working folder before an @ search and resumes when one arrives", async () => {
  const requireFolder = vi.fn();
  props.workContext = undefined;
  props.onRequireFolder = requireFolder;
  typeMention();
  await settle();
  expect(requireFolder).toHaveBeenCalledTimes(1);
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([command]) => command === "project_files"),
  ).toHaveLength(0);
  props.workContext = { agentId: "selected", cwd: "/picked" };
  await settle();
  expect(invoke).toHaveBeenCalledWith("project_files", {
    cwd: "/picked",
    requestId: expect.any(String),
  });
  expect(requireFolder).toHaveBeenCalledTimes(1);
  noAgentRequests();
});

it("runs a requested send once and clears the draft only after it is sent", async () => {
  const { draftPersistence } = await import("../runtime/draft_storage");
  const flush = vi.spyOn(draftPersistence, "flush").mockResolvedValue();
  try {
    props.disabled = false;
    composerDrafts.update("project-new-a", () => ({
      text: "Requested send",
      attachments: [],
    }));
    render();
    props.sendRequest = 1;
    render();
    expect(composerDrafts.read("project-new-a").text).toBe("Requested send");
    await vi.waitFor(() => expect(props.onSend).toHaveBeenCalledTimes(1));
    expect(composerDrafts.read("project-new-a").text).toBe("");
    render();
    await settle();
    expect(props.onSend).toHaveBeenCalledTimes(1);
  } finally {
    flush.mockRestore();
  }
});

it("drops a send request that arrives while sending is unavailable", async () => {
  composerDrafts.update("project-new-a", () => ({
    text: "Requested send",
    attachments: [],
  }));
  render();
  props.sendRequest = 1;
  render();
  await settle();
  expect(props.onSend).not.toHaveBeenCalled();
  props.disabled = false;
  render();
  await settle();
  expect(props.onSend).not.toHaveBeenCalled();
});

it("keeps input editable while scanning and distinguishes requested cancellation from the worker ending", async () => {
  const scan = deferred<ReturnType<typeof projectFilesFixture>>();
  let requestId = "";
  vi.mocked(invoke).mockImplementation((command, args) => {
    if (command === "project_files_cancel")
      return Promise.resolve({ cancelRequested: true });
    requestId = (args as { requestId: string }).requestId;
    return scan.promise;
  });
  typeMention();
  expect(scanNotice().state?.phase).toBe("loading");
  expect(scanText()).toContain(PROJECT_FILES.loading);
  expect(scanText()).not.toContain(PROJECT_FILES.noMatch);
  typeMention("Still editable @note");
  expect(composerDrafts.read("project-new-a").text).toBe(
    "Still editable @note",
  );
  scanNotice().onCancel();
  await settle();
  expect(scanNotice().state?.phase).toBe("cancelling");
  expect(invoke).toHaveBeenCalledWith("project_files_cancel", { requestId });
  scanNotice().onRetry();
  scanNotice().onCancel();
  expect(
    vi.mocked(invoke).mock.calls.filter(([c]) => c === "project_files"),
  ).toHaveLength(1);
  expect(
    vi.mocked(invoke).mock.calls.filter(([c]) => c === "project_files_cancel"),
  ).toHaveLength(1);
  scan.resolve(projectFilesFixture(requestId, [], { cancelled: true }));
  await settle();
  expect(scanText()).toContain(PROJECT_FILES.cancelled);
  noAgentRequests();
});

it("shows bounded partial results and lets the user refine a display-limited match list", async () => {
  vi.mocked(invoke).mockImplementation((_command, args) =>
    Promise.resolve(
      projectFilesFixture(
        (args as { requestId: string }).requestId,
        Array.from({ length: 70 }, (_, i) => `src/file-${i}.txt`),
        {
          truncated: true,
          partial: true,
          limitReasons: ["depthLimit"],
          counts: {
            entries: 80,
            directories: 12,
            skippedDirectories: 2,
            unreadableDirectories: 1,
            unreadableEntries: 3,
            unsupportedNames: 0,
            skippedNonlocalDirectories: 1,
          },
        },
      ),
    ),
  );
  typeMention();
  await settle();
  expect(options()).toHaveLength(50);
  expect(scanText()).toContain(PROJECT_FILES.partial);
  expect(scanText()).toContain(PROJECT_FILES.truncated);
  expect(scanText()).toContain(PROJECT_FILES.matchesLimited);
  expect(scanText()).toContain("已跳过 1 个非本地挂载目录");
  expect(scanText()).toContain("node_modules");
  typeMention("Keep @file-69");
  expect(options()).toHaveLength(1);
  pick(options()[0]!);
  expect(composerDrafts.read("project-new-a").attachments.at(-1)?.name).toBe(
    "file-69.txt",
  );
  noAgentRequests();
});

it("keeps failure separate from no matches, sanitizes it, and retries with a fresh request", async () => {
  vi.mocked(invoke).mockRejectedValue({
    code: "unreadable",
    privateDetail: "DO_NOT_SHOW",
  });
  typeMention();
  await settle();
  expect(scanText()).toContain(PROJECT_FILES.failed);
  expect(scanText()).not.toContain(PROJECT_FILES.noMatch);
  expect(scanText()).not.toContain("DO_NOT_SHOW");
  const first = vi
    .mocked(invoke)
    .mock.calls.find(([c]) => c === "project_files")![1];
  vi.mocked(invoke).mockImplementation((_command, args) =>
    Promise.resolve(
      projectFilesFixture((args as { requestId: string }).requestId),
    ),
  );
  scanNotice().onRetry();
  await settle();
  const last = vi
    .mocked(invoke)
    .mock.calls.filter(([c]) => c === "project_files")
    .at(-1)![1];
  expect(last).not.toEqual(first);
  expect(options()).toHaveLength(1);
  noAgentRequests();
});

it("rejects a reply belonging to another request instead of listing its paths", async () => {
  vi.mocked(invoke).mockResolvedValue(
    projectFilesFixture("wrong-request", ["foreign.txt"]),
  );
  typeMention();
  await settle();
  expect(options()).toHaveLength(0);
  expect(scanText()).toContain(PROJECT_FILES.failed);
  noAgentRequests();
});

it("offers the system picker even during a scan; cancellation preserves input and late selection stays with its original draft", async () => {
  const pending = deferred<unknown>();
  vi.mocked(invoke).mockImplementation((command) =>
    command === "project_files" ? pending.promise : Promise.resolve(null),
  );
  typeMention();
  const before = composerDrafts.read("project-new-a");
  scanNotice().onChoose();
  await settle();
  expect(hooks.openDialog).toHaveBeenCalledOnce();
  expect(composerDrafts.read("project-new-a")).toBe(before);
  const picked = deferred<string[]>();
  hooks.openDialog.mockReturnValue(picked.promise);
  const stale = scanNotice().onChoose;
  stale();
  props.draftKey = "project-new-b";
  props.workContext = { agentId: "other", cwd: "/other" };
  render();
  stale();
  expect(hooks.openDialog).toHaveBeenCalledTimes(2);
  picked.resolve(["/outside/not-listed.txt"]);
  await settle();
  expect(composerDrafts.read("project-new-a").attachments.at(-1)?.uri).toBe(
    "file:///outside/not-listed.txt",
  );
  expect(composerDrafts.read("project-new-a").text).toBe("Keep @");
  expect(composerDrafts.read("project-new-b").attachments).toHaveLength(0);
  expect(threads.open).not.toHaveBeenCalled();
  expect(props.onSend).not.toHaveBeenCalled();
});

it("does not let a captured cancel act on a replacement scan", async () => {
  vi.mocked(invoke).mockImplementation((command) =>
    command === "project_files"
      ? new Promise(() => {})
      : Promise.resolve({ cancelRequested: true }),
  );
  typeMention();
  const oldCancel = scanNotice().onCancel;
  props.workContext = { agentId: "other", cwd: "/other" };
  render();
  const before = vi
    .mocked(invoke)
    .mock.calls.filter(([c]) => c === "project_files_cancel").length;
  oldCancel();
  expect(
    vi.mocked(invoke).mock.calls.filter(([c]) => c === "project_files_cancel"),
  ).toHaveLength(before);
  expect(scanNotice().state?.phase).toBe("loading");
});

it("does not let a captured retry restart a newer completed scan", async () => {
  typeMention();
  await settle();
  const oldRetry = scanNotice().onRetry;
  oldRetry();
  await settle();
  expect(
    vi.mocked(invoke).mock.calls.filter(([c]) => c === "project_files"),
  ).toHaveLength(2);
  oldRetry();
  await settle();
  expect(
    vi.mocked(invoke).mock.calls.filter(([c]) => c === "project_files"),
  ).toHaveLength(2);
});

it("retains cancellation of an exact request after its observation timeout without claiming it stopped", async () => {
  vi.mocked(invoke).mockImplementation((command) =>
    command === "project_files"
      ? Promise.reject({ code: "readPending" })
      : Promise.resolve({ cancelRequested: true }),
  );
  typeMention();
  await settle();
  expect(scanNotice().state?.phase).toBe("pending");
  expect(scanText()).toContain(PROJECT_FILES.pending);
  const call = vi
    .mocked(invoke)
    .mock.calls.find(([c]) => c === "project_files")![1] as {
    requestId: string;
  };
  scanNotice().onCancel();
  await settle();
  expect(invoke).toHaveBeenCalledWith("project_files_cancel", {
    requestId: call.requestId,
  });
  expect(scanNotice().state?.phase).toBe("pending");
  expect(scanText()).not.toContain(PROJECT_FILES.cancelled);
});

it("allows an explicit cancel retry when delivery fails while the scan still waits", async () => {
  vi.mocked(invoke).mockImplementation((command) =>
    command === "project_files"
      ? new Promise(() => {})
      : Promise.reject({ code: "unavailable" }),
  );
  typeMention();
  scanNotice().onCancel();
  await settle();
  expect(scanNotice().state?.cancelRequested).toBe(false);
  expect(scanText()).toContain(PROJECT_FILES.cancelFailed);
  scanNotice().onCancel();
  await settle();
  expect(
    vi.mocked(invoke).mock.calls.filter(([c]) => c === "project_files_cancel"),
  ).toHaveLength(2);
  expect(scanText()).not.toContain(PROJECT_FILES.cancelled);
});

it("resets keyboard selection when a rescan returns fewer files", async () => {
  let files = ["a.txt", "b.txt", "c.txt"];
  vi.mocked(invoke).mockImplementation((_command, args) =>
    Promise.resolve(
      projectFilesFixture((args as { requestId: string }).requestId, files),
    ),
  );
  typeMention();
  await settle();
  const press = (key: string) => {
    const area = render().find((node) => node.type === "textarea")!;
    (area.props.onKeyDown as (event: unknown) => void)({
      key,
      nativeEvent: { isComposing: false },
      preventDefault() {},
    });
    render();
  };
  press("ArrowDown");
  press("ArrowDown");
  expect(options()[2]!.props["aria-selected"]).toBe(true);
  files = ["only-new.txt"];
  scanNotice().onRetry();
  await settle();
  press("Enter");
  expect(composerDrafts.read("project-new-a").attachments.at(-1)?.name).toBe(
    "only-new.txt",
  );
  noAgentRequests();
});

const sqlite = process.getBuiltinModule("node:sqlite") as
  typeof import("node:sqlite") | undefined;

it.skipIf(!sqlite)(
  "waits for the original native image and both drafts before exit and restores their ownership",
  async () => {
    const { DatabaseSync } = sqlite!;
    vi.resetModules();
    vi.mocked(invoke).mockResolvedValue(null);
    const { Composer: OwnedComposer } = await import("./Composer");
    const { DraftStartup } = await import("./DraftStartup");
    const { composerDrafts: ownedDrafts, draftPersistence } =
      await import("../runtime/drafts");
    const directory = await mkdtemp(join(tmpdir(), "farfold-p01-native-"));
    const database = join(directory, "drafts.sqlite3");
    const imageFile = join(directory, "owned pending.png");
    const uri = filePathUri(imageFile);
    const aKey = "session:owned-image-a";
    const bKey = "session:owned-image-b";
    const originalA = {
      text: "A's original draft",
      attachments: [{ id: "a", kind: "file" as const, name: "a.txt" }],
    };
    const originalB = {
      text: "B's distinct draft",
      attachments: [{ id: "b", kind: "file" as const, name: "b.txt" }],
    };
    const readImage = deferred<void>();
    const commitDraft = deferred<void>();
    const imageReadFinished = deferred<void>();
    const draftWriteFinished = deferred<void>();
    const expectedA = {
      ...originalA,
      attachments: [
        ...originalA.attachments,
        {
          kind: "image",
          uri,
          mimeType: "image/png",
          data: PNG_IMAGE_TEST_DATA,
        },
      ],
    };
    let deferWrite = false;
    let imageReadStarted = false;
    let waitingDraft: unknown;
    let acknowledged: unknown;
    let cleanup: (() => void) | undefined;
    const readSetting = (key: string): unknown => {
      const reader = new DatabaseSync(database, { readOnly: true });
      try {
        const row = reader
          .prepare("SELECT value FROM settings WHERE key = ?")
          .get(key);
        return row ? JSON.parse(row.value as string) : null;
      } finally {
        reader.close();
      }
    };
    function mountStartup(component: typeof DraftStartup) {
      const composerSlots = hooks.slots;
      hooks.slots = [];
      hooks.cursor = 0;
      component({ children: null });
      for (const effect of hooks.effects.splice(0)) effect();
      const startupSlots = hooks.slots;
      hooks.slots = composerSlots;
      return () => startupSlots.forEach((slot) => slot.cleanup?.());
    }

    const exits = () =>
      vi
        .mocked(invoke)
        .mock.calls.filter(([name]) => name === "app_exit_after_save");
    try {
      await writeFile(imageFile, Buffer.from(PNG_IMAGE_TEST_DATA, "base64"));
      const writer = new DatabaseSync(database);
      try {
        writer.exec(
          "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        );
      } finally {
        writer.close();
      }
      vi.mocked(invoke).mockImplementation(async (command, payload) => {
        if (
          command === "app_drafts_ready" ||
          command === "host_performance_origin"
        )
          return null;
        if (command === "app_exit_after_save") {
          acknowledged = readSetting("unsentWork.v1");
          return null;
        }
        if (command === "draft_attachment_image") {
          expect(payload).toEqual({ uri, read: true });
          imageReadStarted = true;
          try {
            await readImage.promise;
            return {
              mimeType: "image/png",
              data: (await readFile(imageFile)).toString("base64"),
            };
          } finally {
            imageReadFinished.resolve();
          }
        }
        const { key, value } = (payload ?? {}) as {
          key?: string;
          value?: unknown;
        };
        if (
          command === "settings_get" &&
          (key === "unsentWork.v1" || key === "agentSetup.v1")
        )
          return readSetting(key);
        if (command !== "settings_set" || key !== "unsentWork.v1")
          throw new Error(`Unexpected command: ${command}`);
        const waits = deferWrite;
        try {
          if (waits) {
            waitingDraft = value;
            await commitDraft.promise;
          }
          const writer = new DatabaseSync(database);
          try {
            writer
              .prepare(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
              )
              .run(key, JSON.stringify(value));
          } finally {
            writer.close();
          }
        } finally {
          if (waits) draftWriteFinished.resolve();
        }
        return null;
      });
      cleanup = mountStartup(DraftStartup);
      await vi.waitFor(() =>
        expect(invoke).toHaveBeenCalledWith("app_drafts_ready"),
      );
      ownedDrafts.update(aKey, () => originalA);
      ownedDrafts.update(bKey, () => originalB);
      await draftPersistence.flush();
      const beforeImage = readSetting("unsentWork.v1");
      expect(beforeImage).toMatchObject({
        composers: { [aKey]: originalA, [bKey]: originalB },
      });

      props.imageEnabled = true;
      props.draftKey = aKey;
      vi.stubGlobal("Image", TestImageDecoder);
      hooks.openDialog.mockResolvedValue([imageFile]);
      deferWrite = true;
      openFilePicker(OwnedComposer);
      await vi.waitFor(() =>
        expect(invoke).toHaveBeenCalledWith("draft_attachment_image", {
          uri,
          read: true,
        }),
      );
      const pending = ownedDrafts.read(aKey).attachments.at(-1);
      expect(pending).toMatchObject({ uri, loading: true });
      expect(pending?.data).toBeUndefined();
      props.draftKey = bKey;
      const area = render(OwnedComposer).find(
        (element) => element.type === "textarea",
      );
      expect(area?.props.value).toBe(originalB.text);

      hooks.exitListeners.get("app:save-before-exit")!({ payload: 42 });
      expect(draftPersistence.snapshot().interactionLocked).toBe(true);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(exits()).toHaveLength(0);
      expect(waitingDraft).toBeUndefined();
      expect(readSetting("unsentWork.v1")).toEqual(beforeImage);
      readImage.resolve();
      await vi.waitFor(() =>
        expect(waitingDraft).toMatchObject({
          composers: { [aKey]: expectedA, [bKey]: originalB },
        }),
      );
      expect(exits()).toHaveLength(0);
      expect(readSetting("unsentWork.v1")).toEqual(beforeImage);
      commitDraft.resolve();
      await vi.waitFor(() =>
        expect(exits()).toEqual([["app_exit_after_save", { token: 42 }]]),
      );
      expect(acknowledged).toMatchObject({
        composers: { [aKey]: expectedA, [bKey]: originalB },
      });

      cleanup();
      cleanup = undefined;
      vi.resetModules();
      const cold = await import("../runtime/drafts");
      const { DraftStartup: ColdStartup } = await import("./DraftStartup");
      cleanup = mountStartup(ColdStartup);
      await vi.waitFor(() =>
        expect(
          vi
            .mocked(invoke)
            .mock.calls.filter(([name]) => name === "app_drafts_ready"),
        ).toHaveLength(2),
      );
      expect(cold.composerDrafts.read(aKey)).toMatchObject({
        text: originalA.text,
        attachments: [
          ...originalA.attachments,
          {
            kind: "image",
            uri,
            mimeType: "image/png",
            data: PNG_IMAGE_TEST_DATA,
            recovered: true,
          },
        ],
      });
      expect(cold.composerDrafts.read(bKey)).toMatchObject(originalB);
      expect(props.onSend).not.toHaveBeenCalled();
      expect(
        new Set(vi.mocked(invoke).mock.calls.map(([name]) => name)),
      ).toEqual(
        new Set([
          "host_performance_origin",
          "settings_get",
          "settings_set",
          "draft_attachment_image",
          "app_drafts_ready",
          "app_exit_after_save",
        ]),
      );
    } finally {
      readImage.resolve();
      commitDraft.resolve();
      if (imageReadStarted) await imageReadFinished.promise;
      if (waitingDraft !== undefined) await draftWriteFinished.promise;
      await draftPersistence.flush().catch(() => undefined);
      cleanup?.();
      await rm(directory, { recursive: true });
    }
  },
);

function pressSuggestion(key: string) {
  const area = render().find((node) => node.type === "textarea")!;
  (area.props.onKeyDown as (event: unknown) => void)({
    key,
    nativeEvent: { isComposing: false },
    preventDefault: vi.fn(),
  });
  render();
}

it("keeps Enter on the matching file after leaving a draft, including during a fresh scan", async () => {
  props.disabled = false;
  vi.spyOn(draftPersistence, "flush").mockResolvedValue();
  composerDrafts.clear("project-new-a");
  const refreshed = deferred<string[]>();
  let scans = 0;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command !== "project_files") throw new Error("unexpected dispatch");
    return projectFilesFixture(
      (args as { requestId: string }).requestId,
      ++scans === 1 ? ["a.txt", "c.txt"] : await refreshed.promise,
    );
  });
  typeMention("Report @");
  await settle();
  pressSuggestion("ArrowUp");
  expect(options()[1]?.props["aria-selected"]).toBe(true);
  const original = composerDrafts.read("project-new-a");
  props.draftKey = "project-new-b";
  render();
  expect(options()).toHaveLength(0);
  typeMention("Other edited");
  props.draftKey = "project-new-a";
  render();
  pressSuggestion("Enter");
  await settle();
  expect(props.onSend).not.toHaveBeenCalled();
  expect(composerDrafts.read("project-new-a")).toBe(original);
  noAgentRequests();
  expect(scans).toBe(2);
  refreshed.resolve(["a.txt", "b.txt", "c.txt"]);
  await settle();
  expect(options()[2]?.props["aria-selected"]).toBe(true);
  pressSuggestion("Enter");
  await settle();
  const saved = composerDrafts.read("project-new-a");
  expect(saved.text).toBe("Report ");
  expect(saved.attachments.at(-1)?.uri).toBe("file:///selected/c.txt");
  expect(composerDrafts.read("project-new-b").text).toBe("Other edited");
  noAgentRequests();
});

it("does not revive a dismissed file query or infer one from an unrelated replacement", async () => {
  typeMention();
  await settle();
  pressSuggestion("Escape");
  props.draftKey = "project-new-b";
  typeMention("Next @");
  await settle();
  expect(options()).toHaveLength(1);
  props.draftKey = "project-new-a";
  render();
  await settle();
  expect(options()).toHaveLength(0);
  composerDrafts.update("project-new-b", () => ({
    text: "Next @",
    attachments: [],
  }));
  props.draftKey = "project-new-b";
  render();
  await settle();
  expect(options()).toHaveLength(0);
  noAgentRequests();
});
it("keeps the active file choice when an existing attachment finishes in the background", async () => {
  vi.mocked(invoke).mockImplementation((_command, args) =>
    Promise.resolve(
      projectFilesFixture((args as { requestId: string }).requestId, [
        "a.txt",
        "z.txt",
      ]),
    ),
  );
  typeMention();
  await settle();
  pressSuggestion("ArrowUp");
  const staleRetry = scanNotice().onRetry;
  props.draftKey = "project-new-b";
  render();
  composerDrafts.update("project-new-a", (draft) => ({
    ...draft,
    attachments: draft.attachments.map((item) => ({ ...item, loading: false })),
  }));
  props.draftKey = "project-new-a";
  render();
  await settle();
  expect(options()[1]?.props["aria-selected"]).toBe(true);
  staleRetry();
  pressSuggestion("Enter");
  await settle();
  expect(composerDrafts.read("project-new-a").attachments.at(-1)?.name).toBe(
    "z.txt",
  );
  noAgentRequests();
});

it("does not prompt for the same missing folder again when returning to a mention", async () => {
  props.workContext = undefined;
  props.onRequireFolder = vi.fn();
  typeMention();
  typeMention("Keep @no");
  props.draftKey = "project-new-b";
  render();
  props.draftKey = "project-new-a";
  render();
  expect(props.onRequireFolder).toHaveBeenCalledOnce();
  pressSuggestion("Escape");
  typeMention("Keep @new");
  expect(props.onRequireFolder).toHaveBeenCalledTimes(2);
  noAgentRequests();
});

it("does not use a retired retry to change a later choice or select from another folder", async () => {
  vi.mocked(invoke).mockImplementation((_command, args) =>
    Promise.resolve(
      projectFilesFixture((args as { requestId: string }).requestId, [
        "a.txt",
        "z.txt",
      ]),
    ),
  );
  typeMention();
  await settle();
  const staleRetry = scanNotice().onRetry;
  props.active = false;
  render();
  props.active = true;
  render();
  await settle();
  pressSuggestion("ArrowUp");
  staleRetry();
  expect(options()[1]?.props["aria-selected"]).toBe(true);
  props.workContext = { agentId: "selected", cwd: "/different" };
  render();
  await settle();
  pressSuggestion("Enter");
  expect(composerDrafts.read("project-new-a").attachments).toHaveLength(1);
  pressSuggestion("ArrowDown");
  pressSuggestion("Enter");
  await settle();
  expect(composerDrafts.read("project-new-a").attachments.at(-1)?.uri).toBe(
    "file:///different/a.txt",
  );
  noAgentRequests();
});

it.each(["release", "first target"])(
  "keeps the next file choice through %s",
  async (step) => {
    vi.spyOn(draftPersistence, "flush").mockResolvedValue();
    props.disabled = false;
    const key = "project-new-a";
    const release = beginComposerPendingSend(key);
    const submitted = composerDrafts.read(key);
    typeMention("Report @");
    await settle();
    pressSuggestion("ArrowUp");
    if (step === "first target") {
      const state = freshThreadState("test", "selected", "/selected", "one");
      const pending = await rememberPendingConversation(key, submitted, state);
      finishPendingConversation(pending, "rejected");
      expect(release()).toBe(false);
    } else expect(release()).toBe(true);
    pressSuggestion("Enter");
    await settle();
    expect(props.onSend).not.toHaveBeenCalled();
    const saved = composerDrafts.read(key);
    expect(saved.attachments.at(-1)?.name).toBe("note.txt");
    expect(saved.text).toBe("Report ");
    noAgentRequests();
  },
);
