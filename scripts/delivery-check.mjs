import { execFileSync, spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import {
  buildSpaceNotice,
  checkBuildFixtures,
  checkEnvironment,
  freeBytes,
} from "./delivery-check-environment.mjs";
import { classifyDeliveryPaths, syncCategory } from "./delivery-scope.mjs";

const pnpm = (...args) => ["corepack", "pnpm", ...args];
const cargo = (subcommand, ...args) => [
  "cargo",
  subcommand,
  ...(subcommand === "fmt" ? ["--check"] : []),
  "--manifest-path",
  "src-tauri/Cargo.toml",
  ...args,
];
export const stableChecks = [
  pnpm("format:check"),
  pnpm("typecheck"),
  pnpm("test"),
  pnpm("build"),
  cargo("fmt"),
  cargo("clippy", "--locked", "--", "-D", "warnings"),
  cargo("test", "--locked"),
];

// Run named, source-backed controls instead of letting a successful empty
// Cargo filter stand in for Windows worktree coverage.
export const windowsAffectedTests = [
  "worktrees::tests::existing_branch_and_checkout_transforms_modes_links_are_preserved",
  "worktrees::create::windows::tests::public_create_materializes_selected_old_oid_and_source_profile_without_touching_source",
  "worktrees::create::windows::tests::selected_custom_filter_is_rejected_before_target_or_branch_creation",
  "worktrees::windows_tests::expired_or_missing_conditions_refuse_before_retirement_or_durable_intent",
];

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: "pipe" });
}

const commitId = /^[a-f0-9]{40}$/;
// Match delivery-pr's complete base-to-preview diff, including both
// paths of moves and changes hidden by local Git preferences.
const nameOptions = [
  "--no-ext-diff",
  "--no-textconv",
  "--no-relative",
  "--ignore-submodules=none",
  "--name-only",
  "--no-renames",
  "-z",
];
function changedPaths(base, head, read = git) {
  if (!commitId.test(base ?? "")) throw new Error("Supply the full base SHA.");
  return read("diff", ...nameOptions, base, head, "--")
    .split("\0")
    .filter(Boolean);
}

// Local advice on committed sources only. Count the final line even without
// a newline. Literal paths and NUL separators also cover moves and odd names.
function warnLongSources(paths, head) {
  const sources = paths.filter((path) =>
    /\.(?:[cm]?[jt]sx?|rs|css|html|sh|ps1|py|swift|ya?ml)$/i.test(path),
  );
  if (!sources.length) return;
  const result = spawnSync(
    "git",
    [
      "--no-replace-objects",
      "--literal-pathspecs",
      "grep",
      "--threads=1",
      "--no-textconv",
      "--no-color",
      "-aGcz",
      "-e",
      "^",
      head,
      "--",
      ...sources,
    ],
    { encoding: "utf8", timeout: 5000 },
  );
  // An empty or deleted file has no matches. Never interpret a failed count
  // as a clean bill of health, or turn it into a new delivery requirement.
  if (result.error || result.stderr || ![0, 1].includes(result.status)) {
    console.warn("未能完整核对文件行数，请在推送前按 AGENTS.md 核实。");
    return;
  }
  for (const [, name, count] of result.stdout.matchAll(/([^\0]+)\0(\d+)\n/g)) {
    const path = name.slice(head.length + 1);
    if (Number(count) > 1500 && sources.includes(path))
      console.warn(
        JSON.stringify(path) +
          " 共 " +
          count +
          " 行，推送前请按 1500 行上限拆分。",
      );
  }
}

function changeScope(base, head, advise = false, read = git) {
  const paths = changedPaths(base, head, read);
  if (advise) warnLongSources(paths, head);
  return classifyDeliveryPaths(paths);
}

