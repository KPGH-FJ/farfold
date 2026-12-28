import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  publicDeliveryReport,
  publicStep,
  requiredAffectedCommands,
  requiredWindowsAffectedCommands,
  windowsAffectedTests,
} from "./delivery-check.mjs";

const marker = "synthetic-hidden-argument";
const workflow = readFileSync(".github/workflows/delivery.yml", "utf8").replace(
  /\r\n/g,
  "\n",
);
const roots = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true });
});

function step(name) {
  const block = workflow
    .split("- name: " + name + "\n")[1]
    .split("\n      - ")[0];
  if (block.includes("run: ./scripts/delivery-windows.ps1"))
    return readFileSync("scripts/delivery-windows.ps1", "utf8").replaceAll(
      "\r",
      "",
    );
  return block.split("run: |\n")[1].replace(/^ {10}/gm, "");
}

it("PUB01 uses only exact successful report paths and the complete publication range", () => {
  const uploads = workflow.split("uses: actions/upload-artifact@").slice(1);
  expect(uploads).toHaveLength(3);
  for (const [index, section] of uploads.entries()) {
    const fields = section.split("\n\n")[0];
    const report = index === 2 ? "delivery-windows" : "delivery-checks";
    expect(fields.split("\n").filter((line) => line.includes("path:"))).toEqual(
      ["          path: ${{ runner.temp }}/" + report + ".json"],
    );
    expect(fields).toContain("name: " + report + "-${{ github.run_attempt }}");
    expect(fields).toContain("if-no-files-found: error");
    expect(fields).not.toContain("include-hidden-files");
  }
  expect(
    workflow.match(/if: success\(\).*\n +uses: actions\/upload-artifact@/g),
  ).toHaveLength(3);
  expect(workflow).toContain("fetch-depth: 0");
  expect(workflow).toContain('guard range "$base" "$GITHUB_SHA"');
  const windows = step("Run Windows native suite and exact worktree controls");
  expect(windows).toContain(
    "'scripts/delivery-check.mjs', 'public', 'affected-windows'",
  );
  expect(windows).toContain("$start.RedirectStandardOutput = $true");
  expect(windows).toContain("$start.RedirectStandardError = $true");
  expect(windows).toContain(
    "$child.StandardError.BaseStream.CopyToAsync([System.IO.Stream]::Null)",
  );
  expect(windows).toContain("$child.StandardOutput.ReadLine()");
  expect(windows).toContain("$null = $discard.GetAwaiter().GetResult()");
  expect(windows).toContain("exit $child.ExitCode");
  const allowed = workflow.match(/allowed='\^(.+)\$'/)?.[1];
  expect(allowed).toBeTruthy();
  expect(windows).toContain(
    `if ($row -cmatch '\\A${allowed}\\z') { Write-Output $row }`,
  );
  expect(windows).toContain(
    "if ($row -cmatch '\\Arust-case=[1-9][0-9]{0,4}\\z') { Write-Output $row }",
  );
  expect(workflow.split("set -o pipefail")).toHaveLength(3);
});

