import { describe, expect, it, vi } from "vitest";
import {
  DesktopNotifications,
  NOTIFICATION_STRINGS,
} from "./desktop_notifications";
import {
  applyConnectionLost,
  applyElicitation,
  applyPermissionRequest,
  applyTurnEnd,
  freshThreadState,
} from "./session_projection";

const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const saved = (enabled: boolean, sound = false, successEnabled = false) => ({
  enabled,
  successEnabled,
  sound,
  permission: "authorized",
  systemAlert: true,
  systemSound: true,
  clickRequiresRunning: false,
});
function fixture(enabled = true) {
  const read = vi.fn(async (): Promise<unknown> => saved(enabled));
  const save = vi.fn(
    async (
      value: boolean,
      sound: boolean,
      successEnabled: boolean,
    ): Promise<unknown> => saved(value, sound, successEnabled),
  );
  const submit = vi.fn(
    async (
      _kind: string,
      _sequence: number,
      _targetKey: string,
      _rendererNonce: string,
    ) => "submitted",
  );
  const background = vi.fn(() => true);
  const withdraw = vi.fn(async () => ({ state: "unknown" }));
  const notifications = new DesktopNotifications({
    withdraw,
    read,
    save,
    submit,
    background,
  });
  const s = freshThreadState(
    "private-path-key",
    "private-agent",
    "/private-path",
    "private-id",
  );
  s.connectionId = "connection-1";
  s.title = "private conversation title";
  return { notifications, read, save, submit, withdraw, background, s };
}
const approval = {
  kind: "permissionRequest",
  requestId: "approval-1",
  toolCall: { title: "secret command", toolCallId: "tool-1" },
  options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
};
const question = {
  kind: "elicitation",
  requestId: "question-1",
  message: "private question",
};

describe("desktop reminder preferences", () => {
  it("keeps unavailable Windows banner and sound status unknown and states the running-only click scope", async () => {
    const f = fixture();
    f.read.mockResolvedValueOnce({
      ...saved(true),
      systemAlert: null,
      systemSound: null,
      clickRequiresRunning: true,
    });
    await f.notifications.load();
    expect(f.notifications.snapshot()).toMatchObject({
      ready: true,
      enabled: true,
      systemAlert: null,
      systemSound: null,
      clickRequiresRunning: true,
      error: null,
    });
  });
  it("keeps sound on until explicitly disabled after both reminder switches are off", async () => {
    const f = fixture();
    const unknown = (enabled: boolean, sound: boolean, success: boolean) => ({
      ...saved(enabled, sound, success),
      permission: "unknown",
      clickRequiresRunning: true,
      systemAlert: null,
      systemSound: null,
    });
    f.read.mockResolvedValueOnce(unknown(true, true, true));
    f.save.mockImplementation(async (...args) => unknown(...args));
    await f.notifications.load();
    await f.notifications.setEnabled(false);
    await f.notifications.setSuccessEnabled(false);
    expect(f.notifications.snapshot().sound).toBe(true);
    await f.notifications.setSound(false);
    expect(f.save.mock.calls).toEqual([
      [false, true, true],
      [false, true, false],
      [false, false, false],
    ]);
    expect(f.notifications.snapshot()).toMatchObject({
      sound: false,
      permission: "unknown",
      error: null,
    });
    expect(f.submit).not.toHaveBeenCalled();
  });
  it("reports denied system permission without showing enabled and does not auto retry", async () => {
    const f = fixture(false);
    await f.notifications.load();
    f.save.mockResolvedValueOnce({ ...saved(false), permission: "denied" });
    await f.notifications.setEnabled(true);
    expect(f.notifications.snapshot()).toMatchObject({
      enabled: false,
      permission: "denied",
      error: NOTIFICATION_STRINGS.permissionDenied,
    });
    await settle();
    expect(f.save).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      error: "系统通知许可尚未确认，请重新检查",
      message: NOTIFICATION_STRINGS.permissionUnknown,
    },
    {
      error: "系统通知暂不可用",
      message: "系统通知暂不可用。请稍后重新检查；提醒仍使用之前的选择。",
    },
  ])(
    "explains a fixed system-permission failure without changing saved choices or retrying: $error",
    async ({ error, message }) => {
      const f = fixture(false);
      f.read.mockResolvedValueOnce(saved(false, true));
      await f.notifications.load();
      f.save.mockRejectedValueOnce(error);
      await f.notifications.setEnabled(true);
      expect(f.notifications.snapshot()).toMatchObject({
        enabled: false,
        sound: true,
        permission: "authorized",
        saving: false,
        error: message,
      });
      await settle();
      expect(f.save).toHaveBeenCalledExactlyOnceWith(true, true, false);
      expect(f.submit).not.toHaveBeenCalled();
    },
  );

  it.each([
    "系统通知许可尚未确认，原设置保持不变",
    new Error("系统通知许可尚未确认，请重新检查"),
  ])(
    "recognizes only the exact known permission error when it is returned directly or as an Error: %j",
    async (error) => {
      const f = fixture(false);
      await f.notifications.load();
      f.save.mockRejectedValueOnce(error);
      await f.notifications.setEnabled(true);
      expect(f.notifications.snapshot()).toMatchObject({
        enabled: false,
        saving: false,
        error: NOTIFICATION_STRINGS.permissionUnknown,
      });
      expect(f.save).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    "系统通知暂不可用：private-provider-details",
    "private-database-details",
    { message: "系统通知暂不可用", privateDetail: "private-value" },
  ])(
    "does not expose unknown or storage failures that resemble a permission error: %j",
    async (error) => {
      const f = fixture();
      await f.notifications.load();
      f.save.mockRejectedValueOnce(error);
      await f.notifications.setSound(true);
      expect(f.notifications.snapshot()).toMatchObject({
        enabled: true,
        sound: false,
        saving: false,
        error: NOTIFICATION_STRINGS.saveError,
      });
      await settle();
      expect(f.save).toHaveBeenCalledExactlyOnceWith(true, true, false);
      expect(f.submit).not.toHaveBeenCalled();
    },
  );

  it("stores a quiet default and keeps the explicit sound choice separate from system permission", async () => {
    const f = fixture(false);
    await f.notifications.load();
    expect(f.notifications.snapshot().sound).toBe(false);
    await f.notifications.setSound(true);
    expect(f.save).toHaveBeenCalledExactlyOnceWith(false, true, false);
    expect(f.notifications.snapshot()).toMatchObject({
      enabled: false,
      sound: true,
    });
  });

  it("refreshes changed system settings without applying a late read over a newer user choice", async () => {
    const f = fixture(false);
    await f.notifications.load();
    const read = deferred<unknown>();
    f.read.mockReturnValueOnce(read.promise);
    const reading = f.notifications.load(true);
    await f.notifications.setEnabled(true);
    read.resolve({ ...saved(false), permission: "denied" });
    await reading;
    expect(f.notifications.snapshot()).toMatchObject({
      enabled: true,
      permission: "authorized",
    });
  });
  it("starts off, stays off until read, and never writes a default on startup", async () => {
    const f = fixture(false);
    expect(f.notifications.snapshot().enabled).toBe(false);
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(f.save).not.toHaveBeenCalled();
    expect(f.submit).not.toHaveBeenCalled();
    expect(f.notifications.snapshot()).toMatchObject({
      enabled: false,
      ready: true,
    });
  });

  it("preserves unreadable records and requires a successful retry before allowing a write", async () => {
    const f = fixture();
    f.read.mockResolvedValueOnce({ enabled: true });
    await f.notifications.load();
    await f.notifications.setEnabled(true);
    expect(f.save).not.toHaveBeenCalled();
    expect(f.notifications.snapshot()).toMatchObject({
      enabled: false,
      ready: false,
      error: NOTIFICATION_STRINGS.loadError,
    });
    await f.notifications.load();
    expect(f.notifications.snapshot()).toMatchObject({
      enabled: true,
      ready: true,
      error: null,
    });
  });

  it("serializes explicit changes, retains the original value on failure, then accepts a retry", async () => {
    const f = fixture();
    await f.notifications.load();
    const saving = deferred<unknown>();
    f.save.mockReturnValueOnce(saving.promise);
    const change = f.notifications.setEnabled(false);
    await f.notifications.setEnabled(false);
    expect(f.save).toHaveBeenCalledTimes(1);
    expect(f.notifications.snapshot()).toMatchObject({
      enabled: true,
      saving: true,
    });
    saving.resolve(saved(false));
    await change;
    f.save.mockRejectedValueOnce(new Error("private database details"));
    await f.notifications.setEnabled(true);
    expect(f.notifications.snapshot()).toMatchObject({
      enabled: false,
      saving: false,
      error: NOTIFICATION_STRINGS.saveError,
    });
    await f.notifications.setEnabled(true);
    expect(f.notifications.snapshot()).toMatchObject({
      enabled: true,
      error: null,
    });
  });

  it("does not let an in-flight reminder escape a new disable choice", async () => {
    const f = fixture();
    await f.notifications.load();
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await f.notifications.setEnabled(false);
    await settle();
    expect(f.submit).not.toHaveBeenCalled();
  });
});

