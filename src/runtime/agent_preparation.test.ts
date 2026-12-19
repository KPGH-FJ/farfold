import { describe, expect, it, vi } from "vitest";
import {
  AgentPreparation,
  preparationFor,
  preparationMatches,
  preparationNeedsExplicitRead,
  type PreparationInput,
} from "./agent_preparation";
import { invalidateAuthentication } from "./authentication";
import {
  applyTurnEnd,
  applyUpdate,
  freshThreadState,
  type SendAdmission,
  type ThreadState,
} from "./sessions";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function fixture() {
  const states = new Map<string, ThreadState>();
  const listeners = new Map<string, Set<() => void>>();
  let sequence = 0;
  const admission = deferred<SendAdmission>();
  const emit = (key: string) => {
    for (const listener of listeners.get(key) ?? []) listener();
  };
  const port = {
    open: vi.fn(async () => {
      const s = freshThreadState(
        `agent:/work:${++sequence}`,
        "agent",
        "/work",
        String(sequence),
      );
      states.set(s.key, s);
      return s;
    }),
    thread: (key: string) => states.get(key),
    subscribeThread: (key: string, callback: () => void) => {
      const set = listeners.get(key) ?? new Set<() => void>();
      set.add(callback);
      listeners.set(key, set);
      return () => {
        set.delete(callback);
      };
    },
    send: vi.fn(async (key: string, blocks: ThreadState["queued"][number]) => {
      const s = states.get(key)!;
      s.running = s.submitting = true;
      s.queued.push(blocks);
      emit(key);
      const result = await admission.promise;
      if (result.status === "accepted") {
        s.identity = "established";
        s.queued = [];
      }
      if (result.status === "unknown") {
        s.identity = "established";
        s.uncertainPrompt = blocks;
      }
      if (result.status !== "accepted") s.running = false;
      s.submitting = false;
      emit(key);
      return result;
    }),
    cancel: vi.fn(async (key: string) => {
      states.get(key)!.stopping = true;
      emit(key);
    }),
    discardDraft: vi.fn(async (key: string) => {
      states.delete(key);
    }),
    retirePreparationDraft: vi.fn(async (key: string) => {
      states.delete(key);
    }),
    dequeue: vi.fn((key: string, index: number) => {
      states.get(key)!.queued.splice(index, 1);
    }),
    rename: vi.fn(async () => {}),
    setConfig: vi.fn(async () => {}),
  };
  const controller = new AgentPreparation(port, () => "challenge");
  const input: PreparationInput = {
    agentId: "agent",
    agentName: "Example",
    cwd: "/work",
    program: "program1",
    service: null,
  };
  const state = () => states.get(controller.getSnapshot().threadKey!)!;
  const text = (value = "FARFOLD-challenge") => {
    applyUpdate(state(), {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: value },
    });
    emit(state().key);
  };
  const end = (stopReason = "end_turn", failure?: unknown) => {
    applyTurnEnd(state(), { stopReason, failure });
    emit(state().key);
  };
  return { controller, port, input, states, state, admission, emit, text, end };
}

