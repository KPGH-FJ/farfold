import { execFileSync } from "node:child_process";
import {
  readFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  classifyDeliveryPaths,
  macPackagingInputs,
} from "./delivery-scope.mjs";
import {
  affectedFormatCommand,
  parseWindowsTestResult,
  requiredAffectedCommands,
  requiredWindowsAffectedCommands,
  windowsAffectedTests,
} from "./delivery-check.mjs";

describe("delivery scope", () => {
  it.each([
    "public/brand/wordmark.svg",
    "public/agents/claude-acp.png",
    "assets/app-icon.svg",
  ])(
    "keeps the existing Mac installation check for an isolated image %s",
    (path) => {
      expect(classifyDeliveryPaths([path])).toEqual({
        frontend: true,
        native: false,
        product: true,
        governance: false,
        macNative: false,
        windowsNative: false,
        macProduct: true,
        windowsProduct: false,
      });
    },
  );

  it.each([
    "archive-member-cases.json",
    "storage-restore-v1.json",
    "xlsx-basic.xlsx",
    "pptx/author-two-slide-layout-theme.pptx",
    "mcp-http-url-cases.json",
  ])("checks both native suites for the embedded test fixture %s", (file) => {
    expect(
      classifyDeliveryPaths(["src/runtime/fixtures/" + file]),
    ).toMatchObject({
      frontend: true,
      macNative: true,
      windowsNative: true,
      product: false,
    });
  });

  it("keeps frontend-only fixtures out of Cargo and installation checks", () => {
    expect(
      classifyDeliveryPaths(["src/runtime/fixtures/line-diff/oracle.json"]),
    ).toMatchObject({
      frontend: true,
      macNative: false,
      windowsNative: false,
      product: false,
    });
  });

  it.each([
    "src-tauri/src/lib.rs",
    "src-tauri/src/file_delivery_commands.rs",
    "src-tauri/src/desktop_notifications.rs",
    "src-tauri/src/acp_client/mod.rs",
    "src-tauri/tauri.conf.json",
    "src-tauri/build.rs",
    "src-tauri/Cargo.lock",
  ])("requires both native suites and installations for %s", (path) => {
    expect(classifyDeliveryPaths([path])).toMatchObject({
      macNative: true,
      windowsNative: true,
      macProduct: true,
      windowsProduct: true,
    });
  });

  it.each([
    "public/behavior.js",
    "src/components/WorktreeDialog.tsx",
    "src/runtime/worktrees.ts",
    "src/components/ThreadView.tsx",
    "src/runtime/session_projection.ts",
    "src/runtime/reported_details.ts",
    "src/styles-content.css",
  ])("checks both installations without forcing Cargo for %s", (path) => {
    expect(classifyDeliveryPaths([path])).toMatchObject({
      frontend: true,
      macNative: false,
      windowsNative: false,
      macProduct: true,
      windowsProduct: true,
    });
  });

  it.each([
    "scripts/stage-qoder-history-sdk.mjs",
    "scripts/qoder-history-sdk/package.json",
    "scripts/qoder-history-sdk/package-lock.json",
    "src-tauri/src/browser_sharing/transport_multi_hub.rs",
    "src-tauri/src/browser_sharing/transport_multi_start.rs",
    "src-tauri/src/browser_sharing/transport_uds_http.rs",
    "src-tauri/src/browser_sharing/transport_uds_output.rs",
    "src-tauri/src/acp_client/qoder_history/locations.mjs",
    "src-tauri/src/acp_client/qoder_history/locations.rs",
    "src-tauri/src/acp_client/qoder_history/read.mjs",
    "src-tauri/src/acp_client/qoder_history/project_lookup.rs",
    "src-tauri/src/macos_quit.rs",
    "src-tauri/src/desktop_notifications/native.rs",
    "src-tauri/src/app_menu.rs",
    "src-tauri/src/supervisor/macos.rs",
    "src-tauri/src/browser_workspace/native.rs",
    "src-tauri/native/AppQuit.m",
    "src-tauri/tauri.macos.conf.json",
  ])("keeps platform-specific Mac builds isolated for %s", (path) => {
    expect(classifyDeliveryPaths([path])).toMatchObject({
      macNative: true,
      windowsNative: false,
      macProduct: true,
      windowsProduct: false,
    });
  });

  it.each([
    "src-tauri/src/acp_client/auth_route/tests.rs",
    "src-tauri/src/test_support.rs",
    "src-tauri/src/platform_tests.rs",
    "src-tauri/test-fixtures/audio-input/expected.json",
    "src-tauri/examples/windows_process_fixture.rs",
    "src-tauri/src/browser_workspace/windows/production_test_support.rs",
    "src-tauri/src/agent_install/windows_tar/tests.rs",
  ])(
    "keeps test-only modules and fixtures out of installations for %s",
    (path) => {
      expect(classifyDeliveryPaths([path])).toMatchObject({
        native: true,
        windowsNative: true,
        product: false,
        governance: true,
      });
    },
  );

  it("runs the installed initialize probe only as a Mac test", () => {
    expect(
      classifyDeliveryPaths([
        "src-tauri/src/acp_client/installed_initialize_probe.rs",
      ]),
    ).toMatchObject({
      macNative: true,
      windowsNative: false,
      product: false,
      governance: true,
    });
  });

  it.each([
    "history_search/claude_peer.mjs",
    "history_search/peer.py",
    "session_fork/point_peer.py",
    "session_tools/peer.py",
    "session_tool_changes/peer.py",
    "session_tool_recovery/peer.py",
    "skill_management/independent_peer.py",
    "skill_management/mcp_add_peer.py",
    "skill_management/mcp_peer.py",
    "skill_management/mcp_remove_peer.py",
    "skill_management/skill_preference_remove_peer.py",
  ])(
    "checks the ACP test peer %s on both platforms without installation",
    (file) => {
      expect(
        classifyDeliveryPaths(["src-tauri/src/acp_client/" + file]),
      ).toMatchObject({
        macNative: true,
        windowsNative: true,
        product: false,
        governance: true,
      });
    },
  );

  it("keeps production readers and unclassified peers in scope", () => {
    for (const file of [
      "history_search/claude_read.mjs",
      "session_tools/other_peer.py",
    ]) {
      expect(
        classifyDeliveryPaths(["src-tauri/src/acp_client/" + file]),
      ).toMatchObject({ macProduct: true, windowsProduct: true });
    }
  });

  it("distinguishes user-facing test notifications from test fixtures", () => {
    expect(
      classifyDeliveryPaths([
        "src-tauri/src/desktop_notifications/test_notification.rs",
        "src/runtime/notification_test.ts",
      ]),
    ).toMatchObject({
      frontend: true,
      macNative: true,
      windowsNative: true,
      macProduct: true,
      windowsProduct: true,
    });
    expect(
      classifyDeliveryPaths([
        "src/runtime/fixtures/line-diff/oracle.json",
        "src-tauri/src/browser_workspace/fixtures/native-directory-observation.json",
      ]),
    ).toMatchObject({
      frontend: true,
      native: true,
      product: false,
    });
  });

  it("treats test and workflow changes as governance and still checks frontend tests", () => {
    expect(
      classifyDeliveryPaths([
        "src/components/Composer.send-ownership.test.tsx",
        ".github/workflows/delivery.yml",
      ]),
    ).toEqual({
      frontend: true,
      native: false,
      product: false,
      governance: true,
      macNative: false,
      windowsNative: false,
      macProduct: false,
      windowsProduct: false,
    });
  });

  it("runs the real Windows contract on producer changes only, preserving any mixed product scope", () => {
    const path = "scripts/delivery-windows.ps1";
    expect(classifyDeliveryPaths([path])).toEqual({
      frontend: false,
      native: true,
      product: false,
      governance: true,
      macNative: false,
      windowsNative: true,
      macProduct: false,
      windowsProduct: false,
    });
    expect(classifyDeliveryPaths([path, "src-tauri/src/lib.rs"])).toMatchObject(
      {
        macNative: true,
        windowsNative: true,
        macProduct: true,
        windowsProduct: true,
      },
    );
    expect(
      classifyDeliveryPaths([
        "scripts/delivery-windows.test.mjs",
        "scripts/windows-ci-comparison.mjs",
        "scripts/delivery-runner.mjs",
        "docs/development-delivery.md",
      ]),
    ).toMatchObject({ native: false, windowsNative: false, product: false });
  });
  it("requires installed evidence for native source even in a mixed change", () => {
    expect(
      classifyDeliveryPaths([
        "docs/development-delivery.md",
        "src-tauri/src/lib.rs",
      ]),
    ).toMatchObject({ native: true, product: true, governance: true });
  });

  it("recognizes docs-only changes with no engineered product inputs", () => {
    expect(classifyDeliveryPaths(["docs/evidence/notes.md"])).toEqual({
      frontend: false,
      native: false,
      product: false,
      governance: false,
      macNative: false,
      windowsNative: false,
      macProduct: false,
      windowsProduct: false,
    });
  });

  it.each([
    ["docs/specs/index.md", true],
    ["docs/specs/draft-restoration.md", true],
    ["plans/active/draft-restoration.md", true],
    [".agents/skills/verify-feature/SKILL.md", true],
    [".github/pull_request_template.md", true],
    ["evals/development/cases/draft-restoration.json", false],
  ])("keeps %s out of installed product scope", (path, governance) => {
    const scope = classifyDeliveryPaths([path]);
    expect(scope).toEqual({
      frontend: false,
      native: false,
      product: false,
      governance,
      macNative: false,
      windowsNative: false,
      macProduct: false,
      windowsProduct: false,
    });
    expect(affectedFormatCommand([path, "output/evaluation.json", ""])).toEqual(
      ["corepack", "pnpm", "exec", "prettier", "--check", path],
    );
  });

  it.each([
    "AGENTS.override.md",
    "docs/AGENTS.md",
    "docs/deep/AGENTS.override.md",
    "src-tauri/src/worktrees/AGENTS.md",
  ])("treats scoped Codex instructions as governance (%s)", (path) => {
    expect(classifyDeliveryPaths([path])).toEqual({
      frontend: false,
      native: false,
      product: false,
      governance: true,
      macNative: false,
      windowsNative: false,
      macProduct: false,
      windowsProduct: false,
    });
  });

  it("keeps the cfg(test) worktree module out of installed acceptance on both platforms", () => {
    expect(classifyDeliveryPaths(["src-tauri/src/worktrees/tests.rs"])).toEqual(
      {
        frontend: false,
        native: true,
        product: false,
        governance: true,
        macNative: true,
        windowsNative: true,
        macProduct: false,
        windowsProduct: false,
      },
    );
  });

  it.each([
    "create_windows.rs",
    "git_source_checkout_inputs_windows.rs",
    "material_owner_remove.rs",
    "material_windows.rs",
    "preparation_windows.rs",
    "recovery_graph.rs",
    "windows_git_paths.rs",
  ])("requires Windows runtime evidence for %s", (file) => {
    expect(classifyDeliveryPaths([`src-tauri/src/worktrees/${file}`])).toEqual({
      frontend: false,
      native: true,
      product: true,
      governance: false,
      macNative: false,
      windowsNative: true,
      macProduct: false,
      windowsProduct: true,
    });
  });

  it.each([
    "src-tauri/tauri.windows.conf.json",
    "src-tauri/native/NodeLauncher.rs",
    "src-tauri/src/browser_workspace/windows/mod.rs",
    "src-tauri/src/browser_sharing/channel/windows.rs",
    "src-tauri/src/browser_sharing/helper_io/windows.rs",
    "src-tauri/src/browser_sharing/helper_io/windows_input.rs",
    "src-tauri/src/desktop_notifications/windows.rs",
    "src-tauri/src/file_access/windows.rs",
    "src-tauri/src/file_access/windows/directory_budget_tests.rs",
    "src-tauri/src/file_access/windows/material_persistent_target.rs",
    "src-tauri/src/supervisor/windows.rs",
    "src-tauri/src/windows_pipe.rs",
    "src-tauri/src/windows_process.rs",
    "src-tauri/src/windows_process/current_members.rs",
    "src-tauri/src/windows_process/debug_certificate.rs",
    "src-tauri/src/windows_process/stdout_handoff.rs",
  ])("requires Windows engineering and installed evidence for %s", (path) => {
    expect(classifyDeliveryPaths([path])).toEqual({
      frontend: false,
      native: true,
      product: true,
      governance: false,
      macNative: false,
      windowsNative: true,
      macProduct: false,
      windowsProduct: true,
    });
  });

  it.each([
    "src-tauri/src/browser_sharing/helper_io/windows_input_tests.rs",
    "src-tauri/src/file_access/security_test_fixture.rs",
    "src-tauri/src/file_access/windows/ea_tests.rs",
    "src-tauri/src/file_access/windows/material_directory_restore.rs",
    "src-tauri/src/file_access/windows/material_link_snapshot.rs",
    "src-tauri/src/file_access/windows/rename_publication_diagnostics.rs",
    "src-tauri/src/windows_pipe_tests.rs",
    "src-tauri/src/windows_process/behavior_tests.rs",
    "src-tauri/src/windows_process/git_job_debug_tests.rs",
  ])("runs Windows engineering without installed evidence for %s", (path) => {
    expect(classifyDeliveryPaths([path])).toEqual({
      frontend: false,
      native: true,
      product: false,
      governance: true,
      macNative: false,
      windowsNative: true,
      macProduct: false,
      windowsProduct: false,
    });
  });

  it.each([
    "create_windows_tests.rs",
    "git_source_checkout_null_attributes_windows_tests.rs",
    "material_directory_restore_owner_tests.rs",
    "recovery_windows_diagnostics.rs",
    "source_graph_managed_material_tests.rs",
    "windows_git_plain_paths_tests.rs",
  ])(
    "requires Windows engineering without installed evidence for %s",
    (file) => {
      expect(
        classifyDeliveryPaths([`src-tauri/src/worktrees/${file}`]),
      ).toEqual({
        frontend: false,
        native: true,
        product: false,
        governance: true,
        macNative: false,
        windowsNative: true,
        macProduct: false,
        windowsProduct: false,
      });
    },
  );

  it.each([
    "git.rs",
    "material_scan.rs",
    "mod.rs",
    "preparation_manager.rs",
    "recovery_artifact.rs",
    "recovery_pack.rs",
  ])("checks both platforms when a shared parent changes (%s)", (file) => {
    expect(
      classifyDeliveryPaths([`src-tauri/src/worktrees/${file}`]),
    ).toMatchObject({
      macNative: true,
      windowsNative: true,
      macProduct: true,
      windowsProduct: true,
    });
  });

  it.each([
    "src-tauri/src/auth/windows_vault.rs",
    "src-tauri/src/agent_install/windows_tar.rs",
    "src-tauri/src/desktop_notifications/windows_payload.rs",
    "src-tauri/src/file_access/ads_records.rs",
    "src-tauri/src/file_access/directory_page.rs",
    "src-tauri/src/file_access/ea_records.rs",
    "src-tauri/src/file_access/full_security_records.rs",
    "src-tauri/src/file_access/integrity_records.rs",
    "src-tauri/src/file_access/material_backup_io.rs",
    "src-tauri/src/file_access/material_carrier_fragment.rs",
    "src-tauri/src/file_access/material_carrier_records.rs",
    "src-tauri/src/file_access/material_directory_budget.rs",
    "src-tauri/src/file_access/material_directory_facet.rs",
    "src-tauri/src/file_access/material_directory_records.rs",
    "src-tauri/src/file_access/material_mixed_semantic.rs",
    "src-tauri/src/file_access/material_mixed_tree_records.rs",
    "src-tauri/src/file_access/material_ordinary_security_records.rs",
    "src-tauri/src/file_access/material_raw_name.rs",
    "src-tauri/src/file_access/security_records.rs",
    "src-tauri/src/worktrees/material_links.rs",
    "src-tauri/src/worktrees/read_policy.rs",
  ])(
    "requires Windows runtime evidence and shared engineering for %s",
    (path) => {
      expect(classifyDeliveryPaths([path])).toMatchObject({
        macNative: true,
        windowsNative: true,
        macProduct: false,
        windowsProduct: true,
      });
    },
  );

  it.each([
    "ads_records_tests.rs",
    "directory_page_tests.rs",
    "ea_records_tests.rs",
    "full_security_records_tests.rs",
    "integrity_records_tests.rs",
    "material_backup_io_tests.rs",
    "material_carrier_fragment_tests.rs",
    "material_carrier_records_tests.rs",
    "material_directory_budget_tests.rs",
    "material_directory_facet_tests.rs",
    "material_directory_records_tests.rs",
    "material_directory_tree_records.rs",
    "material_directory_tree_records_tests.rs",
    "material_mixed_tree_records_tests.rs",
    "material_raw_name_tests.rs",
    "security_records_tests.rs",
  ])(
    "runs both platforms for file access tests without installed evidence (%s)",
    (file) => {
      expect(
        classifyDeliveryPaths([`src-tauri/src/file_access/${file}`]),
      ).toMatchObject({
        governance: true,
        macNative: true,
        windowsNative: true,
        macProduct: false,
        windowsProduct: false,
      });
    },
  );

  it("does not infer a platform from an unfamiliar filename", () => {
    expect(
      classifyDeliveryPaths(["src-tauri/src/worktrees/example_windows.rs"]),
    ).toMatchObject({
      macNative: true,
      windowsNative: true,
      macProduct: true,
      windowsProduct: true,
    });
  });

  it("retains both platform obligations when a Windows change includes common product assets", () => {
    expect(
      classifyDeliveryPaths([
        "src-tauri/src/desktop_notifications/windows.rs",
        "public/brand/wordmark.svg",
      ]),
    ).toMatchObject({
      frontend: true,
      macNative: false,
      windowsNative: true,
      macProduct: true,
      windowsProduct: true,
    });
    expect(
      classifyDeliveryPaths(["src-tauri/src/worktrees/create.rs"]),
    ).toMatchObject({
      macNative: true,
      windowsNative: true,
      macProduct: true,
      windowsProduct: true,
    });
  });
});

