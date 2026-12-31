// Coordination belongs to the common Git directory, not to a particular chat.
// The lease only orders work. An execution claim never expires with the lease.
import { canonicalJson } from "./acceptance-receipts.mjs";
import { createHash } from "node:crypto";
import { previewMatches } from "./delivery-attempt.mjs";
import { checkoutId } from "./task-closeout.mjs";
import { reservations } from "./task-host-scope.mjs";
import { identity, pending, register } from "./task-events.mjs";

const leaseMs = 5 * 60_000;
const code = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const digest = /^[0-9a-f]{64}$/;
const commit = /^[0-9a-f]{40}$/;
const routes = ["incident", "fix", "feature", "explore", "system"];
const phases = [
  "working",
  "verify",
  "wait",
  "ready",
  "handoff",
  "unknown",
  "pause",
  "done",
  "cancelled",
];
const blocks = [
  "quota",
  "approval",
  "device",
  "ci",
  "review",
  "external",
  "dependency",
  "evidence",
  "resource",
  "decision",
];
const closed = (t) => ["done", "cancelled"].includes(t.phase);
const busy = (r) => ["unknown", "claimed"].includes(r.status);
const running = (t) => ["working", "verify", "ready"].includes(t.phase);
function identifies(t, goal) {
  if (typeof goal !== "string") return false;
  const id = goal.toUpperCase();
  return t.goal?.toUpperCase() === id || !!t.aliases?.includes(id);
}
const same = (a, b) =>
  identifies(a, b.goal) || identifies(b, a.goal) || (!!a.pr && a.pr === b.pr);
const missing = (t, b) =>
  t.needs.some(
    (goal) =>
      !b.tasks.some((row) => identifies(row, goal) && row.phase === "done"),
  );
const valid = (pattern, s) => typeof s === "string" && pattern.test(s);
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const names = (xs) =>
  Array.isArray(xs) &&
  xs.length <= 32 &&
  new Set(xs).size === xs.length &&
  xs.every((x) => valid(code, x));
