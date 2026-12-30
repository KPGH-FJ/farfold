//! Synthetic ordinary-key endpoint. No IO, user profile, or real API key.
use super::*;

const BASE: &str = "https://api.grok.com/v1";

#[test]
fn explicit_read_is_limited_to_the_exact_saved_inference_host() {
    let request = request_for(BASE, "chat-completions", Provider::Grok, "synthetic".into())
        .unwrap()
        .build()
        .unwrap();
    assert_eq!(request.method(), reqwest::Method::GET);
    assert_eq!(request.url().as_str(), "https://api.grok.com/v1/api-key");
    assert!(request.headers()[reqwest::header::AUTHORIZATION].is_sensitive());
    assert!(request.body().is_none());
    for other in [
        "https://api.grok.com.test/v1",
        "https://api.grok.com:8443/v1",
        "https://api.grok.com/v1/path",
        "https://api.grok.com/v1?account=1",
        "http://api.grok.com/v1",
        "https://api.x.ai/v1",
        "https://management-api.x.ai/v1",
    ] {
        assert!(
            request_for(
                other,
                "chat-completions",
                Provider::Grok,
                "synthetic".into()
            )
            .is_err()
        );
    }
}

#[test]
fn an_explicit_grok_choice_cannot_add_server_side_extras() {
    let model = "grok-4.3";
    for method in ["chat/completions", "responses"] {
        let to = reqwest::Url::parse(&format!("{BASE}/{method}")).unwrap();
        assert!(allows_body(
            &to,
            model,
            &json!({"model":model, "tools":[{"type":"function","function":{"name":"local"}}]})
        ));
        for field in [
            "service_tier",
            "search_parameters",
            "web_search_options",
            "models",
            "plugins",
            "collections",
            "mcp",
        ] {
            assert!(
                !allows_body(&to, model, &json!({"model":model,(field):"unapproved"})),
                "{field}"
            );
        }
        for tool in [
            "web_search",
            "code_interpreter",
            "mcp",
            "x_search",
            "file_search",
        ] {
            assert!(!allows_body(
                &to,
                model,
                &json!({"model":model, "tools":[{"type":tool}]})
            ));
        }
        for alias in [
            "auto",
            "grok-auto",
            "grok-latest",
            "grok:online",
            "@preset/auto",
            "grok/router",
        ] {
            assert!(!fixed_model(BASE, alias));
            assert!(!allows_body(&to, alias, &json!({"model":alias})));
        }
    }
}

fn example_id(role: u8, value: u8) -> String {
    format!("00000000-0000-4000-8{role:03}-{value:012}")
}

fn acl(capability: &str) -> String {
    format!("api-key:{capability}:*")
}

fn receipt(team: u8) -> Value {
    json!({
        "team_id": example_id(0,team),
        "user_id": example_id(1,1),
        "api_key_id": example_id(2,2),
        "acls": [acl("model"), acl("endpoint")],
        "api_key_blocked": false,
        "api_key_disabled": false,
        "team_blocked": false,
        "redacted_api_key": "omitted",
        "name": "never-display"
    })
}

fn decode(value: &Value) -> Read {
    grok::parse(
        &serde_json::to_vec(value).unwrap(),
        resources::now().unwrap(),
    )
}

fn check(store: &MetaStore, data: &Path, id: &str, response: Read) -> Result<Snapshot, String> {
    let snapshot = paths::snapshot(store, data)?;
    let target = Target::select(
        VerifyInput {
            service_id: id.to_string(),
            revision: snapshot.revision.clone(),
        },
        snapshot,
    )?;
    assert!(target.provider == Provider::Grok);
    target.finish(store, data, response, Ok(()))
}

pub(crate) fn verify(store: &MetaStore, data: &Path, id: &str, team: u8) -> Snapshot {
    check(store, data, id, decode(&receipt(team))).unwrap()
}

fn prepared() -> Fixture {
    let f = Fixture::new();
    let mut pool = f.store.get_setting(SETTING).unwrap().unwrap();
    for item in pool.as_array_mut().unwrap() {
        item["endpoint"] = json!(BASE);
        item["models"] = json!(["model"]);
    }
    pool[1]["apiType"] = json!("responses");
    pool[2]["apiType"] = json!("messages");
    f.store.set_setting(SETTING, &pool).unwrap();
    f
}

