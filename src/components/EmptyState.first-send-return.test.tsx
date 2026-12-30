import { expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import {
  composer,
  h,
  modelPicker,
  nodes,
  props,
  render,
  picker,
} from "./EmptyState.selection.test-harness";
import { DRAFT_STRINGS } from "../runtime/draft_storage";
import { DocumentComposerAttachments } from "./DocumentComposerAttachments";
import { Composer } from "./Composer";
import { NewConversationAgentDialog } from "./NewConversationPickers";
import { firstRelease } from "../runtime/first_release.test-support";
import { toAgentCard } from "../runtime/agents";
import { invoke } from "@tauri-apps/api/core";
import {
  composerDrafts,
  draftPersistence,
  newConversationChoice,
} from "../runtime/drafts";
import { freshThreadState } from "../runtime/session_projection";
import { beginComposerPendingSend } from "./composer_pending_send";
import { worktrees } from "../runtime/worktrees";
import { removalArchive } from "../runtime/worktree_remove.test-fixtures";
import { STRINGS } from "../runtime/strings";
import { observeAuthentication } from "../runtime/authentication";
import {
  allowAutomaticConnection,
  pauseAutomaticConnection,
} from "../runtime/connection_intent";
import * as sending from "../runtime/new_conversation";

vi.mock("../runtime/browser_surface", async (original) => ({
  ...(await original<typeof import("../runtime/browser_surface")>()),
  useBrowserSurfaceBarrier: (requested: boolean) => requested,
}));
vi.mock("./useDraftSelection", () => ({ useDraftSelection: () => {} }));
vi.mock("./useComposerFileDrop", () => ({
  useComposerFileDrop: () => ({ over: false, error: null }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class {},
}));

// Keep the prepared editor mounted when its route is hidden, as App does.
// EmptyState and Composer have separate hook lifetimes across these renders.
function mountEditor() {
  const slots: typeof h.slots = [];
  function render() {
    const view = composer();
    const parent = { slots: h.slots, effects: h.effects, cursor: h.cursor };
    Object.assign(h, { slots, effects: [], cursor: 0 });
    try {
      const tree = Composer(view.props as ComponentProps<typeof Composer>);
      for (const effect of h.effects.splice(0)) effect();
      return nodes(tree);
    } finally {
      Object.assign(h, parent);
    }
  }
  return {
    render,
    enter() {
      const area = render().find((node) => node.type === "textarea")!;
      expect(area.props.disabled).toBe(false);
      (area.props.onKeyDown as Function)({
        key: "Enter",
        nativeEvent: {},
        preventDefault() {},
      });
    },
    unmount: () => slots.forEach((slot) => slot.cleanup?.()),
  };
}

it.each(firstRelease)(
  "offers a prepared $registryId manually and enters the shared first send only for its own session",
  async ({ id }) => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    h.enabled = true;
    newConversationChoice.agentId = null;
    newConversationChoice.config = {};
    props.agents = firstRelease.map(({ id, registryId }) => {
      h.selections.set(id, { service: null, config: {} });
      return toAgentCard(
        {
          agentId: id,
          registryId,
          displayName: registryId,
          description: "",
          firstBatchVisible: true,
          installLaunch: null,
          discovered: null,
          registered: {
            id,
            name: registryId,
            source: "registry",
            command: "fixture",
            args: [],
            env: [],
            version: null,
            handshake: null,
            createdAt: 0,
            updatedAt: 0,
          },
          registryVersion: null,
          installable: true,
        },
        undefined,
      );
    });
    const state = freshThreadState("picked-" + id, id, "/work", "native-" + id);
    h.live = state;
    h.open.mockResolvedValue(state);
    const flush = vi.spyOn(draftPersistence, "flush").mockResolvedValue();
    const dispatch = vi
      .spyOn(sending, "sendNewConversation")
      .mockResolvedValue();
    const editor = mountEditor();
    try {
      const dialog = picker().props as ComponentProps<
        typeof NewConversationAgentDialog
      >;
      const parent = { slots: h.slots, effects: h.effects, cursor: h.cursor };
      Object.assign(h, { slots: [], effects: [], cursor: 0 });
      try {
        const rows = nodes(NewConversationAgentDialog(dialog)).filter(
          (row) => row.props["aria-pressed"] !== undefined,
        );
        expect(rows.map((row) => row.key)).toEqual(
          firstRelease.map((row) => row.id),
        );
        (rows.find((row) => row.key === id)!.props.onClick as () => void)();
      } finally {
        Object.assign(h, parent);
      }
      editor.render();
      await vi.advanceTimersByTimeAsync(300);
      expect(h.open).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ agentId: id, cwd: state.cwd, service: null }),
      );
      expect(newConversationChoice.agentId).toBe(id);
      expect(dispatch).not.toHaveBeenCalled();
      expect(composer().props.thread).toBe(state);
      editor.enter();
      await vi.advanceTimersByTimeAsync(300);
      expect(dispatch).toHaveBeenCalledExactlyOnceWith(
        state.key,
        [{ type: "text", text: "Keep my draft" }],
        expect.objectContaining({ state }),
      );
    } finally {
      editor.unmount();
      dispatch.mockRestore();
      flush.mockRestore();
    }
  },
);

