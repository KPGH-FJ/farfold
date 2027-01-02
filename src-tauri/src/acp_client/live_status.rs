//! Passive presentation of reviewed Agent notification shapes.
//! Original notifications stay intact. Hints are never work ownership,
//! compaction inference or an execution result.
use super::{
    manager::STATE_READY,
    pump::{SessionControl, SessionMap, SessionOps},
};
use agent_client_protocol::{UntypedMessage, schema::v1::Meta};
use serde_json::{Value, json};
use std::sync::{
    Arc, Mutex, Weak,
    atomic::{AtomicBool, AtomicU8, Ordering},
};

const METHOD: &str = "_goose/unstable/session/update";
const MAX_MESSAGE: usize = 2048;
pub(super) const TOOL_RESULT_UNCONFIRMED: &str = "toolResultUnconfirmed";
pub(super) const TOOL_RESULT_INTERRUPTED: &str = "toolResultInterrupted";
mod message_usage;
pub(crate) mod session_usage;

#[derive(Clone, Copy, Default)]
pub(super) enum ToolOutcomeSource {
    #[default]
    Unavailable,
    Kilo,
    OpenCode,
    OpenCodeBackground,
    CursorReplay,
    Devin,
}

// This is only evidence for interpreting tool outcomes. In particular it
// cannot grant page access or change how an Agent is launched.
pub(super) enum ToolLaunch {
    Unavailable,
    Kilo,
    DiscoveredOpenCode,
    ManagedOpenCode(String),
    Cursor,
    Devin,
}

impl ToolLaunch {
    pub(super) async fn review(
        row: &crate::meta_store::AgentRow,
        store: &crate::meta_store::MetaStore,
        data: &std::path::Path,
    ) -> Self {
        if super::browser_capability::reviewed_opencode_launch(row) {
            return Self::DiscoveredOpenCode;
        }
        if row.source == "registry" && row.id == "registry:cursor" && row.args == ["acp"] {
            return Self::Cursor;
        }
        if row.source != "registry"
            || row.args != ["acp"]
            || !matches!(
                row.id.as_str(),
                "registry:kilo" | "registry:devin" | "opencode"
            )
        {
            return Self::Unavailable;
        }
        let row = row.clone();
        let data = data.to_owned();
        store
            .run(move |store| {
                Ok(match row.id.as_str() {
                    "registry:kilo" if super::auth_route::managed_kilo(&row, store, &data) => {
                        Self::Kilo
                    }
                    "registry:devin"
                        if cfg!(all(target_os = "macos", target_arch = "aarch64"))
                            && super::preparation_actions::has_registry_installation(
                                store, &row, &data,
                            )? =>
                    {
                        Self::Devin
                    }
                    "opencode" if row.version.is_some() => {
                        let executable = if cfg!(windows) {
                            "opencode.exe"
                        } else {
                            "opencode"
                        };
                        if super::preparation_actions::managed_binary(
                            &row,
                            store,
                            &data,
                            std::path::Path::new(executable),
                        )
                        .is_some()
                        {
                            Self::ManagedOpenCode(row.version.unwrap_or_default())
                        } else {
                            Self::Unavailable
                        }
                    }
                    _ => Self::Unavailable,
                })
            })
            .await
            .unwrap_or(Self::Unavailable)
    }
}

impl ToolOutcomeSource {
    pub(super) fn from_initialize(
        launch: ToolLaunch,
        handshake: &super::handshake::Handshake,
    ) -> Self {
        // Cursor can omit agentInfo. The catalog route and official load
        // capability only let us withhold a success marker, never grant access.
        if matches!(launch, ToolLaunch::Cursor) && handshake.typed.agent_capabilities.load_session {
            return Self::CursorReplay;
        }
        let Some(info) = handshake.typed.agent_info.as_ref() else {
            return Self::Unavailable;
        };
        let reviewed_opencode = match &launch {
            ToolLaunch::DiscoveredOpenCode => true,
            ToolLaunch::ManagedOpenCode(version) => version == &info.version,
            _ => false,
        };
        // Scope interpretation of these receipts, never program admission.
        match (info.name.as_str(), info.version.as_str()) {
            ("Kilo", "7.8.1") if matches!(launch, ToolLaunch::Kilo) => Self::Kilo,
            ("OpenCode", "2.4.3") if reviewed_opencode => Self::OpenCode,
            ("OpenCode", "2.2.7" | "2.5.1" | "2.7.0") if reviewed_opencode => {
                Self::OpenCodeBackground
            }
            ("affogato", "3000.16.11") if matches!(launch, ToolLaunch::Devin) => Self::Devin,
            _ => Self::Unavailable,
        }
    }

