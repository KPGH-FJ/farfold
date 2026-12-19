import { expect, it, vi } from "vitest";
import {
  composer,
  h,
  props,
  render,
} from "./EmptyState.selection.test-harness";
import { composerDrafts, newConversationChoice } from "../runtime/drafts";
import { STRINGS } from "../runtime/strings";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";

const open = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open }));

it("never arms a first send with a folder picked for another conversation", async () => {
  vi.useFakeTimers();
  const { chooseDirectory } =
    await vi.importActual<typeof import("../runtime/dialogs")>(
      "../runtime/dialogs",
    );
  h.chooseDirectory.mockImplementation(chooseDirectory);
  h.enabled = true;
  newConversationChoice.cwd = null;
  const draft = composerDrafts.read("new");
  let finish!: (path: string) => void;
  open.mockReturnValueOnce(
    new Promise<string>((resolve) => (finish = resolve)),
  );
  // The old conversation is still waiting for its recovery folder.
  const recovery = chooseDirectory();
  const send = () =>
    (composer().props.onSend as Function)(
      [{ type: "text", text: draft.text }],
      composerDrafts.read("new"),
    );
  const attempt = send();
  expect(h.chooseDirectory).toHaveBeenCalledOnce();
  finish("/recovery");
  expect(await recovery).toBe("/recovery");
  await attempt;
  expect(open).toHaveBeenCalledOnce();
  expect(composer().props.sendRequest).toBe(0);
  expect(newConversationChoice.cwd).toBeNull();
  await vi.advanceTimersByTimeAsync(500);
  expect(h.open).not.toHaveBeenCalled();
  expect(props.onStarted).not.toHaveBeenCalled();
  expect(composerDrafts.read("new")).toEqual(draft);

  open.mockResolvedValueOnce("/new-project");
  await send();
  composer();
  expect(open).toHaveBeenCalledTimes(2);
  expect(newConversationChoice.cwd).toBe("/new-project");
});

it.each([
  { previous: null, picked: "/chosen" },
  { previous: "/previous", picked: "/chosen" },
  { previous: null, picked: null },
  { previous: "/previous", picked: null },
])(
  "retries just the failed folder choice ($previous to $picked)",
  async ({ previous, picked }) => {
    vi.useFakeTimers();
    h.enabled = true;
    newConversationChoice.cwd = previous;
    h.chooseDirectory
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce(picked);
    const draft = composerDrafts.read("new");
    composer();
    await vi.advanceTimersByTimeAsync(0);
    const before = composer().props;
    if (previous) {
      const change = render().find(
        (n) => n.type === "button" && n.props["aria-label"] === W.changeFolder,
      )!;
      (change.props.onClick as Function)();
    } else {
      await (composer().props.onSend as Function)(
        [{ type: "text", text: draft.text }],
        draft,
      );
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(composer().props.note).toMatchObject({
      message: STRINGS.repair.directoryFailed,
    });
    expect(composer().props.noteAction).toBe(false);
    const retry = render().find(
      (n) => n.type === "button" && n.props.children === STRINGS.service.retry,
    )!;
    (retry.props.onClick as Function)();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.chooseDirectory).toHaveBeenCalledTimes(2);
    expect(composer().props.sendRequest).toBe(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(newConversationChoice.cwd).toBe(picked ?? previous);
    if (picked) {
      expect(h.open).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ cwd: picked }),
      );
    } else {
      expect(h.open).not.toHaveBeenCalled();
      expect(composer().props.disabled).toBe(before.disabled);
      expect(typeof composer().props.prepareAction).toBe(
        typeof before.prepareAction,
      );
      expect(composer().props.note).not.toMatchObject({
        message: STRINGS.repair.directoryFailed,
      });
    }
    expect(composer().props.sendRequest).toBe(0);
    expect(props.onStarted).not.toHaveBeenCalled();
    expect(composerDrafts.read("new").text).toBe(draft.text);
  },
);

it("interrupts the editor while changing an existing folder, even if the picker is cancelled", async () => {
  vi.useFakeTimers();
  h.enabled = true;
  newConversationChoice.config = {};
  const original = composerDrafts.read("new");
  let release!: (result: null) => void;
  h.chooseDirectory.mockReturnValueOnce(
    new Promise<null>((resolve) => (release = resolve)),
  );
  composer();
  await vi.advanceTimersByTimeAsync(0);
  const change = render().find(
    (n) => n.type === "button" && n.props["aria-label"] === W.changeFolder,
  )!;
  expect(composer().props.active).toBe(true);
  (change.props.onClick as Function)();
  expect(h.chooseDirectory).toHaveBeenCalledOnce();
  const during = composer().props;
  release(null);
  await vi.advanceTimersByTimeAsync(0);
  expect(during.active).toBe(false);
  expect(composer().props.active).toBe(true);
  expect(composer().props.sendRequest).toBe(0);
  expect(composerDrafts.read("new")).toEqual(original);
  expect(h.open).not.toHaveBeenCalled();
});

it.each([0, 500])(
  "retries the picker ahead of a preparation failure after %i ms",
  async (elapsed) => {
    vi.useFakeTimers();
    h.enabled = true;
    newConversationChoice.cwd = null;
    h.chooseDirectory
      .mockResolvedValueOnce("/unavailable")
      .mockRejectedValueOnce(new Error("picker failed"))
      .mockResolvedValueOnce(null);
    h.open.mockRejectedValueOnce(new Error("preparation failed"));
    (composer().props.onRequireFolder as Function)();
    await vi.advanceTimersByTimeAsync(0);
    composer();
    await vi.advanceTimersByTimeAsync(elapsed);
    const change = render().find(
      (n) => n.type === "button" && n.props["aria-label"] === W.changeFolder,
    )!;
    (change.props.onClick as Function)();
    await vi.advanceTimersByTimeAsync(0);
    const failure = { message: STRINGS.repair.directoryFailed };
    expect(composer().props.note).toEqual(failure);
    await vi.advanceTimersByTimeAsync(500);
    expect(composer().props.note).toEqual(failure);
    const retry = render().find(
      (n) => n.type === "button" && n.props.children === STRINGS.service.retry,
    )!;
    (retry.props.onClick as Function)();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.chooseDirectory).toHaveBeenCalledTimes(3);
    expect(composer().props.note).toEqual(
      expect.objectContaining({
        message: expect.stringContaining(STRINGS.empty.openFailed),
      }),
    );
    expect(h.open).toHaveBeenCalledOnce();
    expect(composer().props.sendRequest).toBe(0);
  },
);
