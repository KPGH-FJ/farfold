import { afterEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RawBlock } from "../components/thread-items";
import { TranscriptSearchContext } from "../components/transcript-search";

const renderSearchableRaw = (update: unknown) =>
  renderToStaticMarkup(
    createElement(
      TranscriptSearchContext.Provider,
      { value: true },
      createElement(RawBlock, { update }),
    ),
  );

const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {
    onmessage = (_event: unknown) => {};
  },
}));
import { threads } from "./sessions";
import { STRINGS } from "./strings";
import { composerDrafts, draftQueues } from "./drafts";
import { SessionOpenReplay } from "./session_open_replay";
import { applySessionEvent } from "./session_event_projection";
import { normalizeMessageAttachment } from "./message_attachments";
import type { ThreadState } from "./session_types";
import { conversationKey } from "./conversation_key";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  h.invoke.mockReset();
});

const message = (id: string, text: string) => ({
  update: {
    sessionUpdate: "agent_message_chunk",
    messageId: id,
    content: { type: "text", text },
  },
});

it("shows a stopped reply only beside its original user message during the owned cold replay", async () => {
  const agentId = "owned-cold-history";
  const cwd = "/history-stop";
  const native = "owned-historical-stop";
  const connectionId = "owned-history-connection";
  const key = `${agentId}:${cwd}:${native}`;
  const draftKey = `session:${key}`;
  const uncertain = [
    { type: "text" as const, text: "Confirm original outcome" },
  ];
  const waiting = [{ type: "text" as const, text: "Still waiting" }];
  const draft = { text: "Independent new draft", attachments: [] };
  draftQueues.write(key, [uncertain, waiting], 0, true);
  composerDrafts.update(draftKey, () => draft);
  h.invoke.mockImplementation(async (command, args) => {
    if (command !== "session_open") return [];
    const deliver = args.channel.onmessage;
    deliver({
      kind: "sessionOpening",
      openToken: args.openToken,
      cwd,
      sessionId: native,
      connectionId,
    });
    const user = (messageId: string) => ({
      update: {
        sessionUpdate: "user_message_chunk",
        messageId,
        content: { type: "text", text: "Same input" },
      },
    });
    const stopped = {
      kind: "historicalReplyStopped",
      nativeSessionId: native,
      connectionId,
      userMessageId: "first",
    };
    deliver(user("first"));
    deliver({ ...stopped, nativeSessionId: "another-native" });
    deliver({ ...stopped, connectionId: "another-connection" });
    deliver({
      kind: "notification",
      method: "_farfold/session/history_outcome",
      params: stopped,
    });
    deliver(stopped);
    deliver(stopped);
    deliver(user("second"));
    deliver({ ...stopped, userMessageId: "first" });
    deliver({ kind: "session_history_complete", openToken: args.openToken });
    deliver({ ...stopped, userMessageId: "second" });
    return {
      cwd,
      nativeSessionId: native,
      connectionId,
      resumed: true,
    };
  });
  try {
    const opened = await threads.open({
      agentId,
      cwd,
      nativeSessionId: native,
    });
    expect(
      opened.items.filter(({ kind }) => kind === "user" || kind === "notice"),
    ).toMatchObject([
      { kind: "user", messageId: "first" },
      { kind: "notice", message: STRINGS.thread.stopped },
      { kind: "user", messageId: "second" },
    ]);
    expect(opened.queued).toEqual([uncertain, waiting]);
    expect(opened.uncertainPrompt).toBe(opened.queued[0]);
    expect(opened.queuePaused).toBe("uncertain");
    expect(opened.historicalOutcomeUnknown).toBe(true);
    expect(composerDrafts.read(draftKey)).toEqual(draft);
    expect(
      h.invoke.mock.calls.filter(([command]) => command === "session_prompt"),
    ).toEqual([]);
  } finally {
    composerDrafts.clear(draftKey);
    draftQueues.write(key, [], null);
  }
});

const replayInput = {
  agentId: "owned",
  cwd: "/replay",
  nativeSessionId: "reading",
};
const replayResult = {
  cwd: replayInput.cwd,
  nativeSessionId: replayInput.nativeSessionId,
  connectionId: "reading-connection",
  resumed: true,
  configOptions: [],
  warnings: [],
};

function startReplay(
  existing?: ThreadState,
  restoreQueue?: (state: ThreadState) => void,
) {
  const replay = new SessionOpenReplay(
    replayInput,
    () => existing,
    restoreQueue,
    "reading-token",
  );
  replay.push({
    kind: "sessionOpening",
    openToken: replay.token,
    cwd: replayResult.cwd,
    sessionId: replayResult.nativeSessionId,
    connectionId: replayResult.connectionId,
  });
  return replay;
}

