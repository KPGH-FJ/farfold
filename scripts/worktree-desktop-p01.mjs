import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createInterface } from "node:readline";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { farfoldIdentifier } from "./worktree-desktop.mjs";

const runner = fileURLToPath(new URL("worktree-desktop.mjs", import.meta.url));
const firstText = "Farfold P01 unsent 1211";
const additionalText = " edited after return";
const composerName = "对话内容";
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const timestamp = () => new Date().toISOString();

function record(root, name, value) {
  writeFileSync(path.join(root, name), `${JSON.stringify(value, null, 2)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
}

function ax(root, owner, ...args) {
  const raw = execFileSync(
    process.execPath,
    [
      runner,
      "ax",
      root,
      "--owned-run",
      owner.launch,
      String(owner.pid),
      ...args,
    ],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 16_000,
    },
  );
  return raw.trim() && JSON.parse(raw);
}

async function waitFor(readback, description, duration = 10_000) {
  const deadline = Date.now() + duration;
  let lastError;
  do {
    try {
      const result = await readback();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() < deadline) await setTimeout(300);
  } while (Date.now() < deadline);
  throw new Error(`Could not observe ${description}.`, { cause: lastError });
}

function windowContains(tree, role, title) {
  return tree.some((row) => row.AXRole === role && row.AXTitle === title);
}

function newUnsentDraft(tree) {
  const composer = tree.find(
    (row) => row.AXRole === "AXTextArea" && row.AXTitle === composerName,
  );
  const send = tree.find(
    (row) => row.AXRole === "AXButton" && row.AXTitle === "发送",
  );
  if (
    composer?.AXEnabled &&
    send?.AXEnabled === false &&
    windowContains(tree, "AXButton", "所有对话 0")
  ) {
    return composer.AXValue ?? "";
  }
  return undefined;
}

function launch(root) {
  const requestedAt = performance.now();
  const child = spawn(process.execPath, [runner, "start", root], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  let ended = false;
  const completion = new Promise((resolve) => {
    child.once("error", (error) => {
      ended = true;
      resolve({ error });
    });
    child.once("exit", (code, signal) => {
      ended = true;
      resolve({ code, signal });
    });
  });
  const owner = new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout });
    lines.once("line", (line) => {
      try {
        const record = JSON.parse(line);
        assert.match(record.launch, /^[a-f0-9-]{36}$/);
        assert.ok(Number.isSafeInteger(record.pid) && record.pid > 1);
        resolve(record);
      } catch (error) {
        reject(error);
      } finally {
        lines.close();
      }
    });
    completion.then(() => {
      lines.close();
      reject(
        new Error("This launch exited without identifying its own candidate."),
      );
    });
  });
  return { child, completion, ended: () => ended, owner, requestedAt };
}

async function waitForProcess(observation, description) {
  const timer = new AbortController();
  try {
    return await Promise.race([
      observation,
      setTimeout(10_000, null, { signal: timer.signal }).then(() => {
        throw new Error(`Could not observe ${description}.`);
      }),
    ]);
  } finally {
    timer.abort();
  }
}

async function stopAfterFailure(root, run) {
  if (!run || run.ended()) return;
  try {
    const owner = await waitForProcess(
      run.owner,
      "ownership of the process to stop",
    );
    ax(root, owner, "quit");
    await waitForProcess(run.completion, "candidate process exit");
  } catch {
    // start forwards this signal only to the child it actually spawned.
    run.child.kill("SIGTERM");
    await waitForProcess(run.completion, "candidate process exit");
  }
}

function assertNormalExit(root, processRecord) {
  const exit = read(path.join(root, `exit-${processRecord.launch}.json`));
  assert.equal(exit.code, 0);
  assert.equal(exit.signal, null);
  assert.throws(() => process.kill(processRecord.pid, 0), { code: "ESRCH" });
  return { ...processRecord, ...exit };
}

function mainProcessResources(pid) {
  const output = execFileSync(
    "/bin/ps",
    ["-p", String(pid), "-o", "pid=,rss=,%cpu="],
    { encoding: "utf8", timeout: 2_000 },
  );
  const [observedPid, rssKiB, cpuPercent] = output
    .trim()
    .split(/\s+/)
    .map(Number);
  assert.equal(observedPid, pid);
  assert.ok(Number.isFinite(rssKiB) && rssKiB > 0);
  assert.ok(Number.isFinite(cpuPercent) && cpuPercent >= 0);
  return { rssKiB, cpuPercent };
}

async function productCase(root) {
  const candidate = read(path.join(root, "candidate.json"));
  assert.equal(candidate.environment, "controlled-macos-tauri-worktree");
  assert.equal(candidate.identifier, farfoldIdentifier);
  const database = path.join(
    root,
    "home/Library/Application Support",
    candidate.identifier,
    "farfold.sqlite3",
  );
  assert.ok(
    !existsSync(database),
    "Use a fresh controlled candidate data directory.",
  );
  const steps = [];
  const sessions = [];
  const timingsMs = {};
  const resources = {};
  const elapsed = (since) => Number((performance.now() - since).toFixed(1));
  const observe = (step, details = {}) =>
    steps.push({ step, observedAt: timestamp(), ...details });
  let run;
  let failure;
  const startedAt = timestamp();
  try {
    run = launch(root);
    const first = await waitForProcess(
      run.owner,
      "ownership of the first launch",
    );
    const ready = await waitFor(() => {
      const tree = ax(root, first, "tree");
      return newUnsentDraft(tree) === "" && tree;
    }, "an empty editable unsent new conversation");
    timingsMs.editorReady = elapsed(run.requestedAt);
    resources.freshEditor = mainProcessResources(first.pid);
    assert.ok(
      existsSync(database),
      "The clean candidate must use its own database.",
    );
    record(root, "p01-opened-ax.json", ready);
    observe("fresh-unsent-composer", {
      pid: first.pid,
      evidence: "p01-opened-ax.json",
    });
    let actionAt = performance.now();
    ax(root, first, "type", "AXTextArea", composerName, firstText);
    const typed = await waitFor(() => {
      const tree = ax(root, first, "tree");
      return newUnsentDraft(tree) === firstText && tree;
    }, "all of the initial text");
    timingsMs.inputObserved = elapsed(actionAt);
    record(root, "p01-typed-ax.json", typed);
    actionAt = performance.now();
    ax(root, first, "press", "AXButton", "设置");
    const settings = await waitFor(() => {
      const tree = ax(root, first, "tree");
      return windowContains(tree, "AXHeading", "通用") && tree;
    }, "the Settings page");
    timingsMs.settingsOpened = elapsed(actionAt);
    record(root, "p01-settings-ax.json", settings);
    actionAt = performance.now();
    ax(root, first, "press", "AXButton", "返回刚才的页面");
    const returned = await waitFor(() => {
      const tree = ax(root, first, "tree");
      return newUnsentDraft(tree) === firstText && tree;
    }, "the same editable draft after navigating back");
    timingsMs.settingsReturned = elapsed(actionAt);
    record(root, "p01-returned-ax.json", returned);
    observe("draft-survived-settings-round-trip", {
      evidence: "p01-returned-ax.json",
    });
    ax(root, first, "type", "AXTextArea", composerName, additionalText);
    await waitFor(
      () =>
        newUnsentDraft(ax(root, first, "tree")) === firstText + additionalText,
      "the appended text",
    );
    actionAt = performance.now();
    ax(root, first, "quit");
    assert.equal((await waitForProcess(run.completion, "normal quit")).code, 0);
    sessions.push(assertNormalExit(root, first));
    timingsMs.savedAndExited = elapsed(actionAt);
    observe("normal-quit-completed");
    run = launch(root);
    const second = await waitForProcess(
      run.owner,
      "ownership of the cold launch",
    );
    const reopened = await waitFor(() => {
      const tree = ax(root, second, "tree");
      return newUnsentDraft(tree) === firstText + additionalText && tree;
    }, "all of the unsent draft after cold launch");
    timingsMs.editorRestored = elapsed(run.requestedAt);
    resources.restoredEditor = mainProcessResources(second.pid);
    assert.notEqual(first.pid, second.pid);
    record(root, "p01-reopened-ax.json", reopened);
    observe("cold-launch-restored-editable-unsent-draft", {
      pid: second.pid,
      evidence: "p01-reopened-ax.json",
    });
    const capture = ax(root, second, "capture", "p01-reopened.png");
    assert.equal(capture.pid, second.pid);
    observe("native-window-capture", {
      windowNumber: capture.windowNumber,
      evidence: "p01-reopened.png",
    });
    ax(root, second, "quit");
    assert.equal((await waitForProcess(run.completion, "final quit")).code, 0);
    sessions.push(assertNormalExit(root, second));
  } catch (error) {
    failure = error;
    try {
      if (run && !run.ended()) {
        const owner = await waitForProcess(
          run.owner,
          "ownership of the interrupted launch",
        );
        const tree = ax(root, owner, "tree");
        record(root, "p01-interrupted-ax.json", tree);
      }
    } catch {
      // A missing window is already captured by the failure and runtime log.
    }
    await stopAfterFailure(root, run);
  } finally {
    record(root, "p01-evidence.json", {
      requirement: "P01",
      scenario: "AC-REQUEST-05",
      startedAt,
      endedAt: timestamp(),
      candidate,
      outcome: failure ? "insufficient" : "passed",
      ...(failure && { issue: failure.message }),
      steps,
      sessions,
      timingsMs,
      resources,
      measurementScope: {
        timings:
          "Monotonic driver time through AX readback, including launch, polling and observation overhead.",
        resources:
          "Point samples of the verified Farfold process only. WebKit services and model/Agent processes are outside this measurement.",
      },
      scope:
        "Native macOS Tauri candidate, fresh isolated data, synthetic text, no Agent or work folder selected.",
      uncovered: [
        "formal installed application",
        "third-party Agent calls",
        "save failure",
        "attachments",
        "pending sends",
      ],
    });
  }
  if (failure) throw failure;
}

try {
  assert.equal(
    process.argv.length,
    3,
    "Supply the fresh candidate directory printed by build.",
  );
  const root = realpathSync(process.argv[2]);
  assert.match(root, /^\/private\/tmp\/farfold-worktree\.[a-zA-Z0-9]{6,20}$/);
  const stat = statSync(root);
  assert.ok(stat.uid === process.getuid() && (stat.mode & 0o077) === 0);
  const lock = path.join(root, "p01.lock");
  mkdirSync(lock, { mode: 0o700 });
  try {
    await productCase(root);
  } finally {
    rmdirSync(lock);
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
