import { afterEach, expect, it } from "vitest";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { receiptRoot } from "./receipt-directory.fixture.mjs";
import { sample } from "./task-host-demo.mjs";
import { identity } from "./task-events.mjs";
import { command, transaction } from "./task-followup.mjs";

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
const test = it.runIf(process.platform !== "win32" && !!process.getuid?.());
const timeout = { timeout: 30_000 };

// CLI exercises use only a new synthetic repository. Neither enable nor
// registration should ever contact a service or start an execution worker.
function setup(observer = true) {
  const s = sample(receiptRoot(roots));
  const head = s.config.version;
  const approval = {
    goal: "A",
    kind: "approval",
    platform: "github",
    pr: 42,
    head,
    base: "a".repeat(40),
    preview: "b".repeat(40),
  };
  const main = {
    goal: "M",
    kind: "main",
    platform: "github",
    pr: 45,
    head,
    merge: "c".repeat(40),
    run: 123,
    attempt: 2,
  };
  if (observer) {
    const bin = join(s.cwd, ".git", "bin");
    mkdirSync(bin, { mode: 0o700 });
    for (const name of ["node", "git"]) {
      const path = join(bin, name);
      symlinkSync(s.config.tools[name], path);
      s.config.tools[name] = path;
    }
    s.config.tools.gh = join(bin, "gh");
    writeFileSync(s.config.tools.gh, "#!/bin/sh\nexit 5\n", { mode: 0o700 });
    s.git("remote", "add", "origin", "https://github.com/KPGH-FJ/farfold.git");
    s.config.mode = "main";
    s.config.jobs = [approval, main, { ...main, goal: "shared" }].map(
      (input) => ({
        input,
        action: "observe",
        intent: "observe-" + input.goal,
      }),
    );
  }
  const item = (goal, fields = {}) => ({
    id: "develop-" + goal,
    goal,
    head,
    owner: "other",
    revision: 1,
    priority: "delivery",
    coverage: "new",
    input: "v1",
    platform: "both",
    kind: "develop",
    ...fields,
  });
  const work = (items, mode, data = {}, fail = false) =>
    s.run(
      "--work " + mode,
      { items, id: items[0].id, owner: "other", ...data },
      fail,
      "read-agent-task",
    );
  return { ...s, work, item, approval, main };
}

test(
  "a session between two actions keeps its work and its prerequisites while independent observation remains possible",
  timeout,
  async () => {
    const s = setup();
    const root = join(s.cwd, ".git");
    const change = (task) =>
      transaction(root, "write", (s) => {
        s.coordination = {
          version: 1,
          epoch: 1,
          tasks: [{ goal: "work", needs: [], phase: "verify", ...task }],
        };
      });
    s.run("configure", s.config);
    for (const conflict of [{ goal: "A" }, { pr: 42 }, { needs: ["shared"] }]) {
      await change(conflict);
      expect(s.run("enable", {}, true).reason).toBe("foreground-owner");
    }
    await change({ pr: 54 });
    s.run("enable");
    expect(s.run("status")).toMatchObject({
      actions: 0,
      claims: 0,
      workers: 0,
    });
    s.run("disable");
  },
);

test(
  "a pending approval reserves its own goals and aliases, never the independent desktop",
  timeout,
  () => {
    const s = setup();
    s.setup();
    const a = s.item("A"),
      b = s.item("B", { resources: ["desktop", "status"] });
    const items = [
      a,
      b,
      s.item("shared"),
      s.item("C", { waits: [identity(s.approval)] }),
      s.item("D", { needs: { [a.id]: 1 } }),
    ];
    expect(s.work(items, "--read-only")).toMatchObject({
      open: true,
      ready: [b.id],
      actions: [
        { decision: "host" },
        { decision: "develop" },
        { decision: "host" },
        { decision: "host" },
        { decision: "wait" },
      ],
    });
    const held = s.work([b], "claim");
    expect(s.work([b], "check", held)).toEqual({ current: true });
    expect(s.work([a], "claim", {}, true).status).toBe("host");
    expect(s.work([b], "claim", {}, true).status).toBe("follow");
    const changed = { ...b, owner: "replacement" };
    expect(
      s.work([changed], "claim", { owner: changed.owner }, true).status,
    ).toBe("follow");
    expect(
      s.work([changed], "check", { ...held, owner: changed.owner }, true)
        .status,
    ).toBe("stale");
    for (const resource of ["desktop", "status"])
      expect(
        s.work(
          [s.item("another", { resources: [resource] })],
          "claim",
          {},
          true,
        ).status,
      ).toBe("resource");
    s.run("pause");
    expect(s.work([a], "claim", {}, true).status).toBe("host");
    expect(
      s.work([b], "check", { ...held, authorized: false }, true).status,
    ).toBe("unauthorized");
    s.work([b], "unknown", held);
    expect(s.work([b], "claim", {}, true).status).toBe("unknown");
    expect(s.work([s.item("E")], "claim").status).toBe("claimed");
    expect(s.read().jobs.every((j) => j.state === "waiting" && !j.claim)).toBe(
      true,
    );
    expect(s.run("status")).toMatchObject({
      actions: 0,
      claims: 0,
      workers: 0,
    });
  },
);