const shellTest = it.skipIf(process.platform === "win32");
// A cold pwsh can exhaust Vitest's default deadline before the fixture runs.
// Bound the whole process separately and retain five seconds for the step.
const powerShellTimeoutMs = 15_000;
const stepTimeoutMs = 5_000;
const stepTimeoutMarker = "fixture-step-timeout";
for (const [id, scenario, status, stage, outcome = "error"] of [
  ["PUB02", "first Node succeeds", 0, null],
  ["PUB03", "first Node fails", 2, null],
  ["PUB04", "missing Python", 1, "15"],
  ["PUB05", "missing Node", 1, "16"],
  ["PUB06", "Python rejects the version", 7, "15", "failure"],
  ["PUB07", "wrong checkout", 1, "17", "1"],
]) {
  shellTest(
    id + " filters Windows diagnostics and preserves exit status: " + scenario,
    { timeout: powerShellTimeoutMs },
    ({ skip }) => {
      const root = mkdtempSync(join(tmpdir(), "farfold-node-selection-"));
      roots.push(root);
      const dirs = ["first", "second"].map((name) => join(root, name));
      for (const dir of dirs) mkdirSync(dir);
      symlinkSync(process.execPath, join(dirs[0], "node.exe"));
      writeFileSync(join(dirs[1], "node.exe"), "#!/bin/sh\nexit 99\n", {
        mode: 0o700,
      });
      mkdirSync(join(root, "scripts"));
      // Only synthetic prerequisites are visible to the workflow block.
      const preflight = join(root, "preflight");
      mkdirSync(preflight);
      const windows = step(
        "Run Windows native suite and exact worktree controls",
      );
      const script = join(root, "check.ps1");
      const paths =
        scenario === "missing Python"
          ? dirs
          : scenario === "missing Node"
            ? [preflight]
            : [preflight, ...dirs];
      writeFileSync(
        join(preflight, "python.exe"),
        "#!/bin/sh\nexit " + (status === 7 ? 7 : 0) + "\n",
        { mode: 0o700 },
      );
      writeFileSync(
        join(preflight, "git"),
        "#!/bin/sh\necho " + (stage === "17" ? marker : '"$GITHUB_SHA"') + "\n",
        { mode: 0o700 },
      );
      writeFileSync(
        script,
        "$ErrorActionPreference = 'Stop'\n$env:PATH = '" +
          paths.join(":").replaceAll("'", "''") +
          "'\n" +
          "$fixtureClock = [System.Diagnostics.Stopwatch]::StartNew()\n" +
          "try {\n" +
          windows +
          "\n} finally {\n" +
          `  if ($fixtureClock.ElapsedMilliseconds -ge ${stepTimeoutMs}) { [Console]::Error.WriteLine('${stepTimeoutMarker}') }\n` +
          "}\n",
      );
      writeFileSync(
        join(root, "scripts/delivery-check.mjs"),
        [
          "console.log('#< CLIXML');",
          'console.log(\'<Objs Version="1.1.0.1" xmlns="http://schemas.microsoft.com/powershell/2004/04"><S S="warning">' +
            marker +
            "</S></Objs>');",
          "console.error('" + marker + "'.repeat(16000));",
          "console.log('step=08 ms=1 exit=0 " + marker + "');",
          "console.log('step=08 ms=42 exit=" + status + "');",
          "console.log('rust-case=0');",
          "console.log('rust-case=100000');",
          "console.log('rust-case=1 " + marker + "');",
          status === 2 ? "console.log('rust-case=99999');" : "",
          "process.exitCode=" + status + ";",
        ].join("\n"),
      );
      const result = spawnSync(
        "pwsh",
        ["-NoProfile", "-NonInteractive", "-File", script],
        {
          cwd: root,
          env: {
            ...process.env,
            RUNNER_TEMP: root,
            DELIVERY_BASE: "a".repeat(40),
            GITHUB_SHA: "b".repeat(40),
          },
          encoding: "utf8",
          timeout: powerShellTimeoutMs,
        },
      );
      if (result.error?.code === "ENOENT")
        return skip("PowerShell is unavailable");
      // Keep the timeout category recognized by the public failure reporter.
      if (result.error?.code === "ETIMEDOUT")
        throw new Error(`Test timed out in ${powerShellTimeoutMs}ms.`);
      if (result.stderr?.trim() === stepTimeoutMarker)
        throw new Error(`Test timed out in ${stepTimeoutMs}ms.`);
      expect(result.status).toBe(status);
      if (stage)
        expect(result.stdout.trim()).toMatch(
          new RegExp("^step=" + stage + " ms=[0-9]+ exit=" + outcome + "$"),
        );
      else
        expect(result.stdout.trim()).toBe(
          "step=08 ms=42 exit=" +
            status +
            (status === 2 ? "\nrust-case=99999" : ""),
        );
      expect(result.stderr).toBe("");
    },
  );
}