// Local advice only. A push can consist of several commits, and main can
// contain unrelated changes since the PR diverged. Neither range substitutes
// for the required base-to-preview checks.
function pushScope(base, previous, head) {
  const read = (...args) => git("--no-replace-objects", ...args);
  if (![base, previous, head].every((id) => commitId.test(id)))
    throw new Error("Supply the full main and previous PR head SHAs.");
  if (read("merge-base", previous, head).trim() !== previous)
    throw new Error("Recheck the previous PR head and branch history.");
  const fork = read("merge-base", "--all", base, head).trim();
  if (!commitId.test(fork))
    throw new Error("Recheck ambiguous branch history against the PR preview.");
  const branch = changeScope(fork, head, true, read);
  const paths = changedPaths(previous, head, read);
  const increment = classifyDeliveryPaths(paths);
  let sync = null;
  let advice = "按实际交付需要核对增量，必跑检查仍以合并预览为准。";
  if (
    read("show", "-s", "--format=%P", head).trim() ===
    previous + " " + base
  ) {
    // File names alone cannot distinguish mechanical sync from resolutions,
    // including conflicts resolved by taking the main version verbatim.
    try {
      const edits = read(
        "show",
        "--format=",
        "--remerge-diff",
        ...nameOptions,
        head,
        "--",
      );
      sync = edits ? "review-resolution" : syncCategory(paths, increment);
      if (sync === "review-resolution") {
        advice = "合并含冲突处理或额外改动，逐项核对交付。";
      } else if (sync === "check-need") {
        advice =
          "仅同步公共文档。无独立交付、保全或其他实际需要时，停止批量推送。";
      } else if (sync === "review-upstream") {
        advice =
          "主线改动涉及前端或原生输入。先核依赖、相互影响和应补验范围，影响正确性时及时同步。";
      } else if (sync === "review-checks") {
        advice =
          "主线更新了检查或交付规则。先核当前预览、失败修复和回执兼容性，需要新规则时及时同步。";
      } else {
        advice =
          "仅合入主线。先核工具、策略和交付依赖。无独立需要时和下一次实质更新一起推送。";
      }
    } catch {
      sync = "unknown";
      advice = "无法核实合并是否处理冲突，按原任务核对。";
    }
    const work = [
      branch.frontend && "前端",
      branch.macNative && "Mac 原生",
      branch.windowsNative && "Windows 原生",
    ].filter(Boolean);
    if (work.length)
      advice +=
        "推送后整个分支预计重跑 " + work.join("、") + " 检查，以实际预览为准。";
  }
  return {
    base,
    previous,
    head,
    fork,
    branch,
    increment,
    incrementCount: paths.length,
    sync,
    advice,
  };
}

export function requiredAffectedCommands(
  { frontend, native, macNative = native },
  base,
  head,
) {
  return [
    ["git", "diff", "--check", base, head],
    pnpm("docs:check"),
    ...(frontend ? stableChecks.slice(1, 4) : [pnpm("test", "scripts")]),
    ...(macNative ? stableChecks.slice(4) : []),
  ];
}

export function affectedFormatCommand(paths) {
  const changedText = paths.filter(
    (file) =>
      file === ".github/pull_request_template.md" ||
      /^(?:src|scripts|docs|\.github\/workflows)\/.*\.(?:[cm]?[jt]sx?|md|ya?ml)$/.test(
        file,
      ) ||
      /^(?:plans|\.agents\/skills|evals\/development)\/.*\.(?:[cm]?[jt]sx?|json|md|ya?ml)$/.test(
        file,
      ),
  );
  return changedText.length
    ? pnpm("exec", "prettier", "--check", ...changedText)
    : null;
}

export function requiredWindowsAffectedCommands(base, head) {
  return [
    ["git", "diff", "--check", base, head],
    cargo("fmt"),
    cargo("clippy", "--locked", "--all-targets", "--", "-D", "warnings"),
    cargo("build", "--locked", "--example", "windows_process_fixture"),
    ...windowsAffectedTests.map((name) =>
      cargo("test", "--locked", "--lib", name, "--", "--exact", "--nocapture"),
    ),
    cargo("test", "--locked", "--", "--nocapture"),
  ];
}

