//! A selected workspace keeps one official Codex process and uses the common
//! conversation transport for prompts, events, approvals and stop.
use super::manager::{AcpManager, ManagedConnection};
use super::manager::{ConnectionKey, next_connection_id};
use crate::meta_store::{
    AgentRow, MetaStore,
    codex_app_server::{Owner, WorkScope},
};
use serde_json::Value;
use std::{collections::HashMap, path::Path};

pub(super) fn preflight_declined(error: &agent_client_protocol::Error) -> bool {
    error.code == agent_client_protocol::schema::v1::ErrorCode::InternalError
        && error.data.is_none()
        && error.message == "Codex work scope could not be confirmed before turn/start"
}

pub(super) fn requested_scope(purpose: Option<&str>) -> Option<WorkScope> {
    match purpose {
        Some("codex-official-readonly-work") => Some(WorkScope::ReadOnly),
        Some("codex-official-work") => Some(WorkScope::WorkspaceWrite),
        _ => None,
    }
}

const UNCONFIRMED: &str = "未能确认官方账号、模型和工作文件夹权限，请重新检查";

pub(super) struct Launch {
    pub(super) command: String,
    pub(super) args: Vec<String>,
    pub(super) environment: HashMap<String, String>,
    _native: super::codex_daily::transport::WorkLaunch,
}

impl Launch {
    // Check again only after the manager has waited for any previous owner,
    // immediately before connection admission. Keep directory IO off the UI.
    pub(super) async fn before_start(mut self) -> Result<Self, String> {
        tauri::async_runtime::spawn_blocking(move || {
            self._native
                .enable_network()
                .map_err(|error| launch_failure("work_network", error.code))?;
            Ok(self)
        })
        .await
        .map_err(|_| UNCONFIRMED)?
    }

    pub(super) fn close_network(&self) {
        self._native.close_network();
    }

    pub(super) fn keep_scratch(&mut self) {
        self._native.keep_scratch();
    }
}

pub(super) struct Opening(std::sync::Arc<super::lifecycle::ConnectionLife>, bool);

impl Opening {
    pub(super) fn own(connection: &ManagedConnection) -> Self {
        Self(connection.life.clone(), false)
    }

    pub(super) fn delivered(&mut self) {
        self.1 = true;
    }
}

