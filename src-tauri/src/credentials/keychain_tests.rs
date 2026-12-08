use super::*;
#[test]
#[ignore = "writes and removes one non-account test key in the local Keychain"]
fn real_keychain_roundtrip() {
    let id = format!("test-{}", unique());
    let key = "FARFOLD-NON-ACCOUNT-KEYCHAIN-FIXTURE";
    let saved = Keychain.put(&id, key);
    let matched = saved.is_ok() && Keychain.get(&id).as_deref() == Some(key);
    let removed = Keychain.delete(&id);
    assert!(saved.is_ok() && matched && removed.is_ok());
    assert!(Keychain.get(&id).is_none());
}
