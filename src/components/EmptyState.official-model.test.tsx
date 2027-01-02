import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps, ReactNode } from "react";
import {
  composer,
  h,
  modelPicker,
  nodes,
  props,
  render,
} from "./EmptyState.selection.test-harness";
import * as preparation from "../runtime/preparation";
import {
  composerDrafts,
  draftPersistence,
  newConversationChoice,
  parseDraftSnapshot,
} from "../runtime/drafts";
import { DRAFT_STORAGE_KEY } from "../runtime/draft_storage";
import { freshThreadState } from "../runtime/session_projection";
import { ZERO_SEND_STRINGS as S } from "../runtime/conversation_access";
import { separateDraft } from "../runtime/parallel_drafts";
import {
  sessionOpeningKey,
  type OpenInput,
} from "../runtime/session_open_input";
import { PreservedDrafts } from "./PreservedDrafts";

let saved: unknown;
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: async (command: string, input: { key: string; value: unknown }) => {
    if (command === "settings_set" && input.key === DRAFT_STORAGE_KEY)
      saved = structuredClone(input.value);
    return null;
  },
}));

const declaration = {
  dependencies: [],
  links: [],
  officialConversationCheck: {
    id: "official",
    modelOptionId: "model",
    reasoningOptionId: "reasoning",
    zeroSend: true,
    workspaceWrite: true,
    readOnlyWork: true,
  },
};
const option = (id: string, currentValue: string, values: string[]) => ({
  id,
  name: id,
  type: "select",
  currentValue,
  options: values.map((value) => ({ value, name: value })),
});
let choices: string[];
let efforts: string[];
const action = (label: string) =>
  render().find(
    (node) => node.type === "button" && node.props.children === label,
  )!;
const shelf = () =>
  render().find((node) => node.type === PreservedDrafts)!
    .props as ComponentProps<typeof PreservedDrafts>;
const selected = () =>
  nodes(composer().props.controls as ReactNode).find(
    (node) =>
      node.type === "span" &&
      ["D", "X", "Y"].includes(String(node.props.children)),
  )?.props.children;
const settle = async () => {
  render();
  await vi.advanceTimersByTimeAsync(0);
  render();
};
async function choose(value: string) {
  modelPicker();
  await settle();
  const dialog = modelPicker();
  expect(dialog.props.existingOption).toBeDefined();
  await (dialog.props.onApply as (value: unknown) => Promise<void>)({
    service: null,
    modelValue: value,
  });
  (dialog.props.onClose as () => void)();
  await settle();
  expect(selected()).toBe(value);
}
async function returnFromSettings() {
  props.active = false;
  await settle();
  props.active = true;
  await settle();
}
async function separate() {
  await separateDraft(composerDrafts.read("new"), shelf().onNewDraft!);
  for (const slot of h.slots) slot.cleanup?.();
  h.slots = [];
  h.effects = [];
  composerDrafts.update("new", () => ({ text: "draft B", attachments: [] }));
  await settle();
}

beforeEach(async () => {
  vi.useFakeTimers();
  await draftPersistence.load();
  vi.spyOn(preparation, "getAgentPreparation").mockResolvedValue(declaration);
  choices = ["D", "X", "Y"];
  efforts = ["low", "high"];
  h.enabled = true;
  h.selections.set("A", {
    service: null,
    config: { model: "D", reasoning: "high" },
  });
  newConversationChoice.config = { model: "D", reasoning: "low" };
  props.onRestoreDraft = (key) => composerDrafts.restorePreserved(key);
  props.onNewDraft = vi.fn();
  props.onStarted = vi.fn((_key, _focus, move) => {
    move?.();
  });
  h.open.mockImplementation(async ({ openPurpose, configOptions }) => {
    const state = freshThreadState(
      openPurpose ?? "models",
      "A",
      "/work",
      "fresh",
    );
    state.configOptions = [
      option("model", configOptions?.model ?? "D", choices),
      option("reasoning", configOptions?.reasoning ?? "high", efforts),
    ];
    if (openPurpose) {
      state.identity = "established";
      state.connectionId = "owned";
      state.configCheck = {
        status: "ready",
        issues: [],
        current: { choices: [] },
      };
      if (openPurpose === "codex-official-readonly-work")
        state.readOnlyWorkVerified = true;
      else state.workspaceWriteVerified = true;
      h.live = state;
    }
    return state;
  });
  await settle();
});
afterEach(async () => {
  for (const [key] of composerDrafts.preserved()) composerDrafts.clear(key);
  if (h.live) composerDrafts.clear("session:" + h.live.key);
  await draftPersistence.flush();
  vi.restoreAllMocks();
});

