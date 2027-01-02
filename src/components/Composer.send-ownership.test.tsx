import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";

type Slot = {
  value?: unknown;
  deps?: readonly unknown[];
  cleanup?: () => void;
};
type Lifetime = {
  slots: Slot[];
  cursor: number;
  effects: { slot: Slot; run: () => unknown }[];
};
const h = vi.hoisted(() => ({
  current: null as Lifetime | null,
  notices: [] as unknown[],
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const life = h.current!;
    const slot = (life.slots[life.cursor++] ??= {
      value: typeof initial === "function" ? initial() : initial,
    });
    return [
      slot.value,
      (next: unknown) => {
        slot.value = typeof next === "function" ? next(slot.value) : next;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const life = h.current!;
    return (life.slots[life.cursor++] ??= { value: { current: initial } })
      .value;
  },
  useLayoutEffect: () => {},
  useEffect: (run: () => unknown, deps?: readonly unknown[]) => {
    const life = h.current!;
    const index = life.cursor++;
    const previous = life.slots[index];
    if (
      !previous ||
      !deps ||
      deps.some((value, i) => !Object.is(value, previous.deps?.[i]))
    ) {
      const slot = { deps, cleanup: previous?.cleanup };
      life.slots[index] = slot;
      life.effects.push({ slot, run });
    }
  },
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
vi.mock("../runtime/browser_surface", () => ({
  useBrowserSurfaceBarrier: (requested: boolean) => requested,
}));
vi.mock("../runtime/work_policy", () => ({
  useWorkPolicy: () => ({ ready: true, enabled: () => true }),
}));
vi.mock("./useComposerFileDrop", () => ({
  useComposerFileDrop: () => ({ over: false, error: null }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class {},
}));
vi.mock("../runtime/ui_error", async (original) => {
  const actual = await original<typeof import("../runtime/ui_error")>();
  return {
    ...actual,
    toUiNotice: (...args: Parameters<typeof actual.toUiNotice>) => {
      // Observe the real catch after its cleanup. Keep actual feedback mapping.
      h.notices.push(args[0]);
      return actual.toUiNotice(...args);
    },
  };
});
import { invoke } from "@tauri-apps/api/core";
import { composerDrafts, draftPersistence } from "../runtime/drafts";
import {
  audioAttachment,
  audioCapture,
} from "../runtime/audio_input.test-support";
import { AUDIO_INPUT } from "../runtime/audio_input";
import { DOCUMENT_INPUT_STRINGS } from "../runtime/document_input_strings";
import { DRAFT_STRINGS, DraftSaveError } from "../runtime/draft_storage";
import { DraftAttachmentCheckError } from "../runtime/draft_attachments";
import { freshThreadState } from "../runtime/session_projection";
import { COMPOSER_CONTROLS } from "../runtime/composer_strings";
import { SENDING_STRINGS } from "../runtime/sending_strings";
import { STRINGS } from "../runtime/strings";
import { Composer } from "./Composer";
import { ErrorNotice } from "./ErrorNotice";
import { prepareBoundService } from "./Composer.consent.test-support";
import { threads } from "../runtime/sessions";
import { dispatchInput } from "../runtime/intent_input";

const mounts: { unmount: () => void }[] = [];
const keys = new Set<string>();
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function conversation(id: string) {
  const thread = freshThreadState(
    `owner:/fixture:${id}`,
    "owner",
    "/fixture",
    id,
  );
  thread.identity = "established";
  thread.openError = null;
  keys.add(`session:${thread.key}`);
  return thread;
}

// Existing ordinary routes without browser/prepared ownership unmount on
// navigation (App.tsx). Keep separate hook lifetimes and run real cleanup; the
// draft store, attachment preparation and Composer send callback remain real.
function mount(props: ComponentProps<typeof Composer>) {
  const life: Lifetime = { slots: [], cursor: 0, effects: [] };
  const render = (beforeEffects?: () => void) => {
    h.current = life;
    life.cursor = 0;
    let tree = Composer(props);
    beforeEffects?.();
    for (const effect of life.effects.splice(0)) {
      effect.slot.cleanup?.();
      const cleanup = effect.run();
      effect.slot.cleanup =
        typeof cleanup === "function" ? (cleanup as () => void) : undefined;
    }
    life.cursor = 0;
    tree = Composer(props);
    h.current = null;
    const elements: ReactElement<Record<string, unknown>>[] = [];
    const visit = (node: ReactNode) =>
      Children.forEach(node, (child) => {
        if (!isValidElement<Record<string, unknown>>(child)) return;
        elements.push(child);
        visit(child.props.children as ReactNode);
      });
    visit(tree);
    return elements;
  };
  const instance = {
    render,
    send() {
      const button = render().find(
        (node) => node.props["aria-label"] === STRINGS.composer.sendTitle,
      )!;
      expect(button.props.disabled).toBe(false);
      (button.props.onClick as () => void)();
    },
    unmount() {
      for (const slot of life.slots) {
        slot.cleanup?.();
        slot.cleanup = undefined;
      }
    },
  };
  mounts.push(instance);
  return instance;
}

beforeEach(() => {
  h.notices.length = 0;
  vi.spyOn(draftPersistence, "flush").mockResolvedValue();
  vi.spyOn(draftPersistence, "snapshot").mockReturnValue({
    ready: true,
    saving: false,
    error: null,
  });
  vi.mocked(invoke).mockReset();
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn(() => 0),
  );
});
afterEach(() => {
  mounts.splice(0).forEach((instance) => instance.unmount());
  keys.forEach((key) => composerDrafts.clear(key));
  keys.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("reports an unavailable one-shot send in its original composer and never retries it", async () => {
  const thread = conversation("blocked-request");
  const key = `session:${thread.key}`;
  composerDrafts.update(key, () => ({
    text: "Original draft",
    attachments: [],
  }));
  const input = composerDrafts.read(key);
  const props = {
    thread,
    imageEnabled: true,
    errorContextKey: "original source",
    onGoSettings: () => {},
    onSend: vi.fn().mockResolvedValue(undefined),
    sendRequest: 0,
  };
  const view = mount(props);
  const notes = () => view.render().map((node) => node.props.message);
  view.render();

  thread.configuring = true;
  props.sendRequest++;
  expect(notes()).toContain(SENDING_STRINGS.inputChanged);
  expect(composerDrafts.read(key)).toBe(input);
  expect(props.onSend).not.toHaveBeenCalled();

  thread.configuring = false;
  view.render();
  await new Promise(setImmediate);
  expect(props.onSend).not.toHaveBeenCalled();
  expect(composerDrafts.read(key)).toBe(input);

  props.errorContextKey = "replacement source";
  expect(notes()).not.toContain(SENDING_STRINGS.inputChanged);
});

it.each(["connection", "model", "lock", "same"])(
  "rechecks a prepared request when %s changes between render and its effect",
  async (change) => {
    const thread = conversation("prepared-effect");
    thread.identity = "draft";
    const choices = { model: "original" };
    thread.configCheck = { status: "ready", issues: [], current: { choices } };
    keys.add("new");
    composerDrafts.update("new", () => ({ text: "Original", attachments: [] }));
    const props = {
      thread,
      draftKey: "new",
      imageEnabled: true,
      onGoSettings: () => {},
      onSend: vi.fn().mockResolvedValue(undefined),
      sendRequest: 0,
    };
    const view = mount(props);
    view.render();
    props.sendRequest++;
    view.render(() => {
      if (change === "connection") thread.connectionId = "replacement";
      else if (change === "model") choices.model = "changed";
      else if (change === "lock") {
        const release = draftPersistence.acquireInteractionLock();
        release();
      } else thread.configCheck = structuredClone(thread.configCheck);
    });
    await new Promise(setImmediate);
    expect(props.onSend).toHaveBeenCalledTimes(change === "same" ? 1 : 0);
    if (change !== "same")
      expect(composerDrafts.read("new").text).toBe("Original");
  },
);

it("withdrawing a one-shot request never sends the next edit", async () => {
  const thread = conversation("withdrawn-request");
  const key = `session:${thread.key}`;
  composerDrafts.update(key, () => ({
    text: "Original draft",
    attachments: [],
  }));
  const props = {
    thread,
    imageEnabled: true,
    onGoSettings: () => {},
    onSend: vi.fn().mockResolvedValue(undefined),
    sendRequest: 1,
  };
  const view = mount(props);
  view.render();
  composerDrafts.update(key, () => ({ text: "Next draft", attachments: [] }));
  props.sendRequest = 0;
  view.render();
  await new Promise(setImmediate);
  expect(props.onSend).not.toHaveBeenCalled();
  expect(composerDrafts.read(key).text).toBe("Next draft");
  view.send();
  await vi.waitFor(() => expect(props.onSend).toHaveBeenCalledOnce());
  expect(props.onSend.mock.calls[0][0]).toEqual([
    { type: "text", text: "Next draft" },
  ]);
});

it("does not apply a one-shot send to a replacement composer owner", async () => {
  const original = conversation("original-request-owner");
  const replacement = conversation("replacement-request-owner");
  const key = `session:${replacement.key}`;
  composerDrafts.update(key, () => ({ text: "Other draft", attachments: [] }));
  const props = {
    thread: original,
    imageEnabled: true,
    onGoSettings: () => {},
    onSend: vi.fn().mockResolvedValue(undefined),
    sendRequest: 0,
  };
  const view = mount(props);
  view.render();

  props.thread = replacement;
  props.sendRequest++;
  expect(view.render().map((node) => node.props.message)).not.toContain(
    SENDING_STRINGS.inputChanged,
  );
  await new Promise(setImmediate);
  expect(props.onSend).not.toHaveBeenCalled();
  expect(composerDrafts.read(key).text).toBe("Other draft");
});

it.each(["draft edit", "maintenance lock"] as const)(
  "reports a direct send interrupted by a %s without sending automatically",
  async (interruption) => {
    const thread = conversation("interrupted-direct-send");
    const key = `session:${thread.key}`;
    composerDrafts.update(key, () => ({ text: "Original", attachments: [] }));
    const saved = deferred<void>();
    vi.mocked(draftPersistence.flush).mockReturnValueOnce(saved.promise);
    const onSend = vi.fn().mockResolvedValue(undefined);
    const view = mount({
      thread,
      imageEnabled: true,
      onGoSettings: () => {},
      onSend,
    });

    view.send();
    if (interruption === "draft edit") {
      composerDrafts.update(key, (draft) => ({ ...draft, text: "Edited" }));
    } else {
      const release = draftPersistence.acquireInteractionLock();
      release();
    }
    saved.resolve();
    await new Promise(setImmediate);

    expect(onSend).not.toHaveBeenCalled();
    expect(composerDrafts.read(key).text).toBe(
      interruption === "draft edit" ? "Edited" : "Original",
    );
    expect(view.render().map((node) => node.props.message)).toContain(
      SENDING_STRINGS.inputChanged,
    );
    await new Promise(setImmediate);
    expect(onSend).not.toHaveBeenCalled();
  },
);

it("keeps an interrupted send notice off a replacement draft in the same editor", async () => {
  const thread = conversation("replaced-direct-send");
  const key = `session:${thread.key}`;
  composerDrafts.update(key, () => ({ text: "Original", attachments: [] }));
  const saved = deferred<void>();
  vi.mocked(draftPersistence.flush).mockReturnValueOnce(saved.promise);
  const onSend = vi.fn().mockResolvedValue(undefined);
  const view = mount({
    thread,
    imageEnabled: true,
    onGoSettings: () => {},
    onSend,
  });

  view.send();
  composerDrafts.clear(key);
  composerDrafts.update(key, () => ({ text: "Replacement", attachments: [] }));
  view.render();
  saved.resolve();
  await new Promise(setImmediate);

  expect(onSend).not.toHaveBeenCalled();
  expect(composerDrafts.read(key).text).toBe("Replacement");
  expect(view.render().map((node) => node.props.message)).not.toContain(
    SENDING_STRINGS.inputChanged,
  );
});

it("does not dispatch a preflight retired by returning to the editor", async () => {
  const thread = conversation("review-before-dispatch");
  const key = `session:${thread.key}`;
  const originalSave = deferred<void>();
  const newAdmission = deferred<boolean>();
  let savingOriginal = false;
  vi.mocked(draftPersistence.flush).mockImplementation(() => {
    const draft = composerDrafts.read(key);
    if (!draft.sendPending || draft.text !== "Original input")
      return Promise.resolve();
    savingOriginal = true;
    return originalSave.promise;
  });
  const onSend = vi.fn(() => newAdmission.promise);
  const props = {
    thread,
    imageEnabled: true,
    onGoSettings: () => {},
    onSend,
  };
  composerDrafts.update(key, () => ({
    text: "Original input",
    attachments: [],
  }));

  const original = mount(props);
  original.send();
  await vi.waitFor(() => expect(savingOriginal).toBe(true));
  expect(onSend).not.toHaveBeenCalled();
  original.unmount();

  const current = mount(props);
  const reviewed = current
    .render()
    .find((node) => node.props.children === DRAFT_STRINGS.reviewed)!;
  (reviewed.props.onClick as () => void)();
  composerDrafts.update(key, (draft) => ({
    ...draft,
    text: "Replacement input",
  }));
  current.send();
  await vi.waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));

  originalSave.resolve();
  await new Promise(setImmediate);

  expect(onSend).toHaveBeenCalledExactlyOnceWith(
    [{ type: "text", text: "Replacement input" }],
    expect.objectContaining({ text: "Replacement input", sendPending: true }),
  );
  expect(composerDrafts.read(key)).toMatchObject({
    text: "Replacement input",
    sendPending: true,
  });
  newAdmission.resolve(true);
  await vi.waitFor(() => expect(composerDrafts.hasContent(key)).toBe(false));
});

it("only offers plain text entry and requires a person to submit a checked message", async () => {
  const thread = conversation("checked-text");
  thread.connectionId = "checked-connection";
  thread.conversationAccess = {
    kind: "zero-send",
    receipt: {
      accountVerified: true,
      provider: "openai",
      fileAccess: "read-only",
      toolNetwork: false,
      approval: "on-request",
      model: "gpt-6-astra",
      effort: "ultra",
    },
    shortText: { permit: "a".repeat(32) },
  };
  const key = `session:${thread.key}`;
  const onSend = vi.fn().mockResolvedValue(undefined);
  const props = {
    thread,
    imageEnabled: true,
    onGoSettings: () => {},
    onSend,
    sendRequest: 0,
  };
  const view = mount(props);
  const send = () =>
    view
      .render()
      .find((node) => node.props["aria-label"] === STRINGS.composer.sendTitle)!;
  composerDrafts.update(key, (draft) => ({
    ...draft,
    text: "/command",
    attachments: [],
  }));
  expect(send().props.disabled).toBe(true);
  composerDrafts.update(key, (draft) => ({
    ...draft,
    text: "Short question?",
  }));
  const labels = view.render().map((node) => node.props["aria-label"]);
  expect(labels).not.toContain(STRINGS.composer.addTitle);
  expect(labels).not.toContain(COMPOSER_CONTROLS.commandsTitle);
  props.sendRequest++;
  expect(send().props.disabled).toBe(false);
  expect(onSend).not.toHaveBeenCalled();
  view.send();
  await vi.waitFor(() =>
    expect(onSend).toHaveBeenCalledExactlyOnceWith(
      [{ type: "text", text: "Short question?" }],
      expect.objectContaining({ text: "Short question?", attachments: [] }),
    ),
  );
  delete thread.conversationAccess.shortText;
  composerDrafts.update(key, (draft) => ({
    ...draft,
    text: "Another question?",
  }));
  expect(send().props.disabled).toBe(true);
  expect(onSend).toHaveBeenCalledTimes(1);
});

it("an unmounted old attachment failure cannot release a remounted newer send or retain its already accepted text", async () => {
  const thread = conversation("remounted"),
    key = `session:${thread.key}`;
  const oldRead = deferred<null>(),
    admission = deferred<boolean>();
  const oldFailure = Object.freeze({ code: "unreadable" });
  const onSend = vi.fn<NonNullable<ComponentProps<typeof Composer>["onSend"]>>(
    () => admission.promise,
  );
  vi.mocked(invoke).mockImplementation(async (command, input) => {
    if (command === "settings_get") return null;
    expect(command).toBe("draft_attachment_check");
    return (input as { uri: string }).uri === "file:///fixture/old.txt"
      ? oldRead.promise
      : null;
  });
  const props = {
    thread,
    imageEnabled: false,
    embedContext: false,
    onGoSettings() {},
    onSend,
  };
  composerDrafts.update(key, () => ({
    text: "old text",
    attachments: [
      {
        id: "old",
        kind: "file",
        name: "old.txt",
        uri: "file:///fixture/old.txt",
      },
    ],
  }));
  const old = mount(props);
  old.send();
  await vi.waitFor(() =>
    expect(
      vi
        .mocked(invoke)
        .mock.calls.filter(([command]) => command === "draft_attachment_check"),
    ).toHaveLength(1),
  );
  old.unmount();
  const away = mount({ ...props, thread: conversation("away") });
  away.unmount();
  const newAttachment = {
    id: "new",
    kind: "file" as const,
    name: "new.txt",
    uri: "file:///fixture/new.txt",
  };
  composerDrafts.update(key, () => ({
    text: "new explicit input",
    attachments: [newAttachment],
  }));
  const current = mount(props);
  current.send();
  await vi.waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
  const owned = composerDrafts.read(key);
  expect(owned.sendPending).toBe(true);
  expect(onSend.mock.calls[0]![1]).toBe(owned);
  oldRead.reject(oldFailure);
  await vi.waitFor(() =>
    expect(
      h.notices.some((error) => error instanceof DraftAttachmentCheckError),
    ).toBe(true),
  );
  const afterOldFailure = composerDrafts.read(key);
  expect(afterOldFailure.text).toBe("new explicit input");
  expect(afterOldFailure.attachments).toEqual([newAttachment]);
  admission.resolve(true);
  await vi.waitFor(() =>
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1),
  );
  console.info(
    "COMPOSER_SEND_OWNER_OBSERVATION",
    JSON.stringify({
      oldNativeFailure: oldFailure,
      sameNewSnapshotAfterOldFailure: afterOldFailure === owned,
      pendingAfterOldFailure: afterOldFailure.sendPending,
      textAfterNewAccepted: composerDrafts.read(key).text,
      actualOnSendCalls: onSend.mock.calls.length,
    }),
  );
  expect.soft(afterOldFailure).toBe(owned);
  expect.soft(afterOldFailure.sendPending).toBe(true);
  expect(composerDrafts.hasContent(key)).toBe(false);
});

it("its own failed send releases its pending flag while preserving later text and attachments", async () => {
  const thread = conversation("own-failure"),
    key = `session:${thread.key}`;
  const admission = deferred<boolean>();
  const failure = new Error("controlled own submission failure");
  const onSend = vi.fn<NonNullable<ComponentProps<typeof Composer>["onSend"]>>(
    () => admission.promise,
  );
  const attachment = {
    id: "kept",
    kind: "file" as const,
    name: "keep.txt",
    uri: "file:///fixture/keep.txt",
  };
  vi.mocked(invoke).mockResolvedValue(null);
  composerDrafts.update(key, () => ({
    text: "initial",
    attachments: [attachment],
  }));
  const current = mount({
    thread,
    imageEnabled: false,
    embedContext: false,
    onGoSettings() {},
    onSend,
  });
  current.send();
  await vi.waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
  composerDrafts.update(key, (draft) => ({
    ...draft,
    text: "later local text",
  }));
  admission.reject(failure);
  await vi.waitFor(() => expect(h.notices).toContain(failure));
  expect(composerDrafts.read(key)).toMatchObject({
    text: "later local text",
    attachments: [attachment],
    sendPending: false,
  });
  expect(onSend).toHaveBeenCalledTimes(1);
});

it.each(["accepted", "rejected"] as const)(
  "a previously pending send's late %s result cannot release a replacement send after explicit review",
  async (outcome) => {
    const thread = conversation(`late-${outcome}`),
      key = `session:${thread.key}`;
    const oldAdmission = deferred<boolean>(),
      newAdmission = deferred<boolean>();
    const oldFailure = new Error("controlled old admission failure");
    const onSend = vi
      .fn<NonNullable<ComponentProps<typeof Composer>["onSend"]>>()
      .mockImplementationOnce(() => oldAdmission.promise)
      .mockImplementationOnce(() => newAdmission.promise);
    vi.mocked(invoke).mockResolvedValue(null);
    composerDrafts.update(key, () => ({
      text: "first explicit input",
      attachments: [],
    }));
    const props = {
      thread,
      imageEnabled: false,
      embedContext: false,
      onGoSettings() {},
      onSend,
    };
    const original = mount(props);
    original.send();
    await vi.waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(composerDrafts.read(key).sendPending).toBe(true);
    original.unmount();
    const away = mount({ ...props, thread: conversation(`away-${outcome}`) });
    away.unmount();
    const current = mount(props);
    const reviewed = current
      .render()
      .find((node) => node.props.children === DRAFT_STRINGS.reviewed)!;
    expect(reviewed).toBeDefined();
    (reviewed.props.onClick as () => void)();
    expect(composerDrafts.read(key).sendPending).toBe(false);
    expect(onSend).toHaveBeenCalledTimes(1);
    const attachment = {
      id: "replacement",
      kind: "file" as const,
      name: "replacement.txt",
      uri: "file:///fixture/replacement.txt",
    };
    composerDrafts.update(key, (draft) => ({
      ...draft,
      text: "replacement explicit input",
      attachments: [attachment],
    }));
    current.send();
    await vi.waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));
    const owned = composerDrafts.read(key);
    expect(onSend.mock.calls[1]![1]).toBe(owned);
    expect(owned.sendPending).toBe(true);
    if (outcome === "accepted") {
      oldAdmission.resolve(true);
      await vi.waitFor(() =>
        expect(requestAnimationFrame).toHaveBeenCalledTimes(1),
      );
    } else {
      oldAdmission.reject(oldFailure);
      await vi.waitFor(() => expect(h.notices).toContain(oldFailure));
    }
    const afterOld = composerDrafts.read(key);
    newAdmission.resolve(true);
    await vi.waitFor(() =>
      expect(requestAnimationFrame).toHaveBeenCalledTimes(
        outcome === "accepted" ? 2 : 1,
      ),
    );
    expect(afterOld).toBe(owned);
    expect(afterOld.sendPending).toBe(true);
    expect(afterOld.attachments).toEqual([attachment]);
    expect(afterOld.text).toBe("replacement explicit input");
    expect(composerDrafts.hasContent(key)).toBe(false);
    expect(onSend).toHaveBeenCalledTimes(2);
  },
);

it.each(["model", "thought_level", "same"] as const)(
  "keeps a prepared first message on its original settings while saving before attachment checks (%s)",
  async (field) => {
    const thread = conversation("new-config");
    thread.identity = "draft";
    const choices = { model: "original", thought_level: "high" };
    thread.configCheck = { status: "ready", issues: [], current: { choices } };
    keys.add("new");
    composerDrafts.update("new", () => ({ text: "Original", attachments: [] }));
    const saved = deferred<void>();
    vi.mocked(draftPersistence.flush).mockReturnValueOnce(saved.promise);
    const onSend = vi.fn().mockResolvedValue(undefined);
    const view = mount({
      thread,
      draftKey: "new",
      imageEnabled: true,
      onGoSettings: () => {},
      onSend,
    });
    view.send();
    expect(composerDrafts.read("new").sendPending).toBeFalsy();
    if (field !== "same") choices[field] = "changed";
    else thread.configCheck = structuredClone(thread.configCheck);
    saved.resolve();
    await new Promise(setImmediate);
    if (field === "same") {
      expect(onSend).toHaveBeenCalledOnce();
    } else {
      expect(onSend).not.toHaveBeenCalled();
      expect(composerDrafts.read("new").text).toBe("Original");
      expect(view.render().map((node) => node.props.message)).toContain(
        SENDING_STRINGS.inputChanged,
      );
      view.send();
      await new Promise(setImmediate);
      expect(onSend).toHaveBeenCalledOnce();
    }
  },
);

function locationAttachment() {
  return {
    id: "failed",
    name: "sample.txt",
    kind: "file" as const,
    uri: "file:///fixture/sample.txt",
    deliveryMode: "location" as const,
  };
}

it.each([
  "remove-after",
  "remove-before",
  "other-first",
  "same-path-new-id",
  "same-id-copy",
])(
  "keeps an unreadable file notice only for the failed attachment (%s)",
  async (action) => {
    const thread = conversation("remove-file");
    const key = `session:${thread.key}`;
    const file = locationAttachment();
    const other = {
      ...file,
      name: "other.txt",
      id: "other",
      uri: "file:///fixture/other.txt",
    };
    composerDrafts.update(key, () => ({
      text: "Keep editing",
      attachments: [other, file],
    }));
    const check = deferred<null>();
    vi.mocked(invoke).mockImplementation(async (command, args) =>
      command === "draft_attachment_check" &&
      (args as { uri: string }).uri === file.uri
        ? check.promise
        : null,
    );
    const onSend = vi.fn();
    const view = mount({
      thread,
      imageEnabled: false,
      embedContext: false,
      onGoSettings() {},
      onSend,
    });
    const alerted = () =>
      view
        .render()
        .some(({ props }) => props.message === DRAFT_STRINGS.attachmentFailed);
    const remove = (id: string) => {
      const files = view
        .render()
        .find(
          ({ props }) =>
            props.items && props.draftKey === key && props.onRemove,
        )!;
      (files.props.onRemove as (id: string) => void)(id);
    };
    view.send();
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("draft_attachment_check", {
        uri: file.uri,
        embed: false,
      }),
    );
    if (action === "remove-before") remove(file.id);
    check.reject({ code: "unreadable" });
    await vi.waitFor(() =>
      expect(
        h.notices.some((e) => e instanceof DraftAttachmentCheckError),
      ).toBe(true),
    );
    if (action !== "remove-before") {
      expect(alerted()).toBe(true);
      if (action === "other-first") {
        remove(other.id);
        expect(alerted()).toBe(true);
      }
      if (action === "same-id-copy") {
        composerDrafts.update(key, (draft) => ({
          ...draft,
          attachments: [other, { ...file }],
        }));
        expect(alerted()).toBe(false);
      }
      remove(file.id);
      if (action === "same-path-new-id") {
        composerDrafts.update(key, (draft) => ({
          ...draft,
          attachments: [{ ...file, id: "replacement" }],
        }));
      }
    }
    expect(
      composerDrafts.read(key).attachments.map((item) => item.id),
    ).not.toContain(file.id);
    expect(composerDrafts.read(key).text).toBe("Keep editing");
    expect(onSend).not.toHaveBeenCalled();
    expect(alerted()).toBe(false);
  },
);