describe("preparation result context", () => {
  it.each(["matching", "drift", "retired", "newer gate"])(
    "releases an original draft only when a current read confirms its full configuration (%s)",
    async (outcome) => {
      const f = fixture();
      const reply = deferred<ThreadState>();
      const input = { ...f.input, config: { model: "chosen", mode: "off" } };
      let current = true;
      f.controller.requireExplicitRead(input);
      f.port.open.mockReturnValueOnce(reply.promise);
      const read = f.controller.recheckExistingDraft(input, () => current);
      expect(f.port.open).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ configOptions: null, fresh: true }),
      );
      expect(
        preparationNeedsExplicitRead(f.controller.getSnapshot(), input),
      ).toBe(true);
      if (outcome === "retired") current = false;
      if (outcome === "newer gate")
        f.controller.requireExplicitRead(input, false);
      const thread = freshThreadState("read-result", "agent", "/work", "read");
      thread.configOptions = [
        {
          id: "model",
          name: "Model",
          type: "select",
          currentValue: outcome === "drift" ? "new-default" : "chosen",
          options: [],
        },
        {
          id: "mode",
          name: "Mode",
          type: "select",
          currentValue: "off",
          options: [],
        },
      ];
      f.states.set(thread.key, thread);
      reply.resolve(thread);
      const confirmed = outcome === "matching";
      expect(await read).toBe(confirmed);
      expect(
        preparationNeedsExplicitRead(f.controller.getSnapshot(), input),
      ).toBe(!confirmed);
      expect(f.port.setConfig).not.toHaveBeenCalled();
      expect(f.port.send).not.toHaveBeenCalled();
    },
  );

  it.each([
    { label: "open error", change: { openError: "read failed" } },
    { label: "model drift", change: { modelDrift: true } },
    { label: "config error", change: { configError: "choice failed" } },
    { label: "connection lost", change: { connectionLost: true } },
    { label: "source error", change: { sourceError: true } },
    { label: "configuring", change: { configuring: true } },
  ])(
    "keeps the explicit gate when an empty-choice read returns $label",
    async ({ change }) => {
      const f = fixture();
      const thread = freshThreadState("failed-read", "agent", "/work", "read");
      Object.assign(thread, change);
      f.states.set(thread.key, thread);
      f.port.open.mockResolvedValueOnce(thread);
      f.controller.requireExplicitRead(f.input);
      await f.controller.prepare(f.input, true);
      expect(
        preparationNeedsExplicitRead(f.controller.getSnapshot(), f.input),
      ).toBe(true);
      expect(f.controller.getSnapshot().phase).toBe("failed");
      expect(f.controller.getSnapshot().error).toBeTruthy();
      expect(f.controller.getSnapshot().readError).toBeTruthy();
      expect(f.port.send).not.toHaveBeenCalled();
    },
  );
  it.each(["rejected", "selection-mismatch", "invalidated", "confirmed"])(
    "keeps the explicit gate until a current read actually confirms the choice (%s)",
    async (outcome) => {
      const f = fixture(),
        waiting = deferred<ThreadState>();
      const input = { ...f.input, config: { model: "chosen", mode: "off" } };
      f.controller.requireExplicitRead(input);
      f.port.open.mockReturnValueOnce(waiting.promise);
      const reading = f.controller.prepare(input, true);
      expect(
        preparationNeedsExplicitRead(f.controller.getSnapshot(), input),
      ).toBe(true);
      if (outcome === "invalidated") f.controller.invalidate();
      const thread = freshThreadState("read-result", "agent", "/work", "read");
      thread.configOptions = Object.entries(input.config).map(
        ([id, value]) => ({
          id,
          name: id,
          type: "select",
          currentValue:
            outcome === "selection-mismatch" && id === "mode" ? "on" : value,
          options: [],
        }),
      );
      f.states.set(thread.key, thread);
      if (outcome === "rejected") {
        // Reject through a real failed open while the original pending read is invalidated.
        f.controller.invalidate();
        waiting.resolve(thread);
        await reading;
        f.port.open.mockRejectedValueOnce(new Error("read failed"));
        await f.controller.prepare(input, true);
      } else {
        waiting.resolve(thread);
        await reading;
      }
      expect(
        preparationNeedsExplicitRead(f.controller.getSnapshot(), input),
      ).toBe(outcome !== "confirmed");
      expect(f.port.send).not.toHaveBeenCalled();
    },
  );
  it("retains an original target's explicit model-read gate through reconnect and other targets", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    f.controller.requireExplicitRead({
      agentId: f.input.agentId,
      cwd: f.input.cwd,
    });
    f.controller.invalidate();
    await f.controller.prepare(f.input);
    expect(f.port.open).toHaveBeenCalledTimes(1);
    expect(
      preparationNeedsExplicitRead(f.controller.getSnapshot(), f.input),
    ).toBe(true);
    await f.controller.prepare({ ...f.input, cwd: "/other" }, true);
    expect(f.port.open).toHaveBeenCalledTimes(2);
    await f.controller.prepare(f.input);
    expect(f.port.open).toHaveBeenCalledTimes(2);
    expect(
      preparationNeedsExplicitRead(f.controller.getSnapshot(), f.input),
    ).toBe(true);
    await f.controller.prepare(f.input, true);
    expect(f.port.open).toHaveBeenCalledTimes(3);
    expect(
      preparationNeedsExplicitRead(f.controller.getSnapshot(), f.input),
    ).toBe(false);
    expect(f.port.send).not.toHaveBeenCalled();
  });
  it("retains a failed model read until one explicit retry or a changed selection", async () => {
    const f = fixture();
    f.port.open.mockRejectedValue(new Error("model-read-fixture-error"));
    await f.controller.prepare(f.input);
    const failed = f.controller.getSnapshot();
    expect(failed.phase).toBe("failed");
    for (let i = 0; i < 4; i++)
      await f.controller.prepare({ ...f.input, config: {} });
    expect(f.port.open).toHaveBeenCalledTimes(1);
    expect(f.controller.getSnapshot()).toBe(failed);
    await f.controller.prepare(f.input, true);
    expect(f.port.open).toHaveBeenCalledTimes(2);
    expect(f.controller.getSnapshot().phase).toBe("failed");
    await f.controller.prepare({ ...f.input, config: { model: "B" } });
    expect(f.port.open).toHaveBeenCalledTimes(3);
    expect(f.port.send).not.toHaveBeenCalled();
  });

  it("never treats a newly selected model as the older preparation's result", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    f.state().configOptions = [
      {
        id: "model",
        name: "Model",
        type: "select",
        currentValue: "A",
        options: [
          { value: "A", name: "A" },
          { value: "B", name: "B" },
        ],
      },
    ];
    f.emit(f.state().key);
    const oldKey = f.state().key;
    const previous = f.controller.getSnapshot();
    expect(
      preparationMatches(previous, { ...f.input, config: { model: "A" } }),
    ).toBe(true);
    const selected = { ...f.input, config: { model: "B" } };
    expect(preparationMatches(previous, selected)).toBe(false);
    await f.controller.prepare(selected);
    expect(f.port.open).toHaveBeenCalledTimes(2);
    expect(f.port.open).toHaveBeenLastCalledWith(
      expect.objectContaining({ configOptions: { model: "B" } }),
    );
    expect(f.port.discardDraft).toHaveBeenCalledWith(oldKey);
    expect(f.port.send).not.toHaveBeenCalled();
  });

  it("adopts omitted defaults but never replaces an explicitly selected thinking value", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    const snapshot = {
      ...f.controller.getSnapshot(),
      config: { model: "A", thinking: "high" },
    };
    expect(
      preparationMatches(snapshot, { ...f.input, config: { model: "A" } }),
    ).toBe(true);
    expect(
      preparationMatches(snapshot, {
        ...f.input,
        config: { model: "A", thinking: "off" },
      }),
    ).toBe(false);
  });

  it("discards a late model read from an earlier choice without overwriting the newer request", async () => {
    const f = fixture();
    const old = deferred<ThreadState>();
    f.port.open.mockImplementationOnce(() => old.promise);
    const first = f.controller.prepare({ ...f.input, config: { model: "A" } });
    await f.controller.prepare({ ...f.input, config: { model: "B" } });
    const newer = f.controller.getSnapshot();
    old.resolve(freshThreadState("old-A", "agent", "/work", "old-A"));
    await first;
    expect(f.controller.getSnapshot()).toEqual(newer);
    expect(newer.input?.config).toEqual({ model: "B" });
    expect(f.port.discardDraft).toHaveBeenCalledWith("old-A");
  });

  it("does not use a draft or result from another folder, program or selected service", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    const snapshot = f.controller.getSnapshot();
    expect(preparationMatches(snapshot, f.input)).toBe(true);
    expect(preparationMatches(snapshot, { ...f.input, cwd: "/other" })).toBe(
      false,
    );
    expect(preparationMatches(snapshot, { ...f.input, agentId: "other" })).toBe(
      false,
    );
    expect(
      preparationMatches(snapshot, { ...f.input, program: "changed" }),
    ).toBe(false);
    const service = { id: "saved", revision: "r1", model: "chosen" };
    expect(preparationMatches(snapshot, { ...f.input, service })).toBe(false);
    await f.controller.prepare({ ...f.input, service });
    expect(
      preparationMatches(f.controller.getSnapshot(), {
        ...f.input,
        service: { ...service, revision: "r2" },
      }),
    ).toBe(false);
  });
});

