import { expect, it } from "vitest";
import { coordinate, boardView, guardWork } from "./task-coordination.mjs";
import { identity } from "./task-events.mjs";

const base = "a".repeat(40);
const head = "b".repeat(40);
const proof = "d".repeat(64);
const live = (n) => ({
  number: n,
  head,
  base,
  targetsMain: true,
  draft: false,
  preview: "c".repeat(40),
  parents: [base, head],
  review: "APPROVED",
  mergeState: "CLEAN",
});
const first = {
  actor: "f".repeat(32),
  tree: "1".repeat(64),
  head,
  current: true,
  now: 1000000,
  remote: {
    main: base,
    prs: [live(1), live(2), live(3)],
    recent: [],
    partial: false,
  },
};
const other = { ...first, actor: "e".repeat(32), tree: "2".repeat(64) };
const later = (ctx, ms = 310000) => ({ ...ctx, now: ctx.now + ms });
function setup() {
  const state = {
    schema: 2,
    jobs: [],
    foreground: [],
    summaries: [],
    enabled: true,
  };
  const run = (ctx, action, data = {}) => coordinate(state, ctx, action, data);
  const enter = (ctx, goal, extras = {}) =>
    run(ctx, "enter", { goal, authorized: true, ...extras });
  const update = (ctx, goal, phase, extras = {}) =>
    run(ctx, "update", {
      goal,
      rev: state.coordination.tasks.find((t) => t.goal === goal).rev,
      phase,
      ...extras,
    });
  const ready = (ctx, goal, pr) =>
    update(ctx, goal, "ready", { pr, verified: true, preflight: receipt(pr) });
  return {
    state,
    run,
    enter,
    update,
    ready,
    view: (ctx) => boardView(state, ctx),
  };
}
function receipt(pr) {
  return {
    pr,
    head,
    base,
    testedMerge: live(pr).preview,
    branchProtected: true,
    check: "Farfold delivery check",
    engineeringRunId: 81,
    engineeringRunAttempt: 1,
    checkedAt: new Date(1).toISOString(),
    decision: "manual-verification-required",
  };
}

it("a reader never registers, expires or reserves work", () => {
  const { view, enter, state } = setup();
  expect(view(first).tasks).toEqual([]);
  expect(state.coordination).toBeUndefined();
  const j = enter(first, "A");
  expect(j.leader.mine).toBe(true);
  const snapshot = structuredClone(state);
  expect(view(later(other)).leader).toBeNull();
  expect(state).toEqual(snapshot);
  expect(() => enter(other, "A")).toThrow("follow");
  expect(() => enter({ ...other, tree: first.tree }, "B")).toThrow("resource");
});

it("coordination passes on expiry without transferring writing, pause or external work", () => {
  const { state, enter, run, view, update } = setup();
  const prior = enter(first, "A");
  expect(enter(other, "B").leader.mine).toBe(false);
  const b = run(later(other), "sync");
  expect(b.leader.mine).toBe(true);
  expect(b.leader.epoch).toBeGreaterThan(prior.leader.epoch);
  expect(() =>
    run(later(first), "release", { epoch: prior.leader.epoch }),
  ).toThrow();
  expect(view(later(first)).leader.mine).toBe(false);
  expect(() => update(other, "A", "verify")).toThrow("follow");
  update(later(other), "B", "pause");
  expect(view(later(first)).leader).toBeNull();
  expect(() =>
    run(later(first), "adopt", {
      goal: "B",
      rev: 2,
      authorized: true,
      stopped: proof,
    }),
  ).toThrow();
  expect(state.coordination.tasks[1].phase).toBe("pause");
});