function requireState(ok, status = "invalid") {
  if (!ok) throw new FlowError(status);
}
export class FlowError extends Error {}
function fields(data, keys) {
  requireState(
    data &&
      Object.getPrototypeOf(data) === Object.prototype &&
      Object.keys(data).every((k) => keys.includes(k)),
  );
}
function board(state) {
  const b = state.coordination ?? { version: 1, epoch: 0, tasks: [] };
  requireState(
    b.version === 1 &&
      Number.isSafeInteger(b.epoch) &&
      b.epoch >= 0 &&
      Array.isArray(b.tasks),
    "schema",
  );
  const goals = new Set(),
    prs = new Set();
  for (const t of b.tasks) {
    requireState(
      valid(code, t.goal) &&
        !goals.has(t.goal.toUpperCase()) &&
        names(t.aliases ?? []) &&
        valid(/^[a-f0-9]{32}$/, t.actor) &&
        valid(digest, t.tree) &&
        valid(commit, t.head) &&
        positive(t.rev) &&
        typeof t.dedicated === "boolean" &&
        (t.watch === undefined || valid(digest, t.watch)) &&
        (t.phase !== "handoff" || valid(digest, t.proof)) &&
        routes.includes(t.route) &&
        phases.includes(t.phase) &&
        names(t.needs) &&
        names(t.areas) &&
        Number.isSafeInteger(t.updated) &&
        (t.pr === undefined || positive(t.pr)) &&
        (!t.pr || closed(t) || !prs.has(t.pr)) &&
        (t.phase !== "ready" ||
          (t.pr &&
            valid(digest, t.proof) &&
            valid(commit, t.base) &&
            valid(commit, t.preview) &&
            positive(t.run) &&
            positive(t.attempt))),
      "schema",
    );
    goals.add(t.goal.toUpperCase());
    if (t.pr && !closed(t)) prs.add(t.pr);
  }
  if (b.lease)
    requireState(
      valid(/^[a-f0-9]{32}$/, b.lease.actor) &&
        positive(b.epoch) &&
        Number.isSafeInteger(b.lease.until),
      "schema",
    );
  return b;
}
function lease(b, ctx) {
  const left = b.lease?.until - ctx.now;
  return left > 0 && left <= leaseMs ? b.lease : null;
}
function live(ctx) {
  return (
    ctx.current === true &&
    ctx.remote?.partial === false &&
    valid(commit, ctx.remote.main)
  );
}
function occupied(state, t) {
  return state.foreground?.find((row) => busy(row) && same(t, row));
}
// Older foreground rows have no checkout identity. Bind the operator's
// cross-tree check to the open set, without exposing the claim handles.
function unplaced(state) {
  const legacy = (state.foreground ?? []).filter(
    (r) => busy(r) && !valid(digest, r.tree),
  );
  if (!legacy.length) return;
  return createHash("sha256")
    .update(
      JSON.stringify(
        legacy.map((r) => [
          r.id,
          r.stamp,
          r.goal,
          r.kind,
          r.owner,
          r.head,
          r.revision,
          r.status,
          r.resources,
          r.claim,
        ]),
      ),
    )
    .digest("hex");
}
function freeCheckout(state, ctx, data) {
  requireState(
    !state.foreground?.some((r) => busy(r) && r.tree === ctx.tree),
    "resource",
  );
  requireState(unplaced(state) === data.reviewed, "unplaced");
}
function waitsFor(state, t) {
  return pending(state.jobs).filter(
    (job) =>
      same(t, job.input) || job.targets?.some((x) => identifies(t, x.goal)),
  );
}
function external(state, t) {
  const blocked = reservations(state);
  return (
    blocked(t) ||
    t.aliases?.some((goal) => blocked({ goal })) ||
    t.needs?.some((goal) => blocked({ goal })) ||
    occupied(state, t) ||
    waitsFor(state, t).length > 0
  );
}
// The live snapshot already carries these fields. A matching PR number
// alone does not show that our candidate reached main.
function matchingMerge(t, ctx) {
  const pr = ctx.remote.recent?.find((p) => p.number === t.pr);
  if (
    pr?.state === "MERGED" &&
    pr.baseRefName === "main" &&
    pr.headRefOid === t.head &&
    valid(commit, pr.mergeCommit?.oid)
  )
    return pr.mergeCommit.oid;
}
function status(t, b, state, ctx, held) {
  if (closed(t)) return t.phase;
  const entries = state.foreground ?? [];
  if (
    entries.some(
      (r) => r !== held && busy(r) && same(t, r) && r.status === "unknown",
    )
  )
    return "unknown";
  if (!running(t)) return t.phase;
  if (t.actor === ctx.actor && t.tree === ctx.tree && t.head !== ctx.head)
    return "changed";
  if (reservations(state)(t)) return "host";
  if (entries.some((r) => r !== held && busy(r) && same(t, r)))
    return "in-flight";
  if (
    waitsFor(state, t).some(
      (w) =>
        t.phase === "ready" ||
        ["claimed", "unverified"].includes(w.state) ||
        w.result === "unknown",
    )
  )
    return "inspect";
  if (missing(t, b)) return "dependency";
  if (!t.pr) return t.phase;
  if (!live(ctx)) return "unconfirmed";
  const pr = ctx.remote.prs.find((p) => p.number === t.pr);
  if (!pr) return matchingMerge(t, ctx) ? "check-main" : "inspect";
  if (!pr.targetsMain || pr.head !== t.head) return "changed";
  if (!previewMatches(pr) || pr.base !== ctx.remote.main) return "preview";
  if (t.phase !== "ready") return t.phase;
  if (t.base !== pr.base || t.preview !== pr.preview) return "revalidate";
  if (pr.draft) return "draft";
  if (pr.review !== "APPROVED") return "approval";
  if (pr.mergeState !== "CLEAN") return "checks";
  if (t.updated > ctx.now || ctx.now - t.updated >= leaseMs) return "refresh";
  return "ready";
}
const priority = (t) =>
  t.route === "incident" ? 0 : t.route === "system" ? 2 : 1;