function finishReplay(replay: SessionOpenReplay) {
  expect(
    replay.receiveMarker({
      kind: "session_history_complete",
      openToken: replay.token,
    }),
  ).toBe(true);
}

const originalQuestion = {
  update: {
    sessionUpdate: "user_message_chunk",
    content: { type: "text", text: "Original question" },
  },
};
const olderEnding = { kind: "turnEnd", stopReason: "cancelled" };

it.each([false, true])(
  "only allows the original ending to settle the old queue when readable history is complete (%s)",
  (complete) => {
    const first = [{ type: "text" as const, text: "Original unknown input" }];
    const later = [{ type: "text" as const, text: "Later input" }];
    const queue = [first, later];
    const replay = startReplay(undefined, (state) => {
      state.queued = queue;
      state.uncertainPrompt = first;
      state.queuePaused = "uncertain";
    });
    if (complete) replay.push(originalQuestion);
    replay.push(message("reply", "Readable reply"));
    replay.push(olderEnding);
    finishReplay(replay);
    const state = replay.accept(replayResult, null);

    expect(Boolean(state.historyReplyOnly)).toBe(!complete);
    expect(state.queued).toBe(queue);
    expect(queue).toEqual(complete ? [later] : [first, later]);
    expect(state.uncertainPrompt).toBe(complete ? null : first);
    if (!complete) expect(state.queuePaused).toBe("uncertain");
  },
);

it("rejects a same-owner partial replacement before clearing old readable history or queue", () => {
  const earlier = startReplay();
  earlier.push(originalQuestion);
  earlier.push(message("earlier-reply", "Earlier answer"));
  finishReplay(earlier);
  const original = earlier.accept(replayResult, null);
  const items = original.items;
  const first = [{ type: "text" as const, text: "Keep original input" }];
  const later = [{ type: "text" as const, text: "Keep later input" }];
  const queue = [first, later];
  original.queued = queue;
  original.uncertainPrompt = first;
  original.queuePaused = "uncertain";

  const retry = startReplay(original);
  retry.push(message("partial-reply", "Reply only"));
  retry.push(olderEnding);
  finishReplay(retry);
  expect(() => retry.accept(replayResult, null, original)).toThrow(
    expect.objectContaining({ reason: "incomplete", failedKey: original.key }),
  );
  expect(original.items).toBe(items);
  expect(original.queued).toBe(queue);
  expect(queue).toEqual([first, later]);
  expect(original.uncertainPrompt).toBe(first);
});

function ownedText(
  role: "user" | "agent",
  text: string,
  messageId?: string,
  sessionId = replayResult.nativeSessionId,
) {
  return {
    sessionId,
    update: {
      sessionUpdate: `${role}_message_chunk`,
      ...(messageId === undefined ? {} : { messageId }),
      content: { type: "text", text },
    },
  };
}

const mixedQuestion = "The document is attached.";
const mixedMessageId = "attached-question";
const mixedLink = {
  type: "resource_link",
  name: "notes.md",
  uri: "file:///replay/notes.md",
};
const mixedAttachment = normalizeMessageAttachment(mixedLink)!;
const mixedEchoLink = {
  sessionId: replayResult.nativeSessionId,
  update: {
    sessionUpdate: "user_message_chunk",
    messageId: mixedMessageId,
    content: mixedLink,
  },
};
const secondMixedLink = {
  ...mixedLink,
  name: "appendix.md",
  uri: "file:///replay/appendix.md",
};
const secondMixedAttachment = normalizeMessageAttachment(secondMixedLink)!;
const secondMixedEcho = {
  ...mixedEchoLink,
  update: { ...mixedEchoLink.update, content: secondMixedLink },
};

function echoMixedQuestion(
  parts: unknown[],
  attachments = [mixedAttachment],
  replayParts: unknown[] = [],
) {
  const earlier = startReplay();
  earlier.push(ownedText("user", "Original question", "question"));
  finishReplay(earlier);
  const original = earlier.accept(replayResult, null);
  original.items.push({
    kind: "user",
    id: "optimistic-mixed",
    text: mixedQuestion,
    attachments,
    time: 0,
    streaming: false,
  });
  original.running = true;
  original.roundItemBase = original.items.length;
  for (const part of parts) applySessionEvent(original, part, true);
  original.running = false;
  expect(original.items).toHaveLength(2);
  expect(original.items[1]).toMatchObject({
    id: "optimistic-mixed",
    messageId: mixedMessageId,
    text: mixedQuestion,
    attachments,
  });
  const retry = startReplay(original);
  retry.push(ownedText("user", "Original question", "question"));
  for (const part of replayParts) retry.push(part);
  finishReplay(retry);
  return { original, retry };
}