describe("live, content-free desktop reminders", () => {
  it("notifies a live browser approval once without requiring an Agent permission event", async () => {
    const f = fixture();
    f.s.browserReadRequestId = "browser-request";
    const current = () => true;
    f.notifications.observeBrowserRequest(f.s, "browser-request", current);
    f.notifications.observeBrowserRequest(f.s, "browser-request", current);
    await settle();
    expect(f.submit.mock.calls).toEqual([
      ["approval", 1, f.s.key, expect.stringMatching(/^[a-f0-9]{32}$/)],
    ]);
    expect(f.s.pendingPermissions).toEqual([]);
  });

  it.each(["cancelled", "owner-replaced", "disconnected", "foreground"])(
    "drops a %s browser approval before its asynchronous submission",
    async (change) => {
      const f = fixture();
      const reading = deferred<unknown>();
      f.read.mockReturnValueOnce(reading.promise);
      f.s.browserReadRequestId = "browser-request";
      let ownerCurrent = true;
      f.notifications.observeBrowserRequest(
        f.s,
        "browser-request",
        () => ownerCurrent,
      );
      await settle();
      if (change === "cancelled") f.s.browserReadRequestId = null;
      if (change === "owner-replaced") ownerCurrent = false;
      if (change === "disconnected") f.s.connectionLost = true;
      if (change === "foreground") f.background.mockReturnValue(false);
      reading.resolve(saved(true));
      await settle();
      expect(f.submit).not.toHaveBeenCalled();
    },
  );

  it("never turns a browser request seen in the foreground into a later background reminder", async () => {
    const f = fixture();
    f.s.browserReadRequestId = "browser-request";
    f.background.mockReturnValue(false);
    f.notifications.observeBrowserRequest(f.s, "browser-request", () => true);
    f.background.mockReturnValue(true);
    f.notifications.observeBrowserRequest(f.s, "browser-request", () => true);
    await settle();
    expect(f.read).not.toHaveBeenCalled();
    expect(f.submit).not.toHaveBeenCalled();
  });

  it("uses a fresh renderer identity after reload while retaining per-renderer sequence order", async () => {
    const first = fixture();
    const restarted = fixture();
    for (const f of [first, restarted]) {
      await f.notifications.load();
      f.notifications.observe(f.s, approval, true);
      applyPermissionRequest(f.s, approval);
      await settle();
    }
    expect(first.submit.mock.calls[0][1]).toBe(1);
    expect(restarted.submit.mock.calls[0][1]).toBe(1);
    expect(first.submit.mock.calls[0][3]).not.toBe(
      restarted.submit.mock.calls[0][3],
    );
  });
  it("sends once for a newly pending request and never includes its content or location", async () => {
    const f = fixture();
    await f.notifications.load();
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    f.notifications.observe(f.s, approval, true);
    await settle();
    f.notifications.observe(f.s, approval, true);
    await settle();
    expect(f.submit.mock.calls).toEqual([
      ["approval", 1, f.s.key, expect.stringMatching(/^[a-f0-9]{32}$/)],
    ]);
    f.notifications.observe(f.s, question, true);
    applyElicitation(f.s, question);
    await settle();
    expect(f.submit.mock.calls).toEqual([
      ["approval", 1, f.s.key, expect.stringMatching(/^[a-f0-9]{32}$/)],
      ["question", 2, f.s.key, expect.stringMatching(/^[a-f0-9]{32}$/)],
    ]);
    expect(JSON.stringify(f.submit.mock.calls)).not.toMatch(
      /private conversation title|secret command|private question|question-1/,
    );
  });

  it("does not notify history, ordinary output, an active window, or previously pending cards", async () => {
    const f = fixture();
    f.notifications.observe(f.s, approval, false);
    f.notifications.observe(
      f.s,
      { kind: "notification", params: { text: "secret" } },
      true,
    );
    f.notifications.observe(
      f.s,
      { update: { sessionUpdate: "agent_message_chunk" } },
      true,
    );
    f.background.mockReturnValue(false);
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    f.background.mockReturnValue(true);
    f.notifications.observe(f.s, approval, true);
    await settle();
    expect(f.read).not.toHaveBeenCalled();
    expect(f.submit).not.toHaveBeenCalled();
  });

  it.each(["answered", "foreground", "new-connection"])(
    "discards %s reminders while the initial preference is loading",
    async (change) => {
      const f = fixture();
      const reading = deferred<unknown>();
      f.read.mockReturnValue(reading.promise);
      f.notifications.observe(f.s, question, true);
      applyElicitation(f.s, question);
      await settle();
      if (change === "answered") f.s.pendingElicitations = [];
      if (change === "foreground") f.background.mockReturnValue(false);
      if (change === "new-connection") f.s.connectionId = "connection-2";
      reading.resolve(saved(true));
      await settle();
      expect(f.submit).not.toHaveBeenCalled();
    },
  );

  it("reports an active unexpected loss once, but ignores idle and user-initiated closes", async () => {
    for (const reason of [
      "user",
      "idle",
      "shutdown",
      "configuration",
      "unexpected",
    ]) {
      const f = fixture();
      await f.notifications.load();
      const event = { kind: "connectionLost", closeReason: reason };
      f.notifications.observe(f.s, event, true);
      f.s.running = true;
      f.notifications.observe(f.s, event, true);
      applyConnectionLost(f.s, reason);
      f.notifications.observe(f.s, event, true);
      await settle();
      expect(f.submit).toHaveBeenCalledTimes(reason === "unexpected" ? 1 : 0);
    }
  });

  it.each(["end_turn", "cancelled", "refusal", "max_tokens", "future-result"])(
    "keeps %s distinct from successful completion",
    async (stopReason) => {
      const f = fixture();
      await f.notifications.load();
      f.s.running = true;
      const event = { kind: "turnEnd", stopReason };
      f.notifications.observe(f.s, event, true);
      applyTurnEnd(f.s, event);
      f.notifications.observe(f.s, event, true);
      await settle();
      expect(f.submit).toHaveBeenCalledTimes(
        ["end_turn", "cancelled"].includes(stopReason) ? 0 : 1,
      );
    },
  );

  it("does not retry a rejected submission or expose its error payload", async () => {
    const f = fixture();
    f.submit.mockRejectedValue(new Error("private OS payload"));
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    f.notifications.observe(f.s, approval, true);
    await settle();
    expect(f.submit).toHaveBeenCalledTimes(1);
    expect(f.notifications.snapshot().submissionError).toBe(
      NOTIFICATION_STRINGS.submitError,
    );
  });

  it("keeps new reminders available after 256 Windows settings failures", async () => {
    const f = fixture();
    await f.notifications.load();
    f.submit.mockRejectedValue("WINDOWS_NOTIFICATION_NOT_FOUND");
    const interrupted = { kind: "turnEnd", stopReason: "unconfirmed" };
    for (let round = 0; round < 256; round++) {
      f.s.roundItemBase = round;
      f.s.running = true;
      f.notifications.observe(f.s, interrupted, true);
      applyTurnEnd(f.s, interrupted);
      await settle();
    }
    expect(f.submit).toHaveBeenCalledTimes(256);
    f.submit.mockResolvedValue("submitted");
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    expect(f.submit).toHaveBeenCalledTimes(257);
    expect(f.notifications.snapshot().submissionError).toBeNull();
    expect(f.notifications.diagnostic()).toMatchObject({
      frontend: { kind: "approval", phase: "submitted" },
      backendAttempt: { sequence: 257 },
    });
  });

  it.each([
    ["WINDOWS_NOTIFICATION_PREPARE", NOTIFICATION_STRINGS.windowsPrepare],
    ["WINDOWS_NOTIFICATION_START", NOTIFICATION_STRINGS.windowsStart],
    ["WINDOWS_NOTIFICATION_SETTINGS", NOTIFICATION_STRINGS.windowsSettings],
    ["WINDOWS_NOTIFICATION_NOT_FOUND", NOTIFICATION_STRINGS.windowsNotFound],
  ])(
    "retires %s before dispatch without a retry or withdrawal",
    async (code, message) => {
      const f = fixture();
      await f.notifications.load();
      f.submit.mockRejectedValueOnce(code);
      f.notifications.observe(f.s, approval, true);
      applyPermissionRequest(f.s, approval);
      await settle();
      f.notifications.observe(f.s, approval, true);
      f.s.connectionId = "replacement";
      f.notifications.checkSuccess();
      await settle();
      expect(f.submit).toHaveBeenCalledTimes(1);
      expect(f.withdraw).not.toHaveBeenCalled();
      expect(f.notifications.snapshot().submissionError).toBe(
        `上次提醒未提交。${message}`,
      );
      expect(f.notifications.diagnostic()).toMatchObject({
        frontend: { phase: "suppressed", reason: "suppressed" },
        backendAttempt: { sequence: 1 },
      });
    },
  );

  it.each([
    "WINDOWS_NOTIFICATION_SETTINGS: private",
    "WINDOWS_NOTIFICATION_REJECTED",
    "constructor",
  ])(
    "keeps the exact withdrawal for an unconfirmed result %s",
    async (error) => {
      const f = fixture();
      f.submit.mockRejectedValueOnce(error);
      await f.notifications.load();
      f.notifications.observe(f.s, question, true);
      applyElicitation(f.s, question);
      await settle();
      expect(f.notifications.snapshot().submissionError).toBe(
        NOTIFICATION_STRINGS.submitError,
      );
      expect(f.notifications.diagnostic().frontend.phase).toBe("unconfirmed");
      f.s.connectionId = "replacement";
      f.notifications.checkSuccess();
      await settle();
      expect(f.withdraw).toHaveBeenCalledExactlyOnceWith(
        f.submit.mock.calls[0][3],
        1,
      );
      expect(f.submit).toHaveBeenCalledTimes(1);
    },
  );

  it("remembers an unknown outcome after submission and merges repeated abnormal receipts without losing new rounds", async () => {
    const f = fixture();
    await f.notifications.load();
    f.s.running = true;
    f.s.activeToolCallIds = ["still-running-tool"];
    const unknown = { kind: "turnEnd", stopReason: "unconfirmed" };
    f.notifications.observe(f.s, unknown, true);
    applyTurnEnd(f.s, unknown);
    await settle();
    f.notifications.observe(f.s, unknown, true);
    f.notifications.observe(f.s, { kind: "serviceUnavailable" }, true);
    await settle();
    expect(f.submit).toHaveBeenCalledTimes(1);
    f.s.roundItemBase = f.s.items.length;
    f.s.running = true;
    f.notifications.observe(f.s, unknown, true);
    applyTurnEnd(f.s, unknown);
    await settle();
    expect(f.submit).toHaveBeenCalledTimes(2);
    f.s.connectionId = "replacement";
    f.notifications.observe(f.s, unknown, true);
    await settle();
    expect(f.submit).toHaveBeenCalledTimes(3);
  });

  it("does not replay an abnormal foreground event after losing focus or enabling reminders", async () => {
    const f = fixture(false);
    await f.notifications.load();
    f.s.activeToolCallIds = ["unconfirmed"];
    const event = { kind: "turnEnd", stopReason: "unknown" };
    f.background.mockReturnValue(false);
    f.notifications.observe(f.s, event, true);
    f.background.mockReturnValue(true);
    await f.notifications.setEnabled(true);
    f.notifications.observe(f.s, event, true);
    await settle();
    expect(f.submit).not.toHaveBeenCalled();
  });
});

