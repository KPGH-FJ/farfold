import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { taskReferencePath, taskStatusPath } from "./agent-task-reference.mjs";
import { compareFile, documentImpact } from "./task-impact.mjs";
import { indexTaskScenarios } from "./task-scenarios.mjs";

const path = "docs/specs/topic.md";
const first = "## AC-TEST-01\n原要求编号：`P01`。\n";
const second = "## AC-TEST-02\n原要求编号：`P03`。\n";
const known = new Set(["P01", "P03", "P04"]);
function parse(text) {
  const documents = new Map();
  indexTaskScenarios([path], known, () => text, documents);
  return documents.get(path);
}

describe("local impact advice", () => {
  it("keeps removed IDs, deduplicates before and after and notices code changes", () => {
    const example = "\n```md\n## AC-FAKE-03\n原要求编号：`P99`。\n```\n";
    const original = first + example + second;
    const a = parse(original);
    expect(
      compareFile(path, a, parse(original.replace("P01", "P04"))),
    ).toMatchObject({
      scenarios: ["AC-TEST-01"],
      tasks: ["P01", "P04"],
    });
    expect(
      compareFile(path, a, parse(original.replace("P99", "P98"))).tasks,
    ).toEqual(["P01"]);
    expect(compareFile(path, a, parse(second)).tasks).toEqual(["P01"]);
  });

  it.each([
    "# 共用要求\n" + first + second,
    first + "## 共用范围\n" + second,
    second + first + "变化",
    first + second + "<!-- 注释 -->",
    undefined,
  ])("widens shared, reordered, unattributable and removed files", (next) => {
    expect(
      compareFile(path, parse(first + second), next && parse(next)),
    ).toMatchObject({
      scope: "整份文件",
      tasks: ["P01", "P03"],
    });
  });

  it("does not give an empty all-clear for unreadable or ambiguous inputs", () => {
    for (const bad of [
      "",
      first + first,
      first + "```\n",
      first + "<!--",
      first + second.replace("AC-TEST-02", "unrecognised"),
      first.replace("P01", "P999"),
    ])
      expect(() => parse(bad)).toThrow();
    for (const bad of ["HEAD", "1234", "--all", "123456789:path"])
      expect(() => documentImpact(bad, bad)).toThrow("本地提交");
  });

  it("uses both committed trees for moves and evidence links, ignoring dirty files", () => {
    const repo = mkdtempSync(join(tmpdir(), "farfold-doc-impact-"));
    const cli = fileURLToPath(
      new URL("./check-project-docs.mjs", import.meta.url),
    );
    const call = (bin, ...args) =>
      execFileSync(bin, args, {
        cwd: repo,
        encoding: "utf8",
        stdio: "pipe",
      }).trim();
    const git = (...args) => call("git", ...args);
    const write = (file, data) => {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), data);
    };
    const commit = () => {
      git("add", ".");
      git(
        "-c",
        "commit.gpgSign=false",
        "commit",
        "-qm",
        "Synthetic documentation fixture",
      );
      return git("rev-parse", "HEAD");
    };
    try {
      git("init", "-q", "--template=");
      git("config", "user.name", "Fixture");
      git("config", "user.email", "test@example.invalid");
      const doc = (p) =>
        readFileSync(new URL("../" + p, import.meta.url), "utf8");
      const status = doc(taskStatusPath);
      const marker = (id) =>
        status.replace(
          `### ${id}\n\n`,
          `### ${id}\n\n[原件](evidence/proof.md#case)\n`,
        );
      write(taskReferencePath, doc(taskReferencePath));
      write(taskStatusPath, marker("P01"));
      write(path, first + second);
      write("docs/evidence/proof.md", "before");
      const base = commit();
      git("mv", path, "docs/specs/moved.md");
      write(taskStatusPath, marker("P45"));
      write("docs/evidence/proof.md", "after");
      const head = commit();
      write(taskStatusPath, "incomplete");
      write("docs/specs/moved.md", "incomplete");
      const impact = JSON.parse(
        call(process.execPath, cli, "--impact", base.slice(0, 12), head),
      );
      expect(impact.specs.map((file) => file.path)).toEqual([
        "docs/specs/moved.md",
        path,
      ]);
      expect(impact.tasks).toEqual(["P01", "P03"]);
      expect(impact.taskCount).toBe(2);
      expect(impact.directEvidenceLinks).toEqual([
        { path: "docs/evidence/proof.md", before: ["P01"], after: ["P45"] },
      ]);
      expect(git("status", "--short")).toContain(taskStatusPath);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
