import { afterEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ThreadView } from "./ThreadView";
import { transcriptDiagnostics } from "./TranscriptDiagnostics";
import { TranscriptSearchContext } from "./transcript-search";
import { SearchExpansion } from "../runtime/transcript_search";
import { applySessionEvent } from "../runtime/session_event_projection";
import { freshThreadState } from "../runtime/session_projection";
import type { ThreadState } from "../runtime/session_types";
import {
  applyFailedHistoryEvent,
  SessionOpenReplay,
} from "../runtime/session_open_replay";
import {
  loadedMarkdownFields,
  searchLoadedConversations,
} from "../runtime/loaded_search";
import { transcriptMarkdown } from "../runtime/conversation_export";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
  Channel: class {},
}));
afterEach(() => {
  vi.restoreAllMocks();
});

const sessionId = "fixture";
const cwd = "/fixture";
const link = { type: "resource_link", uri: "file:///fixture/report.md" };
const text = (text: string) => ({ type: "text", text });
const thought = (content: unknown, fields = {}) => ({
  sessionId,
  _meta: { origin: "private-envelope" },
  update: {
    sessionUpdate: "agent_thought_chunk",
    messageId: "same-id",
    content,
    ...fields,
  },
});
const thoughts = [
  thought(text("private-body")),
  thought({
    type: "resource",
    resource: {
      uri: link.uri,
      mimeType: "text/plain",
      text: "private-resource",
    },
  }),
  thought(
    { ...text("private-more"), _meta: { explanation: "private-explanation" } },
    { extraReasoning: "private-extension" },
  ),
  thought({ ...link, name: "private-name" }),
];
const reply = "请思考下一步";
const answer = (content: unknown) => ({
  sessionId,
  update: {
    sessionUpdate: "agent_message_chunk",
    messageId: "same-id",
    content,
    extraReasoning: "ordinary-diagnostic",
  },
});
const messages = [
  answer(text("请思")),
  answer(text("考下一步")),
  answer({ ...link, name: "report.md" }),
];

function view(thread: ThreadState, search = false) {
  return renderToStaticMarkup(
    <TranscriptSearchContext.Provider value={search}>
      <ThreadView
        thread={thread}
        active
        agents={[]}
        onGoSettings={() => {}}
        onOpened={() => {}}
      />
    </TranscriptSearchContext.Provider>,
  );
}

it("keeps thought-only work stoppable and exposes no disclosure or message", () => {
  const state = freshThreadState("live", "fixture", cwd, sessionId);
  state.running = true;
  for (const event of thoughts) applySessionEvent(state, event, true);
  expect(state.running).toBe(true);
  expect(state.items.every((item) => item.kind === "thought")).toBe(true);
  expect(
    transcriptDiagnostics(state.items, state.reportedDetails, false),
  ).toBeNull();
  const html = view(state, true);
  const stop = html.match(/<button[^>]+aria-label="停止"[^>]*>/)?.[0];
  expect(stop).toBeDefined();
  expect(stop).not.toContain("disabled");
  expect(html).not.toMatch(
    /private-|data-thought-item|data-loaded-message|思考过程/,
  );
});

it("separates thoughts from live and replayed messages, diagnostics and search hits", async () => {
  const live = freshThreadState("live", "fixture", cwd, sessionId);
  const replay = new SessionOpenReplay(
    { agentId: "fixture", cwd, nativeSessionId: sessionId },
    undefined,
    undefined,
    "fixture-token",
  );
  const connectionId = "fixture-connection";
  replay.push({
    kind: "sessionOpening",
    openToken: replay.token,
    cwd,
    sessionId,
    connectionId,
  });
  for (const event of [...thoughts, ...messages]) {
    applySessionEvent(live, event, true);
    replay.push(event);
  }
  expect(
    replay.receiveMarker({
      kind: "session_history_complete",
      openToken: replay.token,
    }),
  ).toBe(true);
  const history = replay.accept(
    {
      cwd,
      connectionId,
      nativeSessionId: sessionId,
      resumed: true,
      configOptions: [],
      warnings: [],
    },
    null,
  );
  for (const state of [live, history]) {
    expect(state.items).toMatchObject([
      { kind: "thought", text: "private-body" },
      { kind: "thought", content: thoughts[1].update.content },
      {
        kind: "thought",
        text: "private-more",
        reportedDetails: {
          "/_meta": { origin: "private-envelope" },
          "/update/content/_meta": { explanation: "private-explanation" },
          "/update/extraReasoning": "private-extension",
        },
      },
      { kind: "thought", content: thoughts[3].update.content },
      {
        kind: "agent",
        text: reply,
        attachments: [{ name: "report.md" }],
        streaming: state === live,
      },
    ]);
    expect(
      state.items.every(
        (item) => "messageId" in item && item.messageId === "same-id",
      ),
    ).toBe(true);
    expect(state.reportedDetails).toBeUndefined();
    const open = vi.spyOn(SearchExpansion.prototype, "open", "get");
    for (const [expanded, search] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      open.mockReturnValue(expanded);
      const html = view(state, search);
      expect(html).toContain(reply);
      expect(html).toContain("report.md");
      expect(html).not.toMatch(/private-|data-thought-item|思考过程/);
      if (expanded || search) expect(html).toContain("ordinary-diagnostic");
    }
    open.mockRestore();
    const markdown = transcriptMarkdown(state, "Example", "Fixture");
    expect(markdown).toContain(reply);
    expect(markdown).toContain("report\\.md");
    expect(markdown).not.toContain("private-");
  }
  const states = new Map([live, history].map((state) => [state.key, state]));
  const search = (query: string) =>
    searchLoadedConversations([...states.keys()], states, query, {
      yieldControl: async () => {},
      parseMarkdown: async (text) => loadedMarkdownFields(text),
    });
  expect(await search("private-")).toMatchObject({
    loaded: 2,
    matches: 0,
    hits: [],
  });
  const visible = await search("思考");
  expect(visible.matches).toBe(2);
  expect(visible.hits.map((hit) => hit.threadKey)).toEqual([
    live.key,
    history.key,
  ]);
  expect(JSON.stringify(visible.hits)).not.toContain("private-");
});

it("keeps failed history envelopes intact without exposing the thought or hiding ordinary diagnostics", () => {
  const state = freshThreadState("failed", "fixture", cwd, sessionId);
  const apply = vi.fn();
  for (const event of [...thoughts, messages[0]]) {
    applyFailedHistoryEvent(state, event, apply, () => {});
    const last = state.items.at(-1);
    expect(last?.kind === "raw" && last.update).toBe(event);
  }
  expect(apply).not.toHaveBeenCalled();
  for (const group of [false, true]) {
    const html = renderToStaticMarkup(
      <TranscriptSearchContext.Provider value>
        {transcriptDiagnostics(state.items, state.reportedDetails, group)}
      </TranscriptSearchContext.Provider>,
    );
    expect(html).toContain("ordinary-diagnostic");
    expect(html).not.toContain("private-");
  }
});
