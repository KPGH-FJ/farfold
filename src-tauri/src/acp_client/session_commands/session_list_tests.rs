use super::*;
use serde_json::json;

#[test]
fn legacy_dismissal_hides_agent_entry_and_preserves_explicit_reimport() {
    let agent = "registry:goose";
    let cwd = "/work:copy";
    let native = "thread:one";
    let dismissed = HashSet::from([format!("{agent}:{cwd}:{native}")]);
    let remote = [
        json!({"sessionId": native, "cwd": cwd}),
        json!({"sessionId": "visible", "cwd": cwd}),
    ];
    let listing = merge_session_list(agent, Path::new(cwd), &remote, &[], &dismissed);
    assert_eq!(listing.len(), 1);
    assert_eq!(listing[0].native_session_id, "visible");

    let saved = SessionRow {
        id: MetaStore::dismissed_id(agent, cwd, native),
        agent_id: agent.into(),
        cwd: cwd.into(),
        native_session_id: Some(native.into()),
        title: Some("User imported again".into()),
        config_options: None,
        pinned: false,
        archived: false,
        created_at: 1,
        updated_at: 2,
    };
    let listing = merge_session_list(agent, Path::new(cwd), &remote, &[saved], &dismissed);
    assert_eq!(listing.len(), 2);
    assert_eq!(listing[0].native_session_id, native);
    assert_eq!(listing[0].source, "farfold");
}

#[test]
fn escaped_dismissal_is_scoped_to_its_exact_original_tuple() {
    let agent = "registry:goose";
    let dismissed = HashSet::from([MetaStore::dismissed_id(agent, "/work:copy", "thread")]);
    let original = [json!({"sessionId": "thread", "cwd": "/work:copy"})];
    let sibling = [json!({"sessionId": "copy:thread", "cwd": "/work"})];
    assert!(
        merge_session_list(agent, Path::new("/work:copy"), &original, &[], &dismissed).is_empty()
    );
    assert_eq!(
        merge_session_list(agent, Path::new("/work"), &sibling, &[], &dismissed).len(),
        1
    );
    assert_eq!(
        merge_session_list(
            "registry:dirac",
            Path::new("/work:copy"),
            &original,
            &[],
            &dismissed
        )
        .len(),
        1
    );
}
