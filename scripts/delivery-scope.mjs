import assert from "node:assert/strict";

const frontendInput =
  /^(?:src\/|public\/|assets\/|(?:package\.json|pnpm-lock\.yaml|index\.html)$|(?:tsconfig|vite|vitest)\.)/;

const samplePath = (file) =>
  `docs/evidence/2026-10-09-capability-hardening/${file}`;
// These JSON imports are needed even by tsc -b without Vitest.
export const frontendBuildFixtures = Object.freeze(
  [
    "attachment-archive/backend/actual-wire.json",
    "attachment-archive/backend/canonical-wire.json",
    "claude-history/backend/actual-wire.json",
    "history-search/backend/actual-wire.json",
    "history-search/backend/final-wire.json",
  ].map(samplePath),
);

// Register external inputs when adding a frontend reader, including names
// assembled at runtime. Match paths even after deletion or a move. These
// dependencies select engineering checks, never installation scope.
const frontendTestInputs = new Set([
  ...frontendBuildFixtures,
  "docs/agent-first-release.md",
  "src-tauri/src/acp_client/first_release.rs",
  "src-tauri/src/agent_catalog.rs",
  "src-tauri/tauri.conf.json",
  "src-tauri/native/BrowserWorkspace.m",
  "src-tauri/native/browser_manual_activity.js",
  "src-tauri/native/browser_observation.js",
  "src-tauri/native/browser_operation.js",
  ...[
    "docx-compatibility/01-unicode-lists.docx",
    "docx-compatibility/02-table-images-stories.docx",
    "docx-compatibility/03-sections.docx",
    "docx-compatibility/expectations.json",
    "docx-feedback/fixtures/oracle.json",
    "docx-feedback/fixtures/repeated-locations.docx",
    "docx-fixtures/01-text-values.docx",
    "docx-fixtures/02-style-inheritance.docx",
    "docx-fixtures/03-list-restart.docx",
    "docx-fixtures/04-table-merges.docx",
    "docx-fixtures/05-inline-png-jpeg.docx",
    "docx-fixtures/06-png-pixels-invalid.docx",
    "docx-fixtures/07-header-footer-footnote.docx",
    "docx-fixtures/08-field-caches.docx",
    "docx-fixtures/09-external-relationships.docx",
    "docx-fixtures/10-altchunk-html.docx",
    "docx-fixtures/11-macro-content-type.docx",
    "docx-fixtures/12-vba-marker-entry.docx",
    "docx-fixtures/13-revisions.docx",
    "docx-fixtures/14-hidden-run.docx",
    "docx-fixtures/15-unknown-body-element.docx",
    "docx-fixtures/16-alternate-content.docx",
    "docx-fixtures/17-doctype.docx",
    "docx-fixtures/18-style-cycle.docx",
    "docx-fixtures/19-missing-image-part.docx",
    "docx-input/fixtures/active-object.docx",
    "docx-input/fixtures/complete.docx",
    "docx-input/fixtures/image-empty-note.docx",
    "docx-input/fixtures/literal-marker.docx",
    "docx-input/fixtures/oracle.json",
    "docx-input/fixtures/partial-hidden.docx",
    "docx/browser/authored-portrait.jpg",
    "docx/public-samples/footnotes.docx",
    "docx/public-samples/provenance.json",
    "docx/public-samples/simple-list.docx",
    "docx/public-samples/single-paragraph.docx",
    "docx/public-samples/tables.docx",
    "docx/public-samples/tiny-picture.docx",
    "large-file-segments/copy-status-wire.json",
    "large-file-segments/text-block-wire.json",
    "mcp-add/backend/actual-wire.json",
    "mcp-http-add/backend/actual-wire.json",
    "mcp-management/backend/actual-wire.json",
    "mcp-management/backend/final-wire.json",
    "mcp-remove/backend/actual-wire.json",
    "project-file-selection/backend/actual-wire.json",
    "skill-management/backend/actual-wire.json",
    "skills-inventory/backend/actual-wire.json",
    "workbook-feedback/fixtures/oracle.json",
    "workbook-feedback/fixtures/positions-v1-nonordinal-ids.xlsx",
    "workbook-feedback/fixtures/positions-v1.xlsx",
    "workbook-feedback/fixtures/positions-v2.xlsx",
    "workbook-range/fixtures/range-layout.xlsx",
    "workbook-range/fixtures/range-nonordinal-hidden.xlsx",
    "worktree-preparation/backend/preparation-wire.json",
    "worktree-remove/cold-recovery-fix/actual-wire.json",
    "xlsx-input/fixtures/01-values-scope.xlsx",
    "xlsx-input/fixtures/02-protection-format.xlsx",
    "xlsx-input/fixtures/03-unread-surfaces.xlsx",
    "xlsx-input/fixtures/04-invalid-late-sheet.xlsx",
    "xlsx-input/fixtures/05-text-budget.xlsx",
    "xlsx-input/fixtures/06-hidden-formula-missing.xlsx",
    "xlsx-input/fixtures/07-hidden-formula-empty.xlsx",
    "xlsx-input/fixtures/08-hidden-formula-cached.xlsx",
    "xlsx-input/fixtures/oracle.json",
  ].map(samplePath),
]);

