// The foreground lead decides equivalence and supplies only scoped references.
// This is a guard on the original cursor, not an executor or permission source.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { canonicalJson } from "./acceptance-receipts.mjs";
import { reservations } from "./task-host-scope.mjs";
import { WriterBusy } from "./task-write-lock.mjs";
import { transaction, capture } from "./task-followup.mjs";
import { commonDir, sameRepository } from "./task-intake.mjs";
import { transition, identity } from "./task-events.mjs";
import {
  guardWork,
  turnKey,
  localActor,
  canWithdraw,
} from "./task-coordination.mjs";

const code = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/;
const priorities = ["risk", "delivery", "usage", "other"];
const states = [
  "new",
  "covered",
  "partial",
  "verification",
  "unknown",
  "owned",
];
const kinds = [
  "develop",
  "explore",
  "verify",
  "push",
  "build",
  "rerun",
  "install",
  "send",
  "merge",
];
const active = (row) => ["claimed", "unknown"].includes(row?.status);
const stamp = (item) =>
  createHash("sha256").update(canonicalJson(item)).digest("hex");
const list = (xs) =>
  Array.isArray(xs) && xs.length <= 64 && new Set(xs).size === xs.length;
function validate(item) {
  for (const name of ["id", "goal", "owner", "input", "platform"])
    assert.match(item[name], code);
  assert.match(item.head, /^[a-f0-9]{40}$/);
  assert.ok(Number.isSafeInteger(item.revision) && item.revision > 0);
  if (item.pr !== undefined)
    assert.ok(Number.isSafeInteger(item.pr) && item.pr > 0);
  assert.ok(
    priorities.includes(item.priority) &&
      states.includes(item.coverage) &&
      kinds.includes(item.kind),
  );
  if (["covered", "partial", "verification"].includes(item.coverage))
    assert.match(item.evidence, code);
  if (item.coverage === "partial") assert.match(item.delta, code);
  if (item.coverage === "verification") assert.equal(item.kind, "verify");
  const { resources = [], waits = [], needs = {} } = item;
  assert.ok(
    list(resources) &&
      list(waits) &&
      needs &&
      typeof needs === "object" &&
      !Array.isArray(needs),
  );
  for (const key of resources) assert.match(key, code);
  for (const key of waits) assert.match(key, /^[a-f0-9]{64}$/);
  for (const [id, rev] of Object.entries(needs)) {
    assert.match(id, code);
    assert.ok(Number.isSafeInteger(rev) && rev > 0);
  }
}
// Include all prerequisite inputs, even when the lead supplied already
// covered steps which had never been claimed in this repository.
function scopeOf(item, items, upstream) {
  const inputs = new Map();
  function add(current) {
    if (inputs.has(current.id)) return;
    inputs.set(current.id, stamp(current));
    if (current !== item)
      upstream?.push({
        goal: current.goal,
        pr: current.pr ?? null,
        waits: current.waits,
      });
    for (const id of Object.keys(current.needs ?? {})) {
      const dependency = items.find((x) => x.id === id);
      if (dependency) add(dependency);
    }
  }
  add(item);
  return stamp(Object.fromEntries(inputs));
}
function assess(items, rows, blocked, checking) {
  const decisions = new Map();
  function decide(item, path = new Set()) {
    if (!item) return "missing";
    if (path.has(item.id)) return "cycle";
    if (decisions.has(item)) return decisions.get(item);
    const decision = evaluate(item, new Set([...path, item.id]));
    decisions.set(item, decision);
    return decision;
  }
  function evaluate(item, path) {
    const prior = rows.find((r) => r.id === item.id);
    if (active(prior) && prior !== checking)
      return prior.status === "unknown" ? "inspect" : "follow";
    if (
      prior?.external &&
      prior.status === "done" &&
      prior.stamp !== scopeOf(item, items)
    )
      return "inspect";
    if (prior && prior.revision >= item.revision) {
      if (prior.stamp !== scopeOf(item, items)) return "changed";
      if (prior.status === "withdrawn") return "withdrawn";
    }
    if (blocked(item)) return "host";
    if (item.coverage === "unknown") return "inspect";
    if (item.coverage === "owned") return "follow";

    for (const [id, rev] of Object.entries(item.needs ?? {})) {
      const upstream = items.find((i) => i.id === id);
      if (upstream && upstream.revision !== rev) return "changed";
      const result = decide(upstream, path);
      if (result !== "reuse")
        return ["cycle", "missing", "changed", "withdrawn"].includes(result)
          ? result
          : "wait";
    }
    if (
      item.coverage === "covered" ||
      (prior?.status === "done" && prior.revision === item.revision)
    )
      return "reuse";
    if (
      rows.some(
        (row) =>
          row !== checking &&
          active(row) &&
          row.resources.some((key) => item.resources?.includes(key)),
      )
    )
      return "busy";
    return item.coverage === "partial" ? "delta" : item.kind;
  }
  const actions = items.map((item) => {
    const prior = rows.find((r) => r.id === item.id);
    return {
      id: item.id,
      decision: decide(item),
      owner: active(prior) ? prior.owner : item.owner,
      evidence:
        prior?.stamp === scopeOf(item, items)
          ? (prior.proof ?? item.evidence)
          : item.evidence,
      delta: item.delta,
    };
  });
  const ready = items
    .filter((item) => [...kinds, "delta"].includes(decisions.get(item)))
    .sort(
      (a, b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority),
    )
    .map((item) => item.id);
  return { actions, ready };
}

