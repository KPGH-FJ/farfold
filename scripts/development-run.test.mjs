import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  cancelDevelopmentRun,
  checkDevelopmentRun,
  resumeDevelopmentRun,
  startDevelopmentRun,
  verificationCandidate,
  watchDevelopmentRun,
} from "./development-run.mjs";
import { parseVerificationArguments } from "./verify-feature.mjs";

let workspace;

afterEach(() => {
  if (workspace) rmSync(workspace, { recursive: true, force: true });
  workspace = undefined;
});

function fixture(setup = () => []) {
  workspace = mkdtempSync(join(tmpdir(), "farfold-development-run-"));
  const git = (...args) =>
    execFileSync("git", args, { cwd: workspace, stdio: "ignore" });
  git("init");
  mkdirSync(join(workspace, "scripts"));
  for (const [file, text] of [
    [".gitignore", "/output/\n"],
    ["scripts/read-agent-task.mjs", "console.log(process.argv[2]);\n"],
    ["scripts/check-project-docs.mjs", "console.log('checked docs');\n"],
  ])
    writeFileSync(join(workspace, file), text);
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-m",
    "fixture",
  );
  return startDevelopmentRun(
    workspace,
    parseVerificationArguments(["DEV-01", ...setup()], { allowInputs: true }),
  );
}

function checkReadsInput(input) {
  mkdirSync(dirname(join(workspace, input)), { recursive: true });
  writeFileSync(join(workspace, input), '{"passes":true}\n');
  writeFileSync(
    join(workspace, "scripts", "check-project-docs.mjs"),
    `import { readFileSync } from "node:fs";
process.exitCode = JSON.parse(readFileSync(${JSON.stringify(input)}, "utf8")).passes ? 0 : 1;
`,
  );
}

function record(runId, file) {
  return join(workspace, "output", "development-runs", runId, file);
}

