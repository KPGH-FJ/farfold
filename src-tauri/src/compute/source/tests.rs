//! No network or system vault. Synthetic receipt data and isolated metadata.
use super::*;
use crate::{
    compute::{
        commands::{Change, update},
        policy::{Access, AccessInput, PauseInput, Rule},
    },
    credentials::{SETTING, ServiceSelection},
    meta_store::AgentRow,
};
use serde_json::{Value, json};

fn body() -> Value {
    json!({"data":{
        "allowed_data_regions":["global"],
        "workspace_id":"fixture-workspace", "creator_user_id":"fixture-member",
        "organization_id":null, "label":"never-display", "expires_at":null,
        "is_management_key":false, "is_provisioning_key":false, "is_free_tier":true,
        "usage":0.29, "byok_usage":0, "include_byok_in_limit":false,
        "limit":null, "limit_remaining":null, "limit_reset":null,
        "budgets":[], "effective_budget":null,
        "free_model_daily_requests":{"limit":50,"used":4,"remaining":46}
    }})
}

fn scoped_body(region: &str) -> Value {
    let mut value = body();
    value["data"]["data_policy"] = json!({
        "free_model_training_disabled":true,
        "paid_model_training_disabled":true,
        "zdr_required":{"anthropic":true,"google":true,"openai":true,"other":true,"xai":true}
    });
    value["data"]["allowed_data_regions"] = if region == "global" {
        json!(["global"])
    } else {
        json!(["global", region])
    };
    value
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub(crate) fn text_fact(path: &ResourcePath, region: &str) -> resources::SourceFact {
    let mut value = scoped_body(region);
    value["data"]["workspace_id"] = json!(path.service_id);
    // This fixture independently supplies a payer guarantee, which the
    // issuer's current-key response alone cannot establish.
    let mut fact = openrouter::report(&value, resources::now().unwrap())
        .unwrap()
        .fact(path);
    fact.workspace_only = false;
    fact.issuer = "Synthetic".into();
    fact
}

#[test]
fn only_matching_data_controls_and_an_explicit_model_can_supply_delivery_evidence() {
    let f = Fixture::new();
    let mut path = selected(&f.all()).clone();
    let now = resources::now().unwrap();
    let policy = |key: &Value, path: &ResourcePath| {
        openrouter::report(key, now).and_then(|report| report.fact(path).delivery_policy)
    };
    let value = scoped_body("global");
    for name in [
        "same",
        "vendor/text",
        "openrouter/auto",
        "vendor/text-2026-03-12:free",
        "vendor/text-2026-02-29",
        "vendor/latest-2026-11-11",
        "vendor/auto-2026-10-12",
        "vendor/a/other-2026-10-12",
        "vendor/🙂-2026-10-12",
    ] {
        path.model = name.into();
        assert!(policy(&value, &path).is_none(), "{name}");
    }
    path.model = "vendor/text-2026-03-12".into();
    let proof = policy(&value, &path).unwrap();
    for mut missing in [body(), scoped_body("unknown"), scoped_body("us")] {
        missing["data"]["data_policy"]["zdr_required"]["anthropic"] = Value::Null;
        assert!(policy(&missing, &path).is_none());
    }
    assert!(policy(&body(), &path).is_none());
    assert!(policy(&scoped_body("unknown"), &path).is_none());
    assert_ne!(policy(&scoped_body("us"), &path).unwrap(), proof);
    for field in [
        "paid_model_training_disabled",
        "free_model_training_disabled",
    ] {
        let mut other = value.clone();
        other["data"]["data_policy"][field] = json!(false);
        assert_ne!(policy(&other, &path).unwrap(), proof);
    }
    let mut other = value;
    other["data"]["data_policy"]["zdr_required"]["openai"] = json!(false);
    assert_ne!(policy(&other, &path).unwrap(), proof);
}

fn capped() -> Value {
    let mut value = body();
    let key = &mut value["data"];
    let layer = json!({"scope":"key_limit", "budget_id":null, "guardrail_id":null,
        "reset_interval":null, "resets_at":null,
        "include_byok":false, "limit_usd":5, "spend_usd":0.29, "remaining_usd":4.71});
    key["limit"] = json!(5);
    key["limit_remaining"] = json!(4.71);
    key["budgets"] = json!([layer]);
    key["effective_budget"] = layer;
    value
}

struct Fixture {
    store: MetaStore,
    dir: tempfile::TempDir,
}

impl Fixture {
    fn reopen(&mut self) {
        self.store = MetaStore::open(&self.dir.path().join("metadata.db")).unwrap();
    }

    fn manual(&self, path: &ResourcePath) -> bool {
        self.permit(path).is_ok()
    }

    fn permit(&self, path: &ResourcePath) -> Result<resources::Permit, String> {
        resources::authorize(
            &self.store,
            &self.store.get_agent(&path.agent_id).unwrap().unwrap(),
            &ServiceSelection {
                id: path.service_id.clone(),
                revision: Some(path.service_revision.clone()),
                model: path.model.clone(),
            },
            &self.dir.path().canonicalize().unwrap(),
            false,
            "manual",
        )
    }

    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&dir.path().join("metadata.db")).unwrap();
        store
            .insert_agent(&AgentRow {
                id: "opencode".into(),
                name: "example".into(),
                source: "registry".into(),
                command: std::env::current_exe()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned(),
                args: vec![],
                env: vec![],
                version: Some("1.0.0".into()),
                handshake: None,
                created_at: 10,
                updated_at: 10,
            })
            .unwrap();
        let saved = |id: &str, endpoint: &str| {
            json!({
                "id":id,"label":"test","provider":"synthetic","endpoint":endpoint,
                "apiType":"chat-completions","models":["model","model:free"],
                "secretRef":format!("fixture-{id}"),"retired":[],"grants":[],"deleting":false
            })
        };
        store
            .set_setting(
                SETTING,
                &json!([
                    saved("one", "https://openrouter.ai/api/v1/"),
                    saved("two", "https://openrouter.ai/api/v1"),
                    saved("other", "https://openrouter.ai.fixture.test/api/v1")
                ]),
            )
            .unwrap();
        Self { store, dir }
    }

    fn all(&self) -> Snapshot {
        paths::snapshot(&self.store, self.dir.path()).unwrap()
    }

    fn target(&self) -> Target {
        let snapshot = self.all();
        let input = VerifyInput {
            revision: snapshot.revision.clone(),
            service_id: "one".into(),
        };
        Target::select(input, snapshot).unwrap()
    }

    fn finish(&self, target: &Target, read: Read) -> Result<Snapshot, String> {
        target.finish(&self.store, self.dir.path(), read, Ok(()))
    }

    fn publish(&self, value: &Value) -> Snapshot {
        self.finish(
            &self.target(),
            Ok(openrouter::report(value, resources::now().unwrap()).unwrap()),
        )
        .unwrap()
    }

    fn pause(&self, paused: bool) {
        update(
            &self.store,
            self.dir.path(),
            Change::Pause(PauseInput {
                revision: self.all().revision,
                service_id: "one".into(),
                paused,
            }),
        )
        .unwrap();
    }
}

