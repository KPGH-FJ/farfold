import { afterEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class {},
}));
vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: () => ({ ready: true, enabled: () => true }),
}));
import { Composer } from "./Composer";
import { AttachmentRecovery } from "./AttachmentRecovery";
import { QueueEditCopyAction } from "./QueueEditCopyAction";
import {
  composerDrafts,
  draftPersistence,
  draftQueues,
} from "../runtime/drafts";
import { threads } from "../runtime/sessions";
import {
  captureAttachmentReview,
  confirmAttachmentReview,
} from "../runtime/attachment_review";
import { STRINGS } from "../runtime/strings";
import { queueEditorKey, startQueueEditor } from "../runtime/queue_edit";
import { COMPOSER_CONTROLS } from "../runtime/composer_strings";
import {
  freshThreadState,
  normalizeConfigOptions,
} from "../runtime/session_projection";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
type Element = ReactElement<Record<string, unknown>>;
function capture(props: ComponentProps<typeof Composer>) {
  let tree: ReactNode;
  function Capture() {
    tree = Composer(props);
    return tree;
  }
  const html = renderToStaticMarkup(<Capture />);
  const elements: Element[] = [];
  const visit = (node: ReactNode) =>
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return;
      elements.push(child);
      visit(child.props.children as ReactNode);
    });
  visit(tree);
  return { html, elements };
}
afterEach(() => vi.restoreAllMocks());

it("keeps a selected model's unsupported image editable without sending or affecting an independent draft", () => {
  const thread = freshThreadState("image-model-owner", "a", "/p", "native");
  const config = {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: "text",
    options: [{ value: "text", name: "Text model" }],
  };
  thread.configOptions = normalizeConfigOptions([
    { ...config, _meta: { farfoldImageInputBlocked: "model_text_only" } },
  ]);
  const draftKey = "session:image-model-owner";
  const independent = "session:image-model-other";
  const onSend = vi.fn();
  const props = {
    thread,
    draftKey,
    imageEnabled: true,
    onGoSettings() {},
    onSend,
  };
  composerDrafts.update(draftKey, () => ({
    text: "Keep this text",
    attachments: [{ id: "held", kind: "image", name: "held.png" }],
  }));
  const original = composerDrafts.read(draftKey);
  composerDrafts.update(independent, () => original);
  try {
    const send = (view: ReturnType<typeof capture>) =>
      view.elements.find(
        (node) => node.props["aria-label"] === STRINGS.composer.sendTitle,
      )!;
    const blocked = capture(props);
    expect(blocked.html).toContain(W.imageInputBlocked.model_text_only);
    expect(blocked.html).toContain("held.png");
    expect(
      blocked.elements.find((node) => node.type === "textarea")?.props.disabled,
    ).toBe(false);
    expect(send(blocked).props.disabled).toBe(true);
    (send(blocked).props.onClick as () => void)();
    expect(onSend).not.toHaveBeenCalled();
    expect(composerDrafts.read(draftKey)).toBe(original);
    const other = capture({ ...props, thread: null, draftKey: independent });
    expect(send(other).props.disabled).toBe(false);
    expect(other.html).not.toContain(W.imageInputBlocked.model_text_only);
    composerDrafts.update(draftKey, (draft) => ({ ...draft, attachments: [] }));
    expect(send(capture(props)).props.disabled).toBe(false);
    composerDrafts.update(draftKey, () => original);
    thread.configOptions = normalizeConfigOptions([config]);
    expect(send(capture(props)).props.disabled).toBe(false);
    expect(composerDrafts.read(draftKey)).toBe(original);
  } finally {
    composerDrafts.clear(draftKey);
    composerDrafts.clear(independent);
  }
});

