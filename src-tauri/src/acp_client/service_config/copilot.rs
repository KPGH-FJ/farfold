//! Connection-scoped Copilot CLI BYOK through its documented provider environment.
//! Source: https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server
//! The registered 1.0.112 package and its official runtime updates were
//! exercised with synthetic services. Keep each runtime's verified formats.
use std::{collections::HashMap, ffi::OsString, path::Path};

use crate::{
    credentials::ServiceSnapshot,
    meta_store::{AgentRow, MetaStore},
};

use super::{LaunchConfig, ServiceCapability, ServiceEndpointRule};
use crate::acp_client::{auth_route, handshake::Handshake};

pub(in crate::acp_client) const UNAVAILABLE: &str =
    "当前 GitHub Copilot 程序的 API 配置尚不可用，可继续使用已有设置";
pub(in crate::acp_client) const AGENT_ID: &str = "registry:github-copilot-cli";
const MESSAGES_ENDPOINT: ServiceEndpointRule = ServiceEndpointRule {
    api_type: "messages",
    required_path_suffix: "/v1",
    allowed_exact_endpoints: &["https://api.anthropic.com"],
};

pub(in crate::acp_client) fn registered(agent: &AgentRow) -> bool {
    agent.source == "registry" && agent.id == AGENT_ID
}

// The SDK prefixes the raw wire model with the exact service identity.
// Matching only the suffix would accept a different saved service.
pub(in crate::acp_client) fn registered_text_model(
    identity: &crate::credentials::ServiceIdentity,
) -> String {
    format!(
        "farfold-{}/{}",
        super::provider_suffix(identity),
        identity.model
    )
}

fn reviewed_api_types(name: Option<&str>, version: Option<&str>) -> &'static [&'static str] {
    if name != Some("Copilot") {
        return &[];
    }
    match version {
        Some("1.0.112" | "1.0.114") => &["chat-completions", "responses", "messages"],
        Some("1.0.115" | "1.0.117" | "1.0.118" | "1.0.119") => &["chat-completions", "responses"],
        _ => &[],
    }
}

fn registered_api_types(agent: &AgentRow) -> &'static [&'static str] {
    if !cfg!(all(target_os = "macos", target_arch = "aarch64"))
        || !registered(agent)
        || agent.version.as_deref() != Some("1.0.112")
    {
        return &[];
    }
    let reported = agent
        .handshake
        .as_ref()
        .and_then(|value| value.get("agentInfo"));
    reviewed_api_types(
        reported
            .and_then(|info| info.get("name"))
            .and_then(|value| value.as_str()),
        reported
            .and_then(|info| info.get("version"))
            .and_then(|value| value.as_str()),
    )
}

pub(in crate::acp_client) fn verified(agent: &AgentRow, store: &MetaStore, data: &Path) -> bool {
    !registered_api_types(agent).is_empty()
        && auth_route::verified_copilot_package(agent, store, data)
}

pub(in crate::acp_client) fn unavailable() -> ServiceCapability {
    ServiceCapability {
        api_types: vec![],
        validated_api_types: vec![],
        selection_scope: "connection",
        unavailable_reason: Some(UNAVAILABLE),
        endpoint_rules: vec![],
    }
}

pub(super) fn capability(agent: &AgentRow) -> ServiceCapability {
    let api_types = registered_api_types(agent);
    if api_types.is_empty() {
        return unavailable();
    }
    ServiceCapability {
        api_types: api_types.to_vec(),
        validated_api_types: api_types
            .iter()
            .copied()
            .filter(|api_type| *api_type == "chat-completions")
            .collect(),
        selection_scope: "connection",
        unavailable_reason: None,
        endpoint_rules: api_types
            .contains(&"messages")
            .then_some(MESSAGES_ENDPOINT)
            .into_iter()
            .collect(),
    }
}