it.each([
  "stay",
  "return",
  "before-picker",
  "initial-disconnect",
  "prepared-disconnect",
  "late-folder",
  "reconnect",
  "reselect",
  "reauthenticate",
  "resubmit",
  "removed",
  "current-failure",
])(
  "keeps first-send intent only across uninterrupted attachment and preparation checks (%s)",
  async (route) => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    h.enabled = true;
    props.active = true;
    newConversationChoice.cwd = null;
    h.chooseDirectory.mockResolvedValue("/picked-project");
    const state = freshThreadState("picked", "A", "/picked-project", "native");
    state.configOptions = [
      { id: "model", currentValue: "current-A" },
      { id: "reasoning", currentValue: "ultra" },
    ].map(({ id, currentValue }) => ({
      id,
      name: id,
      type: "select",
      currentValue,
      options: [{ value: currentValue, name: currentValue }],
    }));
    h.live = state;
    h.open.mockResolvedValue(state);
    const attachment = {
      id: "file",
      kind: "file" as const,
      name: "keep.txt",
      uri: "file:///fixture/keep.txt",
      deliveryMode: "location" as const,
    };
    const input = { text: "Keep my draft", attachments: [attachment] };
    composerDrafts.update("new", () => input);
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    let finishRetry!: () => void;
    const retry = new Promise<void>((resolve) => (finishRetry = resolve));
    const beforePick =
      route === "before-picker" || route === "initial-disconnect";
    if (route === "late-folder")
      h.chooseDirectory.mockReturnValueOnce(pending.then(() => state.cwd));
    const checks: string[] = [];
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "draft_attachment_check") {
        checks.push(h.open.mock.calls.length ? "prepared" : "initial");
        if (checks.length === (beforePick ? 1 : 2)) {
          await pending;
          if (route === "removed" || route === "current-failure")
            throw { code: "unreadable" };
        } else if (route === "resubmit" && checks.length === 3) {
          await retry;
        }
      }
      return null;
    });
    const pendingWrites: boolean[] = [];
    const flush = vi
      .spyOn(draftPersistence, "flush")
      .mockImplementation(async () => {
        pendingWrites.push(Boolean(composerDrafts.read("new").sendPending));
      });
    const dispatch = vi
      .spyOn(sending, "sendNewConversation")
      .mockResolvedValue();
    const editor = mountEditor();
    try {
      editor.enter();
      await vi.advanceTimersByTimeAsync(0);
      if (beforePick || route === "late-folder") {
        expect(checks).toEqual(["initial"]);
        const picking = route === "late-folder";
        expect(h.chooseDirectory).toHaveBeenCalledTimes(picking ? 1 : 0);
        if (route === "before-picker") {
          props.active = false;
          editor.render();
          props.active = true;
        } else {
          pauseAutomaticConnection("A");
          editor.render();
          allowAutomaticConnection("A");
        }
        editor.render();
        pendingWrites.length = 0;
        release();
        await vi.advanceTimersByTimeAsync(300);
        expect(pendingWrites).not.toContain(true);
        expect(h.chooseDirectory).toHaveBeenCalledTimes(picking ? 1 : 0);
        editor.render();
        await vi.advanceTimersByTimeAsync(300);
        expect(newConversationChoice.cwd).toBeNull();
        expect(h.open).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
        expect(composerDrafts.read("new")).toMatchObject(input);
        expect(composerDrafts.read("new").sendPending).toBeFalsy();
        return;
      }
      expect(h.chooseDirectory).toHaveBeenCalledOnce();
      editor.render();
      if (
        route === "reconnect" ||
        route === "reselect" ||
        route === "reauthenticate"
      ) {
        if (route === "reauthenticate") {
          observeAuthentication("A", state.cwd, "AUTH_REQUIRED");
          try {
            expect(composer().props.disabled).toBe(true);
          } finally {
            observeAuthentication("A", state.cwd);
          }
        } else {
          pauseAutomaticConnection("A");
          expect(composer().props.disabled).toBe(true);
          if (route === "reselect") {
            (picker().props.onPick as (id: string) => void)("A");
          } else {
            const retry = render().find(
              (node) =>
                node.type === "button" &&
                node.props.children === STRINGS.service.retry,
            )!;
            (retry.props.onClick as () => void)();
          }
        }
        release();
        editor.render();
        await vi.advanceTimersByTimeAsync(300);
        editor.render();
        await vi.advanceTimersByTimeAsync(300);
        expect(h.open).toHaveBeenCalledOnce();
        expect(dispatch).not.toHaveBeenCalled();
        expect(checks).toEqual(["initial"]);
        expect(composerDrafts.read("new")).toMatchObject(input);
        expect(composerDrafts.read("new").sendPending).toBeFalsy();
        expect(composerDrafts.read("new").pendingConversation).toBeUndefined();
        editor.enter();
        await vi.advanceTimersByTimeAsync(300);
        expect(dispatch).toHaveBeenCalledExactlyOnceWith(
          state.key,
          [
            { type: "text", text: input.text },
            {
              type: "resource_link",
              name: attachment.name,
              uri: attachment.uri,
            },
          ],
          expect.objectContaining({ state }),
        );
        return;
      }
      editor.render();
      await vi.advanceTimersByTimeAsync(300);
      editor.render();
      await vi.advanceTimersByTimeAsync(0);
      expect(h.open).toHaveBeenCalledOnce();
      expect(checks).toEqual(["initial", "prepared"]);
      expect(dispatch).not.toHaveBeenCalled();
      if (route === "prepared-disconnect") {
        pauseAutomaticConnection("A");
        editor.render();
        allowAutomaticConnection("A");
      } else if (route !== "stay" && route !== "current-failure") {
        props.active = false;
        editor.render();
        props.active = true;
      }
      editor.render();
      await vi.advanceTimersByTimeAsync(321);
      editor.render();
      expect(composer().props.disabled).toBe(false);
      if (route === "removed") {
        const chips = editor
          .render()
          .find((node) => node.type === DocumentComposerAttachments)!;
        (chips.props.onRemove as (id: string) => void)(attachment.id);
        editor.render();
        expect(composerDrafts.read("new").attachments).toHaveLength(0);
      }
      if (route === "resubmit") {
        editor.enter();
        await vi.advanceTimersByTimeAsync(0);
        expect(checks).toEqual(["initial", "prepared", "prepared"]);
      }
      pendingWrites.length = 0;
      release();
      await vi.advanceTimersByTimeAsync(300);
      if (route === "removed" || route === "current-failure") {
        expect(dispatch).not.toHaveBeenCalled();
        const messages = editor.render().map((node) => node.props.message);
        expect(messages.includes(DRAFT_STRINGS.attachmentFailed)).toBe(
          route === "current-failure",
        );
        return;
      }
      if (route === "resubmit") {
        expect(dispatch).not.toHaveBeenCalled();
        // Finishing the old check must not unlock a second concurrent retry.
        editor.enter();
        await vi.advanceTimersByTimeAsync(0);
        expect(checks).toHaveLength(3);
        finishRetry();
        await vi.advanceTimersByTimeAsync(300);
      }
      if (route === "return" || route === "prepared-disconnect") {
        expect(dispatch).not.toHaveBeenCalled();
        expect(props.onStarted).not.toHaveBeenCalled();
        expect(pendingWrites).not.toContain(true);
        expect(composerDrafts.read("new")).toMatchObject(input);
        expect(composerDrafts.read("new").sendPending).toBeFalsy();
        expect(composerDrafts.read("new").pendingConversation).toBeUndefined();
        editor.enter();
        await vi.advanceTimersByTimeAsync(300);
      }
      expect(dispatch).toHaveBeenCalledExactlyOnceWith(
        state.key,
        [
          { type: "text", text: input.text },
          { type: "resource_link", name: attachment.name, uri: attachment.uri },
        ],
        expect.objectContaining({ state }),
      );
      expect(props.onStarted).toHaveBeenCalledExactlyOnceWith(state.key);
    } finally {
      release();
      finishRetry();
      editor.unmount();
      dispatch.mockRestore();
      flush.mockRestore();
    }
  },
);

