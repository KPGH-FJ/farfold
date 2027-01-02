//! Opening and loading on the existing connection.
use super::super::history_supplement::{self, OpeningSource, message_images};
use super::*;

/// Own the local route until opening produces a result that OpenDelivery can
/// own. Failed or cancelled readiness has no OpenedSession for its cleanup.
struct OpeningRoute {
    sessions: SessionMap,
    session_id: String,
    control: mpsc::UnboundedSender<SessionControl>,
    delivered: bool,
}

impl Drop for OpeningRoute {
    fn drop(&mut self) {
        if self.delivered {
            return;
        }
        let entry = self.sessions.lock().ok().and_then(|mut entries| {
            let owns_route = entries
                .get(&self.session_id)
                .is_some_and(|entry| entry.control.same_channel(&self.control));
            owns_route
                .then(|| entries.remove(&self.session_id))
                .flatten()
        });
        if let Some(entry) = entry {
            entry.abandon();
        }
    }
}

// Authority comes from the existing official connection, never a peer field.
fn allows_worker_history(
    pi_sdk: bool,
    copilot_sdk: bool,
    official_work: bool,
    purpose: crate::acp_client::open_purpose::OpenPurpose,
    preview_token: Option<&str>,
) -> bool {
    (pi_sdk || copilot_sdk || official_work)
        && purpose == crate::acp_client::open_purpose::OpenPurpose::Conversation
        && preview_token.is_none()
}

// The load reply can win the select while replay notifications are queued.
// Saved settings do not turn those history-only outcomes into live results.
fn drain_load_tail(
    purpose: crate::acp_client::open_purpose::OpenPurpose,
    preview: Option<&str>,
    recorded: Option<&Value>,
    worker: bool,
    source: crate::acp_client::live_status::ToolOutcomeSource,
) -> bool {
    use crate::acp_client::live_status::ToolOutcomeSource;
    if purpose.preview_name().is_some() {
        // Only an authorized read-only Cursor replay needs its pending
        // command outcomes projected before the initial history snapshot.
        return preview.is_some_and(|token| !token.is_empty())
            && matches!(source, ToolOutcomeSource::CursorReplay);
    }
    preview.is_none()
        && (recorded.is_none()
            || worker
            || matches!(
                source,
                ToolOutcomeSource::Devin | ToolOutcomeSource::CursorReplay
            ))
}

fn worker_confirmed_empty(
    official_work: bool,
    original_load: bool,
    session_id: &str,
    response: &serde_json::Value,
) -> bool {
    official_work
        && original_load
        && response.get("_meta") == Some(&serde_json::json!({"farfoldVerifiedEmpty": session_id}))
}

