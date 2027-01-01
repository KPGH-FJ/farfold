//! Constrain the inline document for this one selected-service process.
//! OpenCode also reads other policy layers. The live model catalogue and
//! the explicit selection must be checked independently on the connection.
use crate::acp_client::{model_guard::ConfigStore, service_connection::ServiceRecord};
use std::collections::BTreeSet;

use super::{Map, ServiceSnapshot, Value, json};

pub(in crate::acp_client) mod foreground;

pub(in crate::acp_client) const UNAVAILABLE: &str = "该服务暂时无法安全连接 OpenCode，原配置已保留";
const NATIVE_ONLY: &str =
    "请在程序管理中选择可直接启动的 OpenCode 版本，再使用指定 API。原有设置和对话已保留";

pub(in crate::acp_client) fn check_program(
    row: &crate::meta_store::AgentRow,
) -> Result<(), &'static str> {
    if !crate::node_runtime::is_native_program(std::path::Path::new(&row.command)) {
        return Err(NATIVE_ONLY);
    }
    Ok(())
}

pub(in crate::acp_client) fn validate_launch(
    row: &crate::meta_store::AgentRow,
    api: &str,
) -> Result<(), String> {
    check_program(row)?;
    if super::catalog_id(row) != Some("opencode")
        || row.args != ["acp"]
        || !super::capability(row).api_types.contains(&api)
    {
        return Err(UNAVAILABLE.into());
    }
    Ok(())
}

// A user may have separately exported this exact key. Refuse the launch,
// never erase their environment or silently give the process a second copy.
pub(super) fn check_inheritance(
    secret: &str,
    env: &std::collections::HashMap<String, String>,
) -> Result<(), String> {
    if secret.is_empty()
        || env.values().any(|v| v.contains(secret))
        || std::env::vars_os().any(|(_, v)| {
            v.as_encoded_bytes()
                .windows(secret.len())
                .any(|w| w == secret.as_bytes())
        })
    {
        return Err(CONFLICT.into());
    }
    Ok(())
}

const CONFLICT: &str = "所选 API 与已有服务设置冲突，原设置未更改";
const BACKGROUND: [&str; 3] = ["title", "summary", "compaction"];

fn object<'a>(
    settings: &'a mut Map<String, Value>,
    key: &str,
) -> Result<&'a mut Map<String, Value>, String> {
    settings
        .entry(key)
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| CONFLICT.into())
}

fn list<'a>(settings: &'a mut Map<String, Value>, key: &str) -> Result<&'a mut Vec<Value>, String> {
    settings
        .entry(key)
        .or_insert_with(|| json!([]))
        .as_array_mut()
        .ok_or_else(|| CONFLICT.into())
}

fn substitution(raw: &str) -> bool {
    raw.contains("{env:") || raw.contains("{file:")
}

fn safe_identifier(model: &str) -> bool {
    crate::credentials::valid_model(model)
        && !substitution(model)
        && !model.contains(['#', '\\'])
        && model.split('/').all(|part| {
            !matches!(
                part,
                "" | "." | ".." | "__proto__" | "constructor" | "prototype"
            )
        })
}

fn conflicts_with_selection(doc: &Map<String, Value>) -> bool {
    ["agent", "mode", "agents"]
        .iter()
        .filter_map(|name| doc.get(*name))
        .any(|value| {
            value.as_object().is_none_or(|agents| {
                agents.iter().any(|(key, item)| {
                    !BACKGROUND.contains(&key.as_str())
                        && item.as_object().is_none_or(|agent| {
                            [
                                "model", "variant", "provider", "body", "headers", "options",
                                "settings",
                            ]
                            .iter()
                            .any(|k| agent.contains_key(*k))
                        })
                })
            })
        })
}

