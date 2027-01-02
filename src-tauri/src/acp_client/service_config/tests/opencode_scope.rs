//! Only synthetic inline documents. Never open user or project settings.
use super::*;

fn compile_with(selected: &ServiceSnapshot, config: Value) -> Result<Value, String> {
    let inherited = HashMap::from([("OPENCODE_CONFIG_CONTENT".into(), config.to_string())]);
    let original = inherited.clone();
    let launch = local_config(&agent("opencode"), selected, &inherited);
    assert_eq!(inherited, original);
    let env: HashMap<_, _> = launch?.env_overrides.into_iter().collect();
    let content = &env["OPENCODE_CONFIG_CONTENT"];
    assert!(!content.contains(&selected.secret));
    Ok(serde_json::from_str(content).unwrap())
}

#[test]
fn opencode_private_connections_bound_user_and_background_choices() {
    let selected = service("chat-completions");
    let id = provider_id(&selected.identity);
    let inherited = json!({
         "permission":{"edit":"ask"},"plugins":["-extra"],
         "disabled_providers":["elsewhere"],"enabled_providers":["elsewhere",id],
         "agent":{"title":{"model":"elsewhere/another"}},
         "agents":{"summary":{"model":"other/secret"}},
         "compaction":{"prune":true,"auto":true,"background":true},
         "warming":true, "automations":true
    });
    let merged = compile_with(&selected, inherited).unwrap();
    assert_eq!(merged["enabled_providers"], json!([id]));
    assert_eq!(merged["disabled_providers"], json!(["elsewhere"]));
    assert_eq!(merged["permission"]["edit"], "ask");
    assert_eq!(
        merged["plugins"],
        json!(["-extra", "-opencode.warming", {
            "package": local().2,
            "options": {"proof":"ff-foreground-example","url":format!("{}/chat/completions",LOCAL.0),"providerID":id}
        }])
    );
    for field in ["warming", "automations"] {
        assert_eq!(merged[field], false, "{field}");
    }
    for key in ["title", "summary", "compaction"] {
        assert_eq!(merged["agents"][key]["disabled"], true);
    }
    assert_eq!(
        merged["compaction"],
        json!({"prune":true,"auto":false,"background":false})
    );
    assert_eq!(
        merged["policies"],
        json!([
            {"action":"integration.use","resource":"*","effect":"deny"},
            {"action":"integration.use","resource":id,"effect":"allow"},
        ])
    );
    assert_eq!(compile_with(&selected, merged.clone()).unwrap(), merged);
}

#[test]
fn opencode_never_weakens_source_restrictions_or_lends_the_selected_environment_key() {
    let selected = service("responses");
    let id = provider_id(&selected.identity);
    let ref_name = format!(
        "{{env:FARFOLD_SERVICE_KEY_{}}}",
        provider_suffix(&selected.identity).to_uppercase()
    );
    for conflict in [
        json!({"enabled_providers":["another"]}),
        json!({"disabled_providers":[id]}),
        json!({"providers":{(id.clone()):{"settings":{"baseURL":"https://elsewhere.test"}}}}),
        json!({"policies":[{"action":"provider.use","effect":"allow","resource":"another"}]}),
        json!({"experimental":{"policies":[{"action":"integration.use","effect":"deny","resource":id}]}}),
        json!({"provider":{"another":{"options":{"apiKey":ref_name}}}}),
        json!({"provider":{"{env:OTHER}":{}}}),
        json!({"providers":{"{file:config}":{}}}),
        json!({"agents":{"build":{"model":"another/model"}}}),
        json!({"agent":{"task":{"model":"another/model"}}}),
        json!({"agent":{"build":{"options":{"service_tier":"priority"}}}}),
        json!({"agents":{"test":{"body":{"model":"another/model"}}}}),
        json!({"plugins":["unconfirmed-model-hook"]}),
        json!({"compaction":true}),
    ] {
        assert!(
            compile_with(&selected, conflict.clone()).is_err(),
            "{conflict}"
        );
    }
}

#[test]
fn opencode_interpolation_and_variant_suffixes_cannot_redirect_a_selection() {
    for model in [
        "another#fast",
        "{env:MODEL}",
        "{file:elsewhere}",
        "__proto__",
        "a\\b",
        "/empty",
    ] {
        let mut selected = service("chat-completions");
        selected.models.push(model.into());
        assert!(compile_with(&selected, json!({})).is_err(), "{model}");
    }
    for key in ["synthetic\"override", "synthetic\\path", "synthetic\nother"] {
        let mut selected = service("responses");
        selected.secret = key.into();
        assert!(compile_with(&selected, json!({})).is_err());
    }
    let mut selected = service("chat-completions");
    selected.identity.model = "owner/model:free".into();
    selected.models = vec![selected.identity.model.clone()];
    let cfg = compile_with(&selected, json!({})).unwrap();
    assert!(
        cfg["model"]
            .as_str()
            .unwrap()
            .ends_with("/owner/model:free")
    );
}

#[test]
fn direct_open_never_exposes_a_long_lived_credential_in_either_protocol() {
    for api in ["chat-completions", "responses", "messages"] {
        let selected = service(api);
        let inherited = HashMap::new();
        let row = agent("opencode");
        assert!(
            super::super::compile(&row, &selected, &inherited).is_err(),
            "{api}"
        );
    }
}

#[test]
fn a_protocol_without_private_delivery_is_not_an_open_or_recovery_candidate() {
    for source in ["registry", "discovered"] {
        let mut row = agent("opencode");
        row.source = source.into();
        let capability = capability(&row);
        assert!(!capability.api_types.contains(&"messages"));
        assert!(capability.validated_api_types.is_empty());
    }
}

#[test]
fn local_credentials_do_not_cross_inherited_proxies_or_shadow_existing_keys() {
    let row = agent("opencode");
    let selected = service("chat-completions");
    let mut inherited = HashMap::from([
        ("no_proxy".into(), "example.test".into()),
        ("NO_PROXY".into(), "sample.test".into()),
    ]);
    use crate::shell_env::EnvNames;
    let config = compile_with_names(
        &row,
        &selected,
        &inherited,
        EnvNames::CaseSensitive,
        Some(local()),
    )
    .unwrap();
    let env: HashMap<_, _> = config.env_overrides.into_iter().collect();
    assert_eq!(env["no_proxy"], "example.test,127.0.0.1");
    assert_eq!(env["NO_PROXY"], "sample.test,127.0.0.1");
    assert!(
        compile_with_names(
            &row,
            &selected,
            &inherited,
            EnvNames::Windows,
            Some(local())
        )
        .is_err()
    );
    inherited.clear();
    inherited.insert(
        "OTHER_SETTING".into(),
        format!("access {}", selected.secret),
    );
    assert!(local_config(&row, &selected, &inherited).is_err());
}