it.each([
  "before leaving",
  "while away",
  "after return",
  "after retry",
  "older success",
])(
  "keeps an unreadable attachment notice with its original conversation (%s)",
  async (when) => {
    const thread = conversation("file-owner");
    const key = `session:${thread.key}`;
    const file = locationAttachment();
    const initial = { text: "Original", attachments: [file] };
    composerDrafts.update(key, () => initial);
    const first = deferred<null>();
    const retry = deferred<null>();
    let checks = 0;
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command !== "draft_attachment_check") return null;
      return ++checks === 1 ? first.promise : retry.promise;
    });
    const fail = async () => {
      first.reject({ code: "unreadable" });
      await new Promise(setImmediate);
    };
    const props = {
      thread,
      imageEnabled: false,
      embedContext: false,
      onGoSettings() {},
      onSend: vi.fn(),
    };
    const alerted = (view: ReturnType<typeof mount>) =>
      view
        .render()
        .some(({ props }) => props.message === DRAFT_STRINGS.attachmentFailed);
    const original = mount(props);
    original.send();
    await vi.waitFor(() => expect(checks).toBe(1));
    if (when === "before leaving") {
      await fail();
      expect(alerted(original)).toBe(true);
    }
    original.unmount();
    const other = mount({ ...props, thread: conversation("file-aside") });
    expect(alerted(other)).toBe(false);
    if (when === "while away") await fail();
    expect(alerted(other)).toBe(false);
    other.unmount();

    const returned = mount(props);
    if (when === "after return") {
      expect(alerted(returned)).toBe(false);
      await fail();
    }
    expect(composerDrafts.read(key)).toEqual(initial);
    expect(props.onSend).not.toHaveBeenCalled();
    if (when !== "after retry" && when !== "older success") {
      expect(alerted(returned)).toBe(true);
      composerDrafts.update(key, (draft) => ({ ...draft, text: "Edited" }));
      expect(alerted(returned)).toBe(true);
    }
    if (when === "while away") {
      const files = returned
        .render()
        .find((node) => node.props.draftKey === key && node.props.onRemove)!;
      (files.props.onRemove as (id: string) => void)(file.id);
      expect(alerted(returned)).toBe(false);
      composerDrafts.update(key, (draft) => ({
        ...draft,
        attachments: [{ ...file, id: "replacement" }],
      }));
      expect(alerted(returned)).toBe(false);
      expect(props.onSend).not.toHaveBeenCalled();
      return;
    }
    returned.send();
    await vi.waitFor(() => expect(checks).toBe(2));
    if (when === "older success") {
      retry.reject({ code: "unreadable" });
      await new Promise(setImmediate);
      expect(alerted(returned)).toBe(true);
      first.resolve(null);
      await new Promise(setImmediate);
      expect(props.onSend).not.toHaveBeenCalled();
      expect(composerDrafts.read(key)).toEqual(initial);
      expect(alerted(returned)).toBe(true);
      return;
    }
    if (when === "after retry") await fail();
    expect(alerted(returned)).toBe(false);
    retry.resolve(null);
    await new Promise(setImmediate);
    expect(props.onSend).toHaveBeenCalledOnce();
    expect(alerted(returned)).toBe(false);
  },
);