// A local hint only. Do not consume another owner's deadline or assume
// that a registered wait has a running worker. The next claim rechecks it.
function reviewDue(jobs) {
  const now = Date.now();
  return jobs.flatMap(({ id, input, owner, state, result }) => {
    if (state === "waiting") {
      if (result === "unknown") state = "unknown";
      else if (input.kind === "deadline" && Date.parse(input.due) <= now)
        state = "due";
      else return [];
    } else if (state !== "ready" && state !== "unverified") return [];
    return [{ id, goal: input.goal, owner, state }];
  });
}

class AssignmentError extends Error {
  constructor(status) {
    super(status);
    this.status = status;
  }
}
function requireWork(condition, status) {
  if (!condition) throw new AssignmentError(status);
}

export function workFailure(error) {
  const status =
    error instanceof AssignmentError || error instanceof WriterBusy
      ? error.status
      : "error";
  const advice = {
    follow: "已有领取者，跟进原任务。",
    busy: "写入暂忙，先做独立项，接回时复核原领取。",
    unauthorized: "核对主责、授权与领取凭据。",
    host: "任务由后台受托，先核原归属。",
    stale: "输入已变，重核任务与上游版本。",
    unknown: "结果未知，保护现场并核原件。",
    withdrawn: "委托已撤回。",
    reuse: "已有结果，核原件复用。",
    wait: "等待依赖，先做独立项。",
    resource: "资源占用，先做独立项。",
    coordination: "先从 --flow --read-only --live 核对交付顺序。",
    paused: "原任务已暂停或尚未恢复，先查原主责。",
    inspect: "已有交付结果，先核原件。",
    approval: "当前候选的所有者批准未核实。",
  };
  return {
    status,
    ...(error instanceof AssignmentError && error.next
      ? { next: error.next }
      : {}),
    message:
      (advice[status] ?? "分工复核失败，核原任务与私有记录。") +
      "外部操作不得重发。",
  };
}

