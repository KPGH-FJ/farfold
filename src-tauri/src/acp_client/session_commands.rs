//! Tauri commands for the session layer (see `session.rs` for the
//! `AcpManager` implementation and wire types).

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use super::delivery_flow::Wake;
use super::delivery_observation::DeliveryChannel;
use super::draft_wait::DraftWaitReceipt;
use super::history_admission_commands::{HistoryPreparation, HistoryRequest};
use super::mutation::DeleteFailure;
use agent_client_protocol::schema::v1::ContentBlock;
use serde_json::Value;
use tauri::ipc::{Channel, JavaScriptChannelId};
use tauri::{AppHandle, Manager as _};

use crate::acp_client::manager::{AcpManager, require_agent_row, validate_cwd, validate_cwd_async};
pub use crate::acp_client::pump::ProcessEndedReceipt;
use crate::acp_client::pump::{
    FailedWorkCloseReceipt, SessionSink, StoppedToolCloseReceipt, UnconfirmedStopCloseReceipt,
};
use crate::acp_client::session::{
    InteractionReply, SessionListEntry, SessionOpenIntent, SessionOpenResult,
};
use crate::acp_client::session_index::{
    iso8601_millis, parse_config_map, same_dir, touch_session_row,
};
use crate::lifemodel;
use crate::logging;
use crate::meta_store::{
    AgentRow, LocalSessionDeleteError, MetaStore, SessionIndexRow, SessionRow,
};

pub(super) struct SessionOpenTarget {
    pub(super) row: AgentRow,
    pub(super) cwd: std::path::PathBuf,
    pub(super) config: Vec<(String, Value)>,
    pub(super) preparation: Option<HistoryPreparation>,
}

pub(super) async fn validate_session_open_target(
    agent: impl Future<Output = Result<AgentRow, String>>,
    cwd: &str,
    config_options: Option<Value>,
    history: Option<&HistoryRequest>,
) -> Result<SessionOpenTarget, String> {
    // Rejections before queueing still need to retire the renderer's exact
    // opening. Arm the pre-transport guard before any fallible validation.
    let preparation = history.map(|request| HistoryPreparation::new(request.progress.clone()));
    let row = agent.await?;
    let cwd = validate_cwd_async(cwd).await?;
    let config = parse_config_map(config_options)?;
    Ok(SessionOpenTarget {
        row,
        cwd,
        config,
        preparation,
    })
}

fn merge_sdk_draft_config(config: &mut Vec<(String, Value)>, draft: Value) -> Result<(), String> {
    const INVALID: &str = "无法确认草稿的模型选择，请检查后重试";
    let draft = draft.as_object().ok_or(INVALID)?;
    for (id, value) in draft {
        let max = match id.as_str() {
            "model" => 512,
            "thought_level" => 64,
            _ => return Err(INVALID.into()),
        };
        if value.as_str().is_none_or(|value| {
            value.is_empty()
                || value.len() > max
                || value.trim() != value
                || value.chars().any(char::is_control)
        }) {
            return Err(INVALID.into());
        }
    }
    for (id, value) in draft {
        if !config.iter().any(|(explicit, _)| explicit == id) {
            config.push((id.clone(), value.clone()));
        }
    }
    config.sort_by(|(left, _), (right, _)| left.cmp(right));
    Ok(())
}

#[cfg(test)]
mod sdk_draft_config_tests;

#[cfg(target_os = "macos")]
pub(super) async fn prepare_official_history(
    manager: &AcpManager,
    row: &crate::meta_store::AgentRow,
    cwd: &std::path::Path,
    native_id: &str,
    config: &[(String, Value)],
    store: &MetaStore,
    request: HistoryRequest,
) -> Result<super::history_admission::Permit, String> {
    let mut preparation = HistoryPreparation::new(request.progress.clone());
    let permit = manager
        .admit_cold_history(row, cwd, native_id, config, store, None, request)
        .await?;
    preparation.ready();
    Ok(permit)
}

