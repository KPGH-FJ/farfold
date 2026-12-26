import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));

import { threads } from "./sessions";
import {
  desktopNotificationDiagnostic,
  registerNotificationView,
  DesktopNotifications,
  NOTIFICATION_STRINGS,
} from "./desktop_notifications";
import type { ThreadState } from "./session_types";

let serial = 0;
const channel = threads as unknown as {
  applyChannelEvent(key: string, event: unknown, live?: boolean): void;
};
function state(): ThreadState {
  const id = `reminder-channel-${++serial}`;
  const s = threads.markOpenFailed(
    id,
    "fixture-agent",
    "/private-project",
    id,
    "private-title",
  );
  s.connectionId = `connection-${serial}`;
  s.openError = null;
  return s;
}
const settle = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
function permission(id: string) {
  return {
    kind: "permissionRequest",
    requestId: id,
    toolCall: { toolCallId: `private-${id}`, title: "private write command" },
    options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
  };
}

beforeEach(() => {
  vi.stubGlobal("document", { hidden: true, hasFocus: () => false });
  invoke.mockImplementation(async (command: string) => {
    if (command === "desktop_notifications_get")
      return {
        enabled: true,
        successEnabled: false,
        sound: false,
        permission: "authorized",
        systemAlert: true,
        systemSound: true,
        clickRequiresRunning: false,
      };
    if (command === "desktop_notification_submit") return "submitted";
    return [];
  });
});
afterEach(() => {
  invoke.mockReset();
  vi.unstubAllGlobals();
});

describe("production channel desktop reminder flow", () => {
  it.each([
    ["duplicate", false],
    ["invalid", false],
    ["one unique rejection", true],
    ["one unique future option", true],
  ] as const)(
    "only reminds about a selectable card (%s)",
    async (kind, actionable) => {
      const s = state();
      const event = permission("choices");
      const [choice] = event.options;
      const options: unknown[] =
        kind === "invalid"
          ? [{ ...choice, optionId: 1 }]
          : [choice, { ...choice, kind: "reject_once" }];
      if (actionable)
        options.push({
          optionId: "separate",
          name: "Other",
          kind: kind === "one unique rejection" ? "reject_once" : "future",
        });
      channel.applyChannelEvent(s.key, { ...event, options });
      await settle();
      expect(s.pendingPermissions).toMatchObject([
        { requestId: event.requestId, status: "pending" },
      ]);
      expect(
        invoke.mock.calls.filter(
          ([name]) => name === "desktop_notification_submit",
        ),
      ).toHaveLength(Number(actionable));
      expect(
        invoke.mock.calls.some(
          ([name]) => name === "session_permission_respond",
        ),
      ).toBe(false);
    },
  );

  it("observes the real pre-mutation state and submits only after its pending card has been projected", async () => {
    const s = state();
    const event = permission("live-private-request");
    channel.applyChannelEvent(s.key, event);
    expect(s.pendingPermissions).toMatchObject([
      { requestId: event.requestId, status: "pending" },
    ]);
    expect(
      invoke.mock.calls.filter(
        ([command]) => command === "desktop_notification_submit",
      ),
    ).toHaveLength(0);
    await settle();
    const submitted = invoke.mock.calls.filter(
      ([command]) => command === "desktop_notification_submit",
    );
    expect(submitted).toHaveLength(1);
    expect(submitted[0][1]).toMatchObject({
      kind: "approval",
      targetKey: s.key,
    });
    expect(desktopNotificationDiagnostic()).toMatchObject({
      version: 1,
      frontend: {
        kind: "approval",
        source: "agent",
        phase: "submitted",
        background: true,
      },
      backendAttempt: {
        sequence: submitted[0][1].sequence,
        rendererNonce: submitted[0][1].rendererNonce,
      },
    });
    expect(JSON.stringify(desktopNotificationDiagnostic())).not.toMatch(
      /private-project|private-title|live-private-request|private write command|fixture-agent/,
    );
    channel.applyChannelEvent(s.key, event);
    await settle();
    expect(
      invoke.mock.calls.filter(
        ([command]) => command === "desktop_notification_submit",
      ),
    ).toHaveLength(1);
  });

  it("keeps historical and unknown envelopes out of the last live candidate diagnostic", async () => {
    const prior = desktopNotificationDiagnostic();
    const s = state();
    channel.applyChannelEvent(
      s.key,
      permission("history-private-request"),
      false,
    );
    channel.applyChannelEvent(s.key, {
      kind: "notification",
      method: "_future/status",
      params: { private: true },
    });
    expect(s.pendingPermissions).toHaveLength(1);
    await settle();
    expect(desktopNotificationDiagnostic()).toEqual(prior);
    expect(
      invoke.mock.calls.filter(
        ([command]) => command === "desktop_notification_submit",
      ),
    ).toHaveLength(0);
  });

  it("drops a production request synchronously cancelled before asynchronous submission", async () => {
    const s = state();
    channel.applyChannelEvent(s.key, permission("cancelled-private-request"));
    channel.applyChannelEvent(s.key, { kind: "interactionsCancelled" });
    await settle();
    expect(s.pendingPermissions).toHaveLength(0);
    expect(desktopNotificationDiagnostic()).toMatchObject({
      frontend: { kind: "approval", phase: "skipped", reason: "not_pending" },
      backendAttempt: null,
    });
    expect(
      invoke.mock.calls.filter(
        ([command]) => command === "desktop_notification_submit",
      ),
    ).toHaveLength(0);
  });
});

