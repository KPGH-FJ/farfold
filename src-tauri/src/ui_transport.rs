//! Transport helpers between Rust state and the single React UI.
//!
//! `app_initial_snapshot` is the one-shot read the frontend issues at
//! startup to restore the agent roster. Settings have their own read paths.
//! Updates flow through [`emit_event`] on the app's event channel.

use serde::Serialize;
use tauri::{AppHandle, Emitter, EventTarget, Manager};

use crate::meta_store::{AgentRow, MetaStore};

/// Emit a named event only to the trusted main application webview. Failures are logged, never fatal —
/// the UI re-pulls snapshots on startup anyway.
pub fn emit_event<T: Serialize + Clone>(app: &AppHandle, name: &str, payload: T) {
    if let Err(error) = app.emit_to(EventTarget::webview("main"), name, &payload) {
        eprintln!("[farfold] failed to emit {name}: {error}");
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppInitialSnapshot {
    pub agents: Vec<AgentRow>,
}

#[tauri::command]
pub fn app_initial_snapshot(app: AppHandle) -> Result<AppInitialSnapshot, String> {
    initial_snapshot(app.state::<MetaStore>().inner())
}

fn initial_snapshot(store: &MetaStore) -> Result<AppInitialSnapshot, String> {
    Ok(AppInitialSnapshot {
        agents: store.list_agents()?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use serde_json::json;

    fn stored_agent() -> AgentRow {
        AgentRow {
            id: "owned-startup".into(),
            name: "Owned startup".into(),
            source: "custom".into(),
            command: "/owned/agent".into(),
            args: vec!["--stdio".into()],
            env: vec![],
            version: Some("1.0".into()),
            handshake: None,
            created_at: 1,
            updated_at: 2,
        }
    }

    #[test]
    fn roster_omits_the_draft_already_loaded_by_the_draft_reader() {
        let directory = tempfile::tempdir().unwrap();
        let store = MetaStore::open(&directory.path().join("roster.sqlite")).unwrap();
        let row = stored_agent();
        store.insert_agent(&row).unwrap();
        let draft = json!({ "text": "owned draft".repeat(100_000) });
        store.set_setting("unsentWork.v1", &draft).unwrap();

        let receipt = serde_json::to_value(initial_snapshot(&store).unwrap()).unwrap();
        assert_eq!(receipt.get("agents"), Some(&json!([row])));
        assert!(
            receipt.get("settings").is_none(),
            "unexpected settings in agent roster"
        );
        assert_eq!(store.get_setting("unsentWork.v1").unwrap(), Some(draft));
    }

    #[test]
    fn roster_remains_available_when_an_unrelated_setting_cannot_be_decoded() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("roster.sqlite");
        let store = MetaStore::open(&path).unwrap();
        let row = stored_agent();
        store.insert_agent(&row).unwrap();

        let fixture = Connection::open(&path).unwrap();
        fixture
            .execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)",
                ["older-unrelated-preference", "original malformed value"],
            )
            .unwrap();
        assert_eq!(initial_snapshot(&store).unwrap().agents, vec![row]);
        assert!(store.get_setting("older-unrelated-preference").is_err());
        let original: String = fixture
            .query_row(
                "SELECT value FROM settings WHERE key = 'older-unrelated-preference'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(original, "original malformed value");
    }
}
