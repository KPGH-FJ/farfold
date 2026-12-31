//! Service selection is launch metadata on the existing connection owner.
//! Secrets live in launch delivery, never in keys, status or history.
use std::{
    collections::HashMap,
    path::Path,
    sync::{Arc, atomic::Ordering},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::Manager as _;

use super::lifecycle::PreparationView;
use super::manager::{
    AcpManager, AgentConnectionStatus, ConnectionKey, ManagedConnection, STATE_READY,
};
use crate::{
    credentials::{ServiceIdentity, ServiceSelection},
    meta_store::{AgentRow, MetaStore},
};

#[derive(Clone)]
pub(crate) struct ServiceContext {
    pub identity: ServiceIdentity,
    pub revision: String,
    pub model_id: String,
}

pub(crate) struct PreparedService {
    pub environment: HashMap<String, String>,
    pub context: ServiceContext,
    pub delivery: Option<super::service_delivery::ServiceDelivery>,
    pub relay: Option<super::service_config::goose_relay::Relay>,
}

async fn prepare_selected(
    row: &AgentRow,
    snapshot: crate::credentials::ServiceSnapshot,
    mut environment: HashMap<String, String>,
) -> Result<PreparedService, String> {
    use super::service_config::{self, goose, goose_relay, opencode};
    let revision = crate::credentials::selected_service_revision(
        &snapshot.identity,
        &snapshot.connection_revision,
    );
    let mut relay = None;
    let (model_id, delivery) = if goose::registered(row) {
        if snapshot.api_type != "chat-completions" {
            return Err("Goose 需要 Chat Completions 格式的 API 配置".into());
        }
        let model = snapshot.identity.model.clone();
        let link = goose_relay::start(snapshot.endpoint, model.clone(), snapshot.secret).await?;
        goose::prepare_environment(&mut environment, &link, &model)?;
        relay = Some(link);
        (model, None)
    } else {
        let config = if row.id == "opencode" {
            opencode::validate_launch(row, &snapshot.api_type)?;
            let model = snapshot.identity.model.clone();
            let link = match snapshot.api_type.as_str() {
                "chat-completions" => {
                    goose_relay::start(snapshot.endpoint.clone(), model, snapshot.secret.clone())
                        .await?
                }
                "responses" => {
                    goose_relay::start_responses(
                        snapshot.endpoint.clone(),
                        model,
                        snapshot.secret.clone(),
                    )
                    .await?
                }
                _ => return Err(opencode::UNAVAILABLE.into()),
            };
            let config = service_config::compile_opencode(row, &snapshot, &environment, &link)?;
            relay = Some(link);
            config
        } else {
            service_config::compile(row, &snapshot, &environment)?
        };
        crate::shell_env::EnvNames::current().extend(&mut environment, config.env_overrides);
        (config.model_id, config.delivery)
    };
    Ok(PreparedService {
        environment,
        delivery,
        relay,
        context: ServiceContext {
            identity: snapshot.identity,
            revision,
            model_id,
        },
    })
}

/// Missing on old history means unknown, not proof of today's default service.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum ServiceRecord {
    Existing,
    PiSdk {
        origin: super::pi_sdk::Origin,
    },
    Configured {
        identity: ServiceIdentity,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        binding: Option<super::compute_dispatch::Binding>,
        #[serde(
            rename = "copilotSdk",
            default,
            skip_serializing_if = "Option::is_none"
        )]
        copilot_sdk: Option<super::copilot_sdk::history::HistorySource>,
    },
}

impl ServiceRecord {
    pub(super) fn configured(identity: ServiceIdentity) -> Self {
        Self::Configured {
            identity,
            binding: None,
            copilot_sdk: None,
        }
    }

    pub(super) fn uses_copilot_sdk(&self) -> bool {
        matches!(
            self,
            Self::Configured {
                copilot_sdk: Some(_),
                ..
            }
        )
    }
}

pub(super) enum SdkOpen {
    Pi(super::pi_sdk::Open),
    CopilotNew,
    CopilotRestore {
        native_id: String,
        origin: super::copilot_sdk::history::HistorySource,
    },
}

pub(super) struct SessionOpenRoute {
    pub selection: Option<ServiceSelection>,
    pub expected: Option<ServiceIdentity>,
    pub sdk: Option<SdkOpen>,
}

pub(super) fn session_open_route(
    agent: &AgentRow,
    native_id: Option<&str>,
    recorded: Option<&ServiceRecord>,
    requested: Option<ServiceSelection>,
    regular_new: bool,
) -> Result<SessionOpenRoute, String> {
    let (selection, expected) =
        selection_for_session_open(agent, native_id.is_some(), recorded, requested)?;
    let sdk = match (native_id, recorded) {
        (
            Some(native_id),
            Some(ServiceRecord::Configured {
                copilot_sdk: Some(origin),
                ..
            }),
        ) => Some(SdkOpen::CopilotRestore {
            native_id: native_id.to_owned(),
            origin: origin.clone(),
        }),
        (_, Some(ServiceRecord::PiSdk { origin })) => {
            Some(SdkOpen::Pi(super::pi_sdk::Open::Restore(origin.clone())))
        }
        (None, _) if regular_new && super::recipes::public_sdk_package(agent).is_some() => {
            Some(SdkOpen::Pi(super::pi_sdk::Open::New))
        }
        (None, _)
            if regular_new
                && selection.is_some()
                && super::service_config::copilot::registered(agent) =>
        {
            Some(SdkOpen::CopilotNew)
        }
        _ => None,
    };
    Ok(SessionOpenRoute {
        selection,
        expected,
        sdk,
    })
}

