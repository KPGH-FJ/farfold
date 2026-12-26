import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { intake, readRemote, describePulls } from "./task-intake.mjs";
const main = "a".repeat(40),
  head = "b".repeat(40),
  old = "c".repeat(40);
const row = (number, base = main) => ({
  number,
  baseRefName: "main",
  baseRefOid: base,
  headRefOid: head,
  isDraft: true,
  potentialMergeCommit: {
    oid: "d".repeat(40),
    parents: { nodes: [{ oid: base }, { oid: head }] },
  },
});
function page(numbers, cursor = null, base = main) {
  return {
    data: {
      repository: {
        ref: { target: { oid: base } },
        recent: { nodes: [{ number: 202, state: "MERGED" }] },
        pullRequests: {
          nodes: numbers.map((n) => row(n)),
          pageInfo: { hasNextPage: !!cursor, endCursor: cursor },
        },
      },
    },
  };
}
it("keeps the complete open inventory independent of plan mentions or the current checkout", () => {
  const pages = [
    page([200, ...Array.from({ length: 21 }, (_, i) => 207 + i)], "next"),
    page([229, 230, 232, 233]),
  ];
  const remote = readRemote(5000, (_, cursor) => {
    expect(cursor).toBe(pages.length === 2 ? null : "next");
    return pages.shift();
  });
  const basis = "#200 #202 #207–#227 #229 #230";
  const lines = describePulls(basis, remote, old).join("\n");
  expect(remote.prs).toHaveLength(26);
  expect(lines).toMatch(/未关联.*#232.*#233/);
  expect(lines).toMatch(/已合入.*不按旧计划重派.*#202/);
  expect(lines).not.toMatch(/在途.*#202/);
  expect(lines).toContain("不派发");
  expect(lines).toContain("主责");
  expect(lines.match(/#\d+/g)).toHaveLength(27);
});
it("keeps missing, other-base and conflicted PRs distinct from merged work", () => {
  const data = page([1, 2, 3]);
  const [a, b, c] = data.data.repository.pullRequests.nodes;
  a.potentialMergeCommit = null;
  b.baseRefName = "another";
  c.potentialMergeCommit.parents.nodes.reverse();
  const remote = readRemote(5000, () => data);
  expect(remote.prs.map((r) => r.preview)).toEqual([null, null, null]);
  const summary = describePulls("#1 #2 #3 #4", remote, old).join("\n");
  expect(summary).toMatch(/#1.*预览未知/);
  expect(summary).toMatch(/#2.*非主线/);
  expect(summary).toMatch(/待核.*#4/);
  expect(summary).not.toMatch(/已合入/);
});
it("never treats inconsistent pages as a complete set", () => {
  for (const second of [
    page([1]),
    page([2], null, old),
    page([2], "next"),
    { errors: [{}] },
  ]) {
    const pages = [page([1], "next"), second];
    expect(() => readRemote(5000, () => pages.shift())).toThrow();
  }
});
it("does not use partial or offline history to retire missing items", () => {
  const remote = readRemote(5000, () => page([1]));
  const out = describePulls("#1 #202", { ...remote, partial: true }, old).join(
    "\n",
  );
  expect(out).toMatch(/不完整/);
  expect(out).not.toMatch(/已合入/);
  expect(intake({ lastCheck: { main } }).summary.join(" ")).toContain(
    "当前许可、候选和桌面状态未知",
  );
});
it("keeps the offline warning with and without a local main ref", () => {
  const root = mkdtempSync(join(tmpdir(), "farfold-intake-"));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)),
  );
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      env,
      stdio: "pipe",
      encoding: "utf8",
    }).trim();
  try {
    git("init", "-q", "--template=");
    mkdirSync(join(root, "plans"));
    writeFileSync(join(root, "plans/agent-access.md"), "#42\n");
    git("add", "plans/agent-access.md");
    const id = git(
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgSign=false",
      "commit-tree",
      git("write-tree"),
      "-m",
      "preview",
    );
    git("update-ref", "--no-deref", "HEAD", id);
    git("update-ref", "refs/remotes/pull/42/merge", id);
    const lastCheck = { main: id, checkedAt: "2026-12-11T00:00:00Z" };
    const read = () => intake({ cwd: root, root, lastCheck });
    const missing = read();
    expect(missing.stale).toBe(true);
    expect(missing.base).toBeUndefined();
    expect(missing.summary.join(" ")).toContain("禁止照旧记录派发");
    git("update-ref", "refs/remotes/origin/main", id);
    const local = read();
    expect(local).toMatchObject({ stale: false, base: id });
    for (const view of [missing, local]) {
      const summary = view.summary.join(" ");
      expect(summary).toContain(lastCheck.checkedAt);
      expect(summary).toContain("当前许可、候选和桌面状态未知");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
it("retains remote evidence without guessing a plan when the main object is unavailable", () => {
  const remote = readRemote(5000, () => page([42, 43]));
  const view = intake({ remote });
  expect(view.stale).toBe(true);
  expect(view.summary.join(" ")).toMatch(/仅提示.*#42.*#43/);
});
it("只用当前明确关联，不用全文命中或示例认领", async () => {
  const { routedBasis, taskRoutes } = await import("./task-intake.mjs");
  const input = [
    "## 当前可做",
    "- **P25 P26** · 网页授权 #227",
    "~~~",
    "- **P01** · 示例 #232",
    "~~~",
    "## 已结历史",
    "- **P01** · 已交付 #232",
    "## 证据",
    "#224",
  ].join("\n");
  expect([...taskRoutes(input)]).toHaveLength(2);
  expect(routedBasis(input)).toBe("网页授权 #227");
  expect(
    routedBasis(
      "## 当前可做\n- **[网页授权 #227](link)。** 主 Agent\n## 已结历史\n#232",
    ),
  ).toContain("#227");
  expect(() => taskRoutes(input, new Set(["P01", "P25"]))).toThrow();
});

it("保留前版明确归属，不认证据里的交叉引用", async () => {
  const { routedBasis } = await import("./task-intake.mjs");
  expect(
    routedBasis(
      "## 到期接回与边界\n4. **分开收尾。** [#200](active/windows-desktop.md) 含 #202。#209 由原开发者核。",
    ),
  ).toBe("#200\n#209");
});
it("anchors a stale PR base only to the live main and exact preview parents", () => {
  const data = page([1, 2, 3, 4]);
  const rows = data.data.repository.pullRequests.nodes;
  for (const item of rows) item.baseRefOid = old;
  rows[1].potentialMergeCommit.parents.nodes[0].oid = old;
  rows[2].potentialMergeCommit.parents.nodes.push({ oid: old });
  rows[3].baseRefName = "release";
  const remote = readRemote(5000, () => data);
  expect(remote.prs[0]).toMatchObject({
    base: main,
    prBase: old,
    preview: "d".repeat(40),
  });
  expect(remote.prs.slice(1).map((p) => p.preview)).toEqual([null, null, null]);
  expect(describePulls("#1", remote, head).join("\n")).toContain("元数据");
});

it("resumes only the exact scope run for matching live parents with old metadata", async () => {
  const { check } = await import("./task-events.mjs");
  const { candidateState } = await import("./task-host-config.mjs");
  const data = page([2]);
  data.data.repository.pullRequests.nodes[0].baseRefOid = old;
  const remote = readRemote(5000, () => data),
    pr = remote.prs[0],
    preview = pr.preview;
  const input = {
    kind: "ci",
    goal: "P47",
    platform: "dual",
    pr: 2,
    run: 15,
    attempt: 2,
    base: main,
    head,
    preview,
  };
  const ctx = { mode: "main", version: main },
    job = { pr: 2, input };
  const run = {
    id: 15,
    run_attempt: 2,
    event: "pull_request",
    path: ".github/workflows/delivery.yml",
    head_sha: head,
    pull_requests: [{ number: 2, base: { sha: old }, head: { sha: head } }],
    status: "completed",
    conclusion: "success",
  };
  const scope = {
    name: "Delivery scope and tooling",
    status: "completed",
    id: 77,
    conclusion: "success",
    run_id: 15,
    run_attempt: 2,
    head_sha: head,
  };
  const log = [
    "[command]/usr/bin/git log -1 --format=%H",
    preview,
    "  PR_HEAD: " + head,
    "  PR_BASE: " + old,
    "preview-check=15/2/" + main + "/" + head + "/" + preview,
  ].join("\n");
  const read =
    (override = {}) =>
    (path) =>
      override[path] ??
      {
        "actions/runs/15": run,
        "actions/runs/15/attempts/2/jobs": { total_count: 1, jobs: [scope] },
        "actions/jobs/77/logs": log,
      }[path];
  expect(candidateState(ctx, job, remote)).toBe("current");
  expect(check(input, remote, "", read())).toBe("success");
  expect(
    check(
      input,
      remote,
      "",
      read({ "actions/runs/15": { ...run, conclusion: "failure" } }),
    ),
  ).toBe("failure");
  for (const patch of [
    { "actions/jobs/77/logs": "" },
    {
      "actions/runs/15/attempts/2/jobs": {
        total_count: 1,
        jobs: [{ ...scope, conclusion: "failure" }],
      },
    },
    {
      "actions/runs/15/attempts/2/jobs": {
        total_count: 1,
        jobs: [{ ...scope, run_attempt: 1 }],
      },
    },
  ])
    expect(check(input, remote, "", read(patch))).toBe("unknown");
  const legacyLog = log.split("preview-check=")[0];
  const normal = readRemote(5000, () => page([2]));
  const freshRun = {
    ...run,
    pull_requests: [{ number: 2, base: { sha: main }, head: { sha: head } }],
  };
  const normalCheck = (text) =>
    check(
      input,
      normal,
      "",
      read({ "actions/runs/15": freshRun, "actions/jobs/77/logs": text }),
    );
  expect(normalCheck(legacyLog.replace(old, main))).toBe("success");
  expect(normalCheck(legacyLog.replace(old, main).replace(preview, old))).toBe(
    "stale",
  );
  expect(normalCheck("")).toBe("unknown");
  expect(
    check(input, remote, "", read({ "actions/jobs/77/logs": legacyLog })),
  ).toBe("stale");
  expect(
    check(
      input,
      remote,
      "",
      read({ "actions/jobs/77/logs": log.replace(preview, old) }),
    ),
  ).toBe("stale");
  for (const changed of [
    { ...remote, main: old },
    { ...remote, prs: [{ ...pr, preview: old }] },
  ]) {
    expect(check(input, changed, "", read())).toBe("stale");
    expect(candidateState(ctx, job, changed)).toBe("stale");
  }
});

it("uses a declared unnumbered plan only for the linked active PR", async () => {
  const { taskRoutes, routedBasis } = await import("./task-intake.mjs");
  const entry =
    "- **无编号** · [交付](active/recovery.md#当前执行位置) [#41](https://github.com/KPGH-FJ/farfold/pull/41)";
  const input = [
    "## 当前可做",
    entry,
    "- **P01** · 原任务 #42",
    "关联材料 #43",
    "## 已结历史",
    entry.replaceAll("41", "40"),
  ].join("\n");
  const known = new Set(["P01"]);
  expect(taskRoutes(input, known)[0]).toMatchObject({
    ids: [],
    plan: "plans/active/recovery.md",
    refs: [41],
  });
  for (const start of ["#41]", "`[#41]", "![#41]", "\\[#41]"]) {
    expect(() => taskRoutes(input.replace("[#41]", start), known)).toThrow();
  }
  const basis = routedBasis(input);
  const remote = readRemote(5000, () => page([42, 43]));
  remote.recent = [
    { state: "MERGED", number: 41 },
    { state: "CLOSED", number: 40 },
  ];
  const summary = describePulls(basis, remote, head).join("\n");
  expect(summary).toMatch(/已合入.*#41/);
  expect(summary).toMatch(/未关联.*#43/);
  expect(summary).not.toContain("#40");
  expect(() =>
    taskRoutes(input.replace("active/recovery", "../other"), known),
  ).toThrow();
  expect(() => taskRoutes(input.replace("#41", "#41 #99"), known)).toThrow();
  for (const bad of ["other/repo/pull", "KPGH-FJ/farfold/issues"]) {
    expect(() =>
      taskRoutes(input.replace("KPGH-FJ/farfold/pull", bad), known),
    ).toThrow();
  }
  expect(() =>
    taskRoutes(input.replace("pull/41", "pull/45"), known),
  ).toThrow();
  expect(() => taskRoutes(input.replace(/\[#41.*/, "主责核"), known)).toThrow();
});
