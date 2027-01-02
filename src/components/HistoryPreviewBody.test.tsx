import { afterEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    onmessage = (_event: unknown) => {};
  },
}));
import { previewHistory, readHistoryPreview } from "../runtime/history_import";
import { renderHistoryPreviewBody } from "./HistoryPreviewBody";
import { STRINGS } from "../runtime/strings";

const row = { nativeSessionId: "owned", cwd: "/owned" };
const owner = { sessionId: row.nativeSessionId, connectionId: "private" };
const hint = { kind: "toolResultUnconfirmed", ...owner, toolCallId: "step" };
const tool = {
  sessionId: owner.sessionId,
  update: {
    sessionUpdate: "tool_call",
    toolCallId: hint.toolCallId,
    kind: "execute",
    title: "Example",
    status: "completed",
  },
};
type Wire = { openToken: string; channel: { onmessage(event: unknown): void } };

async function replay(
  purpose: "importPreview" | "searchReadOnly",
  events: unknown[],
  late: unknown[] = [],
) {
  invoke.mockImplementation(async (_command, wire: Wire) => {
    const opening = {
      kind: "sessionOpening",
      openToken: wire.openToken,
      ...owner,
      cwd: row.cwd,
    };
    const body = {
      sessionId: owner.sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "Existing reply" },
      },
    };
    const marker = {
      kind: "history_preview_complete",
      openToken: wire.openToken,
      previewToken: "receipt",
    };
    for (const event of [opening, body, ...events, marker, ...late])
      wire.channel.onmessage(event);
    return {
      ...row,
      purpose,
      connectionId: owner.connectionId,
      previewToken: "receipt",
      configOptions: [],
    };
  });
  const load =
    purpose === "importPreview" ? previewHistory : readHistoryPreview;
  const preview = await load("example", row);
  expect(preview.replayComplete).toBe(true);
  expect(preview.state.running).toBe(false);
  expect(preview.state.queued).toEqual([]);
  expect(preview.state.pendingPermissions).toEqual([]);
  const html = renderToStaticMarkup(renderHistoryPreviewBody(preview));
  expect(invoke.mock.calls.map(([name]) => name)).toEqual([
    purpose === "importPreview"
      ? "session_import_preview"
      : "session_read_preview",
  ]);
  return {
    html,
    call: preview.state.items.find((i) => i.kind === "tool")?.call,
  };
}
afterEach(() => invoke.mockReset());

it.each(["importPreview", "searchReadOnly"] as const)(
  "renders an unconfirmed replay as unknown in %s without changing the official result or acting on it",
  async (purpose) => {
    const { html, call } = await replay(purpose, [tool, hint]);
    expect(html).toContain(STRINGS.thread.toolResultUnknown);
    expect(html).not.toContain('class="g ok"');
    expect(html).not.toContain("已拒绝");
    expect(call).toMatchObject({
      status: "completed",
      resultUnconfirmed: true,
    });
  },
);

it("accepts a sparse final replay update for the same command", async () => {
  const { html } = await replay("searchReadOnly", [
    { ...tool, update: { ...tool.update, status: "in_progress" } },
    {
      sessionId: owner.sessionId,
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: hint.toolCallId,
        status: "completed",
      },
    },
    hint,
  ]);
  expect(html).toContain(STRINGS.thread.toolResultUnknown);
  expect(html).not.toContain('class="g ok"');
});

it.each([
  ["other session", { ...hint, sessionId: "other" }],
  ["other connection", { ...hint, connectionId: "other" }],
  ["other tool", { ...hint, toolCallId: "other" }],
  ["extra key", { ...hint, background: true }],
  ["raw envelope", { ...hint, update: { sessionUpdate: "unrecognized" } }],
] as const)(
  "does not use a %s signal as authority over the command",
  async (_, other) => {
    const { html, call } = await replay(
      "searchReadOnly",
      [tool, other],
      [hint],
    );
    expect(call?.resultUnconfirmed).toBeUndefined();
    expect(html).not.toContain(STRINGS.thread.toolResultUnknown);
    expect(html).toContain('class="g ok"');
  },
);