describe("development verification recovery", () => {
  it("waits for real check commands, then consumes an event once", async () => {
    const started = fixture();
    const { runId } = started;
    expect(started.status).toBe("waiting");
    expect(resumeDevelopmentRun(workspace, runId)).toEqual(started);
    await expect(checkDevelopmentRun(workspace, runId)).resolves.toMatchObject({
      status: "ready",
    });
    await expect(checkDevelopmentRun(workspace, runId)).rejects.toThrow(
      "event already occupies",
    );
    const result = resumeDevelopmentRun(workspace, runId);
    expect(result).toMatchObject({
      status: "completed",
      verification: "passed",
      acceptanceVerified: false,
    });
    expect(resumeDevelopmentRun(workspace, runId)).toEqual(result);
    expect(
      JSON.parse(readFileSync(result.report, "utf8")).report.steps.map(
        ({ output }) => output,
      ),
    ).toEqual(["DEV-01", "checked docs"]);
  });

  it("retains the previous report but blocks consumption after the candidate changes", async () => {
    const { runId } = fixture();
    await checkDevelopmentRun(workspace, runId);
    writeFileSync(
      join(workspace, "scripts", "check-project-docs.mjs"),
      "console.log('changed');\n",
    );
    expect(resumeDevelopmentRun(workspace, runId)).toMatchObject({
      status: "blocked",
      reason: expect.stringContaining("Candidate changed"),
    });
    expect(
      JSON.parse(readFileSync(record(runId, "check-finished.json"), "utf8"))
        .report.status,
    ).toBe("passed");
  });

  it.each(["public/test-input.json", "verification.config.json"])(
    "blocks unsettled success if untracked consumed input %s changes",
    async (input) => {
      const { runId } = fixture(() => {
        checkReadsInput(input);
        return [];
      });
      await checkDevelopmentRun(workspace, runId);
      const eventPath = record(runId, "check-finished.json");
      const original = readFileSync(eventPath, "utf8");
      expect(JSON.parse(original).report.status).toBe("passed");
      writeFileSync(join(workspace, input), '{"passes":false}\n');
      expect(() =>
        execFileSync(process.execPath, ["scripts/check-project-docs.mjs"], {
          cwd: workspace,
        }),
      ).toThrow(expect.objectContaining({ status: 1 }));
      expect(resumeDevelopmentRun(workspace, runId)).toMatchObject({
        status: "blocked",
        settlement: "drift",
      });
      expect(readFileSync(eventPath, "utf8")).toBe(original);
    },
  );

  it("keeps a settled result bound to its original candidate after inputs change", async () => {
    const input = "public/test-input.json";
    const { runId } = fixture(() => {
      checkReadsInput(input);
      return [];
    });
    await checkDevelopmentRun(workspace, runId);
    const settled = resumeDevelopmentRun(workspace, runId);
    expect(settled.status).toBe("completed");
    writeFileSync(join(workspace, input), '{"passes":false}\n');
    expect(resumeDevelopmentRun(workspace, runId)).toEqual(settled);
  });

  it("binds a declared ignored input and tolerates generated output", async () => {
    const input = "output/fixture-config.json";
    const { runId } = fixture(() => {
      writeFileSync(
        join(workspace, ".gitignore"),
        "/output/fixture-config.json\n",
      );
      checkReadsInput(input);
      return ["--input", input];
    });
    await checkDevelopmentRun(workspace, runId);
    const attempt = resumeDevelopmentRun(workspace, runId);
    expect(attempt.status).toBe("completed");

    const next = startDevelopmentRun(
      workspace,
      parseVerificationArguments(["DEV-01", "--input", input], {
        allowInputs: true,
      }),
    );
    await checkDevelopmentRun(workspace, next.runId);
    writeFileSync(join(workspace, input), '{"passes":false}\n');
    expect(resumeDevelopmentRun(workspace, next.runId)).toMatchObject({
      status: "blocked",
      settlement: "drift",
    });
  });

  it("binds an explicit test path even when Git ignores it, and binds the selected invocation", () => {
    const test = "scripts/local-control.test.mjs";
    fixture(() => {
      writeFileSync(join(workspace, ".gitignore"), `/${test}\n/output/\n`);
      writeFileSync(join(workspace, test), "// first selection\n");
      return [];
    });
    const options = parseVerificationArguments(["DEV-01", "--test", test]);
    const first = verificationCandidate(workspace, options);
    writeFileSync(join(workspace, test), "// changed selection\n");
    const changed = verificationCandidate(workspace, options);
    expect(changed.sha256).not.toBe(first.sha256);
    expect(
      verificationCandidate(workspace, { ...options, tests: [] }).sha256,
    ).not.toBe(changed.sha256);
    rmSync(join(workspace, test));
    expect(() => verificationCandidate(workspace, options)).toThrow();
  });

  it("resumes a waiting process on the verification event", async () => {
    const { runId } = fixture();
    const waiting = watchDevelopmentRun(workspace, runId, 4_000);
    await checkDevelopmentRun(workspace, runId);
    await expect(waiting).resolves.toMatchObject({
      status: "completed",
      verification: "passed",
    });
  });

  it("keeps a misrouted event and an abandoned executor unknown without replay", async () => {
    const { runId } = fixture();
    const event = record(runId, "check-finished.json");
    const worker = record(runId, "worker.json");
    writeFileSync(
      worker,
      JSON.stringify({
        pid: 2147483647,
        startedProcess: "expired",
        executorId: "lost",
      }),
    );
    expect(resumeDevelopmentRun(workspace, runId)).toMatchObject({
      status: "unknown",
      reason: "Executor left without a verified event.",
    });
    writeFileSync(
      event,
      JSON.stringify({
        type: "verification-finished",
        runId,
        attemptId: "different",
      }),
    );
    expect(resumeDevelopmentRun(workspace, runId)).toMatchObject({
      status: "unknown",
      reason: "Verification event does not match this attempt.",
    });
    await expect(checkDevelopmentRun(workspace, runId)).rejects.toThrow(
      "event already occupies",
    );
  });

  it("rejects a copied event or result before a fresh attempt executes", async () => {
    const original = fixture().runId;
    await checkDevelopmentRun(workspace, original);
    resumeDevelopmentRun(workspace, original);
    const options = parseVerificationArguments(["DEV-01"]);
    const withEvent = startDevelopmentRun(workspace, options).runId;
    writeFileSync(
      record(withEvent, "check-finished.json"),
      readFileSync(record(original, "check-finished.json")),
    );
    await expect(checkDevelopmentRun(workspace, withEvent)).rejects.toThrow(
      "event already occupies",
    );
    expect(() => readFileSync(record(withEvent, "worker.json"))).toThrow(
      "ENOENT",
    );
    expect(resumeDevelopmentRun(workspace, withEvent).status).toBe("unknown");
    const withResult = startDevelopmentRun(workspace, options).runId;
    writeFileSync(
      record(withResult, "result.json"),
      readFileSync(record(original, "result.json")),
    );
    expect(resumeDevelopmentRun(workspace, withResult)).toMatchObject({
      status: "unknown",
      reason: "Stored result does not match this attempt.",
    });
  });

  it("blocks a pending attempt when required receipt material disappears", () => {
    fixture();
    const receipt = join(workspace, "output", "receipt.json");
    const manifest = join(workspace, "output", "manifest.json");
    writeFileSync(manifest, "{}");
    writeFileSync(
      receipt,
      JSON.stringify({
        manifest: { path: "output/manifest.json" },
        attempts: [],
      }),
    );
    const { runId } = startDevelopmentRun(
      workspace,
      parseVerificationArguments(["DEV-01", "--receipt", receipt]),
    );
    rmSync(manifest);
    expect(resumeDevelopmentRun(workspace, runId)).toMatchObject({
      status: "blocked",
      reason: "Candidate changed before an executor was assigned.",
    });
  });

  it("settles cancellation before execution and rejects subsequent work", async () => {
    const { runId } = fixture();
    expect(cancelDevelopmentRun(workspace, runId).status).toBe("cancelled");
    await expect(checkDevelopmentRun(workspace, runId)).rejects.toThrow(
      "attempt has stopped",
    );
  });
});