/// Open a session inside the connection task: send `session/new` (or
/// `session/load` for a known id), install the session route, spawn the
/// pump, register the handle, then apply requested config options.
///
/// Raw `UntypedMessage` requests keep the full response JSON, including
/// extension fields the typed schema would drop.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn open_session_on_connection(
    cx: &ConnectionTo<Agent>,
    cwd: &Path,
    purpose: super::super::open_purpose::OpenPurpose,
    native_session_id: Option<String>,
    preview_token: Option<String>,
    opening_token: Option<String>,
    recorded_config: Option<Value>,
    mut config_store: super::super::model_guard::ConfigStore,
    config_options: Vec<(String, Value)>,
    events: SessionSink,
    sessions: &SessionMap,
    pending: &PendingPermissions,
    mut ops: SessionOps,
    operation: Operation,
    mut mcp: Option<super::super::transient_mcp::TransientMcpOpen>,
    mut browser_unavailable: Option<super::super::transient_mcp::McpUnavailable>,
) -> Result<OpenedSession, String> {
    // Direct manager commands share the same immutable admission as wrappers.
    purpose.validate(
        native_session_id.as_deref(),
        preview_token.as_deref(),
        config_options.is_empty(),
        mcp.is_some(),
    )?;
    if let Some(id) = &native_session_id {
        // Loading a pre-guard MiniMax session can resume work on its own.
        // Keep its local history intact. Never ask the agent to reopen it.
        if !ops
            .configuration_dialect
            .accepts_history(recorded_config.as_ref())
        {
            return Err("无法确认旧对话中的后台工作已结束。记录已保留，请新建文字对话。".into());
        }
        super::super::session_tool_recovery::require_ready(&config_store, id).await?;
        let map = sessions.lock().map_err(|_| "session map lock poisoned")?;
        if map.contains_key(id) {
            return Err(format!("session {id} is already open"));
        }
    }

    let has_mcp = mcp.is_some();
    let pi_sdk = matches!(
        config_store.service_record,
        Some(super::super::service_connection::ServiceRecord::PiSdk { .. })
    );
    let copilot_sdk = config_store
        .service_record
        .as_ref()
        .is_some_and(super::super::service_connection::ServiceRecord::uses_copilot_sdk);
    let describe_open_error = |error: agent_client_protocol::Error| {
        if copilot_sdk && super::super::copilot_sdk::text_preparation_failed(&error) {
            super::super::session::OPEN_PROGRAM_PREPARATION_FAILED.into()
        } else if has_mcp && !pi_sdk {
            super::super::transient_mcp::safe_open_error()
        } else if error.code == agent_client_protocol::schema::v1::ErrorCode::AuthRequired {
            "AUTH_REQUIRED".into()
        } else {
            // Peer text cannot claim an application-owned opening outcome.
            "会话未能打开，请重试".into()
        }
    };

    let downstream = events;
    let history_evidence = super::super::history_empty::Evidence::default();
    let observing_history = history_evidence.clone();
    let image_replay = if purpose == super::super::open_purpose::OpenPurpose::Conversation
        && preview_token.is_none()
        && opening_token.is_some()
        && matches!(ops.history_supplement_source, Some(OpeningSource::Qoder(_)))
    {
        native_session_id
            .clone()
            .map(message_images::Replay::new)
            .map(Arc::new)
    } else {
        None
    };
    let observing_images = image_replay.clone();
    let interested = operation.observer();
    let events: SessionSink = Arc::new(move |value| {
        observing_history.observe(&value);
        if interested.interested() {
            if let Some(replay) = &observing_images {
                replay.observe(&value);
            }
            downstream(value);
        }
    });
    let (inbox_tx, mut inbox_rx) = ops.life.routes.channel();
    let (control_tx, control_rx) = mpsc::unbounded_channel::<SessionControl>();

    // Questions required by load cannot wait in the pump inbox until load
    // itself returns. Their owner exists only for this opening operation.
    let _inquiries = native_session_id.as_ref().map(|id| {
        ops.inquiries
            .opening_session(id, &operation, events.clone())
    });
    let resumed = native_session_id.is_some();
    let mut received =
        load_notifications::Opening::new(native_session_id.as_deref(), &ops, pending);
    let worker_history = allows_worker_history(
        pi_sdk,
        copilot_sdk,
        ops.official_work,
        purpose,
        preview_token.as_deref(),
    );
    if worker_history && let Some(prefix) = received.as_mut() {
        // Interpret a worker outcome only in its original load, never live.
        prefix.worker_history = true;
    }
    let wire_cwd = ops.configuration_dialect.wire_cwd(cwd)?;
    let mut set_starting_title = false;
    let (session_id, mut response, guard, retention, identity) = match native_session_id {
        None => {
            let mut params =
                super::super::transient_mcp::session_params(wire_cwd, None, mcp.as_ref());
            super::super::pi_sdk::session_meta(
                &mut params,
                config_store.service_record.as_ref(),
                &config_options,
            );
            let request =
                UntypedMessage::new("session/new", &params).map_err(describe_open_error)?;
            let response = ops
                .inquiries
                .request(
                    &operation,
                    cx,
                    || cx.send_request_to(Agent, request),
                    events.clone(),
                )
                .await
                .map_err(|error| {
                    if (!has_mcp || pi_sdk)
                        && error.code == agent_client_protocol::schema::v1::ErrorCode::AuthRequired
                    {
                        super::super::session::AUTH_REQUIRED_BEFORE_NEW_SESSION.into()
                    } else {
                        describe_open_error(error)
                    }
                })?;
            // The remote conversation now exists even if response validation or
            // route registration fails. Preserve that unconfirmed state.
            let retention = ops.life.session()?;
            let mut identity =
                super::super::lifecycle::OpenIdentity::new(ops.life.clone(), ops.opening.take())
                    .with_history(operation.history());
            let session_id = response
                .get("sessionId")
                .and_then(Value::as_str)
                .ok_or_else(|| "session/new response lacks sessionId".to_string())?
                .to_string();
            set_starting_title = config_store.verified_permission_option
                && config_store.expected_model.is_some()
                && ops.session_title_supported
                && response
                    .get("title")
                    .and_then(Value::as_str)
                    .is_none_or(|title| title.trim().is_empty());
            ops.verify_session_identity(&session_id, false, set_starting_title, &mut identity)?;
            if let Some(token) = &opening_token {
                events(
                    serde_json::json!({"kind":"sessionOpening", "openToken":token,
                    "connectionId":ops.connection_id, "sessionId":session_id, "cwd":cwd.to_string_lossy()}),
                );
            }
            let guard = ops.life.routes.register(
                &session_id,
                inbox_tx,
                operation.abandoned.clone(),
                events.clone(),
            )?;
            (session_id, response, guard, retention, identity)
        }
        Some(id) => {
            // This synchronous original-connection registration precedes load.
            // No queued SDK registration or hidden retry storage is involved.
            let guard = ops.life.routes.register(
                &id,
                inbox_tx,
                operation.abandoned.clone(),
                events.clone(),
            )?;
            if let Some(token) = &opening_token {
                events(
                    serde_json::json!({"kind":"sessionOpening", "openToken":token,
                    "connectionId":ops.connection_id, "sessionId":id, "cwd":cwd.to_string_lossy()}),
                );
            }
            let mut params =
                super::super::transient_mcp::session_params(wire_cwd, Some(&id), mcp.as_ref());
            super::super::pi_sdk::session_meta(
                &mut params,
                config_store.service_record.as_ref(),
                &[],
            );
            let request =
                UntypedMessage::new("session/load", &params).map_err(describe_open_error)?;
            let load = ops.inquiries.request(
                &operation,
                cx,
                || cx.send_request_to(Agent, request),
                events.clone(),
            );
            let presentation = super::super::live_status::Owner::loading(
                &ops,
                &id,
                purpose,
                preview_token.as_deref(),
                &operation,
            );
            match received
                .as_mut()
                .expect("load owns its dispatch state")
                .while_loading(
                    &id,
                    &mut inbox_rx,
                    &events,
                    pending,
                    (&ops, &presentation),
                    load,
                )
                .await
            {
                Ok(response) => {
                    let retention = ops.life.session()?;
                    let mut identity = super::super::lifecycle::OpenIdentity::new(
                        ops.life.clone(),
                        ops.opening.take(),
                    )
                    .with_history(operation.history());
                    ops.verify_session_identity(&id, true, false, &mut identity)?;
                    (id, response, guard, retention, identity)
                }
                Err(error) => {
                    drop(guard);
                    return Err(describe_open_error(error));
                }
            }
        }
    };

    super::super::pi_sdk::confirm_source(config_store.service_record.as_mut(), &response)?;
    if pi_sdk && has_mcp && !super::super::pi_sdk::browser_mcp_ready(&response) {
        // Pi successfully opened the conversation, but its SDK did not attach
        // the helper. Tear down the offer before presenting an ordinary route.
        drop(mcp.take());
        browser_unavailable = Some(super::super::transient_mcp::McpUnavailable::PreparationFailed);
    }
    let mut history_empty_confirmed = worker_confirmed_empty(
        ops.official_work,
        resumed && worker_history,
        &session_id,
        &response,
    );
    if resumed
        && purpose == super::super::open_purpose::OpenPurpose::Conversation
        && ops.live_status_enabled
    {
        let source = super::super::live_status::Owner::loading(
            &ops,
            &session_id,
            purpose,
            preview_token.as_deref(),
            &operation,
        );
        let prefix = received.as_mut().expect("restored session owns its prefix");
        prefix.drain(
            &session_id,
            &mut inbox_rx,
            &events,
            pending,
            (&ops, &source),
        );
        if history_evidence.eligible() {
            history_empty_confirmed = prefix
                .while_loading(
                    &session_id,
                    &mut inbox_rx,
                    &events,
                    pending,
                    (&ops, &source),
                    super::super::history_empty::read(cx, &ops, &operation, &session_id, cwd),
                )
                .await;
            prefix.drain(
                &session_id,
                &mut inbox_rx,
                &events,
                pending,
                (&ops, &source),
            );
        }
    }

    // Supplement only an ordinary restored conversation, within this exact
    // opening and before the existing actor/complete-marker handoff.
    if resumed
        && purpose == super::super::open_purpose::OpenPurpose::Conversation
        && preview_token.is_none()
        && let (Some(source), Some(token)) = (&ops.history_supplement_source, &opening_token)
    {
        let presentation =
            super::super::live_status::Owner::loading(&ops, &session_id, purpose, None, &operation);
        let prefix = received.as_mut().expect("restored session owns its prefix");
        prefix.drain(
            &session_id,
            &mut inbox_rx,
            &events,
            pending,
            (&ops, &presentation),
        );
        let cwd_label = cwd.to_string_lossy();
        let supplement = prefix
            .while_loading(
                &session_id,
                &mut inbox_rx,
                &events,
                pending,
                (&ops, &presentation),
                async {
                    match source {
                        OpeningSource::FastAgent(source) => {
                            let result = history_supplement::read(
                                source.clone(),
                                &config_store,
                                cwd,
                                &session_id,
                                &response,
                                &operation,
                                &ops.life,
                            )
                            .await;
                            Some(vec![history_supplement::event(
                                result,
                                token,
                                &ops.connection_id,
                                &session_id,
                                &cwd_label,
                            )])
                        }
                        OpeningSource::Qoder(source) => {
                            let ids = image_replay.as_ref()?.finish();
                            if ids.message_ids.is_empty() && ids.tool_ids.is_empty() {
                                return None;
                            }
                            let supplement = source
                                .read(
                                    &config_store,
                                    cwd,
                                    &session_id,
                                    super::super::qoder_history::ReadTargets {
                                        message_ids: &ids.message_ids,
                                        tool_ids: &ids.tool_ids,
                                    },
                                    &operation,
                                    &ops.life,
                                )
                                .await
                                .ok()?;
                            Some(message_images::events(
                                supplement,
                                token,
                                &ops.connection_id,
                                &session_id,
                                &cwd_label,
                            ))
                        }
                    }
                },
            )
            .await;
        prefix.drain(
            &session_id,
            &mut inbox_rx,
            &events,
            pending,
            (&ops, &presentation),
        );
        if operation.interested()
            && ops.life.state.load(Ordering::SeqCst) == super::super::lifecycle::READY
            && let Some(values) = supplement
        {
            for value in values {
                events(value);
            }
        }
    }

    if !resumed {
        let row_id = super::super::session_index::session_row_id(
            &config_store.agent_id,
            &config_store.cwd,
            &session_id,
        );
        let agent_id = config_store.agent_id.clone();
        let native_id = session_id.clone();
        let exists = config_store
            .store
            .run(move |store| {
                if set_starting_title {
                    store.has_native_session_or_dismissal(&row_id, &agent_id, &native_id)
                } else {
                    Ok(store.get_session(&row_id)?.is_some())
                }
            })
            .await?;
        if exists {
            return Err("Agent 返回的对话标识已有历史记录，请先断开新连接后检查接入".into());
        }
    }
    let mut warnings = Vec::new();
    let dialect = ops.configuration_dialect;
    let mut configuration =
        super::super::session_config::SessionConfig::from_connection(&response, dialect);
    configuration.bind_models(&config_store).await?;
    if resumed {
        configuration.mark_loaded();
    }
    let mut config_state = configuration.options();
    config_store.validate_provider(configuration.modern_options())?;
    if config_options
        .iter()
        .any(|(id, _)| config_store.protects_provider_option(id))
    {
        return Err("此对话已选择 API 服务，不能更换提供方".into());
    }
    let mut permission_guard = super::super::permission_guard::PermissionGuard::new(
        config_store.verified_permission_option,
        config_state.as_ref().unwrap_or(&Value::Null),
        resumed,
    );
    if config_store.verified_permission_option && permission_guard.id().is_none() {
        return Err("Agent 未返回可核对的权限选项，请检查接入后重试".into());
    }
    if resumed
        && config_options
            .iter()
            .any(|(id, _)| permission_guard.is_permission(id))
    {
        return Err("恢复后请重新选择并确认权限".into());
    }
    let initial_models = model_ids(config_state.as_ref().unwrap_or(&Value::Null));
    let protected_ids = super::super::model_guard::ModelGuard::for_connection(
        config_state.as_ref().unwrap_or(&Value::Null),
        recorded_config.as_ref(),
        resumed,
        dialect,
    )
    .protected_ids();
    if resumed
        && config_options.iter().any(|(id, _)| {
            matches!(id.as_str(), "model" | "thought_level" | "reasoning_effort")
                || dialect.is_vibe_thinking(id)
                || initial_models.contains(id)
                || protected_ids.contains(id)
        })
    {
        return Err("恢复会话不能修改模型或思考深度".into());
    }
    if resumed
        && synthetic_mode_state(&response, configuration.modern_options()).is_some()
        && config_options.iter().any(|(id, _)| id == "mode")
    {
        // A top-level mode may change thinking or permissions. Its semantics
        // are not declared, so this new route never changes restored sessions.
        // A recorded historical mode alone is not a new modification request.
        return Err("恢复对话不能修改已有使用模式".into());
    }
    for (config_id, value) in &config_options {
        if !operation.interested() {
            break;
        }
        if !resumed
            && config_id == "mode"
            && let Some(modes) = synthetic_mode_state(&response, configuration.modern_options())
        {
            if let Err(error) =
                restore_synthetic_mode(cx, &session_id, &mut response, modes, value, &operation)
                    .await
            {
                warnings.push(format!("{config_id}: {error}"));
            }
            continue;
        }
        match configuration.prepare(config_id, value) {
            Err(error) => {
                if permission_guard.is_permission(config_id) {
                    permission_guard.unknown();
                }
                warnings.push(format!("{config_id}: {error}"));
            }
            Ok(request) => match request.send(cx, &session_id, &operation).await {
                Ok(response) => {
                    let updated = configuration.complete(&request, response);
                    if permission_guard.is_permission(config_id) {
                        permission_guard.complete(value, &updated, operation.interested());
                    } else if let Ok(options) = &updated {
                        permission_guard.observe(options);
                    }
                    config_state = updated.ok().or(config_state);
                }
                Err(error) => {
                    if permission_guard.is_permission(config_id) {
                        permission_guard.unknown();
                    }
                    warnings.push(format!("{config_id}: {error}"));
                }
            },
        }
    }

    if !resumed
        && dialect == super::super::session_config::Dialect::OpenCodeService
        && config_options.iter().any(|(name, _)| name == "model")
        && !configuration.model_applied(config_store.expected_model.as_deref())
    {
        return Err("Agent 未确认所选模型，请检查后重试".into());
    }
    if !resumed || config_store.is_goose_relay() {
        config_store.validate_model(config_state.as_ref().unwrap_or(&Value::Null))?;
    }
    config_store.validate_service().await?;
    if set_starting_title {
        set_draft_title(cx, &ops, &operation, &session_id, &events).await?;
    }
    let mut model_guard = super::super::model_guard::ModelGuard::for_connection(
        config_state.as_ref().unwrap_or(&Value::Null),
        recorded_config.as_ref(),
        resumed,
        dialect,
    );
    if configuration.has_invalid_options() {
        model_guard.change_unknown();
    }
    let mut deferred_models = model_ids(config_state.as_ref().unwrap_or(&Value::Null));
    if let Some(received) = received.as_mut() {
        // The reply can arrive while the last history notifications are still
        // in the route inbox. Their projection belongs to this open only.
        if drain_load_tail(
            purpose,
            preview_token.as_deref(),
            recorded_config.as_ref(),
            received.worker_history,
            ops.tool_outcome_source,
        ) {
            let presentation = super::super::live_status::Owner::loading(
                &ops,
                &session_id,
                purpose,
                preview_token.as_deref(),
                &operation,
            );
            received.drain(
                &session_id,
                &mut inbox_rx,
                &events,
                pending,
                (&ops, &presentation),
            );
        }
        received.worker_history = false;
        let (models, invalid) = std::mem::take(&mut received.deferred).apply(&mut configuration);
        deferred_models.extend(models);
        config_state = configuration.options();
        if let Some(options) = &config_state {
            model_guard.observe(options);
            permission_guard.observe(options);
        }
        if invalid {
            model_guard.change_unknown();
        }
    }
    config_store.validate_provider(configuration.modern_options())?;
    let prompt_snapshot = Arc::new(Mutex::new(model_guard.current_value()));
    let events = super::super::active_prompt::observed_sink(events, prompt_snapshot.clone());
    let (ready_tx, ready_rx) = oneshot::channel();
    let mut initial_models = model_ids(config_state.as_ref().unwrap_or(&Value::Null));
    initial_models.extend(deferred_models);
    let opening = restore_config::Opening {
        purpose,
        reply: Some(ready_tx),
        operation,
        recorded: recorded_config,
        restored: resumed,
        options: config_state,
        config_options_modern: configuration.modern_options().is_some(),
        warnings,
    };
    let mut opening_route = OpeningRoute {
        sessions: sessions.clone(),
        session_id: session_id.clone(),
        control: control_tx.clone(),
        delivered: false,
    };
    let mcp_lease = mcp
        .as_mut()
        .map(|offer| offer.bind_route(&session_id))
        .transpose()?;
    let mcp_requests = mcp_lease
        .as_ref()
        .map(|lease| lease.requests())
        .unwrap_or_default();
    sessions
        .lock()
        .map_err(|_| "session map lock poisoned")?
        .insert(
            session_id.clone(),
            SessionEntry {
                connection_id: ops.connection_id.clone(),
                purpose,
                preview_token,
                import_context: None,
                // A loaded conversation can resolve to a persisted location
                // different from cwd. The rules response has no location echo.
                permission_rules_scope_verified: !resumed
                    && response.pointer("/_meta/dev.dirac~1worktree").is_none(),
                workspace: Some(Vec::new()),
                browser_unavailable,
                tools_report: Arc::new(super::super::session_tools::Slot::new(
                    &control_tx,
                    &response,
                )),
                control: control_tx,
                events: events.clone(),
                process_ended_sink: None,
                prompt_snapshot,
                prompt_store: config_store.store.clone(),
                _guard: guard,
                _mcp_lease: mcp_lease,
                browser_requests: mcp_requests.clone(),
                _retention: retention.registered(),
            },
        );
    let received = received
        .take()
        .unwrap_or_else(|| load_notifications::State::new(&session_id, &ops));
    // Publish ownership before the pump can finish or receive a close request.
    // Removing the route then releases the retention under the admission lock.
    let connection_id = ops.connection_id.clone();
    super::super::manager::runtime().spawn(session_pump(
        cx.clone(),
        session_id.clone(),
        inbox_rx,
        control_rx,
        events,
        pending.clone(),
        sessions.clone(),
        ops,
        configuration,
        initial_models,
        model_guard,
        permission_guard,
        config_store,
        opening,
        Some(mcp_requests),
        received,
    ));

    let ready = ready_rx
        .await
        .map_err(|_| "会话未能打开，请重试".to_string())??;
    opening_route.delivered = true;
    let declared_thought_mode_mirror = (!resumed)
        .then(|| super::super::session_config::pi::declared_thought_mode_mirror(&response))
        .flatten();
    if !dialect.is_vibe_family()
        && let Some(options) = &ready.options
    {
        response["configOptions"] = options.clone();
    }
    if let Some(mcp) = mcp.take() {
        mcp.finish_opening();
    }
    Ok(OpenedSession {
        history_empty_confirmed: history_empty_confirmed && history_evidence.eligible(),
        identity,
        purpose,
        connection_id,
        session_id,
        response,
        config_options: ready.options,
        config_options_modern: ready.config_options_modern,
        declared_thought_mode_mirror,
        config_check: ready.check,
        permission_config_id: ready.permission_config_id,
        permission_state: ready.permission_state,
        permission_effect: ready.permission_effect,
        warnings: ready.warnings,
    })
}

