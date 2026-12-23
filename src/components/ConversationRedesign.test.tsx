import { beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from "react";
const h = vi.hoisted(() => ({ cursor: 0, slots: [] as { value: unknown }[] }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: () => {},
  useLayoutEffect: () => {},
  useState: (initial: unknown) => {
    const slot = (h.slots[h.cursor++] ??= { value: initial });
    return [
      slot.value,
      (value: unknown) => {
        slot.value = typeof value === "function" ? value(slot.value) : value;
      },
    ];
  },
  useRef: (value: unknown) =>
    (h.slots[h.cursor++] ??= { value: { current: value } }).value,
  useId: () => "fixture-attachments",
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class {},
}));
import { ComposerAttachments } from "./ComposerAttachments";
import { SessionOptionsList } from "./SessionOptionsMenu";
import { ModelPicker } from "./ModelPicker";
import { ReasoningControl } from "./ReasoningControl";
import { WorkspacePopover } from "./WorkspacePopover";
import { ConfigurationOptionEditor } from "./ConfigurationChangeReview";
import { MessageResendDialog } from "./MessageResendDialog";
import { Composer } from "./Composer";
import { freshThreadState, threads } from "../runtime/sessions";
import {
  composerDrafts,
  draftPersistence,
  type DraftAttachment,
} from "../runtime/drafts";
import { CONVERSATION_REDESIGN as R } from "../runtime/conversation_redesign_strings";
import { configurationInputBusy } from "../runtime/config_check";
type Element = ReactElement<Record<string, unknown>>;
function nodes(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap((child) =>
    isValidElement<Record<string, unknown>>(child)
      ? [
          child,
          ...(child.type === ConfigurationOptionEditor
            ? nodes(
                ConfigurationOptionEditor(
                  child.props as Parameters<
                    typeof ConfigurationOptionEditor
                  >[0],
                ),
              )
            : child.type === WorkspacePopover &&
                typeof child.props.children === "function"
              ? nodes(child.props.children(vi.fn()))
              : nodes(child.props.children as ReactNode)),
        ]
      : [],
  );
}
function render(read: () => ReactNode) {
  h.cursor = 0;
  return nodes(read());
}
beforeEach(() => {
  h.slots = [];
  vi.restoreAllMocks();
});
it("collapses attachment presentation without dropping files, expands full paths, and removes by stable id", () => {
  const items: DraftAttachment[] = Array.from({ length: 5 }, (_, n) => ({
    id: `${n}`,
    kind: "file",
    name: "修改意见.md",
    uri: `file:///版本${n}/修改意见.md`,
  }));
  const remove = vi.fn();
  const read = () => ComposerAttachments({ items, onRemove: remove });
  let view = render(read);
  expect(view.filter((node) => node.props.className === "c-chip")).toHaveLength(
    3,
  );
  const toggle = view.find(
    (node) => node.props["aria-controls"] === "fixture-attachments",
  )!;
  expect(toggle.props["aria-expanded"]).toBe(false);
  (toggle.props.onClick as () => void)();
  view = render(read);
  expect(view.filter((node) => node.props.className === "c-chip")).toHaveLength(
    5,
  );
  expect(view.some((node) => node.props.children === items[4].uri)).toBe(true);
  (
    view.find((node) => node.props["aria-label"] === "移除 修改意见.md")?.props
      .onClick as (() => void) | undefined
  )?.();
  expect(items).toHaveLength(5);
  (
    view.find((node) => node.props.className === "x")!.props
      .onClick as () => void
  )();
  expect(remove).toHaveBeenCalledWith("0");
  // The list stays expanded while the owner removes files. Crossing the
  // collapse threshold must not hide the locations of older Unicode drafts.
  for (const count of [4, 3, 2, 1]) {
    items.shift();
    const remaining = render(read);
    expect(
      remaining
        .filter((node) => node.type === "bdi")
        .map((node) => node.props.children),
    ).toEqual(items.map((item) => item.uri));
    expect(
      remaining.filter(
        (node) => node.props["aria-label"] === "移除 修改意见.md",
      ),
    ).toHaveLength(count);
  }
});
it("hides remote and direction-changing locations even in expanded attachment chips", () => {
  const items: DraftAttachment[] = [
    "https://example.test/note?view=private-marker",
    "file:///p/private-marker%E2%80%AEtxt.exe",
    "file:///p/note.txt#private-marker",
    "file:///p/local.txt",
  ].map((uri, i) => ({ id: String(i), kind: "file", name: uri, uri }));
  const read = () => ComposerAttachments({ items, onRemove: vi.fn() });
  const toggle = render(read).find(
    (node) => node.props["aria-controls"] === "fixture-attachments",
  )!;
  (toggle.props.onClick as () => void)();
  const view = render(read);
  const text = view
    .flatMap((node) => [node.props.children, node.props["aria-label"]])
    .filter((x) => typeof x === "string");
  expect(text.join(" ")).not.toMatch(/private-marker|example\.test/);
  expect(text).toContain("file:///p/local.txt");
  expect(items[0].uri).toContain("private-marker");
});

