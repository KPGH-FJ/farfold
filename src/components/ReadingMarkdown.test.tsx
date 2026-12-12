import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { ReadingMarkdown, markdownSourceRange } from "./ReadingMarkdown";
import { sourceLineStarts } from "./SourceLineGutter";
import { readerSpans, readerLanguage } from "./reader_syntax";
import { InlineReadingPositions } from "./reading_preferences";
import { readingChoices } from "./ReadingFileSwitch";
import type { VerifiedFile } from "../runtime/file_delivery";

it("uses the parsed Markdown headings and distinct targets for duplicate section names", () => {
  const text =
    "# Title\n\n## [Same](https://example.org)\n\n```md\n## No heading\n```\n\n## *Same*\n\n![fallback](https://example.org/image)";
  const html = renderToStaticMarkup(<ReadingMarkdown text={text} outline />);
  const targets = [...html.matchAll(/aria-controls="([^"]+)"/g)].map(
    (m) => m[1],
  );
  expect(targets).toHaveLength(2);
  expect(new Set(targets).size).toBe(2);
  for (const id of targets) expect(html).toContain('id="' + id + '"');
  expect(html).toContain("第 2 处");
  expect(html).not.toContain("href=");
  expect(html).not.toContain("<img");
  expect(
    renderToStaticMarkup(<ReadingMarkdown text="# Only" outline />),
  ).not.toContain("文档目录");
});
it.each(["", "\ufeff"])(
  "maps the real parser position back to markup, CRLF and astral characters",
  (bom) => {
    const raw = "**中** 与 🙂",
      text = bom + "# title\r\n\r\n" + raw;
    let captured = "";
    renderToStaticMarkup(
      <ReactMarkdown
        components={{
          p: ({ node }) => {
            const target = markdownSourceRange(text, node?.position)!;
            captured = text.slice(target.start, target.end);
            return null;
          },
        }}
      >
        {text}
      </ReactMarkdown>,
    );
    expect(captured).toBe(raw);
  },
);
it("limits highlighting to named languages and exact source text, and counts logical lines only", () => {
  expect(readerLanguage("JSON")).toBe("json");
  expect(readerLanguage("__proto__")).toBeUndefined();
  expect(readerLanguage("txt")).toBeUndefined();
  const body = "const 🙂\r\n";
  expect(
    readerSpans(body, [{ type: "keyword", content: "const" }, " 🙂\r\n"]),
  ).toEqual([[0, 5, "keyword"]]);
  expect(readerSpans(body, [{ type: "keyword", content: "let" }])).toEqual([]);
  expect(sourceLineStarts("🙂\r\n\rZ\n")).toEqual([0, 4, 5]);
});
it("scopes reading positions to verified revisions, preserves each mode, and caps retained positions", () => {
  const prefs = new InlineReadingPositions();
  const file = {
    resolvedPath: "/tmp/a",
    version: "v1",
    sha256: "a",
  } as VerifiedFile;
  const key = prefs.key(file);
  prefs.update(key, { source: true, sourceTop: 200, readTop: 12 });
  expect(prefs.read(key)).toEqual({
    source: true,
    sourceTop: 200,
    readTop: 12,
  });
  expect(prefs.read(prefs.key({ ...file, version: "v2" }))).toBeUndefined();
  for (let i = 0; i < 32; i++) prefs.update(String(i), { readTop: i });
  expect(prefs.read(key)).toBeUndefined();
});
it("disambiguates matching basenames and leaves the actual report paths unchanged", () => {
  const a = { key: "a", path: "/work/src/a.ts", origins: [] },
    b = { key: "b", path: "/work/test/a.ts", origins: [] };
  const files = readingChoices("src/a.ts", "/work", [a, b]);
  expect(files.map((f) => f.label)).toEqual(["src/a.ts", "test/a.ts"]);
  expect(files[0].current).toBe(true);
  expect(files[1].entry).toBe(b);
});
