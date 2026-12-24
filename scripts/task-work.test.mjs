import { afterEach, expect, it } from "vitest";
import { receiptRoot } from "./receipt-directory.fixture.mjs";
import { command, transaction } from "./task-followup.mjs";
import { rmSync } from "node:fs";
import { foreground } from "./task-work.mjs";

const head = "a".repeat(40);
const roots = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
const item = (id, fields = {}) => ({
  id,
  goal: "P01",
  owner: "lead",
  head,
  revision: 1,
  priority: "usage",
  kind: "develop",
  coverage: "new",
  input: "proof-a",
  platform: "both",
  ...fields,
});
async function setup() {
  const root = receiptRoot(roots, { privateRun: true });
  await command(root, "init");
  return {
    root,
    run: (items, mode = "inspect", action = {}) =>
      foreground(root, mode, { items, ...action }, () => head),
  };
}
it("只派剩余行为，同一要求可以有新反例，已交付未验只补证", async () => {
  const { run } = await setup();
  const items = [
    item("same-name", { coverage: "covered", evidence: "pr215" }),
    item("undo", { coverage: "partial", evidence: "pr215", delta: "reselect" }),
    item("choice", {
      coverage: "verification",
      evidence: "pr232",
      kind: "verify",
    }),
    item("new-case", { priority: "risk" }),
    item("unclear", { coverage: "unknown" }),
    item("already", { coverage: "owned", owner: "other" }),
  ];
  const result = await run(items);
  expect(result.ready).toEqual(["new-case", "undo", "choice"]);
  expect(result.actions.map((a) => a.decision)).toEqual([
    "reuse",
    "delta",
    "verify",
    "develop",
    "inspect",
    "follow",
  ]);
  const covered = items.map((x) =>
    x.id === "undo" ? { ...x, coverage: "covered", evidence: "pr237" } : x,
  );
  expect((await run(covered)).ready).not.toContain("undo");
});
it("集成等上游，独立样例继续。撤回、改版、循环只拦相关目标", async () => {
  const { run } = await setup();
  const a = item("api"),
    b = item("use", { needs: { api: 1 } }),
    c = item("fixture", { kind: "explore" });
  expect((await run([a, b, c])).ready).toEqual(["api", "fixture"]);
  expect((await run([b, c])).actions[0].decision).toBe("missing");
  expect(
    (await run([{ ...a, needs: { use: 1 } }, b, c])).actions.map(
      (x) => x.decision,
    ),
  ).toEqual(["cycle", "cycle", "explore"]);
  const items = [a, b, c];
  const { claim } = await run(items, "claim", { id: "api", owner: "lead" });
  await run(items, "done", {
    id: "api",
    owner: "lead",
    claim,
    proof: "api-v1",
  });
  expect((await run(items)).ready).toEqual(["use", "fixture"]);
  expect((await run([{ ...a, revision: 2 }, b, c])).ready).toEqual([
    "api",
    "fixture",
  ]);
  await run(items, "withdraw", {
    id: "api",
    owner: "lead",
    proof: "request-changed",
  });
  expect((await run(items)).ready).toEqual(["fixture"]);
});
it("竞争同一改动只有一个写入者，公共文件只锁正在写的步骤，未知不重领", async () => {
  const { run } = await setup();
  const items = [
    item("a", { resources: ["status"] }),
    item("b", { resources: ["status"] }),
    item("code"),
  ];
  const request = { id: "a", owner: "lead" };
  const race = await Promise.allSettled([
    run(items, "claim", request),
    run(items, "claim", request),
  ]);
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const { claim } = race.find((r) => r.status === "fulfilled").value;
  expect((await run(items)).ready).toEqual(["code"]);
  await expect(
    run([{ ...items[0], input: "changed" }], "check", { ...request, claim }),
  ).rejects.toThrow();
  await expect(
    run(items, "check", { ...request, owner: "other", claim }),
  ).rejects.toThrow();
  await run(items, "unknown", { ...request, claim });
  await expect(run(items, "claim", request)).rejects.toThrow();
  await run(items, "done", { ...request, claim, proof: "original-result" });
  expect((await run(items)).ready).toEqual(["b", "code"]);
});
it("不重放已执行的外部动作，撤回只撤原目标等待", async () => {
  const { run, root } = await setup();
  const original = {
    head,
    platform: "both",
    kind: "deadline",
    goal: "P01",
    due: "2030-01-01T00:00:00.000Z",
  };
  for (const goal of ["P01", "P02"])
    await command(root, "watch", {
      input: { ...original, goal },
      owner: "lead",
    });
  const { pending } = await command(root, "show");
  const items = [
    item("send", {
      kind: "send",
      waits: [pending.find((x) => x.input.goal === "P01").id],
    }),
  ];
  const action = { id: "send", owner: "lead" };
  await run(items, "withdraw", { ...action, proof: "withdrawn" });
  expect(
    (await command(root, "show")).pending.map((x) => x.input.goal),
  ).toEqual(["P02"]);
  await expect(run(items, "claim", action)).rejects.toThrow();
  await transaction(root, "write", (state) => {
    state.enabled = false;
  });
  await expect(
    run([item("other")], "claim", { ...action, id: "other" }),
  ).rejects.toThrow();
});

