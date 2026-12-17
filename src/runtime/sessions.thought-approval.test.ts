import { expect, it, vi } from "vitest";
import { threads } from "./sessions";

const invoke = vi.hoisted(() => vi.fn().mockResolvedValue(null));
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));

it("withdraws a queued remembered choice only for a matching hidden terminal signal", async () => {
  vi.useFakeTimers();
  try {
    const s = threads.markOpenFailed(
      "a:/p:fixture",
      "a",
      "/p",
      "fixture",
      "fixture",
    );
    s.openError = null;
    s.running = true;
    const send = (event: unknown) =>
      (
        threads as unknown as {
          applyChannelEvent(key: string, event: unknown): void;
        }
      ).applyChannelEvent(s.key, event);
    const toolCallId = "tool";
    const terminalId = "owned-terminal";
    const requestId = "approval";
    send({
      update: {
        sessionUpdate: "tool_call",
        toolCallId,
        title: "Test command",
        content: [{ type: "terminal", terminalId }],
      },
    });
    send({
      kind: "permissionRequest",
      requestId,
      toolCall: { toolCallId },
      options: [
        { optionId: "remember", name: "Remember", kind: "allow_always" },
      ],
      reportedToolInput: { command: "fixture input" },
    });
    threads.decidePermission(
      s.key,
      requestId,
      "remember",
      "Remember",
      true,
      true,
    );
    const output = {
      kind: "toolOutput",
      toolCallId,
      terminalId,
      suppressed: true,
    };
    send({ ...output, terminalId: "other" });
    send({ ...output, toolCallId: "other" });
    send({ ...output, source: "future" });
    expect(s.pendingPermissions[0].decision?.undoable).toBe(true);
    send(output);
    expect(s.pendingPermissions[0].decision).toBeNull();
    expect(s.pendingPermissions[0].reportedToolInput).toBeUndefined();
    const tool = s.items.find((item) => item.kind === "tool");
    expect(tool?.call.content).toEqual([{ type: "terminal", terminalId }]);
    expect(tool?.call.terminalOutput).toBeUndefined();
    await vi.advanceTimersByTimeAsync(5000);
    expect(invoke).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