it.each([
  ["approval", "resolved", "suppressed"],
  ["approval", "decision queued", "suppressed"],
  ["question", "resolved", "suppressed"],
  ["approval", "owner-retired", "suppressed"],
  ["question", "owner-retired", "suppressed"],
  ["approval", "resolved", "timeout"],
  ["question", "owner-retired", "malformed"],
])(
  "withdraws in-flight %s when %s through the actual channel/store (%s)",
  async (kind, action, result) => {
    const s = state();
    let release!: () => void;
    const normal = invoke.getMockImplementation()!;
    invoke.mockImplementation((command: string, ...args: unknown[]) => {
      if (command === "desktop_notification_submit")
        return new Promise((resolve, reject) => {
          release = () =>
            result === "timeout"
              ? reject(new Error("fixture timeout"))
              : resolve(result === "malformed" ? null : "suppressed");
        });
      if (command === "desktop_notification_withdraw")
        return Promise.resolve({ state: "withdrawn" });
      return normal(command, ...args);
    });
    const requestId = `${kind}-${s.key}`;
    const approval = permission(requestId);
    if (action === "decision queued") approval.options[0].kind = "allow_always";
    channel.applyChannelEvent(
      s.key,
      kind === "approval"
        ? approval
        : { kind: "elicitation", requestId, message: "Private question" },
    );
    await settle();
    const calls = invoke.mock.calls.filter(
      ([cmd]) => cmd === "desktop_notification_submit",
    );
    expect(calls).toHaveLength(1);
    if (action === "decision queued") {
      focused();
      threads.decidePermission(s.key, requestId, "allow", "Allow", true, true);
      expect(s.pendingPermissions[0].decision?.undoable).toBe(true);
      await settle();
      threads.undoPermissionDecision(s.key, requestId);
      expect(s.pendingPermissions[0].decision).toBeNull();
    } else if (action === "owner-retired") await threads.close(s.key);
    else
      channel.applyChannelEvent(s.key, {
        kind: "interactionExpired",
        requestId,
      });
    await settle();
    expect(
      invoke.mock.calls.filter(
        ([cmd]) => cmd === "desktop_notification_withdraw",
      ),
    ).toEqual([
      [
        "desktop_notification_withdraw",
        {
          rendererNonce: calls[0][1].rendererNonce,
          sequence: calls[0][1].sequence,
        },
      ],
    ]);
    const retired = desktopNotificationDiagnostic();
    expect(retired).toMatchObject({
      frontend: { kind, phase: "suppressed", reason: "not_pending" },
      backendAttempt: {
        rendererNonce: calls[0][1].rendererNonce,
        sequence: calls[0][1].sequence,
      },
    });
    release();
    await settle();
    expect(desktopNotificationDiagnostic()).toEqual(retired);
    expect(sent()).toHaveLength(1);
    expect(
      invoke.mock.calls.some(([cmd]) => cmd === "session_permission_respond"),
    ).toBe(false);
  },
);

