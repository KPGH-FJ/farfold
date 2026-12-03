import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { renderDeliveryContext } from "./task-delivery-context.mjs";
import {
  renderTaskRequirements,
  taskStatusPath,
  resolveTaskProgress,
} from "./agent-task-reference.mjs";
import {
  historicalRequirementsPath,
  loadEffectiveRequirements,
  resolveEffectiveRequirements,
  specIndexPath,
} from "./effective-requirements.mjs";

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
    } else if (
      /^(ARCH-\d+|NEW-\d+|P\d+|H\d+|DEV-\d+|AC-[A-Z0-9]+(?:-[A-Z0-9]+)*)$/.test(
        value,
      )
    )
      ids.push(value);
    else throw new Error(`无效参数：${args[i]}`);
  }
  if (!ids.length)
    throw new Error("请至少指定一个任务ID；不会默认输出全量明细。");
  return { ids, packages };
}

export function readTaskRequirements(args) {
  const { ids, packages } = parseTaskArguments(args);
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const effective = loadEffectiveRequirements(root);
  effective.reference = resolveTaskProgress(
    effective.reference,
    readFileSync(resolve(root, taskStatusPath), "utf8"),
  );
  const selection = resolveEffectiveRequirements(effective, ids, packages);
  if (selection.current.length) {
    const currentIds = new Set(selection.current.map(({ id }) => id));
    const routes = [...effective.routes.values()].filter(({ scenarioIds }) =>
      scenarioIds.some((id) => currentIds.has(id)),
    );
    const historical = routes
      .map(({ legacyId, status, decision }) => {
        const task = effective.reference.tasks.get(legacyId);
        return [
          `- ${legacyId} ${task.title} · ${status} · ${historicalRequirementsPath}#${legacyId}`,
          `  - 决定出处 ${decision}`,
          `  - 当前事实 ${task.progressSource}`,
          ...(task.progress
            ? [
                `  - ${task.currentConclusion ? "最新结论" : "参考进度"} ${task.progress}`,
              ]
            : []),
        ];
      })
      .flat();
    const current = [
      "# 当前有效要求",
      "",
      ...selection.conditions.map(
        ({ conditionId, condition, source }) =>
          `- ${conditionId} · ${source}\n  ${condition}`,
      ),
      ...(selection.sharedRules.length
        ? [
            "",
            "## 适用规格通则",
            "",
            ...selection.sharedRules.map(({ path, text }) =>
              [
                `- ${path}`,
                ...text.split("\n").map((line) => `  ${line}`),
              ].join("\n"),
            ),
          ]
        : []),
      ...(selection.scopeSources.length
        ? [
            "",
            "## 适用契约与决定",
            "",
            ...selection.scopeSources.map((path) => `- ${path}`),
          ]
        : []),
      "",
      `来源 SHA-256 ${selection.sourceDependency.fingerprint}`,
      `规格目录 ${specIndexPath}`,
      ...(historical.length
        ? ["", "## 历史编号与事实", "", ...historical]
        : []),
      "",
    ].join("\n");
    if (!selection.tasks.length) {
      return (
        current +
        renderDeliveryContext(
          [],
          selection.current.map((item) => effective.specs.get(item.specId)),
        )
      );
    }
    return (
      current +
      "\n" +
      renderTaskRequirements(selection) +
      renderDeliveryContext(
        selection.tasks,
        selection.current.map((item) => effective.specs.get(item.specId)),
      )
    );
  }
  return (
    renderTaskRequirements(selection) + renderDeliveryContext(selection.tasks)
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    process.stdout.write(readTaskRequirements(process.argv.slice(2)));
  } catch (error) {
    console.error(error.message);
    console.error(
      "用法：corepack pnpm docs:task DEV-01 或 P13 NEW-24 --package B,C,K",
    );
    process.exitCode = 1;
  }
}