function project(b, state, ctx, held) {
  const rows = b.tasks.filter((t) => !closed(t));
  const states = new Map(rows.map((t) => [t, status(t, b, state, ctx, held)]));
  // Don't land tooling between an active product review and its delivery.
  // Do not let a blocked product hold up the tool it depends upon. An
  // unclassified PR prompts a review, never a reservation or assignment.
  const legacyReview = ctx.remote?.prs.find(
    (pr) =>
      pr.targetsMain &&
      !pr.draft &&
      previewMatches(pr) &&
      pr.review === "APPROVED" &&
      pr.mergeState === "CLEAN" &&
      !rows.some((t) => t.pr === pr.number) &&
      ctx.routes?.some((r) => r.refs.includes(pr.number)),
  );
  const productReview =
    legacyReview ||
    rows.find((t) => {
      if (t.route === "system" || !t.pr || missing(t, b)) return false;
      const pr = ctx.remote?.prs.find((p) => p.number === t.pr);
      if (!pr?.targetsMain || pr.draft || pr.head !== t.head) return false;
      return (
        ["verify", "ready"].includes(t.phase) ||
        ["approval", "review"].includes(t.block) ||
        (running(t) && (t.route === "incident" || pr.review === "APPROVED"))
      );
    });
  if (productReview)
    for (const t of rows)
      if (t.route === "system" && states.get(t) === "ready")
        states.set(t, "product-first");
  const order = rows
    .filter((t) => states.get(t) === "ready")
    .sort((a, b) => priority(a) - priority(b) || a.pr - b.pr);
  const inFlight = state.foreground?.find(
    (row) => row !== held && row.kind === "merge" && busy(row),
  );
  return {
    states,
    order,
    inFlight,
    productFirst: legacyReview?.number ?? productReview?.pr,
  };
}
function ticket(b, t, ctx) {
  if (
    !t ||
    ctx.behind ||
    lease(b, ctx)?.actor !== ctx.actor ||
    t.actor !== ctx.actor ||
    t.tree !== ctx.tree ||
    t.head !== ctx.head
  )
    return null;
  return {
    epoch: b.epoch,
    rev: t.rev,
    base: t.base,
    preview: t.preview,
    head: t.head,
    pr: t.pr,
    goal: t.goal,
    run: t.run,
    attempt: t.attempt,
  };
}
export function boardView(state, ctx) {
  const b = board(state);
  const leader = lease(b, ctx);
  const { states, order, inFlight, productFirst } = project(b, state, ctx);
  return {
    unplaced: unplaced(state),
    leader: leader
      ? {
          epoch: b.epoch,
          mine: leader.actor === ctx.actor,
          owner: leader.actor.slice(0, 12),
          until: new Date(leader.until).toISOString(),
        }
      : null,
    tasks: [...states].map(([t, decision]) => ({
      goal: t.goal,
      aliases: t.aliases,
      route: t.route,
      dedicated: t.dedicated,
      watch: t.watch,
      entry: t.entry,
      changedEntry: live(ctx) && t.entry !== ctx.remote.main,
      ...(t.rebased && { sameHeadNewBase: t.rebased }),
      owner: t.actor.slice(0, 12),
      mine: t.actor === ctx.actor,
      here: t.tree === ctx.tree,
      rev: t.rev,
      head: t.head,
      pr: t.pr,
      phase: t.phase,
      block: t.block,
      needs: t.needs,
      areas: t.areas,
      shared: [...states.keys()]
        .filter((s) => s !== t && s.areas.some((a) => t.areas.includes(a)))
        .map((s) => s.goal),
      decision,
      ...(decision === "check-main" && {
        mergeCandidate: matchingMerge(t, ctx),
      }),
      proof: t.proof,
      updated: new Date(t.updated).toISOString(),
    })),
    ...(productFirst && { productFirst }),
    order: order.map((t) => t.goal),
    merge: inFlight ? { goal: inFlight.goal, status: inFlight.status } : null,
    ticket: inFlight ? null : ticket(b, order[0], ctx),
  };
}

