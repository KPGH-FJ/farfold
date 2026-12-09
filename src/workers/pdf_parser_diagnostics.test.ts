import { expect, it, vi } from "vitest";

it("forwards only an incomplete signal for parser warnings and errors", async () => {
  const previous = { warn: console.warn, error: console.error };
  const post = vi.fn();
  vi.resetModules();
  vi.stubGlobal("location", {
    href: "https://fixture.test/parser.js?pdfPreview=1",
  });
  vi.stubGlobal("postMessage", post);
  try {
    await import("./pdf_parser_diagnostics");
    console.warn("fixture document text", { secret: "fixture diagnostic" });
    console.error(new Error("fixture parser error"));
    expect(post.mock.calls).toEqual([
      [{ farfoldPdfIncomplete: true }],
      [{ farfoldPdfIncomplete: true }],
    ]);
  } finally {
    console.warn = previous.warn;
    console.error = previous.error;
    vi.unstubAllGlobals();
  }
});

it.each([
  "",
  "?pdfPreview=other",
  "?pdfInputOwner=short",
  "?pdfPreview=1&pdfInputOwner=owner-12345678",
])("rejects an unowned or ambiguous parser URL %s", async (query) => {
  vi.resetModules();
  vi.stubGlobal("location", { href: `https://fixture.test/parser.js${query}` });
  try {
    await expect(import("./pdf_parser_diagnostics")).rejects.toThrow(
      "unsupported",
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
