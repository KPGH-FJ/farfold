use super::*;

#[test]
fn old_delete_confirmation_preserves_rotated_or_renamed_credentials() {
    let mut blocked = Vec::new();
    for change in ["key", "label", "provider"] {
        let (_dir, store) = store();
        let vault = Fake::default();
        let original = save(&store, &vault, input(None, "first-fixture")).unwrap();
        let mut edit = input(Some(original.id.clone()), "");
        match change {
            "key" => edit.key = "replacement-fixture".into(),
            "label" => edit.label = "new owner label".into(),
            _ => edit.provider = "new provider".into(),
        }
        let current = save(&store, &vault, edit).unwrap();
        let metadata_before = store.get_setting(SETTING).unwrap();
        let keys_before = vault.keys.borrow().clone();
        let delete_reviewed = |view: &View| {
            deletion::remove(
                &store,
                &vault,
                &view.id,
                &ExpectedService {
                    revision: view.revision.clone(),
                    label: view.label.clone(),
                    provider: view.provider.clone(),
                },
            )
        };
        let refused = delete_reviewed(&original).is_err();
        let metadata_kept = store.get_setting(SETTING).unwrap() == metadata_before;
        let keys_kept = *vault.keys.borrow() == keys_before;
        blocked.push((refused, metadata_kept, keys_kept));
        if refused {
            delete_reviewed(&current).unwrap();
            assert!(read(&store).unwrap().is_empty());
            assert!(vault.keys.borrow().is_empty());
        }
    }
    assert_eq!(blocked, vec![(true, true, true); 3]);
}