// The macOS beforeBuildCommand installs bundled dependencies from both manifests.
export const macPackagingInputs = new Set([
  "scripts/stage-qoder-history-sdk.mjs",
  "scripts/qoder-history-sdk/package.json",
  "scripts/qoder-history-sdk/package-lock.json",
]);
// These frontend fixtures are also embedded by Rust tests on both platforms.
const sharedNativeFixtures = new Set([
  "src/runtime/fixtures/archive-member-cases.json",
  "src/runtime/fixtures/storage-restore-v1.json",
  "src/runtime/fixtures/xlsx-basic.xlsx",
  "src/runtime/fixtures/pptx/author-two-slide-layout-theme.pptx",
  "src/runtime/fixtures/mcp-http-url-cases.json",
]);
const nativeInput = (path) =>
  sharedNativeFixtures.has(path) ||
  macPackagingInputs.has(path) ||
  /^(?:src-tauri\/|\.cargo\/|rust-toolchain(?:\.toml)?$)/.test(path);
const agentInstructions = /(?:^|\/)AGENTS(?:\.override)?\.md$/;
const checkPolicy =
  /^(?:\.github\/|\.agents\/skills\/|scripts\/|plans\/|PRODUCT\.md$|docs\/(?:specs\/|(?:development-delivery|agent-access-requirements)\.md$)|\.(?:gitattributes|gitignore|prettierignore|npmrc)$|(?:package\.json|pnpm-lock\.yaml)$|(?:tsconfig|vite|vitest)\.)/;
const testOnly =
  /(?:\.(?:test|spec)(?:[.-]|$)|(?:^|\/)(?:tests|__tests__)\/|_tests\.rs$)/;
// Rust's cfg(test) parents include paths without a *_tests.rs suffix.
const nativeTests =
  /^(?:src-tauri\/(?:test-fixtures|testdata|examples|src\/platform_tests)\/|src-tauri\/src\/(?:.*\/)?(?:tests|(?:.*_)?test_support)\.rs$)/;
const fileAccess = "src-tauri/src/file_access/";
const macInitializeProbe =
  "src-tauri/src/acp_client/installed_initialize_probe.rs";
// Only these peers are loaded exclusively by cfg(test) modules.
const acpTestPeers = new Set(
  [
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
  ].map((file) => "src-tauri/src/acp_client/" + file),
);