function serviceDraft(cwd: string) {
  const service = { id: "fixture", revision: "r1", model: "current-A" };
  const config = { model: service.model, reasoning: "ultra" };
  h.selections.set("A", { service, config });
  const state = freshThreadState("picked", "A", cwd, "native");
  state.service = { ...service, fingerprint: "fixture-service" };
  state.serviceModelValue = service.model;
  state.serviceContext = JSON.stringify(service);
  state.configOptions = Object.entries(config).map(([id, currentValue]) => ({
    id,
    name: id,
    type: "select",
    currentValue,
    options: [{ value: currentValue, name: currentValue }],
  }));
  h.live = state;
  h.open.mockResolvedValue(state);
  return { service, config, state };
}

it.each(["before open", "restoring settings"])(
  "ignores a stale service refusal after re-preparing the same choice (%s)",
  async (stage) => {
    vi.useFakeTimers();
    h.enabled = true;
    props.active = true;
    const cwd = "/picked-project";
    const { service, config, state } = serviceDraft(cwd);
    Object.assign(newConversationChoice, { cwd, service, config });
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    let waiting = false;
    let armed = false;
    h.credentials.mockImplementation(async () => {
      if (
        armed &&
        !waiting &&
        Boolean(h.open.mock.calls.length) === (stage === "restoring settings")
      ) {
        waiting = true;
        await pending;
        return [];
      }
      return [
        {
          ...service,
          apiType: "responses",
          complete: true,
          deleting: false,
          models: [service.model],
        },
      ];
    });
    composer();
    await vi.advanceTimersByTimeAsync(0);
    const input = composerDrafts.read("new");
    try {
      modelPicker();
      armed = true;
      await vi.advanceTimersByTimeAsync(300);
      expect(waiting).toBe(true);
      expect(h.open).toHaveBeenCalledTimes(stage === "before open" ? 0 : 1);
      props.active = false;
      composer();
      props.active = true;
      composer();
      modelPicker();
      await vi.advanceTimersByTimeAsync(300);
      expect(h.open).toHaveBeenCalledTimes(stage === "before open" ? 1 : 2);
      expect(composer().props.thread).toBe(state);
      expect(newConversationChoice.reviewRequired).toBeFalsy();
      release();
      await vi.advanceTimersByTimeAsync(300);
      expect(newConversationChoice.reviewRequired).toBeFalsy();
      expect(composer().props.thread).toBe(state);
      expect(newConversationChoice.service).toEqual(service);
      expect(composerDrafts.read("new")).toBe(input);
      expect(props.onStarted).not.toHaveBeenCalled();
    } finally {
      release();
    }
  },
);

