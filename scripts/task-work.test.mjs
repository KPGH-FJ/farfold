import { afterEach, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  privateReceiptOptions,
  receiptRoot,
} from "./receipt-directory.fixture.mjs";
import { command, transaction } from "./task-followup.mjs";
import { rmSync } from "node:fs";
import { foreground, workFailure } from "./task-work.mjs";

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
  await command(root, "pause");
  await expect(run(items, "claim", action)).rejects.toMatchObject({
    status: "withdrawn",
  });
  await expect(
    run([item("other")], "claim", { ...action, id: "other" }),
  ).resolves.toMatchObject({ status: "claimed" });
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
  const first = await run(items, "unknown", { ...action, claim });
  expect(first.measurements[0].status).toBe("recorded");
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
  const retry = { ...action, claim: again.claim };
  const second = await run(items, "unknown", retry);
  const replay = await run(items, "unknown", retry);
  expect(second.measurements[0].status).toBe("recorded");
  expect(replay.measurements[0].status).toBe("duplicate");
  const current = await command(root, "show");
  expect(current.issues).toHaveLength(2);
  expect(JSON.stringify(current)).not.toContain(again.claim);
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

const peer = (root, source) =>
  spawn(process.execPath, ["--input-type=module", "-e", source, root], {
    stdio: ["ignore", "ignore", "inherit", "ipc"],
    timeout: privateReceiptOptions.timeout ?? 20000,
  });

it(
  "两个 Node 进程同时唤醒只领一次，领取者退出后也只跟进原任务",
  privateReceiptOptions,
  async () => {
    const { root, run } = await setup();
    const items = [item("send", { kind: "send" })];
    const action = { id: "send", owner: "lead" };
    const children = [1, 2].map(() =>
      peer(
        root,
        `
      import {foreground} from "./scripts/task-work.mjs";
      process.once("message", async request => {
        const status = await foreground(process.argv[1],"claim",request,()=>request.items[0].head)
          .then(result => result.status, error => error.status ?? "error");
        process.send(status, () => process.exit(status === "claimed" ? 91 : 0));
      });
      process.send("ready");
    `,
      ),
    );
    let ready = 0;
    const outcomes = await Promise.all(
      children.map(async (child) => {
        let status;
        child.on("message", (message) => {
          if (message === "ready") {
            if (++ready === children.length)
              for (const proc of children) proc.send({ items, ...action });
          } else status = message;
        });
        const [code] = await once(child, "close");
        return { status, code };
      }),
    );
    expect(outcomes).toEqual(
      expect.arrayContaining([
        { status: "claimed", code: 91 },
        { status: "follow", code: 0 },
      ]),
    );
    expect((await command(root, "show")).foreground).toMatchObject([
      { ...action, status: "claimed" },
    ]);
    await expect(run(items, "claim", action)).rejects.toMatchObject({
      status: "follow",
    });
  },
);

it(
  "持续竞争有界退回，已领取的只读复核可继续，释放后独立任务可领",
  privateReceiptOptions,
  async () => {
    const { root, run } = await setup();
    const items = [item("a"), item("c")];
    const a = { id: "a", owner: "lead" },
      c = { ...a, id: "c" };
    const { claim } = await run(items, "claim", a);
    const writer = peer(
      root,
      `
      import {transaction} from "./scripts/task-followup.mjs";
      import {once} from "node:events";
      await transaction(process.argv[1],"write", async () => {
        const released = once(process,"message");
        process.send("held");
        await released;
      });
      process.disconnect();
    `,
    );
    const closed = once(writer, "close");
    try {
      expect((await Promise.race([once(writer, "message"), closed]))[0]).toBe(
        "held",
      );
      await expect(run(items, "claim", c)).rejects.toMatchObject({
        status: "busy",
      });
      await expect(run(items, "claim", a)).rejects.toMatchObject({
        status: "follow",
      });
      expect(await run(items, "check", { ...a, claim })).toEqual({
        current: true,
      });
      const failure = Object.assign(Error("after-lock"), {
        code: "EEXIST",
        errcode: 5,
      });
      let attempts = 0;
      await expect(
        transaction(
          root,
          "write",
          () => {
            attempts++;
            throw failure;
          },
          async () => {
            writer.send("release");
            expect((await closed)[0]).toBe(0);
          },
        ),
      ).rejects.toBe(failure);
      expect(attempts).toBe(1);
    } finally {
      if (writer.connected) writer.send("release");
      await closed;
    }
    expect((await run(items, "claim", c)).status).toBe("claimed");
  },
);