it.each([
  ["A%20B.txt", "A B.txt"],
  ["%E4%B8%AD.txt", "中.txt"],
])(
  "keeps the literal legacy name %s separate from a selected file sharing its URI",
  (literal, selected) => {
    const uri = "file:///owned/" + literal;
    const items: DraftAttachment[] = [
      { id: "old", kind: "file", name: literal, uri, recovered: true },
      {
        id: "picked",
        kind: "file",
        name: selected,
        uri,
        deliveryMode: "location",
      },
      {
        id: "next",
        kind: "file",
        name: "附页.md",
        uri: "file:///旁证/附页.md",
      },
      {
        id: "last",
        kind: "file",
        name: "last.txt",
        uri: "file:///owned/last.txt",
      },
    ];
    const onRemove = vi.fn();
    const read = () => ComposerAttachments({ items, onRemove });
    const initial = render(read);
    for (const name of [literal, selected]) {
      expect(
        initial.filter(
          (node) => node.type === "span" && node.props.children === name,
        ),
      ).toHaveLength(1);
      expect(
        initial.filter((node) => node.props["aria-label"] === "移除 " + name),
      ).toHaveLength(1);
    }
    const toggle = initial.find(
      (node) => node.props["aria-controls"] === "fixture-attachments",
    )!;
    (toggle.props.onClick as () => void)();
    const view = render(read);
    const chips = view.filter((node) => node.props.className === "c-chip");
    const labels = (index: number) =>
      nodes(chips[index]).map((node) => node.props.children);
    expect.soft(labels(0)).not.toContain(uri);
    expect(labels(1)).toContain(uri);
    expect(labels(2)).toContain(items[2].uri);
    expect(onRemove).not.toHaveBeenCalled();
    for (const item of items.slice(0, 2)) {
      const remove = view.find(
        (node) => node.props["aria-label"] === "移除 " + item.name,
      )!;
      (remove.props.onClick as () => void)();
      expect(onRemove).toHaveBeenLastCalledWith(item.id);
    }
    expect(onRemove).toHaveBeenCalledTimes(2);
  },
);