// The build script, per-platform Tauri config and explicit cfg(unix) or
// cfg(target_os = "macos") declarations are the only grounds for exclusion.
// An unfamiliar name, including one containing a platform, stays shared.
const macOnly = new Set([
  ...macPackagingInputs,
  macInitializeProbe,
  "src-tauri/Info.plist",
  "src-tauri/tauri.macos.conf.json",
  "src-tauri/icons/icon.icns",
  "src-tauri/src/app_menu.rs",
  "src-tauri/src/acp_client/browser_helper_owner.rs",
  "src-tauri/src/acp_client/codex_daily/owner.rs",
  "src-tauri/src/acp_client/codex_daily/short_text.rs",
  "src-tauri/src/acp_client/process_stdio.rs",
  "src-tauri/src/acp_client/qoder_history/locations.mjs",
  "src-tauri/src/acp_client/qoder_history/locations.rs",
  "src-tauri/src/acp_client/qoder_history/project_lookup.rs",
  "src-tauri/src/acp_client/qoder_history/read.mjs",
  "src-tauri/src/acp_client/qoder_history/read.rs",
  "src-tauri/src/acp_client/qoder_history/source.rs",
  "src-tauri/src/acp_client/session_discovery_qoder.rs",
  "src-tauri/src/browser_sharing/channel/unix.rs",
  "src-tauri/src/browser_sharing/helper_io/unix.rs",
  "src-tauri/src/browser_sharing/mach_channel.rs",
  "src-tauri/src/browser_sharing/transport_multi.rs",
  "src-tauri/src/browser_sharing/transport_multi_hub.rs",
  "src-tauri/src/browser_sharing/transport_multi_start.rs",
  "src-tauri/src/browser_sharing/transport_uds.rs",
  "src-tauri/src/browser_sharing/transport_uds_http.rs",
  "src-tauri/src/browser_sharing/transport_uds_output.rs",
  "src-tauri/src/browser_sharing/transport_uds_start.rs",
  "src-tauri/src/browser_workspace/native.rs",
  "src-tauri/src/desktop_notifications/native.rs",
  "src-tauri/src/worktrees/recovery_artifact_unix.rs",
  "src-tauri/src/file_access/unix.rs",
  "src-tauri/src/macos_quit.rs",
  "src-tauri/src/shell_env/unix.rs",
  "src-tauri/src/supervisor/macos.rs",
  "src-tauri/tests/browser_mach_queued_exec.rs",
]);

function isMacOnly(path) {
  return (
    macOnly.has(path) ||
    path.startsWith("src-tauri/src/browser_sharing/mach_channel/") ||
    /^src-tauri\/native\/(?:tests\/|(?:AppQuit|AudioPreview|BrowserWorkspace|DesktopNotifications|InterfaceScale)\.[hm]$)/.test(
      path,
    )
  );
}

// Windows-only module declarations and their children in dedicated directories.
const windowsPlatformModules = new Set([
  "src-tauri/tauri.windows.conf.json",
  "src-tauri/icons/icon.ico",
  "src-tauri/native/NodeLauncher.rs",
  "src-tauri/native/WindowsCommonControls.manifest",
  "src-tauri/native/windows-installer-hooks.nsh",
  "src-tauri/src/browser_sharing/channel/windows.rs",
  "src-tauri/src/browser_sharing/helper_io/windows.rs",
  "src-tauri/src/browser_sharing/helper_io/windows_input.rs",
  "src-tauri/src/desktop_notifications/windows.rs",
  "src-tauri/src/file_access/windows.rs",
  "src-tauri/src/supervisor/windows.rs",
  "src-tauri/src/windows_pipe.rs",
  "src-tauri/src/windows_process.rs",
]);
const windowsModuleDirectories = [
  "src-tauri/src/browser_workspace/windows/",
  "src-tauri/src/platform_tests/",
  "src-tauri/examples/windows_process_fixture/",
  "src-tauri/src/file_access/windows/",
  "src-tauri/src/windows_process/",
];
// Some test-only modules have no test suffix or sit outside those directories.
const windowsPlatformTests = new Set([
  "src-tauri/examples/windows_process_fixture.rs",
  "src-tauri/src/acp_client/dependency_environment_windows_tests.rs",
  "src-tauri/src/browser_sharing/windows_native_screenshot_tests.rs",
  "src-tauri/src/node_runtime/windows_tests.rs",
  "src-tauri/src/program_launch/windows_tests.rs",
  "src-tauri/src/pty/windows_tests.rs",
  "src-tauri/src/browser_sharing/helper_io/windows_input_tests.rs",
  fileAccess + "security_test_fixture.rs",
  "src-tauri/src/windows_pipe_tests.rs",
  ...[
    "material_alias_topology.rs",
    "material_directory_restore.rs",
    "material_directory_tree.rs",
    "material_fragment_consumer.rs",
    "material_link_snapshot.rs",
    "material_owned_directory_tree.rs",
    "material_owned_link.rs",
    "material_regular_shared_probe.rs",
    "material_target_link_groups.rs",
    "material_target_link_parent.rs",
    "rename_publication_diagnostics.rs",
  ].map((file) => `src-tauri/src/file_access/windows/${file}`),
]);
// directory.rs uses this module in production despite its filename.
const windowsDirectoryBudget =
  "src-tauri/src/file_access/windows/directory_budget_tests.rs";

