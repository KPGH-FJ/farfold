import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  publicDeliveryReport,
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
  return block.split("run: |\n")[1].replace(/^ {10}/gm, "");
}

it("uses only exact successful report paths and the complete publication range", () => {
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
  expect(workflow).toMatch(/public affected-windows .*\*> \$null/);
});

it("retains successful Windows controls without retaining runner or test diagnostics", () => {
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

it.skipIf(process.platform === "win32")(
  "runs the workflow's shell blocks on isolated commits, with noisy success, dependency, test and diff failures",
  () => {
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
    commit();
    env.DELIVERY_BASE = env.PUSH_BASE = env.GITHUB_SHA;
    const path = join(repo, "docs", marker + ".md");
    writeFileSync(path, "Synthetic fixture.\n");
    commit();
    const command = join(root, "corepack");
    const mock = (fail) =>
      writeFileSync(
        command,
        [
          "#!/bin/sh",
          "echo " + marker,
          'echo "$PWD $*" >&2',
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
    }
    mock("");
    check(
      ["bash", "-e", "-c", step("Identify candidate and its changed paths")],
      true,
    );
    expect(readFileSync(env.GITHUB_OUTPUT, "utf8")).toContain(
      "macNative=false\nwindowsNative=false\nfrontend=false",
    );
    const run = [
      "bash",
      "-e",
      "-c",
      step("Run task and receipt tooling checks"),
    ];
    check(run, true);
    const scanner = join(repo, "scripts/public-check.mjs");
    const saved = readFileSync(scanner);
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
    }
    writeFileSync(scanner, saved);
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
    rmSync(output);
    for (const fail of ["install", "test", "exec"]) {
      mock(fail);
      check(run, false);
      expect(existsSync(output)).toBe(false);
    }
    expect(readFileSync(env.GITHUB_STEP_SUMMARY, "utf8")).not.toContain(marker);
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

it.skipIf(process.platform === "win32")(
  "keeps package setup and failed build streams out of the PR log and upload",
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
