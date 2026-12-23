//! Scope the official Pi component and its session options.

use std::collections::BTreeSet;

use serde_json::Value;

use super::super::{handshake::Handshake, recipes};
use crate::meta_store::AgentRow;

#[cfg(windows)]
pub(in crate::acp_client) mod windows;

pub(in crate::acp_client) fn selected_component(row: &AgentRow) -> Option<String> {
    if !matches!(row.id.as_str(), "pi" | "registry:pi-acp") {
        return None;
    }
    recipes::component_version(row)
        .filter(|version| row.version.as_ref().is_none_or(|value| value == version))
}

pub(in crate::acp_client) fn matches_component(
    version: Option<&str>,
    handshake: &Handshake,
) -> bool {
    handshake
        .typed
        .agent_info
        .as_ref()
        .is_some_and(|info| info.name == "pi-acp" && version == Some(info.version.as_str()))
}

pub(in crate::acp_client) fn reviewed_component(
    row: &AgentRow,
    handshake: Option<&Handshake>,
) -> bool {
    handshake.is_some_and(|value| matches_component(selected_component(row).as_deref(), value))
}

fn level(value: &Value) -> Option<&str> {
    value.as_str().filter(|text| {
        !text.is_empty() && text.len() <= 32 && text.bytes().all(|byte| byte.is_ascii_lowercase())
    })
}

fn levels<'a>(list: &'a Value, key: &str) -> Option<BTreeSet<&'a str>> {
    let mut values = BTreeSet::new();
    for item in list.as_array()? {
        if !values.insert(level(item.get(key)?)?) {
            return None;
        }
    }
    Some(values)
}

fn unique_thought_option(response: &Value) -> Option<&Value> {
    let entries = response.get("configOptions")?.as_array()?;
    if entries
        .iter()
        .any(|option| option["id"] == "mode" || option["category"] == "mode")
    {
        return None;
    }
    let mut thinking = entries
        .iter()
        .filter(|option| option["id"] == "thought_level" || option["category"] == "thought_level");
    let option = thinking.next()?;
    (thinking.next().is_none()
        && option["id"] == "thought_level"
        && option["category"] == "thought_level"
        && option["type"] == "select")
        .then_some(option)
}

/// The same official session/new response must declare both controls identically.
pub(in crate::acp_client) fn declared_thought_mode_mirror(response: &Value) -> Option<String> {
    let modes = response.get("modes")?;
    let current = level(modes.get("currentModeId")?)?;
    let legacy = levels(modes.get("availableModes")?, "id")?;
    let option = unique_thought_option(response)?;
    if level(option.get("currentValue")?)? != current
        || !legacy.contains(current)
        || levels(option.get("options")?, "value")? != legacy
    {
        return None;
    }
    Some(current.to_owned())
}

/// The verified Pi SDK exposes only the canonical thinking control. Give the
/// draft restore path the readback it needs to collapse an equal legacy pair.
pub(in crate::acp_client) fn sdk_thought_mode_mirror(response: &Value) -> Option<String> {
    if response.get("modes").is_some() {
        return None;
    }
    let option = unique_thought_option(response)?;
    let current = level(option.get("currentValue")?)?;
    levels(option.get("options")?, "value")?
        .contains(current)
        .then(|| current.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn response() -> Value {
        json!({
            "modes": {
                "currentModeId": "off",
                "availableModes": [{"id": "off"}, {"id": "medium"}]
            },
            "configOptions": [{
                "id": "thought_level", "category": "thought_level", "type": "select",
                "currentValue": "off", "options": [{"value": "medium"}, {"value": "off"}]
            }]
        })
    }

    #[test]
    fn requires_equivalent_unambiguous_declarations_in_one_response() {
        assert_eq!(
            declared_thought_mode_mirror(&response()).as_deref(),
            Some("off")
        );
        for (path, replacement) in [
            ("/modes", Value::Null),
            ("/modes/currentModeId", json!("medium")),
            ("/modes/availableModes/1/id", json!("high")),
            ("/configOptions/0/type", json!("boolean")),
            ("/configOptions/0/options/0/value", json!("off")),
        ] {
            let mut disputed = response();
            *disputed.pointer_mut(path).unwrap() = replacement;
            assert_eq!(declared_thought_mode_mirror(&disputed), None, "{path}");
        }
        for extra in [json!({"id": "mode"}), json!({"category": "thought_level"})] {
            let mut disputed = response();
            disputed["configOptions"]
                .as_array_mut()
                .unwrap()
                .push(extra);
            assert_eq!(declared_thought_mode_mirror(&disputed), None);
        }
    }

    #[test]
    fn verified_sdk_uses_only_the_unambiguous_current_thinking_control() {
        let mut sdk = response();
        assert_eq!(sdk_thought_mode_mirror(&sdk), None);
        sdk.as_object_mut().unwrap().remove("modes");
        assert_eq!(declared_thought_mode_mirror(&sdk), None);
        assert_eq!(sdk_thought_mode_mirror(&sdk).as_deref(), Some("off"));

        for (path, replacement) in [
            ("/configOptions/0/currentValue", json!("high")),
            ("/configOptions/0/currentValue", json!("off\n")),
            ("/configOptions/0/options/0/value", json!("off")),
            ("/configOptions/0/type", json!("boolean")),
        ] {
            let mut disputed = sdk.clone();
            *disputed.pointer_mut(path).unwrap() = replacement;
            assert_eq!(sdk_thought_mode_mirror(&disputed), None, "{path}");
        }
        for extra in [
            json!({"id": "mode"}),
            json!({"category": "mode"}),
            json!({"category": "thought_level"}),
        ] {
            let mut disputed = sdk.clone();
            disputed["configOptions"]
                .as_array_mut()
                .unwrap()
                .push(extra);
            assert_eq!(sdk_thought_mode_mirror(&disputed), None);
        }
    }

    #[test]
    fn requires_the_selected_official_pi_component_on_the_same_handshake() {
        let root = tempfile::tempdir().unwrap();
        let mut row = recipes::tests::official_row(root.path(), "pi", "pi-acp", "0.0.34");
        let handshake = |name: &str, version: &str| {
            Handshake::decode(json!({
                "protocolVersion": 1, "agentInfo": {"name": name, "version": version}
            }))
            .unwrap()
        };
        let pi = handshake("pi-acp", "0.0.34");
        assert!(reviewed_component(&row, Some(&pi)));
        assert!(!reviewed_component(&row, None));
        assert!(!reviewed_component(
            &row,
            Some(&handshake("custom", "0.0.34"))
        ));
        assert!(!reviewed_component(
            &row,
            Some(&handshake("pi-acp", "0.0.35"))
        ));
        row.source = "manual".into();
        assert!(!reviewed_component(&row, Some(&pi)));

        let registry = crate::test_support::tempdir().unwrap();
        let mut row =
            recipes::tests::official_row(registry.path(), "registry:pi-acp", "pi-acp", "0.0.36");
        let current = handshake("pi-acp", "0.0.36");
        let selected = selected_component(&row);
        assert!(matches_component(selected.as_deref(), &current));
        assert!(!matches_component(selected.as_deref(), &pi));
        row.version = Some("0.0.35".into());
        assert!(!reviewed_component(&row, Some(&current)));
    }
}