// The path lists follow the Rust module declarations under worktrees/mod.rs,
// including cfg conditions inherited from parent modules.
const worktrees = "src-tauri/src/worktrees/";
const windowsWorktreeSources = new Set(
  [
    "create_windows.rs",
    "git_bundle_output_windows.rs",
    "git_debug_windows.rs",
    "git_recovered_source_windows.rs",
    "git_selected_checkout_windows.rs",
    "git_source_checkout_evaluator_windows.rs",
    "git_source_checkout_inputs_windows.rs",
    "git_source_checkout_windows.rs",
    "git_source_delete_windows.rs",
    "git_source_export_windows.rs",
    "git_source_frozen_windows.rs",
    "git_source_managed_material_windows.rs",
    "git_source_roots_windows.rs",
    "material_owner_remove.rs",
    "material_windows.rs",
    "preparation_windows.rs",
    "private_bare_windows.rs",
    "private_bundle_graph_windows.rs",
    "private_offline_graph_windows.rs",
    "recovery_artifact_windows.rs",
    "recovery_graph.rs",
    "recovery_material_windows.rs",
    "recovery_prepare_git_windows.rs",
    "recovery_prepared_git_windows.rs",
    "recycle_windows.rs",
    "remove_windows.rs",
    "windows_git.rs",
    "windows_git_paths.rs",
    "windows_offline_program.rs",
    "windows_scope.rs",
    "windows_scope_managed_git.rs",
    "windows_scope_move.rs",
    "windows_scope_remove.rs",
  ].map((file) => worktrees + file),
);
const windowsWorktreeTests = new Set(
  [
    "create_observation_tests.rs",
    "create_windows_tests.rs",
    "git_command_observation_tests.rs",
    "git_settlement_observation_tests.rs",
    "git_settlement_windows_tests.rs",
    "git_source_checkout_null_attributes_windows_tests.rs",
    "git_source_checkout_windows_tests.rs",
    "git_source_content_windows_tests.rs",
    "material_alias_topology_owner_tests.rs",
    "material_backup_shape_owner_tests.rs",
    "material_carrier_owner_tests.rs",
    "material_directory_carrier_owner_tests.rs",
    "material_directory_restore_owner_tests.rs",
    "material_directory_tree_owner_tests.rs",
    "material_mixed_tree_owner_tests.rs",
    "material_owned_link_owner_tests.rs",
    "material_regular_shared_owner_tests.rs",
    "material_target_link_group_owner_tests.rs",
    "material_windows_entry_pair_tests.rs",
    "preparation_windows_cache_tests.rs",
    "preparation_windows_tests.rs",
    "private_bare_windows_tests.rs",
    "private_bundle_graph_windows_tests.rs",
    "private_offline_graph_windows_tests.rs",
    "recovery_cold_windows_tests.rs",
    "recovery_material_windows_tests.rs",
    "recovery_ordinary_windows_tests.rs",
    "recovery_public_windows_tests.rs",
    "recovery_windows_diagnostics.rs",
    "recycle_windows_pointer_tests.rs",
    "recycle_windows_tests.rs",
    "remove_native_windows_tests.rs",
    "source_export_pairing_windows_tests.rs",
    "source_graph_managed_material_tests.rs",
    "source_graph_windows_tests.rs",
    "source_pack_windows_tests.rs",
    "source_roots_windows_tests.rs",
    "windows_git_launch_matrix_tests.rs",
    "windows_git_paths_tests.rs",
    "windows_git_plain_paths_tests.rs",
    "windows_managed_git_edge_tests.rs",
    "windows_scope_remove_tests.rs",
    "windows_tests.rs",
  ].map((file) => worktrees + file),
);
// These modules have Windows production behavior and are also built for macOS tests.
const windowsProductionWithSharedTests = new Set([
  "src-tauri/src/agent_install/windows_tar.rs",
  "src-tauri/src/auth/windows_vault.rs",
  "src-tauri/src/browser_workspace/screenshot_guard.rs",
  "src-tauri/src/desktop_notifications/windows_payload.rs",
  // Direct modules declared cfg(any(windows, test)) in file_access.rs.
  ...[
    "ads_records.rs",
    "directory_page.rs",
    "ea_records.rs",
    "full_security_records.rs",
    "integrity_records.rs",
    "material_backup_io.rs",
    "material_carrier_fragment.rs",
    "material_carrier_records.rs",
    "material_directory_budget.rs",
    "material_directory_facet.rs",
    "material_directory_records.rs",
    "material_mixed_semantic.rs",
    "material_mixed_tree_records.rs",
    "material_ordinary_security_records.rs",
    "material_raw_name.rs",
    "security_records.rs",
  ].map((file) => fileAccess + file),
  ...["material_links.rs", "read_policy.rs"].map((file) => worktrees + file),
]);
// cfg(test) modules declared by file_access.rs or its shared children.
const sharedFileAccessTests = new Set(
  [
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
  ].map((file) => fileAccess + file),
);
function isWindowsOnly(path) {
  return (
    windowsPlatformModules.has(path) ||
    windowsPlatformTests.has(path) ||
    windowsWorktreeSources.has(path) ||
    windowsWorktreeTests.has(path) ||
    (path.endsWith(".rs") &&
      windowsModuleDirectories.some((directory) => path.startsWith(directory)))
  );
}

