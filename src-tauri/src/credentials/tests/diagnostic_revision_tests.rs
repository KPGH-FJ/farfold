use super::*;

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
        assert_eq!(diagnose(source).unwrap().secret, "second-fixture");
    }
    let reads = vault.reads.get();
    assert_eq!(
        diagnose(draft(Some(&original.revision), "typed-fixture"))
            .unwrap()
            .secret,
        "typed-fixture"
    );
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