it("only an explicit handoff or verified stopped executor may pass an idle task on the original checkout", () => {
  const { run, enter, update, state } = setup();
  const successor = { ...other, tree: first.tree };
  enter(first, "A");
  const adopt = (rev, ctx = successor, more = {}) =>
    run(ctx, "adopt", { goal: "A", rev, authorized: true, ...more });
  expect(() => adopt(1)).toThrow();
  update(first, "A", "handoff", { proof });
  expect(() => adopt(2, other)).toThrow();
  expect(() => adopt(2, { ...successor, head: base })).toThrow();
  expect(adopt(2).tasks[0].mine).toBe(true);
  expect(() => update(first, "A", "working")).toThrow("follow");
  expect(() => adopt(2, first)).toThrow();
  state.foreground.push({ goal: "A", status: "unknown", kind: "send" });
  expect(() => adopt(3, later(first), { stopped: proof })).toThrow();
  state.foreground = [];
  expect(() => adopt(3, later(first), { stopped: proof })).toThrow("evidence");
  const ctx = later(first);
  const stopped = {
    goal: "A",
    rev: 3,
    owner: other.actor.slice(0, 12),
    head,
    stopped: true,
    noWriter: true,
    noPendingOperation: true,
    resumeAllowed: true,
    sourceSha256: proof,
    observedAt: new Date(ctx.now).toISOString(),
  };
  expect(adopt(3, { ...ctx, stopped }, { stopped: proof }).tasks[0].phase).toBe(
    "working",
  );
});

it("picks a single ready product ahead of tooling and rejects stale decisions before claim and check", () => {
  const { enter, ready, view, state } = setup();
  enter(first, "Tools", { route: "system" });
  enter(other, "Product");
  ready(first, "Tools", 1);
  const next = ready(other, "Product", 2);
  expect(next.order[0]).toBe("Product");
  expect(next.ticket).toBeTruthy();
  const item = { kind: "merge", goal: "Product", head, pr: 2, id: "merge-2" };
  const guard = (ctx, ticket = next.ticket) =>
    guardWork(state, item, ctx, ticket);
  expect(
    guard({ ...other, approved: true, engineering: true }),
  ).toBeUndefined();
  expect(guard({ ...first, approved: true })).toBe("follow");
  expect(guard(other)).toBe("approval");
  expect(
    guard({ ...other, approved: true }, { ...next.ticket, epoch: 0 }),
  ).toBe("stale");
  expect(guard({ ...other, approved: true, remote: null })).toBe("stale");
  for (const diff of [
    { head: base },
    { draft: true },
    { review: null },
    { mergeState: "BEHIND" },
    { preview: null },
    { parents: [head, base] },
  ]) {
    const ctx = {
      ...other,
      approved: true,
      remote: { ...other.remote, prs: [live(1), { ...live(2), ...diff }] },
    };
    expect(guard(ctx)).toBeTruthy();
    expect(view(ctx).order).not.toContain("Product");
  }
});

