import { afterEach, expect, it, vi } from "vitest";
import { composerDrafts, draftPersistence } from "./drafts";
import { emitOpeningHeader } from "./session_open_test_fixture";
import { threads } from "./sessions";
import { sendAutomaticConversation, confirmManualTask } from "./task_intent";
import { dispatchInput } from "./intent_input";

const transport = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke: transport,
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));

afterEach(async () => {
  await draftPersistence.flush();
  vi.restoreAllMocks();
});
const calls = (name: string) =>
  transport.mock.calls.filter(([cmd]) => cmd === name).map(([, args]) => args);

let sequence = 0;
function fixture() {
  const id = ++sequence;
  const prepared = {
    kind: "prepared",
    reference: "once-" + id,
    agentId: "selected",
    cwd: "/original",
    service: {
      id: "selected-service",
      model: "selected-model",
      revision: "current",
    },
  };
  const reply = {
    cwd: prepared.cwd,
    nativeSessionId: "new-" + id,
    connectionId: "opened-" + id,
    resumed: false,
    service: {
      id: prepared.service.id,
      model: prepared.service.model,
      fingerprint: "server",
    },
    serviceContext: "current",
    configCheck: { status: "ready", issues: [], current: { choices: [] } },
    configOptions: [],
  };
  const implementation = {
    select: async (): Promise<unknown> => prepared,
    prompt: async (): Promise<unknown> => ({ status: "accepted" }),
    confirm: async (): Promise<boolean> => true,
  };
  transport.mockReset().mockImplementation(async (command: string, args) => {
    if (command === "compute_prepare") return implementation.select();
    if (command === "compute_confirm_preparation")
      return implementation.confirm();
    if (command === "session_open") {
      emitOpeningHeader(args, reply);
      return reply;
    }
    if (command === "session_prompt") return implementation.prompt();
    if (command === "settings_get") return null;
    return [];
  });
  const controller = new AbortController();
  const draft = { text: "my instruction", attachments: [], sendPending: true };
  composerDrafts.update("new", () => draft);
  const blocks = [{ type: "text" as const, text: draft.text }];
  const start = (
    confirm?: Parameters<typeof sendAutomaticConversation>[0]["confirm"],
  ) =>
    sendAutomaticConversation({
      confirm,
      draft,
      blocks,
      cwd: reply.cwd,
      signal: controller.signal,
      current: () => true,
    });
  return { start, controller, prepared, reply, implementation, blocks };
}

it("hands one action to only the chosen connection and continues without another decision", async () => {
  const { start, prepared, reply, blocks } = fixture();
  const job = start();
  expect(start()).toBe(job);
  const key = await job;
  expect(calls("compute_prepare")).toHaveLength(1);
  expect(calls("session_open")).toMatchObject([
    { preparedIntent: prepared.reference, service: prepared.service },
  ]);
  expect(calls("session_prompt")).toMatchObject([
    {
      content: blocks,
      connectionId: reply.connectionId,
      preparedIntent: prepared.reference,
    },
  ]);
  expect(calls("session_prompt")[0]).not.toHaveProperty("draftInput");
  expect(composerDrafts.read("new").text).toBe("");
  expect(calls("compute_cancel_preparation")).toHaveLength(0);
  const next = [{ type: "text" as const, text: "follow up" }];
  const state = threads.thread(key)!;
  state.running = false;
  await threads.send(key, next);
  expect(calls("compute_prepare")).toHaveLength(1);
  expect(calls("session_prompt")[1]).toMatchObject({
    connectionId: reply.connectionId,
    content: next,
    draftInput: next,
  });
  expect(calls("session_prompt")[1]).not.toHaveProperty("preparedIntent");
});

it("holds without a connection and leaves the draft intact", async () => {
  const { start, implementation } = fixture();
  implementation.select = async () => ({ kind: "hold", action: "manual" });
  await expect(start()).rejects.toMatchObject({ action: "manual" });
  expect(calls("session_open")).toHaveLength(0);
  expect(calls("session_prompt")).toHaveLength(0);
  expect(composerDrafts.read("new").text).toBe("my instruction");
});

