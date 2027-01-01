// Manual, single-run measurement only. The original delivery workflow is not
// invoked or changed. No report or test output is uploaded for approval.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";
import {
  parseWindowsTestResult,
  requiredWindowsAffectedCommands,
  rustFailureCase,
  windowsAffectedTests,
} from "./delivery-check.mjs";

const kinds = [
  "repo",
  "cleanup",
  "fixture_git",
  "queue",
  "streams",
  "spawn",
  "child",
  "drain",
  "body",
  "create",
  "archive",
  "prepare_removal",
  "confirm_remove",
  "recover",
  "remove_scenario",
  "create_wait",
  "prepare_wait",
  "settle_wait",
];
const sum = (values) => values.reduce((a, b) => a + b, 0);
const ms = (us) => Math.round(us / 1000);
const maximum = (values) => values.reduce((a, b) => Math.max(a, b), 0);

// Intersecting time spans are not additive, even for independent processes.
export function merged(rows) {
  const out = [];
  for (const { start, end } of [...rows].sort((a, b) => a.start - b.start)) {
    assert(
      Number.isSafeInteger(start) && Number.isSafeInteger(end) && end >= start,
    );
    const tail = out.at(-1);
    if (tail && start <= tail.end) tail.end = Math.max(tail.end, end);
    else out.push({ start, end });
  }
  return out;
}
const duration = (rows) => sum(rows.map((r) => r.end - r.start));
const union = (rows) => duration(merged(rows));

export function readEvents(root) {
  return readdirSync(root).flatMap((file, worker) => {
    assert.match(file, /^\d+-\d+\.tsv$/);
    const text = readFileSync(join(root, file), "utf8");
    assert(text.endsWith("\n"));
    return text
      .trimEnd()
      .split("\n")
      .map((line) => {
        const parts = line.split("\t");
        const [kind, thread] = parts;
        assert.equal(parts.length, 6);
        assert(kinds.includes(kind));
        assert.match(thread, /^ThreadId\(\d+\)$/);
        const [start, us, wallEnd, open] = parts.slice(2).map(Number);
        assert(
          [start, us, wallEnd, open].every(
            (n) => Number.isSafeInteger(n) && n >= 0,
          ),
        );
        return {
          kind,
          worker,
          thread,
          start,
          end: start + us,
          skew: Math.abs(start + us - wallEnd),
          open,
        };
      });
  });
}

function stats(rows) {
  const times = rows.map((r) => r.end - r.start).sort((a, b) => a - b);
  const percentile = (f) =>
    times[Math.max(0, Math.ceil(times.length * f) - 1)] ?? 0;
  return {
    n: rows.length,
    sum: ms(duration(rows)),
    union: ms(union(rows)),
    median: ms(percentile(0.5)),
    p95: ms(percentile(0.95)),
    max: ms(times.at(-1) ?? 0),
  };
}