it("protects old waiters, aliases and occupied checkouts even before a new client registers", () => {
  const { state, enter } = setup();
  const ctx = {
    ...first,
    routes: [{ ids: ["ARCH-28", "ARCH-29"], refs: [1] }],
  };
  state.jobs = [
    {
      input: { kind: "deadline", goal: "ARCH-29" },
      state: "waiting",
      owner: "other",
    },
  ];
  expect(() => enter(ctx, "ARCH-28", { pr: 1 })).toThrow("follow");
  state.jobs = [];
  expect(() => enter(ctx, "arch-29")).toThrow("follow");
  state.foreground = [
    { goal: "legacy", pr: 1, kind: "verify", status: "claimed" },
  ];
  expect(() => enter(first, "different", { pr: 1 })).toThrow("follow");
  expect(() => enter({ ...first, behind: 2 }, "new")).toThrow("stale");
  expect(() => enter({ ...first, current: false }, "new")).toThrow("offline");
  expect(() => enter(first, "A", { authorized: false })).toThrow(
    "unauthorized",
  );
  expect(() => enter(first, "A", { note: "arbitrary text" })).toThrow(
    "invalid",
  );
  expect(state.coordination).toBeUndefined();
  expect(() => enter(first, "Goal")).toThrow("unplaced");
  enter(first, "Goal", { reviewed: boardView(state, first).unplaced });
  expect(() => enter(other, "goal")).toThrow("follow");
});
it("keeps versioned dependencies, shared areas and optional exploration separate", () => {
  const { state, enter, update, view, ready } = setup();
  enter(first, "upstream", { route: "explore", areas: ["browser"] });
  enter(other, "downstream", { needs: ["upstream"], areas: ["browser"] });
  const checked = ready(other, "downstream", 2);
  expect(checked.tasks[1]).toMatchObject({
    decision: "dependency",
    shared: ["upstream"],
  });
  expect(checked.ticket).toBeNull();
  const item = { kind: "install", goal: "downstream", pr: 2, head };
  expect(guardWork(state, item, other)).toBe("wait");
  expect(guardWork(state, { ...item, kind: "develop" }, other)).toBeUndefined();
  update(first, "upstream", "done", { proof });
  expect(view(other).order).toEqual(["downstream"]);
  expect(guardWork(state, item, other)).toBeUndefined();
  const c = setup();
  c.enter(first, "top", { needs: ["bottom"] });
  expect(() => c.enter(other, "bottom", { needs: ["top"] })).toThrow("cycle");
});
it("an unknown result, user pause, dedicated task and loss of connectivity do not release an executor", () => {
  const { state, enter, run, update } = setup();
  enter(first, "only", { dedicated: true });
  expect(() => update(first, "only", "handoff", { proof })).toThrow(
    "dedicated",
  );
  update({ ...first, remote: null }, "only", "unknown");
  expect(() => update(first, "only", "working")).toThrow("unknown");
  expect(() =>
    run({ ...later(other), tree: first.tree }, "adopt", {
      goal: "only",
      authorized: true,
      rev: 2,
      stopped: proof,
    }),
  ).toThrow();
  update(first, "only", "working", { authorized: true, resolved: proof });
  update(first, "only", "pause");
  expect(() => update(first, "only", "working")).toThrow("paused");
  expect(guardWork(state, { goal: "only", head, kind: "send" }, first)).toBe(
    "paused",
  );
  update(first, "only", "working", { authorized: true });
  expect(() => update(first, "only", "cancelled", { proof })).toThrow(
    "unauthorized",
  );
  update(first, "only", "cancelled", { proof, authorized: true });
  expect(() => enter(other, "only")).toThrow("follow");
});
it("a queue turn cannot survive a changed preflight, expired lease, closed PR or another unresolved merge", () => {
  const { state, enter, run, update, view, ready } = setup();
  enter(first, "high", { route: "incident" });
  enter(other, "regular");
  for (const change of [
    { branchProtected: false },
    { decision: "local-evidence-verified" },
    { head: base },
    { testedMerge: head },
    { engineeringRunId: 0 },
    { checkedAt: "invalid" },
  ]) {
    expect(() =>
      update(first, "high", "ready", {
        pr: 1,
        verified: true,
        preflight: { ...receipt(1), ...change },
      }),
    ).toThrow();
  }
  const next = ready(first, "high", 1);
  expect(ready(other, "regular", 2).order).toEqual(["high", "regular"]);
  expect(view(other).ticket).toBeNull();
  expect(view(later(first)).ticket).toBeNull();
  const restored = run(later(other), "sync");
  expect(restored.ticket.epoch).toBeGreaterThan(next.ticket.epoch);
  const op = { goal: "high", pr: 1, kind: "merge", head };
  expect(
    guardWork(
      state,
      op,
      { ...later(first), approved: true, engineering: true },
      next.ticket,
    ),
  ).toBe("stale");
  state.foreground = [{ kind: "merge", status: "unknown", goal: "old" }];
  expect(view(later(other)).ticket).toBeNull();
  expect(
    guardWork(
      state,
      { ...op, goal: "regular", pr: 2 },
      later(other),
      restored.ticket,
    ),
  ).toBe("resource");
  state.foreground = [];
  expect(() => update(first, "high", "done", { proof, merge: head })).toThrow(
    "inspect",
  );
  const remote = {
    ...first.remote,
    prs: [live(2)],
    recent: [
      {
        number: 1,
        state: "MERGED",
        baseRefName: "main",
        headRefOid: head,
        mergeCommit: { oid: base },
      },
    ],
  };
  const merged = view({ ...first, remote });
  expect(merged.tasks[0]).toMatchObject({
    phase: "ready",
    decision: "check-main",
    mergeCandidate: base,
  });
  expect(merged.order).not.toContain("high");
  for (const change of [
    { state: "CLOSED" },
    { headRefOid: base },
    { baseRefName: "other" },
    { mergeCommit: null },
    { mergeCommit: { oid: "invalid" } },
  ]) {
    const mismatch = {
      ...remote,
      recent: [{ ...remote.recent[0], ...change }],
    };
    const [task] = view({ ...first, remote: mismatch }).tasks;
    expect(task.decision).toBe("inspect");
    expect(task).not.toHaveProperty("mergeCandidate");
    expect(() =>
      update({ ...first, remote: mismatch, integrated: true }, "high", "done", {
        proof,
        merge: base,
      }),
    ).toThrow("inspect");
  }
  expect(() =>
    update({ ...first, remote }, "high", "done", { proof, merge: head }),
  ).toThrow("inspect");
  expect(
    update({ ...first, remote, integrated: true }, "high", "done", {
      proof,
      merge: base,
    }).tasks.map((r) => r.goal),
  ).toEqual(["regular"]);
});
it("counts a changed base once and never treats the old review as a fresh receipt", () => {
  const { enter, state, view, ready, update } = setup();
  enter(first, "item");
  ready(first, "item", 1);
  const main = "f".repeat(40);
  const changed = {
    ...first,
    remote: {
      ...first.remote,
      main,
      prs: [{ ...live(1), base: main, parents: [main, head], preview: base }],
    },
  };
  expect(view(changed).tasks[0].decision).toBe("revalidate");
  expect(() => ready(changed, "item", 1)).toThrow("stale");
  const data = {
    verified: true,
    preflight: { ...receipt(1), base: main, testedMerge: base },
  };
  update(changed, "item", "ready", data);
  update(changed, "item", "ready", data);
  expect(state.coordination.tasks[0].rebased).toBe(1);
  expect(view(changed).tasks[0].sameHeadNewBase).toBe(1);
});

