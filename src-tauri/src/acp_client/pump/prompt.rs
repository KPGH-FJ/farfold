//! One granted request, using the original pump guards and SDK actor.
use super::super::active_prompt::{CancelRequest, DispatchResult, Granted, Phase, Progress};
use super::super::service_connection::{ServiceContext, ServiceRecord};
use super::*;
use agent_client_protocol::schema::v1::{ContentBlock, ErrorCode, PromptRequest};

fn confirmed_service<'a>(
    launch: Option<&'a ServiceContext>,
    record: Option<&ServiceRecord>,
) -> Result<Option<&'a ServiceContext>, &'static str> {
    match (launch, record) {
        (Some(launch), Some(ServiceRecord::Configured { identity, .. }))
            if launch.identity.id == identity.id
                && launch.identity.fingerprint == identity.fingerprint =>
        {
            Ok(Some(launch))
        }
        (Some(_), _) | (None, Some(ServiceRecord::Configured { .. })) => {
            Err("无法确认此对话的服务来源，请重新连接后再发送。原内容已保留。")
        }
        (None, _) => Ok(None),
    }
}

fn copilot_text_preparation_error(
    verified_copilot_sdk: bool,
    matched_wire_error: bool,
    error: &agent_client_protocol::Error,
) -> Option<String> {
    (verified_copilot_sdk
        && matched_wire_error
        && super::super::copilot_sdk::text_preparation_failed(error))
    .then(|| "PROMPT_PROGRAM_PREPARATION_FAILED".into())
}

fn describe_prompt_error(
    agent_id: &str,
    matched_wire_error: bool,
    goose_relay: bool,
    verified_pi_sdk: bool,
    error: agent_client_protocol::Error,
) -> String {
    if verified_pi_sdk
        && matched_wire_error
        && error.code == ErrorCode::InternalError
        && error.data.is_none()
        && error.message == "Pi SDK model service connection failed before TLS"
    {
        return "PROMPT_MODEL_SERVICE_CONNECTION_FAILED".into();
    }
    if goose_relay
        && matched_wire_error
        && error.code == ErrorCode::AuthRequired
        && error
            .data
            .as_ref()
            .and_then(|value| value.get("reason"))
            .and_then(Value::as_str)
            == Some("turn_failed")
    {
        return "PROMPT_SERVICE_AUTH_FAILED".into();
    }
    // Cline's runtime throws its fixed OAuth message before the adapter can
    // emit AuthRequired. The official SDK wraps that exception in details.
    if agent_id == "registry:cline"
        && matched_wire_error
        && error.code == ErrorCode::InternalError
        && error
            .data
            .as_ref()
            .and_then(|data| data.get("details"))
            .and_then(Value::as_str)
            .is_some_and(|detail| {
                detail
                    .trim()
                    .eq_ignore_ascii_case("Cline requires re-authentication.")
            })
    {
        return "AUTH_REQUIRED".into();
    }
    // Kimchi 1.3 sends this provider failure as the matched prompt error,
    // with the SDK prefix and no error data. Never forward the provider text.
    if agent_id == "registry:kimchi"
        && matched_wire_error
        && error.code == ErrorCode::InternalError
        && error.data.is_none()
        && error
            .message
            .strip_prefix("Internal error: the provider for model ")
            .and_then(|message| {
                message.strip_suffix(" has exhausted its credits and cannot process requests")
            })
            .is_some_and(|model| {
                !model.is_empty()
                    && model
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_.:/".contains(&b))
            })
    {
        return "PROMPT_MODEL_PROVIDER_CREDITS_EXHAUSTED".into();
    }
    describe_acp_error(error)
}