export function metrics(events) {
  const of = (kind) => events.filter((e) => e.kind === kind);
  const groups = Object.fromEntries(kinds.map((k) => [k, stats(of(k))]));
  const repos = of("repo"),
    git = of("fixture_git");
  const repeated = (key) => {
    const firstEnd = new Map();
    for (const r of repos)
      firstEnd.set(key(r), Math.min(firstEnd.get(key(r)) ?? Infinity, r.end));
    return repos.filter(
      (r) => r.start >= firstEnd.get(key(r)) && r.end > r.start,
    );
  };
  const nested = (a, b) =>
    a.worker === b.worker &&
    a.thread === b.thread &&
    b.start >= a.start &&
    b.end <= a.end;
  const setupGit = repos.map((r) => git.filter((g) => nested(r, g)));
  const inChild = new Set(of("body").map((r) => r.worker));
  const repeats = repeated((r) => r.worker);
  const serial = repeated((r) => r.worker + "/" + r.thread);
  // Even granting perfect reuse across concurrent starts, each process
  // must prepare one repo. Retain the cheapest one for a generous ceiling.
  const cheapest = new Map();
  for (const r of repos)
    cheapest.set(
      r.worker,
      Math.min(r.end - r.start, cheapest.get(r.worker) ?? Infinity),
    );
  const waits = [
    ...of("create_wait"),
    ...of("prepare_wait"),
    ...of("settle_wait"),
  ];
  const operations = [
    "create",
    "archive",
    "prepare_removal",
    "confirm_remove",
    "recover",
  ].flatMap(of);
  const inUse = of("child"),
    queued = of("queue");
  return {
    ...groups,
    setup_git: stats(setupGit.flat()),
    in_child: stats(repos.filter((r) => inChild.has(r.worker))),
    repeat_process: stats(repeats),
    repeat_thread: stats(serial),
    repeat_ceiling: {
      n: repos.length - cheapest.size,
      sum: ms(duration(repos) - sum([...cheapest.values()])),
    },
    setup_or_cleanup: stats([...repos, ...of("cleanup")]),
    operation_wait: stats(waits),
    operation: stats(operations),
    overlap: {
      queueWithChild: ms(
        union(inUse) + union(queued) - union([...inUse, ...queued]),
      ),
      setupWithWait: ms(
        union(repos) + union(waits) - union([...repos, ...waits]),
      ),
      setupWithOperation: ms(
        union(repos) + union(operations) - union([...repos, ...operations]),
      ),
    },
    audit: {
      events: events.length,
      processes: new Set(events.map((r) => r.worker)).size,
      repoProcesses: new Set(repos.map((r) => r.worker)).size,
      childProcesses: inChild.size,
      wrongGitCount: setupGit.filter((r) => r.length !== 5).length,
      skewMaxUs: maximum(events.map((r) => r.skew)),
      openAndLockUs: sum(events.map((r) => r.open)),
    },
  };
}

const digest = (values) =>
  createHash("sha256")
    .update(JSON.stringify([...values].sort()))
    .digest("hex");
export function inventory(text) {
  const suites = [];
  let current = [];
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    if (/^[\w:]+: test$/.test(line)) current.push(line.slice(0, -6));
    else {
      assert.match(line, /^\d+ tests?, 0 benchmarks?$/);
      assert.equal(parseInt(line, 10), current.length);
      suites.push(current);
      current = [];
    }
  }
  assert(
    suites.length &&
      !current.length &&
      new Set(suites.flat()).size === suites.flat().length,
  );
  return suites;
}

export function compareLists(list, disabled, statuses, summaries) {
  const full = inventory(list),
    skips = inventory(disabled);
  const ignored = new Set(skips.flat()),
    names = full.flat();
  const expected = names.map((n) => [n, ignored.has(n) ? "ignored" : "ok"]);
  assert.equal(full.length, skips.length);
  assert.equal(full.length, summaries.length);
  for (const [i, group] of full.entries()) {
    assert(skips[i].every((t) => group.includes(t)));
    assert.equal(group.length, summaries[i].passed + summaries[i].ignored);
    assert.equal(skips[i].length, summaries[i].ignored);
  }
  assert(
    windowsAffectedTests.every(
      (name) => names.includes(name) && !ignored.has(name),
    ),
  );
  // --nocapture may interleave a diagnostic with a status line. Keep the
  // mismatch visible. Never infer a missing result from the listing.
  return {
    listed: names.length,
    ignored: ignored.size,
    observed: statuses.length,
    allStatusRowsMatch: Number(digest(expected) === digest(statuses)),
    manifest: digest(expected),
  };
}

const report = (step, values) => {
  assert(/^[a-z0-9_]+$/.test(step));
  const fields = Object.entries(values).map(([k, v]) => {
    assert(/^[a-zA-Z0-9_]+$/.test(k));
    assert(
      (Number.isSafeInteger(v) && v >= 0) ||
        (k === "manifest" && /^[0-9a-f]{64}$/.test(v)),
    );
    return k + "=" + v;
  });
  console.log("timing " + step + " " + fields.join(" "));
};