it("keeps a required upstream deliverable ahead of a blocked product even via a second dependency", () => {
  const { enter, ready, update, view } = setup();
  const middle = { ...first, actor: "c".repeat(32), tree: "3".repeat(64) };
  enter(first, "tool", { route: "system" });
  enter(middle, "layer", { needs: ["tool"] });
  enter(other, "feature", { route: "feature", needs: ["layer"], pr: 2 });
  update(other, "feature", "verify");
  expect(ready(first, "tool", 1).ticket?.goal).toBe("tool");
  ready(other, "feature", 2);
  expect(view(first).order).toEqual(["tool"]);
});
it("keeps an unclassified remote PR advisory, and never treats it as a writer or a delivery", () => {
  const { enter, ready } = setup();
  const ctx = {
    ...first,
    remote: {
      ...first.remote,
      prs: [
        live(1),
        { ...live(2), review: "REVIEW_REQUIRED", mergeState: "BLOCKED" },
      ],
    },
  };
  enter(ctx, "tool", { route: "system" });
  expect(ready(ctx, "tool", 1).order).toEqual(["tool"]);
});
it("keeps a worktree transferable as one unit even when a single owner tries to register twice", () => {
  const { enter, update } = setup();
  enter(first, "A");
  expect(() => enter(first, "B")).toThrow("resource");
  update(first, "A", "done", { proof });
  expect(enter(first, "B").tasks.map((x) => x.goal)).toEqual(["B"]);
});
it("recovers an interrupted ready task with fresh evidence without inheriting the previous ticket", () => {
  const { enter, ready, run, state } = setup();
  enter(first, "A");
  const turn = ready(first, "A", 1).ticket;
  const ctx = later({ ...first, actor: other.actor });
  const stopped = {
    goal: "A",
    rev: 2,
    owner: first.actor.slice(0, 12),
    head,
    stopped: true,
    noWriter: true,
    noPendingOperation: true,
    resumeAllowed: true,
    sourceSha256: proof,
    observedAt: new Date(ctx.now).toISOString(),
  };
  const args = { goal: "A", rev: 2, authorized: true, stopped: proof };
  expect(() => run(ctx, "adopt", args)).toThrow();
  const observed = { ...ctx, stopped };
  const resumed = run(observed, "adopt", args);
  expect(resumed.ticket).toBeNull();
  expect(resumed.tasks[0].phase).toBe("working");
  expect(
    guardWork(state, { goal: "A", pr: 1, kind: "merge", head }, observed, turn),
  ).toBeTruthy();
});
it("never treats a missing board or case alias as an old client with independent new authority", () => {
  const { enter, ready, state } = setup();
  enter(first, "Case");
  const ticket = ready(first, "Case", 1).ticket;
  expect(guardWork(state, { goal: "case", kind: "send", head }, other)).toBe(
    "follow",
  );
  expect(
    guardWork({}, { goal: "Case", kind: "merge", pr: 1, head }, first, ticket),
  ).toBe("stale");
});

