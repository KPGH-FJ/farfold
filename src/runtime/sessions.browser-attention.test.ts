import { afterEach, expect, it, vi } from "vitest";
const h = vi.hoisted(() => ({
  invoke: vi.fn(
    async (_cmd: string, _args?: Record<string, unknown>): Promise<unknown> =>
      null,
  ),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));
import { threads, hasPendingRequests, type IndexRow } from "./sessions";
import {
  BrowserSharingController,
  type BrowserShareInfo,
} from "./browser_sharing";
import { canDrain } from "./queue";
import { groupSidebarRows } from "./sidebar";
import { applyConnectionLost } from "./session_projection";

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  h.invoke.mockReset();
});
function setup(id: string) {
  const key = `browser-attention:${id}`;
  const state = threads.markOpenFailed(
    key,
    "agent",
    "/synthetic",
    id,
    "fixture",
  );
  state.openError = null;
  state.connectionLost = false;
  state.identity = "established";
  state.workEnabled = true;
  state.queued = [[{ type: "text", text: "Unsent synthetic work" }]];
  const scope = {
    taskKey: key,
    target: { agentId: "agent", cwd: "/synthetic", nativeSessionId: id },
  };
  let info: BrowserShareInfo = {
    taskKey: key,
    agentId: "agent",
    label: "page",
    phase: "unshared",
    revision: 1,
    reason: null,
    pendingRequest: {
      taskKey: key,
      requestId: `read:${id}`,
      label: "page",
      url: "https://example.org/",
      pageRevision: 1,
      phase: "awaiting_permission",
    },
  };
  const controller = new BrowserSharingController(
    {
      status: async () => info,
      connect: vi.fn(),
      respond: async () =>
        (info = { ...info, revision: info.revision + 1, pendingRequest: null }),
      allow: vi.fn(),
      stop: vi.fn(),
      listenChanged: async () => () => {},
    },
    scope,
  );
  const row: IndexRow = {
    id: key,
    agentId: "agent",
    cwd: "/synthetic",
    nativeSessionId: id,
    title: "Synthetic",
    configOptions: null,
    pinned: false,
    archived: false,
    updatedAt: 1,
    createdAt: 1,
  };
  cleanups.push(() => {
    controller.dispose();
    void threads.close(key);
  });
  return {
    state,
    controller,
    row,
    scope,
    info,
    setInfo: (next: BrowserShareInfo) => {
      info = next;
    },
  };
}

it("routes a real browser pending receipt into existing attention, sidebar and queue guards, then clears on cancellation", async () => {
  const { state, controller, row, info } = setup("pending");
  const changed = vi.fn();
  cleanups.push(threads.subscribe(changed));
  expect(canDrain(state)).toBe(true);
  await controller.start();
  expect(hasPendingRequests(state)).toBe(true);
  expect(threads.needsAttention(state)).toBe(true);
  expect(canDrain(state)).toBe(false);
  const grouped = () =>
    groupSidebarRows([row], new Map([[state.key, state]]), {
      attentionOnly: true,
    });
  expect(grouped()[0].rows[0].status).toBe("need");
  expect(changed).toHaveBeenCalled();
  await controller.respond(info.pendingRequest!.requestId, false);
  expect(hasPendingRequests(state)).toBe(false);
  expect(threads.needsAttention(state)).toBe(false);
  expect(grouped()).toEqual([]);
  expect(canDrain(state)).toBe(true);
});