/// Set a neutral starting title before exposing this new selected-service
/// draft. The Agent's later automatic title can otherwise use another model.
async fn set_draft_title(
    cx: &ConnectionTo<Agent>,
    ops: &SessionOps,
    operation: &Operation,
    session_id: &str,
    events: &SessionSink,
) -> Result<(), String> {
    const TITLE: &str = "未命名会话";
    const UNCONFIRMED: &str = "未能确认新对话的标题，请重试";
    if !operation.interested() {
        return Err(UNCONFIRMED.into());
    }
    events(serde_json::json!({
        "kind":"draftTitlePlaceholder", "sessionId":session_id,
        "connectionId":ops.connection_id, "title":TITLE,
    }));
    let request = UntypedMessage::new(
        "session/set_title",
        serde_json::json!({"sessionId":session_id,"title":TITLE}),
    )
    .map_err(|_| UNCONFIRMED)?;
    let response = operation
        .request(cx, cx.send_request_to(Agent, request))
        .await
        .map_err(|_| UNCONFIRMED)?;
    if !operation.interested() || response.get("title").and_then(Value::as_str) != Some(TITLE) {
        return Err(UNCONFIRMED.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{allows_worker_history, worker_confirmed_empty};

    #[tokio::test]
    async fn saved_cursor_load_keeps_a_queued_command_when_the_reply_wins() {
        use crate::acp_client::open_purpose::OpenPurpose;
        queued_cursor_command(OpenPurpose::Conversation).await;
    }

    #[tokio::test]
    async fn preview_cursor_load_keeps_a_queued_command_when_the_reply_wins() {
        use crate::acp_client::open_purpose::OpenPurpose;
        for purpose in [OpenPurpose::ImportPreview, OpenPurpose::SearchReadOnly] {
            queued_cursor_command(purpose).await;
        }
    }

    async fn queued_cursor_command(purpose: crate::acp_client::open_purpose::OpenPurpose) {
        use super::*;
        use crate::acp_client::{
            live_status::{Owner, ToolOutcomeSource},
            open_purpose::OpenPurpose,
        };
        use serde_json::json;

        let id = "saved";
        let recorded = json!({"model":"auto"});
        let life = ConnectionLife::new();
        life.ready().unwrap();
        let forms: PendingElicitations = Default::default();
        let ops = SessionOps {
            configuration_dialect: Default::default(),
            session_title_supported: false,
            live_status_enabled: false,
            official_work: false,
            tool_outcome_source: ToolOutcomeSource::CursorReplay,
            tool_media_enabled: false,
            history_supplement_source: None,
            session_tools: crate::acp_client::session_tools::Availability::unavailable(),
            workspace_access: crate::acp_client::workspace_access::Availability::new(None),
            async_task_protocol: Default::default(),
            opening: None,
            connection_id: "test-route".into(),
            verify_identity: Arc::new(|_, _, _| Ok(None)),
            elicitations: forms.clone(),
            inquiries: crate::acp_client::elicitation::ConnectionElicitations::new(
                forms,
                life.clone(),
                "test-route".into(),
            ),
            life: life.clone(),
            prompt_escrow: Default::default(),
        };
        let pending = Default::default();
        let operation = Operation::new();
        let token = purpose.preview_name().map(|_| "test-preview");
        let owner = Owner::loading(&ops, id, purpose, token, &operation);
        let mut prefix = load_notifications::State::new(id, &ops);
        let (sender, mut inbox) = life.routes.channel();
        let command = json!({"sessionId":id,"update":{"sessionUpdate":"tool_call","toolCallId":"replay-0-1","kind":"execute","status":"completed","title":"Example"}});
        sender
            .send(Dispatch::Notification(
                UntypedMessage::new("session/update", command.clone()).unwrap(),
            ))
            .unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let received = seen.clone();
        let sink: SessionSink = Arc::new(move |event| received.lock().unwrap().push(event));
        prefix
            .while_loading(
                id,
                &mut inbox,
                &sink,
                &pending,
                (&ops, &owner),
                std::future::ready(()),
            )
            .await;
        assert_eq!(inbox.queued_len(), 1);
        if drain_load_tail(
            purpose,
            token,
            Some(&recorded),
            prefix.worker_history,
            ops.tool_outcome_source,
        ) {
            prefix.drain(id, &mut inbox, &sink, &pending, (&ops, &owner));
        }
        assert_eq!(inbox.queued_len(), 0);
        let events = seen.lock().unwrap();
        assert_eq!(events[0], command);
        assert_eq!(
            events[1],
            json!({"kind":"toolResultUnconfirmed","connectionId":ops.connection_id,"sessionId":id,"toolCallId":"replay-0-1"})
        );
        assert!(!drain_load_tail(
            OpenPurpose::SearchReadOnly,
            None,
            Some(&recorded),
            false,
            ops.tool_outcome_source
        ));
        assert!(!drain_load_tail(
            purpose,
            token,
            Some(&recorded),
            false,
            ToolOutcomeSource::Unavailable
        ));
    }

    #[test]
    fn worker_empty_requires_matching_original_load_and_official_owner() {
        let matched = serde_json::json!({"_meta":{"farfoldVerifiedEmpty":"original"}});
        assert!(worker_confirmed_empty(true, true, "original", &matched));
        assert!(!worker_confirmed_empty(false, true, "original", &matched));
        assert!(!worker_confirmed_empty(true, false, "original", &matched));
        assert!(!worker_confirmed_empty(true, true, "other", &matched));
        for reply in [
            serde_json::json!({}),
            serde_json::json!({"_meta":{"farfoldVerifiedEmpty":true}}),
            serde_json::json!({"_meta":{"farfoldVerifiedEmpty":"original","messageCount":1}}),
        ] {
            assert!(!worker_confirmed_empty(true, true, "original", &reply));
        }
    }

    #[test]
    fn stopped_history_requires_the_original_sdk_conversation_prefix() {
        use crate::acp_client::open_purpose::OpenPurpose::*;
        for (pi, copilot, work, allowed) in [
            (true, false, false, true),
            (false, true, false, true),
            (false, false, true, true),
            (false, false, false, false),
        ] {
            assert_eq!(
                allows_worker_history(pi, copilot, work, Conversation, None),
                allowed
            );
            assert!(!allows_worker_history(
                pi,
                copilot,
                work,
                Conversation,
                Some("preview")
            ));
            for purpose in [ImportPreview, SearchReadOnly] {
                assert!(!allows_worker_history(pi, copilot, work, purpose, None));
            }
        }
    }
}