pub(super) struct Outcome {
    pub receipt_id: u64,
    pub result: Result<Value, String>,
    pub matched_wire_error: bool,
    pub rejected_before_start: bool,
    pub result_unconfirmed: bool,
}
pub(super) struct Active {
    pub owner: super::super::history_admission::Owner,
    pub observation: super::super::process::PromptObservation,
}
impl Active {
    pub(super) fn unresolved(&self) -> bool {
        self.observation.unresolved()
    }
}
pub(super) struct Started {
    pub active: Active,
    pub sent: Result<(), String>,
}
pub(super) struct Input<'a, 'event> {
    pub cx: &'a ConnectionTo<Agent>,
    pub ctx: &'a mut DispatchContext<'event>,
    pub config_store: &'a super::super::model_guard::ConfigStore,
    pub model_guard: &'a mut super::super::model_guard::ModelGuard,
    pub permission_guard: &'a mut super::super::permission_guard::PermissionGuard,
    pub inbox: &'a mut super::super::session_routes::Inbox,
    pub configuration: &'a mut super::super::session_config::SessionConfig,
    pub models: &'a mut HashSet<String>,
    pub opening: &'a mut Option<restore_config::Opening>,
    pub mutation: &'a mut Option<Mutation>,
    pub mcp: Option<&'a super::super::transient_mcp::SessionMcpRequests>,
    pub turn: &'a mpsc::UnboundedSender<Outcome>,
    pub in_flight: bool,
    pub unresolved: bool,
    pub service_revision_rejected: &'a mut bool,
}