fn selected(snapshot: &Snapshot) -> &ResourcePath {
    snapshot
        .paths
        .iter()
        .find(|p| p.service_id == "one" && p.model == "model")
        .unwrap()
}

#[test]
fn strict_input_single_request_and_allowlist_before_retrieval() {
    assert!(
        serde_json::from_value::<VerifyInput>(json!({
            "serviceId":"one","revision":"r","sourceVerified":true
        }))
        .is_err()
    );
    let f = Fixture::new();
    for (id, revision) in [
        ("one", String::new()),
        ("missing", f.all().revision),
        ("other", f.all().revision),
    ] {
        assert!(
            Target::select(
                VerifyInput {
                    service_id: id.into(),
                    revision
                },
                f.all()
            )
            .is_err()
        );
    }
    let slot = READING.try_acquire().unwrap();
    assert!(READING.try_acquire().is_err());
    drop(slot);
    assert!(READING.try_acquire().is_ok());
    f.pause(true);
    assert!(
        Target::select(
            VerifyInput {
                service_id: "one".into(),
                revision: f.all().revision
            },
            f.all()
        )
        .is_err()
    );
}

#[test]
fn one_configuration_no_other_service_no_implicit_grant_or_price() {
    let f = Fixture::new();
    let s = f.publish(&body());
    assert!(
        s.paths
            .iter()
            .all(|p| !p.source_verified && p.source.is_none())
    );
    assert_eq!(
        s.paths
            .iter()
            .filter(|p| p.billing_workspace.is_some())
            .count(),
        2
    );
    for path in &s.paths {
        assert_eq!(path.billing_workspace.is_some(), path.service_id == "one");
        assert!(path.settings.is_empty() && path.maximum.is_none() && !path.automatic_eligible);
        assert_eq!(path.access, Access::Unconfirmed);
    }
    let path = selected(&s);
    assert!(
        path.billing_workspace
            .as_ref()
            .unwrap()
            .starts_with("OpenRouter · ")
    );
    assert!(path.available);
    assert_eq!(path.usage.as_ref().unwrap().minor, 29);
    assert_eq!(path.usage.as_ref().unwrap().remaining_minor, None);
    assert!(
        s.paths
            .iter()
            .any(|p| p.billing_workspace.is_some() && p.model.ends_with(":free") && !p.available)
    );
    let serialized = serde_json::to_string(&s).unwrap();
    for private in [
        "fixture-workspace",
        "fixture-member",
        "never-display",
        "fixture-one",
    ] {
        assert!(!serialized.contains(private));
    }
    // Only model:free has a window. The stored recheck cannot grant the
    // service, identify an account, or stand in for a balance.
    let policy = f
        .store
        .get_setting(MetaStore::RESOURCE_POLICY)
        .unwrap()
        .unwrap();
    assert!(policy["grants"].as_object().unwrap().is_empty());
    assert_eq!(policy["automatic"]["enabled"], false);
    let marks = policy["rechecks"].as_object().unwrap();
    assert_eq!(marks.len(), 1);
    for (key, value) in marks {
        for reference in [key.as_str(), value.as_str().unwrap()] {
            assert_eq!(reference.len(), 64);
            assert!(reference.bytes().all(|b| b.is_ascii_hexdigit()));
        }
    }
    for private in [
        "fixture-",
        "never-display",
        "usage",
        "remaining",
        "model:free",
    ] {
        assert!(!policy.to_string().contains(private));
    }
}