it("PUB08 assigns fixed step numbers without serializing command arguments or untrusted errors", () => {
  const mac = requiredAffectedCommands(
    { frontend: true, native: true },
    marker,
    marker,
  );
  const windows = requiredWindowsAffectedCommands(marker, marker);
  const step = (command, extra = {}) =>
    publicStep({
      command,
      elapsedMs: 23,
      signal: null,
      error: null,
      exitCode: 0,
      ...extra,
    });
  expect(mac.map((command) => step(command))).toEqual(
    ["01", "03", "04", "05", "06", "07", "08", "09"].map(
      (id) => `step=${id} ms=23 exit=0`,
    ),
  );
  expect(windows.map((command) => step(command))).toEqual(
    ["01", "07", "08", "10", "11", "12", "13", "14", "09"].map(
      (id) => `step=${id} ms=23 exit=0`,
    ),
  );
  expect(
    step(["corepack", "pnpm", "exec", "prettier", "--check", marker], {
      exitCode: 23,
    }),
  ).toBe("step=02 ms=23 exit=failure");
  expect(step(["corepack", "pnpm", "test", "scripts"])).toBe(
    "step=05 ms=23 exit=0",
  );
  expect(step(windows[2], { signal: marker, exitCode: null })).toBe(
    "step=08 ms=23 exit=signal",
  );
  expect(step(windows[2], { error: marker, exitCode: null })).toBe(
    "step=08 ms=23 exit=error",
  );
  expect(step(windows[4], { exactFailed: true })).toBe(
    "step=11 ms=23 exit=invalid",
  );
  expect(step(windows[4], { exitCode: 101, exactFailed: true })).toBe(
    "step=11 ms=23 exit=101",
  );
  expect(step([marker], { exitCode: marker, elapsedMs: marker })).not.toContain(
    marker,
  );
});

it("PUB09 retains successful Windows controls without retaining runner or test diagnostics", () => {
  const head = "a".repeat(40);
  const base = "b".repeat(40);
  const report = {
    mode: "affected-windows",
    platform: "win32-x64",
    head,
    base,
    inputsStable: true,
    node: marker,
    results: requiredWindowsAffectedCommands(base, head).map((command) => ({
      command,
      exitCode: 0,
      signal: null,
      error: null,
      diagnostic: marker,
    })),
    tests: windowsAffectedTests.map((name) => ({
      name,
      passed: 1,
      failed: 0,
      ignored: 0,
      stdout: marker,
    })),
  };
  const publish = () => publicDeliveryReport(report, { windowsNative: true });
  expect(JSON.stringify(publish())).not.toContain(marker);
  expect(publish().tests.map(({ name }) => name)).toEqual(windowsAffectedTests);
  report.tests[0].ignored = 1;
  expect(publish).toThrow();
  report.tests[0].ignored = 0;
  report.results.pop();
  expect(publish).toThrow();
});

function shellFixture() {
  const root = mkdtempSync(join(tmpdir(), "farfold-public-checks-"));
  roots.push(root);
  const repo = join(root, "repo");
  mkdirSync(repo);
  for (const name of ["docs", "scripts"]) mkdirSync(join(repo, name));
  for (const name of [
    "delivery-check",
    "delivery-check-environment",
    "delivery-scope",
    "public-check",
    "public-task",
  ]) {
    const file = "scripts/" + name + ".mjs";
    copyFileSync(file, join(repo, file));
  }
  cpSync("scripts/public-hooks", join(repo, "scripts/public-hooks"), {
    recursive: true,
  });
  const env = {
    ...process.env,
    PATH: root + ":" + process.env.PATH,
    RUNNER_TEMP: root,
    GITHUB_EVENT_NAME: "push",
    PR_HEAD: "",
    GITHUB_OUTPUT: join(root, "out"),
    GITHUB_STEP_SUMMARY: join(root, "summary"),
  };
  for (const key of Object.keys(env)) if (/^GIT_/.test(key)) delete env[key];
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "user.name=Synthetic",
        "-c",
        "user.email=synthetic@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: repo, env, stdio: "pipe", encoding: "utf8" },
    ).trim();
  git("init", "--quiet");
  const commit = () => {
    git("add", "--all");
    git("commit", "--quiet", "-m", "synthetic");
    env.GITHUB_SHA = git("rev-parse", "HEAD");
  };
  writeFileSync(join(repo, "scripts/delivery-public.test.mjs"), "");
  writeFileSync(join(repo, "scripts/a-noise.test.mjs"), "");
  commit();
  env.DELIVERY_BASE = env.PUSH_BASE = env.GITHUB_SHA;
  const path = join(repo, "docs", marker + ".md");
  writeFileSync(path, "Synthetic fixture.\n");
  commit();
  const command = join(root, "corepack");
  const mock = (
    fail,
    collection = false,
    suite = "scripts/delivery-public.test.mjs",
  ) =>
    writeFileSync(
      command,
      [
        "#!/bin/sh",
        "echo " + marker,
        'echo "$PWD $*" >&2',
        "echo ' FAIL  scripts/a-noise.test.mjs > " + marker + "' >&2",
        collection
          ? "echo '⎯⎯ Failed Suites 1 ⎯⎯' >&2"
          : "echo '⎯⎯ Failed Tests 1 ⎯⎯' >&2",
        "echo ' FAIL  scripts/private.test.mjs > " + marker + "' >&2",
        collection
          ? "echo ' FAIL  scripts/delivery-public.test.mjs [ scripts/delivery-public.test.mjs ]' >&2"
          : "echo ' FAIL  " + suite + " > PUB10 " + marker + "' >&2",
        "echo 'AssertionError: " + marker + "' >&2",
        "echo 'tool-case=PUB19-error' >&2",
        "echo 'tool-suite=999' >&2",
        'if [ -n "$GITHUB_STEP_SUMMARY" ]; then echo ' +
          marker +
          ' >> "$GITHUB_STEP_SUMMARY"; fi',
        'if [ "$2" = "' + fail + '" ]; then exit 1; fi',
        "exit 0",
      ].join("\n"),
      { mode: 0o700 },
    );
  const output = join(root, "delivery-checks.json");
  function check(args, ok) {
    const result = spawnSync(args[0], args.slice(1), {
      cwd: repo,
      env,
      encoding: "utf8",
    });
    const log = result.stdout + result.stderr;
    expect(log).not.toContain(marker);
    expect(log).not.toContain(root);
    expect(result.status === 0).toBe(ok);
    return result;
  }
  const run = ["bash", "-e", "-c", step("Run task and receipt tooling checks")];
  writeFileSync(env.GITHUB_STEP_SUMMARY, "");
  return { root, repo, env, output, run, check, mock, commit, path };
}

