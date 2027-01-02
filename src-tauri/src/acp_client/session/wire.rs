use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionOpenResult {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conversation_access: Option<crate::acp_client::codex_daily::ConversationAccess>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub workspace_write_verified: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub read_only_work_verified: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub history_empty_confirmed: bool,
    pub identity_read: Option<crate::acp_client::identity_read::Capability>,
    pub session_tool_inventory: Option<crate::acp_client::session_tools::Capability>,
    pub workspace_access: Option<crate::acp_client::workspace_access::Capability>,
    pub session_operations: crate::acp_client::session_fork::SessionOperations,
    pub connection_id: String,
    pub native_session_id: String,
    /// Canonicalized cwd the session was opened under — the frontend must
    /// build its session key from this, not the raw input path.
    pub cwd: String,
    pub config_options: Value,
    pub config_options_modern: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub legacy_thought_mode_mirror: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub legacy_reasoning_effort_noop_model: Option<String>,
    pub config_check: crate::acp_client::model_guard::ConfigCheck,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permission_config_id: Option<String>,
    pub permission_state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permission_effect: Option<crate::acp_client::permission_effect::PermissionEffect>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modes: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub models: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meta: Option<Value>,
    pub resumed: bool,
    pub warnings: Vec<String>,
    pub service: Option<crate::credentials::ServiceIdentity>,
    pub service_context: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub service_binding: Option<crate::acp_client::compute_dispatch::DisplayBinding>,
    /// The concrete wire model option for the connection's selected service.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub service_model_value: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionListEntry {
    /// meta_store row id when Farfold tracks this session.
    pub id: Option<String>,
    pub native_session_id: String,
    pub title: Option<String>,
    /// Epoch millis; `None` when neither side knows.
    pub updated_at: Option<i64>,
    /// `agent` when the agent's `session/list` reported it, else `farfold`.
    pub source: String,
    pub pinned: bool,
    pub archived: bool,
}
