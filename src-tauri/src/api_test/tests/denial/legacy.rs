use super::*;

fn legacy() -> (Fixture, String) {
    let f = Fixture::new();
    let mut pool = f.store.get_setting(credentials::SETTING).unwrap().unwrap();
    pool[0]["models"] = json!([]);
    pool[0]["grants"] = json!([{"agentId":A,"envName":"TOKEN","overrideExisting":true}]);
    f.store.set_setting(credentials::SETTING, &pool).unwrap();
    let mut entries = credentials::resource::environment_grants(Some(pool), A).unwrap();
    let entry = entries.pop().unwrap();
    assert!(entry.service.is_none());
    (f, entry.revision)
}

async fn denied(status: u16) {
    let (f, revision) = legacy();
    let vault = TestVault::default();
    let source = ApiSource::Saved {
        id: "X".into(),
        revision,
    };
    let config = vault.diagnostic(&f.store, &source).unwrap();
    let prepare = || resources::existing(&f.store, &f.row(A), &f.cwd, true);
    let pending = prepare().unwrap();
    let unrelated = f.permit(A, "Y", false, "unrelated").unwrap();
    let mut submissions = 0;
    let mut send = |binding: &resources::Existing| {
        resources::with_existing(&f.store, A, &f.cwd, binding, || submissions += 1)
    };
    send(&pending).unwrap();
    assert!(
        complete(&f.store, &config, None, response(status, ""))
            .await
            .is_err()
    );
    assert!(
        send(&pending).is_err(),
        "old grant still submitted after HTTP {status}"
    );
    assert!(prepare().is_err());
    assert!(resources::with_environment(&f.store, A, &pending, |_| panic!("paused")).is_err());
    assert!(offered(&f, "Y", &unrelated));
    f.pause("X", false);
    assert!(send(&pending).is_err());
    assert!(resources::with_environment(&f.store, A, &pending, |_| panic!("stale")).is_err());
    send(&prepare().unwrap()).unwrap();
    assert_eq!(submissions, 2);
    assert_eq!(vault.reads.into_inner(), ["X"]);
}

#[tokio::test]
async fn model_list_unauthorized_retires_the_original_environment_grant() {
    denied(401).await;
}

#[tokio::test]
async fn model_list_throttling_retires_the_original_environment_grant() {
    denied(429).await;
}

#[tokio::test]
async fn typed_keys_and_late_replies_cannot_pause_the_current_environment_key() {
    let (f, revision) = legacy();
    let vault = TestVault::default();
    let prepare = || resources::existing(&f.store, &f.row(A), &f.cwd, true).unwrap();
    let send = |binding| resources::with_existing(&f.store, A, &f.cwd, binding, || ());
    let original = prepare();
    let typed = vault
        .diagnostic(&f.store, &draft_for(revision.clone(), "replacement"))
        .unwrap();
    assert!(
        complete(&f.store, &typed, None, response(401, ""))
            .await
            .is_err()
    );
    assert!(vault.reads.borrow().is_empty());
    send(&original).unwrap();

    let config = vault
        .diagnostic(&f.store, &draft_for(revision, ""))
        .unwrap();
    assert!(config.saved.is_some());
    let mut pool = f.store.get_setting(credentials::SETTING).unwrap().unwrap();
    pool[0]["secretRef"] = json!("replacement");
    f.store.set_setting(credentials::SETTING, &pool).unwrap();
    let replaced = prepare();
    assert!(send(&original).is_err());
    assert!(
        complete(&f.store, &config, None, response(429, ""))
            .await
            .is_err()
    );
    send(&replaced).unwrap();
    assert_eq!(vault.reads.into_inner(), ["X"]);
}

#[test]
fn a_method_credential_is_never_read_as_an_api_even_with_a_leftover_endpoint() {
    let (f, revision) = legacy();
    let mut pool = f.store.get_setting(credentials::SETTING).unwrap().unwrap();
    pool[0]["purpose"] = json!("authentication");
    pool[0]["grants"] = json!([]);
    f.store.set_setting(credentials::SETTING, &pool).unwrap();
    let vault = TestVault::default();
    let source = ApiSource::Saved {
        id: "X".into(),
        revision,
    };
    assert!(vault.diagnostic(&f.store, &source).is_err());
    assert!(vault.reads.into_inner().is_empty());
}