// Election happens at a useful checkpoint, never on a timer. A newly ready
// owner can take the delivery turn immediately. A sleeping owner is skipped
// after the same short interval, but retains all work and unresolved actions.
function elect(b, state, ctx) {
  const { order, inFlight } = project(b, state, ctx);
  const current = lease(b, ctx);
  const available = b.tasks.some((t) => t.actor === ctx.actor && running(t));
  const takeTurn = !inFlight && order[0]?.actor === ctx.actor;
  if (!available || !live(ctx)) {
    if (current?.actor === ctx.actor && !available) delete b.lease;
    return;
  }
  if (current && current.actor !== ctx.actor && !takeTurn) return;
  if (current?.actor !== ctx.actor) {
    requireState(positive(b.epoch + 1), "schema");
    b.epoch++;
  }
  b.lease = { actor: ctx.actor, until: ctx.now + leaseMs };
}
function bindPr(b, t, pr, ctx, state) {
  if (pr === undefined) return;
  requireState(positive(pr) && (!t.pr || pr === t.pr));
  requireState(
    !b.tasks.some((row) => row !== t && !closed(row) && row.pr === pr),
    "follow",
  );
  requireState(
    ctx.remote.prs.some(
      (p) => p.number === pr && p.targetsMain && p.head === ctx.head,
    ),
    "stale",
  );
  if (!t.pr) {
    const aliasSet = new Set(t.aliases);
    for (const r of ctx.routes ?? []) {
      if (!r.refs.includes(pr)) continue;
      for (const id of r.ids) {
        requireState(
          !b.tasks.some(
            (row) => row !== t && !closed(row) && identifies(row, id),
          ),
          "follow",
        );
        if (id !== t.goal.toUpperCase()) aliasSet.add(id);
      }
    }
    t.aliases = [...aliasSet];
    requireState(!external(state, { ...t, pr }), "follow");
    t.pr = pr;
  }
}
// Only an observation explicitly linked by its writer can follow the task.
// Keep its stable role, event, scope and claim protocol. Legacy, hosted,
// shared or already-claimed observations cannot be turned into portable ones.
function waitOwner(t) {
  return (
    "flow-" +
    createHash("sha256")
      .update(t.tree + "\0" + t.goal)
      .digest("hex")
      .slice(0, 24)
  );
}
function linkedWait(state, t, ctx, resume = false) {
  const waits = waitsFor(state, t);
  if (!waits.length) return;
  const job = state.jobs.find((j) => j.id === t.watch);
  const input = job?.input;
  requireState(
    !t.dedicated &&
      t.head === ctx.head &&
      waits.length === 1 &&
      waits[0].id === t.watch &&
      job?.owner === waitOwner(t) &&
      !job.host &&
      !job.references?.length &&
      ((!job.claim && ["waiting", "ready"].includes(job.state)) ||
        (resume && ["claimed", "unverified"].includes(job.state))) &&
      job.result !== "unknown" &&
      ["ci", "review"].includes(input.kind) &&
      input.goal === t.goal &&
      input.head === t.head &&
      input.pr === t.pr &&
      identity(input) === t.watch,
    "inspect",
  );
  return input.kind;
}
function ensureIdle(state, t, transfer) {
  requireState(!occupied(state, t), "inspect");
  if (transfer) return linkedWait(state, t, transfer);
  requireState(!waitsFor(state, t).length, "inspect");
}
function enter(b, state, ctx, data) {
  requireState(!ctx.behind, "stale");
  fields(data, [
    "goal",
    "route",
    "needs",
    "areas",
    "pr",
    "authorized",
    "dedicated",
    "reviewed",
  ]);
  const {
    goal,
    route = "fix",
    needs = [],
    areas = [],
    dedicated = false,
  } = data;
  requireState(data.authorized === true, "unauthorized");
  requireState(
    valid(code, goal) &&
      routes.includes(route) &&
      names(needs) &&
      names(areas) &&
      !needs.includes(goal) &&
      typeof dedicated === "boolean",
  );
  requireState(!b.tasks.some((t) => identifies(t, goal)), "follow");
  const related =
    ctx.routes?.filter((r) => r.ids.includes(goal.toUpperCase())) ?? [];
  for (const { ids, refs } of related) {
    requireState(!refs.length || refs.includes(data.pr), "follow");
    // A different label for the same active plan must not mask its writer.
    for (const id of ids)
      requireState(
        !external(state, { goal: id }) &&
          !b.tasks.some((t) => !closed(t) && t.goal.toUpperCase() === id),
        "follow",
      );
  }
  requireState(
    !b.tasks.some((t) => t.tree === ctx.tree && !closed(t)),
    "resource",
  );
  const t = {
    goal,
    aliases: [...new Set(related.flatMap((r) => r.ids))].filter(
      (id) => id !== goal.toUpperCase(),
    ),
    route,
    needs,
    areas,
    dedicated,
    actor: ctx.actor,
    tree: ctx.tree,
    head: ctx.head,
    rev: 1,
    phase: "working",
    updated: ctx.now,
    opened: ctx.now,
  };
  requireState(!external(state, t), "follow");
  bindPr(b, t, data.pr, ctx, state);
  freeCheckout(state, ctx, data);
  checkDependencies(b, t);
  b.tasks.push(t);
}
function checkDependencies(b, t) {
  const seen = new Set();
  function visit(id) {
    requireState(!identifies(t, id), "cycle");
    if (seen.has(id)) return;
    seen.add(id);
    b.tasks.find((row) => identifies(row, id))?.needs.forEach(visit);
  }
  t.needs.forEach(visit);
}