fn policy_conflict(policies: &[Value]) -> bool {
    policies.iter().any(|rule| {
        !matches!(
            rule["action"].as_str(),
            Some(
                "tool.use"
                    | "mcp.use"
                    | "skill.use"
                    | "plugin.use"
                    | "websearch.use"
                    | "experimental.server.pair"
                    | "integration.connect"
            )
        )
    })
}

fn restrict(settings: &mut Map<String, Value>, id: &str) -> Result<(), String> {
    for (key, enabled) in [("enabled_providers", true), ("disabled_providers", false)] {
        if let Some(value) = settings.get(key) {
            let ids = value.as_array().ok_or(CONFLICT)?;
            if ids.iter().any(|item| !item.is_string())
                || ids.iter().any(|item| item == id) != enabled
            {
                return Err(CONFLICT.into());
            }
        }
    }
    // V1 lists become provider rules. V2 rules take precedence. Do not
    // override an existing exclusion with a later allow rule.
    settings.insert("enabled_providers".into(), json!([id]));
    if let Some(experimental) = settings.get("experimental") {
        let experimental = experimental.as_object().ok_or(CONFLICT)?;
        if experimental
            .get("policies")
            .is_some_and(|items| items.as_array().is_none_or(|items| policy_conflict(items)))
        {
            return Err(CONFLICT.into());
        }
    }
    let policies = list(settings, "policies")?;
    let restrictions = [
        json!({"action":"integration.use","resource":"*","effect":"deny"}),
        json!({"action":"integration.use","resource":id,"effect":"allow"}),
    ];
    if policies.ends_with(&restrictions) {
        policies.truncate(policies.len() - restrictions.len());
    }
    if policy_conflict(policies) {
        return Err(CONFLICT.into());
    }
    policies.extend(restrictions);
    Ok(())
}

fn disable_background(settings: &mut Map<String, Value>) -> Result<(), String> {
    if conflicts_with_selection(settings) {
        return Err(CONFLICT.into());
    }
    // A V1 small_model is a title model. Never let a pre-existing title
    // override pick a different account, even if the top-level model matches.
    settings.remove("small_model");
    for key in ["mode", "agent"] {
        if let Some(entries) = settings.get_mut(key).and_then(Value::as_object_mut) {
            for role in BACKGROUND {
                if let Some(item) = entries.get_mut(role) {
                    item.as_object_mut()
                        .ok_or(CONFLICT)?
                        .insert("disable".into(), json!(true));
                }
            }
        }
    }
    let agents = object(settings, "agents")?;
    for role in BACKGROUND {
        object(agents, role)?.insert("disabled".into(), json!(true));
    }
    let compaction = object(settings, "compaction")?;
    compaction.insert("auto".into(), json!(false));
    compaction.insert("background".into(), json!(false));
    settings.insert("warming".into(), json!(false));
    settings.insert("automations".into(), json!(false));
    // A provider-level warming option overrides the global default. Use
    // the documented built-in disable directive as well.
    for key in ["plugin", "plugins"] {
        if let Some(items) = settings.get(key)
            && items.as_array().is_none_or(|items| {
                items
                    .iter()
                    .any(|item| item.as_str().is_none_or(|name| !name.starts_with('-')))
            })
        {
            return Err(CONFLICT.into());
        }
    }
    let plugins = list(settings, "plugins")?;
    if !plugins.iter().any(|p| p == "-opencode.warming") {
        plugins.push(json!("-opencode.warming"));
    }
    Ok(())
}

