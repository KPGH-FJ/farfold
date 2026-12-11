import assert from "node:assert/strict";

const frontendInput =
  /^(?:src\/|public\/|assets\/|(?:package\.json|pnpm-lock\.yaml|index\.html)$|(?:tsconfig|vite|vitest)\.)/;
const nativeInput = /^(?:src-tauri\/|rust-toolchain(?:\.toml)?$)/;
const agentInstructions = /(?:^|\/)AGENTS(?:\.override)?\.md$/;
const checkPolicy =
  /^(?:\.github\/|\.agents\/skills\/|scripts\/|plans\/|PRODUCT\.md$|docs\/(?:specs\/|(?:development-delivery|agent-access-requirements)\.md$)|\.(?:gitattributes|gitignore|prettierignore|npmrc)$|(?:package\.json|pnpm-lock\.yaml)$|(?:tsconfig|vite|vitest)\.)/;
const testOnly =
  /(?:\.(?:test|spec)(?:[.-]|$)|(?:^|\/)(?:tests|__tests__)\/|_tests\.rs$)/;
const fileAccess = "src-tauri/src/file_access/";

// Windows-only module declarations and their children in dedicated directories.
const windowsPlatformModules = new Set([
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
  "src-tauri/src/file_access/windows/",
  "src-tauri/src/windows_process/",
];
// Some test-only modules have no test suffix or sit outside those directories.
const windowsPlatformTests = new Set([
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
// Shared parents of Windows modules and shared test entry points.
const sharedWindowsWorktreePaths = new Set(
  [
    "checkout.rs",
    "create.rs",
    "git.rs",
    "git_content_stream.rs",
    "git_content_stream_tests.rs",
    "manager.rs",
    "material_links_tests.rs",
    "material_owner.rs",
    "material_scan.rs",
    "mod.rs",
    "preparation_manager.rs",
    "recovery_artifact.rs",
    "recovery_pack.rs",
    "recycle.rs",
    "removal.rs",
    "tests.rs",
  ].map((file) => worktrees + file),
);
const sharedWorktreeTestModules = new Set(
  ["git_content_stream.rs", "tests.rs"].map((file) => worktrees + file),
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
  const frontend = implementationPaths.some((path) => frontendInput.test(path));
  const native = implementationPaths.some((path) => nativeInput.test(path));
  const macNative = implementationPaths.some(
    (path) => nativeInput.test(path) && !isWindowsOnly(path),
  );
  const windowsNative = paths.some(
    (path) =>
      isWindowsOnly(path) ||
      windowsProductionWithSharedTests.has(path) ||
      sharedFileAccessTests.has(path) ||
      sharedWindowsWorktreePaths.has(path),
  );
  const isTest = (path) =>
    windowsPlatformTests.has(path) ||
    windowsWorktreeTests.has(path) ||
    sharedFileAccessTests.has(path) ||
    sharedWorktreeTestModules.has(path) ||
    (path !== windowsDirectoryBudget &&
      (path.startsWith("src/") || path.startsWith("src-tauri/")) &&
      testOnly.test(path));
  const macProduct = implementationPaths.some(
    (path) =>
      (frontendInput.test(path) || nativeInput.test(path)) &&
      !isWindowsOnly(path) &&
      !windowsProductionWithSharedTests.has(path) &&
      !isTest(path) &&
      !path.startsWith("vitest."),
  );
  const windowsProduct = paths.some(
    (path) =>
      (isWindowsOnly(path) && !isTest(path)) ||
      windowsProductionWithSharedTests.has(path),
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
