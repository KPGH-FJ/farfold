import { expect, it, vi } from "vitest";
import {
  NotificationTest,
  NOTIFICATION_TEST as S,
  type NotificationTestPort,
} from "./notification_test";

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function fixture(
  submit = vi
    .fn<NotificationTestPort["submit"]>()
    .mockResolvedValue("submitted"),
) {
  const changed = vi.fn(),
    withdraw = vi.fn().mockResolvedValue("withdrawn");
  return {
    changed,
    submit,
    withdraw,
    test: new NotificationTest(changed, { submit, withdraw }),
  };
}
it("sends only the explicit test command's ticket and blocks duplicate in-flight clicks", async () => {
  const pending = deferred<unknown>();
  const f = fixture(vi.fn().mockReturnValue(pending.promise));
  const first = f.test.send(true);
  await f.test.send(true);
  expect(f.submit).toHaveBeenCalledOnce();
  expect(f.test.state.phase).toBe("pending");
  const ticket = f.submit.mock.calls[0][0];
  expect(Object.keys(ticket).sort()).toEqual(["rendererNonce", "sequence"]);
  expect(ticket.rendererNonce).toMatch(/^[a-f0-9]{32}$/);
  expect(ticket.sequence).toBe(1);
  pending.resolve("submitted");
  await first;
  expect(f.test.state).toEqual({ phase: "submitted", message: S.submitted });
});
it("does not send while preference reading/saving has not succeeded", async () => {
  const f = fixture();
  await f.test.send(false);
  expect(f.submit).not.toHaveBeenCalled();
  expect(f.test.state.message).toBe(S.unavailable);
});
it.each([
  ["NOTIFICATION_TEST_NOT_REQUESTED", S.notRequested],
  ["NOTIFICATION_TEST_PERMISSION_REQUIRED", S.permission],
  ["NOTIFICATION_TEST_PREFERENCE_UNAVAILABLE", S.preference],
  ["NOTIFICATION_TEST_SYSTEM_UNAVAILABLE", S.system],
  ["NOTIFICATION_TEST_NOT_SUBMITTED", S.failed],
  ["NOTIFICATION_TEST_MAIN_ONLY", S.failed],
])(
  "shows a fixed safe explanation for known pre-dispatch error %s",
  async (error, message) => {
    const f = fixture(vi.fn().mockRejectedValue(error));
    await f.test.send(true);
    expect(f.test.state).toEqual({ phase: "failed", message });
    expect(f.submit).toHaveBeenCalledOnce();
  },
);
it.each([
  "NOTIFICATION_TEST_UNCONFIRMED",
  "secret/path/detail",
  "__proto__",
  "constructor",
  new Error("private detail"),
])(
  "keeps uncertain submission unknown without automatic retry or raw error",
  async (error) => {
    const f = fixture(vi.fn().mockRejectedValue(error));
    await f.test.send(true);
    expect(f.test.state).toEqual({ phase: "unknown", message: S.unknown });
    expect(f.submit).toHaveBeenCalledOnce();
    f.submit.mockResolvedValue("submitted");
    await f.test.send(true);
    expect(f.submit.mock.calls[1][0].sequence).toBe(2);
    expect(f.submit.mock.calls[1][0].rendererNonce).toBe(
      f.submit.mock.calls[0][0].rendererNonce,
    );
  },
);
it.each([undefined, null, true, {}, "success"])(
  "does not infer delivery from an invalid response",
  async (response) => {
    const f = fixture(vi.fn().mockResolvedValue(response));
    await f.test.send(true);
    expect(f.test.state.phase).toBe("unknown");
  },
);
it("distinguishes suppressed from submitted", async () => {
  const f = fixture(vi.fn().mockResolvedValue("suppressed"));
  await f.test.send(true);
  expect(f.test.state).toEqual({ phase: "suppressed", message: S.suppressed });
});
it.each(["resolve", "reject"])(
  "withdraws the exact in-flight ticket on disposal and ignores late %s",
  async (end) => {
    const pending = deferred<unknown>();
    const f = fixture(vi.fn().mockReturnValue(pending.promise));
    const first = f.test.send(true);
    const states = f.changed.mock.calls.length;
    f.test.release();
    f.test.release();
    expect(f.withdraw).toHaveBeenCalledExactlyOnceWith(
      f.submit.mock.calls[0][0],
    );
    if (end === "resolve") pending.resolve("submitted");
    else pending.reject("private detail");
    await first;
    await f.test.send(true);
    expect(f.submit).toHaveBeenCalledOnce();
    expect(f.changed).toHaveBeenCalledTimes(states);
  },
);

