import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { verifyLinks } from "./check-project-docs.mjs";
import { readTaskScenarios, taskSpecPaths } from "./task-scenarios.mjs";

describe("document scenario navigation", () => {
  const [continuity, requests] = taskSpecPaths;
  const originalTasks = new Map([
    ["ARCH-30", {}],
    ["P03", {}],
  ]);
  let root;

  function write(path, content) {
    const destination = join(root, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, content);
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "farfold-doc-scenarios-"));
    write(continuity, "## AC-CONTINUITY-01\n\n原要求编号：`ARCH-30`。\n");
    write(requests, "## AC-REQUEST-02\n\n原要求编号：`P03`、`ARCH-30`。\n");
  });

  afterEach(() => rmSync(root, { force: true, recursive: true }));

  it("uses the scenario's original IDs for the task-to-scene lookup", () => {
    expect(readTaskScenarios(root, originalTasks)).toEqual(
      new Map([
        [
          "ARCH-30",
          [`${continuity}#ac-continuity-01`, `${requests}#ac-request-02`],
        ],
        ["P03", [`${requests}#ac-request-02`]],
      ]),
    );
    expect(
      verifyLinks("[场景](request-control.md#ac-request-02)", continuity, root),
    ).toEqual({ links: 1, anchors: 1 });
  });

  it("rejects a scene link after its anchor disappears", () => {
    write(requests, "## AC-REQUEST-04\n\n原要求编号：`P03`。\n");
    expect(() =>
      verifyLinks("[场景](request-control.md#ac-request-02)", continuity, root),
    ).toThrow("missing heading");
  });

  it.each([
    ["原要求编号：`P999`。", "unknown original task"],
    ["原要求编号：`P03`、`P03`。", "duplicate original task"],
    ["原要求说明取消。", "expected one original-ID list"],
  ])("rejects an invalid mapping %s", (declaration, error) => {
    write(requests, `## AC-REQUEST-02\n\n${declaration}\n`);
    expect(() => readTaskScenarios(root, originalTasks)).toThrow(error);
  });
});
