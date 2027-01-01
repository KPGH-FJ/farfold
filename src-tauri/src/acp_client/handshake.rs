//! Capture public authentication declarations before the SDK's v1 fallback
//! can erase unknown types. Only this connection owns executable declarations.
use agent_client_protocol::schema::v1::{ContentBlock, InitializeResponse};
use serde_json::{Value, json};
use std::collections::HashSet;

const INVALID: &str = "_farfoldInvalid";
const FORMAT: &str = "farfoldAuthFormat";
const MAX_METHODS: usize = 64;

// Intentionally neither Serialize nor Debug: terminal env/args are live only.
pub(crate) struct Handshake {
    pub(crate) typed: InitializeResponse,
    auth: Vec<Value>,
    pub(super) session_title_supported: bool,
    vibe_public_auth_offered: bool,
    image_transport_unsupported: bool,
}

/// The reviewed official ACP entry points for these packages advertise image
/// input but pass only text to the Cline session manager.
/// https://github.com/cline/cline/blob/cli-v3.0.76/apps/cli/src/acp/acpAgent.ts
pub(super) fn cline_text_only_image_package(
    row: &crate::meta_store::AgentRow,
) -> Option<&'static str> {
    use std::path::Path;

    if !super::session_config::registered_cline(row) {
        return None;
    }
    let command = Path::new(&row.command);
    let [loader, mode] = row.args.as_slice() else {
        return None;
    };
    let loader = Path::new(loader);
    if !command.is_absolute()
        || crate::process_platform::program_name(command).as_deref() != Some("node")
        || mode != "--acp"
        || !loader.is_absolute()
        || !loader.ends_with("node_modules/cline/bin/cline")
        || !loader.is_file()
        || loader.canonicalize().ok().as_deref() != Some(loader)
    {
        return None;
    }
    let package = loader.parent()?.parent()?;
    let raw = super::account_launch::text(&package.join("package.json"), package)?;
    let manifest: Value = serde_json::from_str(&raw).ok()?;
    if manifest.get("name")?.as_str()? != "cline"
        || manifest.pointer("/bin/cline")?.as_str()? != "./bin/cline"
    {
        return None;
    }
    let version = manifest.get("version")?.as_str()?;
    ["3.0.74", "3.0.76"]
        .into_iter()
        .find(|known| *known == version)
}

fn text(value: Option<&Value>, max: usize) -> Option<&str> {
    value?
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= max && !s.chars().any(char::is_control))
}

fn strings(value: &Value) -> bool {
    value.as_array().is_some_and(|values| {
        values.len() <= 64
            && values.iter().all(|v| {
                v.as_str()
                    .is_some_and(|s| s.len() <= 4096 && !s.contains('\0'))
            })
    })
}

pub(crate) fn environment(value: &Value) -> bool {
    value.as_object().is_some_and(|values| {
        values.len() <= 64
            && values.iter().all(|(name, v)| {
                name.len() <= 256
                    && crate::manual_auth::valid_env(name)
                    && v.as_str()
                        .is_some_and(|s| s.len() <= 16384 && !s.contains('\0'))
            })
    })
}

fn vars(value: Option<&Value>) -> Option<Value> {
    let values = value?.as_array()?;
    if values.is_empty() || values.len() > 64 {
        return None;
    }
    let mut seen = HashSet::new();
    values
        .iter()
        .map(|item| {
            let name = text(item.get("name"), 256)?;
            (crate::manual_auth::valid_env(name) && seen.insert(name)).then(|| json!({"name":name}))
        })
        .collect::<Option<Vec<_>>>()
        .map(Value::Array)
}