pub(super) async fn send(
    input: Input<'_, '_>,
    blocks: Vec<ContentBlock>,
    mut grant: Granted,
    result: &oneshot::Sender<DispatchResult>,
) -> Result<Started, String> {
    let Input {
        cx,
        ctx,
        config_store,
        model_guard,
        permission_guard,
        inbox,
        configuration,
        models,
        opening,
        mutation,
        mcp,
        turn,
        in_flight,
        unresolved,
        service_revision_rejected,
    } = input;
    if grant.connection_id != ctx.ops.connection_id || grant.session_id != ctx.session_id {
        return Err("SESSION_UNAVAILABLE".into());
    }
    if let Some(check) = ctx.ops.life.profile_check.get() {
        check.check(config_store)?;
    }
    ctx.tools.require_prompt_ready()?;
    if ctx.ops.configuration_dialect == super::super::session_config::Dialect::MiniMax
        && blocks
            .iter()
            .any(|block| !matches!(block, ContentBlock::Text(_)))
    {
        return Err("此对话只支持文字。请保留附件，在新对话中选择支持附件的 Agent。".into());
    }
    if ctx.compactions.busy() {
        return Err("上下文整理尚未结束，请等待明确结果".into());
    }
    if !permission_guard.admissible() {
        (ctx.events)(permission_guard.event());
        return Err("请重新确认权限后再发送".into());
    }
    if permission_guard.blocks_prompt(&blocks) {
        return Err("PROMPT_PERMISSION_SCOPE_UNVERIFIED".into());
    }
    let service = confirmed_service(
        grant.launched_service.as_ref(),
        config_store.service_record.as_ref(),
    )
    .map_err(|error| {
        (ctx.events)(serde_json::json!({"kind":"serviceUnavailable","message":error}));
        "SERVICE_UNAVAILABLE"
    })?;
    config_store.validate_provider(configuration.modern_options())?;
    let source_model_ok = config_store
        .expected_model
        .as_ref()
        .is_none_or(|expected| model_guard.single_model_value() == Some(expected));
    let source_check = if source_model_ok {
        config_store.validate_service().await
    } else {
        Err("Agent 的模型与所选 API 不一致，请重新选择后重试".into())
    };
    if let Err(error) = source_check {
        (ctx.events)(serde_json::json!({"kind":"serviceUnavailable","message":error}));
        return Err("SERVICE_UNAVAILABLE".into());
    }
    if !model_guard.admissible() {
        (ctx.events)(serde_json::json!({"kind":"configCheck","check":model_guard.check()}));
        return Err(format!(
            "CONFIG_{}",
            model_guard.check().status.to_uppercase()
        ));
    }
    if model_guard.current_value() != grant.expected_current {
        return Err("CONFIG_BLOCKED".into());
    }
    if !configuration.model_applied(model_guard.single_model_value()) {
        model_guard.change_unknown();
        (ctx.events)(serde_json::json!({"kind":"configCheck","check":model_guard.check()}));
        return Err("CONFIG_BLOCKED".into());
    }
    if in_flight || unresolved || mutation.is_some() {
        return Err("上次请求尚未结束，请先停止或等待".into());
    }
    if ctx.terminals.is_some_and(tool_terminal::Session::blocked) {
        return Err("上次命令仍未确认结束，请先检查".into());
    }
    // A first save may create the conversation index. If the file was lost
    // at the directory gate, reject it before creating an empty conversation.
    // Share a single file-check window across both sides of that save.
    let location_deadline = grant.location_deadline();
    if !model_guard.is_established() {
        grant.recheck_locations(&blocks, location_deadline).await?;
    }
    let lease = ctx.ops.life.work()?;
    let saved_config = model_guard.record();
    if config_store
        .save(ctx.session_id, saved_config.clone())
        .await
        .is_err()
    {
        model_guard.record_failed();
        (ctx.events)(serde_json::json!({"kind":"configCheck","check":model_guard.check()}));
        return Err("CONFIG_RECORD_FAILED".into());
    }
    model_guard.saved_session();
    if let Err(error) = config_store.validate_service().await {
        (ctx.events)(serde_json::json!({"kind":"serviceUnavailable","message":error}));
        return Err("SERVICE_UNAVAILABLE".into());
    }
    super::super::session_tool_recovery::require_ready(config_store, ctx.session_id).await?;
    // Directory admission and the configuration writes can both outlive
    // the composer's check. Drain changes after this last asynchronous step.
    grant.recheck_locations(&blocks, location_deadline).await?;
    if grant
        .resource
        .as_ref()
        .is_some_and(|r| r.permit.automatic())
    {
        let mut target = grant.resource.take().ok_or("PROMPT_QUEUE_CANCELLED")?;
        grant.resource = Some(
            config_store
                .store
                .run(move |store| {
                    target
                        .prepared
                        .as_ref()
                        .ok_or("PROMPT_QUEUE_CANCELLED")?
                        .recheck(store, &mut target.permit)
                        .map_err(|_| super::super::compute_dispatch::REVIEW)?;
                    Ok(target)
                })
                .await?,
        );
    }
    restore_config::drain(
        inbox,
        ctx,
        configuration,
        models,
        model_guard,
        permission_guard,
        opening,
        mutation,
    );
    config_store.validate_provider(configuration.modern_options())?;
    if let Some(check) = ctx.ops.life.profile_check.get() {
        check.check(config_store)?;
    }
    ctx.tools.require_prompt_ready()?;
    if ctx.compactions.busy() {
        return Err("上下文整理尚未结束，请等待明确结果".into());
    }
    if !permission_guard.admissible() {
        (ctx.events)(permission_guard.event());
        return Err("请重新确认权限后再发送".into());
    }
    if !configuration.model_applied(model_guard.single_model_value()) {
        model_guard.change_unknown();
    }
    if !model_guard.admissible()
        || model_guard.record() != saved_config
        || model_guard.current_value() != grant.expected_current
    {
        (ctx.events)(serde_json::json!({"kind":"configCheck","check":model_guard.check()}));
        return Err("CONFIG_BLOCKED".into());
    }
    if result.is_closed() {
        return Err("请求等待已结束，消息尚未发送".into());
    }
    if blocks
        .iter()
        .any(|block| matches!(block, ContentBlock::Image(_)))
        && let Some(reason) = super::super::pi_sdk::image_input_rejection(
            config_store.service_record.as_ref(),
            configuration.modern_options(),
            model_guard.single_model_value(),
        )
    {
        return Err(reason.into());
    }
    let resource_launch = ctx.ops.life.resource.get().map(|r| r.as_ref());
    let permit = grant.resource.as_ref().map(|r| r.permit.as_ref());
    let guard = grant.resource.as_ref().and_then(|r| r.prepared.as_deref());
    let commit = || {
        super::super::compute_dispatch::commit(resource_launch, permit, guard, || {
            ctx.ops
                .prompt_escrow
                .commit(ctx.session_id, &grant.permit, lease, grant.deadline)
        })
    };
    let checked = match (service, permit) {
        (Some(launch), Some(resource)) => {
            if !matches!(config_store.service_record.as_ref(),
                Some(ServiceRecord::Configured {identity,..}) if identity.model == resource.model)
                || resource.workspace != std::path::Path::new(&config_store.cwd)
            {
                return Err("SERVICE_UNAVAILABLE".into());
            }
            match crate::compute::resources::with_permit(
                &config_store.store,
                resource,
                &launch.identity,
                &launch.revision,
                commit,
            ) {
                Ok(None) => {
                    *service_revision_rejected = true;
                    Err("所选 API 的设置已更新，请重新连接这段对话后再发送。原内容已保留。".into())
                }
                Ok(Some(committed)) => Ok(committed),
                Err(error) => Err(error),
            }
        }
        (None, None) => crate::compute::resources::with_existing(
            &config_store.store,
            &config_store.agent_id,
            std::path::Path::new(&config_store.cwd),
            ctx.ops
                .life
                .existing
                .get()
                .ok_or("此对话的原授权无法核实，请重新连接")?,
            commit,
        ),
        _ => Err("此对话的服务来源无法核实，请检查后再试。".into()),
    };
    let observation = checked
        .map_err(|error| {
            if !*service_revision_rejected && permit.is_some() {
                return super::super::compute_dispatch::REVIEW;
            }
            (ctx.events)(serde_json::json!({"kind":"serviceUnavailable","message":error}));
            "SERVICE_UNAVAILABLE"
        })?
        .map_err(|error| match error {
            _ if resource_launch.is_some_and(|launch| launch.needs_reconnect()) => {
                *service_revision_rejected = true;
                (ctx.events)(serde_json::json!({
                    "kind": "serviceUnavailable",
                    "message": "服务连接已中断，请核对上次结果后重新连接。原内容已保留。"
                }));
                "SERVICE_UNAVAILABLE"
            }
            super::super::history_admission::Failure::Timeout => "PROMPT_QUEUE_TIMEOUT",
            _ => "PROMPT_QUEUE_CANCELLED",
        })?;
    *service_revision_rejected = false;
    if let Some(check) = ctx.ops.life.profile_check.get() {
        check.offered();
    }
    // Commit is conservative: a panic/SDK registration error from here cannot
    // return an unsent rejection or release the exact process resource.
    let _ = (grant.progress)(Progress {
        receipt_id: grant.receipt_id,
        phase: Phase::Offered,
    });
    if let Some(requests) = mcp {
        requests.set_prompt_active(true);
    }
    let receipt_id = grant.receipt_id;
    let active = Active {
        owner: grant.owner,
        observation: observation.clone(),
    };
    let agent_id = config_store.agent_id.clone();
    let goose_relay = config_store.is_goose_relay();
    let verified_pi_sdk = matches!(
        config_store.service_record.as_ref(),
        Some(ServiceRecord::PiSdk { origin }) if origin.source_fingerprint.is_some()
    );
    let official_work = ctx.ops.official_work;
    let verified_copilot_sdk = config_store
        .service_record
        .as_ref()
        .is_some_and(ServiceRecord::uses_copilot_sdk);
    // Model traffic is scoped to this committed turn. A dropped pending
    // result, a failed send or cancellation also closes this exact lease.
    let gate = resource_launch.and_then(|launch| launch.relay.get());
    let relay_required = gate.is_some();
    let transmission = gate.and_then(|gate| gate.start(permit?));
    let reply = super::super::compute_dispatch::Reply::start(
        resource_launch,
        ctx.session_id,
        &config_store.store,
        grant.resource.map(|r| r.permit),
        &grant.expected_current,
    );
    let sent = cx
        .send_request_to(Agent, PromptRequest::new(ctx.session_id.to_owned(), blocks))
        .on_receiving_result({
            let turn = turn.clone();
            async move |outcome| {
                // An ACP message alone cannot establish a route when we
                // also require a confirmed response from the selected service.
                let matched_wire_error = outcome.as_ref().is_err_and(|error| {
                    !agent_client_protocol::is_incoming_transport_closed(error)
                        && observation.matched_wire_error()
                });
                let rejected_before_start = outcome.as_ref().is_err_and(|error| {
                    matched_wire_error && observation.finish_preflight_decline(official_work, error)
                });
                let outcome = outcome
                    .and_then(|response| {
                        serde_json::to_value(&response)
                            .map_err(agent_client_protocol::Error::into_internal_error)
                    })
                    .map_err(|error| {
                        if rejected_before_start {
                            return "SERVICE_UNAVAILABLE".into();
                        }
                        if let Some(message) = copilot_text_preparation_error(
                            verified_copilot_sdk,
                            matched_wire_error,
                            &error,
                        ) {
                            return message;
                        }
                        describe_prompt_error(
                            &agent_id,
                            matched_wire_error,
                            goose_relay,
                            verified_pi_sdk,
                            error,
                        )
                    });
                let clean_end = outcome.as_ref().is_ok_and(|response| {
                    response["stopReason"] == "end_turn" && !observation.result_unconfirmed()
                });
                let relayed = !relay_required
                    || transmission.is_some_and(|turn| turn.finish_with_status(clean_end));
                // A visible ACP answer cannot release the next queued input
                // without this turn's required upstream result. Preserve a
                // distinct cancellation, limit or matched failure as such.
                let result_unconfirmed = outcome.as_ref().is_ok_and(|response| {
                    observation.result_unconfirmed()
                        || (!relayed && response["stopReason"] == "end_turn")
                });
                observation.observe(&outcome);
                if let Some(reply) = reply {
                    reply.finish(
                        relayed
                            && !result_unconfirmed
                            && outcome
                                .as_ref()
                                .is_ok_and(|value| value["stopReason"] == "end_turn"),
                    );
                }
                let _ = turn.send(Outcome {
                    receipt_id,
                    result: outcome,
                    matched_wire_error,
                    rejected_before_start,
                    result_unconfirmed,
                });
                Ok(())
            }
        })
        .map_err(describe_acp_error);
    if sent.is_ok() {
        // Progress uses separate IPC. Order this boundary with the original
        // session updates so a delayed older reply cannot settle this turn.
        (ctx.events)(serde_json::json!({
            "kind":"promptOffered", "promptReceiptId":receipt_id,
            "sessionId":ctx.session_id, "connectionId":grant.connection_id
        }));
        configuration.mark_prompt_sent(model_guard.single_model_value());
        if let Some(terminals) = ctx.terminals {
            terminals.begin(receipt_id, active.observation.clone());
        }
        ctx.tools.start_prompt(receipt_id);
        ctx.compactions.begin_live();
        (ctx.events)(serde_json::json!({"kind":"configCheck","check":model_guard.check()}));
    } else {
        ctx.tools.invalidate_stopped_close();
        if let Some(requests) = mcp {
            requests.set_prompt_active(false);
        }
    }
    Ok(Started { active, sent })
}