it("改口后旧上游结果不能替代新接口，也不冲掉另一份相同委托", async () => {
  const { run } = await setup();
  const a = item("first"),
    b = item("second", { needs: { first: 1 } }),
    c = item("independent");
  const items = [a, b, c];
  for (const { id, owner } of [a, b]) {
    const { claim } = await run(items, "claim", { id, owner });
    await run(items, "check", { id, owner, claim });
    await run(items, "done", { id, owner, claim, proof: "proof-" + id });
  }
  const after = await run([{ ...a, revision: 2, input: "another" }, b, c]);
  expect(after.actions[1].decision).toBe("changed");
  expect(after.ready).toEqual(["first", "independent"]);
});

it("同版次替换上游原件会撤销旧领取和间接复用，保留无关工作", async () => {
  const { run } = await setup();
  const a = item("base", { coverage: "covered", evidence: "one" });
  const b = item("api", {
    coverage: "covered",
    evidence: "shared",
    needs: { base: 1 },
  });
  const c = item("dependent", { needs: { api: 1 } });
  const independent = item("other");
  const items = [a, b, c, independent];
  const changed = [
    { ...a, head: "b".repeat(40), evidence: "another" },
    b,
    c,
    independent,
  ];
  const action = { id: c.id, owner: c.owner };
  const { claim } = await run(items, "claim", action);
  await expect(run(changed, "check", { ...action, claim })).rejects.toThrow();
  await run(items, "done", { ...action, claim, proof: "original" });
  const after = await run(changed);
  expect(after.actions[2]).toMatchObject({ decision: "changed" });
  expect(after.actions[2].evidence).toBeUndefined();
  expect(after.ready).toEqual(["other"]);
});
it("外部操作只改版次或负责人不能重领，原件保持可查", async () => {
  const { run } = await setup();
  const itemA = item("request", { kind: "send" }),
    action = { id: itemA.id, owner: itemA.owner };
  const { claim } = await run([itemA], "claim", action);
  await run([itemA], "done", { ...action, claim, proof: "result" });
  const changed = [{ ...itemA, revision: 2 }];
  await expect(run(changed, "claim", action)).rejects.toThrow();
  expect((await run(changed)).actions[0].decision).toBe("inspect");
  expect((await run([itemA])).actions[0].evidence).toBe("result");
});
it("中断后 show 只交回归属，未做证明须有授权且不可重复用", async () => {
  const { run, root } = await setup();
  const items = [item("one", { kind: "send" })],
    action = { id: "one", owner: "lead" };
  const { claim } = await run(items, "claim", action);
  await run(items, "unknown", { ...action, claim });
  const view = await command(root, "show");
  expect(view.foreground).toMatchObject([
    { ...action, head, goal: "P01", status: "unknown" },
  ]);
  expect(JSON.stringify(view)).not.toContain(claim);
  const proof = "f".repeat(64);
  await expect(
    run(items, "not-started", { ...action, claim, proof }),
  ).rejects.toThrow();
  await run(items, "not-started", {
    ...action,
    claim,
    proof,
    authorized: true,
  });
  const again = await run(items, "claim", action);
  await run(items, "unknown", { ...action, claim: again.claim });
  await expect(
    run(items, "not-started", {
      ...action,
      claim: again.claim,
      proof,
      authorized: true,
    }),
  ).rejects.toThrow();
});

it("不同委托共用同一预约时拒绝单方撤回，原等待仍可接回", async () => {
  const { run, root } = await setup();
  const input = {
    head,
    platform: "both",
    kind: "deadline",
    goal: "P01",
    due: "2030-01-01T00:00:00.000Z",
  };
  await command(root, "watch", { input, owner: "lead" });
  const { pending } = await command(root, "show");
  const waits = [pending[0].id];
  const x = item("x", { waits }),
    y = item("y", { waits });
  const withdrawal = { id: "x", owner: "lead", proof: "cancel-x" };
  await expect(run([x, y], "withdraw", withdrawal)).rejects.toThrow();
  await run([y], "claim", { id: "y", owner: "lead" });
  await expect(run([x], "withdraw", withdrawal)).rejects.toThrow();
  expect((await command(root, "show")).pending).toEqual(pending);
});
