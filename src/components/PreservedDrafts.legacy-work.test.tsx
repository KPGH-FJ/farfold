import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    onmessage = (_event: unknown) => {};
  },
}));

const agentId = "old-key-synthetic";
const matches = [
  { agentId, cwd: "/tmp/farfold:copy%|", nativeSessionId: "b" },
  { agentId, cwd: "/tmp/farfold", nativeSessionId: "copy%|:b" },
];
const unrelated = { agentId, cwd: "/tmp/farfold", nativeSessionId: "safe" };
const oldKey = `${agentId}:/tmp/farfold:copy%|:b`;
const draft = {
  text: "synthetic held draft",
  attachments: [
    {
      id: "synthetic",
      kind: "file",
      name: "synthetic.txt",
      uri: "file:///nonexistent/farfold-synthetic.txt",
    },
  ],
};
const oldQueue = {
  blocks: [
    [{ type: "text", text: "synthetic previous uncertain" }],
    [
      { type: "text", text: "synthetic paused after uncertain" },
      {
        type: "resource",
        resource: {
          uri: "file:///synthetic-only-private-location/queued.txt",
          mimeType: "text/plain",
          text: "synthetic attachment payload",
        },
      },
    ],
  ],
  uncertainIndex: 0,
  outcomeUnknown: true,
};

type SavedCase =
  "uncertain-queue" | "unknown-outcome" | "pending-composer" | "plain-draft";
async function setup(savedCase: SavedCase, savedKey = oldKey) {
  const { composerDrafts, draftPersistence, draftQueues } =
    await import("../runtime/drafts");
  const { conversationKey } = await import("../runtime/conversation_key");
  const { threads } = await import("../runtime/sessions");
  let saved = {
    version: 1,
    composers: {
      [`session:${savedKey}`]: {
        ...draft,
        ...(savedCase === "pending-composer" ? { sendPending: true } : {}),
      },
    },
    choice: { agentId: null, cwd: null, service: null, config: {} },
    feedback: {},
    queues:
      savedCase === "pending-composer"
        ? {}
        : {
            [savedKey]: {
              ...oldQueue,
              uncertainIndex: savedCase === "uncertain-queue" ? 0 : null,
              outcomeUnknown: savedCase === "unknown-outcome",
            },
          },
  };
  invoke.mockImplementation(async (command, args) => {
    if (command === "settings_get")
      return args.key === "unsentWork.v1" ? saved : null;
    if (command === "settings_set") {
      if (args.key === "unsentWork.v1") saved = args.value;
      return;
    }
    if (command === "agent_work_get") return { cwd: args.cwd, enabled: true };
    if (command === "session_open") {
      const { cwd, nativeSessionId, openToken, channel } = args;
      const connectionId = `synthetic:${cwd}|${nativeSessionId}`;
      channel.onmessage({
        kind: "sessionOpening",
        openToken,
        cwd,
        sessionId: nativeSessionId,
        connectionId,
      });
      channel.onmessage({
        update: {
          sessionUpdate: "user_message_chunk",
          messageId: "synthetic-existing-message",
          content: { type: "text", text: "synthetic existing history" },
        },
      });
      channel.onmessage({ kind: "session_history_complete", openToken });
      return {
        cwd,
        nativeSessionId,
        connectionId,
        resumed: true,
        configOptions: [],
        warnings: [],
      };
    }
    if (command === "session_prompt") return { status: "accepted" };
    if (command === "session_list") return [];
    return [];
  });
  await draftPersistence.load();
  return {
    threads,
    composerDrafts,
    draftQueues,
    conversationKey,
    originalQueue: saved.queues[savedKey],
    saved: () => saved,
  };
}

beforeEach(() => {
  vi.resetModules();
  invoke.mockReset();
});

it("shows the retained draft and parked queue once without attaching them to either owner", async () => {
  const { composerDrafts, draftQueues, conversationKey, originalQueue } =
    await setup("uncertain-queue");
  const { PreservedDrafts } = await import("./PreservedDrafts");
  const keys = matches.map(({ agentId, cwd, nativeSessionId }) =>
    conversationKey(agentId, cwd, nativeSessionId),
  );
  expect(new Set(keys).size).toBe(2);
  expect(keys.every((key) => key.startsWith("v2."))).toBe(true);
  const onRestore = vi.fn();
  const html = renderToStaticMarkup(
    <PreservedDrafts
      availableFeedbackOwners={new Set(keys)}
      onRestore={onRestore}
    />,
  );
  expect(html).toContain("归属待核对的未发内容 · 1");
  expect(html).toContain("synthetic held draft");
  expect(html).toContain("synthetic.txt");
  expect(html).toContain("queued.txt");
  expect(html).toContain("本条发送结果未确认");
  expect(html).not.toContain("synthetic attachment payload");
  expect(html).not.toContain("synthetic-only-private-location");
  expect(html.indexOf("synthetic previous uncertain")).toBeGreaterThan(-1);
  expect(html.indexOf("synthetic paused after uncertain")).toBeGreaterThan(
    html.indexOf("synthetic previous uncertain"),
  );
  expect(html).not.toContain("<button");
  expect(composerDrafts.read(`session:${oldKey}`)).toMatchObject(draft);
  expect(draftQueues.read(oldKey)).toEqual(originalQueue);
  for (const currentKey of keys) {
    expect(composerDrafts.read(`session:${currentKey}`).text).toBe("");
    expect(draftQueues.read(currentKey)).toBeNull();
  }
  expect(await composerDrafts.restorePreserved(`session:${oldKey}`)).toBe(
    false,
  );
  expect(onRestore).not.toHaveBeenCalled();
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    "settings_get",
  ]);
});

