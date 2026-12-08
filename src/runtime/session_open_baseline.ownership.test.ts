import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));

import { OpeningBaseline } from "./session_open_baseline";
import { SessionOpenReplay } from "./session_open_replay";
import { applySessionEvent } from "./session_event_projection";
import { applyConfigCheck } from "./config_check";
import {
  configurationPauseRevision,
  ownsConfigurationPause,
} from "./configuration_pause";
import { ConfigurationRecheck } from "./session_config_recheck";
import { freshThreadState } from "./session_projection";
import type { OpenResult } from "./session_open_types";

const input = {
  agentId: "baseline-owner",
  cwd: "/owned",
  nativeSessionId: "history",
};
const header = {
  cwd: "/owned",
  sessionId: "history",
  connectionId: "new-connection",
};
const result: OpenResult = {
  cwd: header.cwd,
  nativeSessionId: header.sessionId,
  connectionId: header.connectionId,
  resumed: true,
  service: null,
  configOptions: [],
  warnings: [],
  configCheck: { status: "ready", current: { choices: [] }, issues: [] },
};
const body = {
  update: {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "retained" },
  },
};
function existing() {
  const state = freshThreadState(
    `${input.agentId}:${input.cwd}:${input.nativeSessionId}`,
    input.agentId,
    input.cwd,
    input.nativeSessionId,
  );
  state.identity = "established";
  applyConfigCheck(state, { status: "blocked", current: {}, issues: [] });
  return state;
}

it("baseline reconciliation adds no pause writer and explicit ready recheck releases only its transferred pause", () => {
  const old = existing();
  const recheck = new ConfigurationRecheck(
    old,
    () => old,
    () => 0,
  );
  const opening = new OpeningBaseline(input, old);
  opening.identify(header);
  opening.observe(body);
  applySessionEvent(opening.state, body, false);
  const state = opening.accept(result, null);
  expect(configurationPauseRevision(state)).toBe(0);
  expect(state.queuePaused).toBe("unavailable");
  recheck.finish(state, result);
  expect(state.queuePaused).toBeNull();
});

it.each([false, true])(
  "real unavailable pause is never erased by baseline reconciliation (early=%s)",
  (early) => {
    const old = existing();
    const recheck = new ConfigurationRecheck(
      old,
      () => old,
      () => 0,
    );
    const opening = new OpeningBaseline(input, old);
    const notice = {
      kind: "elicitationUnavailable",
      params: { retained: true },
    };
    if (!early) opening.identify(header);
    opening.observe(notice);
    applySessionEvent(opening.state, notice, false);
    if (early) opening.identify(header);
    const state = opening.accept(result, null);
    expect(configurationPauseRevision(state)).toBeGreaterThan(0);
    expect(ownsConfigurationPause(state)).toBe(false);
    recheck.finish(state, result);
    expect(state.queuePaused).toBe("unavailable");
  },
);

function replay() {
  const value = new SessionOpenReplay(
    input,
    undefined,
    undefined,
    "00000000-0000-4000-8000-000000000001",
  );
  value.push({ kind: "sessionOpening", openToken: value.token, ...header });
  return value;
}

it("only accepted private permission controls contribute their actual finite change count", () => {
  const value = replay();
  value.push(body);
  value.push({ kind: "permissionState", permissionState: "unknown" });
  value.push({ kind: "permissionState", permissionState: "required" });
  value.push({ kind: "permissionState", permissionState: "ready" });
  value.push({
    kind: "permissionState",
    permissionState: "unknown",
    update: { sessionUpdate: "future" },
  });
  expect(value.acceptedPermissionChanges).toBe(0);
  value.receiveMarker({
    kind: "session_history_complete",
    openToken: value.token,
  });
  const state = value.accept(result, null);
  expect(value.acceptedPermissionChanges).toBe(2);
  expect(state.permissionState).toBe("required");
  expect(() => value.accept(result, null)).toThrow();
  expect(value.acceptedPermissionChanges).toBe(2);
});

it("failed empty history never publishes private permission changes", () => {
  const value = replay();
  value.push({ kind: "permissionState", permissionState: "unknown" });
  value.receiveMarker({
    kind: "session_history_complete",
    openToken: value.token,
  });
  expect(() => value.accept(result, null)).toThrow();
  expect(value.acceptedPermissionChanges).toBe(0);
  value.clear();
  expect(value.acceptedPermissionChanges).toBe(0);
});