/// Open (or resume) a session. `channel` receives every event for this
/// session: raw `session/update` params, `permissionRequest`, `turnEnd`,
/// `connectionLost`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn session_open(
    app: AppHandle,
    webview: tauri::Webview,
    window: tauri::Window,
    agent_id: String,
    cwd: String,
    native_session_id: Option<String>,
    expected_session_key: Option<String>,
    outcome_unconfirmed: Option<bool>,
    config_options: Option<Value>,
    draft_config_options: Option<Value>,
    service: Option<crate::credentials::ServiceSelection>,
    open_purpose: Option<String>,
    open_token: String,
    channel: Channel<Wake>,
    process_ended_channel: Channel<ProcessEndedReceipt>,
    admission_channel: Channel<super::history_admission_commands::HistoryAdmissionPhase>,
    draft_wait_channel: Option<JavaScriptChannelId>,
    prepared_intent: Option<String>,
) -> Result<SessionOpenResult, String> {
    // An empty native id means "create", never "load".
    let native_session_id = native_session_id.filter(|id| !id.is_empty());
    let resumed = native_session_id.is_some();
    if prepared_intent.is_some()
        && (resumed
            || service.is_none()
            || draft_wait_channel.is_none()
            || config_options.is_some()
            || draft_config_options.is_some()
            || !matches!(open_purpose.as_deref(), None | Some("conversation")))
    {
        return Err("无法确认新稿设置，请检查后重试。".into());
    }
    let intent = match open_purpose.as_deref() {
        Some("preparation") => SessionOpenIntent::Preparation,
        Some("service-reconnect") => SessionOpenIntent::ServiceReconnect,
        _ => SessionOpenIntent::Regular,
    };
    let service_reconnect = intent == SessionOpenIntent::ServiceReconnect;
    let existing_settings = service.is_none();
    if service_reconnect && !resumed {
        return Err("无法确认这段对话的原有连接".into());
    }
    let manager = app.state::<AcpManager>();
    let store = app.state::<MetaStore>();
    let request = native_session_id
        .as_ref()
        .map(|_| {
            HistoryRequest::from_window(
                &manager,
                &window,
                &open_token,
                &agent_id,
                &cwd,
                admission_channel,
            )
        })
        .transpose()?;
    let SessionOpenTarget {
        row,
        cwd,
        mut config,
        mut preparation,
    } = validate_session_open_target(
        require_agent_row(&app, &agent_id),
        &cwd,
        config_options,
        request.as_ref(),
    )
    .await?;
    super::session_index::verify_saved_work_location(
        expected_session_key.as_deref(),
        &agent_id,
        &cwd,
        native_session_id.as_deref(),
    )?;
    // The renderer can already know this outcome while its saved draft state
    // is on the way to SQLite. A missing hint never relaxes the durable guard.
    if resumed
        && outcome_unconfirmed == Some(true)
        && super::session::can_continue_unknown_history(&row)
    {
        return Err(super::session::UNSAFE_HISTORY_CONTINUATION.into());
    }
    if let Some(draft) = draft_config_options
        && !resumed
        && service.is_none()
        && matches!(open_purpose.as_deref(), None | Some("conversation"))
        && super::recipes::public_sdk_package(&row).is_some()
        && super::pi_sdk::selected(&store, &row.id)?.is_some()
    {
        merge_sdk_draft_config(&mut config, draft)?;
    }
    let explicit_check = open_purpose.as_deref() == Some(super::codex_daily::PURPOSE);
    let previous = native_session_id
        .as_ref()
        .map(|id| store.codex_app_server_owner_for(&agent_id, id, &cwd.to_string_lossy()))
        .transpose()?
        .flatten();
    use crate::meta_store::codex_app_server::WorkScope;
    let explicit_work = super::codex_work::requested_scope(open_purpose.as_deref());
    let work = explicit_work.or_else(|| previous.as_ref()?.work_scope());
    if work.is_some() {
        if !crate::browser_workspace::caller_allowed(&webview)
            || service.is_some()
            || explicit_check
            || (explicit_work.is_some() && resumed)
        {
            return Err("无法确认这段对话的账号来源".into());
        }
        if resumed && outcome_unconfirmed == Some(true) {
            return Err(super::session::UNSAFE_HISTORY_CONTINUATION.into());
        }
    } else if explicit_check || previous.is_some() {
        if !crate::browser_workspace::caller_allowed(&webview)
            || service.is_some()
            || service_reconnect
            || (explicit_check && resumed)
        {
            return Err("无法确认这段对话的账号来源".into());
        }
        #[cfg(not(target_os = "macos"))]
        return Err("当前系统暂不支持打开这段对话".into());
        #[cfg(target_os = "macos")]
        {
            let delivery =
                DeliveryChannel::new(&manager, &window, &agent_id, &open_token, channel)?;
            let history = if let Some(native_id) = native_session_id.as_deref() {
                let request = request.ok_or("无法确认读取许可，本次尚未开始")?;
                if let Some(preparation) = &mut preparation {
                    preparation.ready();
                }
                Some(
                    prepare_official_history(
                        &manager, &row, &cwd, native_id, &config, &store, request,
                    )
                    .await?,
                )
            } else {
                None
            };
            let official = super::codex_daily::open(
                &app,
                &store,
                super::codex_daily::OpenRequest {
                    row,
                    cwd,
                    native_id: native_session_id,
                    options: config,
                },
                history,
            )
            .await?;
            let opened = official.result;
            delivery.send(serde_json::json!({
                "kind":"sessionOpening", "openToken":open_token, "connectionId":opened.connection_id,
                "sessionId":opened.native_session_id, "cwd":opened.cwd,
            })).map_err(|_| "未能显示这段已保存的对话，请从列表打开")?;
            if resumed {
                for update in official.replay {
                    delivery
                        .send(update)
                        .map_err(|_| "未能完整读取对话内容，请重试")?;
                }
                delivery.send(serde_json::json!({"kind":"session_history_complete", "openToken":open_token}))
                    .map_err(|_| "未能完整读取对话内容，请重试")?;
            }
            return Ok(opened);
        }
    }
    #[cfg(target_os = "macos")]
    if !resumed
        && work.is_none()
        && service.is_none()
        && intent != SessionOpenIntent::Preparation
        && super::extension_inventory::launch::codex_registration(&row.id)
    {
        let data = app.path().app_data_dir().map_err(|_| "无法读取安装目录")?;
        if super::codex_daily::descriptor(&row, &data, &store)?.is_some() {
            return Err("请先核对账号和权限再打开新对话".into());
        }
    }
    let draft_wait = if let Some(channel) = draft_wait_channel {
        if resumed || !crate::browser_workspace::caller_allowed(&webview) {
            return Err("无法确认草稿连接，本次未开始".into());
        }
        let owner = manager
            .history_admission
            .owner(&window, &open_token, &agent_id)
            .map_err(super::cold_history_open::error)?;
        let wait = manager.draft_waits.register(&open_token, owner)?;
        if let Some(reference) = prepared_intent {
            let selected = super::compute_dispatch::preparation::claim(
                &manager,
                &store,
                &window,
                &reference,
                &row,
                &cwd,
                service.as_ref(),
            )?;
            wait.preparation
                .set(selected)
                .map_err(|_| "请重新打开草稿")?;
        }
        channel
            .channel_on(webview)
            .send(DraftWaitReceipt {
                open_token: open_token.clone(),
            })
            .map_err(|_| "无法确认草稿连接，本次未开始")?;
        Some(wait)
    } else {
        None
    };
    // One authoritative cold admission, before any browser transport or
    // process preparation. The admitted-open method must never enqueue again.
    let channel = DeliveryChannel::new(&manager, &window, &agent_id, &open_token, channel)?;
    let delivery_failed = Arc::new(AtomicBool::new(false));
    let delivery_state = delivery_failed.clone();
    let event_channel = channel.clone();
    let events: SessionSink = Arc::new(move |value| {
        if event_channel.send(value).is_err() {
            delivery_state.store(true, Ordering::SeqCst);
        }
    });
    // The connected tool starts without page permission. Preview opens use the
    // separate discovery path and do not receive this transient transport.
    use super::browser_capability::OpenOffer;
    use super::transient_mcp::McpUnavailable;
    let (history, (mcp, browser_unavailable)) = manager
        .prepare_history_open(
            &row,
            &cwd,
            native_session_id.as_deref(),
            &config,
            &store,
            service.as_ref(),
            request,
            || {
                if let Some(preparation) = &mut preparation {
                    preparation.ready();
                }
                if work.is_some() {
                    (None, Some(McpUnavailable::NotEnabledForConversation))
                } else if intent == SessionOpenIntent::Regular
                    && super::recipes::public_sdk_package(&row).is_some()
                {
                    // The same registration can own old ACP conversations and
                    // new SDK ones. Resolve the transport on the actual launch.
                    (Some(OpenOffer::ForInstalledSdk(app.clone())), None)
                } else if super::browser_capability::eligible(&row) {
                    match super::browser_capability::prepare(
                        &app,
                        &app.state::<crate::browser_sharing::BrowserSharing>(),
                        &row,
                        &cwd,
                    ) {
                        Ok(mcp) => (Some(OpenOffer::Prepared(mcp)), None),
                        Err(_) => {
                            logging::warn(
                                "acp_client",
                                format_args!("browser tool preparation unavailable"),
                            );
                            (None, Some(McpUnavailable::PreparationFailed))
                        }
                    }
                } else {
                    (None, Some(McpUnavailable::SourceNotReviewed))
                }
            },
        )
        .await?;
    let open = || async {
        manager
            .open_session_admitted_with_mcp(
                &row,
                &cwd,
                native_session_id.clone(),
                config,
                events,
                &store,
                service,
                mcp,
                browser_unavailable,
                history,
                Some(open_token.clone()),
                draft_wait.as_deref(),
                work.map(SessionOpenIntent::OfficialWork).unwrap_or(intent),
            )
            .await
    };
    let outcome = if resumed {
        open().await
    } else {
        crate::work_policy::admit(&store, &agent_id, &cwd, open).await
    };
    let opened = match outcome {
        Ok(opened) => opened,
        Err(error) => {
            logging::warn(
                "acp_client",
                format_args!(
                    "session_open failed: {agent_id} on {} (native: {:?}): {error}",
                    cwd.display(),
                    native_session_id
                ),
            );
            return Err(error);
        }
    };
    logging::info(
        "acp_client",
        format_args!(
            "session_open: {agent_id} on {} → {} (resumed: {resumed})",
            cwd.display(),
            opened.session_id
        ),
    );
    let connection = manager.session_connection(&agent_id, &cwd, &opened.session_id)?;
    if work.is_some() != connection.single_session_worker {
        return Err("无法确认这段对话的账号来源".into());
    }
    {
        // Drain-before-register => failed open, never a usable unobservable route.
        // Register-before-drain => one sink held by that exact SessionEntry.
        let mut entries = connection.sessions.lock().map_err(|_| "无法读取对话状态")?;
        let entry = entries
            .get_mut(&opened.session_id)
            .ok_or("Agent 连接已结束，请重试")?;
        entry.observe_process_end(
            &opened.connection_id,
            Arc::new(move |receipt| {
                let _ = process_ended_channel.send(receipt);
            }),
        )?;
    }
    let session_operations = super::session_fork::capabilities(&connection, &opened.session_id);
    let workspace_access = super::workspace_access::capability(&connection);
    let identity_read = super::identity_read::capability(&connection);
    let session_tool_inventory =
        super::session_tools::opened_capability(&connection, &opened.session_id, &opened.response);
    let legacy_thought_mode_mirror = if resumed || opened.connection_id != connection.connection_id
    {
        None
    } else if connection.sdk_installation_id.is_some() {
        super::session_config::pi::sdk_thought_mode_mirror(&opened.response)
    } else {
        opened.declared_thought_mode_mirror.filter(|_| {
            super::session_config::pi::reviewed_component(&row, connection.handshake.get())
        })
    };
    let legacy_reasoning_effort_noop_model = if !resumed
        && intent == SessionOpenIntent::Regular
        && existing_settings
        && opened.config_options_modern
        && opened.connection_id == connection.connection_id
        && row.id == "registry:autohand"
    {
        app.path().app_data_dir().ok().and_then(|data| {
            super::session_config::autohand::legacy_reasoning_effort_noop_model(
                &row,
                &connection,
                &store,
                &data,
                &opened.response,
            )
        })
    } else {
        None
    };
    super::compute_dispatch::observe_settings(&store, &row.id, &connection, &opened.config_check);
    let source = connection.service;
    let cwd_string = cwd.to_string_lossy().into_owned();
    if resumed {
        if delivery_failed.load(Ordering::SeqCst) {
            return Err("未能完整读取对话内容，请重试".into());
        }
        channel
            .send(serde_json::json!({"kind":"session_history_complete", "openToken":open_token}))
            .map_err(|_| "未能完整读取对话内容，请重试")?;
    }
    Ok(SessionOpenResult {
        conversation_access: None,
        workspace_write_verified: work == Some(WorkScope::WorkspaceWrite),
        read_only_work_verified: work == Some(WorkScope::ReadOnly),
        history_empty_confirmed: opened.history_empty_confirmed,
        identity_read,
        session_tool_inventory,
        workspace_access,
        session_operations,
        connection_id: opened.connection_id,
        service: source.as_ref().map(|s| s.identity.clone()),
        service_model_value: source.as_ref().map(|s| s.model_id.clone()),
        service_context: source.map(|s| s.revision),
        service_binding: connection
            .life
            .resource
            .get()
            .map(|binding| binding.display()),
        native_session_id: opened.session_id,
        cwd: cwd_string,
        config_options: opened.config_options.unwrap_or(Value::Null),
        config_options_modern: opened.config_options_modern,
        legacy_thought_mode_mirror,
        legacy_reasoning_effort_noop_model,
        config_check: opened.config_check,
        permission_config_id: opened.permission_config_id,
        permission_state: opened.permission_state,
        permission_effect: opened.permission_effect,
        modes: (!opened.config_options_modern)
            .then(|| opened.response.get("modes").cloned())
            .flatten(),
        models: opened.response.get("models").cloned(),
        meta: opened.response.get("_meta").cloned(),
        resumed,
        warnings: opened.warnings,
    })
}