export function foreground(
  root,
  mode,
  { items, id, owner, claim, proof, record, authorized, ticket },
  head,
  context = {},
) {
  assert.ok(
    Array.isArray(items) && items.length && list(items.map((x) => x.id)),
  );
  items.forEach(validate);
  assert.ok(
    [
      "inspect",
      "claim",
      "check",
      "done",
      "withdraw",
      "unknown",
      "not-started",
    ].includes(mode),
  );
  const readOnly = ["inspect", "check"].includes(mode);
  const allowed = authorized === undefined || authorized === true;
  const item = items.find((x) => x.id === id);
  function checkOwner(state, registered, blocked = reservations(state)) {
    requireWork(item, "stale");
    requireWork(registered && owner === item.owner, "unauthorized");
    const prior = state.foreground?.find((r) => r.id === id);
    if (mode === "claim" || mode === "check") {
      requireWork(allowed, "unauthorized");
      requireWork(!blocked(item), "host");
      requireWork(prior?.status !== "unknown", "unknown");
      if (mode === "claim") requireWork(!active(prior), "follow");
    }
    return prior;
  }
  return transaction(
    root,
    readOnly ? "inspect" : "write",
    async (state, registered) => {
      const rows = state.foreground ?? [];
      // enabled controls measurements only. A paused host still owns its work.
      const blocked = reservations(state);
      const open = registered && allowed && items.some((row) => !blocked(row));
      let current;
      // Never suggest taking another thread's step. Read-only projection
      // cannot confirm a delivery attempt or owner approval.
      function deferred(row) {
        if (
          row.kind === "merge" &&
          rows.some((r) => active(r) && r.kind === "merge")
        )
          return "resource";
        return guardWork(state, row, { ...context, advisory: true });
      }
      const next = (projection) => {
        const review = reviewDue(state.jobs);
        if (!open || !owner || context.unavailable) return { review };
        const { ready } =
          projection ?? assess(items, state.foreground ?? [], blocked);
        if (!ready.length) return { review };
        // A commit may have moved HEAD. A missing checkout must not undo
        // recording a result or leave an unverified suggestion behind.
        try {
          current ??= head();
        } catch {
          return { review };
        }
        return {
          review,
          candidate: ready.find((key) => {
            const row = items.find((row) => row.id === key);
            return (
              row.owner === owner && row.head === current && !deferred(row)
            );
          }),
        };
      };
      if (mode === "inspect") {
        const projection = assess(items, rows, blocked);
        projection.ready = projection.ready.filter((key) => {
          const reason = deferred(items.find((row) => row.id === key));
          if (!reason) return true;
          projection.actions.find((a) => a.id === key).decision = reason;
          return false;
        });
        return { ...projection, open, next: next(projection) };
      }
      let prior;
      try {
        prior = checkOwner(state, registered, blocked);
      } catch (error) {
        if (
          (mode === "claim" || mode === "check") &&
          error instanceof AssignmentError &&
          error.status !== "unauthorized" &&
          owner === item?.owner
        )
          error.next = next();
        throw error;
      }
      const report = async (status) => {
        // Only facts observed by the current operator can classify a repeat
        // or intervention. The original proof stays outside the cursor.
        let event = record ?? {
          taskId: item.goal,
          runId: proof ?? stamp(item),
          decision: "expected",
        };
        // The unknown outcome belongs to the claim. Later operator notes
        // may describe independent facts and have their own run identifiers.
        const batch = [];
        let conflict = false;
        if (status === "unknown") {
          // An unrelated or invalid measurement must not roll back the freeze.
          const valid =
            event.taskId === item.goal &&
            typeof event.runId === "string" &&
            code.test(event.runId);
          const runId = (prior.unknownRunId ??=
            record && valid ? event.runId : randomUUID());
          conflict =
            !valid ||
            (event.issue?.kind === "unknown" && event.runId !== runId);
          const fact = { taskId: item.goal, runId, issue: { kind: "unknown" } };
          if (record && !conflict) batch.push(fact);
          else event = fact;
        }
        assert.equal(event.taskId, item.goal);
        assert.match(event.runId, code);
        const { measurements, notices } = await capture(
          state,
          event,
          undefined,
          batch,
        );
        if (conflict) {
          measurements.push({
            status: "unrecorded",
            reason: "invalid-or-conflicting",
          });
          notices.push({
            action: "补充记录与当前任务或原结果不符，核原件后再补记。",
          });
        }
        return { status, measurements, notices, next: next() };
      };
      const match =
        prior?.stamp === scopeOf(item, items) && prior?.owner === owner;
      const held = match && prior.claim && claim === prior.claim;
      if (mode === "check" || mode === "claim") {
        // Re-read local inputs inside the same transaction. Remote facts must
        // already have been compared by the lead outside this short lock.
        current = head();
        requireWork(current === item.head, "stale");
        const heldRow = mode === "check" ? prior : undefined;
        const reason = guardWork(
          state,
          item,
          { ...context, now: Date.now() },
          ticket,
          heldRow,
        );
        requireWork(!reason, reason);
        if (item.kind === "merge" && ticket)
          requireWork(authorized === true, "unauthorized");
        if (item.kind === "merge")
          requireWork(
            !rows.some((r) => r !== heldRow && active(r) && r.kind === "merge"),
            "resource",
          );
        if (mode === "check") {
          requireWork(match, "stale");
          requireWork(held && prior.status === "claimed", "unauthorized");
        }
        const { ready, actions } = assess(
          items,
          rows,
          blocked,
          mode === "check" ? prior : undefined,
        );
        if (!ready.includes(id)) {
          const { decision } = actions.find((x) => x.id === id);
          const reason = {
            changed: "stale",
            inspect: "unknown",
            busy: "resource",
          };
          const error = new AssignmentError(reason[decision] ?? decision);
          // A check ignores its own claim. The next item must respect it.
          error.next = mode === "check" ? next() : next({ ready });
          throw error;
        }
        if (mode === "check") return { current: true };
      }
      if (mode === "done" || mode === "unknown" || mode === "not-started") {
        requireWork(match, "stale");
        requireWork(held && active(prior), "unauthorized");
        if (mode === "unknown") {
          prior.status = "unknown";
          return report(prior.status);
        }
        assert.match(proof, code);
        if (mode === "not-started") {
          requireWork(
            open && !blocked(item) && authorized === true,
            "unauthorized",
          );
          assert.match(proof, /^[a-f0-9]{64}$/);
          assert.ok(!rows.some((r) => r.consumed?.includes(proof)));
          (prior.consumed ??= []).push(proof);
        }
        prior.proof = proof;
        prior.status = mode;
        delete prior.claim;
        return report(mode);
      }
      const upstream = [];
      const row = {
        id,
        owner,
        ...(context.tree && { tree: context.tree }),
        goal: item.goal,
        pr: item.pr ?? null,
        head: item.head,
        platform: item.platform,
        kind: item.kind,
        consumed: prior?.consumed ?? [],
        revision: item.revision,
        stamp: scopeOf(item, items, upstream),
        upstream,
        external: !["develop", "explore", "verify"].includes(item.kind),
        resources: item.resources ?? [],
        waits: item.waits ?? [],
        ...(item.kind === "merge" && ticket && { turn: turnKey(ticket) }),
      };
      if (mode === "withdraw") {
        requireWork(
          canWithdraw(state, item, context) &&
            (!prior?.tree || prior.tree === context.tree),
          "follow",
        );
        assert.match(proof, code);
        assert.ok(
          !prior ||
            (!active(prior) &&
              match &&
              !(prior.external && prior.status === "done")),
        );
        for (const wait of item.waits ?? []) {
          assert.ok(
            ![...items, ...rows].some(
              (other) => other.id !== id && other.waits?.includes(wait),
            ),
          );
          const job = state.jobs.find((j) => j.id === wait);
          assert.ok(
            job &&
              !job.host &&
              !job.references?.length &&
              job.input.goal === item.goal &&
              job.input.platform === item.platform &&
              job.input.head === item.head &&
              identity(job.input) === wait,
          );
          transition(job, "cancel", owner, new Date().toISOString());
        }
        row.status = "withdrawn";
        row.proof = proof;
      } else {
        row.status = "claimed";
        row.claim = randomUUID();
      }
      state.foreground = [...rows.filter((r) => r.id !== id), row];
      return mode === "withdraw"
        ? report(row.status)
        : { status: row.status, claim: row.claim, next: next() };
    },
    // A published claim ends contention immediately. The successful writer
    // still validates every input against the current cursor under lock.
    mode === "claim"
      ? () => transaction(root, "inspect", checkOwner)
      : undefined,
  );
}

export async function checkAssignment(mode, data) {
  assert.ok(sameRepository());
  const root = commonDir(process.cwd());
  let context;
  if (["claim", "check"].includes(mode)) {
    const { deliveryContext } = await import("./task-flow.mjs");
    context = deliveryContext(
      root,
      data.items?.find((row) => row.id === data.id),
      data.ticket,
    );
  } else {
    try {
      context = localActor(root);
    } catch (error) {
      if (["inspect", "withdraw"].includes(mode)) throw error;
      // A missing checkout cannot discard the outcome of a held action.
      context = { unavailable: true };
    }
  }
  return foreground(
    root,
    mode,
    data,
    () =>
      execFileSync(
        "git",
        [
          "--no-optional-locks",
          "--no-replace-objects",
          "rev-parse",
          "--verify",
          "HEAD",
        ],
        { encoding: "utf8", timeout: 3000, stdio: "pipe" },
      ).trim(),
    context,
  );
}