export function classifyDeliveryPaths(paths) {
  if (
    !Array.isArray(paths) ||
    !paths.every(
      (path) =>
        typeof path === "string" &&
        path.length > 0 &&
        !path.split("/").some((part) => ["", ".", ".."].includes(part)),
    )
  ) {
    throw new Error("Expected repository-relative changed paths.");
  }
  const implementationPaths = paths.filter(
    (path) => !agentInstructions.test(path),
  );
  const frontend = implementationPaths.some(
    (path) => frontendInput.test(path) || frontendTestInputs.has(path),
  );
  // Changes to the Windows entry point must exercise the real
  // PR and main jobs. Keep unrelated tooling lightweight. It introduces no
  // installed-product path and never replace product coverage in a mixed diff.
  const producer = implementationPaths.some(
    (path) => path === "scripts/delivery-windows.ps1",
  );
  const native = producer || implementationPaths.some(nativeInput);
  const macNative = implementationPaths.some(
    (path) => nativeInput(path) && !isWindowsOnly(path),
  );
  // Shared Rust and packaging inputs affect both native builds. Shared
  // frontend behavior affects both installations without forcing Cargo.
  const windowsNative =
    producer ||
    implementationPaths.some((path) => nativeInput(path) && !isMacOnly(path));
  const isTest = (path) =>
    windowsPlatformTests.has(path) ||
    windowsWorktreeTests.has(path) ||
    sharedFileAccessTests.has(path) ||
    nativeTests.test(path) ||
    path === macInitializeProbe ||
    acpTestPeers.has(path) ||
    path.startsWith("src/runtime/fixtures/") ||
    path ===
      "src-tauri/src/browser_workspace/fixtures/native-directory-observation.json" ||
    path === worktrees + "git_content_stream.rs" ||
    (path !== windowsDirectoryBudget &&
      (path.startsWith("src/") || path.startsWith("src-tauri/")) &&
      testOnly.test(path));
  const productPaths = implementationPaths.filter(
    (path) =>
      (frontendInput.test(path) || nativeInput(path)) &&
      !isTest(path) &&
      !path.startsWith("vitest."),
  );
  const macProduct = productPaths.some(
    (path) =>
      !isWindowsOnly(path) && !windowsProductionWithSharedTests.has(path),
  );
  // Keep the existing Mac check for standalone artwork. Reviewers can add
  // Windows installation cases without excluding other paths in a mixed diff.
  const artwork =
    /^(?:public|assets)\/.+\.(?:svg|png|jpe?g|webp|gif|avif|ico)$/i;
  const windowsProduct = productPaths.some(
    (path) => !isMacOnly(path) && !artwork.test(path),
  );
  const product = macProduct || windowsProduct;
  const governance = paths.some(
    (path) =>
      checkPolicy.test(path) || agentInstructions.test(path) || isTest(path),
  );
  return {
    frontend,
    native,
    product,
    governance,
    macNative,
    windowsNative,
    macProduct,
    windowsProduct,
  };
}

