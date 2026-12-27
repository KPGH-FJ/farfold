//! Managed program checks and the separately selected Copilot text connection.
use crate::meta_store::{AgentRow, MetaStore};
use std::path::Path;
use tauri::{AppHandle, Webview};

pub(super) const TEXT_API_TYPES: &[&str] = &["chat-completions", "responses"];

pub(super) mod history;
pub(super) mod launch;
#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
mod managed_check;
#[cfg_attr(
    not(any(all(target_os = "macos", target_arch = "aarch64"), test)),
    expect(
        dead_code,
        reason = "this platform cannot prepare a new SDK conversation"
    )
)]
pub(super) mod origin;
#[cfg(any(all(target_os = "macos", target_arch = "aarch64"), test))]
mod status;
#[cfg(any(all(target_os = "macos", target_arch = "aarch64"), test))]
mod text_policy;

pub(crate) fn can_check_installation(
    row: &AgentRow,
    store: &MetaStore,
    data: &Path,
    installation_id: &str,
) -> bool {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        super::official_preflight::offline::available()
            && super::auth_route::copilot_sdk_program(row, store, data, installation_id).is_some()
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    {
        let _ = (row, store, data, installation_id);
        false
    }
}

pub(super) fn confirm_conversation_program(
    store: &MetaStore,
    data: &Path,
    agent_id: &str,
    installation_id: &str,
) -> Result<(), String> {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        if managed_check::run(store, data, agent_id, installation_id)?.protocol_supported {
            return Ok(());
        }
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    let _ = (store, data, agent_id, installation_id);
    Err("此官方接法暂不兼容，原选择已保留".into())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProgramReport {
    version: String,
    protocol_supported: bool,
}

#[tauri::command]
pub(crate) async fn agent_sdk_program_check(
    app: AppHandle,
    webview: Webview,
    agent_id: String,
    installation_id: String,
) -> Result<ProgramReport, String> {
    let store = super::extension_inventory::context(&app, &webview, "agent_sdk_program_check")
        .map_err(|_| "此处暂时不能检查官方接法")?;
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        use tauri::Manager;
        let data = app.path().app_data_dir().map_err(|_| "无法读取安装目录")?;
        // The selection and managed package are rechecked at admission. This
        // lock also keeps an uninstall/replacement out of the running check.
        let configuration = crate::install_job::configuration_guard(&agent_id).await;
        tauri::async_runtime::spawn_blocking(move || {
            let _configuration = configuration;
            managed_check::run(&store, &data, &agent_id, &installation_id)
        })
        .await
        .map_err(|_| "官方接法的程序检查未能结束")?
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    {
        let _ = (store, agent_id, installation_id);
        Err("当前系统暂不支持检查此官方接法".into())
    }
}
pub(super) fn text_preparation_failed(error: &agent_client_protocol::Error) -> bool {
    error.code == agent_client_protocol::schema::v1::ErrorCode::InternalError
        && error.data.is_none()
        && error.message == "Copilot SDK text preparation failed before the turn"
}
