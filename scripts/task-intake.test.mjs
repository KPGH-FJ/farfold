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
  expect(lines).toMatch(/已合入.*#202/);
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
it("retains remote evidence without guessing a plan when the main object is unavailable", () => {
  const remote = readRemote(5000, () => page([42, 43]));
  const view = intake({ remote });
  expect(view.stale).toBe(true);
  expect(view.summary.join(" ")).toMatch(/仅提示.*#42.*#43/);
});
