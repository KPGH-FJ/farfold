use super::*;

fn model_test(f: &Fixture, model: &str) -> bool {
    let entry =
        credentials::resource::selected(f.store.get_setting(SETTING).unwrap(), "one", model)
            .unwrap();
    crate::compute::policy::model_test_revision(
        f.store.get_setting(MetaStore::RESOURCE_POLICY).unwrap(),
        Some("one"),
        Some((&entry, model)),
    )
    .is_ok()
}

fn edit(f: &Fixture, models: &[&str], replace: bool) {
    if replace {
        let mut pool = f.store.get_setting(SETTING).unwrap().unwrap();
        pool[0]["models"] = json!(models);
        pool[0]["secretRef"] = json!("different-reference");
        f.store.set_setting(SETTING, &pool).unwrap();
        return;
    }
    let vault = credentials::resource::test_vault::TestVault::default();
    vault.edit(
        &f.store,
        credentials::SaveInput {
            id: Some("one".into()),
            expected_service: None,
            provider: "synthetic".into(),
            label: "test".into(),
            endpoint: "https://openrouter.ai/api/v1".into(),
            api_type: "chat-completions".into(),
            models: models.iter().map(|s| s.to_string()).collect(),
            key: String::new(),
        },
    );
    assert!(vault.reads.borrow().is_empty());
}

#[test]
fn same_saved_key_remains_limited_after_adding_and_replacing_models() {
    let mut f = Fixture::new();
    f.publish(&capped());
    for models in [&["extra", "model"][..], &["extra"][..], &["model"][..]] {
        edit(&f, models, false);
        f.pause(true);
        f.pause(false);
        f.reopen();
        for path in f.all().paths.iter().filter(|path| path.service_id == "one") {
            assert!(!model_test(&f, &path.model), "diagnostic {}", path.model);
            assert!(!f.manual(path), "manual {}", path.model);
        }
    }
    // A complete newer reading of the same payer can remove this limit.
    assert!(f.manual(selected(&f.publish(&body()))));
    assert!(model_test(&f, "model"));
    f.publish(&capped());
    edit(&f, &["model"], true);
    assert!(f.manual(selected(&f.all())));
    assert!(model_test(&f, "model"));
}

#[test]
fn in_flight_budget_tightens_the_same_key_but_cannot_publish_to_an_edited_path() {
    for rotate in [false, true] {
        let mut f = Fixture::new();
        let target = f.target();
        edit(&f, &["other"], rotate);
        assert!(
            f.finish(
                &target,
                Ok(openrouter::report(&capped(), resources::now().unwrap()).unwrap())
            )
            .is_err()
        );
        assert!(f.all().paths.iter().all(unverified));
        f.reopen();
        assert_eq!(model_test(&f, "other"), rotate);
    }
}

fn later_scope(scope: &str, workspace: &str, member: &str) -> Value {
    let mut value = capped();
    let v = &mut value["data"];
    v["organization_id"] = json!("group");
    v["creator_user_id"] = json!(member);
    v["workspace_id"] = json!(workspace);
    let mut layer = v["budgets"][0].clone();
    layer["scope"] = json!(scope);
    if scope == "workspace" {
        layer["budget_id"] = json!("whole-space");
    } else if scope != "key_limit" {
        layer["guardrail_id"] = json!("rule");
    }
    if scope != "key_limit" {
        v["limit"] = Value::Null;
        v["limit_remaining"] = Value::Null;
    }
    v["budgets"] = json!([layer]);
    v["effective_budget"] = layer;
    value
}

#[test]
fn a_later_budget_tightens_only_proven_peers_in_its_scope_even_after_reopen() {
    for (scope, workspace, member, blocked) in [
        ("workspace", "space", "another", true),
        ("workspace", "different", "one", false),
        ("member", "space", "one", true),
        ("member", "space", "another", false),
        ("workspace_default_member", "space", "one", true),
        ("workspace_default_key", "space", "one", false),
        ("key_limit", "space", "one", false),
        ("api_key", "space", "one", false),
    ] {
        for reopen in [false, true] {
            let mut f = Fixture::new();
            let mut a = body();
            a["data"]["organization_id"] = json!("group");
            a["data"]["workspace_id"] = json!("space");
            a["data"]["creator_user_id"] = json!("one");
            assert!(f.manual(selected(&f.publish(&a))));
            if reopen {
                f.reopen();
            }
            let before = f.all();
            let pending = f.permit(selected(&before)).unwrap();
            let b = Target::select(
                VerifyInput {
                    revision: before.revision.clone(),
                    service_id: "two".into(),
                },
                before,
            )
            .unwrap();
            let report = openrouter::report(
                &later_scope(scope, workspace, member),
                resources::now().unwrap(),
            )
            .unwrap();
            let after = f.finish(&b, Ok(report)).unwrap();
            assert_eq!(
                !f.manual(selected(&after)),
                blocked,
                "{scope}, {workspace}, {member}, {reopen}"
            );
            assert_eq!(!model_test(&f, "model"), blocked);
            if blocked {
                let service = credentials::resource::selected(
                    f.store.get_setting(SETTING).unwrap(),
                    "one",
                    "model",
                )
                .unwrap();
                let identity = service.identity("model");
                let launch = credentials::selected_service_revision(&identity, &service.revision);
                assert!(
                    resources::with_permit(
                        &f.store,
                        &pending,
                        &identity,
                        &launch,
                        || -> Result<(), ()> { panic!("admitted older unbounded task") }
                    )
                    .is_err()
                );
            }
            f.reopen();
            assert_eq!(!f.manual(selected(&f.all())), blocked);
            assert!(f.manual(selected(&f.publish(&a))));
        }
    }
}

pub(crate) fn check_added_model(check: impl FnOnce(&MetaStore, &ResourcePath)) {
    let f = Fixture::new();
    f.publish(&capped());
    edit(&f, &["model", "extra"], false);
    let snapshot = f.all();
    let path = snapshot
        .paths
        .iter()
        .find(|p| p.service_id == "one" && p.model == "extra")
        .unwrap();
    check(&f.store, path);
}

#[test]
fn a_saved_service_keeps_its_known_daily_counter_on_new_free_models_only() {
    let mut f = Fixture::new();
    edit(&f, &["model"], false);
    f.publish(&body());
    edit(&f, &["model", "second:free"], false);
    f.reopen();
    assert!(model_test(&f, "model"));
    assert!(!model_test(&f, "second:free"));
    let snapshot = f.all();
    assert!(f.manual(selected(&snapshot)));
    assert!(
        !f.manual(
            snapshot
                .paths
                .iter()
                .find(|p| p.model == "second:free")
                .unwrap()
        )
    );
}