it("requires explicit attachment review in a restored new draft and does not send after confirming", async () => {
  vi.spyOn(draftPersistence, "flush").mockResolvedValue();
  composerDrafts.update("new-attachment-gate", () => ({
    text: "Keep text",
    attachments: [
      {
        id: "file",
        name: "file.txt",
        kind: "file",
        uri: "file:///file.txt",
        recovered: true,
      },
    ],
  }));
  const onSend = vi.fn();
  const props = {
    thread: null,
    imageEnabled: false,
    draftKey: "new-attachment-gate",
    onGoSettings() {},
    onSend,
  };
  const before = capture(props);
  expect(before.html).toContain("核对恢复的附件");
  const send = before.elements.find(
    (node) => node.props["aria-label"] === STRINGS.composer.sendTitle,
  )!;
  expect(send.props.disabled).toBe(true);
  (send.props.onClick as () => void)();
  expect(onSend).not.toHaveBeenCalled();
  const review = captureAttachmentReview(props.draftKey, null);
  await confirmAttachmentReview(
    review,
    new Set(["draft:0"]),
    false,
    () => true,
  );
  const after = capture(props);
  expect(
    after.elements.find(
      (node) => node.props["aria-label"] === STRINGS.composer.sendTitle,
    )!.props.disabled,
  ).toBe(false);
  expect(onSend).not.toHaveBeenCalled();
  expect(composerDrafts.read(props.draftKey).text).toBe("Keep text");
});

it("blocks the restored queue's Continue action and scopes queue-edit recovery to its independent draft", () => {
  const key = "composer-attachment-queue";
  draftQueues.write(
    key,
    [
      [
        { type: "text", text: "queued" },
        { type: "image", data: "saved", mimeType: "image/png" },
      ],
    ],
    null,
  );
  const thread = threads.markOpenFailed(key, "a", "/p", key, "fixture");
  thread.openError = null;
  const props = { thread, imageEnabled: true, onGoSettings() {} };
  const view = capture(props);
  expect(view.html).toContain("核对恢复的附件");
  expect(
    view.elements.find(
      (node) => node.props.children === STRINGS.repair.continueQueue,
    )!.props.disabled,
  ).toBe(true);
  const recovery = view.elements.find(
    (node) => node.type === AttachmentRecovery,
  )!;
  expect(recovery.props.thread).toBe(thread);
  startQueueEditor(key, 0, threads.beginQueueEdit(key, 0));
  const editor = capture({
    ...props,
    draftKey: queueEditorKey(key),
    queueEditing: true,
  });
  expect(
    editor.elements.find((node) => node.type === AttachmentRecovery)!.props
      .thread,
  ).toBeNull();
  expect(
    editor.elements.find(
      (node) => node.props["aria-label"] === COMPOSER_CONTROLS.saveQueued,
    )!.props.disabled,
  ).toBe(true);
});

it("cannot join an editor's unfinished attachment to the main input, even through its retained callback", () => {
  const key = "composer-pending-queue-transfer";
  const original = [{ type: "text" as const, text: "paused input" }];
  draftQueues.write(key, [original], null);
  const thread = threads.markOpenFailed(key, "a", "/p", key, "fixture");
  thread.openError = null;
  startQueueEditor(key, 0, thread.queued[0]);
  composerDrafts.update(queueEditorKey(key), (draft) => ({
    ...draft,
    attachments: [
      { id: "pending", kind: "image", name: "pending.png", loading: true },
    ],
  }));
  const source = composerDrafts.read(queueEditorKey(key));
  const main = composerDrafts.read(`session:${key}`);
  const view = capture({ thread, imageEnabled: true, onGoSettings() {} });
  const action = view.elements.find(
    (node) => node.type === QueueEditCopyAction,
  )!;
  let join!: Element;
  function CaptureCopy() {
    const copy = QueueEditCopyAction(
      action.props as ComponentProps<typeof QueueEditCopyAction>,
    );
    join = Children.toArray(copy.props.children).find(
      (node) =>
        isValidElement<Record<string, unknown>>(node) &&
        node.props.children === COMPOSER_CONTROLS.copyQueueEdit,
    ) as Element;
    return copy;
  }
  renderToStaticMarkup(<CaptureCopy />);
  expect.soft(join.props.disabled).toBe(true);
  (join.props.onClick as () => void)();
  expect.soft(composerDrafts.read(queueEditorKey(key))).toBe(source);
  expect.soft(composerDrafts.read(`session:${key}`)).toBe(main);
  expect(thread.queued).toEqual([original]);
});
