import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class {} }));
import { PNG_IMAGE_TEST_DATA } from "./image_fixtures.test-support";
import { MESSAGE_APNG_TEST_DATA } from "./message_apng_fixtures.test-support";
import { SessionOpenReplay } from "./session_open_replay";

const owner = {
  openToken: "open",
  connectionId: "connection",
  sessionId: "history",
  cwd: "/owned",
};

const png = { type: "image", mimeType: "image/png", data: PNG_IMAGE_TEST_DATA };
const apng = {
  type: "image",
  mimeType: "image/apng",
  data: MESSAGE_APNG_TEST_DATA,
};

function newReplay() {
  return new SessionOpenReplay(
    { agentId: "fixture", cwd: owner.cwd, nativeSessionId: owner.sessionId },
    undefined,
    undefined,
    owner.openToken,
  );
}

function begin() {
  const replay = newReplay();
  replay.push({ kind: "sessionOpening", ...owner });
  return replay;
}

function message(
  role: "user" | "agent",
  messageId: string | undefined,
  content: unknown = { type: "text", text: "Same original text" },
) {
  return {
    sessionId: owner.sessionId,
    update: {
      sessionUpdate: `${role}_message_chunk`,
      ...(messageId === undefined ? {} : { messageId }),
      content,
    },
  };
}

function supplement(images: Array<{ messageId: string; content: unknown }>) {
  return { kind: "historyMessageImages", ...owner, images };
}

function mark(replay: SessionOpenReplay) {
  replay.receiveMarker({
    kind: "session_history_complete",
    openToken: owner.openToken,
  });
}

function accept(replay: SessionOpenReplay) {
  mark(replay);
  return replay.accept(
    {
      cwd: owner.cwd,
      nativeSessionId: owner.sessionId,
      connectionId: owner.connectionId,
      resumed: true,
      configOptions: [],
      warnings: [],
    },
    null,
  );
}

it("supplements only the exact user message and preserves replayed attachments", () => {
  const replay = begin();
  replay.push(message("user", "other"));
  replay.push(message("agent", "assistant"));
  replay.push(
    supplement([
      { messageId: "target", content: png },
      { messageId: "target", content: apng },
      { messageId: "target", content: apng },
      { messageId: "assistant", content: png },
      { messageId: "missing", content: png },
    ]),
  );
  replay.push(message("user", "target"));
  replay.push(message("user", "target", { ...png, uri: "file:///replayed" }));

  const state = accept(replay);
  expect(state.items).toHaveLength(3);
  expect(state.items[0]).toMatchObject({ messageId: "other", attachments: [] });
  expect(state.items[1]).not.toHaveProperty("attachments");
  expect(state.items[2]).toMatchObject({
    messageId: "target",
    text: "Same original text",
    attachments: [
      { data: png.data, uri: "file:///replayed" },
      { data: apng.data, mimeType: "image/apng" },
    ],
  });
});

it("does not add an image when its message identity is absent or ambiguous", () => {
  const replay = begin();
  replay.push(message("user", "ambiguous"));
  replay.push(message("agent", "separate"));
  replay.push(message("user", "ambiguous"));
  replay.push(message("agent", "another"));
  replay.push(message("user", undefined));
  replay.push(
    supplement([
      { messageId: "ambiguous", content: png },
      { messageId: "not-in-replay", content: png },
    ]),
  );
  const messages = accept(replay).items.filter((item) => item.kind === "user");
  expect(messages.map((item) => item.attachments)).toEqual([[], [], []]);
});

it.each(["openToken", "connectionId", "sessionId", "cwd"] as const)(
  "ignores a supplement whose %s belongs to a different replay",
  (field) => {
    const replay = begin();
    replay.push(message("user", "target"));
    replay.push({
      ...supplement([{ messageId: "target", content: png }]),
      [field]: "foreign",
    });
    expect(accept(replay).items).toMatchObject([{ attachments: [] }]);
  },
);

it("ignores supplementary media outside the identified history prefix", () => {
  const replay = newReplay();
  const images = supplement([{ messageId: "target", content: png }]);
  replay.push(images);
  replay.push({ kind: "sessionOpening", ...owner });
  replay.push(message("user", "target"));
  mark(replay);
  replay.push(images);
  expect(accept(replay).items).toMatchObject([{ attachments: [] }]);
});

it("leaves the replay intact when supplementary media fails admission", () => {
  const replay = begin();
  replay.push(message("user", "target"));
  replay.push(
    supplement([
      { messageId: "target", content: png },
      { messageId: "target", content: { ...png, data: "@@@@" } },
    ]),
  );
  expect(accept(replay).items).toMatchObject([
    { text: "Same original text", attachments: [] },
  ]);
});