describe("last desktop reminder diagnostic", () => {
  it("starts empty and never records history or unknown output as a candidate", async () => {
    const f = fixture();
    const initial = f.notifications.diagnostic();
    expect(initial).toMatchObject({
      version: 1,
      frontend: { kind: null, source: null, phase: "none", background: null },
      backendAttempt: null,
    });
    f.notifications.observe(f.s, approval, false);
    f.notifications.observe(
      f.s,
      { kind: "notification", text: "private" },
      true,
    );
    f.notifications.observe(
      f.s,
      { update: { sessionUpdate: "_future" } },
      true,
    );
    await settle();
    expect(f.notifications.diagnostic()).toEqual(initial);
    expect(f.background).not.toHaveBeenCalled();
  });

  it("keeps the actual observation-time foreground decision after later focus and preference changes", async () => {
    const f = fixture();
    f.background.mockReturnValue(false);
    f.notifications.observe(f.s, approval, true);
    const recorded = f.notifications.diagnostic();
    f.background.mockReturnValue(true);
    await f.notifications.load();
    f.notifications.observe(f.s, approval, true);
    expect(f.notifications.diagnostic()).toEqual(recorded);
    expect(recorded).toMatchObject({
      frontend: {
        kind: "approval",
        source: "agent",
        phase: "skipped",
        reason: "foreground",
        background: false,
        ready: false,
      },
      backendAttempt: null,
    });
    expect(f.background).toHaveBeenCalledTimes(1);
    expect(f.submit).not.toHaveBeenCalled();
  });

  it.each([
    ["not_ready", "malformed"],
    ["disabled", "disabled"],
    ["saving", "saving"],
    ["preferences_changed", "preferences_changed"],
    ["connection_changed", "connection_changed"],
    ["foreground", "foreground"],
    ["not_pending", "answered"],
  ] as const)(
    "records the %s submission gate without submitting",
    async (reason, change) => {
      const f = fixture();
      const reading = deferred<unknown>();
      const saving = deferred<unknown>();
      if (change === "saving") {
        await f.notifications.load();
        f.save.mockReturnValueOnce(saving.promise);
      } else {
        f.read.mockReturnValueOnce(reading.promise);
      }
      let preferenceChanged = false;
      const unsubscribe = f.notifications.subscribe(() => {
        if (
          change === "preferences_changed" &&
          f.notifications.snapshot().ready &&
          !preferenceChanged
        ) {
          preferenceChanged = true;
          void f.notifications.setSound(true);
        }
      });
      f.notifications.observe(f.s, question, true);
      applyElicitation(f.s, question);
      if (change === "saving") void f.notifications.setSound(true);
      if (change === "connection_changed") f.s.connectionId = "connection-2";
      if (change === "foreground") f.background.mockReturnValue(false);
      if (change === "answered") f.s.pendingElicitations = [];
      reading.resolve(
        change === "malformed" ? {} : saved(change !== "disabled"),
      );
      await settle();
      unsubscribe();
      expect(f.submit).not.toHaveBeenCalled();
      expect(f.notifications.diagnostic()).toMatchObject({
        frontend: {
          phase: "skipped",
          reason,
          background: change === "foreground" ? false : true,
        },
        backendAttempt: null,
      });
      if (change === "saving") {
        saving.resolve(saved(true, true));
        await settle();
      }
    },
  );

  it.each(["submitted", "suppressed", "invalid", "rejected"])(
    "records the %s submit receipt without exposing payloads or retrying",
    async (receipt) => {
      const f = fixture();
      const waiting = deferred<string>();
      f.submit.mockReturnValueOnce(waiting.promise);
      await f.notifications.load();
      f.notifications.observe(f.s, approval, true);
      applyPermissionRequest(f.s, approval);
      await settle();
      const pending = f.notifications.diagnostic();
      expect(pending).toMatchObject({
        frontend: { phase: "submitting", reason: "none", background: true },
        backendAttempt: {
          sequence: 1,
          rendererNonce: f.submit.mock.calls[0][3],
        },
      });
      // A caller cannot mutate either nested part of the retained diagnostic.
      pending.frontend.phase = "none";
      pending.backendAttempt!.sequence = 999;
      expect(f.notifications.diagnostic().frontend.phase).toBe("submitting");
      expect(f.notifications.diagnostic().backendAttempt!.sequence).toBe(1);
      if (receipt === "rejected") {
        waiting.reject(new Error("private OS error"));
      } else waiting.resolve(receipt);
      await settle();
      const expected = ["submitted", "suppressed"].includes(receipt)
        ? receipt
        : "unconfirmed";
      expect(f.notifications.diagnostic().frontend).toMatchObject({
        phase: expected,
        reason: expected,
      });
      expect(JSON.stringify(f.notifications.diagnostic())).not.toMatch(
        /private-path|private-agent|private-id|private conversation title|secret command|approval-1|unsupported receipt/,
      );
      f.notifications.observe(f.s, approval, true);
      await settle();
      expect(f.submit).toHaveBeenCalledTimes(1);
    },
  );

  it("does not attach an older successful receipt to a newer skipped candidate", async () => {
    const f = fixture();
    const submitted = deferred<string>();
    f.submit.mockReturnValueOnce(submitted.promise);
    await f.notifications.load();
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    f.background.mockReturnValue(false);
    f.notifications.observe(f.s, question, true);
    applyElicitation(f.s, question);
    const latest = f.notifications.diagnostic();
    submitted.resolve("submitted");
    await settle();
    expect(f.notifications.diagnostic()).toEqual(latest);
    expect(latest).toMatchObject({
      frontend: { kind: "question", phase: "skipped", reason: "foreground" },
      backendAttempt: null,
    });
  });

  it("retains submission-time preferences when the receipt arrives after a user preference change", async () => {
    const f = fixture();
    const submitted = deferred<string>();
    f.submit.mockReturnValueOnce(submitted.promise);
    await f.notifications.load();
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    await f.notifications.setEnabled(false);
    f.background.mockReturnValue(false);
    submitted.resolve("submitted");
    await settle();
    expect(f.notifications.snapshot().enabled).toBe(false);
    expect(f.notifications.diagnostic().frontend).toMatchObject({
      phase: "submitted",
      ready: true,
      enabled: true,
      saving: false,
      background: true,
    });
    expect(f.background).toHaveBeenCalledTimes(2);
  });

  it.each(["withdrawal first", "suppression first"])(
    "keeps an exact withdrawal and the original preferences (%s)",
    async (order) => {
      const f = fixture();
      const submission = deferred<string>();
      const withdrawal = deferred<{ state: string }>();
      f.submit.mockReturnValueOnce(submission.promise);
      f.withdraw.mockReturnValueOnce(withdrawal.promise);
      await f.notifications.load();
      f.notifications.observe(f.s, approval, true);
      applyPermissionRequest(f.s, approval);
      await settle();
      const pending = f.notifications.diagnostic();
      expect(pending.frontend.phase).toBe("submitting");
      f.s.pendingPermissions = [];
      f.notifications.checkSuccess();
      expect(f.withdraw).toHaveBeenCalledExactlyOnceWith(
        f.submit.mock.calls[0][3],
        f.submit.mock.calls[0][1],
      );
      await f.notifications.setEnabled(false);
      if (order === "suppression first") {
        submission.resolve("suppressed");
        await settle();
        expect(f.notifications.diagnostic().frontend).toMatchObject({
          phase: "suppressed",
          reason: "suppressed",
        });
        withdrawal.resolve({ state: "withdrawn" });
      } else {
        withdrawal.resolve({ state: "withdrawn" });
        await settle();
        submission.resolve("suppressed");
      }
      await settle();
      expect(f.notifications.snapshot().enabled).toBe(false);
      expect(f.notifications.diagnostic()).toEqual({
        ...pending,
        frontend: {
          ...pending.frontend,
          phase: "suppressed",
          reason: "not_pending",
        },
      });
      expect(f.submit).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["withdrawal first", "failure first"])(
    "keeps a definite Windows failure when retirement races it (%s)",
    async (order) => {
      const f = fixture();
      const submission = deferred<string>();
      const withdrawal = deferred<{ state: string }>();
      f.submit.mockReturnValueOnce(submission.promise);
      f.withdraw.mockReturnValueOnce(withdrawal.promise);
      await f.notifications.load();
      f.notifications.observe(f.s, approval, true);
      applyPermissionRequest(f.s, approval);
      await settle();
      f.s.connectionId = "replacement";
      f.notifications.checkSuccess();
      expect(f.withdraw).toHaveBeenCalledExactlyOnceWith(
        f.submit.mock.calls[0][3],
        1,
      );
      if (order === "withdrawal first") {
        withdrawal.resolve({ state: "unknown" });
        await settle();
        expect(f.notifications.diagnostic().frontend.phase).toBe("unconfirmed");
        submission.reject("WINDOWS_NOTIFICATION_SETTINGS");
      } else {
        submission.reject("WINDOWS_NOTIFICATION_SETTINGS");
        await settle();
        withdrawal.reject(new Error("private transport failure"));
      }
      await settle();
      expect(f.notifications.diagnostic()).toMatchObject({
        frontend: { phase: "suppressed", reason: "suppressed" },
        backendAttempt: { sequence: 1 },
      });
      await f.notifications.load(true);
      expect(f.notifications.snapshot()).toMatchObject({
        permission: "authorized",
        submissionError: `上次提醒未提交。${NOTIFICATION_STRINGS.windowsSettings}`,
      });
      expect(f.submit).toHaveBeenCalledTimes(1);
    },
  );

  it("does not attach a retired withdrawal to a newer submitted reminder", async () => {
    const f = fixture();
    const submission = deferred<string>();
    const withdrawal = deferred<{ state: string }>();
    f.submit.mockReturnValueOnce(submission.promise);
    f.withdraw.mockReturnValueOnce(withdrawal.promise);
    await f.notifications.load();
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    f.s.connectionId = "replacement";
    f.notifications.checkSuccess();
    expect(f.withdraw).toHaveBeenCalledExactlyOnceWith(
      f.submit.mock.calls[0][3],
      1,
    );
    f.notifications.observe(f.s, question, true);
    applyElicitation(f.s, question);
    await settle();
    const latest = f.notifications.diagnostic();
    expect(latest.frontend.phase).toBe("submitted");
    withdrawal.resolve({ state: "unknown" });
    await settle();
    expect(f.notifications.snapshot().submissionError).toBeNull();
    submission.reject("WINDOWS_NOTIFICATION_SETTINGS");
    await settle();
    expect(f.notifications.snapshot().submissionError).toBeNull();
    expect(f.notifications.diagnostic()).toEqual(latest);
  });

  it("does not let a late settings failure replace a newer successful reminder", async () => {
    const f = fixture();
    const old = deferred<string>();
    f.submit.mockReturnValueOnce(old.promise);
    await f.notifications.load();
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    f.notifications.observe(f.s, question, true);
    applyElicitation(f.s, question);
    await settle();
    const latest = f.notifications.diagnostic();
    old.reject("WINDOWS_NOTIFICATION_SETTINGS");
    await settle();
    f.s.connectionId = "replacement";
    f.notifications.checkSuccess();
    expect(f.withdraw).not.toHaveBeenCalled();
    expect(f.notifications.snapshot().submissionError).toBeNull();
    expect(f.notifications.diagnostic()).toEqual(latest);
    expect(latest.frontend.phase).toBe("submitted");
  });

  it("keeps the latest Windows settings error when an older submission times out", async () => {
    const f = fixture();
    const old = deferred<string>();
    f.submit
      .mockReturnValueOnce(old.promise)
      .mockRejectedValueOnce("WINDOWS_NOTIFICATION_NOT_FOUND");
    await f.notifications.load();

    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    expect(f.notifications.diagnostic()).toMatchObject({
      frontend: { kind: "approval", phase: "submitting" },
      backendAttempt: { sequence: 1 },
    });

    f.notifications.observe(f.s, question, true);
    applyElicitation(f.s, question);
    await settle();
    const latest = f.notifications.diagnostic();
    expect(latest).toMatchObject({
      frontend: { kind: "question", phase: "suppressed" },
      backendAttempt: { sequence: 2 },
    });
    const expected = NOTIFICATION_STRINGS.notSubmitted(
      NOTIFICATION_STRINGS.windowsNotFound,
    );
    expect(f.notifications.snapshot().submissionError).toBe(expected);

    old.reject("提醒提交结果尚未确认，不会自动重试");
    await settle();
    expect(f.submit).toHaveBeenCalledTimes(2);
    expect(f.notifications.diagnostic()).toEqual(latest);
    expect(f.notifications.snapshot().submissionError).toBe(expected);
  });

  it("reports an unknown outcome when the current submission follows a settings failure", async () => {
    const f = fixture();
    f.submit
      .mockRejectedValueOnce("WINDOWS_NOTIFICATION_NOT_FOUND")
      .mockRejectedValueOnce(new Error("unconfirmed"));
    await f.notifications.load();
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    expect(f.notifications.snapshot().submissionError).toBe(
      NOTIFICATION_STRINGS.notSubmitted(NOTIFICATION_STRINGS.windowsNotFound),
    );
    f.notifications.observe(f.s, question, true);
    applyElicitation(f.s, question);
    await settle();
    expect(f.notifications.diagnostic()).toMatchObject({
      frontend: { kind: "question", phase: "unconfirmed" },
      backendAttempt: { sequence: 2 },
    });
    expect(f.notifications.snapshot().submissionError).toBe(
      NOTIFICATION_STRINGS.submitError,
    );
    expect(f.submit).toHaveBeenCalledTimes(2);
  });

  it("does not let a skipped foreground event hide a later submission timeout", async () => {
    const f = fixture();
    const current = deferred<string>();
    f.submit
      .mockRejectedValueOnce("WINDOWS_NOTIFICATION_NOT_FOUND")
      .mockReturnValueOnce(current.promise);
    await f.notifications.load();
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    expect(f.notifications.snapshot().submissionError).toBe(
      NOTIFICATION_STRINGS.notSubmitted(NOTIFICATION_STRINGS.windowsNotFound),
    );
    f.notifications.observe(f.s, question, true);
    applyElicitation(f.s, question);
    await settle();
    expect(f.notifications.diagnostic().backendAttempt?.sequence).toBe(2);
    f.background.mockReturnValue(false);
    const skipped = { ...approval, requestId: "approval-3" };
    f.notifications.observe(f.s, skipped, true);
    applyPermissionRequest(f.s, skipped);
    await settle();
    const latest = f.notifications.diagnostic();
    expect(latest.frontend.phase).toBe("skipped");
    current.reject(new Error("unconfirmed"));
    await settle();
    expect(f.submit).toHaveBeenCalledTimes(2);
    expect(f.notifications.diagnostic()).toEqual(latest);
    expect(f.notifications.snapshot().submissionError).toBe(
      NOTIFICATION_STRINGS.submitError,
    );
  });

  it.each(["rejected", "submitted", "withdrawal unknown"])(
    "uses the last actual submission after a foreground skip (%s)",
    async (outcome) => {
      const f = fixture();
      const current = deferred<string>();
      f.submit
        .mockRejectedValueOnce("WINDOWS_NOTIFICATION_SETTINGS")
        .mockReturnValueOnce(current.promise);
      await f.notifications.load();
      f.notifications.observe(f.s, approval, true);
      applyPermissionRequest(f.s, approval);
      await settle();
      expect(f.notifications.snapshot().submissionError).toBeTruthy();

      f.notifications.observe(f.s, question, true);
      applyElicitation(f.s, question);
      await settle();
      expect(f.notifications.diagnostic().backendAttempt?.sequence).toBe(2);
      f.background.mockReturnValue(false);
      const skipped = { ...approval, requestId: "foreground-3" };
      f.notifications.observe(f.s, skipped, true);
      applyPermissionRequest(f.s, skipped);
      await settle();
      const latest = f.notifications.diagnostic();
      expect(latest.frontend.phase).toBe("skipped");
      if (outcome === "rejected")
        current.reject("WINDOWS_NOTIFICATION_NOT_FOUND");
      else if (outcome === "submitted") current.resolve("submitted");
      else {
        f.withdraw.mockResolvedValueOnce({ state: "unknown" });
        f.s.connectionId = "replacement";
        f.notifications.checkSuccess();
        expect(f.withdraw).toHaveBeenCalledExactlyOnceWith(
          f.submit.mock.calls[1][3],
          2,
        );
      }
      await settle();
      expect(f.submit).toHaveBeenCalledTimes(2);
      expect(f.notifications.diagnostic()).toEqual(latest);
      expect(f.notifications.snapshot().submissionError).toBe(
        outcome === "rejected"
          ? NOTIFICATION_STRINGS.notSubmitted(
              NOTIFICATION_STRINGS.windowsNotFound,
            )
          : outcome === "submitted"
            ? null
            : NOTIFICATION_STRINGS.submitError,
      );
    },
  );

  it("does not attach an older rejection to a newer submitted candidate", async () => {
    const f = fixture();
    let rejectOld!: (error: unknown) => void;
    f.submit.mockReturnValueOnce(
      new Promise<string>((_, reject) => {
        rejectOld = reject;
      }),
    );
    await f.notifications.load();
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    f.notifications.observe(f.s, question, true);
    applyElicitation(f.s, question);
    await settle();
    const latest = f.notifications.diagnostic();
    rejectOld(new Error("private OS error"));
    await settle();
    expect(f.notifications.diagnostic()).toEqual(latest);
    expect(latest).toMatchObject({
      frontend: { kind: "question", phase: "submitted" },
      backendAttempt: { sequence: 2 },
    });
    // The unresolved attempt is older than the last successful submission.
    expect(f.notifications.snapshot().submissionError).toBe(
      "有提醒的提交结果尚未确认，不会自动重试。",
    );
    expect(f.submit).toHaveBeenCalledTimes(2);
  });

  it("does not overwrite a newer candidate when an older preference read resolves", async () => {
    const f = fixture();
    const reading = deferred<unknown>();
    f.read.mockReturnValueOnce(reading.promise);
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    f.background.mockReturnValue(false);
    f.notifications.observe(f.s, question, true);
    const latest = f.notifications.diagnostic();
    f.background.mockReturnValue(true);
    reading.resolve(saved(true));
    await settle();
    expect(f.submit).toHaveBeenCalledTimes(1);
    expect(f.notifications.diagnostic()).toEqual(latest);
  });

  it("does not replace the latest question with a duplicate older abnormal result", async () => {
    const f = fixture();
    await f.notifications.load();
    f.s.activeToolCallIds = ["private-unfinished-tool"];
    const interrupted = { kind: "turnEnd", stopReason: "unknown" };
    f.notifications.observe(f.s, interrupted, true);
    await settle();
    f.notifications.observe(f.s, question, true);
    applyElicitation(f.s, question);
    await settle();
    const latest = f.notifications.diagnostic();
    f.notifications.observe(f.s, interrupted, true);
    await settle();
    expect(f.notifications.diagnostic()).toEqual(latest);
    expect(latest.frontend.kind).toBe("question");
    expect(f.submit).toHaveBeenCalledTimes(2);
  });

  it("records browser ownership expiry and ignores an already remembered browser request", async () => {
    const f = fixture();
    await f.notifications.load();
    f.s.browserReadRequestId = "browser-1";
    let pending = true;
    f.notifications.observeBrowserRequest(f.s, "browser-1", () => pending);
    pending = false;
    await settle();
    expect(f.notifications.diagnostic()).toMatchObject({
      frontend: { source: "browser", reason: "not_pending", phase: "skipped" },
      backendAttempt: null,
    });
    pending = true;
    f.notifications.observeBrowserRequest(f.s, "browser-1", () => pending);
    await settle();
    expect(f.submit).not.toHaveBeenCalled();
  });
});

describe("notification preference refresh failures", () => {
  it.each(["rejected", "invalid"])(
    "blocks writes after a %s refresh until a valid read restores both choices",
    async (mode) => {
      const f = fixture();
      f.read.mockResolvedValue(saved(true, false, true));
      await f.notifications.load();
      if (mode === "invalid") f.read.mockResolvedValueOnce({ enabled: true });
      else f.read.mockRejectedValueOnce("unavailable");
      await f.notifications.load(true);
      await f.notifications.setSound(true);
      await f.notifications.setEnabled(true);
      await f.notifications.setSuccessEnabled(true);
      expect(f.save).not.toHaveBeenCalled();
      expect(f.notifications.snapshot()).toMatchObject({
        ready: false,
        permission: "unknown",
        systemAlert: null,
        systemSound: null,
        error: NOTIFICATION_STRINGS.loadError,
      });
      await f.notifications.load(true);
      await f.notifications.setSound(true);
      expect(f.save).toHaveBeenCalledExactlyOnceWith(true, true, true);
    },
  );
  it("ignores a late refresh failure after a new save", async () => {
    const f = fixture();
    await f.notifications.load();
    const retry = deferred<unknown>();
    f.read.mockReturnValueOnce(retry.promise);
    const refreshing = f.notifications.load(true);
    await f.notifications.setSound(true);
    retry.reject("unavailable");
    await refreshing;
    expect(f.notifications.snapshot()).toMatchObject({
      ready: true,
      enabled: true,
      sound: true,
      error: null,
    });
  });
  it.each([
    "WINDOWS_NOTIFICATION_START",
    "WINDOWS_NOTIFICATION_SETTINGS",
    "WINDOWS_NOTIFICATION_NOT_FOUND",
  ])("separates %s from storage errors", async (code) => {
    const f = fixture(false);
    await f.notifications.load();
    f.save.mockRejectedValueOnce(code);
    await f.notifications.setEnabled(true);
    expect(f.notifications.snapshot().error).toContain("Windows");
    expect(f.notifications.snapshot()).toMatchObject({
      enabled: false,
      permission: "unknown",
      systemAlert: null,
      systemSound: null,
    });
    expect(f.save).toHaveBeenCalledTimes(1);
  });
});

it("rechecks Windows permission after a failed save without reusing an older read", async () => {
  const f = fixture(false);
  await f.notifications.load();
  const old = deferred<unknown>();
  f.read.mockReturnValueOnce(old.promise);
  const refresh = f.notifications.load(true);
  f.save.mockRejectedValueOnce("WINDOWS_NOTIFICATION_SETTINGS");
  await f.notifications.setEnabled(true);
  const fresh = deferred<unknown>();
  f.read.mockReturnValueOnce(fresh.promise);
  const retry = f.notifications.load(true);
  old.resolve(saved(false));
  await refresh;
  expect(f.notifications.load(true)).toBe(retry);
  expect(f.read).toHaveBeenCalledTimes(3);
  fresh.resolve({ ...saved(false), permission: "denied" });
  await retry;
  expect(f.notifications.snapshot()).toMatchObject({
    permission: "denied",
    error: null,
  });
});

it.each([
  ["submitted", "submit first"],
  ["submitted", "withdrawal first"],
  ["suppressed", "submit first"],
  ["suppressed", "withdrawal first"],
])(
  "keeps the known %s receipt when withdrawal fails (%s)",
  async (receipt, order) => {
    const f = fixture();
    const submission = deferred<string>();
    const withdrawal = deferred<{ state: string }>();
    f.submit.mockReturnValueOnce(submission.promise);
    f.withdraw.mockReturnValueOnce(withdrawal.promise);
    await f.notifications.load();
    f.notifications.observe(f.s, approval, true);
    applyPermissionRequest(f.s, approval);
    await settle();
    f.s.connectionId = "replacement";
    f.notifications.checkSuccess();
    expect(f.withdraw).toHaveBeenCalledExactlyOnceWith(
      f.submit.mock.calls[0][3],
      1,
    );
    if (order === "submit first") {
      submission.resolve(receipt);
      await settle();
      withdrawal.reject(new Error("fixture failed"));
    } else {
      withdrawal.resolve({ state: "unknown" });
      await settle();
      expect(f.notifications.snapshot().submissionError).toBe(
        NOTIFICATION_STRINGS.submitError,
      );
      submission.resolve(receipt);
    }
    await settle();
    expect(f.notifications.diagnostic()).toMatchObject({
      frontend: { phase: receipt, reason: receipt },
      backendAttempt: { sequence: 1 },
    });
    expect(f.notifications.snapshot().submissionError).toBeNull();
    expect(f.submit).toHaveBeenCalledTimes(1);
  },
);

const warning = NOTIFICATION_STRINGS.submitError;
const settingsError = NOTIFICATION_STRINGS.notSubmitted(
  NOTIFICATION_STRINGS.windowsSettings,
);
const submissionError = (f: ReturnType<typeof fixture>) =>
  f.notifications.snapshot().submissionError;
async function projectApproval(
  f: ReturnType<typeof fixture>,
  requestId = approval.requestId,
) {
  const event = { ...approval, requestId };
  f.notifications.observe(f.s, event, true);
  applyPermissionRequest(f.s, event);
  await settle();
}

async function projectQuestion(f: ReturnType<typeof fixture>) {
  f.notifications.observe(f.s, question, true);
  applyElicitation(f.s, question);
  await settle();
}

it.each([
  ["withdrawal first", "withdrawn"],
  ["timeout first", "withdrawn"],
  ["withdrawal first", "alreadySubmitted"],
  ["timeout first", "alreadySubmitted"],
  ["withdrawal first", "unknown"],
  ["timeout first", "unknown"],
] as const)(
  "preserves a matching withdrawal through a missing submit reply (%s, %s)",
  async (order, state) => {
    const f = fixture();
    const submission = deferred<string>();
    const withdrawal = deferred<{ state: string }>();
    f.submit.mockReturnValueOnce(submission.promise);
    f.withdraw.mockReturnValueOnce(withdrawal.promise);
    await f.notifications.load();
    await projectApproval(f);
    f.s.pendingPermissions = [];
    f.notifications.checkSuccess();
    expect(f.withdraw).toHaveBeenCalledExactlyOnceWith(
      f.submit.mock.calls[0][3],
      f.submit.mock.calls[0][1],
    );
    if (order === "timeout first") {
      submission.reject(new Error("fixture timeout"));
      await settle();
      expect(f.notifications.diagnostic().frontend.phase).toBe("unconfirmed");
      expect(submissionError(f)).toBe(warning);
      withdrawal.resolve({ state });
    } else {
      withdrawal.resolve({ state });
      await settle();
      submission.reject(new Error("fixture timeout"));
    }
    await settle();
    f.notifications.checkSuccess();
    expect(f.submit).toHaveBeenCalledTimes(1);
    expect(f.withdraw).toHaveBeenCalledTimes(1);
    expect(f.notifications.diagnostic()).toMatchObject({
      frontend:
        state === "withdrawn"
          ? { phase: "suppressed", reason: "not_pending" }
          : { phase: "unconfirmed", reason: "unconfirmed" },
      backendAttempt: { sequence: 1 },
    });
    expect(submissionError(f)).toBe(state === "withdrawn" ? null : warning);
  },
);

it.each([
  "other unknown",
  "settings failure",
  "later success",
  "later failure",
  "two withdrawn",
  "reloaded",
] as const)(
  "clears only the missing reply for the withdrawn attempt (%s)",
  async (route) => {
    const f = fixture();
    const answer = deferred<{ state: string }>();
    const extra = deferred<{ state: string }>();
    const windows = "WINDOWS_NOTIFICATION_SETTINGS";
    const prior = [
      "settings failure",
      "other unknown",
      "later success",
    ].includes(route);
    if (prior)
      f.submit.mockRejectedValueOnce(
        route === "other unknown" ? new Error("unknown") : windows,
      );
    f.submit.mockRejectedValueOnce(new Error("timeout"));
    if (route === "later failure") f.submit.mockRejectedValueOnce(windows);
    if (route === "two withdrawn")
      f.submit.mockRejectedValueOnce(new Error("timeout"));
    f.withdraw
      .mockReturnValueOnce(answer.promise)
      .mockReturnValueOnce(extra.promise);
    await f.notifications.load();
    if (prior) {
      await projectQuestion(f);
      expect(submissionError(f)).toBe(
        route === "other unknown" ? warning : settingsError,
      );
    }
    await projectApproval(f);
    expect(submissionError(f)).toBe(warning);
    f.s.pendingPermissions = [];
    f.notifications.checkSuccess();
    const index = prior ? 1 : 0;
    expect(f.withdraw).toHaveBeenCalledExactlyOnceWith(
      f.submit.mock.calls[index][3],
      f.submit.mock.calls[index][1],
    );
    const another = route.startsWith("later") || route === "two withdrawn";
    if (another) await projectApproval(f, "next-approval");
    if (route === "reloaded") await f.notifications.load(true);
    const latest = f.notifications.diagnostic();
    answer.resolve({ state: "withdrawn" });
    await settle();
    if (another) expect(f.notifications.diagnostic()).toEqual(latest);
    if (route === "two withdrawn") {
      expect(submissionError(f)).toBe(warning);
      f.s.pendingPermissions = [];
      f.notifications.checkSuccess();
      extra.resolve({ state: "withdrawn" });
      await settle();
    }
    expect(submissionError(f)).toBe(
      route === "other unknown"
        ? warning
        : route === "settings failure" || route === "later failure"
          ? settingsError
          : null,
    );
  },
);

it.each(["new error", "saved preference", "later success"])(
  "reports missing submit after an inconclusive withdrawal and %s",
  async (route) => {
    const f = fixture();
    const a = deferred<string>();
    f.submit.mockReturnValueOnce(a.promise);
    await f.notifications.load();
    await projectApproval(f);
    f.s.pendingPermissions = [];
    f.notifications.checkSuccess();
    await settle();
    expect(submissionError(f)).toBe(warning);
    if (route === "saved preference") await f.notifications.setEnabled(false);
    else {
      f.submit.mockRejectedValueOnce("WINDOWS_NOTIFICATION_SETTINGS");
      await projectQuestion(f);
      if (route === "later success") {
        await projectApproval(f, "next-approval");
      }
    }
    const latest = f.notifications.diagnostic();
    const before = submissionError(f);
    if (route === "new error") expect(before).toBe(settingsError);
    else expect(before).toBeNull();
    a.reject(new Error("timeout"));
    await settle();
    expect(submissionError(f)).toBe(route === "new error" ? before : warning);
    if (route !== "saved preference")
      expect(f.notifications.diagnostic()).toEqual(latest);
  },
);