// Stable across optional formatting, scripts-only runs and platform selection.
// Never include argument text, filesystem data, error codes or signal names.
const stepIds = new Map([
  ["git diff", "01"],
  ["pnpm exec", "02"],
  ["pnpm docs:check", "03"],
  ["pnpm typecheck", "04"],
  ["pnpm test", "05"],
  ["pnpm build", "06"],
  ["cargo fmt", "07"],
  ["cargo clippy", "08"],
  ["cargo test", "09"],
  ["cargo build", "10"],
]);

function stepId(command) {
  const [program, tool, action] = command;
  const exact =
    program === "cargo" && tool === "test"
      ? windowsAffectedTests.indexOf(command.at(-4))
      : -1;
  const key = program === "corepack" ? [tool, action] : [program, tool];
  return exact >= 0 ? String(11 + exact) : (stepIds.get(key.join(" ")) ?? "00");
}

export function publicStep({
  command,
  elapsedMs,
  exitCode,
  signal,
  error,
  exactFailed,
}) {
  const id = stepId(command);
  const ms =
    Number.isSafeInteger(elapsedMs) && elapsedMs >= 0 && elapsedMs <= 999999999
      ? elapsedMs
      : 0;
  const status =
    error !== null
      ? "error"
      : signal !== null
        ? "signal"
        : !Number.isInteger(exitCode)
          ? "error"
          : exitCode === 0 && exactFailed
            ? "invalid"
            : [0, 1, 2, 101].includes(exitCode)
              ? exitCode
              : "failure";
  return `step=${id} ms=${ms} exit=${status}`;
}

export function parseWindowsTestResult(output) {
  const runs = [...output.matchAll(/^running (\d+) tests?\r?$/gm)];
  const summaries = [
    ...output.matchAll(
      /^test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored;/gm,
    ),
  ];
  if (runs.length !== 1 || runs[0][1] !== "1" || summaries.length !== 1)
    return null;
  const [passed, failed, ignored] = summaries[0].slice(1).map(Number);
  return { passed, failed, ignored };
}

function checksFor(mode, base, head) {
  if (mode === "stable" && base === undefined) return stableChecks;
  if (mode === "affected-windows") {
    if (process.platform !== "win32" || process.arch !== "x64")
      throw new Error("Windows affected evidence requires Windows x64.");
    if (!changeScope(base, head).windowsNative)
      throw new Error(
        "Windows affected evidence requires a matching Windows change.",
      );
    return requiredWindowsAffectedCommands(base, head);
  }
  if (mode !== "affected")
    throw new Error(
      "Use stable <new-report.json> or affected[-windows] <new-report.json> <base-SHA>.",
    );
  const [whitespace, ...required] = requiredAffectedCommands(
    changeScope(base, head),
    base,
    head,
  );
  const formatting = affectedFormatCommand(
    git("diff", "--name-only", "--diff-filter=ACMRT", "-z", base, head).split(
      "\0",
    ),
  );
  return [whitespace, ...(formatting ? [formatting] : []), ...required];
}

// Public artifacts contain only fixed required commands. Prettier also runs
// on the changed files, but its arguments are untrusted path names.
export function publicDeliveryReport(
  { mode, head, base, inputsStable, results, tests, platform },
  scope,
) {
  const windows = mode === "affected-windows";
  const required = windows
    ? requiredWindowsAffectedCommands(base, head)
    : requiredAffectedCommands(scope, base, head);
  if (
    (!windows && mode !== "affected") ||
    ![head, base].every(
      (id) => typeof id === "string" && /^[a-f0-9]{40}$/.test(id),
    ) ||
    inputsStable !== true ||
    !results.every(
      ({ exitCode, signal, error }) =>
        exitCode === 0 && signal === null && error === null,
    ) ||
    (windows &&
      (!scope.windowsNative ||
        platform !== "win32-x64" ||
        tests.length !== windowsAffectedTests.length ||
        tests.some(
          ({ name, passed, failed, ignored }, index) =>
            name !== windowsAffectedTests[index] ||
            passed !== 1 ||
            failed !== 0 ||
            ignored !== 0,
        )))
  )
    throw new Error("incomplete-delivery-results");
  const checks = required.map((expected) => {
    const match = results.find(
      ({ command }) => JSON.stringify(command) === JSON.stringify(expected),
    );
    if (!match) throw new Error("missing-delivery-command");
    return { command: match.command, exitCode: match.exitCode };
  });
  return {
    mode,
    head,
    base,
    inputsStable,
    results: checks,
    ...(windows
      ? {
          platform,
          tests: tests.map(({ name, passed, failed, ignored }) => ({
            name,
            passed,
            failed,
            ignored,
          })),
        }
      : {}),
  };
}

