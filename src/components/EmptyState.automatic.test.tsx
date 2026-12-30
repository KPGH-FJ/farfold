import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import {
  composer,
  h,
  nodes,
  picker,
  props,
  render,
} from "./EmptyState.selection.test-harness";
import { composerDrafts, newConversationChoice } from "../runtime/drafts";
import { STRINGS } from "../runtime/strings";
import { ComputeHold, sendAutomaticConversation } from "../runtime/task_intent";
import { freshThreadState } from "../runtime/session_projection";
import * as workPolicy from "../runtime/work_policy";
import { PreservedDrafts } from "./PreservedDrafts";
import { AutomaticScopeDialog } from "./AutomaticScopeDialog";

const harness = vi.hoisted(() => ({
  enabled: true,
  listeners: new Set<() => void>(),
}));
vi.mock("../runtime/compute", async (original) => ({
  ...(await original<typeof import("../runtime/compute")>()),
  getComputeResources: vi.fn(async () => ({
    automatic: harness.enabled,
    paths: [],
    scopes: [],
    revision: "snapshot",
  })),
  subscribeComputeChanges: (callback: () => void) => {
    harness.listeners.add(callback);
    return () => harness.listeners.delete(callback);
  },
}));
vi.mock("../runtime/task_intent", async (original) => ({
  ...(await original<typeof import("../runtime/task_intent")>()),
  sendAutomaticConversation: vi.fn(),
}));

const S = STRINGS.compute;
const autoSend = vi.mocked(sendAutomaticConversation);
const draft = () => composerDrafts.read("new");
const blocks = [{ type: "text" as const, text: "Keep my draft" }];
const start = () =>
  (composer().props.onSend as Function)(blocks, draft()) as Promise<boolean>;
const controls = () => nodes(composer().props.controls as ReactNode);
const button = (label: string) =>
  controls().find(
    (node) =>
      node.props["aria-label"] === label || node.props.children === label,
  )!;
const click = (node: ReturnType<typeof button>) =>
  (node.props.onClick as Function)();
const review = () => {
  click(button(S.useAuto));
  return render().find((node) => node.type === AutomaticScopeDialog)!;
};
const choose = () => {
  const dialog = review();
  (dialog.props.onClose as Function)();
  (dialog.props.onSelected as Function)();
  return composer().props;
};
const status = () =>
  render().find((node) => node.props.className === "compute-feedback");
const statusButton = (label: string) =>
  render().find(
    (node) => node.type === "button" && node.props.children === label,
  );
beforeEach(() => {
  vi.useFakeTimers();
  h.enabled = true;
  harness.enabled = true;
  harness.listeners.clear();
  autoSend.mockReset().mockResolvedValue("started");
});

it("keeps the same text, attachments, location and manual selection through cancel, settings and mode changes", async () => {
  const image = {
    id: "picture",
    kind: "image" as const,
    name: "view.png",
    mimeType: "image/png",
    data: "AAAA",
  };
  composerDrafts.update("new", (value) => ({ ...value, attachments: [image] }));
  const before = draft();
  const selection = structuredClone({ ...newConversationChoice });
  expect(composer().props.imageEnabled).toBe(false);
  (review().props.onClose as Function)();
  expect(button(S.useAuto)).toBeDefined();
  (review().props.onManage as Function)();
  expect(props.onManageServices).toHaveBeenCalledOnce();
  props.active = false;
  render();
  props.active = true;
  expect(composer().props.imageEnabled).toBe(false);
  expect(choose()).toMatchObject({
    imageEnabled: true,
    thread: null,
    workLocation: "/work",
    draftKey: "new",
  });
  expect(button("选择 Agent")).toBeUndefined();
  await vi.advanceTimersByTimeAsync(350);
  expect(h.open).not.toHaveBeenCalled();
  click(button(S.manual));
  expect(composer().props.imageEnabled).toBe(false);
  expect(draft()).toBe(before);
  expect({ ...newConversationChoice }).toEqual(selection);
  expect(autoSend).not.toHaveBeenCalled();
});

