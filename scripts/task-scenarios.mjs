import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const taskSpecPaths = [
  "docs/specs/conversation-continuity.md",
  "docs/specs/request-control.md",
];

export function* markdownContentLines(text) {
  let fence;
  for (const line of text.split(/\r?\n/)) {
    const delimiter = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (
        delimiter &&
        delimiter[1][0] === fence[0] &&
        delimiter[1].length >= fence.length &&
        !delimiter[2].trim()
      )
        fence = undefined;
    } else if (delimiter) {
      fence = delimiter[1];
    } else {
      yield line;
    }
  }
}

export function readTaskScenarios(root, tasks) {
  const byTask = new Map();
  const seen = new Set();
  for (const path of taskSpecPaths) {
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
      assert.ok(!seen.has(id), `duplicate acceptance scenario: ${id}`);
      seen.add(id);
      const declarations = [
        ...section.matchAll(/^原要求编号：([^。\r\n]+)。/gm),
      ];
      assert.equal(
        declarations.length,
        1,
        `expected one original-ID list: ${id}`,
      );
      const originalIds = declarations[0][1].split("、");
      const target = `${path}#${id.toLowerCase()}`;
      for (const item of originalIds) {
        const original = /^`([A-Z0-9-]+)`$/.exec(item)?.[1];
        assert.ok(
          original && tasks.has(original),
          `unknown original task in ${id}: ${item}`,
        );
        const targets = byTask.get(original) ?? [];
        assert.ok(
          !targets.includes(target),
          `duplicate original task in ${id}: ${original}`,
        );
        byTask.set(original, [...targets, target]);
      }
    }
  }
  return byTask;
}
