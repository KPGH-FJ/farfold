// Synthetic packages, no installed program or provider is accessed.
use super::*;
use crate::installations::Installation;

fn fixture(
    package: Package,
    version: &str,
) -> (tempfile::TempDir, MetaStore, AgentRow, Installation) {
    let data = tempfile::tempdir().unwrap();
    let store = MetaStore::open(&data.path().join("meta.db")).unwrap();
    let parent = crate::managed_paths::prepare_agent_parent(data.path(), AGENT_ID).unwrap();
    let root = parent.join("install-example");
    let binary = root.join(match package {
        Package::MacArm => std::path::PathBuf::from("goose"),
        Package::WindowsX64 => Path::new("goose-package").join("goose.exe"),
    });
    std::fs::create_dir_all(binary.parent().unwrap()).unwrap();
    std::fs::write(&binary, "fixture").unwrap();
    let (row, receipt) = record(&store, &root, &binary, version);
    (data, store, row, receipt)
}

fn record(
    store: &MetaStore,
    root: &Path,
    binary: &Path,
    version: &str,
) -> (AgentRow, Installation) {
    let row = AgentRow {
        id: AGENT_ID.into(),
        name: "Goose".into(),
        source: "registry".into(),
        command: binary.canonicalize().unwrap().to_string_lossy().into(),
        args: vec!["acp".into()],
        env: vec![],
        version: Some(version.into()),
        handshake: Some(json!({"agentInfo":{"name":"goose","version":version}})),
        created_at: 1,
        updated_at: 1,
    };
    let root = root.to_string_lossy().into_owned();
    let receipt = Installation {
        id: "example".into(),
        agent_id: row.id.clone(),
        path: root.clone(),
        command: row.command.clone(),
        args: row.args.clone(),
        version: row.version.clone(),
        source: "managed".into(),
        managed_root: Some(root),
        program_only: false,
        node_launch: None,
        release: None,
    };
    store
        .set_setting("installations.v1", &json!([receipt]))
        .unwrap();
    (row, receipt)
}

impl crate::compute::resources::tests::Fixture {
    pub(crate) fn add_goose(&self, code: Option<&str>) {
        let parent = crate::managed_paths::prepare_agent_parent(&self.cwd, AGENT_ID).unwrap();
        let root = parent.join("install-example");
        let binary = root.join(Package::current().unwrap().binary());
        let directory = binary.parent().unwrap();
        std::fs::create_dir_all(directory).unwrap();
        if let Some(code) = code {
            assert_eq!(
                crate::platform_tests::python_peer(directory, "goose", code),
                binary
            );
        } else {
            std::fs::write(&binary, "fixture").unwrap();
        }
        let (row, _) = record(&self.store, &root, &binary, "1.64.0");
        self.store.insert_agent(&row).unwrap();
        assert!(verified(&row, &self.store, &self.cwd));
    }
}

#[test]
fn exact_official_layout_and_unique_owned_installation_are_required() {
    for (package, version) in [
        (Package::MacArm, "1.59.1"),
        (Package::MacArm, "1.64.0"),
        (Package::WindowsX64, "1.64.0"),
    ] {
        let (data, store, mut row, receipt) = fixture(package, version);
        assert!(package.eligible(&row));
        let valid = || package.installation(&row, &store, data.path()).is_some();
        assert!(valid());
        store
            .set_setting("installations.v1", &json!([receipt, receipt]))
            .unwrap();
        assert!(!valid());
        for (field, invalid) in [
            ("source", json!("external")),
            ("programOnly", json!(true)),
            ("version", json!("1.0")),
            ("args", json!(["run"])),
            ("managedRoot", json!(data.path())),
        ] {
            let mut altered = json!(receipt);
            altered[field] = invalid;
            store
                .set_setting("installations.v1", &json!([altered]))
                .unwrap();
            assert!(!valid(), "{field}");
        }
        store
            .set_setting("installations.v1", &json!([receipt]))
            .unwrap();
        std::fs::hard_link(&row.command, data.path().join("linked")).unwrap();
        assert!(!valid());
        row.handshake.as_mut().unwrap()["agentInfo"]["version"] = json!("other");
        assert!(!package.eligible(&row));
        row.handshake.as_mut().unwrap()["agentInfo"]["version"] = json!(version);
        row.args.push("extra".into());
        assert!(!package.eligible(&row));
        row.args.pop();
        row.source = "custom".into();
        assert!(!package.eligible(&row));
    }
    let (data, store, row, _) = fixture(Package::MacArm, "1.59.1");
    assert!(!Package::WindowsX64.eligible(&row));
    assert!(
        Package::WindowsX64
            .installation(&row, &store, data.path())
            .is_none()
    );
}

