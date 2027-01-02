//! `AcpManager`: owns each ACP process by Agent, project and selected service.
//!
//! Each process initializes once before accepting session commands.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use agent_client_protocol::schema::ProtocolVersion;
use agent_client_protocol::schema::v1::{
    AuthCapabilities, BooleanConfigOptionCapabilities, ClientCapabilities,
    ClientSessionCapabilities, CompactionCapabilities, ElicitationCapabilities,
    ElicitationFormCapabilities, ElicitationUrlCapabilities, Implementation, InitializeRequest,
    Meta, SessionConfigOptionsCapabilities,
};
use agent_client_protocol::{
    AcpAgent, AcpAgentConfig, Agent, Client, ConnectionTo, Dispatch, Handled, UntypedMessage,
};
use serde::Serialize;
use tauri::{AppHandle, Manager as _, Window};
use tokio::sync::{mpsc, oneshot};

use super::handshake::Handshake;
use super::initialization::{self, Failure as InitializeFailure};
pub use super::lifecycle::CloseReason;
use super::lifecycle::{CLOSING, ConnectionLife, PreparationView};
pub(crate) use super::operations::Operation as AuthenticationOperation;
#[path = "account_scope.rs"]
mod account_scope;
mod launch_environment;
use super::process::{ProcessControl, ProcessTransport};
use super::startup_diagnostics::{Diagnostics, Outcome};
use super::vibe_auth::{self, ConfirmPublicSignIn};
use crate::acp_client::pump::{
    self, PendingElicitations, PendingPermissions, SessionMap, SessionOps,
};
use crate::logging;
use crate::meta_store::{AgentRow, MetaStore};
use account_scope::AccountAdmission;
pub(crate) use account_scope::{AccountScope, LaunchIdentity};

/// This method has a local confirmation between the official wire requests.
/// The live connection separately verifies the advertised capability.
pub(crate) fn auth_requires_browser_confirmation(method_id: &str) -> bool {
    method_id == vibe_auth::METHOD
}

impl AcpManager {
    pub(crate) fn workspace_access_configuration_scope(
        &self,
        agent_id: &str,
        connection: &ManagedConnection,
    ) -> Result<AccountScope, String> {
        let scope = self.reserve_preparation_change(agent_id)?;
        if !scope.protects(connection) {
            return Err("连接已变化，请重新检查".into());
        }
        Ok(scope)
    }
}

/// How long `connect` waits for `initialize` before giving up.
const INITIALIZE_TIMEOUT: Duration = Duration::from_secs(60);
/// Connections with no wire or command activity for this long are
/// disconnected by the idle reaper.
const IDLE_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// Idle reaper tick.
const REAPER_TICK: Duration = Duration::from_secs(60);

#[path = "connection_retention.rs"]
pub mod connection_retention;

#[path = "connection_control.rs"]
mod connection_control;
#[path = "directory_maintenance.rs"]
mod directory_maintenance;
mod vibe_authentication;

#[cfg(test)]
#[path = "history_admission_manager_test_support.rs"]
mod history_admission_test_support;
#[cfg(test)]
#[path = "startup_cleanup_tests.rs"]
mod startup_cleanup_tests;

pub enum ManagerCommand {
    Authenticate {
        method_id: String,
        key: Option<super::api_key_auth::ProtocolApiKey>,
        operation: AuthenticationOperation,
        on_unknown: std::sync::Arc<dyn Fn() + Send + Sync>,
        result: oneshot::Sender<Result<(), String>>,
    },
    AuthenticateVibePublic {
        operation: AuthenticationOperation,
        on_unknown: Arc<dyn Fn() + Send + Sync>,
        confirm: ConfirmPublicSignIn,
        result: oneshot::Sender<Result<(), String>>,
    },
    Logout {
        route: super::account_logout::LogoutRoute,
        account: Arc<Mutex<Option<super::account_status::AccountIdentity>>>,
        effect_sent: Arc<AtomicBool>,
        operation: AuthenticationOperation,
        on_unknown: std::sync::Arc<dyn Fn() + Send + Sync>,
        result: oneshot::Sender<Result<(), String>>,
    },
    OpenSession {
        fork_owned: bool,
        purpose: super::open_purpose::OpenPurpose,
        native_session_id: Option<String>,
        preview_token: Option<String>,
        opening_token: Option<String>,
        recorded_config: Option<serde_json::Value>,
        config_store: Box<super::model_guard::ConfigStore>,
        config_options: Vec<(String, serde_json::Value)>,
        mcp: Option<super::transient_mcp::TransientMcpOpen>,
        browser_unavailable: Option<super::transient_mcp::McpUnavailable>,
        events: pump::SessionSink,
        result: oneshot::Sender<Result<super::operations::OpenDelivery, String>>,
    },
    AccountStatus {
        query: super::account_query::AccountQuery,
        result: oneshot::Sender<Result<Option<super::account_status::AccountIdentity>, String>>,
    },
    ListSessions {
        cwd: Option<PathBuf>,
        cursor: Option<String>,
        all_pages: bool,
        result: oneshot::Sender<Result<serde_json::Value, String>>,
    },
    McpRecoveryRead {
        session_id: String,
        availability: Arc<super::session_tools::Availability>,
        result: oneshot::Sender<Result<super::session_tool_changes::inventory::Inventory, String>>,
    },
    /// `session/delete` for sessions without an open pump (agent-side rows).
    DeleteSession {
        session_id: String,
        row_id: String,
        store: crate::meta_store::MetaStore,
        /// False proves the local readiness check prevented dispatch.
        result: oneshot::Sender<Result<bool, String>>,
    },
}

impl std::fmt::Debug for ManagerCommand {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Authenticate { .. } => "Authenticate",
            Self::AuthenticateVibePublic { .. } => "AuthenticateVibePublic",
            Self::Logout { .. } => "Logout",
            Self::OpenSession { .. } => "OpenSession",
            Self::ListSessions { .. } => "ListSessions",
            Self::McpRecoveryRead { .. } => "McpRecoveryRead",
            Self::AccountStatus { .. } => "AccountStatus",
            Self::DeleteSession { .. } => "DeleteSession",
        })
    }
}

#[path = "connection_identity.rs"]
mod connection_identity;
pub use connection_identity::{AgentConnectionStatus, ConnectionPurpose};
pub(crate) use connection_identity::{
    ConnectionKey, ManagedConnection, SessionIdentityCheck, next_connection_id,
};

pub(crate) const STATE_READY: u8 = 1;
const STATE_CLOSED: u8 = 2;
const STATE_FAILED: u8 = 3;

fn state_label(value: u8) -> &'static str {
    match value {
        STATE_READY => "ready",
        STATE_CLOSED => "closed",
        STATE_FAILED => "failed",
        CLOSING => "closing",
        _ => "connecting",
    }
}