it(
  "暂停优化仍能复核 A 和领取 C，B 等 A，撤权及后台归属仍生效",
  privateReceiptOptions,
  async () => {
    const { root, run } = await setup();
    const items = [item("a"), item("b", { needs: { a: 1 } }), item("c")];
    const a = { id: "a", owner: "lead" },
      b = { ...a, id: "b" },
      c = { ...a, id: "c" };
    const held = { ...a, claim: (await run(items, "claim", a)).claim };
    await command(root, "pause");
    expect((await run(items)).open).toBe(true);
    expect(await run(items, "check", held)).toEqual({ current: true });
    await expect(
      run(items, "check", { ...held, authorized: false }),
    ).rejects.toMatchObject({ status: "unauthorized" });
    await expect(run(items, "claim", b)).rejects.toMatchObject({
      status: "wait",
    });
    await expect(
      run(items, "claim", { ...c, authorized: false }),
    ).rejects.toMatchObject({ status: "unauthorized" });
    const second = await run(items, "claim", c);
    const done = await run(items, "done", { ...held, proof: "result-a" });
    expect(done.measurements).toMatchObject([
      { status: "unrecorded", reason: "paused" },
    ]);
    await run(items, "done", { ...c, claim: second.claim, proof: "result-c" });
    expect((await run(items)).ready).toEqual(["b"]);
    await transaction(root, "write", (state) => {
      state.host = { active: true, paused: true };
    });
    expect((await run(items)).open).toBe(false);
    await expect(run(items, "claim", b)).rejects.toMatchObject({
      status: "host",
    });
  },
);

it(
  "入口区分授权、过期、结果未知和真实错误，均不外泄原输入",
  privateReceiptOptions,
  async () => {
    const { run } = await setup();
    const items = [item("send", { kind: "send" })],
      action = { id: "send", owner: "lead" };
    const { claim } = await run(items, "claim", action);
    const held = { ...action, claim };
    expect(
      (
        await run(items, "check", { ...held, claim: "other" }).catch(
          workFailure,
        )
      ).status,
    ).toBe("unauthorized");
    expect(
      (
        await run([{ ...items[0], input: "changed" }], "check", held).catch(
          workFailure,
        )
      ).status,
    ).toBe("stale");
    const frozen = await run(items, "unknown", {
      ...held,
      record: { taskId: "another", runId: "private", issue: { kind: "draft" } },
    });
    expect(frozen.status).toBe("unknown");
    expect(frozen.measurements).toContainEqual({
      status: "unrecorded",
      reason: "invalid-or-conflicting",
    });
    for (const mode of ["claim", "check"]) {
      const result = await run(items, mode, held).catch(workFailure);
      expect(result.status).toBe("unknown");
      expect(JSON.stringify(result)).not.toContain(claim);
    }
    const error = workFailure(
      Object.assign(Error(claim), { status: "busy", code: "EEXIST" }),
    );
    expect(error.status).toBe("error");
    expect(JSON.stringify(error)).not.toContain(claim);
  },
);

it(
  "结果未知独立于手工记录，同一领取重放不重复计数",
  privateReceiptOptions,
  async () => {
    const { root, run } = await setup();
    const items = [item("send", { kind: "send" })];
    const request = { id: "send", owner: "lead" };
    const { claim } = await run(items, "claim", request);
    const note = (runId, fields) =>
      run(items, "unknown", {
        ...request,
        claim,
        record: { taskId: "P01", runId, ...fields },
      });
    await note("first", { decision: "expected" });
    expect((await command(root, "show")).issues).toMatchObject([
      { kind: "unknown", runId: "first" },
    ]);
    await note("first", { issue: { kind: "draft", cause: "interrupted" } });
    for (let i = 0; i < 2; i++)
      await note("next", { decision: "help", cause: "interrupted" });
    await run(items, "unknown", { ...request, claim });
    await note("renamed", { issue: { kind: "unknown" } });
    const view = await command(root, "show");
    expect(view.issues).toMatchObject([
      { kind: "unknown", runId: "first" },
      { kind: "draft", cause: "interrupted", runId: "first" },
      { kind: "manual", cause: "interrupted", runId: "next" },
    ]);
    expect(view.foreground).toMatchObject([{ status: "unknown" }]);
    await expect(run(items, "claim", request)).rejects.toMatchObject({
      status: "unknown",
    });
  },
);

