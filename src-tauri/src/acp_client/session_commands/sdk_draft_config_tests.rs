use super::merge_sdk_draft_config;
use serde_json::json;

#[test]
fn draft_only_fills_config_ids_not_supplied_explicitly() {
    let mut config = vec![("model".to_owned(), json!("provider/selected"))];
    merge_sdk_draft_config(
        &mut config,
        json!({"model":"provider/draft","thought_level":"medium"}),
    )
    .unwrap();
    assert_eq!(
        config,
        vec![
            ("model".to_owned(), json!("provider/selected")),
            ("thought_level".to_owned(), json!("medium")),
        ]
    );
}

#[test]
fn invalid_draft_options_do_not_modify_the_launch_config() {
    let mut config = Vec::new();
    for draft in [
        json!({"model":"provider/selected","thought_level":["medium"]}),
        json!({"model":"provider/selected","transport":"sdk"}),
        json!({"model":"provider/selected\n"}),
    ] {
        assert!(merge_sdk_draft_config(&mut config, draft).is_err());
        assert!(config.is_empty());
    }
}