pub(super) fn send_session_cancel(
    cx: &ConnectionTo<Agent>,
    ctx: &mut DispatchContext<'_>,
    result: oneshot::Sender<Result<(), String>>,
    prompt_in_flight: bool,
    mcp_requests: Option<&super::super::transient_mcp::SessionMcpRequests>,
) {
    if let Some(terminals) = ctx.terminals {
        terminals.stop();
    }
    send_cancel_notification(cx, ctx, result, prompt_in_flight, mcp_requests);
}

fn send_cancel_notification(
    cx: &ConnectionTo<Agent>,
    ctx: &mut DispatchContext<'_>,
    result: oneshot::Sender<Result<(), String>>,
    prompt_in_flight: bool,
    mcp_requests: Option<&super::super::transient_mcp::SessionMcpRequests>,
) {
    if prompt_in_flight
        && let Some(gate) = ctx
            .ops
            .life
            .resource
            .get()
            .and_then(|launch| launch.relay.get())
    {
        gate.stop();
    }
    let sent = cx
        .send_notification_to(Agent, CancelNotification::new(ctx.session_id.to_owned()))
        .map_err(describe_acp_error);
    if sent.is_ok() {
        let first = ctx.tools.first_permission_id().map(str::to_owned);
        let cancelled = stopped_tool_close::cancel_permissions_recording(
            ctx.pending,
            ctx.permission_ids,
            first.as_deref().map(|id| (id, &ctx.ops.life)),
        );
        ctx.tools
            .cancel_first_permission(prompt_in_flight && !ctx.prompt_cancelling && cancelled);
        ctx.prompt_cancelling = prompt_in_flight;
        cancel_elicitations(&ctx.ops.elicitations, ctx.elicitation_ids);
        if let Some(requests) = mcp_requests {
            requests.set_prompt_active(false);
        }
        (ctx.events)(serde_json::json!({"kind":"interactionsCancelled"}));
    }
    let _ = result.send(sent);
}