it.each([
  [ownedText("user", mixedQuestion, mixedMessageId), mixedEchoLink],
  [
    mixedEchoLink,
    ownedText("user", "The document ", mixedMessageId),
    ownedText("user", "is attached.", mixedMessageId),
  ],
] as const)(
  "preserves a mixed user row after its complete owned echo",
  (...parts) => {
    const { original, retry } = echoMixedQuestion(parts);
    expect(() => retry.accept(replayResult, null, original)).toThrow(
      expect.objectContaining({
        reason: "incomplete",
        failedKey: original.key,
      }),
    );
  },
);

it.each([
  [ownedText("user", mixedQuestion, mixedMessageId)],
  [mixedEchoLink, ownedText("user", "The document", mixedMessageId)],
  [
    ownedText("user", mixedQuestion, mixedMessageId),
    { ...mixedEchoLink, sessionId: "another-owner" },
  ],
] as const)(
  "does not require an unverified part of a mixed optimistic row",
  (...parts) => {
    const { original, retry } = echoMixedQuestion(parts);
    expect(retry.accept(replayResult, null, original).items).toMatchObject([
      { kind: "user", text: "Original question" },
    ]);
  },
);

it("accepts a complete replay with the attachment order reported by the Agent", () => {
  const nativeParts = [
    ownedText("user", mixedQuestion, mixedMessageId),
    secondMixedEcho,
    mixedEchoLink,
  ];
  const { original, retry } = echoMixedQuestion(
    nativeParts,
    [mixedAttachment, secondMixedAttachment],
    nativeParts,
  );
  expect(retry.accept(replayResult, null, original).items.at(-1)).toMatchObject(
    {
      kind: "user",
      messageId: mixedMessageId,
      text: mixedQuestion,
      attachments: [secondMixedAttachment, mixedAttachment],
    },
  );
});

it.each([
  {
    attachments: [mixedAttachment, secondMixedAttachment],
    parts: [mixedEchoLink, secondMixedEcho],
  },
  {
    attachments: [mixedAttachment, mixedAttachment],
    parts: [mixedEchoLink, mixedEchoLink],
  },
])(
  "preserves both attachments when their echoes follow the optimistic order",
  ({ attachments, parts }) => {
    const { original, retry } = echoMixedQuestion(
      [ownedText("user", mixedQuestion, mixedMessageId), ...parts],
      attachments,
    );
    expect(() => retry.accept(replayResult, null, original)).toThrow(
      expect.objectContaining({
        reason: "incomplete",
        failedKey: original.key,
      }),
    );
  },
);

it("requires one echo for each identical attachment", () => {
  const { original, retry } = echoMixedQuestion(
    [ownedText("user", mixedQuestion, mixedMessageId), mixedEchoLink],
    [mixedAttachment, mixedAttachment],
  );
  expect(retry.accept(replayResult, null, original).items).toHaveLength(1);
});

it.each([undefined, "last-reply"])(
  "preserves the previously observed reply when its text arrives after the retry marker (%s)",
  (messageId) => {
    const question = ownedText("user", "Original question", "question");
    const earlier = startReplay();
    earlier.push(question);
    finishReplay(earlier);
    earlier.push(ownedText("agent", "Previously read reply", messageId));
    const original = earlier.accept(replayResult, null);
    const items = original.items;

    const retry = startReplay(original);
    retry.push(question);
    retry.push(ownedText("agent", "Previously read", messageId));
    finishReplay(retry);
    retry.push(ownedText("agent", " reply", messageId));

    expect(() => retry.accept(replayResult, null, original)).toThrow(
      expect.objectContaining({
        reason: "incomplete",
        failedKey: original.key,
      }),
    );
    expect(original.items).toBe(items);
    expect(original.items).toContainEqual(
      expect.objectContaining({ kind: "agent", text: "Previously read reply" }),
    );
  },
);

it("preserves a previously observed question omitted from a readable retry", () => {
  const question = ownedText("user", "Original question", "question");
  const reply = ownedText("agent", "Previous reply", "reply");
  const earlier = startReplay();
  earlier.push(question);
  earlier.push(reply);
  earlier.push(ownedText("user", "Later observed question", "later"));
  finishReplay(earlier);
  const original = earlier.accept(replayResult, null);

  const retry = startReplay(original);
  retry.push(question);
  retry.push(reply);
  finishReplay(retry);
  expect(() => retry.accept(replayResult, null, original)).toThrow(
    expect.objectContaining({ reason: "incomplete", failedKey: original.key }),
  );
});