it.each([
  "before checks",
  "saving pending",
  "back before reply",
  "replaced",
] as const)(
  "returns a settings change notice only to the unsent draft (%s)",
  async (when) => {
    const thread = conversation("notice-owner");
    const key = `session:${thread.key}`;
    const current = {
      choices: [
        { id: "model", category: "model", type: "select", value: "old" },
      ],
    };
    thread.configCheck = { status: "ready", issues: [], current };
    const initial = { text: "Review draft", attachments: [] };
    composerDrafts.update(key, () => initial);
    const saved = deferred<void>();
    vi.mocked(draftPersistence.flush).mockImplementation(() =>
      when === "saving pending" && !composerDrafts.read(key).sendPending
        ? Promise.resolve()
        : saved.promise,
    );
    const props = {
      thread,
      imageEnabled: true,
      onGoSettings: () => {},
      onSend: vi.fn().mockResolvedValue(undefined),
    };
    const original = mount(props);
    original.send();
    if (when === "saving pending")
      await vi.waitFor(() =>
        expect(composerDrafts.read(key).sendPending).toBe(true),
      );
    current.choices[0].value = "new";
    original.unmount();
    const other = mount({ ...props, thread: conversation("aside") });
    const reason = STRINGS.repair.sendConfigChanged;
    const notes = (view: ReturnType<typeof mount>) =>
      view.render().map((n) => n.props.message);
    if (when === "replaced") composerDrafts.update(key, () => ({ ...initial }));
    const early = when === "back before reply" ? mount(props) : null;
    if (early) expect(notes(early)).not.toContain(reason);
    saved.resolve();
    await new Promise(setImmediate);
    expect(props.onSend).not.toHaveBeenCalled();
    expect(notes(other)).not.toContain(reason);
    expect(composerDrafts.read(key).text).toBe(initial.text);
    const returned = early ?? mount(props);
    if (when === "replaced") {
      expect(notes(returned)).not.toContain(reason);
      return;
    }
    expect(notes(returned)).toContain(reason);
    if (when === "saving pending") {
      composerDrafts.update(key, (draft) => ({ ...draft, text: "Next draft" }));
      expect(notes(returned)).not.toContain(reason);
    } else {
      returned.send();
      await new Promise(setImmediate);
      expect(props.onSend).toHaveBeenCalledOnce();
      expect(notes(returned)).not.toContain(reason);
    }
  },
);