/// Shared runtime for ACP transport tasks; command-side futures await replies
/// without occupying blocking threads.
pub(crate) fn runtime() -> &'static tokio::runtime::Runtime {
    static RUNTIME: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RUNTIME
        .get_or_init(|| tokio::runtime::Runtime::new().expect("failed to start ACP tokio runtime"))
}

/// Owns preparation connections and one independent process per conversation.
#[derive(Clone)]
pub struct AcpManager {
    pub(crate) shutting_down: Arc<AtomicBool>,
    pub(crate) opening_sessions: super::lifecycle::OpenReservations,
    pub(super) draft_waits: super::draft_wait::DraftWaits,
    pub(super) preparations: Arc<super::compute_dispatch::preparation::Pool>,
    pub(super) history_admission: Arc<super::history_admission::Admission>,
    pub(super) delivery_observations: Arc<super::delivery_observation::Registry>,
    pub(super) prompt_admission: Arc<super::history_admission::Admission>,
    connections: Arc<Mutex<HashMap<ConnectionKey, ManagedConnection>>>,
    account_admission: Arc<AccountAdmission>,
    log_dir: PathBuf,
    /// App data dir — home of `pids.json` for process supervision.
    data_dir: PathBuf,
    resource_dir: Option<PathBuf>,
    /// requestId → responder for pending `session/request_permission` calls
    /// across every connection. Entries are removed when answered or when
    /// their session pump exits.
    pub(crate) pending_permissions: PendingPermissions,
    /// requestId → responder for pending `elicitation/create` calls.
    pub(crate) pending_elicitations: PendingElicitations,
    pub(crate) tool_recovery: Arc<super::session_tool_recovery::Reviews>,
    status_sink: Option<Arc<dyn Fn(AgentConnectionStatus) + Send + Sync>>,
    #[cfg(test)]
    pub(super) test_tool_terminal: bool,
}

/// Dropping a connect future must not leave its transport or reservation behind.
struct StartingConnection {
    life: Arc<ConnectionLife>,
    complete: bool,
}
impl Drop for StartingConnection {
    fn drop(&mut self) {
        if self.complete {
            return;
        }
        let _ = self.life.close_for(true, None, CloseReason::StartupFailed);
    }
}

impl AcpManager {
    pub(super) fn data_directory(&self) -> &Path {
        &self.data_dir
    }

    pub fn new(log_dir: PathBuf, data_dir: PathBuf) -> Self {
        let manager = Self {
            shutting_down: Arc::new(AtomicBool::new(false)),
            opening_sessions: super::lifecycle::OpenReservations::default(),
            draft_waits: super::draft_wait::DraftWaits::default(),
            preparations: Default::default(),
            history_admission: super::history_admission::Admission::production(),
            delivery_observations: Arc::new(super::delivery_observation::Registry::default()),
            prompt_admission: super::active_prompt::production(),
            connections: Arc::new(Mutex::new(HashMap::new())),
            account_admission: Arc::new(AccountAdmission::default()),
            log_dir,
            data_dir,
            resource_dir: None,
            pending_permissions: PendingPermissions::default(),
            pending_elicitations: PendingElicitations::default(),
            tool_recovery: Arc::new(super::session_tool_recovery::Reviews::default()),
            status_sink: None,
            #[cfg(test)]
            test_tool_terminal: false,
        };
        manager.spawn_idle_reaper();
        manager
    }

    pub(crate) fn with_resource_dir(mut self, resource_dir: Option<PathBuf>) -> Self {
        self.resource_dir = resource_dir;
        self
    }

    /// The sink queues UI events synchronously; it must not call back into this
    /// manager. Publishing under the map lock orders an old close before a new
    /// connection can claim the same key, without a second identity ledger.
    pub fn with_status_sink(
        mut self,
        sink: Arc<dyn Fn(AgentConnectionStatus) + Send + Sync>,
    ) -> Self {
        self.status_sink = Some(sink);
        self
    }

    /// Every minute, disconnect connections with no activity for
    /// `IDLE_TIMEOUT`, only when no view, conversation or work retains them.
    /// `loadSession` alone is not a guarantee of lossless recovery.
    fn spawn_idle_reaper(&self) {
        let connections = Arc::downgrade(&self.connections);
        std::thread::Builder::new()
            .name("acp-idle-reaper".to_string())
            .spawn(move || {
                loop {
                    std::thread::sleep(REAPER_TICK);
                    let Some(connections) = connections.upgrade() else {
                        break;
                    };
                    if let Ok(map) = connections.lock() {
                        for connection in map.values() {
                            let _ = connection.life.close(false, Some(IDLE_TIMEOUT));
                        }
                    }
                }
            })
            .expect("failed to spawn idle reaper");
    }