export function trackedToolSuites(head, full = false) {
  if (!commitId.test(head)) return [];
  try {
    // Git lists scripts/ before src/. Keep every existing script index stable.
    const roots = full ? ["scripts", "src"] : ["scripts"];
    return git("ls-tree", "-r", "--name-only", head, "--", ...roots)
      .split("\n")
      .filter((path) =>
        path.startsWith("scripts/")
          ? path.endsWith(".test.mjs")
          : /^src\/.*\.test\.tsx?$/.test(path),
      );
  } catch {
    // The exact preview may not be present in a read-only checkout.
    return [];
  }
}

// One-based ASCII order of unambiguous, ordinary test functions in the
// tested tree. Include other no-argument declarations to reject collisions.
export function trackedRustCases(head) {
  if (!commitId.test(head)) return [];
  try {
    const rows = git(
      "--no-replace-objects",
      "-c",
      "protocol.allow=never",
      "grep",
      "--no-color",
      "--no-textconv",
      "--no-line-number",
      "--no-column",
      "--no-heading",
      "-h",
      "-A1",
      "-E",
      "^[[:blank:]]*#\\[(tokio::)?test|fn[[:blank:]]+[[:alnum:]_]+[[:blank:]]*\\([[:blank:]]*\\)",
      head,
      "--",
      "src-tauri/*.rs",
    ).split(/\r?\n/);
    const names = new Map();
    for (const [i, row] of rows.entries()) {
      const name = row.match(/\bfn\s+([A-Za-z_]\w*)\s*\(\s*\)/)?.[1];
      if (!name) continue;
      const attribute = /^\s*#\[cfg\([^\]]+\)\]\s*$/.test(rows[i - 1])
        ? i - 2
        : i - 1;
      const test =
        /^\s*(?:async )?fn /.test(row) &&
        /^\s*#\[(?:test|tokio::test(?:\(.*\))?)\]\s*$/.test(rows[attribute]);
      names.set(name, test && !names.has(name));
    }
    return [...names.keys()].filter((name) => names.get(name)).sort();
  } catch {
    return [];
  }
}

