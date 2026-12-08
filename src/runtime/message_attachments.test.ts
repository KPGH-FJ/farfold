import { describe, expect, it } from "vitest";
import { applyUpdate, freshThreadState } from "./session_projection";
import {
  attachmentMedia,
  hasReadableMessages,
  normalizeMessageAttachment,
} from "./message_attachments";
import { localMessageAttachments } from "./prompt_blocks";
import { documentBlock } from "./docx_draft.test-support";
import { PNG_IMAGE_TEST_DATA } from "./image_fixtures.test-support";

describe("declared message attachments", () => {
  it("matches an official DOCX echo without losing the outgoing source choice or trusting incoming metadata", () => {
    const state = freshThreadState("docx-echo", "chosen", "/owned", "id");
    const local = documentBlock();
    const attachments = localMessageAttachments([local]);
    const metadata = attachments[0].localDocumentText;
    state.items.push({
      kind: "user",
      id: "local-docx",
      text: "",
      attachments,
      streaming: false,
      time: 1,
    });
    const forged = {
      ...local,
      localDocumentText: {
        ...local.localDocumentText,
        source: { root: "/not-approved" },
      },
    };
    applyUpdate(state, {
      sessionUpdate: "user_message_chunk",
      content: forged,
    });
    expect(state.items).toHaveLength(1);
    expect(state.items[0]).toMatchObject({
      kind: "user",
      attachments: [{ localDocumentText: local.localDocumentText }],
    });
    expect(attachments[0].localDocumentText).toBe(metadata);
    applyUpdate(state, {
      sessionUpdate: "user_message_chunk",
      content: {
        ...local,
        resource: { ...local.resource, text: "different official body" },
      },
    });
    expect(state.items).toHaveLength(2);
    expect(state.items[1]).toMatchObject({
      attachments: [{ text: "different official body" }],
    });
    if (state.items[1].kind !== "user") throw new Error("missing user echo");
    expect(state.items[1].attachments[0]).not.toHaveProperty(
      "localDocumentText",
    );
  });
  it.each([
    { type: "image", data: "aW1hZ2U=", mimeType: "image/png" },
    { type: "audio", data: "YXVkaW8=", mimeType: "audio/wav" },
    { type: "resource_link", name: "notes.md", uri: "file:///notes.md" },
    {
      type: "resource",
      resource: {
        uri: "file:///notes.md",
        text: "Actual notes",
        mimeType: "text/plain",
      },
    },
    {
      type: "resource",
      resource: {
        uri: "file:///report.pdf",
        blob: "cGRm",
        mimeType: "application/pdf",
      },
    },
  ])(
    "retains an attachment-only user or Agent replay as actual message content: $type",
    (content) => {
      for (const role of ["user", "agent"] as const) {
        const state = freshThreadState("k", "a", "/work", "id");
        applyUpdate(state, { sessionUpdate: `${role}_message_chunk`, content });
        expect(hasReadableMessages(state.items)).toBe(true);
        expect(hasReadableMessages(state.items, role)).toBe(true);
        expect(
          hasReadableMessages(state.items, role === "user" ? "agent" : "user"),
        ).toBe(false);
        expect(state.items[0]).toMatchObject({
          kind: role,
          text: "",
          attachments: [normalizeMessageAttachment(content)],
        });
        applyUpdate(state, {
          sessionUpdate: `${role}_message_chunk`,
          content: { type: "text", text: "caption" },
        });
        expect(state.items).toHaveLength(1);
        expect(state.items[0]).toMatchObject({ text: "caption" });
      }
    },
  );
  it.each([
    { type: "image", data: "" },
    { type: "audio", mimeType: "audio/wav" },
    { type: "resource_link", name: "unverified" },
    { type: "resource", resource: { uri: "file:///missing-payload" } },
    { type: "future", text: "arbitrary envelope is not message text" },
  ])(
    "preserves unsupported or incomplete content as raw without approving history: $type",
    (content) => {
      const state = freshThreadState("k", "a", "/work", "id");
      applyUpdate(state, { sessionUpdate: "agent_message_chunk", content });
      expect(state.items[0]).toMatchObject({ kind: "raw", update: content });
      expect(hasReadableMessages(state.items)).toBe(false);
    },
  );
  it("only embeds safe media data, with no automatic network or active document load", () => {
    expect(
      attachmentMedia({
        name: "image",
        data: PNG_IMAGE_TEST_DATA,
        mimeType: "image/png",
      }),
    ).toEqual({
      kind: "image",
      src: `data:image/png;base64,${PNG_IMAGE_TEST_DATA}`,
    });
    expect(
      attachmentMedia({
        name: "remote",
        uri: "https://example.com/image.png",
        mimeType: "image/png",
      }),
    ).toBeNull();
    expect(
      attachmentMedia({
        name: "script",
        data: "c2NyaXB0",
        mimeType: "image/svg+xml",
      }),
    ).toBeNull();
    expect(
      attachmentMedia({
        name: "invalid",
        data: "<script>",
        mimeType: "image/png",
      }),
    ).toBeNull();
  });
  it("deduplicates exact optimistic attachment echoes without conflating another image", () => {
    const state = freshThreadState("k", "a", "/work", "id");
    const content = { type: "image", data: "b25l", mimeType: "image/png" };
    state.items.push({
      kind: "user",
      id: "local",
      text: "",
      attachments: [normalizeMessageAttachment(content)!],
      streaming: false,
      time: 1,
    });
    applyUpdate(state, { sessionUpdate: "user_message_chunk", content });
    expect(state.items).toHaveLength(1);
    applyUpdate(state, {
      sessionUpdate: "user_message_chunk",
      content: { ...content, data: "dHdv" },
    });
    expect(state.items).toHaveLength(2);
  });
});

it("keeps an explicitly inline command reference between the original user text chunks", () => {
  const before = "请运行 bash .";
  const after = ".sh，仅一次。";
  const inline = {
    type: "resource_link",
    uri: "command://hold-timeout",
    name: "/hold-timeout",
    _meta: {
      displayAsPhrase: true,
      displayText: "/hold-timeout",
      mentionType: "command",
      type: "command",
      commandName: "hold-timeout",
    },
  };
  for (const trusted of [true, false]) {
    const s = freshThreadState("test", "any", "/work", "original");
    for (const content of [
      { type: "text", text: before },
      trusted ? inline : { ...inline, uri: "file:///hold-timeout" },
      { type: "text", text: after },
    ])
      applyUpdate(s, {
        sessionUpdate: "user_message_chunk",
        messageId: "user-1",
        content,
      });
    expect(s.items).toMatchObject([
      {
        kind: "user",
        text: before + (trusted ? "/hold-timeout" : "") + after,
        attachments: trusted
          ? []
          : [{ kind: "resource_link", uri: "file:///hold-timeout" }],
      },
    ]);
  }
});
