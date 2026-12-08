import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
const policy = vi.hoisted(() => ({
  ready: true,
  saving: false,
  error: null as string | null,
  cwd: "",
  openedConnectionId: undefined as string | undefined,
  locationEnabled: undefined as boolean | undefined,
  set: vi.fn(),
  setLocation: vi.fn(),
  retry: vi.fn(),
}));
vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: (cwd: string | null, openedConnectionId?: string) => {
    policy.cwd = cwd ?? "";
    policy.openedConnectionId = openedConnectionId;
    return { ...policy, enabled: () => false };
  },
}));
import { Composer } from "./Composer";
import { ComposerWorkNotice } from "./ComposerWorkNotice";
import { WorkspaceAccessControl } from "./WorkspaceAccessControl";
import { composerDrafts, draftPersistence } from "../runtime/drafts";
import { removeQueued } from "../runtime/queue";
import { freshThreadState, threads } from "../runtime/sessions";
import {
  queueEditorKey,
  queueEditorTarget,
  startQueueEditor,
} from "../runtime/queue_edit";
import { COMPOSER_CONTROLS as C } from "../runtime/composer_strings";
import { REDESIGN } from "../runtime/redesign_strings";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Render the real component and retain its event handlers, without a DOM or
// changes to production hooks. Nested Composer callbacks are exercised below.
function captureComposer(props: ComponentProps<typeof Composer>) {
  let tree: ReactNode;
  function Capture() {
    tree = Composer(props);
    return tree;
  }
  renderToStaticMarkup(<Capture />);
  const elements: ReactElement<Record<string, unknown>>[] = [];
  const visit = (node: ReactNode) => {
    Children.forEach(node, (child) => {
      if (!isValidElement<Record<string, unknown>>(child)) return;
      elements.push(child);
      if (child.type === ComposerWorkNotice)
        visit(
          ComposerWorkNotice(
            child.props as ComponentProps<typeof ComposerWorkNotice>,
          ),
        );
      else visit(child.props.children as ReactNode);
    });
  };
  visit(tree);
  return elements;
}

beforeEach(() => {
  policy.ready = true;
  policy.saving = false;
  policy.error = null;
  policy.locationEnabled = undefined;
  policy.set.mockClear();
  policy.setLocation.mockClear();
});

it("places the same read-only folder-status control in prepared and existing composers", () => {
  const thread = freshThreadState("owned", "fixture", "/owned", "native");
  thread.connectionId = "connection";
  for (const identity of ["draft", "established"] as const) {
    thread.identity = identity;
    const elements = captureComposer({
      thread,
      imageEnabled: false,
      onGoSettings() {},
    });
    const control = elements.find(
      (node) => node.type === WorkspaceAccessControl,
    );
    expect(control?.props.thread).toBe(thread);
    expect(control?.props.active).toBe(true);
  }
});

it("restores an explicitly paused location without changing a single Agent or sending its queue", () => {
  policy.locationEnabled = false;
  const elements = captureComposer({
    thread: null,
    workContext: { agentId: "selected", cwd: "/notes" },
    imageEnabled: false,
    disabled: true,
    editableWhenDisabled: true,
    onGoSettings() {},
  });
  const restore = elements.find(
    (node) =>
      node.type === "button" && node.props.children === "恢复此位置的发送",
  )!;
  expect(restore).toBeDefined();
  expect(restore.props.title).toContain("待发内容仍需手动发送");
  (restore.props.onClick as () => void)();
  expect(policy.setLocation).toHaveBeenCalledWith(true);
  expect(policy.set).not.toHaveBeenCalled();
});

it("offers an explicit enable action for the selected agent and folder before a conversation can be opened", () => {
  const html = renderToStaticMarkup(
    <Composer
      thread={null}
      workContext={{ agentId: "selected", cwd: "/notes" }}
      imageEnabled={false}
      disabled
      editableWhenDisabled
      onGoSettings={() => {}}
    />,
  );
  expect(policy.cwd).toBe("/notes");
  expect(html).toContain("恢复发送");
  expect(html).toContain('title="/notes"');
  expect(html).toMatch(/aria-label="发送" disabled/);
});

it("provides a retry when the work policy could not be read", () => {
  policy.ready = false;
  policy.error = "Unable to read policy";
  const html = renderToStaticMarkup(
    <Composer
      thread={null}
      workContext={{ agentId: "selected", cwd: "/notes" }}
      imageEnabled={false}
      disabled
      editableWhenDisabled
      onGoSettings={() => {}}
    />,
  );
  expect(html).toContain("Unable to read policy");
  expect(html).toContain("重试");
  expect(html).not.toContain("允许这个 Agent 工作");
});

