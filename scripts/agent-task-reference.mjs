import assert from "node:assert/strict";
import { markdownContentLines } from "./task-scenarios.mjs";

export const taskReferencePath = "docs/agent-access-requirements.md";
// Additions stay separate from the frozen 151 titles and conditions.
export const alphaGoalIds = ["NEW-30", "NEW-31", "NEW-32", "NEW-33"];
export const taskStatusPath = "docs/status.md";
export const referenceRole =
  "<!-- role: task-requirements-reference; scheduling-authority: none -->";

const taskRow = /^\|\s*(ARCH-\d+|NEW-\d+|P\d+|H\d+)\s*\|/;
const packageIds = "ABCDEFGHIJKLMNXZ";
const commonPrefixes = ["每个条目的完成依据 =", "每次更新条目必须记录"];
const applicabilityPattern =
  /^(L1 共用基础设施|L2 官方能力|L3 差异化能力|安全与数据保护|范围决定) · (保留|按官方条件|调整口径|暂缓扩展|待范围决定|已批准后置(?:／排除)?)。\S/u;

export function parseTaskReference(text) {
  text = text.replace(/\r\n/g, "\n");
  assert.ok(
    text.includes(referenceRole),
    "requirements reference role missing",
  );
  const tasks = new Map();
  const packages = new Map();
  const supplements = new Map();
  const common = [];
  let owner = null;
  for (const line of markdownContentLines(text)) {
    const heading = /^#{2,6}\s+([A-NXZ])(?:\s|[.:：])/.exec(line);
    if (heading) owner = heading[1];
    else if (/^#{1,2}\s/.test(line)) owner = null;
    if (commonPrefixes.some((prefix) => line.startsWith(prefix)))
      common.push(line);
    const supplemental = /^(ARCH-\d+|NEW-\d+|P\d+|H\d+) 源码补验：(.+)$/u.exec(
      line,
    );
    if (supplemental) {
      const [, id, body] = supplemental;
      const entries = supplements.get(id) ?? [];
      entries.push(body);
      supplements.set(id, entries);
    }
    if (!line.startsWith("|")) continue;
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (taskRow.test(line)) {
      const [id, title, progress, completion, applicability] = cells;
      assert.equal(cells.length, 5, `unexpected task row shape: ${id}`);
      assert.match(
        applicability,
        applicabilityPattern,
        `missing or invalid current applicability: ${id}`,
      );
      assert.ok(!tasks.has(id), `duplicate task ID: ${id}`);
      tasks.set(id, {
        id,
        title,
        progress,
        completion,
        applicability,
        package: id.startsWith("NEW-") ? null : owner,
      });
    } else if (cells.length === 3 && /^[A-NXZ]$/.test(cells[0])) {
      assert.ok(!packages.has(cells[0]), `duplicate package: ${cells[0]}`);
      packages.set(cells[0], { title: cells[1], completion: cells[2] });
    }
  }
  const invalid = commonPrefixes.filter((prefix) => {
    const rules = common.filter((line) => line.startsWith(prefix));
    return rules.length !== 1 || !rules[0].slice(prefix.length).trim();
  });
  assert.equal(
    invalid.length,
    0,
    `${taskReferencePath} 共同条件缺失、为空或重复：${invalid.join("、")}`,
  );
  assert.equal(packages.size, packageIds.length, "expected 16 work packages");
  for (const id of packageIds)
    assert.ok(packages.has(id), `missing work package: ${id}`);
  // Selection below consumes the first clause. Fail here, including in
  // docs:check, if editing the prose would silently drop either safeguard.
  for (const [id, clause] of [
    ["K", "贯穿所有包"],
    ["J", "依赖 C"],
  ]) {
    const [first, ...conditions] = packages.get(id).completion.split("；");
    assert.ok(
      first === clause && conditions.some((part) => part.trim()),
      `${taskReferencePath} 工作包 ${id} 须保留「${clause}」首句及完成条件，请核对依赖与单项查询`,
    );
  }
  for (const task of tasks.values())
    if (!task.id.startsWith("NEW-"))
      assert.ok(packages.has(task.package), `missing package for ${task.id}`);
  for (const [id, entries] of supplements) {
    const task = tasks.get(id);
    assert.ok(task, `unknown supplemental task: ${id}`);
    task.supplements = entries;
  }
  const scope = text
    .split("## 官方接口与范围约束\n")[1]
    ?.split(/\n## /)[0]
    .trim();
  assert.ok(scope, "official interface and scope constraints missing");
  return { tasks, packages, common, scope };
}

export function selectTaskRequirements(reference, ids, extraPackages = []) {
  assert.ok(ids.length > 0, "请至少指定一个任务ID；不会默认输出全量明细。");
  const selected = [...new Set(ids)].map((id) => {
    const task = reference.tasks.get(id);
    assert.ok(task, `未知任务ID：${id}；请核对原始ID。`);
    return task;
  });
  assert.ok(
    !selected.some((task) => task.package === null) || extraPackages.length > 0,
    "NEW条目未注明所属包；请用 --package 显式指定相关包，例如 B,C,K。",
  );
  const neededPackages = new Set(
    selected.map((task) => task.package).filter(Boolean),
  );
  for (const id of extraPackages) {
    assert.ok(reference.packages.has(id), `未知工作包：${id}`);
    neededPackages.add(id);
  }
  // Read dependencies from the reference, rather than maintaining another map.
  // K currently declares itself universal; do not silently omit that condition.
  for (const [id, item] of reference.packages)
    if (item.completion.startsWith("贯穿所有包")) neededPackages.add(id);
  for (const id of neededPackages) {
    const clause = reference.packages.get(id).completion.split("；")[0];
    if (!clause.includes("依赖")) continue;
    for (const match of clause.matchAll(
      /(?<![A-Za-z0-9])([A-NXZ])(?![A-Za-z0-9])/g,
    ))
      neededPackages.add(match[1]);
  }
  return {
    tasks: selected,
    common: reference.common,
    scope: reference.scope,
    packages: [...neededPackages].map((id) => ({
      id,
      ...reference.packages.get(id),
    })),
  };
}

/** Current conclusions live once in status.md. Unmigrated rows remain explicitly
 * identified as reference progress, rather than being silently promoted. */
export function resolveTaskProgress(reference, statusText) {
  const current = new Map();
  const text = statusText.replace(/\r\n/g, "\n");
  const starts = [...text.matchAll(/<!-- task-current: ([A-Z0-9-]+) -->/g)];
  const blocks = [
    ...text.matchAll(
      /<!-- task-current: ([A-Z0-9-]+) -->\n+### ([A-Z0-9-]+)\n\n([\s\S]*?)\n<!-- \/task-current -->/g,
    ),
  ];
  assert.equal(blocks.length, starts.length, "malformed current task block");
  for (const [, id, heading, body] of blocks) {
    assert.equal(id, heading, `current task heading mismatch: ${id}`);
    assert.ok(reference.tasks.has(id), `unknown current task: ${id}`);
    assert.ok(!current.has(id), `duplicate current task: ${id}`);
    assert.ok(
      body.trim() && !body.includes("<!-- task-current:"),
      `empty or nested current task: ${id}`,
    );
    const content = body.trim();
    const onlyLink =
      /^\[[^\]\n]*\]\((?:\.\/)?(?:status\.md)?#([\w-]+)\)$/i.exec(content);
    assert.notEqual(
      onlyLink?.[1].toLowerCase(),
      id.toLowerCase(),
      `${id} 的结论不能只引用自身`,
    );
    current.set(id, content);
  }
  const tasks = new Map();
  for (const [id, task] of reference.tasks) {
    const pointer = `[最新结论](status.md#${id.toLowerCase()})`;
    const linked = task.progress === pointer;
    assert.ok(
      !current.has(id) || linked,
      `current task still duplicates reference progress: ${id}`,
    );
    assert.ok(
      !linked || current.has(id),
      `current task conclusion missing: ${id}`,
    );
    assert.ok(
      !task.progress?.includes("[最新结论](") || linked,
      `invalid current task link: ${id}`,
    );
    tasks.set(id, {
      ...task,
      progress: linked ? current.get(id) : task.progress,
      progressSource: linked
        ? `${taskStatusPath}#${id.toLowerCase()}`
        : taskReferencePath,
      currentConclusion: linked,
    });
  }
  return { ...reference, tasks };
}

export function renderTaskRequirements(
  selection,
  scenarios = new Map(),
  context = new Map(),
) {
  const lines = [
    "# 按ID读取的要求（只读参考，无调度权）",
    "",
    "执行顺序见 plans/agent-access.md，当前证据见 docs/status.md。按 PRODUCT.md §3 和现行适用性核对下列原题、专项与工作包。S1–S8 只供追溯，引用工作包不派发整包。",
    "",
    "已归并条目的最新结论直接读取 docs/status.md；要求参考只保留链接。其他条目明确标作参考进度，仍需核对原件。结论和参考进度中的相对证据链接以 docs/ 为起点；现行授权段中的 docs/ 路径以仓库根为起点。",
    "",
  ];
  for (const task of selection.tasks) {
    lines.push(`## ${task.id} ${task.title}`, "");
    const details = context.get(task.id);
    if (task.applicability) lines.push(`现行适用性：${task.applicability}`, "");
    if (details?.authorization) lines.push(...details.authorization, "");
    if (task.progress !== null) {
      lines.push(
        `${task.currentConclusion ? "最新结论" : "参考进度（尚未归并）"}：${task.progress}`,
        "",
      );
      lines.push(`结论来源：${task.progressSource ?? taskReferencePath}`, "");
    }
    lines.push(`原专项完成条件（保留原文）：${task.completion}`, "");
    const targets = scenarios.get(task.id);
    if (targets?.length) lines.push(`验收场景：${targets.join("、")}`, "");
    if (task.supplements?.length)
      lines.push(
        `补验记录（要求参考；按记录注明的覆盖范围）：${taskReferencePath}#原始条目与专项完成条件`,
        ...task.supplements.map((item) => `- ${item}`),
        "",
      );
    if (details?.navigation) lines.push(...details.navigation, "");
    if (task.package) lines.push(`所属工作包：${task.package}`, "");
    else
      lines.push(
        "原始NEW条目未注明所属包；以下工作包由本次 --package 明确指定，再补其依赖与普遍条件。本工具不猜测归属。",
        "",
      );
  }
  lines.push(
    "## 共同完成条件",
    "",
    ...selection.common.flatMap((line) => [line, ""]),
    "## 官方接口与范围约束",
    "",
    "X 包的长期范围在拟纳入时另决。首版按各条现行适用性执行，未纳入的扩展不阻断内测。",
    "",
    selection.scope,
    "",
  );
  for (const item of selection.packages)
    lines.push(`## 工作包 ${item.id}：${item.title}`, "", item.completion, "");
  lines.push(`完整原文：${taskReferencePath}`, "");
  return lines.join("\n");
}