it.each([
  ownedText("agent", "Previous reply", "reply", "other-owner"),
  ownedText("agent", "Previous reply", "another-reply"),
])(
  "requires the same session and message for previously observed reply text",
  (otherReply) => {
    const question = ownedText("user", "Original question", "question");
    const earlier = startReplay();
    earlier.push(question);
    earlier.push(ownedText("agent", "Previous reply", "reply"));
    finishReplay(earlier);
    const original = earlier.accept(replayResult, null);

    const retry = startReplay(original);
    retry.push(question);
    retry.push(otherReply);
    finishReplay(retry);
    expect(() => retry.accept(replayResult, null, original)).toThrow(
      expect.objectContaining({
        reason: "incomplete",
        failedKey: original.key,
      }),
    );
  },
);

it("accepts previously observed reply text split into different replay rows", () => {
  const question = ownedText("user", "Original question", "question");
  const earlier = startReplay();
  earlier.push(question);
  earlier.push(ownedText("agent", "Previously read reply", "reply"));
  finishReplay(earlier);
  const original = earlier.accept(replayResult, null);

  const retry = startReplay(original);
  retry.push(question);
  retry.push(ownedText("agent", "Previously read ", "reply"));
  retry.push({ update: { sessionUpdate: "future_history_metadata" } });
  retry.push(ownedText("agent", "reply, extended", "reply"));
  finishReplay(retry);
  const recovered = retry.accept(replayResult, null, original);
  expect(
    recovered.items
      .flatMap((item) => (item.kind === "agent" ? [item.text] : []))
      .join(""),
  ).toBe("Previously read reply, extended");
});

it("does not treat unowned or optimistic text as previously observed replay evidence", () => {
  const question = ownedText("user", "Original question", "question");
  const reply = ownedText("agent", "Previous reply", "reply");
  const earlier = startReplay();
  earlier.push(question);
  earlier.push(reply);
  earlier.push(
    ownedText("agent", "Other session text", "other", "other-owner"),
  );
  finishReplay(earlier);
  const original = earlier.accept(replayResult, null);
  original.items.push({
    kind: "user",
    id: "optimistic",
    text: "Local optimistic text",
    time: 0,
    streaming: false,
    attachments: [],
  });

  const retry = startReplay(original);
  retry.push(question);
  retry.push(reply);
  finishReplay(retry);
  expect(retry.accept(replayResult, null, original).items).toMatchObject([
    { kind: "user", text: "Original question" },
    { kind: "agent", text: "Previous reply" },
  ]);
});

it("restores only the acknowledged owner's saved queue for formerly colliding identities", () => {
  const agentId = "registry:dirac";
  const first = { ...replayResult, cwd: "/work:a", nativeSessionId: "b" };
  const second = { ...replayResult, cwd: "/work", nativeSessionId: "a:b" };
  const work = new Map(
    [first, second].map(({ cwd, nativeSessionId }) => [
      conversationKey(agentId, cwd, nativeSessionId),
      [[{ type: "text" as const, text: nativeSessionId }]],
    ]),
  );
  const legacy = [[{ type: "text" as const, text: "Unclaimed legacy input" }]];
  work.set(`${agentId}:/work:a:b`, legacy);
  const restoreQueue = (state: ThreadState) => {
    state.queued = work.get(state.key) ?? [];
    state.uncertainPrompt = state.queued[0] ?? null;
    state.queuePaused = "uncertain";
  };

  for (const result of [first, second]) {
    const input = {
      agentId,
      cwd: result.cwd,
      nativeSessionId: result.nativeSessionId,
    };
    const replay = new SessionOpenReplay(input, undefined, restoreQueue);
    replay.push({
      kind: "sessionOpening",
      openToken: replay.token,
      cwd: result.cwd,
      sessionId: result.nativeSessionId,
      connectionId: result.connectionId,
    });
    replay.push(message("reply", "Readable reply"));
    finishReplay(replay);
    const state = replay.accept(result, null);
    const key = conversationKey(agentId, result.cwd, result.nativeSessionId);
    expect(state.key).toBe(key);
    expect(state.queued).toBe(work.get(key));
    expect(state.uncertainPrompt).toBe(work.get(key)?.[0]);
    expect(state.queued).not.toBe(legacy);
  }
});

