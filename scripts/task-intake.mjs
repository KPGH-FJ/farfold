import { previewMatches } from "./delivery-attempt.mjs";
import { markdownContentLines } from "./task-scenarios.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const source = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sha = /^[a-f0-9]{40}$/;
const plan = "plans/agent-access.md";
const offlineWarning = "当前许可、候选和桌面状态未知。";
const limits = { encoding: "utf8", stdio: "pipe", timeout: 12000 };
function git(cwd, ...args) {
  return execFileSync(
    "git",
    [
      "--no-optional-locks",
      "--no-replace-objects",
      "-c",
      "core.fsmonitor=false",
      ...args,
    ],
    { ...limits, cwd },
  ).trim();
}
export function commonDir(cwd) {
  return realpathSync(
    git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"),
  );
}

export function sameRepository(cwd = process.cwd()) {
  try {
    if (
      [
        "GIT_DIR",
        "GIT_COMMON_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_OBJECT_DIRECTORY",
      ].some((key) => Object.hasOwn(process.env, key))
    )
      return false;
    return commonDir(source) === commonDir(cwd);
  } catch {
    return false;
  }
}

export function referencedPRs(text) {
  const refs = new Set();
  for (const [, a, b] of text.matchAll(
    /(?:\/pull\/|#)([1-9]\d{0,7})(?:[–-]#?([1-9]\d{0,7}))?/g,
  )) {
    refs.add(Number(a));
    if (b) {
      if (Number(b) - Number(a) <= 100)
        for (let n = Number(a) + 1; n < Number(b); n++) refs.add(n);
      refs.add(Number(b));
    }
  }
  return refs;
}

// Only the entrypoint's explicit routes establish a relationship. A mention
// in evidence, a fenced example or an old paragraph never assigns a writer.
export function taskRoutes(text, known) {
  const entries = [];
  let section;
  for (const line of markdownContentLines(text)) {
    if (/^#/.test(line)) section = line;
    if (!["## 当前可做", "## 已结历史"].includes(section)) continue;
    const match = /^- \*\*(无编号|[A-Z0-9 -]+)\*\* · (.+)$/.exec(line);
    if (!match) {
      if (known)
        assert.ok(!line.startsWith("- **"), "任务入口缺少明确的原编号");
      continue;
    }
    const unnumbered = match[1] === "无编号";
    const ids = unnumbered ? [] : match[1].split(" ");
    if (known)
      for (const id of ids) assert.ok(known.has(id), "任务入口的原编号未知");
    const current = section === "## 当前可做";
    const refs = [...referencedPRs(match[2])];
    if (current) assert.ok(refs.length <= 1, "在途目标应各列一个入口");
    const entry = { ids, current, refs, text: match[2] };
    if (unnumbered) {
      const route =
        /^\[[^\[\]\\`]+\]\((active\/[a-zA-Z0-9_-]+\.md)#当前执行位置\) /.exec(
          match[2],
        );
      const id = refs[0];
      assert.ok(
        route &&
          refs.length === 1 &&
          match[2].startsWith(
            "[#" + id + "](https://github.com/KPGH-FJ/farfold/pull/" + id + ")",
            route[0].length,
          ),
        "无编号入口须链接任务计划和单个 PR",
      );
      entry.plan = "plans/" + route[1];
    }
    entries.push(entry);
  }
  return entries;
}

export function routedBasis(text) {
  const routes = taskRoutes(text);
  if (routes.length)
    return routes
      .filter((row) => row.current)
      .map((row) => row.text)
      .join("\n");
  // Old main has no declarations. Show its explicitly linked active items
  // for comparison only. Never elevate references in the historical appendix.
  let section;
  return [...markdownContentLines(text)]
    .flatMap((line) => {
      if (/^#/.test(line)) section = line;
      if (section === "## 当前可做" && /^- \*\*\[/.test(line)) return [line];
      if (
        section === "## 到期接回与边界" &&
        /^\d+\. \*\*分开收尾。\*\*/.test(line)
      )
        return [...line.matchAll(/#\d+(?=\]\(active\/| 由原)/g)].map(
          (m) => m[0],
        );
      return [];
    })
    .join("\n");
}

// Query only the fixed repository. The only variable is GitHub's own cursor.
// Do not send local branch names, task IDs or numbers extracted from a plan.
function githubPage(timeout, cursor, delivery = false) {
  const query = `query($after:String) {
    repository(owner:"KPGH-FJ",name:"farfold") {
      ref(qualifiedName:"refs/heads/main"){target{oid}}
      ${cursor === null ? `recent:pullRequests(first:100,states:[MERGED,CLOSED],orderBy:{field:UPDATED_AT,direction:DESC}){nodes{number state ${delivery ? "baseRefName headRefOid mergeCommit{oid}" : ""}}}` : ""}
      pullRequests(first:100,states:OPEN,orderBy:{field:CREATED_AT,direction:ASC},after:$after) {
        pageInfo{hasNextPage endCursor}
        nodes{number isDraft baseRefName baseRefOid headRefOid ${delivery ? "reviewDecision mergeStateStatus" : ""} potentialMergeCommit{oid parents(first:3){nodes{oid}}}}
      }
    }
  }`;
  return JSON.parse(
    execFileSync(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        "graphql",
        "-f",
        "query=" + query,
        ...(cursor === null ? [] : ["-f", "after=" + cursor]),
      ],
      { ...limits, timeout },
    ),
  );
}

export function readDeliveryRemote() {
  return readRemote(limits.timeout, (timeout, cursor) =>
    githubPage(timeout, cursor, true),
  );
}

export function readRemote(
  timeout = limits.timeout,
  request = githubPage,
  beforeRequest = (remaining) => remaining,
) {
  assert.ok(Number.isSafeInteger(timeout) && timeout > 0);
  const until = performance.now() + Math.min(limits.timeout, timeout);
  const prs = [],
    cursors = new Set(),
    numbers = new Set();
  let main,
    recent,
    cursor = null;
  do {
    const remaining = Math.floor(until - performance.now());
    assert.ok(remaining > 0);
    const { data, errors } = request(beforeRequest(remaining), cursor);
    assert.ok(!errors);
    const repo = data.repository;
    const { ref, pullRequests } = repo;
    if (cursor === null) {
      main = ref.target.oid;
      assert.match(main, sha);
      recent = repo.recent.nodes;
    }
    assert.equal(ref.target.oid, main);
    for (const row of pullRequests.nodes) {
      assert.ok(
        Number.isSafeInteger(row.number) &&
          row.number > 0 &&
          !numbers.has(row.number),
      );
      numbers.add(row.number);
      assert.equal(typeof row.isDraft, "boolean");
      assert.match(row.headRefOid, sha);
      assert.match(row.baseRefOid, sha);
      const p = row.potentialMergeCommit;
      const parents = p?.parents?.nodes?.map((parent) => parent.oid) ?? [];
      const targetsMain = row.baseRefName === "main";
      const valid =
        targetsMain &&
        previewMatches({
          base: main,
          head: row.headRefOid,
          preview: p?.oid,
          parents,
        });
      prs.push({
        number: row.number,
        head: row.headRefOid,
        base: valid ? main : row.baseRefOid,
        ...(valid && { parents }),
        ...(valid && main !== row.baseRefOid && { prBase: row.baseRefOid }),
        targetsMain,
        draft: row.isDraft,
        ...(Object.hasOwn(row, "mergeStateStatus") && {
          mergeState: row.mergeStateStatus,
          review: row.reviewDecision ?? null,
        }),
        preview: valid ? p.oid : null,
      });
    }
    const info = pullRequests.pageInfo;
    if (info.hasNextPage === false) break;
    cursor = info.endCursor;
    assert.ok(
      info.hasNextPage === true &&
        typeof cursor === "string" &&
        cursor &&
        !cursors.has(cursor),
    );
    cursors.add(cursor);
  } while (true);
  return {
    main,
    prs,
    recent,
    partial: false,
    checkedAt: new Date().toISOString(),
  };
}

// A plan mention determines where to look for the owner, never permission.
// Only a positive result from the same query can classify an absent reference.
export function describePulls(basis, remote, head) {
  const remaining = referencedPRs(basis);
  const summary = [],
    related = [],
    other = [];
  for (const row of remote.prs) {
    const planned = remaining.delete(row.number);
    const detail =
      row.head === head || basis.includes("/pull/" + row.number + ")");
    const label =
      "#" +
      row.number +
      (detail
        ? (row.draft ? " 草稿 " : " ") +
          row.head +
          " · 预览 " +
          (row.preview ?? "未知")
        : "@" + row.head.slice(0, 9));
    const reason =
      row.targetsMain === false
        ? "非主线"
        : row.base !== remote.main
          ? "旧基线"
          : !row.preview
            ? "预览未知"
            : "";
    const note =
      label +
      (reason
        ? "(" + reason + ")"
        : row.prBase
          ? "(元数据基线 " +
            row.prBase.slice(0, 9) +
            "，已核当前双亲，另核实际检出)"
          : "");
    if (!planned) other.push(note);
    else if (detail)
      summary.push(
        note +
          (row.targetsMain === false
            ? ""
            : " · 只读诊断 node scripts/delivery-pr.mjs --diagnose " +
              row.number),
      );
    else related.push(note);
  }
  if (related.length) summary.push("在途 " + related.join(" "));
  if (other.length)
    summary.push("主线计划未关联，仅提示，不派发 " + other.join(" "));
  if (remote.partial) summary.push("在途清单不完整，缺项须单查。");
  else
    for (const [state, label] of [
      ["MERGED", "已合入，核主线结果与替代去向，不按旧计划重派"],
      ["CLOSED", "已关闭，原主责核替代去向"],
    ]) {
      const matches = (remote.recent ?? []).filter(
        (p) => p.state === state && remaining.delete(p.number),
      );
      if (matches.length)
        summary.push(
          label + " " + matches.map((p) => "#" + p.number).join(" "),
        );
    }
  if (remaining.size)
    summary.push(
      "状态待核 " +
        [...remaining].map((n) => "#" + n).join(" ") +
        "，查原件和替代关系。",
    );
  summary.push(
    "主 Agent 先与原主责核接回情况。合入、关闭均不能证明实装或覆盖，按主线包含关系和交付原件核实。换会话按原任务与运行查负责人原指令、已用次数和下一动作。报告与示例不授权，结果未知不重发。",
  );
  return summary;
}

export function intake({
  cwd = process.cwd(),
  root = source,
  remote,
  lastCheck,
} = {}) {
  try {
    assert.equal(commonDir(root), commonDir(cwd));
    const head = git(cwd, "rev-parse", "HEAD");
    const reader = git(root, "rev-parse", "HEAD");
    const branch = git(cwd, "rev-parse", "--abbrev-ref", "HEAD");
    const base =
      remote?.main ??
      git(cwd, "rev-parse", "--verify", "refs/remotes/origin/main");
    assert.ok([head, reader, base].every((s) => sha.test(s)));
    const branchState = git(
      cwd,
      "rev-list",
      "--left-right",
      "--count",
      base + "..." + head,
    )
      .split(/\s+/)
      .map(Number);
    const [behind, ahead] = branchState;
    const entryBehind = Number(
      git(root, "rev-list", "--count", reader + ".." + base),
    );
    const clean = !git(
      root,
      "status",
      "--porcelain",
      "--untracked-files=normal",
      "--",
      "AGENTS.md",
      "plans",
      "docs/specs",
      "docs/status.md",
      "docs/agent-access-requirements.md",
      "scripts",
    );
    const changes = git(
      cwd,
      "diff",
      "--name-only",
      base + "..." + head,
      "--",
      "plans/active",
      "docs/status.md",
    )
      .split("\n")
      .filter(Boolean);
    const summary = [
      remote
        ? "GitHub 核对 " + remote.checkedAt
        : "远端未核，最近成功核对 " +
          (lastCheck?.checkedAt ?? "未知") +
          (lastCheck?.main ? " @ " + lastCheck.main : "") +
          "。" +
          offlineWarning,
      (remote ? "main " : "本地 origin/main ") +
        base +
        " · 所在树 " +
        branch +
        " " +
        head +
        " · 落后 " +
        behind +
        " / 独有 " +
        ahead +
        " · 入口 " +
        reader,
      entryBehind
        ? "入口落后，暂停依赖版本的动作。请从已核主线重查。"
        : !clean || reader !== base
          ? "入口含本地或候选差异，仅供复核，不能授权。"
          : "入口与基线一致，仍须核负责人最新指令和实装原件。",
      behind
        ? "旧树的停工与待办只作历史。按当前计划查重，保留原树本项证据。"
        : null,
      changes.length
        ? "分支进度差异用 git diff " +
          base +
          "...HEAD -- plans/active docs/status.md 核对。"
        : null,
    ];
    const mainPlan = git(root, "show", base + ":" + plan);
    const basis = routedBasis(mainPlan);
    if (remote) {
      if (reader !== base || !clean)
        summary.push("关联按上述 main 计划核对，以下入口的候选差异仅供复核。");
      summary.push(...describePulls(basis, remote, head));
    }
    const planned = referencedPRs(basis);
    const activePulls =
      remote && !remote.partial
        ? remote.prs
            .filter((r) => r.targetsMain && planned.has(r.number))
            .map((r) => r.number)
        : [];
    return {
      summary: summary.filter(Boolean),
      stale: entryBehind > 0,
      current: !!remote && !remote.partial && clean && reader === base,
      behind,
      head,
      routes: taskRoutes(mainPlan)
        .filter((r) => r.current)
        .map(({ ids, refs }) => ({ ids, refs })),
      base,
      activePulls,
    };
  } catch {
    return {
      stale: true,
      summary: [
        "基线或工作树关系未知。最近核实 " +
          (remote?.checkedAt ?? lastCheck?.checkedAt ?? "未知") +
          "。先核同库主线、当前任务和实装原件，禁止照旧记录派发。",
        ...(remote ? [] : [offlineWarning]),
        ...(remote?.prs?.length
          ? [
              "计划关系未知，远端开放项仅提示，不派发 " +
                remote.prs
                  .map((p) => "#" + p.number + "@" + p.head.slice(0, 9))
                  .join(" "),
            ]
          : []),
      ],
    };
  }
}
