use super::*;

impl crate::credentials::resource::test_vault::TestVault {
    pub(crate) fn diagnostic(
        &self,
        store: &MetaStore,
        source: &ApiSource,
    ) -> Result<ApiConfiguration, String> {
        source.configuration_with(store, self)
    }
}

#[test]
fn saved_and_draft_diagnostics_require_the_reviewed_source_before_reading_any_key() {
    let (_dir, store) = store();
    let vault = Fake::default();
    let original = save(&store, &vault, input(None, "first-fixture")).unwrap();
    let rotated = save(
        &store,
        &vault,
        input(Some(original.id.clone()), "second-fixture"),
    )
    .unwrap();
    assert_ne!(original.revision, rotated.revision);
    assert_eq!(original.models, rotated.models);
    let diagnose = |source| {
        let source: ApiSource = serde_json::from_value(source).unwrap();
        source.configuration_with(&store, &vault)
    };
    let saved = |revision: &str| {
        serde_json::json!({
            "kind": "saved", "id": original.id, "revision": revision
        })
    };
    let draft = |revision: Option<&str>, key: &str| {
        serde_json::json!({
            "kind": "draft", "revision": revision, "input": {
                "id": original.id, "label": "draft", "provider": "fixture",
                "endpoint": original.endpoint, "apiType": original.api_type, "key": key,
                "models": original.models
            }
        })
    };
    vault.reads.set(0);
    let blocked = [
        saved(&original.revision),
        draft(Some(&original.revision), ""),
        draft(None, ""),
    ]
    .map(|source| diagnose(source).is_err());
    assert_eq!((blocked, vault.reads.get()), ([true; 3], 0));
    for source in [saved(&rotated.revision), draft(Some(&rotated.revision), "")] {
        let config = diagnose(source).unwrap();
        assert_eq!(config.secret, "second-fixture");
        assert_eq!(
            config.saved,
            Some((rotated.id.clone(), rotated.revision.clone()))
        );
    }
    let reads = vault.reads.get();
    let edited = diagnose(draft(Some(&original.revision), "typed-fixture")).unwrap();
    assert_eq!(edited.secret, "typed-fixture");
    assert!(edited.saved.is_none());
    assert_eq!(vault.reads.get(), reads);
    let mut move_source = input(Some(original.id.clone()), "endpoint-fixture");
    move_source.endpoint = "https://other.fixture.test/v1".into();
    let moved = save(&store, &vault, move_source).unwrap();
    assert_eq!(moved.models, rotated.models);
    let reads = vault.reads.get();
    assert!(diagnose(saved(&rotated.revision)).is_err());
    assert_eq!(vault.reads.get(), reads);
    assert_eq!(
        diagnose(saved(&moved.revision)).unwrap().endpoint,
        moved.endpoint
    );
}

#[test]
fn denial_uses_the_same_canonical_revision_as_the_dispatcher_for_legacy_model_spelling() {
    let (_dir, store) = store();
    let vault = Fake::default();
    let saved = save(&store, &vault, input(None, "fixture")).unwrap();
    let mut pool = read(&store).unwrap();
    pool[0].models.push(" fixture-model ".into());
    let edit_revision = credential_revision(&pool[0]);
    assert_ne!(edit_revision, saved.revision);
    write(&store, &pool).unwrap();
    let source = ApiSource::Saved {
        id: saved.id.clone(),
        revision: edit_revision,
    };
    let config = source.configuration_with(&store, &vault).unwrap();
    assert_eq!(config.saved, Some((saved.id, saved.revision)));
}
