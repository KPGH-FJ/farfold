//! Explicit history discovery and admission. Only Farfold index metadata is
//! persisted; transcript previews use the existing session_open event channel.

use std::path::{Path, PathBuf};
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU64, Ordering},
};

use super::delivery_flow::Wake;
use super::delivery_observation::DeliveryChannel;
use serde::Serialize;
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Window};

use super::manager::{
    AcpManager, ManagedConnection, STATE_READY, require_agent_row, validate_cwd_async,
};
use super::open_purpose::OpenPurpose;
use super::session_index::iso8601_millis;
use crate::meta_store::{AgentRow, HistoryAssociation, MetaStore, SessionRow};

#[cfg(target_os = "macos")]
#[path = "session_discovery_qoder.rs"]
mod qoder_locations;

static NEXT_PREVIEW: AtomicU64 = AtomicU64::new(1);
const SOURCE_CHANGED: &str = "接入、账号或文件夹已变化，请重新查找对话。";

// Keep a local comparison only on the open preview. Neither account data nor
// credential metadata goes into the index, the IPC token or a second ledger.
fn import_settings(row: &AgentRow, sdk: Option<Value>, credentials: Option<Value>) -> String {
    crate::credentials::digest(&(
        &row.id,
        &row.source,
        &row.command,
        &row.args,
        &row.env,
        &row.version,
        row.created_at,
        sdk,
        credentials,
    ))
}

fn import_context(owner: &ManagedConnection, settings: &str) -> Result<String, String> {
    let account = owner.account.lock().map_err(|_| SOURCE_CHANGED)?;
    Ok(crate::credentials::digest(&(
        settings,
        &owner.connection_id,
        &*account,
        owner.service.as_ref().map(|service| &service.revision),
    )))
}