const INVALID_SAVED_SOURCE: &str = "无法读取此对话的 API 来源，原记录已保留";
const COPILOT_SDK_UNAVAILABLE: &str = "这段对话的原官方接法暂时无法打开，原记录和未发送内容已保留";
const COPILOT_SDK_WRONG_DIRECTORY: &str = "对话属于其他工作文件夹，请从原处打开";

pub(crate) fn recorded_service(config: Option<&Value>) -> Result<Option<ServiceRecord>, String> {
    config
        .and_then(|v| v.get("_farfoldService"))
        .map(|value| {
            let record: ServiceRecord =
                serde_json::from_value(value.clone()).map_err(|_| INVALID_SAVED_SOURCE)?;
            if value.get("copilotSdk").is_some() && !record.uses_copilot_sdk() {
                return Err(INVALID_SAVED_SOURCE.into());
            }
            Ok(record)
        })
        .transpose()
}

pub(super) fn guard_copilot_sdk_history_scope(
    store: &MetaStore,
    agent_id: &str,
    cwd: &str,
    native_id: &str,
) -> Result<(), String> {
    if agent_id == super::service_config::copilot::AGENT_ID
        && store
            .history_settings_in_other_folders(agent_id, native_id, cwd)?
            .iter()
            .flatten()
            .any(|config| config.pointer("/_farfoldService/copilotSdk").is_some())
    {
        return Err(COPILOT_SDK_WRONG_DIRECTORY.into());
    }
    Ok(())
}

pub(super) fn original_service_config(
    store: &MetaStore,
    scope: (String, String, String),
    check_pi_scope: bool,
) -> Result<Option<Value>, String> {
    let (agent_id, cwd, native_id) = scope;
    if check_pi_scope {
        super::pi_sdk::guard_history_scope(store, &agent_id, &cwd, &native_id)?;
    }
    guard_copilot_sdk_history_scope(store, &agent_id, &cwd, &native_id)?;
    let row_id = super::session_index::session_row_id(&agent_id, &cwd, &native_id);
    store.require_mcp_ready(&row_id)?;
    Ok(store
        .get_session(&row_id)?
        .and_then(|row| row.config_options))
}

/// Restoration follows the saved source; a caller cannot replace it by selection.
pub(crate) fn selection_for_open(
    restored: bool,
    recorded: Option<&ServiceRecord>,
    requested: Option<ServiceSelection>,
) -> Result<(Option<ServiceSelection>, Option<ServiceIdentity>), String> {
    // The ordinary connection cannot own a recorded Copilot SDK conversation.
    // Fail before startup or credential lookup while the managed route is unavailable.
    if recorded.is_some_and(ServiceRecord::uses_copilot_sdk) {
        return Err(COPILOT_SDK_UNAVAILABLE.into());
    }
    select_service(restored, recorded, requested)
}

pub(super) fn selection_for_session_open(
    agent: &AgentRow,
    restored: bool,
    recorded: Option<&ServiceRecord>,
    requested: Option<ServiceSelection>,
) -> Result<(Option<ServiceSelection>, Option<ServiceIdentity>), String> {
    if recorded.is_some_and(ServiceRecord::uses_copilot_sdk)
        && (!restored || !super::service_config::copilot::registered(agent))
    {
        return Err(COPILOT_SDK_UNAVAILABLE.into());
    }
    select_service(restored, recorded, requested)
}

fn select_service(
    restored: bool,
    recorded: Option<&ServiceRecord>,
    requested: Option<ServiceSelection>,
) -> Result<(Option<ServiceSelection>, Option<ServiceIdentity>), String> {
    if !restored {
        return Ok((requested, None));
    }
    match recorded {
        Some(ServiceRecord::Configured { identity, .. }) => {
            if requested
                .as_ref()
                .is_some_and(|s| s.id != identity.id || s.model != identity.model)
            {
                return Err("恢复对话不能更换 API 来源或模型".into());
            }
            Ok((
                Some(ServiceSelection {
                    revision: None,
                    id: identity.id.clone(),
                    model: identity.model.clone(),
                }),
                Some(identity.clone()),
            ))
        }
        _ if requested.is_some() => Err("此历史没有所选 API 的记录，请保持原设置或新建对话".into()),
        _ => Ok((None, None)),
    }
}