/// Send a prompt; resolves once the request is sent. Turn completion arrives
/// on the session channel as `{kind:"turnEnd"}`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn session_codex_short_text(
    app: AppHandle,
    webview: tauri::Webview,
    agent_id: String,
    cwd: String,
    session_id: String,
    connection_id: String,
    permit: String,
    text: String,
) -> super::codex_daily::ShortTextOutcome {
    use super::codex_daily::ShortTextOutcome;
    if !crate::browser_workspace::caller_allowed(&webview)
        || !app
            .state::<crate::storage_recovery::StorageRecoveryState>()
            .allows("session_codex_short_text")
    {
        return ShortTextOutcome::Rejected {
            message: "目前无法确认这条消息的发送条件",
        };
    }
    #[cfg(target_os = "macos")]
    {
        super::codex_daily::dispatch(
            &app,
            super::codex_daily::AttemptInput {
                agent_id,
                cwd,
                session_id,
                connection_id,
                permit,
                text,
            },
        )
        .await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (agent_id, cwd, session_id, connection_id, permit, text);
        ShortTextOutcome::Rejected {
            message: "当前系统暂不支持发送这条消息",
        }
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptAdmission {
    status: &'static str,
    reason: Option<&'static str>,
}

fn prompt_failure_admission(error: &str) -> PromptAdmission {
    let reason = match error {
        "WORK_DISABLED" => "work_disabled",
        "FAILED: PROMPT_QUEUE_FULL" => "send_wait_limit",
        "FAILED: PROMPT_QUEUE_PAYLOAD" => "send_wait_payload",
        "FAILED: PROMPT_QUEUE_CANCELLED" => "send_wait_cancelled",
        "FAILED: PROMPT_QUEUE_TIMEOUT" => "send_wait_timeout",
        "FAILED: PROMPT_ATTACHMENT_UNAVAILABLE" => "attachment_unavailable",
        "FAILED: PROMPT_QUEUE_UNAVAILABLE" => "unavailable",
        "UNAVAILABLE" | "FAILED: SESSION_UNAVAILABLE" => "unavailable",
        "FAILED:PROMPT_EMBEDDED_CONTEXT_UNKNOWN" => "embedded_context_unknown",
        "FAILED:PROMPT_EMBEDDED_CONTEXT_UNSUPPORTED" => "embedded_context_unsupported",
        "FAILED:PROMPT_AUDIO_UNKNOWN" => "audio_unknown",
        "FAILED:PROMPT_AUDIO_UNSUPPORTED" => "audio_unsupported",
        "FAILED:PROMPT_AUDIO_LIMIT" => "audio_limit",
        "FAILED:PROMPT_AUDIO_DURATION_LIMIT" => "audio_duration_limit",
        "FAILED:PROMPT_AUDIO_FORMAT_UNSUPPORTED" => "audio_format_unsupported",
        "FAILED:PROMPT_AUDIO_INVALID" => "audio_invalid",
        "FAILED:PROMPT_IMAGE_TRANSPORT_UNSUPPORTED" => "image_transport_unsupported",
        "FAILED: PROMPT_IMAGE_MODEL_UNSUPPORTED" => "image_model_unsupported",
        "FAILED: PROMPT_IMAGE_DISABLED_BY_SETTINGS" => "image_disabled_by_settings",
        "FAILED: PROMPT_PERMISSION_SCOPE_UNVERIFIED" => "permission_scope_unverified",
        "FAILED: SERVICE_UNAVAILABLE" => "service_unavailable",
        error if error.starts_with("FAILED: CONFIG_") => {
            if error.contains("RECORD_FAILED") {
                "config_record_failed"
            } else if error.contains("CONFIRMATION_REQUIRED") {
                "config_confirmation_required"
            } else {
                "config_blocked"
            }
        }
        // `FAILED:` is a known pre-wire rejection, not an unknown outcome.
        error if error.starts_with("FAILED:") => "failed",
        _ => {
            return PromptAdmission {
                status: "unknown",
                reason: Some("uncertain"),
            };
        }
    };
    PromptAdmission {
        status: "rejected",
        reason: Some(reason),
    }
}

#[cfg(test)]
#[test]
fn permission_scope_rejection_is_definite_only_with_pre_dispatch_failure_prefix() {
    let rejected = serde_json::to_value(prompt_failure_admission(
        "FAILED: PROMPT_PERMISSION_SCOPE_UNVERIFIED",
    ))
    .unwrap();
    assert_eq!(
        rejected,
        serde_json::json!({"status":"rejected","reason":"permission_scope_unverified"})
    );
    for unknown in [
        "PROMPT_PERMISSION_SCOPE_UNVERIFIED",
        "lost reply",
        "timeout",
    ] {
        let unknown = serde_json::to_value(prompt_failure_admission(unknown)).unwrap();
        assert_eq!(
            unknown,
            serde_json::json!({"status":"unknown","reason":"uncertain"})
        );
    }
}

#[cfg(test)]
#[test]
fn send_wait_timeout_serialization_requires_exact_unsent_native_code() {
    assert_eq!(
        serde_json::to_value(prompt_failure_admission("FAILED: PROMPT_QUEUE_TIMEOUT")).unwrap(),
        serde_json::json!({"status":"rejected","reason":"send_wait_timeout"})
    );
    assert_eq!(
        serde_json::to_value(prompt_failure_admission("FAILED: PROMPT_QUEUE_CANCELLED")).unwrap(),
        serde_json::json!({"status":"rejected","reason":"send_wait_cancelled"})
    );
    assert_eq!(
        serde_json::to_value(prompt_failure_admission(
            "FAILED: PROMPT_ATTACHMENT_UNAVAILABLE"
        ))
        .unwrap(),
        serde_json::json!({"status":"rejected","reason":"attachment_unavailable"})
    );
    for error in [
        "PROMPT_ATTACHMENT_UNAVAILABLE",
        "PROMPT_QUEUE_TIMEOUT",
        "session prompt deadline elapsed",
        "lost reply",
        "cancel unconfirmed",
    ] {
        assert_eq!(
            serde_json::to_value(prompt_failure_admission(error)).unwrap(),
            serde_json::json!({"status":"unknown","reason":"uncertain"})
        );
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn session_prompt(
    app: AppHandle,
    window: tauri::Window,
    agent_id: String,
    cwd: String,
    session_id: String,
    content: Value,
    draft_input: Option<Value>,
    prepared_intent: Option<String>,
    connection_id: Option<String>,
    expected_current: Value,
    prompt_token: String,
    admission_channel: Channel<super::active_prompt::Progress>,
) -> Result<PromptAdmission, String> {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(60);
    let cwd = validate_cwd_async(&cwd).await?;
    let store = app.state::<MetaStore>();
    if let Some(owner) =
        store.codex_app_server_owner_for(&agent_id, &session_id, &cwd.to_string_lossy())?
    {
        if owner.work_scope().is_none() {
            return Err("这段对话目前只可核对连接，发送尚未开放".into());
        }
        let connection =
            app.state::<AcpManager>()
                .session_connection(&agent_id, &cwd, &session_id)?;
        if !connection.single_session_worker
            || connection_id.as_deref() != Some(&connection.connection_id)
        {
            return Err("无法确认这段对话的账号来源".into());
        }
    }
    let manager = app.state::<AcpManager>();
    let Ok(resource) = super::compute_dispatch::check(
        &manager,
        &store,
        super::compute_dispatch::Submission {
            agent: &agent_id,
            cwd: &cwd,
            session: &session_id,
            current: &expected_current,
            token: &prompt_token,
            content: &content,
            draft: draft_input,
            reference: prepared_intent.as_deref(),
            caller: prepared_intent.as_deref().and_then(|reference| {
                super::compute_dispatch::preparation::owner(&manager, &window, reference).ok()
            }),
            connection: connection_id.as_deref(),
        },
    ) else {
        return Ok(prompt_failure_admission("FAILED: SERVICE_UNAVAILABLE"));
    };
    let blocks: Vec<ContentBlock> = serde_json::from_value(content)
        .map_err(|error| format!("invalid prompt content: {error}"))?;
    if blocks.is_empty() {
        return Err("prompt content is empty".to_string());
    }
    // LifeModel seam (D8): approved canonical context prepends the
    // prompt. Empty while injection is unimplemented → no-op.
    let context_agent = agent_id.clone();
    let mut prompt = store
        .run(move |s| Ok(lifemodel::context_blocks_for_prompt(s, &context_agent)))
        .await?;
    prompt.extend(blocks);
    let owner = manager
        .prompt_admission
        .owner(&window, &prompt_token, &agent_id)
        .map_err(super::active_prompt::failure)?;
    let outcome = match connection_id {
        None => Err("FAILED: SESSION_UNAVAILABLE".into()),
        Some(connection_id) => {
            manager
                .admit_prompt(super::active_prompt::Input {
                    agent: &agent_id,
                    cwd: &cwd,
                    session: &session_id,
                    blocks: prompt,
                    store: &store,
                    request: super::active_prompt::Request {
                        resource,
                        owner,
                        connection_id,
                        expected_current,
                        deadline,
                        progress: Arc::new(move |progress| {
                            admission_channel
                                .send(progress)
                                .map_err(|_| "无法确认发送等待状态".into())
                        }),
                    },
                })
                .await
        }
    };
    match outcome {
        Ok(()) => {
            // Metadata failure cannot turn an accepted message into a retry.
            let _ = store
                .run(move |store| {
                    touch_session_row(
                        store,
                        &agent_id,
                        &cwd.to_string_lossy(),
                        &session_id,
                        None,
                        None,
                    )
                })
                .await;
            Ok(PromptAdmission {
                status: "accepted",
                reason: None,
            })
        }
        Err(error) => Ok(prompt_failure_admission(&error)),
    }
}

#[cfg(test)]
#[path = "session_commands/prompt_context_admission_tests.rs"]
mod prompt_context_admission_tests;

/// `session/set_mode` for agents that expose `modes` outside
/// `configOptions` (the frontend routes the synthetic `mode` option here).
#[tauri::command]
pub async fn session_set_mode(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    mode_id: String,
) -> Result<(), String> {
    let cwd = validate_cwd_async(&cwd).await?;
    app.state::<AcpManager>()
        .session_set_mode(&agent_id, &cwd, &session_id, &mode_id)
        .await
}

/// A capability-reported task only; no command/PID fallback.
#[tauri::command]
pub async fn session_stop_task(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    connection_id: String,
    task_id: String,
) -> Result<Value, String> {
    let cwd = validate_cwd_async(&cwd).await?;
    app.state::<AcpManager>()
        .session_stop_task(&agent_id, &cwd, &session_id, &connection_id, &task_id)
        .await
}

/// `session/cancel` for a running turn.
#[tauri::command]
pub async fn session_cancel(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
) -> Result<(), String> {
    let cwd = validate_cwd_async(&cwd).await?;
    app.state::<AcpManager>()
        .session_cancel(&agent_id, &cwd, &session_id)
        .await
}

/// `session/set_config_option`; returns full options and their confirmed check.
#[tauri::command]
pub async fn session_set_config(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    config_id: String,
    value: Value,
) -> Result<Value, String> {
    let cwd = validate_cwd_async(&cwd).await?;
    app.state::<AcpManager>()
        .session_set_config(&agent_id, &cwd, &session_id, &config_id, value)
        .await
}

#[tauri::command]
pub async fn session_confirm_config(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    displayed: Value,
    connection_id: Option<String>,
    restore_selection: Option<Value>,
) -> Result<Value, String> {
    let cwd = validate_cwd_async(&cwd).await.map_err(|error| {
        super::restore_confirmation::Code::CwdInvalid
            .for_restore(restore_selection.is_some(), error)
    })?;
    app.state::<AcpManager>()
        .confirm_config_selection(
            &agent_id,
            &cwd,
            &session_id,
            displayed,
            connection_id,
            restore_selection,
        )
        .await
}

/// Answer a `session/request_permission` shown via the session channel.
#[tauri::command]
pub fn session_permission_respond(
    app: AppHandle,
    request_id: String,
    option_id: Option<String>,
    session_id: Option<String>,
    request_owner: Option<Value>,
) -> Result<InteractionReply, String> {
    app.state::<AcpManager>().permission_respond_owned(
        &request_id,
        option_id.as_deref(),
        session_id.as_deref(),
        request_owner.as_ref(),
    )
}

/// Answer a pending `elicitation/create` (form mode): `accept` with
/// `content` values, `decline`, or `cancel`.
#[tauri::command]
pub fn session_elicitation_respond(
    app: AppHandle,
    request_id: String,
    session_id: Option<String>,
    request_owner: Option<Value>,
    action: String,
    content: Option<Value>,
) -> Result<InteractionReply, String> {
    let manager = app.state::<AcpManager>();
    if request_owner.is_none()
        && let Some(session_id) = session_id.as_deref()
    {
        return manager.elicitation_respond(&request_id, session_id, &action, content);
    }
    super::elicitation::respond(
        &manager.pending_elicitations,
        &request_id,
        session_id.as_deref(),
        request_owner.as_ref(),
        &action,
        content,
    )
}

/// Agent-side `session/list` merged with Farfold's session index rows for
/// this `(agent_id, cwd)`. Agent-reported entries win on `source: "agent"`;
/// Farfold-only rows keep `source: "farfold"`.
#[tauri::command]
pub async fn session_list(
    app: AppHandle,
    agent_id: String,
    cwd: String,
) -> Result<Vec<SessionListEntry>, String> {
    let cwd = validate_cwd_async(&cwd).await?;
    let cwd_string = cwd.to_string_lossy().into_owned();
    let manager = app.state::<AcpManager>();
    let store = app.state::<MetaStore>();
    // A remote failure must not hide the local index: fall back to
    // Farfold rows only (the protocol tap keeps the wire evidence).
    let remote = manager
        .agent_session_list(&agent_id, &cwd)
        .await
        .unwrap_or_default();
    let list_agent = agent_id.clone();
    let list_cwd = cwd_string.clone();
    let (rows, dismissed) = store
        .run(move |store| {
            Ok((
                store.list_sessions_for(&list_agent, &list_cwd)?,
                store.list_dismissed().unwrap_or_default(),
            ))
        })
        .await?;
    Ok(merge_session_list(
        &agent_id, &cwd, &remote, &rows, &dismissed,
    ))
}

fn merge_session_list(
    agent_id: &str,
    cwd: &Path,
    remote: &[Value],
    rows: &[SessionRow],
    dismissed: &HashSet<String>,
) -> Vec<SessionListEntry> {
    let cwd_string = cwd.to_string_lossy();
    let mut meta_by_native: HashMap<String, &SessionRow> = rows
        .iter()
        .filter_map(|row| row.native_session_id.clone().map(|id| (id, row)))
        .collect();
    let mut entries = Vec::new();
    for info in remote {
        let Some(native) = info.get("sessionId").and_then(Value::as_str) else {
            continue;
        };
        let info_cwd = info
            .get("cwd")
            .and_then(Value::as_str)
            .unwrap_or(&cwd_string);
        if !same_dir(info_cwd, cwd) {
            continue;
        }
        // Tombstoned sessions (discarded drafts, deletes) must not
        // reappear from the agent-side list.
        if MetaStore::session_list_is_dismissed(dismissed, agent_id, &cwd_string, native) {
            continue;
        }
        let meta = meta_by_native.remove(native);
        entries.push(SessionListEntry {
            id: meta.map(|row| row.id.clone()),
            native_session_id: native.to_string(),
            title: info
                .get("title")
                .and_then(Value::as_str)
                .map(str::to_string)
                .or_else(|| meta.and_then(|row| row.title.clone())),
            updated_at: info
                .get("updatedAt")
                .and_then(Value::as_str)
                .and_then(iso8601_millis)
                .or_else(|| meta.map(|row| row.updated_at)),
            source: "agent".to_string(),
            pinned: meta.is_some_and(|row| row.pinned),
            archived: meta.is_some_and(|row| row.archived),
        });
    }
    for row in meta_by_native.into_values() {
        let Some(native) = row.native_session_id.clone() else {
            continue;
        };
        entries.push(SessionListEntry {
            id: Some(row.id.clone()),
            native_session_id: native,
            title: row.title.clone(),
            updated_at: Some(row.updated_at),
            source: "farfold".to_string(),
            pinned: row.pinned,
            archived: row.archived,
        });
    }
    entries.sort_by_key(|entry| std::cmp::Reverse(entry.updated_at));
    entries
}

#[cfg(test)]
#[path = "session_commands/session_list_tests.rs"]
mod session_list_tests;

/// Retain an uncertain remote close until the Agent confirms or the connection ends.
#[tauri::command]
pub async fn session_close(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    allow_already_closed: Option<bool>,
    reconnect_connection_id: Option<String>,
) -> Result<(), String> {
    let cwd = validate_cwd_async(&cwd).await?;
    if app
        .state::<MetaStore>()
        .codex_app_server_owner(&super::session_index::session_row_id(
            &agent_id,
            &cwd.to_string_lossy(),
            &session_id,
        ))?
        .is_some_and(|owner| owner.work_scope().is_none())
    {
        return Ok(());
    }
    let manager = app.state::<AcpManager>();
    if let Some(connection_id) = reconnect_connection_id {
        manager
            .close_session_for_reconnect(&agent_id, &cwd, &session_id, &connection_id)
            .await
    } else if allow_already_closed.unwrap_or(false) {
        manager
            .close_session_for_auth(&agent_id, &cwd, &session_id)
            .await
    } else {
        manager.close_session(&agent_id, &cwd, &session_id).await
    }
}

/// Read the owning pump's current proof without requesting Agent work.
#[tauri::command]
pub async fn session_check_unapproved_stopped_close(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    connection_id: String,
) -> Result<Option<StoppedToolCloseReceipt>, String> {
    let cwd = validate_cwd_async(&cwd).await?;
    app.state::<AcpManager>()
        .check_unapproved_stopped_close(&agent_id, &cwd, &session_id, &connection_id)
        .await
}

/// Close only the exact session, tool and stop shown for explicit review.
#[tauri::command]
pub async fn session_close_unapproved_stopped(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    connection_id: String,
    tool_call_id: String,
    proof_id: String,
) -> Result<StoppedToolCloseReceipt, String> {
    let cwd = validate_cwd_async(&cwd).await?;
    app.state::<AcpManager>()
        .close_unapproved_stopped(
            &agent_id,
            &cwd,
            &session_id,
            &connection_id,
            tool_call_id,
            proof_id,
        )
        .await
}

/// Read whether a matched failed request can safely end its one local connection.
#[tauri::command]
pub async fn session_check_unconfirmed_stop_close(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    connection_id: String,
) -> Result<Option<UnconfirmedStopCloseReceipt>, String> {
    let cwd = validate_cwd_async(&cwd).await?;
    app.state::<AcpManager>()
        .check_unconfirmed_stop_close(&agent_id, &cwd, &session_id, &connection_id)
        .await
}

#[tauri::command]
pub async fn session_close_unconfirmed_stop(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    connection_id: String,
    proof_id: String,
) -> Result<UnconfirmedStopCloseReceipt, String> {
    let cwd = validate_cwd_async(&cwd).await?;
    app.state::<AcpManager>()
        .close_unconfirmed_stop(&agent_id, &cwd, &session_id, &connection_id, proof_id)
        .await
}

#[tauri::command]
pub async fn prepare_failed_work_close(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    connection_id: String,
) -> Result<Option<FailedWorkCloseReceipt>, String> {
    let cwd = validate_cwd_async(&cwd).await?;
    app.state::<AcpManager>()
        .prepare_failed_work_close(&agent_id, &cwd, &session_id, &connection_id)
        .await
}

/// The reply confirms local process exit only. The earlier result is unknown.
#[tauri::command]
pub async fn close_failed_work(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    connection_id: String,
    proof_id: String,
) -> Result<FailedWorkCloseReceipt, String> {
    let cwd = validate_cwd_async(&cwd).await?;
    app.state::<AcpManager>()
        .close_failed_work(&agent_id, &cwd, &session_id, &connection_id, proof_id)
        .await
}

/// Explicitly recheck a configuration without closing or deleting the Agent's
/// conversation. The pump must confirm this route is idle before detaching.
#[tauri::command]
pub async fn session_detach_for_config_check(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    allow_already_detached: Option<bool>,
) -> Result<(), String> {
    let cwd = validate_cwd_async(&cwd).await?;
    app.state::<AcpManager>()
        .detach_session_for_config_check(
            &agent_id,
            &cwd,
            &session_id,
            allow_already_detached.unwrap_or(false),
        )
        .await
}

/// Upsert the session index row (called after open/prompt; `title` may be
/// the first message's first 40 chars, supplied by the caller).
#[tauri::command]
pub fn session_touch(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    title: Option<String>,
    config_options: Option<Value>,
    expected_session_key: Option<String>,
) -> Result<SessionRow, String> {
    let cwd = validate_cwd(&cwd)?;
    super::session_index::touch_resolved_session(
        &app.state::<MetaStore>(),
        &agent_id,
        &cwd,
        &session_id,
        title.as_deref(),
        config_options,
        expected_session_key.as_deref(),
    )
}

/// Rename a session index row (row id = `agent:cwd:nativeSessionId`).
#[tauri::command]
pub fn session_meta_rename(
    app: AppHandle,
    session_id: String,
    title: String,
) -> Result<SessionRow, String> {
    let store = app.state::<MetaStore>();
    store.edit_session_metadata(&session_id, Some(&title), None)
}

/// Pin/unpin a session index row.
#[tauri::command]
pub fn session_meta_pin(
    app: AppHandle,
    session_id: String,
    pinned: bool,
) -> Result<SessionRow, String> {
    let store = app.state::<MetaStore>();
    store.edit_session_metadata(&session_id, None, Some(pinned))
}

/// Archive/unarchive a session index row.
#[tauri::command]
pub async fn session_meta_archive(
    app: AppHandle,
    session_id: String,
    archived: bool,
    expected_cwd: Option<String>,
) -> Result<SessionRow, String> {
    if app
        .state::<MetaStore>()
        .codex_app_server_owner(&session_id)?
        .is_some()
    {
        return Err("这段对话暂时无法归档".into());
    }
    app.state::<AcpManager>()
        .archive_session_checked(
            &app.state::<MetaStore>(),
            session_id,
            archived,
            expected_cwd,
        )
        .await
}

#[derive(Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SessionDeleteAgentResult {
    Deleted,
    Unsupported,
    Unconfirmed,
}

#[derive(Clone, Copy, serde::Serialize)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum SessionDeleteFailure {
    LocalNotRemoved {
        agent: Option<SessionDeleteAgentResult>,
        #[serde(
            rename = "connectionClosed",
            skip_serializing_if = "delete_connection_open"
        )]
        connection_closed: bool,
    },
    LocalRemovalUnknown {
        agent: SessionDeleteAgentResult,
        #[serde(
            rename = "connectionClosed",
            skip_serializing_if = "delete_connection_open"
        )]
        connection_closed: bool,
    },
}