async fn preview_settings(store: &MetaStore, row: &AgentRow) -> Result<String, String> {
    let expected = row.clone();
    store
        .run(move |store| {
            store.with_resource_settings(Some(&expected.id), |agent, sdk, credentials, _| {
                let row = agent.ok_or(SOURCE_CHANGED)?;
                if !super::cold_history_open::same_launch(&expected, &row)
                    || row.version != expected.version
                {
                    return Err(SOURCE_CHANGED.into());
                }
                Ok((import_settings(&row, sdk, credentials), None))
            })
        })
        .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    #[serde(flatten)]
    pub session: super::session::SessionOpenResult,
    pub preview_token: String,
    pub purpose: &'static str,
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn session_import_preview(
    app: AppHandle,
    window: Window,
    agent_id: String,
    cwd: String,
    session_id: String,
    open_token: String,
    admission_channel: Channel<super::history_admission_commands::HistoryAdmissionPhase>,
    channel: Channel<Wake>,
) -> Result<ImportPreview, String> {
    preview_command(
        app,
        window,
        agent_id,
        cwd,
        session_id,
        open_token,
        admission_channel,
        channel,
        OpenPurpose::ImportPreview,
    )
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn session_read_preview(
    app: AppHandle,
    window: Window,
    agent_id: String,
    cwd: String,
    session_id: String,
    open_token: String,
    admission_channel: Channel<super::history_admission_commands::HistoryAdmissionPhase>,
    channel: Channel<Wake>,
) -> Result<ImportPreview, String> {
    preview_command(
        app,
        window,
        agent_id,
        cwd,
        session_id,
        open_token,
        admission_channel,
        channel,
        OpenPurpose::SearchReadOnly,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn preview_command(
    app: AppHandle,
    window: Window,
    agent_id: String,
    cwd: String,
    session_id: String,
    open_token: String,
    admission_channel: Channel<super::history_admission_commands::HistoryAdmissionPhase>,
    channel: Channel<Wake>,
    purpose: OpenPurpose,
) -> Result<ImportPreview, String> {
    let manager = app.state::<AcpManager>();
    let store = app.state::<MetaStore>();
    let mut request = super::history_admission_commands::HistoryRequest::from_window(
        &manager,
        &window,
        &open_token,
        &agent_id,
        &cwd,
        admission_channel,
    )?;
    let mut preparation =
        super::history_admission_commands::HistoryPreparation::new(request.progress.clone());
    if session_id.is_empty() {
        return Err("请选择需要查看的对话".into());
    }
    let row = require_agent_row(&app, &agent_id).await?;
    let cwd = validate_cwd_async(&cwd).await?;
    let token = NEXT_PREVIEW.fetch_add(1, Ordering::Relaxed).to_string();
    request.preparation_bytes =
        std::mem::size_of::<Channel<Value>>() + std::mem::size_of::<String>() + token.len();
    let history = manager
        .admit_cold_history(&row, &cwd, &session_id, &[], &store, None, request)
        .await?;
    preparation.ready();
    let channel = DeliveryChannel::new(&manager, &window, &agent_id, &open_token, channel)?;
    if purpose == OpenPurpose::ImportPreview {
        open_import_preview(
            &manager,
            &store,
            &row,
            &cwd,
            session_id,
            token,
            &open_token,
            channel,
            Some(history),
        )
        .await
    } else {
        open_preview(
            &manager,
            &store,
            &row,
            &cwd,
            session_id,
            token,
            &open_token,
            channel,
            Some(history),
            purpose,
        )
        .await
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn open_import_preview(
    manager: &AcpManager,
    store: &MetaStore,
    row: &AgentRow,
    cwd: &Path,
    session_id: String,
    token: String,
    open_token: &str,
    channel: impl Into<DeliveryChannel>,
    history: Option<super::history_admission::Permit>,
) -> Result<ImportPreview, String> {
    open_preview(
        manager,
        store,
        row,
        cwd,
        session_id,
        token,
        open_token,
        channel,
        history,
        OpenPurpose::ImportPreview,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn open_preview(
    manager: &AcpManager,
    store: &MetaStore,
    row: &AgentRow,
    cwd: &Path,
    session_id: String,
    token: String,
    open_token: &str,
    channel: impl Into<DeliveryChannel>,
    history: Option<super::history_admission::Permit>,
    purpose: OpenPurpose,
) -> Result<ImportPreview, String> {
    if purpose.preview_name().is_none() {
        return Err("读取对话的用途无法确认，本次尚未开始".into());
    }
    let settings = if purpose == OpenPurpose::ImportPreview {
        Some(preview_settings(store, row).await?)
    } else {
        None
    };
    let channel = channel.into();
    let delivery_failed = Arc::new(AtomicBool::new(false));
    let failed = delivery_failed.clone();
    let replay_channel = channel.clone();
    let events: super::pump::SessionSink = Arc::new(move |value| {
        if replay_channel.send(value).is_err() {
            failed.store(true, Ordering::SeqCst);
        }
    });
    let opened = manager
        .open_session_owned_for_purpose(
            row,
            cwd,
            Some(session_id),
            vec![],
            events,
            store,
            None,
            Some(token.clone()),
            purpose,
            history,
            Some(open_token.to_owned()),
        )
        .await?;
    let connection = manager.session_connection(&row.id, cwd, &opened.session_id);
    let session_operations = if opened.purpose == OpenPurpose::SearchReadOnly {
        Default::default()
    } else {
        connection
            .as_ref()
            .map(|c| super::session_fork::capabilities(c, &opened.session_id))
            .unwrap_or_default()
    };
    let failed = delivery_failed.load(Ordering::SeqCst) || connection.is_err();
    let connection = connection.ok();
    // Capture the original owner before the completion callback can change it.
    let context = connection
        .as_ref()
        .zip(settings.as_deref())
        .map(|(owner, settings)| import_context(owner, settings))
        .transpose()?;
    let source = connection
        .as_ref()
        .and_then(|connection| connection.service.as_ref());
    let preview = ImportPreview {
        preview_token: token.clone(),
        purpose: opened.purpose.preview_name().ok_or("无法确认读取状态")?,
        session: super::session::SessionOpenResult {
            conversation_access: None,
            workspace_write_verified: false,
            read_only_work_verified: false,
            history_empty_confirmed: false,
            identity_read: None,
            session_tool_inventory: None,
            workspace_access: None, // A preview is not an executable session owner.
            session_operations,
            connection_id: opened.connection_id,
            service: source.map(|source| source.identity.clone()),
            service_model_value: None,
            service_binding: None,
            service_context: source.map(|source| source.revision.clone()),
            native_session_id: opened.session_id,
            cwd: cwd.to_string_lossy().into_owned(),
            config_options: opened.config_options.unwrap_or(Value::Null),
            config_options_modern: opened.config_options_modern,
            legacy_thought_mode_mirror: None,
            legacy_reasoning_effort_noop_model: None,
            config_check: opened.config_check,
            permission_config_id: opened.permission_config_id,
            permission_state: opened.permission_state,
            permission_effect: opened.permission_effect,
            modes: (!opened.config_options_modern)
                .then(|| opened.response.get("modes").cloned())
                .flatten(),
            models: opened.response.get("models").cloned(),
            meta: opened.response.get("_meta").cloned(),
            resumed: true,
            warnings: opened.warnings,
        },
    };
    // The pump has drained the load replay into this sink before returning.
    // IPC invoke and Channel callbacks are independent; only an ordered
    // marker on this same Channel proves the renderer consumed that replay.
    if !failed
        && channel
            .send(serde_json::json!({
                "kind": "history_preview_complete",
                "previewToken": token,
                "openToken": open_token,
            }))
            .is_ok()
    {
        // A cleanup-only receipt from a failed delivery must never authorize an import.
        if let Some(context) = context {
            let owner = connection.as_ref().ok_or(SOURCE_CHANGED)?;
            let mut routes = owner.sessions.lock().map_err(|_| SOURCE_CHANGED)?;
            let entry = routes
                .get_mut(&preview.session.native_session_id)
                .filter(|entry| {
                    entry.connection_is(&preview.session.connection_id)
                        && entry.purpose == purpose
                        && entry.preview_token.as_deref() == Some(&token)
                })
                .ok_or(SOURCE_CHANGED)?;
            entry.import_context = Some(context);
        }
        return Ok(preview);
    }
    if discard_unpublished_preview(
        manager,
        &row.id,
        cwd,
        &preview.session.native_session_id,
        &preview.preview_token,
    )
    .is_ok()
    {
        Err("未能完整读取对话，请重试".into())
    } else {
        // Never lose cleanup ownership if rollback itself failed. Without
        // the marker the frontend keeps this token as an incomplete preview.
        Ok(preview)
    }
}

/// Roll back only our not-yet-published, read-only preview. Like an abandoned
/// open operation, this releases its local route and pending forms without
/// closing Agent history or disrupting another conversation's connection.
pub(crate) fn discard_unpublished_preview(
    manager: &AcpManager,
    agent_id: &str,
    cwd: &Path,
    session_id: &str,
    token: &str,
) -> Result<(), String> {
    let _opening = manager
        .opening_sessions
        .reserve(agent_id, cwd, session_id)?;
    let Some(owner) = manager.session_owner(agent_id, cwd, session_id)? else {
        return Ok(());
    };
    let mut sessions = owner.sessions.lock().map_err(|_| "无法读取对话状态")?;
    let Some(entry) = sessions.get(session_id) else {
        return Ok(());
    };
    if entry.preview_token.as_deref() != Some(token) {
        return Err("此预览已结束，请重新打开".into());
    }
    if let Some(entry) = sessions.remove(session_id) {
        let _ = entry.control.send(super::pump::SessionControl::Shutdown);
    }
    Ok(())
}

#[tauri::command]
pub async fn session_import_close(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    session_id: String,
    preview_token: String,
) -> Result<(), String> {
    // The preview returned a canonical path. Cleanup must remain possible if
    // that folder was removed while the preview was visible.
    let cwd = PathBuf::from(cwd);
    if !cwd.is_absolute() {
        return Err("对话文件夹位置无效".into());
    }
    app.state::<AcpManager>()
        .close_session_owned(&agent_id, &cwd, &session_id, Some(&preview_token))
        .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredSession {
    pub native_session_id: String,
    pub cwd: String,
    pub title: Option<String>,
    pub updated_at: Option<i64>,
    /// Protocol declaration only. Preview must still successfully load history.
    pub can_load: bool,
    pub location_available: bool,
    pub already_added_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location_conflict: Option<bool>,
    pub is_open: bool,
}

impl DiscoveredSession {
    fn locate_saved(&mut self, index: &[HistoryAssociation]) {
        match HistoryAssociation::find(index, &self.native_session_id, &self.cwd) {
            Ok(saved) => self.already_added_id = saved.map(str::to_owned),
            Err(_) => self.location_conflict = Some(true),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryPage {
    pub status: &'static str,
    pub can_load: bool,
    pub sessions: Vec<DiscoveredSession>,
    pub next_cursor: Option<String>,
    pub missing_location_count: usize,
}

fn listed_cwd(row: &Value) -> Option<&str> {
    row.get("cwd")
        .and_then(Value::as_str)
        .filter(|value| Path::new(value).is_absolute() && !value.contains('\0'))
}

fn decode_page(response: Value, can_load: bool) -> Result<DiscoveryPage, String> {
    let next_cursor = response
        .get("nextCursor")
        .filter(|value| !value.is_null())
        .map(|value| {
            value
                .as_str()
                .map(str::to_string)
                .ok_or("Agent 返回的翻页信息无效，请重新查找")
        })
        .transpose()?
        .filter(|value| !value.is_empty());
    let rows = response
        .get("sessions")
        .and_then(Value::as_array)
        .ok_or("Agent 未返回有效的对话列表，请重试")?;
    let mut seen = std::collections::HashSet::new();
    let mut sessions = Vec::new();
    let mut missing_location_count = 0;
    for row in rows {
        let id = row
            .get("sessionId")
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .ok_or("Agent 返回的对话信息不完整，请重新查找")?;
        let Some(cwd) = listed_cwd(row) else {
            missing_location_count += 1;
            continue;
        };
        // Preserve conflicting locations so discovery can block ambiguous rows.
        if !seen.insert((id, cwd)) {
            continue;
        }
        sessions.push(DiscoveredSession {
            native_session_id: id.into(),
            cwd: cwd.into(),
            title: row.get("title").and_then(Value::as_str).map(str::to_string),
            updated_at: row
                .get("updatedAt")
                .and_then(Value::as_str)
                .and_then(iso8601_millis),
            can_load,
            location_available: false,
            already_added_id: None,
            location_conflict: None,
            is_open: false,
        });
    }
    Ok(DiscoveryPage {
        status: "supported",
        can_load,
        sessions,
        next_cursor,
        missing_location_count,
    })
}

#[tauri::command]
pub async fn session_discover(
    app: AppHandle,
    agent_id: String,
    connection_cwd: Option<String>,
    cwd: Option<String>,
    cursor: Option<String>,
) -> Result<DiscoveryPage, String> {
    let row = require_agent_row(&app, &agent_id).await?;
    let connection_cwd = match connection_cwd {
        Some(cwd) => cwd,
        None => crate::conversation_directory::app_default_working_directory(app.clone()).await?,
    };
    let connection_cwd = validate_cwd_async(&connection_cwd).await?;
    let filter = cwd.map(PathBuf::from);
    if filter.as_ref().is_some_and(|cwd| !cwd.is_absolute()) {
        return Err("请选择完整的文件夹位置".into());
    }
    let manager = app.state::<AcpManager>();
    let store = app.state::<MetaStore>();
    manager.connect(&row, &connection_cwd, &store).await?;
    #[cfg(target_os = "macos")]
    let qoder_locations = qoder_locations::ScopedRead::capture(
        &app,
        &manager,
        &row,
        &connection_cwd,
        filter.as_deref(),
    )
    .await;
    let list_cwd = filter.as_deref();
    #[cfg(target_os = "macos")]
    let list_cwd = qoder_locations
        .as_ref()
        .and_then(qoder_locations::ScopedRead::list_cwd)
        .or(list_cwd);
    let (response, can_load) = manager
        .discover_session_page(&agent_id, &connection_cwd, list_cwd, cursor)
        .await?;
    let Some(response) = response else {
        return Ok(DiscoveryPage {
            status: "unsupported",
            can_load,
            sessions: vec![],
            next_cursor: None,
            missing_location_count: 0,
        });
    };
    #[cfg(target_os = "macos")]
    let response = if let Some(read) = qoder_locations {
        read.fill(&store, response).await
    } else {
        response
    };
    // The lookup view merges valid rows before checking the continuation cursor
    // against the cursors it has already requested.
    let mut page = decode_page(response, can_load)?;
    let list_agent = agent_id.clone();
    page = store
        .run(move |store| {
            let existing = store.list_history_associations(&list_agent)?;
            for entry in &mut page.sessions {
                let path = Path::new(&entry.cwd);
                entry.location_available = path.is_dir();
                if entry.location_available
                    && let Ok(path) = path.canonicalize()
                {
                    entry.cwd = path.to_string_lossy().into_owned();
                }
                entry.locate_saved(&existing);
            }
            Ok(page)
        })
        .await?;
    for entry in &mut page.sessions {
        if entry.location_available {
            entry.is_open = manager
                .session_owner(&agent_id, Path::new(&entry.cwd), &entry.native_session_id)?
                .is_some();
        }
    }
    Ok(page)
}

/// Called only after a successful session_open preview. It does not copy
/// history or claim that the restored model is the original selected model.
#[tauri::command]
pub async fn session_import_commit(
    app: AppHandle,
    agent_id: String,
    cwd: String,
    requested_cwd: String,
    session_id: String,
    preview_token: String,
    title: Option<String>,
) -> Result<SessionRow, String> {
    let cwd = import_directory(&cwd, &requested_cwd).await?;
    let manager = app.state::<AcpManager>();
    commit_preview(
        &manager,
        &app.state::<MetaStore>(),
        agent_id,
        cwd,
        session_id,
        preview_token,
        title,
    )
    .await
}

async fn import_directory(canonical: &str, requested: &str) -> Result<PathBuf, String> {
    let checked = validate_cwd_async(requested).await?;
    if !Path::new(requested).is_absolute() || checked != Path::new(canonical) {
        return Err(SOURCE_CHANGED.into());
    }
    Ok(checked)
}

pub(super) async fn commit_preview(
    manager: &AcpManager,
    store: &MetaStore,
    agent_id: String,
    cwd: PathBuf,
    session_id: String,
    preview_token: String,
    title: Option<String>,
) -> Result<SessionRow, String> {
    let opening = manager
        .opening_sessions
        .reserve(&agent_id, &cwd, &session_id)?;
    let connection = manager.session_connection(&agent_id, &cwd, &session_id)?;
    store
        .run(move |store| {
            let _opening = opening;
            store.import_session_checked(
                &agent_id,
                &cwd.to_string_lossy(),
                &session_id,
                title.as_deref(),
                |agent, sdk, credentials| {
                    let row = agent.ok_or(SOURCE_CHANGED)?;
                    let settings = import_settings(&row, sdk, credentials);
                    let context = import_context(&connection, &settings)?;
                    let routes = connection.sessions.lock().map_err(|_| "无法读取对话状态")?;
                    let entry = routes
                        .get(&session_id)
                        .filter(|entry| {
                            entry.connection_is(&connection.connection_id)
                                && entry.preview_token.as_deref() == Some(preview_token.as_str())
                                && entry.purpose == OpenPurpose::ImportPreview
                                && connection.state.load(Ordering::SeqCst) == STATE_READY
                                && !entry.control.is_closed()
                        })
                        .ok_or("此预览已结束，请重新打开后再加入")?;
                    if entry.import_context.as_ref() != Some(&context) {
                        return Err(SOURCE_CHANGED.into());
                    }
                    Ok(())
                },
            )
        })
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn commit_checks_the_original_directory_again() {
        let dir = tempfile::tempdir().unwrap();
        let original = dir.path().join("work");
        std::fs::create_dir(&original).unwrap();
        let alias = original.join("..").join("work");
        let canonical = original.canonicalize().unwrap();
        let saved = canonical.to_string_lossy();
        assert_eq!(
            import_directory(&saved, &alias.to_string_lossy())
                .await
                .unwrap(),
            canonical
        );
        assert!(
            import_directory(&saved, &dir.path().to_string_lossy())
                .await
                .is_err()
        );
        #[cfg(unix)]
        {
            let link = dir.path().join("selected");
            std::os::unix::fs::symlink(&original, &link).unwrap();
            let selected = link.to_string_lossy();
            assert!(import_directory(&saved, &selected).await.is_ok());
            std::fs::remove_file(&link).unwrap();
            std::os::unix::fs::symlink(dir.path(), &link).unwrap();
            assert!(import_directory(&saved, &selected).await.is_err());
        }
    }

    #[test]
    fn listed_and_imported_same_id_uses_its_exact_saved_folder() {
        let root = tempfile::tempdir().unwrap();
        let first = root.path().join("one");
        let second = root.path().join("two");
        let unknown = root.path().join("unknown");
        for dir in [&first, &second, &unknown] {
            std::fs::create_dir(dir).unwrap();
        }
        let store = MetaStore::open(&root.path().join("meta.db")).unwrap();
        let first = first.to_str().unwrap();
        let second = second.to_str().unwrap();
        let unknown = unknown.to_str().unwrap();
        let earlier = store
            .import_session("fixture", first, "shared", Some("Earlier"))
            .unwrap();
        // A unique saved identity still survives a later listing reporting a different cwd.
        assert_eq!(
            store
                .import_session("fixture", second, "shared", None)
                .unwrap()
                .id,
            earlier.id
        );
        let later = SessionRow {
            id: MetaStore::dismissed_id("fixture", second, "shared"),
            cwd: second.into(),
            title: Some("Later".into()),
            ..earlier.clone()
        };
        store.upsert_session(&later).unwrap();
        let foreign = SessionRow {
            id: MetaStore::dismissed_id("other", second, "shared"),
            agent_id: "other".into(),
            ..later.clone()
        };
        store.upsert_session(&foreign).unwrap();
        let original_count = store.list_sessions().unwrap().len();
        let index = store.list_history_associations("fixture").unwrap();
        let mut page = decode_page(
            json!({"sessions":[
                {"sessionId":"shared","cwd":second}, {"sessionId":"shared","cwd":unknown},
                {"sessionId":"shared"}
            ]}),
            true,
        )
        .unwrap();
        assert_eq!(page.missing_location_count, 1);
        assert_eq!(page.sessions.len(), 2);
        for row in &mut page.sessions {
            row.locate_saved(&index);
        }
        assert_eq!(
            page.sessions[0].already_added_id.as_deref(),
            Some(later.id.as_str())
        );
        assert!(page.sessions[0].location_conflict.is_none());
        assert!(page.sessions[1].already_added_id.is_none());
        assert_eq!(page.sessions[1].location_conflict, Some(true));
        assert_eq!(
            store
                .import_session("fixture", second, "shared", None)
                .unwrap()
                .id,
            later.id
        );
        assert!(
            store
                .import_session("fixture", unknown, "shared", None)
                .is_err()
        );
        assert_eq!(store.list_sessions().unwrap().len(), original_count);
    }

    #[test]
    fn unreadable_settings_do_not_hide_associated_or_new_history() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("metadata.sqlite3");
        let store = MetaStore::open(&path).unwrap();
        let cwd = directory.path().to_str().unwrap();
        let fixture = rusqlite::Connection::open(&path).unwrap();
        for (id, agent, native, config) in [
            (
                "owned-saved",
                "fixture",
                "saved",
                Some(r#"{"model":"owned"}"#),
            ),
            (
                "owned-corrupted",
                "fixture",
                "corrupted",
                Some("owned malformed settings"),
            ),
            (
                "foreign-new",
                "other",
                "new",
                Some("owned malformed settings"),
            ),
        ] {
            fixture
                .execute(
                    "INSERT INTO sessions (
                    id, agent_id, cwd, native_session_id, config_options,
                    pinned, archived, created_at, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, 0, 0, 1, 1)",
                    rusqlite::params![id, agent, cwd, native, config],
                )
                .unwrap();
        }
        assert!(store.list_sessions().is_err());
        let index = store.list_history_associations("fixture").unwrap();
        let mut page = decode_page(
            json!({"sessions":[
                {"sessionId":"saved","cwd":cwd},
                {"sessionId":"corrupted","cwd":cwd},
                {"sessionId":"new","cwd":cwd}
            ]}),
            true,
        )
        .unwrap();
        for row in &mut page.sessions {
            row.locate_saved(&index);
        }
        assert_eq!(
            page.sessions[0].already_added_id.as_deref(),
            Some("owned-saved")
        );
        assert_eq!(
            page.sessions[1].already_added_id.as_deref(),
            Some("owned-corrupted")
        );
        assert!(page.sessions[2].already_added_id.is_none());
        assert!(store.get_session("owned-corrupted").is_err());
        assert_eq!(
            store
                .get_session("owned-saved")
                .unwrap()
                .unwrap()
                .config_options,
            Some(json!({"model":"owned"}))
        );
        let original: String = fixture
            .query_row(
                "SELECT config_options FROM sessions WHERE id = ?1",
                rusqlite::params!["foreign-new"],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(original, "owned malformed settings");
    }

    #[test]
    fn discovery_retains_load_declaration_when_the_list_is_empty() {
        let page = decode_page(json!({"sessions": []}), true).unwrap();
        assert_eq!(serde_json::to_value(page).unwrap()["canLoad"], true);
    }

    #[test]
    fn discovery_keeps_conflicting_locations_and_deduplicates_exact_repeats() {
        let root = tempfile::tempdir().unwrap();
        let missing = root.path().join("missing-location");
        let another = root.path().join("another-location");
        assert!(!missing.exists() && !another.exists());
        let page = decode_page(
            json!({"sessions":[
            {"sessionId":"one","cwd":missing,"title":"Original","updatedAt":"2026-09-24T12:00:00Z"},
            {"sessionId":"one","cwd":missing,"title":"Repeated row"},
            {"sessionId":"one","cwd":another,"title":"Conflicting location"}
        ],"nextCursor":"opaque-next"}),
            true,
        )
        .unwrap();
        assert_eq!(page.status, "supported");
        assert_eq!(page.sessions.len(), 2);
        assert_eq!(page.sessions[0].native_session_id, "one");
        assert_eq!(page.sessions[0].cwd, missing.to_str().unwrap());
        assert_eq!(page.sessions[0].title.as_deref(), Some("Original"));
        assert!(!page.sessions[0].location_available);
        assert_eq!(page.sessions[1].native_session_id, "one");
        assert_eq!(page.sessions[1].cwd, another.to_str().unwrap());
        assert!(!page.sessions[1].location_available);
        assert_eq!(page.next_cursor.as_deref(), Some("opaque-next"));
    }

    #[test]
    fn discovery_keeps_valid_locations_and_ignores_incomplete_rows_before_deduplication() {
        let root = tempfile::tempdir().unwrap();
        let cwd = root.path();
        let page = decode_page(
            json!({"sessions":[
                {"sessionId":"same","cwd":""},
                {"sessionId":"same","cwd":cwd,"title":"With location"},
                {"sessionId":"same","cwd":cwd,"title":"Exact repeat"},
                {"sessionId":"missing"},
                {"sessionId":"relative","cwd":"relative"},
            ],"nextCursor":"next"}),
            true,
        )
        .unwrap();
        assert_eq!(page.sessions.len(), 1);
        assert_eq!(page.sessions[0].title.as_deref(), Some("With location"));
        assert_eq!(page.next_cursor.as_deref(), Some("next"));
        assert_eq!(
            serde_json::to_value(page).unwrap()["missingLocationCount"],
            3
        );
    }

    #[test]
    fn discovery_reports_an_entire_page_without_locations_and_keeps_its_cursor() {
        let page = decode_page(
            json!({"sessions":[
                {"sessionId":"empty","cwd":""},
                {"sessionId":"null","cwd":null},
            ],"nextCursor":"next"}),
            true,
        )
        .unwrap();
        assert!(page.sessions.is_empty());
        assert!(page.can_load);
        assert_eq!(page.next_cursor.as_deref(), Some("next"));
        assert_eq!(
            serde_json::to_value(page).unwrap()["missingLocationCount"],
            2
        );
    }

    #[test]
    fn distinguishes_malformed_pages_from_empty_and_continuing_pages() {
        for response in [
            json!({}),
            json!({"sessions":null}),
            json!({"sessions":[{"sessionId":"","cwd":""}]}),
            json!({"sessions":[{"cwd":""}]}),
            json!({"sessions":[],"nextCursor":1}),
        ] {
            assert!(decode_page(response, false).is_err());
        }
        let empty = decode_page(json!({"sessions":[]}), false).unwrap();
        assert_eq!(empty.status, "supported");
        assert!(empty.sessions.is_empty());
        assert!(empty.next_cursor.is_none());
        let continuing = decode_page(json!({"sessions":[],"nextCursor":"same"}), false).unwrap();
        assert!(continuing.sessions.is_empty());
        assert_eq!(continuing.next_cursor.as_deref(), Some("same"));
    }
}