#[test]
fn only_explicit_matching_inference_apis_and_ordinary_keys_can_read_a_team() {
    for (api, provider) in [
        ("messages", Provider::Grok),
        ("responses", Provider::OpenRouter),
        ("unknown", Provider::Grok),
    ] {
        assert!(request_for(BASE, api, provider, "synthetic".into()).is_err());
    }
    let f = prepared();
    assert!(check(&f.store, f.dir.path(), "other", decode(&receipt(1))).is_err());
    assert!(
        check(
            &f.store,
            f.dir.path(),
            "one",
            openrouter_read(&body(), resources::now().unwrap())
        )
        .is_err()
    );
    assert!(unverified(selected(&f.all())));
    for (name, value) in [
        ("team_id", json!("00000000-0000-0000-0000-000000000000")),
        ("user_id", json!("unverified")),
        ("api_key_id", Value::Null),
        ("acls", json!([acl("model")])),
        ("acls", json!([acl("model"), acl("model")])),
        ("acls", json!([acl("model"), acl("endpoint"), "other"])),
        ("error", json!({"code":401})),
    ] {
        let mut msg = receipt(1);
        msg[name] = value;
        assert!(decode(&msg).is_err(), "{name}");
    }
    let mut missing = receipt(1);
    missing.as_object_mut().unwrap().remove("team_blocked");
    assert!(decode(&missing).is_err());
    let doubled = format!(r#"{{"team_blocked":true,{}"#, &receipt(1).to_string()[1..]);
    assert!(grok::parse(doubled.as_bytes(), 1000).is_err());
    for name in ["team_blocked", "api_key_blocked", "api_key_disabled"] {
        let mut msg = receipt(1);
        msg[name] = json!(true);
        assert!(matches!(decode(&msg), Err(ReadError::Refused)));
    }
}

#[test]
fn payer_is_team_and_member_not_a_key_label_or_an_allowance() {
    let f = prepared();
    let current = verify(&f.store, f.dir.path(), "one", 1);
    let first = selected(&current);
    assert!(first.source_verified && first.source.as_ref().unwrap().starts_with("Grok · "));
    assert!(first.billing_workspace.is_none() && first.usage.is_none() && first.maximum.is_none());
    assert!(first.quota.is_empty() && !first.automatic_eligible && !first.text_confirmed);
    assert!(f.permit(first).unwrap().display.is_some());
    let at = first.source_observed_at_ms.unwrap();
    assert_eq!(first.source_expires_at_ms, Some(at + 300_000));
    assert_eq!(
        serde_json::to_value(first).unwrap()["sourceObservedAtMs"],
        at
    );
    let payload = serde_json::to_string(&current).unwrap();
    for hidden in [
        "never-display",
        "omitted",
        "team_id",
        "user_id",
        "api_key_id",
        "00000000-",
        "secretRef",
        "api-key:model:",
    ] {
        assert!(!payload.contains(hidden));
    }
    let mut rotated = receipt(1);
    rotated["api_key_id"] = json!(example_id(3, 3));
    rotated["acls"].as_array_mut().unwrap().reverse();
    let second = check(&f.store, f.dir.path(), "two", decode(&rotated)).unwrap();
    assert!(
        second
            .paths
            .iter()
            .filter(|p| p.service_id == "two")
            .all(|p| p.source == first.source && p.source_id == first.source_id)
    );
    rotated["user_id"] = json!(example_id(4, 4));
    let different = check(&f.store, f.dir.path(), "one", decode(&rotated)).unwrap();
    assert_eq!(selected(&different).source, first.source);
    assert_ne!(selected(&different).source_id, first.source_id);
    let next = verify(&f.store, f.dir.path(), "one", 2);
    assert_ne!(selected(&next).source, first.source);
    let mut blocked = receipt(2);
    blocked["team_blocked"] = json!(true);
    assert!(check(&f.store, f.dir.path(), "one", decode(&blocked)).is_err());
    let denied = f.all();
    assert!(selected(&denied).paused && unverified(selected(&denied)));
    assert!(
        denied
            .paths
            .iter()
            .filter(|p| p.service_id == "two")
            .all(|p| p.source_verified && !p.paused)
    );
}