#[test]
fn exact_single_builtin_entry_and_wire_types_are_required() {
    for (package, version, expected) in [
        (Package::MacArm, "1.59.1", "Preferred"),
        (Package::WindowsX64, "1.64.0", "Builtin"),
    ] {
        assert_eq!(package.provider_type(version), Some(expected));
        let entry = json!({"providerId":"openai","providerType":expected,"acp":false});
        assert!(builtin(&json!({"entries":[entry]}), expected));
        assert!(!builtin(&json!({"entries":[entry,entry]}), expected));
        for (field, bad) in [
            ("providerId", json!("OpenAI")),
            ("providerType", json!("Custom")),
            ("acp", json!(true)),
            ("acp", json!("false")),
            ("acp", Value::Null),
        ] {
            let mut changed = entry.clone();
            changed[field] = bad;
            assert!(!builtin(&json!({"entries":[changed]}), expected));
        }
    }
    assert_eq!(Package::WindowsX64.provider_type("unverified"), None);
}

#[test]
fn current_route_replaces_every_windows_spelling_without_erasing_unrelated_variables() {
    let mut env = HashMap::from([
        ("OpenAI_Host".into(), "previous".into()),
        ("openai_BASE_url".into(), "previous".into()),
        ("OPENAI_api_key".into(), "previous".into()),
        ("OpenAi_API_KEY".into(), "other".into()),
        ("OpenAi_Custom_Headers".into(), "previous".into()),
        ("openai_project".into(), "previous".into()),
        ("Goose_provider".into(), "old".into()),
        ("goose_model".into(), "old".into()),
        ("no_Proxy".into(), "example.test".into()),
        ("OTHER".into(), "keep".into()),
    ]);
    let names = EnvNames::Windows;
    prepare(&mut env, names, "local", "ephemeral", "chosen").unwrap();
    for (key, expected) in [
        ("openai_host", "local"),
        ("openai_base_url", "local"),
        ("OPENAI_API_KEY", "ephemeral"),
        ("OPENAI_PROJECT", ""),
        ("OPENAI_CUSTOM_HEADERS", ""),
        ("GOOSE_PROVIDER", "openai"),
        ("GOOSE_MODEL", "chosen"),
        ("NO_PROXY", "example.test,127.0.0.1"),
        ("OTHER", "keep"),
    ] {
        assert_eq!(env.keys().filter(|k| names.matches(k, key)).count(), 1);
        assert_eq!(names.get(&env, key).unwrap().unwrap(), expected);
    }
    env.insert("No_Proxy".into(), "conflict".into());
    let saved = env.clone();
    assert!(prepare(&mut env, names, "unused", "unused", "unused").is_err());
    assert_eq!(saved, env);
}

#[test]
fn unix_preserves_both_proxy_exclusions() {
    let mut env = HashMap::from([
        ("NO_PROXY".into(), "one".into()),
        ("no_proxy".into(), "two".into()),
    ]);
    prepare(
        &mut env,
        EnvNames::CaseSensitive,
        "local",
        "ephemeral",
        "chosen",
    )
    .unwrap();
    assert_eq!(env["NO_PROXY"], "one,127.0.0.1");
    assert_eq!(env["no_proxy"], "two,127.0.0.1");
}

#[test]
fn a_matching_model_does_not_substitute_for_the_exact_provider() {
    for actual in [
        Value::Null,
        json!([]),
        json!([
            {"id":"model", "category":"model", "currentValue":"fixture"},
            {"id":"provider", "type":"select", "currentValue":"openrouter"}
        ]),
        json!([
            {"id":"provider", "type":"select", "currentValue":"openai"},
            {"id":"provider", "type":"select", "currentValue":"openai"}
        ]),
    ] {
        assert!(validate_provider(Some(&actual)).is_err());
    }
    assert!(
        validate_provider(Some(&json!([
            {"id":"provider", "type":"select", "currentValue":"openai"}
        ])))
        .is_ok()
    );
}
