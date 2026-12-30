use super::*;
use crate::credentials::ServiceIdentity;
use serde_json::json;
#[test]
fn model_scope_comes_from_one_recognized_applied_choice() {
    let launch = ServiceContext {
        identity: ServiceIdentity {
            id: "source".into(),
            model: "one".into(),
            fingerprint: "wire".into(),
        },
        revision: "first".into(),
        model_id: "provider/one".into(),
    };
    let choice =
        |value: &str| json!({"id":"model","category":"model","type":"select","value":value});
    let get = |choices: Value| {
        selection(&launch, "current".into(), &json!({"choices":choices})).map(|s| s.model)
    };
    assert_eq!(get(json!([choice("provider/two")])).unwrap(), "two");
    assert!(get(json!([])).is_err());
    assert!(get(json!([choice("other/two")])).is_err());
    assert!(get(json!([choice("provider/one"), choice("provider/two")])).is_err());
}

fn agent() -> AgentRow {
    AgentRow {
        id: "opencode".into(),
        name: "Synthetic".into(),
        source: "registry".into(),
        command: std::env::current_exe()
            .unwrap()
            .to_string_lossy()
            .into_owned(),
        args: vec![],
        env: vec![],
        version: Some("1.0.0".into()),
        handshake: None,
        created_at: 1,
        updated_at: 1,
    }
}

#[test]
fn same_endpoint_and_model_cannot_substitute_a_payer_during_a_reconnect() {
    let root = tempfile::tempdir().unwrap();
    let store = MetaStore::open(&root.path().join("index.db")).unwrap();
    let cwd = root.path().canonicalize().unwrap();
    let agent = agent();
    store.insert_agent(&agent).unwrap();
    let set = |reference: &str, retired: Value| {
        store.set_setting(credentials::SETTING,&json!([{
        "id":"X","label":"selected","provider":"fixture","endpoint":"https://service.test/v1",
        "apiType":"responses","models":["one"],"secretRef":reference,"retired":retired,
        "grants":[],"deleting":false
    }])).unwrap()
    };
    set("first", json!([]));
    let current = || {
        resource::selected(store.get_setting(credentials::SETTING).unwrap(), "X", "one").unwrap()
    };
    let original = current();
    let record = |binding| ServiceRecord::Configured {
        identity: original.identity("one"),
        binding,
        copilot_sdk: None,
    };
    let recover = |binding| {
        let mut target = Some(ServiceSelection {
            id: "X".into(),
            model: "one".into(),
            revision: Some(current().revision),
        });
        restore(&store, &agent, &cwd, Some(&record(binding)), &mut target)?;
        Ok::<_, String>(target.unwrap().revision)
    };
    let bound = Some(Binding {
        revision: original.revision.clone(),
        payer: None,
    });
    assert_eq!(recover(None).unwrap(), Some(original.revision.clone()));
    assert_eq!(
        recover(bound.clone()).unwrap(),
        Some(original.revision.clone())
    );
    set("next", json!(["first"]));
    assert_eq!(original.fingerprint, current().fingerprint);
    assert!(recover(None).is_err());
    assert!(recover(bound).is_err());
    assert!(
        recover(Some(Binding {
            revision: current().revision,
            payer: Some("different".into())
        }))
        .is_err()
    );
}
