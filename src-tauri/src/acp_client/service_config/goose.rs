//! The verified official Goose OpenAI route can talk only to its Farfold relay.
use std::{collections::HashMap, path::Path};

use agent_client_protocol::{Agent, ConnectionTo};
use serde_json::{Value, json};

use super::{ServiceCapability, goose_relay::Relay};
use crate::{
    acp_client::{handshake::Handshake, session_tools::Availability},
    file_access::{open_directory, open_relative, stamp},
    installations::Installation,
    managed_paths::{Layout, recorded_root},
    meta_store::{AgentRow, MetaStore},
    shell_env::EnvNames,
};

pub(in crate::acp_client) const AGENT_ID: &str = "registry:goose";
pub(in crate::acp_client) const PROVIDER_OPTION: &str = "provider";
pub(in crate::acp_client) const UNAVAILABLE: &str =
    "当前 Goose 程序未确认可使用已存 API，可继续沿用已有设置";
pub(in crate::acp_client) const PROVIDER_CHANGED: &str =
    "Goose 未确认使用所选 API 的提供方，请检查设置后重试";
// Only these official packages have a reviewed saved-service route.
// Ordinary registry installation, connection and login remain independent.
#[derive(Clone, Copy)]
enum Package {
    MacArm,
    WindowsX64,
}

impl Package {
    fn current() -> Option<Self> {
        if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
            Some(Self::MacArm)
        } else if cfg!(all(windows, target_arch = "x86_64")) {
            Some(Self::WindowsX64)
        } else {
            None
        }
    }

    fn provider_type(self, version: &str) -> Option<&'static str> {
        match (self, version) {
            (Self::MacArm, "1.59.1") => Some("Preferred"),
            (Self::MacArm | Self::WindowsX64, "1.64.0") => Some("Builtin"),
            _ => None,
        }
    }

    fn binary(self) -> std::path::PathBuf {
        match self {
            Self::MacArm => "goose".into(),
            Self::WindowsX64 => Path::new("goose-package").join("goose.exe"),
        }
    }

    fn eligible(self, row: &AgentRow) -> bool {
        let Some(version) = row.version.as_deref() else {
            return false;
        };
        registered(row)
            && row.args == ["acp"]
            && self.provider_type(version).is_some()
            && row.handshake.as_ref().is_some_and(|h| {
                h["agentInfo"]["name"] == "goose" && h["agentInfo"]["version"] == version
            })
    }

    fn installation(self, row: &AgentRow, store: &MetaStore, data: &Path) -> Option<()> {
        let entries: Vec<Installation> =
            serde_json::from_value(store.get_setting("installations.v1").ok()??).ok()?;
        let mut exact = entries.iter().filter(|entry| {
            entry.agent_id == row.id && entry.command == row.command && entry.args == row.args
        });
        let entry = exact.next()?;
        if exact.next().is_some()
            || entry.source != "managed"
            || entry.program_only
            || entry.version != row.version
            || entry.node_launch.is_some()
            || entry.release.is_some()
        {
            return None;
        }
        let root = recorded_root(
            data,
            &row.id,
            Path::new(entry.managed_root.as_deref()?),
            Layout::Agent,
            false,
        )?;
        let relative = self.binary();
        let command = root.join(&relative);
        if command.as_os_str() != Path::new(&row.command).as_os_str()
            || command.canonicalize().ok()?.as_os_str() != command.as_os_str()
        {
            return None;
        }
        let directory = open_directory(&root).ok()?;
        let file = open_relative(&directory, &relative).ok()?;
        let info = stamp(&file).ok()?;
        (info.regular && info.links == 1).then_some(())
    }
}

pub(in crate::acp_client) fn registered(row: &AgentRow) -> bool {
    row.source == "registry" && row.id == AGENT_ID
}