it.each([false, true])(
  "shares the exact opening promise and retains replay/live/unknown order (response first=%s)",
  async (responseFirst) => {
    const native = `extracted-replay-${responseFirst}`;
    let deliver!: (event: unknown) => void;
    let finish!: () => void;
    let marker!: unknown;
    h.invoke.mockImplementation((command, args) => {
      if (command !== "session_open") return Promise.resolve([]);
      deliver = args.channel.onmessage;
      deliver({
        kind: "sessionOpening",
        openToken: args.openToken,
        cwd: "/replay",
        sessionId: args.nativeSessionId,
        connectionId: "owned-replay-connection",
      });
      marker = {
        kind: "session_history_complete",
        openToken: args.openToken,
      };
      return new Promise((resolve) => {
        finish = () =>
          resolve({
            cwd: "/replay",
            nativeSessionId: native,
            connectionId: "owned-replay-connection",
            resumed: true,
          });
      });
    });
    const input = {
      agentId: "extracted-replay",
      cwd: "/replay",
      nativeSessionId: native,
    };
    threads.markOpenFailed(
      `${input.agentId}:${input.cwd}:${native}`,
      input.agentId,
      input.cwd,
      native,
      "retry",
    );
    const first = threads.open(input);
    const second = threads.open(input);
    expect(second).toBe(first);
    expect(h.invoke).toHaveBeenCalledTimes(1);
    const unknown = {
      sessionUpdate: "future_replay_control",
      value: { ordered: [null, "原值🙂", 7] },
    };
    if (responseFirst) {
      finish();
      await Promise.resolve();
    }
    deliver(message("old", "Historical body"));
    deliver({ update: unknown });
    deliver(marker);
    deliver(message("live", "Live following body"));
    deliver(marker);
    if (!responseFirst) finish();
    const state = await first;
    expect(await second).toBe(state);
    expect(
      state.items.flatMap((item) => (item.kind === "agent" ? [item.text] : [])),
    ).toEqual(["Historical body", "Live following body"]);
    const retained = state.items.find((item) => item.kind === "raw");
    expect(retained?.kind === "raw" && retained.update).toBe(unknown);
  },
);

it("keeps the 30 second marker deadline and rejects late replay after timeout", async () => {
  vi.useFakeTimers();
  let deliver!: (event: unknown) => void;
  let marker!: unknown;
  h.invoke.mockImplementation(async (command, args) => {
    if (command !== "session_open") return [];
    deliver = args.channel.onmessage;
    deliver({
      kind: "sessionOpening",
      openToken: args.openToken,
      cwd: "/replay",
      sessionId: args.nativeSessionId,
      connectionId: "owned-replay-connection",
    });
    marker = {
      kind: "session_history_complete",
      openToken: args.openToken,
    };
    deliver(message("unconfirmed", "Unconfirmed replay"));
    return {
      cwd: "/replay",
      nativeSessionId: "marker-timeout",
      connectionId: "owned-replay-connection",
      resumed: true,
    };
  });
  threads.markOpenFailed(
    "extracted-replay:/replay:marker-timeout",
    "extracted-replay",
    "/replay",
    "marker-timeout",
    "retry",
  );
  const first = threads.open({
    agentId: "extracted-replay",
    cwd: "/replay",
    nativeSessionId: "marker-timeout",
  });
  let settled = false;
  const rejected = first.then(
    () => {
      settled = true;
      return undefined;
    },
    (error: unknown) => {
      settled = true;
      return error;
    },
  );
  await vi.advanceTimersByTimeAsync(29_999);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await rejected).toMatchObject({
    message: STRINGS.repair.historyUnavailable,
  });
  const state = threads.thread("extracted-replay:/replay:marker-timeout");
  expect(state?.historyUnavailable?.reason).toBe("incomplete");
  expect(state?.items).toEqual([]);
  deliver(marker);
  deliver(message("late", "Cannot repair a failed replay"));
  expect(state?.items).toEqual([]);
  deliver({ kind: "connectionLost", closeReason: "unexpected" });
  expect(state?.connectionCloseReason).toBe("unexpected");
});

// Controlled transport only; ThreadsStore/open/replay/projection/render are real.
function wireReplay(native: string) {
  let deliver!: (event: unknown) => void;
  let finish!: () => void;
  let marker!: { kind: string; openToken: string };
  h.invoke.mockImplementation((command, args) => {
    if (command !== "session_open") return Promise.resolve([]);
    deliver = args.channel.onmessage;
    deliver({
      kind: "sessionOpening",
      openToken: args.openToken,
      cwd: "/replay",
      sessionId: args.nativeSessionId,
      connectionId: "owned-replay-connection",
    });
    marker = { kind: "session_history_complete", openToken: args.openToken };
    return new Promise((resolve) => {
      finish = () =>
        resolve({
          cwd: "/replay",
          nativeSessionId: native,
          connectionId: "owned-replay-connection",
          resumed: true,
        });
    });
  });
  const input = {
    agentId: "wire-raw-fidelity",
    cwd: "/replay",
    nativeSessionId: native,
  };
  threads.markOpenFailed(
    `${input.agentId}:${input.cwd}:${native}`,
    input.agentId,
    input.cwd,
    native,
    "fixture",
  );
  const promise = threads.open(input);
  return {
    promise,
    deliver: (e: unknown) => deliver(e),
    finish: () => finish(),
    marker: () => marker,
  };
}