it("withdraws a late decision after cancellation without starting the chosen program", async () => {
  const { start, prepared, controller, implementation } = fixture();
  let done!: () => void;
  implementation.select = () =>
    new Promise((resolve) => {
      done = () => resolve(prepared);
    });
  const rejected = expect(start()).rejects.toThrow();
  await vi.waitFor(() => expect(done).toBeDefined());
  controller.abort();
  done();
  await rejected;
  expect(calls("session_open")).toHaveLength(0);
  expect(calls("compute_cancel_preparation")).toEqual([
    { reference: prepared.reference },
  ]);
});

it("invalidates an edit between target persistence and the original queue offer", async () => {
  const { start, prepared } = fixture();
  const flush = draftPersistence.flush.bind(draftPersistence);
  const threadsForPending = () =>
    Array.from(threads.getSnapshot().threads.values()).some(
      (t) => t.submitting && t.nativeSessionId === "new-" + sequence,
    );
  let wasPending = false;
  let edited = false;
  vi.spyOn(draftPersistence, "flush").mockImplementation(async () => {
    const hasTarget = !!composerDrafts.read("new").pendingConversation;
    if (!edited && wasPending && hasTarget && threadsForPending()) {
      edited = true;
      composerDrafts.update("new", (draft) => ({
        ...draft,
        text: "later edit",
      }));
    }
    wasPending = hasTarget;
    return flush();
  });
  await expect(start()).rejects.toThrow();
  expect(calls("session_prompt")).toHaveLength(0);
  expect(calls("compute_cancel_preparation")).toEqual([
    { reference: prepared.reference },
  ]);
  expect(composerDrafts.read("new")).toMatchObject({
    text: "later edit",
    sendPending: false,
  });
});

it("retains the original target on an unknown result and never silently retries", async () => {
  const { start, implementation, reply } = fixture();
  implementation.prompt = async () => {
    throw new Error("no receipt");
  };
  const key = await start();
  expect(threads.thread(key)?.uncertainPrompt).toBeTruthy();
  expect(composerDrafts.read("new").pendingConversation?.nativeSessionId).toBe(
    reply.nativeSessionId,
  );
  await expect(start()).rejects.toThrow();
  expect(calls("session_prompt")).toHaveLength(1);
  expect(calls("compute_cancel_preparation")).toHaveLength(0);
});

function withPermission() {
  const f = fixture();
  const { prepared, implementation } = f;
  const permission = {
    permission: "payment",
    pathId: "only-current",
    serviceRevision: prepared.service.revision,
    source: "One",
    serviceId: prepared.service.id,
    agentId: prepared.agentId,
    model: prepared.service.model,
    cwd: prepared.cwd,
  };
  implementation.select = async () => ({ ...prepared, confirm: permission });
  return { ...f, permission };
}

it("rechecks a single consent for the exact same draft and never repeats it at handoff", async () => {
  const { start, permission, controller, prepared, blocks } = withPermission();
  const approve = vi.fn(async () => true);
  const sent = start(approve);
  expect(start(approve)).toBe(sent);
  await sent;
  expect(approve).toHaveBeenCalledExactlyOnceWith(
    permission,
    controller.signal,
  );
  expect(calls("compute_confirm_preparation")).toEqual([
    { reference: prepared.reference, blocks },
  ]);
  expect(calls("session_open")).toHaveLength(1);
  expect(calls("session_prompt")).toHaveLength(1);
});

it.each(["decline", "stale", "cancel", "changed"])(
  "does not launch after %s during one-time authorization",
  async (reason) => {
    const { start, controller, implementation, prepared, permission } =
      withPermission();
    if (reason === "changed") permission.agentId = "another";
    implementation.confirm = async () => reason !== "stale";
    await expect(
      start(async () => {
        if (reason === "cancel") controller.abort();
        return reason !== "decline";
      }),
    ).rejects.toThrow();
    expect(calls("compute_confirm_preparation")).toHaveLength(
      reason === "stale" ? 1 : 0,
    );
    expect(calls("compute_cancel_preparation")).toEqual([
      { reference: prepared.reference },
    ]);
    expect(calls("session_open")).toHaveLength(0);
    expect(calls("session_prompt")).toHaveLength(0);
  },
);