function reviewedDocument() {
  const text = "Approved text";
  const source = {
    root: "/fixture",
    path: "/fixture/a.docx",
    resolvedPath: "/fixture/a.docx",
    name: "a.docx",
    size: 1000,
    sha256: "a".repeat(64),
    version: "opaque-version",
  };
  const documentText = {
    text,
    local: {
      schema: 1 as const,
      format: "docx" as const,
      selection: "read-visible-text" as const,
      source,
      textSha256: createHash("sha256").update(text).digest("hex"),
      utf8Bytes: Buffer.byteLength(text),
      partial: false,
      partialSelected: false,
      warnings: [{ code: "continuousLayout" as const, count: 1 }],
      imageReferences: 0,
    },
  };
  return {
    id: "doc",
    kind: "file" as const,
    uri: "file:///fixture/a.docx",
    name: source.name,
    deliveryMode: "text" as const,
    documentText,
  };
}
describe.each(["document", "audio"])("a changed %s", (kind) => {
  const audio = kind === "audio";
  const command = audio
    ? "draft_attachment_audio"
    : "file_delivery_check_revision";
  const warning = audio
    ? AUDIO_INPUT.changed
    : DOCUMENT_INPUT_STRINGS.fileChanged;
  it.each([
    "save away",
    "retry",
    "switch choice",
    "late failure",
    "old choice success",
    "old choice failure",
  ])(
    "keeps the first draft warning only through the matching approval save (%s)",
    async (action) => {
      const { createAudioInputTarget } =
        await import("../runtime/audio_input_draft");
      const { createDocumentInputTarget } =
        await import("../runtime/document_input_draft");
      const key = "new";
      keys.add(key);
      const file = audio ? audioAttachment() : reviewedDocument();
      composerDrafts.update(key, () => ({
        text: "First note",
        attachments: [file],
      }));
      const saved = vi
        .spyOn(draftPersistence, "isSaved")
        .mockReturnValue(false);
      const read = deferred<unknown>();
      vi.mocked(invoke).mockImplementation(async (request) =>
        request === command ? read.promise : null,
      );
      const props = {
        thread: null,
        draftKey: key,
        active: true,
        errorContextKey: "choice",
        imageEnabled: false,
        embedContext: true,
        audioEnabled: true,
        onGoSettings() {},
        onSend: vi.fn(),
      };
      const editor = mount(props);
      const shown = () =>
        editor.render().some((n) => n.props.message === warning);
      editor.send();
      await vi.waitFor(() =>
        expect(
          vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === command),
        ).toBe(true),
      );
      if (action === "late failure") {
        props.active = false;
        editor.render();
        props.active = true;
        editor.render();
      }
      if (action.startsWith("old choice")) {
        props.errorContextKey = "different";
        editor.render();
        props.errorContextKey = "choice";
        editor.render();
      }
      if (action === "old choice success")
        read.resolve(
          audio
            ? audioCapture()
            : { kind: "verified", file: file.documentText!.local!.source },
        );
      else if (audio) read.reject({ code: "changed" });
      else read.resolve({ kind: "changed" });
      await new Promise(setImmediate);
      expect(props.onSend).not.toHaveBeenCalled();
      if (action === "late failure" || action.startsWith("old choice")) {
        expect(composerDrafts.read(key).sendPending).toBeFalsy();
        expect(shown()).toBe(false);
        return;
      }
      expect(shown()).toBe(true);
      if (action === "switch choice") {
        props.errorContextKey = "different";
        expect(shown()).toBe(false);
        props.errorContextKey = "choice";
        expect(shown()).toBe(false);
        return;
      }
      const ok = audio
        ? createAudioInputTarget(key, file, () => true).apply(audioCapture())
        : createDocumentInputTarget(key, file, () => true).apply(
            reviewedDocument().documentText,
          );
      expect(ok).toBe(true);
      expect(shown()).toBe(true);
      if (action === "retry") {
        const writing = deferred<void>();
        vi.mocked(draftPersistence.flush).mockReturnValueOnce(writing.promise);
        editor.send();
        const pending = shown();
        vi.mocked(draftPersistence.snapshot).mockReturnValue({
          ready: true,
          saving: false,
          error: DRAFT_STRINGS.saveFailed,
        });
        writing.reject(
          new DraftSaveError(
            DRAFT_STRINGS.saveFailed,
            draftPersistence.revision(),
          ),
        );
        await new Promise(setImmediate);
        expect(pending).toBe(true);
        expect(shown()).toBe(true);
        vi.mocked(draftPersistence.snapshot).mockReturnValue({
          ready: true,
          saving: false,
          error: null,
        });
      }
      props.active = false;
      editor.render();
      saved.mockReturnValue(true);
      composerDrafts.update(key, (draft) => ({ ...draft, text: "Still here" }));
      props.active = true;
      expect(shown()).toBe(false);
      expect(props.onSend).not.toHaveBeenCalled();
    },
  );

  it.each(["shown", "during", "returned", "after retry"])(
    "keeps the source warning with the original draft through navigation (%s)",
    async (when) => {
      const thread = conversation("document-owner");
      const key = "session:" + thread.key;
      const file = audio ? audioAttachment() : reviewedDocument();
      const initial = { text: "Keep text", attachments: [file] };
      composerDrafts.update(key, () => initial);
      const first = deferred<unknown>();
      const second = deferred<unknown>();
      let checks = 0;
      vi.mocked(invoke).mockImplementation(async (request) => {
        if (request !== command) return null;
        return ++checks === 1 ? first.promise : second.promise;
      });
      const props = {
        thread,
        imageEnabled: false,
        embedContext: true,
        audioEnabled: true,
        onGoSettings() {},
        onSend: vi.fn(),
      };
      const shown = (view: ReturnType<typeof mount>) =>
        view.render().some((n) => n.props.message === warning);
      const fail = async () => {
        if (audio) first.reject({ code: "changed" });
        else first.resolve({ kind: "changed" });
        await new Promise(setImmediate);
      };
      const original = mount(props);
      original.send();
      await vi.waitFor(() => expect(checks).toBe(1));
      if (when === "shown") {
        await fail();
        expect(shown(original)).toBe(true);
      }
      original.unmount();
      const other = mount({ ...props, thread: conversation("document-other") });
      if (when === "during") await fail();
      expect(shown(other)).toBe(false);
      other.unmount();
      const returned = mount(props);
      if (when === "returned") await fail();
      expect(props.onSend).not.toHaveBeenCalled();
      expect(composerDrafts.read(key)).toBe(initial);
      if (when !== "after retry") {
        expect(shown(returned)).toBe(true);
        composerDrafts.update(key, (draft) => ({ ...draft, text: "Amended" }));
        expect(shown(returned)).toBe(true);
      }
      returned.send();
      await vi.waitFor(() => expect(checks).toBe(2));
      if (when === "after retry") await fail();
      expect(shown(returned)).toBe(false);
      second.resolve(
        audio
          ? audioCapture()
          : { kind: "verified", file: file.documentText!.local!.source },
      );
      await vi.waitFor(() => expect(props.onSend).toHaveBeenCalledOnce());
      expect(shown(returned)).toBe(false);
    },
  );
});

