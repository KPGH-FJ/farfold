import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { relative, resolve, sep } from "node:path";

const taskSpecDir = "docs/specs";

export function* markdownContentLines(
  text,
  { keepComment, normalizeHeadings = true, keepCode = false } = {},
) {
  let fence;
  let inComment = false;
  for (const line of text.split(/\r?\n/)) {
    const delimiter = /^\s*([`]{3,}|~{3,})(.*)$/.exec(line);
    // Keep example edits in their section without turning them into headings
    // or original-ID declarations.
    if (keepCode && (fence || (!inComment && delimiter))) yield "    " + line;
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
  if (keepCode)
    assert.ok(!fence && !inComment, "unclosed Markdown fence or comment");
}

export function* markdownLinkTargets(lines, { includeImages = true } = {}) {
  const content = [...lines].join("\n");
  // Consume escaped characters and code spans before checking for clickable links.
  const token =
    /\\[^\r\n]|(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|!?\[[^\]\r\n]*\]\(([^)\r\n]+)\)/g;
  for (const match of content.matchAll(token)) {
    const target = match[2];
    if (target && (includeImages || !match[0].startsWith("!")))
      yield target.replace(/^<|>$/g, "");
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
  return indexTaskScenarios(paths, tasks, (path) =>
    readFileSync(resolve(root, path), "utf8"),
  );
}

export function indexTaskScenarios(paths, tasks, read, documents) {
  const byTask = new Map();
  const seen = new Map();
  for (const path of paths) {
    const common = [];
    const scenarios = new Map();
    const sections = [
      ...markdownContentLines(read(path), { keepCode: Boolean(documents) }),
    ]
      .join("\n")
      .split(/^(?=#{1,6} )/m);
    for (const section of sections) {
      const id = /^#{1,6} (AC-.*)/.exec(section)?.[1];
      if (!id) {
        if (documents)
          assert.doesNotMatch(
            section,
            /^原要求编号：/m,
            `unassigned original IDs in ${path}`,
          );
        common.push(section.trimEnd());
        continue;
      }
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
      const ids = [];
      scenarios.set(id, { body: section.trimEnd(), ids, group: common.length });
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
        ids.push(original);
      }
    }
    assert.ok(scenarios.size, `no acceptance scenarios in ${path}`);
    documents?.set(path, { common: common.join("\n"), scenarios });
  }
  return { byTask, paths };
}