describe("real Agent preparation request ownership", () => {
  it("reads options without applying retained choices and only admits a matching explicit choice", async () => {
    const f = fixture();
    const input = {
      ...f.input,
      config: { model: "saved", thought_level: "off" },
      readOptionsOnly: true,
    };
    f.port.open.mockImplementationOnce(async (...args: unknown[]) => {
      const requested = (args[0] as { configOptions?: Record<string, unknown> })
        .configOptions;
      const thread = freshThreadState("options", "agent", "/work", "options");
      thread.configOptions = Object.entries({
        model: "current",
        thought_level: "high",
        ...requested,
      }).map(([id, currentValue]) => ({
        id,
        name: id,
        type: "select",
        currentValue,
        options: [],
      }));
      f.states.set(thread.key, thread);
      return thread;
    });
    await f.controller.prepare(input);
    expect(f.port.open).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ configOptions: null, fresh: true }),
    );
    expect(f.controller.getSnapshot()).toMatchObject({
      phase: "untested",
      input,
      config: { model: "current", thought_level: "high" },
      readError: null,
    });
    await f.controller.start();
    expect(f.port.send).not.toHaveBeenCalled();
    await f.controller.prepare(input);
    expect(f.port.open).toHaveBeenCalledOnce();
    const chosen = {
      ...input,
      config: { model: "current", thought_level: "high" },
    };
    await f.controller.prepare(chosen);
    expect(f.controller.getSnapshot().input).toEqual(chosen);
    const sending = f.controller.start();
    expect(f.port.send).toHaveBeenCalledOnce();
    f.admission.resolve({ status: "rejected", reason: "failed" });
    await sending;
  });

  it("does not send a setup test before the required model is applied", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    const thread = f.state();
    thread.configOptions = [
      {
        id: "model",
        category: "model",
        name: "Model",
        type: "select",
        currentValue: "A",
        options: [{ value: "A", name: "A" }],
      },
    ];
    thread.configCheck = {
      status: "ready",
      issues: [],
      current: {},
      explicitModelApply: true,
    };
    const applying = deferred<void>();
    f.port.setConfig.mockReturnValueOnce(applying.promise);
    const started = f.controller.start();
    expect(f.port.setConfig).toHaveBeenCalledExactlyOnceWith(
      thread.key,
      "model",
      "A",
    );
    expect(f.port.send).not.toHaveBeenCalled();
    applying.resolve();
    f.admission.resolve({ status: "rejected", reason: "failed" });
    await started;
    expect(f.port.send).toHaveBeenCalledOnce();
  });

  it.each(["empty", "changed", "failed", "busy", "stale", "source"])(
    "confirms only a healthy current options read (%s)",
    async (condition) => {
      const f = fixture();
      const input = {
        ...f.input,
        config: { removed: "old" },
        readOptionsOnly: true,
      };
      await f.controller.prepare(input);
      if (condition === "changed")
        f.state().configOptions = [
          {
            id: "new",
            name: "New",
            type: "select",
            currentValue: "new",
            options: [],
          },
        ];
      if (condition === "failed") f.state().configError = "read failed";
      if (condition === "busy") f.state().running = true;
      if (condition === "stale") f.controller.invalidate(false);
      if (condition === "source") f.state().sourceError = true;
      expect(f.controller.confirmRead(input)).toEqual(
        condition === "empty" ? {} : null,
      );
      expect(f.controller.getSnapshot().input?.config).toEqual(
        condition === "empty" ? {} : { removed: "old" },
      );
      expect(f.port.open).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ configOptions: null }),
      );
      expect(f.port.send).not.toHaveBeenCalled();
    },
  );

  it("keeps the explicitly chosen service identity while reading without configuration replay", async () => {
    const f = fixture();
    const service = { id: "selected", revision: "r1", model: "chosen" };
    await f.controller.prepare({
      ...f.input,
      service,
      config: { thought_level: "old" },
      readOptionsOnly: true,
    });
    expect(f.port.open).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        service,
        serviceRevision: "r1",
        configOptions: null,
      }),
    );
    expect(f.controller.getSnapshot().input?.service).toEqual(service);
    expect(f.port.send).not.toHaveBeenCalled();
  });

  it("revokes only the relevant existing owner for authentication actions outside setup", () => {
    const changed = preparationFor("auth-changed");
    const other = preparationFor("auth-unrelated");
    invalidateAuthentication("auth-changed");
    expect(changed.getSnapshot().phase).toBe("stale");
    expect(other.getSnapshot().phase).toBe("untested");
  });

  it("opens only an isolated draft until clicked, deduplicates clicks, and waits for admission plus a matching completed reply", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    await f.controller.prepare(f.input);
    expect(f.port.open).toHaveBeenCalledTimes(1);
    expect(f.port.open).toHaveBeenCalledWith(
      expect.objectContaining({
        fresh: true,
        draftScope: expect.stringContaining("preparation:"),
      }),
    );
    expect(f.port.send).not.toHaveBeenCalled();
    const sending = f.controller.start();
    await f.controller.start();
    expect(f.port.send).toHaveBeenCalledTimes(1);
    expect(f.port.send.mock.calls[0][1][0]).toMatchObject({
      text: f.controller.getSnapshot().prompt,
    });
    f.text();
    f.end();
    expect(f.controller.getSnapshot().phase).not.toBe("passed");
    f.admission.resolve({ status: "accepted" });
    await sending;
    expect(f.controller.getSnapshot().phase).toBe("passed");
    expect(f.controller.verified("program1")).toBe(true);
    expect(f.port.rename).toHaveBeenCalledWith(
      f.state().key,
      "连接测试 · Example",
    );
  });

  it.each([
    "",
    "service error",
    "FARFOLD-challenge but not the requested reply",
  ])(
    "does not promote end_turn with %j to a successful test",
    async (reply) => {
      const f = fixture();
      await f.controller.prepare(f.input);
      const sending = f.controller.start();
      f.admission.resolve({ status: "accepted" });
      await sending;
      if (reply) f.text(reply);
      f.end();
      expect(f.controller.getSnapshot()).toMatchObject({
        phase: "failed",
        reply,
      });
    },
  );

  it("requires terminal success even when the challenge appeared", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    const sending = f.controller.start();
    f.admission.resolve({ status: "accepted" });
    await sending;
    f.text();
    expect(f.controller.getSnapshot().phase).toBe("running");
    f.end("end_turn", { category: "service" });
    expect(f.controller.getSnapshot().phase).toBe("failed");
    expect(f.controller.getSnapshot().readError).toBeNull();
  });

  it("cancel during admission cannot precede the prompt, and late success never authorizes setup", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    const sending = f.controller.start();
    f.controller.stop();
    expect(f.port.cancel).not.toHaveBeenCalled();
    expect(f.controller.getSnapshot().phase).toBe("stopping");
    f.admission.resolve({ status: "accepted" });
    await sending;
    expect(f.port.cancel).toHaveBeenCalledExactlyOnceWith(f.state().key);
    f.text();
    f.end();
    expect(f.controller.getSnapshot().phase).toBe("cancelled");
    expect(f.controller.verified("program1")).toBe(false);
    expect(f.port.discardDraft).not.toHaveBeenCalled();
  });

  it("retains an unknown admission and blocks a duplicate test", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    const sending = f.controller.start();
    f.admission.resolve({ status: "unknown" });
    await sending;
    expect(f.controller.getSnapshot().phase).toBe("unknown");
    f.controller.invalidate(false);
    expect(f.controller.getSnapshot().phase).toBe("unknown");
    expect(f.port.cancel).not.toHaveBeenCalled();
    expect(f.controller.canPrepare()).toBe(false);
    await f.controller.prepare(f.input, true);
    await f.controller.start();
    expect(f.port.open).toHaveBeenCalledTimes(1);
    expect(f.port.send).toHaveBeenCalledTimes(1);
  });

  it("retains admission ownership when terminal events arrive before a source change", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    const sending = f.controller.start();
    f.text();
    f.end();
    f.controller.invalidate();
    expect(f.controller.canPrepare()).toBe(false);
    await f.controller.prepare({ ...f.input, program: "replacement" }, true);
    expect(f.port.open).toHaveBeenCalledTimes(1);
    f.admission.resolve({ status: "accepted" });
    await sending;
    expect(f.controller.verified("program1")).toBe(false);
    expect(f.controller.canPrepare()).toBe(true);
    await f.controller.prepare({ ...f.input, program: "replacement" }, true);
    expect(f.port.open).toHaveBeenCalledTimes(2);
  });

  it("revokes a passed result after model changes or connection loss", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    const sending = f.controller.start();
    f.admission.resolve({ status: "accepted" });
    await sending;
    f.text();
    f.end();
    f.state().connectionLost = true;
    f.emit(f.state().key);
    expect(f.controller.getSnapshot().phase).toBe("unknown");
    expect(f.controller.verified("program1")).toBe(false);
    f.state().connectionLost = false;
    f.state().modelDrift = true;
    f.emit(f.state().key);
    expect(f.controller.getSnapshot().phase).toBe("stale");
    expect(f.controller.verified("program1")).toBe(false);
  });

  async function acceptedTest() {
    const f = fixture();
    await f.controller.prepare(f.input);
    const sending = f.controller.start();
    f.admission.resolve({ status: "accepted" });
    await sending;
    return f;
  }

  function waitForReply(f: ReturnType<typeof fixture>) {
    f.state().pendingElicitations.push({
      requestId: "question",
      toolCallId: null,
      message: "answer",
      schema: null,
      values: {},
      status: "pending",
      error: null,
    });
    f.emit(f.state().key);
  }

  it("keeps pending approvals visible through the actual thread and permits completion after handoff", async () => {
    const f = await acceptedTest();
    waitForReply(f);
    expect(f.controller.getSnapshot()).toMatchObject({
      phase: "needs_action",
      threadKey: f.state().key,
    });
    f.state().pendingElicitations = [];
    f.text();
    f.end();
    expect(f.controller.getSnapshot().phase).toBe("passed");
  });

  it("can stop the original test while it awaits a reply", async () => {
    const f = await acceptedTest();
    const thread = f.state();
    waitForReply(f);
    f.controller.stop();
    expect(f.port.cancel).toHaveBeenCalledExactlyOnceWith(thread.key);
    expect(thread.stopping).toBe(true);
  });

  it.each([undefined, "controlled failure"])(
    "keeps the attempted stop unknown without an acknowledged terminal reason (%s)",
    async (error) => {
      const f = await acceptedTest();
      const thread = f.state();
      f.controller.stop();
      // The cancel acknowledgement cannot refresh the phase after invalidation.
      await f.port.cancel.mock.results[0].value;
      applyTurnEnd(thread, { error });
      // The current prompt owner received turnEnd without a known stopReason.
      thread.connectionOutcomeUnknown = true;
      f.emit(thread.key);
      expect(f.controller.getSnapshot().phase).toBe("unknown");
      f.controller.invalidate(false);
      expect.soft(f.controller.getSnapshot().phase).toBe("unknown");
      f.controller.invalidate();
      expect(f.controller.getSnapshot()).toMatchObject({
        phase: "unknown",
        threadKey: thread.key,
      });
      expect(f.controller.canPrepare()).toBe(false);
      await f.controller.prepare(f.input, true);
      expect(f.port.open).toHaveBeenCalledTimes(1);
      expect(f.controller.verified("program1")).toBe(false);
      expect(f.port.cancel).toHaveBeenCalledTimes(1);
      expect(f.port.send).toHaveBeenCalledTimes(1);
    },
  );

  it("does not repeat a pending or unconfirmed stop on invalidation", async () => {
    const f = await acceptedTest();
    const thread = f.state();
    f.controller.stop();
    f.controller.invalidate(false);
    expect(f.controller.getSnapshot().phase).toBe("stopping");
    expect.soft(f.port.cancel).toHaveBeenCalledTimes(1);

    thread.stopping = false;
    thread.stopUnconfirmed = true;
    f.emit(thread.key);
    expect(f.controller.getSnapshot().phase).toBe("unknown");
    f.controller.invalidate();
    expect(f.controller.getSnapshot().phase).toBe("unknown");
    expect(f.controller.canPrepare()).toBe(false);
    expect(f.port.cancel).toHaveBeenCalledExactlyOnceWith(thread.key);

    f.end("cancelled");
    expect(f.controller.getSnapshot().phase).toBe("cancelled");
    expect(f.controller.canPrepare()).toBe(true);
  });

  it("keeps a confirmed test stop separate from a later uncertain admission", async () => {
    const f = await acceptedTest();
    const thread = f.state();
    f.controller.stop();
    f.end("cancelled");
    expect(f.controller.getSnapshot().phase).toBe("cancelled");

    thread.roundItemBase = thread.items.length;
    thread.uncertainPrompt = [{ type: "text", text: "Next request" }];
    thread.connectionOutcomeUnknown = true;
    f.emit(thread.key);
    expect(f.controller.getSnapshot().phase).toBe("cancelled");
    expect(f.controller.canPrepare()).toBe(false);
    expect(f.port.cancel).toHaveBeenCalledTimes(1);
  });

  it("keeps the test receipt when stopping a later turn times out", async () => {
    const f = await acceptedTest();
    const thread = f.state();
    f.text();
    f.end();
    expect(f.controller.getSnapshot().phase).toBe("passed");

    thread.roundItemBase = thread.items.length;
    thread.running = true;
    thread.stopUnconfirmed = true;
    f.emit(thread.key);
    expect(f.controller.getSnapshot()).toMatchObject({
      phase: "passed",
      reply: "FARFOLD-challenge",
    });
    expect(f.controller.verified("program1")).toBe(true);
    expect(f.controller.canPrepare()).toBe(false);
    f.controller.invalidate(false);
    expect(f.controller.getSnapshot().phase).toBe("stale");
    expect(f.controller.verified("program1")).toBe(false);
    expect(f.controller.canPrepare()).toBe(false);
    expect(f.port.cancel).not.toHaveBeenCalled();
  });

  it.each(["invalidate", "stop"] as const)(
    "does not expose or stop a later turn awaiting a reply on %s",
    async (action) => {
      const f = await acceptedTest();
      const thread = f.state();
      f.text();
      f.end();
      expect(f.controller.getSnapshot().phase).toBe("passed");

      thread.running = true;
      applyUpdate(thread, {
        sessionUpdate: "user_message_chunk",
        content: { type: "text", text: "Next request" },
      });
      thread.roundItemBase = thread.items.length;
      f.text("ordinary reply");
      waitForReply(f);
      expect
        .soft(f.controller.getSnapshot().reply)
        .not.toContain("ordinary reply");
      expect.soft(f.controller.getSnapshot().phase).not.toBe("needs_action");
      f.controller[action]();
      expect.soft(f.port.cancel).not.toHaveBeenCalled();
      expect.soft(thread.stopping).toBe(false);
      expect(thread.pendingElicitations[0]?.status).toBe("pending");
      expect(f.controller.getSnapshot().reply).not.toContain("ordinary reply");
    },
  );

  it.each(["replacement", "new connection", "later turn"] as const)(
    "keeps a delayed test admission from cancelling a %s",
    async (change) => {
      const f = fixture();
      await f.controller.prepare(f.input);
      const old = f.state();
      const sending = f.controller.start();
      f.controller.stop();
      if (change === "replacement") {
        const other = freshThreadState(
          old.key,
          old.agentId,
          old.cwd,
          old.nativeSessionId,
        );
        other.running = true;
        f.states.set(old.key, other);
      } else if (change === "new connection") {
        old.connectionId = "reopened";
      } else {
        f.text();
        f.end();
        old.running = true;
        old.roundItemBase = old.items.length;
      }
      f.admission.resolve({ status: "accepted" });
      await sending;
      expect(f.port.cancel).not.toHaveBeenCalled();
      expect(f.state().running).toBe(true);
      expect(f.controller.verified("program1")).toBe(false);
      if (change !== "later turn") expect(f.port.rename).not.toHaveBeenCalled();
    },
  );

  it("does not stop a replacement thread with the same key", async () => {
    const f = await acceptedTest();
    const old = f.state();
    const replacement = freshThreadState(
      old.key,
      old.agentId,
      old.cwd,
      old.nativeSessionId,
    );
    replacement.identity = "established";
    replacement.running = true;
    replacement.connectionId = "replacement";
    f.states.set(old.key, replacement);
    f.emit(old.key);
    f.controller.stop();
    expect(f.port.cancel).not.toHaveBeenCalled();
    expect(replacement.stopping).toBe(false);
  });

  it("discards a late unprompted open after the preparation was closed", async () => {
    const f = fixture();
    const opening = deferred<ThreadState>();
    f.port.open.mockImplementationOnce(() => opening.promise);
    const pending = f.controller.prepare(f.input);
    f.controller.invalidate();
    const late = freshThreadState("late", "agent", "/work", "late");
    opening.resolve(late);
    await pending;
    expect(f.port.discardDraft).toHaveBeenCalledWith("late");
    expect(f.controller.getSnapshot().threadKey).toBeNull();
    expect(f.port.send).not.toHaveBeenCalled();
  });

  it("loses verification on context changes and prepares a new conversation without deleting the tested one", async () => {
    const f = fixture();
    await f.controller.prepare(f.input);
    const oldKey = f.state().key;
    const sending = f.controller.start();
    f.admission.resolve({ status: "accepted" });
    await sending;
    f.text();
    f.end();
    f.controller.invalidate();
    expect(f.controller.verified("program1")).toBe(false);
    await f.controller.prepare({
      ...f.input,
      service: { id: "api", model: "m", revision: "v2" },
    });
    expect(f.state().key).not.toBe(oldKey);
    expect(f.states.has(oldKey)).toBe(true);
    expect(f.controller.getSnapshot().phase).toBe("untested");
    expect(f.port.send).toHaveBeenCalledTimes(1);
  });
});