// libtest's captured and --nocapture failure sections differ. Require one
// complete run with the same failed name in its result row and final list.
export function rustFailureCase(head, stdout, partitioned = false) {
  const text = stdout.toString().replaceAll("\r\n", "\n");
  const summary = text.match(
    /\nfailures:\n    ([\w:]{1,512})\n\ntest result: FAILED\. (\d{1,5}) passed; 1 failed; (\d{1,5}) ignored; 0 measured; (\d{1,5}) filtered out; finished in \d+\.\d+s\n\n$/,
  );
  if (!summary) return;
  const [, failed, passed, ignored, filtered] = summary;
  if (!partitioned && filtered !== "0") return;
  const total = Number(passed) + Number(ignored) + 1;
  const first = text.indexOf("\nfailures:\n");
  const details = text.slice(first, summary.index);
  if (
    !text.startsWith(
      "\nrunning " + total + (total === 1 ? " test\n" : " tests\n"),
    ) ||
    text.includes("\nrunning ", 1) ||
    text.indexOf("\ntest result:") < summary.index ||
    first < 0 ||
    text.indexOf("\nfailures:\n", first + 1) !== summary.index ||
    (details !== "\nfailures:\n" &&
      !details.startsWith(
        "\nfailures:\n\n---- " + failed + " stdout ----\n",
      )) ||
    !/^(?:[A-Za-z_]\w*::)*[A-Za-z_]\w*$/.test(failed)
  )
    return;
  const seen = new Set();
  const leaf = failed.split("::").at(-1);
  let ok = 0,
    skipped = 0;
  for (const row of text.matchAll(
    /^test ([\w:]{1,512})(?: - should panic)? \.\.\. (ok|FAILED|ignored(?:, .*)?)$/gm,
  )) {
    const [, name, status] = row;
    if (row.index >= first || seen.has(name) || seen.size >= total) return;
    if (name !== failed && name.split("::").at(-1) === leaf) return;
    seen.add(name);
    if (status === "ok") ok++;
    else if (status === "FAILED") {
      if (name !== failed) return;
    } else skipped++;
  }
  if (
    seen.size !== total ||
    ok !== Number(passed) ||
    skipped !== Number(ignored)
  )
    return;
  const id = trackedRustCases(head).indexOf(leaf) + 1;
  if (id >= 1 && id <= 99999) return id;
}

// Vitest stderr (including test names and assertion messages) stays private.
function reportTestFailure(head, stderr, full) {
  const files = trackedToolSuites(head, full);
  const text = stripVTControlCharacters(stderr?.toString() ?? "");
  const summary = text.search(/^⎯+ Failed (Tests|Suites) [1-9]\d* ⎯+\r?$/m);
  if (summary < 0) return;
  const rows = text.slice(summary).split(/\r?\n/);
  for (const [index, line] of rows.entries()) {
    const file = line.match(
      /^ +FAIL +((?:scripts|src)\/[a-zA-Z0-9./_-]+\.test\.(?:mjs|tsx?))(?: +>|(?: +\[ \1 \])?$)/,
    )?.[1];
    if (!file) continue;
    const suite = files.indexOf(file) + 1;
    if (suite < 1 || suite > 999) continue;
    console.log("tool-suite=" + suite);
    // Only the publication tests have fixed, non-user case IDs. Preserve
    // their category without forwarding any title or assertion text.
    if (file === "scripts/delivery-public.test.mjs") {
      const id = line.match(
        /^[ ]*FAIL +scripts\/delivery-public\.test\.mjs +> +(PUB(?:0[1-9]|1[0-9]|20)) /,
      )?.[1];
      if (id) {
        const reason = rows[index + 1] ?? "";
        const category = /^Error: Test timed out in [0-9]+ms\.$/.test(reason)
          ? "timeout"
          : reason.startsWith("AssertionError:")
            ? "assertion"
            : "unknown";
        console.log("tool-case=" + id + "-" + category);
      }
    }
    break;
  }
}

// Diagnostics are optional. A sync maxBuffer can kill an otherwise successful
// test. Drain the pipe to completion and discard oversized or partial logs.
function runPublicTests(program, args, env, rust = false) {
  return new Promise((resolve) => {
    const child = spawn(program, args, {
      env,
      stdio: rust ? ["ignore", "pipe", "ignore"] : ["ignore", "ignore", "pipe"],
    });
    const stream = rust ? child.stdout : child.stderr;
    let chunks = [];
    let size = 0;
    let error;
    let grace;
    child.once("error", (err) => {
      error = err;
    });
    stream.once("error", () => {
      chunks = null;
    });
    stream.on("data", (chunk) => {
      if (!chunks) return;
      size += chunk.length;
      if (size > 16 * 1024 * 1024) chunks = null;
      else chunks.push(chunk);
    });
    // A descendant can inherit Cargo's pipe. Bound only the wait after
    // Cargo exits. Discard an incomplete stream without signalling children.
    if (rust)
      child.once("exit", (status, signal) => {
        grace = setTimeout(() => {
          chunks = null;
          stream.destroy();
          resolve({ status, signal, error });
        }, 1000);
      });
    child.once("close", (status, signal) => {
      clearTimeout(grace);
      resolve({
        status,
        signal,
        error,
        [rust ? "stdout" : "stderr"]:
          status > 0 && chunks && (!rust || stream.readableEnded)
            ? Buffer.concat(chunks)
            : null,
      });
    });
  });
}