shellTest(
  "PUB10 runs the scope and tooling steps and retains only the public receipt",
  () => {
    const { root, env, output, run, check, mock } = shellFixture();
    mock("");
    check(
      ["bash", "-e", "-c", step("Identify candidate and its changed paths")],
      true,
    );
    expect(readFileSync(env.GITHUB_OUTPUT, "utf8")).toContain(
      "macNative=false\nwindowsNative=false\nfrontend=false",
    );
    expect(readFileSync(env.GITHUB_OUTPUT, "utf8")).toContain("fetch_depth=2");
    const ok = check(run, true);
    expect(ok.stdout.trim().split("\n")).toEqual(
      ["01", "02", "03", "05"].map((id) =>
        expect.stringMatching(new RegExp("^step=" + id + " ms=[0-9]+ exit=0$")),
      ),
    );
    const artifact = readFileSync(output, "utf8");
    expect(artifact).not.toContain(root);
    expect(artifact).not.toContain(marker);
    expect(JSON.parse(artifact)).toEqual({
      mode: "affected",
      head: env.GITHUB_SHA,
      base: env.DELIVERY_BASE,
      inputsStable: true,
      results: requiredAffectedCommands(
        {},
        env.DELIVERY_BASE,
        env.GITHUB_SHA,
      ).map((command) => ({ command, exitCode: 0 })),
    });
    expect(readFileSync(env.GITHUB_STEP_SUMMARY, "utf8")).toBe(
      `base=${env.DELIVERY_BASE}\nhead=${env.GITHUB_SHA}\ntested=${env.GITHUB_SHA}\n`,
    );
  },
);

shellTest("PUB11 rejects missing and incomplete publication checks", () => {
  const { repo, check, mock, env, output } = shellFixture();
  mock("");
  const scanner = join(repo, "scripts/public-check.mjs");
  for (const contents of [
    "",
    "// incomplete",
    "export function runPublicCheck() {}",
  ]) {
    writeFileSync(scanner, contents);
    check(
      ["bash", "-e", "-c", step("Identify candidate and its changed paths")],
      false,
    );
    expect(readFileSync(env.GITHUB_STEP_SUMMARY, "utf8")).toBe("");
    expect(existsSync(output)).toBe(false);
  }
});

shellTest(
  "PUB12 identifies collection failures without an assertion name or private output",
  () => {
    const { run, check, mock } = shellFixture();
    mock("test", true);
    expect(check(run, false).stdout.match(/^tool-.*$/gm)).toEqual([
      "tool-suite=2",
    ]);
  },
);

// Each workflow failure owns its fixture and the normal test deadline.
// Slow subprocess startup must not consume another scenario's time.
const tooling = "Run task and receipt tooling checks";
const affected = "Run affected checks";