it("does not replay or withdraw a Windows pre-dispatch failure after the request expires", async () => {
  const s = state();
  const first = permission("expired");
  const normal = invoke.getMockImplementation()!;
  invoke.mockImplementation((command: string, ...args: unknown[]) => {
    if (command === "desktop_notification_submit")
      return Promise.reject("WINDOWS_NOTIFICATION_NOT_FOUND");
    return normal(command, ...args);
  });
  channel.applyChannelEvent(s.key, first);
  await settle();
  expect(desktopNotificationDiagnostic().frontend.phase).toBe("suppressed");
  invoke.mockImplementation(normal);
  channel.applyChannelEvent(s.key, first);
  channel.applyChannelEvent(s.key, {
    kind: "interactionExpired",
    requestId: first.requestId,
  });
  await settle();
  expect(s.pendingPermissions).toHaveLength(0);
  channel.applyChannelEvent(s.key, permission("new"));
  await settle();
  expect(
    invoke.mock.calls.filter(([cmd]) => cmd === "desktop_notification_submit"),
  ).toHaveLength(2);
  expect(
    invoke.mock.calls.some(([cmd]) => cmd === "desktop_notification_withdraw"),
  ).toBe(false);
  expect(desktopNotificationDiagnostic().frontend.phase).toBe("submitted");
});

function foregroundApproval(s: ThreadState) {
  const event = permission("approve-" + s.key);
  return {
    ...event,
    owner: {
      connectionId: s.connectionId,
      sessionId: s.nativeSessionId,
      requestId: event.requestId,
    },
  };
}
function focused() {
  vi.stubGlobal("document", { hidden: false, hasFocus: () => true });
  const normal = invoke.getMockImplementation()!;
  let order = 0;
  invoke.mockImplementation(async (name, ...args) => {
    if (name === "desktop_notification_view_order") return ++order;
    if (name === "desktop_notification_view") return true;
    return normal(name, ...args);
  });
}
const sent = () =>
  invoke.mock.calls.filter(([c]) => c === "desktop_notification_submit");