it.each([false, true])(
  "preserves same-kind raw replay and bound live values (response first=%s)",
  async (responseFirst) => {
    const w = wireReplay(`same-kind-fidelity-${responseFirst}`);
    const unknown = {
      sessionUpdate: "future_wire_update",
      value: [null, "RAW_REPLAY_OWNED_VISIBLE", { exact: true }],
    };
    if (responseFirst) {
      w.finish();
      await Promise.resolve();
    }
    w.deliver({
      sessionId: `same-kind-fidelity-${responseFirst}`,
      kind: "session_history_complete",
      openToken: "foreign-owner",
      update: unknown,
    });
    w.deliver({
      sessionId: `same-kind-fidelity-${responseFirst}`,
      kind: "session_history_complete",
      update: message("missing-token", "Missing-token body survives").update,
    });
    w.deliver({
      sessionId: `same-kind-fidelity-${responseFirst}`,
      ...w.marker(),
      update: message("same-token-data", "Same-token data is not a marker")
        .update,
    });
    w.deliver(w.marker());
    if (!responseFirst) w.finish();
    const s = await w.promise;
    const raw = s.items.find((item) => item.kind === "raw");
    expect(raw?.kind === "raw" && raw.update).toBe(unknown);
    expect(
      s.items
        .filter((item) => item.kind === "agent")
        .map((item) => item.text)
        .join("|"),
    ).toContain("Missing-token body survives");
    expect(
      s.items
        .filter((item) => item.kind === "agent")
        .map((item) => item.text)
        .join("|"),
    ).toContain("Same-token data is not a marker");
    expect(
      renderSearchableRaw(raw?.kind === "raw" ? raw.update : undefined),
    ).toContain("RAW_REPLAY_OWNED_VISIBLE");
    const live = { sessionUpdate: "future_live_wire", exact: [7, null, false] };
    w.deliver({ sessionId: s.nativeSessionId, ...w.marker(), update: live });
    expect(
      s.items.some((item) => item.kind === "raw" && item.update === live),
    ).toBe(true);
    await threads.close(s.key);
  },
);

it.each([
  "turnEnd",
  "connectionLost",
  "permissionState",
  "configOptions",
  "toolActivity",
  "elicitation",
])(
  "prioritizes own update over internal %s without state mutation",
  async (kind) => {
    const w = wireReplay(`control-collision-${kind}`);
    w.deliver(message("history", "Readable owned history"));
    w.deliver(w.marker());
    w.finish();
    const s = await w.promise;
    const before = structuredClone({
      connectionLost: s.connectionLost,
      running: s.running,
      permissionState: s.permissionState,
      permissionConfigId: s.permissionConfigId,
      queuePaused: s.queuePaused,
      configOptions: s.configOptions,
      activeToolCallIds: s.activeToolCallIds,
      pendingElicitations: s.pendingElicitations,
    });
    const raw = {
      sessionUpdate: "future_topkind_collision",
      kind,
      nested: [null, "RAW_CONTROL_OWNED_VISIBLE"],
    };
    w.deliver({
      sessionId: s.nativeSessionId,
      update: raw,
      kind,
      permissionConfigId: "not-local-authority",
      permissionState: "unknown",
      options: [],
      toolCallIds: ["not-local-work"],
      closeReason: "unexpected",
      requestId: "not-local-question",
    });
    expect(
      s.items.some((item) => item.kind === "raw" && item.update === raw),
    ).toBe(true);
    expect({
      connectionLost: s.connectionLost,
      running: s.running,
      permissionState: s.permissionState,
      permissionConfigId: s.permissionConfigId,
      queuePaused: s.queuePaused,
      configOptions: s.configOptions,
      activeToolCallIds: s.activeToolCallIds,
      pendingElicitations: s.pendingElicitations,
    }).toEqual(before);
    await threads.close(s.key);
  },
);

it.each([null, {}, ["future", null]])(
  "keeps own partial/null update as raw despite top kind",
  async (payload) => {
    const w = wireReplay(`partial-update-${JSON.stringify(payload)}`);
    w.deliver(message("history", "Readable history"));
    w.deliver(w.marker());
    w.finish();
    const s = await w.promise;
    w.deliver({ kind: "turnEnd", update: payload });
    expect(
      s.items.some((item) => item.kind === "raw" && item.update === payload),
    ).toBe(true);
    await threads.close(s.key);
  },
);