it.each([
  "uncertain-queue",
  "unknown-outcome",
  "pending-composer",
  "plain-draft",
] as const)(
  "only a possible old send blocks the two related current conversations (%s)",
  async (savedCase) => {
    const { threads, composerDrafts, draftQueues, originalQueue, saved } =
      await setup(savedCase);
    const available =
      savedCase === "plain-draft" ? [...matches, unrelated] : [unrelated];
    for (const identity of [...matches, unrelated]) {
      const state = await threads.open(identity);
      expect(state.identity).toBe("established");
      expect(state.queued).toEqual([]);
      expect(state.uncertainPrompt).toBeNull();
      expect(state.historicalOutcomeUnknown).toBe(false);

      const key = `session:${state.key}`;
      const text = "new synthetic explicit input";
      composerDrafts.update(key, () => ({ text, attachments: [] }));
      const result = await threads.send(state.key, [{ type: "text", text }], {
        key,
        value: composerDrafts.read(key),
      });
      if (available.includes(identity)) {
        expect(result).toEqual({ status: "accepted" });
      } else {
        expect(result).toEqual({ status: "rejected", reason: "unavailable" });
        expect(composerDrafts.read(key).text).toBe(text);
      }
    }
    expect(
      invoke.mock.calls
        .filter(([command]) => command === "session_prompt")
        .map(([, args]) => ({
          agentId: args.agentId,
          cwd: args.cwd,
          sessionId: args.sessionId,
          content: args.content,
        })),
    ).toEqual(
      available.map(({ agentId, cwd, nativeSessionId }) => ({
        agentId,
        cwd,
        sessionId: nativeSessionId,
        content: [{ type: "text", text: "new synthetic explicit input" }],
      })),
    );
    expect(composerDrafts.read(`session:${oldKey}`)).toMatchObject(draft);
    expect(draftQueues.read(oldKey)).toEqual(originalQueue ?? null);
    expect(saved().composers[`session:${oldKey}`]).toMatchObject(draft);
  },
);

it.each([
  ["legacy", null],
  ["escaped directory", matches[0]],
  ["escaped conversation ID", matches[1]],
] as const)(
  "shows unindexed %s work only after the available conversations load",
  async (_, owner) => {
    const { conversationKey } = await import("../runtime/conversation_key");
    const key = owner
      ? conversationKey(owner.agentId, owner.cwd, owner.nativeSessionId)
      : oldKey;
    const { composerDrafts, draftQueues, originalQueue } = await setup(
      "uncertain-queue",
      key,
    );
    const { PreservedDrafts } = await import("./PreservedDrafts");
    const onRestore = vi.fn();
    const render = (owners?: ReadonlySet<string>) =>
      renderToStaticMarkup(
        <PreservedDrafts
          availableFeedbackOwners={owners}
          onRestore={onRestore}
        />,
      );
    expect(render()).not.toContain("synthetic held draft");
    const html = render(new Set());
    expect(html).toContain("synthetic held draft");
    expect(html).toContain("synthetic.txt");
    expect(html).not.toContain("来自旧版");
    expect(html).toContain("synthetic previous uncertain");
    expect(html).toContain("synthetic paused after uncertain");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("synthetic-only-private-location");
    expect(render(new Set([key]))).not.toContain("synthetic held draft");
    expect(composerDrafts.read(`session:${key}`)).toMatchObject(draft);
    expect(draftQueues.read(key)).toEqual(originalQueue);
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      "settings_get",
    ]);
  },
);

it("does not offer undecodable input as a conversation", async () => {
  const key = "v2.invalid|unrelated";
  const { composerDrafts } = await setup("uncertain-queue", key);
  const { retainedLegacyWork } = await import("../runtime/drafts");
  expect(composerDrafts.read("session:" + key)).toMatchObject(draft);
  expect(retainedLegacyWork(new Set())).toEqual([]);
  expect(invoke.mock.calls.map(([command]) => command)).toEqual([
    "settings_get",
  ]);
});

it.each(["composer", "queue"] as const)(
  "finds an unindexed legacy %s on its own",
  async (kind) => {
    const { composerDrafts, draftQueues } = await setup("uncertain-queue");
    const { retainedLegacyWork } = await import("../runtime/drafts");
    if (kind === "composer") draftQueues.write(oldKey, [], null);
    else composerDrafts.clear(`session:${oldKey}`);
    const entries = retainedLegacyWork(new Set());
    expect(entries.map(({ key }) => key)).toEqual([oldKey]);
    expect(entries[0].composers).toHaveLength(kind === "composer" ? 1 : 0);
    expect(Boolean(entries[0].queue)).toBe(kind === "queue");
  },
);