shellTest(
  "publishes only a source-backed Rust case after the full Mac suite fails",
  () => {
    const { root, repo, mock, commit, check, output } = shellFixture();
    mock("");
    mkdirSync(join(repo, "src-tauri/src"), { recursive: true });
    writeFileSync(
      join(repo, "src-tauri/src/lib.rs"),
      [
        "#[test]",
        "fn rust_hidden() {}",
        '#[tokio::test(flavor = "multi_thread")]',
        "async fn another() {}",
        "fn helper() {}",
      ].join("\n") + "\n",
    );
    commit();
    writeFileSync(join(root, "rustc"), "#!/bin/sh\necho rustc\n", {
      mode: 0o700,
    });
    writeFileSync(
      join(root, "cargo"),
      [
        "#!/bin/sh",
        '[ "$1" = test ] || exit 0',
        '[ "$*" = "test --manifest-path src-tauri/Cargo.toml --locked" ] || exit 2',
        "echo 'rust-case=1' >&2",
        "cat <<'EOF'",
        "",
        "running 2 tests",
        "test another ... ok",
        "test rust_hidden ... FAILED",
        "",
        "failures:",
        "",
        "---- rust_hidden stdout ----",
        marker,
        "rust-case=3",
        "",
        "",
        "failures:",
        "    rust_hidden",
        "",
        "test result: FAILED. 1 passed; 1 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s",
        "",
        "EOF",
        "exit 101",
      ].join("\n"),
      { mode: 0o700 },
    );
    const result = check(["bash", "-e", "-c", step(affected)], false);
    expect(result.stdout).toMatch(/\nstep=09 ms=\d+ exit=101\nrust-case=2\n$/);
    expect(result.stdout.match(/^rust-case=.*$/gm)).toEqual(["rust-case=2"]);
    expect(result.stdout).not.toContain("rust_hidden");
    expect(result.status).toBe(1);
    expect(existsSync(output)).toBe(false);
  },
);

// A docs-only fixture runs "pnpm test scripts", even in the affected
// job. Change a frontend file to exercise the real full-suite command.
function frontendFixture() {
  const fixture = shellFixture();
  const { repo, commit } = fixture;
  const root = join(repo, "docs/evidence/2026-10-09-capability-hardening");
  for (const name of [
    "attachment-archive",
    "claude-history",
    "history-search",
  ]) {
    const dir = join(root, name, "backend");
    mkdirSync(dir, { recursive: true });
    for (const prefix of ["actual", "canonical", "final"])
      writeFileSync(join(dir, prefix + "-wire.json"), "{}");
  }
  mkdirSync(join(repo, "src"));
  writeFileSync(join(repo, "src/Panel.test.tsx"), "");
  commit();
  return fixture;
}

shellTest(
  "preserves success when full-suite diagnostics exceed the capture limit",
  () => {
    const { root, check, output } = frontendFixture();
    writeFileSync(
      join(root, "corepack"),
      [
        "#!/bin/sh",
        'if [ "$*" = "pnpm test" ]; then',
        "  dd if=/dev/zero bs=1048576 count=17 >&2",
        "  exit $?",
        "fi",
      ].join("\n"),
      { mode: 0o700 },
    );
    const { stdout } = check(["bash", "-e", "-c", step(affected)], true);
    expect(stdout).toMatch(/^step=05 ms=[0-9]+ exit=0$/m);
    expect(stdout).not.toContain("tool-suite");
    expect(existsSync(output)).toBe(true);
  },
);

shellTest.each([
  ["scripts/delivery-public.test.mjs", 2, ["tool-case=PUB10-assertion"]],
  ["src/Panel.test.tsx", 3, []],
  ["src/untracked.test.tsx", null, []],
])("filters full-suite failures from %s", (suite, index, cases) => {
  const { output, check, mock } = frontendFixture();
  mock("test", false, suite);
  const { stdout } = check(["bash", "-e", "-c", step(affected)], false);
  expect(stdout).toMatch(/^step=04 ms=[0-9]+ exit=0$/m);
  expect(stdout).toMatch(/^step=05 ms=[0-9]+ exit=1$/m);
  expect(stdout.match(/^tool-suite=.*$/gm) ?? []).toEqual(
    index ? ["tool-suite=" + index] : [],
  );
  expect(stdout.match(/^tool-case=.*$/gm) ?? []).toEqual(cases);
  expect(existsSync(output)).toBe(false);
});

