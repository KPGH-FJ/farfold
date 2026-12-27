import { expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import {
  composer,
  h,
  modelPicker,
  props,
  render,
} from "./EmptyState.selection.test-harness";
import type { NewConversationModelDialog } from "./NewConversationPickers";
import { composerDrafts, newConversationChoice } from "../runtime/drafts";
import { freshThreadState } from "../runtime/session_projection";
import { STRINGS } from "../runtime/strings";
import { WORKSPACE_STRINGS as W } from "../runtime/workspace_strings";
import { ERROR_STRINGS as E } from "../runtime/error_strings";

const picker = () =>
  modelPicker().props as ComponentProps<typeof NewConversationModelDialog>;

it.each(["retry", "change service", "use existing settings", "change folder"])(
  "keeps a failed API preparation paused while inspecting the model picker until %s",
  async (action) => {
    vi.useFakeTimers();
    h.enabled = true;
    const service = { id: "first", revision: "current", model: "same" };
    const other = { ...service, id: "second" };
    h.credentials.mockResolvedValue(
      [service, other].map((item) => ({
        ...item,
        apiType: "responses",
        models: [item.model],
        complete: true,
        deleting: false,
      })),
    );
    const before = composerDrafts.read("new");
    h.open.mockRejectedValue(
      new Error("AGENT_OPEN_PROGRAM_PREPARATION_FAILED"),
    );
    await picker().onApply({ service, modelValue: null });
    render();
    await vi.advanceTimersByTimeAsync(300);
    const failed = composer();
    expect(failed.props.note).toMatchObject({
      message: expect.stringContaining(E.agentOpenProgramPreparationFailed),
    });
    expect(h.open).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ cwd: "/work", service }),
    );

    const reopened = picker();
    await vi.advanceTimersByTimeAsync(500);
    expect(h.open).toHaveBeenCalledOnce();
    expect(reopened.value.service).toEqual(service);
    expect(reopened.readError).toEqual(failed.props.note);
    expect(composer().props.disabled).toBe(true);
    const expected =
      action === "use existing settings"
        ? null
        : action === "change service"
          ? other
          : service;
    const cwd = action === "change folder" ? "/elsewhere" : "/work";
    h.live = freshThreadState("prepared", "A", cwd, "native");
    h.live.identity = "draft";
    if (expected) {
      h.live.service = { ...expected, fingerprint: "fixture" };
      h.live.serviceModelValue = expected.model;
    }
    h.open.mockResolvedValue(h.live);
    if (action === "change service" || action === "use existing settings") {
      await reopened.onApply({ service: expected, modelValue: null });
    } else {
      reopened.onClose();
      h.chooseDirectory.mockResolvedValue(cwd);
      const button = render().find(
        (node) =>
          node.type === "button" &&
          (action === "retry"
            ? node.props.children === STRINGS.service.retry
            : node.props["aria-label"] === W.changeFolder),
      )!;
      await (button.props.onClick as () => void)();
    }
    render();
    await vi.advanceTimersByTimeAsync(500);
    expect(h.open).toHaveBeenCalledTimes(2);
    expect(h.open).toHaveBeenLastCalledWith(
      expect.objectContaining({ cwd, service: expected }),
    );
    expect(composer().props.note).toBeNull();
    expect(composer().props.disabled).toBe(false);
    expect(composer().props.sendRequest).toBe(0);
    expect(composerDrafts.read("new")).toBe(before);
    expect(newConversationChoice.service).toEqual(expected);
    expect(h.setConfig).not.toHaveBeenCalled();
    expect(props.onStarted).not.toHaveBeenCalled();
  },
);
