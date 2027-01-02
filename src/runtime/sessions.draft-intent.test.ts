import { expect, it, vi } from "vitest";
import { threads } from "./sessions";
import { sendNewConversation } from "./new_conversation";
import { emitOpeningHeader } from "./session_open_test_fixture";

const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));

const waitTarget = { agentId: "draft-wait", cancelWaitingDraft: true } as const;
type DraftOpening = {
  wire: Parameters<typeof emitOpeningHeader>[0] & {
    draftWaitChannel: { onmessage(event: unknown): void };
  };
  ready(): void;
  reject(reason: string): void;
};

function draftOpens() {
  h.invoke.mockClear();
  const opens: DraftOpening[] = [];
  const cancellations: { token: string; confirm(result: boolean): void }[] = [];
  h.invoke.mockImplementation((command: string, args) => {
    if (command === "session_cancel_waiting_draft")
      return new Promise<boolean>((resolve) => {
        cancellations.push({ token: args.openToken, confirm: resolve });
      });
    if (command !== "session_open")
      return Promise.resolve(
        command === "session_prompt"
          ? { status: "accepted" }
          : command === "settings_get"
            ? null
            : [],
      );
    return new Promise((resolve, reject) => {
      const result = {
        cwd: args.cwd,
        nativeSessionId: `draft-wait-${args.openToken}`,
        connectionId: `connection-${args.openToken}`,
        resumed: false,
        ...(args.openPurpose === "codex-official-readonly-work" && {
          readOnlyWorkVerified: true,
        }),
        ...(args.openPurpose === "codex-official-work" && {
          workspaceWriteVerified: true,
        }),
      };
      opens.push({
        wire: args,
        ready: () => {
          emitOpeningHeader(args, result);
          resolve(result);
        },
        reject,
      });
    });
  });
  return { opens, cancellations };
}

it("withdraws only the waiting intent when two new drafts target the same program and folder", async () => {
  const { opens, cancellations } = draftOpens();
  const a = new AbortController();
  const b = new AbortController();
  const input = { ...waitTarget, cwd: "/independent" };
  const left = {
    ...input,
    draftIntent: { id: "left", attempt: 1 },
    inquirySignal: a.signal,
  };
  const right = {
    ...input,
    draftIntent: { id: "right", attempt: 1 },
    inquirySignal: b.signal,
  };
  const first = threads.open(left);
  const released = first.catch((error: unknown) => error);
  const second = threads.open(right);
  expect(threads.open(right)).toBe(second);
  expect(opens).toHaveLength(2);
  const [one, two] = opens;
  for (const { wire } of opens)
    wire.draftWaitChannel.onmessage({ openToken: wire.openToken });
  a.abort();
  await Promise.resolve();
  expect(cancellations.map(({ token }) => token)).toEqual([one.wire.openToken]);
  cancellations[0].confirm(true);
  one.reject("only left withdrawn");
  expect(await released).toBe("only left withdrawn");
  two.ready();
  const kept = await second;
  expect(await threads.open(right)).toBe(kept);
  const retry = threads.open({
    ...right,
    draftIntent: { id: "right", attempt: 2 },
  });
  expect(opens).toHaveLength(3);
  opens[2].ready();
  expect(await retry).not.toBe(kept);
  expect(h.invoke.mock.calls.some(([cmd]) => cmd === "session_prompt")).toBe(
    false,
  );
  await sendNewConversation(kept.key, [{ type: "text", text: "only right" }]);
  const prompts = h.invoke.mock.calls.filter(
    ([cmd]) => cmd === "session_prompt",
  );
  expect(prompts).toHaveLength(1);
  expect(prompts[0][1]).toMatchObject({
    content: [{ type: "text", text: "only right" }],
    connectionId: kept.connectionId,
  });
});

it.each(["codex-official-readonly-work", "codex-official-work"] as const)(
  "withdraws a hidden waiting official opening without joining the visible one (%s)",
  async (openPurpose) => {
    const { opens, cancellations } = draftOpens();
    const start = (id: string, controller: AbortController) =>
      threads.open({
        ...waitTarget,
        cwd: "/official",
        fresh: true,
        openPurpose,
        configOptions: { model: "same", reasoning: "same" },
        draftIntent: { id, attempt: 1 },
        inquirySignal: controller.signal,
        inquiryCurrent: () => !controller.signal.aborted,
      });
    const first = new AbortController();
    const left = start("first", first).catch((e: unknown) => e);
    const second = new AbortController();
    const right = start("second", second);
    expect(opens).toHaveLength(2);
    const [old, active] = opens;
    first.abort();
    await Promise.resolve();
    for (const { wire } of [active, old])
      wire.draftWaitChannel.onmessage({ openToken: wire.openToken });
    expect(cancellations.map(({ token }) => token)).toEqual([
      old.wire.openToken,
    ]);
    cancellations[0].confirm(true);
    old.reject("withdrawn");
    expect(await left).toBe("withdrawn");
    active.ready();
    expect((await right).connectionId).toBe(
      "connection-" + active.wire.openToken,
    );
    expect(second.signal.aborted).toBe(false);
    expect(h.invoke.mock.calls.some(([cmd]) => cmd === "session_prompt")).toBe(
      false,
    );
  },
);