/// Keep only fields consumed by the existing verified legacy routes. A bad
/// route remains invalid; filtering it must never produce a runnable fallback.
fn metadata(raw: &Value, method: &mut Value) -> bool {
    let Some(raw) = raw.get("_meta") else {
        return true;
    };
    let Some(raw) = raw.as_object() else {
        return false;
    };
    let mut meta = serde_json::Map::new();
    if let Some(terminal) = raw.get("terminal-auth") {
        let Some(command) = text(terminal.get("command"), 4096) else {
            return false;
        };
        let mut kept = json!({"command":command});
        if let Some(args) = terminal.get("args") {
            if !strings(args) {
                return false;
            }
            kept["args"] = args.clone();
        }
        if let Some(label) = terminal.get("label") {
            if text(Some(label), 512).is_none() {
                return false;
            }
            kept["label"] = label.clone();
        }
        // Official legacy descriptors attach environment
        // overrides here. Preserve them only in this connection's live value;
        // public/cache snapshots deliberately exclude all execution fields.
        if let Some(env) = terminal.get("env") {
            if !environment(env) {
                return false;
            }
            kept["env"] = env.clone();
        }
        meta.insert("terminal-auth".into(), kept);
    }
    if let Some(kind) = raw.get("type") {
        let Some(kind) = text(Some(kind), 64) else {
            return false;
        };
        meta.insert("type".into(), kind.into());
        if let Some(args) = raw.get("args") {
            if !strings(args) {
                return false;
            }
            meta.insert("args".into(), args.clone());
        }
    }
    if let Some(key) = raw.get("api-key") {
        let Some(key) = key.as_object() else {
            return false;
        };
        let kept = if key.contains_key("env") {
            if key.contains_key("provider") {
                return false;
            }
            let Some(name) = text(key.get("env"), 256).filter(|s| crate::manual_auth::valid_env(s))
            else {
                return false;
            };
            json!({"env":name})
        } else {
            let Some(provider) =
                text(key.get("provider"), 256).filter(|provider| provider.trim() == *provider)
            else {
                return false;
            };
            // Only declaration identity survives; payloads never become cache
            // or execution configuration. Unknown providers remain unusable.
            json!({"provider":provider})
        };
        meta.insert("api-key".into(), kept);
    }
    if !meta.is_empty() {
        method["_meta"] = meta.into();
    }
    true
}

fn declaration(raw: &Value) -> Option<Value> {
    let id = text(raw.get("id"), 256)?;
    let name = text(raw.get("name"), 512)?;
    let mut method = json!({"id":id,"name":name});
    let kind = raw.get("type");
    if let Some(kind) = kind {
        method["type"] = text(Some(kind), 64).unwrap_or("unsupported").into();
    }
    if super::auth_route::declares_gateway(raw) {
        // A declaration can require gateway settings this client cannot supply.
        // Retain only its presence, even on an otherwise valid terminal method.
        method["_meta"] = json!({"gateway":true});
        return Some(method);
    }
    let kind = kind.and_then(Value::as_str);
    if kind == Some("env_var") {
        if let Some(vars) = vars(raw.get("vars")) {
            method["vars"] = vars;
        } else {
            method[INVALID] = true.into();
        }
        return Some(method);
    }
    if !matches!(kind, None | Some("agent" | "terminal"))
        || raw.get("type").is_some_and(|v| !v.is_string())
    {
        return Some(method);
    }
    if let Some(description) = text(raw.get("description"), 4096) {
        method["description"] = description.into();
    }
    let mut valid = true;
    if kind == Some("terminal") {
        if let Some(args) = raw.get("args") {
            valid &= strings(args);
            if valid {
                method["args"] = args.clone();
            }
        }
        // Standard terminal semantics take priority over every legacy extension.
    } else {
        valid &= metadata(raw, &mut method);
    }
    if let Some(env) = raw.get("env") {
        valid &= environment(env);
        if valid {
            method["env"] = env.clone();
        }
    }
    if !valid {
        method[INVALID] = true.into();
    }
    Some(method)
}

fn public_method(method: &Value) -> Value {
    let mut public = json!({"id":method["id"],"name":method["name"]});
    for key in ["type", "description", "vars", INVALID] {
        if let Some(value) = method.get(key) {
            public[key] = value.clone();
        }
    }
    if super::auth_route::declares_gateway(method) {
        public["_meta"] = json!({"gateway":true});
    }
    public
}