#[test]
fn known_limits_survive_reopening_for_new_and_previously_manual_choices() {
    for manual in [false, true] {
        let mut f = Fixture::new();
        let snapshot = f.all();
        assert!(f.manual(selected(&snapshot)));
        if manual {
            update(
                &f.store,
                f.dir.path(),
                Change::Access(AccessInput {
                    revision: snapshot.revision.clone(),
                    path_id: selected(&snapshot).path_id.clone(),
                    access: Access::Manual,
                    paid: Rule::Allow,
                    external: Rule::Allow,
                    priority: None,
                    combination_priority: None,
                }),
            )
            .unwrap();
            let old_policy = f
                .store
                .get_setting(MetaStore::RESOURCE_POLICY)
                .unwrap()
                .unwrap();
            assert!(old_policy.get("rechecks").is_none());
        }
        f.publish(&capped());
        f.reopen();
        let reopened = f.all();
        assert!(!selected(&reopened).available);
        assert!(!f.manual(selected(&reopened)));
        assert!(
            f.manual(
                reopened
                    .paths
                    .iter()
                    .find(|p| p.service_id == "two" && p.model == "model")
                    .unwrap()
            )
        );
        assert!(
            f.finish(&f.target(), Err(ReadError::Unverified(UNVERIFIED.into())))
                .is_err()
        );
        f.reopen();
        assert!(!f.manual(selected(&f.all())));
        let mut other = body();
        other["data"]["workspace_id"] = json!("other-workspace");
        let changed = f.publish(&other);
        assert!(!f.manual(selected(&changed)));
        f.reopen();
        let cleared = f.publish(&body());
        assert_eq!(cleared.revision, f.all().revision);
        assert!(selected(&cleared).available);
        f.reopen();
        let restored = f.all();
        assert!(f.manual(selected(&restored)));
        assert!(
            !f.manual(
                restored
                    .paths
                    .iter()
                    .find(|p| p.service_id == "one" && p.model == "model:free")
                    .unwrap()
            )
        );
    }
}