describe("Windows engineering producer requirements", () => {
  it("keeps primary tooling and selects explicit Windows cases by full name", () => {
    const base = "1".repeat(40);
    const head = "2".repeat(40);
    const scope = classifyDeliveryPaths([
      "src-tauri/src/worktrees/create_windows.rs",
    ]);
    expect(requiredAffectedCommands(scope, base, head)).toEqual([
      ["git", "diff", "--check", base, head],
      ["corepack", "pnpm", "docs:check"],
      ["corepack", "pnpm", "test", "scripts"],
    ]);
    const commands = requiredWindowsAffectedCommands(base, head);
    expect(commands[0]).toEqual(["git", "diff", "--check", base, head]);
    expect(commands[3]?.slice(-2)).toEqual([
      "--example",
      "windows_process_fixture",
    ]);
    expect(commands.slice(4, -1).map((command) => command.slice(-4))).toEqual(
      windowsAffectedTests.map((name) => [
        name,
        "--",
        "--exact",
        "--nocapture",
      ]),
    );
    expect(windowsAffectedTests).toContain(
      "worktrees::tests::existing_branch_and_checkout_transforms_modes_links_are_preserved",
    );
    expect(windowsAffectedTests).toContain(
      "worktrees::create::windows::tests::public_create_materializes_selected_old_oid_and_source_profile_without_touching_source",
    );
    expect(commands.at(-1)).toEqual([
      "cargo",
      "test",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--locked",
      "--",
      "--nocapture",
    ]);
  });

  it("rejects successful empty Cargo filters and retains failure or ignored counts", () => {
    expect(
      parseWindowsTestResult(
        "\r\nrunning 0 tests\r\n\r\ntest result: ok. 0 passed; 0 failed; 0 ignored; 1 filtered out\r\n",
      ),
    ).toBeNull();
    expect(
      parseWindowsTestResult(
        "\nrunning 1 test\n\ntest result: FAILED. 0 passed; 1 failed; 0 ignored; 5 filtered out\n",
      ),
    ).toEqual({ passed: 0, failed: 1, ignored: 0 });
    expect(
      parseWindowsTestResult(
        "\nrunning 1 test\n\ntest result: ok. 0 passed; 0 failed; 1 ignored; 5 filtered out\n",
      ),
    ).toEqual({ passed: 0, failed: 0, ignored: 1 });
    expect(
      parseWindowsTestResult(
        "\r\nrunning 1 test\r\n\r\ntest result: ok. 1 passed; 0 failed; 0 ignored; 5 filtered out\r\n",
      ),
    ).toEqual({ passed: 1, failed: 0, ignored: 0 });
  });
});