// The endpoint rules are currently populated only by Copilot. Keep the
// predicate next to their declaration so authorization and the picker agree.
impl ServiceCapability {
    /// Apply the very same constraints exposed to the service picker. A model
    /// advertised by a service does not relax the selected adapter's rules.
    pub(crate) fn supports(&self, api_type: &str, endpoint: &str) -> bool {
        if !self.api_types.contains(&api_type) || self.unavailable_reason.is_some() {
            return false;
        }
        let Ok(endpoint) = crate::credentials::validate_endpoint(endpoint) else {
            return false;
        };
        let mut rules = self
            .endpoint_rules
            .iter()
            .filter(|r| r.api_type == api_type)
            .peekable();
        rules.peek().is_none()
            || rules.any(|rule| {
                (rule.required_path_suffix.starts_with('/')
                    && endpoint.ends_with(rule.required_path_suffix))
                    || rule.allowed_exact_endpoints.contains(&endpoint.as_str())
            })
    }
}

pub(in crate::acp_client) fn launched_api_type(
    environment: &HashMap<String, String>,
) -> Option<&'static str> {
    match (
        environment.get("COPILOT_PROVIDER_TYPE").map(String::as_str),
        environment
            .get("COPILOT_PROVIDER_WIRE_API")
            .map(String::as_str),
    ) {
        (Some("openai"), Some("completions")) => Some("chat-completions"),
        (Some("openai"), Some("responses")) => Some("responses"),
        (Some("anthropic"), Some("completions")) => Some("messages"),
        _ => None,
    }
}