it.each([
  "stay",
  "undo before target",
  "return",
  "retry",
  "obsolete",
  "invalid-retry",
  "service-disconnect",
  "service-failed",
  "service-unavailable",
  "after-handoff",
  "invalid-after",
])(
  "checks first-send ownership when checking the same service (%s)",
  async (route) => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    h.enabled = true;
    props.active = true;
    const cwd = "/picked-project";
    const handed = route === "after-handoff" || route === "invalid-after";
    const { service, config, state } = serviceDraft(cwd);
    Object.assign(newConversationChoice, { cwd: null, service, config });
    h.chooseDirectory.mockResolvedValue(cwd);
    const input = composerDrafts.read("new");
    let release!: () => void;
    const pending = new Promise<void>((resolve) => (release = resolve));
    let waiting = false;
    h.credentials.mockImplementation(async () => {
      const draft = composerDrafts.read("new");
      // Skip selection, opening and configuration reads. Pause only the
      // check immediately before or after rememberPendingConversation.
      if (
        !waiting &&
        h.open.mock.calls.length &&
        draft.sendPending &&
        Boolean(draft.pendingConversation) === handed
      ) {
        waiting = true;
        await pending;
        if (route === "obsolete" || route === "invalid-after") return [];
      } else if (waiting && route === "invalid-retry" && draft.sendPending) {
        return [];
      }
      return [
        {
          ...service,
          apiType: "responses",
          complete: true,
          deleting: false,
          models: [service.model],
        },
      ];
    });
    const flush = vi.spyOn(draftPersistence, "flush").mockResolvedValue();
    const dispatch = vi
      .spyOn(sending, "sendNewConversation")
      .mockResolvedValue();
    const editor = mountEditor();
    try {
      editor.render();
      await vi.advanceTimersByTimeAsync(0);
      editor.enter();
      await vi.advanceTimersByTimeAsync(0);
      expect(h.chooseDirectory).toHaveBeenCalledOnce();
      editor.render();
      await vi.advanceTimersByTimeAsync(300);
      editor.render();
      await vi.advanceTimersByTimeAsync(0);
      expect(h.open).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          cwd,
          service,
          serviceRevision: service.revision,
        }),
      );
      expect(h.setConfig).not.toHaveBeenCalled();
      expect(waiting).toBe(true);
      expect(Boolean(composerDrafts.read("new").pendingConversation)).toBe(
        handed,
      );
      expect(dispatch).not.toHaveBeenCalled();
      const serviceFailure =
        route === "service-failed" || route === "service-unavailable";
      if (serviceFailure) {
        if (route === "service-failed")
          h.credentials.mockRejectedValueOnce(new Error("fixture"));
        else h.credentials.mockResolvedValueOnce([]);
        for (const listener of h.credentialListeners) listener();
        await vi.advanceTimersByTimeAsync(0);
        editor.render();
        expect(composer().props.disabled).toBe(true);
        for (const listener of h.credentialListeners) listener();
        await vi.advanceTimersByTimeAsync(0);
      } else if (route === "service-disconnect") {
        pauseAutomaticConnection("A");
        editor.render();
        allowAutomaticConnection("A");
      } else if (route === "undo before target") {
        for (const value of [input.text + "!", input.text]) {
          const area = editor
            .render()
            .find((node) => node.type === "textarea")!;
          expect(area.props.disabled).toBe(false);
          (area.props.onChange as Function)({ target: { value } });
          expect(composerDrafts.read("new").text).toBe(value);
        }
        expect(composerDrafts.read("new").sendPending).toBe(true);
        expect(composerDrafts.read("new").pendingConversation).toBeUndefined();
      } else if (route !== "stay") {
        props.active = false;
        editor.render();
        props.active = true;
      }
      editor.render();
      await vi.advanceTimersByTimeAsync(321);
      editor.render();
      expect(newConversationChoice.service).toEqual(service);
      expect(newConversationChoice.config).toEqual(config);
      if (
        route === "retry" ||
        route === "obsolete" ||
        route === "invalid-retry"
      ) {
        expect(dispatch).not.toHaveBeenCalled();
        expect(composerDrafts.read("new")).toMatchObject(input);
        expect(composerDrafts.read("new").pendingConversation).toBeUndefined();
        editor.enter();
        await vi.advanceTimersByTimeAsync(300);
        expect(dispatch).toHaveBeenCalledTimes(
          route === "invalid-retry" ? 0 : 1,
        );
      } else if (handed) {
        expect(composerDrafts.read("new").sendPending).toBe(true);
        expect(composerDrafts.read("new").pendingConversation).toBeDefined();
        editor.enter();
        await vi.advanceTimersByTimeAsync(300);
        expect(dispatch).not.toHaveBeenCalled();
      }
      release();
      await vi.advanceTimersByTimeAsync(300);
      if (route === "invalid-retry" || route === "invalid-after") {
        expect(newConversationChoice.reviewRequired).toBe(true);
        expect(dispatch).not.toHaveBeenCalled();
        expect(props.onStarted).not.toHaveBeenCalled();
        expect(composerDrafts.read("new")).toMatchObject(input);
        expect(composerDrafts.read("new").pendingConversation).toBeUndefined();
        expect(composerDrafts.read("new").sendPending).toBeFalsy();
        return;
      }
      expect(newConversationChoice.reviewRequired).toBeFalsy();
      if (
        route === "return" ||
        route === "service-disconnect" ||
        serviceFailure
      ) {
        expect(dispatch).not.toHaveBeenCalled();
        expect(props.onStarted).not.toHaveBeenCalled();
        expect(composerDrafts.read("new")).toMatchObject(input);
        expect(composerDrafts.read("new").sendPending).toBeFalsy();
        expect(composerDrafts.read("new").pendingConversation).toBeUndefined();
        editor.enter();
        await vi.advanceTimersByTimeAsync(300);
      }
      expect(dispatch).toHaveBeenCalledExactlyOnceWith(
        state.key,
        [{ type: "text", text: input.text }],
        expect.objectContaining({ state }),
      );
      expect(props.onStarted).toHaveBeenCalledExactlyOnceWith(state.key);
      if (route === "stay" || route === "undo before target")
        expect(composerDrafts.hasContent("new")).toBe(false);
    } finally {
      release();
      editor.unmount();
      dispatch.mockRestore();
      flush.mockRestore();
    }
  },
);