describe("local pre-push scope", () => {
  // One fixture builds 20 commits and runs the real CLI 18 times. Bound the
  // whole integration case separately from individual Vitest unit tests.
  it("compares a common documentation sync and its full PR without skipping conflict resolution or delivery", () => {
    const root = mkdtempSync(join(tmpdir(), "farfold-scope-"));
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
    const options = { cwd: root, env, stdio: "pipe", encoding: "utf8" };
    const git = (...args) => execFileSync("git", args, options).trim();
    const script = resolve("scripts/delivery-check.mjs");
    const run = (args) =>
      JSON.parse(execFileSync(process.execPath, [script, ...args], options));
    try {
      git("init", "-q");
      git("config", "user.name", "Scope fixture");
      git("config", "user.email", "fixture@example.invalid");
      git("config", "commit.gpgSign", "false");
      mkdirSync(join(root, "src"));
      const file = (path, value) =>
        writeFileSync(join(root, path), value + "\n");
      const commit = (...parents) => {
        git("add", "-A");
        const id = git(
          "commit-tree",
          git("write-tree"),
          ...parents.flatMap((p) => ["-p", p]),
          "-m",
          "fixture",
        );
        git("update-ref", "HEAD", id);
        return id;
      };
      file("AGENTS.md", "initial");
      const start = commit();
      file("AGENTS.md", "main");
      const main = commit(start);
      file("AGENTS.md", "initial");
      file("src/feature.ts", "product");
      const previous = commit(start);
      file("AGENTS.md", "main");
      const sync = commit(previous, main);
      const both = run(["scope", main, previous]);
      expect(both).toMatchObject({
        branch: { product: true, frontend: true },
        increment: { product: false, governance: true },
        incrementCount: 1,
        sync: "check-need",
      });
      expect(both.branch).toEqual(run(["scope", main]));
      expect(both.advice).toContain("整个分支预计重跑 前端");
      expect(both.increment).toEqual(run(["scope", previous]));
      env.GITHUB_SHA = sync;
      expect(run(["public", "scope", main])).toEqual(both.branch);
      expect(() => run(["public", "scope", main, previous])).toThrow();
      expect(() => run(["scope", main, "--help"])).toThrow();

      // Same final files, but this time the merge resolved a real conflict.
      file("AGENTS.md", "branch");
      const diverged = commit(previous);
      file("AGENTS.md", "main");
      commit(diverged, main);
      expect(run(["scope", main, diverged])).toMatchObject({
        sync: "review-resolution",
        branch: { product: true },
        increment: { product: false },
      });
      // The supplied prior head must bound the entire push, not only HEAD^.
      expect(run(["scope", main, previous]).sync).toBeNull();
      expect(() => run(["scope", main, sync])).toThrow();

      file("AGENTS.md", "independent");
      const docs = commit(sync);
      expect(run(["scope", main, sync])).toMatchObject({
        sync: null,
        branch: { product: true },
        increment: { product: false },
      });
      file("src/feature.ts", "new");
      const advancedMain = commit(docs);
      expect(run(["scope", main, docs])).toMatchObject({
        sync: null,
        increment: { product: true },
      });

      // Upstream-only product changes are not changes made by this PR.
      file("src/feature.ts", "product");
      file("AGENTS.md", "documentation");
      commit(sync);
      expect(run(["scope", advancedMain, sync])).toMatchObject({
        fork: sync,
        sync: null,
        branch: { product: false },
        increment: { product: false },
      });

      // A sync-only update can rerun both native suites even when it only
      // brings tooling from upstream. An independent push must stay separate.
      file("AGENTS.md", "main");
      mkdirSync(join(root, "scripts"));
      file("scripts/check.mjs", "tool");
      const tools = commit(sync);
      mkdirSync(join(root, "src-tauri"));
      file("src-tauri/lib.rs", "native");
      file("scripts/check.mjs", "branch");
      const nativeBranch = commit(sync);
      file("scripts/check.mjs", "tool");
      commit(nativeBranch, tools);
      expect(run(["scope", tools, nativeBranch]).sync).toBe(
        "review-resolution",
      );
      rmSync(join(root, "scripts/check.mjs"));
      const independent = commit(sync);
      file("scripts/check.mjs", "tool");
      commit(independent, tools);
      expect(run(["scope", tools, independent])).toMatchObject({
        sync: "coordinate",
        increment: { native: false, frontend: false },
        branch: { macNative: true, windowsNative: true },
        advice: expect.stringContaining(
          "整个分支预计重跑 Mac 原生、Windows 原生",
        ),
      });
      rmSync(join(root, "src-tauri/lib.rs"));
      file("src/upstream.ts", "code");
      const upstream = commit(tools);
      file("src-tauri/lib.rs", "native");
      commit(independent, upstream);
      expect(run(["scope", upstream, independent])).toMatchObject({
        sync: "review-upstream",
        increment: { frontend: true },
      });
      expect(run(["scope", upstream, sync]).sync).toBeNull();
      rmSync(join(root, "src-tauri/lib.rs"));
      file("scripts/public-check.mjs", "updated public check");
      const policy = commit(upstream);
      file("src-tauri/lib.rs", "native");
      commit(independent, policy);
      expect(run(["scope", policy, independent]).sync).toBe("review-upstream");
      rmSync(join(root, "scripts/public-check.mjs"));
      const beforePolicy = commit(upstream);
      file("scripts/public-check.mjs", "updated public check");
      commit(beforePolicy, policy);
      expect(run(["scope", policy, beforePolicy])).toMatchObject({
        sync: "review-checks",
        increment: { native: false, frontend: false },
        branch: { macNative: true, windowsNative: true },
        advice: expect.stringContaining("回执兼容性"),
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("independent workflow coverage", () => {
  it("pins every checkout and never shares a replaceable queue for different previews or pushes", () => {
    const delivery = readFileSync(
      ".github/workflows/delivery.yml",
      "utf8",
    ).replaceAll("\r\n", "\n");
    expect(delivery).not.toMatch(/^\s*concurrency:/m);
    const checkouts = delivery.split("uses: actions/checkout@").slice(1);
    expect(checkouts).toHaveLength(4);
    for (const section of checkouts) {
      const settings = section.split("\n      - ")[0];
      expect(settings).toMatch(/^[a-f0-9]{40} /);
      expect(settings).toContain("persist-credentials: false");
      expect(settings).toContain("ref: ${{ github.sha }}");
    }
    expect(delivery).not.toContain("continue-on-error");
    expect(delivery).toContain("push:\n    branches: [main]");
    const product = classifyDeliveryPaths(["src-tauri/src/lib.rs"]);
    const tools = classifyDeliveryPaths(["scripts/task-intake.mjs"]);
    expect(product).toMatchObject({ macNative: true, windowsNative: true });
    expect(tools).toMatchObject({ macNative: false, windowsNative: false });
    for (const commands of [
      requiredAffectedCommands(product, "base", "preview"),
      requiredWindowsAffectedCommands("base", "preview"),
    ]) {
      expect(commands.at(-1).slice(0, 2)).toEqual(["cargo", "test"]);
      expect(commands.at(-1)).not.toContain("--exact");
    }
  });

  it("keeps automatic package checks on the same preview, manual checks independent and script triggers synchronized", () => {
    const mac = readFileSync(
      ".github/workflows/macos-package.yml",
      "utf8",
    ).replaceAll("\r\n", "\n");
    expect(mac).toContain("workflow_dispatch:");
    expect(mac).toContain(
      "group: macos-package-${{ github.event_name }}-${{ github.event.pull_request.number || github.run_id }}-${{ github.sha }}",
    );
    expect(mac).toContain("cancel-in-progress: false");
    const paths = [...mac.matchAll(/^      - (\S+)$/gm)].map((m) => m[1]);
    expect(paths.sort()).toEqual(
      [
        ".github/workflows/macos-package.yml",
        "scripts/record-delivery-build.mjs",
        ...macPackagingInputs,
        "src-tauri/build.rs",
        "src-tauri/tauri.conf.json",
        "src-tauri/tauri.macos.conf.json",
      ].sort(),
    );
    expect(paths).not.toContain("docs/status.md");
    for (const input of macPackagingInputs) {
      expect(classifyDeliveryPaths([input])).toMatchObject({
        macNative: true,
        macProduct: true,
        windowsNative: false,
      });
    }
  });
});
