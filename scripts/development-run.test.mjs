import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  cancelDevelopmentRun,
  checkDevelopmentRun,
  resumeDevelopmentRun,
  startDevelopmentRun,
  watchDevelopmentRun,
} from "./development-run.mjs";
import { parseVerificationArguments } from "./verify-feature.mjs";

let workspace;

afterEach(() => {
  if (workspace) rmSync(workspace, { recursive: true, force: true });
  workspace = undefined;
});

function fixture() {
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
  return startDevelopmentRun(workspace, parseVerificationArguments(["DEV-01"]));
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
