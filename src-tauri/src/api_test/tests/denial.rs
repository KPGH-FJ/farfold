//! Synthetic HTTP responses, no sockets, real credentials or retries.
use super::*;
use crate::{
    compute::{
        policy::Access,
        resources::{self, tests::Fixture},
    },
    credentials::resource::test_vault::TestVault,
};

const A: &str = "opencode";
const B: &str = "codex";

mod legacy;

fn saved(f: &Fixture) -> ApiSource {
    ApiSource::Saved {
        id: "X".into(),
        revision: f.selection(A, "X").revision.unwrap(),
    }
}

fn draft(f: &Fixture, key: &str) -> ApiSource {
    draft_for(f.selection(A, "X").revision.unwrap(), key)
}

fn draft_for(revision: String, key: &str) -> ApiSource {
    serde_json::from_value(json!({
        "kind": "draft",
        "revision": revision,
        "input": {
            "id": "X", "label": "edit", "provider": "synthetic",
            "endpoint": "https://service.fixture.test/v1/", "apiType": "responses",
            "models": ["not-yet-saved"], "key": key
        }
    }))
    .unwrap()
}

fn response(status: u16, body: &str) -> reqwest::Response {
    hyper::Response::builder()
        .status(status)
        .body(reqwest::Body::from(body.to_owned()))
        .unwrap()
        .into()
}

fn fixture() -> Fixture {
    let f = Fixture::new();
    for (agent, service) in [(A, "X"), (B, "X"), (A, "Y")] {
        resources::observe(&f.store, f.fact(agent, service)).unwrap();
        f.grant(agent, service, Access::Manual);
    }
    f
}

fn offered(f: &Fixture, service: &str, permit: &resources::Permit) -> bool {
    let (identity, launch) = f.launch(service);
    let mut sent = false;
    let _ = resources::with_permit(&f.store, permit, &identity, &launch, || {
        sent = true;
        Ok::<_, ()>(())
    });
    sent
}

async fn queued_denial(status: u16, model: Option<&str>) {
    let f = fixture();
    let vault = TestVault::default();
    let source = saved(&f);
    let read = || vault.diagnostic(&f.store, &source);
    let config = if model.is_some() {
        model_test_configuration(&f.store, &source, read).unwrap()
    } else {
        read().unwrap()
    };
    let pending = f.permit(A, "X", false, "pending").unwrap();
    let shared = f.permit(B, "X", false, "shared").unwrap();
    let unrelated = f.permit(A, "Y", false, "unrelated").unwrap();
    let error = complete(&f.store, &config, model, response(status, "ignored"))
        .await
        .unwrap_err();
    assert!(!error.contains("ignored"));
    assert!(
        !offered(&f, "X", &pending),
        "the original queue still accepted a prompt after HTTP {status}"
    );
    assert!(!offered(&f, "X", &shared));
    assert!(offered(&f, "Y", &unrelated));
    for agent in [A, B] {
        let path = f.get(agent, "X");
        assert!(path.paused && !path.source_verified);
    }
    assert!(f.permit(A, "X", false, "new").is_err());
    assert!(f.permit(A, "Y", false, "other").is_ok());
    assert!(
        model_test_configuration(&f.store, &source, || panic!("paused before lookup")).is_err()
    );
    assert_eq!(vault.reads.into_inner(), ["X"]);
}

#[tokio::test]
async fn model_test_denial_retires_the_pending_service() {
    queued_denial(401, Some("same-model")).await;
}

#[tokio::test]
async fn model_list_denial_retires_the_pending_service() {
    queued_denial(429, None).await;
}

#[tokio::test]
async fn retry_guidance_does_not_reschedule_a_model_test_or_release_the_pause() {
    let f = fixture();
    let vault = TestVault::default();
    let config = vault.diagnostic(&f.store, &saved(&f)).unwrap();
    let mut denied = response(429, "");
    let header = reqwest::header::RETRY_AFTER;
    denied.headers_mut().insert(&header, "25".parse().unwrap());
    assert_eq!(retry_seconds(&denied, "25"), None);
    let error = complete(&f.store, &config, Some("same-model"), denied)
        .await
        .unwrap_err();
    assert!(error.contains("25 秒") && f.get(A, "X").paused);
    let mut ambiguous = response(429, "");
    for value in ["0", "25.5", "18446744073709551615", "synthetic-X"] {
        ambiguous
            .headers_mut()
            .insert(&header, value.parse().unwrap());
        assert_eq!(retry_seconds(&ambiguous, &config.secret), None);
    }
    ambiguous
        .headers_mut()
        .insert(&header, "10".parse().unwrap());
    ambiguous
        .headers_mut()
        .append(&header, "12".parse().unwrap());
    assert_eq!(retry_seconds(&ambiguous, &config.secret), None);
    assert_eq!(vault.reads.into_inner(), ["X"]);
}

#[tokio::test]
async fn a_typed_key_cannot_suspend_a_saved_service_but_an_editor_reusing_its_key_can() {
    let f = fixture();
    let vault = TestVault::default();
    for key in ["replacement", "synthetic-X"] {
        let config = vault.diagnostic(&f.store, &draft(&f, key)).unwrap();
        assert!(
            complete(&f.store, &config, Some("same-model"), response(401, ""))
                .await
                .is_err()
        );
        assert!(f.get(A, "X").source_verified && !f.get(A, "X").paused);
    }
    assert!(vault.reads.borrow().is_empty());
    let config = vault.diagnostic(&f.store, &draft(&f, "")).unwrap();
    assert!(
        complete(&f.store, &config, None, response(401, ""))
            .await
            .is_err()
    );
    assert!(f.get(A, "X").paused);
    assert_eq!(vault.reads.into_inner(), ["X"]);
}

#[tokio::test]
async fn a_late_denial_cannot_suspend_a_replacement_at_the_same_address() {
    let f = fixture();
    let vault = TestVault::default();
    let config = vault.diagnostic(&f.store, &saved(&f)).unwrap();
    let mut pool = f.store.get_setting(credentials::SETTING).unwrap().unwrap();
    pool[0]["secretRef"] = json!("replacement");
    f.store.set_setting(credentials::SETTING, &pool).unwrap();
    resources::observe(&f.store, f.fact(A, "X")).unwrap();
    f.grant(A, "X", Access::Manual);
    let fresh = f.permit(A, "X", false, "new").unwrap();
    assert!(
        complete(&f.store, &config, Some("same-model"), response(429, ""))
            .await
            .is_err()
    );
    assert!(f.get(A, "X").source_verified && !f.get(A, "X").paused);
    assert!(offered(&f, "X", &fresh));
    assert_eq!(vault.reads.into_inner(), ["X"]);
}

#[tokio::test]
async fn only_an_actual_upstream_status_can_suspend_the_configuration() {
    let f = fixture();
    let vault = TestVault::default();
    let config = vault.diagnostic(&f.store, &saved(&f)).unwrap();
    let pending = f.permit(A, "X", false, "unchanged").unwrap();
    assert!(request(&client().unwrap(), &config, Some("")).is_err());
    for status in [200, 302, 403, 503] {
        let body = r#"{"error":{"message":"HTTP 401","code":429}}"#;
        assert!(
            complete(
                &f.store,
                &config,
                Some("same-model"),
                response(status, body)
            )
            .await
            .is_err()
        );
    }
    assert!(offered(&f, "X", &pending));
    assert_eq!(vault.reads.into_inner(), ["X"]);
}
