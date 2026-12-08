import { expect, it, vi } from "vitest";
import { composer, h, props } from "./EmptyState.selection.test-harness";
import { composerDrafts, newConversationChoice } from "../runtime/drafts";
import type { ConfigOptionView } from "../runtime/session_types";
import { freshThreadState } from "../runtime/session_projection";

const configOption = (
  id: string,
  currentValue: string,
  options: string[],
): ConfigOptionView => ({
  id,
  category: id === "model" ? "model" : undefined,
  type: "select",
  name: id,
  currentValue,
  options: options.map((value) => ({ value, name: value })),
});

it("keeps a newly selected equal-size image unsent when the first folder becomes ready", async () => {
  vi.useFakeTimers();
  h.enabled = true;
  newConversationChoice.cwd = null;
  h.chooseDirectory.mockResolvedValue("/picked-project");
  h.live = freshThreadState("picked", "A", "/picked-project", "native");
  h.live.configOptions = [
    configOption("model", "current-A", ["current-A", "other"]),
    configOption("reasoning", "ultra", ["low", "ultra"]),
  ];
  h.open.mockResolvedValue(h.live);
  const original = {
    id: "first",
    kind: "image" as const,
    name: "same.png",
    mimeType: "image/png",
    data: "AAAA",
  };
  const replacement = { ...original, id: "second", data: "BBBB" };
  composerDrafts.update("new", (draft) => ({
    ...draft,
    attachments: [original],
  }));
  const sending = await import("../runtime/new_conversation");
  const { draftPersistence } = await import("../runtime/drafts");
  const flush = vi.spyOn(draftPersistence, "flush").mockResolvedValue();
  const dispatch = vi.spyOn(sending, "sendNewConversation").mockResolvedValue();
  try {
    const view = composer();
    const approved = composerDrafts.read("new");
    await (view.props.onSend as Function)([], approved);
    composer();
    composerDrafts.update("new", (draft) => ({
      ...draft,
      attachments: [replacement],
    }));
    composer();
    await vi.advanceTimersByTimeAsync(300);
    composer();
    expect(composer().props.sendRequest).toBe(0);
    expect(dispatch).not.toHaveBeenCalled();
    expect(composerDrafts.read("new").attachments).toEqual([replacement]);
    expect(props.onStarted).not.toHaveBeenCalled();

    composerDrafts.update("new", (draft) => ({ ...draft, sendPending: true }));
    const blocks = [
      { type: "image" as const, mimeType: "image/png", data: replacement.data },
    ];
    await (composer().props.onSend as Function)(
      blocks,
      composerDrafts.read("new"),
    );
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0]).toContain(blocks);
  } finally {
    flush.mockRestore();
    dispatch.mockRestore();
  }
});