it("rechecks only after original history reconnects without resending paused input", () => {
  const thread = freshThreadState("owned", "fixture", "/owned", "original");
  thread.identity = "established";
  thread.connectionId = "new-connection";
  thread.reconnecting = true;
  thread.openError = "Folder is unavailable";
  thread.queued = [[{ type: "text", text: "Keep paused" }]];
  thread.queuePaused = "stopped";
  const queued = thread.queued;
  const send = vi.spyOn(threads, "send");
  const capture = () =>
    captureComposer({ thread, imageEnabled: false, onGoSettings() {} });

  capture();
  expect(policy.openedConnectionId).toBeUndefined();
  thread.reconnecting = false;
  capture();
  expect(policy.openedConnectionId).toBeUndefined();
  thread.openError = null;
  capture();
  expect(policy.openedConnectionId).toBe("new-connection");
  expect(thread.queued).toBe(queued);
  expect(thread.queuePaused).toBe("stopped");
  expect(send).not.toHaveBeenCalled();
});

it("offers recovery for an unknown first-message target without ordinary edit continuation", () => {
  composerDrafts.update("pending-target", () => ({
    text: "unconfirmed",
    attachments: [],
    sendPending: true,
    pendingConversation: { agentId: "a", cwd: "/p", nativeSessionId: "old" },
  }));
  const html = renderToStaticMarkup(
    <Composer
      thread={null}
      draftKey="pending-target"
      imageEnabled={false}
      onGoSettings={() => {}}
      onRecoverPending={async () => {}}
    />,
  );
  expect(html).toContain("查看对应对话");
  expect(html).toContain("放弃本次重试");
  expect(html).not.toContain("已检查，继续编辑");
  expect(html).toMatch(/aria-label="发送" disabled/);
});

it.each([
  ["edit", "first item accepted"],
  ["remove", "first item accepted"],
  ["edit", "first editor opened"],
  ["remove", "first editor opened"],
] as const)(
  "does not %s the next queued message through a stale Composer row (%s)",
  (action, race) => {
    const id = `stale-queue-row-${action}-${race}`;
    const thread = threads.markOpenFailed(
      `a:/p:${id}`,
      "a",
      "/p",
      id,
      "fixture",
    );
    thread.openError = null;
    thread.queuePaused = "stopped";
    thread.queued = [
      [{ type: "text", text: "duplicate input" }],
      [{ type: "text", text: "duplicate input" }],
    ];
    const [first, next] = thread.queued;
    const editorKey = queueEditorKey(thread.key);
    const send = vi.spyOn(threads, "send");
    const elements = captureComposer({
      thread,
      imageEnabled: false,
      onGoSettings() {},
    });
    const buttons = elements.filter(
      (node) =>
        node.type === "button" &&
        (action === "edit"
          ? node.props.children === C.editQueued
          : node.props["aria-label"] === W.removeQueued),
    );
    expect(buttons).toHaveLength(2);
    expect(next).not.toBe(first);

    const accepted = race === "first item accepted";
    const staleButton = buttons[accepted ? 0 : 1];
    expect(staleButton.props.disabled).toBe(false);
    if (accepted) {
      // The prompt admission path retires its exact input before the next paint.
      removeQueued(thread, first);
    } else {
      const editFirst = elements.find(
        (node) =>
          node.type === "button" && node.props.children === C.editQueued,
      )!;
      (editFirst.props.onClick as () => void)();
    }
    const expectedDraft = composerDrafts.read(editorKey);
    (staleButton.props.onClick as () => void)();

    expect(send).not.toHaveBeenCalled();
    expect(thread.queued).toHaveLength(accepted ? 1 : 2);
    expect(thread.queued[accepted ? 0 : 1]).toBe(next);
    expect(composerDrafts.read(editorKey)).toBe(expectedDraft);
    if (!accepted) {
      expect(thread.queued[0]).toBe(first);
      expect(queueEditorTarget(expectedDraft, thread.queued)).toBe(first);
    }
  },
);

