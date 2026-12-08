use super::{AcpManager, AgentRow, MetaStore, listed_cwd, validate_cwd_async};
use crate::acp_client::{
    lifecycle::ConnectionLife,
    qoder_history::{MAX_DEFAULT_LOCATIONS, MAX_LOCATIONS, Source, uuid},
};
use serde_json::Value;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::{AppHandle, Manager};

pub(super) struct ScopedRead {
    source: Source,
    cwd: Option<PathBuf>,
    life: Arc<ConnectionLife>,
}

impl ScopedRead {
    pub(super) async fn capture(
        app: &AppHandle,
        manager: &AcpManager,
        row: &AgentRow,
        connection_cwd: &Path,
        filter: Option<&Path>,
    ) -> Option<Self> {
        let source = Source::capture(
            row,
            manager.data_directory(),
            &app.path().resource_dir().ok()?,
        )?;
        let cwd = match filter {
            Some(filter) if same_directory(filter, connection_cwd).await => {
                Some(connection_cwd.to_owned())
            }
            Some(_) => return None,
            None => None,
        };
        let connection = manager.live_connection(&row.id, connection_cwd).ok()?;
        Some(Self {
            source,
            cwd,
            life: connection.life,
        })
    }

    pub(super) fn list_cwd(&self) -> Option<&Path> {
        self.cwd.as_deref()
    }

    pub(super) async fn fill(self, store: &MetaStore, mut page: Value) -> Value {
        let Some(rows) = page.get_mut("sessions").and_then(Value::as_array_mut) else {
            return page;
        };
        let limit = if self.cwd.is_some() {
            MAX_LOCATIONS
        } else {
            MAX_DEFAULT_LOCATIONS
        };
        let targets = missing_locations(rows, limit);
        if !targets.is_empty() {
            let confirmed = self
                .source
                .confirm_locations(store, self.cwd.as_deref(), &targets, &self.life)
                .await;
            fill_confirmed(rows, &confirmed);
        }
        page
    }
}

async fn same_directory(filter: &Path, connection_cwd: &Path) -> bool {
    if filter == connection_cwd {
        return true;
    }
    let Some(path) = filter.to_str() else {
        return false;
    };
    validate_cwd_async(path)
        .await
        .is_ok_and(|canonical| canonical == connection_cwd)
}

fn missing_locations(rows: &[Value], limit: usize) -> Vec<String> {
    let mut occurrences = HashMap::new();
    for id in rows.iter().filter_map(session_id).filter(|id| uuid(id)) {
        *occurrences.entry(id.to_ascii_lowercase()).or_insert(0) += 1;
    }
    rows.iter()
        .filter(|row| listed_cwd(row).is_none())
        .filter_map(session_id)
        .filter(|id| uuid(id) && occurrences.get(&id.to_ascii_lowercase()) == Some(&1))
        .take(limit)
        .map(str::to_owned)
        .collect()
}

fn session_id(row: &Value) -> Option<&str> {
    row.get("sessionId").and_then(Value::as_str)
}

fn fill_confirmed(rows: &mut [Value], confirmed: &HashMap<String, String>) {
    for row in rows {
        if listed_cwd(row).is_none()
            && let Some(cwd) = session_id(row).and_then(|id| confirmed.get(id))
        {
            row["cwd"] = Value::String(cwd.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn accepts_an_alias_for_the_same_chosen_directory_only() {
        let root = tempfile::tempdir().unwrap();
        let original = root.path().join("original");
        let alias = root.path().join("alias");
        let unrelated = root.path().join("unrelated");
        std::fs::create_dir(&original).unwrap();
        std::fs::create_dir(&unrelated).unwrap();
        std::os::unix::fs::symlink(&original, &alias).unwrap();
        let canonical = original.canonicalize().unwrap();
        assert!(same_directory(&alias, &canonical).await);
        assert!(!same_directory(&unrelated, &canonical).await);
        assert!(!same_directory(&root.path().join("missing"), &canonical).await);
    }

    #[test]
    fn fills_only_a_unique_missing_id_confirmed_by_the_original_directory_reader() {
        let original = "40000000-1337-4489-9f30-bdead0d1d197";
        let ambiguous = "40000000-1337-4489-9f30-bdead0d1d198";
        let unconfirmed = "40000000-1337-4489-9f30-bdead0d1d199";
        let second = "40000000-1337-4489-9f30-bdead0d1d19a";
        let mut rows = [
            json!({"sessionId":original,"cwd":"","title":"Original","updatedAt":"2026-12-02"}),
            json!({"sessionId":ambiguous}),
            json!({"sessionId":ambiguous.to_ascii_uppercase(),"cwd":"/official/source"}),
            json!({"sessionId":unconfirmed,"cwd":"relative"}),
            json!({"sessionId":"../another"}),
            json!({"sessionId":second}),
        ];
        let targets = missing_locations(&rows, MAX_DEFAULT_LOCATIONS);
        assert_eq!(targets, [original, unconfirmed, second]);
        fill_confirmed(
            &mut rows,
            &HashMap::from([
                (original.to_owned(), "/first/source".into()),
                (second.to_owned(), "/second/source".into()),
            ]),
        );
        assert_eq!(
            rows[0],
            json!({"sessionId":original,"cwd":"/first/source","title":"Original","updatedAt":"2026-12-02"})
        );
        assert!(listed_cwd(&rows[1]).is_none());
        assert_eq!(listed_cwd(&rows[2]), Some("/official/source"));
        assert!(listed_cwd(&rows[3]).is_none());
        assert!(listed_cwd(&rows[4]).is_none());
        assert_eq!(listed_cwd(&rows[5]), Some("/second/source"));
    }
}