impl Drop for Opening {
    fn drop(&mut self) {
        if !self.1 {
            // This dedicated process cannot have received a user prompt yet.
            let _ = self
                .0
                .close_for(true, None, super::lifecycle::CloseReason::StartupFailed);
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn connect(
    manager: &AcpManager,
    row: &AgentRow,
    cwd: &Path,
    store: &MetaStore,
    native_id: Option<&str>,
    config: &[(String, Value)],
    scope: WorkScope,
    history: Option<super::history_admission::Permit>,
) -> Result<(ManagedConnection, Owner), String> {
    {
        #[cfg(windows)]
        if scope != WorkScope::ReadOnly {
            return Err(UNCONFIRMED.into());
        }
        let cd = cwd.to_str().ok_or(UNCONFIRMED)?;
        let data = manager.data_directory();
        let account_digest = super::codex_daily::checked_work_account(row, data, store).await?;
        let owner = if let Some(id) = native_id {
            store
                .codex_app_server_owner_for(&row.id, id, cd)?
                .filter(|owner| {
                    owner.work_scope() == Some(scope) && owner.account_digest == account_digest
                })
                .ok_or(UNCONFIRMED)?
        } else {
            Owner {
                model: selected(config, "model")?,
                effort: selected(config, "reasoning_effort")?,
                account_digest,
                workspace_write: scope == WorkScope::WorkspaceWrite,
                read_only_work: scope == WorkScope::ReadOnly,
                first_text: None,
            }
        };
        let mut native = super::codex_daily::transport::launch_work(
            row,
            data,
            cwd,
            &owner.model,
            &owner.effort,
            scope,
        )
        .map_err(|error| launch_failure("work_launch", error.code))?;
        let worker_path = native
            .write_worker("worker.mjs", include_bytes!("worker.mjs"))
            .map_err(|error| launch_failure("work_worker", error.code))?;
        native
            .write_worker("events.mjs", include_bytes!("events.mjs"))
            .map_err(|error| launch_failure("work_events", error.code))?;
        let command = native.take_command().ok_or(UNCONFIRMED)?;
        #[cfg(windows)]
        let node = Path::new(&row.command);
        #[cfg(target_os = "macos")]
        let node = {
            let dirs = crate::shell_env::command_env()
                .get("PATH")
                .map(|paths| {
                    std::env::split_paths(paths)
                        .filter(|p| p.is_absolute())
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            crate::agent_discovery::find_binary("node", &dirs)
                .and_then(|path| path.canonicalize().ok())
                .filter(|path| trusted_node(path))
                .ok_or("未找到可信的 Node 程序")?
        };
        let mut removed =
            std::collections::BTreeSet::from(["NODE_OPTIONS".into(), "NODE_PATH".into()]);
        for (name, _) in std::env::vars_os() {
            if let Some(name) = name.to_str().filter(|name| name.starts_with("NODE_")) {
                removed.insert(name.to_owned());
            }
        }
        let mut environment = HashMap::new();
        for (name, value) in command.get_envs() {
            let name = argument(name)?;
            if let Some(value) = value.filter(|_| !name.starts_with("NODE_")) {
                environment.insert(name, argument(value)?);
            } else {
                removed.insert(name);
            }
        }
        #[cfg(windows)]
        let (program, mut args) = (argument(node.as_os_str())?, Vec::new());
        #[cfg(target_os = "macos")]
        let (program, mut args) = {
            let mut args: Vec<String> = removed
                .into_iter()
                .flat_map(|name| ["-u".into(), name])
                .collect();
            args.push(argument(node.as_os_str())?);
            ("/usr/bin/env".to_owned(), args)
        };
        #[cfg(windows)]
        let expected =
            super::official_preflight::offline::ordinary(cwd).map_err(|_| UNCONFIRMED)?;
        #[cfg(target_os = "macos")]
        let expected = cwd;
        args.extend([
            argument(worker_path.as_os_str())?,
            argument(native.cwd().as_os_str())?,
            owner.account_digest.clone(),
            owner.model.clone(),
            owner.effort.clone(),
        ]);
        if owner.read_only_work {
            args.push("--read-only-work".into());
            args.push(argument(native.original.as_os_str())?);
            #[cfg(windows)]
            args.push(argument(
                crate::windows_process::helper_executable()
                    .map_err(|_| UNCONFIRMED)?
                    .as_os_str(),
            )?);
        }
        args.push(argument(command.get_program())?);
        for value in command.get_args() {
            args.push(argument(value)?);
        }
        if !native.current() || native.cwd() != expected {
            return Err(UNCONFIRMED.into());
        }
        let work = Launch {
            command: program,
            args,
            environment,
            _native: native,
        };
        let key = ConnectionKey {
            agent_id: row.id.clone(),
            cwd: cwd.to_owned(),
            candidate: false,
            conversation_id: Some(next_connection_id()),
            service: None,
        };
        manager
            .connect_codex_work(
                row,
                cwd,
                store,
                key.conversation_id.clone().ok_or(UNCONFIRMED)?,
                history,
                work,
            )
            .await?;
        let connection = manager.lock()?.get(&key).cloned().ok_or(UNCONFIRMED)?;
        Ok((connection, owner))
    }
}

fn launch_failure(stage: &'static str, code: super::extension_inventory::Code) -> String {
    #[cfg(target_os = "macos")]
    crate::logging::record_codex_conversation_failure(stage, code, None, None, None, None, None);
    use super::extension_inventory::Code;
    match (stage, code) {
        ("work_launch", Code::PreferenceNotConfigured) => {
            "AGENT_OPEN_ACCOUNT_PROFILE_REQUIRED".into()
        }
        ("work_launch", Code::EntryUnverified | Code::InvalidExecutablePath) => {
            "AGENT_OPEN_ACCOUNT_PROGRAM_REQUIRED".into()
        }
        (
            "work_launch" | "work_network",
            Code::ConfigurationReadOnly | Code::ConfigurationChanged,
        ) => "AGENT_OPEN_ACCOUNT_PROFILE_CHANGED".into(),
        _ => UNCONFIRMED.into(),
    }
}

#[cfg(target_os = "macos")]
fn trusted_node(path: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    path.symlink_metadata().is_ok_and(|data| {
        data.is_file()
            && data.mode() & 0o022 == 0
            && (data.uid() == 0 || data.uid() == unsafe { libc::geteuid() })
    })
}

fn argument(value: &std::ffi::OsStr) -> Result<String, String> {
    value
        .to_str()
        .map(str::to_owned)
        .ok_or_else(|| UNCONFIRMED.into())
}

fn selected(options: &[(String, Value)], id: &str) -> Result<String, String> {
    let mut values = options.iter().filter(|(key, _)| key == id);
    let selected = values.next().and_then(|(_, value)| value.as_str());
    selected
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 128
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
                && values.next().is_none()
        })
        .map(str::to_owned)
        .ok_or_else(|| "请先确认模型和思考强度".into())
}

pub(super) fn save_owner(
    store: &MetaStore,
    row: &AgentRow,
    cwd: &Path,
    opened: &super::pump::OpenedSession,
    owner: &Owner,
) -> Result<(), String> {
    {
        let config = opened.config_options.as_ref().ok_or(UNCONFIRMED)?;
        let guard = super::model_guard::ModelGuard::new(config, None, false);
        if guard.single_model_value() != Some(owner.model.as_str()) || !guard.admissible() {
            return Err(UNCONFIRMED.into());
        }
        let cwd = cwd.to_str().ok_or(UNCONFIRMED)?;
        let now = super::session_index::now_millis();
        let mut config = guard.record();
        config["_farfoldService"] = serde_json::json!({"kind":"existing"});
        store.insert_codex_app_server_session(
            &crate::meta_store::SessionRow {
                id: super::session_index::session_row_id(&row.id, cwd, &opened.session_id),
                agent_id: row.id.clone(),
                native_session_id: Some(opened.session_id.clone()),
                cwd: cwd.to_owned(),
                title: None,
                config_options: Some(config),
                pinned: false,
                archived: false,
                created_at: now,
                updated_at: now,
            },
            owner,
        )
    }
}
