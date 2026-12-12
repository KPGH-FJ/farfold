import { expect, it, vi } from "vitest";
import { composer, h, modelPicker } from "./EmptyState.selection.test-harness";
import {
  composerDrafts,
  draftPersistence,
  newConversationChoice,
} from "../runtime/drafts";
import { freshThreadState } from "../runtime/session_projection";
import { STRINGS } from "../runtime/strings";

it.each(["changed", "refreshed"])(
  "rechecks the prepared settings after validating the first-send service (%s)",
  async (change) => {
    vi.useFakeTimers();
    const service = { id: "current-api", model: "current-A", revision: "r1" };
    newConversationChoice.service = service;
    newConversationChoice.cwd = "/service-save";
    const state = freshThreadState("new-A", "A", "/service-save", "native");
    state.identity = "draft";
    state.service = { ...service, fingerprint: "fixture-api" };
    state.serviceModelValue = service.model;
    state.serviceContext = JSON.stringify(service);
    state.configOptions = [
      {
        id: "model",
        category: "model",
        type: "select",
        name: "model",
        currentValue: "current-A",
        options: [{ name: "current-A", value: "current-A" }],
      },
      {
        id: "reasoning",
        type: "select",
        name: "reasoning",
        currentValue: "ultra",
        options: [
          { name: "ultra", value: "ultra" },
          { name: "low", value: "low" },
        ],
      },
    ];
    h.live = state;
    h.open.mockResolvedValue(state);
    h.enabled = true;
    modelPicker();
    await vi.advanceTimersByTimeAsync(300);
    const sending = await import("../runtime/new_conversation");
    const flush = vi.spyOn(draftPersistence, "flush").mockResolvedValue();
    const dispatch = vi
      .spyOn(sending, "sendNewConversation")
      .mockResolvedValue();
    try {
      state.configCheck = {
        status: "ready",
        issues: [],
        current: { effort: "high" },
      };
      composerDrafts.update("new", (value) => ({
        ...value,
        sendPending: true,
      }));
      const view = composer();
      expect(view.props.disabled).toBe(false);
      let release!: () => void;
      h.credentials.mockImplementationOnce(async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return [
          {
            ...service,
            complete: true,
            deleting: false,
            models: [service.model],
          },
        ];
      });
      const submit = view.props.onSend as (
        ...args: unknown[]
      ) => Promise<unknown>;
      const sent = submit(
        [{ type: "text", text: "Keep my draft" }],
        composerDrafts.read("new"),
      );
      expect(release).toBeTypeOf("function");
      state.configCheck = {
        status: "ready",
        issues: [],
        current: { effort: change === "changed" ? "low" : "high" },
      };
      release();
      if (change === "changed") {
        await expect(sent).rejects.toThrow(STRINGS.repair.sendFailed);
        expect(dispatch).not.toHaveBeenCalled();
        expect(composerDrafts.read("new").text).toBe("Keep my draft");
      } else {
        await sent;
        expect(dispatch).toHaveBeenCalledOnce();
      }
    } finally {
      dispatch.mockRestore();
      flush.mockRestore();
    }
  },
);