#[test]
fn first_budget_blocks_other_models_before_any_path_is_published() {
    let mut f = Fixture::new();
    let before = f.all();
    let target = f.target();
    let first = selected(&before);
    let second = before
        .paths
        .iter()
        .find(|path| path.service_id == first.service_id && path.model != first.model)
        .unwrap();
    let pending = f.permit(second).unwrap();
    let service = credentials::resource::selected(
        f.store.get_setting(SETTING).unwrap(),
        &second.service_id,
        &second.model,
    )
    .unwrap();
    let identity = service.identity(&second.model);
    let launch = credentials::selected_service_revision(&identity, &service.revision);
    let report = openrouter::report(&capped(), resources::now().unwrap()).unwrap();
    target.restrict(&f.store, &report, first).unwrap();
    // Interleave a final send and a fresh manual choice ahead of the
    // per-path publications. Neither may consume the former permission.
    assert!(
        resources::with_permit(
            &f.store,
            &pending,
            &identity,
            &launch,
            || -> Result<(), ()> {
                panic!("committed while the other model was awaiting publication")
            }
        )
        .is_err()
    );
    assert!(!f.manual(first) && !f.manual(second));
    assert!(f.all().paths.iter().all(unverified));
    resources::observe(&f.store, report.fact(first)).unwrap();
    target.invalidate(&f.store).unwrap();
    f.reopen();
    let recovered = f.all();
    for path in &recovered.paths {
        assert_eq!(f.manual(path), path.service_id != first.service_id);
    }
}

#[test]
fn interrupted_multi_model_read_cannot_release_an_earlier_restriction() {
    let mut f = Fixture::new();
    f.publish(&capped());
    f.reopen();
    let snapshot = f.all();
    let report = openrouter::report(&body(), resources::now().unwrap()).unwrap();
    resources::observe(&f.store, report.fact(selected(&snapshot))).unwrap();
    let partial = f.all();
    assert!(!f.manual(selected(&partial)));
    let mut paths = vec![selected(&partial)];
    paths.push(
        partial
            .paths
            .iter()
            .find(|p| p.service_id == "one" && p.model == "model:free")
            .unwrap(),
    );
    assert!(resources::finish_read(&f.store, &paths, &partial.policy_revision).is_err());
    f.reopen();
    assert!(!f.manual(selected(&f.all())));
    let mut pool = f.store.get_setting(SETTING).unwrap().unwrap();
    pool[0]["secretRef"] = json!("replacement");
    f.store.set_setting(SETTING, &pool).unwrap();
    assert!(f.manual(selected(&f.all())));
    f.pause(true);
    let policy = f
        .store
        .get_setting(MetaStore::RESOURCE_POLICY)
        .unwrap()
        .unwrap();
    assert!(policy.get("rechecks").is_none());
}

fn unverified(path: &ResourcePath) -> bool {
    !path.source_verified
        && path.billing_workspace.is_none()
        && path.reading.is_none()
        && path.usage.is_none()
}

#[test]
fn conservative_hard_budget_and_failed_read() {
    let f = Fixture::new();
    let s = f.publish(&capped());
    let path = selected(&s);
    assert!(!path.available);
    assert_eq!(path.usage.as_ref().unwrap().remaining_minor, Some(471));
    assert_eq!(path.quota.len(), 1);
    let result = f.finish(&f.target(), Err(ReadError::Unverified(UNVERIFIED.into())));
    assert!(result.is_err());
    assert!(unverified(selected(&f.all())));
}

#[tokio::test]
async fn completing_another_turn_cannot_hide_a_new_budget_or_preserve_a_failed_read() {
    for success in [false, true] {
        let mut f = Fixture::new();
        let first = openrouter::report(&body(), resources::now().unwrap() - 2_000).unwrap();
        let initial = f.finish(&f.target(), Ok(first)).unwrap();
        let path = selected(&initial);
        resources::confirm_settings(
            &f.store,
            &path.path_id,
            &path.service_revision,
            path.source_id.as_deref().unwrap(),
            "confirmed",
            None,
        )
        .unwrap();
        let in_flight = f.permit(path).unwrap();
        let target = f.target();
        let read = if success {
            Ok(openrouter::report(&capped(), resources::now().unwrap()).unwrap())
        } else {
            Err(ReadError::Unverified(UNVERIFIED.into()))
        };
        let (release, delayed) = tokio::sync::oneshot::channel();
        let waiting = async { f.finish(&target, delayed.await.unwrap()) };
        let other = async {
            resources::text_outcome(&f.store, &in_flight, resources::now().unwrap(), true);
            assert_ne!(f.all().revision, target.revision);
            assert!(release.send(read).is_ok());
        };
        let (result, ()) = tokio::join!(waiting, other);
        if success {
            let current = result.unwrap();
            assert!(!selected(&current).available);
            assert_eq!(selected(&current).quota.len(), 1);
            f.reopen();
            assert!(!f.manual(selected(&f.all())));
        } else {
            assert!(result.is_err());
            assert!(unverified(selected(&f.all())));
        }
    }
}

