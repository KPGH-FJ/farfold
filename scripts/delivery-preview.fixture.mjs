import {
  requiredAffectedCommands,
  requiredWindowsAffectedCommands,
  windowsAffectedTests,
} from "./delivery-check.mjs";
import { execFileSync } from "node:child_process";
import { cpSync, rmSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

export function createPreview(
  roots,
  { adds, removes, diverged, ownerRequest, gated },
) {
  const remote = mkdtempSync(join(tmpdir(), "farfold-delivery-git-"));
  roots.push(remote);
  git(remote, "init", "--quiet");
  git(remote, "config", "user.name", "Delivery fixture");
  git(remote, "config", "user.email", "fixture@example.invalid");
  git(remote, "config", "commit.gpgsign", "false");
  function write(path) {
    const target = join(remote, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, "fixture content\n");
  }
  function commit(message) {
    git(remote, "add", "-A");
    git(remote, "commit", "--quiet", "-m", message);
    return git(remote, "rev-parse", "HEAD");
  }
  if (ownerRequest)
    for (const name of ["public-check.mjs", "public-task.mjs", "public-hooks"])
      cpSync(
        fileURLToPath(new URL("./" + name, import.meta.url)),
        join(remote, "scripts", name),
        { recursive: true },
      );
  mkdirSync(join(remote, ".github/workflows"), { recursive: true });
  writeFileSync(
    join(remote, ".github/workflows/delivery.yml"),
    gated
      ? "jobs:\n  windows-admission:\n  affected-windows:\n"
      : "jobs:\n  affected-windows:\n",
  );
  write("docs/original.md");
  removes.forEach(write);
  const initial = commit("Initial base");
  removes.forEach((file) => rmSync(join(remote, file)));
  adds.forEach(write);
  const head = commit("PR changes");
  const headTree = git(remote, "rev-parse", "HEAD^{tree}");
  let base = initial;
  let mergeTree = headTree;
  if (diverged) {
    git(remote, "checkout", "--quiet", "--detach", initial);
    write("src/base-only.ts");
    base = commit("Advance base independently");
    git(remote, "merge", "--quiet", "--no-ff", "--no-commit", head);
    mergeTree = git(remote, "write-tree");
  }
  const merge = git(
    remote,
    "commit-tree",
    mergeTree,
    "-p",
    base,
    "-p",
    head,
    "-m",
    "Synthetic merge",
  );
  git(remote, "update-ref", "refs/pull/2/merge", merge);
  return { base, head, merge, headTree, mergeTree, remote };
}

export function reviewResponses({
  candidate,
  repoUrl,
  ownerRequest,
  freshSince,
  now,
  scope,
  previewTree,
  currentPr,
  windowsReport,
  windowsJob,
  gated,
  deliveryRuns,
}) {
  const { base, head, merge, headTree, mergeTree } = candidate;
  const pr = {
    url: `${repoUrl}/pull/2`,
    title: ownerRequest?.title ?? "Synthetic delivery",
    body: ownerRequest?.body ?? "Synthetic PR description",
    state: "OPEN",
    createdAt: freshSince,
    isDraft: false,
    baseRefName: "main",
    baseRefOid: deliveryRuns?.[0]?.metadataBase ?? base,
    headRefOid: head,
    mergeable: "MERGEABLE",
    potentialMergeCommit: { oid: merge },
  };
  const preview = {
    sha: merge,
    parents: [{ sha: base }, { sha: head }],
    tree: { sha: previewTree ?? mergeTree },
  };
  const ghResults = {
    pr,
    currentPr: { ...pr, ...currentPr },
    [`git/commits/${merge}`]: preview,
    [`git/commits/${head}`]: { sha: head, tree: { sha: headTree } },
    "git/ref/heads/main": { object: { sha: base } },
    "branches/main": { commit: { sha: base }, protected: true },
    windows: {
      mode: "affected-windows",
      platform: "win32-x64",
      base,
      head: merge,
      inputsStable: true,
      results: requiredWindowsAffectedCommands(base, merge).map((command) => ({
        command,
        exitCode: 0,
      })),
      tests: windowsAffectedTests.map((name) => ({
        name,
        passed: 1,
        failed: 0,
        ignored: 0,
      })),
      ...windowsReport,
    },
    report: {
      mode: "affected",
      base,
      head: merge,
      inputsStable: true,
      results: requiredAffectedCommands(scope, base, merge).map((command) => ({
        command,
        exitCode: 0,
      })),
    },
  };
  const runs = (deliveryRuns ?? [{}]).map((options, index) => {
    const id = options.id ?? index + 1;
    const run = {
      id,
      run_attempt: 1,
      head_sha: head,
      event: "pull_request",
      path: ".github/workflows/delivery.yml",
      status: "completed",
      conclusion: "success",
      pull_requests: [{ number: 2 }],
      ...options.run,
    };
    const affected = scope.frontend || scope.macNative;
    const jobs = [
      ["Delivery scope and tooling", "ubuntu-24.04", "success"],
      [
        "Affected engineering checks",
        scope.macNative ? "macos-15" : "ubuntu-24.04",
        affected ? "success" : "skipped",
      ],
      [
        "Windows affected engineering checks",
        "windows-2022",
        scope.windowsNative ? windowsJob : "skipped",
      ],
      ...(gated && !options.legacy
        ? [
            [
              "Windows scheduling after Mac assignment",
              "ubuntu-24.04",
              scope.macNative && scope.windowsNative && run.run_attempt > 1
                ? "success"
                : "skipped",
            ],
          ]
        : []),
      ["Farfold delivery check", "ubuntu-24.04", "success"],
    ]
      .map(([name, label, conclusion], i) => ({
        name,
        id: id * 10 + i,
        run_id: id,
        run_attempt: run.run_attempt,
        head_sha: head,
        status: "completed",
        labels: [label],
        conclusion,
        ...options.jobs?.[i],
      }))
      .filter((_, i) => options.omit !== i);
    ghResults[`actions/runs/${id}/attempts/${run.run_attempt}/jobs`] = {
      jobs,
      total_count: jobs.length,
    };
    ghResults[`actions/runs/${id}`] = { ...run, ...options.current };
    ghResults[`actions/jobs/${id * 10}/logs`] = [
      "[command]/usr/bin/git log -1 --format=%H",
      options.checkout ?? merge,
      "  PR_BASE: " + (options.metadataBase ?? options.base ?? base),
      ...(options.verified
        ? [
            "preview-check=" +
              [id, run.run_attempt, base, head, merge].join("/"),
          ]
        : []),
      "  PR_HEAD: " + (options.head ?? head),
      options.scopeLog ?? "synthetic-private-delivery",
    ].join("\n");
    const artifact = (name) =>
      "download/" + id + "/" + name + "-" + run.run_attempt;
    ghResults[artifact("delivery-checks")] = ghResults.report;
    if (scope.windowsNative)
      ghResults[artifact("delivery-windows")] = ghResults.windows;
    return run;
  });
  ghResults[
    `actions/workflows/delivery.yml/runs?event=pull_request&head_sha=${head}&per_page=30`
  ] = {
    total_count: runs.length,
    workflow_runs: runs,
  };
  if (ownerRequest) {
    const review = {
      commit_sha: head,
      status: "completed",
      has_unresolved_findings: false,
    };
    const state = {
      code_review: { ...review, ...ownerRequest.code },
      security_review: {
        ...review,
        has_unresolved_findings: null,
        ...ownerRequest.security,
      },
    };
    ghResults["issues/2/comments?per_page=100"] = [
      [],
      [
        {
          user: { login: "chatgpt-codex-connector[bot]" },
          performed_via_github_app: { slug: "chatgpt-codex-connector" },
          html_url: pr.url + "#issuecomment-42",
          updated_at: now,
          body:
            "<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 " +
            JSON.stringify(state) +
            " -->",
          ...ownerRequest.comment,
        },
      ],
    ];
  }
  delete ghResults.windows;
  delete ghResults.report;
  return ghResults;
}

// Exercise the actual CLI, file transfers, second PR read and unknown request
// failures. Materialize synthetic responses once per case, not per gh process.
// Only numeric indices become filenames. No payload is interpolated into sh.
export function prepareGitHubFixture(root, responses) {
  const keys = Object.keys(responses);
  for (const [i, key] of keys.entries()) {
    if (/[\r\n]/.test(key)) throw Error("Invalid fixture key");
    const value = responses[key];
    if (value === undefined) continue;
    writeFileSync(
      join(root, "response-" + i),
      key.endsWith("/logs") ? value + "\n" : JSON.stringify(value),
    );
  }
  writeFileSync(join(root, "response-keys"), keys.join("\n") + "\n");
  writeFileSync(
    join(root, "gh"),
    `#!/bin/sh
set -eu
echo synthetic-private-delivery >&2
case "$1/$2" in
  pr/view)
    key=pr
    if test -e gh-pr-read; then key=currentPr; fi
    : >gh-pr-read ;;
  run/download)
    test "$4/$6" = "--name/--dir"
    case "$5" in
      delivery-checks-*) name=delivery-checks ;;
      delivery-windows-*) name=delivery-windows ;;
      *) exit 8 ;;
    esac
    key="download/$3/$5"
    exec >"$7/$name.json" ;;
  api/repos/'{owner}'/'{repo}'/*) key=\${2#*/*/*/} ;;
  *) exit 8 ;;
esac
i=0
while IFS= read -r path; do
  if test "$key" = "$path"; then exec cat "response-$i"; fi
  i=$((i+1))
done < response-keys
exit 8
`,
    { mode: 0o700 },
  );
}