    fn for_update(self, replay: bool, stopping: bool) -> Self {
        match self {
            Self::CursorReplay if !replay => Self::Unavailable,
            Self::Devin if !replay && !stopping => Self::Unavailable,
            source => source,
        }
    }
}

pub(crate) fn initialize_meta(meta: &mut Meta, enabled: bool) {
    if enabled {
        meta.insert("goose".into(), json!({"customNotifications":true}));
    }
}

fn status(params: &Value) -> Option<Value> {
    let raw = params.get("update")?.get("status")?.as_object()?;
    let kind = raw.get("type")?.as_str()?;
    if !matches!(kind, "notice" | "progress") {
        return None;
    }
    let message = raw.get("message")?.as_str()?;
    if message.trim().is_empty()
        || message
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return None;
    }
    let mut chars = message.chars();
    let text: String = chars.by_ref().take(MAX_MESSAGE).collect();
    Some(json!({"type":kind,"message":text,"truncated":chars.next().is_some()}))
}

fn present(
    mut value: Value,
    session_id: &str,
    enabled: bool,
    current: impl FnOnce() -> bool,
) -> Value {
    if enabled
        && value.get("kind").and_then(Value::as_str) == Some("notification")
        && value.get("method").and_then(Value::as_str) == Some(METHOD)
        && let Some(params) = value.get("params")
        && params.get("sessionId").and_then(Value::as_str) == Some(session_id)
        && params
            .pointer("/update/sessionUpdate")
            .and_then(Value::as_str)
            == Some("status_message")
    {
        // Only a presentation hint is added beside the untouched method/params.
        // Invalid or unowned live-only content is null, never a clear command.
        let hint = json!({"kind":"liveStatus","status":if current() {status(params)} else {None}});
        value
            .as_object_mut()
            .expect("notification object")
            .insert("presentation".into(), hint);
    }
    value
}

