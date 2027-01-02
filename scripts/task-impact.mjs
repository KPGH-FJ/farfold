// Optional local review aid. Never load or execute code from the two snapshots.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { posix } from "node:path";
import {
  parseTaskReference,
  resolveTaskProgress,
  taskReferencePath,
  taskStatusPath,
} from "./agent-task-reference.mjs";
import {
  indexTaskScenarios,
  markdownContentLines,
  markdownLinkTargets,
} from "./task-scenarios.mjs";

const unique = (values) => [...new Set(values)].sort();

function git(...args) {
  const data = execFileSync(
    "git",
    ["--no-optional-locks", "--no-replace-objects", ...args],
    {
      maxBuffer: 8 * 1024 * 1024,
      stdio: "pipe",
      env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" },
    },
  );
  return new TextDecoder("utf8", { fatal: true }).decode(data);
}

function commit(prefix) {
  assert.match(prefix, /^[a-f0-9]{9,40}$/, "请给出 9 到 40 位本地提交号");
  const id = git("rev-parse", "--disambiguate=" + prefix).trim();
  assert.ok(
    /^[a-f0-9]{40}$/.test(id) && git("cat-file", "-t", id).trim() === "commit",
    "提交缺失、存在歧义或对象类型不符",
  );
  return id;
}

function snapshot(id, evidence) {
  const files = new Map();
  const tree = git(
    "ls-tree",
    "-rz",
    "--full-tree",
    id,
    "--",
    "docs/specs",
    taskReferencePath,
    taskStatusPath,
    "PRODUCT.md",
  );
  for (const line of tree.split("\0").filter(Boolean)) {
    const entry = /^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/.exec(line);
    assert.ok(entry, "快照含非普通文件，须人工核对");
    files.set(entry[2], entry[1]);
  }
  for (const path of [taskStatusPath, "PRODUCT.md"])
    assert.ok(files.has(path), "快照缺少 " + path);
  const read = (path) => {
    assert.ok(files.has(path), "快照缺少 " + path);
    return git("cat-file", "blob", files.get(path));
  };
  const reference = parseTaskReference(read(taskReferencePath));
  const specs = [...files.keys()].filter((p) => p.startsWith("docs/specs/"));
  assert.ok(
    specs.length && specs.every((p) => p.endsWith(".md")),
    "规格缺失或格式未知，须人工核对",
  );
  const documents = new Map();
  indexTaskScenarios(specs, reference.tasks, read, documents);
  const links = new Map();
  if (evidence.size) {
    const { tasks } = resolveTaskProgress(reference, read(taskStatusPath));
    for (const task of tasks.values()) {
      if (!task.currentConclusion) continue;
      for (const link of markdownLinkTargets(
        markdownContentLines(task.progress),
      )) {
        const path = posix.join("docs", decodeURIComponent(link.split("#")[0]));
        if (evidence.has(path))
          links.set(path, unique([...(links.get(path) ?? []), task.id]));
      }
    }
  }
  return { files, documents, links };
}

export function compareFile(path, a, b) {
  const keys = (doc) => [...(doc?.scenarios.keys() ?? [])];
  const ids = unique([...keys(a), ...keys(b)]);
  const changes = ids.filter(
    (id) => a?.scenarios.get(id)?.body !== b?.scenarios.get(id)?.body,
  );
  // A simultaneous reorder and edit cannot be attributed to the edited
  // paragraph alone. Include their position relative to common sections.
  const order = (one, other) =>
    keys(one)
      .filter((id) => other?.scenarios.has(id))
      .map((id) => one.scenarios.get(id).group + "/" + id)
      .join();
  const shared =
    a?.common !== b?.common || !changes.length || order(a, b) !== order(b, a);
  const scenarios = shared ? ids : changes;
  const tasks = unique(
    scenarios.flatMap((id) =>
      [a, b].flatMap((doc) => doc?.scenarios.get(id)?.ids ?? []),
    ),
  );
  return { path, scope: shared ? "整份文件" : "变更场景", scenarios, tasks };
}

export function documentImpact(from, to) {
  const base = commit(from),
    head = commit(to);
  const evidence = new Set(
    git(
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-relative",
      "--no-renames",
      "--name-only",
      "-z",
      base,
      head,
      "--",
      ":(top)docs/evidence/",
    )
      .split("\0")
      .filter(Boolean),
  );
  const a = snapshot(base, evidence),
    b = snapshot(head, evidence);
  const changed = (path) => a.files.get(path) !== b.files.get(path);
  const specs = unique([...a.documents.keys(), ...b.documents.keys()])
    .filter(changed)
    .map((path) =>
      compareFile(path, a.documents.get(path), b.documents.get(path)),
    );
  const tasks = unique(specs.flatMap((file) => file.tasks));
  return {
    base,
    head,
    taskCount: tasks.length,
    specs,
    tasks,
    alsoReview: ["PRODUCT.md", taskReferencePath, taskStatusPath].filter(
      changed,
    ),
    changedEvidence: evidence.size,
    directEvidenceLinks: unique([...a.links.keys(), ...b.links.keys()]).map(
      (path) => ({
        path,
        before: a.links.get(path) ?? [],
        after: b.links.get(path) ?? [],
      }),
    ),
    note: "仅提示两版规格的直接关联及已归并结论的直接证据链接。共用说明或顺序不明按整份文件核对。另核产品契约、跨场景影响、撤回和证据适用性，不判定验收或调度。",
  };
}