it(
  "交回和受阻都核到期及可继续项，不代领取、跨用户、跨版本或重复触发",
  privateReceiptOptions,
  async () => {
    const { root, run } = await setup();
    const wait = {
      owner: "other",
      input: {
        kind: "deadline",
        goal: "original",
        head,
        platform: "windows",
        due: new Date(Date.now() + 120_000).toISOString(),
      },
    };
    const { id } = await command(root, "watch", wait);
    const approval = item("approval", { coverage: "owned", owner: "other" });
    const items = [
      item("original", { resources: ["desktop"] }),
      approval,
      item("uses-approval", { needs: { approval: 1 } }),
      item("collision", { priority: "risk", resources: ["desktop"] }),
      item("other", { owner: "other", priority: "risk" }),
      item("changed", { priority: "risk", head: "b".repeat(40) }),
      item("independent", { priority: "delivery" }),
      item("explore", { kind: "explore" }),
    ];
    const action = { id: "original", owner: "lead" };
    const held = await run(items, "claim", action);
    expect(held.next.candidate).toBe("independent");
    expect(held.next.review).toEqual([]);
    const failed = await run(items, "claim", {
      ...action,
      id: "collision",
    }).catch(workFailure);
    expect(failed).toMatchObject({
      status: "resource",
      next: { candidate: "independent" },
    });
    const before = await command(root, "show");
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(wait.input.due));
      const { next } = await run(items, "done", {
        ...action,
        claim: held.claim,
        proof: "first-result",
      });
      expect(next).toEqual({
        review: [{ id, goal: "original", owner: "other", state: "due" }],
        candidate: "collision",
      });
      const after = await run(items, "inspect", action);
      expect(after.next).toEqual(next);
      expect(
        (await run(items, "inspect", { ...action, authorized: false })).next
          .candidate,
      ).toBeUndefined();
      const read = await command(root, "show");
      expect(read.pending).toEqual(before.pending);
      expect(read.foreground).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  },
);

it(
  "前台可省略 PR，有值时每项和上游都须用正整数",
  privateReceiptOptions,
  async () => {
    const { run } = await setup();
    const original = item("current", { needs: { base: 1 } });
    for (const pr of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "42", null]) {
      expect(() => run([original, item("base", { pr })])).toThrow();
    }
    expect((await run([item("base", { pr: 42 })])).ready).toEqual(["base"]);
  },
);

it(
  "上游换版使复核失效，原领取仍占用桌面，建议只选独立工作",
  privateReceiptOptions,
  async () => {
    const { run } = await setup();
    const old = item("base", { coverage: "covered", evidence: "first" });
    const active = item("original", {
      resources: ["desktop"],
      needs: { base: 1 },
    });
    const other = item("other", { resources: ["desktop"], priority: "risk" });
    const items = [active, old, other];
    const action = { owner: "lead", id: active.id };
    const { claim } = await run(items, "claim", action);
    const newer = [item("base", { revision: 2 })];
    const upstream = { owner: "lead", id: old.id };
    const next = await run(newer, "claim", upstream);
    await run(newer, "done", {
      ...upstream,
      claim: next.claim,
      proof: "updated",
    });
    const check = (rows) =>
      run(rows, "check", { ...action, claim }).catch(workFailure);
    const stale = await check(items);
    expect(stale.status).toBe("stale");
    expect(stale.next.candidate).toBeUndefined();
    const withIndependent = [...items, item("independent")];
    expect((await check(withIndependent)).next.candidate).toBe("independent");
    await expect(
      run(items, "claim", { ...action, id: other.id }),
    ).rejects.toMatchObject({ status: "resource" });
  },
);
