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

#[test]
fn a_new_usage_reading_cannot_supply_a_missing_payer_to_a_conversation() {
    let f = resources::tests::Fixture::new();
    let a = "opencode";
    let row = f.row(a);
    let selected = f.selection(a, "X");
    let old = before_launch(&f.store, &row, &f.cwd, &mut Some(selected.clone()), None)
        .unwrap()
        .unwrap();
    let (identity, _) = f.launch("X");
    let restore_with = |binding| {
        let record = ServiceRecord::Configured {
            identity: identity.clone(),
            binding,
            copilot_sdk: None,
        };
        restore(
            &f.store,
            &row,
            &f.cwd,
            Some(&record),
            &mut Some(selected.clone()),
        )
        .is_ok()
    };
    assert!(restore_with(Some(old.binding.clone())));
    resources::observe(&f.store, f.fact(a, "X")).unwrap();
    let new_permit = f.permit(a, "X", false, "next").unwrap();
    assert!(old.check(&new_permit).is_err());
    assert!(!restore_with(Some(old.binding)));
    assert!(!restore_with(None));
    let fresh = before_launch(&f.store, &row, &f.cwd, &mut Some(selected.clone()), None)
        .unwrap()
        .unwrap();
    assert!(fresh.check(&new_permit).is_ok());
    assert!(restore_with(Some(fresh.binding.clone())));
    resources::invalidate(&f.store, "X", selected.revision.as_deref().unwrap()).unwrap();
    assert!(!restore_with(Some(fresh.binding)));
}

#[test]
fn bare_model_is_not_a_provider_receipt_for_responses_or_cli() {
    use crate::acp_client::service_config::{copilot, goose, provider_id};
    let mut service = ServiceContext {
        identity: ServiceIdentity {
            id: "synthetic".into(),
            model: "same".into(),
            fingerprint: "source".into(),
        },
        revision: "current".into(),
        model_id: "same".into(),
    };
    for agent in ["codex", "opencode", copilot::AGENT_ID] {
        assert!(!proves_provider(agent, &service, false));
    }
    assert!(proves_provider(goose::AGENT_ID, &service, false));
    assert!(proves_provider(copilot::AGENT_ID, &service, true));
    service.model_id = format!("{}/same", provider_id(&service.identity));
    assert!(proves_provider("opencode", &service, false));
    service.identity.fingerprint = "other".into();
    assert!(!proves_provider("opencode", &service, false));
}

#[test]
fn a_short_text_permit_does_not_override_explicit_cost_or_external_limits() {
    let f = crate::compute::resources::tests::Fixture::new();
    let check = |text| check_first_text(&f.store, "codex", &f.cwd, "selected", text, "synthetic");
    for text in [
        "写一封邮件，不要发到外部",
        "不要扣费，请给一句问候",
        "只使用本地，不要把内容发给第三方",
    ] {
        assert!(check(text).is_err(), "{text}");
    }
    assert!(check("用 JSON 返回结果").is_ok());
}