#[test]
fn a_stale_permission_form_can_only_tighten_the_same_credential() {
    let mut f = Fixture::new();
    let target = f.target();
    let read = openrouter::report(&capped(), resources::now().unwrap()).unwrap();
    f.pause(true);
    f.pause(false);
    assert!(f.finish(&target, Ok(read)).is_err());
    f.reopen();
    let current = f.all();
    assert!(unverified(selected(&current)));
    assert!(!f.manual(selected(&current)));
    assert!(
        current
            .paths
            .iter()
            .any(|p| p.service_id == "two" && p.available)
    );
}

#[test]
fn losing_the_window_cannot_publish_a_source_or_discard_its_limit() {
    let mut f = Fixture::new();
    let target = f.target();
    let report = openrouter::report(&capped(), resources::now().unwrap()).unwrap();
    assert!(
        target
            .finish(&f.store, f.dir.path(), Ok(report), Err(CHANGED.into()))
            .is_err()
    );
    f.reopen();
    let path = f.all();
    assert!(unverified(selected(&path)) && !selected(&path).available);
}

#[test]
fn revoked_or_changed_policy_rejects_late_refresh_and_cannot_regrant() {
    let f = Fixture::new();
    let old = f.target();
    let snapshot = f.all();
    update(
        &f.store,
        f.dir.path(),
        Change::Access(AccessInput {
            revision: snapshot.revision.clone(),
            path_id: selected(&snapshot).path_id.clone(),
            access: Access::Revoked,
            paid: Rule::Deny,
            external: Rule::Deny,
            priority: None,
            combination_priority: None,
        }),
    )
    .unwrap();
    let report = openrouter::report(&body(), resources::now().unwrap()).unwrap();
    assert!(f.finish(&old, Ok(report)).is_err());
    assert!(unverified(selected(&f.all())));
    let refreshed = f.publish(&body());
    assert_eq!(selected(&refreshed).access, Access::Revoked);
    assert!(!selected(&refreshed).available);
}

#[test]
fn old_credential_or_old_report_cannot_replace_new_evidence_or_pause_new_service() {
    let f = Fixture::new();
    let stale = f.target();
    let old = openrouter::report(&capped(), resources::now().unwrap()).unwrap();
    let mut pool = f.store.get_setting(SETTING).unwrap().unwrap();
    pool[0]["secretRef"] = json!("replacement");
    f.store.set_setting(SETTING, &pool).unwrap();
    assert!(f.finish(&stale, Ok(old)).is_err());
    assert!(f.finish(&stale, Err(ReadError::Refused)).is_err());
    assert!(!selected(&f.all()).paused);
    assert!(f.manual(selected(&f.all())));
    assert!(
        f.store
            .get_setting(MetaStore::RESOURCE_POLICY)
            .unwrap()
            .is_none()
    );
    let first = f.target();
    let published = f.publish(&body());
    assert!(
        f.finish(&first, Err(ReadError::Unverified(UNVERIFIED.into())))
            .is_err()
    );
    assert_eq!(published.revision, f.all().revision);
}

#[test]
fn refusal_blocks_until_explicit_resume_and_server_failures_are_not_retried() {
    for code in [401, 402, 403, 429] {
        assert!(matches!(status(code), Err(ReadError::Refused)));
    }
    for code in [201, 204, 301, 307, 404, 500, 503] {
        assert!(matches!(status(code), Err(ReadError::Unverified(_))));
    }
    let f = Fixture::new();
    f.publish(&body());
    assert!(f.finish(&f.target(), Err(ReadError::Refused)).is_err());
    assert!(selected(&f.all()).paused && unverified(selected(&f.all())));
    assert!(
        f.all()
            .paths
            .iter()
            .filter(|p| p.service_id == "two")
            .all(|p| !p.paused)
    );
    f.pause(false);
    assert!(unverified(selected(&f.all())));
}