it.each([
  [true, "before submission"],
  [false, "before submission"],
  [true, "during submission"],
  [false, "during submission"],
] as const)(
  "retires only the browser reminder when allow=%s %s, even if the reply is lost",
  async (allow, stage) => {
    const { state, controller, info, setInfo } = setup(`${allow}-${stage}`);
    state.connectionId = "fixture-connection";
    vi.stubGlobal("document", { hidden: true, hasFocus: () => false });
    const early = stage === "before submission";
    let loseReply!: (failure: Error) => void;
    const respond = vi.spyOn(controller.client, "respond").mockReturnValueOnce(
      new Promise((_, reject) => {
        loseReply = reject;
      }),
    );
    let finishSubmission!: () => void;
    h.invoke.mockImplementation(async (cmd) => {
      if (cmd === "desktop_notifications_get")
        return {
          enabled: true,
          sound: false,
          successEnabled: false,
          permission: "authorized",
          systemAlert: true,
          systemSound: true,
          clickRequiresRunning: false,
        };
      if (cmd === "desktop_notification_submit" && !early && !finishSubmission)
        return new Promise((resolve) => {
          finishSubmission = () => resolve("suppressed");
        });
      if (cmd === "desktop_notification_withdraw")
        return { state: "withdrawn" };
      if (cmd === "desktop_notification_submit") return "submitted";
      return null;
    });
    const settle = async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve();
    };
    const calls = (name: string) =>
      h.invoke.mock.calls
        .filter(([cmd]) => cmd === name)
        .map(([, args]) => args);
    const requestId = info.pendingRequest!.requestId;
    let reply: Promise<void> | undefined;
    if (early) {
      let chosen = false;
      cleanups.push(
        controller.subscribe(() => {
          if (chosen || !controller.getSnapshot().pendingRequest) return;
          chosen = true;
          reply = controller.respond(requestId, allow);
        }),
      );
    }
    await controller.start();
    await settle();
    const submitted = calls("desktop_notification_submit");
    expect(submitted).toHaveLength(early ? 0 : 1);
    if (!early) {
      await controller.respond("stale", allow);
      expect(respond).not.toHaveBeenCalled();
      expect(calls("desktop_notification_withdraw")).toEqual([]);
      reply = controller.respond(requestId, allow);
    }
    await settle();
    expect(respond).toHaveBeenCalledOnce();
    expect(calls("desktop_notification_withdraw")).toEqual(
      submitted.map((params) => ({
        rendererNonce: params!.rendererNonce,
        sequence: params!.sequence,
      })),
    );
    expect(state.browserReadRequestId).toBe(requestId);
    expect(canDrain(state)).toBe(false);
    loseReply(new Error("synthetic missing response"));
    await reply;
    if (!early) finishSubmission();
    await controller.respond(requestId, allow);
    expect(respond).toHaveBeenCalledOnce();
    expect(state.browserReadRequestId).toBe(requestId);
    expect(canDrain(state)).toBe(false);
    setInfo({
      ...info,
      revision: 2,
      pendingRequest: { ...info.pendingRequest!, requestId: "next" },
    });
    await controller.refresh();
    await settle();
    expect(state.browserReadRequestId).toBe("next");
    expect(calls("desktop_notification_submit")).toHaveLength(
      submitted.length + 1,
    );
    expect(calls("desktop_notification_withdraw")).toHaveLength(
      submitted.length,
    );
    expect(calls("session_prompt")).toHaveLength(0);
  },
);

it("drops the decision at disconnect and does not resurrect it from a late status or mutate another task", async () => {
  const first = setup("old");
  const other = setup("other");
  await first.controller.start();
  expect(first.state.browserReadRequestId).toBe("read:old");
  expect(other.state.browserReadRequestId).toBeUndefined();
  applyConnectionLost(first.state);
  expect(hasPendingRequests(first.state)).toBe(false);
  expect(first.state.connectionOutcomeUnknown).toBe(true);
  first.setInfo({
    ...first.info,
    revision: 2,
    pendingRequest: { ...first.info.pendingRequest!, requestId: "late" },
  });
  await first.controller.refresh();
  expect(first.state.browserReadRequestId).toBeNull();
  expect(other.state.browserReadRequestId).toBeUndefined();
  await threads.close(first.state.key);
  first.setInfo({ ...first.info, revision: 3 });
  await first.controller.refresh();
  expect(threads.thread(first.state.key)).toBeUndefined();
});