shellTest.each([
  ["PUB13", tooling, "install", null],
  ["PUB14", tooling, "test", "05"],
  ["PUB15", affected, "test", "05"],
  ["PUB16", tooling, "exec", "02"],
  ["PUB17", affected, "exec", "02"],
])("%s preserves %s failure at %s without uploads", (_case, name, fail, id) => {
  const { output, check, mock, env } = shellFixture();
  mock(fail);
  const result = check(["bash", "-e", "-c", step(name)], false);
  expect(result.status).toBe(1);
  if (id === null) expect(result.stdout).toBe("");
  else {
    expect(result.stdout.match(/^tool-suite=.*$/gm) ?? []).toEqual(
      fail === "test" ? ["tool-suite=2"] : [],
    );
    expect(result.stdout.match(/^tool-case=.*$/gm) ?? []).toEqual(
      fail === "test" ? ["tool-case=PUB10-assertion"] : [],
    );
    expect(result.stdout).toMatch(
      new RegExp("^step=" + id + " ms=[0-9]+ exit=1$", "m"),
    );
  }
  expect(existsSync(output)).toBe(false);
  expect(readFileSync(env.GITHUB_STEP_SUMMARY, "utf8")).not.toContain(marker);
});

shellTest(
  "PUB18 rejects a failed diff and malformed scope without an artifact",
  () => {
    const { output, check, mock, path, commit, env } = shellFixture();
    mock("");
    writeFileSync(path, marker + "  \n");
    commit();
    check(
      [
        process.execPath,
        "scripts/delivery-check.mjs",
        "public",
        "affected",
        output,
        env.DELIVERY_BASE,
      ],
      false,
    );
    expect(existsSync(output)).toBe(false);
    check(
      [
        process.execPath,
        "scripts/delivery-check.mjs",
        "public",
        "scope",
        marker,
      ],
      false,
    );
  },
);

shellTest(
  "PUB19 filters noisy command output without losing a failed pipeline",
  () => {
    const { repo, check, output, mock } = shellFixture();
    mock("");
    writeFileSync(
      join(repo, "scripts/delivery-check.mjs"),
      [
        "console.log('#< CLIXML');",
        'console.log(\'<Objs><S S="warning">' + marker + "</S></Objs>');",
        "console.log('::warning::" + marker + "');",
        "console.error('step=08 ms=50 exit=0');",
        "console.log('step=08 ms=42 exit=101 " + marker + "');",
        "console.log('tool-case=PUB21-timeout');",
        "console.log('tool-case=PUB10-" + marker + "');",
        "console.log('tool-case=PUB01-assertion " + marker + "');",
        "console.log('step=15 ms=42 exit=101');",
        "console.log('step=08 ms=42 exit=123456789');",
        "console.log('step=08 ms=42 exit=-33');",
        "console.log('step=08 ms=42 exit=101');",
        "console.log('rust-case=0');",
        "console.log('rust-case=100000');",
        "console.log('rust-case=1 " + marker + "');",
        "console.log('rust-case=99999');",
        "process.exitCode=2;",
      ].join("\n"),
    );
    for (const name of [
      "Run task and receipt tooling checks",
      "Run affected checks",
    ]) {
      const rejected = check(["bash", "-e", "-c", step(name)], false);
      expect(rejected.stdout).toBe(
        "step=08 ms=42 exit=101\n" +
          (name === affected ? "rust-case=99999\n" : ""),
      );
      expect(rejected.status).toBe(1);
      expect(existsSync(output)).toBe(false);
    }
  },
);

it.skipIf(process.platform === "win32")(
  "PUB20 keeps package setup and failed build streams out of the PR log and upload",
  () => {
    const yaml = readFileSync(".github/workflows/macos-package.yml", "utf8");
    expect(yaml.match(/uses: actions\/upload-artifact@/g)).toHaveLength(1);
    expect(yaml).toContain(
      "if: success()\n        uses: actions/upload-artifact@",
    );
    expect(yaml).toContain("path: ${{ runner.temp }}/farfold-macos-build.json");
    const root = mkdtempSync(join(tmpdir(), "farfold-package-checks-"));
    roots.push(root);
    for (const tool of ["node", "corepack"])
      writeFileSync(
        join(root, tool),
        "#!/bin/sh\necho " + marker + '\necho "$PWD" >&2\nexit 3\n',
        { mode: 0o700 },
      );
    writeFileSync(join(root, "git"), '#!/bin/sh\necho "$GITHUB_SHA"\n', {
      mode: 0o700,
    });
    for (const name of [
      "Install locked JavaScript dependencies",
      "Verify the package from the actual checkout",
    ]) {
      const body = yaml
        .split("- name: " + name + "\n")[1]
        .split("\n      - ")[0]
        .split("run: |\n")[1];
      const result = spawnSync("bash", ["-e", "-c", body], {
        cwd: root,
        env: {
          ...process.env,
          PATH: root + ":" + process.env.PATH,
          GITHUB_SHA: "a".repeat(40),
          RUNNER_TEMP: root,
        },
        encoding: "utf8",
      });
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).not.toContain(marker);
      expect(result.stdout + result.stderr).not.toContain(root);
      expect(existsSync(join(root, "farfold-macos-build.json"))).toBe(false);
    }
  },
);

