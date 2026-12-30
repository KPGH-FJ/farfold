import { referencedPRs, taskRoutes } from "./task-intake.mjs";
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
  alphaGoalIds,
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
    const key = JSON.stringify([taskId, runId, kind, issue.cause]);
    if (status === "verified" || seen.has(key)) continue;
    seen.add(key);
    lines.push(
      "待复核 " +
        taskId +
        " " +
        (issue.blocked ? "重试已拦下，未重跑" : kind) +
        " " +
        (owner ?? "查原主责与后续证据，不据此派工") +
        (issue.cause ? " " + issue.cause : "") +
        " · 原记录 " +
        runId +
        (issue.previous
          ? " · 查前次 " +
            issue.previous.taskId +
            "/" +
            issue.previous.runId +
            " 处置 " +
            issue.previous.handledBy +
            " 原主责 " +
            (issue.previous.owner ?? "待核")
          : ""),
    );
  }
  return lines;
}

export function readTaskRequirements(args, advisory) {
  return prepareRequirements(args)(advisory);
}

// Legacy titles can describe retired counts or old failures. Only the four
// current goals define release outcomes directly. Keep original text below.
function taskScope(task) {
  const outcome = alphaGoalIds.includes(task.id)
    ? `首版必需 · ${task.title}。${task.completion}`
    : task.applicability;
  const evidence = task.currentConclusion
    ? task.progressSource
    : `${taskReferencePath} 的 ${task.id} 参考进度`;
  return `${task.id} · ${outcome} 查证 ${evidence}`;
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

  const plan = "plans/agent-access.md";
  const routes = taskRoutes(
    readFileSync(resolve(root, plan), "utf8"),
    reference.tasks,
  ).filter((row) => row.ids.some((id) => ids.includes(id)));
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
    const focus = routes.map(({ text, current, refs, ids: goals }) => {
      if (!current) return "历史记录 · " + text;
      const confirmed =
        advisory &&
        !advisory.stale &&
        (refs.length
          ? refs.every((n) => advisory.activePulls?.includes(n))
          : advisory.pending?.some((job) => goals.includes(job.input.goal)));
      return confirmed
        ? "在途 · " + text
        : "待核实 · 仅定位原记录，禁止依此派工。" + text;
    });
    const unrouted = selection.tasks
      .map(({ id }) => id)
      .filter((id) => !routes.some((row) => row.ids.includes(id)));
    if (unrouted.length)
      focus.push(
        unrouted.join("、") +
          " · 先核原主责、下方证据和未合入改动，未定归属只读。",
      );
    return (
      [
        "当前接续（" + plan + "#当前接续）",
        scope,
        "交付范围以当前委托为限。原题和旧进度见后文，未纳入、待定和后置的扩展不派工、不计通过。",
        ...selection.tasks.map(taskScope),
        "必验本项承诺、受影响行为和安全回归。按 docs/development-delivery.md#首版阻断条件 核触发范围，不从旧总数扩项。",
        "复用前核对从实测版本到当前候选的累计变化与反例，只补缺口。索引和旧回执不能直接判通过。",
        "操作限制见 AGENTS.md#当前有效的授权与限制。保护原稿，缺授权停相关操作，结果未知不补发。不自行邀请、发包或合入。",
        "单项停点 · 正反例和适用证据齐备后交审。缺条件时写明阻塞和恢复办法，不重复同一操作等待通过。",
        ...focus,
        "核实当前委托、主责与用量，计划和报告不授权。" +
          (advisory?.stale ? "入口未核，禁止依旧状态派发。" : ""),
        "",
        "",
      ].join("\n") +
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
    if (args[0] === "--flow") {
      const { flowCommand } = await import("./task-flow.mjs");
      await flowCommand(args.slice(1));
    } else if (args[0] === "--work") {
      if (args.length !== 2)
        throw new Error(
          "分工复核需指定一个操作。只读查询用 --work --read-only。",
        );
      const { checkAssignment, workFailure } = await import("./task-work.mjs");
      const mode = args[1] === "--read-only" ? "inspect" : args[1];
      try {
        console.log(
          JSON.stringify(
            await checkAssignment(mode, JSON.parse(readFileSync(0, "utf8"))),
          ),
        );
      } catch (error) {
        console.error(JSON.stringify(workFailure(error)));
        process.exitCode = 1;
      }
    } else {
      const request = args.filter(
        (x) => !["--live", "--read-only", "--record"].includes(x),
      );
      const { ids } = parseTaskArguments(request);
      const render = prepareRequirements(request);
      let record;
      if (args.includes("--record")) {
        try {
          record = JSON.parse(readFileSync(0, "utf8"));
          if (!ids.includes(record.taskId) || !record.runId) throw new Error();
        } catch {
          throw new Error("换项事实需绑定本次查询的原任务和实际运行。");
        }
      }
      let advisory;
      try {
        const { lifecycle } = await import("./task-followup.mjs");
        advisory = await lifecycle("switch", {
          record,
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
        ...(advisory.coordination?.length ||
        (advisory.current && advisory.behind)
          ? ["换项从已核主线入口查 --flow brief --live。保留原主责，不重领。"]
          : []),
        ...(advisory.coordination ?? []).map(({ goal, pr, phase, rev }) =>
          ["协作", goal, pr && "#" + pr, phase, "v" + rev]
            .filter(Boolean)
            .join(" "),
        ),
        ...(advisory.foreground ?? []).map(
          (row) =>
            "前台 " +
            row.goal +
            " " +
            row.id +
            " " +
            row.kind +
            " " +
            row.owner +
            " " +
            row.platform +
            " " +
            row.head.slice(0, 9) +
            " v" +
            row.revision +
            " " +
            row.status +
            " · 核原领取与结果，不重派",
        ),
        ...(record
          ? advisory.measurements?.length
            ? advisory.measurements.map(
                (m) => "原任务观察 " + m.status + " " + (m.reason ?? ""),
              )
            : ["原任务观察未记，保留原件并核实归属。"]
          : []),
        ...(advisory.observations ?? [])
          .filter((o) =>
            ids.some(
              (k) =>
                k.toUpperCase() === o.input.goal ||
                o.references?.some((r) => r.goal === k.toUpperCase()),
            ),
          )
          .map(
            (o) =>
              "只读观察 " +
              o.input.goal +
              " " +
              o.input.kind +
              " " +
              o.id +
              " " +
              o.result +
              "，须核原件，不代表操作许可。",
          ),
        advisory.host
          ? "独立调度 " +
            (advisory.host.paused
              ? "已暂停"
              : "已登记，实际加载查 task-host status") +
            " · " +
            advisory.host.version.slice(0, 9)
          : null,
        ...issueLines(
          advisory.issues?.filter((issue) =>
            ["permission", "wrong-file", "misdispatch", "draft"].includes(
              issue.kind,
            ),
          ),
        ),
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
            (job.input.run
              ? " " + job.input.run + "/" + job.input.attempt
              : "") +
            " " +
            (advisory.offline?.includes(job.id)
              ? "本次离线，仅有上次观察"
              : (job.result ?? "")),
        ),
        ...(advisory.notices ?? []).map(({ action, link }) =>
          link
            ? `${link.taskId}/${link.runId} ${link.kind} · ${action}查 ${link.previous.taskId}/${link.previous.runId}（${link.previous.owner ?? "原主责待核"}）。`
            : action,
        ),
        advisory.stale ? "以下仅供定位旧条件，当前调度未知。" : null,
      ];
      const result = render(advisory);
      const split = result.indexOf("\n\n");

      const remaining = issueLines(
        advisory.issues?.filter(
          (issue) =>
            !["permission", "wrong-file", "misdispatch", "draft"].includes(
              issue.kind,
            ),
        ),
      );
      process.stdout.write(
        [
          result.slice(0, split),
          ...lines.filter(Boolean),
          result.slice(split),
          ...(remaining.length
            ? ["历史观察待复核（核后续交付，不恢复旧待办）", ...remaining]
            : []),
        ].join("\n") + "\n",
      );
    }
  } catch (error) {
    console.error(error.message);
    console.error("用法：corepack pnpm docs:task P13 NEW-24 --package B,C,K");
    process.exitCode = 1;
  }
}