it.each(["settings", "restore"] as const)(
  "opens only the model picked on the original draft after %s",
  async (route) => {
    await choose("X");
    if (route === "settings") await returnFromSettings();
    else {
      await separate();
      await choose("Y");
      const [first] = composerDrafts.preserved();
      await shelf().onRestore(first[0]);
      await settle();
    }
    await draftPersistence.flush();
    expect.soft(selected()).toBe("X");
    const snapshot = parseDraftSnapshot(saved)!;
    expect
      .soft(snapshot.selected.config)
      .toEqual({ model: "X", reasoning: "low" });
    if (route === "restore")
      expect
        .soft(
          snapshot.composers.find(([, input]) => input.text === "draft B")?.[1]
            .savedChoice?.config.model,
        )
        .toBe("Y");
    expect(h.selections.get("A")?.config.model).toBe("D");
    expect(h.open.mock.calls.every(([input]) => !input.openPurpose)).toBe(true);
    const readOnly = route === "restore";
    const open = action(readOnly ? S.openReadOnlyWork : S.openWork);
    expect(open.props.disabled).toBe(false);
    (open.props.onClick as () => void)();
    await settle();
    expect(h.open).toHaveBeenLastCalledWith(
      expect.objectContaining({
        openPurpose: readOnly
          ? "codex-official-readonly-work"
          : "codex-official-work",
        configOptions: { model: "X", reasoning: "low" },
      }),
    );
    expect(composerDrafts.read("session:" + h.live!.key).text).toBe(
      "Keep my draft",
    );
  },
);

it.each(["model", "effort", "read failure"])(
  "blocks a missing selection after a new catalog read (%s)",
  async (lost) => {
    await choose("X");
    await returnFromSettings();
    if (lost === "model") choices = ["D", "Y"];
    if (lost === "effort") efforts = ["high"];
    if (lost === "read failure")
      h.open.mockRejectedValueOnce(new Error("unavailable"));
    modelPicker();
    await settle();
    (modelPicker().props.onClose as () => void)();
    for (const label of [S.openWork, S.openReadOnlyWork, S.open]) {
      const button = action(label);
      expect.soft(button.props.disabled).toBe(true);
      (button.props.onClick as () => void)();
    }
    await settle();
    expect(h.open.mock.calls.every(([input]) => !input.openPurpose)).toBe(true);
    expect(composerDrafts.read("new").text).toBe("Keep my draft");
    expect(newConversationChoice.config).toMatchObject({
      model: "X",
      reasoning: "low",
    });
    if (lost === "model") {
      await choose("Y");
      expect(newConversationChoice.config).toEqual({
        model: "Y",
        reasoning: "low",
      });
      expect(action(S.openWork).props.disabled).toBe(false);
    }
    if (lost === "effort") {
      const apply = modelPicker().props.onApply as (
        value: unknown,
      ) => Promise<void>;
      await expect(apply({ service: null, modelValue: "Y" })).rejects.toThrow();
      expect(newConversationChoice.config).toEqual({
        model: "X",
        reasoning: "low",
      });
    }
  },
);

it("preserves the original wire value when multiple catalog labels describe the same model", async () => {
  choices = ["D", "X", "X"];
  await choose("X");
  expect(action(S.openWork).props.disabled).toBe(false);
});