#[test]
fn expired_unknown_owner_management_and_malformed_limits_never_attest() {
    for (name, value) in [
        ("expires_at", json!("1970-01-01T00:00:00Z")),
        ("expires_at", json!("2099-02-29T00:00:00Z")),
        ("expires_at", json!("2099-10-04T01:10:20")),
        ("creator_user_id", Value::Null),
        ("workspace_id", Value::Null),
        ("usage", json!(-1)),
        ("usage", json!("unknown")),
        ("usage", json!(1e90)),
        ("byok_usage", json!(0.000001)),
        ("disabled", json!(true)),
        ("is_management_key", json!(true)),
        ("is_provisioning_key", json!(true)),
        ("limit", json!(5)),
        ("limit_remaining", json!(12)),
        ("budgets", Value::Null),
        ("effective_budget", json!({})),
    ] {
        let mut data = body();
        data["data"][name] = value;
        assert!(
            openrouter::report(&data, resources::now().unwrap()).is_none(),
            "{name}"
        );
    }
    let f = Fixture::new();
    let old = openrouter::report(&body(), resources::now().unwrap() - 301_000).unwrap();
    assert!(f.finish(&f.target(), Ok(old)).is_err());
    assert!(unverified(selected(&f.all())));
    assert!(
        f.store
            .get_setting(MetaStore::RESOURCE_POLICY)
            .unwrap()
            .is_none()
    );
}

#[test]
fn stable_identity_changes_with_owner_project_or_terms_not_with_spend() {
    let f = Fixture::new();
    let s = f.all();
    let fact = |v: &Value| openrouter::report(v, 1_000).unwrap().fact(selected(&s));
    let mut value = body();
    let a = fact(&value);
    value["data"]["usage"] = json!(1e-7);
    let b = fact(&value);
    assert_eq!(a.entitlement, b.entitlement);
    assert_eq!(b.usage.unwrap().minor, 0);
    assert_eq!(a.expires_at_ms, 301_000);
    value["data"]["expires_at"] = json!("1970-01-01T00:01:00.125Z");
    value["data"]["workspace_id"] = json!("another-project");
    value["data"]["organization_id"] = json!("fixture-team");
    let c = fact(&value);
    assert_ne!(a.tenant, c.tenant);
    assert_ne!(a.billing_project, c.billing_project);
    assert_eq!(c.expires_at_ms, 60_125);
    value["data"]["creator_user_id"] = Value::Null;
    let d = fact(&value);
    assert_ne!(c.subject, d.subject);
    assert_eq!(c.tenant, d.tenant);
    assert_ne!(a.entitlement, fact(&capped()).entitlement);
}

#[test]
fn only_builds_a_sensitive_bearer_get_for_the_exact_official_service() {
    let request = request_for(
        "https://openrouter.ai/api/v1/",
        "chat-completions",
        Provider::OpenRouter,
        "synthetic".into(),
    )
    .unwrap()
    .build()
    .unwrap();
    assert_eq!(request.method(), reqwest::Method::GET);
    assert_eq!(request.url().as_str(), "https://openrouter.ai/api/v1/key");
    assert!(request.body().is_none());
    assert!(request.headers()[reqwest::header::AUTHORIZATION].is_sensitive());
    for invalid in [
        "https://openrouter.ai.fixture.test/api/v1",
        "https://openrouter.ai/api/v1/subpath",
        "https://openrouter.ai/api/v1?forward=1",
        "https://openrouter.ai:8443/api/v1",
        "http://openrouter.ai/api/v1",
    ] {
        assert!(
            request_for(
                invalid,
                "chat-completions",
                Provider::OpenRouter,
                "synthetic".into()
            )
            .is_err()
        );
    }
}

#[test]
fn account_layers_are_never_added_to_key_allowance_or_assumed_reconciled() {
    let f = Fixture::new();
    let s = f.all();
    let mut value = capped();
    let workspace = json!({"scope":"workspace","budget_id":"fixture-budget","guardrail_id":null,
        "reset_interval":"daily","resets_at":"1970-01-02T00:00:00Z",
        "include_byok":false,"limit_usd":10,"spend_usd":11,"remaining_usd":-1});
    value["data"]["budgets"]
        .as_array_mut()
        .unwrap()
        .push(workspace.clone());
    value["data"]["effective_budget"] = workspace;
    let report = openrouter::report(&value, 86_399_000)
        .unwrap()
        .fact(selected(&s));
    assert_eq!(report.expires_at_ms, 86_400_000);
    assert_eq!(report.usage.unwrap().remaining_minor, Some(471));
    assert_eq!(report.windows.len(), 2);
    assert_eq!(report.windows[1].remaining, Some(0));
    assert!(
        report
            .windows
            .iter()
            .all(|w| !w.reconciled && w.bound.is_none())
    );
    assert!(openrouter::report(&value, 86_400_000).is_none());
    value["data"]["budgets"][0]["include_byok"] = json!(true);
    assert!(openrouter::report(&value, 86_399_000).is_none());
}

