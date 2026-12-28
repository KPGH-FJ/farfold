// Entry for a new or returning local Codex thread. No scheduler, network
// writes, background loops or model calls. GitHub reads precede the lock.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { check, pending, networkEvent } from "./task-events.mjs";
import {
  commonDir,
  intake,
  readDeliveryRemote,
  sameRepository,
} from "./task-intake.mjs";
import {
  command,
  probe,
  stoppedReview,
  transaction,
} from "./task-followup.mjs";
import {
  boardView,
  coordinate,
  FlowError,
  localActor,
} from "./task-coordination.mjs";
import { WriterBusy } from "./task-write-lock.mjs";
import { syncCategory } from "./delivery-scope.mjs";
import { brief, improvement } from "./task-flow-report.mjs";

const git = (...args) =>
  execFileSync(
    "git",
    [
      "--no-optional-locks",
      "--no-replace-objects",
      "-c",
      "core.fsmonitor=false",
      ...args,
    ],
    { encoding: "utf8", stdio: "pipe", timeout: 4000 },
  ).trimEnd();
// An interrupted commit may move HEAD past the last handoff. Never infer a
// fast-forward or equivalence from a branch name or a date.
function changedHead(from, to) {
  if (
    from === to ||
    ![from, to].every(
      (id) => typeof id === "string" && /^[0-9a-f]{40}$/.test(id),
    )
  )
    return null;
  try {
    git("merge-base", "--is-ancestor", from, to);
    const delta = git(
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-renames",
      "--no-abbrev",
      "--raw",
      "-z",
      from,
      to,
      "--",
    );
    return createHash("sha256")
      .update(from + "\0" + to + "\0" + delta)
      .digest("hex");
  } catch {
    return null;
  }
}
function observe(live) {
  if (live)
    try {
      return readDeliveryRemote();
    } catch {
      /* no partial queue */
    }
  return null;
}
function context(root, live) {
  const remote = observe(live);
  const { current = false, behind, head, summary, routes } = intake({ remote });
  return {
    ...localActor(root),
    head: head ?? git("rev-parse", "--verify", "HEAD"),
    behind,
    current,
    remote,
    summary,
    routes,
  };
}
export function deliveryContext(root, item, ticket) {
  if (!ticket || item?.kind !== "merge") return localActor(root);
  const ctx = context(root, true);
  if (
    !ctx.current ||
    ctx.head !== item.head ||
    ticket.pr !== item.pr ||
    ticket.head !== item.head
  )
    return ctx;
  const { base, head, preview, pr, run, attempt } = ticket;
  const input = {
    goal: item.goal,
    kind: "approval",
    platform: "github",
    base,
    head,
    preview,
    pr,
  };
  const now = new Date().toISOString();
  ctx.engineering =
    check(
      { ...input, kind: "ci", run, attempt },
      ctx.remote,
      now,
      undefined,
      12000,
    ) === "success";
  ctx.approved =
    ctx.engineering &&
    check(input, ctx.remote, now, undefined, 8000) === "approved";
  return ctx;
}