pub(super) fn cancel(
    cx: &ConnectionTo<Agent>,
    ctx: &mut DispatchContext<'_>,
    active: Option<&Active>,
    request: CancelRequest,
    mcp: Option<&super::super::transient_mcp::SessionMcpRequests>,
) {
    let matches = active.is_some_and(|active| {
        active.owner == request.owner
            && active.observation.receipt_id() == request.receipt_id
            && (active.unresolved()
                || ctx
                    .terminals
                    .is_some_and(|terminals| terminals.stopping_possible(request.receipt_id)))
    });
    if !matches {
        let _ = request.result.send(Ok(false));
        return;
    }
    if let Some(terminals) = ctx.terminals {
        terminals.stop_prompt(request.receipt_id, ctx.events, &ctx.ops.life);
    }
    let readback_clock = (!ctx.prompt_cancelling
        && active.is_some_and(Active::unresolved)
        && matches!(
            ctx.ops.history_supplement_source,
            Some(super::super::history_supplement::OpeningSource::Qoder(_))
        ))
    .then(|| (tokio::time::Instant::now(), super::super::tap::now_millis()));
    let (sent, mut received) = oneshot::channel();
    send_cancel_notification(cx, ctx, sent, true, mcp);
    let sent = received
        .try_recv()
        .map_err(|_| "无法确认停止请求".to_owned())
        .and_then(|result| result)
        .map(|()| true);
    if sent.is_ok()
        && let Some((sent_at, sent_at_ms)) = readback_clock
    {
        ctx.tools
            .note_owned_stop(request.receipt_id, sent_at, sent_at_ms);
    }
    let _ = request.result.send(sent);
}