export async function runDeliveryChecks(args) {
  const publish = args[0] === "public";
  const [mode, output, base, ...extra] = publish ? args.slice(1) : args;
  const head = git("rev-parse", "HEAD").trim();
  if (
    publish &&
    (head !== process.env.GITHUB_SHA ||
      !["scope", "affected", "affected-windows"].includes(mode))
  )
    throw new Error("invalid-public-candidate");
  if (mode === "scope") {
    if (extra.length || (publish && base !== undefined))
      throw new Error("Use scope <main-SHA> [<previous-PR-head-SHA>] locally.");
    const scope =
      base === undefined
        ? changeScope(output, head, !publish)
        : pushScope(output, base, head);
    console.log(JSON.stringify(scope));
    return;
  }
  if (!output || extra.length) throw new Error("Supply an unused report path.");
  // The report describes committed inputs. Work in progress can still use the
  // underlying commands directly. Untracked files can affect format and tests.
  const status = () => git("status", "--porcelain", "--untracked-files=normal");
  if (status())
    throw new Error("Committed check reports require a clean checkout.");
  const checks = checksFor(mode, base, head);
  const frontendBuild = checks.some(
    ([program, tool, action]) =>
      program === "corepack" && tool === "pnpm" && action === "build",
  );
  if (frontendBuild) checkBuildFixtures(".");
  const rust = checks.some(([program]) => program === "cargo")
    ? execFileSync("rustc", ["--version"], {
        encoding: "utf8",
        stdio: "pipe",
      }).trim()
    : null;
  const startedAt = new Date().toISOString();
  const windows = mode === "affected-windows";
  const space = () => (windows ? null : freeBytes("."));
  const availableBytesBefore = space();
  if (!publish && !windows && (frontendBuild || rust))
    console.log(buildSpaceNotice(availableBytesBefore));
  const tests = [];
  const results = [];
  const report = {
    mode,
    head,
    base: base ?? null,
    startedAt,
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    rust,
    availableBytesBefore,
    results,
    ...(windows ? { tests } : {}),
  };
  // Interrupted runs retain stage timings but cannot pass evidence validation.
  function save(progress, flag) {
    if (publish) return;
    writeFileSync(
      output,
      JSON.stringify({ ...report, ...progress }, null, 2) + "\n",
      { flag, mode: 0o600 },
    );
  }
  const commandFailed = ({ exitCode, signal, error }) =>
    exitCode !== 0 || signal !== null || error !== null;
  const exactTestFailed = ({ passed, failed, ignored }) =>
    passed !== 1 || failed !== 0 || ignored !== 0;
  const fullWindowsSuite = windows ? checks.at(-1) : null;
  let rustOutput;
  for (const command of checks) {
    if (
      command === fullWindowsSuite &&
      (results.some(commandFailed) || tests.some(exactTestFailed))
    ) {
      if (publish) console.log("step=09 ms=0 exit=deferred");
      else
        console.log(
          "[delivery] Full Windows suite deferred because earlier required checks failed.",
        );
      break;
    }
    // Collect independent diagnostics (including tests and Rust formatting).
    // A failed prerequisite still fails the job and prevents any public receipt.
    if (
      ((publish && mode === "affected") ||
        (mode === "stable" && process.platform === "darwin")) &&
      results.some(commandFailed) &&
      ["06", "08", "09"].includes(stepId(command))
    ) {
      if (publish) console.log(`step=${stepId(command)} ms=0 exit=deferred`);
      else
        console.log(
          `[delivery] Deferred ${command.join(" ")} after a failed prerequisite. Recheck all seven after fixing it.`,
        );
      continue;
    }
    const [program, ...args] = command;
    const availableBytes = space();
    save(
      {
        inputsStable: false,
        pending: {
          command,
          startedAt: new Date().toISOString(),
          availableBytes,
        },
      },
      results.length ? "w" : "wx",
    );
    if (!publish) console.log(`[delivery] ${[program, ...args].join(" ")}`);
    const start = performance.now();
    const testName =
      windows &&
      program === "cargo" &&
      args[0] === "test" &&
      windowsAffectedTests.includes(args.at(-4))
        ? args.at(-4)
        : undefined;
    const env =
      process.platform === "darwin" ? checkEnvironment(command) : process.env;
    const reportTests =
      publish &&
      program === "corepack" &&
      args[0] === "pnpm" &&
      args[1] === "test";
    const reportRust =
      publish && command === (fullWindowsSuite ?? stableChecks.at(-1));
    const result =
      reportTests || reportRust
        ? await runPublicTests(program, args, env, reportRust)
        : spawnSync(program, args, {
            env,
            ...(testName
              ? {
                  stdio: ["ignore", "pipe", publish ? "ignore" : "inherit"],
                  encoding: "utf8",
                  maxBuffer: 4 * 1024 * 1024,
                }
              : { stdio: publish ? "ignore" : "inherit" }),
          });
    if (reportTests && result.stderr && !result.error && !result.signal)
      reportTestFailure(head, result.stderr, args.length === 2);
    if (reportRust && result.status === 101 && !result.error && !result.signal)
      rustOutput = result.stdout;
    if (testName) {
      const stdout = result.stdout ?? "";
      if (!publish) process.stdout.write(stdout);
      const counts = parseWindowsTestResult(stdout);
      tests.push({
        name: testName,
        passed: counts?.passed ?? null,
        failed: counts?.failed ?? null,
        ignored: counts?.ignored ?? null,
      });
    }
    results.push({
      command,
      exitCode: result.status,
      signal: result.signal,
      error: result.error?.code ?? null,
      elapsedMs: Math.round(performance.now() - start),
      availableBytesBefore: availableBytes,
      availableBytesAfter: space(),
      ...(env !== process.env ? { isolatedGitConfig: true } : {}),
    });
    if (publish)
      console.log(
        publicStep({
          ...results.at(-1),
          exactFailed: testName !== undefined && exactTestFailed(tests.at(-1)),
        }),
      );
  }
  const inputsStable = !status() && git("rev-parse", "HEAD").trim() === head;
  if (inputsStable && rustOutput) {
    try {
      const id = rustFailureCase(head, rustOutput);
      if (id) console.log("rust-case=" + id);
    } catch {
      // A diagnostic failure must not replace the observed Cargo failure.
    }
  }
  if (publish && !inputsStable) console.log("step=00 ms=0 exit=1");
  save(
    {
      finishedAt: new Date().toISOString(),
      availableBytesAfter: space(),
      inputsStable,
    },
    "w",
  );
  if (
    !inputsStable ||
    results.some(commandFailed) ||
    tests.some(exactTestFailed)
  )
    process.exitCode = 1;
  else if (publish) {
    const summary = publicDeliveryReport(
      { ...report, inputsStable },
      changeScope(base, head),
    );
    writeFileSync(output, JSON.stringify(summary, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const started = performance.now();
  try {
    await runDeliveryChecks(process.argv.slice(2));
  } catch (error) {
    if (
      process.argv[2] === "public" &&
      ["affected", "affected-windows"].includes(process.argv[3])
    )
      console.log(
        `step=00 ms=${Math.round(performance.now() - started)} exit=2`,
      );
    console.error(
      process.argv[2] === "public"
        ? "Delivery check failed. Recheck the candidate locally."
        : error.message,
    );
    process.exitCode = 2;
  }
}
