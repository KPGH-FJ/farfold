import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { readSample } from "./harness-evaluation.mjs";

const day = 86_400_000;
const immediate = {
  engineering: "保护失败现场，核工程输入和影响范围，先区分环境与实现问题。",
  external: "保留外部故障原件，暂停受影响操作，核实际恢复回执。",
  device: "保护实机与原稿，先核版本、权限和复现条件，不重复安装。",
  misdispatch: "暂停相关试验，保留派发依据，核对受影响的请求，不补发。",
  draft: "暂停相关试验，保护原稿、附件和快照，隔离复现丢稿原因。",
  permission: "暂停相关试验，保护授权现场，核对越权范围。",
  "wrong-file": "暂停相关试验，保留文件与选择依据，核对误开范围。",
  unknown: "保护原任务，不重发，核对原始回执与实际结果。",
  recovery: "保护原工作，核对接回登记、执行者和已有处置，不重复执行。",
};
const ordinary = ["wait", "manual", "retest"];
const blockedRetry = (kind, cause) =>
  kind === "retry-blocked" ||
  (kind === "retest" && cause === "already-verified");
const known = (value) =>
  typeof value === "string" &&
  value.trim() !== "" &&
  !/^(unknown|n\/a|未知|缺测)$/i.test(value.trim());

function issues(records, emit, focus, stamp, changed) {
  const tasks = new Map();
  const handled = new Map();
  const resolved = new Set();
  const owners = new Map();
  const dated = [];
  function include(root, task) {
    if (!tasks.has(root)) tasks.set(root, { ids: new Set(), window: root });
    tasks.get(root).ids.add(task);
  }
  for (const record of records) {
    const run = record.harnessEvaluation?.runId ?? record.runId;
    const task = record.harnessEvaluation?.taskId ?? record.taskId;
    if (!known(run) || !known(task)) continue;
    if (!owners.has(run)) owners.set(run, task);
    else if (owners.get(run) !== task) owners.set(run, null);
  }
  for (const record of records) {
    const { kind, cause } = record.issue ?? {};
    if (typeof kind !== "string") continue;
    const task = record.harnessEvaluation?.taskId ?? record.taskId;
    const run = record.harnessEvaluation?.runId ?? record.runId;
    const root =
      known(cause) && !/^none$/i.test(cause.trim()) ? cause.trim() : undefined;
    const urgent = Object.hasOwn(immediate, kind);
    // A successful reuse request is a distinct observation, never a rerun.
    const blocked = blockedRetry(kind, root);
    if (!urgent && !ordinary.includes(kind) && !blocked) continue;
    const receipt = record.issue.handledBy;
    const key = JSON.stringify([blocked ? "retry-blocked" : kind, root]);
    // Imports can replay an earlier report or its receipt after newer
    // incidents. Neither is a new occurrence or a second fix boundary.
    const occurrence = JSON.stringify([key, urgent ? task : null, run]);
    if (resolved.has(occurrence)) continue;
    // Summaries are ordered by incident or first handling, never by rescan.
    // A receipt covers just the reported run. A later report with a new
    // run ID must survive the existing seen-key filter.
    if (
      root &&
      known(receipt) &&
      !/^none$/i.test(receipt) &&
      known(task) &&
      known(run) &&
      /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(receipt)
    ) {
      resolved.add(occurrence);
      const at = Date.parse(record.issue.handledAt);
      const prior = handled.get(key);
      // A late import cannot roll a newer handling boundary back.
      if (at < prior?.at) continue;
      handled.set(key, { task, run, receipt, at, owner: record.owner });
      // Recording an intervention starts a new window for recurrence only.
      // Verification of the fix is separate and keeps its original evidence.
      // Keep the old cause-only key for the first alert on existing cursors.
      if (!(at < tasks.get(root)?.at))
        tasks.set(root, { ids: new Set(), window: [root, run, receipt], at });
      if (!focus || focus.has(task))
        emit(
          "handled",
          kind,
          [root, run, receipt],
          "已登记本次处置，沿原任务核实原件及回归结果。",
        );
      continue;
    } else if (urgent && (!focus || focus.has(task))) {
      const prior = handled.get(key)?.run;
      if (prior && known(run) && run !== prior)
        emit(
          "event",
          kind,
          [root, prior, run],
          "同一问题在处置后复发。" + immediate[kind],
        );
      else emit("event", kind, root ?? [run ?? task ?? null], immediate[kind]);
    }
    if (!root || !known(task) || owners.get(run) === null) continue;
    if (!urgent && !blocked) {
      const workflow = record.harnessEvaluation?.workflow;
      if (
        record.decision === "expected" ||
        (kind === "wait" && ["scheduled", "approval"].includes(workflow?.wait))
      )
        continue;
      const at = Date.parse(record.issue.occurredAt ?? workflow?.occurredAt);
      if (at > stamp) continue;
      if (Number.isFinite(at))
        dated.push({ record, key, kind, root, task, run, at, occurrence });
      if (at <= tasks.get(root)?.at) continue;
    }
    include(root, task);
  }
  // Time or cause can be supplied after another handling. Compare with the
  // latest boundary, even if the enriched row precedes it in the cursor.
  for (const { record, key, kind, root, task, run, at, occurrence } of dated) {
    if (resolved.has(occurrence)) continue;
    const prior = handled.get(key);
    if (
      prior &&
      at > prior.at &&
      known(run) &&
      (!changed || changed.has(record)) &&
      (!focus || focus.has(task))
    ) {
      emit(
        "recurrence",
        kind,
        [root, prior.run, prior.receipt],
        "疑似复发，核原件。请原主责核发生顺序、适用范围和修复生效情况，不另派工。",
        {
          taskId: task,
          runId: run,
          kind,
          cause: root,
          previous: {
            taskId: prior.task,
            runId: prior.run,
            handledBy: prior.receipt,
            owner: prior.owner,
          },
        },
      );
    }
    // A late timestamp can also establish membership in the current window.
    // With an undated legacy receipt keep the original window untouched.
    if (at > tasks.get(root)?.at) include(root, task);
  }
  for (const { window, ids } of tasks.values()) {
    if (ids.size > 1 && (!focus || [...ids].some((id) => focus.has(id))))
      emit(
        "repeat",
        "cause",
        window,
        (Array.isArray(window) ? "核实是否复发。" : "") +
          "归入原问题，核对不同任务的根因、共享入口、组件和环境，保留反例。",
      );
  }
}

