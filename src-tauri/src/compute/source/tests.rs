//! No network or system vault. Synthetic receipt data and isolated metadata.
use super::*;
use crate::{
    compute::{
        commands::{Change, update},
        policy::{Access, AccessInput, PauseInput, Rule},
    },
    credentials::SETTING,
    meta_store::AgentRow,
};
use serde_json::{Value, json};

fn body() -> Value {
    json!({"data":{
        "workspace_id":"fixture-workspace", "creator_user_id":"fixture-member",
        "organization_id":null, "label":"never-display", "expires_at":null,
        "is_management_key":false, "is_provisioning_key":false, "is_free_tier":true,
        "usage":0.29, "byok_usage":0, "include_byok_in_limit":false,
        "limit":null, "limit_remaining":null, "limit_reset":null,
        "budgets":[], "effective_budget":null,
        "free_model_daily_requests":{"limit":50,"used":4,"remaining":46}
    }})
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
        target.finish(&self.store, self.dir.path(), read)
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
    assert_eq!(s.paths.iter().filter(|p| p.source_verified).count(), 2);
    for path in &s.paths {
        assert_eq!(path.source_verified, path.service_id == "one");
        assert!(path.settings.is_empty() && path.maximum.is_none() && !path.automatic_eligible);
        assert_eq!(path.access, Access::Unconfirmed);
    }
    let path = selected(&s);
    assert!(path.source.as_ref().unwrap().starts_with("OpenRouter · "));
    assert!(path.available);
    assert_eq!(path.usage.as_ref().unwrap().minor, 29);
    assert_eq!(path.usage.as_ref().unwrap().remaining_minor, None);
    assert!(
        s.paths
            .iter()
            .any(|p| p.source_verified && p.model.ends_with(":free") && !p.available)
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
    assert!(
        f.store
            .get_setting(MetaStore::RESOURCE_POLICY)
            .unwrap()
            .is_none()
    );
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
    assert!(!selected(&f.all()).source_verified);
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
        }),
    )
    .unwrap();
    let report = openrouter::report(&body(), resources::now().unwrap()).unwrap();
    assert!(f.finish(&old, Ok(report)).is_err());
    assert!(!selected(&f.all()).source_verified);
    let refreshed = f.publish(&body());
    assert_eq!(selected(&refreshed).access, Access::Revoked);
    assert!(!selected(&refreshed).available);
}

#[test]
fn old_credential_or_old_report_cannot_replace_new_evidence_or_pause_new_service() {
    let f = Fixture::new();
    let stale = f.target();
    let old = openrouter::report(&body(), resources::now().unwrap()).unwrap();
    let mut pool = f.store.get_setting(SETTING).unwrap().unwrap();
    pool[0]["secretRef"] = json!("replacement");
    f.store.set_setting(SETTING, &pool).unwrap();
    assert!(f.finish(&stale, Ok(old)).is_err());
    assert!(f.finish(&stale, Err(ReadError::Refused)).is_err());
    assert!(!selected(&f.all()).paused);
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
    assert!(selected(&f.all()).paused && !selected(&f.all()).source_verified);
    assert!(
        f.all()
            .paths
            .iter()
            .filter(|p| p.service_id == "two")
            .all(|p| !p.paused)
    );
    f.pause(false);
    assert!(!selected(&f.all()).source_verified);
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
    assert!(!selected(&f.all()).source_verified);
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
    let request = request_for("https://openrouter.ai/api/v1/", "synthetic".into())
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
        assert!(request_for(invalid, "synthetic".into()).is_err());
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