// File overlap is an early review prompt only. Missing objects, uncommitted
// changes and behavioural dependencies cannot be ruled out by a path diff.
export function overlaps(
  remote,
  read = (base, head) =>
    git(
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-renames",
      "--name-only",
      "-z",
      base + "..." + head,
      "--",
    )
      .split("\0")
      .filter(Boolean),
) {
  if (!remote) return null;
  const pulls = remote.prs.filter((p) => p.targetsMain);
  if (pulls.length > 12)
    return { unexamined: pulls.map((p) => p.number), pairs: [] };
  const seen = [],
    unexamined = [],
    pairs = [];
  for (const { number, head } of pulls) {
    try {
      const paths = new Set(read(remote.main, head));
      for (const prior of seen) {
        const shared = [...paths].filter((path) => prior.paths.has(path));
        if (shared.length)
          pairs.push({
            prs: [prior.number, number],
            count: shared.length,
            status: shared.includes("docs/status.md"),
            source: shared.some((p) => /^(src|src-tauri)\//.test(p)),
          });
      }
      seen.push({ number, paths });
    } catch {
      unexamined.push(number);
    }
  }
  return { unexamined, pairs };
}
function overview(state, ctx, view, registered, observeWait) {
  const work = (state.foreground ?? [])
    .filter((r) => ["claimed", "unknown"].includes(r.status))
    .map(({ id, tree, goal, kind, status, owner, pr, head, resources }) => ({
      id,
      here: tree ? tree === ctx.tree : null,
      goal,
      kind,
      status,
      owner,
      pr,
      head,
      resources,
    }));
  const jobs = new Map(state.jobs.map((job) => [job.id, job]));
  const waits = pending(state.jobs).map(
    ({ id, input, owner, result, state, targets }) => ({
      id,
      goal: input.goal,
      kind: input.kind,
      platform: input.platform,
      run: input.run,
      attempt: input.attempt,
      pr: input.pr,
      head: input.head,
      owner,
      state,
      result,
      due: input.due,
      targets,
      ...(observeWait &&
        networkEvent(input) &&
        !jobs.get(id).host &&
        ["waiting", "ready"].includes(state) && {
          observation: observeWait(jobs.get(id)),
        }),
      ...(input.kind === "deadline" &&
        Date.parse(input.due) <= ctx.now && { dueNow: true }),
    }),
  );
  return {
    actor: ctx.actor?.slice(0, 12) ?? null,
    registered,
    entryCurrent: ctx.current,
    behind: ctx.behind,
    main: ctx.remote?.main ?? null,
    head: ctx.head,
    checkedAt: ctx.remote?.checkedAt,
    pulls: ctx.remote?.prs.map(
      ({
        number,
        head,
        base,
        preview,
        draft,
        review,
        mergeState,
        targetsMain,
      }) => ({
        number,
        planned: ctx.routes?.some((r) => r.refs.includes(number)),
        head,
        base,
        preview,
        draft,
        review,
        mergeState,
        targetsMain,
      }),
    ),
    ...view,
    ...(ctx.history && {
      history: (state.coordination?.tasks ?? [])
        .filter((t) => ["done", "cancelled"].includes(t.phase))
        .map(({ goal, aliases, pr, head, phase, proof, merged, updated }) => ({
          goal,
          aliases,
          pr,
          head,
          phase,
          proof,
          merged,
          updated: new Date(updated).toISOString(),
        })),
    }),
    work,
    waits,
    usage:
      state.coordination?.tasks.reduce(
        (s, t) => ({
          entered: s.entered + 1,
          adoptions: s.adoptions + (t.adopted ?? 0),
          sameHeadNewBase: s.sameHeadNewBase + (t.rebased ?? 0),
        }),
        { entered: 0, adoptions: 0, sameHeadNewBase: 0 },
      ) ?? null,
    host: state.host?.active
      ? state.host.paused
        ? "paused"
        : "registered"
      : "unmanaged",
    notice:
      "原领取与专属事项跟原主责。登记不代表执行，排队不授权。未知结果不重发。",
  };
}
const remedies = {
  invalid: "核命令和字段，仅用任务代号。",
  schema: "协调记录版本或内容异常。保护原记录，禁止重置。",
  offline: "主线、受信入口或 GitHub 未核实。先只读查证。",
  identity: "缺少可区分会话的本机身份，保留只读。",
  follow: "已有主责或不同工作树，核原记录，勿抢占。",
  inspect: "先查原执行者、原件与实际结果。未确认不重复。",
  resource: "工作树或资源已占用，保留现场。",
  unplaced:
    "未定位旧领取所在树或在途集合已变。按 --flow --read-only --live 核实际归属。",
  unknown: "结果未知，核原回执。",
  stale: "输入、版次或任期变化，重新核对。",
  unauthorized: "核对本次委托和执行范围。",
  paused: "任务已暂停，恢复须有明确授权。",
  dedicated: "原会话专属或当前阶段不可移交。",
  evidence: "需要受限原件的摘要。",
  cycle: "依赖成环，保留独立工作。",
  host: "有受托事项，沿原主责复核。",
  busy: "写入暂忙，先核状态，不重放操作。",
};
export async function flowCommand(args) {
  try {
    const [action, flag] = args;
    const inspect = action === "--read-only" || action === "brief";
    if (
      ![1, 2].includes(args.length) ||
      (args.length === 2 && flag !== "--live") ||
      ![
        "--read-only",
        "brief",
        "enter",
        "sync",
        "update",
        "adopt",
        "release",
      ].includes(action) ||
      !sameRepository()
    )
      throw new FlowError("invalid");
    const data =
      inspect || action === "sync" ? {} : JSON.parse(readFileSync(0, "utf8"));
    const root = commonDir(process.cwd());
    const ctx = context(root, flag === "--live");
    ctx.history = action === "--read-only";
    if (action === "adopt" && data.stopped !== undefined) {
      try {
        ctx.stopped = await stoppedReview(root, data.stopped);
        ctx.diff = changedHead(ctx.stopped.head, ctx.head);
      } catch {
        throw new FlowError("evidence");
      }
    }
    // A closed pull or a copied merge id does not prove integration. Check
    // the approved head in the expected position on the observed main line.
    if (
      action === "update" &&
      data.phase === "done" &&
      data.merge !== undefined
    ) {
      try {
        if (
          !ctx.current ||
          typeof data.merge !== "string" ||
          !/^[0-9a-f]{40}$/.test(data.merge)
        )
          throw new Error();
        const distance = git(
          "rev-list",
          "--count",
          "--first-parent",
          data.merge + ".." + ctx.remote.main,
        );
        if (
          !/^\d+$/.test(distance) ||
          git("rev-parse", "--verify", ctx.remote.main + "~" + distance) !==
            data.merge
        )
          throw new Error();
        const parents = git("show", "-s", "--format=%P", data.merge).split(" ");
        ctx.integrated = parents.length === 2 && parents[1] === ctx.head;
      } catch {
        throw new FlowError("inspect");
      }
    }
    const observeWait =
      inspect && ctx.remote ? await probe(root, ctx.remote) : undefined;
    const result = await transaction(
      root,
      inspect ? "inspect" : "write",
      (state, registered) => {
        ctx.now = Date.now();
        if (
          !inspect &&
          (!ctx.head || ctx.head !== git("rev-parse", "--verify", "HEAD"))
        )
          throw new FlowError("stale");
        const view = inspect
          ? boardView(state, ctx)
          : coordinate(state, ctx, action, data);
        return overview(state, ctx, view, registered, observeWait);
      },
      !inspect ? () => transaction(root, "inspect", () => {}) : undefined,
    );
    if (inspect) {
      if (ctx.history)
        for (const t of result.tasks) {
          if (t.here && t.head !== ctx.head)
            t.diffSha256 = changedHead(t.head, ctx.head);
        }
      result.context = ctx.summary;
      result.overlap = overlaps(ctx.remote);
      const { process: metrics, issues, enabled } = await command(root, "show");
      result.improvement = improvement(issues, metrics, enabled);
    }
    // Reuse the read-only overlap view. Sync must not start another pass
    // over every PR merely to issue a pre-push hint.
    if (inspect || action === "sync") result.pushAdvice = pushAdvice(result);
    console.log(action === "brief" ? brief(result) : JSON.stringify(result));
  } catch (error) {
    const status =
      error instanceof FlowError
        ? error.message
        : error instanceof WriterBusy
          ? "busy"
          : "error";
    console.error(
      JSON.stringify({
        status,
        message:
          remedies[status] ??
          "核对同库入口和本机登记。先只读查原任务，勿重置或重放。",
      }),
    );
    process.exitCode = 1;
  }
}

function upstreamPaths(main, head) {
  const fork = git("merge-base", "--all", main, head);
  if (!/^[a-f0-9]{40}$/.test(fork)) throw Error();
  const changed = (to) =>
    git(
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-relative",
      "--ignore-submodules=none",
      "--no-renames",
      "--name-only",
      "-z",
      fork,
      to,
      "--",
    )
      .split("\0")
      .filter(Boolean);
  return { upstream: changed(main), local: changed(head) };
}

// Consult the current owner, order and local objects without requesting,
// mutating or postponing a delivery turn. Never send names or paths upstream.
export function pushAdvice(r, read = upstreamPaths) {
  if (!r.entryCurrent || !r.registered || !r.main || !r.head) return;
  const owner = r.tasks.find((t) => t.mine && t.here && t.head === r.head);
  if (!owner || !["working", "verify", "ready"].includes(owner.phase)) return;
  if (
    r.merge?.status === "unknown" ||
    r.merge?.goal === owner.goal ||
    ["unknown", "inspect", "host", "check-main"].includes(owner.decision) ||
    r.work?.some(
      (w) =>
        (w.goal === owner.goal || (owner.pr && w.pr === owner.pr)) &&
        (w.status === "unknown" || !["develop", "verify"].includes(w.kind)),
    )
  )
    return { reason: "pending" };
  if (["preview", "changed", "unconfirmed"].includes(owner.decision))
    return { reason: "inspect" };
  const pr =
    owner.pr && r.pulls?.find((p) => p.number === owner.pr && p.targetsMain);
  const next = r.merge?.goal ?? r.order[0];
  const prior =
    next && next !== owner.goal && r.tasks.find((t) => t.goal === next);
  const competing =
    prior?.pr ??
    (!next && owner.route === "system" ? r.productFirst : undefined);
  const changed = !!r.behind;
  const conflict =
    pr?.mergeState === "DIRTY" ||
    owner.shared.length > 0 ||
    owner.decision === "dependency" ||
    r.overlap?.pairs.some((pair) => pair.prs.includes(owner.pr));
  const repeat = owner.sameHeadNewBase >= 2;
  if (!changed && !competing && !conflict && !repeat) return;
  const facts = {
    ...(competing ? { first: competing } : {}),
    ...(repeat ? { repeat: owner.sameHeadNewBase } : {}),
  };
  if (
    owner.pr &&
    (!pr ||
      pr.head !== owner.head ||
      (!pr.preview && pr.mergeState !== "DIRTY") ||
      r.overlap?.unexamined.includes(owner.pr))
  )
    return { ...facts, reason: "inspect" };
  if (conflict) return { ...facts, reason: "dependencies" };
  if (changed) {
    try {
      const { upstream, local } = read(r.main, r.head);
      const own = new Set(local);
      if (upstream.some((p) => own.has(p)))
        return { ...facts, reason: "dependencies" };
      const reason = syncCategory(upstream);
      if (["review-upstream", "review-checks"].includes(reason))
        return { ...facts, reason };
    } catch {
      return { ...facts, reason: "inspect" };
    }
  }
  if (
    owner.route === "incident" ||
    (!competing && ["verify", "ready"].includes(owner.phase))
  )
    return { ...facts, reason: "refresh" };
  return { ...facts, reason: "combine" };
}