it.each(["edited", "rejected", "undo", "attachment", "late"])(
  "accepts one explicit edit while a first-send file check is still pending (%s)",
  async (outcome) => {
    vi.useFakeTimers();
    const old = deferred<null>();
    const retry = deferred<null>();
    const check = vi
      .fn()
      .mockReturnValueOnce(old.promise)
      .mockReturnValue(retry.promise);
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === "draft_attachment_check" ? check() : null,
    );
    const thread = conversation("edited");
    thread.identity = "draft";
    const onSend = vi.fn().mockResolvedValue(undefined);
    keys.add("new");
    const file = {
      id: "file",
      kind: "file" as const,
      name: "keep.txt",
      uri: "file:///fixture/keep.txt",
      deliveryMode: "location" as const,
    };
    composerDrafts.update("new", () => ({
      text: "Original",
      attachments: [file],
    }));
    const view = mount({
      thread,
      draftKey: "new",
      imageEnabled: false,
      onGoSettings() {},
      onSend,
    });
    try {
      view.send();
      await vi.advanceTimersByTimeAsync(0);
      view.send();
      const attachment =
        outcome === "attachment"
          ? {
              ...file,
              id: "second",
              name: "next.txt",
              uri: "file:///fixture/next.txt",
            }
          : file;
      const text =
        outcome === "undo" || outcome === "attachment" ? "Original" : "Edited";
      if (outcome === "undo")
        composerDrafts.update("new", (draft) => ({ ...draft, text: "Edited" }));
      composerDrafts.update("new", (draft) =>
        outcome === "attachment"
          ? { ...draft, attachments: [attachment] }
          : { ...draft, text },
      );
      view.render();
      await vi.advanceTimersByTimeAsync(0);
      expect(check).toHaveBeenCalledOnce();
      expect(onSend).not.toHaveBeenCalled();
      view.send();
      await vi.advanceTimersByTimeAsync(0);
      expect(check).toHaveBeenCalledTimes(2);
      if (outcome === "rejected") old.reject(new Error("old read failed"));
      else if (outcome !== "late") old.resolve(null);
      await vi.advanceTimersByTimeAsync(0);
      expect(onSend).not.toHaveBeenCalled();
      expect(composerDrafts.read("new")).toMatchObject({
        text,
        attachments: [attachment],
      });
      view.send();
      await vi.advanceTimersByTimeAsync(0);
      expect(check).toHaveBeenCalledTimes(2);
      retry.resolve(null);
      await vi.advanceTimersByTimeAsync(0);
      if (outcome === "late") {
        expect(onSend).toHaveBeenCalledOnce();
        composerDrafts.update("new", () => ({
          text: "Next draft",
          attachments: [],
        }));
        old.reject(new Error("late failure"));
        await vi.advanceTimersByTimeAsync(0);
        view.render();
        expect(h.notices).toEqual([]);
        expect(composerDrafts.read("new").text).toBe("Next draft");
        expect(composerDrafts.read("new").sendPending).toBeFalsy();
      }
      expect(onSend).toHaveBeenCalledExactlyOnceWith(
        [
          { type: "text", text },
          { type: "resource_link", name: attachment.name, uri: attachment.uri },
        ],
        expect.objectContaining({ text, attachments: [attachment] }),
      );
    } finally {
      old.resolve(null);
      retry.resolve(null);
      await vi.advanceTimersByTimeAsync(0);
      vi.useRealTimers();
    }
  },
);

