//! A 0.9.12 cloud draft could retain the Moa-only effort control for Fantail.
//! The official 0.9.13 declaration proves when that old setting is inapplicable.

use std::collections::BTreeSet;
use std::path::Path;

use serde_json::Value;

use super::super::manager::{LaunchIdentity, ManagedConnection};
use crate::installations::{Installation, owned_root};
use crate::meta_store::{AgentRow, MetaStore};

const ID: &str = "registry:autohand";
const VERSION: &str = "0.9.13";
const MODEL: &str = "fantail";

fn declared_noop_model(response: &Value) -> Option<&'static str> {
    let options = response.get("configOptions")?.as_array()?;
    let mut ids = BTreeSet::new();
    for option in options {
        let id = option.get("id")?.as_str()?;
        if id == "reasoning_effort"
            || (id != "model" && option["category"] == "model")
            || !ids.insert(id)
        {
            return None;
        }
    }
    let model = options.iter().find(|option| option["id"] == "model")?;
    if model["type"] != "select"
        || model["category"] != "model"
        || model["currentValue"] != MODEL
        || response
            .get("models")
            .is_some_and(|models| models["currentModelId"] != MODEL)
    {
        return None;
    }
    let mut values = BTreeSet::new();
    let mut active = None;
    for choice in model.get("options")?.as_array()? {
        let value = choice.get("value")?.as_str()?;
        if !values.insert(value) {
            return None;
        }
        if value == MODEL {
            active = choice.get("_meta")?.get("autohand");
        }
    }
    let metadata = active?;
    // The official cloud provider adds this field even for models without an
    // effort setting. A missing field (including another provider) proves less.
    (metadata.get("reasoningEfforts")?.as_array()?.is_empty()
        && metadata["defaultReasoningEffort"].is_null())
    .then_some(MODEL)
}

fn same_registration(row: &AgentRow, current: &AgentRow) -> bool {
    current.id == row.id
        && current.source == row.source
        && current.command == row.command
        && current.args == row.args
        && current.env == row.env
        && current.version == row.version
}

fn matches_managed_installation(row: &AgentRow, item: &Installation, data: &Path) -> bool {
    if item.agent_id != row.id
        || item.source != "managed"
        || item.program_only
        || item.args != row.args
        || item.command != row.command
        || item.version != row.version
        || item.managed_root.as_deref() != Some(item.path.as_str())
        || item.id != format!("{}:{}", row.id, item.path)
    {
        return false;
    }
    let Ok(root) = owned_root(item, data) else {
        return false;
    };
    let command = Path::new(&row.command);
    command == root.join("autohand")
        && command.symlink_metadata().is_ok_and(|meta| meta.is_file())
        && crate::process_platform::executable(command)
}

pub(in crate::acp_client) fn legacy_reasoning_effort_noop_model(
    row: &AgentRow,
    connection: &ManagedConnection,
    store: &MetaStore,
    data: &Path,
    response: &Value,
) -> Option<String> {
    let info = connection.handshake.get()?.typed.agent_info.as_ref()?;
    if row.id != ID
        || row.source != "registry"
        || row.version.as_deref() != Some(VERSION)
        || row.args != ["--acp"]
        || info.name != "autohand-cli"
        || info.version != VERSION
        || connection.sdk_installation_id.is_some()
        || connection.service.is_some()
    {
        return None;
    }
    let model = declared_noop_model(response)?;
    let launch = LaunchIdentity::from_launch(&row.command, &row.args)?;
    if connection.launch_identity.as_ref() != Some(&launch)
        || !same_registration(row, &store.get_agent(ID).ok()??)
    {
        return None;
    }
    let receipts: Vec<Installation> =
        serde_json::from_value(store.get_setting("installations.v1").ok()??).ok()?;
    let mut matching = receipts
        .iter()
        .filter(|item| matches_managed_installation(row, item, data));
    matching.next()?;
    matching.next().is_none().then(|| model.to_owned())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn declaration() -> Value {
        json!({
            "models": {"currentModelId": "fantail"},
            "configOptions": [
                {"id": "model", "type": "select", "category": "model",
                    "currentValue": "fantail", "options": [
                        {"value": "fantail", "_meta": {"autohand": {"reasoningEfforts": []}}},
                        {"value": "moa", "_meta": {"autohand": {"reasoningEfforts": ["high"]}}}
                    ]},
                {"id": "thinking_level", "type": "select", "currentValue": "normal"}
            ]
        })
    }

    #[test]
    fn requires_the_active_fantail_cloud_declaration() {
        assert_eq!(declared_noop_model(&declaration()), Some("fantail"));
        for (path, value) in [
            ("/models/currentModelId", json!("moa")),
            ("/configOptions/0/currentValue", json!("autohandai/fantail")),
            ("/configOptions/0/category", json!("provider")),
            ("/configOptions/0/options/0/value", json!("moa")),
            ("/configOptions/0/options/0/_meta", Value::Null),
            ("/configOptions/0/options/0/_meta/autohand", json!({})),
            (
                "/configOptions/0/options/0/_meta/autohand/reasoningEfforts",
                json!(["high"]),
            ),
        ] {
            let mut response = declaration();
            *response.pointer_mut(path).unwrap() = value;
            assert_eq!(declared_noop_model(&response), None, "{path}");
        }
    }

    #[test]
    fn rejects_a_live_effort_setting_or_duplicate_model_option() {
        for extra in [
            json!({"id": "reasoning_effort"}),
            json!({"id": "other", "category": "model"}),
            declaration()["configOptions"][0].clone(),
        ] {
            let mut response = declaration();
            response["configOptions"]
                .as_array_mut()
                .unwrap()
                .push(extra);
            assert_eq!(declared_noop_model(&response), None);
        }
    }

    #[cfg(unix)]
    #[test]
    fn requires_the_same_registered_managed_program() {
        use std::os::unix::fs::PermissionsExt;

        let directory = tempfile::tempdir().unwrap();
        let data = directory.path().canonicalize().unwrap();
        let root = crate::managed_paths::parent(&data, ID, crate::managed_paths::Layout::Agent)
            .join("install-test");
        std::fs::create_dir_all(&root).unwrap();
        let command = root.join("autohand");
        std::fs::write(&command, []).unwrap();
        std::fs::set_permissions(&command, std::fs::Permissions::from_mode(0o755)).unwrap();
        let row = AgentRow {
            id: ID.into(),
            name: "Autohand".into(),
            source: "registry".into(),
            command: command.to_str().unwrap().into(),
            args: vec!["--acp".into()],
            env: Vec::new(),
            version: Some(VERSION.into()),
            handshake: None,
            created_at: 0,
            updated_at: 0,
        };
        let root = root.to_str().unwrap();
        let receipt: Installation = serde_json::from_value(json!({
            "id": format!("{ID}:{root}"), "agentId": ID, "path": root,
            "command": row.command, "args": row.args, "version": VERSION,
            "source": "managed", "managedRoot": root, "programOnly": false,
        }))
        .unwrap();
        assert!(matches_managed_installation(&row, &receipt, &data));
        let mut changed = row.clone();
        changed.args.push("--profile".into());
        assert!(!same_registration(&row, &changed));
        assert!(!matches_managed_installation(&changed, &receipt, &data));
        let mut external = receipt.clone();
        external.source = "external".into();
        assert!(!matches_managed_installation(&row, &external, &data));
    }
}