const appPlatforms = ["macos-arm64", "windows-x64", "windows-arm64"];

export function isEvidencePlatform(platform) {
  return appPlatforms.includes(platform);
}

export function assertEvidenceScope(scope) {
  assert.ok(
    typeof scope?.macProduct === "boolean" &&
      typeof scope.windowsProduct === "boolean" &&
      scope.product === (scope.macProduct || scope.windowsProduct),
    "Platform-specific product scope is unavailable or inconsistent.",
  );
}

export class ReviewScopeRequired extends Error {}

// A reviewed exception can require more installed scenarios. It never
// changes the CI job selection, which is computed from the committed paths.
export function supplementInstalledScope(scope, additional = []) {
  assertEvidenceScope(scope);
  assert.ok(Array.isArray(additional), "Expected additional installed cases.");
  const expanded = { ...scope };
  const unclear = [];
  for (const [index, item] of additional.entries()) {
    const ids = item?.observationIds;
    const hasIds = item != null && Object.hasOwn(item, "observationIds");
    const whole = item != null && Object.hasOwn(item, "wholeCase");
    assert.ok(
      isEvidencePlatform(item?.platform) &&
        typeof item.caseId === "string" &&
        item.caseId.trim() &&
        typeof item.reason === "string" &&
        item.reason.trim() &&
        (!whole || (item.wholeCase === true && !hasIds)) &&
        (!hasIds ||
          (Array.isArray(ids) &&
            ids.length > 0 &&
            new Set(ids).size === ids.length &&
            Array.from(ids).every(
              (id) => typeof id === "string" && id.trim(),
            ))) &&
        Object.keys(item).every((key) =>
          [
            "platform",
            "caseId",
            "reason",
            "wholeCase",
            "observationIds",
          ].includes(key),
        ),
      "Supplemental verification requires a platform, case and reason plus either wholeCase: true or observationIds.",
    );
    // A legacy reason states the risk, never the observations that prove it.
    if (!whole && !hasIds)
      unclear.push(String(index + 1) + "@" + item.platform);
    expanded.product = true;
    if (item.platform === "macos-arm64") expanded.macProduct = true;
    else expanded.windowsProduct = true;
  }
  if (unclear.length)
    throw new ReviewScopeRequired(
      "Supplemental verification pending review. Please clarify wholeCase or observationIds for " +
        unclear.join(", "),
    );
  return expanded;
}

export function assertInstalledEvidencePlatforms(scope, receipts) {
  assertEvidenceScope(scope);
  if (scope.macProduct) {
    assert.ok(
      receipts.some(({ platform }) => platform === "macos-arm64"),
      "Applicable product changes require macOS arm64 installed evidence.",
    );
  }
  if (scope.windowsProduct) {
    assert.ok(
      receipts.some(
        ({ platform }) =>
          platform === "windows-x64" || platform === "windows-arm64",
      ),
      "Applicable product changes require native Windows installed evidence.",
    );
  }
}

// Shared by pre-sync coordination and the post-merge pre-push report. Paths
// describe review risk only. They never change the actual delivery scope.
export function syncCategory(paths, increment = classifyDeliveryPaths(paths)) {
  // The Windows runner also requests native CI. On its own it may
  // change the delivery protocol, so keep the reader compatibility reminder.
  if (
    increment.frontend ||
    (increment.native &&
      paths.some((path) => !agentInstructions.test(path) && nativeInput(path)))
  )
    return "review-upstream";
  if (
    paths.some((path) =>
      /^(?:\.github\/(?:workflows|actions)\/|scripts\/(?:delivery-|check-project-docs\.|public-)|docs\/development-delivery\.md$)/.test(
        path,
      ),
    )
  )
    return "review-checks";
  if (
    paths.length &&
    paths.every((path) =>
      /^(?:AGENTS|README|PRODUCT|INTERNAL-USE|(?:docs|plans)\/.+)\.md$/.test(
        path,
      ),
    )
  )
    return "check-need";
  return "coordinate";
}