export function observe(state, row, stream, elapsed) {
  const line = stripVTControlCharacters(row);
  if (stream === "stderr") {
    if (/^\s*Finished .*profile .*target\(s\) in /.test(line))
      state.build = elapsed;
    return;
  }
  if (/^running \d+ tests?$/.test(line)) {
    state.first ??= elapsed;
    state.starts.push(elapsed);
  }
  const status = line.match(
    /^test ([\w:]+)(?: - should panic)? \.\.\. (ok|ignored)(?:, .*)?$/,
  );
  if (status) state.statuses.push(status.slice(1));
  const result = line.match(
    /^test result: ok\. (\d+) passed; 0 failed; (\d+) ignored; 0 measured; (\d+) filtered out; finished in ([0-9.]+)s$/,
  );
  if (result) {
    state.last = elapsed;
    state.summaries.push({
      passed: Number(result[1]),
      ignored: Number(result[2]),
      filtered: Number(result[3]),
      ms: Math.round(1000 * Number(result[4])),
    });
  }
}

export function failureDetails(head, result, stdout) {
  const cargo = result.code === 101 && result.signal === null;
  const complete = result.drained && stdout !== null;
  const info = {
    cargo101: Number(cargo),
    signal: Number(result.signal !== null),
    complete: Number(complete),
  };
  if (cargo && complete) {
    const summary = stdout
      .replaceAll("\r\n", "\n")
      .match(
        /\ntest result: FAILED\. (\d{1,5}) passed; ([1-9]\d{0,4}) failed; (\d{1,5}) ignored; 0 measured; (\d{1,5}) filtered out; finished in (\d{1,6}\.\d{1,4})s\n\n$/,
      );
    if (summary) {
      info.passed = Number(summary[1]);
      info.failed = Number(summary[2]);
      info.ignored = Number(summary[3]);
      info.filtered = Number(summary[4]);
      info.libtest = Math.round(Number(summary[5]) * 1000);
      // Only the existing delivery parser can identify an unambiguous case.
      const id = rustFailureCase(head, stdout);
      if (id) info.rustCase = id;
    }
  }
  return info;
}

export async function execute(command, label, onSuiteFailure) {
  const [program, ...args] = command;
  const listing = command.includes("--list"),
    exact = command.includes("--exact");
  const state = { starts: [], summaries: [], statuses: [] };
  const start = performance.now();
  let text = "";
  const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"] });
  let chunks = [],
    size = 0;
  if (onSuiteFailure) {
    child.stdout.once("error", () => {
      chunks = null;
    });
    child.stdout.on("data", (chunk) => {
      if (!chunks) return;
      size += chunk.length;
      if (size > 16 * 1024 * 1024) chunks = null;
      else chunks.push(chunk);
    });
  }
  for (const stream of ["stdout", "stderr"]) {
    const lines = createInterface({
      input: child[stream],
      crlfDelay: Infinity,
    });
    lines.on("line", (line) => {
      if ((exact || listing) && stream === "stdout" && text.length < 16777216)
        text += line + "\n";
      observe(state, line, stream, Math.round(performance.now() - start));
    });
  }
  // Bound pipe draining only *after* the command exits. An inherited handle
  // cannot convert a partial transcript into a valid timing observation.
  let elapsed, grace;
  const result = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      elapsed = Math.round(performance.now() - start);
      grace = setTimeout(() => {
        resolve({ code, signal, drained: false });
        child.stdout.destroy();
        child.stderr.destroy();
      }, 1000);
    });
    child.once("close", (code, signal) => {
      clearTimeout(grace);
      resolve({
        code,
        signal,
        drained: child.stdout.readableEnded && child.stderr.readableEnded,
      });
    });
  });
  const wall = Math.round(performance.now() - start);
  const ok = result.code === 0 && result.signal === null && result.drained;
  report(label, {
    wall,
    exited: elapsed,
    drained: Number(result.drained),
    ok: Number(ok),
    ...(state.build === undefined ? {} : { build: state.build }),
  });
  if (!ok && onSuiteFailure)
    onSuiteFailure(
      result,
      result.drained && chunks ? Buffer.concat(chunks).toString("utf8") : null,
    );
  assert(ok);
  if (exact) {
    const tally = parseWindowsTestResult(text);
    assert.deepEqual(tally, { passed: 1, failed: 0, ignored: 0 });
    report(label + "_control", tally);
  }
  return { ...state, wall, text };
}