fn delete_connection_open(value: &bool) -> bool {
    !*value
}

#[cfg(test)]
#[test]
fn session_delete_reports_the_agent_result_separately_from_local_failure() {
    use serde_json::json;

    for (agent, wire) in [
        (SessionDeleteAgentResult::Deleted, "deleted"),
        (SessionDeleteAgentResult::Unsupported, "unsupported"),
        (SessionDeleteAgentResult::Unconfirmed, "unconfirmed"),
    ] {
        assert_eq!(serde_json::to_value(agent).unwrap(), json!(wire));
        assert_eq!(
            serde_json::to_value(SessionDeleteFailure::LocalNotRemoved {
                agent: Some(agent),
                connection_closed: false
            })
            .unwrap(),
            json!({"code":"localNotRemoved","agent":wire})
        );
        assert_eq!(
            serde_json::to_value(SessionDeleteFailure::LocalRemovalUnknown {
                agent,
                connection_closed: false
            })
            .unwrap(),
            json!({"code":"localRemovalUnknown","agent":wire})
        );
    }
    assert_eq!(
        serde_json::to_value(SessionDeleteFailure::LocalNotRemoved {
            agent: None,
            connection_closed: false
        })
        .unwrap(),
        json!({"code":"localNotRemoved","agent":null})
    );
    assert_eq!(
        serde_json::to_value(SessionDeleteFailure::LocalNotRemoved {
            agent: Some(SessionDeleteAgentResult::Deleted),
            connection_closed: true,
        })
        .unwrap(),
        json!({"code":"localNotRemoved","agent":"deleted","connectionClosed":true})
    );
}