it.each(["empty", "retry", "restored", "edit", "return", "operation", "lock"])(
  "waits for the first folder catalogue without reviving a cancelled send (%s)",
  async (route) => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    h.enabled = true;
    props.active = true;
    const cwd = "/picked-project";
    newConversationChoice.cwd = null;
    h.chooseDirectory.mockResolvedValue(cwd);
    const state = freshThreadState("picked", "A", cwd, "native");
    state.configOptions = Object.entries({
      model: "current-A",
      reasoning: "ultra",
    }).map(([id, currentValue]) => ({
      id,
      name: id,
      type: "select",
      currentValue,
      options: [{ value: currentValue, name: currentValue }],
    }));
    h.live = state;
    h.open.mockResolvedValue(state);
    const original = composerDrafts.read("new");
    const ready = worktrees.snapshot();
    const catalogue = vi.spyOn(worktrees, "snapshot").mockReturnValue({
      ...ready,
      ready: false,
      operationId: route === "operation" ? "rechecking" : null,
    });
    const flush = vi.spyOn(draftPersistence, "flush").mockResolvedValue();
    const dispatch = vi
      .spyOn(sending, "sendNewConversation")
      .mockResolvedValue();
    const editor = mountEditor();
    try {
      editor.enter();
      await vi.advanceTimersByTimeAsync(0);
      expect(h.chooseDirectory).toHaveBeenCalledOnce();
      editor.render();
      catalogue.mockReturnValue({ ...worktrees.snapshot(), loading: true });
      editor.render();
      await vi.advanceTimersByTimeAsync(600);
      expect(h.open).not.toHaveBeenCalled();
      expect(dispatch).not.toHaveBeenCalled();
      if (route === "return") {
        props.active = false;
        editor.render();
        props.active = true;
      }
      if (route === "lock") {
        const release = draftPersistence.acquireInteractionLock();
        release();
      }
      if (route === "edit")
        composerDrafts.update("new", (draft) => ({
          ...draft,
          text: "Later draft",
        }));
      if (route === "retry")
        catalogue.mockReturnValue({
          ...ready,
          ready: false,
          error: "load failed",
        });
      if (route === "restored")
        catalogue.mockReturnValue({
          ...ready,
          archives: [{ ...removalArchive, originalPath: cwd }],
        });
      editor.render();
      await vi.advanceTimersByTimeAsync(300);
      expect(h.open).not.toHaveBeenCalled();
      if (route === "retry") {
        catalogue.mockReturnValue({ ...ready, ready: false, loading: true });
        editor.render();
      }
      catalogue.mockReturnValue(ready);
      editor.render();
      await vi.advanceTimersByTimeAsync(300);
      editor.render();
      await vi.advanceTimersByTimeAsync(300);
      if (route !== "empty") {
        expect(dispatch).not.toHaveBeenCalled();
        expect(composerDrafts.read("new").text).toBe(
          route === "edit" ? "Later draft" : original.text,
        );
        return;
      }
      expect(h.open).toHaveBeenCalledOnce();
      expect(dispatch).toHaveBeenCalledExactlyOnceWith(
        state.key,
        [{ type: "text", text: original.text }],
        expect.objectContaining({ state }),
      );
    } finally {
      editor.unmount();
      dispatch.mockRestore();
      flush.mockRestore();
      catalogue.mockRestore();
    }
  },
);