it.each(["retargets the editor", "edits the same draft"] as const)(
  "does not save an older queue edit when the user %s during persistence",
  async (action) => {
    const flush = vi.spyOn(draftPersistence, "flush").mockResolvedValue();
    const id = `queue-save-race-${action}`;
    const thread = threads.markOpenFailed(
      `a:/p:${id}`,
      "a",
      "/p",
      id,
      "fixture",
    );
    thread.openError = null;
    thread.queued = [
      [{ type: "text", text: "original A" }],
      [{ type: "text", text: "original B" }],
    ];
    const originalA = thread.queued[0];
    const originalB = thread.queued[1];
    const editingKey = queueEditorKey(thread.key);
    startQueueEditor(thread.key, 0, threads.beginQueueEdit(thread.key, 0));
    composerDrafts.update(editingKey, (draft) => ({
      ...draft,
      text: "edited A",
    }));
    const props = {
      thread,
      imageEnabled: false,
      onGoSettings: () => {},
    };
    const outer = captureComposer(props);
    const nested = outer.find((node) => node.type === Composer)!;
    const nestedProps = nested.props as ComponentProps<typeof Composer>;
    const onSend = vi.fn(nestedProps.onSend!);
    const inner = captureComposer({ ...nestedProps, onSend });
    let finishSave!: () => void;
    const save = new Promise<void>((resolve) => (finishSave = resolve));
    flush
      .mockReset()
      .mockResolvedValue()
      .mockResolvedValueOnce()
      .mockReturnValueOnce(save);
    const saveButton = inner.find(
      (node) =>
        node.type === "button" && node.props["aria-label"] === C.saveQueued,
    )!;
    expect(saveButton.props.disabled).toBe(false);
    (saveButton.props.onClick as () => void)();
    await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(2));

    const submitted = composerDrafts.read(editingKey);
    if (action === "retargets the editor") {
      const discard = outer.find(
        (node) =>
          node.type === "button" && node.props.children === C.discardQueueEdit,
      )!;
      (discard.props.onClick as () => void)();
      const editB = captureComposer(props).filter(
        (node) =>
          node.type === "button" && node.props.children === C.editQueued,
      )[1];
      expect(editB.props.disabled).toBe(false);
      (editB.props.onClick as () => void)();
    } else {
      const area = inner.find((node) => node.type === "textarea")!;
      expect(area.props.disabled).toBe(false);
      (area.props.onChange as (event: { target: { value: string } }) => void)({
        target: { value: "latest edit A" },
      });
      expect(composerDrafts.read(editingKey).queueEdit).toBe(
        submitted.queueEdit,
      );
    }
    const newDraft = composerDrafts.read(editingKey);
    const replace = vi.spyOn(threads, "replaceQueued");
    const send = vi.spyOn(threads, "send");

    finishSave();
    await vi.waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    await expect
      .soft(onSend.mock.results[0].value)
      .rejects.toThrow(
        action === "retargets the editor"
          ? C.queueEditStale
          : REDESIGN.draftChanged,
      );
    expect.soft(replace).not.toHaveBeenCalled();
    expect.soft(thread.queued[0]).toBe(originalA);
    expect(thread.queued[1]).toBe(originalB);
    expect(composerDrafts.read(editingKey)).toBe(newDraft);
    expect(send).not.toHaveBeenCalled();
    if (action === "retargets the editor") {
      expect(newDraft.text).toBe("original B");
      expect(queueEditorTarget(newDraft, thread.queued)).toBe(originalB);
      return;
    }

    expect(newDraft.text).toBe("latest edit A");
    expect(queueEditorTarget(newDraft, thread.queued)).toBe(originalA);
    vi.stubGlobal("requestAnimationFrame", vi.fn());
    const latest = captureComposer(props).find(
      (node) => node.type === Composer,
    )!;
    const saveLatest = captureComposer(
      latest.props as ComponentProps<typeof Composer>,
    ).find(
      (node) =>
        node.type === "button" && node.props["aria-label"] === C.saveQueued,
    )!;
    expect(saveLatest.props.disabled).toBe(false);
    (saveLatest.props.onClick as () => void)();
    await vi.waitFor(() =>
      expect(composerDrafts.read(editingKey).queueEdit).toBeUndefined(),
    );
    expect(replace).toHaveBeenCalledOnce();
    expect(thread.queued[0]).toEqual([{ type: "text", text: "latest edit A" }]);
    expect(thread.queued[1]).toBe(originalB);
    expect(thread.queuePaused).toBe("stopped");
    expect(send).not.toHaveBeenCalled();
  },
);