it("opens a saved offline Agent on selection without changing its source or sending the draft", async () => {
  props.agents[1] = { ...props.agents[1], status: "installed" };
  h.selections.set("B", { service: null, config: {} });
  h.live = freshThreadState("new-B", "B", "/work", "native-B");
  h.live.identity = "draft";
  h.open.mockResolvedValue(h.live);
  (picker().props.onPick as (id: string) => void)("B");
  composer();
  await vi.advanceTimersByTimeAsync(251);
  expect(h.open).toHaveBeenCalledOnce();
  expect(h.open).toHaveBeenCalledWith({
    agentId: "B",
    cwd: "/work",
    draftIntent: { id: expect.any(String), attempt: 1 },
    service: null,
    serviceRevision: undefined,
    fresh: false,
    inquiryCurrent: expect.any(Function),
    inquirySignal: expect.any(AbortSignal),
    cancelWaitingDraft: true,
  });
  const inquiry = h.open.mock.calls[0][0];
  expect(inquiry.inquiryCurrent()).toBe(true);
  props.active = false;
  composer();
  expect(inquiry.inquiryCurrent()).toBe(false);
  expect(inquiry.inquirySignal.aborted).toBe(true);
  expect(composerDrafts.read("new").text).toBe("Keep my draft");
  expect(props.onStarted).not.toHaveBeenCalled();
  expect(autoSend).not.toHaveBeenCalled();
  expect(props.onGoSettings).not.toHaveBeenCalled();
});

it("retires a pre-open before accepting a late thread and never shares it with the next manual draft", async () => {
  let resolve!: (value: ReturnType<typeof freshThreadState>) => void;
  h.selections.set("B", { service: null, config: {} });
  h.open.mockReturnValueOnce(new Promise((done) => (resolve = done)));
  (picker().props.onPick as Function)("B");
  composer();
  await vi.advanceTimersByTimeAsync(300);
  const opening = h.open.mock.calls[0][0];
  expect(opening.inquiryCurrent()).toBe(true);
  choose();
  expect(opening.inquirySignal.aborted).toBe(true);
  expect(opening.inquiryCurrent()).toBe(false);
  h.live = freshThreadState("late", "B", "/work", "first");
  h.live.identity = "draft";
  resolve(h.live);
  await vi.advanceTimersByTimeAsync(300);
  expect(h.discardDraft).toHaveBeenCalledWith("late");
  expect(composer().props.thread).toBeNull();
  expect(h.open).toHaveBeenCalledOnce();
  h.live = freshThreadState("second", "B", "/work", "second");
  h.live.identity = "draft";
  h.open.mockResolvedValue(h.live);
  click(button(S.manual));
  composer();
  await vi.advanceTimersByTimeAsync(300);
  expect(h.open).toHaveBeenCalledTimes(2);
  expect(h.open.mock.calls[1][0].draftIntent.id).not.toEqual(
    opening.draftIntent.id,
  );
  expect(autoSend).not.toHaveBeenCalled();
  expect(composer().props.thread).toBe(h.live);
});

it.each([null, "/folder"])(
  "defers the unbound first submission until the chosen folder is confirmed (%s)",
  async (picked) => {
    newConversationChoice.cwd = null;
    newConversationChoice.agentId = null;
    props.agents = [];
    h.chooseDirectory.mockResolvedValue(picked);
    const original = draft();
    expect(composer().props.imageEnabled).toBe(true);
    expect(choose().disabled).toBe(false);
    expect(await start()).toBe(false);
    expect(h.chooseDirectory).toHaveBeenCalledOnce();
    expect(autoSend).not.toHaveBeenCalled();
    expect(composer().props.sendRequest).toBe(picked ? 1 : 0);
    expect(draft()).toBe(original);
    expect(h.open).not.toHaveBeenCalled();
    if (picked) {
      expect(await start()).toBe(true);
      expect(autoSend).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ draft: original, blocks, cwd: picked }),
      );
      expect(props.onStarted).toHaveBeenCalledExactlyOnceWith("started");
    }
  },
);

it.each(["withdraw", "edit", "hide", "close"] as const)(
  "invalidates a waiting automatic send before handoff (%s)",
  async (action) => {
    let reject!: (reason: unknown) => void;
    autoSend.mockImplementationOnce((input) => {
      input.onPhase?.("waiting");
      return new Promise((_done, fail) => (reject = fail));
    });
    choose();
    const attempt = start();
    const input = autoSend.mock.calls[0][0];
    expect(input.current()).toBe(true);
    expect(status()?.props.role).toBe("status");
    expect(await start()).toBe(false);
    if (action === "withdraw") click(statusButton(S.withdraw)!);
    if (action === "edit")
      composerDrafts.update("new", (value) => ({ ...value, text: "New text" }));
    if (action === "hide") props.active = false;
    if (action === "close") {
      harness.enabled = false;
      for (const notify of harness.listeners) notify();
      await vi.advanceTimersByTimeAsync(0);
    }
    render();
    expect(input.signal.aborted).toBe(true);
    expect(input.current()).toBe(false);
    reject(new ComputeHold("manual"));
    expect(await attempt).toBe(false);
    expect(draft().text).toBe(action === "edit" ? "New text" : "Keep my draft");
    expect(autoSend).toHaveBeenCalledOnce();
    expect(props.onStarted).not.toHaveBeenCalled();
    if (action === "close") expect(button(S.useAuto)).toBeDefined();
  },
);

