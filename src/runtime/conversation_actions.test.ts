import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import type { Credential } from "./credentials";
import type { ThreadState } from "./sessions";
import {
  exportFileName,
  historicalSelectionNeedsReview,
  storedConversationSelection,
  transcriptMarkdown,
} from "./conversation_actions";

const credential = (id: string, revision = "r1"): Credential => ({
  id,
  label: id,
  provider: "custom",
  endpoint: "https://example.test",
  apiType: "responses",
  models: ["m"],
  revision,
  fingerprint: "same-source",
  rotated: false,
  complete: true,
  deleting: false,
  grants: [],
});

it("reads a recorded confirmed selection for reopen-with-same-settings", () => {
  const saved = {
    _farfoldConfig: 2,
    choices: [
      { id: "model", category: "model", type: "select", value: "m9" },
      {
        id: "reasoning",
        category: "thought_level",
        type: "select",
        value: "high",
      },
    ],
    _farfoldService: {
      kind: "configured",
      identity: { id: "svc", model: "m", fingerprint: "same-source" },
    },
  };
  expect(storedConversationSelection(saved, [credential("svc", "r9")])).toEqual(
    {
      service: { id: "svc", model: "m", revision: "r9" },
      config: { model: "m9", reasoning: "high" },
    },
  );
});

it("keeps a deleted service visible with an empty revision instead of silently dropping it", () => {
  const saved = {
    _farfoldConfig: 2,
    choices: [],
    _farfoldService: {
      kind: "configured",
      identity: { id: "gone", model: "api-x" },
    },
  };
  expect(storedConversationSelection(saved, [])).toEqual({
    service: { id: "gone", model: "api-x", revision: "" },
    config: {},
  });
});

it.each([
  [
    "address changed",
    { endpoint: "https://other.test", fingerprint: "new-address" },
  ],
  ["format changed", { apiType: "messages", fingerprint: "new-format" }],
  ["identity unavailable", { fingerprint: undefined }],
  ["model removed", { models: ["other-model"] }],
  ["deletion in progress", { deleting: true }],
  ["incomplete configuration", { complete: false }],
] satisfies [string, Partial<Credential>][])(
  "requires service reselection when %s",
  (_condition, change) => {
    const saved = {
      _farfoldConfig: 2,
      choices: [{ id: "reasoning", value: "high" }],
      _farfoldService: {
        kind: "configured",
        identity: { id: "svc", model: "m", fingerprint: "same-source" },
      },
    };
    expect(
      storedConversationSelection(saved, [
        { ...credential("svc", "new-revision"), ...change },
      ]),
    ).toEqual({
      service: { id: "svc", model: "m", revision: "" },
      config: { reasoning: "high" },
    });
  },
);

it("keeps an unverified old service record visible without adopting its current revision", () => {
  expect(
    storedConversationSelection(
      {
        _farfoldService: {
          kind: "configured",
          identity: { id: "svc", model: "m" },
        },
      },
      [credential("svc")],
    ),
  ).toMatchObject({
    service: { id: "svc", model: "m", revision: "" },
  });
});

it("separates a rename from key rotation even with the same model and address", () => {
  const identity = { id: "svc", model: "m", fingerprint: "same-source" };
  const saved = (revision?: string) => ({
    _farfoldService: {
      kind: "configured",
      identity,
      ...(revision && { binding: { revision } }),
    },
  });
  const renamed = { ...credential("svc"), label: "Renamed" };
  const rotated = { ...renamed, rotated: true, revision: "r2" };
  const revision = (record: unknown, c: Credential) =>
    storedConversationSelection(record, [c]).service?.revision;
  expect(revision(saved(), renamed)).toBe("r1");
  expect(revision(saved("r1"), renamed)).toBe("r1");
  expect(revision(saved(), rotated)).toBe("");
  expect(revision(saved("r1"), rotated)).toBe("");
  expect(revision(saved("r2"), rotated)).toBe("r2");
  expect(revision(saved(), { ...renamed, rotated: undefined })).toBe("");
});

it("treats an existing-settings record and unknown shapes as plain selections", () => {
  const existing = {
    _farfoldConfig: 2,
    choices: [{ id: "model", category: "model", type: "select", value: "m1" }],
    _farfoldService: { kind: "existing" },
  };
  expect(storedConversationSelection(existing, [])).toEqual({
    service: null,
    config: { model: "m1" },
  });
  for (const shape of [null, "text", [], { _farfoldConfig: 1 }, 42])
    expect(storedConversationSelection(shape, [])).toEqual({
      service: null,
      config: {},
    });
});

it("exports the readable surface as Markdown without collapsed technical detail", () => {
  const thread = {
    items: [
      {
        kind: "user",
        id: "u1",
        text: "看下这个项目",
        attachments: [
          { kind: "resource", name: "note.txt", uri: "/work/note.txt" },
        ],
        streaming: false,
        time: 1,
      },
      {
        kind: "tool",
        id: "t1",
        call: {
          toolCallId: "t1",
          title: "raw title stays inside",
          kind: "read",
          status: "completed",
          locations: [{ path: "/work/a.ts" }],
          content: [{ type: "text" as const, text: "SECRET-DETAIL" }],
          rawInput: { hidden: true },
          startedAt: 0,
        },
      },
      {
        kind: "agent",
        id: "a1",
        text: "已经看过文件了。",
        streaming: false,
        time: 2,
      },
      {
        kind: "settled",
        id: "s1",
        status: "stopped",
        diffCount: 0,
        artifactCount: 0,
        time: 3,
      },
    ],
  } as unknown as Pick<ThreadState, "items">;
  const markdown = transcriptMarkdown(thread, "对话标题", "Codex");
  expect(markdown).toContain("# 对话标题");
  expect(markdown).toContain("**你**");
  expect(markdown).toContain("看下这个项目");
  const readable = renderToStaticMarkup(
    createElement(Markdown, { children: markdown }),
  );
  expect(readable).toContain("note.txt — /work/note.txt");
  expect(readable).toContain("读取 — /work/a.ts（已完成）");
  expect(markdown).toContain("**Codex**");
  expect(markdown).toContain("已经看过文件了。");
  expect(markdown).toContain("> 回复已停止");
  // Collapsed technical details never reach the export.
  expect(markdown).not.toContain("SECRET-DETAIL");
  expect(markdown).not.toContain("raw title stays inside");
  expect(markdown).not.toContain("hidden");
});

it("names export files safely from the conversation title", () => {
  expect(exportFileName("整理 src/a.ts: 讨论?")).toBe("整理 src a.ts 讨论.md");
  expect(exportFileName("   ")).toBe("未命名会话.md");
  expect(exportFileName("x".repeat(100)).endsWith(".md")).toBe(true);
  expect(exportFileName("x".repeat(100)).length).toBe(63);
});

it.each([
  null,
  {},
  [],
  { _farfoldConfig: 2, choices: [] },
  {
    _farfoldConfig: 2,
    choices: [],
    _farfoldService: {
      kind: "configured",
      identity: { id: "gone", model: "m" },
    },
  },
])(
  "requires explicit confirmation when historical source metadata is incomplete: %j",
  (value) => {
    expect(historicalSelectionNeedsReview(value)).toBe(true);
  },
);
it.each([
  { kind: "existing" },
  {
    kind: "configured",
    identity: { id: "api", model: "m", fingerprint: "saved-source" },
  },
])(
  "recognizes a complete saved source without inventing metadata: %j",
  (source) => {
    expect(
      historicalSelectionNeedsReview({
        _farfoldConfig: 2,
        choices: [],
        _farfoldService: source,
      }),
    ).toBe(false);
  },
);