pub(in crate::acp_client) fn verified(row: &AgentRow, store: &MetaStore, data: &Path) -> bool {
    Package::current().is_some_and(|package| {
        package.eligible(row) && package.installation(row, store, data).is_some()
    })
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

pub(super) fn capability(row: &AgentRow) -> ServiceCapability {
    if !Package::current().is_some_and(|package| package.eligible(row)) {
        return unavailable();
    }
    ServiceCapability {
        api_types: vec!["chat-completions"],
        validated_api_types: vec![],
        selection_scope: "connection",
        unavailable_reason: None,
        endpoint_rules: vec![],
    }
}

// A custom provider can replace a registry entry with the same ID.
// Check this process before opening any session. The inventory reads its
// local snapshot, never the model refresh method. Discard all other fields.
fn builtin(response: &Value, expected: &str) -> bool {
    let Some([entry]) = response["entries"].as_array().map(Vec::as_slice) else {
        return false;
    };
    entry["providerId"] == "openai" && entry["providerType"] == expected && entry["acp"] == false
}

pub(in crate::acp_client) async fn verify_runtime(
    cx: &ConnectionTo<Agent>,
    availability: &Availability,
    version: &str,
    handshake: &Handshake,
) -> bool {
    let Some(expected) = Package::current().and_then(|p| p.provider_type(version)) else {
        return false;
    };
    if !handshake
        .typed
        .agent_info
        .as_ref()
        .is_some_and(|info| info.name == "goose" && info.version == version)
    {
        return false;
    }
    let Ok((wire, observed)) = availability.send_raw(
        cx,
        "_goose/unstable/providers/list",
        json!({"providerIds":["openai"]}),
    ) else {
        return false;
    };
    let reply = wire.await;
    availability.clear(&observed);
    observed.load(std::sync::atomic::Ordering::SeqCst)
        && reply.is_ok_and(|value| builtin(&value, expected))
}

pub(in crate::acp_client) fn validate_provider(options: Option<&Value>) -> Result<(), String> {
    let entries = options.and_then(Value::as_array).ok_or(PROVIDER_CHANGED)?;
    let mut providers = entries
        .iter()
        .filter(|option| option["id"] == PROVIDER_OPTION);
    match providers.next() {
        Some(option)
            if providers.next().is_none()
                && option["type"] == "select"
                && option["currentValue"] == "openai" =>
        {
            Ok(())
        }
        _ => Err(PROVIDER_CHANGED.into()),
    }
}

pub(in crate::acp_client) fn prepare_environment(
    environment: &mut HashMap<String, String>,
    relay: &Relay,
    model: &str,
) -> Result<(), String> {
    prepare(
        environment,
        EnvNames::current(),
        relay.base_url(),
        relay.token(),
        model,
    )
}

fn prepare(
    environment: &mut HashMap<String, String>,
    names: EnvNames,
    url: &str,
    token: &str,
    model: &str,
) -> Result<(), String> {
    // The peer receives only a scoped relay token. The selected upstream key
    // is owned by the relay, and the official env route cannot reuse old auth.
    let proxy = |key: &str| -> Result<Option<String>, String> {
        Ok(names
            .get(environment, key)?
            .cloned()
            .or_else(|| std::env::var(key).ok()))
    };
    let upper = proxy("NO_PROXY")?;
    let lower = proxy("no_proxy")?;
    let local = |value: Option<&String>| match value.filter(|value| !value.is_empty()) {
        Some(value) => format!("{value},127.0.0.1"),
        None => "127.0.0.1".to_owned(),
    };
    names.extend(
        environment,
        [
            ("GOOSE_PROVIDER".into(), "openai".into()),
            ("GOOSE_MODEL".into(), model.into()),
            ("OPENAI_HOST".into(), url.into()),
            ("OPENAI_BASE_URL".into(), url.into()),
            ("OPENAI_BASE_PATH".into(), "chat/completions".into()),
            ("OPENAI_API_KEY".into(), token.into()),
            ("OPENAI_CUSTOM_HEADERS".into(), String::new()),
            ("OPENAI_ORGANIZATION".into(), String::new()),
            ("OPENAI_PROJECT".into(), String::new()),
            ("NO_PROXY".into(), local(upper.as_ref().or(lower.as_ref()))),
            ("no_proxy".into(), local(lower.as_ref().or(upper.as_ref()))),
        ],
    );
    Ok(())
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod provider_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_matching_model_does_not_substitute_for_the_exact_provider() {
        for actual in [
            Value::Null,
            json!([]),
            json!([
                {"id":"model", "category":"model", "currentValue":"fixture"},
                {"id":"provider", "type":"select", "currentValue":"openrouter"}
            ]),
            json!([
                {"id":"provider", "type":"select", "currentValue":"openai"},
                {"id":"provider", "type":"select", "currentValue":"openai"}
            ]),
        ] {
            assert!(validate_provider(Some(&actual)).is_err());
        }
        assert!(
            validate_provider(Some(&json!([
                {"id":"provider", "type":"select", "currentValue":"openai"}
            ])))
            .is_ok()
        );
    }
}