it("does not allow withdrawal or duplicate submission after handoff and returns to the original key", async () => {
  let resolve!: (key: string) => void;
  autoSend.mockImplementationOnce((input) => {
    input.onPhase?.("confirming");
    return new Promise((done) => (resolve = done));
  });
  choose();
  const attempt = start();
  expect(statusButton(S.withdraw)).toBeUndefined();
  autoSend.mock.calls[0][0].onPhase?.("waiting");
  expect(statusButton(S.withdraw)).toBeUndefined();
  expect(await start()).toBe(false);
  resolve("original");
  expect(await attempt).toBe(true);
  expect(props.onStarted).toHaveBeenCalledExactlyOnceWith("original");
  expect(autoSend).toHaveBeenCalledOnce();
});
it.each([
  ["material", S.document],
  ["access", S.manage],
  ["manual", S.useManual],
] as const)(
  "keeps a held draft and shows one actionable recovery (%s)",
  async (action, label) => {
    autoSend.mockRejectedValueOnce(new ComputeHold(action));
    const before = draft();
    choose();
    expect(await start()).toBe(false);
    const feedback = status()!;
    expect(feedback.props.role).toBe("alert");
    const actions = nodes(feedback.props.children as ReactNode).filter(
      (node) => node.type === "button",
    );
    expect(actions).toHaveLength(1);
    expect(actions[0].props.children).toBe(label);
    click(actions[0]);
    if (action === "access")
      expect(props.onManageServices).toHaveBeenCalledOnce();
    if (action === "manual") expect(button(S.useAuto)).toBeDefined();
    expect(draft()).toBe(before);
    expect(props.onStarted).not.toHaveBeenCalled();
    expect(autoSend).toHaveBeenCalledOnce();
  },
);