it("starts an unconfigured legacy draft with confirmed settings and only writes after a choice", async () => {
  newConversationChoice.config = {};
  await settle();
  expect(selected()).toBe("D");
  expect(newConversationChoice.config).toEqual({});
  await choose("X");
  expect(newConversationChoice.config).toEqual({
    model: "X",
    reasoning: "high",
  });
  expect(h.selections.get("A")?.config).toEqual({
    model: "D",
    reasoning: "high",
  });
});

it("keeps other saved settings and ignores a different setup default on returning", async () => {
  newConversationChoice.config = { model: "D", reasoning: "low", detail: true };
  await settle();
  await choose("X");
  h.selections.set("A", {
    service: null,
    config: { model: "Y", reasoning: "high" },
  });
  await returnFromSettings();
  expect(selected()).toBe("X");
  expect(newConversationChoice.config).toEqual({
    model: "X",
    reasoning: "low",
    detail: true,
  });
  expect(action(S.openWork).props.disabled).toBe(false);
});

it("rejects a retained button and picker from another draft before a same-folder render", async () => {
  await choose("X");
  await separate();
  await choose("X");
  const oldOpen = action(S.openWork);
  modelPicker();
  await settle();
  const oldPick = modelPicker().props.onApply as (
    value: unknown,
  ) => Promise<void>;
  const [[key]] = composerDrafts.preserved();
  await shelf().onRestore(key);
  (oldOpen.props.onClick as () => void)();
  await expect(oldPick({ service: null, modelValue: "Y" })).rejects.toThrow();
  await settle();
  expect(h.open.mock.calls.every(([input]) => !input.openPurpose)).toBe(true);
  expect(newConversationChoice.config).toEqual({
    model: "X",
    reasoning: "low",
  });
});

it.each([
  { model: "X" },
  { model: "", reasoning: "high" },
  { model: "X", reasoning: false },
])("keeps incomplete draft choices blocked (%j)", async (config) => {
  newConversationChoice.config = config;
  await settle();
  const button = action(S.openWork);
  expect(button.props.disabled).toBe(true);
  (button.props.onClick as () => void)();
  expect(h.open).not.toHaveBeenCalled();
});

it.each(["X", "Y"])(
  "owns two same-folder official openings independently when the next draft chooses %s",
  async (model) => {
    await choose("X");
    const real = h.open.getMockImplementation()!;
    const attempted: OpenInput[] = [];
    let finishFirst!: () => void;
    const blocked = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    h.open.mockImplementation(async (input: OpenInput) => {
      if (input.openPurpose) {
        attempted.push(input);
        if (attempted.length === 1) await blocked;
      }
      return real(input);
    });
    const firstClick = action(S.openReadOnlyWork).props.onClick as () => void;
    firstClick();
    firstClick();
    expect(attempted).toHaveLength(1);
    await separate();
    await choose(model);
    (action(S.openReadOnlyWork).props.onClick as () => void)();
    await settle();
    expect(attempted).toHaveLength(2);
    const [first, second] = attempted;
    expect.soft(sessionOpeningKey(first)).not.toBe(sessionOpeningKey(second));
    expect.soft(first.inquirySignal?.aborted).toBe(true);
    expect.soft(second.inquirySignal?.aborted).toBe(false);
    expect.soft(first.inquiryCurrent?.()).toBe(false);
    expect.soft(first.cancelWaitingDraft).toBe(true);
    expect.soft(second.cancelWaitingDraft).toBe(true);
    expect(second.configOptions).toEqual({ model, reasoning: "low" });
    expect(props.onStarted).toHaveBeenCalledTimes(1);
    const target = "session:" + h.live!.key;
    expect(composerDrafts.read(target).text).toBe("draft B");
    finishFirst();
    await settle();
    expect(props.onStarted).toHaveBeenCalledTimes(1);
    expect(composerDrafts.read(target).text).toBe("draft B");
    expect(composerDrafts.preserved().map(([, draft]) => draft.text)).toContain(
      "Keep my draft",
    );
  },
);