it("old owner markers and callbacks cannot finish or mutate a reopened current channel", async () => {
  vi.useFakeTimers();
  const old = wireReplay("reopen-same-key");
  old.deliver(message("old", "Old owner"));
  old.deliver(old.marker());
  old.finish();
  const a = await old.promise;
  await threads.close(a.key);
  const current = wireReplay("reopen-same-key");
  current.deliver(message("current", "Current owner"));
  current.finish();
  let settled = false;
  void current.promise.then(() => {
    settled = true;
  });
  current.deliver(old.marker());
  current.deliver({ kind: "session_history_complete" });
  current.deliver({
    ...current.marker(),
    update: { sessionUpdate: "future_same_token_raw", value: null },
  });
  // Even the new marker sent through the retired channel belongs to that old callback.
  old.deliver(current.marker());
  old.deliver(message("late-old", "Retired content"));
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toBe(false);
  current.deliver(current.marker());
  const b = await current.promise;
  expect(
    b.items.some(
      (item) => item.kind === "agent" && item.text === "Current owner",
    ),
  ).toBe(true);
  expect(
    b.items.some(
      (item) => item.kind === "agent" && item.text === "Retired content",
    ),
  ).toBe(false);
  expect(
    b.items.some(
      (item) =>
        item.kind === "raw" &&
        (item.update as { sessionUpdate?: string } | null)?.sessionUpdate ===
          "future_same_token_raw",
    ),
  ).toBe(true);
  await threads.close(b.key);
});

it.each([false, true])(
  "same-kind raw loss during replay cannot end marker wait (response first=%s)",
  async (responseFirst) => {
    vi.useFakeTimers();
    const w = wireReplay(`replay-loss-collision-${responseFirst}`);
    const raw = {
      sessionUpdate: "future_replay_loss",
      value: [null, "RAW_REPLAY_LOSS_VISIBLE"],
    };
    let settled = false;
    // Observe rejection before timer progression: setup errors cannot become unhandled RED.
    const terminal = w.promise.then(
      (state) => {
        settled = true;
        return { state };
      },
      (error: unknown) => {
        settled = true;
        return { error };
      },
    );
    if (responseFirst) w.finish();
    w.deliver({
      kind: "connectionLost",
      update: raw,
      closeReason: "unexpected",
    });
    if (!responseFirst) w.finish();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(false);
    w.deliver(message("owned-after-loss", "Owned history remains readable"));
    w.deliver(w.marker());
    const result = await terminal;
    expect("state" in result).toBe(true);
    if (!("state" in result)) throw result.error;
    const s = result.state;
    expect(s.connectionLost).toBe(false);
    expect(
      s.items.some((item) => item.kind === "raw" && item.update === raw),
    ).toBe(true);
    expect(
      s.items.some(
        (item) =>
          item.kind === "agent" &&
          item.text === "Owned history remains readable",
      ),
    ).toBe(true);
    await threads.close(s.key);
  },
);

it("timed-out replay rejects late raw loss but accepts genuine local loss", async () => {
  vi.useFakeTimers();
  const w = wireReplay("failed-raw-loss-collision");
  const terminal = w.promise.then(
    () => undefined,
    (error: unknown) => error,
  );
  w.finish();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(await terminal).toMatchObject({
    message: STRINGS.repair.historyUnavailable,
  });
  const s = threads.thread(
    "wire-raw-fidelity:/replay:failed-raw-loss-collision",
  )!;
  expect(s.items).toEqual([]);
  const before = structuredClone({
    lost: s.connectionLost,
    reason: s.connectionCloseReason,
    history: s.historyUnavailable,
  });
  w.deliver({
    kind: "connectionLost",
    update: { sessionUpdate: "future_late_loss", body: "RETIRED_RAW" },
  });
  expect(s.items).toEqual([]);
  expect({
    lost: s.connectionLost,
    reason: s.connectionCloseReason,
    history: s.historyUnavailable,
  }).toEqual(before);
  w.deliver({ kind: "connectionLost", closeReason: "unexpected" });
  expect(s.connectionCloseReason).toBe("unexpected");
  await threads.close(s.key);
});

it("same owner token with opaque extra fields is raw and cannot acknowledge history", async () => {
  vi.useFakeTimers();
  const w = wireReplay("extra-marker-fields");
  let settled = false;
  void w.promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  w.deliver(message("owned", "Owned replay body"));
  const raw = { ...w.marker(), future: [null, "OPAQUE_MARKER_EXTRA"] };
  w.deliver(raw);
  w.finish();
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toBe(false);
  w.deliver(w.marker());
  const s = await w.promise;
  expect(
    s.items.some((item) => item.kind === "raw" && item.update === raw),
  ).toBe(true);
  expect(renderSearchableRaw(raw)).toContain("OPAQUE_MARKER_EXTRA");
  await threads.close(s.key);
});