it.each(["same", "batched", "edited", "left"])(
  "manually retrying before preparation survives the pending-save render (%s)",
  async (route) => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    h.enabled = true;
    props.active = true;
    newConversationChoice.config = {};
    h.selections.set("A", { service: null, config: {} });
    const state = freshThreadState("retry", "A", "/work", "native");
    h.live = state;
    h.open.mockResolvedValue(state);
    const editor = mountEditor();
    const flush = vi.spyOn(draftPersistence, "flush").mockResolvedValue();
    const dispatch = vi
      .spyOn(sending, "sendNewConversation")
      .mockResolvedValue();
    try {
      editor.render();
      await vi.advanceTimersByTimeAsync(1);
      const initial = composer();
      expect(initial.props.disabled).toBe(false);
      const release = beginComposerPendingSend("new");
      const submitted = composerDrafts.read("new");
      const submit = (route === "batched" ? initial : composer()).props
        .onSend as NonNullable<ComponentProps<typeof Composer>["onSend"]>;
      expect(
        await submit([{ type: "text", text: submitted.text }], submitted),
      ).toBe(false);
      // The editor can render before its transient save flag is released.
      if (route !== "batched") editor.render();
      expect(release()).toBe(true);
      if (route === "edited")
        composerDrafts.update("new", (d) => ({ ...d, text: "New text" }));
      if (route === "left") {
        props.active = false;
        editor.render();
        props.active = true;
      }
      editor.render();
      await vi.advanceTimersByTimeAsync(300);
      editor.render();
      await vi.advanceTimersByTimeAsync(300);
      if (route === "edited" || route === "left") {
        expect(dispatch).not.toHaveBeenCalled();
        expect(composerDrafts.read("new").text).toBe(
          route === "edited" ? "New text" : submitted.text,
        );
        return;
      }
      expect(h.open).toHaveBeenCalledOnce();
      expect(dispatch).toHaveBeenCalledExactlyOnceWith(
        state.key,
        [{ type: "text", text: submitted.text }],
        expect.objectContaining({ state }),
      );
    } finally {
      editor.unmount();
      dispatch.mockRestore();
      flush.mockRestore();
    }
  },
);

