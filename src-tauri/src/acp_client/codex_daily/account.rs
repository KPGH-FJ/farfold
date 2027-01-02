//! One offline comparison against the original official account per connection.
#[cfg(target_os = "macos")]
use super::wire;
#[cfg(target_os = "macos")]
use crate::acp_client::extension_inventory::output;
use crate::acp_client::extension_inventory::{launch, process};
use crate::acp_client::official_preflight::offline;
use crate::meta_store::{AgentRow, MetaStore};
use std::path::Path;
use std::time::{Duration, Instant};

pub(super) const PROFILE: &str = "codex-app-server";

pub(super) fn profile_selected(
    row: &AgentRow,
    app_data: &Path,
    store: &crate::meta_store::MetaStore,
) -> std::result::Result<bool, String> {
    if !launch::codex_registration(&row.id) {
        return Ok(false);
    }
    // Keep the selected route even when its credentials, permissions or program
    // cannot currently be verified. The explicit open rechecks them before use.
    if row.source == "registry" || launch::admission(row).is_ok() {
        match app_data.join(PROFILE).symlink_metadata() {
            Ok(_) => return Ok(true),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err("未能核对对话的接入方式，请重试".into()),
        }
    }
    store.has_codex_app_server_session(&row.id)
}

#[cfg(target_os = "macos")]
pub(super) const ACCOUNT: &str = "未能确认与原设置使用同一账号和工作区";

const UNCONFIRMED: &str = "AGENT_OPEN_ACCOUNT_UNCONFIRMED";

fn original_failure(code: super::super::extension_inventory::Code) -> &'static str {
    use super::super::extension_inventory::Code;
    match code {
        Code::PlatformUnsupported => "AGENT_OPEN_ACCOUNT_ISOLATION_UNAVAILABLE",
        Code::ConfigurationReadOnly | Code::Unavailable => {
            "AGENT_OPEN_ACCOUNT_ORIGINAL_UNAVAILABLE"
        }
        Code::EntryUnverified | Code::InvalidExecutablePath => {
            "AGENT_OPEN_ACCOUNT_PROGRAM_REQUIRED"
        }
        _ => UNCONFIRMED,
    }
}

/// Read the original account without networking. The working connection
/// compares this digest with its own live official account before each turn.
pub(in crate::acp_client) async fn checked_work_account(
    row: &AgentRow,
    data: &Path,
    store: &MetaStore,
) -> Result<String, String> {
    let row = row.clone();
    let store = store.clone();
    let data = data.to_owned();
    let id = format!("official-work:{}", check_identifier()?);
    let attempt = crate::auth::attempts::reserve(&row.id, &id)?;
    let configuration = attempt.configuration_guard(&store).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let _configuration = configuration;
        let _process = super::super::extension_inventory::execution::acquire()
            .map_err(|_| "Agent 正在检查，请稍后重试")?;
        let current = store.get_agent(&row.id)?;
        if !current
            .as_ref()
            .is_some_and(|r| launch::same_selection(&row, r))
            || super::descriptor(&row, &data, &store)?.is_none()
        {
            return Err(UNCONFIRMED.into());
        }
        if crate::shell_env::cached_command_env().is_none() {
            let _ = crate::shell_env::command_env();
        }
        let admission = Admission {
            operation: attempt.operation(),
            deadline: Instant::now() + Duration::from_secs(25),
        };
        let mut original = offline::launch(&row).map_err(|error| original_failure(error.code))?;
        let command = original.command.take().ok_or(UNCONFIRMED)?;
        #[cfg(target_os = "macos")]
        let fingerprint = exchange(
            command,
            &admission,
            wire::Exchange::account().map_err(|_| UNCONFIRMED)?,
            wire::Exchange::finish_account,
        )
        .map_err(|_| UNCONFIRMED)?
        .fingerprint();
        #[cfg(windows)]
        let fingerprint = {
            // The helper keeps the protocol private. It cannot consume a
            // caller-supplied method or return the underlying session list.
            let mut output =
                process::run_owned(command, &admission, None, 64).map_err(|_| UNCONFIRMED)?;
            let digest = super::account_probe::receipt(&output);
            output.fill(0);
            digest.map_err(|_| UNCONFIRMED)?
        };
        attempt.check()?;
        if !original.unchanged() {
            return Err(UNCONFIRMED.into());
        }
        Ok(fingerprint)
    })
    .await
    .map_err(|_| UNCONFIRMED.to_owned())?
}

pub(super) fn check_identifier() -> Result<String, String> {
    let mut random = [0_u8; 16];
    getrandom::fill(&mut random).map_err(|_| "无法准备检查，请重试")?;
    Ok(random.iter().map(|byte| format!("{byte:02x}")).collect())
}

pub(super) struct Admission {
    pub(super) operation: crate::acp_client::manager::AuthenticationOperation,
    pub(super) deadline: Instant,
}

impl process::Control for Admission {
    fn interested(&self) -> bool {
        self.operation.interested()
    }

    fn deadline(&self) -> Instant {
        self.deadline
    }

    fn pending_cleanup(&self) {}
}

#[cfg(target_os = "macos")]
pub(super) fn exchange<T>(
    command: std::process::Command,
    admission: &Admission,
    mut request: wire::Exchange,
    finish: impl FnOnce(wire::Exchange, &[u8]) -> crate::acp_client::extension_inventory::Result<T>,
) -> crate::acp_client::extension_inventory::Result<T> {
    let output = process::run_owned(command, admission, Some(&mut request), output::STDOUT_LIMIT);
    #[cfg(target_os = "macos")]
    let context = (request.stage(), request.failed_frame());
    let result = output.and_then(|mut bytes| {
        let result = finish(request, &bytes);
        bytes.fill(0);
        result
    });
    #[cfg(target_os = "macos")]
    if let Err(failure) = &result {
        let (stage, frame) = context;
        crate::logging::record_codex_conversation_failure(
            stage,
            failure.code,
            frame,
            None,
            None,
            None,
            None,
        );
    }
    result
}