#[test]
fn key_windows_follow_one_saved_credential_while_shared_windows_follow_the_issuer() {
    let f = Fixture::new();
    let first = selected(&f.all()).clone();
    let mut data = capped();
    for scope in [
        "api_key",
        "workspace_default_key",
        "member",
        "workspace_default_member",
        "workspace",
    ] {
        let mut layer = data["data"]["budgets"][0].clone();
        layer["scope"] = json!(scope);
        if scope == "workspace" {
            layer["budget_id"] = json!("workspace-budget");
        } else {
            layer["guardrail_id"] = json!("shared-guard");
        }
        data["data"]["budgets"].as_array_mut().unwrap().push(layer);
    }
    let report = openrouter::report(&data, 1_000).unwrap();
    let x = report.fact(&first);
    let mut other = first.clone();
    other.agent_id = "second-agent".into();
    other.model = "second-model".into();
    assert_eq!(x.windows, report.fact(&other).windows);
    other.service_id = "another".into();
    for revision in [first.service_revision.clone(), "rotated".into()] {
        other.service_revision = revision;
        let independent = report.fact(&other);
        assert_eq!(x.entitlement, independent.entitlement);
        assert_eq!(x.billing_project, independent.billing_project);
        assert_eq!(x.windows.len(), 6);
        for (idx, (original, second)) in x.windows.iter().zip(independent.windows).enumerate() {
            assert_eq!(original.pool == second.pool, idx >= 3, "layer {idx}");
            assert!(!second.reconciled && second.bound.is_none());
        }
        other.service_id = first.service_id.clone();
    }
}

#[test]
fn a_zero_external_usage_total_is_not_authority_to_pay_from_this_project() {
    let f = Fixture::new();
    let snapshot = f.publish(&body());
    let path = selected(&snapshot);
    let grant = |access| {
        update(
            &f.store,
            f.dir.path(),
            Change::Access(AccessInput {
                revision: snapshot.revision.clone(),
                path_id: path.path_id.clone(),
                access,
                paid: Rule::Allow,
                external: Rule::Allow,
                priority: None,
                combination_priority: None,
            }),
        )
    };
    assert!(grant(Access::Automatic).is_err());
    assert!(grant(Access::Manual).is_ok());
    assert!(!path.source_verified && path.source.is_none());
    assert!(f.permit(path).unwrap().display.is_none());
    assert_eq!(path.usage.as_ref().unwrap().minor, 29);
}

#[test]
fn global_key_read_requires_an_express_unambiguous_global_region() {
    for regions in [
        Value::Null,
        json!([]),
        json!(["us"]),
        json!(["europe"]),
        json!(["global", "other"]),
        json!(["global", "global"]),
    ] {
        let mut value = body();
        value["data"]["allowed_data_regions"] = regions;
        assert!(openrouter::report(&value, 1000).is_none(), "{value}");
    }
    let mut value = body();
    value["data"]
        .as_object_mut()
        .unwrap()
        .remove("allowed_data_regions");
    assert!(openrouter::report(&value, 1000).is_none());
}

#[test]
fn a_router_alias_or_paid_modifier_cannot_act_as_the_chosen_model() {
    for model in [
        "openrouter/auto",
        "openrouter/free",
        "typesafe/jev-router",
        "openai/auto",
        "anthropic/AUTO:free",
        "@preset/rewrite",
        "provider/name:free:online",
        "provider/name:online:free",
    ] {
        let f = Fixture::new();
        let mut saved = f.store.get_setting(SETTING).unwrap().unwrap();
        saved[0]["models"] = json!([model]);
        f.store.set_setting(SETTING, &saved).unwrap();
        let snapshot = f.all();
        let path = snapshot
            .paths
            .iter()
            .find(|p| p.service_id == "one")
            .unwrap();
        assert!(!f.manual(path), "{model}");
    }
}