it("rejects a non-coercible JSON tool field before replacing prior readable history", async () => {
  const native = "noncoercible-history-owner";
  const key = `wire-raw-fidelity:/replay:${native}`;
  const w = wireReplay(native);
  const prior = threads.thread(key)!;
  const priorItem = {
    kind: "agent" as const,
    id: "owned-prior",
    text: "OWNED_PRIOR_BODY",
    streaming: false,
    time: 0,
  };
  prior.items.push(priorItem);
  const rejected = expect(w.promise).rejects.toThrow();
  // These are ordinary JSON fields, not a hostile getter/function fixture.
  const malformed = JSON.parse('{"toString":null,"valueOf":null}');
  w.deliver({
    update: {
      sessionUpdate: "tool_call",
      toolCallId: "malformed-tool-title",
      title: malformed,
    },
  });
  w.deliver(message("readable-after-malformed", "OWNED_NEW_BODY"));
  w.deliver(w.marker());
  w.finish();
  try {
    await rejected;
    expect(threads.thread(key)).toBe(prior);
    expect(prior.items).toEqual([priorItem]);
    expect(prior.items[0]).toBe(priorItem);
    expect(prior.openError).toBeTruthy();
  } finally {
    await threads.close(key);
  }
});

it.each([false, true])(
  "keeps projected historical and following records ordered across result arrival (response first=%s)",
  async (responseFirst) => {
    const w = wireReplay(`borrowed-prefix-${responseFirst}`);
    const unknown = {
      sessionUpdate: "owned_borrow_future",
      exact: [null, "OWNED_PREFIX_RAW", false],
    };
    if (responseFirst) {
      w.finish();
      await Promise.resolve();
    }
    w.deliver(message("old", "OWNED_PREFIX_BODY"));
    w.deliver({ update: unknown });
    w.deliver(w.marker());
    w.deliver(message("live", "OWNED_FOLLOWING_BODY"));
    w.deliver(w.marker());
    if (!responseFirst) w.finish();
    const state = await w.promise;
    try {
      expect(
        state.items.filter((i) => i.kind === "agent").map((i) => i.text),
      ).toEqual(["OWNED_PREFIX_BODY", "OWNED_FOLLOWING_BODY"]);
      expect(
        state.items.some((i) => i.kind === "raw" && i.update === unknown),
      ).toBe(true);
      expect(state.items.find((i) => i.kind === "agent")).toMatchObject({
        time: 0,
        streaming: false,
      });
    } finally {
      await threads.close(state.key);
    }
  },
);

// Architecture characterization: JSON validity is not ACP schema validity.
// A pure readable-message observer may not move these OLD exceptions past set.
it.each(["tool", "config"] as const)(
  "keeps prior state when %s JSON conversion fails after readable prefix text",
  async (kind) => {
    const native = `architecture-preflight-${kind}`;
    const w = wireReplay(native);
    const key = `wire-raw-fidelity:/replay:${native}`;
    const prior = threads.thread(key)!;
    prior.items = [
      {
        kind: "agent",
        id: `old-${kind}`,
        text: "KEEP PRIOR",
        streaming: false,
        time: 1,
      },
    ];
    const items = prior.items;
    const item = items[0];
    const value = JSON.parse('{"toString":null,"valueOf":null}');
    const update =
      kind === "tool"
        ? {
            sessionUpdate: "tool_call",
            toolCallId: "malformed-tool-title",
            title: value,
          }
        : {
            sessionUpdate: "config_option_update",
            configOptions: [
              {
                id: value,
                name: "owned",
                type: "boolean",
                currentValue: false,
              },
            ],
          };
    const request = expect(w.promise).rejects.toBeInstanceOf(TypeError);
    w.deliver(message("before", "READABLE BEFORE INVALID FIELD"));
    w.deliver({ update });
    w.deliver(message("after", "READABLE AFTER INVALID FIELD"));
    w.deliver(w.marker());
    w.finish();
    await request;
    expect(threads.thread(key)).toBe(prior);
    expect(prior.items).toBe(items);
    expect(prior.items[0]).toBe(item);
    expect(item).toMatchObject({ text: "KEEP PRIOR", time: 1 });
    await threads.close(key);
  },
);

it("does not reinstall a hidden historical view after its original retry owner was explicitly closed", async () => {
  const w = wireReplay("closed-during-read");
  const key = "wire-raw-fidelity:/replay:closed-during-read";
  const terminal = w.promise.then(
    (state) => ({ state }),
    (error) => ({ error }),
  );
  w.deliver(message("prior", "Privately read history"));
  w.deliver(w.marker());
  await threads.close(key);
  expect(threads.thread(key)).toBeUndefined();
  w.finish();
  const result = await terminal;
  expect("error" in result).toBe(true);
  expect(threads.thread(key)).toBeUndefined();
});