/// Request official Agent deletion and commit the local removal and history
/// filter together. A local failure retains the distinct Agent-side result.
///
/// `native_session_id` is passed explicitly so callers can also delete
/// agent-side sessions that have no index row. The returned value reports the
/// agent-side outcome so the UI can state residue honestly:
/// `"deleted"`, `"unsupported"` (no remote deletion requested), or
/// `"unconfirmed"` (the Agent-side result could not be confirmed).
#[tauri::command]
pub async fn session_delete(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    native_session_id: String,
) -> Result<SessionDeleteAgentResult, SessionDeleteFailure> {
    let cwd =
        validate_cwd_async(&cwd)
            .await
            .map_err(|_| SessionDeleteFailure::LocalNotRemoved {
                agent: None,
                connection_closed: false,
            })?;
    delete_session_in_scope(
        &app.state::<AcpManager>(),
        &app.state::<MetaStore>(),
        &agent_id,
        &cwd,
        &native_session_id,
    )
    .await
}

pub(super) async fn delete_session_in_scope(
    manager: &AcpManager,
    store: &MetaStore,
    agent_id: &str,
    cwd: &std::path::Path,
    native_session_id: &str,
) -> Result<SessionDeleteAgentResult, SessionDeleteFailure> {
    let cwd_string = cwd.to_string_lossy().into_owned();
    let row_id = MetaStore::dismissed_id(agent_id, &cwd_string, native_session_id);
    let guarded_id = row_id.clone();
    if store
        .run(move |store| {
            if store.codex_app_server_owner(&guarded_id)?.is_some() {
                return Err("这段对话暂时无法删除".into());
            }
            store.require_delete_ready(&guarded_id)
        })
        .await
        .is_err()
    {
        return Err(SessionDeleteFailure::LocalNotRemoved {
            agent: None,
            connection_closed: false,
        });
    }
    let attempt = manager
        .close_and_delete_session(agent_id, cwd, native_session_id, store)
        .await;
    let connection_closed = attempt.connection_closed;
    let remote = match attempt.result {
        Ok(true) => SessionDeleteAgentResult::Deleted,
        Ok(false) => SessionDeleteAgentResult::Unsupported,
        Err(DeleteFailure::NotDispatched) => {
            return Err(SessionDeleteFailure::LocalNotRemoved {
                agent: None,
                connection_closed,
            });
        }
        Err(DeleteFailure::Unconfirmed(error)) => {
            logging::warn(
                "acp_client",
                format_args!("session_delete remote failed ({row_id}): {error}"),
            );
            if !connection_closed {
                return Err(SessionDeleteFailure::LocalNotRemoved {
                    agent: Some(SessionDeleteAgentResult::Unconfirmed),
                    connection_closed,
                });
            }
            SessionDeleteAgentResult::Unconfirmed
        }
    };
    match store
        .run(move |store| Ok(store.remove_and_dismiss_session(&row_id)))
        .await
    {
        Ok(Ok(())) => Ok(remote),
        Ok(Err(LocalSessionDeleteError::NotRemoved)) => {
            Err(SessionDeleteFailure::LocalNotRemoved {
                agent: Some(remote),
                connection_closed,
            })
        }
        Ok(Err(LocalSessionDeleteError::Unknown)) | Err(_) => {
            Err(SessionDeleteFailure::LocalRemovalUnknown {
                agent: remote,
                connection_closed,
            })
        }
    }
}

/// Tombstone an agent-side session so `session/list` stops surfacing it
/// (discarded unprompted drafts). Does not touch the index.
#[tauri::command]
pub fn session_dismiss(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    native_session_id: String,
) -> Result<(), String> {
    let cwd = validate_cwd(&cwd)?;
    app.state::<MetaStore>()
        .dismiss_session(&MetaStore::dismissed_id(
            &agent_id,
            &cwd.to_string_lossy(),
            &native_session_id,
        ))
}

/// Every meta_store session row, newest first (sidebar session flow).
#[tauri::command]
pub async fn session_index_list(app: AppHandle) -> Result<Vec<SessionIndexRow>, String> {
    app.state::<MetaStore>()
        .run(MetaStore::list_session_index)
        .await
}