it("foreign result identity cannot publish an otherwise readable permission prefix", () => {
  const value = replay();
  value.push(body);
  value.push({ kind: "permissionState", permissionState: "unknown" });
  value.receiveMarker({
    kind: "session_history_complete",
    openToken: value.token,
  });
  expect(() =>
    value.accept({ ...result, connectionId: "foreign" }, null),
  ).toThrow();
  expect(value.acceptedPermissionChanges).toBe(0);
});

const historyMarker = {
  kind: "session_history_complete",
};
const userText = {
  update: {
    sessionUpdate: "user_message_chunk",
    content: { type: "text", text: "earlier user message" },
  },
};
it("records the owned reply-only prefix separately from messages after the marker", () => {
  const value = replay();
  value.push(body);
  const marker = { ...historyMarker, openToken: value.token };
  expect(value.receiveMarker(marker)).toBe(true);
  value.push(userText);
  expect(value.receiveMarker(marker)).toBe(true);

  const state = value.accept(result, null);
  expect(state.historyReplyOnly).toBe(true);
  expect(state.items).toEqual([
    expect.objectContaining({ kind: "agent", text: "retained" }),
    expect.objectContaining({ kind: "user", text: "earlier user message" }),
  ]);
  expect(state.historyUnavailable).toBeNull();
  expect(state.queuePaused).toBeNull();
});

it("continues the same live assistant message across opening acceptance", () => {
  const value = replay();
  value.push(body);
  value.receiveMarker({ ...historyMarker, openToken: value.token });
  const firstChunk = {
    update: {
      sessionUpdate: "agent_message_chunk",
      messageId: "live-message",
      content: { type: "text", text: "first " },
    },
  };
  value.push(firstChunk);

  const state = value.accept(result, null);
  expect(state.historyReplyOnly).toBe(true);
  applySessionEvent(
    state,
    {
      update: {
        ...firstChunk.update,
        content: { type: "text", text: "second" },
      },
    },
    true,
  );
  expect(state.items).toEqual([
    expect.objectContaining({ kind: "agent", text: "retained" }),
    expect.objectContaining({
      kind: "agent",
      messageId: "live-message",
      text: "first second",
    }),
  ]);
});

it("continues a replayed assistant message when the live update keeps its ID", () => {
  const value = replay();
  const original = { ...body.update, messageId: "replayed-message" };
  value.push({ update: original });
  value.receiveMarker({ ...historyMarker, openToken: value.token });
  const state = value.accept(result, null);
  expect(state.historyReplyOnly).toBe(true);

  applySessionEvent(
    state,
    {
      update: {
        ...original,
        content: { type: "text", text: " then continued" },
      },
    },
    true,
  );
  expect(state.items).toEqual([
    expect.objectContaining({
      kind: "agent",
      messageId: original.messageId,
      text: "retained then continued",
    }),
  ]);
});

it.each([
  userText.update.content,
  { type: "resource_link", uri: "file:///owned/input.txt", name: "input.txt" },
])(
  "counts readable user text or an attachment in the prefix ($type)",
  (content) => {
    const value = replay();
    value.push({ update: { sessionUpdate: "user_message_chunk", content } });
    value.push(body);
    value.receiveMarker({ ...historyMarker, openToken: value.token });

    const state = value.accept(result, null);
    expect(state.items.some((item) => item.kind === "user")).toBe(true);
    expect(state.historyReplyOnly).toBeUndefined();
  },
);

it("keeps the notice out of a confirmed empty history that gets a later reply", () => {
  const value = replay();
  value.receiveMarker({ ...historyMarker, openToken: value.token });
  value.push(body);

  const state = value.accept({ ...result, historyEmptyConfirmed: true }, null);
  expect(state.historyReplyOnly).toBeUndefined();
});

it("a foreign or malformed marker cannot confirm reply-only history", () => {
  const value = replay();
  value.push(body);
  expect(value.receiveMarker({ ...historyMarker, openToken: "foreign" })).toBe(
    false,
  );
  expect(
    value.receiveMarker({
      ...historyMarker,
      openToken: value.token,
      extra: true,
    }),
  ).toBe(false);
  expect(() => value.accept(result, null)).toThrow();
});

it("a new open does not publish the history notice", () => {
  const value = replay();
  value.push(body);
  value.receiveMarker({ ...historyMarker, openToken: value.token });

  const state = value.accept({ ...result, resumed: false }, null);
  expect(state.historyReplyOnly).toBeUndefined();
});
