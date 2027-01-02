// Compact view for a cold start. Keep raw evidence, paths, claims and chat
// contents out of the handoff. A projection has no authority to dispatch.
const urgent = new Set(["draft", "permission", "misdispatch", "wrong-file"]);
export function improvement(issues, metrics, enabled) {
  const open = issues
    .filter((i) => i.status !== "verified" && !i.blocked)
    .map(({ taskId, runId, kind, status, previous, proofUnavailable }) => ({
      taskId,
      runId,
      kind,
      status,
      recurrence: !!previous,
      proofUnavailable,
      action: urgent.has(kind)
        ? "stop"
        : proofUnavailable
          ? "restore"
          : previous
            ? "recheck"
            : status === "recorded"
              ? "verify"
              : "inspect",
    }));
  return {
    enabled,
    metrics,
    open,
    comparisons: issues.filter((i) => i.status === "verified" && !i.blocked)
      .length,
    blockedRetries: issues.filter((i) => i.blocked).length,
  };
}
const next = {
  working: "开发中",
  verify: "核验中",
  wait: "待条件",
  unknown: "查原结果，勿重试",
  pause: "已暂停",
  ready: "交付候选",
  approval: "核审批状态",
  checks: "核工程与审查",
  draft: "草稿",
  handoff: "可核交接",
  host: "原受托方",
  dependency: "待上游",
  changed: "核新版本",
  preview: "核预览",
  revalidate: "重算影响",
  refresh: "原主责复核",
  unconfirmed: "未联网核实",
  inspect: "查原件",
  "in-flight": "原执行者在办",
  "product-first": "产品优先",
  "check-main": "原主责核对合入方式并复验主线",
};
function hint(row) {
  const reasons = [];
  if (row.mergeCandidate) reasons.push(row.mergeCandidate.slice(0, 9));
  if (row.changedEntry) reasons.push("主线更新，核本项入口");
  if (row.block) reasons.push(row.block);
  if (row.dedicated) reasons.push("专属，勿接管");
  if (row.decision === "dependency") reasons.push(...row.needs);
  if (row.shared.length) reasons.push("共用范围 " + row.shared.join("/"));
  return [
    row.goal,
    row.pr && "#" + row.pr,
    row.mine ? "本会话" : row.owner,
    row.here ? "当前树" : "其他树",
    "v" + row.rev,
    next[row.decision] ?? row.decision,
    ...reasons,
  ]
    .filter(Boolean)
    .join(" ");
}
export function brief(r) {
  const lines = [
    (r.entryCurrent ? "入口已核" : "只读查证，勿依旧树派发") +
      " · 主线 " +
      (r.main?.slice(0, 9) ?? "未核") +
      " · 所在树 " +
      (r.head?.slice(0, 9) ?? "未知") +
      (r.behind ? " 落后 " + r.behind : ""),
    (!r.actor
      ? "缺会话身份，只读"
      : !r.registered
        ? "本机未登记，只读"
        : r.leader
          ? "协调 " +
            (r.leader.mine ? "本会话" : r.leader.owner) +
            " · 第 " +
            r.leader.epoch +
            " 轮"
          : "新入口暂无协调人，原主责不变") +
      (r.host === "unmanaged" ? " · 未登记后台" : " · 核受托方 " + r.host),
    ...r.tasks.map(hint),
    r.unplaced && "旧领取缺工作树信息，登记前核原树与在途操作。",
    ...r.tasks
      .filter(
        (t) => t.phase === "wait" && ["decision", "approval"].includes(t.block),
      )
      .map(
        (t) =>
          "需负责人核对 " +
          t.goal +
          (t.block === "decision" ? " 产品取舍或权限" : " 已有送批请求"),
      ),
    r.usage &&
      "本机记录 · 登记 " +
        r.usage.entered +
        " · 换人接手 " +
        r.usage.adoptions +
        " · 同候选更新基线 " +
        r.usage.sameHeadNewBase,
    ...(r.pulls ?? []).map((p) =>
      [
        "#" + p.number,
        p.head.slice(0, 9),
        !p.targetsMain
          ? "其他目标"
          : !p.preview
            ? "预览待核"
            : p.draft
              ? "草稿"
              : (p.review ?? "待核"),
        p.mergeState,
        p.planned === false && "计划未关联",
        !r.tasks.some((t) => t.pr === p.number) && "核原主责",
      ]
        .filter(Boolean)
        .join(" "),
    ),
    ...r.work.map((w) =>
      [w.goal, w.kind, w.status, w.owner, w.resources?.join("/")]
        .filter(Boolean)
        .join(" "),
    ),
    ...r.waits.map((w) =>
      [
        "登记",
        w.goal,
        w.kind,
        w.owner,
        w.dueNow ? "到期核对" : w.state,
        w.result,
        w.observation && "本次只读 " + w.observation,
        w.due,
      ]
        .filter(Boolean)
        .join(" "),
    ),
    ...(r.overlap?.pairs ?? []).map(
      (pair) =>
        "合前核交叉影响 #" +
        pair.prs.join("/#") +
        " · 同改 " +
        pair.count +
        " 项" +
        (pair.status ? " 含状态页" : "") +
        (pair.source ? " 含源码" : ""),
    ),
    r.overlap?.unexamined.length
      ? "差异未核 #" + r.overlap.unexamined.join("/#")
      : null,
    pushHint(r.pushAdvice),
    r.merge
      ? "合入已有操作 " + r.merge.goal + " " + r.merge.status + "，查原结果"
      : r.order.length
        ? "交付顺序 " +
          r.order.join(" → ") +
          (r.ticket ? " · 本会话核当前票据" : " · 由排首项原主责复核")
        : "暂无已核就绪项",
  ];
  const { enabled, open } = r.improvement;
  const handled = open.filter((i) => i.status === "recorded").length;
  const critical = open.filter((x) => x.action === "stop");
  const repeat = open.filter((x) => x.recurrence || x.proofUnavailable);
  const focus = critical.length ? critical : repeat;
  lines.push(
    !enabled
      ? "改进采集暂停或未登记"
      : open.length
        ? "改进待核 " +
          open.length +
          " 条 · 其中已记处置 " +
          handled +
          " 条 · 疑似复发或缺原件 " +
          repeat.length +
          " 条"
        : null,
    ...focus
      .slice(0, 3)
      .map(
        (i) =>
          i.taskId +
          " " +
          i.kind +
          " " +
          (i.action === "stop"
            ? "保护现场，暂停相关试验"
            : i.proofUnavailable
              ? "核原回执"
              : "先核前次处理及复发原因"),
      ),
    focus.length > 3
      ? "其余重点 " + (focus.length - 3) + " 条查 --flow --read-only"
      : null,
    r.notice,
  );
  return lines.filter(Boolean).join("\n");
}

function pushHint(hint) {
  if (!hint) return;
  const next = {
    pending: "先核原操作、归属和终态。结果不明时不重复执行。",
    inspect: "上游或预览未核清，查原件。",
    dependencies: "有交叉改动或依赖，先核冲突和补验范围。",
    "review-upstream": "主线改了产品或工程输入，影响正确性时及时同步。",
    "review-checks": "主线改了交付规则，先核安全要求及回执兼容性。",
    refresh: "临近交付或需优先处置，核当前主线、预览和应补验范围。",
    combine:
      "先核交叉改动。无依赖或保全需要时，随下次实质更新一起推送，交付前核最新预览。",
  };
  return [
    hint.first && "先核 #" + hint.first + " 的交付进度",
    hint.repeat &&
      "本任务同候选换基线累计 " + hint.repeat + " 次，复核重复检查",
    next[hint.reason],
  ]
    .filter(Boolean)
    .join(" · ");
}