it("submits one owned new approval while a different conversation is focused", async () => {
  focused();
  const a = state(),
    b = state();
  const done = registerNotificationView(b.key);
  try {
    const event = foregroundApproval(a);
    channel.applyChannelEvent(a.key, event);
    channel.applyChannelEvent(a.key, event);
    await settle();
    expect(sent()).toHaveLength(1);
    const proof = sent()[0][1].foregroundApproval;
    expect(proof).toEqual({
      connectionId: a.connectionId,
      requestId: event.requestId,
      viewNonce: expect.stringMatching(/^[a-f0-9]{32}$/),
    });
    expect(sent()[0][1]).toMatchObject({ kind: "approval", targetKey: a.key });
    expect(a.pendingPermissions).toHaveLength(1);
    expect(b.pendingPermissions).toHaveLength(0);
    expect(desktopNotificationDiagnostic()).toMatchObject({
      frontend: { background: false, phase: "submitted" },
    });
    expect(JSON.stringify(desktopNotificationDiagnostic())).not.toMatch(
      /private|approve-|reminder-channel/,
    );
  } finally {
    done();
  }
});
it.each([
  "same",
  "closed",
  "history",
  "connection",
  "session",
  "request",
  "unowned",
  "question",
  "cancelled",
  "changed view",
  "not registered",
])("does not exempt %s from foreground suppression", async (reason) => {
  focused();
  const a = state(),
    b = state();
  if (reason === "not registered") {
    const normal = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (name, ...args) =>
      name === "desktop_notification_view" ? false : normal(name, ...args),
    );
  }
  const done = registerNotificationView(reason === "same" ? a.key : b.key);
  try {
    if (reason === "closed") done();
    const event = foregroundApproval(a);
    if (reason === "connection") event.owner.connectionId = "other";
    if (reason === "session") event.owner.sessionId = "other";
    if (reason === "request") event.owner.requestId = "other";
    channel.applyChannelEvent(
      a.key,
      reason === "question"
        ? { kind: "elicitation", requestId: "q", message: "Question" }
        : reason === "unowned"
          ? permission("no-owner")
          : event,
      reason !== "history",
    );
    if (reason === "cancelled")
      channel.applyChannelEvent(a.key, { kind: "interactionsCancelled" });
    if (reason === "changed view") done();
    await settle();
    expect(sent()).toHaveLength(0);
  } finally {
    done();
  }
});
it.each([false, true])(
  "withdraws the pending foreground submission when the page leaves (reopen=%s)",
  async (reopen) => {
    focused();
    const a = state(),
      b = state();
    const normal = invoke.getMockImplementation()!;
    let resolve!: (v: unknown) => void;
    const original = new Promise((r) => {
      resolve = r;
    });
    let first = true;
    invoke.mockImplementation(async (name, ...args) => {
      if (name === "desktop_notification_submit" && first) {
        first = false;
        return original;
      }
      if (name === "desktop_notification_withdraw")
        return { state: "withdrawn" };
      return normal(name, ...args);
    });
    const done = registerNotificationView(b.key);
    try {
      channel.applyChannelEvent(a.key, foregroundApproval(a));
      await settle();
      expect(sent()).toHaveLength(1);
      done();
      await settle();
      const { rendererNonce, sequence } = sent()[0][1];
      expect(invoke).toHaveBeenCalledWith("desktop_notification_withdraw", {
        rendererNonce,
        sequence,
      });
      if (reopen) {
        const leave = registerNotificationView(b.key);
        try {
          const next = state();
          channel.applyChannelEvent(a.key, foregroundApproval(a));
          channel.applyChannelEvent(next.key, foregroundApproval(next));
          await settle();
          const current = desktopNotificationDiagnostic();
          expect(current.frontend.phase).toBe("submitted");
          expect(sent()).toHaveLength(2);
          expect(sent()[1][1].targetKey).toBe(next.key);
          resolve("suppressed");
          await settle();
          expect(desktopNotificationDiagnostic()).toEqual(current);
          expect(
            invoke.mock.calls.filter(
              ([cmd]) => cmd === "desktop_notification_withdraw",
            ),
          ).toHaveLength(1);
        } finally {
          leave();
        }
      }
    } finally {
      done();
      resolve?.("suppressed");
      await settle();
    }
  },
);

it.each(["preference off", "browser", "interrupted", "pending decision"])(
  "keeps foreground protections for %s while B is active",
  async (reason) => {
    focused();
    const a = state();
    const done = registerNotificationView(state().key);
    const submit = vi.fn().mockResolvedValue("submitted");
    const notices = new DesktopNotifications({
      background: () => false,
      submit,
      withdraw: vi.fn(),
      save: vi.fn(),
      read: async () => ({
        enabled: reason !== "preference off",
        successEnabled: true,
        sound: false,
        permission: "authorized",
        systemAlert: true,
        systemSound: true,
        clickRequiresRunning: true,
      }),
    });
    try {
      if (reason === "browser") {
        a.browserReadRequestId = "browser-request";
        notices.observeBrowserRequest(a, a.browserReadRequestId, () => true);
      } else if (reason === "interrupted") {
        a.running = true;
        notices.observe(
          a,
          { kind: "connectionLost", closeReason: "unexpected" },
          true,
        );
      } else {
        const event = foregroundApproval(a);
        notices.observe(a, event, true);
        const { applyPermissionRequest } = await import("./session_projection");
        applyPermissionRequest(a, event);
        if (reason === "pending decision") {
          a.pendingPermissions[0].decision = {
            label: "允许",
            allow: true,
            optionId: "allow",
            undoable: true,
          };
        }
      }
      await settle();
      expect(submit).not.toHaveBeenCalled();
      expect(notices.diagnostic().frontend.reason).toBe(
        reason === "preference off"
          ? "disabled"
          : reason === "pending decision"
            ? "not_pending"
            : "foreground",
      );
    } finally {
      done();
    }
  },
);