afterEach(() => vi.restoreAllMocks());
function pendingPolicy() {
  const policy = {
    ready: false,
    locationEnabled: true,
    cwd: undefined as string | undefined,
  };
  vi.spyOn(workPolicy, "useWorkPolicy").mockImplementation(() => ({
    ...policy,
    enabled: () => policy.ready && policy.locationEnabled,
    retry: vi.fn(),
    legacyPaused: false,
    saving: false,
    error: null,
    set: vi.fn(),
    setLocation: vi.fn(),
  }));
  return policy;
}
it.each(["ready", "withdraw", "edit", "paused"] as const)(
  "waits for the canonical folder and consumes only the same draft once (%s)",
  async (action) => {
    const policy = pendingPolicy();
    choose();
    expect(await start()).toBe(false);
    const cancel = statusButton(S.withdraw)!;
    expect(cancel).toBeDefined();
    expect(composer().props.disabled).toBe(true);
    expect(autoSend).not.toHaveBeenCalled();
    if (action === "withdraw") click(cancel);
    if (action === "edit")
      composerDrafts.update("new", (input) => ({ ...input, text: "Updated" }));
    if (action === "paused") policy.locationEnabled = false;
    policy.ready = true;
    policy.cwd = "/canonical";
    const result = composer().props;
    expect(result.sendRequest).toBe(action === "ready" ? 1 : 0);
    expect(statusButton(S.withdraw)).toBeUndefined();
    expect(h.open).not.toHaveBeenCalled();
    if (action === "ready") {
      expect(await start()).toBe(true);
      expect(autoSend.mock.calls[0][0].cwd).toBe("/canonical");
    } else {
      policy.locationEnabled = true;
      expect(composer().props.sendRequest).toBe(0);
      expect(autoSend).not.toHaveBeenCalled();
    }
  },
);
it("prevents an expired withdrawal button from cancelling a later attempt", async () => {
  const policy = pendingPolicy();
  choose();
  await start();
  const stale = statusButton(S.withdraw)!;
  click(stale);
  expect(statusButton(S.withdraw)).toBeUndefined();
  await start();
  click(stale);
  expect(statusButton(S.withdraw)).toBeDefined();
  policy.ready = true;
  policy.cwd = "/canonical";
  expect(composer().props.sendRequest).toBe(1);
});
it("withdraws manual preparation before opening and keeps the draft", async () => {
  newConversationChoice.config = {};
  const before = draft();
  expect(await start()).toBe(false);
  click(statusButton(S.withdraw)!);
  expect(statusButton(S.withdraw)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(350);
  expect(h.open).not.toHaveBeenCalled();
  expect(draft()).toBe(before);
  expect(composer().props.sendRequest).toBe(0);
});
it("withdraws while waiting if the selected location is paused", async () => {
  const policy = pendingPolicy();
  policy.ready = true;
  policy.cwd = "/work";
  let fail!: (reason: unknown) => void;
  autoSend.mockImplementationOnce((input) => {
    input.onPhase?.("waiting");
    return new Promise((_done, reject) => {
      fail = reject;
    });
  });
  choose();
  const request = start();
  const pending = autoSend.mock.calls[0][0];
  policy.locationEnabled = false;
  render();
  expect(pending.signal.aborted).toBe(true);
  expect(pending.current()).toBe(false);
  expect(statusButton(S.withdraw)).toBeUndefined();
  expect(status()).toBeDefined();
  fail(new ComputeHold("access"));
  expect(await request).toBe(false);
  expect(props.onStarted).not.toHaveBeenCalled();
});

it("keeps following the active receipt when automatic access closes after the offer", async () => {
  let resolve!: (key: string) => void;
  autoSend.mockImplementationOnce((input) => {
    input.onPhase?.("confirming");
    return new Promise((done) => (resolve = done));
  });
  choose();
  const attempt = start();
  harness.enabled = false;
  for (const notify of harness.listeners) notify();
  await vi.advanceTimersByTimeAsync(0);
  expect(statusButton(S.withdraw)).toBeUndefined();
  expect(autoSend.mock.calls[0][0].signal.aborted).toBe(false);
  resolve("original");
  expect(await attempt).toBe(true);
  expect(props.onStarted).toHaveBeenCalledExactlyOnceWith("original");
  expect(button(S.useAuto)).toBeDefined();
  expect(autoSend).toHaveBeenCalledOnce();
});

it("leaves navigation with a separate editor if the original receipt wins before unmount", async () => {
  props.onRestoreDraft = vi.fn();
  props.onNewDraft = vi.fn();
  let resolve!: (key: string) => void;
  autoSend.mockImplementationOnce((input) => {
    input.onPhase?.("waiting");
    return new Promise((done) => (resolve = done));
  });
  choose();
  const attempt = start();
  const history = render().find((node) => node.type === PreservedDrafts)!;
  (history.props.onNewDraft as () => void)();
  resolve("original");
  await attempt;
  expect(props.onNewDraft).toHaveBeenCalledOnce();
  expect(props.onStarted).not.toHaveBeenCalled();
});

it.each(["unsent", "unknown"])(
  "opens an empty editor while keeping the original %s material on its own row",
  async (phase) => {
    const { draftPersistence } = await import("../runtime/drafts");
    const flush = vi
      .spyOn(draftPersistence, "flush")
      .mockResolvedValue(undefined);
    const open = vi.fn();
    const restore = vi.fn();
    const target = {
      agentId: "A",
      cwd: "/work",
      nativeSessionId: "prior-work",
    };
    composerDrafts.update("new", (draft) => ({
      ...draft,
      attachments: [
        {
          id: "picture",
          kind: "image",
          name: "chart.png",
          data: "AAAA",
          mimeType: "image/png",
        },
      ],
      ...(phase === "unknown" && {
        sendPending: true,
        pendingConversation: target,
      }),
    }));
    const original = composerDrafts.read("new");
    const before = new Set(composerDrafts.preserved().map(([key]) => key));
    try {
      const list = () => {
        h.cursor = 0;
        return nodes(PreservedDrafts({ onRestore: restore, onNewDraft: open }));
      };
      const separate = list().find(
        (node) => node.props.children === "另开空白稿",
      )!;
      expect(separate.props.disabled).toBe(false);
      await (separate.props.onClick as () => Promise<void>)();
      expect(open).toHaveBeenCalledOnce();
      expect(composerDrafts.hasContent("new")).toBe(false);
      const saved = composerDrafts
        .preserved()
        .filter(([key]) => !before.has(key));
      expect(saved).toHaveLength(1);
      expect(saved[0][1]).toMatchObject({
        ...original,
        savedChoice: { cwd: "/work", agentId: "A" },
      });
      const summary = list().find((node) => node.props.role === "status");
      if (phase === "unknown")
        expect(summary?.props.children).toContain("结果未知");
      else expect(summary).toBeUndefined();
      expect(restore).not.toHaveBeenCalled();
      expect(autoSend).not.toHaveBeenCalled();
      expect(h.open).not.toHaveBeenCalled();
    } finally {
      for (const [key] of composerDrafts.preserved()) {
        if (!before.has(key)) composerDrafts.clear(key);
      }
      flush.mockRestore();
    }
  },
);

it("shows an unconfirmed withdrawal on its automatic editor and still follows a late offer", async () => {
  const { PROMPT_ADMISSION } =
    await import("../runtime/prompt_admission_strings");
  let resolve!: (key: string) => void;
  autoSend.mockImplementationOnce((input) => {
    input.onPhase?.("waiting");
    return new Promise((done) => (resolve = done));
  });
  choose();
  const attempt = start();
  const input = autoSend.mock.calls[0][0];
  click(statusButton(S.withdraw)!);
  const message = () =>
    nodes(status()?.props.children as ReactNode).find(
      (node) => node.type === "span",
    )?.props.children;
  expect(message()).toBe(S.withdrawing);
  input.onPhase?.("unconfirmed");
  expect.soft(message()).toBe(PROMPT_ADMISSION.unconfirmed);
  expect.soft(status()?.props.role).toBe("alert");
  expect(statusButton(S.withdraw)).toBeUndefined();
  expect(await start()).toBe(false);
  input.onPhase?.("confirming");
  expect(message()).toBe(S.confirming);
  resolve("original");
  await attempt;
  expect(props.onStarted).toHaveBeenCalledExactlyOnceWith("original");
  expect(autoSend).toHaveBeenCalledOnce();
});

it.each(["same", "replaced", "moved"] as const)(
  "returns an asynchronous automatic decision to the original editor only (%s)",
  async (mode) => {
    const { WorkspaceDialog } = await import("./WorkspaceDialog");
    const { beginComposerPendingSend } =
      await import("./composer_pending_send");
    const { getComputeResources } = await import("../runtime/compute");
    const target = {
      pathId: "path",
      serviceId: "service",
      agentId: "A",
      model: "small",
      source: "single resource",
      serviceRevision: "current",
    };
    choose();
    const editor = {
      tagName: "TEXTAREA",
      isConnected: true,
      matches: () => false,
      closest: () => null,
      getClientRects: () => [{}],
      focus: vi.fn(),
    };
    let current = editor;
    const home = render().find(
      (node) => node.props.className === "empty-wrap",
    )!;
    (home.props.ref as { current: unknown }).current = {
      querySelector: () => current,
    };
    const body = {};
    const page = Object.assign(new EventTarget(), {
      activeElement: body,
      body,
      hasFocus: () => true,
      visibilityState: "visible",
      querySelector: () => null,
    });
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", page);
    vi.mocked(getComputeResources).mockResolvedValueOnce({
      revision: "current",
      automatic: true,
      serviceStates: [
        {
          serviceId: target.serviceId,
          serviceRevision: target.serviceRevision,
          paused: false,
        },
      ],
      scopes: [],
      paths: [
        {
          ...target,
          instanceId: "installed",
          pathRevision: "rev",
          paused: false,
          sourceVerified: true,
          sourceObservedAtMs: Date.now() - 100,
          sourceExpiresAtMs: Date.now() + 300000,
          access: "automatic",
          paid: "allow",
          external: "ask",
          available: false,
          priority: null,
        },
      ],
    });
    h.credentials.mockResolvedValue([
      {
        id: "service",
        label: "selected",
        models: ["small"],
        revision: "current",
        complete: true,
        deleting: false,
        endpoint: "https://service.example/v1",
      },
    ]);
    autoSend.mockImplementationOnce(async (send) => {
      const accepted = await send.confirm!(
        { ...target, permission: "external", cwd: send.cwd },
        send.signal,
      );
      if (!accepted) throw new ComputeHold("access");
      return "unexpected";
    });
    const release = beginComposerPendingSend("new");
    const attempt = start();
    await vi.advanceTimersByTimeAsync(0);
    const dialog = render().find((node) => node.type === WorkspaceDialog)!;
    expect(dialog).toBeDefined();
    expect
      .soft(
        (dialog.props.returnFocusRef as { current: unknown } | undefined)
          ?.current,
      )
      .toBe(editor);
    (dialog.props.onClose as () => void)();
    expect(await attempt).toBe(false);
    release();
    if (mode === "replaced") current = { ...editor };
    if (mode === "moved") page.activeElement = {};
    expect((dialog.props.returnFocusWhen as () => boolean)()).toBe(
      mode === "same",
    );
    expect(props.onStarted).not.toHaveBeenCalled();
  },
);