it("does not send an unprepared submission through a model picked during its file check", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", () => 0);
  h.enabled = true;
  props.active = true;
  newConversationChoice.config = {};
  h.selections.set("A", { service: null, config: {} });
  const state = freshThreadState("model-choice", "A", "/work", "native");
  state.configOptions = [
    {
      id: "model",
      name: "model",
      type: "select",
      currentValue: "current-A",
      options: ["current-A", "other"].map((value) => ({ value, name: value })),
    },
  ];
  h.live = state;
  h.open.mockResolvedValue(state);
  h.setConfig.mockImplementation(async (_key, id, value) => {
    state.configOptions = state.configOptions.map((option) =>
      option.id === id ? { ...option, currentValue: value } : option,
    );
  });
  const input = {
    text: "Keep my draft",
    attachments: [
      {
        id: "file",
        kind: "file" as const,
        name: "keep.txt",
        uri: "file:///fixture/keep.txt",
        deliveryMode: "location" as const,
      },
    ],
  };
  composerDrafts.update("new", () => input);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  let checks = 0;
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "draft_attachment_check" && ++checks === 1) await pending;
    return null;
  });
  const editor = mountEditor();
  const pendingWrites: boolean[] = [];
  const flush = vi
    .spyOn(draftPersistence, "flush")
    .mockImplementation(async () => {
      pendingWrites.push(Boolean(composerDrafts.read("new").sendPending));
    });
  const dispatch = vi.spyOn(sending, "sendNewConversation").mockResolvedValue();
  try {
    editor.render();
    await vi.advanceTimersByTimeAsync(1);
    expect(composer().props.thread).toBeNull();
    editor.enter();
    await vi.advanceTimersByTimeAsync(0);
    expect(checks).toBe(1);
    modelPicker();
    await vi.advanceTimersByTimeAsync(251);
    expect(composer().props.thread).toBe(state);
    editor.render();
    const apply = modelPicker().props.onApply as (
      value: unknown,
    ) => Promise<void>;
    await apply({ service: null, modelValue: "other" });
    (modelPicker().props.onClose as () => void)();
    editor.render();
    expect(newConversationChoice.config.model).toBe("other");
    release();
    await vi.advanceTimersByTimeAsync(300);
    editor.render();
    expect(dispatch).not.toHaveBeenCalled();
    expect(composerDrafts.read("new")).toMatchObject(input);
    expect(composerDrafts.read("new").sendPending).toBeFalsy();
    expect(pendingWrites).not.toContain(true);
    editor.enter();
    await vi.advanceTimersByTimeAsync(300);
    expect(dispatch).toHaveBeenCalledOnce();
  } finally {
    editor.unmount();
    dispatch.mockRestore();
    flush.mockRestore();
  }
});