function update(b, state, ctx, t, data) {
  fields(data, [
    "goal",
    "rev",
    "phase",
    "pr",
    "block",
    "proof",
    "authorized",
    "resolved",
    "preflight",
    "verified",
    "merge",
    "watch",
  ]);
  const { phase, block, proof } = data;
  requireState(t.actor === ctx.actor && t.tree === ctx.tree, "follow");
  requireState(
    phases.includes(phase) &&
      (phase === "wait" ? blocks.includes(block) : block === undefined),
  );
  requireState(proof === undefined || valid(digest, proof));
  if (t.watch && !waitsFor(state, t).some((j) => j.id === t.watch))
    delete t.watch;
  if (t.phase === "pause" && phase !== "pause")
    requireState(data.authorized === true, "paused");
  // Only the same operator may return to review an existing observation.
  // This changes no claim. Recovery still checks current evidence in full.
  const resumeWait =
    t.watch && phase === "wait" && ["pause", "unknown"].includes(t.phase);
  if (resumeWait)
    requireState(
      live(ctx) && !occupied(state, t) && !reservations(state)(t),
      "inspect",
    );
  if (t.watch)
    requireState(
      ["pause", "unknown", "handoff"].includes(phase) ||
        (phase === "wait" && linkedWait(state, t, ctx, resumeWait) === block),
      "inspect",
    );
  if (t.phase === "unknown" && phase !== "unknown") {
    requireState(
      data.authorized === true && valid(digest, data.resolved),
      "unknown",
    );
    if (!resumeWait) ensureIdle(state, t);
    t.resolved = data.resolved;
  }
  if (["done", "cancelled", "handoff", "ready"].includes(phase)) {
    requireState(phase === "ready" || valid(digest, proof), "evidence");
    ensureIdle(state, t, phase === "handoff" ? ctx : null);
  }
  if (phase === "handoff") requireState(!t.dedicated, "dedicated");
  if (phase === "done") requireState(!missing(t, b), "inspect");
  bindPr(b, t, data.pr, ctx, state);
  if (data.pr !== undefined) checkDependencies(b, t);
  if (data.watch !== undefined) {
    // Publish both or neither. A crash must never orphan an observation.
    const input = data.watch;
    const pr = ctx.remote?.prs.find((p) => p.number === t.pr);
    requireState(
      live(ctx) &&
        !t.dedicated &&
        !t.watch &&
        phase === "wait" &&
        ["ci", "review"].includes(block) &&
        input?.kind === block &&
        input.goal === t.goal &&
        input.pr === t.pr &&
        pr?.targetsMain &&
        previewMatches(pr) &&
        pr.head === ctx.head &&
        t.head === ctx.head &&
        input.head === t.head &&
        input.base === ctx.remote.main &&
        input.preview === pr.preview,
      "inspect",
    );
    ensureIdle(state, t);
    requireState(!reservations(state)(input), "host");
    try {
      const before = state.jobs.length;
      const job = register(
        state.jobs,
        input,
        waitOwner(t),
        new Date(ctx.now).toISOString(),
      );
      requireState(state.jobs.length === before + 1, "inspect");
      job.observerCompatible = true;
      t.watch = job.id;
    } catch {
      throw new FlowError("inspect");
    }
  }
  if (phase === "ready") {
    const pr = ctx.remote.prs.find((p) => p.number === t.pr);
    requireState(
      pr?.targetsMain &&
        pr.head === ctx.head &&
        pr.base === ctx.remote.main &&
        previewMatches(pr),
      "stale",
    );
    // Use the existing delivery-pr result. A local record alone never grants
    // permission. Re-read the same CI attempt and owner decision at execution.
    const p = data.preflight;
    requireState(
      !ctx.behind &&
        p?.pr === t.pr &&
        p.head === pr.head &&
        p.base === pr.base &&
        p.testedMerge === pr.preview,
      "stale",
    );
    requireState(
      data.verified === true &&
        proof === undefined &&
        p.decision === "manual-verification-required" &&
        p.branchProtected === true &&
        p.check === "Farfold delivery check" &&
        positive(p.engineeringRunId) &&
        positive(p.engineeringRunAttempt) &&
        Date.parse(p.checkedAt) <= ctx.now,
      "evidence",
    );
    if (t.base && t.base !== pr.base && t.reviewedHead === pr.head)
      t.rebased = (t.rebased ?? 0) + 1;
    t.reviewedHead = pr.head;
    t.run = p.engineeringRunId;
    t.attempt = p.engineeringRunAttempt;
    t.proof = createHash("sha256").update(canonicalJson(p)).digest("hex");
    t.base = pr.base;
    t.preview = pr.preview;
  }
  if (phase === "done" && t.pr) {
    const merged = matchingMerge(t, ctx);
    requireState(
      ctx.integrated === true &&
        t.head === ctx.head &&
        merged !== undefined &&
        merged === data.merge,
      "inspect",
    );
    t.merged = merged;
  }
  if (phase === "cancelled")
    requireState(data.authorized === true, "unauthorized");
  if (phase !== "ready" && (t.head !== ctx.head || proof !== undefined))
    delete t.proof;
  if (proof) t.proof = proof;
  if (block) t.block = block;
  else delete t.block;
  t.phase = phase;
}
export function coordinate(state, ctx, action, data = {}) {
  const saved = state;
  state = { ...saved };
  if (data?.watch !== undefined) state.jobs = structuredClone(saved.jobs);
  requireState(
    valid(/^[a-f0-9]{32}$/, ctx.actor) &&
      valid(digest, ctx.tree) &&
      valid(commit, ctx.head) &&
      positive(ctx.now),
    "identity",
  );
  const b = structuredClone(board(state));
  const safeStop =
    action === "update" && ["wait", "pause", "unknown"].includes(data.phase);
  requireState(live(ctx) || safeStop, "offline");
  if (action === "enter") enter(b, state, ctx, data);
  else if (action === "release") {
    fields(data, ["epoch"]);
    requireState(
      lease(b, ctx)?.actor === ctx.actor && data.epoch === b.epoch,
      "stale",
    );
    delete b.lease;
  } else if (action === "sync") {
    fields(data, []);
    requireState(
      b.tasks.some((t) => t.actor === ctx.actor && !closed(t)),
      "follow",
    );
    for (const t of b.tasks)
      if (
        t.actor === ctx.actor &&
        t.tree === ctx.tree &&
        t.head === ctx.head &&
        t.phase === "ready" &&
        !ctx.behind
      )
        t.updated = ctx.now;
  } else {
    const t = b.tasks.find((task) => task.goal === data.goal);
    requireState(t && !closed(t) && t.rev === data.rev, "stale");
    if (!safeStop) requireState(!reservations(state)(t), "host");
    if (action === "adopt") {
      fields(data, ["goal", "rev", "authorized", "stopped", "reviewed"]);
      requireState(
        data.authorized === true && t.tree === ctx.tree,
        "unauthorized",
      );
      requireState(
        !t.dedicated &&
          ["handoff", "working", "verify", "wait", "ready"].includes(t.phase),
        "dedicated",
      );
      if (t.head !== ctx.head)
        requireState(
          t.phase !== "handoff" &&
            valid(digest, ctx.diff) &&
            ctx.stopped?.currentHead === ctx.head &&
            ctx.stopped.diffSha256 === ctx.diff,
          "stale",
        );
      if (t.phase !== "handoff") {
        const r = ctx.stopped;
        requireState(
          valid(digest, data.stopped) &&
            ctx.now - t.updated >= leaseMs &&
            lease(b, ctx)?.actor !== t.actor,
          "inspect",
        );
        requireState(
          r?.goal === t.goal &&
            r.rev === t.rev &&
            r.owner === t.actor.slice(0, 12) &&
            r.head === t.head &&
            r.stopped === true &&
            r.noWriter === true &&
            r.noPendingOperation === true &&
            r.resumeAllowed === true &&
            valid(digest, r.sourceSha256) &&
            Date.parse(r.observedAt) >= t.updated &&
            Date.parse(r.observedAt) <= ctx.now &&
            ctx.now - Date.parse(r.observedAt) < leaseMs,
          "evidence",
        );
      }
      requireState(
        !b.tasks.some(
          (row) =>
            row !== t &&
            !closed(row) &&
            row.tree === t.tree &&
            row.actor !== ctx.actor,
        ),
        "resource",
      );
      const watch = ensureIdle(state, t, ctx);
      freeCheckout(state, ctx, data);
      requireState(t.actor !== ctx.actor, "follow");
      t.actor = ctx.actor;
      t.adopted = (t.adopted ?? 0) + 1;
      if (t.phase === "ready" || t.head !== ctx.head) delete t.proof;
      t.phase = watch ? "wait" : "working";
      if (data.stopped) t.stopped = data.stopped;
      if (watch) t.block = watch;
      else {
        delete t.block;
        delete t.watch;
      }
    } else {
      requireState(action === "update");
      update(b, state, ctx, t, data);
    }
    t.rev++;
    t.updated = ctx.now;
    t.head = ctx.head;
  }
  if (action !== "release") {
    // Only a successful use of this entry by the original checkout counts
    // as adoption. Viewing the board from elsewhere is not adoption.
    if (live(ctx))
      for (const t of b.tasks) {
        if (
          t.actor === ctx.actor &&
          t.tree === ctx.tree &&
          !closed(t) &&
          t.head === ctx.head
        )
          t.entry = ctx.remote.main;
      }
    elect(b, state, ctx);
  }
  state.coordination = b;
  const view = boardView(state, ctx);
  saved.coordination = b;
  saved.jobs = state.jobs;
  return view;
}

