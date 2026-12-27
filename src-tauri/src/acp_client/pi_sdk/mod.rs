//! Launch the installed official Pi SDK behind the common conversation wire.
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::Manager;

use crate::meta_store::{AgentRow, MetaStore};

const WORKER: &str = include_str!("worker.mjs");
const UNAVAILABLE: &str = "官方程序接入暂时不可用，请在程序管理中检查所选程序";

pub(super) fn stopped_history_event(
    method: &str,
    params: &Value,
    session_id: &str,
    connection_id: &str,
) -> Option<Value> {
    if method != "_farfold/session/history_outcome"
        || params.as_object()?.len() != 3
        || params.get("sessionId")?.as_str()? != session_id
        || params.get("stopReason")?.as_str()? != "aborted"
    {
        return None;
    }
    let message_id = params.get("userMessageId")?.as_str()?;
    if message_id.trim().is_empty()
        || message_id.len() > 128
        || message_id.chars().any(char::is_control)
    {
        return None;
    }
    Some(json!({
        "kind": "historicalReplyStopped",
        "nativeSessionId": session_id,
        "connectionId": connection_id,
        "userMessageId": message_id
    }))
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Origin {
    pub installation_id: String,
    pub history_root: PathBuf,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_fingerprint: Option<String>,
}

pub(super) enum Open {
    New,
    Restore(Origin),
}

pub(super) struct Launch {
    pub node: PathBuf,
    pub args: Vec<String>,
    pub installation_id: String,
    pub expected_root: Option<PathBuf>,
    pub browser_mcp: bool,
}

fn setting(agent_id: &str) -> String {
    format!("conversation.sdkInstallation.v1:{agent_id}")
}

pub(crate) fn selected(store: &MetaStore, agent_id: &str) -> Result<Option<String>, String> {
    store
        .get_setting(&setting(agent_id))?
        .filter(|value| !value.is_null())
        .map(|value| {
            value
                .as_str()
                .filter(|id| !id.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| UNAVAILABLE.into())
        })
        .transpose()
}

pub(crate) fn uses_saved_api_selection(agent_id: &str) -> bool {
    agent_id == super::recipes::COPILOT_LOGIN.registry_id
}

pub(crate) fn retains_installation(
    store: &MetaStore,
    agent_id: &str,
    installation_id: &str,
) -> Result<bool, String> {
    use super::service_connection::{ServiceRecord, recorded_service};

    if selected(store, agent_id)?.as_deref() == Some(installation_id) {
        return Ok(true);
    }
    for row in store
        .list_sessions()?
        .into_iter()
        .filter(|row| row.agent_id == agent_id)
    {
        let keeps_installation = match recorded_service(row.config_options.as_ref())? {
            Some(ServiceRecord::PiSdk { origin }) => origin.installation_id == installation_id,
            Some(ServiceRecord::Configured {
                copilot_sdk: Some(origin),
                ..
            }) => origin.program.installation_id() == installation_id,
            _ => false,
        };
        if keeps_installation {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(super) fn guard_history_scope(
    store: &MetaStore,
    agent_id: &str,
    cwd: &str,
    native_id: &str,
) -> Result<(), String> {
    for config in store.history_settings_in_other_folders(agent_id, native_id, cwd)? {
        if matches!(
            super::service_connection::recorded_service(config.as_ref())?,
            Some(super::service_connection::ServiceRecord::PiSdk { .. }),
        ) {
            return Err("对话属于其他工作文件夹，请从原处打开".into());
        }
    }
    Ok(())
}

fn prepare(
    store: &MetaStore,
    row: &AgentRow,
    data: &Path,
    id: &str,
    expected_root: Option<PathBuf>,
) -> Result<Launch, String> {
    let (node, module) =
        crate::installations::sdk_launch_files(store, row, data, id).ok_or(UNAVAILABLE)?;
    let module = module.to_str().ok_or(UNAVAILABLE)?;
    let mut args = vec![
        "--input-type=module".into(),
        "--eval".into(),
        WORKER.into(),
        "--".into(),
        module.to_owned(),
    ];
    let browser_helper = cfg!(target_os = "macos")
        .then(std::env::current_exe)
        .and_then(Result::ok)
        .filter(|path| path.is_absolute())
        .and_then(|path| path.into_os_string().into_string().ok());
    let browser_mcp = browser_helper.is_some();
    if let Some(helper) = browser_helper {
        args.extend(["--browser-helper".into(), helper]);
    }
    Ok(Launch {
        node,
        args,
        installation_id: id.to_owned(),
        expected_root,
        browser_mcp,
    })
}

pub(super) fn resolve(
    store: &MetaStore,
    row: &AgentRow,
    data: &Path,
    open: Open,
) -> Result<Option<Launch>, String> {
    match open {
        Open::New => selected(store, &row.id)?
            .map(|id| prepare(store, row, data, &id, None))
            .transpose(),
        Open::Restore(origin) => {
            if origin.source_fingerprint.is_none() {
                return Err(UNAVAILABLE.into());
            }
            prepare(
                store,
                row,
                data,
                &origin.installation_id,
                Some(origin.history_root),
            )
            .map(Some)
        }
    }
}

pub(super) fn history_root(handshake: &super::handshake::Handshake) -> Option<PathBuf> {
    let expected = handshake.typed.agent_info.as_ref()?;
    if expected.name != "farfold-pi-sdk" || !handshake.typed.agent_capabilities.load_session {
        return None;
    }
    let json = handshake.public_json();
    let root = PathBuf::from(json.pointer("/_meta/farfoldPiSdk/historyRoot")?.as_str()?);
    (root.is_absolute() && root.canonicalize().ok()? == root && root.is_dir()).then_some(root)
}

pub(super) fn browser_mcp_ready(response: &Value) -> bool {
    response
        .pointer("/_meta/farfoldPiSdk/browserMcp")
        .and_then(Value::as_bool)
        == Some(true)
}

pub(super) fn session_meta(
    params: &mut Value,
    route: Option<&super::service_connection::ServiceRecord>,
    options: &[(String, Value)],
) {
    let Some(super::service_connection::ServiceRecord::PiSdk { origin }) = route else {
        return;
    };
    let mut meta = json!({"historyRoot": origin.history_root});
    if let Some(fingerprint) = &origin.source_fingerprint {
        meta["sourceFingerprint"] = json!(fingerprint);
    }
    for (id, value) in options {
        match id.as_str() {
            "model" => meta["model"] = value.clone(),
            "thought_level" => meta["thoughtLevel"] = value.clone(),
            _ => {}
        }
    }
    params["_meta"]["farfoldPiSdk"] = meta;
}

pub(super) fn confirm_source(
    route: Option<&mut super::service_connection::ServiceRecord>,
    response: &Value,
) -> Result<(), String> {
    let Some(super::service_connection::ServiceRecord::PiSdk { origin }) = route else {
        return Ok(());
    };
    let fingerprint = response
        .pointer("/_meta/farfoldPiSdk/sourceFingerprint")
        .and_then(Value::as_str)
        .filter(|digest| {
            digest.len() == 64
                && digest
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        })
        .ok_or("无法核对原对话的服务来源，请检查已有设置")?;
    if origin
        .source_fingerprint
        .as_deref()
        .is_some_and(|saved| saved != fingerprint)
    {
        return Err("原对话的服务来源已变化，请检查已有设置".into());
    }
    origin.source_fingerprint = Some(fingerprint.to_owned());
    Ok(())
}

/// A refusal reported by the verified worker for this exact selected model.
pub(super) fn image_input_rejection(
    route: Option<&super::service_connection::ServiceRecord>,
    options: Option<&Value>,
    current_model: Option<&str>,
) -> Option<&'static str> {
    let Some(super::service_connection::ServiceRecord::PiSdk { origin }) = route else {
        return None;
    };
    origin.source_fingerprint.as_ref()?;
    let current_model = current_model?;
    let mut models = options?.as_array()?.iter().filter(|option| {
        option["id"] == "model" && option["category"] == "model" && option["type"] == "select"
    });
    let model = models.next()?;
    if models.next().is_some() || model["currentValue"].as_str() != Some(current_model) {
        return None;
    }
    match model.pointer("/_meta/farfoldImageInputBlocked")?.as_str()? {
        "model_text_only" => Some("PROMPT_IMAGE_MODEL_UNSUPPORTED"),
        "settings_blocked" => Some("PROMPT_IMAGE_DISABLED_BY_SETTINGS"),
        _ => None,
    }
}

#[tauri::command]
pub async fn agent_sdk_conversation_select(
    app: tauri::AppHandle,
    agent_id: String,
    installation_id: Option<String>,
) -> Result<bool, String> {
    if !cfg!(target_os = "macos") {
        return Err(UNAVAILABLE.into());
    }
    let store = app.state::<MetaStore>();
    let manager = app.state::<super::manager::AcpManager>();
    let data = app.path().app_data_dir().map_err(|_| UNAVAILABLE)?;
    let _configuration = crate::install_job::configuration_guard(&agent_id).await;
    let row_id = agent_id.clone();
    let choice = installation_id.clone();
    let (changed, probe) = store
        .run(move |store| {
            let row = store.get_agent(&row_id)?.ok_or(UNAVAILABLE)?;
            if selected(store, &row.id)? == choice {
                return Ok((false, None));
            }
            if uses_saved_api_selection(&row.id) {
                if let Some(id) = choice.as_deref() {
                    super::copilot_sdk::confirm_conversation_program(store, &data, &row.id, id)?;
                }
                return Ok((true, None));
            }
            if super::recipes::public_sdk_package(&row).is_none() {
                return Err(UNAVAILABLE.into());
            }
            choice
                .as_deref()
                .map(|id| prepare(store, &row, &data, id, None))
                .transpose()
                .map(|launch| (true, launch.map(|launch| (row, launch))))
        })
        .await?;
    if !changed {
        return Ok(false);
    }
    if let Some((candidate, launch)) = probe {
        manager
            .probe_launch_route(
                &candidate,
                &store,
                std::future::pending(),
                manager.startup_diagnostics(&agent_id),
                Some(launch),
            )
            .await?;
    }
    store
        .run(move |store| store.set_setting(&setting(&agent_id), &json!(installation_id)))
        .await?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::meta_store::SessionRow;

    #[test]
    fn stopped_history_needs_exact_session_and_message_evidence() {
        let method = "_farfold/session/history_outcome";
        let params =
            serde_json::json!({"sessionId":"s","userMessageId":"root","stopReason":"aborted"});
        assert_eq!(
            stopped_history_event(method, &params, "s", "opened").unwrap(),
            serde_json::json!({"kind":"historicalReplyStopped","nativeSessionId":"s","connectionId":"opened","userMessageId":"root"})
        );
        assert!(stopped_history_event("session/update", &params, "s", "opened").is_none());
        assert!(stopped_history_event(method, &params, "other", "opened").is_none());
        for (field, value) in [
            ("stopReason", "unknown"),
            ("other", "extra"),
            ("userMessageId", ""),
            ("userMessageId", "  "),
            ("userMessageId", "a\nb"),
            ("userMessageId", &"界".repeat(43)),
        ] {
            let mut changed = params.clone();
            changed[field] = serde_json::json!(value);
            assert!(stopped_history_event(method, &changed, "s", "opened").is_none());
        }
    }

    #[test]
    fn retains_copilot_program_required_by_old_sdk_conversation_after_clearing_choice() {
        let store = MetaStore::test_memory();
        let agent = super::super::recipes::COPILOT_LOGIN.registry_id;
        store.set_setting(&setting(agent), &json!(null)).unwrap();
        store
            .upsert_session(&SessionRow {
                id: "fixture".into(),
                agent_id: agent.into(),
                cwd: "/fixture".into(),
                native_session_id: Some("original".into()),
                title: None,
                config_options: Some(json!({
                    "_farfoldService": {
                        "kind": "configured",
                        "identity": {
                            "id": "service",
                            "model": "model",
                            "fingerprint": "fingerprint"
                        },
                        "copilotSdk": {
                            "installationId": "old-program",
                            "registeredModel": "provider/model"
                        }
                    }
                })),
                pinned: false,
                archived: true,
                created_at: 1,
                updated_at: 1,
            })
            .unwrap();
        assert!(retains_installation(&store, agent, "old-program").unwrap());
        assert!(!retains_installation(&store, agent, "another-program").unwrap());
    }
}