pub(super) fn publish_turn_end(
    ctx: &mut DispatchContext<'_>,
    failures: &mut super::super::failures::FailureTracker,
    mcp: Option<&super::super::transient_mcp::SessionMcpRequests>,
    outcome: Outcome,
) {
    let Outcome {
        receipt_id,
        result,
        matched_wire_error,
        rejected_before_start,
        result_unconfirmed,
    } = outcome;
    ctx.tools.finish_prompt(
        receipt_id,
        result
            .as_ref()
            .is_ok_and(|reply| reply["stopReason"] == "cancelled"),
    );
    cancel_permissions(ctx.pending, ctx.permission_ids);
    cancel_elicitations(&ctx.ops.elicitations, ctx.elicitation_ids);
    if let Some(requests) = mcp {
        requests.set_prompt_active(false);
    }
    let failure = failures.finish(result.as_ref().ok());
    let mut event = turn_end_event(result, result_unconfirmed);
    event["promptReceiptId"] = receipt_id.into();
    if rejected_before_start {
        event["rejectedBeforeStart"] = true.into();
    } else if matched_wire_error {
        event["failedWorkCloseAvailable"] = true.into();
    }
    if let Some(failure) = failure {
        event["failure"] = failure;
    }
    (ctx.events)(event);
}

/// `{kind:"turnEnd"}` event for a finished prompt request.
pub(super) fn turn_end_event(outcome: Result<Value, String>, result_unconfirmed: bool) -> Value {
    match outcome {
        Ok(response) => {
            let mut event = serde_json::Map::new();
            event.insert("kind".to_string(), Value::String("turnEnd".to_string()));
            if result_unconfirmed {
                event.insert("resultUnconfirmed".to_string(), Value::Bool(true));
            }
            if let Some(stop_reason) = response.get("stopReason") {
                event.insert("stopReason".to_string(), stop_reason.clone());
            }
            if let Some(usage) = response.get("usage") {
                event.insert("usage".to_string(), usage.clone());
            }
            if let Some(meta) = response.get("_meta") {
                event.insert("meta".to_string(), meta.clone());
            }
            Value::Object(event)
        }
        Err(error) => serde_json::json!({"kind": "turnEnd", "error": error}),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn configured_prompts_require_both_source_receipts() {
        let identity = crate::credentials::ServiceIdentity {
            id: "chosen-service".into(),
            fingerprint: "chosen-endpoint".into(),
            model: "first-model".into(),
        };
        let launch = super::ServiceContext {
            identity: identity.clone(),
            revision: "current".into(),
            model_id: "first-model".into(),
        };
        use super::{ServiceRecord, confirmed_service};
        let chosen = ServiceRecord::configured(identity.clone());
        let changed_model = ServiceRecord::configured(crate::credentials::ServiceIdentity {
            model: "other-confirmed-model".into(),
            ..identity.clone()
        });
        let different_source = ServiceRecord::configured(crate::credentials::ServiceIdentity {
            fingerprint: "different-endpoint".into(),
            ..identity
        });

        assert!(
            confirmed_service(Some(&launch), Some(&chosen))
                .unwrap()
                .is_some()
        );
        // The model is checked by the prompt's model guard. This is only the source check.
        assert!(
            confirmed_service(Some(&launch), Some(&changed_model))
                .unwrap()
                .is_some()
        );
        assert!(confirmed_service(Some(&launch), Some(&different_source)).is_err());
        assert!(confirmed_service(Some(&launch), Some(&ServiceRecord::Existing)).is_err());
        assert!(confirmed_service(Some(&launch), None).is_err());
        assert!(confirmed_service(None, Some(&chosen)).is_err());
        assert!(
            confirmed_service(None, Some(&ServiceRecord::Existing))
                .unwrap()
                .is_none()
        );
    }

    use super::*;

    #[test]
    fn verified_copilot_maps_only_the_exact_matched_preparation_error() {
        let error = agent_client_protocol::Error::new(
            -32603,
            "Copilot SDK text preparation failed before the turn",
        );
        assert_eq!(
            copilot_text_preparation_error(true, true, &error).as_deref(),
            Some("PROMPT_PROGRAM_PREPARATION_FAILED")
        );
        assert_eq!(copilot_text_preparation_error(false, true, &error), None);
        assert_eq!(copilot_text_preparation_error(true, false, &error), None);
        assert_eq!(
            copilot_text_preparation_error(
                true,
                true,
                &error.data(serde_json::json!({"details":"canary"}))
            ),
            None
        );
    }

    #[test]
    fn verified_pi_sdk_maps_only_its_matched_connection_error() {
        const CODE: &str = "PROMPT_MODEL_SERVICE_CONNECTION_FAILED";
        const MESSAGE: &str = "Pi SDK model service connection failed before TLS";
        let error = agent_client_protocol::Error::new(-32603, MESSAGE);
        assert_eq!(
            describe_prompt_error("registry:pi", true, false, true, error.clone()),
            CODE
        );
        assert_ne!(
            describe_prompt_error("registry:pi", true, false, false, error.clone()),
            CODE
        );
        assert_ne!(
            describe_prompt_error("registry:pi", false, false, true, error.clone()),
            CODE
        );
        for unrelated in [
            error.data(serde_json::json!({"details":"synthetic diagnostic canary"})),
            agent_client_protocol::Error::internal_error(),
            agent_client_protocol::Error::new(-32603, format!("{MESSAGE}: details")),
            agent_client_protocol::Error::new(-32602, MESSAGE),
        ] {
            assert_ne!(
                describe_prompt_error("registry:pi", true, false, true, unrelated),
                CODE
            );
        }
    }

    #[test]
    fn registered_cline_maps_only_the_matched_vendor_oauth_error() {
        let error = agent_client_protocol::Error::internal_error().data(serde_json::json!({
            "details": "Cline requires re-authentication.",
            "private": "synthetic diagnostic canary"
        }));
        assert_eq!(
            describe_prompt_error("registry:cline", true, false, false, error.clone()),
            "AUTH_REQUIRED"
        );
        assert_ne!(
            describe_prompt_error("custom:cline", true, false, false, error.clone()),
            "AUTH_REQUIRED"
        );
        assert_ne!(
            describe_prompt_error("registry:cline", false, false, false, error),
            "AUTH_REQUIRED"
        );
        let generic = agent_client_protocol::Error::internal_error().data(
            serde_json::json!({"details":"Prompt quoted: Cline requires re-authentication."}),
        );
        assert_ne!(
            describe_prompt_error("registry:cline", true, false, false, generic),
            "AUTH_REQUIRED"
        );
    }

    #[test]
    fn kimchi_normalizes_only_the_matched_provider_credit_error() {
        const CODE: &str = "PROMPT_MODEL_PROVIDER_CREDITS_EXHAUSTED";
        let mut error = agent_client_protocol::Error::internal_error();
        error.message = "Internal error: the provider for model nemotron-3-ultra-fp4 has exhausted its credits and cannot process requests".into();
        assert_eq!(
            describe_prompt_error("registry:kimchi", true, false, false, error.clone()),
            CODE
        );
        assert_ne!(
            describe_prompt_error("registry:poolside", true, false, false, error.clone()),
            CODE
        );
        assert_ne!(
            describe_prompt_error("registry:kimchi", false, false, false, error.clone()),
            CODE
        );
        assert_ne!(
            describe_prompt_error(
                "registry:kimchi",
                true,
                false,
                false,
                error
                    .clone()
                    .data(serde_json::json!({"sensitive": "fixture"}))
            ),
            CODE
        );
        error.message.push_str(". Other diagnostic text.");
        assert_ne!(
            describe_prompt_error("registry:kimchi", true, false, false, error),
            CODE
        );
    }
}
#[test]
fn only_the_managed_goose_prompt_gets_the_service_authentication_error() {
    let failure = agent_client_protocol::Error::auth_required()
        .data(serde_json::json!({"reason":"turn_failed"}));
    assert_eq!(
        describe_prompt_error("registry:goose", true, true, false, failure.clone()),
        "PROMPT_SERVICE_AUTH_FAILED"
    );
    assert_eq!(
        describe_prompt_error("registry:goose", true, false, false, failure.clone()),
        "AUTH_REQUIRED"
    );
    assert_ne!(
        describe_prompt_error("registry:goose", false, true, false, failure),
        "PROMPT_SERVICE_AUTH_FAILED"
    );
}