function measuredSample(record, now) {
  if (!record.harnessEvaluation) return;
  try {
    const sample = readSample(record.harnessEvaluation);
    if (Date.parse(sample.updatedAt ?? sample.observedAt) <= now) return sample;
  } catch {
    // Unusable measurements do not invalidate the independent incident.
  }
}

// Counts of recorded facts only, never a success rate. One ID may describe
// several goals, an unfinished task or a request stopped before execution.
export function processSummary(records, now, aliases = new Map()) {
  const groups = new Map();
  const engineeringTasks = new Set();
  for (const record of records) {
    if (!record || record.optimization) continue;
    const sample = measuredSample(record, now);
    const run = record.harnessEvaluation?.runId ?? record.runId;
    const task = record.harnessEvaluation?.taskId ?? record.taskId;
    if (!known(run) || !known(task)) continue;
    const { kind, cause } = record.issue ?? {};
    const blocked = blockedRetry(kind, cause);
    const id = aliases.get(run) ?? run;
    if (!groups.has(id)) groups.set(id, []);
    if (kind === "engineering") engineeringTasks.add(task);
    groups.get(id).push({
      kind,
      blocked,
      sample,
      workflow: sample?.workflow,
      required: record.requiredRegression === true,
    });
  }
  const rows = [...groups.values()];
  const count = (test) =>
    rows.filter((group) => group.some(test)).length || null;
  function unique(group, read) {
    const values = new Set(
      group
        .map(({ sample }) => sample && read(sample))
        .filter(Number.isSafeInteger),
    );
    if (values.size === 1) return values.values().next().value;
  }
  function measure(read) {
    let total = 0,
      measured = 0;
    for (const group of rows) {
      const value = unique(group, read);
      if (value === undefined) continue;
      total += value;
      measured++;
    }
    return {
      measured,
      total: measured && Number.isSafeInteger(total) ? total : null,
    };
  }
  return {
    observedIds: rows.length,
    withoutVerification: rows.filter(
      (group) => !group.some(({ sample }) => sample?.verification),
    ).length,
    engineering: count(({ kind }) => kind === "engineering"),
    engineeringTasks: engineeringTasks.size || null,
    manual: count(({ kind }) => kind === "manual"),
    extraWait: count(
      ({ kind, workflow }) =>
        kind === "wait" && !["scheduled", "approval"].includes(workflow?.wait),
    ),
    waits: Object.fromEntries(
      ["approval", "device", "execution", "scheduled", "external"].map(
        (type) => [type, count(({ workflow }) => workflow?.wait === type)],
      ),
    ),
    blockedRetry: count(({ blocked }) => blocked),
    requiredRegression: count(({ required }) => required),
    repeatedWork:
      rows.filter(
        (group) =>
          group.some(({ kind, blocked }) => kind === "retest" && !blocked) ||
          unique(group, (sample) => sample.workflow?.duplicateVerification) >
            0 ||
          unique(group, (sample) => sample.workflow?.duplicateDevelopment) > 0,
      ).length || null,
    duplicateVerification: measure(
      ({ workflow }) => workflow?.duplicateVerification,
    ),
    duplicateDevelopment: measure(
      ({ workflow }) => workflow?.duplicateDevelopment,
    ),
    machineSeconds: measure(({ workflow }) => workflow?.machineSeconds),
    interventions: measure(({ human }) => human?.interventions),
    tokens: measure(({ tokens }) =>
      tokens?.coverage === "complete"
        ? tokens.input + tokens.output
        : undefined,
    ),
  };
}