it("matches aliases at execution, not only when a plan is read", () => {
  const { enter, state, update } = setup();
  const ctx = {
    ...first,
    routes: [{ ids: ["ARCH-28", "ARCH-29"], refs: [1] }],
  };
  enter(ctx, "ARCH-28", { pr: 1 });
  update(ctx, "ARCH-28", "pause");
  for (const goal of ["arch-28", "ARCH-29", "arch-29"])
    expect(guardWork(state, { kind: "send", goal, head }, other)).toBe(
      "follow",
    );
});
it("resolves a PR back to all its active plan aliases even when a different local goal is used", () => {
  const { enter, update, state } = setup();
  const ctx = { ...first, routes: [{ ids: ["P47", "H18"], refs: [1] }] };
  state.foreground = [
    { goal: "h18", status: "claimed", kind: "verify", tree: other.tree },
  ];
  expect(() => enter(ctx, "feature", { pr: 1 })).toThrow("follow");
  enter(ctx, "feature");
  expect(() => update(ctx, "feature", "verify", { pr: 1 })).toThrow("follow");
  state.foreground = [];
  expect(update(ctx, "feature", "verify", { pr: 1 }).tasks[0].aliases).toEqual([
    "P47",
    "H18",
  ]);
  expect(guardWork(state, { goal: "p47", kind: "develop", head }, other)).toBe(
    "follow",
  );
});
it("leaves a fully approved, planned but unmigrated delivery undisturbed", () => {
  const { enter, ready, view } = setup();
  const ctx = { ...first, routes: [{ ids: ["A"], refs: [2] }] };
  enter(ctx, "infra", { route: "system" });
  expect(ready(ctx, "infra", 1).tasks[0].decision).toBe("product-first");
  expect(view(ctx).productFirst).toBe(2);
  expect(
    view({
      ...ctx,
      remote: { ...first.remote, prs: [live(1), { ...live(2), draft: true }] },
    }).order,
  ).toEqual(["infra"]);
});
it("never hands over someone else's, dedicated, claimed, shared or inconclusive checks", () => {
  const { state, enter, update, run } = setup();
  enter(first, "task", { pr: 1 });
  const input = {
    platform: "github",
    kind: "review",
    goal: "task",
    head,
    pr: 1,
    preview: live(1).preview,
    base,
  };
  const id = identity(input);
  const original = { input, id, owner: "legacy", state: "waiting" };
  const changes = [
    { owner: "another" },
    { state: "claimed" },
    { state: "unverified" },
    { host: { action: "observe" } },
    { references: [{ goal: "task2", platform: "github" }] },
    { result: "unknown" },
  ];
  for (const change of changes) {
    state.jobs = [{ ...original, ...change }];
    expect(() =>
      update(first, "task", "wait", { block: "review", watch: input }),
    ).toThrow("inspect");
  }
  state.jobs = [];
  update(first, "task", "wait", { block: "review", watch: input });
  const registered = state.jobs[0];
  expect(registered.id).toBe(id);
  update(first, "task", "handoff", { proof });
  for (const change of changes) {
    state.jobs = [{ ...registered, ...change }];
    expect(() =>
      run({ ...first, actor: other.actor }, "adopt", {
        goal: "task",
        rev: 3,
        authorized: true,
      }),
    ).toThrow();
  }
  expect(state.coordination.tasks[0].actor).toBe(first.actor);
  const one = setup();
  one.enter(first, "task", { dedicated: true, pr: 1 });
  expect(() =>
    one.update(first, "task", "wait", { block: "review", watch: input }),
  ).toThrow("inspect");
});
it("rechecks self-dependencies when a new PR binding brings in an alias", () => {
  const { enter, update, state } = setup();
  const ctx = { ...first, routes: [{ ids: ["P47"], refs: [1] }] };
  enter(ctx, "feature", { needs: ["p47"] });
  expect(() => update(ctx, "feature", "verify", { pr: 1 })).toThrow("cycle");
  expect(state.coordination.tasks[0].pr).toBeUndefined();
});
it("an older checkout without tree identity requires an explicit review of exactly the same open claims", () => {
  const { state, enter, view } = setup();
  state.foreground = [
    {
      id: "old",
      kind: "verify",
      owner: "actor",
      goal: "old",
      status: "claimed",
      head,
    },
  ];
  expect(() => enter(first, "mine")).toThrow("unplaced");
  const reviewed = view(first).unplaced;
  expect(reviewed).toMatch(/^[0-9a-f]{64}$/);
  state.foreground[0].status = "unknown";
  expect(() => enter(first, "mine", { reviewed })).toThrow("unplaced");
  const fresh = view(first).unplaced;
  expect(enter(first, "mine", { reviewed: fresh }).tasks[0].goal).toBe("mine");
});
it("only the original operator can reopen a frozen observation for evidence review, never to repeat the underlying work", () => {
  const { state, enter, run, update } = setup();
  enter(first, "task", { pr: 1 });
  const input = {
    platform: "github",
    kind: "review",
    goal: "task",
    head,
    pr: 1,
    preview: live(1).preview,
    base,
  };
  update(first, "task", "wait", { block: "review", watch: input });
  const job = state.jobs[0];
  job.state = "unverified";
  job.result = "review";
  update(first, "task", "unknown");
  const resume = { block: "review", authorized: true, resolved: proof };
  expect(() =>
    update(first, "task", "wait", { ...resume, resolved: undefined }),
  ).toThrow("unknown");
  expect(() =>
    update(first, "task", "wait", { ...resume, block: "ci" }),
  ).toThrow("inspect");
  expect(() =>
    update({ ...first, head: base }, "task", "wait", resume),
  ).toThrow();
  expect(() =>
    update({ ...first, current: false }, "task", "wait", resume),
  ).toThrow();
  expect(() => update(first, "task", "working", resume)).toThrow();
  const before = structuredClone(state.jobs);
  expect(update(first, "task", "wait", resume).tasks[0].phase).toBe("wait");
  expect(state.jobs).toEqual(before);
  expect(() => update(first, "task", "handoff", { proof })).toThrow("inspect");
  expect(() =>
    run({ ...first, actor: other.actor }, "adopt", {
      goal: "task",
      rev: 4,
      authorized: true,
    }),
  ).toThrow();
  expect(guardWork(state, { kind: "send", goal: "task", head }, first)).toBe(
    "paused",
  );
});