// A fresh lookup may use another name for the same selected executable.
// The caller's canonical path is the reference. Resolving both sides could
// silently accept a redirected selection. Never rewrite the stored row.
pub(super) fn selected_alias_target<'a>(
    selected: &'a AgentRow,
    current: &AgentRow,
) -> Option<&'a str> {
    if current.command == selected.command
        || !crate::agent_discovery::is_direct_program(current)
        || selected.source != current.source
        || selected.id != current.id
        || selected.args != current.args
        || selected.env != current.env
    {
        return None;
    }
    let alias = Path::new(&current.command);
    let original = Path::new(&selected.command);
    (alias.is_absolute()
        && alias.file_name() == original.file_name()
        && crate::agent_discovery::validate_executable_path(&current.command)
            .is_ok_and(|resolved| resolved == original))
    .then_some(selected.command.as_str())
}

impl AcpManager {
    pub(crate) async fn connect_selected(
        &self,
        agent: &AgentRow,
        cwd: &Path,
        store: &MetaStore,
        selection: Option<ServiceSelection>,
        expected: Option<ServiceIdentity>,
        conversation: bool,
    ) -> Result<(AgentConnectionStatus, ManagedConnection), String> {
        self.connect_selected_owned(
            agent,
            cwd,
            store,
            selection,
            expected,
            conversation,
            None,
            None,
            None,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) async fn connect_selected_owned(
        &self,
        agent: &AgentRow,
        cwd: &Path,
        store: &MetaStore,
        selection: Option<ServiceSelection>,
        expected: Option<ServiceIdentity>,
        conversation: bool,
        history: Option<super::history_admission::Permit>,
        draft_wait: Option<&super::draft_wait::DraftWait>,
        preparation_view: Option<PreparationView>,
    ) -> Result<(AgentConnectionStatus, ManagedConnection), String> {
        self.connect_selected_route(
            agent,
            cwd,
            store,
            selection,
            expected,
            conversation,
            history,
            draft_wait,
            preparation_view,
            None,
            None,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) async fn connect_selected_route(
        &self,
        agent: &AgentRow,
        cwd: &Path,
        store: &MetaStore,
        selection: Option<ServiceSelection>,
        expected: Option<ServiceIdentity>,
        conversation: bool,
        history: Option<super::history_admission::Permit>,
        draft_wait: Option<&super::draft_wait::DraftWait>,
        preparation_view: Option<PreparationView>,
        sdk: Option<SdkOpen>,
        restored: Option<super::compute_dispatch::Binding>,
    ) -> Result<(AgentConnectionStatus, ManagedConnection), String> {
        let _configuration = if let Some(wait) = draft_wait {
            wait.admit(&agent.id, |owner| {
                self.history_admission.current_owner(owner)
            })
            .await?
        } else {
            crate::install_job::configuration_guard(&agent.id).await
        };
        if self.shutting_down.load(Ordering::SeqCst) {
            return Err("应用正在退出，请稍后重试".into());
        }
        if self.candidate_pending(&agent.id)? {
            return Err("版本检查进程尚未确认结束，请稍后重试".into());
        }
        let id = agent.id.clone();
        let current = store
            .run(move |store| {
                store
                    .get_agent(&id)?
                    .ok_or_else(|| "请先重新添加此 Agent".into())
            })
            .await?;
        if history.is_some() && !super::cold_history_open::same_launch(agent, &current) {
            return Err("读取设置已变化，本次尚未开始，请重新打开".into());
        }
        let mut selection = selection;
        let choice = draft_wait.and_then(|wait| wait.preparation.get()).cloned();
        let resource =
            super::compute_dispatch::before_launch(store, &current, cwd, &mut selection, choice)?
                .map(Arc::new);
        if let Some(restored) = restored
            && !resource
                .as_ref()
                .is_some_and(|launch| launch.binding == restored)
        {
            return Err("原对话的费用来源已改变，请检查账号与服务。".into());
        }
        let (sdk, copilot) = match sdk {
            Some(SdkOpen::Pi(open)) => {
                let row = current.clone();
                let data = self.data_directory().to_owned();
                (
                    store
                        .run(move |store| super::pi_sdk::resolve(store, &row, &data, open))
                        .await?,
                    None,
                )
            }
            Some(open) => (
                None,
                self.prepare_copilot_sdk(
                    &current,
                    cwd,
                    store,
                    selection.as_ref(),
                    expected.as_ref(),
                    open,
                    resource.clone(),
                )
                .await?,
            ),
            None => (None, None),
        };
        if conversation && sdk.is_none() && copilot.is_none() {
            super::preparation::require_dependencies(&current)?;
        }
        if sdk.is_some() && selection.is_some() {
            return Err("此接法目前只支持已有设置，请选择原有服务".into());
        }
        let prepared = if let Some(selection) = selection.filter(|_| copilot.is_none()) {
            let row = current.clone();
            let data_dir = self.data_directory().to_owned();
            let location = cwd.to_owned();
            let launch = resource.clone().ok_or("请重新选择账号与服务")?;
            let (snapshot, environment) = store
                .run(move |store| {
                    if super::service_config::copilot::registered(&row)
                        && !super::service_config::copilot::verified(&row, store, &data_dir)
                    {
                        return Err(super::service_config::copilot::UNAVAILABLE.into());
                    }
                    let goose = super::service_config::goose::registered(&row);
                    if goose && !super::service_config::goose::verified(&row, store, &data_dir) {
                        return Err(super::service_config::goose::UNAVAILABLE.into());
                    }
                    launch.recheck(store, &row, &location, &selection)?;
                    if row.id == "opencode" {
                        let saved = crate::credentials::resource::selected(
                            store.get_setting(crate::credentials::SETTING)?,
                            &selection.id,
                            &selection.model,
                        )?;
                        super::service_config::opencode::validate_launch(&row, &saved.api_type)?;
                    }
                    let snapshot =
                        crate::credentials::service_snapshot(store, &selection, expected.as_ref())?;
                    // Explicit service selection does not inherit the legacy global
                    // grants. User-configured Agent environment remains intact.
                    let mut environment = crate::shell_env::command_env();
                    crate::shell_env::EnvNames::current().extend(
                        &mut environment,
                        crate::auth::resolve_agent_env(&row.id, &row.env)?,
                    );
                    Ok((snapshot, environment))
                })
                .await?;
            let prepared = prepare_selected(&current, snapshot, environment).await?;
            Some(prepared)
        } else {
            None
        };
        let key = ConnectionKey {
            agent_id: current.id.clone(),
            cwd: cwd.to_path_buf(),
            candidate: false,
            conversation_id: conversation.then(super::manager::next_connection_id),
            service: copilot
                .as_ref()
                .map(|(context, _)| context.revision.clone())
                .or_else(|| prepared.as_ref().map(|p| p.context.revision.clone())),
        };
        let status = self
            .connect_launch_owned(
                &current,
                cwd,
                store,
                false,
                prepared,
                key.conversation_id.clone(),
                None,
                history,
                preparation_view,
                sdk,
                copilot,
                Some((agent, resource.as_deref())),
            )
            .await?;
        let connection = self
            .lock()?
            .get(&key)
            .cloned()
            .ok_or("连接已结束，请重试")?;
        if conversation && let Some(resource) = resource {
            connection
                .life
                .resource
                .set(resource)
                .map_err(|_| "无法核对原服务连接")?;
        }
        Ok((status, connection))
    }

    #[allow(clippy::too_many_arguments)]
    async fn prepare_copilot_sdk(
        &self,
        agent: &AgentRow,
        cwd: &Path,
        store: &MetaStore,
        selection: Option<&ServiceSelection>,
        expected: Option<&ServiceIdentity>,
        open: SdkOpen,
        launch: Option<Arc<super::compute_dispatch::Launch>>,
    ) -> Result<Option<(ServiceContext, super::copilot_sdk::launch::Launch)>, String> {
        let agent = agent.clone();
        let data = self.data_directory().to_owned();
        let cwd = cwd.to_owned();
        let selected = selection.cloned().ok_or(COPILOT_SDK_UNAVAILABLE)?;
        let expected = expected.cloned();
        let result = store
            .run({
                let data = data.clone();
                let cwd = cwd.clone();
                move |store| {
                    let (installation, restored) = match &open {
                        SdkOpen::CopilotNew => {
                            let Some(id) = super::pi_sdk::selected(store, &agent.id)? else {
                                return Ok(None);
                            };
                            let format = crate::credentials::saved_model_service_format(
                                store,
                                &selected.id,
                            )?;
                            if !super::copilot_sdk::TEXT_API_TYPES.contains(&format.as_str()) {
                                return Ok(None);
                            }
                            (id, None)
                        }
                        SdkOpen::CopilotRestore { native_id, origin } => {
                            let source = expected.as_ref().ok_or(COPILOT_SDK_UNAVAILABLE)?;
                            let row_id = super::session_index::session_row_id(
                                &agent.id,
                                &cwd.to_string_lossy(),
                                native_id,
                            );
                            let row = store.get_session(&row_id)?.ok_or(COPILOT_SDK_UNAVAILABLE)?;
                            if !matches!(recorded_service(row.config_options.as_ref())?,
                                Some(ServiceRecord::Configured {identity, copilot_sdk: Some(ref saved), ..})
                                    if &identity == source && saved == origin)
                            {
                                return Err(COPILOT_SDK_UNAVAILABLE.into());
                            }
                            origin.program.confirm_history(
                                &row,
                                source,
                                &cwd,
                                native_id,
                                origin.program.installation_id(),
                            )?;
                            (origin.program.installation_id().to_owned(), Some(origin))
                        }
                        SdkOpen::Pi(_) => return Err(COPILOT_SDK_UNAVAILABLE.into()),
                    };
                    let managed = super::copilot_sdk::launch::resolve_managed(
                        store,
                        &agent,
                        &data,
                        &installation,
                        restored,
                    )?;
                    launch.as_deref().ok_or(COPILOT_SDK_UNAVAILABLE)?.recheck(store, &agent, &cwd, &selected)?;
                    let snapshot =
                        crate::credentials::service_snapshot(store, &selected, expected.as_ref())?;
                    let context = ServiceContext {
                        model_id: snapshot.identity.model.clone(),
                        revision: crate::credentials::selected_service_revision(
                            &snapshot.identity,
                            &snapshot.connection_revision,
                        ),
                        identity: snapshot.identity.clone(),
                    };
                    let inference =
                        super::service_config::copilot_sdk_route::TextInference::from_snapshot(
                            &context, snapshot,
                        )?;
                    if let SdkOpen::CopilotRestore { origin, .. } = &open {
                        origin.program.confirm_inference_route(
                            expected.as_ref().ok_or(COPILOT_SDK_UNAVAILABLE)?,
                            &inference.route,
                        )?;
                    }
                    Ok(Some((context, managed, inference)))
                }
            })
            .await?;
        let Some((context, managed, inference)) = result else {
            return Ok(None);
        };
        Ok(Some((
            context,
            managed.prepare(&data, &cwd, inference).await?,
        )))
    }

    /// A native session has one live owner across all service connections.
    /// This routes stop/approval/config/close without broadcasting to a source.
    pub(crate) fn session_connection(
        &self,
        agent_id: &str,
        cwd: &Path,
        session_id: &str,
    ) -> Result<ManagedConnection, String> {
        self.session_owner(agent_id, cwd, session_id)?
            .filter(|connection| connection.state.load(Ordering::SeqCst) == STATE_READY)
            .ok_or_else(|| "会话已断开，请重新连接".into())
    }

    /// Closing owners remain visible until their exact process has exited.
    pub(crate) fn session_owner(
        &self,
        agent_id: &str,
        cwd: &Path,
        session_id: &str,
    ) -> Result<Option<ManagedConnection>, String> {
        let candidates: Vec<_> = self
            .lock()?
            .iter()
            .filter(|(key, _)| key.agent_id == agent_id && key.cwd == cwd && !key.candidate)
            .map(|(_, connection)| connection.clone())
            .collect();
        let mut selected = None;
        for connection in candidates {
            if connection
                .sessions
                .lock()
                .map_err(|_| "无法读取对话状态")?
                .contains_key(session_id)
            {
                if selected.is_some() {
                    return Err("对话连接来源不明确，请先断开后重试".into());
                }
                selected = Some(connection);
            }
        }
        Ok(selected)
    }
}

pub(crate) fn copilot_service_capability(
    agent: &AgentRow,
    store: &MetaStore,
    data: &Path,
    for_new_conversation: bool,
) -> Result<super::service_config::ServiceCapability, String> {
    let mut capability = if super::service_config::copilot::verified(agent, store, data) {
        super::service_config::capability(agent)
    } else {
        super::service_config::copilot::unavailable()
    };
    if !for_new_conversation {
        return Ok(capability);
    }
    let Some(id) = super::pi_sdk::selected(store, &agent.id)? else {
        return Ok(capability);
    };
    // prepare_copilot_sdk owns these formats once selected. It never retries
    // them through the ordinary connection if the selection is no longer usable.
    let text = super::copilot_sdk::TEXT_API_TYPES;
    if super::copilot_sdk::launch::resolve_managed(store, agent, data, &id, None).is_err() {
        capability.api_types.retain(|kind| !text.contains(kind));
        capability
            .validated_api_types
            .retain(|kind| !text.contains(kind));
        if capability.api_types.is_empty() {
            return Ok(super::service_config::copilot::unavailable());
        }
    } else {
        for format in text {
            if !capability.api_types.contains(format) {
                capability.api_types.push(format);
            }
        }
        capability.unavailable_reason = None;
    }
    Ok(capability)
}

/// Resolve a new conversation against the current installation without
/// connecting, authenticating or disclosing a credential.
pub(crate) fn new_service_capability(
    agent: &AgentRow,
    store: &MetaStore,
    data: &Path,
) -> Result<super::service_config::ServiceCapability, String> {
    if super::service_config::copilot::registered(agent) {
        return copilot_service_capability(agent, store, data, true);
    }
    if super::service_config::goose::registered(agent)
        && !super::service_config::goose::verified(agent, store, data)
    {
        return Ok(super::service_config::goose::unavailable());
    }
    let mut capability = super::service_config::capability(agent);
    if agent.id == "opencode"
        && !capability.api_types.is_empty()
        && let Err(reason) = super::service_config::opencode::check_program(agent)
    {
        capability.api_types.clear();
        capability.validated_api_types.clear();
        capability.unavailable_reason = Some(reason);
    }
    Ok(capability)
}

#[tauri::command]
pub async fn service_capabilities(
    app: tauri::AppHandle,
    agent_id: String,
    for_new_conversation: Option<bool>,
) -> Result<super::service_config::ServiceCapability, String> {
    let agent = super::manager::require_agent_row(&app, &agent_id).await?;
    let copilot = super::service_config::copilot::registered(&agent);
    if !copilot && !super::service_config::goose::registered(&agent) && agent.id != "opencode" {
        return Ok(super::service_config::capability(&agent));
    }
    let data = app.path().app_data_dir().map_err(|_| "无法读取安装目录")?;
    app.state::<MetaStore>()
        .run(move |store| {
            if copilot && for_new_conversation != Some(true) {
                copilot_service_capability(&agent, store, &data, false)
            } else {
                new_service_capability(&agent, store, &data)
            }
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[cfg(unix)]
    #[test]
    fn discovered_alias_pins_only_the_original_executable() {
        use std::{fs, os::unix::fs::symlink};
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let target = root.join("opencode");
        let alias = root.join("link/opencode");
        let other = root.join("other/opencode");
        fs::create_dir(alias.parent().unwrap()).unwrap();
        fs::create_dir(other.parent().unwrap()).unwrap();
        for file in [&target, &other] {
            fs::write(file, b"fixture, never run").unwrap();
            crate::process_platform::set_executable(file).unwrap();
        }
        let selected = AgentRow {
            id: "opencode".into(),
            source: "discovered".into(),
            name: "Fixture".into(),
            command: target.to_str().unwrap().into(),
            args: vec!["acp".into()],
            env: vec![],
            version: None,
            handshake: None,
            created_at: 0,
            updated_at: 0,
        };
        let mut stored = selected.clone();
        stored.command = alias.to_str().unwrap().into();
        symlink(&target, &alias).unwrap();
        let chosen = selected_alias_target(&selected, &stored).unwrap();
        assert_eq!(chosen, selected.command);
        let matches = crate::agent_discovery::current_program_matches;
        assert!(matches(Path::new(chosen), &stored.command));
        let mut changed = stored.clone();
        changed.env.push(("EXAMPLE".into(), "changed".into()));
        assert!(selected_alias_target(&selected, &changed).is_none());

        let store = MetaStore::open(&root.join("test.sqlite3")).unwrap();
        store.insert_agent(&stored).unwrap();
        let handshake = json!({"protocolVersion":1});
        store
            .set_agent_handshake_checked(&stored, &handshake, || {
                assert!(matches(Path::new(chosen), &stored.command));
                Ok(())
            })
            .unwrap();
        let late = store.set_agent_handshake_checked(&stored, &json!({"late": true}), || {
            fs::remove_file(&alias).unwrap();
            symlink(&other, &alias).unwrap();
            crate::agent_discovery::check_program(Path::new(chosen), &stored.command)
        });
        assert_eq!(
            late.unwrap_err(),
            crate::agent_discovery::LOCAL_PROGRAM_CHANGED
        );
        let saved = store.get_agent(&selected.id).unwrap().unwrap();
        assert_eq!(saved.command, stored.command);
        assert_eq!(saved.handshake, Some(handshake));
        assert!(!matches(Path::new(chosen), &stored.command));
        assert!(selected_alias_target(&selected, &stored).is_none());

        // Even when both now point at the same replacement, neither is safe.
        fs::remove_file(&target).unwrap();
        symlink(&other, &target).unwrap();
        assert!(selected_alias_target(&selected, &stored).is_none());
        assert!(!matches(Path::new(chosen), &stored.command));
        assert!(!matches(Path::new(chosen), chosen));
    }

    #[test]
    fn wrapper_entries_are_not_offered_the_protected_opencode_service() {
        use crate::acp_client::service_config::opencode::validate_launch;
        let fixture = crate::compute::resources::tests::Fixture::new();
        for source in ["discovered", "registry"] {
            let mut row = fixture.row("opencode");
            row.source = source.into();
            row.args = vec!["acp".into()];
            assert!(
                new_service_capability(&row, &fixture.store, &fixture.cwd)
                    .unwrap()
                    .api_types
                    .contains(&"chat-completions")
            );
            assert!(validate_launch(&row, "chat-completions").is_ok());
            for filename in ["opencode.cmd", "opencode.cjs", "opencode", "opencode.exe"] {
                let file = fixture.cwd.join(filename);
                std::fs::write(&file, b"#!/usr/bin/env node\n").unwrap();
                crate::process_platform::set_executable(&file).unwrap();
                row.command = file.to_str().unwrap().into();
                let view = new_service_capability(&row, &fixture.store, &fixture.cwd).unwrap();
                assert!(view.api_types.is_empty(), "{source} {filename}");
                assert!(
                    view.unavailable_reason
                        .is_some_and(|s| s.contains("OpenCode"))
                );
                assert!(validate_launch(&row, "chat-completions").is_err());
            }
        }
    }

    #[tokio::test]
    async fn selected_opencode_keeps_the_saved_key_out_of_the_complete_launch() {
        let row = AgentRow {
            id: "opencode".into(),
            source: "registry".into(),
            name: "sample".into(),
            command: std::env::current_exe()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
            args: vec!["acp".into()],
            env: vec![],
            version: None,
            handshake: None,
            created_at: 1,
            updated_at: 1,
        };
        let fixture = |api: &str| crate::credentials::ServiceSnapshot {
            identity: ServiceIdentity {
                id: "selected".into(),
                model: "sample".into(),
                fingerprint: "example".into(),
            },
            endpoint: "https://provider.test/v1".into(),
            api_type: api.into(),
            models: vec!["sample".into()],
            secret: ["upstream", "example"].join("-"),
            connection_revision: "initial".into(),
        };
        let mut previous = None;
        for api in ["chat-completions", "responses", "chat-completions"] {
            let input = fixture(api);
            let secret = input.secret.clone();
            let endpoint = input.endpoint.clone();
            let identity = input.identity.clone();
            let inherited = HashMap::from([("OTHER_SETTING".into(), "preserved".into())]);
            let ready = prepare_selected(&row, input, inherited).await.unwrap();
            assert_eq!(ready.context.identity, identity);
            let env = &ready.environment;
            assert_eq!(env["OTHER_SETTING"], "preserved");
            assert!(
                env.values()
                    .all(|s| !s.contains(&secret) && !s.contains(&endpoint))
            );
            let relay = ready.relay.unwrap();
            let cfg: serde_json::Value =
                serde_json::from_str(&env["OPENCODE_CONFIG_CONTENT"]).unwrap();
            let id = super::super::service_config::provider_id(&identity);
            let provider = &cfg["provider"][id];
            assert_eq!(
                provider["models"]["sample"]["provider"]["api"],
                relay.base_url()
            );
            assert_eq!(provider["options"]["baseURL"], relay.base_url());
            assert!(relay.base_url().starts_with("http://127.0.0.1:"));
            let variable = provider["options"]["apiKey"]
                .as_str()
                .unwrap()
                .strip_prefix("{env:")
                .unwrap()
                .strip_suffix('}')
                .unwrap();
            assert!(env[variable] == relay.token() && env[variable] != secret);
            assert!(previous.as_deref() != Some(relay.token()));
            previous = Some(relay.token().to_owned());
            let stale = HashMap::from([(variable.to_owned(), secret)]);
            assert!(prepare_selected(&row, fixture(api), stale).await.is_err());
        }
        assert!(
            prepare_selected(&row, fixture("messages"), Default::default())
                .await
                .is_err()
        );
        let mut changed = row;
        changed.args.push("unverified".into());
        assert!(
            prepare_selected(&changed, fixture("responses"), Default::default())
                .await
                .is_err()
        );
    }
    fn identity() -> ServiceIdentity {
        ServiceIdentity {
            id: "service-a".into(),
            fingerprint: "endpoint-and-format".into(),
            model: "model-a".into(),
        }
    }
    #[test]
    fn restored_source_is_never_replaced_or_guessed() {
        let record = ServiceRecord::configured(identity());
        let (selection, expected) = selection_for_open(true, Some(&record), None).unwrap();
        assert_eq!(selection.unwrap().id, "service-a");
        assert_eq!(expected, Some(identity()));
        for (id, model) in [("service-b", "model-a"), ("service-a", "model-b")] {
            assert!(
                selection_for_open(
                    true,
                    Some(&record),
                    Some(ServiceSelection {
                        revision: None,
                        id: id.into(),
                        model: model.into()
                    })
                )
                .is_err()
            );
        }
        for record in [None, Some(ServiceRecord::Existing)] {
            assert!(
                selection_for_open(
                    true,
                    record.as_ref(),
                    Some(ServiceSelection {
                        revision: None,
                        id: "service-a".into(),
                        model: "model-a".into()
                    })
                )
                .is_err()
            );
            assert!(
                selection_for_open(true, record.as_ref(), None)
                    .unwrap()
                    .0
                    .is_none()
            );
        }
    }
    #[test]
    fn missing_history_is_unknown_but_invalid_source_is_an_error() {
        assert!(
            recorded_service(Some(&json!({"model":"original"})))
                .unwrap()
                .is_none()
        );
        assert!(recorded_service(Some(&json!({"_farfoldService":{"kind":"configured"}}))).is_err());
        let record = ServiceRecord::configured(identity());
        let restored = recorded_service(Some(&json!({"_farfoldService": record})))
            .unwrap()
            .unwrap();
        assert!(restored == record);
    }

    #[test]
    fn ordinary_configured_record_serializes_to_the_exact_legacy_shape() {
        let original = r#"{"kind":"configured","identity":{"id":"service-a","fingerprint":"endpoint-and-format","model":"model-a"}}"#;
        let decoded: ServiceRecord = serde_json::from_str(original).unwrap();
        assert!(decoded == ServiceRecord::configured(identity()));
        assert_eq!(serde_json::to_string(&decoded).unwrap(), original);
    }

    fn sdk_record() -> Value {
        json!({
            "_farfoldService": {
                "kind": "configured",
                "identity": identity(),
                "copilotSdk": {"installationId": "managed-installation", "registeredModel": "farfold-fixture/model-a"}
            }
        })
    }

    #[test]
    fn copilot_history_home_is_explicit_or_legacy_never_a_path_or_a_fallback() {
        let mut saved = sdk_record();
        let legacy = recorded_service(Some(&saved)).unwrap().unwrap();
        saved["_farfoldService"]["copilotSdk"]["historyHome"] = json!("dedicated");
        let scoped = recorded_service(Some(&saved)).unwrap().unwrap();
        assert!(scoped != legacy);
        assert_eq!(
            serde_json::to_value(scoped).unwrap(),
            saved["_farfoldService"]
        );
        let mut redirected = saved.clone();
        redirected["_farfoldService"]["copilotSdk"]["historyPath"] = json!("elsewhere");
        assert_eq!(
            recorded_service(Some(&redirected)).err().as_deref(),
            Some(INVALID_SAVED_SOURCE)
        );
        for invalid in [
            Value::Null,
            json!(false),
            json!("original"),
            json!("/tmp/other"),
            json!({"dedicated":null}),
        ] {
            saved["_farfoldService"]["copilotSdk"]["historyHome"] = invalid;
            assert_eq!(
                recorded_service(Some(&saved)).err().as_deref(),
                Some(INVALID_SAVED_SOURCE)
            );
        }
    }

    #[test]
    fn selects_sdk_only_for_a_new_saved_api_or_the_recorded_copilot_owner() {
        let agent = AgentRow {
            id: super::super::service_config::copilot::AGENT_ID.into(),
            name: "Copilot".into(),
            source: "registry".into(),
            command: "/fixture/node".into(),
            args: Vec::new(),
            env: Vec::new(),
            version: None,
            handshake: None,
            created_at: 0,
            updated_at: 0,
        };
        let select = |model: &str| {
            Some(ServiceSelection {
                id: "service-a".into(),
                model: model.into(),
                revision: None,
            })
        };
        assert!(
            session_open_route(&agent, None, None, None, true)
                .unwrap()
                .sdk
                .is_none()
        );
        assert!(matches!(
            session_open_route(&agent, None, None, select("model-a"), true)
                .unwrap()
                .sdk,
            Some(SdkOpen::CopilotNew)
        ));
        let legacy = ServiceRecord::configured(identity());
        assert!(
            session_open_route(&agent, Some("old"), Some(&legacy), None, true)
                .unwrap()
                .sdk
                .is_none()
        );
        let recorded = recorded_service(Some(&sdk_record())).unwrap().unwrap();
        assert!(
            matches!(session_open_route(&agent, Some("sdk-original"), Some(&recorded), None, false).unwrap().sdk,
            Some(SdkOpen::CopilotRestore { native_id, .. }) if native_id == "sdk-original")
        );
        assert!(
            session_open_route(
                &agent,
                Some("sdk-original"),
                Some(&recorded),
                select("other-model"),
                true
            )
            .is_err()
        );
        let other = AgentRow {
            id: "other".into(),
            ..agent
        };
        assert!(
            session_open_route(&other, Some("sdk-original"), Some(&recorded), None, true).is_err()
        );
    }

    #[test]
    fn ordinary_open_rejects_sdk_records_with_or_without_a_matching_service_selection() {
        let saved = sdk_record();
        let record = recorded_service(Some(&saved)).unwrap().unwrap();
        assert_eq!(
            serde_json::to_value(&record).unwrap(),
            saved["_farfoldService"]
        );
        for requested in [
            None,
            Some(ServiceSelection {
                id: "service-a".into(),
                model: "model-a".into(),
                revision: None,
            }),
        ] {
            assert_eq!(
                selection_for_open(true, Some(&record), requested).unwrap_err(),
                COPILOT_SDK_UNAVAILABLE
            );
        }
        let mut broken = saved;
        broken["_farfoldService"]["copilotSdk"] = Value::Null;
        assert_eq!(
            recorded_service(Some(&broken)).err().as_deref(),
            Some(INVALID_SAVED_SOURCE)
        );
    }

    #[test]
    fn rejects_another_directory_for_the_same_sdk_agent_and_native_id() {
        let scratch = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&scratch.path().join("fixture.sqlite3")).unwrap();
        let agent_id = super::super::service_config::copilot::AGENT_ID;
        store
            .insert_agent(&AgentRow {
                id: agent_id.into(),
                source: "registry".into(),
                name: "Fixture".into(),
                command: "/fixture/unused".into(),
                args: vec![],
                env: vec![],
                version: None,
                handshake: None,
                created_at: 0,
                updated_at: 0,
            })
            .unwrap();
        let save = |cwd: &str, native_id: &str, config| {
            super::super::session_index::touch_session_row(
                &store,
                agent_id,
                cwd,
                native_id,
                None,
                Some(config),
            )
            .unwrap();
        };
        let scope =
            |agent, cwd, native| guard_copilot_sdk_history_scope(&store, agent, cwd, native);
        save("/original", "native-same", sdk_record());
        save(
            "/another",
            "native-same",
            json!({"_farfoldService": ServiceRecord::configured(identity())}),
        );
        save(
            "/original",
            "native-acp",
            json!({"_farfoldService": ServiceRecord::configured(identity())}),
        );

        assert!(scope(agent_id, "/original", "native-same").is_ok());
        assert_eq!(
            scope(agent_id, "/another", "native-same").unwrap_err(),
            COPILOT_SDK_WRONG_DIRECTORY
        );
        assert!(scope(agent_id, "/another", "native-acp").is_ok());
        assert!(scope("an-unrelated-agent", "/another", "native-same").is_ok());
    }
}