pub(super) fn prepare(
    settings: &mut Map<String, Value>,
    service: &ServiceSnapshot,
    id: &str,
    provider: Value,
    guard: Value,
) -> Result<(), String> {
    if service.models.iter().any(|model| !safe_identifier(model))
        || substitution(&service.endpoint)
        || service.secret.contains(['"', '\\'])
        || service.secret.chars().any(char::is_control)
        || settings.get("providers").is_some_and(|providers| {
            providers
                .as_object()
                .is_none_or(|providers| providers.contains_key(id))
        })
    {
        return Err(CONFLICT.into());
    }
    let providers = object(settings, "provider")?;
    if providers
        .remove(id)
        .is_some_and(|previous| previous != provider)
    {
        return Err(CONFLICT.into());
    }
    // Substitutions run on the whole document, including field names.
    // The identical private entry, if any, is the sole permitted reference.
    let encoded = serde_json::to_string(settings).map_err(|_| CONFLICT)?;
    if substitution(&encoded) {
        return Err(CONFLICT.into());
    }
    restrict(settings, id)?;
    // Only the exact entry generated for this same connection is idempotent.
    let plugins = list(settings, "plugins")?;
    if plugins.last() == Some(&guard) {
        plugins.pop();
    }
    disable_background(settings)?;
    list(settings, "plugins")?.push(guard);
    object(settings, "provider")?.insert(id.into(), provider);
    Ok(())
}

// Only the configured service's models can be offered. A default value may
// be present even if the official ACP server never bound it to the session.
const DIFFERENT: &str = "当前可用模型与所选服务不一致，请核对服务和模型后重新连接。";

#[derive(Clone)]
pub(in crate::acp_client) struct Catalogue {
    allowed: std::sync::Arc<BTreeSet<String>>,
}

impl Catalogue {
    pub(in crate::acp_client) async fn load(owner: &ConfigStore) -> Result<Self, String> {
        let Some(ServiceRecord::Configured { identity, .. }) = owner.service_record.as_ref() else {
            return Err(DIFFERENT.into());
        };
        let prefix = super::provider_id(identity);
        let expected = format!("{prefix}/{}", identity.model);
        if owner.agent_id != "opencode" || owner.expected_model.as_ref() != Some(&expected) {
            return Err(DIFFERENT.into());
        }
        let identity = identity.clone();
        let models = owner
            .store
            .run(move |store| Ok(crate::credentials::resource::current(store, &identity)?.models))
            .await?;
        Ok(Self {
            allowed: std::sync::Arc::new(
                models
                    .into_iter()
                    .map(|id| format!("{prefix}/{id}"))
                    .collect(),
            ),
        })
    }

    pub(in crate::acp_client) fn accepts(&self, options: &Value) -> bool {
        self.offered(options).is_some()
    }

    fn offered<'a>(&self, options: &'a Value) -> Option<BTreeSet<&'a str>> {
        let mut candidates = options
            .as_array()?
            .iter()
            .filter(|o| o["category"] == "model" || o["id"] == "model");
        let selection = candidates.next()?;
        if candidates.next().is_some()
            || selection["id"] != "model"
            || selection["category"] != "model"
            || selection["type"] != "select"
        {
            return None;
        }
        let mut seen = BTreeSet::new();
        for entry in selection["options"].as_array()? {
            let value = entry["value"].as_str()?;
            if entry.get("options").is_some()
                || !self.allowed.contains(value)
                || !seen.insert(value)
            {
                return None;
            }
        }
        seen.contains(selection["currentValue"].as_str()?)
            .then_some(seen)
    }

    pub(in crate::acp_client) fn check_choice(
        &self,
        options: &Value,
        choice: &Value,
    ) -> Result<(), String> {
        if !choice.as_str().is_some_and(|value| {
            self.offered(options)
                .is_some_and(|offers| offers.contains(value))
        }) {
            return Err(DIFFERENT.into());
        }
        Ok(())
    }
}

pub(in crate::acp_client) fn keeps_choices(before: &Value, after: &Value) -> bool {
    fn choices(options: &Value) -> Vec<(&Value, &Value, &Value, &Value)> {
        options
            .as_array()
            .into_iter()
            .flatten()
            .filter(|option| {
                matches!(option["category"].as_str(), Some("mode" | "thought_level"))
                    || matches!(
                        option["id"].as_str(),
                        Some("mode" | "effort" | "reasoning_effort" | "thought_level")
                    )
            })
            .map(|option| {
                (
                    &option["id"],
                    &option["category"],
                    &option["type"],
                    &option["currentValue"],
                )
            })
            .collect()
    }
    choices(before) == choices(after)
}