    pub(crate) fn lock(
        &self,
    ) -> Result<std::sync::MutexGuard<'_, HashMap<ConnectionKey, ManagedConnection>>, String> {
        self.connections
            .lock()
            .map_err(|_| "ACP manager lock poisoned".to_string())
    }

    pub(crate) fn status_of(
        key: &ConnectionKey,
        connection: &ManagedConnection,
    ) -> AgentConnectionStatus {
        let handshake = connection.handshake.get();
        let program = handshake
            .filter(|_| !connection.single_session_worker)
            .and_then(|h| h.typed.agent_info.as_ref());
        AgentConnectionStatus {
            connection_id: connection.connection_id.clone(),
            purpose: if key.conversation_id.is_some() {
                ConnectionPurpose::Conversation
            } else {
                ConnectionPurpose::Preparation
            },
            agent_id: key.agent_id.clone(),
            service_context: key.service.clone(),
            cwd: key.cwd.to_string_lossy().into_owned(),
            state: state_label(connection.state.load(Ordering::SeqCst)).to_string(),
            agent_name: program.map(|info| info.name.clone()),
            agent_version: program.map(|info| info.version.clone()),
            auth_methods: handshake.map(|h| h.auth_ids()).unwrap_or_default(),
            account: handshake
                .filter(|h| {
                    super::account_status::accepts(&h.public_json(), "_auth/status_update")
                        || super::account_query::AccountQuery::declared(
                            &h.public_json(),
                            connection.account_query,
                        )
                        .is_some()
                })
                .and_then(|_| connection.account.lock().ok().and_then(|a| a.clone())),
            close_reason: connection.life.close_reason(),
        }
    }

    /// `status` for every live connection of `agent_id` (all cwds).
    pub fn status(&self, agent_id: &str) -> Result<Vec<AgentConnectionStatus>, String> {
        let connections = self.lock()?;
        Ok(connections
            .iter()
            .filter(|(key, _)| key.agent_id == agent_id && !key.candidate)
            .map(|(key, connection)| Self::status_of(key, connection))
            .collect())
    }

    pub(crate) fn publish_status(&self, status: AgentConnectionStatus) {
        if let Some(sink) = &self.status_sink {
            sink(status);
        }
    }

    /// Spawn `{command, args}` in `cwd` (login-shell env + row env overrides),
    /// run `initialize`, persist the handshake on the agents row, and keep the
    /// process idling on its command channel.
    pub async fn connect(
        &self,
        agent: &AgentRow,
        cwd: &Path,
        store: &MetaStore,
    ) -> Result<AgentConnectionStatus, String> {
        self.connect_selected(agent, cwd, store, None, None, false)
            .await
            .map(|(status, _)| status)
    }

    /// The caller holds configuration_guard. A candidate shares the exact
    /// transport/lifecycle but cannot replace the registered target or handshake.
    #[cfg(test)]
    pub(crate) async fn probe_launch(
        &self,
        candidate: &AgentRow,
        store: &MetaStore,
        cancel: impl std::future::Future<Output = ()> + Send,
    ) -> Result<(), String> {
        self.probe_launch_diagnosed(
            candidate,
            store,
            cancel,
            self.startup_diagnostics(&candidate.id),
        )
        .await
    }

    pub(crate) fn startup_diagnostics(&self, id: &str) -> Arc<Diagnostics> {
        Diagnostics::open(&self.log_dir, id)
    }

    pub(crate) async fn probe_launch_diagnosed(
        &self,
        candidate: &AgentRow,
        store: &MetaStore,
        cancel: impl std::future::Future<Output = ()> + Send,
        diagnostics: Arc<Diagnostics>,
    ) -> Result<(), String> {
        self.probe_launch_route(candidate, store, cancel, diagnostics, None)
            .await
    }

    pub(super) async fn probe_launch_route(
        &self,
        candidate: &AgentRow,
        store: &MetaStore,
        cancel: impl std::future::Future<Output = ()> + Send,
        diagnostics: Arc<Diagnostics>,
        sdk: Option<super::pi_sdk::Launch>,
    ) -> Result<(), String> {
        let cwd = &self.data_dir;
        let key = ConnectionKey {
            agent_id: candidate.id.clone(),
            cwd: cwd.clone(),
            candidate: true,
            conversation_id: None,
            service: None,
        };
        let previous = self.lock()?.get(&key).cloned();
        if let Some(previous) = previous {
            previous.life.closed().await?;
        }
        let result = tokio::select! {
            biased;
            _ = cancel => { diagnostics.outcome(Outcome::Cancelled); Err("检查已取消，原设置保持不变".into()) },
            result = self.connect_launch_owned(candidate, cwd, store, true, None, None, Some(diagnostics.clone()), None, None, sdk, None, None) => result.map(|_| ()),
        };
        let connection = self.lock()?.get(&key).cloned();
        if let Some(connection) = connection {
            connection
                .life
                .close_for(true, None, CloseReason::Configuration)?;
            if let Err(error) = connection.life.closed().await {
                // A confirmed unexpected exit must not overwrite the startup
                // result (or cancellation). Unknown termination and incomplete
                // cleanup still keep their existing safety error and owner.
                let finished = matches!(
                    connection.state.load(Ordering::SeqCst),
                    STATE_CLOSED | STATE_FAILED
                ) && !self.lock()?.contains_key(&key);
                if result.is_ok() || !finished {
                    return Err(error);
                }
            }
        } else if result.is_ok() {
            return Err("检查连接已意外结束，原设置保持不变".into());
        }
        if !diagnostics.candidate_files_releasable() {
            return Err("无法确认连接进程已结束".into());
        }
        if result.is_ok() {
            diagnostics.outcome(Outcome::Success);
        }
        result
    }

    pub(crate) fn candidate_pending(&self, agent_id: &str) -> Result<bool, String> {
        Ok(self.lock()?.iter().any(|(key, connection)| {
            key.agent_id == agent_id
                && key.candidate
                && !matches!(
                    connection.state.load(Ordering::SeqCst),
                    STATE_CLOSED | STATE_FAILED
                )
        }))
    }

    pub(crate) async fn connect_launch(
        &self,
        agent: &AgentRow,
        cwd: &Path,
        store: &MetaStore,
        candidate: bool,
        prepared: Option<super::service_connection::PreparedService>,
    ) -> Result<AgentConnectionStatus, String> {
        self.connect_launch_diagnosed(agent, cwd, store, candidate, prepared, None, None)
            .await
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn connect_launch_diagnosed(
        &self,
        agent: &AgentRow,
        cwd: &Path,
        store: &MetaStore,
        candidate: bool,
        prepared: Option<super::service_connection::PreparedService>,
        conversation_id: Option<String>,
        diagnostics: Option<Arc<Diagnostics>>,
    ) -> Result<AgentConnectionStatus, String> {
        self.connect_launch_owned(
            agent,
            cwd,
            store,
            candidate,
            prepared,
            conversation_id,
            diagnostics,
            None,
            None,
            None,
            None,
            None,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) async fn connect_launch_owned(
        &self,
        agent: &AgentRow,
        cwd: &Path,
        store: &MetaStore,
        candidate: bool,
        prepared: Option<super::service_connection::PreparedService>,
        conversation_id: Option<String>,
        diagnostics: Option<Arc<Diagnostics>>,
        history: Option<super::history_admission::Permit>,
        preparation_view: Option<PreparationView>,
        sdk: Option<super::pi_sdk::Launch>,
        copilot: Option<(
            super::service_connection::ServiceContext,
            super::copilot_sdk::launch::Launch,
        )>,
        selected: Option<(&AgentRow, Option<&super::compute_dispatch::Launch>)>,
    ) -> Result<AgentConnectionStatus, String> {
        // Environment, identity and spawn must use the same executable.
        // Keep the exact registration separately for the handshake transaction.
        let pinned = selected
            .and_then(|(row, _)| super::service_connection::selected_alias_target(row, agent))
            .map(|target| {
                let mut launch = agent.clone();
                launch.command = target.to_owned();
                launch
            });
        self.connect_process(
            pinned.as_ref().unwrap_or(agent),
            agent,
            cwd,
            store,
            candidate,
            prepared,
            conversation_id,
            diagnostics,
            history,
            preparation_view,
            sdk,
            copilot,
            None,
            selected.and_then(|(_, launch)| launch),
        )
        .await
    }

    pub(super) async fn connect_codex_work(
        &self,
        agent: &AgentRow,
        cwd: &Path,
        store: &MetaStore,
        conversation_id: String,
        history: Option<super::history_admission::Permit>,
        launch: super::codex_work::Launch,
    ) -> Result<AgentConnectionStatus, String> {
        self.connect_process(
            agent,
            agent,
            cwd,
            store,
            false,
            None,
            Some(conversation_id),
            None,
            history,
            None,
            None,
            None,
            Some(launch),
            None,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn connect_process(
        &self,
        agent: &AgentRow,
        registered: &AgentRow,
        cwd: &Path,
        store: &MetaStore,
        candidate: bool,
        prepared: Option<super::service_connection::PreparedService>,
        conversation_id: Option<String>,
        diagnostics: Option<Arc<Diagnostics>>,
        history: Option<super::history_admission::Permit>,
        preparation_view: Option<PreparationView>,
        sdk: Option<super::pi_sdk::Launch>,
        mut copilot: Option<(
            super::service_connection::ServiceContext,
            super::copilot_sdk::launch::Launch,
        )>,
        mut work: Option<super::codex_work::Launch>,
        resource: Option<&super::compute_dispatch::Launch>,
    ) -> Result<AgentConnectionStatus, String> {
        let admission = crate::managed_update::activity()?;
        let launch_identity = LaunchIdentity::from_launch(&agent.command, &agent.args);
        let managed_copilot = copilot.is_some();
        let service = copilot
            .as_ref()
            .map(|(context, _)| context.clone())
            .or_else(|| prepared.as_ref().map(|p| p.context.clone()));
        let key = ConnectionKey {
            agent_id: agent.id.clone(),
            cwd: cwd.to_path_buf(),
            candidate,
            conversation_id,
            service: service.as_ref().map(|s| s.revision.clone()),
        };
        if let Some(connection) = self.lock()?.get(&key).cloned()
            && connection.state.load(Ordering::SeqCst) == STATE_READY
        {
            connection
                .life
                .share_preparation(preparation_view.as_ref())?;
            return Ok(Self::status_of(&key, &connection));
        }
        let previous = self.lock()?.get(&key).cloned();
        if let Some(previous) = previous {
            previous.life.closed().await?;
        }
        let single_session_worker = work.is_some();
        // Only the registered launch may receive a legacy grant. An
        // installation probe has no authority for an existing conversation.
        let pooled = sdk.is_none() && !single_session_worker;
        let existing = (service.is_none() && !candidate)
            .then(|| crate::compute::resources::existing(store, registered, cwd, pooled))
            .transpose()?;
        let (environment, service_delivery, service_relay) = if let Some(launch) = work.as_mut() {
            (std::mem::take(&mut launch.environment), None, None)
        } else if let Some((_, launch)) = copilot.as_mut() {
            (std::mem::take(&mut launch.environment), None, None)
        } else {
            launch_environment::resolve(
                agent,
                cwd,
                store,
                prepared,
                sdk.is_some(),
                existing.clone(),
            )
            .await?
        };
        use super::service_config::{copilot, goose, goose_relay::Relay};
        let goose_version = (service.is_some() && goose::registered(agent))
            .then(|| agent.version.clone().unwrap_or_default());
        let copilot_api_type = copilot::launched_api_type(&environment);
        // Reusing a READY entry above is not a new startup. Candidate callers
        // keep their observer through directory cleanup; ordinary connections
        // open one only after a new launch has actually been admitted.
        let diagnostics = diagnostics.unwrap_or_else(|| self.startup_diagnostics(&agent.id));
        let (command_tx, mut command_rx) =
            mpsc::unbounded_channel::<super::operations::QueuedCommand>();
        let (init_tx, init_rx) = oneshot::channel::<Result<Handshake, InitializeFailure>>();
        let life = match preparation_view {
            Some(view) => ConnectionLife::for_preparation(Some(view)),
            None => ConnectionLife::new(),
        };
        let selected_fast_agent = agent.source == "registry"
            && agent.id == "registry:fast-agent"
            && Path::new(&agent.command)
                .file_name()
                .is_some_and(|name| name == "fast-agent-acp")
            && agent.args.iter().any(|argument| argument == "-x")
            && key.conversation_id.is_some();
        #[cfg(test)]
        let selected_fast_agent = selected_fast_agent || self.test_tool_terminal;
        if cfg!(target_os = "macos") && !candidate && selected_fast_agent {
            life.tool_terminals.enable(self.data_dir.clone());
        }
        let tool_terminal = life.tool_terminals.enabled.load(Ordering::SeqCst);
        life.retain_startup(admission)?;
        life.retain_history_startup(history)?;
        let state = life.state.clone();
        let browser_launch = match sdk.as_ref() {
            Some(launch) if launch.browser_mcp => {
                Some(super::browser_capability::LaunchKind::MachPiSdk)
            }
            Some(_) => None,
            None if managed_copilot || single_session_worker => None,
            None => super::browser_capability::reviewed_launch(agent),
        };
        let process = ProcessControl::new(diagnostics.clone())
            .with_prompt_admission(self.prompt_admission.clone())
            .review_mcp_launch(browser_launch);
        let direct = sdk.is_none()
            && !managed_copilot
            && !single_session_worker
            && crate::agent_discovery::is_direct_program(agent);
        let process = if direct {
            process.require_discovered_program(&registered.command)
        } else {
            process
        };
        let process = process.restrict_inherited_connections(single_session_worker);
        let sessions: SessionMap = SessionMap::default();
        let sessions_for_task = sessions.clone();
        let sessions_for_cleanup = sessions.clone();
        let pending_permissions = self.pending_permissions.clone();
        let child_pid = process.pid.clone();
        let connection_id = next_connection_id();
        let inquiries = super::elicitation::ConnectionElicitations::new(
            self.pending_elicitations.clone(),
            life.clone(),
            connection_id.clone(),
        );
        let account_query = if managed_copilot || single_session_worker {
            None
        } else {
            super::account_launch::reviewed(agent)
        };
        #[cfg(windows)]
        let pi_component = if sdk.is_none() {
            super::session_config::pi::selected_component(agent)
        } else {
            None
        };
        let selected_opencode = agent.id == "opencode" && service.is_some();
        let opencode_owner = selected_opencode
            .then(|| Relay::require_opencode(service_relay.as_ref()))
            .transpose()?;
        let cline = super::session_config::registered_cline(agent);
        let cline_image_package = if sdk.is_none() && !managed_copilot {
            super::handshake::cline_text_only_image_package(agent)
        } else {
            None
        };
        let minimax = super::session_config::Dialect::minimax_launch(agent)?;
        let process = process.with_minimax_protection(minimax);
        let codebuddy_conversation = !candidate
            && key.conversation_id.is_some()
            && account_query == Some(super::account_query::AccountQuery::CodeBuddy)
            && super::session_config::ordinary_codebuddy_launch(&environment);
        let managed_vibe = if agent.id == "registry:mistral-vibe" {
            let verified = if account_query == Some(super::account_query::AccountQuery::Vibe) {
                let row = agent.clone();
                let data = self.data_dir.clone();
                store
                    .run(move |store| {
                        super::preparation_actions::has_registry_installation(store, &row, &data)
                    })
                    .await
                    .unwrap_or(false)
            } else {
                false
            };
            Some(verified)
        } else {
            None
        };
        let vibe_public_auth = managed_vibe == Some(true)
            && !candidate
            && key.conversation_id.is_none()
            && key.service.is_none();
        let workspace_access = super::workspace_access::Availability::new(account_query);
        let identity_read = super::identity_read::Availability::new(account_query);
        let session_tools = super::session_tools::Availability::new(agent);
        let live_status_enabled = super::recipes::goose_acp(agent);
        let tool_launch =
            super::live_status::ToolLaunch::review(agent, store, &self.data_dir).await;
        let receive_session_tools = session_tools.clone();
        let receive_workspace_access = workspace_access.clone();
        let receive_identity_read = identity_read.clone();
        let ops = SessionOps {
            session_tools: session_tools.clone(),
            configuration_dialect: Default::default(),
            session_title_supported: false,
            live_status_enabled,
            official_work: single_session_worker,
            tool_outcome_source: Default::default(),
            tool_media_enabled: super::tool_media::enabled(agent),
            history_supplement_source: super::history_supplement::OpeningSource::capture(
                agent,
                &self.data_dir,
                self.resource_dir.as_deref(),
            ),
            workspace_access: workspace_access.clone(),
            async_task_protocol: Default::default(),
            opening: None,
            connection_id: connection_id.clone(),
            verify_identity: self.session_identity_check(&key, &life),
            elicitations: self.pending_elicitations.clone(),
            inquiries: inquiries.clone(),
            life: life.clone(),
            prompt_escrow: process.prompt_escrow(),
        };
        let cwd_for_task = cwd.to_path_buf();
        let agent_label = format!("{} on {}", agent.id, cwd.display());
        let agent_label_for_task = agent_label.clone();
        let handshake = Arc::new(std::sync::OnceLock::<Handshake>::new());
        let account = Arc::new(Mutex::new(None));

        // The store, runtime and previous owner may all have awaited work
        // since the credential was read. Drop the private launch on change.
        if let Some(launch) = work.take() {
            work = Some(launch.before_start().await?);
        }
        if let Some(resource) = resource {
            resource.before_start(store, registered, cwd, service.as_ref())?;
        }
        if let Some(relay) = service_relay
            .as_ref()
            .or_else(|| copilot.as_ref().map(|(_, launch)| &launch.relay))
        {
            let authority = resource.ok_or("无法核对模型服务的连接授权")?;
            authority.watch_relay(relay.observe_denial(
                store,
                &authority.service_id,
                &authority.binding.revision,
            )?)?;
        }
        if let Some(existing) = existing {
            let checked = crate::compute::resources::existing(store, registered, cwd, pooled)?;
            if existing.revision() != checked.revision() {
                return Err("连接权限已改变，请重新核实".into());
            }
            life.existing
                .set(existing)
                .map_err(|_| "无法核实原连接权限")?;
        }

        // Reserve the key before spawning: a concurrent connect() waits on
        // this CONNECTING entry instead of starting a duplicate process.
        // The process owner releases this key only after confirmed termination.
        {
            let mut connections = self.lock()?;
            if self.shutting_down.load(Ordering::SeqCst) {
                return Err("应用正在退出，请稍后重试".into());
            }
            self.account_admission
                .check(&agent.id, launch_identity.as_ref())?;
            connections.insert(
                key.clone(),
                ManagedConnection {
                    sdk_installation_id: sdk.as_ref().map(|launch| launch.installation_id.clone()),
                    copilot_sdk_origin: copilot.as_ref().map(|(_, launch)| launch.origin.clone()),
                    single_session_worker,
                    launch_identity,
                    connection_id,
                    account: account.clone(),
                    account_query,
                    workspace_access,
                    identity_read,
                    session_tools,
                    command_tx: command_tx.clone(),
                    state: state.clone(),
                    handshake: handshake.clone(),
                    sessions: sessions.clone(),
                    child_pid: child_pid.clone(),
                    process_identity: process.identity.clone(),
                    browser_launch,
                    mcp_spawn_facts: process.mcp_spawn_facts.clone(),
                    life: life.clone(),
                    service: service.clone(),
                },
            );
        }

        let (command, args) = if let Some(launch) = &work {
            (launch.command.as_str(), &launch.args)
        } else if let Some((_, launch)) = &copilot {
            (
                launch.node.to_str().ok_or("无法确认所选程序的位置")?,
                &launch.args,
            )
        } else if let Some(launch) = &sdk {
            (
                launch.node.to_str().ok_or("无法确认所选程序的位置")?,
                &launch.args,
            )
        } else {
            (agent.command.as_str(), &agent.args)
        };
        let config = AcpAgentConfig::new(command)
            .args(args.iter().cloned())
            .envs(environment);
        let (private_startup, service_relay, copilot_scratch) = match copilot {
            Some((_, launch)) => (
                Some(launch.private_startup),
                Some(launch.relay),
                Some(launch.scratch),
            ),
            None => (None, service_relay, None),
        };
        let transport = ProcessTransport {
            agent: AcpAgent::new(config),
            private_startup,
            control: process.clone(),
            life: life.clone(),
            data_dir: self.data_dir.clone(),
            agent_id: agent.id.clone(),
            cwd: cwd.to_string_lossy().into_owned(),
            diagnostics: diagnostics.clone(),
        };
        let life_for_task = life.clone();
        let startup_process = process.clone();
        let connections_for_cleanup = self.connections.clone();
        let key_for_cleanup = key.clone();
        let state_for_cleanup = state.clone();
        let pending_for_cleanup = self.pending_permissions.clone();
        let forms_for_cleanup = self.pending_elicitations.clone();
        let task_diagnostics = diagnostics.clone();
        let decode_diagnostics = diagnostics.clone();
        let status_sink = self.status_sink.clone();
        let observer = super::account_observer::AccountObserver::new(
            account,
            handshake.clone(),
            self.connections.clone(),
            key.clone(),
            self.status_sink.clone(),
        );
        let receive_observer = observer.clone();
        let published_observer = observer.clone();
        let receive_life = life.clone();
        let ingress_probe = life.ingress.clone();
        let task_agent_id = agent.id.clone();
        let closing_sessions = sessions.clone();
        let closing_process = process.clone();
        runtime().spawn(async move {
            let result = ingress_probe.observe(Client
                .builder()
                .name("farfold")
                .on_close(async move |_| {
                    if !pump::flush_received_output(&closing_sessions).await {
                        closing_process.mark_stdout_incomplete();
                    }
                    Ok(())
                })
                .on_receive_dispatch(
                    async move |dispatch: Dispatch<UntypedMessage, UntypedMessage>, _cx| {
                        receive_workspace_access.observe_decision(&dispatch);
                        receive_identity_read.observe(&dispatch);
                        receive_session_tools.observe(&dispatch);
                        if receive_observer.observe(&dispatch) {
                            return Ok(Handled::Yes);
                        }
                        let dispatch = match inquiries.dispatch(dispatch)? {
                            Handled::Yes => return Ok(Handled::Yes),
                            Handled::No { message, .. } => message,
                        };
                        receive_life.routes.dispatch_with_resource(dispatch, receive_life.resource.get().map(Arc::as_ref))
                    },
                    agent_client_protocol::on_receive_dispatch!(),
                )
                .connect_with(transport, move |cx: ConnectionTo<Agent>| async move {
                    let init = InitializeRequest::new(ProtocolVersion::V1)
                        .client_info(Implementation::new("farfold", env!("CARGO_PKG_VERSION")))
                        .client_capabilities(
                            ClientCapabilities::new()
                                .terminal(tool_terminal)
                                .session(
                                    ClientSessionCapabilities::new().compaction(CompactionCapabilities::new()).config_options(
                                        SessionConfigOptionsCapabilities::new()
                                            .boolean(BooleanConfigOptionCapabilities::new()),
                                    ),
                                )
                                .elicitation(
                                    ElicitationCapabilities::new()
                                        .form(ElicitationFormCapabilities::new()).url(ElicitationUrlCapabilities::new()),
                                )
                                .auth(AuthCapabilities::new().terminal(true))
                                // Pre-standard signal some agents still gate
                                // on: `_meta["terminal-auth"]: true` means
                                // auth methods may carry
                                // `_meta["terminal-auth"]` invocations.
                                .meta({
                                    let mut meta = Meta::new();
                                    meta.insert("terminal-auth".to_string(), true.into());
                                    if vibe_public_auth {
                                        meta.insert(vibe_auth::METHOD.to_string(), true.into());
                                    }
                                    meta.insert(
                                        "jetbrains".to_string(),
                                        serde_json::json!({
                                            "air": super::failures::capability()
                                        }),
                                    );
                                    super::live_status::initialize_meta(&mut meta, live_status_enabled);
                                    if codebuddy_conversation {
                                        meta.insert("codebuddy.ai".into(), serde_json::json!({"terminalOutput": true}));
                                    }
                                    meta
                                }),
                        );
                    let init = UntypedMessage::new("initialize", &init)?;
                    let init_response = match cx.send_request(init)
                        .map(move |value| {
                            let decoded = Handshake::decode(value)
                                .map(|handshake| handshake.with_vibe_public_auth(vibe_public_auth)
                                    .with_reviewed_image_transport(cline_image_package, minimax.is_some()));
                            if decoded.is_ok() { decode_diagnostics.accepted(); }
                            decoded
                        }).block_task().await {
                        Ok(response) => response,
                        Err(error) => {
                            let _ = init_tx.send(Err(InitializeFailure::from_request(&error)));
                            return Err(error);
                        }
                    };
                    let mut ops = ops;
                    ops.session_title_supported = init_response.session_title_supported;
                    ops.tool_outcome_source = super::live_status::ToolOutcomeSource::from_initialize(
                        tool_launch, &init_response,
                    );
                    ops.configuration_dialect = if codebuddy_conversation {
                        super::session_config::Dialect::CodeBuddy
                    } else if selected_opencode {
                        super::session_config::Dialect::OpenCodeService
                    } else if cline {
                        super::session_config::Dialect::Cline
                    } else if let Some(version) = minimax {
                        if !super::session_config::Dialect::is_minimax_handshake(&init_response, version) {
                            let _ = init_tx.send(Err(InitializeFailure::ServiceRuntimeUnverified));
                            return Err(agent_client_protocol::Error::internal_error());
                        }
                        super::session_config::Dialect::MiniMax
                    } else {
                        super::session_config::Dialect::for_connection(managed_vibe, &init_response)
                    };
                    #[cfg(windows)]
                    if super::session_config::pi::matches_component(pi_component.as_deref(), &init_response) {
                        ops.configuration_dialect = super::session_config::Dialect::PiAcp;
                    }
                    ops.async_task_protocol = super::async_tasks::Protocol::from_initialize(
                        &task_agent_id, &init_response.public_json(), codebuddy_conversation,
                    );
                    // Never fall back to the saved account when a selected service fails.
                    if let Some(version) = goose_version
                        && !goose::verify_runtime(&cx, &ops.session_tools, &version, &init_response).await {
                        let _ = init_tx.send(Err(InitializeFailure::ServiceRuntimeUnverified));
                        return Err(agent_client_protocol::Error::internal_error());
                    }
                    if let Some(delivery) = service_delivery
                        && delivery.apply(&cx, &init_response).await.is_err()
                    {
                        let _ = init_tx.send(Err(InitializeFailure::Failed));
                        return Err(agent_client_protocol::Error::internal_error());
                    }
                    let query = (!candidate).then(|| super::account_query::AccountQuery::declared(&init_response.public_json(), account_query)).flatten();
                    let _ = init_tx.send(Ok(init_response));
                    // Compatibility completes before this bounded read. Run it
                    // before queued commands so an old startup result cannot
                    // overwrite a later authenticate/refresh on this process.
                    if let Some(query) = query { observer.query(&cx, query).await; }
                    let cwd = cwd_for_task;

                    let mut stop = ops.life.stop_receiver();
                    loop {
                        let command = tokio::select! {
                            biased;
                            _ = stop.changed() => break,
                            _ = cx.incoming_closed() => break,
                            command = command_rx.recv() => match command { Some(command) => command, None => break },
                        };
                        let (cx, cwd, sessions, pending, ops) = (cx.clone(), cwd.clone(),
                            sessions_for_task.clone(), pending_permissions.clone(), ops.clone());
                        cx.clone().spawn(async move {
                            super::operations::run(command, cx, cwd, sessions, pending, ops).await;
                            Ok(())
                        })?;
                    }

                    Ok(())
                }))
                .await;
            // No model request from a closed ACP transport can keep its own
            // upstream connection open while process/terminal cleanup waits.
            drop(service_relay);
            if let Some(launch) = &work {
                launch.close_network();
            }
            let previous_state = life_for_task.state.load(Ordering::SeqCst);
            let requested = previous_state == CLOSING;
            let fallback_reason = if previous_state == super::lifecycle::CONNECTING {
                CloseReason::StartupFailed
            } else {
                CloseReason::Unexpected
            };
            let _ = life_for_task.close_for(true, None, fallback_reason);
            let reason = life_for_task.close_reason().unwrap_or(CloseReason::Unexpected);
            process.stop();
            let (process_result, terminal_result, transport_reported) = if life_for_task.tool_terminals.enabled.load(Ordering::SeqCst) {
                pump::clear_connection_interactions(&pending_for_cleanup, &forms_for_cleanup, &life_for_task);
                let ((agent, terminal), transport_reported) = pump::wait_for_connection_end(&sessions_for_cleanup, reason, process.stdout_incomplete(), async {
                    tokio::join!(process.closed(), life_for_task.tool_terminals.close())
                }).await;
                (agent, terminal, transport_reported)
            } else {
                let process_result = process.closed().await;
                pump::clear_connection_interactions(&pending_for_cleanup, &forms_for_cleanup, &life_for_task);
                (process_result, Ok(()), false)
            };
            if process_result.is_err() && let Some(scratch) = copilot_scratch {
                // Keep the exact process resources when termination could not be verified.
                let _ = scratch.keep();
            }
            if process_result.is_err() && let Some(launch) = &mut work {
                launch.keep_scratch();
            }
            pump::notify_connection_end(&sessions_for_cleanup, reason, terminal_result.is_ok(), transport_reported, process.stdout_incomplete());
            if terminal_result.is_err() {
                // The original owner can no longer observe terminal exit. Keep
                // the closing entry so replacement and account cleanup cannot
                // treat lost OS evidence as successful reap.
                logging::warn("acp_client", "delegated terminal termination not confirmed; closing owner retained");
                return result;
            }
            let outcome = process_result.and_then(|_| if requested { Ok(()) } else {
                result.as_ref().map(|_| ()).map_err(|_| "Agent 连接已结束".to_string())
            });
            // Completion includes removing this exact instance. A waiter must
            // not return from disconnect while status still exposes the owner.
            let outcome = match connections_for_cleanup.lock() {
                Ok(mut map) => {
                    if map.get(&key_for_cleanup).is_some_and(|entry| Arc::ptr_eq(&entry.state, &state_for_cleanup)) {
                        if !key_for_cleanup.candidate && let Some(sink) = &status_sink {
                            let mut status = Self::status_of(&key_for_cleanup, map.get(&key_for_cleanup).unwrap());
                            status.state = if outcome.is_ok() { "closed" } else { "failed" }.into();
                            sink(status);
                        }
                        map.remove(&key_for_cleanup);
                        task_diagnostics.removed();
                    }
                    outcome
                }
                Err(_) => Err("进程已结束，但无法完成连接清理，请重新打开应用".into()),
            };
            life_for_task.finish(outcome);
            logging::info(
                "acp_client",
                format_args!("connection closed: {agent_label_for_task} ({reason:?})"),
            );
            result
        });

        let mut starting = StartingConnection {
            life: life.clone(),
            complete: false,
        };

        let init_response = match initialization::receive(init_rx, INITIALIZE_TIMEOUT).await {
            Ok(response) => response,
            Err(mut failure) => {
                if failure == InitializeFailure::Ended && startup_process.start_failed() {
                    failure = InitializeFailure::StartFailed;
                }
                let code = if failure == InitializeFailure::StartFailed
                    && startup_process.local_program_changed()
                {
                    crate::agent_discovery::LOCAL_PROGRAM_CHANGED
                } else {
                    failure.code()
                };
                diagnostics.outcome(match failure {
                    InitializeFailure::Failed => Outcome::Failed,
                    InitializeFailure::ServiceRuntimeUnverified => {
                        Outcome::ServiceRuntimeUnverified
                    }
                    InitializeFailure::Timeout => Outcome::Timeout,
                    InitializeFailure::Ended => Outcome::Ended,
                    InitializeFailure::StartFailed => Outcome::StartFailed,
                });
                let _ = life.close_for(true, None, CloseReason::StartupFailed);
                logging::error(
                    "acp_client",
                    format_args!("connect failed: {agent_label}: {code}"),
                );
                return Err(code.into());
            }
        };

        if let Some(launch) = &sdk {
            let actual = super::pi_sdk::history_root(&init_response);
            if actual.is_none()
                || launch
                    .expected_root
                    .as_ref()
                    .is_some_and(|root| actual.as_ref() != Some(root))
            {
                return Err("无法核对原对话的位置，请检查所选程序".into());
            }
        }
        let verified_text_worker = init_response
            .typed
            .agent_info
            .as_ref()
            .is_some_and(|worker| worker.name == "farfold-copilot-sdk-text")
            && init_response.typed.agent_capabilities.load_session
            && init_response.auth_ids().is_empty();
        let verified_caller = match opencode_owner {
            Some(owner) => {
                owner
                    .bind(&startup_process, &agent.command, &init_response)
                    .await
            }
            None => true,
        };
        if !verified_caller
            || (managed_copilot && !verified_text_worker)
            || (!managed_copilot
                && service.is_some()
                && copilot::registered(agent)
                && copilot::verify_runtime(&init_response, copilot_api_type).is_err())
        {
            diagnostics.outcome(Outcome::ServiceRuntimeUnverified);
            return Err("AGENT_OPEN_SERVICE_RUNTIME_UNVERIFIED".into());
        }
        if !managed_copilot
            && service.is_some()
            && copilot::registered(agent)
            && let Some(check) = copilot::byok_outcome_check(&init_response, copilot_api_type)
        {
            startup_process
                .prompt_escrow()
                .check_copilot_byok_outcome(check);
        }
        let handshake_json = init_response.public_json();
        if !candidate && service.is_none() && sdk.is_none() && !single_session_worker {
            let expected = registered.clone();
            let target = direct.then(|| agent.command.clone());
            store
                .run(move |s| {
                    s.set_agent_handshake_checked(&expected, &handshake_json, || {
                        if let Some(command) = target {
                            crate::agent_discovery::check_program(
                                Path::new(&command),
                                &expected.command,
                            )?;
                        }
                        Ok(())
                    })
                })
                .await?;
        } else if direct {
            crate::agent_discovery::check_program(Path::new(&agent.command), &registered.command)?;
        }

        // The entry was reserved before spawn — fill the handshake cell and
        // report status from the live map entry.
        if handshake.set(init_response).is_err() {
            return Err("handshake cell already filled (duplicate connect)".to_string());
        }
        published_observer.handshake_published();
        let connections = self.lock()?;
        let connection = connections
            .get(&key)
            .ok_or_else(|| "connection entry missing after initialize".to_string())?;
        connection.life.ready()?;
        let status = Self::status_of(&key, connection);
        if !candidate && let Some(sink) = &self.status_sink {
            sink(status.clone());
        }
        let pid = connection.child_pid.load(Ordering::SeqCst);
        logging::info(
            "acp_client",
            format_args!("connected: {agent_label} (pid {pid})"),
        );
        starting.complete = true;
        // A history slot's final drop can synchronously wake the next opener.
        // Release outside BOTH the activity lock and this connection-map lock.
        drop(connections);
        life.release_history_startup();
        if !candidate {
            diagnostics.outcome(Outcome::Success);
        }
        Ok(status)
    }

    /// Route the user action to its original directory. The caller owns the
    /// account scope until this final response, including after a wait timeout.
    pub(crate) async fn authenticate(
        &self,
        agent_id: &str,
        cwd: &Path,
        method_id: &str,
        operation: AuthenticationOperation,
        on_unknown: std::sync::Arc<dyn Fn() + Send + Sync>,
    ) -> Result<(), String> {
        self.authenticate_with_key(agent_id, cwd, method_id, None, operation, on_unknown)
            .await
    }

    pub(crate) async fn logout(
        &self,
        agent_id: &str,
        cwd: &Path,
        expected_connection_id: Option<&str>,
        scope: &AccountScope,
        operation: AuthenticationOperation,
        on_unknown: std::sync::Arc<dyn Fn() + Send + Sync>,
    ) -> Result<(), String> {
        let selected = self.live_connection(agent_id, cwd)?;
        if expected_connection_id.is_some_and(|id| id != selected.connection_id) {
            return Err("原登录连接已变化，请重新核对账号".into());
        }
        if !scope.protects(&selected) {
            return Err("账号操作保护已变化，请重新操作".into());
        }
        let route = super::account_logout::LogoutRoute::for_connection(&selected)
            .ok_or("此目录的 Agent 未提供退出登录，请使用账号设置")?;
        let (result, reply) = oneshot::channel();
        let effect_sent = Arc::new(AtomicBool::new(false));
        selected.send(ManagerCommand::Logout {
            route,
            account: selected.account.clone(),
            effect_sent: effect_sent.clone(),
            operation,
            on_unknown,
            result,
        })?;
        let outcome = match reply.await {
            Ok(Err(error)) if error == "AUTH_CONNECTION_CLOSED" => {
                selected.life.terminated().await;
                Err("账号连接已结束，请重新检查账号状态".into())
            }
            Ok(outcome) => outcome,
            Err(_) => {
                selected.life.terminated().await;
                Err("账号连接已结束，请重新检查账号状态".into())
            }
        };
        if effect_sent.load(Ordering::SeqCst) {
            // An error after dispatch may follow a partial credential change,
            // including an acknowledged sign-out with an unconfirmed status
            // query. Never release old process-local copies on such an outcome.
            scope
                .retire_account_copies(outcome.as_ref().ok().map(|_| &selected))
                .await?;
        }
        if let Ok(connections) = self.lock()
            && let Some((key, connection)) = connections
                .iter()
                .find(|(_, c)| c.connection_id == selected.connection_id)
        {
            self.publish_status(Self::status_of(key, connection));
        }
        outcome
    }

    /// App exit uses the same exact owners as disconnect, with one total budget.
    /// Never release keys or trust a persisted PID list as proof of Child reap.
    pub fn stop_for_shutdown(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
        let _ = self.history_admission.shutdown();
        let _ = self.prompt_admission.shutdown();
        let lives: Vec<_> = match self.connections.lock() {
            Ok(connections) => connections
                .values()
                .map(|entry| entry.life.clone())
                .collect(),
            Err(_) => {
                logging::warn("acp_client", "shutdown: connection state unavailable");
                return;
            }
        };
        for life in &lives {
            let _ = life.close_for(true, None, CloseReason::Shutdown);
        }
        let (completed, receive) = std::sync::mpsc::channel();
        runtime().spawn(async move {
            let result = tokio::time::timeout(Duration::from_secs(5), async {
                let mut failure = None;
                for life in lives {
                    if let Err(error) = life.closed().await {
                        failure = Some(error);
                    }
                }
                failure.map_or(Ok::<(), String>(()), Err)
            })
            .await;
            let _ = completed.send(result);
        });
        match receive.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(Ok(()))) => {
                logging::info("acp_client", "shutdown: owned processes confirmed stopped")
            }
            _ => logging::warn(
                "acp_client",
                "shutdown: process termination not confirmed; ownership records retained",
            ),
        }
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

pub(crate) async fn require_agent_row(app: &AppHandle, agent_id: &str) -> Result<AgentRow, String> {
    let agent_id = agent_id.to_string();
    app.state::<MetaStore>()
        .run(move |store| {
            store
                .get_agent(&agent_id)?
                .ok_or_else(|| "找不到此 Agent".to_string())
        })
        .await
}

pub(crate) async fn validate_cwd_async(cwd: &str) -> Result<PathBuf, String> {
    let cwd = cwd.to_string();
    tauri::async_runtime::spawn_blocking(move || validate_cwd(&cwd))
        .await
        .map_err(|_| "无法读取项目目录".to_string())?
}

pub(crate) fn validate_cwd(cwd: &str) -> Result<PathBuf, String> {
    const UNAVAILABLE: &str = "AGENT_WORK_DIRECTORY_UNAVAILABLE";
    if cwd.trim().is_empty() {
        return Err(UNAVAILABLE.into());
    }
    let path = PathBuf::from(cwd);
    if !path.is_dir() {
        return Err(UNAVAILABLE.into());
    }
    path.canonicalize().map_err(|_| UNAVAILABLE.into())
}

/// Spawn the agent in `cwd`, run `initialize`, persist the handshake, and
/// leave the process connected for session work.
#[tauri::command]
pub async fn agent_connect(
    app: AppHandle,
    window: Window,
    agent_id: String,
    cwd: String,
    preparation_owner: Option<String>,
) -> Result<AgentConnectionStatus, String> {
    let row = require_agent_row(&app, &agent_id).await?;
    let cwd = validate_cwd_async(&cwd).await?;
    let manager = app.state::<AcpManager>();
    let store = app.state::<MetaStore>();
    if let Some(owner) = preparation_owner {
        let view = connection_retention::preparation_view(window.label(), owner)?;
        return manager
            .connect_selected_owned(
                &row,
                &cwd,
                &store,
                None,
                None,
                false,
                None,
                None,
                Some(view),
            )
            .await
            .map(|(status, _)| status);
    }
    manager.connect(&row, &cwd, &store).await
}

/// With an ID, disconnect only that exact process. Without one, retain the
/// user-facing whole-Agent action across all directories and service sources.
#[tauri::command]
pub async fn agent_disconnect(
    app: AppHandle,
    agent_id: String,
    connection_id: Option<String>,
) -> Result<bool, String> {
    app.state::<AcpManager>()
        .disconnect_selected(&agent_id, None, connection_id.as_deref())
        .await
}

/// Live preparation and conversation connections for one Agent.
#[tauri::command]
pub fn agent_status(
    app: AppHandle,
    agent_id: String,
) -> Result<Vec<AgentConnectionStatus>, String> {
    app.state::<AcpManager>().status(&agent_id)
}

#[cfg(test)]
mod authentication_tests;

// ---------------------------------------------------------------------------
// Real-agent end-to-end checks — `#[ignore]`d; run manually on a machine
// with the agent installed: `cargo test e2e_ -- --ignored`.
// ---------------------------------------------------------------------------

#[cfg(test)]
mod e2e_tests;