pub(in crate::acp_client) fn verify_runtime(
    handshake: &Handshake,
    api_type: Option<&str>,
) -> Result<(), String> {
    let info = handshake.typed.agent_info.as_ref();
    let types = reviewed_api_types(
        info.map(|value| value.name.as_str()),
        info.map(|value| value.version.as_str()),
    );
    if api_type.is_some_and(|api_type| types.contains(&api_type)) {
        Ok(())
    } else {
        Err(UNAVAILABLE.into())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in crate::acp_client) enum ByokOutcomeCheck {
    Responses,
    ChatCompletions,
}

pub(in crate::acp_client) fn byok_outcome_check(
    handshake: &Handshake,
    api_type: Option<&str>,
) -> Option<ByokOutcomeCheck> {
    let info = handshake.typed.agent_info.as_ref()?;
    match (info.name.as_str(), info.version.as_str(), api_type) {
        ("Copilot", "1.0.117" | "1.0.118" | "1.0.119", Some("responses")) => {
            Some(ByokOutcomeCheck::Responses)
        }
        ("Copilot", "1.0.117" | "1.0.118" | "1.0.119", Some("chat-completions")) => {
            Some(ByokOutcomeCheck::ChatCompletions)
        }
        _ => None,
    }
}

/// Verified Copilot BYOK routes can emit diagnostics as assistant text and
/// return `end_turn` without a model result. Retain only the live wire shape.
#[derive(Default)]
pub(in crate::acp_client) enum ByokOutcome {
    #[default]
    Empty,
    Retrying,
    DiagnosticsOnly,
    Other,
}

impl ByokOutcome {
    pub(in crate::acp_client) fn observe(
        &mut self,
        check: ByokOutcomeCheck,
        update: &serde_json::Value,
    ) {
        match update
            .get("sessionUpdate")
            .and_then(serde_json::Value::as_str)
        {
            Some(
                "available_commands_update"
                | "config_option_update"
                | "session_info_update"
                | "usage_update",
            ) => {}
            Some("agent_message_chunk")
                if update.get("messageId").is_none() && update.get("_meta").is_none() =>
            {
                let content = &update["content"];
                let text = content["text"]
                    .as_str()
                    .filter(|_| content["type"] == "text");
                *self = match (&*self, text) {
                    (Self::Empty, Some(text))
                        if check == ByokOutcomeCheck::ChatCompletions
                            && text.strip_prefix("Error: 400 ").is_some_and(|detail| {
                                !detail.trim().is_empty() && !detail.contains(['\r', '\n'])
                            }) =>
                    {
                        // This untagged frame is ambiguous until the terminal
                        // reply. Keep it unknown if no model result follows.
                        Self::DiagnosticsOnly
                    }
                    (
                        Self::Empty | Self::Retrying,
                        Some(
                            "Info: Request failed due to a transient API error. Retrying..."
                            | "Info: Response was interrupted due to a server error. Retrying...",
                        ),
                    ) => Self::Retrying,
                    (Self::Retrying, Some(text))
                        if (text.starts_with(
                            "Error: Failed to get response from the AI model; retried ",
                        ) && text.contains(" seconds) Last error: "))
                            || provider_authentication_diagnostic(text) =>
                    {
                        Self::DiagnosticsOnly
                    }
                    _ => Self::Other,
                };
            }
            _ => *self = Self::Other,
        }
    }

    pub(in crate::acp_client) fn unconfirmed(&self, response: &serde_json::Value) -> bool {
        matches!(self, Self::DiagnosticsOnly)
            && response["stopReason"] == "end_turn"
            && response.as_object().is_some_and(|object| object.len() == 1)
    }
}

fn provider_authentication_diagnostic(text: &str) -> bool {
    let endpoint = text
        .strip_prefix("Error: Authentication failed with provider at ")
        .and_then(|tail| {
            tail.strip_suffix(
                " (HTTP 401).\n  Check your COPILOT_PROVIDER_API_KEY, COPILOT_PROVIDER_API_KEY_COMMAND, or COPILOT_PROVIDER_BEARER_TOKEN.",
            )
        });
    endpoint
        .and_then(|endpoint| reqwest::Url::parse(endpoint).ok())
        .is_some_and(|url| matches!(url.scheme(), "http" | "https") && url.has_host())
}

pub(in crate::acp_client) fn require_explicit_model(model: &str) -> Result<(), String> {
    if model.trim().eq_ignore_ascii_case("auto") {
        return Err("请为 GitHub Copilot 的此项 API 选择一个具体模型".into());
    }
    Ok(())
}

pub(super) fn compile(
    service: &ServiceSnapshot,
    inherited: &HashMap<String, String>,
) -> Result<LaunchConfig, String> {
    if has_launch_conflict(inherited, std::env::vars_os()) {
        return Err("所选 API 与已有 GitHub Copilot 环境设置冲突，请检查后重试".into());
    }
    let mut endpoint = crate::credentials::validate_endpoint(&service.endpoint)?;
    let (provider_type, wire_api) = match service.api_type.as_str() {
        "chat-completions" => ("openai", "completions"),
        "responses" => ("openai", "responses"),
        "messages" => {
            let request_base = crate::api_endpoint::base_url(&endpoint, "messages")?;
            // Copilot appends /v1/messages itself. Keep the request path of
            // this saved service exact, including repeated prefix segments.
            endpoint = request_base
                .strip_suffix(MESSAGES_ENDPOINT.required_path_suffix)
                .ok_or("GitHub Copilot 需要以 /v1 结尾的 Messages 基础地址")?
                .to_owned();
            ("anthropic", "completions")
        }
        _ => return Err("这个 Agent 不支持所选 API 接口，请选择兼容的配置".into()),
    };
    let model = service.identity.model.clone();
    require_explicit_model(&model)?;
    Ok(LaunchConfig {
        // Explicitly choose the tested legacy environment route for this
        // process. A /dev/null provider list is empty and needs no config file.
        env_overrides: vec![
            ("COPILOT_PROVIDERS_CONFIG".into(), "/dev/null".into()),
            ("COPILOT_PROVIDER_BASE_URL".into(), endpoint),
            ("COPILOT_PROVIDER_TYPE".into(), provider_type.into()),
            ("COPILOT_PROVIDER_WIRE_API".into(), wire_api.into()),
            ("COPILOT_PROVIDER_API_KEY".into(), service.secret.clone()),
            ("COPILOT_MODEL".into(), model.clone()),
        ],
        delivery: None,
        model_id: model,
    })
}

fn conflicts(name: &str, disables_tls: bool) -> bool {
    name.starts_with("COPILOT_PROVIDER_")
        || matches!(
            name,
            "COPILOT_PROVIDERS_CONFIG" | "NODE_OPTIONS" | "NODE_PATH" | "DYLD_INSERT_LIBRARIES"
        )
        || (name == "NODE_TLS_REJECT_UNAUTHORIZED" && disables_tls)
}

fn has_launch_conflict(
    explicit: &HashMap<String, String>,
    parent: impl Iterator<Item = (OsString, OsString)>,
) -> bool {
    explicit
        .iter()
        .any(|(name, value)| conflicts(name, value == "0"))
        // Command inherits parent entries that the login-shell snapshot and
        // Agent overrides did not supply.
        || parent
            .filter_map(|(name, value)| Some((name.into_string().ok()?, value)))
            .any(|(name, value)| !explicit.contains_key(&name) && conflicts(&name, value == "0"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::credentials::ServiceIdentity;
    use serde_json::json;

    fn row(runtime: &str) -> AgentRow {
        AgentRow {
            id: "registry:github-copilot-cli".into(),
            source: "registry".into(),
            name: "Fixture".into(),
            command: "/fixture/bin/node".into(),
            args: vec!["/fixture/npm-loader.js".into(), "--acp".into()],
            env: vec![],
            version: Some("1.0.112".into()),
            handshake: Some(json!({"agentInfo":{"name":"Copilot","version":runtime}})),
            created_at: 0,
            updated_at: 0,
        }
    }

    fn snapshot() -> ServiceSnapshot {
        ServiceSnapshot {
            identity: ServiceIdentity {
                id: "service".into(),
                fingerprint: "fixture".into(),
                model: "fixture-model".into(),
            },
            endpoint: "https://fixture.test/prefix/v1".into(),
            api_type: "chat-completions".into(),
            models: vec!["fixture-model".into()],
            secret: "synthetic-key".into(),
            connection_revision: "revision".into(),
        }
    }

    #[test]
    fn checks_parent_variables_omitted_by_the_login_shell() {
        let fixtures = [
            ("NODE_OPTIONS", "sentinel"),
            ("COPILOT_PROVIDER_API_KEY_COMMAND", "sentinel"),
            ("NODE_TLS_REJECT_UNAUTHORIZED", "0"),
        ];
        for (name, value) in fixtures {
            let explicit = HashMap::from([("PATH".to_owned(), "/usr/bin".to_owned())]);
            assert!(has_launch_conflict(
                &explicit,
                [(name.into(), value.into())].into_iter()
            ));
        }
        let explicit = HashMap::from([("NODE_TLS_REJECT_UNAUTHORIZED".to_owned(), "1".to_owned())]);
        assert!(!has_launch_conflict(
            &explicit,
            [("NODE_TLS_REJECT_UNAUTHORIZED".into(), "0".into())].into_iter()
        ));
    }

    #[test]
    fn offers_only_the_reviewed_platform_program_and_reported_runtime() {
        for version in ["1.0.112", "1.0.114"] {
            let agent = row(version);
            let capability = super::super::capability(&agent);
            if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
                assert_eq!(
                    capability.api_types,
                    ["chat-completions", "responses", "messages"]
                );
                assert_eq!(capability.validated_api_types, ["chat-completions"]);
                assert_eq!(
                    serde_json::to_value(&capability).unwrap()["endpointRules"],
                    json!([{
                        "apiType":"messages",
                        "requiredPathSuffix":"/v1",
                        "allowedExactEndpoints":["https://api.anthropic.com"]
                    }])
                );
            } else {
                assert!(capability.api_types.is_empty());
                assert!(capability.validated_api_types.is_empty());
            }
        }
        let narrowed = super::super::capability(&row("1.0.115"));
        if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
            assert_eq!(narrowed.api_types, ["chat-completions", "responses"]);
            assert_eq!(narrowed.validated_api_types, ["chat-completions"]);
            assert!(narrowed.endpoint_rules.is_empty());
        } else {
            assert!(narrowed.api_types.is_empty());
        }
        for version in ["1.0.117", "1.0.118", "1.0.119"] {
            let capability = super::super::capability(&row(version));
            if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
                assert_eq!(capability.api_types, ["chat-completions", "responses"]);
                assert_eq!(capability.validated_api_types, ["chat-completions"]);
            } else {
                assert!(capability.api_types.is_empty());
                assert!(capability.validated_api_types.is_empty());
            }
            assert!(capability.endpoint_rules.is_empty());
        }
        let mut agent = row("1.0.116");
        assert!(super::super::capability(&agent).api_types.is_empty());
        agent.handshake = None;
        assert!(super::super::capability(&agent).api_types.is_empty());
        agent = row("1.0.114");
        agent.source = "custom".into();
        assert!(super::super::capability(&agent).api_types.is_empty());
    }

    #[test]
    fn actual_runtime_needs_the_matching_identity_before_ready() {
        for (name, version, api_type, is_reviewed) in [
            ("Copilot", "1.0.112", "messages", true),
            ("Copilot", "1.0.114", "messages", true),
            ("Copilot", "1.0.115", "responses", true),
            ("Copilot", "1.0.115", "chat-completions", true),
            ("Copilot", "1.0.115", "messages", false),
            ("Copilot", "1.0.116", "responses", false),
            ("Copilot", "1.0.117", "responses", true),
            ("Copilot", "1.0.117", "chat-completions", true),
            ("Copilot", "1.0.117", "messages", false),
            ("Copilot", "1.0.118", "responses", true),
            ("Copilot", "1.0.118", "chat-completions", true),
            ("Copilot", "1.0.118", "messages", false),
            ("Copilot", "1.0.119", "responses", true),
            ("Copilot", "1.0.119", "chat-completions", true),
            ("Copilot", "1.0.119", "messages", false),
            ("Copilot", "1.0.120", "responses", false),
            ("Other", "1.0.115", "responses", false),
            ("Other", "1.0.117", "responses", false),
            ("Other", "1.0.118", "responses", false),
        ] {
            let handshake = Handshake::decode(json!({
                "protocolVersion":1,
                "agentInfo":{"name":name,"version":version}
            }))
            .unwrap();
            assert_eq!(
                verify_runtime(&handshake, Some(api_type)).is_ok(),
                is_reviewed
            );
            assert!(verify_runtime(&handshake, None).is_err());
            assert_eq!(
                byok_outcome_check(&handshake, Some(api_type)).is_some(),
                is_reviewed && matches!(version, "1.0.117" | "1.0.118" | "1.0.119")
            );
        }
    }

    #[test]
    fn byok_authentication_diagnostics_are_not_model_success() {
        let retry = json!({
            "sessionUpdate":"agent_message_chunk",
            "content":{"type":"text","text":"Info: Request failed due to a transient API error. Retrying..."}
        });
        let terminal = json!({
            "sessionUpdate":"agent_message_chunk",
            "content":{"type":"text","text":"Error: Authentication failed with provider at https://fixture.test/prefix/v1 (HTTP 401).\n  Check your COPILOT_PROVIDER_API_KEY, COPILOT_PROVIDER_API_KEY_COMMAND, or COPILOT_PROVIDER_BEARER_TOKEN."}
        });
        let complete = json!({"stopReason":"end_turn"});

        let mut outcome = ByokOutcome::default();
        outcome.observe(ByokOutcomeCheck::Responses, &retry);
        outcome.observe(ByokOutcomeCheck::Responses, &terminal);
        assert!(outcome.unconfirmed(&complete));
        assert!(!outcome.unconfirmed(&json!({"stopReason":"end_turn","usage":{"totalTokens":5}})));

        let mut outcome = ByokOutcome::default();
        outcome.observe(ByokOutcomeCheck::Responses, &terminal);
        assert!(!outcome.unconfirmed(&complete));

        let mut attributed = terminal;
        attributed["messageId"] = json!("fixture-model-message");
        let mut outcome = ByokOutcome::default();
        outcome.observe(ByokOutcomeCheck::Responses, &retry);
        outcome.observe(ByokOutcomeCheck::Responses, &attributed);
        assert!(!outcome.unconfirmed(&complete));
    }

    #[test]
    fn only_unattributed_chat_bad_request_followed_by_a_bare_end_is_unknown() {
        let diagnostic = json!({
            "sessionUpdate":"agent_message_chunk",
            "content":{"type":"text","text":"Error: 400 rejected test input"}
        });
        let complete = json!({"stopReason":"end_turn"});
        let mut outcome = ByokOutcome::default();
        outcome.observe(ByokOutcomeCheck::ChatCompletions, &diagnostic);
        assert!(outcome.unconfirmed(&complete));
        assert!(!outcome.unconfirmed(&json!({"stopReason":"end_turn","usage":{"totalTokens":5}})));

        let mut attributed = diagnostic.clone();
        attributed["messageId"] = json!("fixture-model-message");
        outcome.observe(ByokOutcomeCheck::ChatCompletions, &attributed);
        assert!(!outcome.unconfirmed(&complete));

        let mut outcome = ByokOutcome::default();
        outcome.observe(ByokOutcomeCheck::ChatCompletions, &attributed);
        assert!(!outcome.unconfirmed(&complete));

        let mut outcome = ByokOutcome::default();
        outcome.observe(ByokOutcomeCheck::Responses, &diagnostic);
        assert!(!outcome.unconfirmed(&complete));
    }

    #[test]
    fn delivers_the_selected_https_api_only_to_the_connection_environment() {
        let selected = snapshot();
        let inherited = HashMap::from([
            ("COPILOT_MODEL".into(), "original-model".into()),
            ("COPILOT_HOME".into(), "/original/profile".into()),
            ("COPILOT_OFFLINE".into(), "false".into()),
        ]);
        let config = compile(&selected, &inherited).unwrap();
        assert_eq!(config.model_id, selected.identity.model);
        assert!(config.delivery.is_none());
        let additions: HashMap<_, _> = config.env_overrides.into_iter().collect();
        assert_eq!(additions["COPILOT_MODEL"], selected.identity.model);
        assert_eq!(additions["COPILOT_PROVIDER_BASE_URL"], selected.endpoint);
        assert_eq!(additions["COPILOT_PROVIDER_API_KEY"], selected.secret);
        assert_eq!(additions["COPILOT_PROVIDER_TYPE"], "openai");
        assert_eq!(additions["COPILOT_PROVIDER_WIRE_API"], "completions");
        assert_eq!(additions["COPILOT_PROVIDERS_CONFIG"], "/dev/null");
        assert_eq!(launched_api_type(&additions), Some("chat-completions"));
        assert_eq!(additions.len(), 6);
        assert_eq!(inherited["COPILOT_MODEL"], "original-model");
    }

    #[test]
    fn rejects_existing_router_sources_and_insecure_delivery() {
        let selected = snapshot();
        for key in [
            "COPILOT_PROVIDERS_CONFIG",
            "COPILOT_PROVIDER_API_KEY_COMMAND",
            "COPILOT_PROVIDER_GHES_HOST",
            "COPILOT_PROVIDER_BEARER_TOKEN",
            "COPILOT_PROVIDER_HEADERS",
            "COPILOT_PROVIDER_WIRE_MODEL",
            "COPILOT_PROVIDER_WIRE_API",
            "NODE_OPTIONS",
            "NODE_PATH",
            "DYLD_INSERT_LIBRARIES",
            "NODE_TLS_REJECT_UNAUTHORIZED",
        ] {
            let inherited = HashMap::from([(key.into(), "0".into())]);
            let error = compile(&selected, &inherited).err().unwrap();
            assert!(!error.contains(&selected.secret));
            assert!(error.contains("冲突"));
        }
        let mut insecure = selected;
        for endpoint in [
            "http://localhost:10002/v1",
            "https://user:secret@example.test",
        ] {
            insecure.endpoint = endpoint.into();
            assert!(compile(&insecure, &HashMap::new()).is_err());
        }
    }

    #[test]
    fn a_reserved_auto_choice_cannot_stand_in_for_the_api_model() {
        let mut selected = snapshot();
        selected.identity.model = "Auto".into();
        selected.models = vec![selected.identity.model.clone()];
        assert!(compile(&selected, &HashMap::new()).is_err());
        assert!(require_explicit_model("org/auto").is_ok());
    }

    #[test]
    fn responses_use_the_validated_base_without_messages_path_changes() {
        let mut selected = snapshot();
        selected.api_type = "responses".into();
        for endpoint in [
            "https://fixture.test/prefix",
            "https://fixture.test/prefix/v1",
        ] {
            selected.endpoint = endpoint.into();
            let config = compile(&selected, &HashMap::new()).unwrap();
            let additions: HashMap<_, _> = config.env_overrides.into_iter().collect();
            assert_eq!(additions["COPILOT_PROVIDER_BASE_URL"], endpoint);
            assert_eq!(additions["COPILOT_PROVIDER_TYPE"], "openai");
            assert_eq!(additions["COPILOT_PROVIDER_WIRE_API"], "responses");
            assert_eq!(launched_api_type(&additions), Some("responses"));
        }
    }

    #[test]
    fn messages_keep_the_same_request_path_as_a_direct_api_test() {
        let mut selected = snapshot();
        selected.api_type = "messages".into();
        for (saved, launch) in [
            ("https://api.anthropic.com", "https://api.anthropic.com"),
            (
                "https://API.antHropic.com:443/",
                "https://api.anthropic.com",
            ),
            (
                "https://fixture.test/prefix/v1/",
                "https://fixture.test/prefix",
            ),
            (
                "https://fixture.test:9443/prefix/v1",
                "https://fixture.test:9443/prefix",
            ),
            ("https://fixture.test/v1/v1", "https://fixture.test/v1"),
        ] {
            selected.endpoint = saved.into();
            let config = compile(&selected, &HashMap::new()).unwrap();
            let additions: HashMap<_, _> = config.env_overrides.into_iter().collect();
            assert_eq!(additions["COPILOT_PROVIDER_BASE_URL"], launch);
            assert_eq!(additions["COPILOT_PROVIDER_TYPE"], "anthropic");
            assert_eq!(additions["COPILOT_PROVIDER_WIRE_API"], "completions");
            assert_eq!(launched_api_type(&additions), Some("messages"));
            let base = crate::credentials::validate_endpoint(saved).unwrap();
            let base = crate::api_endpoint::base_url(&base, "messages").unwrap();
            assert_eq!(format!("{launch}/v1/messages"), format!("{base}/messages"));
        }
    }

    #[test]
    fn messages_reject_bases_that_would_change_the_request_path() {
        let mut selected = snapshot();
        selected.api_type = "messages".into();
        for endpoint in [
            "https://api.anthropic.com:9443",
            "https://api.anthropic.com/prefix",
            "https://fixture.test.v1",
            "https://fixture.test/prefix/v1/other",
            "https://fixture.test/prefix/v10",
            "https://fixture.test/prefix/v%31",
        ] {
            selected.endpoint = endpoint.into();
            assert!(compile(&selected, &HashMap::new()).is_err(), "{endpoint}");
        }
    }
}

#[cfg(test)]
mod resource_compatibility {
    use super::*;

    #[test]
    fn endpoint_rules_constrain_only_the_corresponding_format() {
        let mut capability = ServiceCapability {
            api_types: vec!["messages", "chat-completions"],
            validated_api_types: vec![],
            selection_scope: "connection",
            unavailable_reason: None,
            endpoint_rules: vec![ServiceEndpointRule {
                api_type: "messages",
                required_path_suffix: "/v1",
                allowed_exact_endpoints: &["https://api.anthropic.com"],
            }],
        };
        assert!(capability.supports("messages", "https://api.anthropic.com/"));
        assert!(capability.supports("messages", "https://service.test/prefix/v1/"));
        assert!(capability.supports("chat-completions", "https://service.test"));
        assert!(!capability.supports("responses", "https://service.test/v1"));
        for address in [
            "https://api.anthropic.com.test",
            "https://service.test/v11",
            "http://service.test/v1",
            "https://service.test/?key=/v1",
        ] {
            assert!(!capability.supports("messages", address));
        }
        capability.unavailable_reason = Some("unavailable");
        assert!(!capability.supports("messages", "https://service.test/v1"));
    }
}