function verify(head) {
  assert.match(head, /^[a-f0-9]{40}$/);
  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8", stdio: "pipe" }).trim();
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(git("status", "--porcelain", "--untracked-files=normal"), "");
  const base = git("rev-parse", "HEAD~2");
  assert.equal(base, "d73548302f528551f796263daa22ea775e8c0b0e");
  return base;
}

export function reportSpans(root) {
  const data = metrics(readEvents(root));
  for (const [key, values] of Object.entries(data)) report(key, values);
  return data;
}

async function main() {
  assert.equal(process.platform + "-" + process.arch, "win32-x64");
  const head = process.env.GITHUB_SHA;
  const base = verify(head);
  const commands = requiredWindowsAffectedCommands(base, head);
  const labels = ["01", "07", "08", "10", "11", "12", "13", "14", "09"];
  assert.equal(commands.length, labels.length);
  const root = join(process.env.RUNNER_TEMP, "farfold-suite-timings");
  const onSuiteFailure = (result, transcript) => {
    // Partial measurements must never produce a success or a receipt.
    let stable = false;
    try {
      stable = verify(head) === base;
    } catch {
      // Do not attribute a failure to a changed checkout.
    }
    report("failure", {
      stable: Number(stable),
      ...failureDetails(stable ? head : "", result, transcript),
    });
    if (stable && result.drained) reportSpans(root);
  };
  const results = [];
  for (const [i, command] of commands.entries()) {
    const label = labels[i];
    if (label === "09") mkdirSync(root);
    results.push(
      await execute(
        command,
        label,
        label === "09" ? onSuiteFailure : undefined,
      ),
    );
  }
  const suite = results.at(-1);
  const data = reportSpans(root);
  const { summaries, starts, first, last, build, wall, statuses } = suite;
  report("outer", {
    programs: summaries.length,
    starts: starts.length,
    passed: sum(summaries.map((r) => r.passed)),
    ignored: sum(summaries.map((r) => r.ignored)),
    filtered: sum(summaries.map((r) => r.filtered)),
    libtest: sum(summaries.map((r) => r.ms)),
    first,
    last,
    wall,
    build,
  });
  for (const [i, summary] of summaries.entries())
    report("program_" + i, summary);
  const list = [...commands.at(-1).slice(0, -2), "--", "--list"];
  const names = await execute(list, "list");
  const skipped = await execute([...list, "--ignored"], "ignored");
  const inventoryResult = compareLists(
    names.text,
    skipped.text,
    statuses,
    summaries,
  );
  report("inventory", inventoryResult);
  assert(
    starts.length === summaries.length &&
      summaries.every((s) => s.filtered === 0),
  );
  assert(build <= first + 100 && last <= wall);
  assert(
    data.audit.wrongGitCount === 0 &&
      data.repo.n > 0 &&
      data.cleanup.n === data.repo.n,
  );
  assert(
    data.child.n > 0 &&
      data.child.n === data.body.n &&
      data.child.n === data.queue.n,
  );
  assert(data.repo.union <= wall && data.child.union <= wall);
  assert.equal(verify(head), base);
  report("end", {
    timings: 1,
    allStatusRowsMatch: inventoryResult.allStatusRowsMatch,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.log("timing end timings=0");
    process.exitCode = 1;
  });