it.each(["retry", "replace", "reconnect"])(
  "keeps a declined queue review on just its paused head (%s)",
  async (route) => {
    const thread = conversation("queued");
    prepareBoundService(thread, "existing");
    const draftKey = "session:" + thread.key;
    const head = [{ type: "text" as const, text: "held message" }];
    const following = [{ type: "text" as const, text: "another message" }];
    thread.queued.push(head, following);
    thread.queuePaused = "stopped";
    const resume = vi
      .spyOn(threads, "continueQueue")
      .mockImplementation(async (_key, target) => {
        expect(target!.head).toBe(head);
        expect(dispatchInput(head)).toEqual({ preparedIntent: "once" });
        thread.queued.shift();
        thread.queuePaused = null;
      });
    const edit = (text: string) =>
      composerDrafts.update(draftKey, () => ({ text, attachments: [] }));
    edit("unrelated input");
    const ui = mount({
      thread,
      draftKey,
      imageEnabled: false,
      onGoSettings: () => {},
      consentAgents: [
        {
          id: thread.agentId,
          name: "Agent A",
          status: "connected",
        } as import("../runtime/agents").AgentCardModel,
      ],
    });
    const review = async (choice: "allow" | "decline") => {
      const button = (label: string) =>
        ui.render().find(({ props }) => props.children === label);
      const next = button(STRINGS.repair.continueQueue)!;
      expect(next.props.disabled).toBe(false);
      (next.props.onClick as () => void)();
      const action = () => button(STRINGS.compute.once[choice]);
      await vi.waitFor(() => expect(action()).toBeDefined());
      (action()!.props.onClick as () => void)();
    };
    const notice = () =>
      ui
        .render()
        .some(
          ({ type, props }) =>
            type === ErrorNotice &&
            props.title === SENDING_STRINGS.queuedPosition(1) &&
            props.message === SENDING_STRINGS.reviewQueue,
        );
    await review("decline");
    await vi.waitFor(() => expect(notice()).toBe(true));
    expect(resume).not.toHaveBeenCalled();
    edit("edited independently");
    expect(notice()).toBe(true);
    if (route === "retry") {
      await review("allow");
      await vi.waitFor(() => expect(resume).toHaveBeenCalledTimes(1));
    } else if (route === "replace") thread.queued[0] = head.slice();
    else thread.connectionId = "new-connection";
    expect(notice()).toBe(false);
    expect(thread.queued.at(-1)).toBe(following);
    expect(composerDrafts.read(draftKey).text).toBe("edited independently");
    expect(h.notices).toHaveLength(0);
  },
);