// Only unambiguous observations enter comparisons. An unusable metric must
// never hide a safety incident in this or another summary.
function observations(records, now) {
  const runs = new Map(),
    goals = new Map();
  for (const record of records) {
    const sample = measuredSample(record, now);
    if (!sample?.verification) continue;
    const { platform, risk, model, firstUsable, reminders } = record;
    const row = { sample, platform, risk, model, firstUsable, reminders };
    const key = JSON.stringify([sample.runId, sample.taskId]);
    if (!goals.has(sample.runId)) goals.set(sample.runId, new Set());
    goals.get(sample.runId).add(sample.taskId);
    if (runs.has(key) && !isDeepStrictEqual(runs.get(key), row)) {
      runs.set(key, null);
    } else runs.set(key, row);
  }
  return [...runs.values()]
    .filter(Boolean)
    .map((row) => ({ ...row, shared: goals.get(row.sample.runId).size > 1 }))
    .sort(
      (a, b) =>
        Date.parse(a.sample.verification.at) -
          Date.parse(b.sample.verification.at) ||
        (a.sample.runId < b.sample.runId ? -1 : 1),
    );
}

function followUp(rows, now, emit, focus) {
  const tasks = new Map();
  for (const {
    sample: { taskId, verification, rework },
    platform,
    risk,
  } of rows) {
    if (verification.level === "controlled" || (focus && !focus.has(taskId)))
      continue;
    const scope = JSON.stringify([
      known(platform) ? platform : null,
      known(risk) ? risk : null,
      verification.productScope?.axis,
      verification.productScope?.id,
    ]);
    if (!tasks.has(taskId)) tasks.set(taskId, new Map());
    const outcomes = tasks.get(taskId);
    if (!outcomes.has(scope))
      outcomes.set(scope, {
        due: Date.parse(verification.at) + 7 * day,
        reviewed: false,
      });
    if (rework && Date.parse(rework.checkedThrough) <= now)
      outcomes.get(scope).reviewed = true;
  }
  for (const [task, outcomes] of tasks) {
    const hasReview = [...outcomes.values()].some((x) => x.reviewed);
    for (const [scope, outcome] of outcomes) {
      if (outcome.due > now || outcome.reviewed) continue;
      emit(
        "period",
        "rework",
        hasReview ? [task, scope] : task,
        hasReview
          ? "旧回访未覆盖另一平台或风险，仅补原任务缺少的七天观察。"
          : "原任务已到七天回访，核返工和用户额外操作，未核实前保留未知。",
      );
    }
  }
}