test(
  "observer starts alongside independent foreground work but cannot displace a held dependency",
  timeout,
  () => {
    const s = setup(),
      b = s.item("B");
    const dependency = s.item("A", {
      coverage: "covered",
      evidence: "proof-a",
    });
    const held = [
      s.item("dependent", { needs: { [dependency.id]: 1 } }),
      dependency,
    ];
    const prior = s.work(held, "claim");
    const independent = s.work([b], "claim");
    s.run("configure", s.config);
    expect(s.run("enable", {}, true).reason).toBe("foreground-owner");
    s.work(held, "done", { ...prior, proof: "original" });
    expect(s.run("enable").active).toBe(true);
    expect(s.work([b], "check", independent)).toEqual({ current: true });
    s.run("disable");
    expect(s.work([b], "check", independent)).toEqual({ current: true });
  },
);

test(
  "only a new independent watch may accompany an observer and survive its shutdown",
  timeout,
  async () => {
    const s = setup();
    s.setup();
    const input = {
      ...s.job.input,
      goal: "other",
      due: "2099-01-01T00:00:00.000Z",
    };
    const watch = s.follow("watch", { owner: "other", input });
    expect(watch.id).toBe(identity(input));
    for (const conflict of [
      { ...input, goal: "shared" },
      { ...s.approval, goal: "different" },
      { ...s.main, goal: "alias" },
    ])
      await expect(
        command(join(s.cwd, ".git"), "watch", {
          owner: "lead",
          input: conflict,
        }),
      ).rejects.toThrow();
    expect(
      s.read().jobs.find((j) => j.input.kind === "main").references,
    ).toHaveLength(1);
    s.run("disable");
    expect(s.follow("show").pending).toMatchObject([
      { id: watch.id, owner: "other", state: "waiting" },
    ]);
  },
);

test(
  "worker grants and legacy or uncertain ownership retain exclusivity in both directions",
  timeout,
  async () => {
    const s = setup(false),
      b = s.item("B");
    const held = s.work([b], "claim");
    s.run("configure", s.config);
    expect(s.run("enable", {}, true).reason).toBe("foreground-owner");
    s.work([b], "done", { ...held, proof: "done" });
    s.run("enable");
    expect(s.work([s.item("C")], "claim", {}, true).status).toBe("host");
    // A flag without independently matching observation records is insufficient.
    await transaction(join(s.cwd, ".git"), "write", (state) => {
      state.host.observationOnly = true;
    });
    expect(s.work([s.item("C")], "claim", {}, true).status).toBe("host");
    const t = setup();
    const running = t.work([t.item("C")], "claim");
    await transaction(join(t.cwd, ".git"), "write", (state) => {
      delete state.foreground[0].upstream;
    });
    t.run("configure", t.config);
    expect(t.run("enable", {}, true).reason).toBe("foreground-owner");
    expect(t.work([t.item("C")], "check", running)).toEqual({ current: true });
  },
);

test(
  "a new waiting client allows a read-only grant only for distinct sources",
  timeout,
  () => {
    const s = setup();
    const watch = s.follow("watch", {
      owner: "other",
      input: { ...s.job.input, goal: "B" },
    });
    s.setup();
    expect(s.follow("show").pending).toContainEqual(
      expect.objectContaining({ id: watch.id, owner: "other" }),
    );
    const t = setup();
    t.follow("watch", {
      owner: "other",
      input: { ...t.approval, goal: "different" },
    });
    t.run("configure", t.config);
    expect(t.run("enable", {}, true).reason).toBe("legacy-owner");
    expect(t.read().schema).toBe(2);
  },
);

test(
  "read-only enable cannot displace a held PR or its transitive reused input",
  timeout,
  () => {
    const s = setup();
    const source = s.item("source", { pr: s.approval.pr });
    const original = s.work([source], "claim");
    s.work([source], "done", { ...original, proof: "first" });
    const intermediate = s.item("middle", {
      coverage: "covered",
      evidence: "original",
      needs: { [source.id]: 1 },
    });
    const consumer = s.item("consumer", { needs: { [intermediate.id]: 1 } });
    s.run("configure", s.config);
    for (const items of [
      [s.item("direct", { pr: s.approval.pr })],
      [consumer, intermediate, source],
    ]) {
      const held = s.work(items, "claim");
      const before = s.read();
      expect(s.run("enable", {}, true).reason).toBe("foreground-owner");
      expect(s.read()).toEqual(before);
      expect(s.work(items, "check", held)).toEqual({ current: true });
      s.work(items, "done", { ...held, proof: "original" });
    }
    const separate = [s.item("other", { pr: 77 })];
    const independent = s.work(separate, "claim");
    expect(s.run("enable").active).toBe(true);
    expect(s.work(separate, "check", independent)).toEqual({ current: true });
    expect(
      s.work([s.item("conflict", { pr: 42 })], "claim", {}, true).status,
    ).toBe("host");
    expect(s.run("status").actions).toBe(0);
  },
);

test(
  "old or malformed PR scope preserves prior ownership until original resolution",
  timeout,
  async () => {
    const s = setup();
    const source = s.item("source", { coverage: "covered", evidence: "base" });
    const items = [s.item("other", { needs: { [source.id]: 1 } }), source];
    const held = s.work(items, "claim");
    s.run("configure", s.config);
    for (const [pr, upstream] of [
      [undefined, null],
      [null, undefined],
      ["42", null],
      [null, 0],
    ]) {
      await transaction(join(s.cwd, ".git"), "write", (state) => {
        const [row] = state.foreground;
        row.pr = pr;
        row.upstream[0].pr = upstream;
      });
      expect(s.run("enable", {}, true).reason).toBe("foreground-owner");
      expect(s.work(items, "check", held)).toEqual({ current: true });
    }
    s.work(items, "done", { ...held, proof: "original" });
    expect(s.run("enable").active).toBe(true);
  },
);