export function canWithdraw(state, item, ctx) {
  if (!state.coordination) return true;
  return board(state)
    .tasks.filter(
      (t) => same(t, item) || (t.watch && item.waits?.includes(t.watch)),
    )
    .every(
      (t) =>
        t.actor === ctx.actor &&
        t.tree === ctx.tree &&
        !closed(t) &&
        t.phase !== "handoff",
    );
}

// Called inside the existing foreground transaction, including on the final
// check. The work claim and its receipt remain the sole execution record.
export function guardWork(state, item, ctx = {}, given, held) {
  if (held?.tree && held.tree !== ctx.tree) return "follow";
  if (!state.coordination) return given || held?.turn ? "stale" : undefined;
  const b = board(state);
  const matches = b.tasks.filter((t) => same(t, item));
  if (!matches.length) {
    const here = b.tasks.find((t) => !closed(t) && t.tree === ctx.tree);
    if (here && here.actor !== ctx.actor) return "resource";
    if (given || held?.turn || here) return "coordination";
    return;
  }
  const t = matches.find((row) => row.goal === item.goal);
  if (
    !t ||
    t.actor !== ctx.actor ||
    t.tree !== ctx.tree ||
    (item.pr && item.pr !== t.pr)
  )
    return "follow";
  if (closed(t) || !running(t)) return "paused";
  if (t.head !== item.head) return "stale";
  if (
    waitsFor(state, t).some(
      (w) => w.state === "unverified" || w.result === "unknown",
    )
  )
    return "inspect";
  if (!["develop", "explore"].includes(item.kind) && missing(t, b))
    return "wait";
  if (
    state.foreground?.some(
      (r) => r !== held && same(t, r) && r.status === "unknown",
    )
  )
    return "unknown";
  if (item.kind !== "merge") return;
  if (
    state.foreground?.some(
      (r) => r.kind === "merge" && same(r, t) && r.status === "done",
    )
  )
    return "inspect";
  if (ctx.advisory) return "coordination";
  if (ctx.behind) return "stale";
  const { order, inFlight } = project(b, state, ctx, held);
  if (inFlight) return "resource";
  const expected = ticket(b, order[0], ctx);
  if (
    !expected ||
    order[0] !== t ||
    t.pr !== item.pr ||
    !given ||
    (held && held.turn !== turnKey(given)) ||
    !Object.keys(expected).every((k) => given[k] === expected[k])
  )
    return "stale";
  if (ctx.approved !== true || ctx.engineering !== true) return "approval";
}

export function turnKey(ticket) {
  const { epoch, rev, base, preview, head, pr, goal, run, attempt } = ticket;
  return createHash("sha256")
    .update(
      JSON.stringify([epoch, rev, base, preview, head, pr, goal, run, attempt]),
    )
    .digest("hex");
}

export function sessionActor(root, thread) {
  if (!valid(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i, thread))
    return null;
  return createHash("sha256")
    .update(root + "\0" + thread)
    .digest("hex")
    .slice(0, 32);
}

// Host identity only distinguishes local threads. Never persist or display it.
export function localActor(root) {
  return {
    actor: sessionActor(root, process.env.CODEX_THREAD_ID),
    tree: checkoutId(process.cwd()),
  };
}