it.each(["new success", "saved sound", "still current"])(
  "keeps an older unresolved result when retiring a different timeout after a settings failure (%s)",
  async (route) => {
    const { applyPermissionRequest } = await import("./session_projection");
    let failFirst!: () => void;
    const submit = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            failFirst = () => reject(new Error("missing reply"));
          }),
      )
      .mockRejectedValueOnce("WINDOWS_NOTIFICATION_SETTINGS");
    if (route === "new success") submit.mockResolvedValueOnce("submitted");
    submit.mockRejectedValueOnce(new Error("timeout"));
    const withdraw = vi.fn().mockResolvedValue({ state: "withdrawn" });
    const notices = new DesktopNotifications({
      background: () => true,
      read: () => invoke("desktop_notifications_get"),
      save: async () => ({
        ...(await invoke("desktop_notifications_get")),
        sound: true,
      }),
      submit,
      withdraw,
    });
    await notices.load();
    async function ask(id: string) {
      const thread = state();
      const event = permission(id);
      notices.observe(thread, event, true);
      applyPermissionRequest(thread, event);
      await settle();
      return thread;
    }
    await ask("old");
    await ask("settings");
    const settingsError = NOTIFICATION_STRINGS.notSubmitted(
      NOTIFICATION_STRINGS.windowsSettings,
    );
    expect(notices.snapshot().submissionError).toBe(settingsError);
    if (route === "new success") await ask("success");
    if (route === "saved sound") await notices.setSound(true);
    if (route !== "still current")
      expect(notices.snapshot().submissionError).toBeNull();
    const last = await ask("timeout");
    const latest = notices.diagnostic();
    failFirst();
    await settle();
    expect(notices.diagnostic()).toEqual(latest);
    expect(notices.snapshot().submissionError).toBe(
      NOTIFICATION_STRINGS.submitError,
    );
    last.pendingPermissions = [];
    notices.checkSuccess();
    await settle();
    expect(withdraw).toHaveBeenCalledExactlyOnceWith(
      latest.backendAttempt?.rendererNonce,
      latest.backendAttempt?.sequence,
    );
    expect(notices.snapshot().submissionError).toBe(
      route === "still current"
        ? settingsError
        : NOTIFICATION_STRINGS.submitError,
    );
  },
);

it.each(["unchanged", "decision undone"])(
  "observes each approval while the preference read is pending (%s)",
  async (action) => {
    const { InteractionActions } = await import("./interaction_actions");
    const { applyPermissionRequest } = await import("./session_projection");
    const s = state();
    const event = permission("queued-" + s.key);
    event.options[0].kind = "allow_always";
    let release!: () => void;
    const submit = vi.fn().mockResolvedValue("submitted");
    const withdraw = vi.fn();
    const notices = new DesktopNotifications({
      background: () => true,
      submit,
      withdraw,
      save: vi.fn(),
      read: () =>
        new Promise((resolve) => {
          release = () => resolve(invoke("desktop_notifications_get"));
        }),
    });
    const actions = new InteractionActions(
      () => s,
      () => notices.checkSuccess(),
    );
    notices.observe(s, event, true);
    applyPermissionRequest(s, event);
    await settle();
    expect(submit).not.toHaveBeenCalled();
    if (action === "decision undone") {
      actions.decide(s.key, event.requestId, "allow", "Allow", true, true);
      expect(s.pendingPermissions[0].decision?.undoable).toBe(true);
      actions.undo(s.key, event.requestId);
      expect(s.pendingPermissions[0].decision).toBeNull();
    }
    release();
    await settle();
    notices.observe(s, event, true);
    await settle();
    expect(withdraw).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(action === "unchanged" ? 1 : 0);
    expect(notices.diagnostic().frontend.reason).toBe(
      action === "unchanged" ? "submitted" : "not_pending",
    );
    expect(
      invoke.mock.calls.some(([cmd]) => cmd === "session_permission_respond"),
    ).toBe(false);
  },
);