it("compares an extra option before calling the real config setter and keeps the confirmed value on failure", async () => {
  const thread = freshThreadState("config-redesign", "example", "/p", "s");
  thread.configOptions = [
    {
      id: "extra",
      name: "Extra",
      description: "Declared explanation",
      category: "vendor",
      type: "select",
      currentValue: "old",
      options: [
        { value: "old", name: "Old" },
        { value: "new", name: "New" },
      ],
    },
  ];
  const read = () => {
    const row = Children.toArray(
      SessionOptionsList({ thread }).props.children,
    )[0] as Element;
    return (row.type as (props: unknown) => ReactNode)(row.props);
  };
  vi.spyOn(threads, "thread").mockReturnValue(thread);
  const set = vi
    .spyOn(threads, "setConfig")
    .mockRejectedValue(new Error("failed"));
  let view = render(read);
  (
    view.find((node) => node.type === ModelPicker)!.props.onPick as (
      v: string,
    ) => void
  )("new");
  expect(set).not.toHaveBeenCalled();
  view = render(read);
  expect(
    view.find((node) => node.type === ModelPicker)?.props.selectedValue,
  ).toBe("new");
  (
    view.find((node) => node.props.children === "应用 New")!.props
      .onClick as () => void
  )();
  await vi.waitFor(() =>
    expect(set).toHaveBeenCalledWith(thread.key, "extra", "new"),
  );
  expect(thread.configOptions[0].currentValue).toBe("old");
  await vi.waitFor(() =>
    expect(render(read).some((node) => node.props.role === "alert")).toBe(true),
  );
});
it("preserves both drafts and declines a send that finishes preflight after closing", async () => {
  const thread = freshThreadState("resend-dialog", "example", "/p", "s");
  composerDrafts.update(`session:${thread.key}`, () => ({
    text: "Main draft",
    attachments: [],
  }));
  composerDrafts.update(`resend:${thread.key}`, () => ({
    text: "Edited reply",
    attachments: [],
  }));
  const main = composerDrafts.read(`session:${thread.key}`);
  const close = vi.fn();
  vi.spyOn(threads, "thread").mockReturnValue(thread);
  const send = vi.spyOn(threads, "send");
  const view = render(() =>
    MessageResendDialog({
      thread,
      imageEnabled: false,
      embedContext: false,
      continued: true,
      onClose: close,
      onGoSettings: vi.fn(),
    }),
  );
  const editor = view.find((node) => node.type === Composer)!;
  const submitted = composerDrafts.read(`resend:${thread.key}`);
  expect(editor.props.draftKey).toBe(`resend:${thread.key}`);
  (
    view.find((node) => node.props.children === R.resendKeep)!.props
      .onClick as () => void
  )();
  expect(composerDrafts.read(`session:${thread.key}`)).toBe(main);
  expect(composerDrafts.read(`resend:${thread.key}`).text).toBe("Edited reply");
  expect(close).toHaveBeenCalledOnce();
  const onSend = editor.props.onSend as NonNullable<
    Parameters<typeof Composer>[0]["onSend"]
  >;
  await expect(
    onSend([{ type: "text", text: "Edited reply" }], submitted),
  ).resolves.toBe(false);
  expect(send).not.toHaveBeenCalled();
  composerDrafts.update(`resend:${thread.key}`, (draft) => ({
    ...draft,
    sendPending: true,
  }));
  expect(configurationInputBusy(thread)).toBe(true);
  composerDrafts.clear(`session:${thread.key}`);
  composerDrafts.clear(`resend:${thread.key}`);
});

it("shows boolean options with their declared accessible names and keeps unknown types read-only", () => {
  const thread = freshThreadState("config-types", "example", "/p", "s");
  thread.configOptions = [
    {
      id: "flag",
      name: "Declared flag",
      type: "boolean",
      currentValue: false,
      options: [],
    },
  ];
  const read = () => {
    const row = Children.toArray(
      SessionOptionsList({ thread }).props.children,
    )[0] as Element;
    return (row.type as (props: unknown) => ReactNode)(row.props);
  };
  const toggle = render(read).find((node) => node.props.role === "switch")!;
  expect(toggle.props["aria-label"]).toBe("Declared flag");
  expect(toggle.props["aria-checked"]).toBe(false);
  thread.configOptions[0].type = "future-type";
  expect(render(read).some((node) => node.props.role === "switch")).toBe(false);
  expect(
    render(read).some((node) => node.props.children === R.optionReadOnly),
  ).toBe(true);
});

it("retains the preparation read gate inside the independent resend composer", async () => {
  const { preparationFor } = await import("../runtime/agent_preparation");
  const thread = freshThreadState(
    "resend-read-gate",
    "resend-read-gate",
    "/p",
    "s",
  );
  preparationFor(thread.agentId).requireExplicitRead(thread);
  const view = render(() =>
    MessageResendDialog({
      thread,
      imageEnabled: false,
      embedContext: false,
      continued: false,
      onClose: vi.fn(),
      onGoSettings: vi.fn(),
    }),
  );
  const composer = view.find((node) => node.type === Composer)!;
  expect(composer.props.disabled).toBe(true);
  expect(composer.props.prepareAction).toBeTypeOf("function");
});