it.each(["prepare", "consent", "confirmed"])(
  "retains both drafts when an edit interrupts %s",
  async (phase) => {
    const { start, controller, implementation, prepared, permission } =
      withPermission();
    const count = () =>
      composerDrafts.preserved().filter(([, d]) => d.text === "my instruction")
        .length;
    const before = count();
    const revise = () => {
      composerDrafts.update("new", (draft) => ({
        ...draft,
        text: "next draft",
      }));
      controller.abort();
    };
    if (phase === "prepare")
      implementation.select = async () => {
        revise();
        return { ...prepared, confirm: permission };
      };
    implementation.confirm = async () => {
      if (phase === "confirmed") revise();
      return true;
    };
    await expect(
      start(async () => {
        if (phase === "consent") revise();
        return true;
      }),
    ).rejects.toThrow();
    expect(calls("session_open")).toHaveLength(0);
    expect(calls("session_prompt")).toHaveLength(0);
    expect(composerDrafts.read("new").text).toBe("next draft");
    expect(count()).toBe(before + 1);
  },
);

it.each([
  "agree",
  "decline",
  "other-mode",
  "changed",
  "changed-source",
  "wrong-model",
  "withdraw",
])(
  "only releases the manually opened connection and its original input after %s",
  async (scenario) => {
    const { prepared, reply, implementation, permission, controller, blocks } =
      withPermission();
    const thread = await threads.open({
      agentId: prepared.agentId,
      cwd: prepared.cwd,
      fresh: true,
      service: prepared.service,
    });
    thread.serviceModelValue = "custom/" + prepared.service.model;
    const current = {
      choices: [
        {
          type: "select",
          category: "model",
          id: "model",
          value: thread.serviceModelValue,
        },
      ],
    };
    thread.configCheck = { status: "ready", issues: [], current };
    thread.serviceBinding = {
      revision: prepared.service.revision,
      source: permission.source,
      confirm: true,
    };
    const ask = {
      ...permission,
      ...(scenario === "other-mode" ? {} : { manual: true }),
    };
    const model =
      scenario === "wrong-model" ? "another" : prepared.service.model;
    implementation.select = async () => ({
      ...prepared,
      service: { ...prepared.service, model },
      confirm: { ...ask, model },
    });
    const confirm = vi.fn(async () => {
      if (scenario === "changed") thread.connectionId = "replaced";
      if (scenario === "withdraw") controller.abort();
      if (scenario === "changed-source")
        thread.serviceBinding = {
          revision: "other",
          source: permission.source,
        };
      return scenario !== "decline";
    });
    const result = confirmManualTask(
      thread,
      blocks,
      controller.signal,
      () => true,
      confirm,
    );
    if (scenario === "agree") {
      await result;
      expect(dispatchInput(blocks)).toEqual({
        preparedIntent: prepared.reference,
      });
      expect(dispatchInput([...blocks])).toEqual({ draftInput: blocks });
    } else {
      await expect(result).rejects.toThrow();
      expect(dispatchInput(blocks)).toEqual({ draftInput: blocks });
      expect(calls("compute_cancel_preparation")).toEqual([
        { reference: prepared.reference },
      ]);
    }
    expect(calls("compute_prepare")).toMatchObject([
      {
        input: {
          manual: {
            sessionId: reply.nativeSessionId,
            connectionId: reply.connectionId,
            agentId: prepared.agentId,
            current,
          },
        },
      },
    ]);
    expect(calls("session_open")).toHaveLength(1);
    expect(calls("session_prompt")).toHaveLength(0);
    expect(calls("compute_confirm_preparation")).toHaveLength(
      scenario === "agree" ? 1 : 0,
    );
    expect(confirm).toHaveBeenCalledTimes(
      ["other-mode", "wrong-model"].includes(scenario) ? 0 : 1,
    );
  },
);
it("does not consume a manual confirmation in automatic mode", async () => {
  const { start, prepared, permission, implementation } = withPermission();
  implementation.select = async () => ({
    ...prepared,
    confirm: { ...permission, manual: true },
  });
  const confirm = vi.fn(async () => true);
  await expect(start(confirm)).rejects.toThrow();
  expect(confirm).not.toHaveBeenCalled();
  expect(calls("session_open")).toHaveLength(0);
});