it.each([true, false])(
  "does not revive an approval across a slow foreground registration after undo=%s",
  async (undo) => {
    focused();
    const a = state(),
      b = state();
    const normal = invoke.getMockImplementation()!;
    let release!: () => void;
    invoke.mockImplementation((command, ...args) =>
      command === "desktop_notification_view" && args[0]?.viewKey === b.key
        ? new Promise((resolve) => {
            release = () => resolve(true);
          })
        : normal(command, ...args),
    );
    const done = registerNotificationView(b.key);
    try {
      const event = foregroundApproval(a);
      event.options[0].kind = "allow_always";
      channel.applyChannelEvent(a.key, event);
      await settle();
      expect(sent()).toHaveLength(0);
      if (undo) {
        threads.decidePermission(
          a.key,
          event.requestId,
          "allow",
          "Allow",
          true,
          true,
        );
        expect(a.pendingPermissions[0].decision?.undoable).toBe(true);
        threads.undoPermissionDecision(a.key, event.requestId);
        expect(a.pendingPermissions[0].decision).toBeNull();
      }
      release();
      await settle();
      channel.applyChannelEvent(a.key, event);
      await settle();
      expect(sent()).toHaveLength(undo ? 0 : 1);
      expect(desktopNotificationDiagnostic().frontend.reason).toBe(
        undo ? "not_pending" : "submitted",
      );
      expect(
        invoke.mock.calls.some(
          ([cmd]) =>
            cmd === "desktop_notification_withdraw" ||
            cmd === "session_permission_respond",
        ),
      ).toBe(false);
    } finally {
      done();
    }
  },
);

it.each([
  ["preference", "approval"],
  ["submission", "approval"],
  ["unconfirmed before request", "approval"],
  ["preference", "question"],
  ["submission", "question"],
  ["unconfirmed before request", "question"],
])(
  "checks the stopped thread during %s for an actionable %s",
  async (stage, kind) => {
    const { applyPermissionRequest, applyElicitation } =
      await import("./session_projection");
    const { StopConfirmation } = await import("./stop_confirmation");
    const stops = new StopConfirmation();
    const a = state();
    const b = state();
    a.running = true;
    let release!: () => void;
    let finish!: () => void;
    const withdraw = vi.fn().mockResolvedValue({ state: "withdrawn" });
    const submit = vi.fn(async (_kind, _sequence, key, _nonce) => {
      if (key !== a.key) return "submitted";
      return new Promise<string>((resolve) => {
        finish = () => resolve("suppressed");
      });
    });
    const notices = new DesktopNotifications({
      background: () => true,
      submit,
      withdraw,
      save: vi.fn(),
      read: () =>
        new Promise((resolve) => {
          release = () => resolve(invoke("desktop_notifications_get"));
        }),
    });
    const ask = (s: ThreadState) => {
      if (kind === "question") {
        const question = {
          kind: "elicitation",
          requestId: "same-id",
          message: "Question",
        };
        notices.observe(s, question, true);
        applyElicitation(s, question);
        return;
      }
      const event = permission("same-id");
      notices.observe(s, event, true);
      applyPermissionRequest(s, event);
    };
    const cancel = () =>
      stops.cancel(
        a,
        () => a,
        () => notices.checkSuccess(a),
        async () => {
          if (stage === "unconfirmed before request") throw Error("unknown");
        },
      );
    try {
      if (stage === "unconfirmed before request") await cancel();
      ask(a);
      ask(b);
      await settle();
      if (stage === "preference") await cancel();
      release();
      await settle();
      const canDecline =
        stage === "unconfirmed before request" && kind === "question";
      if (stage === "submission" || canDecline) {
        expect(submit.mock.calls.map((args) => args[2])).toEqual([
          a.key,
          b.key,
        ]);
        const [, sequence, , nonce] = submit.mock.calls[0];
        if (!canDecline) await cancel();
        notices.checkSuccess(a);
        if (canDecline) expect(withdraw).not.toHaveBeenCalled();
        else expect(withdraw).toHaveBeenCalledExactlyOnceWith(nonce, sequence);
        finish();
        await settle();
      } else {
        expect(submit.mock.calls.map((args) => args[2])).toEqual([b.key]);
        expect(withdraw).not.toHaveBeenCalled();
      }
      if (stage === "unconfirmed before request")
        expect(a.stopUnconfirmed).toBe(true);
      else expect(a.stopping).toBe(true);
      expect(
        kind === "question" ? a.pendingElicitations : a.pendingPermissions,
      ).toMatchObject([{ requestId: "same-id", status: "pending" }]);
      expect(notices.diagnostic().frontend.reason).toBe("submitted");
    } finally {
      stops.clear(a.key);
    }
  },
);

