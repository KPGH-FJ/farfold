import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  applyTurnEnd,
  applyUpdate,
  threads,
  type ThreadState,
} from "../runtime/sessions";
import { draftPersistence } from "../runtime/drafts";
import {
  STOPPED_WORK_CLOSE as closeText,
  stoppedWorkTarget,
} from "../runtime/stopped_work_close";
import { StoppedWorkClose } from "./StoppedWorkClose";

const closeInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: (command: string, args: unknown) =>
    [
      "session_check_unapproved_stopped_close",
      "session_close_unapproved_stopped",
    ].includes(command)
      ? closeInvoke(command, args)
      : Promise.resolve(null),
}));

function stopped(id: string) {
  const thread = threads.markOpenFailed("a:/p:" + id, "a", "/p", id, "fixture");
  thread.openError = null;
  thread.connectionId = "shared";
  thread.running = true;
  applyUpdate(thread, {
    sessionUpdate: "tool_call",
    toolCallId: "t",
    title: "Test",
    kind: "execute",
    status: "in_progress",
  });
  thread.activeToolCallIds = ["t"];
  applyTurnEnd(thread, { stopReason: "cancelled" });
  return thread;
}

const render = (thread: ThreadState) =>
  renderToStaticMarkup(
    <StoppedWorkClose thread={thread} ownsView={() => true} />,
  );

it.each(["reject", "mismatch", "success"])(
  "remounts the exact owner's close feedback with no reusable approval (%s)",
  async (result) => {
    const id = "close-" + result;
    const a = stopped(id);
    const b = stopped("other-" + result);
    const target = stoppedWorkTarget(a)!;
    const actions = threads.workConnectionClose;
    const proof = {
      connectionId: target.connectionId,
      sessionId: id,
      toolCallId: "t",
      proofId: "17",
    };
    const flush = vi.spyOn(draftPersistence, "flush").mockResolvedValue();
    let finish!: () => void;
    closeInvoke
      .mockReset()
      .mockResolvedValueOnce(proof)
      .mockReturnValueOnce(
        new Promise((resolve, reject) => {
          finish = () =>
            result === "reject"
              ? reject(new Error("lost"))
              : resolve(
                  result === "success" ? proof : { ...proof, proofId: "18" },
                );
        }),
      );
    try {
      expect(await actions.check(a, target)).toEqual(proof);
      const pending = actions.close(a, target, proof);
      const outcome = pending.then(
        () => true,
        () => false,
      );
      await vi.waitFor(() => expect(closeInvoke).toHaveBeenCalledTimes(2));
      const other = render(b);
      const busy = render(a);
      const again = await actions.check(a, target);
      finish();
      expect(await outcome).toBe(result === "success");
      const returned = render(a);
      expect(again).toBeNull();
      expect(closeInvoke.mock.calls.map(([name]) => name)).toEqual([
        "session_check_unapproved_stopped_close",
        "session_close_unapproved_stopped",
      ]);
      expect(other).not.toContain(closeText.closing);
      expect(render(b)).not.toContain(closeText.unconfirmed);
      expect(b.connectionLost).toBe(false);
      expect(returned).not.toContain(closeText.closing);
      expect(returned).not.toContain(">" + closeText.confirm + "</button>");
      if (result === "success") {
        expect(returned).not.toContain(closeText.unconfirmed);
        expect(a.connectionLost).toBe(true);
      } else {
        expect(returned).toContain(closeText.unconfirmed);
        expect(returned).toContain(closeText.check);
        expect(a.connectionLost).toBe(false);
        a.connectionId = "replacement";
        expect(render(a)).not.toContain(closeText.unconfirmed);
      }
      expect(busy).toContain(closeText.closing);
      expect(busy).not.toContain(closeText.check);
    } finally {
      finish();
      flush.mockRestore();
      closeInvoke.mockReset();
    }
  },
);
