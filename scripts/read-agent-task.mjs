import { referencedPRs } from "./task-intake.mjs";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  readTaskContext,
  renderDeliveryContext,
} from "./task-delivery-context.mjs";
import {
  markdownContentLines,
  markdownSection,
  readTaskScenarios,
} from "./task-scenarios.mjs";
import {
  parseTaskReference,
  renderTaskRequirements,
  selectTaskRequirements,
  taskReferencePath,
  taskStatusPath,
  resolveTaskProgress,
} from "./agent-task-reference.mjs";

export function parseTaskArguments(args) {
  const ids = [];
  const packages = [];
  for (let i = 0; i < args.length; i++) {
    const value = args[i].toUpperCase();
    if (value === "--PACKAGE") {
      const next = args[++i];
      if (!next || !/^[A-NXZ](,[A-NXZ])*$/i.test(next))
        throw new Error("--package 需要工作包ID，例如 B,C,K。");
      packages.push(...next.toUpperCase().split(","));
    } else if (/^(ARCH-\d+|NEW-\d+|P\d+|H\d+)$/.test(value)) ids.push(value);
    else if (value.startsWith("AC-"))
      throw new Error(
        `${args[i]} 是验收场景编号；请在 docs/README.md 查场景并用原要求编号查询。`,
      );
    else throw new Error(`无效参数：${args[i]}`);
  }
  if (!ids.length)
    throw new Error("请至少指定一个任务ID；不会默认输出全量明细。");
  return { ids, packages };
}

// Only filter scheduling prose. The applicable requirements, stop conditions,
// evidence and links to the original plan are still rendered separately.
export function currentPosition(text, advisory) {
  if (!advisory) return text;
  const active = new Set(advisory.stale ? [] : advisory.activePulls);
  return text
    .split(/\n\s*\n/)
    .map((paragraph) =>
      paragraph
        .split(/\n(?=(?:[-*+] |\d+\. ))/)
        .filter((item) => [...referencedPRs(item)].every((n) => active.has(n)))
        .join("\n"),
    )
    .filter(Boolean)
    .join("\n\n");
}

export function issueLines(issues = []) {
  const seen = new Set(),
    lines = [];
  for (const issue of issues) {
    const { taskId, kind, runId, owner, status } = issue;
    const key = JSON.stringify([taskId, runId]);
    if (status === "verified" || seen.has(key)) continue;
    seen.add(key);
    lines.push(
      "待复核 " +
        taskId +
        " " +
        kind +
        " " +
        (owner ?? "待接手") +
        " · 原记录 " +
        runId,
    );
  }
  return lines;
}

export function readTaskRequirements(args, advisory) {
  return prepareRequirements(args)(advisory);
}
function prepareRequirements(args) {
  const { ids, packages } = parseTaskArguments(args);
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const statusText = readFileSync(resolve(root, taskStatusPath), "utf8");
  const reference = resolveTaskProgress(
    parseTaskReference(readFileSync(resolve(root, taskReferencePath), "utf8")),
    statusText,
  );
  const selection = selectTaskRequirements(reference, ids, packages);
  // Use the plan's opening paragraph once, even when several IDs share a handoff.
  const plan = "plans/agent-access.md";
  const scope = markdownSection(
    [...markdownContentLines(readFileSync(resolve(root, plan), "utf8"))],
    "## 当前接续",
    plan,
  )
    .join("\n")
    .trim()
    .split(/\n\s*\n/, 1)[0];
  if (!scope) throw new Error(`缺少当前接续说明：${plan}`);
  const scenarios = readTaskScenarios(root, reference.tasks).byTask;
  const context = readTaskContext(
    root,
    reference.tasks,
    selection.tasks,
    statusText,
  );
  return (advisory) => {
    for (const task of context.byTask.values()) {
      if (!task.navigation) continue;
      task.navigation = task.navigation.map((item) =>
        context.positions.has(item)
          ? currentPosition(item, advisory) ||
            "原位置仅供核实结案记录、限制及原件。"
          : item,
      );
    }
    const current =
      currentPosition(scope, advisory) ||
      "按实时清单核原任务。计划段落含已结束或未核事项，先查原件与限制，不据此派发。沿用 AGENTS.md 现行限制，禁止补发，不自行邀请、发包或合入。";
    return (
      `当前接续（${plan}#当前接续）：${current}\n\n` +
      renderTaskRequirements(selection, scenarios, context.byTask) +
      renderDeliveryContext()
    );
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const args = process.argv.slice(2);
    const request = args.filter((x) => !["--live", "--read-only"].includes(x));
    const render = prepareRequirements(request);
    let advisory;
    try {
      const { lifecycle } = await import("./task-followup.mjs");
      advisory = await lifecycle("switch", {
        live: args.includes("--live"),
        readOnly: args.includes("--read-only"),
      });
    } catch {
      advisory = {
        stale: true,
        summary: ["接回检查不可用。先核主线和原任务，勿凭历史调度。"],
      };
    }
    const lines = [
      ...advisory.summary,
      advisory.cursor,
      advisory.host
        ? "独立调度 " +
          (advisory.host.paused
            ? "已暂停"
            : "已登记，实际加载查 task-host status") +
          " · " +
          advisory.host.version.slice(0, 9)
        : null,
      ...issueLines(advisory.issues),
      ...(advisory.pending ?? []).map(
        (job) =>
          "待接回 " +
          (job.targets?.length > 1
            ? job.targets
                .map(({ goal, platform }) => goal + "/" + platform)
                .join("、") + "（共用工程，分别判定）"
            : job.input.goal) +
          " " +
          job.input.kind +
          " · 原任务 " +
          job.id +
          (job.input.pr ? " #" + job.input.pr : "") +
          " " +
          job.state +
          " " +
          job.owner +
          " " +
          job.input.head.slice(0, 9) +
          (job.input.due ? " 到期 " + job.input.due : "") +
          (job.input.run ? " " + job.input.run + "/" + job.input.attempt : "") +
          " " +
          (advisory.offline?.includes(job.id)
            ? "本次离线，仅有上次观察"
            : (job.result ?? "")),
      ),
      ...(advisory.notices ?? []).map((n) => n.action),
      advisory.stale ? "以下仅供定位旧条件，当前调度未知。" : null,
    ];
    const result = render(advisory);
    process.stdout.write(lines.filter(Boolean).join("\n") + "\n\n" + result);
  } catch (error) {
    console.error(error.message);
    console.error("用法：corepack pnpm docs:task P13 NEW-24 --package B,C,K");
    process.exitCode = 1;
  }
}