it("keeps reasoning at its confirmed value until the explicit comparison is accepted", () => {
  const thread = freshThreadState("reasoning-review", "example", "/p", "s");
  thread.configOptions = [
    {
      id: "effort",
      name: "Depth",
      category: "thought_level",
      type: "select",
      currentValue: "low",
      options: [
        { value: "low", name: "Low" },
        { value: "high", name: "High" },
      ],
    },
  ];
  const change = vi.spyOn(threads, "setConfig");
  const read = () => ReasoningControl({ thread });
  let view = render(read);
  (
    view.find((node) => node.type === ModelPicker)!.props.onPick as (
      value: string,
    ) => void
  )("high");
  view = render(read);
  expect(change).not.toHaveBeenCalled();
  expect(thread.configOptions[0].currentValue).toBe("low");
  expect(
    view.find((node) => node.type === ModelPicker)?.props.selectedValue,
  ).toBe("high");
  expect(view.some((node) => node.props.children === "应用 High")).toBe(true);
  (
    view.find((node) => node.props.children === R.optionCancel)!.props
      .onClick as () => void
  )();
  expect(render(read).some((node) => node.props.children === "应用 High")).toBe(
    false,
  );
  expect(change).not.toHaveBeenCalled();
});

it.each(["low", "high"])(
  "routes explicit reasoning %s through the supplied confirmation action, including equal clicks",
  async (value) => {
    const thread = freshThreadState("explicit-reasoning", "example", "/p", "s");
    thread.configOptions = [
      {
        id: "effort",
        name: "Thinking",
        category: "thought_level",
        type: "select",
        currentValue: "low",
        options: [
          { value: "low", name: "Low" },
          { value: "high", name: "High" },
        ],
      },
    ];
    vi.spyOn(threads, "thread").mockReturnValue(thread);
    const apply = vi
      .fn()
      .mockImplementation(async (id: string, value: unknown) => {
        thread.configOptions.find((option) => option.id === id)!.currentValue =
          value;
      });
    const setter = vi.spyOn(threads, "setConfig").mockResolvedValue(undefined);
    const read = () => ReasoningControl({ thread, onApply: apply });
    let view = render(read);
    expect(apply).not.toHaveBeenCalled();
    (
      view.find((node) => node.type === ModelPicker)!.props.onPick as (
        v: string,
      ) => void
    )(value);
    expect(apply).not.toHaveBeenCalled();
    view = render(read);
    (
      view.find(
        (node) =>
          node.props.children === (value === "low" ? "应用 Low" : "应用 High"),
      )!.props.onClick as () => void
    )();
    await vi.waitFor(() => expect(apply).toHaveBeenCalledWith("effort", value));
    expect(setter).not.toHaveBeenCalled();
  },
);
it("uses the supplied action for an equal explicit protected More Settings option without a setter", async () => {
  const thread = freshThreadState("explicit-extra", "example", "/p", "s");
  thread.configOptions = [
    {
      id: "extra-thought",
      name: "Thinking detail",
      category: "thought_level",
      type: "select",
      currentValue: "low",
      options: [{ value: "low", name: "Low" }],
    },
  ];
  vi.spyOn(threads, "thread").mockReturnValue(thread);
  const apply = vi.fn().mockResolvedValue(undefined);
  const setter = vi.spyOn(threads, "setConfig").mockResolvedValue(undefined);
  const read = () => {
    const row = Children.toArray(
      SessionOptionsList({ thread, onApply: apply }).props.children,
    )[0] as Element;
    return (row.type as (props: unknown) => ReactNode)(row.props);
  };
  const view = render(read);
  expect(apply).not.toHaveBeenCalled();
  (
    view.find((node) => node.type === ModelPicker)!.props.onPick as (
      v: string,
    ) => void
  )("low");
  expect(apply).not.toHaveBeenCalled();
  (
    render(read).find((node) => node.props.children === "应用 Low")!.props
      .onClick as () => void
  )();
  await vi.waitFor(() =>
    expect(apply).toHaveBeenCalledWith("extra-thought", "low"),
  );
  expect(setter).not.toHaveBeenCalled();
});