it.each(["new", "existing", "cancel", "changed-policy"])(
  "asks for only the reviewed material before the %s manual send",
  async (route) => {
    const thread = conversation("bound");
    const fresh = route === "new";
    const draftKey = fresh ? "new" : "session:" + thread.key;
    keys.add(draftKey);
    prepareBoundService(thread, route);
    composerDrafts.update(draftKey, () => ({
      text: "approved message",
      attachments: [],
    }));
    const send = vi.fn(async (blocks: Parameters<typeof dispatchInput>[0]) => {
      expect(dispatchInput(blocks)).toEqual({ preparedIntent: "once" });
    });
    const props: ComponentProps<typeof Composer> = {
      thread,
      draftKey,
      onSend: send,
      onGoSettings: () => {},
      imageEnabled: false,
      consentAgents: [
        {
          id: thread.agentId,
          name: "Agent A",
          status: "connected",
        } as import("../runtime/agents").AgentCardModel,
      ],
    };
    const ui = mount(props);
    ui.send();
    const choice =
      STRINGS.compute.once[route === "cancel" ? "decline" : "allow"];
    const action = () =>
      ui.render().find(({ props }) => props.children === choice);
    await vi.waitFor(() => expect(action()).toBeDefined());
    expect(send).not.toHaveBeenCalled();
    (action()!.props.onClick as () => void)();
    await vi.waitFor(() =>
      expect(composerDrafts.read(draftKey).sendPending).toBeFalsy(),
    );
    expect(send).toHaveBeenCalledTimes(route === "cancel" ? 0 : 1);
    expect(composerDrafts.hasContent(draftKey)).toBe(route === "cancel");
    const calls = vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
    expect(
      calls.filter((cmd) => cmd === "compute_confirm_preparation"),
    ).toHaveLength(route === "cancel" ? 0 : 1);
  },
);
