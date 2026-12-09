use super::*;
use crate::{acp_client::recipes, npm_release::ProgramRelease};
use serde_json::{Value, json};

const PI: &str = "registry:pi-acp";
const PACKAGE: &str = "@earendil-works/pi-coding-agent";
const IMPORT: &str = "./dist/index.js";
// The managed SDK import diagnostic is currently offered only on macOS.
const OFFERED_IMPORT: Option<&str> = if cfg!(target_os = "macos") {
    Some(IMPORT)
} else {
    None
};

struct Fixture {
    data: tempfile::TempDir,
    store: MetaStore,
    row: AgentRow,
    item: Installation,
    package: PathBuf,
    manifest: Value,
}

impl Fixture {
    fn new() -> Self {
        let data = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&data.path().join("meta.db")).unwrap();
        let row = recipes::tests::official_row(data.path(), PI, "pi-acp", "0.0.34");
        store.insert_agent(&row).unwrap();
        let root = crate::managed_programs::parent(data.path(), PI).join("dependency-test");
        let package = root.join("node_modules").join(PACKAGE);
        let cli = package.join("dist/cli.js");
        std::fs::create_dir_all(cli.parent().unwrap()).unwrap();
        std::fs::write(
            &cli,
            "throw Error('must not load CLI as part of the diagnostic')",
        )
        .unwrap();
        std::fs::write(
            package.join("dist/index.js"),
            "throw Error('must not load SDK as part of the diagnostic')",
        )
        .unwrap();
        let release = ProgramRelease {
            package: PACKAGE.into(),
            version: "22.7.0".into(),
            published_at: "2026-01-01T00:00:00Z".into(),
            source_url: "https://registry.npmjs.org/@earendil-works%2fpi-coding-agent".into(),
            node_engine: ">=22.19.0".into(),
            bin: "pi".into(),
        };
        let manifest = json!({
            "name": PACKAGE,
            "version": release.version,
            "type": "module",
            "engines": {"node": release.node_engine},
            "bin": {"pi": "dist/cli.js"},
            "exports": {
                ".": {"types": "./dist/index.d.ts", "import": IMPORT},
                "./other": "./dist/other.js"
            }
        });
        let node = std::env::current_exe().unwrap();
        let (path, launch) = crate::program_launch::create(&root, &node, &cli, "22.22.3").unwrap();
        let receipt = ProgramReceipt {
            path,
            version: Some(release.version.clone()),
            node_launch: Some(launch),
            release: Some(release),
        };
        record_unselected_program(&store, &row, &root, &receipt).unwrap();
        let item = read(&store).unwrap().pop().unwrap();
        let fixture = Self {
            data,
            store,
            row,
            item,
            package,
            manifest,
        };
        fixture.write_manifest(&fixture.manifest);
        fixture
    }

    fn write_manifest(&self, manifest: &Value) {
        std::fs::write(
            self.package.join("package.json"),
            serde_json::to_vec(manifest).unwrap(),
        )
        .unwrap();
    }

    fn import(&self, item: &Installation) -> Option<String> {
        let declared_package = recipes::public_sdk_package(&self.row).unwrap();
        sdk_public_import(item, PI, declared_package, self.data.path())
    }
}

#[test]
fn reports_public_import_for_the_exact_official_candidate_with_selection_unchanged() {
    let fixture = Fixture::new();
    let before = fixture.store.get_setting(KEY).unwrap();
    assert!(!selected(&fixture.item, Some(&fixture.row)));
    assert_eq!(fixture.import(&fixture.item).as_deref(), OFFERED_IMPORT);
    assert_eq!(fixture.store.get_setting(KEY).unwrap(), before);
    assert_eq!(
        fixture.store.get_agent(PI).unwrap(),
        Some(fixture.row.clone())
    );

    let mut other_row = fixture.row.clone();
    other_row.source = "custom".into();
    assert_eq!(recipes::public_sdk_package(&other_row), None);
    let mut other = fixture.item.clone();
    other.agent_id = "pi".into();
    assert_eq!(fixture.import(&other), None);
    other = fixture.item.clone();
    other.id = "wrong-receipt".into();
    assert_eq!(fixture.import(&other), None);
    other = fixture.item.clone();
    other.release.as_mut().unwrap().bin = "a-different-bin".into();
    assert_eq!(fixture.import(&other), None);
}

#[test]
fn refresh_withholds_changed_or_unowned_exports_and_does_not_fall_back_to_main() {
    let fixture = Fixture::new();
    let mut manifest = fixture.manifest.clone();
    manifest["main"] = json!(IMPORT);
    for entry in [
        json!(null),
        json!({"import":"./../outside.js"}),
        json!({"import":"./dist/cli.js"}),
        json!({"import":"./dist/missing.js"}),
        json!({"default":IMPORT,"import":IMPORT}),
        json!({"import":"./dist/%2e%2e/index.js"}),
        json!({"import":"file:///unowned/index.mjs"}),
    ] {
        manifest["exports"]["."] = entry;
        fixture.write_manifest(&manifest);
        assert_eq!(fixture.import(&fixture.item), None);
    }
    manifest = fixture.manifest.clone();
    manifest["exports"]["import"] = json!(IMPORT);
    fixture.write_manifest(&manifest);
    assert_eq!(fixture.import(&fixture.item), None);
    manifest = fixture.manifest.clone();
    manifest["version"] = json!("22.7.1");
    fixture.write_manifest(&manifest);
    assert_eq!(fixture.import(&fixture.item), None);
    fixture.write_manifest(&fixture.manifest);
    assert_eq!(fixture.import(&fixture.item).as_deref(), OFFERED_IMPORT);
    std::fs::write(&fixture.item.path, "modified launcher").unwrap();
    assert_eq!(fixture.import(&fixture.item), None);
}

#[cfg(unix)]
#[test]
fn withholds_symlink_export_even_if_the_target_is_inside_the_package() {
    let fixture = Fixture::new();
    let entry = fixture.package.join("dist/index.js");
    std::fs::remove_file(&entry).unwrap();
    std::os::unix::fs::symlink("cli.js", entry).unwrap();
    assert_eq!(fixture.import(&fixture.item), None);
}