pub(crate) struct Owner {
    enabled: bool,
    tool_outcome_source: ToolOutcomeSource,
    tool_media_enabled: bool,
    display_allowed: AtomicBool,
    session: String,
    connection: String,
    state: Arc<AtomicU8>,
    routes: Weak<Mutex<std::collections::HashMap<String, super::pump::SessionEntry>>>,
    control: Option<tokio::sync::mpsc::WeakUnboundedSender<SessionControl>>,
    opening: Option<super::operations::Operation>,
    media_scope: Option<(super::open_purpose::OpenPurpose, Option<String>)>,
    media_opening: Option<super::operations::Operation>,
}
impl Owner {
    /// Opening/replay retains the source's live-only classification, but has
    /// no established display owner. Its hint must therefore carry null.
    pub(crate) fn inactive(ops: &SessionOps, session: &str) -> Self {
        Self {
            enabled: ops.live_status_enabled,
            tool_outcome_source: ops.tool_outcome_source,
            tool_media_enabled: ops.tool_media_enabled,
            display_allowed: AtomicBool::new(false),
            session: session.into(),
            connection: ops.connection_id.clone(),
            state: ops.life.state.clone(),
            routes: Weak::new(),
            control: None,
            opening: None,
            media_scope: None,
            media_opening: None,
        }
    }
    /// The original registered load route and interested public opening own
    /// replayable message metadata, but cannot display live-only status text.
    pub(crate) fn loading(
        ops: &SessionOps,
        session: &str,
        purpose: super::open_purpose::OpenPurpose,
        preview: Option<&str>,
        operation: &super::operations::Operation,
    ) -> Self {
        let mut owner = Self::inactive(ops, session);
        if purpose == super::open_purpose::OpenPurpose::Conversation && preview.is_none() {
            owner.opening = Some(operation.observer());
        } else if purpose.preview_name().is_some() && preview.is_some_and(|token| !token.is_empty())
        {
            // Owns replayable media and uncertain Cursor outcomes only. Never grants
            // conversation metadata, live status or fork authority.
            owner.media_scope = Some((purpose, preview.map(str::to_owned)));
            owner.media_opening = Some(operation.observer());
        }
        owner
    }
    pub(crate) fn new(ops: &SessionOps, session: &str, sessions: &SessionMap) -> Self {
        let mut owner = Self::bind(
            ops.live_status_enabled,
            &ops.connection_id,
            ops.life.state.clone(),
            session,
            sessions,
        );
        owner.tool_outcome_source = ops.tool_outcome_source;
        owner.tool_media_enabled = ops.tool_media_enabled;
        owner
    }
    fn bind(
        enabled: bool,
        connection: &str,
        state: Arc<AtomicU8>,
        session: &str,
        sessions: &SessionMap,
    ) -> Self {
        let bound = sessions.lock().ok().and_then(|entries| {
            entries
                .get(session)
                .map(|e| (e.control.downgrade(), (e.purpose, e.preview_token.clone())))
        });
        let (control, media_scope) = match bound {
            Some((control, scope)) => (Some(control), Some(scope)),
            None => (None, None),
        };
        Self {
            enabled,
            tool_outcome_source: ToolOutcomeSource::Unavailable,
            tool_media_enabled: false,
            display_allowed: AtomicBool::new(false),
            session: session.into(),
            connection: connection.into(),
            state,
            routes: Arc::downgrade(sessions),
            control,
            opening: None,
            media_scope,
            media_opening: None,
        }
    }
    pub(crate) fn set_display_allowed(&self, allowed: bool) {
        self.display_allowed.store(allowed, Ordering::SeqCst);
    }
    fn current(&self) -> bool {
        self.display_allowed.load(Ordering::SeqCst) && self.metadata_owner()
    }
    fn metadata_owner(&self) -> bool {
        self.enabled && self.route_owner()
    }
    fn media_owner(&self) -> bool {
        if self.opening.is_some() {
            return self.route_owner();
        }
        let Some((purpose, preview)) = &self.media_scope else {
            return false;
        };
        if *purpose == super::open_purpose::OpenPurpose::Conversation && preview.is_none() {
            return self.route_owner();
        }
        if purpose.preview_name().is_none()
            || preview.as_deref().is_none_or(str::is_empty)
            || self.state.load(Ordering::SeqCst) != STATE_READY
        {
            return false;
        }
        if let Some(opening) = &self.media_opening {
            return opening.interested();
        }
        self.routes.upgrade().is_some_and(|sessions| {
            sessions.lock().is_ok_and(|entries| {
                entries.get(&self.session).is_some_and(|entry| {
                    entry.connection_is(&self.connection)
                        && entry.purpose == *purpose
                        && entry.preview_token == *preview
                        && self
                            .control
                            .as_ref()
                            .and_then(|c| c.upgrade())
                            .is_some_and(|original| {
                                !original.is_closed() && original.same_channel(&entry.control)
                            })
                })
            })
        })
    }
    fn route_owner(&self) -> bool {
        self.state.load(std::sync::atomic::Ordering::SeqCst) == STATE_READY
            && (self.opening.as_ref().is_some_and(|op| op.interested())
                || self.routes.upgrade().is_some_and(|sessions| {
                    sessions.lock().is_ok_and(|entries| {
                        entries.get(&self.session).is_some_and(|entry| {
                            entry.connection_is(&self.connection)
                                && entry.preview_token.is_none()
                                && entry.purpose == super::open_purpose::OpenPurpose::Conversation
                                && self.control.as_ref().and_then(|c| c.upgrade()).is_some_and(
                                    |original| {
                                        !original.is_closed()
                                            && original.same_channel(&entry.control)
                                    },
                                )
                        })
                    })
                }))
    }
}

