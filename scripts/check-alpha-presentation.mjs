// Offline acceptance probe. Use real projection, rendering and export code.
// Exit 1 means the candidate still violates the presentation contract.
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({
  appType: "custom",
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
  logLevel: "error",
});
try {
  const load = (path) => server.ssrLoadModule(`/src/${path}`);
  const { ThreadView } = await load("components/ThreadView.tsx");
  const { TranscriptSearchContext } = await load(
    "components/transcript-search.tsx",
  );
  const { freshThreadState, applyUpdate } = await load(
    "runtime/session_projection.ts",
  );
  const { transcriptMarkdown } = await load("runtime/conversation_export.ts");
  const thought = "PrivateThoughtSentinel";
  const answer = "请思考下一步 VisibleReplySentinel";
  const thread = freshThreadState("fixture", "fixture", "/fixture", "fixture");
  function chunk(sessionUpdate, text) {
    applyUpdate(thread, { sessionUpdate, content: { type: "text", text } });
  }
  function check(label, output, marker = thought, reply = answer) {
    const leaked = output.includes(marker);
    const missing = !output.includes(reply);
    const ok = !leaked && !missing;
    console.log(
      `${ok ? "PASS" : "FAIL"} ${label}  thought=${leaked ? "exposed" : "hidden"}  reply=${missing ? "missing" : "present"}`,
    );
    if (!ok) process.exitCode = 1;
  }
  chunk("agent_thought_chunk", thought);
  chunk("agent_message_chunk", answer);
  // Dropping events in the projection would conceal a broken renderer.
  assert.deepEqual(
    thread.items
      .filter((item) => item.kind === "thought" || item.kind === "agent")
      .map((item) => [item.kind, item.text]),
    [
      ["thought", thought],
      ["agent", answer],
    ],
  );
  function render(thread, search) {
    const content = createElement(ThreadView, {
      thread,
      active: true,
      agents: [],
      onGoSettings() {},
      onOpened() {},
    });
    return renderToStaticMarkup(
      createElement(
        TranscriptSearchContext.Provider,
        { value: search },
        content,
      ),
    );
  }
  for (const search of [false, true]) {
    check(search ? "search mode" : "conversation", render(thread, search));
  }
  check("Markdown export", transcriptMarkdown(thread, "Example", "Fixture"));

  // A thought can carry a resource. Check the technical details as well
  // as the regular text renderer. Words in a normal reply are not tags.
  const resourceThread = freshThreadState(
    "resource",
    "fixture",
    "/fixture",
    "fixture",
  );
  const marker = "PrivateResourceSentinel";
  const reply = "请思考下一步";
  applyUpdate(resourceThread, {
    sessionUpdate: "agent_thought_chunk",
    content: {
      type: "resource",
      resource: {
        uri: "https://example.org/fixture",
        mimeType: "text/plain",
        text: marker,
      },
    },
  });
  applyUpdate(resourceThread, {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: reply },
  });
  assert.ok(JSON.stringify(resourceThread.items).includes(marker));
  check("resource conversation", render(resourceThread, false), marker, reply);
  check("resource search mode", render(resourceThread, true), marker, reply);
  check(
    "resource Markdown export",
    transcriptMarkdown(resourceThread, "Example", "Fixture"),
    marker,
    reply,
  );

  for (const [label, sentinel, update] of [
    [
      "content metadata",
      "PrivateExplanationSentinel",
      {
        content: {
          type: "text",
          text: "MetadataThoughtBody",
          _meta: { explanation: "PrivateExplanationSentinel" },
        },
      },
    ],
    [
      "event extension",
      "PrivateReasoningSentinel",
      {
        content: { type: "text", text: "ExtensionThoughtBody" },
        extraReasoning: "PrivateReasoningSentinel",
      },
    ],
    [
      "resource link",
      "PrivateLinkSentinel",
      {
        content: {
          type: "resource_link",
          uri: "https://example.org/link",
          name: "PrivateLinkSentinel",
        },
      },
    ],
  ]) {
    const sample = freshThreadState(label, "fixture", "/fixture", "fixture");
    const normal = `思考后的答复 ${label}`;
    applyUpdate(sample, { sessionUpdate: "agent_thought_chunk", ...update });
    applyUpdate(sample, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: normal },
    });
    assert.ok(JSON.stringify(sample.items).includes(sentinel), label);
    for (const [surface, output] of [
      ["conversation", render(sample, false)],
      ["search mode", render(sample, true)],
      ["Markdown export", transcriptMarkdown(sample, "Example", "Fixture")],
    ]) {
      check(`${label} ${surface}`, output, sentinel, normal);
      if (
        update.content.type === "text" &&
        output.includes(update.content.text)
      ) {
        console.log(`FAIL ${label} ${surface} thought body exposed`);
        process.exitCode = 1;
      }
    }
  }
} finally {
  await server.close();
}