pub(in crate::acp_client) fn for_open(
    agent: &str,
    model: Option<&str>,
    new_session: bool,
    intent: crate::acp_client::session::SessionOpenIntent,
    mut requested: Vec<(String, Value)>,
) -> Result<Vec<(String, Value)>, String> {
    if agent == "opencode"
        && new_session
        && intent == crate::acp_client::session::SessionOpenIntent::Regular
        && let Some(expected) = model
    {
        select_model(&mut requested, expected)?;
    }
    Ok(requested)
}

fn select_model(requested: &mut Vec<(String, Value)>, expected: &str) -> Result<(), String> {
    let mut model = requested.iter().filter(|(id, _)| id == "model");
    if let Some((_, value)) = model.next() {
        if value != expected || model.next().is_some() {
            return Err(DIFFERENT.into());
        }
    } else {
        // Before effort, so the model setter cannot discard the user's
        // explicit variant. A restored conversation uses its recorded plan.
        requested.insert(0, ("model".into(), json!(expected)));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_matching_default_cannot_hide_ambiguous_or_external_alternatives() {
        let catalog = Catalogue {
            allowed: std::sync::Arc::new(BTreeSet::from([
                "chosen/a".to_owned(),
                "chosen/b".to_owned(),
            ])),
        };
        let valid = json!([{"id":"model","category":"model","type":"select","currentValue":"chosen/a","options":[{"value":"chosen/a"},{"value":"chosen/b"}]}]);
        assert!(catalog.accepts(&valid));
        assert!(catalog.check_choice(&valid, &json!("chosen/b")).is_ok());
        assert!(catalog.check_choice(&valid, &json!("chosen/c")).is_err());
        for value in ["other/a", "chosen/a", "chosen/c", "chosen/b#variant", ""] {
            let mut invalid = valid.clone();
            invalid[0]["options"][1]["value"] = json!(value);
            assert!(!catalog.accepts(&invalid));
        }
        let mut missing = valid.clone();
        missing[0]["options"].as_array_mut().unwrap().remove(0);
        assert!(!catalog.accepts(&missing));
        assert!(!catalog.accepts(&json!([valid[0], valid[0]])));
    }

    #[test]
    fn only_a_new_regular_conversation_sets_a_model_on_open() {
        use crate::acp_client::session::SessionOpenIntent::*;
        for (agent, model, new, intent) in [
            ("opencode", Some("chosen/a"), true, Preparation),
            ("opencode", Some("chosen/a"), false, ServiceReconnect),
            ("opencode", Some("chosen/a"), false, Regular),
            ("opencode", None, true, Regular),
            ("codex", Some("chosen/a"), true, Regular),
        ] {
            assert!(
                for_open(agent, model, new, intent, vec![])
                    .unwrap()
                    .is_empty()
            );
        }
        assert_eq!(
            for_open("opencode", Some("chosen/a"), true, Regular, vec![]).unwrap(),
            vec![("model".to_owned(), json!("chosen/a"))]
        );
    }

    #[test]
    fn apply_selected_model_once_and_keep_effort() {
        let mut initial = vec![("effort".to_string(), json!("high"))];
        select_model(&mut initial, "chosen/a").unwrap();
        select_model(&mut initial, "chosen/a").unwrap();
        assert_eq!(
            initial,
            vec![
                ("model".to_owned(), json!("chosen/a")),
                ("effort".to_owned(), json!("high"))
            ]
        );
        assert!(select_model(&mut initial, "chosen/b").is_err());
        initial.push(("model".into(), json!("chosen/a")));
        assert!(select_model(&mut initial, "chosen/a").is_err());
    }
}