it.each(["before", "after", "timeout"])(
  "keeps an explicit Windows failure %s the submission reply",
  async (when) => {
    const pending = deferred<unknown>();
    const f = fixture(vi.fn().mockReturnValue(pending.promise));
    const sending = f.test.send(true);
    const fail = f.submit.mock.calls[0][1];
    if (when === "before") fail();
    if (when === "timeout") pending.reject("NOTIFICATION_TEST_UNCONFIRMED");
    else pending.resolve("submitted");
    await sending;
    if (when !== "before") fail();
    expect(f.test.state).toEqual({ phase: "failed", message: S.rejected });
    expect(f.submit).toHaveBeenCalledOnce();
  },
);

it("ignores Windows failure callbacks for prior tests and after disposal", async () => {
  const f = fixture();
  await f.test.send(true);
  await f.test.send(true);
  f.submit.mock.calls[0][1]();
  expect(f.test.state.phase).toBe("submitted");
  f.test.release();
  f.submit.mock.calls[1][1]();
  expect(f.test.state.phase).toBe("submitted");
});

it("guides a manual silent test and recheck only when Windows cannot find the settings item", async () => {
  const f = fixture(
    vi.fn().mockRejectedValue("WINDOWS_NOTIFICATION_NOT_FOUND"),
  );
  await f.test.send(true);
  expect(f.test.state.phase).toBe("failed");
  expect(f.test.state.message).toMatch(
    /Windows.*找不到.*提醒声音.*先暂时关闭「需要你时提醒」和「工作完成时提醒」.*再关闭「提醒声音」/,
  );
  expect(f.test.state.message).toMatch(
    /发送按钮不可用.*先重新检查.*发送测试提醒.*重新检查系统通知.*按需恢复/,
  );
  expect(f.test.state.message).not.toContain("开始菜单");
  expect(f.submit).toHaveBeenCalledOnce();
});

it("offers a manual recheck after a running-only submission without promising navigation", async () => {
  const f = fixture();
  await f.test.send(true, true);
  expect(f.test.state.phase).toBe("submitted");
  expect(f.test.state.message).toMatch(
    /已交给系统.*查看是否收到.*重新检查系统通知/,
  );
  expect(f.test.state.message).not.toContain("点击提醒可回到这里");
  expect(f.submit).toHaveBeenCalledOnce();
});

it.each([
  ["WINDOWS_NOTIFICATION_START", "启动"],
  ["WINDOWS_NOTIFICATION_SETTINGS", "读取"],
  ["WINDOWS_NOTIFICATION_REJECTED", "未能显示"],
  ["WINDOWS_NOTIFICATION_PREPARE", "准备"],
])("gives a fixed Windows next step for %s", async (code, expected) => {
  const f = fixture(vi.fn().mockRejectedValue(code));
  await f.test.send(true);
  expect(f.test.state.phase).toBe("failed");
  expect(f.test.state.message).toContain(expected);
  expect(f.test.state.message).not.toContain("提醒声音");
  expect(f.submit).toHaveBeenCalledOnce();
});

it("routes the content-free failure through the submitted Tauri channel and disposes it", async () => {
  const callbacks = new Map<number, (input: unknown) => void>();
  const invoke = vi.fn(
    async (_cmd: string, _args: Record<string, unknown>) => "submitted",
  );
  vi.stubGlobal("window", {
    __TAURI_INTERNALS__: {
      invoke,
      transformCallback(callback: (input: unknown) => void) {
        callbacks.set(7, callback);
        return 7;
      },
      unregisterCallback(id: number) {
        callbacks.delete(id);
      },
    },
  });
  const test = new NotificationTest(vi.fn());
  try {
    await test.send(true);
    expect(invoke).toHaveBeenCalledOnce();
    const [command, args] = invoke.mock.calls[0];
    expect(command).toBe("desktop_notification_test");
    expect(JSON.parse(JSON.stringify(args))).toEqual({
      rendererNonce: expect.stringMatching(/^[0-9a-f]{32}$/),
      sequence: 1,
      onFailure: "__CHANNEL__:7",
    });
    const deliver = callbacks.get(7)!;
    deliver({ index: 0, message: "private detail" });
    expect(test.state.phase).toBe("submitted");
    deliver({ index: 1, message: null });
    expect(test.state).toEqual({ phase: "failed", message: S.rejected });
    deliver({ index: 2, end: true });
    expect(callbacks.size).toBe(0);
  } finally {
    test.release();
    vi.unstubAllGlobals();
  }
});

it("allows an immediate explicit retry after Failed even while Show is returning", async () => {
  const first = deferred<unknown>();
  const next = deferred<unknown>();
  const f = fixture(
    vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(next.promise),
  );
  const sending = f.test.send(true);
  f.submit.mock.calls[0][1]();
  const retry = f.test.send(true);
  expect(f.submit).toHaveBeenCalledTimes(2);
  first.resolve("submitted");
  await sending;
  expect(f.test.state.phase).toBe("pending");
  next.resolve("submitted");
  await retry;
  expect(f.test.state.phase).toBe("submitted");
});
