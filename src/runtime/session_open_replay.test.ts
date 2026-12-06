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
import { SessionOpenReplay } from "./session_open_replay";
import type { ThreadState } from "./session_types";
import { applySessionEvent } from "./session_event_projection";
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

const question = (text: string, messageId?: string) => ({
  update: {
    sessionUpdate: "user_message_chunk",
    ...(messageId ? { messageId } : {}),
    content: { type: "text", text },
  },
});
const originalQuestion = question("Original question");
const olderEnding = { kind: "turnEnd", stopReason: "cancelled" };

it.each([false, true])(
  "does not let a previous ending settle parked work when earlier user history is present (%s)",
  (hasEarlierQuestion) => {
    const first = [{ type: "text" as const, text: "Original unknown input" }];
    const later = [{ type: "text" as const, text: "Later input" }];
    const queue = [first, later];
    const replay = startReplay(undefined, (state) => {
      state.queued = queue;
      state.uncertainPrompt = first;
      state.queuePaused = "uncertain";
    });
    if (hasEarlierQuestion) replay.push(originalQuestion);
    replay.push(message("reply", "Readable reply"));
    replay.push(olderEnding);
    finishReplay(replay);
    const state = replay.accept(replayResult, null);

    expect(Boolean(state.historyReplyOnly)).toBe(!hasEarlierQuestion);
    expect(state.queued).toBe(queue);
    expect(queue).toEqual([first, later]);
    expect(state.uncertainPrompt).toBe(first);
    expect(state.queuePaused).toBe("uncertain");
  },
);

it.each([
  [false, true, false],
  [true, true, false],
  [false, false, false],
  [false, false, true],
])(
  "keeps already-read questions (partial %s, ID %s, following %s)",
  (partialLastQuestion, hasMessageId, originallyFollowing) => {
    const id = hasMessageId ? "known-latest" : undefined;
    const latestQuestion = question("Last previously read question", id);
    const earlier = startReplay();
    earlier.push(originalQuestion);
    earlier.push(message("earlier-reply", "Earlier answer"));
    if (!originallyFollowing) earlier.push(latestQuestion);
    finishReplay(earlier);
    if (originallyFollowing) earlier.push(latestQuestion);
    const original = earlier.accept(replayResult, null);
    const items = original.items;
    const first = [{ type: "text" as const, text: "Keep original input" }];
    const later = [{ type: "text" as const, text: "Keep later input" }];
    const queue = [first, later];
    original.queued = queue;
    original.uncertainPrompt = first;
    original.queuePaused = "uncertain";

    const retry = startReplay(original);
    retry.push(originalQuestion);
    retry.push(message("earlier-reply", "Earlier answer"));
    retry.push(message("partial-reply", "Reply without the latest question"));
    retry.push(olderEnding);
    if (partialLastQuestion) retry.push(question("Last previously read", id));
    finishReplay(retry);
    retry.push(
      partialLastQuestion ? question(" question", id) : latestQuestion,
    );
    expect(() => retry.accept(replayResult, null, original)).toThrow(
      expect.objectContaining({
        reason: "incomplete",
        failedKey: original.key,
      }),
    );
    expect(original.items).toBe(items);
    expect(original.queued).toBe(queue);
    expect(queue).toEqual([first, later]);
    expect(original.uncertainPrompt).toBe(first);
  },
);

it.each([undefined, "reply-id"])(
  "keeps replies missing from the completed replay (%s)",
  (messageId) => {
    const answer = (text: string) => ({
      sessionId: replayResult.nativeSessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        ...(messageId ? { messageId } : {}),
        content: { type: "text", text },
      },
    });
    const originalReplay = startReplay();
    originalReplay.push(originalQuestion);
    originalReplay.push(answer("An already visible reply"));
    finishReplay(originalReplay);
    const original = originalReplay.accept(replayResult, null);
    const originalItems = original.items;

    for (const prefix of ["", "An already "]) {
      const partial = startReplay(original);
      partial.push(originalQuestion);
      if (prefix) partial.push(answer(prefix));
      finishReplay(partial);
      partial.push(
        answer(prefix ? "visible reply" : "An already visible reply"),
      );
      expect(() => partial.accept(replayResult, null, original)).toThrow(
        expect.objectContaining({ reason: "incomplete" }),
      );
      expect(original.items).toBe(originalItems);
    }

    const complete = startReplay(original);
    complete.push(originalQuestion);
    complete.push(answer("An already "));
    complete.push({ update: { sessionUpdate: "future_reply_metadata" } });
    complete.push(answer("visible reply"));
    finishReplay(complete);
    const reopened = complete.accept(replayResult, null, original);
    expect(
      reopened.items
        .filter((item) => item.kind === "agent")
        .map((item) => item.text)
        .join(""),
    ).toBe("An already visible reply");
  },
);

it("accepts a completed previously read question with the same official identity before the marker", () => {
  const earlier = startReplay();
  earlier.push(question("Previously read prefix", "known-user"));
  finishReplay(earlier);
  const original = earlier.accept(replayResult, null);

  const retry = startReplay(original);
  const completed = "Previously read prefix, completed before the marker";
  retry.push(question(completed, "known-user"));
  finishReplay(retry);
  const reopened = retry.accept(replayResult, null, original);

  expect(reopened.items).toContainEqual(
    expect.objectContaining({ kind: "user", text: completed }),
  );
});

it("accepts the same official question when a raw update splits its replayed rows", () => {
  const first = startReplay();
  first.push(question("Previously ", "known-user"));
  first.push(question("read question", "known-user"));
  finishReplay(first);
  const original = first.accept(replayResult, null);

  const retry = startReplay(original);
  retry.push(question("Previously ", "known-user"));
  retry.push({ update: { sessionUpdate: "future_user_metadata", value: 5 } });
  retry.push(question("read question", "known-user"));
  finishReplay(retry);

  expect(
    retry
      .accept(replayResult, null, original)
      .items.filter((item) => item.kind === "user")
      .map(({ text }) => text),
  ).toEqual(["Previously ", "read question"]);
});

it.each([false, true])(
  "accepts the officially observed text without treating a local document preview as an official attachment (%s)",
  (hasId) => {
    const replay = startReplay();
    replay.push(originalQuestion);
    replay.push(message("earlier-answer", "Earlier answer"));
    finishReplay(replay);
    const first = replay.accept(replayResult, null);
    const id = hasId ? "reviewed-document" : undefined;

    first.running = true;
    first.items.push({
      kind: "user",
      id: "local-document-preview",
      text: "Review this document",
      attachments: [
        {
          kind: "resource_link",
          name: "reviewed.docx",
          uri: "file:///reviewed.docx",
        },
      ],
      streaming: false,
      time: 0,
    });
    first.roundItemBase = first.items.length;
    applySessionEvent(first, question("Review this document", id), true);
    applySessionEvent(
      first,
      question(" and its verified paragraphs.", id),
      true,
    );

    const retry = startReplay(first);
    retry.push(originalQuestion);
    retry.push(message("earlier-answer", "Earlier answer"));
    const official = "Review this document and its verified paragraphs.";
    retry.push(question(official, id));
    finishReplay(retry);
    expect(retry.accept(replayResult, null, first).items).toContainEqual(
      expect.objectContaining({
        kind: "user",
        text: official,
        attachments: [],
      }),
    );
  },
);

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
