import { afterEach, expect, it, vi } from "vitest";
import { composerDrafts, draftPersistence } from "./drafts";
import { emitOpeningHeader } from "./session_open_test_fixture";
import { threads } from "./sessions";
import { sendAutomaticConversation } from "./task_intent";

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
  };
  transport.mockReset().mockImplementation(async (command: string, args) => {
    if (command === "compute_prepare") return implementation.select();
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
  const start = () =>
    sendAutomaticConversation({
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