it.each([0, 1])(
  "compares two same-name invitations and keeps the remaining path after removing item %i",
  async (remove) => {
    const { filePathUri } = await import("../runtime/file_paths");
    const { DocumentComposerAttachments } =
      await import("./DocumentComposerAttachments");
    const draftKey = "meeting-invitations-" + remove;
    const name = "邀请函.txt";
    const paths = ["/会议 A/" + name, "/会议  A/" + name];
    const items: DraftAttachment[] = paths.map((path, index) => ({
      id: String(index),
      kind: "file",
      recovered: index === 1,
      name,
      uri: filePathUri(path),
    }));
    composerDrafts.update(draftKey, () => ({
      text: "16:00",
      attachments: items,
    }));
    const read = () => {
      const wrapper = DocumentComposerAttachments({
        draftKey,
        context: "meeting",
        enabled: true,
        items: composerDrafts.read(draftKey).attachments,
        onRemove: (id) =>
          composerDrafts.update(draftKey, (draft) => ({
            ...draft,
            attachments: draft.attachments.filter((item) => item.id !== id),
          })),
      });
      const chips = nodes(wrapper).find(
        (node) => node.type === ComposerAttachments,
      )!;
      return ComposerAttachments(
        chips.props as Parameters<typeof ComposerAttachments>[0],
      );
    };
    const toggle = render(read).find(
      (node) => node.props["aria-controls"] === "fixture-attachments",
    )!;
    expect(toggle.props["aria-expanded"]).toBe(false);
    (toggle.props.onClick as () => void)();
    const view = render(read);
    const buttons = view.filter((node) => node.props.className === "x");
    for (const [i, path] of paths.entries()) {
      const id = buttons[i].props["aria-describedby"];
      expect(id).toBeTruthy();
      expect.soft(view.find((node) => node.props.id === id)).toMatchObject({
        type: "bdi",
        props: {
          dir: "ltr",
          style: { whiteSpace: "pre-wrap" },
          children: path,
        },
      });
    }
    (buttons[remove].props.onClick as () => void)();
    expect(composerDrafts.read(draftKey).attachments).toEqual([
      items[1 - remove],
    ]);
    expect(
      render(read)
        .filter((node) => node.type === "bdi")
        .map((node) => node.props.children),
    ).toEqual([paths[1 - remove]]);
  },
);

it.each(["different", "missing", "matching"] as const)(
  "honors %s document and audio sources in expanded locations",
  async (source) => {
    const { documentAttachment } =
      await import("../runtime/docx_draft.test-support");
    const { audioAttachment } =
      await import("../runtime/audio_input.test-support");
    const document = documentAttachment(true);
    const audio = audioAttachment();
    if (source === "different") {
      document.uri = "file:///other/report.docx";
      audio.uri = "file:///other/sample.wav";
    } else if (source === "missing") {
      document.documentText = { ...document.documentText!, local: null };
      audio.localAudio = null;
    }
    const items: DraftAttachment[] = [
      {
        id: "current",
        kind: "file",
        name: document.name,
        uri: "file:///current/report.docx",
      },
      document,
    ];
    const read = () => ComposerAttachments({ items, onRemove: vi.fn() });
    const toggle = render(read).find(
      (node) => node.props["aria-controls"] === "fixture-attachments",
    )!;
    (toggle.props.onClick as () => void)();
    const descriptions = () => {
      const view = render(read);
      return view
        .filter((node) => node.props.className === "x")
        .map((node) => {
          const id = node.props["aria-describedby"];
          return id && view.find((n) => n.props.id === id)?.props.children;
        });
    };
    expect
      .soft(descriptions())
      .toEqual([
        "/current/report.docx",
        source === "matching" ? "/owned/report.docx" : undefined,
      ]);
    items.push(audio, {
      id: "next",
      kind: "file",
      name: "next",
      uri: "file:///current/next",
    });
    expect(descriptions().map(Boolean)).toEqual([
      true,
      source === "matching",
      source === "matching",
      true,
    ]);
  },
);