it.each([
  "new page",
  "no page",
  "same conversation",
  "while old page is waiting",
] as const)(
  "a late registration cannot replace the visible conversation (%s)",
  async (destination) => {
    focused();
    const a = state(),
      b = state(),
      c = state();
    const normal = invoke.getMockImplementation()!;
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Delay delivery, not just the reply. Rust exercises the real update
    // gate separately, including a removal received before the matching open.
    let latest = 0;
    let visible: string | undefined;
    invoke.mockImplementation(async (command, ...args) => {
      const input = args[0];
      if (command === "desktop_notification_view") {
        if (input.viewOrder === 1 && input.viewKey !== null) await delayed;
        if (
          input.viewOrder < latest ||
          (input.viewOrder === latest && input.viewKey !== null)
        )
          return false;
        latest = input.viewOrder;
        visible = input.viewKey !== null ? input.viewNonce : undefined;
        return true;
      }
      if (command === "desktop_notification_submit")
        return visible && input.foregroundApproval?.viewNonce === visible
          ? "submitted"
          : "suppressed";
      return normal(command, ...args);
    });

    const leave = registerNotificationView(b.key);
    await settle();
    leave();
    const target = destination === "same conversation" ? b.key : c.key;
    const close =
      destination !== "no page" ? registerNotificationView(target) : undefined;
    try {
      await settle();
      if (destination !== "while old page is waiting") {
        release();
        await settle();
      }
      const event = foregroundApproval(a);
      channel.applyChannelEvent(a.key, event);
      channel.applyChannelEvent(a.key, event);
      await settle();
      const views = invoke.mock.calls.filter(
        ([cmd]) => cmd === "desktop_notification_view",
      );
      expect(views[0][1]).toMatchObject({ viewKey: b.key, viewOrder: 1 });
      expect(views[1][1]).toEqual({ ...views[0][1], viewKey: null });
      if (close) {
        expect(views[2][1]).toMatchObject({ viewKey: target, viewOrder: 2 });
        expect(views[2][1].viewNonce).not.toBe(views[0][1].viewNonce);
        expect(sent()).toHaveLength(1);
        expect(desktopNotificationDiagnostic().frontend.phase).toBe(
          "submitted",
        );
      } else {
        expect(sent()).toHaveLength(0);
        expect(visible).toBeUndefined();
      }
    } finally {
      release();
      close?.();
      await settle();
    }
  },
);

it.each(["stale", "missing", "rejected", "invalid"] as const)(
  "a %s view reservation cannot register or hold up the next page",
  async (reason) => {
    focused();
    const a = state(),
      b = state(),
      c = state();
    const normal = invoke.getMockImplementation()!;
    let release!: () => void;
    const waiting = new Promise<number>((resolve) => {
      release = () => resolve(3);
    });
    let issued = 0;
    invoke.mockImplementation(async (command, ...args) => {
      if (command !== "desktop_notification_view_order")
        return normal(command, ...args);
      if (++issued > 1) return 2;
      if (reason === "rejected") throw new Error("unavailable");
      if (reason === "missing") return null;
      if (reason === "invalid") return -1;
      return waiting;
    });
    const leave = registerNotificationView(b.key);
    const first = foregroundApproval(a);
    channel.applyChannelEvent(a.key, first);
    await settle();
    leave();
    const close = registerNotificationView(c.key);
    try {
      const another = state();
      const event = foregroundApproval(another);
      channel.applyChannelEvent(another.key, event);
      await settle();
      expect(sent()).toHaveLength(1);
      expect(sent()[0][1].targetKey).toBe(another.key);
      release();
      await settle();
      channel.applyChannelEvent(a.key, first);
      await settle();
      expect(sent()).toHaveLength(1);
      const views = invoke.mock.calls.filter(
        ([cmd]) => cmd === "desktop_notification_view",
      );
      expect(views).toHaveLength(1);
      expect(views[0][1]).toEqual({
        viewOrder: 2,
        viewNonce: sent()[0][1].foregroundApproval.viewNonce,
        viewKey: c.key,
      });
    } finally {
      release();
      close();
      await settle();
    }
  },
);