shellTest("retains the whole range of a multi-commit push", () => {
  const { check, env, path, commit } = shellFixture();
  writeFileSync(path, "Second push change.\n");
  commit();
  check(
    ["bash", "-e", "-c", step("Identify candidate and its changed paths")],
    true,
  );
  expect(readFileSync(env.GITHUB_OUTPUT, "utf8")).toContain("fetch_depth=0");
  expect(
    workflow.match(/fetch-depth: \$\{\{ needs.scope.outputs.fetch_depth \}\}/g),
  ).toHaveLength(2);
});

shellTest(
  "separately checks a native push and its tooling-only successor",
  () => {
    const verify = (native, affected, windows, extra = {}) =>
      spawnSync("bash", ["-e", "-c", step("Require all applicable jobs")], {
        env: {
          SCOPE: "success",
          MAC_NATIVE: String(native),
          WINDOWS_NATIVE: String(native),
          FRONTEND: "false",
          AFFECTED: affected,
          WINDOWS_AFFECTED: windows,
          ADMISSION: "skipped",
          SCOPE_EXECUTION: "91/1/tested",
          AFFECTED_EXECUTION: "91/1/tested",
          WINDOWS_EXECUTION: "91/1/tested",
          GITHUB_RUN_ID: "91",
          GITHUB_RUN_ATTEMPT: "1",
          GITHUB_SHA: "tested",
          ...extra,
        },
      }).status;
    expect(verify(true, "success", "success")).toBe(0);
    expect(verify(true, "skipped", "success")).not.toBe(0);
    expect(verify(true, "success", "skipped")).not.toBe(0);
    expect(verify(false, "skipped", "skipped")).toBe(0);
    const retry = {
      GITHUB_RUN_ATTEMPT: "2",
      SCOPE_EXECUTION: "91/2/tested",
      AFFECTED_EXECUTION: "91/2/tested",
      WINDOWS_EXECUTION: "91/2/tested",
      ADMISSION: "success",
      ADMISSION_EXECUTION: "91/2/tested",
    };
    expect(verify(true, "success", "success", retry)).toBe(0);
    // A Windows producer change has no Mac job, even on a full retry.
    const windowsOnly = {
      ...retry,
      MAC_NATIVE: "false",
      ADMISSION: "skipped",
      ADMISSION_EXECUTION: "",
      AFFECTED_EXECUTION: "",
    };
    expect(verify(true, "skipped", "success", windowsOnly)).toBe(0);
    expect(verify(true, "skipped", "skipped", windowsOnly)).toBe(1);
    for (const wrong of ["", "92/2/tested", "91/2/other"]) {
      expect(
        verify(true, "skipped", "success", {
          ...windowsOnly,
          WINDOWS_EXECUTION: wrong,
        }),
      ).toBe(1);
    }
    for (const key of [
      "ADMISSION_EXECUTION",
      "SCOPE_EXECUTION",
      "AFFECTED_EXECUTION",
      "WINDOWS_EXECUTION",
    ]) {
      expect(
        verify(true, "success", "success", { ...retry, [key]: "91/1/tested" }),
      ).not.toBe(0);
    }
    for (const ADMISSION of ["skipped", "failure", "cancelled"])
      expect(
        verify(true, "success", "success", { ...retry, ADMISSION }),
      ).not.toBe(0);
    expect(
      verify(true, "success", "success", {
        ...retry,
        MAC_NATIVE: "false",
        FRONTEND: "true",
        ADMISSION: "skipped",
      }),
    ).toBe(0);
  },
);
