import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { relative, resolve, sep } from "node:path";

const taskSpecDir = "docs/specs";

export function* markdownContentLines(
  text,
  { keepComment, normalizeHeadings = true } = {},
) {
  let fence;
  let inComment = false;
  for (const line of text.split(/\r?\n/)) {
    const delimiter = /^\s*([`]{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        delimiter &&
        delimiter[1][0] === fence[0] &&
        delimiter[1].length >= fence.length &&
        !delimiter[2].trim()
      )
        fence = undefined;
      continue;
    }
    if (!inComment && delimiter) {
      fence = delimiter[1];
      continue;
    }
    if (!inComment && keepComment?.(line)) {
      yield line;
      continue;
    }

    let visible = "";
    let start = 0;
    for (const match of line.matchAll(/<!--|-->/g)) {
      const [marker] = match;
      const { index } = match;
      if (!inComment && marker === "<!--") {
        visible += line.slice(start, index);
        inComment = true;
      } else if (inComment && marker === "-->") {
        start = index + marker.length;
        inComment = false;
      }
    }
    if (!inComment) visible += line.slice(start);
    const heading = normalizeHeadings
      ? /^ {0,3}(#{1,6})[ \t]+(.*)$/.exec(visible)
      : null;
    yield heading
      ? heading[1] + " " + heading[2].replace(/[ \t]+#+[ \t]*$/, "").trimEnd()
      : visible;
  }
}

export function markdownSection(lines, heading, path) {
  const matches = lines.flatMap((line, index) =>
    line.trimEnd() === heading ? [index] : [],
  );
  assert.equal(matches.length, 1, `expected one section ${heading} in ${path}`);
  const first = matches[0] + 1;
  const depth = heading.indexOf(" ");
  const after = lines.findIndex((line, index) => {
    if (index < first) return false;
    const nextHeading = /^(#{1,6})[ \t]/.exec(line);
    return nextHeading && nextHeading[1].length <= depth;
  });
  return lines.slice(first, after === -1 ? lines.length : after);
}

export function readTaskScenarios(root, tasks) {
  const paths = readdirSync(resolve(root, taskSpecDir), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) =>
      relative(root, resolve(entry.parentPath, entry.name))
        .split(sep)
        .join("/"),
    )
    .sort();
  assert.ok(paths.length, `no specification Markdown files in ${taskSpecDir}`);
  const byTask = new Map();
  const seen = new Map();
  for (const path of paths) {
    const text = readFileSync(resolve(root, path), "utf8");
    const sections = [...markdownContentLines(text)]
      .join("\n")
      .split(/^#{1,6}[ \t]+/m)
      .slice(1)
      .filter((section) => section.startsWith("AC-"));
    assert.ok(sections.length, `no acceptance scenarios in ${path}`);
    for (const section of sections) {
      const id = section.split(/\r?\n/, 1)[0].trim();
      assert.match(
        id,
        /^AC-[A-Z]+-\d+$/,
        `invalid scenario heading in ${path}`,
      );
      assert.ok(
        !seen.has(id),
        `duplicate acceptance scenario ${id}: ${seen.get(id)}, ${path}`,
      );
      seen.set(id, path);
      const declarations = [
        ...section.matchAll(/^原要求编号：([^。\r\n]+)。/gm),
      ];
      assert.equal(
        declarations.length,
        1,
        `expected one original-ID list for ${id} in ${path}`,
      );
      const originalIds = declarations[0][1].split("、");
      const target = `${path}#${id.toLowerCase()}`;
      for (const item of originalIds) {
        const original = /^`([A-Z0-9-]+)`$/.exec(item)?.[1];
        assert.ok(
          original && tasks.has(original),
          `unknown original task for ${id} in ${path}: ${item}`,
        );
        const targets = byTask.get(original) ?? [];
        assert.ok(
          !targets.includes(target),
          `duplicate original task for ${id} in ${path}: ${original}`,
        );
        byTask.set(original, [...targets, target]);
      }
    }
  }
  return { byTask, paths };
}