/// Only the real nonstandard Dispatch::Notification branch calls this. A
/// standard session/update body that resembles our wrapper cannot gain a hint.
pub(crate) fn notification(message: UntypedMessage, owner: &Owner) -> Value {
    let (method, params) = message.into_parts();
    let is_message_usage = owner.enabled
        && method == METHOD
        && params.get("sessionId").and_then(Value::as_str) == Some(owner.session.as_str())
        && params
            .pointer("/update/sessionUpdate")
            .and_then(Value::as_str)
            == Some("message_usage");
    let is_session_usage = owner.enabled
        && method == METHOD
        && params.get("sessionId").and_then(Value::as_str) == Some(owner.session.as_str())
        && params
            .pointer("/update/sessionUpdate")
            .and_then(Value::as_str)
            == Some("usage_update");
    let value = present(
        json!({"kind":"notification","method":method,"params":params}),
        &owner.session,
        owner.enabled,
        || owner.current(),
    );
    if is_message_usage {
        message_usage::present(value, &owner.connection, owner.metadata_owner())
    } else if is_session_usage {
        session_usage::present(value, &owner.connection, owner.metadata_owner())
    } else {
        value
    }
}

pub(crate) fn tool_media(params: &Value, owner: &Owner) -> Option<Value> {
    super::tool_media::event(
        params,
        &owner.connection,
        &owner.session,
        owner.tool_media_enabled && owner.media_owner(),
    )
}

pub(crate) fn forward_update(
    params: Value,
    owner: &Owner,
    stopping_owned_tool: bool,
    events: &super::pump::SessionSink,
) -> bool {
    let media = tool_media(&params, owner);
    // A read-only replay stays a replay after the inbox changes hands.
    // Revalidate the exact registration below, after the raw callback.
    let cursor_preview = matches!(owner.tool_outcome_source, ToolOutcomeSource::CursorReplay)
        && owner
            .media_scope
            .as_ref()
            .is_some_and(|(purpose, _)| purpose.preview_name().is_some());
    let result = reported_tool_outcome(
        owner.tool_outcome_source.for_update(
            owner.opening.is_some() || cursor_preview,
            stopping_owned_tool,
        ),
        &params,
        &owner.session,
        &owner.connection,
    );
    let params = super::tool_media::guard_notification(params);
    (events)(history_point(params, owner));
    // Only the local interpretation of this exact route can block a later
    // offer. A raw annotation, replay or a retired sink has no such authority.
    let mut background = false;
    if let Some(result) = result
        && (owner.route_owner() || (cursor_preview && owner.media_owner()))
    {
        background = !cursor_preview
            && owner.opening.is_none()
            && owner.display_allowed.load(Ordering::SeqCst)
            && result["background"] == true;
        (events)(result);
    }
    // The raw callback may synchronously retire its route. Recheck before the
    // adjacent local-only event; it is never an Agent-supplied presentation.
    if owner.media_owner()
        && let Some(media) = media
    {
        (events)(media);
    }
    background
}