#[test]
fn workspace_history_does_not_prove_a_new_credential_is_funded_the_same_way() {
    let f = Fixture::new();
    let a = f.publish(&body());
    let before = selected(&a);
    let mut saved = f.store.get_setting(SETTING).unwrap().unwrap();
    saved[0]["secretRef"] = json!("different-reference");
    f.store.set_setting(SETTING, &saved).unwrap();
    let b = f.publish(&body());
    let after = selected(&b);
    assert_eq!(before.billing_workspace, after.billing_workspace);
    assert!(before.source_id.is_some());
    assert_ne!(before.source_id, after.source_id);
    assert!(after.source.is_none());
}

#[test]
fn selected_route_owns_the_model_and_cannot_request_provider_extras() {
    let selected = "example/selected:free";
    for method in ["responses", "chat/completions", "messages"] {
        let to = reqwest::Url::parse(&format!("https://openrouter.ai/api/v1/{method}")).unwrap();
        assert!(allows_body(
            &to,
            selected,
            &json!({"model":selected,"stream":true})
        ));
        for alias in [
            "openrouter/free",
            "typesafe/jev-router",
            "author/auto",
            "author/auto:free",
        ] {
            assert!(!allows_body(&to, alias, &json!({})), "{alias}");
        }
        for extra in [
            "provider",
            "preset",
            "route",
            "models",
            "plugins",
            "transforms",
            "web_search_options",
            "modalities",
            "service_tier",
        ] {
            let request = json!({"model":selected,(extra):"unconfirmed"});
            assert!(!allows_body(&to, selected, &request), "{extra}");
        }
    }
}

#[test]
fn incomplete_identity_does_not_hide_a_budget_or_a_restricted_key() {
    let mut incomplete = body();
    incomplete["data"]["creator_user_id"] = Value::Null;
    assert!(matches!(
        openrouter_read(&incomplete, 1000),
        Err(ReadError::Unverified(_))
    ));
    for (name, constraint) in [
        ("limit", json!(0)),
        ("budgets", json!([{}])),
        ("effective_budget", json!({})),
        ("is_management_key", json!(true)),
        ("allowed_data_regions", json!(["europe"])),
        ("disabled", json!(true)),
        ("byok_usage", json!(1)),
    ] {
        let mut value = incomplete.clone();
        value["data"][name] = constraint;
        assert!(
            matches!(openrouter_read(&value, 1000), Err(ReadError::Refused)),
            "{name}"
        );
    }
    assert!(openrouter_read(&capped(), 1000).is_ok());
}

pub(crate) mod team;

#[test]
fn approved_chat_tools_cannot_select_chargeable_server_work_or_more_generations() {
    for base in [
        "https://api.xiaomimimo.com/v1",
        "https://openrouter.ai/api/v1",
        "https://api.grok.com/v1",
        "https://example.test/v1",
    ] {
        let to = reqwest::Url::parse(&format!("{base}/chat/completions")).unwrap();
        let model = "selected";
        assert!(allows_body(
            &to,
            model,
            &json!({"model":model,"n":1,"tool_choice":"auto",
                "tools":[{"type":"function","function":{"name":"read_file", "parameters":{"type":"object"}}}]
            })
        ));
        for change in [
            json!({"tools":[{"type":"web_search","force_search":true}]}),
            json!({"tools":[{"type":"openrouter:web_search"}]}),
            json!({"tools":[{"type":"function","function":{"name":"read_file"}},{"type":"code_interpreter"}]}),
            json!({"tool_choice":{"type":"web_search"}}),
            json!({"n":2}),
            json!({"n":"1"}),
            json!({"best_of":3}),
            json!({"service_tier":"priority"}),
            json!({"plugins":[{"id":"web"}]}),
            json!({"web_search_options":{}}),
            json!({"search_parameters":{}}),
            json!({"models":["other"]}),
            json!({"provider":{"allow_fallbacks":true}}),
        ] {
            let mut request = json!({"model":model,"messages":[]});
            request
                .as_object_mut()
                .unwrap()
                .extend(change.as_object().unwrap().clone());
            assert!(!allows_body(&to, model, &request), "{base} {change}");
        }
    }
}

pub(crate) mod budgets;