impl Handshake {
    pub(crate) fn decode(mut raw: Value) -> Result<Self, agent_client_protocol::Error> {
        let session_title_supported = raw
            .pointer("/agentCapabilities/sessionCapabilities/title")
            .is_some_and(Value::is_object);
        let methods = raw
            .as_object_mut()
            .ok_or_else(agent_client_protocol::Error::invalid_params)?
            .remove("authMethods")
            .unwrap_or_else(|| json!([]));
        let methods = methods
            .as_array()
            .filter(|v| v.len() <= MAX_METHODS)
            .ok_or_else(agent_client_protocol::Error::invalid_params)?;
        let mut seen = HashSet::new();
        // A malformed sibling with the same valid ID still makes that identity
        // ambiguous; do not grant authority just because its name was dropped.
        let duplicate: HashSet<_> = methods
            .iter()
            .filter_map(|m| {
                let id = text(m.get("id"), 256)?;
                (!seen.insert(id)).then(|| id.to_string())
            })
            .collect();
        let mut auth: Vec<_> = methods.iter().filter_map(declaration).collect();
        for method in &mut auth {
            if duplicate.contains(method["id"].as_str().unwrap()) {
                method[INVALID] = true.into();
            }
        }
        // No second typed copy of authentication fields can be reserialized by
        // another consumer and silently undo classification.
        let typed = serde_json::from_value(raw)
            .map_err(|_| agent_client_protocol::Error::invalid_params())?;
        Ok(Self {
            typed,
            auth,
            session_title_supported,
            vibe_public_auth_offered: false,
            image_transport_unsupported: false,
        })
    }

    pub(super) fn with_reviewed_image_transport(
        mut self,
        text_only_cline: Option<&str>,
        text_only: bool,
    ) -> Self {
        self.image_transport_unsupported = text_only
            || self.typed.agent_info.as_ref().is_some_and(|info| {
                info.name == "cline" && text_only_cline == Some(info.version.as_str())
            });
        self
    }

    pub(super) fn rejects_image_blocks(&self, blocks: &[ContentBlock]) -> bool {
        self.image_transport_unsupported
            && blocks
                .iter()
                .any(|block| matches!(block, ContentBlock::Image(_)))
    }

    pub(super) fn with_vibe_public_auth(mut self, offered: bool) -> Self {
        self.vibe_public_auth_offered = offered;
        self
    }

    pub(super) fn vibe_public_auth(&self) -> bool {
        self.vibe_public_auth_offered && self.protocol_method(super::vibe_auth::METHOD)
    }

    pub(crate) fn auth_ids(&self) -> Vec<String> {
        self.auth
            .iter()
            .map(|m| m["id"].as_str().unwrap().to_string())
            .collect()
    }

    pub(crate) fn protocol_method(&self, id: &str) -> bool {
        self.auth
            .iter()
            .any(|m| m["id"] == id && super::auth_route::protocol_method(m))
    }

    pub(crate) fn protocol_api_key_provider(&self, id: &str) -> Option<&str> {
        self.auth.iter().find_map(|method| {
            (method["id"] == id)
                .then(|| super::auth_route::protocol_api_key_provider(method))
                .flatten()
        })
    }

    fn json_with_auth(&self, methods: Vec<Value>) -> Value {
        // InitializeResponse consists only of serializable schema fields.
        let mut value = serde_json::to_value(&self.typed).expect("schema serializes");
        value["authMethods"] = methods.into();
        value
    }

    pub(crate) fn public_json(&self) -> Value {
        let mut value = self.json_with_auth(self.auth.iter().map(public_method).collect());
        if self.image_transport_unsupported {
            value["agentCapabilities"]["promptCapabilities"]["image"] = false.into();
        }
        value[FORMAT] = 1.into();
        value
    }

    /// Ephemeral input for the existing route verifier, never stored or logged.
    pub(crate) fn execution_json(&self) -> Value {
        self.json_with_auth(self.auth.clone())
    }

    pub(crate) fn can_logout(&self) -> bool {
        self.public_json()
            .pointer("/agentCapabilities/auth/logout")
            .is_some_and(Value::is_object)
    }
}

/// Old typed snapshots may already have lost the discriminator. They provide
/// identity only, never evidence of a callable method, even at another cwd.
pub(crate) fn cached_json(raw: Option<&Value>) -> Value {
    let fresh_format = raw.and_then(|v| v.get(FORMAT)).and_then(Value::as_u64) == Some(1);
    let methods = raw
        .and_then(|v| v.get("authMethods"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(MAX_METHODS)
        .filter_map(declaration)
        .map(|mut m| {
            if !fresh_format {
                m["type"] = "unsupported".into();
            }
            public_method(&m)
        })
        .collect::<Vec<_>>();
    json!({"authMethods":methods})
}

#[cfg(test)]
mod tests;