fn reported_tool_outcome(
    source: ToolOutcomeSource,
    params: &Value,
    session: &str,
    connection: &str,
) -> Option<Value> {
    if matches!(source, ToolOutcomeSource::Unavailable) {
        return None;
    }
    let update = params.get("update")?;
    let event = update.get("sessionUpdate")?.as_str()?;
    if params.get("sessionId")?.as_str()? != session
        || (event != "tool_call_update"
            && !(matches!(source, ToolOutcomeSource::CursorReplay) && event == "tool_call"))
    {
        return None;
    }
    let status = update.get("status")?.as_str()?;
    let kind = match source {
        // Cursor renumbers replayed steps and reports completed even for a
        // rejected command. For sparse updates the view checks the original
        // execute kind and unique tool ID on this same connection and session.
        ToolOutcomeSource::CursorReplay
            if status == "completed"
                && update
                    .get("kind")
                    .is_none_or(|kind| kind.is_null() || kind == "execute") =>
        {
            TOOL_RESULT_UNCONFIRMED
        }
        // A null exit contradicts the success presentation without proving why
        // the command ended. Never derive status from stdout.
        // https://github.com/Kilo-Org/kilocode/blob/4089197545a01bbc9fa8041c1305b3fb0b0f8e66/packages/opencode/src/acp/tool.ts#L173-L220
        ToolOutcomeSource::Kilo
            if status == "completed" && update.pointer("/rawOutput/metadata/exit")?.is_null() =>
        {
            TOOL_RESULT_UNCONFIRMED
        }
        // Shell can *finish launching* a command that is still running. ACP
        // reports completed on both live and replay updates, often without kind.
        // https://github.com/anomalyco/opencode/blob/v2.4.3/packages/core/src/tool/plugin/shell.ts#L254-L268
        // https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/acp/tool.ts#L100-L125
        ToolOutcomeSource::OpenCode | ToolOutcomeSource::OpenCodeBackground
            if status == "completed"
                // A nullable optional field is equivalent to omission on
                // the wire. A different explicit kind is still unrelated.
                && update
                    .get("kind")
                    .is_none_or(|kind| kind.is_null() || kind.as_str() == Some("execute"))
                && update.pointer("/rawOutput/metadata/status")?.as_str()? == "running"
                && update
                    .pointer("/rawOutput/metadata/shellID")?
                    .as_str()
                    .is_some_and(|id| {
                        !id.trim().is_empty()
                            && id.len() <= 1024
                            && !id.chars().any(char::is_control)
                    }) =>
        {
            TOOL_RESULT_UNCONFIRMED
        }
        // The original Shell authors this flag on the user-stop path of a
        // started command. The official live and replay updates retain it.
        // https://github.com/anomalyco/opencode/blob/v2.4.3/packages/core/src/tool/plugin/shell.ts#L362-L379
        // https://github.com/anomalyco/opencode/blob/v2.4.3/packages/cli/src/acp/replay.ts#L106-L121
        ToolOutcomeSource::OpenCode
            if status == "failed"
                && update.get("kind")?.as_str()? == "execute"
                && update.pointer("/rawOutput/metadata/interrupted")?.as_bool() == Some(true)
                && update
                    .pointer("/rawOutput/metadata/shellID")?
                    .as_str()
                    .is_some_and(|id| !id.trim().is_empty()) =>
        {
            TOOL_RESULT_INTERRUPTED
        }
        // Devin reports a structured cancellation on the original exec update.
        // The projection also requires an existing execute call for that ID.
        ToolOutcomeSource::Devin
            if status == "failed"
                && update
                    .get("kind")
                    .is_none_or(|kind| kind.as_str() == Some("execute"))
                && update
                    .pointer("/_meta/cognition.ai~1inferenceToolName")?
                    .as_str()
                    == Some("exec")
                && update.pointer("/_meta/cognition.ai~1canceled")?.as_bool() == Some(true) =>
        {
            TOOL_RESULT_INTERRUPTED
        }
        _ => return None,
    };
    let tool = update.get("toolCallId")?.as_str()?;
    if tool.trim().is_empty() || tool.len() > 1024 || tool.chars().any(char::is_control) {
        return None;
    }
    let mut event = json!({
        "kind": kind,
        "connectionId": connection,
        "sessionId": session,
        "toolCallId": tool,
    });
    if kind == TOOL_RESULT_UNCONFIRMED
        && matches!(
            source,
            ToolOutcomeSource::OpenCode | ToolOutcomeSource::OpenCodeBackground
        )
    {
        event["background"] = Value::Bool(true);
    }
    Some(event)
}

pub(crate) fn history_point(params: Value, owner: &Owner) -> Value {
    super::session_fork::point::present(
        params,
        &owner.connection,
        &owner.session,
        owner.metadata_owner(),
    )
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod wire_tests;