function compare(rows, now, emit, focus) {
  const groups = new Map();
  for (const row of rows) {
    // A shared run cannot serve as independent replication on two goals.
    if (row.shared) continue;
    const { platform, risk, model, sample, reminders, firstUsable } = row;
    const { verification, startedAt, tokens, rework, taskId, workflow, human } =
      sample;
    if (![platform, risk, model].every(known)) continue;
    const scope = JSON.stringify([
      platform,
      risk,
      model,
      verification.level,
      verification.productScope?.axis,
      verification.productScope?.id,
    ]);
    if (!groups.has(scope)) groups.set(scope, new Map());
    const tasks = groups.get(scope);
    if (tasks.has(taskId)) continue;
    const at = Date.parse(verification.at);
    tasks.set(taskId, {
      at,
      runId: sample.runId,
      duration: at - Date.parse(startedAt),
      development: workflow?.duplicateDevelopment,
      verification: workflow?.duplicateVerification,
      machine: workflow?.machineSeconds,
      assistance: human?.interventions,
      detection:
        workflow?.detectedAt && workflow?.occurredAt
          ? Date.parse(workflow.detectedAt) - Date.parse(workflow.occurredAt)
          : undefined,
      execution:
        workflow?.wait === "execution" &&
        workflow.resumedAt &&
        workflow.detectedAt
          ? Date.parse(workflow.resumedAt) - Date.parse(workflow.detectedAt)
          : undefined,
      reminders:
        Number.isSafeInteger(reminders) && reminders >= 0
          ? reminders
          : undefined,
      first:
        typeof firstUsable === "boolean" ? Number(!firstUsable) : undefined,
      rework:
        rework && Date.parse(rework.checkedThrough) <= now
          ? Number(rework.reopened)
          : undefined,
      tokens:
        tokens?.coverage === "complete"
          ? tokens.input + tokens.output
          : undefined,
    });
  }
  // Trial screen only. Require replication on both sides and no overlap.
  // Missing observations are not zero, and a signal is not a causal finding.
  const labels = {
    duration: "验收耗时",
    development: "重复开发",
    verification: "重复验收",
    machine: "机器用时",
    assistance: "协助次数",
    detection: "发现耗时",
    execution: "恢复执行耗时",
    reminders: "额外催促",
    first: "首次未能使用",
    rework: "七天返工",
    tokens: "完整用量",
  };
  for (const [scope, tasks] of groups) {
    const recent = [...tasks.entries()].slice(-4);
    if (focus && !recent.some(([id]) => focus.has(id))) continue;
    const window = recent.map(([, item]) => item);
    if (window.length < 4 || window[1].at === window[2].at) continue;
    for (const [metric, label] of Object.entries(labels)) {
      const [a, b, c, d] = window.map((entry) => entry[metric]);
      if (
        [a, b, c, d].every(Number.isFinite) &&
        Math.min(c, d) > Math.max(a, b)
      ) {
        emit(
          "data",
          metric,
          [scope, window.map(({ runId }) => runId)],
          label + "出现变化，先核分母、缺测和混杂因素，有依据再做单项对照。",
        );
      }
    }
  }
}

function periods(now, phase, version, last, emit) {
  if (phase !== "event") {
    const local = new Date(now + 8 * 3_600_000);
    emit(
      "period",
      "day",
      local.toISOString().slice(0, 10),
      "核对逾期待办及已有处置，无变化即结束。",
    );
    local.setUTCDate(local.getUTCDate() - ((local.getUTCDay() + 6) % 7));
    emit(
      "period",
      "week",
      local.toISOString().slice(0, 10),
      "每周回顾仅作提醒，只读、暂停或未获授权时跳过。从活动计划已获准的真实工作中选一条薄弱旅程，核对步骤、等待、理解成本与成果质量。",
    );
    const task = last?.harnessEvaluation?.taskId ?? last?.taskId;
    if (phase === "finish" && known(task)) {
      emit(
        "period",
        "finish",
        task,
        "查本项新增阻碍，已有问题归并，无新证据即结束。",
      );
    }
  }
  if (known(version))
    emit(
      "period",
      "version",
      version.trim(),
      "复盘本版用户结果、返工和交付阻碍，复用已有证据。",
    );
}

// The caller persists returned keys across worktrees. For finish, the last
// summary identifies the task being closed, independent of historical order.
export function signals({ now, records = [], phase, version, focus, changed }) {
  const stamp = Date.parse(now);
  if (
    typeof now !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
      now,
    ) ||
    !Number.isFinite(stamp) ||
    !["start", "switch", "finish", "event"].includes(phase)
  ) {
    throw new Error("检查时间或执行阶段无效");
  }
  const inputs = records.filter((record) => record && !record.optimization);
  if (!inputs.length && records.length) return [];
  const result = new Map();
  function emit(kind, category, identity, action, link) {
    const digest = createHash("sha256")
      .update(JSON.stringify(identity))
      .digest("hex");
    const key = [kind, category, digest].join(":");
    if (!result.has(key))
      result.set(key, { key, kind, action, ...(link && { link }) });
  }
  issues(inputs, emit, focus, stamp, changed);
  const rows = observations(inputs, stamp);
  followUp(rows, stamp, emit, focus);
  compare(rows, stamp, emit, focus);
  periods(
    stamp,
    phase,
    version,
    records.at(-1)?.optimization ? null : records.at(-1),
    emit,
  );
  return [...result.values()];
}
