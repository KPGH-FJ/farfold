import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useState: vi.fn(react.useState) };
});
const h = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {},
}));

it("recovers an opinion-only prepared conversation from its saved owner", async () => {
  const formerOwner = "example:/work:old-preparation";
  const currentOwner = "example:/work:new-preparation";
  const path = "/work/source.md";
  const sha = "a".repeat(64);
  const opinion = {
    path,
    contentId: `disk:${JSON.stringify([path, "original", sha])}`,
    text: "  exact retained opinion\n",
    selection: null,
    scope: "file",
    anchor: {
      kind: "text-range",
      byteStart: 6,
      byteEnd: 16,
      startLine: 2,
      endLine: 2,
    },
  };
  h.invoke.mockResolvedValueOnce({
    version: 1,
    composers: {},
    choice: { agentId: null, cwd: null, service: null, config: {} },
    feedback: {
      [formerOwner]: { saved: opinion },
      [currentOwner]: { saved: { ...opinion, text: "CURRENT OWNER" } },
    },
    queues: {},
  });
  const { PreservedDrafts } = await import("./PreservedDrafts");
  const { draftPersistence, fileFeedbackDrafts } =
    await import("../runtime/drafts");
  await draftPersistence.load();
  expect(Object.values(fileFeedbackDrafts.entries(formerOwner))).toEqual([
    opinion,
  ]);
  const options = {
    onRestore: vi.fn(),
    availableFeedbackOwners: new Set([currentOwner]),
  };
  expect(
    renderToStaticMarkup(<PreservedDrafts onRestore={options.onRestore} />),
  ).toBe("");
  const html = renderToStaticMarkup(<PreservedDrafts {...options} />);
  expect(html).toContain("找不到原对话的文件意见");
  expect(html).toContain(path);
  expect(html).toContain(sha);
  expect(html).toContain("第 2 行");
  expect(html).toContain("  exact retained opinion\n");
  expect(html).toContain("复制意见");
  expect(html).not.toContain("CURRENT OWNER");
  expect(html).not.toContain("加入输入框");
  expect(
    renderToStaticMarkup(
      <PreservedDrafts
        {...options}
        availableFeedbackOwners={new Set([formerOwner, currentOwner])}
      />,
    ),
  ).toBe("");
  expect(options.onRestore).not.toHaveBeenCalled();
  expect(h.invoke).toHaveBeenCalledTimes(1);
});

it("offers one collapsed history entry for many drafts and separate opinions", async () => {
  const { PreservedDrafts } = await import("./PreservedDrafts");
  const { composerDrafts, fileFeedbackDrafts } =
    await import("../runtime/drafts");
  const choice = { agentId: null, cwd: "/example", service: null, config: {} };
  const saved = vi
    .spyOn(composerDrafts, "preserved")
    .mockReturnValue(
      Array.from({ length: 54 }, (_, i) => [
        `saved-new:${i}`,
        { text: `历史草稿 ${i}`, attachments: [], savedChoice: choice },
      ]),
    );
  const opinions = vi
    .spyOn(fileFeedbackDrafts, "withoutAvailableOwner")
    .mockReturnValue([
      [
        "original",
        "opinion",
        { path: "/example/a.txt", text: "第一份", selection: null },
      ],
      [
        "former",
        "opinion",
        { path: "/example/b.txt", text: "第二份", selection: null },
      ],
    ]);
  try {
    const restore = vi.fn();
    const html = renderToStaticMarkup(
      <PreservedDrafts
        availableFeedbackOwners={new Set()}
        onRestore={restore}
      />,
    );
    expect(html.match(/<summary>/g)).toHaveLength(1);
    expect(html).toContain("保留的草稿 · 54");
    expect(html).not.toContain("历史草稿 53");
    expect(html).not.toContain("复制意见");
    expect(restore).not.toHaveBeenCalled();
  } finally {
    opinions.mockRestore();
    saved.mockRestore();
  }
});

it("finds a preserved draft by its displayed missing folder, without restoring it", async () => {
  const React = await import("react");
  const { PreservedDrafts } = await import("./PreservedDrafts");
  const { composerDrafts } = await import("../runtime/drafts");
  const { REDESIGN: R } = await import("../runtime/redesign_strings");
  const choice = { agentId: null, cwd: null, service: null, config: {} };
  const saved = vi.spyOn(composerDrafts, "preserved").mockReturnValue([
    ["saved-new:1", { text: "导览原稿", attachments: [], savedChoice: choice }],
    [
      "saved-new:2",
      {
        text: "导览修订",
        attachments: [],
        savedChoice: { ...choice, cwd: "/example" },
      },
    ],
  ]);
  const state = vi.mocked(React.useState);
  const restore = vi.fn();
  function show(query: string) {
    state
      .mockReturnValueOnce([true, vi.fn()])
      .mockReturnValueOnce([query, vi.fn()]);
    return renderToStaticMarkup(<PreservedDrafts onRestore={restore} />);
  }
  try {
    const all = show("");
    expect(all).toContain(R.noFolder);
    expect(all).toContain("导览修订");
    const missing = show(R.noFolder);
    expect(missing).toContain("导览原稿");
    expect(missing).not.toContain("导览修订");
    const known = show("导览 ＥＸＡＭＰＬＥ");
    expect(known).not.toContain("导览原稿");
    expect(known).toContain("导览修订");
    expect(show("修订 " + R.noFolder)).toContain(R.noMatchingDraft);
    expect(restore).not.toHaveBeenCalled();
  } finally {
    state.mockReset();
    saved.mockRestore();
  }
});
